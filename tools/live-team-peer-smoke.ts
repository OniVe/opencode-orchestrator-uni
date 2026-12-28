#!/usr/bin/env bun
/**
 * tools/live-team-peer-smoke.ts — live smoke of the Team peer flow on a real
 * multi-session task.
 *
 * Boots the real `opencode` CLI (v2) in a throwaway project with the plugin in
 * `"mode": "team"`. The lead enables Team mode, creates a shared task, starts
 * a real subagent teammate and the teammate claims the task, writes
 * `notes.txt`, completes the task with evidence and messages the lead back
 * (`send_message` with a `request_id`, push delivery into the lead session);
 * the lead then lists agents, and answers `TEAM-PEER-OK`.
 *
 * After the run the smoke checks the workspace file, the child session in the
 * OpenCode database and the durable Team ledger: the task was owned and closed
 * by a non-lead member, and the peer message from that member reached the lead
 * session (durable state `accepted` after push delivery).
 *
 * Exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (no `opencode` binary found).
 *
 * Usage:
 *   bun tools/live-team-peer-smoke.ts [--model <provider/model>] [--keep]
 */
import { Database } from "bun:sqlite"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { resolveOpencodeBin } from "./opencode-bin"

const ROOT = path.resolve(import.meta.dir, "..")
const TIMEOUT_MS = 300_000
const OUTPUT_TAIL_CHARS = 3000
const PLUGIN_ID = "orchestrator.uni"
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const EXPECTED_CONTENT = "PEER-LIVE-OK"

const TEAMMATE_INSTRUCTION = [
  "You are a teammate in an OpenCode Team working in this project directory.",
  '1. Call tools.orch_uni.team_task_list({}), find the shared task with subject "Write notes.txt" and read it with tools.orch_uni.team_task_get using its id.',
  '2. Claim it: tools.orch_uni.team_task_update using that task id, expected_revision 1, action "claim".',
  "3. Write notes.txt in the project root with content exactly PEER-LIVE-OK.",
  '4. Complete it: tools.orch_uni.team_task_update using the same task id, expected_revision 2, action "complete", evidence ["diff:notes.txt"].',
  '5. Send one message to the lead: tools.orch_uni.send_message({ "to": "lead", "text": "notes.txt done", "request_id": "peer-done" }).',
  "6. Finish with the single word DONE.",
].join("\n")

const PROMPT = [
  "You are the lead of a small OpenCode Team in this project directory. Perform this real task using the tools.orch_uni.* tools and the subagent tool.",
  '1. Call tools.orch_uni.team_mode({ "enabled": true }).',
  '2. Create a shared task: tools.orch_uni.team_task_create({ "subject": "Write notes.txt", "description": "A teammate must write exactly PEER-LIVE-OK to notes.txt in the project root and report back." }).',
  '3. Start one fresh subagent (agent "general") with the subagent tool and give it exactly these instructions:',
  TEAMMATE_INSTRUCTION,
  "4. After the subagent finishes, call tools.orch_uni.list_agents({}) and tools.orch_uni.team_task_list({}); the teammate message arrives in your context via push delivery (no wait tool).",
  "5. If the teammate's message arrived in your context, reply with exactly: TEAM-PEER-OK",
].join("\n")

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log(
    [
      "bun tools/live-team-peer-smoke.ts [options]",
      "  --model <provider/model>  model for the smoke (default OPENCODE_SMOKE_MODEL or the host default)",
      "  --keep                    keep the temporary project for debugging",
      "  --help                    show this help",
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
        console.error(`live-team-peer-smoke: ${arg} expects a value`)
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
          console.error("live-team-peer-smoke: --model expects a non-empty <provider/model>")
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
        console.error(`live-team-peer-smoke: unknown argument "${arg}"`)
        usage()
        process.exit(2)
    }
  }
  return options
}

function tail(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= OUTPUT_TAIL_CHARS) return trimmed
  return `…${trimmed.slice(-OUTPUT_TAIL_CHARS)}`
}

function printTail(stdout: string, stderr: string): void {
  if (stdout.trim()) console.error(`--- stdout (tail) ---\n${tail(stdout)}`)
  if (stderr.trim()) console.error(`--- stderr (tail) ---\n${tail(stderr)}`)
}

function parseEvents(stdout: string): { text: string; sessionID: string | null; errors: string[] } {
  let sessionID: string | null = null
  const texts: string[] = []
  const errors: string[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith("{")) continue
    let event: Record<string, unknown>
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      continue
    }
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
  return { text: texts.join("\n").trim(), sessionID, errors }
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

async function runSmoke(
  bin: string,
  args: string[],
  cwd: string,
): Promise<{ stdout: string; stderr: string; exitCode: number | null; timedOut: boolean }> {
  const proc = Bun.spawn([bin, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, PWD: cwd, OPENCODE_CONFIG_DIR: cwd },
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    killTree(proc)
  }, TIMEOUT_MS)
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout as ReadableStream).text(),
    new Response(proc.stderr as ReadableStream).text(),
  ])
  const exitCode = await proc.exited
  clearTimeout(timer)
  return { stdout, stderr, exitCode, timedOut }
}

interface TaskSnapshot {
  id: string
  revision: number
  status: string
  subject?: string
  origin?: string
  evidence?: string[]
  ownerId?: string
  ownerName?: string
}

interface MessageSnapshot {
  id: string
  fromId: string
  fromName: string
  toId?: string
  toName: string
  text: string
  requestId?: string
  state: string
}

export interface PeerCheck {
  readonly ok: boolean
  readonly problems: string[]
  readonly summary: string
}

/** Replay the ledger and the session tree of the live peer run and assert the expected state. */
export function checkPeerRun(sessionID: string, dbPath: string = DB_PATH): PeerCheck {
  const problems: string[] = []
  if (!existsSync(dbPath)) return { ok: false, problems: [`database not found: ${dbPath}`], summary: "" }
  const db = new Database(dbPath, { readonly: true })
  try {
    const hex = Array.from(PLUGIN_ID, (character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("")
    const key = `plugin:${hex}:${PLUGIN_ID}/team-ledger/v1/${sessionID}`
    const row = db.query<{ value: string }, [string]>("SELECT value FROM kv WHERE key = ?").get(key)
    if (row === undefined || row === null) {
      return { ok: false, problems: [`ledger row not found for session ${sessionID}`], summary: "" }
    }
    const doc = JSON.parse(row.value) as {
      events?: Array<{ event?: { kind?: string; enabled?: boolean; task?: TaskSnapshot; message?: MessageSnapshot } }>
    }
    const tasks = new Map<string, TaskSnapshot>()
    const messages = new Map<string, MessageSnapshot>()
    let enabled: boolean | undefined
    for (const entry of doc.events ?? []) {
      const event = entry.event
      if (event?.kind === "mode") enabled = event.enabled === true
      if (event?.kind === "task" && event.task !== undefined) tasks.set(event.task.id, event.task)
      if (event?.kind === "message" && event.message !== undefined) messages.set(event.message.id, event.message)
    }
    if (enabled !== true) problems.push("mode event does not enable Team mode")

    const children = db
      .query<{ id: string; agent: string | null }, [string]>("SELECT id, agent FROM session_v2 WHERE parent_id = ?")
      .all(sessionID)
    if (children.length === 0) problems.push("no child session was created under the lead session")
    const childIDs = new Set(children.map((child) => child.id))

    const explicit = [...tasks.values()].filter((candidate) => candidate.origin === undefined)
    const task = explicit.find((candidate) => candidate.subject === "Write notes.txt")
    if (task === undefined) problems.push('explicit task "Write notes.txt" is missing from the ledger')
    else {
      if (task.status !== "completed") problems.push(`${task.id} status is ${task.status}, expected completed`)
      if (task.revision !== 3) problems.push(`${task.id} revision is ${task.revision}, expected 3`)
      if (task.ownerId === sessionID) problems.push(`${task.id} was owned by the lead, expected a teammate`)
      if (task.ownerId === undefined || !childIDs.has(task.ownerId)) {
        problems.push(`${task.id} owner ${String(task.ownerId)} is not a child session of the lead`)
      }
      if (typeof task.ownerName !== "string" || task.ownerName === "" || task.ownerName === "lead") {
        problems.push(`${task.id} owner name is ${String(task.ownerName)}`)
      }
      if (JSON.stringify(task.evidence) !== JSON.stringify(["diff:notes.txt"])) {
        problems.push(`${task.id} evidence is ${JSON.stringify(task.evidence)}`)
      }
    }
    const message = [...messages.values()].find(
      (candidate) =>
        candidate.requestId === "peer-done" ||
        (task?.ownerId !== undefined && candidate.fromId === task.ownerId && candidate.toName === "lead"),
    )
    if (message === undefined) problems.push("no peer message from the task owner to the lead in the ledger")
    else {
      if (message.text !== "notes.txt done") problems.push(`${message.id} text is ${JSON.stringify(message.text)}`)
      if (message.requestId !== "peer-done") problems.push(`${message.id} requestId is ${String(message.requestId)}`)
      if (task !== undefined && message.fromId !== task.ownerId)
        problems.push(`${message.id} sender is not the task owner`)
      if (message.toName !== "lead") problems.push(`${message.id} recipient is ${message.toName}, expected lead`)
      if (message.state !== "accepted")
        problems.push(`${message.id} state is ${message.state}, expected accepted after push delivery`)
    }
    return {
      ok: problems.length === 0,
      problems,
      summary:
        `children=${children.length} ${task?.id ?? "?task"}=${task?.status ?? "?"}@${task?.revision ?? "?"} ` +
        `owner=${task?.ownerName ?? "?"} ${message?.id ?? "?msg"}=${message?.state ?? "?"}`,
    }
  } finally {
    db.close()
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
    console.log("live-team-peer-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined
  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-team-peer-"))
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: { mode: "team" } }],
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")

    console.log(`live-team-peer-smoke: bin     ${bin}`)
    console.log(`live-team-peer-smoke: project ${project}`)
    console.log(`live-team-peer-smoke: plugin  ${pathToFileURL(ROOT).href} (mode: team)`)
    if (model) console.log(`live-team-peer-smoke: model   ${model}`)

    const args = ["run", "--standalone", "--agent", "build", "--format", "json", "--auto", "--archived"]
    if (model) args.push("--model", model)
    args.push(PROMPT)
    const result = await runSmoke(bin, args, project)
    const parsed = parseEvents(result.stdout)
    if (result.timedOut) {
      console.error(`live-team-peer-smoke: FAIL (timeout ${TIMEOUT_MS / 1000}s, exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (parsed.errors.length > 0) {
      console.error(`live-team-peer-smoke: FAIL (agent error: ${parsed.errors.join(" | ").slice(0, 500)})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (result.exitCode !== 0) {
      console.error(`live-team-peer-smoke: FAIL (exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (!parsed.text.includes("TEAM-PEER-OK")) {
      console.error("live-team-peer-smoke: FAIL (TEAM-PEER-OK not found in the text output)")
      printTail(result.stdout, result.stderr)
      return 1
    }
    const written = await readFile(path.join(project, "notes.txt"), "utf8").catch(() => null)
    if (written === null || written.trim() !== EXPECTED_CONTENT) {
      console.error(`live-team-peer-smoke: FAIL (notes.txt is ${JSON.stringify(written?.trim() ?? null)})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (parsed.sessionID === null) {
      console.error("live-team-peer-smoke: FAIL (session id not found in the json stream)")
      return 1
    }
    const check = checkPeerRun(parsed.sessionID)
    if (!check.ok) {
      console.error(`live-team-peer-smoke: FAIL (peer check: ${check.problems.join("; ")})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    console.log(`live-team-peer-smoke: notes.txt = ${EXPECTED_CONTENT}`)
    console.log(`live-team-peer-smoke: peer ${check.summary}`)
    console.log(`live-team-peer-smoke: OK (session ${parsed.sessionID})`)
    return 0
  } catch (error) {
    console.error(`live-team-peer-smoke: FAIL (${(error as Error).message})`)
    return 1
  } finally {
    if (options.keep) console.log(`live-team-peer-smoke: kept ${project}`)
    else await rm(project, { recursive: true, force: true }).catch(() => undefined)
  }
}

if (import.meta.main) process.exit(await main())
