#!/usr/bin/env bun
/**
 * tools/live-cache-smoke.ts — reproducible live prompt-cache measurement
 * through the real OpenCode v2 server API.
 *
 * Boots `opencode serve` in a throwaway project that loads this checkout as a
 * `file://` plugin, creates one session and measures per-turn assistant usage:
 *
 *   1. seed turn with a large deterministic filler prompt (~20k tokens) asking
 *      for a short exact reply (`SEED-OK`) and no tools;
 *   2. four short turns asking for `TURN-<n>-OK` only;
 *   3. after each turn, collect assistant step usage from
 *      `GET /api/session/:id/context` (per-message `tokens`/`cost`). When the
 *      API exposes no per-message tokens, fall back to cumulative diffs of
 *      `GET /api/session/:id` and report that source in the output.
 *
 * Output: a per-turn table (prompt, fresh, cache read, hit %, cold?, cost), a
 * summary (lifetime hit, warm hit, steady-state warm hit, cold misses, cost)
 * via `lib/cache-metrics`, and raw JSON to `--out <path>` (default: temp
 * project, kept only with `--keep`). Diagnostic output is redacted (server
 * password and Basic auth values never reach stdout/stderr); the session,
 * server process tree and temp project are cleaned up.
 *
 * Exit codes: 0 = measurement completed (and `--min-warm-hit`, when passed, was
 * met by the steady-state warm hit of turns 2..N), 1 = FAIL
 * (request/measurement/cleanup error or steady-state warm hit below the
 * threshold), 2 = SKIP (no `opencode` binary found).
 *
 * Usage:
 *   bun tools/live-cache-smoke.ts [--model <provider/model>] [--out <path>]
 *                                 [--min-warm-hit <pct>] [--keep]
 *
 * Env:
 *   OPENCODE_BIN                  explicit CLI path (a `.cmd` shim runs via ComSpec)
 *   OPENCODE_SMOKE_MODEL          default model when `--model` is absent
 *   OPENCODE_SMOKE_START_TIMEOUT_MS server start timeout (default 30000)
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  CACHE_COLD_MISS_DEFAULTS,
  type CacheStepMetrics,
  type CacheStepUsage,
  type CacheSummary,
  stepCacheMetrics,
  summarizeCacheSteps,
  summarizeSteadyTurns,
} from "../lib/cache-metrics"
import { resolveOpencodeBin } from "./opencode-bin"

const ROOT = path.resolve(import.meta.dir, "..")
const DEFAULT_MODEL = "deepseek/deepseek-flash"
const DEFAULT_START_TIMEOUT_MS = 30_000
const TURN_TIMEOUT_MS = 180_000
const STOP_TIMEOUT_MS = 5_000
const OUTPUT_TAIL_CHARS = 3000
const FILLER_TARGET_CHARS = 80_000
const TURN_COUNT = 4
const SEED_INSTRUCTION = "Reply with exactly SEED-OK and nothing else. Do not use tools."
const FILLER_LINE =
  "Cache baseline filler record: stable prefix text for measuring prompt-cache reuse across turns without tool calls. "

interface Options {
  model: string
  out?: string
  minWarmHit?: number
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log(
    [
      "bun tools/live-cache-smoke.ts [options]",
      "  --model <provider/model>  модель для замера (по умолчанию OPENCODE_SMOKE_MODEL или deepseek/deepseek-flash)",
      "  --out <path>              записать сырой JSON результата в файл",
      "  --min-warm-hit <pct>      завершиться с кодом 1, если steady-state warm hit (ходы 2..N, без первого/seed) ниже порога (0..100); при <2 ходах steady = 0",
      "  --keep                    оставить временный проект (и сырой JSON по умолчанию)",
      "  --help                    показать эту справку",
      "",
      "окружение:",
      "  OPENCODE_BIN                    путь к бинарю opencode",
      "  OPENCODE_SMOKE_MODEL            модель по умолчанию, если --model не задан",
      "  OPENCODE_SMOKE_START_TIMEOUT_MS таймаут старта сервера, мс (по умолчанию 30000)",
      "  OPENCODE_SMOKE_STOP_TIMEOUT_MS  ожидание остановки процесса, мс (по умолчанию 5000)",
      "",
      "коды выхода: 0 = OK, 1 = FAIL, 2 = SKIP (opencode не найден)",
    ].join("\n"),
  )
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    model: process.env.OPENCODE_SMOKE_MODEL ?? DEFAULT_MODEL,
    keep: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`live-cache-smoke: ${arg} требует значение`)
        usage()
        process.exit(1)
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--model": {
        const value = next()
        if (!value.trim()) {
          console.error("live-cache-smoke: --model ожидает непустое <provider/model>")
          process.exit(1)
        }
        options.model = value
        break
      }
      case "--out": {
        const value = next()
        if (!value.trim()) {
          console.error("live-cache-smoke: --out ожидает непустой путь")
          process.exit(1)
        }
        options.out = value
        break
      }
      case "--min-warm-hit": {
        const value = next()
        const parsed = Number(value)
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
          console.error("live-cache-smoke: --min-warm-hit ожидает число от 0 до 100")
          process.exit(1)
        }
        options.minWarmHit = parsed
        break
      }
      case "--keep":
        options.keep = true
        break
      case "--help":
      case "-h":
        options.help = true
        break
      default:
        console.error(`live-cache-smoke: неизвестный аргумент "${arg}"`)
        usage()
        process.exit(1)
    }
  }
  return options
}

/** On Windows a `.cmd`/`.bat` shim is run through the command interpreter. */
function spawnCommand(bin: string, args: readonly string[]): string[] {
  if (process.platform === "win32" && /\.(cmd|bat)$/i.test(bin)) {
    return [process.env.ComSpec ?? "cmd.exe", "/c", bin, ...args]
  }
  return [bin, ...args]
}

/** Server start timeout in milliseconds (`OPENCODE_SMOKE_START_TIMEOUT_MS` override). */
function startTimeoutMs(): number {
  const raw = Number(process.env.OPENCODE_SMOKE_START_TIMEOUT_MS)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_START_TIMEOUT_MS
}

/** Per-phase stop wait (`OPENCODE_SMOKE_STOP_TIMEOUT_MS` override). */
function stopTimeoutMs(): number {
  const raw = Number(process.env.OPENCODE_SMOKE_STOP_TIMEOUT_MS)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : STOP_TIMEOUT_MS
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Banner heuristic used only when the exact password is unknown. */
function looksLikeBannerSecret(token: string): boolean {
  if (token.length < 8) return false
  if (!/[0-9]/.test(token)) return false
  return /[-_+/=]/.test(token) || token.length >= 20
}

/** Basic-auth heuristic used only when the exact password is unknown. */
function looksLikeBasicSecret(token: string): boolean {
  if (token.length < 8 || token.length % 4 !== 0) return false
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(token)) return false
  try {
    return Buffer.from(token, "base64").includes(0x3a)
  } catch {
    return false
  }
}

/** Exact password parsed from the banner or taken from OPENCODE_SERVER_PASSWORD. */
let exactServerPassword: string | undefined
/** Once the server starts, later log lines must not change the captured password. */
let passwordCaptureFrozen = false

/** Redact with the exact banner password (when known) plus URL userinfo. */
function redact(text: string): string {
  return redactSecret(text, exactServerPassword)
}

/** Remove credentials from any diagnostic text. */
function redactSecret(text: string, exactPassword?: string): string {
  let result = text
  if (exactPassword !== undefined && exactPassword !== "") {
    result = result.split(exactPassword).join("[redacted]")
    const basic = Buffer.from(`opencode:${exactPassword}`).toString("base64")
    result = result.split(basic).join("[redacted]")
  }
  return result
    .replace(/^([ \t]*server\s+password\s*[:=]?\s*)(\S+)\s*$/gim, (match, prefix: string, token: string) =>
      looksLikeBannerSecret(token) ? `${prefix}[redacted]` : match,
    )
    .replace(/Authorization\s*:?\s*Basic\s+([^\s\r\n]+)/gi, (match, token: string) =>
      looksLikeBasicSecret(token) ? "Authorization: Basic [redacted]" : match,
    )
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]*@/gi, "$1[redacted]@")
}

function tail(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= OUTPUT_TAIL_CHARS) return trimmed
  return `…${trimmed.slice(-OUTPUT_TAIL_CHARS)}`
}

/** Redacted and bounded diagnostic text for error paths. */
function safeTail(text: string): string {
  return tail(redact(text))
}

interface Killable {
  readonly pid?: number
  readonly exitCode: number | null
  readonly signalCode?: string | number | null
  kill: (signal?: NodeJS.Signals) => void
}

function hasExited(proc: Killable): boolean {
  return proc.exitCode !== null || (proc.signalCode ?? null) !== null
}

function taskkillBinary(): string {
  const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows"
  return path.join(root, "System32", "taskkill.exe")
}

function runTaskkill(pid: number): boolean {
  try {
    const result = Bun.spawnSync([taskkillBinary(), "/PID", String(pid), "/T", "/F"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    return result.exitCode === 0
  } catch {
    return false
  }
}

/** Kill the child process tree; on Windows verify `taskkill /T /F`. */
function killTree(proc: Killable, hard = false): boolean {
  const pid = proc.pid
  if (process.platform === "win32" && pid !== undefined) {
    if (runTaskkill(pid)) return true
    try {
      proc.kill()
    } catch {
      // already exited
    }
    return runTaskkill(pid)
  }
  if (pid !== undefined) {
    try {
      process.kill(-pid, hard ? "SIGKILL" : "SIGTERM")
      return true
    } catch {
      // not a process-group leader — fall back to the direct kill
    }
  }
  try {
    if (hard) proc.kill("SIGKILL")
    else proc.kill()
    return true
  } catch {
    return false
  }
}

/** Kill the child (tree) and wait for its exit, with SIGKILL/taskkill retry. */
async function stopProcess(proc: Killable): Promise<boolean> {
  if (hasExited(proc)) return true
  let treeKilled = killTree(proc, false)
  const waitExit = async (timeoutMs: number): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs
    while (!hasExited(proc) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    return hasExited(proc)
  }
  const timeout = stopTimeoutMs()
  if (await waitExit(timeout)) return treeKilled || proc.exitCode !== null
  treeKilled = killTree(proc, true) || treeKilled
  if (await waitExit(timeout)) return treeKilled || proc.exitCode !== null
  return treeKilled
}

/** Poll `predicate` until it is true or the deadline passes. */
async function waitFor(predicate: () => boolean, timeoutMs: number, what: string): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timeout waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

type ServerProcess = ReturnType<typeof Bun.spawn>

interface CleanupState {
  failed: boolean
}

interface ServerHandle {
  readonly proc: ServerProcess
  readonly baseUrl: string
  readonly password: string
  readonly stdout: string[]
  readonly stderr: string[]
}

/** Boot `opencode serve`, read the password/listen lines and keep the process handle. */
async function startServer(bin: string, project: string, port: number, cleanup: CleanupState): Promise<ServerHandle> {
  const stdout: string[] = []
  const stderr: string[] = []
  const envPassword = process.env.OPENCODE_SERVER_PASSWORD?.trim()
  const bannerCandidates: string[] = []
  const choosePassword = (): string | undefined => {
    const withDigit = bannerCandidates.filter((candidate) => /[0-9]/.test(candidate))
    return withDigit.at(-1) ?? (envPassword !== undefined && envPassword !== "" ? envPassword : bannerCandidates.at(-1))
  }
  const state = {
    password: envPassword !== undefined && envPassword !== "" ? envPassword : (undefined as string | undefined),
    baseUrl: undefined as string | undefined,
  }
  if (state.password !== undefined) exactServerPassword = state.password
  const proc = Bun.spawn(spawnCommand(bin, ["serve", "--hostname", "127.0.0.1", "--port", String(port)]), {
    cwd: project,
    env: { ...process.env, PWD: project, OPENCODE_CONFIG_DIR: project },
    stdout: "pipe",
    stderr: "pipe",
    detached: process.platform !== "win32",
  })
  const pump = async (stream: ReadableStream<Uint8Array>, sink: string[]): Promise<void> => {
    const decoder = new TextDecoder()
    let seen = 0
    try {
      for await (const chunk of stream) {
        sink.push(decoder.decode(chunk, { stream: true }))
        const joined = sink.join("")
        if (!passwordCaptureFrozen) {
          const matches = [...joined.matchAll(/^[ \t]*server\s+password[:=]?\s+(\S+)\s*$/gim)]
          for (let index = seen; index < matches.length; index += 1) {
            const token = matches[index]?.[1]
            if (token !== undefined) bannerCandidates.push(token)
          }
          seen = matches.length
          const effective = choosePassword()
          if (effective !== undefined) {
            state.password = effective
            exactServerPassword = effective
          }
        }
        const listening = /server listening on (\S+)/.exec(joined)
        if (listening !== null) state.baseUrl = listening[1]
      }
    } catch {
      // The stream ends when the server exits; the wait below reports it.
    }
  }
  void pump(proc.stdout as ReadableStream<Uint8Array>, stdout)
  void pump(proc.stderr as ReadableStream<Uint8Array>, stderr)

  try {
    await waitFor(
      () => (state.password !== undefined && state.baseUrl !== undefined) || hasExited(proc),
      startTimeoutMs(),
      "server banner and listening URL",
    )
  } catch (error) {
    if (!(await stopProcess(proc))) {
      cleanup.failed = true
      console.error("live-cache-smoke: server process cleanup failed after a start error")
    }
    throw new Error(
      `${errorMessage(error)}; exit=${proc.exitCode ?? proc.signalCode ?? "?"}\n${safeTail(stderr.join(""))}`,
    )
  }
  if (state.password === undefined || state.baseUrl === undefined) {
    if (!(await stopProcess(proc))) {
      cleanup.failed = true
      console.error("live-cache-smoke: server process cleanup failed before listening")
    }
    throw new Error(
      `server exited before listening (exit=${proc.exitCode ?? proc.signalCode ?? "?"})\n${safeTail(stderr.join(""))}`,
    )
  }
  let parsed: URL
  try {
    parsed = new URL(state.baseUrl)
  } catch {
    if (!(await stopProcess(proc))) cleanup.failed = true
    throw new Error(`server printed an unparsable url: ${safeTail(state.baseUrl)}`)
  }
  if (port !== 0 && parsed.port !== String(port)) {
    if (!(await stopProcess(proc))) cleanup.failed = true
    throw new Error(`server listened on ${state.baseUrl}, expected the reserved port ${port}`)
  }
  const finalPassword = choosePassword()
  if (finalPassword !== undefined) {
    state.password = finalPassword
    exactServerPassword = finalPassword
  }
  passwordCaptureFrozen = true
  return { proc, baseUrl: state.baseUrl, password: state.password, stdout, stderr }
}

interface ApiClient {
  readonly get: (pathname: string) => Promise<Record<string, unknown>>
  readonly post: (pathname: string, body?: unknown) => Promise<Record<string, unknown> | undefined>
  readonly remove: (pathname: string) => Promise<void>
}

function apiClient(handle: ServerHandle): ApiClient {
  const authorization = `Basic ${Buffer.from(`opencode:${handle.password}`).toString("base64")}`
  const request = async (method: string, pathname: string, body?: unknown): Promise<Response> => {
    const response = await fetch(`${handle.baseUrl}${pathname}`, {
      method,
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TURN_TIMEOUT_MS),
    })
    if (!response.ok) {
      const text = await response.text()
      throw new Error(`${method} ${pathname} → ${response.status}: ${redact(text.slice(0, 500))}`)
    }
    return response
  }
  const json = async (response: Response): Promise<Record<string, unknown> | undefined> => {
    const text = await response.text()
    return text === "" ? undefined : (JSON.parse(text) as Record<string, unknown>)
  }
  return {
    get: async (pathname) => ((await json(await request("GET", pathname))) ?? {}) as Record<string, unknown>,
    post: async (pathname, body) => json(await request("POST", pathname, body)),
    remove: async (pathname) => {
      await request("DELETE", pathname)
    },
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function contextMessages(context: Record<string, unknown>): Record<string, unknown>[] {
  const data = context.data
  if (!Array.isArray(data)) throw new Error("context response has no data array")
  return data.map(asRecord).filter((item): item is Record<string, unknown> => item !== undefined)
}

/** All assistant text parts from one message, joined for the reply check. */
function assistantMessageText(message: Record<string, unknown>): string {
  if (!Array.isArray(message.content)) return ""
  const texts: string[] = []
  for (const part of message.content) {
    const record = asRecord(part)
    if (record?.type === "text" && typeof record.text === "string") texts.push(record.text)
  }
  return texts.join("")
}

/** Parse one assistant message's token/cost fields (direct or nested `info`). */
function parseAssistantUsage(message: Record<string, unknown>): CacheStepUsage | undefined {
  const info = asRecord(message.info)
  const tokens = asRecord(message.tokens) ?? asRecord(info?.tokens)
  if (tokens === undefined) return undefined
  const input = tokens.input
  if (typeof input !== "number" || !Number.isFinite(input)) return undefined
  const cache = asRecord(tokens.cache)
  const cost = typeof message.cost === "number" ? message.cost : info?.cost
  return {
    input,
    cacheRead: typeof cache?.read === "number" ? cache.read : undefined,
    cacheWrite: typeof cache?.write === "number" ? cache.write : undefined,
    output: typeof tokens.output === "number" ? tokens.output : undefined,
    costUsd: typeof cost === "number" ? cost : undefined,
  }
}

/** Parse the cumulative session usage snapshot (`GET /api/session/:id`). */
function parseSessionSnapshot(response: Record<string, unknown>): CacheStepUsage {
  const data = asRecord(response.data) ?? response
  const tokens = asRecord(data.tokens)
  const cache = asRecord(tokens?.cache)
  return {
    input: typeof tokens?.input === "number" ? tokens.input : 0,
    cacheRead: typeof cache?.read === "number" ? cache.read : 0,
    cacheWrite: typeof cache?.write === "number" ? cache.write : 0,
    output: typeof tokens?.output === "number" ? tokens.output : 0,
    costUsd: typeof data.cost === "number" ? data.cost : 0,
  }
}

/** Per-turn usage delta from two cumulative snapshots. */
function diffUsage(previous: CacheStepUsage, next: CacheStepUsage): CacheStepUsage {
  const delta = (after: number | undefined, before: number | undefined): number =>
    Math.max(0, (after ?? 0) - (before ?? 0))
  return {
    input: delta(next.input, previous.input),
    cacheRead: delta(next.cacheRead, previous.cacheRead),
    cacheWrite: delta(next.cacheWrite, previous.cacheWrite),
    output: delta(next.output, previous.output),
    costUsd: delta(next.costUsd, previous.costUsd),
  }
}

interface TurnStep {
  readonly id: string
  readonly text: string
  readonly usage: CacheStepUsage
  readonly metrics: CacheStepMetrics
}

interface TurnRecord {
  readonly name: string
  readonly expected: string
  readonly promptChars: number
  readonly steps: readonly TurnStep[]
  readonly summary: CacheSummary
}

interface NewAssistantRow {
  readonly key: string
  readonly text: string
  readonly usage?: CacheStepUsage
  readonly created: number
}

/** New assistant rows in the context (deduplicated by message id across turns). */
function newAssistantRows(context: Record<string, unknown>, seen: Set<string>): NewAssistantRow[] {
  const rows: (NewAssistantRow & { readonly index: number })[] = []
  contextMessages(context).forEach((message, index) => {
    if (message.type !== "assistant") return
    const id = message.id
    const key = typeof id === "string" && id !== "" ? id : `assistant-index-${index}`
    if (seen.has(key)) return
    seen.add(key)
    const time = asRecord(message.time)
    rows.push({
      key,
      text: assistantMessageText(message),
      usage: parseAssistantUsage(message),
      created: typeof time?.created === "number" && Number.isFinite(time.created) ? time.created : 0,
      index,
    })
  })
  return rows.sort((left, right) => left.created - right.created || left.index - right.index)
}

function buildFillerPrompt(): string {
  const lines: string[] = []
  let chars = 0
  let line = 0
  while (chars < FILLER_TARGET_CHARS) {
    const entry = `Line ${String(line).padStart(4, "0")}: ${FILLER_LINE}\n`
    lines.push(entry)
    chars += entry.length
    line += 1
  }
  return `${lines.join("")}\n${SEED_INSTRUCTION}`
}

function formatPercent(rate: number): string {
  return `${(rate * 100).toFixed(2)}%`
}

function formatUsd(value: number): string {
  return value.toFixed(6)
}

function printTable(turns: readonly TurnRecord[]): void {
  const rows: string[][] = [
    ["turn", "steps", "prompt", "fresh", "cacheRead", "hit%", "cold", "costUSD"],
    ...turns.map((turn) => [
      turn.name,
      String(turn.summary.steps),
      String(turn.summary.promptTokens),
      String(turn.summary.freshInput),
      String(turn.summary.cacheRead),
      formatPercent(turn.summary.hitRate),
      turn.summary.coldMisses > 0 ? `yes(${turn.summary.coldMisses})` : "no",
      formatUsd(turn.summary.costUsd),
    ]),
  ]
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)))
  for (const row of rows) {
    console.log(row.map((cell, column) => cell.padEnd(widths[column]!)).join("  "))
  }
}

/** Current git HEAD SHA (diagnostic only; absent when git is unavailable). */
function gitHead(): string | undefined {
  try {
    const result = Bun.spawnSync(["git", "rev-parse", "HEAD"], {
      cwd: ROOT,
      stdout: "pipe",
      stderr: "ignore",
    })
    const text = result.stdout.toString().trim()
    return result.exitCode === 0 && text !== "" ? text : undefined
  } catch {
    return undefined
  }
}

interface RunResult {
  readonly turns: readonly TurnRecord[]
  readonly summary: CacheSummary
  readonly usageSource: "assistant-messages" | "session-snapshot-diff"
  readonly opencodeVersion: string
}

async function readTurnFromMessages(
  api: ApiClient,
  sessionID: string,
  seen: Set<string>,
  name: string,
  expected: string,
  promptChars: number,
): Promise<TurnRecord> {
  const context = await api.get(`/api/session/${sessionID}/context`)
  const rows = newAssistantRows(context, seen)
  const steps: TurnStep[] = []
  for (const row of rows) {
    if (row.usage === undefined) continue
    steps.push({ id: row.key, text: row.text, usage: row.usage, metrics: stepCacheMetrics(row.usage) })
  }
  if (steps.length === 0) {
    throw new Error(
      `turn ${name}: no assistant usage in context response (assistant rows: ${rows.length}; ` +
        `types: ${contextMessages(context)
          .map((message) => String(message.type))
          .join(",")})`,
    )
  }
  const summary = summarizeCacheSteps(steps.map((step) => step.usage))
  if (summary.promptTokens <= 0) throw new Error(`turn ${name}: assistant usage carries no prompt tokens`)
  const reply = steps.map((step) => step.text).join("")
  if (!reply.includes(expected)) {
    console.warn(`live-cache-smoke: warning: turn ${name} reply did not contain ${expected}`)
  }
  return { name, expected, promptChars, steps, summary }
}

async function readTurnFromSnapshot(
  api: ApiClient,
  sessionID: string,
  previous: CacheStepUsage,
  name: string,
  expected: string,
  promptChars: number,
): Promise<{ turn: TurnRecord; cumulative: CacheStepUsage }> {
  const cumulative = parseSessionSnapshot(await api.get(`/api/session/${sessionID}`))
  const delta = diffUsage(previous, cumulative)
  const turn: TurnRecord = {
    name,
    expected,
    promptChars,
    steps: [
      {
        id: `snapshot-${name}`,
        text: "",
        usage: delta,
        metrics: stepCacheMetrics(delta),
      },
    ],
    summary: summarizeCacheSteps([delta]),
  }
  if (turn.summary.promptTokens <= 0) throw new Error(`turn ${name}: session snapshot carries no prompt token growth`)
  return { turn, cumulative }
}

async function run(handle: ServerHandle, project: string, cleanup: CleanupState): Promise<RunResult> {
  const api = apiClient(handle)
  const info = await api.get("/api/info")
  const version = typeof info.version === "string" ? info.version : "unknown"
  console.log(`live-cache-smoke: server ${handle.baseUrl} (version ${version})`)

  const created = await api.post("/api/session", {
    title: `live-cache-${Date.now()}`,
    location: { directory: project },
  })
  const sessionID = asRecord(created?.data)?.id
  if (typeof sessionID !== "string" || sessionID === "") throw new Error("session create returned no id")
  console.log(`live-cache-smoke: session ${sessionID}`)

  try {
    const seedPrompt = buildFillerPrompt()
    await api.post(`/api/session/${sessionID}/prompt`, { text: seedPrompt })
    await api.post(`/api/experimental/session/${sessionID}/wait`)

    const seen = new Set<string>()
    const seedContext = await api.get(`/api/session/${sessionID}/context`)
    const seedRows = newAssistantRows(seedContext, seen)
    const messageSource = seedRows.some((row) => row.usage !== undefined)
    const usageSource: RunResult["usageSource"] = messageSource ? "assistant-messages" : "session-snapshot-diff"
    console.log(
      `live-cache-smoke: usage source ${usageSource} (seed prompt ${seedPrompt.length} chars, ` +
        `${seedRows.length} assistant row(s))`,
    )

    const turns: TurnRecord[] = []
    let cumulative: CacheStepUsage = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, costUsd: 0 }
    if (messageSource) {
      const seedSteps = seedRows
        .filter((row) => row.usage !== undefined)
        .map((row) => ({ id: row.key, text: row.text, usage: row.usage!, metrics: stepCacheMetrics(row.usage!) }))
      const summary = summarizeCacheSteps(seedSteps.map((step) => step.usage))
      if (summary.promptTokens <= 0) throw new Error("seed turn: assistant usage carries no prompt tokens")
      if (
        !seedSteps
          .map((step) => step.text)
          .join("")
          .includes("SEED-OK")
      ) {
        console.warn("live-cache-smoke: warning: seed reply did not contain SEED-OK")
      }
      turns.push({ name: "seed", expected: "SEED-OK", promptChars: seedPrompt.length, steps: seedSteps, summary })
    } else {
      const reading = await readTurnFromSnapshot(api, sessionID, cumulative, "seed", "SEED-OK", seedPrompt.length)
      turns.push(reading.turn)
      cumulative = reading.cumulative
    }

    for (let turnIndex = 1; turnIndex <= TURN_COUNT; turnIndex += 1) {
      const name = `turn-${turnIndex}`
      const expected = `TURN-${turnIndex}-OK`
      const prompt = `Reply with exactly ${expected} and nothing else. Do not use tools.`
      await api.post(`/api/session/${sessionID}/prompt`, { text: prompt })
      await api.post(`/api/experimental/session/${sessionID}/wait`)
      if (messageSource) {
        turns.push(await readTurnFromMessages(api, sessionID, seen, name, expected, prompt.length))
      } else {
        const reading = await readTurnFromSnapshot(api, sessionID, cumulative, name, expected, prompt.length)
        turns.push(reading.turn)
        cumulative = reading.cumulative
      }
    }

    const summary = summarizeCacheSteps(turns.flatMap((turn) => turn.steps.map((step) => step.usage)))
    return { turns, summary, usageSource, opencodeVersion: version }
  } finally {
    try {
      await api.remove(`/api/session/${sessionID}`)
    } catch (error) {
      cleanup.failed = true
      console.warn(`live-cache-smoke: session ${sessionID} cleanup failed: ${redact(errorMessage(error))}`)
    }
  }
}

interface RawResult {
  readonly schema: "cache-smoke/v1"
  readonly createdAt: string
  readonly head?: string
  readonly opencodeVersion: string
  readonly model: string
  readonly config: Record<string, unknown>
  readonly usageSource: string
  readonly thresholds: typeof CACHE_COLD_MISS_DEFAULTS
  readonly seedPromptChars: number
  readonly turns: readonly {
    readonly name: string
    readonly expected: string
    readonly promptChars: number
    readonly summary: CacheSummary
    readonly steps: readonly {
      readonly id: string
      readonly text: string
      readonly usage: CacheStepUsage
      readonly fresh: number
      readonly prompt: number
      readonly cold: boolean
    }[]
  }[]
  readonly summary: CacheSummary & {
    readonly steadyWarmHitRate: number
    readonly steadyWarmPercent: number
  }
  readonly warmHitPercent: number
  readonly steadyWarmHitRate: number
  readonly steadyWarmPercent: number
}

async function main(): Promise<number> {
  const options = parseArgs(Bun.argv.slice(2))
  if (options.help) {
    usage()
    return 0
  }
  const bin = resolveOpencodeBin()
  if (bin === null) {
    console.log("live-cache-smoke: SKIP (opencode not found)")
    return 2
  }

  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-cache-"))
  const cleanup: CleanupState = { failed: false }
  let handle: ServerHandle | undefined
  let code = 1
  try {
    const pluginOptions = {
      mode: "light",
      locale: "en",
      sessionGuard: { promptTokensSoft: 1000, hardPromptTokens: 0, autoCompact: false },
    }
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: pluginOptions }],
      model: options.model,
    }
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")

    console.log(`live-cache-smoke: bin     ${bin}`)
    console.log(`live-cache-smoke: project ${project}`)
    console.log(`live-cache-smoke: plugin  ${pathToFileURL(ROOT).href}`)
    console.log(`live-cache-smoke: model   ${options.model}`)

    handle = await startServer(bin, project, 0, cleanup)
    const result = await run(handle, project, cleanup)
    printTable(result.turns)
    const steadySummary = summarizeSteadyTurns(result.turns.map((turn) => turn.steps.map((step) => step.usage)))
    const warmPercent = result.summary.warmHitRate * 100
    const steadyWarmPercent = steadySummary.warmHitRate * 100
    console.log(
      `live-cache-smoke: summary source=${result.usageSource} steps=${result.summary.steps} ` +
        `prompt=${result.summary.promptTokens} fresh=${result.summary.freshInput} ` +
        `cacheRead=${result.summary.cacheRead} hit=${formatPercent(result.summary.hitRate)} ` +
        `warmHit=${formatPercent(result.summary.warmHitRate)} ` +
        `steadyWarmHit=${formatPercent(steadySummary.warmHitRate)} steadySteps=${steadySummary.steps} ` +
        `coldMisses=${result.summary.coldMisses} ` +
        `costUSD=${formatUsd(result.summary.costUsd)}`,
    )

    const head = gitHead()
    const raw: RawResult = {
      schema: "cache-smoke/v1",
      createdAt: new Date().toISOString(),
      ...(head === undefined ? {} : { head }),
      opencodeVersion: result.opencodeVersion,
      model: options.model,
      config: pluginOptions,
      usageSource: result.usageSource,
      thresholds: CACHE_COLD_MISS_DEFAULTS,
      seedPromptChars: buildFillerPrompt().length,
      turns: result.turns.map((turn) => ({
        name: turn.name,
        expected: turn.expected,
        promptChars: turn.promptChars,
        summary: turn.summary,
        steps: turn.steps.map((step) => ({
          id: step.id,
          text: step.text,
          usage: step.usage,
          fresh: step.metrics.fresh,
          prompt: step.metrics.prompt,
          cold: step.metrics.cold,
        })),
      })),
      summary: {
        ...result.summary,
        steadyWarmHitRate: steadySummary.warmHitRate,
        steadyWarmPercent,
      },
      warmHitPercent: warmPercent,
      steadyWarmHitRate: steadySummary.warmHitRate,
      steadyWarmPercent,
    }
    const rawPath = options.out === undefined ? path.join(project, "result.json") : path.resolve(options.out)
    await mkdir(path.dirname(rawPath), { recursive: true })
    await writeFile(rawPath, `${JSON.stringify(raw, null, 2)}\n`, "utf8")
    if (options.out !== undefined) {
      console.log(`live-cache-smoke: raw ${rawPath}`)
    } else if (options.keep) {
      console.log(`live-cache-smoke: raw ${rawPath}`)
    }

    if (options.minWarmHit !== undefined && steadyWarmPercent < options.minWarmHit) {
      console.error(
        `live-cache-smoke: FAIL steady-state warm hit ${steadyWarmPercent.toFixed(2)}% (turns 2..N) is below ` +
          `--min-warm-hit ${options.minWarmHit}% (summary warm incl. seed: ${warmPercent.toFixed(2)}%)`,
      )
      code = 1
    } else {
      code = 0
    }
    if (options.keep) console.log(`live-cache-smoke: kept ${project}`)
  } catch (error) {
    console.error(`live-cache-smoke: FAIL (${redact(errorMessage(error))})`)
    if (handle !== undefined) {
      const out = safeTail(handle.stdout.join(""))
      const err = safeTail(handle.stderr.join(""))
      if (out) console.error(`--- server stdout (tail) ---\n${out}`)
      if (err) console.error(`--- server stderr (tail) ---\n${err}`)
    }
    code = 1
  } finally {
    if (handle !== undefined) {
      const stopped = await stopProcess(handle.proc)
      if (!stopped) {
        cleanup.failed = true
        console.error("live-cache-smoke: cleanup failed: server process tree kill not confirmed")
      }
    }
    if (!options.keep) {
      try {
        await rm(project, { recursive: true, force: true })
      } catch (error) {
        cleanup.failed = true
        console.error(`live-cache-smoke: cleanup failed for ${project}: ${redact(errorMessage(error))}`)
      }
    }
  }
  if (cleanup.failed) {
    console.error("live-cache-smoke: cleanup failure")
    return code === 0 ? 1 : code
  }
  return code
}

if (import.meta.main) process.exit(await main())
