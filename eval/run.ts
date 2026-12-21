#!/usr/bin/env bun
/**
 * eval/run.ts — регрессионный стенд аудиторского контура.
 *
 * На каждый (кейс, роль): свежая песочница с артефактами кейса (без ключа дефектов),
 * последовательный запуск живой роли плагина через `opencode run --format json`,
 * разбор SGR-отчёта штатным валидатором (`lib/report-schema.ts`), матчинг находок с
 * ключом кейса (`eval/matcher.ts`) и сохранение машинного результата + человекочитаемого
 * отчёта.
 *
 * Примеры:
 *   bun eval/run.ts --dry
 *   bun eval/run.ts --cases all --tag deepseek-baseline-2026-10-15 --baseline eval/baselines/deepseek-2026-10-15.json
 *   bun eval/run.ts --cases parse-duration --roles empiric --model empiric=deepseek/deepseek-flash
 *   bun eval/run.ts --cases all --gate --baseline eval/baselines/deepseek-2026-10-15.json
 *
 * База `opencode.db` открывается ТОЛЬКО на чтение (стоимость/токены сессии).
 */

import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { cp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import type { JsonSchemaNode } from "../lib/report-schema"
import { TEAM_METADATA_KEY } from "../lib/team/types"
import { loadSchemas } from "../lib/tools"
import { resolveOpencodeBin } from "../tools/opencode-bin"
import { deriveMetrics } from "./derive"
import {
  aggregateGateRuns,
  aggregateRuns,
  type GateRun,
  gateCompleteness,
  gateProvenanceFailures,
  gateRunScopeFailures,
} from "./gate"
import type { CaseManifest, MatchResult } from "./matcher"
import { mdTable, type ReportComparison, type ReportSummary, renderRunReport, runTableRows } from "./report"
import {
  generationProvenance,
  type PluginSource,
  resolvePluginSource,
  SANDBOX_LOCALE_VALUES,
  SANDBOX_LOCALES,
  type SandboxConfigOptions,
  type SandboxLocale,
  sandboxEnvironment,
  writeSandboxConfig,
} from "./sandbox"
import {
  deriveTeamMetrics,
  readTeamMetrics,
  readTeamTelemetry,
  type TeamMetrics,
  type TeamTelemetry,
} from "./team-metrics"

const EVAL_DIR = import.meta.dir
const CASES_DIR = path.join(EVAL_DIR, "cases")
const RESULTS_DIR = path.join(EVAL_DIR, "results")
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const DEFAULT_MODEL = "deepseek/deepseek-flash"
const DEFAULT_LIMIT_USD = 0.3
const RUN_TIMEOUT_MS = 12 * 60 * 1000

/**
 * Бинарь `opencode` для спавна (общий резолвер `tools/opencode-bin.ts`).
 *
 * На Windows `Bun.spawn` отказывается передавать аргумент с символами cmd.exe
 * (`, (`, `)`, `"`, переводы строк — а бриф многострочный) в `.cmd`-обёртку npm,
 * поэтому резолвер спускается к настоящему `opencode.exe`. Переопределения:
 * `OPENCODE_BIN` (общий) и исторический `EVAL_OPENCODE_BIN`.
 */
const OPENCODE_BIN = resolveOpencodeBin() ?? "opencode"
const KIT_ROOT = path.resolve(EVAL_DIR, "..")
const HOST_VERSION_TIMEOUT_MS = 10_000

interface Options {
  cases: string[]
  roles: string[]
  models: Map<string, string>
  limitUsd: number
  tag: string
  dry: boolean
  gate: boolean
  /** Explicit opt-in: a subset of the baseline cells may be gated (warning only). */
  allowSubset: boolean
  /** Explicit opt-in for a historical baseline with stale `locale`/`promptHashes`. */
  allowStaleProvenance: boolean
  repeats: number
  baseline?: string
  plugin: string
  /** Locale of the evaluated agent prompts and of the sandbox environment. */
  locale: SandboxLocale
  /** Request-body generation overlay passed to sandbox agents (host CLI has no flags). */
  temperature?: number
  seed?: number
}

function usage(): never {
  console.log(
    [
      "bun eval/run.ts [options]",
      "  --cases <ids|all>              кейсы через запятую (по умолчанию all)",
      "  --roles <r1,r2>                роли через запятую (по умолчанию empiric,invariant)",
      "  --model <role>=<provider/model> переопределить модель роли (можно несколько раз)",
      "  --limit-usd <n>                стоп-предохранитель по суммарной стоимости (по умолчанию 0.30)",
      "  --repeats <n>                  повторов на ячейку (целое 1..5, по умолчанию 1)",
      "  --tag <name>                   метка прогона",
      "  --baseline <path>              сохранить (файла нет) или сравнить (файл есть) JSON-итог",
      "  --plugin <path|spec>           плагин под тестом (по умолчанию этот checkout; EVAL_PLUGIN_PATH)",
      "  --locale <ru|en>               локаль промптов и окружения песочницы (по умолчанию ru)",
      "  --temperature <n>              temperature через agents.<role>.request.body песочницы (число ≥0)",
      "  --seed <n>                     seed через agents.<role>.request.body песочницы (целое)",
      "  --gate                         после прогона сравнить с baseline и выйти с rc=1 при регрессии",
      "  --allow-subset                 с --gate: неисполненные ячейки baseline — warning, не fail",
      "  --allow-stale-provenance       с --gate: расхождение provenance исторического baseline — warning, не fail",
      "  --dry                          напечатать план и выйти",
    ].join("\n"),
  )
  process.exit(1)
}

function parseArgs(argv: string[]): Options {
  const models = new Map<string, string>()
  const options: Options = {
    cases: ["all"],
    roles: ["empiric", "invariant"],
    models,
    limitUsd: DEFAULT_LIMIT_USD,
    tag: "",
    dry: false,
    gate: false,
    allowSubset: false,
    allowStaleProvenance: false,
    repeats: 1,
    plugin: process.env.EVAL_PLUGIN_PATH?.trim() || KIT_ROOT,
    locale: "ru",
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`eval/run.ts: ${arg} требует значение`)
        usage()
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--cases":
        options.cases = next()
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
        break
      case "--roles":
        options.roles = next()
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
        break
      case "--model": {
        const value = next()
        const eq = value.indexOf("=")
        if (eq <= 0) {
          console.error(`eval/run.ts: --model ожидает <role>=<provider/model>, получено "${value}"`)
          usage()
        }
        models.set(value.slice(0, eq), value.slice(eq + 1))
        break
      }
      case "--limit-usd": {
        const value = Number(next())
        if (!Number.isFinite(value) || value <= 0) {
          console.error(`eval/run.ts: --limit-usd ожидает положительное число`)
          usage()
        }
        options.limitUsd = value
        break
      }
      case "--repeats": {
        const value = Number(next())
        if (!Number.isInteger(value) || value < 1 || value > 5) {
          console.error(`eval/run.ts: --repeats ожидает целое число 1..5`)
          usage()
        }
        options.repeats = value
        break
      }
      case "--tag":
        options.tag = next()
        break
      case "--baseline":
        options.baseline = next()
        break
      case "--plugin":
        options.plugin = next()
        break
      case "--locale": {
        const value = next()
        if (!SANDBOX_LOCALES.includes(value as SandboxLocale)) {
          console.error(`eval/run.ts: --locale ожидает ru|en, получено "${value}"`)
          usage()
        }
        options.locale = value as SandboxLocale
        break
      }
      case "--temperature": {
        const raw = next()
        const value = Number(raw)
        if (raw.trim() === "" || !Number.isFinite(value) || value < 0) {
          console.error(`eval/run.ts: --temperature ожидает число ≥0, получено "${raw}"`)
          usage()
        }
        options.temperature = value
        break
      }
      case "--seed": {
        const raw = next()
        const value = Number(raw)
        if (raw.trim() === "" || !Number.isInteger(value)) {
          console.error(`eval/run.ts: --seed ожидает целое число, получено "${raw}"`)
          usage()
        }
        options.seed = value
        break
      }
      case "--gate":
        options.gate = true
        break
      case "--allow-subset":
        options.allowSubset = true
        break
      case "--allow-stale-provenance":
        options.allowStaleProvenance = true
        break
      case "--dry":
        options.dry = true
        break
      default:
        console.error(`eval/run.ts: неизвестный аргумент "${arg}"`)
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

const RUN_ID_TAG_MAX = 40
const RUN_ID_HASH_LEN = 8

/**
 * Короткий детерминированный хэш полного raw-тега (8 hex sha256). Нужен там,
 * где путь теряет часть тега: после 40-символьного префикса или когда тег
 * целиком состоит из не-ASCII/пунктуации. Одинаковые префиксы длинных тегов
 * (`...-empiric`/`...-invariant`, `s1`/`s2`) остаются различимыми.
 */
export function runTagDigest(tag: string): string {
  return createHash("sha256").update(tag, "utf8").digest("hex").slice(0, RUN_ID_HASH_LEN)
}

/** `--tag` → безопасный сегмент пути: lowercase, `[a-z0-9-]`, без краевых дефисов. */
export function sanitizeRunTag(tag: string): string {
  const full = tag
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  if (full.length <= RUN_ID_TAG_MAX) return full
  const prefix = full.slice(0, RUN_ID_TAG_MAX).replace(/-+$/g, "")
  return `${prefix}-${runTagDigest(tag)}`
}

/**
 * Run-id каталога результатов и песочниц: `<ts>-<safeTag>`; без тега — `<ts>`.
 * Тег остаётся в JSON/provenance без изменений, меняется только путь.
 */
export function makeRunId(ts: string, tag: string): string {
  const safeTag = sanitizeRunTag(tag)
  if (safeTag !== "") return `${ts}-${safeTag}`
  return tag === "" ? ts : `${ts}-${runTagDigest(tag)}`
}

/**
 * Создать каталог прогона, не перезаписывая существующий: `mkdir` без
 * `recursive` падает на `EEXIST`. Коллизия run-id (та же секунда + тот же
 * префикс тега) обязана остановить прогон, а не смешать чужие сэмплы.
 */
async function createRunDir(dir: string, what: string): Promise<void> {
  try {
    await mkdir(dir)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      console.error(`run-id collision: ${what} уже существует: ${dir}; используйте другой --tag или секунду`)
      process.exit(1)
    }
    throw error
  }
}

async function loadManifests(): Promise<Map<string, CaseManifest>> {
  const { readdir } = await import("node:fs/promises")
  const entries = await readdir(CASES_DIR, { withFileTypes: true })
  const manifests = new Map<string, CaseManifest>()
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const file = path.join(CASES_DIR, entry.name, "manifest.json")
    if (!existsSync(file)) continue
    const manifest = JSON.parse(await readFile(file, "utf8")) as CaseManifest
    manifests.set(manifest.id, manifest)
  }
  return manifests
}

function modelFor(options: Options, role: string): string {
  return options.models.get(role) ?? options.models.get("*") ?? DEFAULT_MODEL
}

/** Baseline path as written in `--baseline`: absolute stays, relative resolves from the kit root. */
function resolveBaselinePath(value: string): string {
  return path.isAbsolute(value) ? value : path.join(EVAL_DIR, "..", value)
}

/** Sandbox of one repeat: the repeat number is part of the path, so repeats never share state. */
function sandboxPath(runRoot: string, caseId: string, role: string, repeat: number): string {
  return path.join(runRoot, caseId, role, `repeat-${repeat}`)
}

/** `package.json` version of the kit under test. */
async function readPluginVersion(): Promise<string | null> {
  try {
    const manifest = JSON.parse(await readFile(path.join(KIT_ROOT, "package.json"), "utf8")) as {
      version?: unknown
    }
    return typeof manifest.version === "string" ? manifest.version : null
  } catch {
    return null
  }
}

/** HEAD commit of the checkout, `null` outside a git checkout. */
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

/** `opencode --version` of the resolved binary; `null` when absent or over the timeout. */
async function readHostVersion(): Promise<string | null> {
  try {
    const proc = Bun.spawn([OPENCODE_BIN, "--version"], { stdout: "pipe", stderr: "pipe" })
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      try {
        proc.kill()
      } catch {
        // already exited
      }
    }, HOST_VERSION_TIMEOUT_MS)
    const [stdout] = await Promise.all([
      new Response(proc.stdout as ReadableStream).text(),
      new Response(proc.stderr as ReadableStream).text(),
    ])
    const exitCode = await proc.exited
    clearTimeout(timer)
    if (timedOut || exitCode !== 0) return null
    return (
      stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? null
    )
  } catch {
    return null
  }
}

/** SHA-256 of every `agents/<locale>/*.md` prompt, sorted `path → hash`. */
async function promptHashes(locale: SandboxLocale): Promise<Record<string, string>> {
  const directory = path.join(KIT_ROOT, "agents", locale)
  const names = (await readdir(directory)).filter((name) => name.endsWith(".md")).sort()
  const hashes: Record<string, string> = {}
  for (const name of names) {
    hashes[`agents/${locale}/${name}`] = createHash("sha256")
      .update(await readFile(path.join(directory, name)))
      .digest("hex")
  }
  return hashes
}

/**
 * Provenance block of `run.json` and a fresh baseline: what code, host and prompts
 * produced these metrics. `relabeled: false` keeps the historical baseline contract;
 * every network-free fact is collected locally (only `opencode --version` is spawned).
 */
async function buildProvenance(
  options: Options,
  caseIds: readonly string[],
  tag: string,
  runId: string,
  plugin: PluginSource,
): Promise<Record<string, unknown>> {
  const [pluginVersion, hostVersion, hashes] = await Promise.all([
    readPluginVersion(),
    readHostVersion(),
    promptHashes(options.locale),
  ])
  return {
    relabeled: false,
    origin: `fresh run ${runId} (tag ${tag})`,
    source: `eval/results/${runId}/`,
    pluginVersion,
    pluginRef: plugin.ref,
    pluginPath: plugin.path,
    commit: readGitCommit(),
    hostVersion,
    locale: options.locale,
    ...generationProvenance(options.temperature, options.seed),
    models: Object.fromEntries(options.roles.map((role) => [role, modelFor(options, role)])),
    roles: options.roles,
    cases: caseIds,
    promptHashes: hashes,
    generatedAt: new Date().toISOString(),
  }
}

interface RunRecord {
  case: string
  role: string
  model: string
  sandbox: string
  sessionID: string | null
  startedAt: string
  durationMs: number
  timedOut: boolean
  exitCode: number | null
  costUsd: number | null
  tokens: { input: number; output: number; cacheRead: number } | null
  team?: TeamMetrics | null
  reportValid: boolean
  reportSchema: string | null
  validationCode: string | null
  validationErrors: string[]
  warnings: string[]
  findings: number
  recall: number
  recallMajor: number
  repeat: number
  matched: string[]
  missed: string[]
  missedMajor: string[]
  detail: MatchResult["details"]
  unmatched: { id: string; severity: string; text: string }[]
  stdoutPath: string | null
  reportPath: string | null
  error: string | null
}

interface RunTotals {
  runs: number
  costUsd: number
  tokensInput: number
  tokensOutput: number
  validReports: number
  budgetLimitUsd: number
  budgetExceeded: boolean
}

/** Loose run record as stored in `run.json`/baseline (history may lack fields). */
interface GateRunSource {
  readonly case?: unknown
  readonly role?: unknown
  readonly reportValid?: unknown
  readonly recall?: unknown
  readonly recallMajor?: unknown
  readonly costUsd?: unknown
  readonly team?: unknown
}

function toGateRun(run: GateRunSource): GateRun {
  const team = readTeamMetrics(run.team)
  return {
    case: String(run.case),
    role: String(run.role),
    reportValid: run.reportValid === true,
    recall: typeof run.recall === "number" ? run.recall : 0,
    recallMajor: typeof run.recallMajor === "number" ? run.recallMajor : 0,
    costUsd: typeof run.costUsd === "number" ? run.costUsd : undefined,
    ...(team === undefined ? {} : { team }),
  }
}

/**
 * Sandbox = manifest artifacts + `opencode.json` pointing at the plugin under
 * test. Without that config `opencode run` would pick the global config and the
 * published package, so the eval would measure the wrong code. A config copied
 * from the manifest is kept as is (and warned about), never overwritten.
 */
async function copySandbox(
  manifest: CaseManifest,
  dir: string,
  plugin: PluginSource,
  configOptions: SandboxConfigOptions,
): Promise<void> {
  await mkdir(dir, { recursive: true })
  for (const file of manifest.files) {
    await cp(path.join(CASES_DIR, manifest.id, file.path), path.join(dir, file.path))
  }
  const config = await writeSandboxConfig(dir, plugin.path ?? plugin.ref, plugin.ref, configOptions)
  if (config.status === "kept") {
    console.warn(`  opencode.json из манифеста сохранён как есть (${config.path}); конфиг плагина не записан`)
  }
}

interface SpawnResult {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
  durationMs: number
}

async function runOpencode(
  dir: string,
  role: string,
  model: string,
  prompt: string,
  title: string,
  locale: SandboxLocale,
): Promise<SpawnResult> {
  const started = Date.now()
  const proc = Bun.spawn(
    [
      OPENCODE_BIN,
      "run",
      // Фоновый сервис держит глобальный конфиг: он загружает опубликованный
      // плагин рядом с HEAD, и агенты глобального побеждают (проверено
      // `debug agents`). `--standalone` поднимает приватный сервер, а
      // `OPENCODE_CONFIG_DIR` убирает глобальный конфиг из его источников —
      // остаётся только `opencode.json` песочницы.
      "--standalone",
      "--agent",
      role,
      "-m",
      model,
      "--format",
      "json",
      "--title",
      title,
      prompt,
    ],
    {
      cwd: dir,
      stdout: "pipe",
      stderr: "pipe",
      // `cwd` задаёт рабочий каталог процесса, но OpenCode определяет локацию сессии
      // по `PWD`; без этой переменной агент попадает в каталог сервиса (репозиторий),
      // а не в песочницу. `OPENCODE_CONFIG_DIR` = песочница: её `opencode.json`
      // становится единственным конфигом, глобальный плагин не подмешивается;
      // `LANG`/`LC_ALL`/`LC_MESSAGES` фиксируют локаль промптов песочницы.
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
  tokensCacheWrite: number
  childCostUsd: number
  /** Raw coordination counters published by the Team core in session metadata. */
  teamTelemetry?: TeamTelemetry
}

/** Team telemetry block of a `session_v2.metadata` JSON text (`orchestrator.uni.team`). */
function readTeamTelemetryFromMetadata(raw: unknown): TeamTelemetry | undefined {
  if (raw === undefined || raw === null) return undefined
  try {
    const metadata: unknown = typeof raw === "string" ? JSON.parse(raw) : raw
    if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return undefined
    return readTeamTelemetry((metadata as Record<string, unknown>)[TEAM_METADATA_KEY])
  } catch {
    return undefined
  }
}

function readSessionStats(db: Database, sessionID: string): SessionStats | null {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const row = db
        .query<
          {
            cost: number
            tokens_input: number
            tokens_output: number
            tokens_cache_read: number
            tokens_cache_write: number
            metadata: string | null
          },
          [string]
        >(
          "SELECT cost, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, metadata FROM session_v2 WHERE id = ?",
        )
        .get(sessionID)
      if (row && (row.cost > 0 || row.tokens_input > 0 || row.tokens_output > 0)) {
        let childCostUsd = 0
        try {
          const children = db
            .query<{ cost: number | null }, [string]>("SELECT SUM(cost) AS cost FROM session_v2 WHERE parent_id = ?")
            .get(sessionID)
          childCostUsd = children?.cost ?? 0
        } catch {
          childCostUsd = 0
        }
        const teamTelemetry = readTeamTelemetryFromMetadata(row.metadata)
        return {
          costUsd: row.cost,
          tokensInput: row.tokens_input,
          tokensOutput: row.tokens_output,
          tokensCacheRead: row.tokens_cache_read,
          tokensCacheWrite: row.tokens_cache_write ?? 0,
          childCostUsd,
          ...(teamTelemetry === undefined ? {} : { teamTelemetry }),
        }
      }
    } catch {
      // база занята/недоступна — повторим
    }
    Bun.sleepSync(1500)
  }
  return null
}

function parseEventStream(stdout: string): {
  sessionID: string | null
  text: string
  errors: string[]
  events: number
} {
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
    if (event.type === "text") {
      const part = event.part as Record<string, unknown> | undefined
      if (part && typeof part.text === "string") texts.push(part.text)
    }
    if (event.type === "error") {
      const error = event.error as Record<string, unknown> | undefined
      errors.push(typeof error?.message === "string" ? error.message : JSON.stringify(event.error))
    }
  }
  return { sessionID, text: texts.join("\n").trim(), errors, events }
}

/**
 * Итог прогона с полем `provenance` сразу после `startedAt` — позиция и форма
 * совпадают с тремя историческими базлайнами (контракт см. `eval/README.md`).
 * `relabeled: false` — свежий прогон, метки ролей не перелейблены.
 */
function withProvenance(summary: ReportSummary, provenance: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(summary as unknown as Record<string, unknown>)) {
    out[key] = value
    if (key === "startedAt") out.provenance = provenance
  }
  if (!("provenance" in out)) out.provenance = provenance
  return out
}

async function main(): Promise<void> {
  const options = parseArgs(Bun.argv.slice(2))
  const plugin = resolvePluginSource(options.plugin)
  // The flag only relaxes the gate's provenance rule: outside `--gate` it has
  // nothing to relax, so it is reported and ignored instead of changing a run.
  if (options.allowStaleProvenance && !options.gate) {
    console.warn("eval/run.ts: --allow-stale-provenance без --gate игнорируется")
  }
  if (options.allowSubset && !options.gate) {
    console.warn("eval/run.ts: --allow-subset без --gate игнорируется")
  }
  if (options.gate) {
    if (options.dry) {
      console.error("eval/run.ts: --gate несовместим с --dry: сравнивать нечего, прогон не выполняется")
      process.exit(1)
    }
    if (!options.baseline) {
      console.error("eval/run.ts: --gate требует --baseline с существующим файлом")
      process.exit(1)
    }
    const baselinePath = resolveBaselinePath(options.baseline)
    if (!existsSync(baselinePath)) {
      console.error(`eval/run.ts: --gate: baseline не найден: ${baselinePath}`)
      process.exit(1)
    }
  }
  const manifests = await loadManifests()
  const caseIds = options.cases.includes("all") ? [...manifests.keys()] : options.cases
  for (const id of caseIds) {
    if (!manifests.has(id)) {
      console.error(`eval/run.ts: неизвестный кейс "${id}" (есть: ${[...manifests.keys()].join(", ")})`)
      process.exit(1)
    }
  }

  const ts = timestamp()
  const tag = options.tag || `run-${ts}`
  // Параллельные воркеры с разными тегами не должны делить results/sandbox:
  // run-id включает безопасный тег, JSON/provenance сохраняют исходный --tag.
  const runId = makeRunId(ts, options.tag)
  const runRoot = path.join(
    process.env.TEMP ?? process.env.TMP ?? path.join(homedir(), "AppData", "Local", "Temp"),
    "opencode",
    "eval-runs",
    runId,
  )

  console.log(`eval/run.ts — стенд аудиторского контура`)
  console.log(`  бинарь:     ${OPENCODE_BIN}`)
  console.log(`  плагин:     ${plugin.ref}`)
  if (plugin.path !== null) console.log(`  путь:       ${plugin.path}`)
  console.log(`  тег:        ${tag}`)
  console.log(`  кейсы:      ${caseIds.join(", ")}`)
  console.log(`  роли:       ${options.roles.join(", ")}`)
  console.log(`  модели:     ${options.roles.map((r) => `${r}=${modelFor(options, r)}`).join(", ")}`)
  console.log(`  повторы:    ${options.repeats}`)
  console.log(`  локаль:     ${options.locale} (${SANDBOX_LOCALE_VALUES[options.locale]})`)
  console.log(
    `  temperature: ${options.temperature ?? "—"}${options.temperature === undefined ? "" : " (agents request.body)"}`,
  )
  console.log(`  seed:        ${options.seed ?? "—"}${options.seed === undefined ? "" : " (agents request.body)"}`)
  console.log(`  лимит:      $${options.limitUsd}`)
  console.log(`  песочницы:  ${runRoot}`)
  console.log(`  результатов: ${path.join(RESULTS_DIR, runId)}`)
  for (const id of caseIds) {
    for (const role of options.roles) {
      for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
        const sandbox = sandboxPath(runRoot, id, role, repeat)
        console.log(`  план: ${id} × ${role} (повтор ${repeat}/${options.repeats}) → ${sandbox}`)
      }
    }
  }
  if (options.dry) {
    console.log("dry-run: запуск не выполняется.")
    return
  }

  if (existsSync(runRoot)) {
    console.error(`run-id collision: каталог песочниц уже существует: ${runRoot}; используйте другой --tag или секунду`)
    process.exit(1)
  }

  // Provenance собирается один раз до прогона: `run.json` и baseline несут одну
  // и ту же пометку происхождения (ревизия кода, хост, модели, хэши промптов).
  const provenance = await buildProvenance(options, caseIds, tag, runId, plugin)

  const resultsDir = path.join(RESULTS_DIR, runId)
  await mkdir(RESULTS_DIR, { recursive: true })
  await createRunDir(resultsDir, "каталог результатов")

  const schemas: Map<string, JsonSchemaNode> = await loadSchemas()
  let db: Database | null = null
  try {
    db = new Database(DB_PATH, { readonly: true })
  } catch (error) {
    console.error(
      `предупреждение: не удалось открыть ${DB_PATH} readonly (${(error as Error).message}); стоимость не будет собрана`,
    )
  }

  const records: RunRecord[] = []
  const totals: RunTotals = {
    runs: 0,
    costUsd: 0,
    tokensInput: 0,
    tokensOutput: 0,
    validReports: 0,
    budgetLimitUsd: options.limitUsd,
    budgetExceeded: false,
  }

  const buildSummary = (): Record<string, unknown> =>
    withProvenance(
      {
        harness: "eval/run.ts",
        version: 1,
        tag,
        timestamp: ts,
        startedAt: records[0]?.startedAt ?? new Date().toISOString(),
        options: {
          cases: caseIds,
          roles: options.roles,
          models: Object.fromEntries(options.roles.map((r) => [r, modelFor(options, r)])),
          limitUsd: options.limitUsd,
          repeats: options.repeats,
          locale: options.locale,
          ...generationProvenance(options.temperature, options.seed),
          baseline: options.baseline ?? null,
        },
        totals,
        runs: records,
      } as unknown as ReportSummary,
      provenance,
    )

  const runJsonPath = path.join(resultsDir, "run.json")
  /** Промежуточная запись после каждой ячейки: прогон переживает обрыв стенда. */
  const persist = async (): Promise<void> => {
    await writeFile(runJsonPath, JSON.stringify(buildSummary(), null, 2), "utf8")
  }

  const jobs: { id: string; role: string; repeat: number }[] = []
  for (const id of caseIds) {
    for (const role of options.roles) {
      for (let repeat = 1; repeat <= options.repeats; repeat += 1) jobs.push({ id, role, repeat })
    }
  }

  for (const { id, role, repeat } of jobs) {
    if (totals.costUsd >= options.limitUsd) {
      totals.budgetExceeded = true
      console.warn(
        `бюджет $${options.limitUsd} исчерпан (потрачено $${totals.costUsd.toFixed(4)}); прогоны остановлены`,
      )
      break
    }
    const manifest = manifests.get(id)!
    const model = modelFor(options, role)
    const sandbox = sandboxPath(runRoot, id, role, repeat)
    const artifact = `${id}.${role}.r${repeat}`
    const record: RunRecord = {
      case: id,
      role,
      model,
      repeat,
      sandbox,
      sessionID: null,
      startedAt: new Date().toISOString(),
      durationMs: 0,
      timedOut: false,
      exitCode: null,
      costUsd: null,
      tokens: null,
      team: null,
      reportValid: false,
      reportSchema: null,
      validationCode: null,
      validationErrors: [],
      warnings: [],
      findings: 0,
      recall: 0,
      recallMajor: 0,
      matched: [],
      missed: [],
      missedMajor: [],
      detail: [],
      unmatched: [],
      stdoutPath: null,
      reportPath: null,
      error: null,
    }
    console.log(`\n=== ${id} × ${role} (${model}) — повтор ${repeat}/${options.repeats} ===`)
    try {
      await rm(sandbox, { recursive: true, force: true })
      await copySandbox(manifest, sandbox, plugin, {
        roles: options.roles,
        ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
        ...(options.seed === undefined ? {} : { seed: options.seed }),
      })
      const brief = await readFile(path.join(sandbox, "case.md"), "utf8")
      const run = await runOpencode(
        sandbox,
        role,
        model,
        brief,
        `eval ${role} r${repeat}/${options.repeats}`,
        options.locale,
      )
      record.durationMs = run.durationMs
      record.timedOut = run.timedOut
      record.exitCode = run.exitCode

      const stdoutPath = path.join(resultsDir, `${artifact}.raw.jsonl`)
      await writeFile(stdoutPath, run.stdout, "utf8")
      record.stdoutPath = path.basename(stdoutPath)
      if (run.stderr.trim())
        console.warn(`  stderr (${run.stderr.length} символов): ${run.stderr.trim().slice(0, 400)}`)

      const parsed = parseEventStream(run.stdout)
      record.sessionID = parsed.sessionID
      if (parsed.errors.length > 0) record.error = `agent error: ${parsed.errors.join(" | ").slice(0, 500)}`

      const reportPath = path.join(resultsDir, `${artifact}.md`)
      await writeFile(reportPath, parsed.text, "utf8")
      record.reportPath = path.basename(reportPath)

      const derived = deriveMetrics(manifest, role, parsed.text, schemas)
      Object.assign(record, derived)
      // Схема отчёта не делает прогон валидным: убитый по таймауту или
      // упавший процесс не должен попасть в метрики как успешный.
      if (record.timedOut || record.exitCode !== 0) record.reportValid = false

      if (db && parsed.sessionID) {
        const stats = readSessionStats(db, parsed.sessionID)
        if (stats) {
          record.costUsd = stats.costUsd
          record.tokens = { input: stats.tokensInput, output: stats.tokensOutput, cacheRead: stats.tokensCacheRead }
          record.team = deriveTeamMetrics({
            leadCostUsd: stats.costUsd,
            totalCostUsd: stats.costUsd + stats.childCostUsd,
            cacheWriteTokens: stats.tokensCacheWrite,
            promptTokens: stats.tokensInput + stats.tokensCacheRead + stats.tokensCacheWrite,
            ...(stats.teamTelemetry ?? {}),
          })
          totals.costUsd += stats.costUsd
          totals.tokensInput += stats.tokensInput
          totals.tokensOutput += stats.tokensOutput
        }
      }
      totals.runs += 1
      if (record.reportValid) totals.validReports += 1

      console.log(
        `  session=${record.sessionID ?? "?"} exit=${record.exitCode} ${record.timedOut ? "TIMEOUT " : ""}` +
          `valid=${record.reportValid}${record.validationCode ? ` (${record.validationCode})` : ""} ` +
          `recall=${record.recall} major=${record.recallMajor} ` +
          `cost=${record.costUsd === null ? "?" : `$${record.costUsd.toFixed(4)}`} ${Math.round(record.durationMs / 1000)}s`,
      )
      if (record.missed.length > 0) console.log(`  не покрыто: ${record.missed.join(", ")}`)
    } catch (error) {
      record.error = (error as Error).message
      record.durationMs = 0
      console.error(`  ошибка прогона ${id} × ${role} (повтор ${repeat}): ${record.error}`)
      totals.runs += 1
    }
    records.push(record)
    await persist()
  }

  let summary = buildSummary() as unknown as ReportSummary

  // Сравнение с базой
  let comparison: ReportComparison | null = null
  if (options.baseline) {
    const baselinePath = resolveBaselinePath(options.baseline)
    if (existsSync(baselinePath)) {
      const previous = JSON.parse(await readFile(baselinePath, "utf8")) as ReportSummary
      // Repeats compare as one mean cell, so a 2×3-repeat run still lines up with
      // a one-run-per-cell baseline (and with an aggregated baseline).
      const oldCells = aggregateRuns((previous.runs ?? []).map(toGateRun))
      const currentCells = aggregateRuns(records.map(toGateRun))
      const index = new Map(oldCells.map((run) => [`${run.case}::${run.role}`, run]))
      comparison = {
        baseline: options.baseline,
        rows: currentCells.map((run) => {
          const old = index.get(`${run.case}::${run.role}`)
          const flip = (a: boolean, b: boolean): string =>
            a === b ? (b ? "valid" : "invalid") : `${b ? "valid" : "invalid"} → ${a ? "valid" : "invalid"}`
          const delta = (a: number, b: number): string => (a === b ? `${a}` : `${b} → ${a}`)
          return {
            case: run.case,
            role: run.role,
            valid: old ? flip(run.reportValid, old.reportValid) : "new",
            recall: old ? delta(run.recall, old.recall) : `${run.recall}`,
            recallMajor: old ? delta(run.recallMajor, old.recallMajor) : `${run.recallMajor}`,
            cost: old
              ? delta(Number(run.costUsd?.toFixed(4) ?? 0), Number(old.costUsd?.toFixed(4) ?? 0))
              : `$${run.costUsd?.toFixed(4) ?? "?"}`,
          }
        }),
      }
    } else {
      await mkdir(path.dirname(baselinePath), { recursive: true })
      // `summary` уже несёт `provenance` (buildSummary → withProvenance).
      await writeFile(baselinePath, JSON.stringify(summary, null, 2), "utf8")
      console.log(`baseline сохранён: ${baselinePath}`)
    }
  }

  summary = { ...summary, comparison }

  // Финальный run.json: машинный итог целиком, включая сравнение с базой (если было).
  await writeFile(runJsonPath, JSON.stringify(summary, null, 2), "utf8")
  await writeFile(path.join(resultsDir, "report.md"), renderRunReport(summary), "utf8")

  const rows = runTableRows(records)
  console.log("\n--- итог ---")
  console.log(
    mdTable(
      ["кейс", "роль", "повтор", "валиден", "cost", "время", "recall", "MAJOR", "непокрыто"],
      rows.map((r) => [r[0]!, r[1]!, r[2]!, r[3]!, r[4]!, r[5]!, r[6]!, r[7]!, r[8]!]),
    ),
  )
  console.log(
    `\nсуммарно: $${totals.costUsd.toFixed(4)} / лимит $${options.limitUsd}; токены in=${totals.tokensInput} out=${totals.tokensOutput}`,
  )
  console.log(`результаты: ${resultsDir}`)

  // Gate (`--gate`): baseline уже проверен на существование до прогона; здесь
  // сравниваем фактические метрики и выходим rc=1 при любой регрессии.
  if (options.gate && options.baseline) {
    const baseline = JSON.parse(await readFile(resolveBaselinePath(options.baseline), "utf8")) as {
      runs?: GateRunSource[]
      provenance?: unknown
    }
    // Provenance: locale/prompt hashes must match the baseline when both sides
    // record them; `--allow-stale-provenance` turns a mismatch of a historical
    // baseline into a warning instead of a failure (explicit opt-in).
    const provenanceCheck = gateProvenanceFailures(provenance, baseline.provenance, options.allowStaleProvenance)
    // Coverage: `--gate` must re-measure every baseline cell. `gateCompleteness`
    // only knows the planned cells of **this** invocation, so a subset run would
    // otherwise pass; the baseline key set makes the skipped cells explicit.
    const baselineCells = aggregateRuns((baseline.runs ?? []).map(toGateRun))
    const currentCells = aggregateRuns(records.map(toGateRun))
    // A gate over a subset compares a partial run: a budget stop or any missing
    // planned cell (cases × roles × repeats) fails even when the measured cells
    // look fine; the baseline key set catches cells this invocation never planned.
    const scope = gateRunScopeFailures(
      jobs.length,
      records.length,
      totals.budgetExceeded,
      baselineCells.map((run) => `${run.case}::${run.role}`),
      currentCells.map((run) => `${run.case}::${run.role}`),
      options.allowSubset,
    )
    const failures = [
      ...aggregateGateRuns(records.map(toGateRun), (baseline.runs ?? []).map(toGateRun)),
      ...provenanceCheck.failures,
      ...scope.failures,
    ]
    for (const warning of provenanceCheck.warnings) console.log(`provenance warning: ${warning}`)
    for (const warning of scope.warnings) console.log(`coverage warning: ${warning}`)
    if (failures.length === 0) {
      const warningParts: string[] = []
      if (provenanceCheck.warnings.length > 0) {
        warningParts.push(`provenance warning: ${provenanceCheck.warnings.join("; ")}`)
      }
      if (scope.warnings.length > 0) warningParts.push(`coverage warning: ${scope.warnings.join("; ")}`)
      console.log(`gate: PASS${warningParts.length > 0 ? ` (${warningParts.join("; ")})` : ""}`)
    } else {
      console.log(`gate: FAIL (${failures.length})`)
      for (const failure of failures) console.log(`  - ${failure}`)
      process.exitCode = 1
    }
  }

  db?.close()
}

if (import.meta.main) await main()
