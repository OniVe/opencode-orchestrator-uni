#!/usr/bin/env bun
/**
 * tools/live-team-lease-smoke.ts — live smoke of lease expiry, stale-lease
 * reclaim and single-writer fencing across two real `opencode run` processes.
 *
 * The plugin runs in `"mode": "team"` with short `leaseMs` (2000) and
 * `writerTtlMs` (1000). Run 1 (a fresh standalone server) enables Team mode,
 * creates a task with `evidence_required` and claims it — the ledger ends with
 * `task-1` in_progress at generation 1, epoch 1, writer W1. After a pause
 * longer than both the lease and the writer TTL, run 2 resumes the SAME
 * session with a new standalone process: its new writer takes the root over
 * (epoch 2), reclaims the expired lease on compare-and-set (generation 2,
 * `stale_lease_reclaim` metric event) and completes the task with evidence.
 *
 * The smoke verifies the ledger document in the OpenCode database: writer id
 * changed, epoch 2, task-1 completed@4 generation 2 with evidence,
 * `staleLeaseReclaims = 1`, and the telemetry mirror in session metadata.
 *
 * Exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (no `opencode` binary found).
 */
import { Database } from "bun:sqlite"
import { existsSync } from "node:fs"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { decodeLogDocument, deriveTeamTelemetry, rebuildState } from "../lib/team/board"
import { TEAM_LEDGER_KEY_PREFIX, TEAM_METADATA_KEY } from "../lib/team/types"
import { resolveOpencodeBin } from "./opencode-bin"

const ROOT = path.resolve(import.meta.dir, "..")
const TIMEOUT_MS = 240_000
const OUTPUT_TAIL_CHARS = 3000
const PLUGIN_ID = "orchestrator.uni"
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const LEASE_MS = 2000
const WRITER_TTL_MS = 1000
const PAUSE_MS = 3500

const PROMPT_ONE = [
  "You are testing Team leases in this project. Perform exactly these steps in order with the tools.orch_uni.* tools:",
  '1. Call tools.orch_uni.team_mode({ "enabled": true }).',
  '2. Create a task: tools.orch_uni.team_task_create({ "subject": "Lease handoff", "description": "A second plugin instance must reclaim this task after the lease expires.", "evidence_required": true }). The created id is task-1.',
  '3. Claim it: tools.orch_uni.team_task_update({ "task_id": "task-1", "expected_revision": 1, "action": "claim" }).',
  "4. Do not complete the task. Reply with exactly: LEASE-1-OK",
].join("\n")

const PROMPT_TWO = [
  "Continue in this project. You lead a team whose task task-1 is claimed by this session with an expired lease. Perform exactly these steps in order with the tools.orch_uni.* tools:",
  '1. Read the task: tools.orch_uni.team_task_get({ "task_id": "task-1" }) and note its revision.',
  '2. Reclaim the expired lease: tools.orch_uni.team_task_update({ "task_id": "task-1", "expected_revision": <the revision from step 1>, "action": "claim" }).',
  '3. Complete it with the revision returned by step 2: tools.orch_uni.team_task_update({ "task_id": "task-1", "expected_revision": <that revision>, "action": "complete", "evidence": ["test:lease-handoff"] }).',
  "4. Call tools.orch_uni.team_stats({}).",
  "5. Reply with exactly: LEASE-2-OK",
].join("\n")

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log("bun tools/live-team-lease-smoke.ts [--model <provider/model>] [--keep] [--help]")
}

function parseArgs(argv: string[]): Options {
  const options: Options = { keep: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`live-team-lease-smoke: ${arg} expects a value`)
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
        console.error(`live-team-lease-smoke: unknown argument "${arg}"`)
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

function printTail(label: string, stdout: string, stderr: string): void {
  if (stdout.trim()) console.error(`--- ${label} stdout (tail) ---\n${tail(stdout)}`)
  if (stderr.trim()) console.error(`--- ${label} stderr (tail) ---\n${tail(stderr)}`)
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

async function runCli(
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

interface LedgerView {
  readonly epoch?: number
  readonly writerId?: string | null
  readonly seq?: number
  readonly staleLeaseReclaims?: number
  readonly claimCollisions?: number
  readonly task?: { status?: string; revision?: number; generation?: number; evidence?: string[]; ownerId?: string }
  readonly metadataStaleLeaseReclaims?: number
  readonly problems: string[]
}

/** Read the stored ledger document and the metadata mirror of one session. */
export function inspectLeaseLedger(sessionID: string, dbPath: string = DB_PATH): LedgerView {
  const problems: string[] = []
  if (!existsSync(dbPath)) return { problems: [`database not found: ${dbPath}`] }
  const db = new Database(dbPath, { readonly: true })
  try {
    const hex = Array.from(PLUGIN_ID, (character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("")
    const key = `plugin:${hex}:${TEAM_LEDGER_KEY_PREFIX}${sessionID}`
    const row = db.query<{ value: string }, [string]>("SELECT value FROM kv WHERE key = ?").get(key)
    if (row === undefined || row === null) {
      problems.push(`ledger row not found for session ${sessionID}`)
      return { problems }
    }
    const doc = decodeLogDocument(JSON.parse(row.value), sessionID)
    if (doc === undefined) {
      problems.push("stored ledger document is not a valid v1 document")
      return { problems }
    }
    const state = rebuildState(sessionID, doc.checkpoint, doc.events)
    const telemetry = deriveTeamTelemetry(state)
    const task = state.tasks.find((candidate) => candidate.id === "task-1")
    let metadataStaleLeaseReclaims: number | undefined
    try {
      const meta = db
        .query<{ metadata: string | null }, [string]>("SELECT metadata FROM session_v2 WHERE id = ?")
        .get(sessionID)
      const parsed = meta?.metadata ? (JSON.parse(meta.metadata) as Record<string, unknown>) : undefined
      const block = parsed?.[TEAM_METADATA_KEY] as Record<string, unknown> | undefined
      if (block && typeof block.staleLeaseReclaims === "number") metadataStaleLeaseReclaims = block.staleLeaseReclaims
    } catch {
      problems.push("session metadata is not valid JSON")
    }
    return {
      epoch: doc.epoch,
      writerId: doc.writerId,
      seq: doc.seq,
      staleLeaseReclaims: telemetry.staleLeaseReclaims,
      claimCollisions: telemetry.claimCollisions,
      ...(task === undefined
        ? {}
        : {
            task: {
              status: task.status,
              revision: task.revision,
              generation: task.generation,
              evidence: [...task.evidence],
              ownerId: task.ownerId,
            },
          }),
      ...(metadataStaleLeaseReclaims === undefined ? {} : { metadataStaleLeaseReclaims }),
      problems,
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
    console.log("live-team-lease-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined
  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-team-lease-"))
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [
        {
          package: pathToFileURL(ROOT).href,
          options: { mode: "team", team: { leaseMs: LEASE_MS, writerTtlMs: WRITER_TTL_MS } },
        },
      ],
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")
    console.log(`live-team-lease-smoke: bin     ${bin}`)
    console.log(`live-team-lease-smoke: project ${project}`)
    console.log(
      `live-team-lease-smoke: plugin  ${pathToFileURL(ROOT).href} (mode: team, leaseMs=${LEASE_MS}, writerTtlMs=${WRITER_TTL_MS})`,
    )
    if (model) console.log(`live-team-lease-smoke: model   ${model}`)

    const baseArgs = ["run", "--standalone", "--agent", "build", "--format", "json", "--auto", "--archived"]
    const firstArgs = [...baseArgs]
    if (model) firstArgs.push("--model", model)
    firstArgs.push(PROMPT_ONE)
    const first = await runCli(bin, firstArgs, project)
    const firstParsed = parseEvents(first.stdout)
    if (
      first.timedOut ||
      first.exitCode !== 0 ||
      firstParsed.errors.length > 0 ||
      !firstParsed.text.includes("LEASE-1-OK")
    ) {
      console.error(
        `live-team-lease-smoke: FAIL (run 1: exit=${first.exitCode}, timedOut=${first.timedOut}, errors=${firstParsed.errors.join(" | ")})`,
      )
      printTail("run 1", first.stdout, first.stderr)
      return 1
    }
    if (firstParsed.sessionID === null) {
      console.error("live-team-lease-smoke: FAIL (run 1: no session id in the json stream)")
      return 1
    }
    const sessionID = firstParsed.sessionID
    const afterFirst = inspectLeaseLedger(sessionID)
    if (
      afterFirst.problems.length > 0 ||
      afterFirst.epoch !== 1 ||
      afterFirst.task?.status !== "in_progress" ||
      (afterFirst.task?.revision ?? 0) < 2 ||
      afterFirst.task?.generation !== 1 ||
      typeof afterFirst.writerId !== "string"
    ) {
      console.error(`live-team-lease-smoke: FAIL (after run 1: ${JSON.stringify(afterFirst)})`)
      printTail("run 1", first.stdout, first.stderr)
      return 1
    }
    console.log(
      `live-team-lease-smoke: run 1 ok (session ${sessionID}, task-1 ${afterFirst.task?.status}@${afterFirst.task?.revision} gen=${afterFirst.task?.generation}, epoch=${afterFirst.epoch})`,
    )

    // Wait until the lease has expired and the old writer's fencing claim is stale.
    await Bun.sleep(PAUSE_MS)

    const secondArgs = [...baseArgs, "--session", sessionID]
    if (model) secondArgs.push("--model", model)
    secondArgs.push(PROMPT_TWO)
    const second = await runCli(bin, secondArgs, project)
    const secondParsed = parseEvents(second.stdout)
    if (
      second.timedOut ||
      second.exitCode !== 0 ||
      secondParsed.errors.length > 0 ||
      !secondParsed.text.includes("LEASE-2-OK")
    ) {
      console.error(
        `live-team-lease-smoke: FAIL (run 2: exit=${second.exitCode}, timedOut=${second.timedOut}, errors=${secondParsed.errors.join(" | ")})`,
      )
      printTail("run 2", second.stdout, second.stderr)
      return 1
    }
    const afterSecond = inspectLeaseLedger(sessionID)
    const problems = [...afterSecond.problems]
    if (afterSecond.epoch !== 2) problems.push(`epoch is ${String(afterSecond.epoch)}, expected 2 (writer takeover)`)
    if (afterSecond.writerId === afterFirst.writerId) problems.push("writerId did not change across the two processes")
    if (afterSecond.task?.status !== "completed") problems.push(`task-1 status is ${String(afterSecond.task?.status)}`)
    // A step-event heartbeat may renew the lease between the claim and the end
    // of run 1, so the reclaim starts from whatever revision run 1 committed.
    const expectedRevision = (afterFirst.task?.revision ?? 0) + 2
    if (afterSecond.task?.revision !== expectedRevision)
      problems.push(`task-1 revision is ${String(afterSecond.task?.revision)}, expected ${expectedRevision}`)
    if (afterSecond.task?.generation !== 2)
      problems.push(`task-1 generation is ${String(afterSecond.task?.generation)}, expected 2`)
    if (JSON.stringify(afterSecond.task?.evidence) !== JSON.stringify(["test:lease-handoff"])) {
      problems.push(`task-1 evidence is ${JSON.stringify(afterSecond.task?.evidence)}`)
    }
    if (afterSecond.staleLeaseReclaims !== 1) {
      problems.push(`staleLeaseReclaims is ${String(afterSecond.staleLeaseReclaims)}, expected 1`)
    }
    if (afterSecond.metadataStaleLeaseReclaims !== 1) {
      problems.push(`metadata staleLeaseReclaims is ${String(afterSecond.metadataStaleLeaseReclaims)}, expected 1`)
    }
    if (problems.length > 0) {
      console.error(`live-team-lease-smoke: FAIL (${problems.join("; ")})`)
      printTail("run 2", second.stdout, second.stderr)
      return 1
    }
    console.log(
      `live-team-lease-smoke: run 2 ok (epoch=${afterSecond.epoch}, task-1 ${afterSecond.task?.status}@${afterSecond.task?.revision} gen=${afterSecond.task?.generation}, staleLeaseReclaims=${afterSecond.staleLeaseReclaims}, metadata=${afterSecond.metadataStaleLeaseReclaims})`,
    )
    console.log(`live-team-lease-smoke: OK (session ${sessionID})`)
    return 0
  } catch (error) {
    console.error(`live-team-lease-smoke: FAIL (${(error as Error).message})`)
    return 1
  } finally {
    if (options.keep) console.log(`live-team-lease-smoke: kept ${project}`)
    else await rm(project, { recursive: true, force: true }).catch(() => undefined)
  }
}

if (import.meta.main) process.exit(await main())
