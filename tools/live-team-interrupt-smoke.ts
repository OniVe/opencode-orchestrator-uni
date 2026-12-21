#!/usr/bin/env bun
/**
 * tools/live-team-interrupt-smoke.ts — live smoke of `interrupt_agent` on a
 * real OpenCode server.
 *
 * Boots `opencode serve` with the plugin in `"mode": "team"` and creates two
 * real sessions through the HTTP API: a root (lead) session and a child
 * (`general`) session with `parentID = root` — the Team tree. The child is
 * prompted to run a 60-second sleep in its shell tool and stay busy; once it
 * is running, the lead is prompted to call `tools.orch_uni.list_agents({})`,
 * pick the non-lead member and call
 * `tools.orch_uni.interrupt_agent({ agent: "<name>" })`. The smoke asserts:
 * - the lead answered `INTERRUPT-SMOKE-OK`;
 * - the child session's outcome is `interrupted` and it did not reach its
 *   `CHILD-DONE` reply;
 * - the child stopped well before the 60-second command finished.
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
const SLEEP_SECONDS = Number(process.env.INTERRUPT_SLEEP_SECONDS ?? "60") || 60
const OUTPUT_TAIL_CHARS = 3000
const MARKER = "INTERRUPT-SMOKE-OK"
const CHILD_MARKER = "CHILD-DONE"

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log("bun tools/live-team-interrupt-smoke.ts [--model <provider/model>] [--keep] [--help]")
}

function parseArgs(argv: string[]): Options {
  const options: Options = { keep: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`live-team-interrupt-smoke: ${arg} expects a value`)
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
        console.error(`live-team-interrupt-smoke: unknown argument "${arg}"`)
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

async function sessionOutcome(api: Api, sessionID: string): Promise<string | undefined> {
  const response = await api.get(`/api/session/${sessionID}`)
  const outcome = asRecord(response.data)?.outcome
  return typeof outcome === "string" ? outcome : undefined
}

async function main(): Promise<number> {
  const options = parseArgs(Bun.argv.slice(2))
  if (options.help) {
    usage()
    return 0
  }
  const bin = resolveOpencodeBin()
  if (bin === null) {
    console.log("live-team-interrupt-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined
  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-team-interrupt-"))
  let handle: ServerHandle | undefined
  let rootID: string | undefined
  let childID: string | undefined
  let leadText = ""
  let childText = ""
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: { mode: "team" } }],
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")
    console.log(`live-team-interrupt-smoke: bin     ${bin}`)
    console.log(`live-team-interrupt-smoke: project ${project}`)
    console.log(`live-team-interrupt-smoke: plugin  ${pathToFileURL(ROOT).href} (mode: team)`)
    if (model) console.log(`live-team-interrupt-smoke: model   ${model}`)

    handle = await startServer(bin, project)
    const api = apiClient(handle)
    const info = await api.get("/api/info")
    console.log(`live-team-interrupt-smoke: server  ${handle.baseUrl} (version ${String(info.version ?? "unknown")})`)

    const rootResponse = await api.post("/api/session", {
      title: `interrupt-root-${Date.now()}`,
      agent: "build",
      location: { directory: project },
    })
    rootID = String(asRecord(rootResponse?.data)?.id ?? "")
    if (rootID === "") throw new Error("root session create returned no id")
    // Warm-up turn: it loads the plugin instance for this project location so
    // the session index subscription is live before the child session is
    // created (sessions created before the plugin loaded are not indexed).
    await api.post(`/api/session/${rootID}/prompt`, { text: "Reply with exactly READY and nothing else." })
    await api.post(`/api/experimental/session/${rootID}/wait`)
    const warmupText = assistantText(await api.get(`/api/session/${rootID}/context`))
    if (!warmupText.includes("READY")) throw new Error(`root warm-up turn did not answer READY: ${tail(warmupText)}`)
    const childResponse = await api.post("/api/session", {
      parentID: rootID,
      title: `interrupt-child-${Date.now()}`,
      agent: "general",
    })
    childID = String(asRecord(childResponse?.data)?.id ?? "")
    if (childID === "") throw new Error("child session create returned no id")
    console.log(`live-team-interrupt-smoke: root ${rootID}, child ${childID}`)

    const sleepCommand =
      process.platform === "win32" ? `Start-Sleep -Seconds ${SLEEP_SECONDS}` : `sleep ${SLEEP_SECONDS}`
    const childPrompt = [
      "Use the shell tool to run exactly this command and wait for it to finish:",
      sleepCommand,
      `After it finishes, reply with exactly: ${CHILD_MARKER}`,
    ].join("\n")
    const leadPrompt = [
      "You are the lead of an OpenCode Team in this project. The team already has one teammate (a child session of this root) busy with a long command.",
      "Perform exactly these steps in order with the tools.orch_uni.* tools:",
      '1. Call tools.orch_uni.list_agents({}) and pick the non-lead member (role "member").',
      '2. Call tools.orch_uni.interrupt_agent({ "agent": "<that member\'s name>" }).',
      `3. Reply with exactly: ${MARKER}`,
    ].join("\n")

    const childStarted = Date.now()
    await api.post(`/api/session/${childID}/prompt`, { text: childPrompt })
    // Give the child time to start its long shell command before the lead interrupts it.
    await sleep(4_000)
    await api.post(`/api/session/${rootID}/prompt`, { text: leadPrompt })
    await api.post(`/api/experimental/session/${rootID}/wait`)
    leadText = assistantText(await api.get(`/api/session/${rootID}/context`))
    if (process.env.LIVE_SMOKE_DUMP) await writeFile(process.env.LIVE_SMOKE_DUMP, leadText, "utf8")
    if (!leadText.includes(MARKER)) {
      throw new Error(`lead did not answer ${MARKER}; text: ${tail(leadText)}`)
    }

    // The child must reach the interrupted outcome quickly instead of sleeping 60 s.
    let outcome: string | undefined
    const outcomeDeadline = Date.now() + 15_000
    while (Date.now() < outcomeDeadline) {
      outcome = await sessionOutcome(api, childID)
      if (outcome === "interrupted" || outcome === "succeeded" || outcome === "failed") break
      await sleep(250)
    }
    const elapsedSeconds = (Date.now() - childStarted) / 1000
    childText = assistantText(await api.get(`/api/session/${childID}/context`))
    console.log(`live-team-interrupt-smoke: child outcome=${String(outcome)} elapsed=${elapsedSeconds.toFixed(1)}s`)
    if (outcome !== "interrupted") throw new Error(`child outcome is ${String(outcome)}, expected interrupted`)
    if (childText.includes(CHILD_MARKER)) throw new Error("child reached CHILD-DONE despite the interrupt")
    if (elapsedSeconds >= SLEEP_SECONDS - 5) {
      throw new Error(
        `child ran ${elapsedSeconds.toFixed(1)}s — the interrupt did not stop the ${SLEEP_SECONDS}s command`,
      )
    }
    console.log(`live-team-interrupt-smoke: lead answered ${MARKER}; child interrupted before ${CHILD_MARKER}`)
    console.log(`live-team-interrupt-smoke: OK (root ${rootID}, child ${childID})`)
    return 0
  } catch (error) {
    console.error(`live-team-interrupt-smoke: FAIL (${(error as Error).message})`)
    if (leadText.trim()) console.error(`--- lead text (tail) ---\n${tail(leadText)}`)
    if (childText.trim()) console.error(`--- child text (tail) ---\n${tail(childText)}`)
    if (handle !== undefined) {
      if (handle.stdout.join("").trim()) console.error(`--- server stdout (tail) ---\n${tail(handle.stdout.join(""))}`)
      if (handle.stderr.join("").trim()) console.error(`--- server stderr (tail) ---\n${tail(handle.stderr.join(""))}`)
    }
    return 1
  } finally {
    if (handle !== undefined) {
      const api = apiClient(handle)
      for (const id of [childID, rootID]) {
        if (id === undefined) continue
        try {
          await api.remove(`/api/session/${id}`)
        } catch {
          // best-effort session cleanup
        }
      }
      killTree(handle.proc)
      await Promise.race([handle.proc.exited.catch(() => undefined), sleep(3_000)])
    }
    if (options.keep) console.log(`live-team-interrupt-smoke: kept ${project}`)
    else await rm(project, { recursive: true, force: true }).catch(() => undefined)
  }
}

if (import.meta.main) process.exit(await main())
