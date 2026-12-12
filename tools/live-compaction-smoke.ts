#!/usr/bin/env bun
/**
 * tools/live-compaction-smoke.ts — live smoke of the handoff-backed compaction
 * through the real OpenCode v2 server API.
 *
 * Unlike `tools/live-smoke.ts` (one prompt through the CLI), this script boots
 * `opencode serve` in a throwaway project that loads this checkout as a
 * `file://` plugin, drives a session over HTTP and checks that the compaction
 * endpoint applied **our** handoff summary verbatim:
 *
 *   1. create a session and send a seed prompt (first context touch);
 *   2. write `docs/planning/handoff-live.md` with a unique sentinel *after* it;
 *   3. queue a compaction and send the continue prompt;
 *   4. read the session context and require a completed compaction message whose
 *      `summary` carries the sentinel + the "Handoff checkpoint" header and
 *      whose `metadata.source` is `orch_uni.handoff`.
 *
 * Isolation is intentionally narrow: `OPENCODE_CONFIG_DIR` points at the temp
 * project, but it isolates the **config** source only. The data directory,
 * cache, provider auth and the session store still come from the host's global
 * OpenCode state. The script therefore deletes its session with
 * `DELETE /api/session/:id` and reports a cleanup failure with the session id.
 *
 * Diagnostic output is redacted: the server password and `Authorization: Basic`
 * values never reach stdout/stderr (see `redactSecret`). On a start timeout the
 * child process is killed and awaited before the error is reported.
 *
 * Exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (no `opencode` binary found — an
 * explicit skip, not a success), 3 = the smoke passed but a cleanup step
 * failed (session DELETE, process tree kill or temp removal). The server
 * password is read from stdout and sent as HTTP Basic (`opencode:<password>`),
 * exactly like the host does.
 *
 * Usage:
 *   bun tools/live-compaction-smoke.ts [--model <provider/model>] [--keep]
 *
 * Env:
 *   OPENCODE_BIN                  explicit CLI path (a `.cmd` shim runs via ComSpec)
 *   OPENCODE_SMOKE_MODEL          default model when `--model` is absent
 *   OPENCODE_SMOKE_START_TIMEOUT_MS server start timeout (default 30000)
 */
import { randomUUID } from "node:crypto"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { resolveOpencodeBin } from "./opencode-bin"

const ROOT = path.resolve(import.meta.dir, "..")
const DEFAULT_START_TIMEOUT_MS = 30_000
const TURN_TIMEOUT_MS = 180_000
const STOP_TIMEOUT_MS = 5_000
const OUTPUT_TAIL_CHARS = 3000
const SEED_PROMPT = "Reply with exactly SEED-OK and nothing else. Do not call any tools."
const CONTINUE_PROMPT = "Reply with exactly CONT-OK and nothing else."
const HANDOFF_PATH = "docs/planning/handoff-live.md"

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log(
    [
      "bun tools/live-compaction-smoke.ts [options]",
      "  --model <provider/model>  модель для смоука (по умолчанию OPENCODE_SMOKE_MODEL или дефолт хоста)",
      "  --keep                    оставить временный проект для отладки",
      "  --help                    показать эту справку",
      "",
      "окружение:",
      "  OPENCODE_BIN                    путь к бинарю opencode",
      "  OPENCODE_SMOKE_MODEL            модель по умолчанию, если --model не задан",
      "  OPENCODE_SMOKE_START_TIMEOUT_MS таймаут старта сервера, мс (по умолчанию 30000)",
      "  OPENCODE_SMOKE_STOP_TIMEOUT_MS  ожидание остановки процесса, мс (по умолчанию 5000)",
      "",
      "коды выхода: 0 = OK, 1 = FAIL, 2 = SKIP (opencode не найден), 3 = smoke OK, но cleanup failed",
    ].join("\n"),
  )
}

function parseArgs(argv: string[]): Options {
  const options: Options = { keep: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`live-compaction-smoke: ${arg} требует значение`)
        usage()
        process.exit(2)
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--model": {
        const value = next()
        if (!value.trim()) {
          console.error("live-compaction-smoke: --model ожидает непустое <provider/model>")
          process.exit(2)
        }
        options.model = value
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
        console.error(`live-compaction-smoke: неизвестный аргумент "${arg}"`)
        usage()
        process.exit(2)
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

/** Per-phase stop wait (`OPENCODE_SMOKE_STOP_TIMEOUT_MS` override, tests). */
function stopTimeoutMs(): number {
  const raw = Number(process.env.OPENCODE_SMOKE_STOP_TIMEOUT_MS)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : STOP_TIMEOUT_MS
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Generic banner heuristic, used only when the exact password is unknown:
 * a ≥8-char token with a digit and a `-`/`_`/`+`/`/`/`=` marker or length ≥20.
 * `authentication-failed`, `authentication` and `Authentication1` stay safe;
 * `S3cr3t-Token`, `Case-Secret1`, `Equ4ls-Secret`, `Abc-12345` and a long
 * hyphen-less random password are redacted.
 */
function looksLikeBannerSecret(token: string): boolean {
  if (token.length < 8) return false
  if (!/[0-9]/.test(token)) return false
  return /[-_+/=]/.test(token) || token.length >= 20
}

/**
 * Generic Basic heuristic, used only when the exact password is unknown: a
 * valid base64 token (≥8, length % 4 == 0) whose decoded bytes contain `:`.
 * `dXNlcjpwYXNz` (user:pass) and a lowercase-only colon token match;
 * `CamelCase`, `CamelCaseLong`, `Authentication1`, `abc12345`,
 * `abcdefghijkl` and `auth-nocolon` do not.
 */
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

/**
 * Remove credentials from any diagnostic text. When `exactPassword` is known
 * (env or the parsed banner), that exact string and its
 * `Basic base64("opencode:"+password)` token are replaced verbatim everywhere.
 * The generic heuristics then run **always**, so a second banner/Basic
 * credential in the same log is still redacted; they are narrow enough to keep
 * safe prose intact. URL userinfo is always redacted.
 */
export function redactSecret(text: string, exactPassword?: string): string {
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
  /** Set instead of `exitCode` when the process was terminated by a signal (Linux/Windows Bun). */
  readonly signalCode?: string | number | null
  kill: (signal?: NodeJS.Signals) => void
}

/** A process is gone when either the exit code or the terminating signal is set. */
function hasExited(proc: Killable): boolean {
  return proc.exitCode !== null || (proc.signalCode ?? null) !== null
}

/** Absolute taskkill path: a PATH shim must never decide whether the tree dies. */
function taskkillBinary(): string {
  const root = process.env.SystemRoot ?? process.env.windir ?? "C:\\Windows"
  return path.join(root, "System32", "taskkill.exe")
}

/** Run `taskkill /T /F`; `false` means the tree kill was not confirmed. */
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

/**
 * Kill the whole process tree. On Windows the absolute `taskkill /T /F` result
 * is checked; rc != 0 falls back to `proc.kill()` and one repeated absolute
 * taskkill. On POSIX the child is a process-group leader: SIGTERM, then
 * SIGKILL on the group in the hard pass. Returns whether the tree kill was
 * confirmed (a direct `proc.kill()` alone on Windows does not prove the tree).
 */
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
export async function stopProcess(proc: Killable): Promise<boolean> {
  // A process that already exited needs no kill: taskkill on a reaped PID would
  // fail and turn a clean shutdown into a false cleanup failure (exit 3).
  // A signal-terminated process has `signalCode` set and `exitCode === null`
  // (Linux), so both markers must count as "already gone".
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
  // A confirmed tree kill (taskkill/group) or a natural exit (`exitCode`) is
  // success. A signal-only termination after a failed tree kill is not proof
  // of the tree: the direct `proc.kill()` may leave children behind, so it
  // stays an honest cleanup failure (exit 3).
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

/** Mutable cleanup outcome: a failure after a successful smoke turns exit 0 into 3. */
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

/** Boot `opencode serve`, read the password/listen lines and wait for `/api/info`. */
async function startServer(bin: string, project: string, port: number, cleanup: CleanupState): Promise<ServerHandle> {
  const stdout: string[] = []
  const stderr: string[] = []
  // The host may honor OPENCODE_SERVER_PASSWORD and not print the banner at
  // all; the env value is then the fallback exact secret.
  const envPassword = process.env.OPENCODE_SERVER_PASSWORD?.trim()
  const bannerCandidates: string[] = []
  // Deterministic choice: the last banner candidate carrying a digit wins;
  // with no digit candidate the env password (if set) wins; otherwise the last
  // candidate is used. This keeps a prose-only line from overriding the real
  // banner, while a host with no banner still authenticates via env.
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
    // `PWD` fixes the session location; `OPENCODE_CONFIG_DIR` makes the temp
    // project's `opencode.json` the only config source (like live-smoke.ts).
    env: { ...process.env, PWD: project, OPENCODE_CONFIG_DIR: project },
    stdout: "pipe",
    stderr: "pipe",
    // A POSIX process group lets killTree(-pid) reach the server's children.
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
          // Collect every banner-shaped line (token any length); the effective
          // password is chosen deterministically by `choosePassword`.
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
    // Fail fast when the server exits (port race, broken binary) instead of
    // waiting for the full start timeout.
    await waitFor(
      () => (state.password !== undefined && state.baseUrl !== undefined) || hasExited(proc),
      startTimeoutMs(),
      "server banner and listening URL",
    )
  } catch (error) {
    if (!(await stopProcess(proc))) {
      cleanup.failed = true
      console.error("live-compaction-smoke: server process cleanup failed after a start error")
    }
    throw new Error(
      `${errorMessage(error)}; exit=${proc.exitCode ?? proc.signalCode ?? "?"}\n${safeTail(stderr.join(""))}`,
    )
  }
  if (state.password === undefined || state.baseUrl === undefined) {
    if (!(await stopProcess(proc))) {
      cleanup.failed = true
      console.error("live-compaction-smoke: server process cleanup failed before listening")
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
  // The start succeeded: freeze the deterministic choice so unrelated log
  // lines after startup cannot redefine the exact secret.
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

/** Message-like rows from the context/compaction response. */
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

/** All assistant text parts from a context response, joined for the turn checks. */
function assistantText(messages: readonly Record<string, unknown>[]): string {
  const texts: string[] = []
  for (const message of messages) {
    if (message.type !== "assistant" || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      const record = asRecord(part)
      if (record?.type === "text" && typeof record.text === "string") texts.push(record.text)
    }
  }
  return texts.join("\n")
}

async function run(handle: ServerHandle, project: string, cleanup: CleanupState): Promise<void> {
  const api = apiClient(handle)
  const info = await api.get("/api/info")
  const version = typeof info.version === "string" ? info.version : "unknown"
  console.log(`live-compaction-smoke: server ${handle.baseUrl} (version ${version})`)

  const created = await api.post("/api/session", {
    title: `live-compaction-${Date.now()}`,
    location: { directory: project },
  })
  const sessionID = asRecord(created?.data)?.id
  if (typeof sessionID !== "string" || sessionID === "") throw new Error("session create returned no id")
  console.log(`live-compaction-smoke: session ${sessionID}`)

  try {
    await api.post(`/api/session/${sessionID}/prompt`, { text: SEED_PROMPT })
    await api.post(`/api/experimental/session/${sessionID}/wait`)
    // Q5: the seed turn must really answer before the checkpoint is written.
    const seedMessages = contextMessages(await api.get(`/api/session/${sessionID}/context`))
    const seedText = assistantText(seedMessages)
    if (!seedText.includes("SEED-OK")) {
      throw new Error(
        `seed turn did not answer SEED-OK (types: ${seedMessages.map((m) => String(m.type)).join(",")}; ` +
          `text: ${redact(seedText.slice(0, 200))})`,
      )
    }
    console.log("live-compaction-smoke: seed turn done; writing the handoff")

    const sentinel = `LIVE-COMPACTION-${randomUUID()}`
    const handoff = [
      "# Live compaction handoff",
      "",
      `Sentinel: ${sentinel}`,
      "",
      "The live smoke asserts that this checkpoint is carried into the compaction summary verbatim.",
      "",
    ].join("\n")
    await mkdir(path.join(project, "docs", "planning"), { recursive: true })
    await writeFile(path.join(project, HANDOFF_PATH), handoff, "utf8")

    await api.post(`/api/session/${sessionID}/compact`, {})
    await api.post(`/api/experimental/session/${sessionID}/wait`)
    await api.post(`/api/session/${sessionID}/prompt`, { text: CONTINUE_PROMPT })
    await api.post(`/api/experimental/session/${sessionID}/wait`)
    console.log("live-compaction-smoke: compaction turn done; checking the context")

    const messages = contextMessages(await api.get(`/api/session/${sessionID}/context`))
    const continueText = assistantText(messages)
    if (!continueText.includes("CONT-OK")) {
      throw new Error(`continue turn did not answer CONT-OK: ${redact(continueText.slice(0, 200))}`)
    }
    const compaction = messages.find((message) => message.type === "compaction" && message.status === "completed")
    if (compaction === undefined) {
      throw new Error(`no completed compaction in the context (${messages.map((m) => m.type).join(", ")})`)
    }
    const summary = typeof compaction.summary === "string" ? compaction.summary : ""
    if (!summary.includes(sentinel)) throw new Error("compaction summary does not carry the handoff sentinel")
    if (!summary.includes("Handoff checkpoint")) throw new Error("compaction summary has no handoff header")
    const metadata = asRecord(compaction.metadata)
    if (metadata?.source !== "orch_uni.handoff") {
      throw new Error(`compaction metadata.source is ${String(metadata?.source)}`)
    }
    console.log("live-compaction-smoke: OK (handoff summary + metadata confirmed)")
  } finally {
    // Q4: the session delete is part of the verdict, not a silent best effort.
    try {
      await api.remove(`/api/session/${sessionID}`)
    } catch (error) {
      cleanup.failed = true
      console.warn(`live-compaction-smoke: session ${sessionID} cleanup failed: ${redact(errorMessage(error))}`)
    }
  }
}

async function main(): Promise<number> {
  const options = parseArgs(Bun.argv.slice(2))
  if (options.help) {
    usage()
    return 0
  }
  const bin = resolveOpencodeBin()
  if (bin === null) {
    console.log("live-compaction-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined

  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-compaction-"))
  const cleanup: CleanupState = { failed: false }
  let handle: ServerHandle | undefined
  let code = 1
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [pathToFileURL(ROOT).href],
      // The smoke drives one explicit compaction; background/auto rules would
      // add a second, unrelated summary.
      compaction: { auto: false, background: false },
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")

    console.log(`live-compaction-smoke: bin     ${bin}`)
    console.log(`live-compaction-smoke: project ${project}`)
    console.log(`live-compaction-smoke: plugin  ${pathToFileURL(ROOT).href}`)
    if (model) console.log(`live-compaction-smoke: model   ${model}`)

    // Port 0 lets the OS pick a free port: no reserve/release race, and the
    // printed `server listening on …` URL is the authority for the client.
    handle = await startServer(bin, project, 0, cleanup)
    await run(handle, project, cleanup)
    code = 0
  } catch (error) {
    console.error(`live-compaction-smoke: FAIL (${redact(errorMessage(error))})`)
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
        console.error("live-compaction-smoke: cleanup failed: server process tree kill not confirmed")
      }
    }
    if (options.keep) {
      console.log(`live-compaction-smoke: kept ${project}`)
    } else {
      try {
        await rm(project, { recursive: true, force: true })
      } catch (error) {
        cleanup.failed = true
        console.error(`live-compaction-smoke: cleanup failed for ${project}: ${redact(errorMessage(error))}`)
      }
    }
  }
  if (cleanup.failed) {
    console.error("live-compaction-smoke: cleanup failure")
    return code === 0 ? 3 : 1
  }
  return code
}

if (import.meta.main) process.exit(await main())
