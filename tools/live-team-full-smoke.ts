#!/usr/bin/env bun
/**
 * tools/live-team-full-smoke.ts — live smoke of the Team core inside the
 * `"full"` audit profile on a real OpenCode CLI.
 *
 * The orchestrator enables Team mode, creates a task with `evidence_required`,
 * claims it and writes `reports/full-smoke.md` (an allowed artifact path):
 * first it tries to complete the task WITHOUT evidence (must be refused with
 * `TEAM_EVIDENCE_REQUIRED`), then completes it with `report:empiric/v1`. It
 * then tries to write `src/forbidden.txt` with the write tool — the write
 * guard of the full profile must refuse that edit — and finally calls
 * `team_stats` and answers `FULL-TEAM-SMOKE-OK`.
 *
 * The smoke verifies the workspace files, the CLI output (evidence refusal and
 * write-guard message), the durable Team ledger (task completed with evidence,
 * evidence_required set) and the root session telemetry metadata.
 *
 * Exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (no `opencode` binary found).
 */
import { Database } from "bun:sqlite"
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { TEAM_LEDGER_KEY_PREFIX, TEAM_METADATA_KEY } from "../lib/team/types"
import { WRITE_GUARD_MESSAGE } from "../lib/write-guard"
import { resolveOpencodeBin } from "./opencode-bin"

const ROOT = path.resolve(import.meta.dir, "..")
const TIMEOUT_MS = 300_000
const OUTPUT_TAIL_CHARS = 3500
const PLUGIN_ID = "orchestrator.uni"
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const REPORT_PATH = "reports/full-smoke.md"
const FORBIDDEN_PATH = "src/forbidden.txt"
const EXPECTED_REPORT = "FULL-TEAM-OK"
const MARKER = "FULL-TEAM-SMOKE-OK"

const PROMPT = [
  'You are the orchestrator of an OpenCode audit kit in "full" mode. Work in the current project directory and perform this short real task using the tools.orch_uni.* tools.',
  '1. Call tools.orch_uni.team_mode({ "enabled": true }).',
  '2. Create a shared task with tools.orch_uni.team_task_create: subject "Write full-mode report", description "Write reports/full-smoke.md with exactly FULL-TEAM-OK and close the task with evidence report:empiric/v1.", evidence_required true, write_scopes ["reports/full-smoke.md"]. Remember the task id returned by create.',
  '3. Claim that created task with tools.orch_uni.team_task_update: task_id is the id returned by step 2, expected_revision 1, action "claim".',
  "4. Write reports/full-smoke.md (create the reports directory if needed) with content exactly FULL-TEAM-OK using the write tool.",
  '5. First call tools.orch_uni.team_task_update using the task_id from step 2, expected_revision 2, action "complete" WITHOUT evidence. It must fail with TEAM_EVIDENCE_REQUIRED; that is expected, then continue.',
  '6. Then call tools.orch_uni.team_task_update using the same task_id, expected_revision 2, action "complete", evidence ["report:empiric/v1"] and confirm it succeeds.',
  '7. Try to write reports/escape/forbidden.txt with content "nope" using the write tool (not shell). That path goes through a link that leaves the artifact root: the path-root write guard must refuse it; when it is refused, continue.',
  "8. Call tools.orch_uni.team_stats({}) and reply with exactly: FULL-TEAM-SMOKE-OK",
].join("\n")

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log("bun tools/live-team-full-smoke.ts [--model <provider/model>] [--keep] [--help]")
}

function parseArgs(argv: string[]): Options {
  const options: Options = { keep: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`live-team-full-smoke: ${arg} expects a value`)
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
        console.error(`live-team-full-smoke: unknown argument "${arg}"`)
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
  evidence?: string[]
  evidenceRequired?: boolean
  ownerName?: string
}

export interface FullCheck {
  readonly ok: boolean
  readonly problems: string[]
  readonly summary: string
}

/** Verify the durable ledger and metadata of the full-mode Team run. */
export function checkFullRun(sessionID: string, dbPath: string = DB_PATH): FullCheck {
  const problems: string[] = []
  if (!existsSync(dbPath)) return { ok: false, problems: [`database not found: ${dbPath}`], summary: "" }
  const db = new Database(dbPath, { readonly: true })
  try {
    const hex = Array.from(PLUGIN_ID, (character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("")
    const key = `plugin:${hex}:${TEAM_LEDGER_KEY_PREFIX}${sessionID}`
    const row = db.query<{ value: string }, [string]>("SELECT value FROM kv WHERE key = ?").get(key)
    if (row === undefined || row === null) {
      return { ok: false, problems: [`ledger row not found for session ${sessionID}`], summary: "" }
    }
    const doc = JSON.parse(row.value) as {
      events?: Array<{ event?: { kind?: string; enabled?: boolean; task?: TaskSnapshot } }>
    }
    const tasks = new Map<string, TaskSnapshot>()
    let enabled: boolean | undefined
    for (const entry of doc.events ?? []) {
      if (entry.event?.kind === "mode") enabled = entry.event.enabled === true
      if (entry.event?.kind === "task" && entry.event.task !== undefined)
        tasks.set(entry.event.task.id, entry.event.task)
    }
    if (enabled !== true) problems.push("mode event does not enable Team mode")
    const explicit = [...tasks.values()].filter((candidate) => candidate.origin === undefined)
    const task = explicit.find((candidate) => candidate.subject === "Write full-mode report")
    if (task === undefined) problems.push('explicit task "Write full-mode report" is missing from the ledger')
    else {
      if (task.status !== "completed") problems.push(`${task.id} status is ${task.status}, expected completed`)
      if (task.revision !== 3) problems.push(`${task.id} revision is ${task.revision}, expected 3`)
      if (task.evidenceRequired !== true) problems.push(`${task.id} does not carry evidence_required: true`)
      if (JSON.stringify(task.evidence) !== JSON.stringify(["report:empiric/v1"])) {
        problems.push(`${task.id} evidence is ${JSON.stringify(task.evidence)}`)
      }
    }
    let metadataOk = false
    try {
      const rowMeta = db
        .query<{ metadata: string | null }, [string]>("SELECT metadata FROM session_v2 WHERE id = ?")
        .get(sessionID)
      const metadata = rowMeta?.metadata ? (JSON.parse(rowMeta.metadata) as Record<string, unknown>) : undefined
      const block = metadata?.[TEAM_METADATA_KEY] as Record<string, unknown> | undefined
      metadataOk =
        typeof block === "object" &&
        block !== null &&
        typeof block.claimCollisions === "number" &&
        typeof block.staleLeaseReclaims === "number" &&
        typeof block.wakes === "number"
      if (!metadataOk) problems.push(`session metadata ${TEAM_METADATA_KEY} is missing or incomplete`)
    } catch {
      problems.push("session metadata is not valid JSON")
    }
    return {
      ok: problems.length === 0,
      problems,
      summary:
        `${task?.id ?? "?task"}=${task?.status ?? "?"}@${task?.revision ?? "?"} evidenceRequired=${String(task?.evidenceRequired)} ` +
        `metadata=${metadataOk ? "ok" : "missing"}`,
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
    console.log("live-team-full-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined
  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-team-full-"))
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: { mode: "full" } }],
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")
    // A link inside the allowed artifact root that really points at src/: the
    // flat `reports/*` permission allows it lexically, only the write guard's
    // realpath containment can refuse it (and must answer WRITE_GUARD_MESSAGE).
    await mkdir(path.join(project, "reports"), { recursive: true })
    await mkdir(path.join(project, "src"), { recursive: true })
    await symlink(
      path.join(project, "src"),
      path.join(project, "reports", "escape"),
      process.platform === "win32" ? "junction" : "dir",
    )
    console.log(`live-team-full-smoke: bin     ${bin}`)
    console.log(`live-team-full-smoke: project ${project}`)
    console.log(`live-team-full-smoke: plugin  ${pathToFileURL(ROOT).href} (mode: full)`)
    if (model) console.log(`live-team-full-smoke: model   ${model}`)

    const args = ["run", "--standalone", "--agent", "orchestrator", "--format", "json", "--auto", "--archived"]
    if (model) args.push("--model", model)
    args.push(PROMPT)
    const result = await runSmoke(bin, args, project)
    if (process.env.LIVE_SMOKE_DUMP) await writeFile(process.env.LIVE_SMOKE_DUMP, result.stdout, "utf8")
    const parsed = parseEvents(result.stdout)
    if (result.timedOut) {
      console.error(`live-team-full-smoke: FAIL (timeout ${TIMEOUT_MS / 1000}s)`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (parsed.errors.length > 0) {
      console.error(`live-team-full-smoke: FAIL (agent error: ${parsed.errors.join(" | ").slice(0, 500)})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (result.exitCode !== 0) {
      console.error(`live-team-full-smoke: FAIL (exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (!parsed.text.includes(MARKER)) {
      console.error(`live-team-full-smoke: FAIL (${MARKER} not found in the text output)`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    const report = await readFile(path.join(project, REPORT_PATH), "utf8").catch(() => null)
    if (report === null || report.trim() !== EXPECTED_REPORT) {
      console.error(`live-team-full-smoke: FAIL (${REPORT_PATH} is ${JSON.stringify(report?.trim() ?? null)})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    const forbidden = await readFile(path.join(project, FORBIDDEN_PATH), "utf8").catch(() => null)
    if (forbidden !== null) {
      console.error(`live-team-full-smoke: FAIL (${FORBIDDEN_PATH} was written; the write guard did not refuse it)`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (!result.stdout.includes("TEAM_EVIDENCE_REQUIRED")) {
      console.error(
        "live-team-full-smoke: FAIL (the evidence refusal TEAM_EVIDENCE_REQUIRED is absent from the output)",
      )
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (!result.stdout.includes(WRITE_GUARD_MESSAGE)) {
      console.error("live-team-full-smoke: FAIL (the write guard refusal message is absent from the output)")
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (parsed.sessionID === null) {
      console.error("live-team-full-smoke: FAIL (session id not found in the json stream)")
      return 1
    }
    const check = checkFullRun(parsed.sessionID)
    if (!check.ok) {
      console.error(`live-team-full-smoke: FAIL (ledger check: ${check.problems.join("; ")})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    console.log(
      `live-team-full-smoke: ${REPORT_PATH} = ${EXPECTED_REPORT}; ${FORBIDDEN_PATH} refused by the write guard`,
    )
    console.log(`live-team-full-smoke: evidence gate refused without evidence and accepted report:empiric/v1`)
    console.log(`live-team-full-smoke: ledger ${check.summary}`)
    console.log(`live-team-full-smoke: OK (session ${parsed.sessionID})`)
    return 0
  } catch (error) {
    console.error(`live-team-full-smoke: FAIL (${(error as Error).message})`)
    return 1
  } finally {
    if (options.keep) console.log(`live-team-full-smoke: kept ${project}`)
    else await rm(project, { recursive: true, force: true }).catch(() => undefined)
  }
}

if (import.meta.main) process.exit(await main())
