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
 * explicit skip, not a success). The server password is read from stdout and
 * sent as HTTP Basic (`opencode:<password>`), exactly like the host does.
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
const CONTINUE_PROMPT = "Continue from the handoff. Reply with exactly CONTINUE-OK and nothing else."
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
      "",
      "коды выхода: 0 = OK, 1 = FAIL, 2 = SKIP (opencode не найден)",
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

/** Reserve a free loopback port by binding and immediately releasing it. */
function freePort(): number {
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") })
  const port = server.port
  server.stop(true)
  if (port === undefined) throw new Error("cannot reserve a loopback port")
  return port
}

/** Server start timeout in milliseconds (`OPENCODE_SMOKE_START_TIMEOUT_MS` override). */
function startTimeoutMs(): number {
  const raw = Number(process.env.OPENCODE_SMOKE_START_TIMEOUT_MS)
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : DEFAULT_START_TIMEOUT_MS
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Remove credentials from any diagnostic text: the `server password` line and
 * `Authorization: Basic` headers never survive into logs.
 */
export function redactSecret(text: string): string {
  return text
    .replace(/server password\s+\S+/g, "server password [redacted]")
    .replace(/Authorization:\s*Basic\s+[^\r\n]*/gi, "Authorization: Basic [redacted]")
}

function tail(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= OUTPUT_TAIL_CHARS) return trimmed
  return `…${trimmed.slice(-OUTPUT_TAIL_CHARS)}`
}

/** Redacted and bounded diagnostic text for error paths. */
function safeTail(text: string): string {
  return tail(redactSecret(text))
}

interface Killable {
  readonly pid?: number
  readonly exitCode: number | null
  kill: () => void
}

/**
 * Kill the whole process tree. On Windows `taskkill /T /F` is checked and a
 * non-zero rc falls back to `proc.kill()`; on POSIX the child is spawned as a
 * process-group leader, so `kill(-pid)` reaches its children (a plain
 * `proc.kill()` remains the fallback).
 */
function killTree(proc: Killable): void {
  const pid = proc.pid
  if (process.platform === "win32" && pid !== undefined) {
    try {
      const result = Bun.spawnSync(["taskkill", "/PID", String(pid), "/T", "/F"], {
        stdout: "ignore",
        stderr: "ignore",
      })
      if (result.exitCode === 0) return
    } catch {
      // fall through to the direct kill
    }
  } else if (pid !== undefined) {
    try {
      process.kill(-pid, "SIGTERM")
      return
    } catch {
      // not a process-group leader — fall back to the direct kill
    }
  }
  try {
    proc.kill()
  } catch {
    // already exited
  }
}

/** Kill the child (tree) and wait for its exit, with a bounded second attempt. */
async function stopProcess(proc: Killable): Promise<boolean> {
  killTree(proc)
  const waitExit = async (timeoutMs: number): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs
    while (proc.exitCode === null && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25))
    }
    return proc.exitCode !== null
  }
  if (await waitExit(STOP_TIMEOUT_MS)) return true
  killTree(proc)
  return waitExit(STOP_TIMEOUT_MS)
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

interface ServerHandle {
  readonly proc: ServerProcess
  readonly baseUrl: string
  readonly password: string
  readonly stdout: string[]
  readonly stderr: string[]
}

/** Boot `opencode serve`, read the password/listen lines and wait for `/api/info`. */
async function startServer(bin: string, project: string, port: number): Promise<ServerHandle> {
  const stdout: string[] = []
  const stderr: string[] = []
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
  const state = { password: undefined as string | undefined, baseUrl: undefined as string | undefined }
  const pump = async (stream: ReadableStream<Uint8Array>, sink: string[]): Promise<void> => {
    const decoder = new TextDecoder()
    try {
      for await (const chunk of stream) {
        sink.push(decoder.decode(chunk, { stream: true }))
        const joined = sink.join("")
        const password = /server password (\S+)/.exec(joined)
        if (password !== null) state.password = password[1]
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
      () => (state.password !== undefined && state.baseUrl !== undefined) || proc.exitCode !== null,
      startTimeoutMs(),
      "server banner and listening URL",
    )
  } catch (error) {
    await stopProcess(proc)
    throw new Error(`${errorMessage(error)}; exit=${proc.exitCode ?? "?"}\n${safeTail(stderr.join(""))}`)
  }
  if (state.password === undefined || state.baseUrl === undefined) {
    await stopProcess(proc)
    throw new Error(`server exited before listening (exit=${proc.exitCode ?? "?"})\n${safeTail(stderr.join(""))}`)
  }
  let parsed: URL
  try {
    parsed = new URL(state.baseUrl)
  } catch {
    await stopProcess(proc)
    throw new Error(`server printed an unparsable url: ${safeTail(state.baseUrl)}`)
  }
  if (parsed.port !== String(port)) {
    await stopProcess(proc)
    throw new Error(`server listened on ${state.baseUrl}, expected the reserved port ${port}`)
  }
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
      throw new Error(`${method} ${pathname} → ${response.status}: ${redactSecret(text.slice(0, 500))}`)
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

async function run(handle: ServerHandle, project: string): Promise<void> {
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
    // E3: the session delete is part of the smoke, not a silent best effort.
    try {
      await api.remove(`/api/session/${sessionID}`)
    } catch (error) {
      console.warn(`live-compaction-smoke: session ${sessionID} cleanup failed: ${redactSecret(errorMessage(error))}`)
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
  let handle: ServerHandle | undefined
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

    handle = await startServer(bin, project, freePort())
    await run(handle, project)
    return 0
  } catch (error) {
    console.error(`live-compaction-smoke: FAIL (${redactSecret(errorMessage(error))})`)
    if (handle !== undefined) {
      const out = safeTail(handle.stdout.join(""))
      const err = safeTail(handle.stderr.join(""))
      if (out) console.error(`--- server stdout (tail) ---\n${out}`)
      if (err) console.error(`--- server stderr (tail) ---\n${err}`)
    }
    return 1
  } finally {
    if (handle !== undefined) {
      const exited = await stopProcess(handle.proc)
      if (!exited) console.error("live-compaction-smoke: server process did not exit after the kill")
    }
    if (options.keep) {
      console.log(`live-compaction-smoke: kept ${project}`)
    } else {
      try {
        await rm(project, { recursive: true, force: true })
      } catch (error) {
        console.error(`live-compaction-smoke: cleanup failed for ${project}: ${redactSecret(errorMessage(error))}`)
      }
    }
  }
}

if (import.meta.main) process.exit(await main())
