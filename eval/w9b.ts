#!/usr/bin/env bun
/**
 * eval/w9b.ts — benchmark W9b: kit (root + auditors) против single agent.
 *
 * Два условия на одном наборе кейсов и одной модели:
 *   C1 kit      — тот же стенд, что и раньше: `eval/run.ts` в subprocess
 *                 (empiric + invariant, без gate/baseline) и его `run.json`;
 *   C2 baseline — один агент `build` без плагина: песочница из `manifest.files`
 *                 с принудительным `opencode.json` `{"plugins": []}`.
 *
 * Промпт обоих условий — `case.md`, но baseline получает вместо финального
 * абзаца «Контракт отчёта: …» единый markdown-контракт с JSON-блоком находок;
 * остальной текст не меняется. Recall считается общим матчером (`matchDefects`)
 * по полному тексту ответа, стоимость/токены — readonly-запросом к `session_v2`.
 *
 * Результат: `eval/results/w9b-<ts>/comparison.json` и `report.md`.
 *
 * Примеры:
 *   bun eval/w9b.ts --dry --cases merge-intervals
 *   bun eval/w9b.ts --cases merge-intervals --repeats 2 --tag pilot
 *   bun eval/w9b.ts --cases all --limit-usd 2.00
 *
 * База `opencode.db` открывается ТОЛЬКО на чтение.
 */

import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { resolveOpencodeBin } from "../tools/opencode-bin"
import { type CaseManifest, type DefectKey, matchDefects, normalizeReport } from "./matcher"
import { mdTable } from "./report"
import {
  SANDBOX_CONFIG_FILE,
  SANDBOX_CONFIG_SCHEMA,
  SANDBOX_LOCALES,
  type SandboxLocale,
  sandboxEnvironment,
} from "./sandbox"

const EVAL_DIR = import.meta.dir
const CASES_DIR = path.join(EVAL_DIR, "cases")
const RESULTS_DIR = path.join(EVAL_DIR, "results")
const KIT_ROOT = path.resolve(EVAL_DIR, "..")
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const DEFAULT_MODEL = "deepseek/deepseek-flash"
const DEFAULT_LIMIT_USD = 1.0
const RUN_TIMEOUT_MS = 12 * 60 * 1000
const ROLES = ["empiric", "invariant"] as const

export type Condition = "kit" | "baseline"
export const CONDITIONS: readonly Condition[] = ["kit", "baseline"]

/** Контракт baseline-отчёта: заменяет финальный абзац `case.md`. */
export const W9B_REPORT_CONTRACT =
  'Контракт отчёта: markdown-отчёт; для каждой находки укажи файл, строку, severity (MAJOR/MINOR), заголовок и evidence. В конце добавь один ```json блок с массивом объектов {"file","line","severity","title","evidence"}. Не изменяй файлы кейса; эксперименты — только во временном каталоге.'

interface Options {
  cases: string[]
  model: string
  repeats: number
  limitUsd: number
  tag: string
  dry: boolean
  conditions: Set<Condition>
  locale: SandboxLocale
}

function usage(): never {
  console.log(
    [
      "bun eval/w9b.ts [options]",
      "  --cases <ids|all>          кейсы через запятую (по умолчанию all)",
      "  --model <provider/model>   модель обоих условий (по умолчанию deepseek/deepseek-flash)",
      "  --repeats <n>              повторов на кейс (целое 1..5, по умолчанию 1)",
      "  --limit-usd <n>            общий стоп-предохранитель по стоимости (по умолчанию 1.00)",
      "  --tag <name>               метка прогона",
      "  --conditions <kit,baseline|both> какие условия запускать (по умолчанию both)",
      "  --locale <ru|en>           локаль промптов песочницы (по умолчанию ru)",
      "  --dry                      напечатать план и выйти",
    ].join("\n"),
  )
  process.exit(1)
}

function parseConditions(value: string): Set<Condition> {
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 1 && parts[0] === "both") return new Set<Condition>(CONDITIONS)
  if (parts.length === 0) {
    console.error("eval/w9b.ts: --conditions ожидает kit,baseline|both")
    usage()
  }
  const result = new Set<Condition>()
  for (const part of parts) {
    if (!CONDITIONS.includes(part as Condition)) {
      console.error(`eval/w9b.ts: неизвестное условие "${part}" (есть: ${CONDITIONS.join(", ")})`)
      usage()
    }
    result.add(part as Condition)
  }
  return result
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    cases: ["all"],
    model: DEFAULT_MODEL,
    repeats: 1,
    limitUsd: DEFAULT_LIMIT_USD,
    tag: "",
    dry: false,
    conditions: new Set<Condition>(CONDITIONS),
    locale: "ru",
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`eval/w9b.ts: ${arg} требует значение`)
        usage()
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--cases":
        options.cases = next()
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
        break
      case "--model":
        options.model = next()
        break
      case "--repeats": {
        const value = Number(next())
        if (!Number.isInteger(value) || value < 1 || value > 5) {
          console.error("eval/w9b.ts: --repeats ожидает целое число 1..5")
          usage()
        }
        options.repeats = value
        break
      }
      case "--limit-usd": {
        const value = Number(next())
        if (!Number.isFinite(value) || value <= 0) {
          console.error("eval/w9b.ts: --limit-usd ожидает положительное число")
          usage()
        }
        options.limitUsd = value
        break
      }
      case "--tag":
        options.tag = next()
        break
      case "--conditions":
        options.conditions = parseConditions(next())
        break
      case "--locale": {
        const value = next()
        if (!SANDBOX_LOCALES.includes(value as SandboxLocale)) {
          console.error(`eval/w9b.ts: --locale ожидает ru|en, получено "${value}"`)
          usage()
        }
        options.locale = value as SandboxLocale
        break
      }
      case "--dry":
        options.dry = true
        break
      default:
        console.error(`eval/w9b.ts: неизвестный аргумент "${arg}"`)
        usage()
    }
  }
  return options
}

function timestamp(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, "0")
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

function tempRoot(): string {
  return process.env.TEMP ?? process.env.TMP ?? path.join(homedir(), "AppData", "Local", "Temp")
}

async function loadManifests(): Promise<Map<string, CaseManifest>> {
  const manifests = new Map<string, CaseManifest>()
  for (const entry of await readdir(CASES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const file = path.join(CASES_DIR, entry.name, "manifest.json")
    if (!existsSync(file)) continue
    const manifest = JSON.parse(await readFile(file, "utf8")) as CaseManifest
    manifests.set(manifest.id, manifest)
  }
  return manifests
}

// ---------------------------------------------------------------------------
// Чистые функции (покрыты test/w9b.test.ts без живых моделей)
// ---------------------------------------------------------------------------

/**
 * Промпт baseline: финальный абзац `Контракт отчёта:` (до конца файла) заменён
 * на markdown-контракт с JSON-блоком. Остальной текст кейса не меняется, чтобы
 * оба условия получали одинаковое задание.
 */
export function baselinePrompt(caseText: string): string {
  const marker = "Контракт отчёта:"
  const at = caseText.lastIndexOf(marker)
  if (at < 0) return caseText
  const eol = caseText.includes("\r\n") ? "\r\n" : "\n"
  return `${caseText.slice(0, at)}${W9B_REPORT_CONTRACT}${eol}`
}

/** Строка `результаты: <dir>` из stdout `eval/run.ts` (run.ts:883). */
export function parseKitResultsDir(stdout: string): string | null {
  const match = /^результаты:\s*(.+?)\s*$/m.exec(stdout)
  return match?.[1] ?? null
}

export interface ParsedStream {
  sessionID: string | null
  text: string
  events: number
  errors: string[]
}

/**
 * JSONL-поток `opencode run --format json`: sessionID первого события и текст
 * всех `part.type === "text"`. Битые строки пропускаются, поток не роняет запись.
 */
export function parseW9bStream(stdout: string): ParsedStream {
  let sessionID: string | null = null
  const texts: string[] = []
  const errors: string[] = []
  let events = 0
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith("{")) continue
    let event: Record<string, unknown>
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      continue
    }
    events += 1
    if (sessionID === null && typeof event.sessionID === "string" && event.sessionID) sessionID = event.sessionID
    const part =
      event.part !== null && typeof event.part === "object" ? (event.part as Record<string, unknown>) : undefined
    if ((event.type === "text" || part?.type === "text") && typeof part?.text === "string") texts.push(part.text)
    if (event.type === "error") {
      const error = event.error as Record<string, unknown> | undefined
      errors.push(typeof error?.message === "string" ? error.message : JSON.stringify(event.error))
    }
  }
  return { sessionID, text: texts.join("\n").trim(), events, errors }
}

export interface W9bFinding {
  file: string | null
  line: number | null
  severity: string | null
  title: string | null
  evidence: string | null
}

export interface FindingsParse {
  findingsParsed: boolean
  findings: W9bFinding[]
}

function textOrNull(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null
}

function lineOrNull(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value)
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return Number(value.trim())
  return null
}

function toFinding(value: unknown): W9bFinding {
  const record = value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {}
  return {
    file: textOrNull(record.file),
    line: lineOrNull(record.line),
    severity: textOrNull(record.severity),
    title: textOrNull(record.title),
    evidence: textOrNull(record.evidence),
  }
}

/**
 * Последний ```json блок ответа: массив находок или объект с `findings`.
 * Отсутствие/битый блок — `findingsParsed: false` (не исключение).
 */
export function extractFindings(text: string): FindingsParse {
  const blocks = [...text.matchAll(/```json\s*([\s\S]*?)```/gi)]
  const block = blocks[blocks.length - 1]?.[1]
  if (block === undefined) return { findingsParsed: false, findings: [] }
  let value: unknown
  try {
    value = JSON.parse(block.trim())
  } catch {
    return { findingsParsed: false, findings: [] }
  }
  let items: unknown[]
  if (Array.isArray(value)) {
    items = value
  } else if (
    value !== null &&
    typeof value === "object" &&
    Array.isArray((value as Record<string, unknown>).findings)
  ) {
    items = (value as Record<string, unknown>).findings as unknown[]
  } else {
    return { findingsParsed: false, findings: [] }
  }
  return { findingsParsed: true, findings: items.map(toFinding) }
}

/** Общий бюджет: перед следующим baseline-запуском накопленное уже достигло лимита. */
export function shouldStopForBudget(spentUsd: number, limitUsd: number): boolean {
  return spentUsd >= limitUsd
}

export interface ConditionMetrics {
  recall: number
  recallMajor: number
  costUsd: number
  durationMs: number
  valid: boolean
  findings: number
  filesModified: boolean
}

export interface KitRoleRun {
  readonly reportValid: boolean
  readonly costUsd: number | null
  readonly durationMs: number
  readonly findings: number
  readonly matched: readonly string[]
  readonly missed?: readonly string[]
  readonly filesModified?: boolean
}

export interface UnionMetrics extends ConditionMetrics {
  matched: string[]
  missed: string[]
  missedMajor: string[]
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function ratio(hit: number, total: number): number {
  return total === 0 ? 1 : round2(hit / total)
}

/**
 * Объединение ролей одной ячейки kit: находка засчитана, если её нашла любая
 * роль; recall/recallMajor считаются по объединению, cost/duration/findings —
 * суммы, valid — все роли валидны.
 */
export function unionKitRuns(runs: readonly KitRoleRun[], defects: readonly DefectKey[]): UnionMetrics {
  const matchedSet = new Set<string>()
  for (const run of runs) for (const id of run.matched) matchedSet.add(id)
  const ids = defects.map((defect) => defect.id)
  const majorIds = defects.filter((defect) => defect.severity === "MAJOR").map((defect) => defect.id)
  const matched = ids.filter((id) => matchedSet.has(id))
  const missed = ids.filter((id) => !matchedSet.has(id))
  const matchedMajor = matched.filter((id) => majorIds.includes(id))
  return {
    recall: ratio(matched.length, ids.length),
    recallMajor: ratio(matchedMajor.length, majorIds.length),
    costUsd: runs.reduce((sum, run) => sum + (run.costUsd ?? 0), 0),
    durationMs: runs.reduce((sum, run) => sum + run.durationMs, 0),
    valid: runs.length > 0 && runs.every((run) => run.reportValid),
    findings: runs.reduce((sum, run) => sum + run.findings, 0),
    filesModified: runs.some((run) => run.filesModified === true),
    matched,
    missed,
    missedMajor: missed.filter((id) => majorIds.includes(id)),
  }
}

export interface MetricsDelta {
  recall: number
  recallMajor: number
  costUsd: number
  durationMs: number
  findings: number
  valid: number
  filesModified: number
}

/** Дельта kit − baseline; без одной из сторон дельты нет. */
export function compareMetrics(kit: ConditionMetrics | null, baseline: ConditionMetrics | null): MetricsDelta | null {
  if (kit === null || baseline === null) return null
  return {
    recall: kit.recall - baseline.recall,
    recallMajor: kit.recallMajor - baseline.recallMajor,
    costUsd: kit.costUsd - baseline.costUsd,
    durationMs: kit.durationMs - baseline.durationMs,
    findings: kit.findings - baseline.findings,
    valid: (kit.valid ? 1 : 0) - (baseline.valid ? 1 : 0),
    filesModified: (kit.filesModified ? 1 : 0) - (baseline.filesModified ? 1 : 0),
  }
}

// ---------------------------------------------------------------------------
// IO: песочницы, хэши, запуск
// ---------------------------------------------------------------------------

async function sha256File(file: string): Promise<string> {
  return createHash("sha256")
    .update(await readFile(file))
    .digest("hex")
}

async function copyBaselineSandbox(manifest: CaseManifest, dir: string): Promise<void> {
  await mkdir(dir, { recursive: true })
  for (const file of manifest.files) {
    const source = path.join(CASES_DIR, manifest.id, file.path)
    const actual = await sha256File(source)
    if (actual !== file.sha256) {
      throw new Error(`sha256 не совпал: ${manifest.id}/${file.path} (${actual} != ${file.sha256})`)
    }
    const target = path.join(dir, file.path)
    await mkdir(path.dirname(target), { recursive: true })
    await cp(source, target)
  }
  // Конфиг пишется принудительно и ПОСЛЕ копирования: manifest-конфиг не может
  // включить плагин в baseline-условии.
  await writeFile(
    path.join(dir, SANDBOX_CONFIG_FILE),
    `${JSON.stringify({ $schema: SANDBOX_CONFIG_SCHEMA, plugins: [] }, null, 2)}\n`,
    "utf8",
  )
}

/** Хэши файлов кейса после прогона: расхождение — сигнал нарушения read-only. */
async function manifestFilesModified(dir: string, manifest: CaseManifest): Promise<boolean> {
  for (const file of manifest.files) {
    const target = path.join(dir, file.path)
    if (!existsSync(target)) return true
    if ((await sha256File(target)) !== file.sha256) return true
  }
  return false
}

async function baselineConfigIsolated(dir: string): Promise<boolean> {
  try {
    const body = JSON.parse(await readFile(path.join(dir, SANDBOX_CONFIG_FILE), "utf8")) as { plugins?: unknown }
    return Array.isArray(body.plugins) && body.plugins.length === 0
  } catch {
    return false
  }
}

interface SpawnResult {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  durationMs: number
}

async function runBaselineOpencode(
  bin: string,
  dir: string,
  model: string,
  prompt: string,
  title: string,
  locale: SandboxLocale,
): Promise<SpawnResult> {
  const started = Date.now()
  const proc = Bun.spawn(
    [bin, "run", "--standalone", "--agent", "build", "-m", model, "--format", "json", "--title", title, prompt],
    {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
      env: sandboxEnvironment(dir, locale),
    },
  )
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try {
      proc.kill()
    } catch {
      // процесс уже завершился
    }
  }, RUN_TIMEOUT_MS)
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout as ReadableStream).text(),
    new Response(proc.stderr as ReadableStream).text(),
  ])
  const exitCode = await proc.exited
  clearTimeout(timer)
  return { stdout, stderr, exitCode, timedOut, durationMs: Date.now() - started }
}

interface SessionStats {
  costUsd: number
  tokensInput: number
  tokensOutput: number
  tokensCacheRead: number
}

/** Копия `readSessionStats` из eval/run.ts: readonly-запрос к `session_v2`. */
function readSessionStats(db: Database, sessionID: string): SessionStats | null {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const row = db
        .query<{ cost: number; tokens_input: number; tokens_output: number; tokens_cache_read: number }, [string]>(
          "SELECT cost, tokens_input, tokens_output, tokens_cache_read FROM session_v2 WHERE id = ?",
        )
        .get(sessionID)
      if (row && (row.cost > 0 || row.tokens_input > 0 || row.tokens_output > 0)) {
        return {
          costUsd: row.cost,
          tokensInput: row.tokens_input,
          tokensOutput: row.tokens_output,
          tokensCacheRead: row.tokens_cache_read,
        }
      }
    } catch {
      // база занята/недоступна — повторим
    }
    Bun.sleepSync(1500)
  }
  return null
}

interface BaselineRecord {
  condition: "baseline"
  case: string
  repeat: number
  model: string
  agent: "build"
  sandbox: string
  sessionID: string | null
  startedAt: string
  durationMs: number
  timedOut: boolean
  exitCode: number | null
  costUsd: number | null
  tokens: { input: number; output: number; cacheRead: number } | null
  reportValid: boolean
  findingsParsed: boolean
  findings: W9bFinding[]
  recall: number
  recallMajor: number
  matched: string[]
  missed: string[]
  missedMajor: string[]
  filesModified: boolean
  pluginIsolation: boolean
  stdoutPath: string | null
  reportPath: string | null
  error: string | null
}

interface BaselineCellInput {
  manifest: CaseManifest
  caseId: string
  repeat: number
  model: string
  sandbox: string
  resultsDir: string
  bin: string
  locale: SandboxLocale
  db: Database | null
}

async function runBaselineCell(input: BaselineCellInput): Promise<BaselineRecord> {
  const { manifest, caseId, repeat, model, sandbox, resultsDir, bin, locale, db } = input
  const artifact = `${caseId}.baseline.r${repeat}`
  const record: BaselineRecord = {
    condition: "baseline",
    case: caseId,
    repeat,
    model,
    agent: "build",
    sandbox,
    sessionID: null,
    startedAt: new Date().toISOString(),
    durationMs: 0,
    timedOut: false,
    exitCode: null,
    costUsd: null,
    tokens: null,
    reportValid: false,
    findingsParsed: false,
    findings: [],
    recall: 0,
    recallMajor: 0,
    matched: [],
    missed: [],
    missedMajor: [],
    filesModified: false,
    pluginIsolation: false,
    stdoutPath: null,
    reportPath: null,
    error: null,
  }
  try {
    await rm(sandbox, { recursive: true, force: true })
    await copyBaselineSandbox(manifest, sandbox)
    const caseText = await readFile(path.join(sandbox, "case.md"), "utf8")
    const run = await runBaselineOpencode(
      bin,
      sandbox,
      model,
      baselinePrompt(caseText),
      `w9b-${caseId}-r${repeat}`,
      locale,
    )
    record.durationMs = run.durationMs
    record.timedOut = run.timedOut
    record.exitCode = run.exitCode

    const stdoutPath = path.join(resultsDir, `${artifact}.raw.jsonl`)
    await writeFile(stdoutPath, run.stdout, "utf8")
    record.stdoutPath = path.basename(stdoutPath)
    if (run.stderr.trim()) console.warn(`  stderr (${run.stderr.length} символов): ${run.stderr.trim().slice(0, 400)}`)

    const parsed = parseW9bStream(run.stdout)
    record.sessionID = parsed.sessionID
    if (parsed.events === 0 && run.stdout.trim() !== "") record.error = "stdout не JSONL"
    else if (parsed.errors.length > 0) record.error = `agent error: ${parsed.errors.join(" | ").slice(0, 500)}`

    const reportPath = path.join(resultsDir, `${artifact}.md`)
    await writeFile(reportPath, parsed.text, "utf8")
    record.reportPath = path.basename(reportPath)

    record.reportValid = run.exitCode === 0 && parsed.text.trim().length > 0 && !run.timedOut
    const found = extractFindings(parsed.text)
    record.findingsParsed = found.findingsParsed
    record.findings = found.findings
    const match = matchDefects(normalizeReport(parsed.text), manifest.defects)
    record.recall = match.recall
    record.recallMajor = match.recallMajor
    record.matched = [...match.matched]
    record.missed = [...match.missed]
    record.missedMajor = [...match.missedMajor]

    if (db && parsed.sessionID) {
      const stats = readSessionStats(db, parsed.sessionID)
      if (stats) {
        record.costUsd = stats.costUsd
        record.tokens = {
          input: stats.tokensInput,
          output: stats.tokensOutput,
          cacheRead: stats.tokensCacheRead,
        }
      }
    }
  } catch (error) {
    record.error = (error as Error).message
    record.durationMs = 0
    console.error(`  ошибка baseline ${caseId} r${repeat}: ${record.error}`)
  }
  record.filesModified = existsSync(sandbox) ? await manifestFilesModified(sandbox, manifest) : false
  record.pluginIsolation = await baselineConfigIsolated(sandbox)
  return record
}

// ---------------------------------------------------------------------------
// Kit subprocess
// ---------------------------------------------------------------------------

interface KitRun {
  runJson: Record<string, unknown>
  resultsDir: string
  stdout: string
  stderr: string
}

function kitArgs(options: Options, caseIds: readonly string[], tag: string): string[] {
  // run.ts принимает --model только как <role>=<model>; `*` — модель всех ролей.
  return [
    path.join(EVAL_DIR, "run.ts"),
    "--cases",
    caseIds.join(","),
    "--roles",
    ROLES.join(","),
    "--model",
    `*=${options.model}`,
    "--repeats",
    String(options.repeats),
    "--limit-usd",
    String(options.limitUsd),
    "--tag",
    `w9b-kit-${tag}`,
    "--locale",
    options.locale,
  ]
}

async function runKit(options: Options, caseIds: readonly string[], tag: string): Promise<KitRun> {
  const command = [process.execPath, ...kitArgs(options, caseIds, tag)]
  console.log(`kit: ${command.join(" ")}`)
  const proc = Bun.spawn(command, { cwd: KIT_ROOT, stdout: "pipe", stderr: "pipe", env: process.env })
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout as ReadableStream).text(),
    new Response(proc.stderr as ReadableStream).text(),
  ])
  const exitCode = await proc.exited
  if (stdout.trim() !== "") console.log(stdout.trimEnd())
  if (exitCode !== 0) {
    throw new Error(`eval/run.ts завершился rc=${exitCode}\n${stderr.trim().slice(-2000)}`)
  }
  const resultsDir = parseKitResultsDir(stdout)
  if (resultsDir === null) throw new Error("eval/run.ts: строка 'результаты: <dir>' не найдена в stdout")
  const runJsonPath = path.join(resultsDir, "run.json")
  if (!existsSync(runJsonPath)) throw new Error(`kit: run.json не найден: ${runJsonPath}`)
  const runJson = JSON.parse(await readFile(runJsonPath, "utf8")) as Record<string, unknown>
  return { runJson, resultsDir, stdout, stderr }
}

interface KitRecord {
  case: string
  role: string
  repeat: number
  reportValid: boolean
  costUsd: number | null
  durationMs: number
  findings: number
  matched: string[]
  missed: string[]
  sandbox: string | null
  filesModified: boolean
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

function extractKitRuns(runJson: Record<string, unknown>): KitRecord[] {
  const runs = Array.isArray(runJson.runs) ? runJson.runs : []
  const records: KitRecord[] = []
  for (const raw of runs) {
    if (raw === null || typeof raw !== "object") continue
    const run = raw as Record<string, unknown>
    if (typeof run.case !== "string" || typeof run.role !== "string") continue
    const repeat = typeof run.repeat === "number" && Number.isInteger(run.repeat) ? run.repeat : 1
    records.push({
      case: run.case,
      role: run.role,
      repeat,
      reportValid: run.reportValid === true,
      costUsd: typeof run.costUsd === "number" ? run.costUsd : null,
      durationMs: typeof run.durationMs === "number" ? run.durationMs : 0,
      findings: typeof run.findings === "number" ? run.findings : 0,
      matched: stringArray(run.matched),
      missed: stringArray(run.missed),
      sandbox: typeof run.sandbox === "string" ? run.sandbox : null,
      filesModified: false,
    })
  }
  return records
}

function kitCellMetrics(
  records: readonly KitRecord[],
  caseId: string,
  repeat: number,
  manifest: CaseManifest,
): ConditionMetrics | null {
  const cell = records.filter((record) => record.case === caseId && record.repeat === repeat)
  if (cell.length === 0) return null
  const roles = cell.map((record) => record.role)
  const union = unionKitRuns(
    cell.map((record) => ({
      reportValid: record.reportValid,
      costUsd: record.costUsd,
      durationMs: record.durationMs,
      findings: record.findings,
      matched: record.matched,
      missed: record.missed,
      filesModified: record.filesModified,
    })),
    manifest.defects,
  )
  const complete = ROLES.every((role) => roles.includes(role))
  return {
    recall: union.recall,
    recallMajor: union.recallMajor,
    costUsd: union.costUsd,
    durationMs: union.durationMs,
    valid: complete && union.valid,
    findings: union.findings,
    filesModified: union.filesModified,
  }
}

function baselineMetrics(record: BaselineRecord): ConditionMetrics {
  return {
    recall: record.recall,
    recallMajor: record.recallMajor,
    costUsd: record.costUsd ?? 0,
    durationMs: record.durationMs,
    valid: record.reportValid,
    findings: record.findings.length,
    filesModified: record.filesModified,
  }
}

// ---------------------------------------------------------------------------
// Сравнение и отчёт
// ---------------------------------------------------------------------------

export interface ComparisonRow {
  case: string
  repeat: number
  kit: ConditionMetrics | null
  baseline: ConditionMetrics | null
  delta: MetricsDelta | null
}

interface SideTotals {
  cells: number
  costUsd: number
  durationMs: number
  findings: number
  recall: number
  recallMajor: number
  validCells: number
  modifiedCells: number
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}

function summarizeRows(rows: readonly ComparisonRow[], side: "kit" | "baseline"): SideTotals {
  const metrics = rows.map((row) => row[side]).filter((value): value is ConditionMetrics => value !== null)
  return {
    cells: metrics.length,
    costUsd: round4(metrics.reduce((sum, value) => sum + value.costUsd, 0)),
    durationMs: metrics.reduce((sum, value) => sum + value.durationMs, 0),
    findings: metrics.reduce((sum, value) => sum + value.findings, 0),
    recall: round4(mean(metrics.map((value) => value.recall))),
    recallMajor: round4(mean(metrics.map((value) => value.recallMajor))),
    validCells: metrics.filter((value) => value.valid).length,
    modifiedCells: metrics.filter((value) => value.filesModified).length,
  }
}

function totalsDelta(kit: SideTotals, baseline: SideTotals): Record<string, number> | null {
  if (kit.cells === 0 || baseline.cells === 0) return null
  return {
    recall: round4(kit.recall - baseline.recall),
    recallMajor: round4(kit.recallMajor - baseline.recallMajor),
    costUsd: round4(kit.costUsd - baseline.costUsd),
    durationMs: kit.durationMs - baseline.durationMs,
    findings: kit.findings - baseline.findings,
    validCells: kit.validCells - baseline.validCells,
    modifiedCells: kit.modifiedCells - baseline.modifiedCells,
  }
}

const DASH = "—"

function fmt(value: number | null, digits: number): string {
  return value === null ? DASH : value.toFixed(digits)
}

function fmtSigned(value: number | null, digits: number, prefix = ""): string {
  if (value === null) return DASH
  const sign = value >= 0 ? "+" : ""
  return `${sign}${prefix}${value.toFixed(digits)}`
}

function yesNo(value: boolean | null): string {
  return value === null ? DASH : value ? "да" : "нет"
}

function renderW9bReport(summary: {
  tag: string
  timestamp: string
  model: string
  locale: SandboxLocale
  cases: readonly string[]
  repeats: number
  conditions: readonly Condition[]
  limitUsd: number
  spentUsd: number
  budgetExceeded: boolean
  kitTotals: SideTotals
  baselineTotals: SideTotals
  rows: readonly ComparisonRow[]
}): string {
  const lines = [
    `# W9b: kit vs single agent — ${summary.tag}`,
    "",
    `- Время: ${summary.timestamp}`,
    `- Модель: ${summary.model}`,
    `- Локаль: ${summary.locale}`,
    `- Кейсы: ${summary.cases.join(", ")}`,
    `- Повторы: ${summary.repeats}`,
    `- Условия: ${summary.conditions.join(", ")}`,
    `- Лимит: $${summary.limitUsd}`,
    `- Потрачено: $${summary.spentUsd.toFixed(4)}${summary.budgetExceeded ? " (остановлен по лимиту)" : ""}`,
    "",
    mdTable(
      [
        "кейс",
        "повтор",
        "kit recall",
        "base recall",
        "Δ recall",
        "kit MAJOR",
        "base MAJOR",
        "Δ MAJOR",
        "kit valid",
        "base valid",
        "kit cost",
        "base cost",
        "Δ cost",
        "kit время",
        "base время",
        "Δ время",
        "kit findings",
        "base findings",
        "Δ findings",
        "kit изменены",
        "base изменены",
      ],
      summary.rows.map((row) => [
        row.case,
        String(row.repeat),
        fmt(row.kit?.recall ?? null, 2),
        fmt(row.baseline?.recall ?? null, 2),
        fmtSigned(row.delta?.recall ?? null, 2),
        fmt(row.kit?.recallMajor ?? null, 2),
        fmt(row.baseline?.recallMajor ?? null, 2),
        fmtSigned(row.delta?.recallMajor ?? null, 2),
        yesNo(row.kit?.valid ?? null),
        yesNo(row.baseline?.valid ?? null),
        fmt(row.kit?.costUsd ?? null, 4),
        fmt(row.baseline?.costUsd ?? null, 4),
        fmtSigned(row.delta?.costUsd ?? null, 4, "$"),
        fmt(row.kit === null ? null : row.kit.durationMs / 1000, 0),
        fmt(row.baseline === null ? null : row.baseline.durationMs / 1000, 0),
        fmtSigned(row.delta === null ? null : row.delta.durationMs / 1000, 0),
        fmt(row.kit?.findings ?? null, 0),
        fmt(row.baseline?.findings ?? null, 0),
        fmtSigned(row.delta?.findings ?? null, 0),
        yesNo(row.kit?.filesModified ?? null),
        yesNo(row.baseline?.filesModified ?? null),
      ]),
    ),
    "",
    "## Итоги",
    "",
    `- recall: kit ${summary.kitTotals.recall.toFixed(2)} vs baseline ${summary.baselineTotals.recall.toFixed(2)} (Δ ${fmtSigned(summary.kitTotals.recall - summary.baselineTotals.recall, 2)})`,
    `- recall MAJOR: kit ${summary.kitTotals.recallMajor.toFixed(2)} vs baseline ${summary.baselineTotals.recallMajor.toFixed(2)} (Δ ${fmtSigned(summary.kitTotals.recallMajor - summary.baselineTotals.recallMajor, 2)})`,
    `- cost: kit $${summary.kitTotals.costUsd.toFixed(4)} vs baseline $${summary.baselineTotals.costUsd.toFixed(4)} (Δ ${fmtSigned(summary.kitTotals.costUsd - summary.baselineTotals.costUsd, 4, "$")})`,
    `- время: kit ${Math.round(summary.kitTotals.durationMs / 1000)}s vs baseline ${Math.round(summary.baselineTotals.durationMs / 1000)}s (Δ ${fmtSigned((summary.kitTotals.durationMs - summary.baselineTotals.durationMs) / 1000, 0)}s)`,
    `- findings: kit ${summary.kitTotals.findings} vs baseline ${summary.baselineTotals.findings} (Δ ${fmtSigned(summary.kitTotals.findings - summary.baselineTotals.findings, 0)})`,
    `- valid: kit ${summary.kitTotals.validCells}/${summary.kitTotals.cells} vs baseline ${summary.baselineTotals.validCells}/${summary.baselineTotals.cells}`,
    `- filesModified: kit ${summary.kitTotals.modifiedCells} vs baseline ${summary.baselineTotals.modifiedCells}`,
    "",
    "Метрики: recall/recall MAJOR — объединение находок ролей kit (`empiric` + `invariant`) против ключа кейса;",
    "baseline — один агент `build` без плагина. `filesModified` — sha256 файлов кейса после прогона.",
    "",
  ]
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function readGitCommit(): string | null {
  try {
    const proc = Bun.spawnSync(["git", "rev-parse", "HEAD"], {
      cwd: KIT_ROOT,
      stdout: "pipe",
      stderr: "ignore",
    })
    if (proc.exitCode !== 0) return null
    const sha = new TextDecoder().decode(proc.stdout).trim()
    return /^[0-9a-f]{40}$/i.test(sha) ? sha : null
  } catch {
    return null
  }
}

async function main(): Promise<void> {
  const options = parseArgs(Bun.argv.slice(2))
  const manifests = await loadManifests()
  const caseIds = (options.cases.includes("all") ? [...manifests.keys()].sort() : options.cases).slice()
  for (const id of caseIds) {
    if (!manifests.has(id)) {
      console.error(`eval/w9b.ts: неизвестный кейс "${id}" (есть: ${[...manifests.keys()].sort().join(", ")})`)
      process.exit(1)
    }
  }

  const ts = timestamp()
  const tag = options.tag || ts
  const resultsDir = path.join(RESULTS_DIR, `w9b-${ts}`)
  const bin = resolveOpencodeBin() ?? "opencode"
  const conditions = CONDITIONS.filter((condition) => options.conditions.has(condition))
  const sandboxRoot = path.join(tempRoot(), "opencode", "eval-runs", `w9b-${ts}`)

  console.log("eval/w9b.ts — benchmark kit vs single agent")
  console.log(`  бинарь:     ${bin}`)
  console.log(`  модель:     ${options.model}`)
  console.log(`  кейсы:      ${caseIds.join(", ")}`)
  console.log(`  условия:    ${conditions.join(", ")}`)
  console.log(`  повторы:    ${options.repeats}`)
  console.log(`  локаль:     ${options.locale}`)
  console.log(`  лимит:      $${options.limitUsd}`)
  console.log(`  песочницы:  ${sandboxRoot}`)
  console.log(`  результаты: ${resultsDir}`)
  if (options.conditions.has("kit"))
    console.log(`  план kit:    ${[process.execPath, ...kitArgs(options, caseIds, tag)].join(" ")}`)
  if (options.conditions.has("baseline")) {
    for (const caseId of caseIds) {
      for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
        console.log(
          `  план baseline: ${caseId} r${repeat} → ${path.join(sandboxRoot, caseId, "baseline", `repeat-${repeat}`)}`,
        )
      }
    }
  }
  if (options.dry) {
    console.log("dry-run: запуск не выполняется.")
    return
  }

  const startedAt = new Date().toISOString()
  await mkdir(resultsDir, { recursive: true })

  let kit: KitRun | null = null
  let kitRecords: KitRecord[] = []
  let kitSpent = 0
  let budgetExceeded = false
  if (options.conditions.has("kit")) {
    kit = await runKit(options, caseIds, tag)
    kitRecords = extractKitRuns(kit.runJson)
    const totals = kit.runJson.totals as Record<string, unknown> | undefined
    kitSpent =
      typeof totals?.costUsd === "number"
        ? totals.costUsd
        : kitRecords.reduce((sum, record) => sum + (record.costUsd ?? 0), 0)
    if (totals?.budgetExceeded === true || shouldStopForBudget(kitSpent, options.limitUsd)) budgetExceeded = true
    // Kit-песочницы остаются на диске: проверяем read-only постфактум.
    for (const record of kitRecords) {
      const manifest = manifests.get(record.case)
      if (manifest && record.sandbox && existsSync(record.sandbox)) {
        record.filesModified = await manifestFilesModified(record.sandbox, manifest)
      }
    }
  }

  const baselineRecords: BaselineRecord[] = []
  let baselineSpent = 0
  if (options.conditions.has("baseline")) {
    let db: Database | null = null
    try {
      db = new Database(DB_PATH, { readonly: true })
    } catch (error) {
      console.error(
        `предупреждение: не удалось открыть ${DB_PATH} readonly (${(error as Error).message}); стоимость не будет собрана`,
      )
    }
    for (const caseId of caseIds) {
      for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
        const spent = kitSpent + baselineSpent
        if (shouldStopForBudget(spent, options.limitUsd)) {
          budgetExceeded = true
          console.warn(`бюджет $${options.limitUsd} исчерпан (потрачено $${spent.toFixed(4)}); baseline остановлен`)
          break
        }
        const manifest = manifests.get(caseId)!
        const sandbox = path.join(sandboxRoot, caseId, "baseline", `repeat-${repeat}`)
        console.log(`\n=== ${caseId} × baseline (${options.model}) — повтор ${repeat}/${options.repeats} ===`)
        const record = await runBaselineCell({
          manifest,
          caseId,
          repeat,
          model: options.model,
          sandbox,
          resultsDir,
          bin,
          locale: options.locale,
          db,
        })
        baselineRecords.push(record)
        baselineSpent += record.costUsd ?? 0
        console.log(
          `  session=${record.sessionID ?? "?"} exit=${record.exitCode} ${record.timedOut ? "TIMEOUT " : ""}` +
            `valid=${record.reportValid} recall=${record.recall} major=${record.recallMajor} ` +
            `findings=${record.findings.length} modified=${record.filesModified} ` +
            `cost=${record.costUsd === null ? "?" : `$${record.costUsd.toFixed(4)}`} ${Math.round(record.durationMs / 1000)}s`,
        )
        if (record.error) console.warn(`  ошибка: ${record.error}`)
      }
      if (shouldStopForBudget(kitSpent + baselineSpent, options.limitUsd)) {
        budgetExceeded = true
        break
      }
    }
    db?.close()
  }

  const rows: ComparisonRow[] = []
  for (const caseId of caseIds) {
    const manifest = manifests.get(caseId)!
    for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
      const kitMetrics = options.conditions.has("kit") ? kitCellMetrics(kitRecords, caseId, repeat, manifest) : null
      const baselineRecord = baselineRecords.find((record) => record.case === caseId && record.repeat === repeat)
      const baseline = baselineRecord ? baselineMetrics(baselineRecord) : null
      rows.push({ case: caseId, repeat, kit: kitMetrics, baseline, delta: compareMetrics(kitMetrics, baseline) })
    }
  }

  const kitTotals = summarizeRows(rows, "kit")
  const baselineTotals = summarizeRows(rows, "baseline")
  const spentUsd = round4(kitSpent + baselineSpent)
  if (shouldStopForBudget(spentUsd, options.limitUsd)) budgetExceeded = true

  const kitProvenance = kit?.runJson.provenance as Record<string, unknown> | undefined
  const comparison = {
    harness: "eval/w9b.ts",
    version: 1,
    tag,
    timestamp: ts,
    startedAt,
    generatedAt: new Date().toISOString(),
    model: options.model,
    locale: options.locale,
    cases: caseIds,
    repeats: options.repeats,
    conditions,
    limitUsd: options.limitUsd,
    spentUsd,
    budgetExceeded,
    opencodeBin: bin,
    commit: readGitCommit(),
    isolation: {
      kit: {
        pluginRef: kitProvenance?.pluginRef ?? null,
        pluginPath: kitProvenance?.pluginPath ?? null,
      },
      baseline: {
        config: { $schema: SANDBOX_CONFIG_SCHEMA, plugins: [] },
        isolatedRuns: baselineRecords.filter((record) => record.pluginIsolation).length,
        runs: baselineRecords.length,
      },
    },
    totals: {
      kit: kitTotals,
      baseline: baselineTotals,
      delta: totalsDelta(kitTotals, baselineTotals),
    },
    kit:
      kit === null
        ? null
        : {
            tag: `w9b-kit-${tag}`,
            resultsDir: kit.resultsDir,
            totals: kit.runJson.totals ?? null,
            runs: kitRecords,
          },
    baseline: { runs: baselineRecords },
    comparison: { rows },
  }
  await writeFile(path.join(resultsDir, "comparison.json"), JSON.stringify(comparison, null, 2), "utf8")
  await writeFile(
    path.join(resultsDir, "report.md"),
    renderW9bReport({
      tag,
      timestamp: ts,
      model: options.model,
      locale: options.locale,
      cases: caseIds,
      repeats: options.repeats,
      conditions,
      limitUsd: options.limitUsd,
      spentUsd,
      budgetExceeded,
      kitTotals,
      baselineTotals,
      rows,
    }),
    "utf8",
  )

  console.log("\n--- итог W9b ---")
  console.log(
    mdTable(
      [
        "кейс",
        "повтор",
        "kit recall",
        "base recall",
        "Δ recall",
        "kit MAJOR",
        "base MAJOR",
        "Δ cost",
        "kit valid",
        "base valid",
      ],
      rows.map((row) => [
        row.case,
        String(row.repeat),
        fmt(row.kit?.recall ?? null, 2),
        fmt(row.baseline?.recall ?? null, 2),
        fmtSigned(row.delta?.recall ?? null, 2),
        fmt(row.kit?.recallMajor ?? null, 2),
        fmt(row.baseline?.recallMajor ?? null, 2),
        fmtSigned(row.delta?.costUsd ?? null, 4, "$"),
        yesNo(row.kit?.valid ?? null),
        yesNo(row.baseline?.valid ?? null),
      ]),
    ),
  )
  console.log(
    `\nсуммарно: kit $${kitTotals.costUsd.toFixed(4)} + baseline $${baselineTotals.costUsd.toFixed(4)} = ` +
      `$${spentUsd.toFixed(4)} / лимит $${options.limitUsd}${budgetExceeded ? " (лимит сработал)" : ""}`,
  )
  console.log(`результаты: ${resultsDir}`)
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(`eval/w9b.ts: ${(error as Error).message}`)
    process.exitCode = 1
  }
}
