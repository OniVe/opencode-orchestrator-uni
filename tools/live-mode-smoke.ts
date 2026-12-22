#!/usr/bin/env bun
/**
 * tools/live-mode-smoke.ts — live smoke of runtime mode switching on a real
 * OpenCode server.
 *
 * Boots `opencode serve` with the plugin in `"mode": "light"`, warms the
 * project location once, then verifies without reinstalling or restarting:
 * - `/api/command` exposes `/uni` (plus `/agents-md`, `/spec`, `/handoff`);
 * - RPC `orchestrator.uni.getMode` reports light/config, and `light` already
 *   registers the orchestrator + audit subagents (9 kit agents);
 * - `/uni team` (via the session command API) and RPC `setMode` switch the
 *   server plugin layer without dropping the orchestrator; `resetMode` returns
 *   to `light/config` and keeps the kit agents live;
 * - RPC `getTeam` follows the mode layer: unavailable (`available:false`) in
 *   `light`, `available:true, enabled:true` after `/uni team` (Team mode is on
 *   by default for a new root), `available:true, enabled:true` in `full`, and
 *   unavailable again after `resetMode`;
 * - RPC `setMode`/`resetMode` answer the documented state shape and events.
 *
 * Exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (no `opencode` binary found).
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { resolveOpencodeBin } from "./opencode-bin"

const ROOT = path.resolve(import.meta.dir, "..")
const START_TIMEOUT_MS = 30_000
const WAIT_TIMEOUT_MS = 180_000
const OUTPUT_TAIL_CHARS = 3000
const KIT_AGENTS = [
  "orchestrator",
  "factcheck",
  "empiric",
  "invariant",
  "arbiter",
  "meta",
  "redteam",
  "context-lint",
  "fix-runner",
]

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log("bun tools/live-mode-smoke.ts [--model <provider/model>] [--keep] [--help]")
}

function parseArgs(argv: string[]): Options {
  const options: Options = { keep: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`live-mode-smoke: ${arg} expects a value`)
        process.exit(2)
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--model":
        options.model = next()
        break
      case "--keep":
        options.keep = true
        break
      case "--help":
      case "-h":
        options.help = true
        break
      default:
        console.error(`live-mode-smoke: unknown argument "${arg}"`)
        usage()
        process.exit(2)
    }
  }
  return options
}

function tail(text: string): string {
  const trimmed = text.trim()
  return trimmed.length <= OUTPUT_TAIL_CHARS ? trimmed : `…${trimmed.slice(-OUTPUT_TAIL_CHARS)}`
}

function killTree(proc: { readonly pid?: number; kill: () => void }): void {
  if (process.platform === "win32" && proc.pid !== undefined) {
    try {
      Bun.spawnSync(["taskkill", "/PID", String(proc.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" })
      return
    } catch {
      // fall through
    }
  }
  try {
    proc.kill()
  } catch {
    // already exited
  }
}

async function sleep(ms: number): Promise<void> {
  await Bun.sleep(ms)
}

interface ServerHandle {
  readonly proc: { readonly pid?: number; kill: () => void; exited: Promise<number> }
  readonly baseUrl: string
  readonly password: string
  readonly stdout: string[]
  readonly stderr: string[]
}

async function startServer(bin: string, project: string): Promise<ServerHandle> {
  const stdout: string[] = []
  const stderr: string[] = []
  const proc = Bun.spawn([bin, "serve", "--hostname", "127.0.0.1", "--port", "0"], {
    cwd: project,
    env: { ...process.env, PWD: project, OPENCODE_CONFIG_DIR: project },
    stdout: "pipe",
    stderr: "pipe",
  })
  const state: { baseUrl?: string; password?: string } = {}
  const pump = async (stream: ReadableStream<Uint8Array>, sink: string[]): Promise<void> => {
    const decoder = new TextDecoder()
    try {
      for await (const chunk of stream) {
        sink.push(decoder.decode(chunk, { stream: true }))
        const joined = sink.join("")
        const listening = /server listening on (\S+)/.exec(joined)
        if (listening !== null && state.baseUrl === undefined) state.baseUrl = listening[1]
        const passwords = [...joined.matchAll(/^[ \t]*server\s+password[:=]?\s+(\S+)\s*$/gim)]
        const withDigit = passwords.map((match) => match[1] as string).filter((value) => /[0-9]/.test(value))
        const chosen = withDigit.at(-1) ?? passwords.at(-1)?.[1]
        if (chosen !== undefined) state.password = chosen
      }
    } catch {
      // stream ends with the process
    }
  }
  void pump(proc.stdout as ReadableStream<Uint8Array>, stdout)
  void pump(proc.stderr as ReadableStream<Uint8Array>, stderr)
  const deadline = Date.now() + START_TIMEOUT_MS
  let exitedEarly = false
  void proc.exited.then(() => {
    exitedEarly = true
  })
  while ((state.baseUrl === undefined || state.password === undefined) && !exitedEarly && Date.now() < deadline) {
    await sleep(100)
  }
  if (state.baseUrl === undefined || state.password === undefined) {
    killTree(proc)
    throw new Error(`server did not start within ${START_TIMEOUT_MS} ms; stderr: ${tail(stderr.join(""))}`)
  }
  return { proc, baseUrl: state.baseUrl, password: state.password, stdout, stderr }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function assistantText(context: Record<string, unknown>): string {
  const data = context.data
  if (!Array.isArray(data)) return ""
  const texts: string[] = []
  for (const raw of data) {
    const message = asRecord(raw)
    if (message?.type !== "assistant" || !Array.isArray(message.content)) continue
    for (const part of message.content) {
      const record = asRecord(part)
      if (record?.type === "text" && typeof record.text === "string") texts.push(record.text)
    }
  }
  return texts.join("\n")
}

interface Api {
  get(pathname: string): Promise<Record<string, unknown>>
  post(pathname: string, body?: unknown): Promise<Record<string, unknown> | undefined>
  remove(pathname: string): Promise<void>
}

function apiClient(handle: ServerHandle): Api {
  const authorization = `Basic ${Buffer.from(`opencode:${handle.password}`).toString("base64")}`
  const request = async (method: string, pathname: string, body?: unknown): Promise<Response> => {
    const response = await fetch(`${handle.baseUrl}${pathname}`, {
      method,
      headers: { Authorization: authorization, "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(WAIT_TIMEOUT_MS),
    })
    if (!response.ok)
      throw new Error(`${method} ${pathname} → ${response.status}: ${(await response.text()).slice(0, 400)}`)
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

interface ModeState {
  mode: string
  source: string
  configuredMode: string
}

async function main(): Promise<number> {
  const options = parseArgs(Bun.argv.slice(2))
  if (options.help) {
    usage()
    return 0
  }
  const bin = resolveOpencodeBin()
  if (bin === null) {
    console.log("live-mode-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined
  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-mode-"))
  let handle: ServerHandle | undefined
  let sessionID: string | undefined
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: { mode: "light" } }],
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")
    console.log(`live-mode-smoke: bin     ${bin}`)
    console.log(`live-mode-smoke: project ${project}`)
    console.log(`live-mode-smoke: plugin  ${pathToFileURL(ROOT).href} (mode: light)`)
    if (model) console.log(`live-mode-smoke: model   ${model}`)

    handle = await startServer(bin, project)
    const api = apiClient(handle)
    const info = await api.get("/api/info")
    console.log(`live-mode-smoke: server  ${handle.baseUrl} (version ${String(info.version ?? "unknown")})`)

    const sessionResponse = await api.post("/api/session", {
      title: `mode-root-${Date.now()}`,
      agent: "build",
      location: { directory: project },
    })
    sessionID = String(asRecord(sessionResponse?.data)?.id ?? "")
    if (sessionID === "") throw new Error("session create returned no id")
    // A warm-up turn activates the plugin instance for this project location.
    await api.post(`/api/session/${sessionID}/prompt`, { text: "Reply with exactly READY and nothing else." })
    await api.post(`/api/experimental/session/${sessionID}/wait`)
    const warmup = assistantText(await api.get(`/api/session/${sessionID}/context`))
    if (!warmup.includes("READY")) throw new Error(`warm-up turn did not answer READY: ${tail(warmup)}`)

    const location = `location%5Bdirectory%5D=${encodeURIComponent(project)}`
    const rpcOutput = async (method: string, input: unknown = {}): Promise<Record<string, unknown>> => {
      const response = await api.post(`/api/rpc/orchestrator.uni/${method}?${location}`, { input })
      const output = asRecord(response?.output) ?? asRecord(response)
      if (output === undefined) {
        throw new Error(`RPC ${method} returned an unexpected body: ${JSON.stringify(response)}`)
      }
      return output
    }
    const rpc = async (method: string, input: unknown = {}): Promise<ModeState> => {
      const output = await rpcOutput(method, input)
      if (
        typeof output.mode !== "string" ||
        typeof output.source !== "string" ||
        typeof output.configuredMode !== "string"
      ) {
        throw new Error(`RPC ${method} returned an unexpected body: ${JSON.stringify(output)}`)
      }
      return { mode: output.mode, source: output.source, configuredMode: output.configuredMode }
    }
    const getTeam = async (): Promise<Record<string, unknown>> => {
      const output = await rpcOutput("getTeam", { sessionID })
      if (typeof output.available !== "boolean" || !Array.isArray(output.tasks)) {
        throw new Error(`RPC getTeam returned an unexpected body: ${JSON.stringify(output)}`)
      }
      return output
    }
    const agentNames = async (): Promise<string[]> => {
      const response = await api.get(`/api/agent?${location}`)
      if (!Array.isArray(response.data)) throw new Error("agent list has no data array")
      return response.data
        .map((entry) => asRecord(entry)?.id)
        .filter((id): id is string => typeof id === "string")
        .sort()
    }
    const commandNames = async (): Promise<string[]> => {
      const response = await api.get(`/api/command?${location}`)
      if (!Array.isArray(response.data)) throw new Error("command list has no data array")
      return response.data
        .map((entry) => asRecord(entry)?.name)
        .filter((name): name is string => typeof name === "string")
        .sort()
    }

    const commands = await commandNames()
    for (const name of ["agents-md", "handoff", "spec", "uni"]) {
      if (!commands.includes(name)) throw new Error(`/api/command is missing ${name}: ${commands.join(", ")}`)
    }
    console.log(`live-mode-smoke: commands ${commands.join(", ")}`)

    const initial = await rpc("getMode")
    if (initial.mode !== "light" || initial.source !== "config" || initial.configuredMode !== "light") {
      throw new Error(`unexpected initial mode state: ${JSON.stringify(initial)}`)
    }
    const lightAgents = await agentNames()
    for (const agent of KIT_AGENTS) {
      if (!lightAgents.includes(agent)) {
        throw new Error(`light mode is missing kit agent ${agent}: ${lightAgents.join(", ")}`)
      }
    }
    const lightTeam = await getTeam()
    if (lightTeam.available !== false) {
      throw new Error(`getTeam in light mode must be unavailable: ${JSON.stringify(lightTeam)}`)
    }
    console.log("live-mode-smoke: getTeam light unavailable OK")

    // `/uni team` through the real session command API: no reinstall, no restart.
    await api.post(`/api/session/${sessionID}/command`, { name: "uni", text: "team" })
    const team = await rpc("getMode")
    if (team.mode !== "team" || team.source !== "stored") {
      throw new Error(`/uni team did not persist the team mode: ${JSON.stringify(team)}`)
    }
    const teamAgents = await agentNames()
    for (const agent of KIT_AGENTS) {
      if (!teamAgents.includes(agent)) throw new Error(`team mode dropped kit agent ${agent}`)
    }
    const teamTeam = await getTeam()
    if (teamTeam.available !== true || teamTeam.enabled !== true) {
      throw new Error(`getTeam after /uni team must be available and enabled: ${JSON.stringify(teamTeam)}`)
    }
    console.log("live-mode-smoke: getTeam team available/enabled OK")
    console.log("live-mode-smoke: /uni team OK")

    // RPC full switch keeps the nine kit agents live and adds Team + guards.
    const full = await rpc("setMode", { mode: "full" })
    if (full.mode !== "full" || full.source !== "stored") {
      throw new Error(`RPC setMode full failed: ${JSON.stringify(full)}`)
    }
    const fullAgents = await agentNames()
    for (const agent of KIT_AGENTS) {
      if (!fullAgents.includes(agent)) throw new Error(`full mode is missing agent ${agent}: ${fullAgents.join(", ")}`)
    }
    const fullTeam = await getTeam()
    if (fullTeam.available !== true || fullTeam.enabled !== true) {
      throw new Error(`getTeam in full mode must be available and enabled: ${JSON.stringify(fullTeam)}`)
    }
    console.log(`live-mode-smoke: setMode full OK (${KIT_AGENTS.length} kit agents live)`)

    // RPC reset returns to options.mode; the orchestrator kit stays registered.
    const reset = await rpc("resetMode")
    if (reset.mode !== "light" || reset.source !== "config") {
      throw new Error(`RPC resetMode failed: ${JSON.stringify(reset)}`)
    }
    const resetAgents = await agentNames()
    for (const agent of KIT_AGENTS) {
      if (!resetAgents.includes(agent)) {
        throw new Error(`light mode lost kit agent ${agent} after reset: ${resetAgents.join(", ")}`)
      }
    }
    const resetTeam = await getTeam()
    if (resetTeam.available !== false) {
      throw new Error(`getTeam after resetMode must be unavailable: ${JSON.stringify(resetTeam)}`)
    }
    console.log("live-mode-smoke: getTeam reset unavailable OK")
    if (!(await commandNames()).includes("uni")) throw new Error("/uni disappeared after a mode switch")

    console.log("live-mode-smoke: OK (light → team → full → light without restart)")
    return 0
  } catch (error) {
    console.error(`live-mode-smoke: FAIL (${(error as Error).message})`)
    if (handle !== undefined) {
      if (handle.stdout.join("").trim()) console.error(`--- server stdout (tail) ---\n${tail(handle.stdout.join(""))}`)
      if (handle.stderr.join("").trim()) console.error(`--- server stderr (tail) ---\n${tail(handle.stderr.join(""))}`)
    }
    return 1
  } finally {
    if (handle !== undefined) {
      const api = apiClient(handle)
      if (sessionID !== undefined) {
        try {
          await api.remove(`/api/session/${sessionID}`)
        } catch {
          // best-effort session cleanup
        }
      }
      killTree(handle.proc)
      await Promise.race([handle.proc.exited.catch(() => undefined), sleep(3_000)])
    }
    if (options.keep) console.log(`live-mode-smoke: kept ${project}`)
    else await rm(project, { recursive: true, force: true })
  }
}

try {
  process.exit(await main())
} catch (error) {
  console.error(`live-mode-smoke: FAIL — ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
