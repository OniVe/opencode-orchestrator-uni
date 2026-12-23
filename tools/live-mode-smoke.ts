#!/usr/bin/env bun
/**
 * tools/live-mode-smoke.ts — live smoke of per-session runtime mode switching
 * on a real OpenCode server.
 *
 * Boots `opencode serve` with the plugin in `"mode": "light"`, warms the
 * project location once, creates two root sessions A and B in the same
 * location and verifies without reinstalling or restarting:
 * - `/api/command` exposes `/uni` (plus `/agents-md`, `/spec`, `/handoff`);
 * - RPC `orchestrator.uni.getMode` requires `sessionID`, reports
 *   `light/config` for both A and B, and light still registers the orchestrator
 *   + audit subagents (9 kit agents);
 * - `/uni team` in A and `/uni full` in A change only A (A team/full stored,
 *   B stays light/config); RPC `resetMode({sessionID:A})` returns A to
 *   light/config without touching B;
 * - RPC `setMode({sessionID:B, mode:"team"})` changes only B, and resetting B
 *   keeps A independent;
 * - RPC `getTeam` follows each session's mode: unavailable (`available:false`)
 *   in light, `available:true, enabled:true` in team/full;
 * - `rpc.orchestrator.uni.changed` events carry the `sessionID` of the changed
 *   session; no global initial event is assumed;
 * - the nine kit agents and `/uni` stay registered across switches.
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
const EVENT_WAIT_MS = 10_000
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

/** Generic deep search for a mode state inside an event envelope of any shape. */
function containsModeState(value: unknown, sessionID: string, mode: string, source?: string): boolean {
  const stack: unknown[] = [value]
  const seen = new Set<unknown>()
  while (stack.length > 0) {
    const current = stack.pop()
    if (current === null || typeof current !== "object" || seen.has(current)) continue
    seen.add(current)
    if (Array.isArray(current)) {
      for (const item of current) stack.push(item)
      continue
    }
    const record = current as Record<string, unknown>
    if (
      record.sessionID === sessionID &&
      record.mode === mode &&
      typeof record.configuredMode === "string" &&
      (source === undefined || record.source === source)
    ) {
      return true
    }
    for (const value of Object.values(record)) {
      if (value !== null && typeof value === "object") stack.push(value)
    }
  }
  return false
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
  sessionID: string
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
  const createdSessions: string[] = []
  let eventAbort: AbortController | undefined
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

    const location = `location%5Bdirectory%5D=${encodeURIComponent(project)}`
    const createSession = async (label: string): Promise<string> => {
      const response = await api.post("/api/session", {
        title: `mode-${label}-${Date.now()}`,
        agent: "build",
        location: { directory: project },
      })
      const id = String(asRecord(response?.data)?.id ?? "")
      if (id === "") throw new Error("session create returned no id")
      createdSessions.push(id)
      return id
    }
    const sessionA = await createSession("a")
    const sessionB = await createSession("b")
    // A warm-up turn activates the plugin instance for this project location.
    await api.post(`/api/session/${sessionA}/prompt`, { text: "Reply with exactly READY and nothing else." })
    await api.post(`/api/experimental/session/${sessionA}/wait`)
    const warmup = assistantText(await api.get(`/api/session/${sessionA}/context`))
    if (!warmup.includes("READY")) throw new Error(`warm-up turn did not answer READY: ${tail(warmup)}`)
    console.log(`live-mode-smoke: sessions A=${sessionA} B=${sessionB}`)

    // Collect server SSE events so `changed` payloads can be checked for sessionID.
    const events: unknown[] = []
    let eventFailure: string | undefined
    eventAbort = new AbortController()
    const authorization = `Basic ${Buffer.from(`opencode:${handle.password}`).toString("base64")}`
    void (async () => {
      try {
        const response = await fetch(`${handle.baseUrl}/api/event?${location}`, {
          headers: { Authorization: authorization, Accept: "text/event-stream" },
          signal: eventAbort?.signal,
        })
        if (!response.ok) throw new Error(`event stream returned ${response.status}`)
        const reader = response.body?.getReader()
        if (reader === undefined) throw new Error("event stream has no body")
        const decoder = new TextDecoder()
        let buffer = ""
        while (true) {
          const step = await reader.read()
          if (step.done) break
          buffer += decoder.decode(step.value, { stream: true })
          let newline = buffer.indexOf("\n")
          while (newline >= 0) {
            const line = buffer.slice(0, newline).trim()
            buffer = buffer.slice(newline + 1)
            if (line.startsWith("data:")) {
              const payload = line.slice(5).trim()
              if (payload !== "" && payload !== "[DONE]") {
                try {
                  events.push(JSON.parse(payload))
                } catch {
                  events.push(payload)
                }
              }
            }
            newline = buffer.indexOf("\n")
          }
        }
      } catch (error) {
        if (eventAbort?.signal.aborted !== true) {
          eventFailure = error instanceof Error ? error.message : String(error)
        }
      }
    })()
    await sleep(150)

    const rpcOutput = async (method: string, input: unknown = {}): Promise<Record<string, unknown>> => {
      const response = await api.post(`/api/rpc/orchestrator.uni/${method}?${location}`, { input })
      const output = asRecord(response?.output) ?? asRecord(response)
      if (output === undefined) {
        throw new Error(`RPC ${method} returned an unexpected body: ${JSON.stringify(response)}`)
      }
      return output
    }
    const parseState = (method: string, output: Record<string, unknown>, expectedSessionID: string): ModeState => {
      if (
        typeof output.mode !== "string" ||
        typeof output.source !== "string" ||
        typeof output.configuredMode !== "string" ||
        output.sessionID !== expectedSessionID
      ) {
        throw new Error(`RPC ${method} returned an unexpected body: ${JSON.stringify(output)}`)
      }
      return {
        mode: output.mode,
        source: output.source,
        configuredMode: output.configuredMode,
        sessionID: expectedSessionID,
      }
    }
    const getMode = async (sessionID: string): Promise<ModeState> =>
      parseState("getMode", await rpcOutput("getMode", { sessionID }), sessionID)
    const setMode = async (sessionID: string, mode: string): Promise<ModeState> =>
      parseState("setMode", await rpcOutput("setMode", { sessionID, mode }), sessionID)
    const resetMode = async (sessionID: string): Promise<ModeState> =>
      parseState("resetMode", await rpcOutput("resetMode", { sessionID }), sessionID)
    const getTeam = async (sessionID: string): Promise<Record<string, unknown>> => {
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
    const expectKitAgents = async (label: string): Promise<void> => {
      const agents = await agentNames()
      for (const agent of KIT_AGENTS) {
        if (!agents.includes(agent)) {
          throw new Error(`${label} is missing kit agent ${agent}: ${agents.join(", ")}`)
        }
      }
    }
    const waitForModeEvent = async (sessionID: string, mode: string, source: string, label: string): Promise<void> => {
      const deadline = Date.now() + EVENT_WAIT_MS
      while (Date.now() < deadline) {
        if (events.some((event) => containsModeState(event, sessionID, mode, source))) return
        await sleep(50)
      }
      if (eventFailure !== undefined) {
        throw new Error(`cannot verify changed event for ${label}: event stream failed: ${eventFailure}`)
      }
      throw new Error(
        `changed event for ${label} (sessionID=${sessionID}, mode=${mode}, source=${source}) was not observed`,
      )
    }
    const expectMode = (actual: ModeState, mode: string, source: string, label: string): void => {
      if (actual.mode !== mode || actual.source !== source || actual.configuredMode !== "light") {
        throw new Error(`unexpected ${label} state: ${JSON.stringify(actual)}`)
      }
    }

    const commands = await commandNames()
    for (const name of ["agents-md", "handoff", "spec", "uni"]) {
      if (!commands.includes(name)) throw new Error(`/api/command is missing ${name}: ${commands.join(", ")}`)
    }
    console.log(`live-mode-smoke: commands ${commands.join(", ")}`)
    await expectKitAgents("initial light mode")

    // Both new root sessions start from options.mode (light/config).
    expectMode(await getMode(sessionA), "light", "config", "session A initial")
    expectMode(await getMode(sessionB), "light", "config", "session B initial")
    for (const [label, sessionID] of [
      ["A", sessionA],
      ["B", sessionB],
    ] as const) {
      const board = await getTeam(sessionID)
      if (board.available !== false) {
        throw new Error(`getTeam ${label} in light mode must be unavailable: ${JSON.stringify(board)}`)
      }
    }
    console.log("live-mode-smoke: initial A/B light/config + getTeam unavailable OK")

    // `/uni team` in A affects only A.
    await api.post(`/api/session/${sessionA}/command`, { name: "uni", text: "team" })
    expectMode(await getMode(sessionA), "team", "stored", "A after /uni team")
    expectMode(await getMode(sessionB), "light", "config", "B after A /uni team")
    if ((await getTeam(sessionA)).available !== true) throw new Error("getTeam A must be available in team mode")
    if ((await getTeam(sessionB)).available !== false) throw new Error("getTeam B must stay unavailable in light mode")
    await waitForModeEvent(sessionA, "team", "stored", "A /uni team")
    console.log("live-mode-smoke: /uni team in A (B stays light/config) + changed sessionID OK")

    // `/uni full` in A keeps B unchanged and keeps the kit agents.
    await api.post(`/api/session/${sessionA}/command`, { name: "uni", text: "full" })
    expectMode(await getMode(sessionA), "full", "stored", "A after /uni full")
    expectMode(await getMode(sessionB), "light", "config", "B after A /uni full")
    const fullBoard = await getTeam(sessionA)
    if (fullBoard.available !== true || fullBoard.enabled !== true) {
      throw new Error(`getTeam A must be available/enabled in full mode: ${JSON.stringify(fullBoard)}`)
    }
    await expectKitAgents("full mode")
    await waitForModeEvent(sessionA, "full", "stored", "A /uni full")
    console.log("live-mode-smoke: /uni full in A (kit agents + Team available) OK")

    // Reset A returns A to options.mode; B stays light/config.
    expectMode(await resetMode(sessionA), "light", "config", "A after resetMode")
    expectMode(await getMode(sessionB), "light", "config", "B after A resetMode")
    if ((await getTeam(sessionA)).available !== false) {
      throw new Error("getTeam A after resetMode must be unavailable")
    }
    await waitForModeEvent(sessionA, "light", "config", "A resetMode")
    console.log("live-mode-smoke: resetMode A -> light/config OK")

    // RPC setMode in B changes only B; reset B again leaves A independent.
    expectMode(await setMode(sessionB, "team"), "team", "stored", "B after setMode team")
    expectMode(await getMode(sessionA), "light", "config", "A after B setMode team")
    if ((await getTeam(sessionB)).available !== true) throw new Error("getTeam B must be available in team mode")
    if ((await getTeam(sessionA)).available !== false) throw new Error("getTeam A must stay unavailable in light mode")
    await waitForModeEvent(sessionB, "team", "stored", "B setMode team")
    expectMode(await resetMode(sessionB), "light", "config", "B after resetMode")
    expectMode(await getMode(sessionA), "light", "config", "A after B resetMode")
    await waitForModeEvent(sessionB, "light", "config", "B resetMode")
    console.log("live-mode-smoke: setMode/resetMode B isolated from A + changed sessionID OK")

    if (!(await commandNames()).includes("uni")) throw new Error("/uni disappeared after mode switches")
    await expectKitAgents("after all switches")
    console.log("live-mode-smoke: OK (per-session light/team/full isolated between A and B)")
    return 0
  } catch (error) {
    console.error(`live-mode-smoke: FAIL (${(error as Error).message})`)
    if (handle !== undefined) {
      if (handle.stdout.join("").trim()) console.error(`--- server stdout (tail) ---\n${tail(handle.stdout.join(""))}`)
      if (handle.stderr.join("").trim()) console.error(`--- server stderr (tail) ---\n${tail(handle.stderr.join(""))}`)
    }
    return 1
  } finally {
    eventAbort?.abort()
    if (handle !== undefined) {
      const api = apiClient(handle)
      for (const id of createdSessions) {
        try {
          await api.remove(`/api/session/${id}`)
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
