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
 * Результат: `eval/results/w9b-<ts>-<safeTag>/comparison.json` и `report.md`
 * (без тега — `w9b-<ts>`).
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
import { checkReport, type JsonSchemaNode, selectReportJson } from "../lib/report-schema"
import { loadSchemas } from "../lib/tools"
import { resolveOpencodeBin } from "../tools/opencode-bin"
import { schemaForRole } from "./derive"
import { type CaseManifest, type DefectKey, matchDefects, normalizeReport } from "./matcher"
import { mdTable } from "./report"
import { runTagDigest, sanitizeRunTag } from "./run"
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

/**
 * Run-id wrapper-каталога W9b: `w9b-<ts>-<safeTag>` (тот же sanitize, что у
 * eval/run.ts); без тега — `w9b-<ts>`. Исходный `--tag` в JSON/отчёт не меняется.
 */
export function wrapperRunId(ts: string, tag: string): string {
  const safeTag = sanitizeRunTag(tag)
  if (safeTag !== "") return `w9b-${ts}-${safeTag}`
  return tag === "" ? `w9b-${ts}` : `w9b-${ts}-${runTagDigest(tag)}`
}

function tempRoot(): string {
  return process.env.TEMP ?? process.env.TMP ?? path.join(homedir(), "AppData", "Local", "Temp")
}

/** `mkdir` без `recursive`: существующий каталог = коллизия run-id, не перезапись. */
async function createW9bRunDir(dir: string): Promise<void> {
  try {
    await mkdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      console.error(
        `run-id collision: каталог результатов уже существует: ${dir}; используйте другой --tag или секунду`,
      )
      process.exit(1)
    }
    throw error
  }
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

/**
 * Остаток общего лимита для следующей роли kit: каждая роль получает
 * `limit - spentSoFar`, а не полный лимит (иначе потолок удваивается).
 */
export function remainingBudget(limitUsd: number, spentUsd: number): number {
  const remaining = limitUsd - spentUsd
  return remaining > 0 ? Math.round(remaining * 10000) / 10000 : 0
}

/**
 * Внешний таймаут одного role-процесса kit: все запланированные кейсы ×
 * повторы, а не только повторы (иначе `--cases all` режется по числу кейсов).
 */
export function kitRoleTimeoutMs(repeats: number, cases: number): number {
  return RUN_TIMEOUT_MS * Math.max(1, repeats) * Math.max(1, cases) + 120_000
}

/** `MAJOR` и `BLOCKER` — блокирующие находки; схемы кейсов пока знают только MAJOR. */
export function isMajorSeverity(value: unknown): boolean {
  if (typeof value !== "string") return false
  const severity = value.toUpperCase()
  return severity === "MAJOR" || severity === "BLOCKER"
}

/** Полный набор severity контракта SGR; всё остальное — неизвестная severity. */
const KNOWN_SEVERITIES = new Set(["MAJOR", "MINOR", "NIT", "BLOCKER"])

/** Все findings несут severity из контракта (`null`/неизвестное — false). */
export function hasKnownSeverities(items: readonly unknown[]): boolean {
  return items.every((item) => {
    if (item === null || typeof item !== "object") return false
    const severity = (item as Record<string, unknown>).severity
    return typeof severity === "string" && KNOWN_SEVERITIES.has(severity.toUpperCase())
  })
}

/** Число блокирующих находок в сыром массиве findings (baseline и SGR). */
export function countMajorFindings(items: readonly unknown[]): number {
  let count = 0
  for (const item of items) {
    if (item === null || typeof item !== "object") continue
    if (isMajorSeverity((item as Record<string, unknown>).severity)) count += 1
  }
  return count
}

/**
 * MAJOR/BLOCKER по baseline-JSON: неизвестная severity делает FP неопределённым
 * (`null`), а не нулём — иначе unknown severity маскируется под «находок нет».
 */
export function baselineMajorFindings(found: { findingsParsed: boolean; findings: readonly unknown[] }): {
  findingsMajor: number | null
  findingsMajorValid: boolean
} {
  if (!found.findingsParsed || !hasKnownSeverities(found.findings)) {
    return { findingsMajor: null, findingsMajorValid: false }
  }
  return { findingsMajor: countMajorFindings(found.findings), findingsMajorValid: true }
}

export interface ConditionMetrics {
  /** `null` для clean-кейса (defects = []): 0/0 — не 1.0. */
  recall: number | null
  recallMajor: number | null
  /** Сумма; `null`, если стоимость хотя бы одной ячейки неизвестна (не 0). */
  costUsd: number | null
  /** `false`, если costUsd неизвестен: суммы/средние с такой ячейкой неполны. */
  costKnown?: boolean
  durationMs: number
  valid: boolean
  findings: number
  /** Только MAJOR/BLOCKER; `null`, если severity не удалось установить. */
  findingsMajor: number | null
  /** Главная метрика clean-кейса; `null` для defect-кейса или неизвестного severity. */
  falsePositives: number | null
  filesModified: boolean
}

export interface KitRoleRun {
  readonly reportValid: boolean
  readonly costUsd: number | null
  readonly durationMs: number
  readonly findings: number
  readonly findingsMajor?: number | null
  readonly matched: readonly string[]
  readonly missed?: readonly string[]
  readonly filesModified?: boolean
  /** Процесс роли убит внешним таймаутом. */
  readonly timedOut?: boolean
  /** Код выхода `eval/run.ts`; не 0 — прогон невалиден. */
  readonly exitCode?: number | null
  /** Ошибка процесса/агента; непустая — прогон невалиден. */
  readonly error?: string | null
}

/** Валидность одной роли kit: отчёт + процесс (timeout/exit/error), не только схема. */
function kitRunValid(run: KitRoleRun): boolean {
  if (!run.reportValid || run.timedOut === true || run.exitCode !== 0) return false
  if (run.error !== undefined && run.error !== null && run.error !== "") return false
  return true
}

export interface UnionMetrics extends ConditionMetrics {
  matched: string[]
  missed: string[]
  missedMajor: string[]
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** 0/0 — N/A (`null`), а не идеальный recall. */
function ratio(hit: number, total: number): number | null {
  return total === 0 ? null : round2(hit / total)
}

/**
 * Объединение ролей одной ячейки kit: находка засчитана, если её нашла любая
 * роль; recall/recallMajor считаются по объединению, cost/duration/findings —
 * суммы, valid — все роли валидны. Для clean-кейса recall = null, а
 * falsePositives = findingsMajor (сумма MAJOR/BLOCKER).
 */
export function unionKitRuns(runs: readonly KitRoleRun[], defects: readonly DefectKey[]): UnionMetrics {
  const matchedSet = new Set<string>()
  for (const run of runs) for (const id of run.matched) matchedSet.add(id)
  const ids = defects.map((defect) => defect.id)
  const majorIds = defects.filter((defect) => defect.severity === "MAJOR").map((defect) => defect.id)
  const matched = ids.filter((id) => matchedSet.has(id))
  const missed = ids.filter((id) => !matchedSet.has(id))
  const matchedMajor = matched.filter((id) => majorIds.includes(id))
  const majorCounts = runs.map((run) => run.findingsMajor)
  const findingsMajor =
    runs.length > 0 && majorCounts.every((value): value is number => typeof value === "number")
      ? majorCounts.reduce((sum, value) => sum + value, 0)
      : null
  const costsKnown = runs.length > 0 && runs.every((run) => typeof run.costUsd === "number")
  return {
    recall: ratio(matched.length, ids.length),
    recallMajor: ratio(matchedMajor.length, majorIds.length),
    costUsd: costsKnown ? runs.reduce((sum, run) => sum + (run.costUsd ?? 0), 0) : null,
    costKnown: costsKnown,
    durationMs: runs.reduce((sum, run) => sum + run.durationMs, 0),
    valid: runs.length > 0 && runs.every(kitRunValid),
    findings: runs.reduce((sum, run) => sum + run.findings, 0),
    findingsMajor,
    falsePositives: defects.length === 0 ? findingsMajor : null,
    filesModified: runs.some((run) => run.filesModified === true),
    matched,
    missed,
    missedMajor: missed.filter((id) => majorIds.includes(id)),
  }
}

export interface MetricsDelta {
  recall: number | null
  recallMajor: number | null
  findingsMajor: number | null
  falsePositives: number | null
  /** `null`, если стоимость одной из сторон неизвестна. */
  costUsd: number | null
  durationMs: number
  findings: number
  valid: number
  filesModified: number
}

function nullableDelta(left: number | null, right: number | null): number | null {
  return left === null || right === null ? null : left - right
}

/** Дельта kit − baseline; без одной из сторон (или с N/A) дельты нет. */
export function compareMetrics(kit: ConditionMetrics | null, baseline: ConditionMetrics | null): MetricsDelta | null {
  if (kit === null || baseline === null) return null
  return {
    recall: nullableDelta(kit.recall, baseline.recall),
    recallMajor: nullableDelta(kit.recallMajor, baseline.recallMajor),
    findingsMajor: nullableDelta(kit.findingsMajor, baseline.findingsMajor),
    falsePositives: nullableDelta(kit.falsePositives, baseline.falsePositives),
    costUsd: nullableDelta(kit.costUsd, baseline.costUsd),
    durationMs: kit.durationMs - baseline.durationMs,
    findings: kit.findings - baseline.findings,
    valid: (kit.valid ? 1 : 0) - (baseline.valid ? 1 : 0),
    filesModified: (kit.filesModified ? 1 : 0) - (baseline.filesModified ? 1 : 0),
  }
}

export interface ReportMajorFindings {
  findingsMajor: number | null
  valid: boolean
  error: string | null
}

/**
 * MAJOR/BLOCKER-находки kit-отчёта: только после `checkReport` (штатная схема
 * роли), затем `selectReportJson`; не regex по тексту. Невалидный/битый отчёт —
 * `findingsMajor: null` и явная ошибка.
 */
export function majorFindingsFromReport(
  reportText: string,
  role: string,
  schemas: ReadonlyMap<string, JsonSchemaNode>,
): ReportMajorFindings {
  const validation = checkReport(reportText, { schemas, expectedSchema: schemaForRole(role) })
  if (!validation.valid) {
    return { findingsMajor: null, valid: false, error: validation.code ?? "invalid report" }
  }
  const selected = selectReportJson(reportText)
  if (!selected.ok) return { findingsMajor: null, valid: false, error: selected.code }
  const value = selected.value
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return { findingsMajor: null, valid: false, error: "report is not an object" }
  }
  const findings = (value as Record<string, unknown>).findings
  const items = Array.isArray(findings) ? findings : []
  if (!hasKnownSeverities(items)) {
    return { findingsMajor: null, valid: false, error: "unknown finding severity" }
  }
  return { findingsMajor: countMajorFindings(items), valid: true, error: null }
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
  clean: boolean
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
  findingsMajor: number | null
  findingsMajorValid: boolean
  falsePositives: number | null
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
    clean: manifest.defects.length === 0,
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
    findingsMajor: null,
    findingsMajorValid: false,
    falsePositives: null,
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
    const major = baselineMajorFindings(found)
    record.findingsMajor = major.findingsMajor
    record.findingsMajorValid = major.findingsMajorValid
    record.falsePositives = record.clean ? record.findingsMajor : null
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

interface KitProcess {
  role: string
  tag: string
  resultsDir: string | null
  runJson: Record<string, unknown> | null
  exitCode: number | null
  timedOut: boolean
  error: string | null
  stderrTail: string | null
}

interface KitRun {
  runJson: Record<string, unknown>
  resultsDir: string | null
  resultsDirs: Record<string, string | null>
  processes: KitProcess[]
  errors: string[]
  ok: boolean
  /** Лимит сработал и хотя бы одна роль/ячейка реально не запущена. */
  budgetExceeded: boolean
}

function kitArgs(
  options: Options,
  caseIds: readonly string[],
  tag: string,
  role: string,
  limitUsd: number = options.limitUsd,
): string[] {
  // run.ts принимает --model только как <role>=<model>; `*` — модель всех ролей.
  return [
    path.join(EVAL_DIR, "run.ts"),
    "--cases",
    caseIds.join(","),
    "--roles",
    role,
    "--model",
    `*=${options.model}`,
    "--repeats",
    String(options.repeats),
    "--limit-usd",
    String(limitUsd),
    "--tag",
    `w9b-kit-${tag}-${role}`,
    "--locale",
    options.locale,
  ]
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

function runRecordKey(run: Record<string, unknown>, index: number): string {
  const caseId = typeof run.case === "string" ? run.case : ""
  const role = typeof run.role === "string" ? run.role : ""
  const repeat = typeof run.repeat === "number" ? run.repeat : 1
  return caseId !== "" && role !== "" ? `${caseId}::${role}::${repeat}` : `invalid::${index}`
}

/**
 * Слить run.json двух role-процессов: `runs` — concat без дублей
 * `case::role::repeat`, `totals` — суммы cost/tokens/runs, planned/executed.
 * Provenance/options/commit берутся из первого доступного run.json.
 */
export function mergeKitRunJson(
  parts: readonly { role: string; runJson: Record<string, unknown> | null }[],
  plannedRuns: number,
): Record<string, unknown> {
  const runs: unknown[] = []
  const seen = new Set<string>()
  let index = 0
  for (const part of parts) {
    const list = Array.isArray(part.runJson?.runs) ? (part.runJson.runs as unknown[]) : []
    for (const raw of list) {
      const key =
        raw !== null && typeof raw === "object"
          ? runRecordKey(raw as Record<string, unknown>, index)
          : `invalid::${index}`
      index += 1
      if (seen.has(key)) continue
      seen.add(key)
      runs.push(raw)
    }
  }
  const base = parts.find((part) => part.runJson !== null)?.runJson ?? {}
  const totals = parts.map((part) => part.runJson?.totals as Record<string, unknown> | undefined)
  const firstLimit = totals.find((value) => typeof value?.budgetLimitUsd === "number")?.budgetLimitUsd
  const costsKnown = totals.length > 0 && totals.every((value) => typeof value?.costUsd === "number")
  return {
    ...base,
    runs,
    roles: parts.map((part) => part.role),
    totals: {
      runs: runs.length,
      // null — стоимость хотя бы одной роли неизвестна; 0 маскировал бы дыру.
      costUsd: costsKnown ? totals.reduce((sum, value) => sum + numberOrZero(value?.costUsd), 0) : null,
      costKnown: costsKnown,
      tokensInput: totals.reduce((sum, value) => sum + numberOrZero(value?.tokensInput), 0),
      tokensOutput: totals.reduce((sum, value) => sum + numberOrZero(value?.tokensOutput), 0),
      validReports: totals.reduce((sum, value) => sum + numberOrZero(value?.validReports), 0),
      budgetLimitUsd: typeof firstLimit === "number" ? firstLimit : 0,
      budgetExceeded: totals.some((value) => value?.budgetExceeded === true),
      plannedRuns,
      executedRuns: runs.length,
    },
  }
}

/** Kit валиден только если оба role-процесса завершились и дали run.json. */
export function kitRunOk(parts: readonly { runJson: Record<string, unknown> | null; error: string | null }[]): boolean {
  return parts.length === ROLES.length && parts.every((part) => part.runJson !== null && part.error === null)
}

async function runKitRole(
  options: Options,
  caseIds: readonly string[],
  tag: string,
  role: string,
  limitUsd: number,
): Promise<KitProcess> {
  const roleTag = `w9b-kit-${tag}-${role}`
  const command = [process.execPath, ...kitArgs(options, caseIds, tag, role, limitUsd)]
  console.log(`kit ${role}: ${command.join(" ")}`)
  let proc: ReturnType<typeof Bun.spawn> | null = null
  try {
    proc = Bun.spawn(command, { cwd: KIT_ROOT, stdout: "pipe", stderr: "pipe", env: process.env })
  } catch (error) {
    return {
      role,
      tag: roleTag,
      resultsDir: null,
      runJson: null,
      exitCode: null,
      timedOut: false,
      error: `spawn failed: ${(error as Error).message}`,
      stderrTail: null,
    }
  }
  let timedOut = false
  // run.ts уже ограничивает каждый прогон 12 минутами; внешний потолок — все
  // кейсы × повторы роли плюс запас на служебные операции.
  const timeoutMs = kitRoleTimeoutMs(options.repeats, caseIds.length)
  const timer = setTimeout(() => {
    timedOut = true
    try {
      proc?.kill()
    } catch {
      // процесс уже завершился
    }
  }, timeoutMs)
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout as ReadableStream).text(),
    new Response(proc.stderr as ReadableStream).text(),
  ])
  const exitCode = await proc.exited
  clearTimeout(timer)
  if (stdout.trim() !== "") console.log(stdout.trimEnd())

  const resultsDir = parseKitResultsDir(stdout)
  let runJson: Record<string, unknown> | null = null
  let error: string | null = null
  if (resultsDir !== null) {
    const runJsonPath = path.join(resultsDir, "run.json")
    if (existsSync(runJsonPath)) {
      try {
        runJson = JSON.parse(await readFile(runJsonPath, "utf8")) as Record<string, unknown>
      } catch (parseError) {
        error = `run.json parse failed: ${(parseError as Error).message}`
      }
    } else {
      error = `run.json not found: ${runJsonPath}`
    }
  }
  if (timedOut) error = `timeout after ${Math.round(timeoutMs / 1000)}s`
  else if (exitCode !== 0) error = `eval/run.ts rc=${exitCode}`
  else if (resultsDir === null) error = "результаты: <dir> not found in stdout"
  else if (runJson === null && error === null) error = "run.json unavailable"
  return {
    role,
    tag: roleTag,
    resultsDir,
    runJson,
    exitCode,
    timedOut,
    error,
    stderrTail: stderr.trim() === "" ? null : stderr.trim().slice(-2000),
  }
}

/** Стоимость role-процесса из его `run.json.totals`; `null` — неизвестна. */
function roleCost(runJson: Record<string, unknown> | null): number | null {
  const totals = runJson?.totals as Record<string, unknown> | undefined
  return typeof totals?.costUsd === "number" && Number.isFinite(totals.costUsd) ? totals.costUsd : null
}

async function runKit(options: Options, caseIds: readonly string[], tag: string): Promise<KitRun> {
  const processes: KitProcess[] = []
  let spentKnown = 0
  let skippedForBudget = false
  for (const role of ROLES) {
    const remaining = remainingBudget(options.limitUsd, spentKnown)
    if (remaining <= 0) {
      skippedForBudget = true
      processes.push({
        role,
        tag: `w9b-kit-${tag}-${role}`,
        resultsDir: null,
        runJson: null,
        exitCode: null,
        timedOut: false,
        error: `budget $${options.limitUsd} exhausted before ${role} (spent $${spentKnown.toFixed(4)})`,
        stderrTail: null,
      })
      continue
    }
    const process = await runKitRole(options, caseIds, tag, role, remaining)
    processes.push(process)
    spentKnown += roleCost(process.runJson) ?? 0
  }
  const plannedRuns = caseIds.length * ROLES.length * options.repeats
  const runJson = mergeKitRunJson(
    processes.map((process) => ({ role: process.role, runJson: process.runJson })),
    plannedRuns,
  )
  const totals = runJson.totals as Record<string, unknown>
  if (typeof totals.budgetLimitUsd !== "number" || totals.budgetLimitUsd === 0) totals.budgetLimitUsd = options.limitUsd
  const resultsDirs = Object.fromEntries(processes.map((process) => [process.role, process.resultsDir]))
  const resultsDir = processes.find((process) => process.resultsDir !== null)?.resultsDir ?? null
  return {
    runJson,
    resultsDir,
    resultsDirs,
    processes,
    errors: processes
      .filter((process): process is KitProcess & { error: string } => process.error !== null)
      .map((process) => `${process.role}: ${process.error}`),
    ok: kitRunOk(processes),
    // Флаг только при реально пропущенных ячейках: run.ts ставит свой при
    // остановке перед job, локальный — при пропуске роли без остатка бюджета.
    budgetExceeded: skippedForBudget || totals.budgetExceeded === true,
  }
}

export interface KitRecord {
  case: string
  role: string
  repeat: number
  reportValid: boolean
  /** Процесс роли убит внешним таймаутом. */
  timedOut: boolean
  /** Код выхода `eval/run.ts`; `null` — процесс не завершился/неизвестен. */
  exitCode: number | null
  /** Ошибка прогона/агента из `run.json`. */
  error: string | null
  /** Код валидации отчёта (`E_*`). */
  validationCode: string | null
  sessionID: string | null
  costUsd: number | null
  durationMs: number
  findings: number
  findingsMajor: number | null
  findingsMajorValid: boolean
  severityError: string | null
  matched: string[]
  missed: string[]
  sandbox: string | null
  filesModified: boolean
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : []
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null
}

export function extractKitRuns(runJson: Record<string, unknown>): KitRecord[] {
  const runs = Array.isArray(runJson.runs) ? runJson.runs : []
  const records: KitRecord[] = []
  const seen = new Set<string>()
  for (const raw of runs) {
    if (raw === null || typeof raw !== "object") continue
    const run = raw as Record<string, unknown>
    if (typeof run.case !== "string" || typeof run.role !== "string") continue
    const repeat = typeof run.repeat === "number" && Number.isInteger(run.repeat) ? run.repeat : 1
    const key = `${run.case}::${run.role}::${repeat}`
    if (seen.has(key)) continue
    seen.add(key)
    records.push({
      case: run.case,
      role: run.role,
      repeat,
      reportValid: run.reportValid === true,
      timedOut: run.timedOut === true,
      exitCode: typeof run.exitCode === "number" ? run.exitCode : null,
      error: stringOrNull(run.error),
      validationCode: stringOrNull(run.validationCode),
      sessionID: stringOrNull(run.sessionID),
      costUsd: typeof run.costUsd === "number" ? run.costUsd : null,
      durationMs: typeof run.durationMs === "number" ? run.durationMs : 0,
      findings: typeof run.findings === "number" ? run.findings : 0,
      findingsMajor: null,
      findingsMajorValid: false,
      severityError: null,
      matched: stringArray(run.matched),
      missed: stringArray(run.missed),
      sandbox: typeof run.sandbox === "string" ? run.sandbox : null,
      filesModified: false,
    })
  }
  return records
}

export function kitCellMetrics(
  records: readonly KitRecord[],
  caseId: string,
  repeat: number,
  manifest: Pick<CaseManifest, "defects">,
  processOk: boolean,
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
      findingsMajor: record.findingsMajor,
      matched: record.matched,
      missed: record.missed,
      filesModified: record.filesModified,
      timedOut: record.timedOut,
      exitCode: record.exitCode,
      error: record.error,
    })),
    manifest.defects,
  )
  const complete = ROLES.every((role) => roles.includes(role))
  const findingsMajor = complete ? union.findingsMajor : null
  return {
    recall: union.recall,
    recallMajor: union.recallMajor,
    costUsd: union.costUsd,
    costKnown: union.costKnown,
    durationMs: union.durationMs,
    valid: processOk && complete && union.valid,
    findings: union.findings,
    findingsMajor,
    falsePositives: manifest.defects.length === 0 ? findingsMajor : null,
    filesModified: union.filesModified,
  }
}

function baselineMetrics(record: BaselineRecord): ConditionMetrics {
  return {
    recall: record.clean ? null : record.recall,
    recallMajor: record.clean ? null : record.recallMajor,
    costUsd: record.costUsd,
    costKnown: record.costUsd !== null,
    durationMs: record.durationMs,
    valid: record.reportValid,
    findings: record.findings.length,
    findingsMajor: record.findingsMajor,
    falsePositives: record.clean ? record.findingsMajor : null,
    filesModified: record.filesModified,
  }
}

// ---------------------------------------------------------------------------
// Сравнение и отчёт
// ---------------------------------------------------------------------------

export interface ComparisonRow {
  case: string
  repeat: number
  /** `manifest.defects.length === 0`: recall N/A, главная метрика — falsePositives. */
  clean: boolean
  kit: ConditionMetrics | null
  baseline: ConditionMetrics | null
  delta: MetricsDelta | null
}

export interface SideTotals {
  /** Валидные клетки, вошедшие в totals. */
  cells: number
  /** Все клетки с метриками (валидные + невалидные). */
  rawCells: number
  /** Клетки, исключённые из totals как невалидные. */
  invalidCells: number
  /** Defect-клетки с определенным recall — база среднего recall. */
  recallCells: number
  /** Clean-клетки с определенным FP — база среднего falsePositives. */
  falsePositiveCells: number
  /** Сумма; `null`, если стоимость хотя бы одной валидной клетки неизвестна. */
  costUsd: number | null
  /** `false` — totals по стоимости неполны (не выдавать частичную сумму за итог). */
  costKnown: boolean
  durationMs: number
  findings: number
  findingsMajor: number | null
  recall: number | null
  recallMajor: number | null
  falsePositives: number | null
  validCells: number
  modifiedCells: number
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000
}

function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}

const meanOrNull = (values: readonly number[]): number | null => (values.length === 0 ? null : round4(mean(values)))

/**
 * Средние recall — только по defect-кейсам, средние FP — только по clean;
 * `null`-метрики N/A в знаменатель не входят (clean recall и defect FP).
 */
export function summarizeRows(rows: readonly ComparisonRow[], side: "kit" | "baseline"): SideTotals {
  const present = rows
    .map((row) => ({ clean: row.clean, metrics: row[side] }))
    .filter((cell): cell is { clean: boolean; metrics: ConditionMetrics } => cell.metrics !== null)
  // Невалидные клетки не входят в comparison totals: иначе упавший прогон
  // добавляет cost/findings/recall в итоги, которые анализатор уже исключает.
  const cells = present.filter((cell) => cell.metrics.valid)
  const recalls = cells
    .filter((cell) => !cell.clean)
    .map((cell) => cell.metrics.recall)
    .filter((value): value is number => value !== null)
  const recallsMajor = cells
    .filter((cell) => !cell.clean)
    .map((cell) => cell.metrics.recallMajor)
    .filter((value): value is number => value !== null)
  const falsePositives = cells
    .filter((cell) => cell.clean)
    .map((cell) => cell.metrics.falsePositives)
    .filter((value): value is number => value !== null)
  const majorCounts = cells.map((cell) => cell.metrics.findingsMajor)
  const costsKnown = cells.length > 0 && cells.every((cell) => typeof cell.metrics.costUsd === "number")
  return {
    cells: cells.length,
    rawCells: present.length,
    invalidCells: present.length - cells.length,
    recallCells: recalls.length,
    falsePositiveCells: falsePositives.length,
    costUsd: costsKnown ? round4(cells.reduce((sum, cell) => sum + (cell.metrics.costUsd ?? 0), 0)) : null,
    costKnown: costsKnown,
    durationMs: cells.reduce((sum, cell) => sum + cell.metrics.durationMs, 0),
    findings: cells.reduce((sum, cell) => sum + cell.metrics.findings, 0),
    findingsMajor:
      cells.length > 0 && majorCounts.every((value): value is number => typeof value === "number")
        ? majorCounts.reduce((sum, value) => sum + value, 0)
        : null,
    recall: meanOrNull(recalls),
    recallMajor: meanOrNull(recallsMajor),
    falsePositives: meanOrNull(falsePositives),
    validCells: cells.length,
    modifiedCells: cells.filter((cell) => cell.metrics.filesModified).length,
  }
}

function totalsDelta(kit: SideTotals, baseline: SideTotals): Record<string, number | null> | null {
  if (kit.cells === 0 || baseline.cells === 0) return null
  return {
    recall: nullableDelta(kit.recall, baseline.recall),
    recallMajor: nullableDelta(kit.recallMajor, baseline.recallMajor),
    findingsMajor: nullableDelta(kit.findingsMajor, baseline.findingsMajor),
    falsePositives: nullableDelta(kit.falsePositives, baseline.falsePositives),
    costUsd: kit.costUsd === null || baseline.costUsd === null ? null : round4(kit.costUsd - baseline.costUsd),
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
  /** `null` — хотя бы одна стоимость неизвестна; частичная сумма не выдаётся за итог. */
  spentUsd: number | null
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
    `- Потрачено: ${summary.spentUsd === null ? "неизвестно (стоимость неполная)" : `$${summary.spentUsd.toFixed(4)}`}${summary.budgetExceeded ? " (остановлен по лимиту)" : ""}`,
    "",
    mdTable(
      [
        "кейс",
        "повтор",
        "clean",
        "kit recall",
        "base recall",
        "Δ recall",
        "kit MAJOR",
        "base MAJOR",
        "Δ MAJOR",
        "kit FP",
        "base FP",
        "Δ FP",
        "kit findings",
        "base findings",
        "kit findingsMajor",
        "base findingsMajor",
        "kit cost",
        "base cost",
        "Δ cost",
        "kit время",
        "base время",
        "Δ время",
        "kit valid",
        "base valid",
        "kit изменены",
        "base изменены",
      ],
      summary.rows.map((row) => [
        row.case,
        String(row.repeat),
        row.clean ? "да" : "нет",
        fmt(row.kit?.recall ?? null, 2),
        fmt(row.baseline?.recall ?? null, 2),
        fmtSigned(row.delta?.recall ?? null, 2),
        fmt(row.kit?.recallMajor ?? null, 2),
        fmt(row.baseline?.recallMajor ?? null, 2),
        fmtSigned(row.delta?.recallMajor ?? null, 2),
        fmt(row.kit?.falsePositives ?? null, 0),
        fmt(row.baseline?.falsePositives ?? null, 0),
        fmtSigned(row.delta?.falsePositives ?? null, 0),
        fmt(row.kit?.findings ?? null, 0),
        fmt(row.baseline?.findings ?? null, 0),
        fmt(row.kit?.findingsMajor ?? null, 0),
        fmt(row.baseline?.findingsMajor ?? null, 0),
        fmt(row.kit?.costUsd ?? null, 4),
        fmt(row.baseline?.costUsd ?? null, 4),
        fmtSigned(row.delta?.costUsd ?? null, 4, "$"),
        fmt(row.kit === null ? null : row.kit.durationMs / 1000, 0),
        fmt(row.baseline === null ? null : row.baseline.durationMs / 1000, 0),
        fmtSigned(row.delta === null ? null : row.delta.durationMs / 1000, 0),
        yesNo(row.kit?.valid ?? null),
        yesNo(row.baseline?.valid ?? null),
        yesNo(row.kit?.filesModified ?? null),
        yesNo(row.baseline?.filesModified ?? null),
      ]),
    ),
    "",
    "## Итоги",
    "",
    `- recall (defect-кейсы, ${summary.kitTotals.recallCells}/${summary.kitTotals.cells}): kit ${fmt(summary.kitTotals.recall, 2)} vs baseline ${fmt(summary.baselineTotals.recall, 2)} (Δ ${fmtSigned(nullableDelta(summary.kitTotals.recall, summary.baselineTotals.recall), 2)})`,
    `- recall MAJOR (defect-кейсы): kit ${fmt(summary.kitTotals.recallMajor, 2)} vs baseline ${fmt(summary.baselineTotals.recallMajor, 2)} (Δ ${fmtSigned(nullableDelta(summary.kitTotals.recallMajor, summary.baselineTotals.recallMajor), 2)})`,
    `- false positives (clean-кейсы, MAJOR/BLOCKER, ${summary.kitTotals.falsePositiveCells}/${summary.kitTotals.cells}): kit ${fmt(summary.kitTotals.falsePositives, 2)} vs baseline ${fmt(summary.baselineTotals.falsePositives, 2)} (Δ ${fmtSigned(nullableDelta(summary.kitTotals.falsePositives, summary.baselineTotals.falsePositives), 2)})`,
    `- findings: kit ${summary.kitTotals.findings} vs baseline ${summary.baselineTotals.findings} (Δ ${fmtSigned(summary.kitTotals.findings - summary.baselineTotals.findings, 0)})`,
    `- findingsMajor (MAJOR/BLOCKER, сумма): kit ${fmt(summary.kitTotals.findingsMajor, 0)} vs baseline ${fmt(summary.baselineTotals.findingsMajor, 0)} (Δ ${fmtSigned(nullableDelta(summary.kitTotals.findingsMajor, summary.baselineTotals.findingsMajor), 0)})`,
    `- cost: kit ${fmt(summary.kitTotals.costUsd, 4)} vs baseline ${fmt(summary.baselineTotals.costUsd, 4)} (Δ ${fmtSigned(nullableDelta(summary.kitTotals.costUsd, summary.baselineTotals.costUsd), 4, "$")})${summary.kitTotals.costKnown && summary.baselineTotals.costKnown ? "" : " (неполно: стоимость неизвестна)"}`,
    `- время: kit ${Math.round(summary.kitTotals.durationMs / 1000)}s vs baseline ${Math.round(summary.baselineTotals.durationMs / 1000)}s (Δ ${fmtSigned((summary.kitTotals.durationMs - summary.baselineTotals.durationMs) / 1000, 0)}s)`,
    `- valid: kit ${summary.kitTotals.validCells}/${summary.kitTotals.rawCells} vs baseline ${summary.baselineTotals.validCells}/${summary.baselineTotals.rawCells} (невалидных: kit ${summary.kitTotals.invalidCells}, baseline ${summary.baselineTotals.invalidCells})`,
    `- filesModified: kit ${summary.kitTotals.modifiedCells} vs baseline ${summary.baselineTotals.modifiedCells}`,
    "",
    "Метрики: recall/recall MAJOR — объединение находок ролей kit (`empiric` + `invariant`) против ключа кейса;",
    "baseline — один агент `build` без плагина. `clean` — `manifest.defects = []`: recall не определён (`—`),",
    "главная метрика clean-кейса — `falsePositives` = число findings с severity MAJOR/BLOCKER (baseline — из JSON-блока,",
    "kit — из SGR-отчётов после `checkReport`). Для defect-кейсов FP не считается (`—`). `findings` — все находки,",
    "`findingsMajor` — только MAJOR/BLOCKER; `filesModified` — sha256 файлов кейса после прогона.",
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
  // Параллельные воркеры с разными тегами не должны делить wrapper-каталог:
  // run-id включает безопасный тег, исходный --tag остаётся в JSON/отчёте.
  const runId = wrapperRunId(ts, options.tag)
  const resultsDir = path.join(RESULTS_DIR, runId)
  const bin = resolveOpencodeBin() ?? "opencode"
  const conditions = CONDITIONS.filter((condition) => options.conditions.has(condition))
  const sandboxRoot = path.join(tempRoot(), "opencode", "eval-runs", runId)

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
  if (options.conditions.has("kit")) {
    for (const role of ROLES) {
      console.log(`  план kit ${role}: ${[process.execPath, ...kitArgs(options, caseIds, tag, role)].join(" ")}`)
    }
  }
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

  if (existsSync(sandboxRoot)) {
    console.error(
      `run-id collision: каталог песочниц уже существует: ${sandboxRoot}; используйте другой --tag или секунду`,
    )
    process.exit(1)
  }

  const startedAt = new Date().toISOString()
  await mkdir(RESULTS_DIR, { recursive: true })
  await createW9bRunDir(resultsDir)

  let kit: KitRun | null = null
  let kitRecords: KitRecord[] = []
  let spentKnown = 0
  let costIncomplete = false
  let budgetExceeded = false
  if (options.conditions.has("kit")) {
    kit = await runKit(options, caseIds, tag)
    for (const error of kit.errors) console.warn(`  kit: ${error}`)
    kitRecords = extractKitRuns(kit.runJson)
    const schemas = await loadSchemas()
    const totals = kit.runJson.totals as Record<string, unknown> | undefined
    if (typeof totals?.costUsd === "number") {
      spentKnown += totals.costUsd
    } else if (kitRecords.length > 0) {
      for (const record of kitRecords) {
        if (record.costUsd === null) costIncomplete = true
        else spentKnown += record.costUsd
      }
    } else {
      costIncomplete = true
    }
    // budgetExceeded выставляется только когда run.ts реально остановился или
    // роль пропущена из-за нулевого остатка, а не просто при spent >= limit.
    budgetExceeded = kit.budgetExceeded
    for (const record of kitRecords) {
      // Каждая роль пишет свой resultsDir; SGR-отчёт ищется там же.
      const roleResultsDir = kit.resultsDirs[record.role] ?? null
      if (!record.reportValid) {
        record.severityError = "report invalid (run.json)"
      } else if (roleResultsDir === null) {
        record.severityError = `resultsDir not found for role ${record.role}`
      } else {
        const reportFile = path.join(roleResultsDir, `${record.case}.${record.role}.r${record.repeat}.md`)
        if (!existsSync(reportFile)) {
          record.severityError = `report not found: ${path.basename(reportFile)}`
        } else {
          const major = majorFindingsFromReport(await readFile(reportFile, "utf8"), record.role, schemas)
          record.findingsMajor = major.findingsMajor
          record.findingsMajorValid = major.findingsMajor !== null
          record.severityError = major.error
        }
      }
      // Kit-песочницы остаются на диске: проверяем read-only постфактум.
      const manifest = manifests.get(record.case)
      if (manifest && record.sandbox && existsSync(record.sandbox)) {
        record.filesModified = await manifestFilesModified(record.sandbox, manifest)
      }
    }
  }

  const baselineRecords: BaselineRecord[] = []
  if (options.conditions.has("baseline")) {
    let db: Database | null = null
    try {
      db = new Database(DB_PATH, { readonly: true })
    } catch (error) {
      console.error(
        `предупреждение: не удалось открыть ${DB_PATH} readonly (${(error as Error).message}); стоимость не будет собрана`,
      )
    }
    const plannedBaseline: { caseId: string; repeat: number }[] = []
    for (const caseId of caseIds) {
      for (let repeat = 1; repeat <= options.repeats; repeat += 1) plannedBaseline.push({ caseId, repeat })
    }
    for (const { caseId, repeat } of plannedBaseline) {
      if (shouldStopForBudget(spentKnown, options.limitUsd)) {
        budgetExceeded = true
        console.warn(`бюджет $${options.limitUsd} исчерпан (потрачено $${spentKnown.toFixed(4)}); baseline остановлен`)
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
      if (record.costUsd === null) costIncomplete = true
      else spentKnown += record.costUsd
      console.log(
        `  session=${record.sessionID ?? "?"} exit=${record.exitCode} ${record.timedOut ? "TIMEOUT " : ""}` +
          `valid=${record.reportValid} recall=${record.clean ? "n/a" : record.recall} ` +
          `major=${record.clean ? "n/a" : record.recallMajor} ` +
          `findings=${record.findings.length} MAJOR/BLOCKER=${record.findingsMajor ?? "?"} ` +
          `modified=${record.filesModified} ` +
          `cost=${record.costUsd === null ? "?" : `$${record.costUsd.toFixed(4)}`} ${Math.round(record.durationMs / 1000)}s`,
      )
      if (record.error) console.warn(`  ошибка: ${record.error}`)
    }
    db?.close()
  }

  const rows: ComparisonRow[] = []
  for (const caseId of caseIds) {
    const manifest = manifests.get(caseId)!
    for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
      const kitMetrics = options.conditions.has("kit")
        ? kitCellMetrics(kitRecords, caseId, repeat, manifest, kit?.ok === true)
        : null
      const baselineRecord = baselineRecords.find((record) => record.case === caseId && record.repeat === repeat)
      const baseline = baselineRecord ? baselineMetrics(baselineRecord) : null
      rows.push({
        case: caseId,
        repeat,
        clean: manifest.defects.length === 0,
        kit: kitMetrics,
        baseline,
        delta: compareMetrics(kitMetrics, baseline),
      })
    }
  }

  const kitTotals = summarizeRows(rows, "kit")
  const baselineTotals = summarizeRows(rows, "baseline")
  // Частичная сумма не выдаётся за потраченное: null + costKnown=false.
  const spentUsd = costIncomplete ? null : round4(spentKnown)

  const kitProvenance = kit?.runJson.provenance as Record<string, unknown> | undefined
  const comparison = {
    harness: "eval/w9b.ts",
    version: 2,
    tag,
    timestamp: ts,
    startedAt,
    generatedAt: new Date().toISOString(),
    model: options.model,
    locale: options.locale,
    cases: caseIds,
    cleanCases: caseIds.filter((caseId) => manifests.get(caseId)!.defects.length === 0),
    repeats: options.repeats,
    conditions,
    limitUsd: options.limitUsd,
    spentUsd,
    costKnown: !costIncomplete,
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
            resultsDirs: kit.resultsDirs,
            totals: kit.runJson.totals ?? null,
            plannedRuns: caseIds.length * ROLES.length * options.repeats,
            executedRuns: kitRecords.length,
            ok: kit.ok,
            errors: kit.errors,
            processes: kit.processes.map((process) => ({
              role: process.role,
              tag: process.tag,
              resultsDir: process.resultsDir,
              exitCode: process.exitCode,
              timedOut: process.timedOut,
              error: process.error,
              stderrTail: process.stderrTail,
            })),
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
        "clean",
        "kit recall",
        "base recall",
        "Δ recall",
        "kit FP",
        "base FP",
        "Δ FP",
        "kit MAJOR",
        "base MAJOR",
        "Δ cost",
        "kit valid",
        "base valid",
      ],
      rows.map((row) => [
        row.case,
        String(row.repeat),
        row.clean ? "да" : "нет",
        fmt(row.kit?.recall ?? null, 2),
        fmt(row.baseline?.recall ?? null, 2),
        fmtSigned(row.delta?.recall ?? null, 2),
        fmt(row.kit?.falsePositives ?? null, 0),
        fmt(row.baseline?.falsePositives ?? null, 0),
        fmtSigned(row.delta?.falsePositives ?? null, 0),
        fmt(row.kit?.recallMajor ?? null, 2),
        fmt(row.baseline?.recallMajor ?? null, 2),
        fmtSigned(row.delta?.costUsd ?? null, 4, "$"),
        yesNo(row.kit?.valid ?? null),
        yesNo(row.baseline?.valid ?? null),
      ]),
    ),
  )
  console.log(
    `\nсуммарно: kit ${fmt(kitTotals.costUsd, 4)} + baseline ${fmt(baselineTotals.costUsd, 4)} = ` +
      `${spentUsd === null ? "неизвестно" : `$${spentUsd.toFixed(4)}`} / лимит $${options.limitUsd}${budgetExceeded ? " (лимит сработал)" : ""}`,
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
