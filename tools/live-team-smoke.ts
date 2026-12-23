#!/usr/bin/env bun
/**
 * tools/live-team-smoke.ts — live smoke of the Team core as a real OpenCode
 * plugin on a small real task.
 *
 * Boots the real `opencode` CLI (v2) in a throwaway project whose
 * `opencode.json` points at this repository via a `file://` URL in
 * `"mode": "team"`, then lets the model perform a small task end to end:
 * enable Team mode, create a task, claim it, write `greeting.txt`, complete it
 * with evidence, create and close a dependent second task, list agents and
 * wait on its inbox. After the run the smoke checks both the workspace file and
 * the durable ledger in the OpenCode database (`kv`:
 * `plugin:<hex orchestrator.uni>:orchestrator.uni/team-ledger/v1/<sessionID>`):
 * the mode event, two completed tasks with evidence and the dependency.
 *
 * Exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (no `opencode` binary found).
 *
 * Usage:
 *   bun tools/live-team-smoke.ts [--model <provider/model>] [--keep]
 *
 * Env:
 *   OPENCODE_BIN          explicit CLI path
 *   OPENCODE_SMOKE_MODEL  default model when `--model` is absent
 */
import { Database } from "bun:sqlite"
import { existsSync } from "node:fs"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { resolveOpencodeBin } from "./opencode-bin"

const ROOT = path.resolve(import.meta.dir, "..")
const TIMEOUT_MS = 240_000
const OUTPUT_TAIL_CHARS = 3000
const PLUGIN_ID = "orchestrator.uni"
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const EXPECTED_CONTENT = "TEAM-LIVE-OK"

const PROMPT = [
  "You are testing the Team tools of an OpenCode plugin. Work in the current project directory and follow every step",
  "in order, using the tools.orch_uni.* tools (not shell commands).",
  '1. Call tools.orch_uni.team_mode({ "enabled": true }).',
  '2. Create a shared task with tools.orch_uni.team_task_create: subject "Create greeting.txt",',
  '   description "Write exactly TEAM-LIVE-OK to greeting.txt in the project root.". Remember the id returned by create.',
  "3. Claim that created task with tools.orch_uni.team_task_update: task_id is the id returned by step 2,",
  '   expected_revision 1, action "claim".',
  "4. Write greeting.txt in the project root with content exactly TEAM-LIVE-OK (no quotes, no newline needed).",
  '5. Complete that same task with tools.orch_uni.team_task_update: task_id is the id from step 2, expected_revision 2, action "complete",',
  '   evidence ["diff:greeting.txt"].',
  '6. Create a second task with tools.orch_uni.team_task_create: subject "Verify greeting.txt",',
  '   description "Check that greeting.txt contains exactly TEAM-LIVE-OK.", blocked_by [the id from step 2]. Remember the id returned by this create.',
  "7. Claim the second created task (task_id from step 6, expected_revision 1), read greeting.txt to verify it, then complete it",
  '   (expected_revision 2, action "complete", evidence ["test:greeting-content"]).',
  '8. Call tools.orch_uni.list_agents({}) and tools.orch_uni.wait_agent({ "timeout_ms": 300 }).',
  "9. When all steps succeeded, reply with exactly: TEAM-SMOKE-OK",
].join("\n")

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log(
    [
      "bun tools/live-team-smoke.ts [options]",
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
        console.error(`live-team-smoke: ${arg} expects a value`)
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
          console.error("live-team-smoke: --model expects a non-empty <provider/model>")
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
        console.error(`live-team-smoke: unknown argument "${arg}"`)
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

interface SmokeEvents {
  text: string
  sessionID: string | null
  errors: string[]
  tools: string[]
}

/** Parse the `--format json` NDJSON stream: final text, session id, tool calls, agent errors. */
function parseEvents(stdout: string): SmokeEvents {
  let sessionID: string | null = null
  const texts: string[] = []
  const errors: string[] = []
  const tools: string[] = []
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
    if (event.type === "tool" || event.type === "tool-call") {
      const part = event.part as Record<string, unknown> | undefined
      const name = part?.tool ?? event.tool ?? part?.name
      if (typeof name === "string") tools.push(name)
    }
    if (event.type === "error") {
      const error = event.error as Record<string, unknown> | undefined
      errors.push(typeof error?.message === "string" ? error.message : JSON.stringify(event.error))
    }
  }
  return { text: texts.join("\n").trim(), sessionID, errors, tools }
}

interface Killable {
  readonly pid?: number
  kill: () => void
}

function killTree(proc: Killable): void {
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

interface SpawnResult {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
}

async function runSmoke(bin: string, args: string[], cwd: string): Promise<SpawnResult> {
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
  blockedBy?: string[]
  ownerName?: string
}

interface LedgerCheck {
  readonly ok: boolean
  readonly problems: string[]
  readonly summary: string
}

/** Replay the stored ledger document of `sessionID` and assert the expected Team state. */
export function checkTeamLedger(sessionID: string, dbPath: string = DB_PATH): LedgerCheck {
  const problems: string[] = []
  if (!existsSync(dbPath)) return { ok: false, problems: [`database not found: ${dbPath}`], summary: "" }
  const db = new Database(dbPath, { readonly: true })
  try {
    // The host encodes the plugin id in the storage key as big-endian UTF-16
    // hex (`006f0072…`), not UTF-8.
    const hex = Array.from(PLUGIN_ID, (character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("")
    const storageKey = `${PLUGIN_ID}/team-ledger/v1/${sessionID}`
    const row = db
      .query<{ value: string }, [string]>("SELECT value FROM kv WHERE key = ?")
      .get(`plugin:${hex}:${storageKey}`)
    if (row === undefined || row === null) {
      return { ok: false, problems: [`ledger row not found for session ${sessionID}`], summary: "" }
    }
    let doc: Record<string, unknown>
    try {
      doc = JSON.parse(row.value) as Record<string, unknown>
    } catch {
      return { ok: false, problems: ["ledger value is not valid JSON"], summary: "" }
    }
    if (doc.v !== 1) problems.push(`ledger version ${String(doc.v)} is not 1`)
    if (doc.rootId !== sessionID) problems.push(`ledger rootId ${String(doc.rootId)} differs from the session`)
    if (typeof doc.writerId !== "string" || doc.writerId === "") problems.push("ledger has no writerId")
    if (typeof doc.epoch !== "number" || doc.epoch < 1) problems.push("ledger epoch is not set")
    if (!Array.isArray(doc.events) || doc.events.length === 0) problems.push("ledger has no events")

    let enabled: boolean | undefined
    const tasks = new Map<string, TaskSnapshot>()
    for (const entry of (doc.events as Array<{
      seq?: number
      event?: { kind?: string; enabled?: boolean; task?: TaskSnapshot }
    }>) ?? []) {
      const event = entry.event
      if (event?.kind === "mode") enabled = event.enabled === true
      if (event?.kind === "task" && event.task !== undefined) tasks.set(event.task.id, event.task)
    }
    if (enabled !== true) problems.push("mode event does not enable Team mode")
    const explicit = [...tasks.values()].filter((task) => task.origin === undefined)
    const first = explicit.find((task) => task.subject === "Create greeting.txt")
    const second = explicit.find((task) => task.subject === "Verify greeting.txt")
    if (first === undefined) problems.push('explicit task "Create greeting.txt" is missing from the ledger')
    else {
      if (first.status !== "completed") problems.push(`${first.id} status is ${first.status}, expected completed`)
      if (first.revision !== 3) problems.push(`${first.id} revision is ${first.revision}, expected 3`)
      if (JSON.stringify(first.evidence) !== JSON.stringify(["diff:greeting.txt"])) {
        problems.push(`${first.id} evidence is ${JSON.stringify(first.evidence)}`)
      }
      if (typeof first.ownerName !== "string" || first.ownerName === "") problems.push(`${first.id} has no ownerName`)
    }
    if (second === undefined) problems.push('explicit task "Verify greeting.txt" is missing from the ledger')
    else {
      if (second.status !== "completed") problems.push(`${second.id} status is ${second.status}, expected completed`)
      if (second.revision !== 3) problems.push(`${second.id} revision is ${second.revision}, expected 3`)
      if (JSON.stringify(second.evidence) !== JSON.stringify(["test:greeting-content"])) {
        problems.push(`${second.id} evidence is ${JSON.stringify(second.evidence)}`)
      }
      if (first !== undefined && JSON.stringify(second.blockedBy) !== JSON.stringify([first.id])) {
        problems.push(`${second.id} blockedBy is ${JSON.stringify(second.blockedBy)}, expected [${first.id}]`)
      }
    }
    return {
      ok: problems.length === 0,
      problems,
      summary:
        `explicit=${explicit.length} ` +
        `${first?.id ?? "?first"}=${first?.status ?? "?"}@${first?.revision ?? "?"} ` +
        `${second?.id ?? "?second"}=${second?.status ?? "?"}@${second?.revision ?? "?"} ` +
        `events=${Array.isArray(doc.events) ? doc.events.length : 0} epoch=${String(doc.epoch)}`,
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
    console.log("live-team-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined
  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-team-smoke-"))
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: { mode: "team" } }],
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")

    console.log(`live-team-smoke: bin     ${bin}`)
    console.log(`live-team-smoke: project ${project}`)
    console.log(`live-team-smoke: plugin  ${pathToFileURL(ROOT).href} (mode: team)`)
    if (model) console.log(`live-team-smoke: model   ${model}`)

    const args = ["run", "--standalone", "--agent", "build", "--format", "json", "--auto", "--archived"]
    if (model) args.push("--model", model)
    args.push(PROMPT)
    const result = await runSmoke(bin, args, project)
    const parsed = parseEvents(result.stdout)

    if (result.timedOut) {
      console.error(`live-team-smoke: FAIL (timeout ${TIMEOUT_MS / 1000}s, exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (parsed.errors.length > 0) {
      console.error(`live-team-smoke: FAIL (agent error: ${parsed.errors.join(" | ").slice(0, 500)})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (result.exitCode !== 0) {
      console.error(`live-team-smoke: FAIL (exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (!parsed.text.includes("TEAM-SMOKE-OK")) {
      console.error("live-team-smoke: FAIL (TEAM-SMOKE-OK not found in the text output)")
      printTail(result.stdout, result.stderr)
      return 1
    }
    const written = await readFile(path.join(project, "greeting.txt"), "utf8").catch(() => null)
    if (written === null) {
      console.error("live-team-smoke: FAIL (greeting.txt was not written)")
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (written.trim() !== EXPECTED_CONTENT) {
      console.error(`live-team-smoke: FAIL (greeting.txt content is ${JSON.stringify(written.trim())})`)
      return 1
    }
    if (parsed.sessionID === null) {
      console.error("live-team-smoke: FAIL (session id not found in the json stream)")
      return 1
    }
    const ledger = checkTeamLedger(parsed.sessionID)
    if (!ledger.ok) {
      console.error(`live-team-smoke: FAIL (ledger check: ${ledger.problems.join("; ")})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    console.log(`live-team-smoke: greeting.txt = ${EXPECTED_CONTENT}`)
    console.log(`live-team-smoke: ledger ${ledger.summary}`)
    if (parsed.tools.length > 0) console.log(`live-team-smoke: tool events ${[...new Set(parsed.tools)].join(", ")}`)
    console.log(`live-team-smoke: OK (session ${parsed.sessionID})`)
    return 0
  } catch (error) {
    console.error(`live-team-smoke: FAIL (${(error as Error).message})`)
    return 1
  } finally {
    if (options.keep) {
      console.log(`live-team-smoke: kept ${project}`)
    } else {
      await rm(project, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

if (import.meta.main) process.exit(await main())
