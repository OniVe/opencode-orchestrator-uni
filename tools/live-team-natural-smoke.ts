#!/usr/bin/env bun
/**
 * tools/live-team-natural-smoke.ts — live smoke of the Team protocol from a
 * natural prompt (no tool names, no protocol steps).
 *
 * Boots the real `opencode` CLI (v2) in a throwaway project with the plugin in
 * `"mode": "team"`. The prompt only says to use the team, create a file,
 * delegate the work to a teammate, have the teammate complete it and report
 * back, then confirm. The static Team protocol note in `session.context`
 * (last `system` part; transient-tail fallback on legacy hosts; root and child)
 * is what tells the lead and the child which Team tools to call. After the run
 * the smoke checks the workspace file, the CLI marker, the
 * durable Team ledger and the session tree: an explicit (non-bookkeeping) task
 * `task-1` is completed by a non-lead child member; at least one peer message
 * from a member to the lead was delivered (`accepted` or `read`).
 *
 * Exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (no `opencode` binary found).
 *
 * Usage:
 *   bun tools/live-team-natural-smoke.ts [--model <provider/model>] [--keep]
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
const EXPECTED_CONTENT = "NATURAL-TEAM-OK"
const MARKER = "NATURAL-TEAM-SMOKE-OK"
const FILE_NAME = "natural.txt"

const PROMPT = [
  "Use the team to do this: create a file natural.txt in the project root with content NATURAL-TEAM-OK.",
  "Delegate the work to a teammate, have them complete it and report the result back to you, then confirm.",
  `When done, reply with exactly ${MARKER}`,
].join("\n")

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log(
    [
      "bun tools/live-team-natural-smoke.ts [options]",
      "  --model <provider/model>  model for the smoke (default OPENCODE_SMOKE_MODEL or the host default)",
      "  --keep                    keep the temporary project for debugging",
      "  --help                    show this help",
      "",
      "exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (opencode not found)",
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
        console.error(`live-team-natural-smoke: ${arg} expects a value`)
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
          console.error("live-team-natural-smoke: --model expects a non-empty <provider/model>")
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
        console.error(`live-team-natural-smoke: unknown argument "${arg}"`)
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
  state: string
}

/** One Team tool invocation parsed from OpenCode session parts (code-mode or direct). */
export interface NaturalInvocation {
  readonly sessionID: string
  readonly tool: string
  readonly action?: string
  readonly taskId?: string
  readonly raw: string
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** Extract the balanced parenthesized call body starting at `open` (index of `(`). */
function callBody(code: string, open: number): string {
  let depth = 0
  let quote: string | undefined
  let escaped = false
  for (let index = open; index < code.length; index += 1) {
    const char = code[index]
    if (quote !== undefined) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === quote) quote = undefined
      continue
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char
      continue
    }
    if (char === "(") depth += 1
    else if (char === ")") {
      depth -= 1
      if (depth === 0) return code.slice(open + 1, index)
    }
  }
  return code.slice(open + 1, Math.min(code.length, open + 600))
}

const TEAM_TOOL_BASE = [
  "team_task_update",
  "team_task_create",
  "team_task_list",
  "team_task_get",
  "send_message",
  "list_agents",
  "team_mode",
  "team_stats",
  "interrupt_agent",
] as const
const TEAM_TOOL_SET: ReadonlySet<string> = new Set(TEAM_TOOL_BASE)

function invocationFromBody(sessionID: string, tool: string, body: string): NaturalInvocation {
  const action = /["']?action["']?\s*:\s*["']([A-Za-z_]+)["']/.exec(body)?.[1]
  const taskId = /["']?task_id["']?\s*:\s*["']([^"']+)["']/.exec(body)?.[1]
  return {
    sessionID,
    tool,
    ...(action === undefined ? {} : { action }),
    ...(taskId === undefined ? {} : { taskId }),
    raw: body,
  }
}

/** Parse Team tool calls from one `session_part` tool part (code-mode `execute` or direct tool). */
export function parseToolInvocations(sessionID: string, data: unknown): NaturalInvocation[] {
  const part = asRecord(data)
  if (part === undefined) return []
  const name = typeof part.name === "string" ? part.name : ""
  const state = asRecord(part.state)
  const input = asRecord(state?.input)
  if (input === undefined) return []
  const direct = name.replace(/^tools\./, "").replace(/^orch_uni[._]/, "")
  if (TEAM_TOOL_SET.has(direct)) {
    const action = typeof input.action === "string" ? input.action : undefined
    const taskId = typeof input.task_id === "string" ? input.task_id : undefined
    return [
      {
        sessionID,
        tool: direct,
        ...(action === undefined ? {} : { action }),
        ...(taskId === undefined ? {} : { taskId }),
        raw: JSON.stringify(input),
      },
    ]
  }
  if (name === "execute" && typeof input.code === "string") {
    const code = input.code
    const names = TEAM_TOOL_BASE.join("|")
    const pattern = new RegExp(
      `(?:(?:tools\\.)?(?:orch_uni[._])?(${names})\\s*\\(` +
        `|(?:tools\\.)?orch_uni\\s*\\[\\s*["'](${names})["']\\s*\\]\\s*\\(` +
        `|tools\\s*\\[\\s*["']orch_uni["']\\s*\\]\\s*\\[\\s*["'](${names})["']\\s*\\]\\s*\\()`,
      "g",
    )
    const found: NaturalInvocation[] = []
    for (const match of code.matchAll(pattern)) {
      const open = (match.index ?? 0) + match[0].length - 1
      const tool = match[1] ?? match[2] ?? match[3]
      if (tool === undefined) continue
      found.push(invocationFromBody(sessionID, tool, callBody(code, open)))
    }
    return found
  }
  return []
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** True when `raw` mentions the exact task id as a token (`task-1` never matches `task-10`). */
function rawHasTaskId(raw: string, taskID: string): boolean {
  return new RegExp(`(^|[^A-Za-z0-9_-])${escapeRegex(taskID)}(?![A-Za-z0-9_-])`).test(raw)
}

function hasTaskIdKey(raw: string): boolean {
  return /["']?task_id["']?\s*:/.test(raw)
}

/** Every `task-<n>` token in raw text as a whole token (`task-10` is not `task-1`). */
function rawTaskTokens(raw: string): string[] {
  return [...raw.matchAll(/(^|[^A-Za-z0-9_-])(task-\d+)(?![A-Za-z0-9_-])/g)]
    .map((match) => match[2])
    .filter((token): token is string => token !== undefined)
}

/**
 * Exact task match. A literal id must equal `taskID`. A variable `task_id`
 * (no literal) is attributable only when the ledger has exactly one explicit
 * task and raw does not mention a different `task-<n>` token; with 2+ explicit
 * tasks it is always fail-closed (a token in evidence/text cannot attribute it).
 */
function matchesTask(invocation: NaturalInvocation, taskID: string, singleExplicitTask: boolean): boolean {
  if (invocation.taskId !== undefined) return invocation.taskId === taskID
  if (!singleExplicitTask) return false
  // A raw `task-<n>` token must name the target exactly (token boundary);
  // without any raw token a variable `task_id` is attributed to the single
  // explicit task only when the call actually carries a `task_id` key.
  if (rawTaskTokens(invocation.raw).length > 0) return rawHasTaskId(invocation.raw, taskID)
  return hasTaskIdKey(invocation.raw)
}

/**
 * Assert the Team tool trace of a natural run: a child (non-lead) claimed and
 * completed the task and sent a message; the lead never completed the task.
 */
export function checkToolTrace(
  invocations: readonly NaturalInvocation[],
  rootSessionID: string,
  ownerID: string | undefined,
  taskID: string,
  explicitTaskCount = 1,
): string[] {
  const problems: string[] = []
  const singleExplicitTask = explicitTaskCount === 1
  const lead = invocations.filter((invocation) => invocation.sessionID === rootSessionID)
  const children = invocations.filter(
    (invocation) =>
      invocation.sessionID !== rootSessionID && (ownerID === undefined || invocation.sessionID === ownerID),
  )
  if (children.length === 0) {
    problems.push(`no Team tool trace from a child session (owner ${String(ownerID)}); cannot confirm delegation`)
  }
  const childClaimed = children.some(
    (invocation) =>
      invocation.tool === "team_task_update" &&
      invocation.action === "claim" &&
      matchesTask(invocation, taskID, singleExplicitTask),
  )
  if (!childClaimed) {
    const variableClaim = children.some(
      (invocation) =>
        invocation.tool === "team_task_update" &&
        invocation.action === "claim" &&
        invocation.taskId === undefined &&
        hasTaskIdKey(invocation.raw),
    )
    if (!singleExplicitTask && variableClaim) {
      problems.push(
        `child team_task_update action:"claim" uses a task_id variable but ${explicitTaskCount} explicit tasks exist; ` +
          `cannot confirm it targets ${taskID}`,
      )
    } else {
      problems.push(`child session did not call team_task_update action:"claim" for ${taskID}`)
    }
  }
  const childCompleted = children.some(
    (invocation) =>
      invocation.tool === "team_task_update" &&
      invocation.action === "complete" &&
      matchesTask(invocation, taskID, singleExplicitTask),
  )
  if (!childCompleted) {
    const variableComplete = children.some(
      (invocation) =>
        invocation.tool === "team_task_update" &&
        invocation.action === "complete" &&
        invocation.taskId === undefined &&
        hasTaskIdKey(invocation.raw),
    )
    if (!singleExplicitTask && variableComplete) {
      problems.push(
        `child team_task_update action:"complete" uses a task_id variable but ${explicitTaskCount} explicit tasks exist; ` +
          `cannot confirm it targets ${taskID}`,
      )
    } else {
      problems.push(`child session did not call team_task_update action:"complete" for ${taskID}`)
    }
  }
  const childMessaged = children.some((invocation) => invocation.tool === "send_message")
  if (!childMessaged) problems.push("child session did not call send_message to the lead")
  const leadCompleted = lead.some(
    (invocation) =>
      invocation.tool === "team_task_update" &&
      invocation.action === "complete" &&
      // A literal id must be this task; an unresolved/variable/null task_id is
      // always a violation on the lead side regardless of the explicit count.
      (invocation.taskId === undefined || matchesTask(invocation, taskID, singleExplicitTask)),
  )
  if (leadCompleted)
    problems.push(`lead session called team_task_update action:"complete" for ${taskID}; expected the child`)
  return problems
}

function collectToolInvocations(db: Database, rootSessionID: string): NaturalInvocation[] {
  const ids: string[] = [rootSessionID]
  for (let index = 0; index < ids.length; index += 1) {
    const rows = db
      .query<{ id: string }, [string]>("SELECT id FROM session_v2 WHERE parent_id = ?")
      .all(ids[index] as string)
    for (const row of rows) if (!ids.includes(row.id)) ids.push(row.id)
  }
  const invocations: NaturalInvocation[] = []
  for (const sessionID of ids) {
    const rows = db
      .query<{ data: string }, [string]>(
        "SELECT data FROM session_part WHERE session_id = ? AND type = 'tool' ORDER BY time_created, ordinal",
      )
      .all(sessionID)
    for (const row of rows) {
      try {
        invocations.push(...parseToolInvocations(sessionID, JSON.parse(row.data) as unknown))
      } catch {
        // A malformed part is ignored; missing evidence still fails the trace check.
      }
    }
  }
  return invocations
}

export interface NaturalCheck {
  readonly ok: boolean
  readonly problems: string[]
  readonly summary: string
}

/** Replay the ledger and the session tree of a natural-prompt run and assert the Team outcome. */
export function checkNaturalRun(sessionID: string, dbPath: string = DB_PATH): NaturalCheck {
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
    if (enabled === false) problems.push("mode event disables Team mode")

    const children = db
      .query<{ id: string; agent: string | null }, [string]>("SELECT id, agent FROM session_v2 WHERE parent_id = ?")
      .all(sessionID)
    if (children.length === 0) problems.push("no child session was created under the lead session")
    const childIDs = new Set(children.map((child) => child.id))

    const explicit = [...tasks.values()].filter((task) => task.origin === undefined)
    const task = tasks.get("task-1")
    if (task === undefined) problems.push("task-1 is missing from the ledger")
    else {
      if (task.origin !== undefined)
        problems.push(`task-1 is a bookkeeping mirror (origin ${task.origin}), expected explicit`)
      if (task.status !== "completed") problems.push(`task-1 status is ${task.status}, expected completed`)
      if (task.ownerId === sessionID) problems.push("task-1 was owned by the lead, expected a teammate")
      if (task.ownerId === undefined || !childIDs.has(task.ownerId)) {
        problems.push(`task-1 owner ${String(task.ownerId)} is not a child session of the lead`)
      }
      if (typeof task.ownerName !== "string" || task.ownerName === "" || task.ownerName === "lead") {
        problems.push(`task-1 owner name is ${String(task.ownerName)}`)
      }
    }
    const peer = [...messages.values()].filter(
      (message) =>
        message.fromId !== sessionID &&
        (message.toId === sessionID || message.toName === "lead") &&
        (message.state === "accepted" || message.state === "read"),
    )
    if (peer.length === 0) {
      problems.push("no delivered peer message member -> lead (accepted/read) recorded in the ledger")
    }
    const invocations = collectToolInvocations(db, sessionID)
    problems.push(...checkToolTrace(invocations, sessionID, task?.ownerId, "task-1", explicit.length))
    return {
      ok: problems.length === 0,
      problems,
      summary:
        `children=${children.length} explicit=${explicit.length} ` +
        `task-1=${task?.status ?? "?"}@${task?.revision ?? "?"} owner=${task?.ownerName ?? "?"} ` +
        `peers=${peer.length} (${peer.map((message) => `${message.id}:${message.state}`).join(",") || "none"})`,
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
    console.log("live-team-natural-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined
  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-team-natural-"))
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: { mode: "team" } }],
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")

    console.log(`live-team-natural-smoke: bin     ${bin}`)
    console.log(`live-team-natural-smoke: project ${project}`)
    console.log(`live-team-natural-smoke: plugin  ${pathToFileURL(ROOT).href} (mode: team)`)
    if (model) console.log(`live-team-natural-smoke: model   ${model}`)

    const args = ["run", "--standalone", "--agent", "build", "--format", "json", "--auto", "--archived"]
    if (model) args.push("--model", model)
    args.push(PROMPT)
    const result = await runSmoke(bin, args, project)
    if (process.env.LIVE_SMOKE_DUMP) await writeFile(process.env.LIVE_SMOKE_DUMP, result.stdout, "utf8")
    const parsed = parseEvents(result.stdout)
    if (result.timedOut) {
      console.error(`live-team-natural-smoke: FAIL (timeout ${TIMEOUT_MS / 1000}s, exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (parsed.errors.length > 0) {
      console.error(`live-team-natural-smoke: FAIL (agent error: ${parsed.errors.join(" | ").slice(0, 500)})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (result.exitCode !== 0) {
      console.error(`live-team-natural-smoke: FAIL (exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (!parsed.text.includes(MARKER)) {
      console.error(`live-team-natural-smoke: FAIL (${MARKER} not found in the text output)`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    const written = await readFile(path.join(project, FILE_NAME), "utf8").catch(() => null)
    if (written === null || written.trim() !== EXPECTED_CONTENT) {
      console.error(`live-team-natural-smoke: FAIL (${FILE_NAME} is ${JSON.stringify(written?.trim() ?? null)})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (parsed.sessionID === null) {
      console.error("live-team-natural-smoke: FAIL (session id not found in the json stream)")
      return 1
    }
    const check = checkNaturalRun(parsed.sessionID)
    if (!check.ok) {
      console.error(`live-team-natural-smoke: FAIL (natural check: ${check.problems.join("; ")})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    console.log(`live-team-natural-smoke: ${FILE_NAME} = ${EXPECTED_CONTENT}`)
    console.log(`live-team-natural-smoke: ${check.summary}`)
    console.log(`live-team-natural-smoke: OK (session ${parsed.sessionID})`)
    return 0
  } catch (error) {
    console.error(`live-team-natural-smoke: FAIL (${(error as Error).message})`)
    return 1
  } finally {
    if (options.keep) console.log(`live-team-natural-smoke: kept ${project}`)
    else await rm(project, { recursive: true, force: true }).catch(() => undefined)
  }
}

if (import.meta.main) process.exit(await main())
