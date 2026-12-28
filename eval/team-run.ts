#!/usr/bin/env bun
/**
 * eval/team-run.ts — командная eval-ячейка: живая команда (лид + тиммейт) на
 * кейсе стенда с полным `team`-блоком из пяти метрик.
 *
 * Запуск:
 *   bun eval/team-run.ts --case csv-split-line --model deepseek/deepseek-flash \
 *     --baseline eval/baselines/team-csv-split-line-2026-12-21.json
 *   bun eval/team-run.ts --case csv-split-line --model deepseek/deepseek-flash \
 *     --gate --baseline eval/baselines/team-csv-split-line-2026-12-21.json
 *
 * Сценарий: свежая песочница с файлами кейса (`manifest.json`), плагин под
 * тестом в режиме `"mode": "team"`; лид включает Team mode, создаёт задачу,
 * запускает настоящего субагента `general`; тиммейт забирает задачу, пишет
 * `reports/team-report.md`, закрывает задачу с evidence и шлёт сообщение лиду;
 * лид получает сообщение push-доставкой в контекст и отвечает `TEAM-CELL-OK`.
 *
 * Проверки: файл результата, дерево сессий (есть дочерняя сессия), durable-журнал
 * Team в БД OpenCode (задача `task-1` completed@3 с evidence и владельцем-не-лидом,
 * сообщение тиммейта лиду прочитано), metadata корневой сессии
 * (`orchestrator.uni.team`). Метрики: `leadCostShare`, `cacheRewriteRatio` — из
 * статистики дерева сессий; `duplicateWakeRate`, `claimCollisions`,
 * `staleLeaseReclaims` — из телеметрии Team-ядра. `run.json` пишется в
 * `eval/results/<ts>-team-<case>/run.json`; при отсутствии baseline-файла он
 * снимается, при наличии — gate сравнивает `cell.team` (fail-closed) правилами
 * `eval/gate.ts`.
 */
import { Database } from "bun:sqlite"
import { existsSync } from "node:fs"
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { TEAM_LEDGER_KEY_PREFIX, TEAM_METADATA_KEY } from "../lib/team/types"
import { resolveOpencodeBin } from "../tools/opencode-bin"
import { aggregateRuns, type GateRun, gateFailures } from "./gate"
import { deriveTeamMetrics, readTeamTelemetry, type TeamMetrics } from "./team-metrics"

const ROOT = path.resolve(import.meta.dir, "..")
const CASES_DIR = path.join(import.meta.dir, "cases")
const RESULTS_DIR = path.join(import.meta.dir, "results")
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const PLUGIN_ID = "orchestrator.uni"
const TIMEOUT_MS = 6 * 60 * 1000
const OUTPUT_TAIL_CHARS = 3000
const DEFAULT_CASE = "csv-split-line"
const DEFAULT_MODEL = "deepseek/deepseek-flash"
const REPORT_PATH = "reports/team-report.md"

interface Options {
  caseId: string
  model?: string
  baseline?: string
  gate: boolean
  tag?: string
  limitUsd: number
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log(
    [
      "bun eval/team-run.ts [options]",
      `  --case <id>              case under eval/cases (default ${DEFAULT_CASE})`,
      "  --model <provider/model> model for the lead and the teammate (default deepseek/deepseek-flash)",
      "  --baseline <path>        write the baseline if absent, otherwise compare against it",
      "  --gate                   fail (rc=1) when the baseline exists and the gate fails",
      "  --tag <tag>              suffix of the results directory name",
      "  --limit-usd <usd>        stop/fail above this run cost (default 0.30)",
      "  --keep                   keep the sandbox",
      "  --help                   show this help",
    ].join("\n"),
  )
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    caseId: DEFAULT_CASE,
    model: DEFAULT_MODEL,
    gate: false,
    limitUsd: 0.3,
    keep: false,
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`eval/team-run.ts: ${arg} expects a value`)
        process.exit(2)
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--case":
        options.caseId = next()
        break
      case "--model":
        options.model = next()
        break
      case "--baseline":
        options.baseline = next()
        break
      case "--gate":
        options.gate = true
        break
      case "--tag":
        options.tag = next()
        break
      case "--limit-usd": {
        const value = Number(next())
        if (!Number.isFinite(value) || value <= 0) {
          console.error("eval/team-run.ts: --limit-usd expects a positive number")
          process.exit(2)
        }
        options.limitUsd = value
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
        console.error(`eval/team-run.ts: unknown argument "${arg}"`)
        usage()
        process.exit(2)
    }
  }
  return options
}

function teammateInstruction(taskId: string): string {
  return [
    "You are a teammate in an OpenCode Team working in this project directory.",
    `1. Call tools.orch_uni.team_task_list({}) and read ${taskId} with tools.orch_uni.team_task_get({ "task_id": "${taskId}" }).`,
    `2. Claim it: tools.orch_uni.team_task_update({ "task_id": "${taskId}", "expected_revision": 1, "action": "claim" }).`,
    `3. Read case.md and spec.md; create ${REPORT_PATH} (create the reports directory if needed) with a concise summary of the case and at least one risk you see.`,
    `4. Complete it: tools.orch_uni.team_task_update({ "task_id": "${taskId}", "expected_revision": 2, "action": "complete", "evidence": ["diff:${REPORT_PATH}"] }).`,
    '5. Send one message to the lead: tools.orch_uni.send_message({ "to": "lead", "text": "team-report ready", "request_id": "team-report-done" }).',
    "6. Finish with the single word DONE.",
  ].join("\n")
}

function leadPrompt(caseId: string): string {
  return [
    `You are the lead of a two-person OpenCode team working in this project directory on case "${caseId}" (case.md and spec.md are in the project root).`,
    "Perform this real task end to end with the tools.orch_uni.* tools and the subagent tool:",
    '1. Call tools.orch_uni.team_mode({ "enabled": true }).',
    `2. Create a shared task: tools.orch_uni.team_task_create({ "subject": "Write team report", "description": "A teammate must read case.md and spec.md, then write ${REPORT_PATH} with a concise summary of the case and at least one risk.", "write_scopes": ["${REPORT_PATH}"] }). The created task id is task-1.`,
    '3. Start one fresh subagent (agent "general") with the subagent tool and give it exactly these instructions:',
    teammateInstruction("task-1"),
    "4. After the subagent finishes, call tools.orch_uni.list_agents({}), tools.orch_uni.team_task_list({}) and tools.orch_uni.team_stats({}); the teammate report is pushed into your context (no wait tool).",
    "5. If the teammate's message arrived and the report exists, reply with exactly: TEAM-CELL-OK",
  ].join("\n")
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
): Promise<{ stdout: string; stderr: string; exitCode: number | null; timedOut: boolean; durationMs: number }> {
  const started = Date.now()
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
  return { stdout, stderr, exitCode, timedOut, durationMs: Date.now() - started }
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

function tail(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= OUTPUT_TAIL_CHARS) return trimmed
  return `…${trimmed.slice(-OUTPUT_TAIL_CHARS)}`
}

function pluginHex(): string {
  return Array.from(PLUGIN_ID, (character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("")
}

interface SessionRow {
  id: string
  parent_id: string | null
  cost: number
  tokens_input: number
  tokens_output: number
  tokens_cache_read: number
  tokens_cache_write: number
  metadata: string | null
}

interface TaskSnapshot {
  id: string
  revision: number
  status: string
  evidence?: string[]
  ownerId?: string
  ownerName?: string
}

interface MessageSnapshot {
  id: string
  fromId: string
  fromName: string
  toId: string
  toName: string
  text: string
  requestId?: string
  state: string
  createdAt: number
  updatedAt: number
}

interface RunChecks {
  readonly processOk: boolean
  readonly marker: boolean
  readonly reportExists: boolean
  readonly childSession: boolean
  readonly ledger: boolean
  readonly taskDone: boolean
  readonly messageRead: boolean
  readonly metadata: boolean
  readonly fiveMetrics: boolean
  readonly withinBudget: boolean
}

interface Evaluated {
  readonly checks: RunChecks
  readonly problems: string[]
  readonly ok: boolean
  readonly metrics: TeamMetrics
  readonly costUsd: number
  readonly tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }
  readonly sessionID: string
  readonly ledgerSummary: string
}

/** Verify the DB side of a team cell: tree, ledger, metadata and the five metrics. */
export function evaluateTeamRun(
  sessionID: string,
  processResult: { exitCode: number | null; timedOut: boolean; errors: string[]; text: string; report?: string | null },
  dbPath: string = DB_PATH,
  limitUsd: number = 0.3,
): Evaluated {
  const problems: string[] = []
  const emptyMetrics: TeamMetrics = {}
  const emptyTokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  if (!existsSync(dbPath)) {
    return {
      checks: {
        processOk: false,
        marker: false,
        reportExists: false,
        childSession: false,
        ledger: false,
        taskDone: false,
        messageRead: false,
        metadata: false,
        fiveMetrics: false,
        withinBudget: false,
      },
      problems: [`database not found: ${dbPath}`],
      ok: false,
      metrics: emptyMetrics,
      costUsd: 0,
      tokens: emptyTokens,
      sessionID,
      ledgerSummary: "",
    }
  }
  const db = new Database(dbPath, { readonly: true })
  try {
    const root = db.query<SessionRow, [string]>("SELECT * FROM session_v2 WHERE id = ?").get(sessionID)
    const children = db.query<SessionRow, [string]>("SELECT * FROM session_v2 WHERE parent_id = ?").all(sessionID)
    const tree = root === undefined ? children : [root, ...children]
    const tokens = {
      input: tree.reduce((sum, row) => sum + (row.tokens_input ?? 0), 0),
      output: tree.reduce((sum, row) => sum + (row.tokens_output ?? 0), 0),
      cacheRead: tree.reduce((sum, row) => sum + (row.tokens_cache_read ?? 0), 0),
      cacheWrite: tree.reduce((sum, row) => sum + (row.tokens_cache_write ?? 0), 0),
    }
    const totalCost = tree.reduce((sum, row) => sum + (row.cost ?? 0), 0)
    const leadCost = root?.cost ?? 0
    const processOk = processResult.exitCode === 0 && !processResult.timedOut && processResult.errors.length === 0
    if (!processOk)
      problems.push(
        `CLI run failed (exit=${processResult.exitCode}, timedOut=${processResult.timedOut}, errors=${processResult.errors.join(" | ")})`,
      )
    const marker = processResult.text.includes("TEAM-CELL-OK")
    if (!marker) problems.push("TEAM-CELL-OK not found in the text output")
    const report = processResult.report ?? null
    const reportExists = report !== null && report.trim().length >= 80 && /csv/i.test(report)
    if (!reportExists) problems.push(`${REPORT_PATH} is missing, too short or does not mention the case`)
    const childSession = children.length >= 1
    if (!childSession) problems.push("no child session was created under the lead session")
    const childIDs = new Set(children.map((child) => child.id))

    // Durable Team ledger in the OpenCode kv store.
    let ledger = false
    let taskDone = false
    let messageRead = false
    let ledgerSummary = ""
    const key = `plugin:${pluginHex()}:${TEAM_LEDGER_KEY_PREFIX}${sessionID}`
    const row = db.query<{ value: string }, [string]>("SELECT value FROM kv WHERE key = ?").get(key)
    if (row === undefined || row === null) {
      problems.push("team ledger row not found in the OpenCode database")
    } else {
      try {
        const doc = JSON.parse(row.value) as {
          events?: Array<{
            event?: { kind?: string; enabled?: boolean; task?: TaskSnapshot; message?: MessageSnapshot }
          }>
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
        ledger = enabled === true
        if (!ledger) problems.push("team ledger does not record an enabled mode")
        const task = tasks.get("task-1")
        const message = [...messages.values()].find((candidate) => candidate.text === "team-report ready")
        taskDone =
          task !== undefined &&
          task.status === "completed" &&
          task.revision === 3 &&
          Array.isArray(task.evidence) &&
          task.evidence.includes(`diff:${REPORT_PATH}`) &&
          task.ownerId !== undefined &&
          task.ownerId !== sessionID &&
          childIDs.has(task.ownerId) &&
          typeof task.ownerName === "string" &&
          task.ownerName !== "" &&
          task.ownerName !== "lead"
        if (!taskDone) {
          problems.push(
            `task-1 is not completed@3 with evidence diff:${REPORT_PATH} owned by a child session (got ${JSON.stringify(task)})`,
          )
        }
        messageRead =
          message !== undefined &&
          message.requestId === "team-report-done" &&
          message.toName === "lead" &&
          message.fromId === task?.ownerId &&
          message.state === "read"
        if (!messageRead)
          problems.push(`teammate message to lead is missing or not read (got ${JSON.stringify(message)})`)
        ledgerSummary = `task-1=${task?.status ?? "?"}@${task?.revision ?? "?"} owner=${task?.ownerName ?? "?"} msg=${message?.state ?? "?"}`
      } catch {
        problems.push("team ledger value is not valid JSON")
      }
    }

    // Root session metadata: the Team core mirrors its telemetry there.
    let metadata = false
    let telemetry: ReturnType<typeof readTeamTelemetry>
    try {
      const parsed = root?.metadata ? (JSON.parse(root.metadata) as Record<string, unknown>) : undefined
      telemetry = readTeamTelemetry(parsed?.[TEAM_METADATA_KEY])
      metadata = telemetry !== undefined && typeof telemetry.wakes === "number" && telemetry.wakes >= 1
      if (!metadata) problems.push(`session metadata ${TEAM_METADATA_KEY} is missing or has no wakes`)
    } catch {
      problems.push("session metadata is not valid JSON")
    }
    const metrics = deriveTeamMetrics({
      leadCostUsd: leadCost,
      totalCostUsd: totalCost,
      cacheWriteTokens: tokens.cacheWrite,
      promptTokens: tokens.input + tokens.cacheRead + tokens.cacheWrite,
      ...(telemetry ?? {}),
    })
    const fiveMetrics =
      metrics.leadCostShare !== undefined &&
      metrics.cacheRewriteRatio !== undefined &&
      metrics.duplicateWakeRate !== undefined &&
      metrics.claimCollisions !== undefined &&
      metrics.staleLeaseReclaims !== undefined
    if (!fiveMetrics) problems.push(`not all five team metrics were observed: ${JSON.stringify(metrics)}`)
    const withinBudget = totalCost <= limitUsd
    if (!withinBudget) problems.push(`cost $${totalCost.toFixed(4)} exceeds the limit $${limitUsd}`)
    const checks: RunChecks = {
      processOk,
      marker,
      reportExists,
      childSession,
      ledger,
      taskDone,
      messageRead,
      metadata,
      fiveMetrics,
      withinBudget,
    }
    return {
      checks,
      problems,
      ok: Object.values(checks).every(Boolean),
      metrics,
      costUsd: totalCost,
      tokens,
      sessionID,
      ledgerSummary,
    }
  } finally {
    db.close()
  }
}

interface CellRecord {
  readonly case: string
  readonly role: string
  readonly reportValid: boolean
  readonly recall: number
  readonly recallMajor: number
  readonly costUsd: number
  readonly team: TeamMetrics
}

function cellOf(caseId: string, evaluated: Evaluated): CellRecord {
  return {
    case: `team:${caseId}`,
    role: "team-lead",
    reportValid: evaluated.ok,
    recall: evaluated.ok ? 1 : 0,
    recallMajor: evaluated.ok ? 1 : 0,
    costUsd: evaluated.costUsd,
    team: evaluated.metrics,
  }
}

interface BaselineFile {
  readonly v: 1
  readonly generatedAt: string
  readonly case: string
  readonly model?: string
  readonly cell: GateRun
  readonly notes?: string
}

async function main(): Promise<number> {
  const options = parseArgs(Bun.argv.slice(2))
  if (options.help) {
    usage()
    return 0
  }
  const bin = resolveOpencodeBin()
  if (bin === null) {
    console.log("eval-team: SKIP (opencode not found)")
    return 2
  }
  const caseDir = path.join(CASES_DIR, options.caseId)
  const manifest = JSON.parse(await readFile(path.join(caseDir, "manifest.json"), "utf8")) as {
    id: string
    files: Array<{ path: string }>
  }
  const sandbox = await mkdtemp(path.join(tmpdir(), `opencode-eval-team-${options.caseId}-`))
  const startedAt = new Date().toISOString()
  try {
    for (const file of manifest.files) {
      const destination = path.join(sandbox, file.path)
      await mkdir(path.dirname(destination), { recursive: true })
      await cp(path.join(caseDir, file.path), destination)
    }
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: { mode: "team" } }],
    }
    if (options.model) config.model = options.model
    await writeFile(path.join(sandbox, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")

    console.log("eval/team-run.ts — командная ячейка стенда")
    console.log(`  бинарь:  ${bin}`)
    console.log(`  плагин:  ${pathToFileURL(ROOT).href} (mode: team)`)
    console.log(`  кейс:    ${options.caseId}`)
    if (options.model) console.log(`  модель:  ${options.model}`)
    console.log(`  песочница: ${sandbox}`)

    const args = ["run", "--standalone", "--agent", "build", "--format", "json", "--auto", "--archived"]
    if (options.model) args.push("--model", options.model)
    args.push(leadPrompt(options.caseId))
    const result = await runCli(bin, args, sandbox)
    const parsed = parseEvents(result.stdout)
    const reportPath = path.join(sandbox, REPORT_PATH)
    const report = await readFile(reportPath, "utf8").catch(() => null)
    const evaluated =
      parsed.sessionID === null
        ? undefined
        : evaluateTeamRun(
            parsed.sessionID,
            {
              exitCode: result.exitCode,
              timedOut: result.timedOut,
              errors: parsed.errors,
              text: parsed.text,
              report,
            },
            DB_PATH,
            options.limitUsd,
          )
    if (evaluated === undefined) {
      console.error("eval-team: FAIL (no session id in the json stream)")
      if (result.stdout.trim()) console.error(`--- stdout (tail) ---\n${tail(result.stdout)}`)
      if (result.stderr.trim()) console.error(`--- stderr (tail) ---\n${tail(result.stderr)}`)
      return 1
    }
    const checked = evaluated
    const cell = cellOf(options.caseId, checked)
    const stamp = startedAt.replace(/[-:]/g, "").replace(/\..*$/, "").replace("T", "-")
    const runDir = path.join(RESULTS_DIR, `${stamp}-team-${options.caseId}${options.tag ? `-${options.tag}` : ""}`)
    await mkdir(runDir, { recursive: true })
    const runFile = path.join(runDir, "run.json")
    const record = {
      v: 1,
      kind: "team-cell",
      case: options.caseId,
      model: options.model,
      startedAt,
      durationMs: result.durationMs,
      sessionID: checked.sessionID,
      ok: checked.ok,
      problems: checked.problems,
      checks: checked.checks,
      costUsd: checked.costUsd,
      tokens: checked.tokens,
      ledger: checked.ledgerSummary,
      team: checked.metrics,
      cell,
      sandbox,
    }
    await writeFile(runFile, `${JSON.stringify(record, null, 2)}\n`, "utf8")
    if (result.stdout.trim()) await writeFile(path.join(runDir, "stdout.ndjson"), result.stdout, "utf8")
    console.log(
      `  session=${checked.sessionID} duration=${Math.round(result.durationMs / 1000)}s cost=$${checked.costUsd.toFixed(4)}`,
    )
    console.log(`  checks: ${JSON.stringify(checked.checks)}`)
    console.log(`  ledger: ${checked.ledgerSummary || "—"}`)
    console.log(`  team:   ${JSON.stringify(checked.metrics)}`)
    console.log(`  результат: ${runFile}`)
    if (!checked.ok) {
      console.error(`eval-team: FAIL (${checked.problems.join("; ")})`)
      if (result.stdout.trim()) console.error(`--- stdout (tail) ---\n${tail(result.stdout)}`)
      return 1
    }
    console.log("eval-team: cell OK")

    if (options.baseline !== undefined) {
      const baselinePath = path.resolve(options.baseline)
      if (!existsSync(baselinePath)) {
        const baseline: BaselineFile = {
          v: 1,
          generatedAt: new Date().toISOString(),
          case: options.caseId,
          ...(options.model === undefined ? {} : { model: options.model }),
          cell,
        }
        await mkdir(path.dirname(baselinePath), { recursive: true })
        await writeFile(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`, "utf8")
        console.log(`eval-team: baseline снят: ${baselinePath}`)
        return 0
      }
      const baseline = JSON.parse(await readFile(baselinePath, "utf8")) as BaselineFile
      const failures = gateFailures(aggregateRuns([cell as GateRun]), aggregateRuns([baseline.cell]), {})
      if (failures.length > 0) {
        console.error(`eval-team: gate FAIL против ${baselinePath}:`)
        for (const line of failures) console.error(`  - ${line}`)
        return 1
      }
      console.log(`eval-team: gate PASS против ${baselinePath}`)
    }
    return 0
  } catch (error) {
    console.error(`eval-team: FAIL (${(error as Error).message})`)
    return 1
  } finally {
    if (options.keep) console.log(`eval-team: kept ${sandbox}`)
    else await rm(sandbox, { recursive: true, force: true }).catch(() => undefined)
  }
}

if (import.meta.main) process.exit(await main())
