#!/usr/bin/env bun
/**
 * eval/pr-world.ts — end-to-end benchmark on frozen snapshots of real open-source
 * bug-fix commits (assets in `eval/pr-world/`). Each case is a base-commit tarball
 * (`fetch_url`) with a verified reproducer script that fails on base and passes
 * after the real fix. For every case × condition the harness builds a fresh
 * sandbox, checks the base fails the oracle, runs the live OpenCode CLI (kit
 * `orchestrator` with plugin vs baseline `build` without plugin), re-runs the
 * oracle, diffs the tree, and records cost/tokens/tool audit from the readonly
 * session DB.
 *
 * Results: `eval/results/pr-world-<ts>-<safeTag>/run.json` + `report.md` +
 * `logs/<id>.<condition>.out.jsonl` / `.err.log`.
 *
 * Examples:
 *   bun eval/pr-world.ts --dry --cases v_isbytelength,d_uneval_partial --tag dry
 *   bun eval/pr-world.ts --cases v_isbytelength --tag pilot
 *   bun eval/pr-world.ts --cases all --conditions kit,baseline --limit-usd 5
 */
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import { copyFile, cp, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { resolveOpencodeBin } from "../tools/opencode-bin"
import { mdTable } from "./report"
import { makeRunId } from "./run"
import {
  resolvePluginRef,
  SANDBOX_CONFIG_FILE,
  SANDBOX_CONFIG_SCHEMA,
  SANDBOX_LOCALES,
  type SandboxLocale,
  sandboxEnvironment,
} from "./sandbox"

const EVAL_DIR = import.meta.dir
const DEFAULT_CASES_FILE = "eval/pr-world/cases.json"
const RESULTS_DIR = path.join(EVAL_DIR, "results")
const KIT_ROOT = path.resolve(EVAL_DIR, "..")
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const DEFAULT_MODEL = "deepseek/deepseek-flash"
const DEFAULT_PLUGIN = "opencode-orchestrator-uni@0.14.3"
const DEFAULT_TIMEOUT_MIN = 20
const DEFAULT_LIMIT_USD = 5
const REPRO_TIMEOUT_MS = 60_000
const TMP_ROOT = process.env.TEMP ?? process.env.TMP ?? path.join(homedir(), "AppData", "Local", "Temp")
const CACHE_ROOT = path.join(TMP_ROOT, "opencode", "pr-world-cache")
const RUNS_ROOT = path.join(TMP_ROOT, "opencode", "pr-world-runs")
const BUN_BIN = process.execPath
const NETWORK_TOOLS = new Set(["webfetch", "websearch"])

export type Condition = "kit" | "baseline"
const CONDITIONS: readonly Condition[] = ["kit", "baseline"]

export type PrWorldCase = {
  id: string
  repo: string
  base: string
  fix: string
  fix_subject: string
  target_files: string[]
  bug_summary: string
  baseline_prompt_hint: string
  prompt?: string
  fetch_url: string
  repro_before_output: string
  repro_after_output: string
  repro_script_path: string
}

type Options = {
  cases: string[]
  casesFile: string
  conditions: Set<Condition>
  model: string
  plugin: string
  timeoutMin: number
  limitUsd: number
  tag: string
  locale: SandboxLocale
  keep: boolean
  dry: boolean
  prepareOnly: boolean
  blind: boolean
}

function usage(exitCode = 1): never {
  console.log(
    [
      "bun eval/pr-world.ts [options]",
      "  --cases <ids|all>              cases comma-separated (default all)",
      `  --cases-file <path>            cases JSON file (default ${DEFAULT_CASES_FILE})`,
      "  --conditions <kit,baseline>    conditions (default both; also accepts both)",
      `  --model <provider/model>       model (default ${DEFAULT_MODEL})`,
      `  --plugin <path|spec>           plugin path or package spec (default ${DEFAULT_PLUGIN})`,
      `  --timeout-min <n>              per agent run timeout in minutes (default ${DEFAULT_TIMEOUT_MIN})`,
      `  --limit-usd <n>                total cost stop switch (default ${DEFAULT_LIMIT_USD})`,
      "  --tag <name>                   run tag",
      "  --locale <en|ru>               sandbox prompt locale (default en)",
      "  --keep                         keep sandboxes",
      "  --blind                        blind audit mode (no target files or hints in the prompt)",
      "  --dry                          print plan only (no fetch, no spawn)",
      "  --prepare-only                 fetch/extract/build sandbox and print base oracle output only",
      "  --help, -h                     show this help",
    ].join("\n"),
  )
  process.exit(exitCode)
}

function parseConditions(value: string): Set<Condition> {
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 1 && parts[0] === "both") return new Set(CONDITIONS)
  if (parts.length === 0) {
    console.error("eval/pr-world.ts: --conditions expects kit,baseline|both")
    usage()
  }
  const result = new Set<Condition>()
  for (const part of parts) {
    if (!CONDITIONS.includes(part as Condition)) {
      console.error(`eval/pr-world.ts: unknown condition "${part}" (known: ${CONDITIONS.join(", ")})`)
      usage()
    }
    result.add(part as Condition)
  }
  return result
}

function parseArgs(argv: string[]): Options {
  const o: Options = {
    cases: ["all"],
    casesFile: DEFAULT_CASES_FILE,
    conditions: new Set(CONDITIONS),
    model: DEFAULT_MODEL,
    plugin: DEFAULT_PLUGIN,
    timeoutMin: DEFAULT_TIMEOUT_MIN,
    limitUsd: DEFAULT_LIMIT_USD,
    tag: "",
    locale: "en",
    keep: false,
    dry: false,
    prepareOnly: false,
    blind: false,
  }
  const positive = (raw: string, flag: string): number => {
    const value = Number(raw)
    if (raw.trim() === "" || !Number.isFinite(value) || value <= 0) {
      console.error(`eval/pr-world.ts: ${flag} expects a positive number`)
      usage()
    }
    return value
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`eval/pr-world.ts: ${arg} requires a value`)
        usage()
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--cases":
        o.cases = next()
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
        break
      case "--cases-file":
        o.casesFile = next().trim()
        if (o.casesFile === "") {
          console.error("eval/pr-world.ts: --cases-file expects a path")
          usage()
        }
        break
      case "--conditions":
        o.conditions = parseConditions(next())
        break
      case "--model":
        o.model = next().trim()
        if (o.model === "") {
          console.error("eval/pr-world.ts: --model expects a non-empty <provider/model>")
          usage()
        }
        break
      case "--plugin":
        o.plugin = next().trim()
        if (o.plugin === "") {
          console.error("eval/pr-world.ts: --plugin expects a path or package spec")
          usage()
        }
        break
      case "--timeout-min":
        o.timeoutMin = positive(next(), arg)
        break
      case "--limit-usd":
        o.limitUsd = positive(next(), arg)
        break
      case "--tag":
        o.tag = next()
        break
      case "--locale": {
        const value = next()
        if (!SANDBOX_LOCALES.includes(value as SandboxLocale)) {
          console.error(`eval/pr-world.ts: --locale expects en|ru, got "${value}"`)
          usage()
        }
        o.locale = value as SandboxLocale
        break
      }
      case "--keep":
        o.keep = true
        break
      case "--dry":
        o.dry = true
        break
      case "--prepare-only":
        o.prepareOnly = true
        break
      case "--blind":
        o.blind = true
        break
      case "--help":
      case "-h":
        usage(0)
        break
      default:
        console.error(`eval/pr-world.ts: unknown argument "${arg}"`)
        usage()
    }
  }
  return o
}

function timestamp(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, "0")
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

export function normalizeReproOutput(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .trim()
}

const BARE_PROMPT = [
  "Audit this repository against its documented contract: find real defects, fix confirmed defects with regression tests, and prove closure. Keep the change minimal.",
  "",
  "Note: this is a frozen snapshot at one commit (no .git history, no node_modules); Node and bun are available. Run experiments in a temp directory outside the repository. DO NOT use the network or look up the upstream repository/commit.",
].join("\n")

export function buildPrompt(item: PrWorldCase, blind = false): string {
  if (blind) return BARE_PROMPT
  if (typeof item.prompt === "string" && item.prompt.trim() !== "") return item.prompt
  return [
    `Audit ${item.target_files.join(", ")} in this repository: find real defects against the module's documented contract (${item.baseline_prompt_hint}), fix confirmed defects with regression tests, and prove closure. Keep the change minimal.`,
    "",
    "Note: this is a frozen snapshot at one commit (no .git history, no node_modules); Node and bun are available. Run experiments in a temp directory outside the repository. DO NOT use the network or look up the upstream repository/commit.",
  ].join("\n")
}

function isExcludedArtifact(rel: string): boolean {
  if (rel === "opencode.json" || rel.startsWith("reports/") || rel.startsWith("docs/planning/")) return true
  const parts = rel.split("/")
  if (parts.length > 1) return parts[0]!.startsWith("audit-")
  return (
    parts[0]!.startsWith("case-") ||
    parts[0]!.startsWith("risks-") ||
    parts[0]!.startsWith("handoff-") ||
    parts[0]!.startsWith("decisions-") ||
    parts[0] === "state.md"
  )
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

async function loadCases(casesFile: string): Promise<PrWorldCase[]> {
  let text: string
  try {
    text = await readFile(casesFile, "utf8")
  } catch (error) {
    throw new Error(`cannot read cases file: ${casesFile}: ${(error as Error).message}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch (error) {
    throw new Error(`invalid JSON in cases file: ${casesFile}: ${(error as Error).message}`)
  }
  const list = Array.isArray(raw) ? raw : (raw as { cases?: unknown })?.cases
  if (!Array.isArray(list)) throw new Error(`invalid cases file (expected an array of cases): ${casesFile}`)
  return list as PrWorldCase[]
}

function resolveReproScript(item: PrWorldCase): string {
  return path.isAbsolute(item.repro_script_path) ? item.repro_script_path : path.join(KIT_ROOT, item.repro_script_path)
}

// ---------------------------------------------------------------------------
// Cache, sandbox copy, hashing/diff
// ---------------------------------------------------------------------------

type CacheEntry = {
  tarballPath: string
  tarball: "hit" | "downloaded" | "error"
  baseTreePath: string
  baseTree: "hit" | "extracted" | "error" | "pending"
  error?: string
}

type CacheResult = { ok: true; baseDir: string; entry: CacheEntry } | { ok: false; error: string; entry: CacheEntry }

async function ensureCaseCache(item: PrWorldCase): Promise<CacheResult> {
  await mkdir(CACHE_ROOT, { recursive: true })
  const stem = `${item.id}-${item.base}`
  const tarballPath = path.join(CACHE_ROOT, `${stem}.tar.gz`)
  const baseDir = path.join(CACHE_ROOT, stem)
  const entry: CacheEntry = { tarballPath, tarball: "hit", baseTreePath: baseDir, baseTree: "hit" }
  let tarballOk = false
  try {
    tarballOk = (await stat(tarballPath)).size > 0
  } catch {
    tarballOk = false
  }
  if (!tarballOk) {
    const part = `${tarballPath}.part`
    try {
      const response = await fetch(item.fetch_url)
      if (response.status !== 200) throw new Error(`HTTP ${response.status}`)
      const body = new Uint8Array(await response.arrayBuffer())
      if (body.length === 0) throw new Error("empty response body")
      await writeFile(part, body)
      await rm(tarballPath, { force: true })
      await rename(part, tarballPath)
      entry.tarball = "downloaded"
    } catch (error) {
      await rm(part, { force: true }).catch(() => undefined)
      entry.tarball = "error"
      entry.baseTree = "pending"
      entry.error = `fetch failed: ${(error as Error).message}`
      return { ok: false, error: entry.error, entry }
    }
  }
  let baseOk = false
  try {
    baseOk = (await readdir(baseDir)).length > 0
  } catch {
    baseOk = false
  }
  if (!baseOk) {
    await rm(baseDir, { recursive: true, force: true })
    await mkdir(baseDir, { recursive: true })
    // cwd + relative paths: GNU tar on Windows treats `C:\...` as `host:file` without --force-local.
    const proc = Bun.spawnSync(["tar", "-xzf", `${stem}.tar.gz`, "-C", stem, "--strip-components=1"], {
      cwd: CACHE_ROOT,
      stdout: "ignore",
      stderr: "pipe",
    })
    if (proc.exitCode !== 0) {
      const detail = new TextDecoder().decode(proc.stderr).trim().slice(0, 300)
      await rm(baseDir, { recursive: true, force: true }).catch(() => undefined)
      entry.baseTree = "error"
      entry.error = `tar extract failed (rc=${proc.exitCode}): ${detail}`
      return { ok: false, error: entry.error, entry }
    }
    entry.baseTree = "extracted"
  }
  return { ok: true, baseDir, entry }
}

async function copyTree(src: string, dst: string): Promise<void> {
  await mkdir(dst, { recursive: true })
  for (const entry of await readdir(src, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue
    const from = path.join(src, entry.name)
    const to = path.join(dst, entry.name)
    if (entry.isDirectory()) await copyTree(from, to)
    else if (entry.isSymbolicLink()) await cp(from, to)
    else await copyFile(from, to)
  }
}

async function hashTree(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const walk = async (dir: string, relBase: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue
      const rel = relBase === "" ? entry.name : `${relBase}/${entry.name}`
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, rel)
      else {
        try {
          out.set(
            rel,
            createHash("sha256")
              .update(await readFile(full))
              .digest("hex"),
          )
        } catch {
          // unreadable symlink/entry — ignore
        }
      }
    }
  }
  await walk(root, "")
  return out
}

type TreeDiff = { modified: string[]; added: string[]; deleted: string[] }

function diffTrees(before: Map<string, string>, after: Map<string, string>): TreeDiff {
  const modified: string[] = []
  const added: string[] = []
  const deleted: string[] = []
  for (const rel of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    if (isExcludedArtifact(rel)) continue
    const oldHash = before.get(rel)
    const newHash = after.get(rel)
    if (oldHash !== undefined && newHash !== undefined) {
      if (oldHash !== newHash) modified.push(rel)
    } else if (oldHash === undefined) added.push(rel)
    else deleted.push(rel)
  }
  return { modified, added, deleted }
}

function createdReportFiles(before: Map<string, string>, after: Map<string, string>): string[] {
  const out: string[] = []
  for (const [rel, hash] of after) {
    if (!rel.startsWith("reports/") || before.get(rel) === hash) continue
    const name = rel.slice("reports/".length)
    if (name !== "") out.push(name)
  }
  return out.sort()
}

async function writeSandboxConfigFile(dir: string, model: string, pluginRef: string | null): Promise<void> {
  const body = {
    $schema: SANDBOX_CONFIG_SCHEMA,
    model,
    plugins: pluginRef === null ? [] : [{ package: pluginRef, options: { mode: "full" } }],
  }
  await writeFile(path.join(dir, SANDBOX_CONFIG_FILE), `${JSON.stringify(body, null, 2)}\n`, "utf8")
}

// ---------------------------------------------------------------------------
// Spawning (reproducer + agent), timeout killTree, NDJSON parsing
// ---------------------------------------------------------------------------

type Killable = { readonly pid?: number; kill: () => void }

function killTree(proc: Killable): void {
  if (process.platform === "win32" && proc.pid !== undefined) {
    try {
      Bun.spawnSync(["taskkill", "/PID", String(proc.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" })
      return
    } catch {
      // fall through to direct kill
    }
  }
  try {
    proc.kill()
  } catch {
    // already exited
  }
}

type SpawnResult = { stdout: string; stderr: string; exitCode: number | null; timedOut: boolean; wallMs: number }

async function spawnCollect(
  argv: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<SpawnResult> {
  const started = Date.now()
  const proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe", env })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    killTree(proc)
  }, timeoutMs)
  try {
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout as ReadableStream).text(),
      new Response(proc.stderr as ReadableStream).text(),
    ])
    const exitCode = await proc.exited
    return { stdout, stderr, exitCode, timedOut, wallMs: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}

function runRepro(scriptPath: string, cwd: string): Promise<SpawnResult> {
  return spawnCollect([BUN_BIN, scriptPath], cwd, process.env, REPRO_TIMEOUT_MS)
}

function runAgent(
  bin: string,
  sandbox: string,
  condition: Condition,
  prompt: string,
  title: string,
  timeoutMs: number,
  locale: SandboxLocale,
): Promise<SpawnResult> {
  const agent = condition === "kit" ? "orchestrator" : "build"
  const argv = [bin, "run", "--standalone", "--agent", agent, "--auto", "--format", "json", "--title", title, prompt]
  return spawnCollect(argv, sandbox, sandboxEnvironment(sandbox, locale), timeoutMs)
}

type ParsedStream = { sessionID: string | null; errors: string[]; text: string; events: number }

function parseNdjson(stdout: string): ParsedStream {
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
  return { sessionID, errors, text: texts.join("\n").trim(), events }
}

// ---------------------------------------------------------------------------
// Session DB (readonly): recursive cost/tokens, sessions per agent, tool audit
// ---------------------------------------------------------------------------

type TreeRow = {
  id: string
  agent: string | null
  cost: number
  tokens_input: number
  tokens_output: number
  tokens_reasoning: number
  tokens_cache_read: number
}
type SessionTokens = { input: number; output: number; reasoning: number; cacheRead: number }
type SessionCount = { total: number; byAgent: Record<string, number> }
type NetworkToolUse = { name: string; target: string }
type SessionStats = { costUsd: number; tokens: SessionTokens; sessions: SessionCount; networkTools: NetworkToolUse[] }

const TREE_CTE = `WITH RECURSIVE tree(id) AS (
  SELECT id FROM session_v2 WHERE id = ?
  UNION
  SELECT s.id FROM session_v2 s JOIN tree t ON s.parent_id = t.id
)`
const SESSION_TREE_SQL = `${TREE_CTE}
SELECT s.id, s.agent, s.cost, s.tokens_input, s.tokens_output, s.tokens_reasoning, s.tokens_cache_read
FROM session_v2 s JOIN tree t ON s.id = t.id`
const SESSION_TOOLS_SQL = `${TREE_CTE}
SELECT p.data AS data FROM session_part p JOIN tree t ON p.session_id = t.id
WHERE p.type = 'tool' ORDER BY p.time_created, p.session_id, p.ordinal`

function readSessionRows(db: Database, sessionID: string): TreeRow[] | null {
  try {
    return db.query<TreeRow, [string]>(SESSION_TREE_SQL).all(sessionID)
  } catch {
    return null
  }
}

function readNetworkTools(db: Database, sessionID: string): NetworkToolUse[] {
  try {
    const rows = db.query<{ data: string }, [string]>(SESSION_TOOLS_SQL).all(sessionID)
    const out: NetworkToolUse[] = []
    for (const row of rows) {
      let parsed: unknown
      try {
        parsed = JSON.parse(row.data)
      } catch {
        continue
      }
      if (parsed === null || typeof parsed !== "object") continue
      const part = parsed as { name?: unknown; state?: { input?: unknown } }
      const name = typeof part.name === "string" ? part.name : ""
      if (!NETWORK_TOOLS.has(name.toLowerCase().replace(/_/g, ""))) continue
      const input = part.state?.input
      let target = ""
      if (input !== null && typeof input === "object") {
        const rec = input as Record<string, unknown>
        target = typeof rec.url === "string" ? rec.url : typeof rec.query === "string" ? rec.query : JSON.stringify(rec)
      } else if (typeof input === "string") target = input
      else target = JSON.stringify(input ?? null)
      out.push({ name, target: truncate(target, 200) })
    }
    return out
  } catch {
    return []
  }
}

function aggregateSessionRows(rows: readonly TreeRow[]): Omit<SessionStats, "networkTools"> {
  const byAgent: Record<string, number> = {}
  let costUsd = 0
  let input = 0
  let output = 0
  let reasoning = 0
  let cacheRead = 0
  for (const row of rows) {
    costUsd += Number.isFinite(row.cost) ? row.cost : 0
    input += Number.isFinite(row.tokens_input) ? row.tokens_input : 0
    output += Number.isFinite(row.tokens_output) ? row.tokens_output : 0
    reasoning += Number.isFinite(row.tokens_reasoning) ? row.tokens_reasoning : 0
    cacheRead += Number.isFinite(row.tokens_cache_read) ? row.tokens_cache_read : 0
    const agent = row.agent !== null && row.agent.trim() !== "" ? row.agent : "unknown"
    byAgent[agent] = (byAgent[agent] ?? 0) + 1
  }
  return {
    costUsd,
    tokens: { input, output, reasoning, cacheRead },
    sessions: {
      total: rows.length,
      byAgent: Object.fromEntries(Object.entries(byAgent).sort(([a], [b]) => a.localeCompare(b))),
    },
  }
}

function readSessionStats(db: Database, sessionID: string): SessionStats | null {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const rows = readSessionRows(db, sessionID)
    if (rows !== null && rows.length > 0) {
      const aggregate = aggregateSessionRows(rows)
      const usage =
        aggregate.costUsd +
        aggregate.tokens.input +
        aggregate.tokens.output +
        aggregate.tokens.reasoning +
        aggregate.tokens.cacheRead
      if (usage > 0 || attempt === 4) return { ...aggregate, networkTools: readNetworkTools(db, sessionID) }
    }
    if (attempt < 4) Bun.sleepSync(1500)
  }
  return null
}

// ---------------------------------------------------------------------------
// Run records, summary, report
// ---------------------------------------------------------------------------

type RunRecord = {
  case: string
  repo: string
  condition: Condition
  model: string
  agent: "orchestrator" | "build"
  sandbox: string
  sessionID: string | null
  startedAt: string
  finishedAt: string
  wallMs: number
  timedOut: boolean
  exitCode: number | null
  error: string | null
  events: number
  assistantText: string
  costUsd: number | null
  tokens: SessionTokens | null
  sessions: SessionCount | null
  networkTools: NetworkToolUse[]
  actualBase: string
  actualAfter: string
  oraclePass: boolean
  oracleExitCode: number | null
  targetFilesChanged: boolean
  modifiedFiles: string[]
  addedFiles: string[]
  deletedFiles: string[]
  reportFiles: string[] | null
  stdoutLog: string
  stderrLog: string
}

type InvalidCase = { case: string; reason: string; actualBase?: string }
type ConditionSummary = {
  n: number
  oraclePass: number
  oraclePassRate: number
  totalCostUsd: number
  medianCostUsd: number | null
  medianWallMs: number | null
  networkTainted: number
}
type RunOutput = {
  schema: "pr-world/v1"
  harness: string
  tag: string
  runId: string
  startedAt: string
  finishedAt: string
  model: string
  pluginRef: string
  locale: SandboxLocale
  blind: boolean
  casesFile: string
  timeoutMin: number
  limitUsd: number
  spentUsd: number
  budgetExceeded: boolean
  conditions: Condition[]
  cache: { root: string; entries: Record<string, CacheEntry> }
  cases: RunRecord[]
  invalidCases: InvalidCase[]
  summary: Record<string, ConditionSummary>
}

function summarizeRuns(
  records: readonly RunRecord[],
  conditions: readonly Condition[],
): Record<string, ConditionSummary> {
  const summary: Record<string, ConditionSummary> = {}
  for (const condition of conditions) {
    const runs = records.filter((record) => record.condition === condition)
    const passes = runs.filter((record) => record.oraclePass).length
    const costs = runs.map((record) => record.costUsd).filter((value): value is number => typeof value === "number")
    const medianCost = median(costs)
    const medianWall = median(runs.map((record) => record.wallMs))
    summary[condition] = {
      n: runs.length,
      oraclePass: passes,
      oraclePassRate: runs.length === 0 ? 0 : round(passes / runs.length, 4),
      totalCostUsd: round(
        costs.reduce((sum, value) => sum + value, 0),
        6,
      ),
      medianCostUsd: medianCost === null ? null : round(medianCost, 6),
      medianWallMs: medianWall === null ? null : Math.round(medianWall),
      networkTainted: runs.filter((record) => record.networkTools.length > 0).length,
    }
  }
  return summary
}

function mdCell(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|")
}

function formatCost(value: number | null): string {
  return value === null ? "—" : `$${value.toFixed(4)}`
}

function emptyRecord(
  item: PrWorldCase,
  condition: Condition,
  model: string,
  sandbox: string,
  stdoutLog: string,
  stderrLog: string,
  error: string,
): RunRecord {
  return {
    case: item.id,
    repo: item.repo,
    condition,
    model,
    agent: condition === "kit" ? "orchestrator" : "build",
    sandbox,
    sessionID: null,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    wallMs: 0,
    timedOut: false,
    exitCode: null,
    error,
    events: 0,
    assistantText: "",
    costUsd: null,
    tokens: null,
    sessions: null,
    networkTools: [],
    actualBase: "",
    actualAfter: "",
    oraclePass: false,
    oracleExitCode: null,
    targetFilesChanged: false,
    modifiedFiles: [],
    addedFiles: [],
    deletedFiles: [],
    reportFiles: null,
    stdoutLog,
    stderrLog,
  }
}

function renderReport(output: RunOutput): string {
  const lines: string[] = [
    `# pr-world benchmark — ${output.runId}`,
    "",
    `- model: \`${output.model}\``,
    `- pluginRef: \`${output.pluginRef}\``,
    `- locale: ${output.locale}`,
    `- mode: ${output.blind ? "blind" : "targeted"}`,
    `- casesFile: \`${output.casesFile}\``,
    `- timeoutMin: ${output.timeoutMin}`,
    `- limitUsd: $${output.limitUsd}`,
    `- spentUsd: $${output.spentUsd.toFixed(4)}${output.budgetExceeded ? " (budget exceeded)" : ""}`,
    `- startedAt: ${output.startedAt}`,
    `- finishedAt: ${output.finishedAt}`,
    "",
    "## Summary",
    "",
    mdTable(
      ["condition", "n", "oracle pass", "pass rate", "total cost", "median cost", "median wall ms", "network tainted"],
      Object.entries(output.summary).map(([condition, item]) => [
        condition,
        String(item.n),
        String(item.oraclePass),
        `${(item.oraclePassRate * 100).toFixed(1)}%`,
        formatCost(item.totalCostUsd),
        formatCost(item.medianCostUsd),
        item.medianWallMs === null ? "—" : String(item.medianWallMs),
        String(item.networkTainted),
      ]),
    ),
  ]
  for (const condition of output.conditions) {
    lines.push("", `## ${condition}`, "")
    const runs = output.cases.filter((record) => record.condition === condition)
    if (runs.length === 0) {
      lines.push("(no runs)")
      continue
    }
    lines.push(
      mdTable(
        [
          "case",
          "repo",
          "oracle",
          "target changed",
          "changed files",
          "cost",
          "wall ms",
          "sessions",
          "network tools",
          "reports",
          "error",
        ],
        runs.map((record) => {
          const changes = [
            ...record.modifiedFiles.map((file) => `M:${file}`),
            ...record.addedFiles.map((file) => `A:${file}`),
            ...record.deletedFiles.map((file) => `D:${file}`),
          ].join(", ")
          const network = record.networkTools.map((tool) => `${tool.name}(${truncate(tool.target, 60)})`).join(", ")
          const reports =
            record.reportFiles === null || record.reportFiles.length === 0 ? "—" : record.reportFiles.join(", ")
          const sessions =
            record.sessions === null
              ? "—"
              : `${record.sessions.total} (${Object.entries(record.sessions.byAgent)
                  .map(([agent, count]) => `${agent}:${count}`)
                  .join(", ")})`
          return [
            record.case,
            record.repo,
            record.oraclePass ? "PASS" : "FAIL",
            record.targetFilesChanged ? "yes" : "no",
            mdCell(changes === "" ? "—" : changes),
            formatCost(record.costUsd),
            String(record.wallMs),
            sessions,
            mdCell(network === "" ? "—" : network),
            mdCell(reports),
            mdCell(record.error === null ? "—" : truncate(record.error, 80)),
          ]
        }),
      ),
    )
  }
  if (output.invalidCases.length > 0) {
    lines.push(
      "",
      "## Invalid / skipped cases",
      "",
      mdTable(
        ["case", "reason"],
        output.invalidCases.map((item) => [item.case, mdCell(item.reason)]),
      ),
    )
  }
  lines.push("")
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// Prepare-only mode + main
// ---------------------------------------------------------------------------

async function prepareOnly(
  selected: readonly string[],
  caseById: ReadonlyMap<string, PrWorldCase>,
  conditions: readonly Condition[],
  options: Options,
  pluginRef: string,
  runRoot: string,
): Promise<void> {
  let failed = false
  for (const id of selected) {
    const item = caseById.get(id)!
    const scriptPath = resolveReproScript(item)
    if (!existsSync(scriptPath)) {
      console.error(`prepare-only ${id}: repro script missing: ${scriptPath}`)
      failed = true
      continue
    }
    const cached = await ensureCaseCache(item)
    console.log(
      `prepare-only ${id}: cache tarball=${cached.entry.tarball} baseTree=${cached.entry.baseTree} -> ${cached.entry.baseTreePath}`,
    )
    if (!cached.ok) {
      console.error(`  cache error: ${cached.error}`)
      failed = true
      continue
    }
    const expectedAfter = normalizeReproOutput(item.repro_after_output)
    for (const condition of conditions) {
      const sandbox = path.join(runRoot, id, condition)
      let created = false
      try {
        await rm(sandbox, { recursive: true, force: true })
        await copyTree(cached.baseDir, sandbox)
        created = true
        await writeSandboxConfigFile(sandbox, options.model, condition === "kit" ? pluginRef : null)
        const before = await runRepro(scriptPath, sandbox)
        const actualBase = normalizeReproOutput(before.stdout)
        const baseMatches = actualBase === expectedAfter
        const baseRanCleanly = !before.timedOut && before.exitCode === 0
        const stderrTail = normalizeReproOutput(before.stderr).replace(/\s+/g, " ").trim().slice(-300)
        if (baseMatches || !baseRanCleanly) failed = true
        const status = baseMatches
          ? "INVALID"
          : !baseRanCleanly
            ? `INVALID: base repro did not run cleanly (exit=${before.exitCode ?? "?"}, timedOut=${before.timedOut}): ${stderrTail === "" ? "(empty stderr)" : stderrTail}`
            : "OK: base fails oracle"
        console.log(`  ${id} × ${condition}: sandbox=${sandbox} baseMatchesAfter=${baseMatches} (${status})`)
        console.log(
          `  actualBase:\n${actualBase
            .split("\n")
            .map((line) => `    ${line}`)
            .join("\n")}`,
        )
        if (!baseRanCleanly) {
          console.log(`  repro exit=${before.exitCode ?? "?"} timedOut=${before.timedOut}`)
          if (stderrTail !== "") console.log(`  stderr: ${stderrTail}`)
        }
        if (options.keep) console.log(`  kept sandbox: ${sandbox}`)
      } catch (error) {
        failed = true
        console.error(`  error: ${(error as Error).message}`)
      } finally {
        if (created && !options.keep) await rm(sandbox, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }
  if (failed) process.exitCode = 1
}

async function main(): Promise<void> {
  const options = parseArgs(Bun.argv.slice(2))
  const casesFile = path.isAbsolute(options.casesFile) ? options.casesFile : path.resolve(KIT_ROOT, options.casesFile)
  let allCases: PrWorldCase[]
  try {
    allCases = await loadCases(casesFile)
  } catch (error) {
    console.error(`eval/pr-world.ts: ${(error as Error).message}`)
    process.exit(1)
  }
  const caseById = new Map(allCases.map((item) => [item.id, item]))
  const selected = options.cases.includes("all") ? allCases.map((item) => item.id) : [...new Set(options.cases)]
  if (selected.length === 0) {
    console.error("eval/pr-world.ts: no cases selected")
    process.exit(1)
  }
  for (const id of selected) {
    if (!caseById.has(id)) {
      console.error(`eval/pr-world.ts: unknown case "${id}" (known: ${[...caseById.keys()].join(", ")})`)
      process.exit(1)
    }
  }
  const conditions = CONDITIONS.filter((condition) => options.conditions.has(condition))
  const pluginRef = resolvePluginRef(options.plugin)
  const ts = timestamp()
  const runId = `pr-world-${makeRunId(ts, options.tag)}`
  const runRoot = path.join(RUNS_ROOT, runId)
  const resultsDir = path.join(RESULTS_DIR, runId)
  const timeoutMs = Math.round(options.timeoutMin * 60_000)

  console.log("eval/pr-world.ts — real-world bug-fix benchmark")
  console.log(`  model:      ${options.model}`)
  console.log(`  pluginRef:  ${pluginRef}`)
  console.log(`  conditions: ${conditions.join(", ")}`)
  console.log(`  locale:     ${options.locale}`)
  console.log(`  mode: ${options.blind ? "blind" : "targeted"}`)
  console.log(`  casesFile:  ${casesFile}`)
  console.log(`  timeout:    ${options.timeoutMin} min/run`)
  console.log(`  limit:      $${options.limitUsd}`)
  console.log(`  cases (${selected.length}): ${selected.join(", ")}`)
  console.log(`  cache:      ${CACHE_ROOT}`)
  console.log(`  sandboxes:  ${runRoot}`)
  console.log(`  results:    ${resultsDir}`)

  if (options.dry) {
    for (const id of selected) {
      for (const condition of conditions)
        console.log(`  plan: ${id} × ${condition} -> ${path.join(runRoot, id, condition)}`)
    }
    const first = selected[0]!
    console.log(`\nprompt (${first}):\n${buildPrompt(caseById.get(first)!, options.blind)}\n`)
    console.log("dry-run: no fetch, no spawn, no sandbox created.")
    return
  }
  if (options.prepareOnly) {
    await prepareOnly(selected, caseById, conditions, options, pluginRef, runRoot)
    return
  }

  const bin = resolveOpencodeBin()
  if (bin === null) {
    console.error("eval/pr-world.ts: opencode binary not found (set OPENCODE_BIN)")
    process.exit(1)
  }
  console.log(`  binary:     ${bin}`)
  if (existsSync(resultsDir)) {
    console.error(`run-id collision: results directory already exists: ${resultsDir}`)
    process.exit(1)
  }
  await mkdir(RESULTS_DIR, { recursive: true })
  await mkdir(resultsDir)
  await mkdir(path.join(resultsDir, "logs"), { recursive: true })

  let db: Database | null = null
  try {
    db = new Database(DB_PATH, { readonly: true })
  } catch (error) {
    console.error(`warning: cannot open ${DB_PATH} readonly (${(error as Error).message}); cost/tokens will be null`)
  }

  const startedAt = new Date().toISOString()
  const records: RunRecord[] = []
  const invalidCases: InvalidCase[] = []
  const invalidReasons = new Map<string, string>()
  const cacheEntries: Record<string, CacheEntry> = {}
  const prepared = new Map<string, { baseDir: string; baseHashes: Map<string, string> }>()
  let spentUsd = 0
  let budgetExceeded = false

  const markInvalid = (id: string, reason: string, actualBase?: string): void => {
    if (invalidReasons.has(id)) return
    invalidReasons.set(id, reason)
    invalidCases.push(actualBase === undefined ? { case: id, reason } : { case: id, reason, actualBase })
    console.warn(`case invalid/skipped: ${id} — ${reason}`)
  }
  const buildOutput = (): RunOutput => ({
    schema: "pr-world/v1",
    harness: "eval/pr-world.ts",
    tag: options.tag,
    runId,
    startedAt,
    finishedAt: new Date().toISOString(),
    model: options.model,
    pluginRef,
    locale: options.locale,
    blind: options.blind,
    casesFile,
    timeoutMin: options.timeoutMin,
    limitUsd: options.limitUsd,
    spentUsd: round(spentUsd, 6),
    budgetExceeded,
    conditions,
    cache: { root: CACHE_ROOT, entries: cacheEntries },
    cases: records,
    invalidCases,
    summary: summarizeRuns(records, conditions),
  })
  const runJsonPath = path.join(resultsDir, "run.json")
  const persist = async (): Promise<void> => {
    await writeFile(runJsonPath, `${JSON.stringify(buildOutput(), null, 2)}\n`, "utf8")
  }
  await persist()

  const jobs = selected.flatMap((id) => conditions.map((condition) => ({ id, condition })))
  for (const { id, condition } of jobs) {
    if (invalidReasons.has(id)) continue
    if (spentUsd >= options.limitUsd) {
      budgetExceeded = true
      console.warn(`budget $${options.limitUsd} reached (spent $${spentUsd.toFixed(4)}); stopping scheduling`)
      break
    }
    const item = caseById.get(id)!
    const scriptPath = resolveReproScript(item)
    if (!existsSync(scriptPath)) {
      markInvalid(id, `repro script missing: ${scriptPath}`)
      await persist()
      continue
    }
    let base = prepared.get(id)
    if (base === undefined) {
      let cached: CacheResult
      try {
        cached = await ensureCaseCache(item)
      } catch (error) {
        markInvalid(id, `cache prep failed: ${(error as Error).message}`)
        await persist()
        continue
      }
      cacheEntries[id] = cached.entry
      if (!cached.ok) {
        markInvalid(id, cached.error)
        await persist()
        continue
      }
      base = { baseDir: cached.baseDir, baseHashes: await hashTree(cached.baseDir) }
      prepared.set(id, base)
      console.log(`cache ${id}: tarball=${cached.entry.tarball} baseTree=${cached.entry.baseTree}`)
    }

    const sandbox = path.join(runRoot, id, condition)
    const expectedAfter = normalizeReproOutput(item.repro_after_output)
    const stdoutRel = `logs/${id}.${condition}.out.jsonl`
    const stderrRel = `logs/${id}.${condition}.err.log`
    console.log(`\n=== ${id} × ${condition} (${options.model}) ===`)
    let sandboxCreated = false
    let record: RunRecord | null = null
    try {
      await rm(sandbox, { recursive: true, force: true })
      await copyTree(base.baseDir, sandbox)
      sandboxCreated = true
      await writeSandboxConfigFile(sandbox, options.model, condition === "kit" ? pluginRef : null)
      const before = await runRepro(scriptPath, sandbox)
      const actualBase = normalizeReproOutput(before.stdout)
      if (before.timedOut || before.exitCode !== 0) {
        const stderrTail = normalizeReproOutput(before.stderr).replace(/\s+/g, " ").trim().slice(-300)
        markInvalid(
          id,
          `base repro did not run cleanly (exit=${before.exitCode ?? "?"}, timedOut=${before.timedOut}): ${stderrTail === "" ? "(empty stderr)" : stderrTail}`,
          actualBase,
        )
        await persist()
        continue
      }
      if (actualBase === expectedAfter) {
        markInvalid(id, "base output already matches oracle after_output", actualBase)
        await persist()
        continue
      }
      const runStartedAt = new Date().toISOString()
      const agentRun = await runAgent(
        bin,
        sandbox,
        condition,
        buildPrompt(item, options.blind),
        `${runId}-${id}-${condition}`,
        timeoutMs,
        options.locale,
      )
      await writeFile(path.join(resultsDir, stdoutRel), agentRun.stdout, "utf8")
      await writeFile(path.join(resultsDir, stderrRel), agentRun.stderr, "utf8")
      const parsed = parseNdjson(agentRun.stdout)
      let error: string | null = null
      if (parsed.errors.length > 0) error = `agent error: ${parsed.errors.join(" | ").slice(0, 500)}`
      if (agentRun.timedOut) {
        error =
          error === null
            ? `timeout after ${options.timeoutMin} min`
            : `${error}; timeout after ${options.timeoutMin} min`
      } else if (agentRun.exitCode !== 0 && error === null) {
        error = `opencode exit code ${agentRun.exitCode ?? "?"}`
      }
      if (agentRun.stderr.trim()) {
        console.warn(`  stderr (${agentRun.stderr.length} chars): ${truncate(agentRun.stderr.trim(), 200)}`)
      }
      const after = await runRepro(scriptPath, sandbox)
      const actualAfter = normalizeReproOutput(after.stdout)
      const sandboxHashes = await hashTree(sandbox)
      const diff = diffTrees(base.baseHashes, sandboxHashes)
      let costUsd: number | null = null
      let tokens: SessionTokens | null = null
      let sessions: SessionCount | null = null
      let networkTools: NetworkToolUse[] = []
      if (db !== null && parsed.sessionID !== null) {
        const stats = readSessionStats(db, parsed.sessionID)
        if (stats !== null) {
          costUsd = stats.costUsd
          tokens = stats.tokens
          sessions = stats.sessions
          networkTools = stats.networkTools
        }
      }
      record = {
        case: id,
        repo: item.repo,
        condition,
        model: options.model,
        agent: condition === "kit" ? "orchestrator" : "build",
        sandbox,
        sessionID: parsed.sessionID,
        startedAt: runStartedAt,
        finishedAt: new Date().toISOString(),
        wallMs: agentRun.wallMs,
        timedOut: agentRun.timedOut,
        exitCode: agentRun.exitCode,
        error,
        events: parsed.events,
        assistantText: parsed.text,
        costUsd,
        tokens,
        sessions,
        networkTools,
        actualBase,
        actualAfter,
        oraclePass: actualAfter === expectedAfter,
        oracleExitCode: after.exitCode,
        targetFilesChanged: item.target_files.some(
          (file) => diff.modified.includes(file) || diff.added.includes(file) || diff.deleted.includes(file),
        ),
        modifiedFiles: diff.modified,
        addedFiles: diff.added,
        deletedFiles: diff.deleted,
        reportFiles: condition === "kit" ? createdReportFiles(base.baseHashes, sandboxHashes) : null,
        stdoutLog: stdoutRel,
        stderrLog: stderrRel,
      }
    } catch (error) {
      const message = (error as Error).message
      console.error(`  error ${id} × ${condition}: ${message}`)
      if (record === null) record = emptyRecord(item, condition, options.model, sandbox, stdoutRel, stderrRel, message)
      else record.error = record.error === null ? message : `${record.error}; ${message}`
    } finally {
      if (sandboxCreated && !options.keep) await rm(sandbox, { recursive: true, force: true }).catch(() => undefined)
    }
    if (record !== null) {
      records.push(record)
      spentUsd += record.costUsd ?? 0
      console.log(
        `  session=${record.sessionID ?? "?"} exit=${record.exitCode ?? "?"}${record.timedOut ? " TIMEOUT" : ""} ` +
          `oracle=${record.oraclePass ? "PASS" : "FAIL"} targetChanged=${record.targetFilesChanged ? "yes" : "no"} ` +
          `changed(${record.modifiedFiles.length}/${record.addedFiles.length}/${record.deletedFiles.length}) ` +
          `cost=${record.costUsd === null ? "?" : `$${record.costUsd.toFixed(4)}`} ${Math.round(record.wallMs / 1000)}s` +
          `${record.networkTools.length > 0 ? ` NETWORK=${record.networkTools.map((tool) => tool.name).join(",")}` : ""}`,
      )
      await persist()
    }
  }

  const output = buildOutput()
  await writeFile(runJsonPath, `${JSON.stringify(output, null, 2)}\n`, "utf8")
  await writeFile(path.join(resultsDir, "report.md"), renderReport(output), "utf8")
  db?.close()
  console.log("\n--- summary ---")
  console.log(
    mdTable(
      ["condition", "n", "pass", "rate", "total cost", "median cost", "median wall ms", "network tainted"],
      Object.entries(output.summary).map(([condition, item]) => [
        condition,
        String(item.n),
        String(item.oraclePass),
        `${(item.oraclePassRate * 100).toFixed(1)}%`,
        formatCost(item.totalCostUsd),
        formatCost(item.medianCostUsd),
        item.medianWallMs === null ? "—" : String(item.medianWallMs),
        String(item.networkTainted),
      ]),
    ),
  )
  console.log(
    `spent $${output.spentUsd.toFixed(4)} / limit $${options.limitUsd}${budgetExceeded ? " (budget exceeded)" : ""}`,
  )
  for (const invalid of invalidCases) console.log(`invalid: ${invalid.case} — ${invalid.reason}`)
  if (options.keep) console.log(`kept sandboxes: ${runRoot}`)
  console.log(`results: ${resultsDir}`)
}

if (import.meta.main) await main()
