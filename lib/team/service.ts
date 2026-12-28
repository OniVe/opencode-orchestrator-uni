/**
 * team/service — the Team runtime over the ledger and the OpenCode V2 host.
 *
 * Identity is the live session tree: a Team is its root Session plus every
 * descendant (the caller's root is resolved through the shared `SessionIndex`
 * with a bounded `session.get` fallback). The service owns:
 * - mode selection (`team_mode`, lead-only) and the `TEAM_DISABLED` gate;
 * - the task board commands (`team_task_*`) with compare-and-set revisions,
 *   DAG validation, leases and the evidence gate;
 * - the peer inbox (`send_message`, `list_agents`, `wait_agent`,
 *   `interrupt_agent`) with request-id idempotency and ancestor-only interrupt;
 * - lease heartbeats from step events and release on a terminal session state
 *   with a liveness check;
 * - cleanup of its single event subscription.
 *
 * Every host/storage call is bounded; failures are typed `TeamError`s.
 */
import type { Plugin } from "@opencode/plugin"
import { boundedWait, isTimeoutError } from "../bounded"
import type { PluginMode } from "../plugin-mode"
import type { SessionIndex } from "../tools"
import { asRecord, errorMessage } from "../util"
import {
  applyEvent,
  applyTaskAction,
  createTaskSnapshot,
  deriveTeamTelemetry,
  EVIDENCE_REPORT,
  EVIDENCE_SNAPSHOT,
  inboxFor,
  isBookkeepingTask,
  isLeaseExpired,
  MAX_DESCRIPTION,
  MAX_SUBJECT,
  planMessage,
  projectTaskView,
  type TeamLimits,
  type TeamTelemetry,
  taskEvent,
  taskReady,
  transitionMessage,
} from "./board"
import { TeamLedger } from "./ledger"
import { DEFAULT_TEAM_CONFIG, type TeamConfig } from "./options"
import {
  TEAM_METADATA_KEY,
  TEAM_TASK_STATUSES,
  type TeamCaller,
  TeamError,
  type TeamEvent,
  type TeamMember,
  type TeamMessageSnapshot,
  type TeamState,
  type TeamTaskSnapshot,
  type TeamTaskStatus,
  type TeamTaskView,
} from "./types"

/** Events that prove a session is alive and extends the leases it owns. */
export const TEAM_ACTIVITY_EVENTS: ReadonlySet<string> = new Set([
  "session.step.started",
  "session.step.ended",
  "session.step.failed",
  "session.execution.started",
])

/**
 * Events that start or restart a session's active working state on the Team board.
 * Activity-only members of this set (`session.step.streamed`) never touch the
 * ledger; lease heartbeats remain governed by `TEAM_ACTIVITY_EVENTS`.
 */
export const TEAM_WORKING_EVENTS: ReadonlySet<string> = new Set([
  "session.execution.started",
  "session.step.started",
  "session.step.streamed",
])

/** Events that clear a session's active working flag. */
export const TEAM_WORKING_CLEAR_EVENTS: ReadonlySet<string> = new Set([
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
  "session.idle",
  "session.deleted",
])

/** Events after which the liveness check decides whether owned tasks are released. */
export const TEAM_TERMINAL_EVENTS: ReadonlySet<string> = new Set([
  "session.execution.failed",
  "session.execution.interrupted",
  "session.deleted",
])

const MAX_MEMBERS = 128
const MAX_ACTIVE_SESSIONS = 512
const MAX_TREE_DEPTH = 32
const WAIT_POLL_MS = 150
const DEFAULT_ORPHAN_QUEUED_TTL_MS = 30_000

function clampText(value: string, max: number): string {
  return value.length <= max ? value : value.slice(0, max)
}

export interface TeamModeReport {
  readonly root: string
  readonly enabled: boolean
  readonly selection: boolean | null
  readonly defaultEnabled: boolean
}

export interface TeamTaskListReport {
  readonly tasks: readonly TeamTaskView[]
  readonly total: number
  readonly nextCursor?: number
}

export interface TeamSendReport {
  readonly message: TeamMessageSnapshot
  readonly deduplicated: boolean
  readonly delivered: boolean
  /** `true` when the message snapshot was evicted from retention before finalization/dedup. */
  readonly evicted?: true
}

export interface TeamAgentsReport {
  readonly teamRoot: string
  readonly members: ReadonlyArray<TeamMember & { readonly current: boolean }>
}

export interface TeamWaitReport {
  readonly timedOut: boolean
  readonly messages: readonly TeamMessageSnapshot[]
}

export interface TeamInterruptReport {
  readonly sessionID: string
  readonly name: string
}

export interface TeamStatsReport {
  readonly root: string
  readonly enabled: boolean
  readonly tasks: Readonly<Record<string, number>>
  readonly telemetry: TeamTelemetry
}

/** One consistent read of the Team board: caller tree, ledger state and derived views. */
export interface TeamBoardSnapshot {
  readonly root: string
  readonly enabled: boolean
  readonly tasks: readonly TeamTaskView[]
  readonly total: number
  readonly counts: Readonly<Record<string, number>>
  readonly telemetry: TeamTelemetry
  readonly members: ReadonlyArray<
    TeamMember & { readonly current: boolean; readonly active: boolean; readonly lastActiveAt: number }
  >
}

export interface TeamServiceOptions {
  readonly sessionIndex: SessionIndex
  readonly config?: Partial<TeamConfig>
  readonly requireEvidence?: boolean
  readonly warn?: (message: string) => void
  readonly now?: () => number
  /** Bound for one storage/session call, ms. Default 1000. */
  readonly timeoutMs?: number
  readonly writerId?: string
  /** Bounded wait for a foreign writer's claim window before TEAM_FENCED (test seam; default 500). */
  readonly fenceWaitMs?: number
  /** Delivery timeout override, ms (test seam; default max(timeoutMs, 5000)). */
  readonly deliveryTimeoutMs?: number
  readonly storage?: Plugin.Context["storage"]
  /** Audit-profile evidence validator; defaults to the snapshot/report/test/diff rule. */
  readonly evidenceCheck?: (caller: TeamCaller, evidence: readonly string[]) => string | undefined
  /** `wait_agent` poll interval, ms (test seam). */
  readonly pollMs?: number
  /** Queued messages older than this without finalization are auto-failed as orphans, ms (test seam; default 30000). */
  readonly orphanQueuedTtlMs?: number
  /** Called once when a session's active working membership toggles. */
  readonly onActivityChange?: (sessionID: string) => void
  /** Disable the event subscription (tests drive `handleEvent` directly). */
  readonly events?: boolean
  /** Effective plugin mode of a session; `light` disables every Team operation/event. */
  readonly modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>
  /** Dynamic evidence policy per root; explicit options.team.requireEvidence wins in index.ts. */
  readonly requireEvidenceFor?: (rootID: string) => boolean | Promise<boolean>
}

export interface TeamService {
  readonly available: boolean
  readonly config: TeamConfig
  readonly ledger?: TeamLedger
  mode(sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamModeReport>
  createTask(sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskView>
  getTask(sessionID: string, taskId: unknown, signal?: AbortSignal): Promise<TeamTaskView>
  listTasks(sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskListReport>
  updateTask(sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskView>
  sendMessage(sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamSendReport>
  listAgents(sessionID: string, signal?: AbortSignal): Promise<TeamAgentsReport>
  waitAgent(sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamWaitReport>
  interruptAgent(sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamInterruptReport>
  teamStats(sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamStatsReport>
  /** Consistent read-only board snapshot for the Desktop `getTeam` RPC. */
  boardSnapshot(sessionID: string, limit: number, signal?: AbortSignal): Promise<TeamBoardSnapshot>
  /** Feed one host event (used by the live subscription and tests). */
  handleEvent(event: unknown): Promise<void>
  cleanup(): Promise<void>
}

function invalid(message: string): TeamError {
  return new TeamError("TEAM_INVALID_ARGUMENT", message)
}

function inputRecord(args: unknown): Record<string, unknown> {
  if (args === undefined) return {}
  const record = asRecord(args)
  if (record === undefined) throw invalid("input must be an object")
  return record
}

function optionalInteger(value: unknown, field: string, min: number, max: number): number | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) {
    throw invalid(`"${field}" must be an integer in ${min}..${max}`)
  }
  return value
}

function optionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "boolean") throw invalid(`"${field}" must be a boolean`)
  return value
}

/** Default audit-profile evidence rule: cite a snapshot, a validated report, a test or a diff. */
export function defaultEvidenceCheck(_caller: TeamCaller, evidence: readonly string[]): string | undefined {
  const strong = evidence.some(
    (ref) => EVIDENCE_SNAPSHOT.test(ref) || EVIDENCE_REPORT.test(ref) || /^test:\S+/.test(ref) || /^diff:\S+/.test(ref),
  )
  if (strong) return undefined
  return (
    'evidence must cite a state snapshot ("snapshot:<sha256>"), a validated report ("report:<schema>/v1"), ' +
    'a test ("test:<name>") or a diff ("diff:<ref>")'
  )
}

/** A task returned to the pool on release/terminal cleanup (owner and lease cleared). */
export function releasedTask(task: TeamTaskSnapshot, now: number): TeamTaskSnapshot {
  const { ownerId: _ownerId, ownerName: _ownerName, leaseUntil: _leaseUntil, ...rest } = task
  return { ...rest, status: "pending", evidence: [], revision: task.revision + 1, updatedAt: now }
}

function isNotFound(error: unknown): boolean {
  const record = asRecord(error)
  if (record !== undefined) {
    for (const field of ["_tag", "name", "code"] as const) {
      const value = record[field]
      if (
        value === "Session.NotFoundError" ||
        value === "SessionNotFoundError" ||
        value === "NotFoundError" ||
        value === "ENOENT"
      ) {
        return true
      }
    }
  }
  const message = errorMessage(error).toLowerCase()
  return message.includes("not found") || message.includes("no such session")
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(new TeamError("TEAM_ABORTED", "wait aborted"))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    ;(timer as { unref?: () => void }).unref?.()
    const onAbort = () => {
      clearTimeout(timer)
      reject(new TeamError("TEAM_ABORTED", "wait aborted"))
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

/**
 * Create the Team service for one plugin instance. Never throws: a host
 * without plugin storage gets a typed-unavailable service whose operations
 * answer TEAM_UNAVAILABLE instead of failing setup.
 */
export async function createTeamService(ctx: Plugin.Context, options: TeamServiceOptions): Promise<TeamService> {
  const warn = options.warn ?? (() => {})
  const config: TeamConfig = {
    ...DEFAULT_TEAM_CONFIG,
    ...(options.config ?? {}),
    requireEvidence: options.requireEvidence ?? options.config?.requireEvidence ?? DEFAULT_TEAM_CONFIG.requireEvidence,
  }
  const limits: TeamLimits = {
    maxTasks: config.maxTasks,
    leaseMs: config.leaseMs,
    maxMessageBytes: config.maxMessageBytes,
    maxPendingMessagesPerMember: config.maxPendingMessagesPerMember,
    maxMessagesKept: config.maxMessagesKept,
    requireEvidence: config.requireEvidence,
  }
  const rawModeOf = options.modeOf
  const modeOf = async (sessionID: string): Promise<PluginMode> => {
    if (rawModeOf === undefined) return "team"
    try {
      return await rawModeOf(sessionID)
    } catch {
      // Fail-open: a mode lookup failure must not turn Team off for a team/full root.
      return "team"
    }
  }
  const requireTeamMode = async (rootId: string): Promise<void> => {
    if ((await modeOf(rootId)) === "light") {
      throw new TeamError(
        "TEAM_MODE_UNAVAILABLE",
        "Team is unavailable in light mode for this session; switch this session to team or full first",
      )
    }
  }
  const teamModeAllowed = async (sessionID: string): Promise<boolean> => (await modeOf(sessionID)) !== "light"
  const limitsFor = async (rootId: string): Promise<TeamLimits> => {
    if (options.requireEvidenceFor === undefined) return limits
    return { ...limits, requireEvidence: await options.requireEvidenceFor(rootId) }
  }
  const now = options.now ?? Date.now
  const timeoutMs = options.timeoutMs ?? 1000
  const pollMs = options.pollMs ?? WAIT_POLL_MS
  const orphanQueuedTtlMs = options.orphanQueuedTtlMs ?? DEFAULT_ORPHAN_QUEUED_TTL_MS
  /**
   * Live member activity (sessionID -> { active, lastActiveAt }), bounded so a
   * missed terminal event cannot grow memory forever. Activity changes only
   * notify `onActivityChange`; they never transact the ledger.
   */
  const activeSessions = new Map<string, { active: boolean; lastActiveAt: number }>()
  /** Bounded per-session `session.execution.started.created` memory for reorder guards. */
  const lastStartedCreated = new Map<string, number>()
  const rememberStartedCreated = (sessionID: string, created: number | undefined): void => {
    if (created === undefined) {
      lastStartedCreated.delete(sessionID)
      return
    }
    const previous = lastStartedCreated.get(sessionID)
    if (previous === undefined && lastStartedCreated.size >= MAX_ACTIVE_SESSIONS) {
      const oldest = lastStartedCreated.keys().next().value
      if (oldest !== undefined) lastStartedCreated.delete(oldest)
    }
    lastStartedCreated.delete(sessionID)
    // Keep the watermark monotonic: a delayed older started must not lower it.
    lastStartedCreated.set(sessionID, previous !== undefined && previous > created ? previous : created)
  }
  let lastActivityStamp: number | undefined
  const notifyActivity = (sessionID: string): void => {
    try {
      options.onActivityChange?.(sessionID)
    } catch {
      // An observer failure never breaks event handling.
    }
  }
  /** Monotonic start timestamp: a restart always moves its member ahead in the queue. */
  const nextActivityStamp = (): number => {
    const candidate = now()
    const stamp = lastActivityStamp === undefined ? candidate : Math.max(candidate, lastActivityStamp + 1)
    lastActivityStamp = stamp
    return stamp
  }
  const evictOldestSession = (): void => {
    let oldestID: string | undefined
    let oldestAt = Number.POSITIVE_INFINITY
    for (const [id, entry] of activeSessions) {
      if (entry.lastActiveAt < oldestAt) {
        oldestAt = entry.lastActiveAt
        oldestID = id
      }
    }
    if (oldestID === undefined) return
    activeSessions.delete(oldestID)
    notifyActivity(oldestID)
  }
  const markActive = (sessionID: string, restart: boolean): void => {
    const existing = activeSessions.get(sessionID)
    // A repeated step of an already active member is not a queue change.
    if (!restart && existing?.active === true) return
    if (existing === undefined && activeSessions.size >= MAX_ACTIVE_SESSIONS) evictOldestSession()
    const lastActiveAt = nextActivityStamp()
    activeSessions.delete(sessionID)
    activeSessions.set(sessionID, { active: true, lastActiveAt })
    notifyActivity(sessionID)
  }
  const clearActive = (sessionID: string): void => {
    const existing = activeSessions.get(sessionID)
    if (existing === undefined || existing.active !== true) return
    activeSessions.set(sessionID, { active: false, lastActiveAt: existing.lastActiveAt })
    notifyActivity(sessionID)
  }
  const storage = options.storage ?? (ctx as { storage?: Plugin.Context["storage"] }).storage
  const usableStorage = storage !== undefined && typeof storage.get === "function" && typeof storage.set === "function"
  if (!usableStorage) {
    warn("team: ctx.storage is unavailable; Team tools answer TEAM_UNAVAILABLE")
    const unavailable = (): never => {
      throw new TeamError("TEAM_UNAVAILABLE", "Team storage is unavailable in this host build")
    }
    return {
      available: false,
      config,
      mode: async () => unavailable(),
      createTask: async () => unavailable(),
      getTask: async () => unavailable(),
      listTasks: async () => unavailable(),
      updateTask: async () => unavailable(),
      sendMessage: async () => unavailable(),
      listAgents: async () => unavailable(),
      waitAgent: async () => unavailable(),
      interruptAgent: async () => unavailable(),
      teamStats: async () => unavailable(),
      boardSnapshot: async () => unavailable(),
      handleEvent: async () => {},
      cleanup: async () => {},
    }
  }
  const ledger = new TeamLedger(
    storage,
    {
      timeoutMs,
      now,
      ...(options.writerId === undefined ? {} : { writerId: options.writerId }),
      writerTtlMs: config.writerTtlMs,
      ...(options.fenceWaitMs === undefined ? {} : { fenceWaitMs: options.fenceWaitMs }),
      maxLogEvents: config.maxLogEvents,
      maxMessagesKept: config.maxMessagesKept,
    },
    limits,
  )
  const index = options.sessionIndex
  const evidenceCheck = options.evidenceCheck ?? defaultEvidenceCheck
  const session = (ctx as { session?: Record<string, unknown> }).session
  const sessionGet =
    session !== undefined && typeof session.get === "function"
      ? (session.get as (input: { sessionID: string }) => Promise<unknown>).bind(session)
      : undefined
  const sessionUpdate =
    session !== undefined && typeof session.update === "function"
      ? (session.update as (input: { sessionID: string; metadata: Record<string, unknown> }) => Promise<unknown>).bind(
          session,
        )
      : undefined

  /**
   * Publish the root's telemetry block to the root session metadata
   * (`orchestrator.uni.team`), merging with existing metadata like the
   * protocol guard. Bounded and fail-open: a missing/failing session API never
   * breaks a Team mutation; the ledger remains the source of truth.
   */
  const publishTelemetry = async (rootId: string, state: TeamState): Promise<void> => {
    if (sessionGet === undefined || sessionUpdate === undefined) return
    try {
      const info = await boundedWait(Promise.resolve(sessionGet({ sessionID: rootId })), timeoutMs, "team metadata get")
      const existing = asRecord(asRecord(info)?.metadata) ?? {}
      const telemetry = deriveTeamTelemetry(state)
      const value = {
        v: 1,
        claimCollisions: telemetry.claimCollisions,
        staleLeaseReclaims: telemetry.staleLeaseReclaims,
        wakes: telemetry.wakes,
        duplicateWakes: telemetry.duplicateWakes,
        duplicateWakeRate: telemetry.duplicateWakeRate,
      }
      await boundedWait(
        Promise.resolve(sessionUpdate({ sessionID: rootId, metadata: { ...existing, [TEAM_METADATA_KEY]: value } })),
        timeoutMs,
        "team metadata update",
      )
    } catch {
      // Fail-open: metadata is a telemetry mirror; the ledger stays authoritative.
    }
  }

  /** Bounded `session.get`; `undefined` when the host has no API or the call fails. */
  const sessionInfo = async (sessionID: string): Promise<Record<string, unknown> | undefined> => {
    if (sessionGet === undefined) return undefined
    try {
      const info = await boundedWait(Promise.resolve(sessionGet({ sessionID })), timeoutMs, "team session.get")
      return asRecord(info)
    } catch {
      return undefined
    }
  }

  /** Trimmed session title for display; whitespace-only or missing is absent. */
  const sessionTitle = (info: Record<string, unknown> | undefined): string | undefined => {
    if (typeof info?.title !== "string") return undefined
    const title = info.title.trim()
    return title === "" ? undefined : title
  }

  /** Liveness of one session: dead only when the store says so; timeouts stay unknown (alive). */
  const liveness = async (sessionID: string): Promise<"alive" | "dead" | "unknown"> => {
    if (sessionGet === undefined) return "unknown"
    try {
      const info = await boundedWait(Promise.resolve(sessionGet({ sessionID })), timeoutMs, "team session.get")
      if (info === undefined || info === null) return "dead"
      return "alive"
    } catch (error) {
      if (isTimeoutError(error)) return "unknown"
      return isNotFound(error) ? "dead" : "unknown"
    }
  }

  /** Root of the caller's session tree: index chain first, bounded `session.get` fallback. */
  const rootOf = async (sessionID: string): Promise<string> => {
    let current = index.rootOf(sessionID)
    const seen = new Set<string>()
    for (let depth = 0; depth < MAX_TREE_DEPTH; depth += 1) {
      if (seen.has(current)) break
      seen.add(current)
      const info = await sessionInfo(current)
      const parent = typeof info?.parentID === "string" && info.parentID !== "" ? info.parentID : undefined
      if (parent === undefined) break
      current = index.rootOf(parent)
    }
    return current
  }

  /** Positive root confirmation for root-only decisions: resolves and has no non-empty parent. */
  const hasNoParent = (info: Record<string, unknown>): boolean =>
    !(typeof info.parentID === "string" && info.parentID !== "")
  const isConfirmedRoot = async (sessionID: string): Promise<boolean> => {
    const info = await sessionInfo(sessionID)
    return info !== undefined && hasNoParent(info)
  }

  /** Members of the tree rooted at `rootId`: the lead plus indexed descendants, named stably. */
  const listMembers = async (rootId: string): Promise<TeamMember[]> => {
    const rootInfo = await sessionInfo(rootId)
    const rootAgent = typeof rootInfo?.agent === "string" && rootInfo.agent !== "" ? rootInfo.agent : undefined
    const rootTitle = sessionTitle(rootInfo)
    const lead: TeamMember = {
      name: "lead",
      sessionID: rootId,
      role: "lead",
      ...(rootAgent === undefined ? {} : { agent: rootAgent }),
      ...(rootTitle === undefined ? {} : { title: rootTitle }),
    }
    const descendantIDs = index
      .descendantsOf(rootId)
      .filter((id) => id !== rootId)
      .slice(0, MAX_MEMBERS)
    const infos = await Promise.all(descendantIDs.map(async (id) => ({ id, info: await sessionInfo(id) })))
    const bases = infos.map(({ id, info }) => {
      const agent = typeof info?.agent === "string" && info.agent !== "" ? info.agent : "member"
      return {
        id,
        parentID: typeof info?.parentID === "string" ? info.parentID : undefined,
        base: agent,
        title: sessionTitle(info),
      }
    })
    const counts = new Map<string, number>()
    for (const entry of bases) counts.set(entry.base, (counts.get(entry.base) ?? 0) + 1)
    const used = new Set<string>(["lead"])
    const members: TeamMember[] = [lead]
    for (const entry of bases) {
      let name = (counts.get(entry.base) ?? 0) === 1 ? entry.base : `${entry.base}-${entry.id.slice(-4)}`
      if (used.has(name)) name = `${entry.base}-${entry.id.slice(-8)}`
      while (used.has(name)) name = `${name}-x`
      used.add(name)
      members.push({
        name,
        sessionID: entry.id,
        role: "member",
        agent: entry.base,
        ...(entry.parentID === undefined ? {} : { parentID: entry.parentID }),
        ...(entry.title === undefined ? {} : { title: entry.title }),
      })
    }
    return members
  }

  const findMember = (members: readonly TeamMember[], query: string): TeamMember | undefined => {
    const lead = members.find((member) => member.role === "lead")
    if (query === "lead") return lead
    const lower = query.toLowerCase()
    return (
      members.find((member) => member.sessionID === query) ??
      members.find((member) => member.name.toLowerCase() === lower)
    )
  }

  const callerOf = async (
    sessionID: string,
  ): Promise<{ rootId: string; caller: TeamCaller; members: TeamMember[] }> => {
    const rootId = await rootOf(sessionID)
    const members = await listMembers(rootId)
    const member = members.find((candidate) => candidate.sessionID === sessionID)
    if (member !== undefined) {
      return { rootId, caller: { id: member.sessionID, name: member.name, isLead: member.role === "lead" }, members }
    }
    const info = await sessionInfo(sessionID)
    const agent = typeof info?.agent === "string" && info.agent !== "" ? info.agent : undefined
    const isLead = sessionID === rootId
    const name = isLead ? "lead" : (agent ?? `member-${sessionID.slice(-4)}`)
    return { rootId, caller: { id: sessionID, name, isLead }, members }
  }

  const isEnabled = (state: TeamState): boolean => state.enabled ?? config.defaultEnabled
  const requireEnabled = (state: TeamState): void => {
    if (!isEnabled(state)) {
      throw new TeamError(
        "TEAM_DISABLED",
        "Agent Teams is disabled for this team root; call team_mode({ enabled: true }) from the root session first",
      )
    }
  }

  const modeReport = (rootId: string, state: TeamState): TeamModeReport => ({
    root: rootId,
    enabled: isEnabled(state),
    selection: state.enabled ?? null,
    defaultEnabled: config.defaultEnabled,
  })

  const mode = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamModeReport> => {
    const record = inputRecord(args)
    const enabled = optionalBoolean(record.enabled, "enabled")
    const { rootId, caller } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    if (enabled === undefined) {
      const state = await ledger.read(rootId, signal)
      return modeReport(rootId, state)
    }
    if (!caller.isLead) {
      throw new TeamError("TEAM_FORBIDDEN", "only the team lead session (the root) can change Team mode")
    }
    let committed: TeamState | undefined
    const report = await ledger.transact(
      rootId,
      (tx) => {
        tx.append({ kind: "mode", enabled })
        committed = applyEvent(tx.state, { kind: "mode", enabled }, config.maxMessagesKept)
        return modeReport(rootId, committed)
      },
      signal,
    )
    if (committed !== undefined) await publishTelemetry(rootId, committed)
    return report
  }

  const createTask = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskView> => {
    const record = inputRecord(args)
    const { rootId } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    const rootLimits = await limitsFor(rootId)
    let committed: TeamState | undefined
    const view = await ledger.transact(
      rootId,
      (tx) => {
        requireEnabled(tx.state)
        const snapshot = createTaskSnapshot(
          tx.state,
          {
            subject: record.subject,
            description: record.description,
            blockedBy: record.blocked_by,
            writeScopes: record.write_scopes,
            evidenceRequired: record.evidence_required,
          },
          tx.now,
          rootLimits,
        )
        const event = taskEvent(snapshot)
        tx.append(event)
        committed = applyEvent(tx.state, event, config.maxMessagesKept)
        return projectTaskView(committed, snapshot, tx.now)
      },
      signal,
    )
    if (committed !== undefined) await publishTelemetry(rootId, committed)
    return view
  }

  const getTask = async (sessionID: string, taskId: unknown, signal?: AbortSignal): Promise<TeamTaskView> => {
    if (typeof taskId !== "string" || taskId.trim() === "") throw invalid('"task_id" must be a non-empty string')
    const id = taskId.trim()
    const { rootId } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    const state = await ledger.read(rootId, signal)
    requireEnabled(state)
    const task = state.tasks.find((candidate) => candidate.id === id)
    if (task === undefined || isBookkeepingTask(task)) {
      throw new TeamError("TEAM_TASK_NOT_FOUND", `team task "${id}" not found`, { taskId: id })
    }
    return projectTaskView(state, task, now())
  }

  const listTasks = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskListReport> => {
    const record = inputRecord(args)
    const status = record.status
    if (
      status !== undefined &&
      (typeof status !== "string" || !(TEAM_TASK_STATUSES as readonly string[]).includes(status))
    ) {
      throw invalid(`"status" must be one of: ${TEAM_TASK_STATUSES.join(", ")}`)
    }
    const unowned = optionalBoolean(record.unowned, "unowned")
    const ready = optionalBoolean(record.ready, "ready")
    const cursor = optionalInteger(record.cursor, "cursor", 0, Number.MAX_SAFE_INTEGER) ?? 0
    const limit = optionalInteger(record.limit, "limit", 1, 100) ?? 50
    if (record.owner !== undefined && record.owner !== null && typeof record.owner !== "string") {
      throw invalid('"owner" must be a string')
    }
    if (record.owner !== undefined && record.owner !== null && record.owner !== "" && unowned !== undefined) {
      throw invalid('"owner" and "unowned" filters cannot be combined')
    }
    const { rootId, members } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    let ownerId: string | undefined
    if (typeof record.owner === "string" && record.owner !== "") {
      const target = findMember(members, record.owner)
      if (target === undefined) throw new TeamError("TEAM_NOT_FOUND", `team member "${record.owner}" was not found`)
      ownerId = target.sessionID
    }
    const state = await ledger.read(rootId, signal)
    requireEnabled(state)
    const at = now()
    const filtered = state.tasks.filter((task) => {
      if (isBookkeepingTask(task)) return false
      if (status !== undefined) {
        if (task.status !== status) return false
      } else if (task.status === "deleted") return false
      if (ownerId !== undefined && task.ownerId !== ownerId) return false
      if (unowned !== undefined && (task.ownerId === undefined) !== unowned) return false
      if (ready !== undefined && taskReady(state, task) !== ready) return false
      return true
    })
    const page = filtered.slice(cursor, cursor + limit)
    const nextCursor = cursor + limit < filtered.length ? cursor + limit : undefined
    return {
      tasks: page.map((task) => projectTaskView(state, task, at)),
      total: filtered.length,
      ...(nextCursor === undefined ? {} : { nextCursor }),
    }
  }

  const updateTask = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskView> => {
    const record = inputRecord(args)
    const { rootId, caller, members } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    const rootLimits = await limitsFor(rootId)
    let reassignTo: { id: string; name: string } | null | undefined
    if (record.action === "reassign") {
      if (record.owner === undefined || record.owner === null || record.owner === "") {
        reassignTo = null
      } else {
        if (typeof record.owner !== "string") throw invalid('"owner" must be a team member name')
        const target = findMember(members, record.owner)
        if (target === undefined) throw new TeamError("TEAM_NOT_FOUND", `team member "${record.owner}" was not found`)
        reassignTo = { id: target.sessionID, name: target.name }
      }
    }
    const requestedTaskId = typeof record.task_id === "string" ? record.task_id.trim() : undefined
    let committed: TeamState | undefined
    try {
      const view = await ledger.transact(
        rootId,
        (tx) => {
          requireEnabled(tx.state)
          const before =
            requestedTaskId === undefined ? undefined : tx.state.tasks.find((task) => task.id === requestedTaskId)
          const snapshot = applyTaskAction(
            tx.state,
            caller,
            {
              taskId: record.task_id,
              expectedRevision: record.expected_revision,
              action: record.action,
              subject: record.subject,
              description: record.description,
              blockedBy: record.blocked_by,
              writeScopes: record.write_scopes,
              evidenceRequired: record.evidence_required,
              evidence: record.evidence,
              ...(reassignTo === undefined ? {} : { reassignTo }),
            },
            tx.now,
            rootLimits,
            (evidence) => evidenceCheck(caller, evidence),
          )
          const event = taskEvent(snapshot)
          tx.append(event)
          let next = applyEvent(tx.state, event, config.maxMessagesKept)
          // A claim that succeeded on an expired lease is a stale-lease reclaim:
          // record the durable counter next to the committed snapshot.
          if (
            record.action === "claim" &&
            before !== undefined &&
            before.status === "in_progress" &&
            isLeaseExpired(before, tx.now)
          ) {
            const metric: TeamEvent = { kind: "metric", name: "stale_lease_reclaim" }
            tx.append(metric)
            next = applyEvent(next, metric, config.maxMessagesKept)
          }
          committed = next
          return projectTaskView(next, snapshot, tx.now)
        },
        signal,
      )
      if (committed !== undefined) await publishTelemetry(rootId, committed)
      return view
    } catch (error) {
      // A claim rejected on another member's live lease is a coordination
      // collision: record the durable counter in its own serialized write
      // (the failed claim wrote nothing) and rethrow the typed error.
      if (
        error instanceof TeamError &&
        error.code === "TEAM_TASK_BLOCKED" &&
        error.details?.reason === "lease_active"
      ) {
        try {
          let after: TeamState | undefined
          await ledger.transact(rootId, (tx) => {
            const metric: TeamEvent = { kind: "metric", name: "claim_collision" }
            tx.append(metric)
            after = applyEvent(tx.state, metric, config.maxMessagesKept)
          })
          if (after !== undefined) await publishTelemetry(rootId, after)
        } catch {
          // best-effort counter; the collision error is still reported
        }
      }
      throw error
    }
  }

  /** Send the message text to one session via the host session API. */
  const deliverMessage = async (
    toId: string,
    text: string,
    fromName: string,
    messageID: string,
  ): Promise<{ ok: true } | { ok: false; error: string; uncertain?: boolean }> => {
    const api = (ctx as { session?: Record<string, unknown> }).session
    if (api === undefined) return { ok: false, error: "host session API is unavailable" }
    const body = `[Team message ${messageID} from ${fromName}]\n${text}\n\nReply with send_message({ to: "${fromName === "lead" ? "lead" : fromName}", ... }).`
    const deliveryMs = options.deliveryTimeoutMs ?? Math.max(timeoutMs, 5000)
    try {
      if (typeof api.synthetic === "function") {
        await boundedWait(
          Promise.resolve(
            (api.synthetic as (input: unknown) => Promise<unknown>).call(api, {
              sessionID: toId,
              text: body,
              description: `Team message from ${fromName}`,
              metadata: { source: "team-message", messageID },
              delivery: "steer",
            }),
          ),
          deliveryMs,
          "team delivery",
        )
        return { ok: true }
      }
      if (typeof api.prompt === "function") {
        await boundedWait(
          Promise.resolve(
            (api.prompt as (input: unknown) => Promise<unknown>).call(api, {
              sessionID: toId,
              text: body,
              delivery: "steer",
            }),
          ),
          deliveryMs,
          "team delivery",
        )
        return { ok: true }
      }
      return { ok: false, error: "host exposes neither session.synthetic nor session.prompt" }
    } catch (error) {
      if (isTimeoutError(error)) {
        return {
          ok: false,
          error: `delivery timed out after ${deliveryMs} ms; the message may have been delivered (at-most-once: retries do not resend)`,
          uncertain: true,
        }
      }
      return { ok: false, error: errorMessage(error) }
    }
  }

  /**
   * In-process promise chain per `${rootId}:${requestId}`: concurrent calls
   * with one request_id run sequentially, so a failed message is re-delivered
   * at most once and the next caller sees the finalized state. Different keys
   * do not block each other; a settled key is removed (errors do not stick).
   */
  const sendChains = new Map<string, Promise<void>>()
  const withSendChain = <T>(key: string, operation: () => Promise<T>): Promise<T> => {
    const previous = sendChains.get(key) ?? Promise.resolve()
    const run = previous.then(operation)
    const settled = run.then(
      () => undefined,
      () => undefined,
    )
    sendChains.set(key, settled)
    return run.finally(() => {
      if (sendChains.get(key) === settled) sendChains.delete(key)
    })
  }

  /**
   * In-process delivery memory: `${rootId}:${messageId}` is remembered once
   * `deliverMessage` succeeded and cleared after a successful finalization.
   * A retry after a finalization failure (`TEAM_UNCONFIRMED`, `TEAM_FENCED`,
   * storage error) only re-runs the ledger transition and never delivers the
   * same message again. Boundary: across a process restart the memory is
   * empty, so a message left `failed`/`queued` may be delivered again.
   */
  const deliveredMessageIds = new Set<string>()
  /** In-process memory of timed-out deliveries that may have landed; never re-sent. */
  const uncertainMessageIds = new Set<string>()
  const DELIVERED_MEMORY_MAX = 2048
  const deliveredKey = (rootId: string, messageId: string): string => `${rootId}:${messageId}`
  const rememberBounded = (memory: Set<string>, key: string): void => {
    if (memory.has(key)) return
    if (memory.size >= DELIVERED_MEMORY_MAX) {
      const oldest = memory.values().next().value
      if (oldest !== undefined) memory.delete(oldest)
    }
    memory.add(key)
  }
  const rememberDelivery = (rootId: string, messageId: string): void =>
    rememberBounded(deliveredMessageIds, deliveredKey(rootId, messageId))
  const rememberUncertain = (rootId: string, messageId: string): void =>
    rememberBounded(uncertainMessageIds, deliveredKey(rootId, messageId))

  /**
   * Auto-fail stale `queued` messages (an orphan left by a crash between the
   * queue commit and finalization): deterministic cleanup on the next send or
   * wait transaction, freeing the per-recipient pending slot for new sends.
   * A sender retry with the same `request_id` still heals the failed message.
   */
  const sweepOrphanQueued = (state: TeamState, at: number): { events: TeamEvent[]; state: TeamState } => {
    if (orphanQueuedTtlMs <= 0) return { events: [], state }
    let nextState = state
    const events: TeamEvent[] = []
    for (const message of state.messages) {
      if (message.state !== "queued" || at - message.updatedAt < orphanQueuedTtlMs) continue
      const next = transitionMessage(
        message,
        "failed",
        at,
        `orphan queued delivery was not finalized within ${orphanQueuedTtlMs} ms; auto-failed (retry the same request_id)`,
        false,
      )
      if (next !== message) {
        events.push({ kind: "message", message: next })
        nextState = applyEvent(nextState, { kind: "message", message: next }, config.maxMessagesKept)
      }
    }
    return { events, state: nextState }
  }

  const sendMessage = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamSendReport> => {
    const record = inputRecord(args)
    if (typeof record.to !== "string" || record.to.trim() === "")
      throw invalid('"to" must be a member name, "lead" or a session id')
    const toQuery = record.to.trim()
    const { rootId, caller, members } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    const recipient = findMember(members, toQuery)
    if (recipient === undefined) {
      throw new TeamError("TEAM_NOT_FOUND", `team member "${toQuery}" was not found`, { to: toQuery })
    }
    if (recipient.sessionID === caller.id) throw invalid("cannot send a message to yourself")
    const attempt = async (): Promise<TeamSendReport> => {
      const planned = await ledger.transact(
        rootId,
        (tx) => {
          requireEnabled(tx.state)
          const swept = sweepOrphanQueued(tx.state, tx.now)
          for (const event of swept.events) tx.append(event)
          const plan = planMessage(
            swept.state,
            {
              from: caller,
              to: { id: recipient.sessionID, name: recipient.name },
              text: record.text,
              requestId: record.request_id,
            },
            tx.now,
            limits,
          )
          if (plan.existing !== undefined) return { existing: plan.existing, retained: plan.retained === true }
          const snapshot = plan.snapshot as TeamMessageSnapshot
          tx.append({ kind: "message", message: snapshot })
          return { snapshot, retained: false }
        },
        signal,
      )
      if ("existing" in planned && planned.existing !== undefined) {
        const existing = planned.existing
        if (planned.retained === false) {
          // The message snapshot was evicted from retention; the persistent
          // request registry still answers without a new message or delivery.
          const delivered = existing.state === "accepted" || existing.state === "read"
          return { message: existing, deduplicated: true, delivered, evicted: true }
        }
        if (existing.state !== "failed" && existing.state !== "queued") {
          const delivered = existing.state === "accepted" || existing.state === "read"
          return { message: existing, deduplicated: true, delivered }
        }
        // failed: never reached the recipient; queued: an orphan left by a
        // crash or a failed finalization. A retry re-runs delivery at most
        // once in-process; a message already delivered in this process only
        // re-runs finalization (a finalization failure must not double-deliver).
        if (signal?.aborted === true) throw new TeamError("TEAM_ABORTED", "send_message aborted")
        const key = deliveredKey(rootId, existing.id)
        const maybeDelivered = existing.maybeDelivered === true || uncertainMessageIds.has(key)
        let retryDelivery: { ok: true } | { ok: false; error: string; uncertain?: boolean }
        if (maybeDelivered) {
          // At-most-once on an ambiguous timeout: never resend; finalization only
          // records the uncertain failed state.
          retryDelivery = {
            ok: false,
            error: existing.error ?? "delivery timed out; the message may have been delivered (not re-sent)",
            uncertain: true,
          }
        } else {
          // Check the writer fence before any delivery side effect: a fenced
          // retry must not call session.synthetic.
          await ledger.assertWritable(rootId, signal)
          const alreadyDelivered = deliveredMessageIds.has(key)
          retryDelivery = alreadyDelivered
            ? ({ ok: true } as const)
            : await deliverMessage(recipient.sessionID, existing.text, caller.name, existing.id)
        }
        if (retryDelivery.ok) rememberDelivery(rootId, existing.id)
        else if (retryDelivery.uncertain === true) rememberUncertain(rootId, existing.id)
        let retryState: TeamState | undefined
        let missing = false
        // Finalize without the caller signal: once delivery started, an abort
        // must never leave a delivered message failed/queued.
        const final = await ledger.transact(rootId, (tx) => {
          const current = tx.state.messages.find((message) => message.id === existing.id)
          if (current === undefined) {
            retryState = tx.state
            missing = true
            return existing
          }
          const next =
            current.state === "read" || current.state === "accepted"
              ? current
              : retryDelivery.ok
                ? transitionMessage(current, "accepted", tx.now)
                : transitionMessage(current, "failed", tx.now, retryDelivery.error, retryDelivery.uncertain === true)
          if (next !== current) tx.append({ kind: "message", message: next })
          retryState =
            next !== current
              ? applyEvent(tx.state, { kind: "message", message: next }, config.maxMessagesKept)
              : tx.state
          return next
        })
        if (retryState !== undefined) await publishTelemetry(rootId, retryState)
        const delivered = !missing && (retryDelivery.ok || final.state === "read" || final.state === "accepted")
        if (delivered) {
          deliveredMessageIds.delete(key)
          uncertainMessageIds.delete(key)
        }
        return { message: final, deduplicated: true, delivered, ...(missing ? { evicted: true as const } : {}) }
      }
      const snapshot = planned.snapshot as TeamMessageSnapshot
      // An abort before the queue commit rejects inside ledger.transact above
      // (nothing written). After a successful queue commit this call owns the
      // message: it delivers and finalizes even if the caller aborts meanwhile,
      // so no orphan queued message is left behind.
      const delivery = await deliverMessage(recipient.sessionID, snapshot.text, caller.name, snapshot.id)
      const key = deliveredKey(rootId, snapshot.id)
      if (delivery.ok) rememberDelivery(rootId, snapshot.id)
      else if (delivery.uncertain === true) rememberUncertain(rootId, snapshot.id)
      let finalState: TeamState | undefined
      let missing = false
      // Finalize without the caller signal: once delivery started, an abort
      // must never leave a delivered message queued.
      const final = await ledger.transact(rootId, (tx) => {
        const current = tx.state.messages.find((message) => message.id === snapshot.id)
        if (current === undefined) {
          finalState = tx.state
          missing = true
          return snapshot
        }
        const next =
          current.state === "read" || current.state === "accepted"
            ? current
            : delivery.ok
              ? transitionMessage(current, "accepted", tx.now)
              : transitionMessage(current, "failed", tx.now, delivery.error, delivery.uncertain === true)
        if (next !== current) tx.append({ kind: "message", message: next })
        finalState =
          next !== current ? applyEvent(tx.state, { kind: "message", message: next }, config.maxMessagesKept) : tx.state
        return next
      })
      if (finalState !== undefined) await publishTelemetry(rootId, finalState)
      const delivered = !missing && (delivery.ok || final.state === "read" || final.state === "accepted")
      if (delivered) {
        deliveredMessageIds.delete(key)
        uncertainMessageIds.delete(key)
      }
      return { message: final, deduplicated: false, delivered, ...(missing ? { evicted: true as const } : {}) }
    }
    const requestId = typeof record.request_id === "string" ? record.request_id : undefined
    if (requestId === undefined) return await attempt()
    return await withSendChain(`${rootId}:${requestId}`, attempt)
  }

  const listAgents = async (sessionID: string, _signal?: AbortSignal): Promise<TeamAgentsReport> => {
    const rootId = await rootOf(sessionID)
    await requireTeamMode(rootId)
    const members = await listMembers(rootId)
    return {
      teamRoot: rootId,
      members: members.map((member) => ({ ...member, current: member.sessionID === sessionID })),
    }
  }

  const waitAgent = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamWaitReport> => {
    const record = inputRecord(args)
    const requested = optionalInteger(record.timeout_ms, "timeout_ms", 0, Number.MAX_SAFE_INTEGER)
    const timeout = Math.min(requested ?? config.waitDefaultMs, config.waitMaxMs)
    const { rootId } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    const deadline = now() + timeout
    while (true) {
      if (signal?.aborted === true) throw new TeamError("TEAM_ABORTED", "wait_agent aborted")
      const state = await ledger.read(rootId, signal)
      requireEnabled(state)
      const atNow = now()
      if (
        orphanQueuedTtlMs > 0 &&
        state.messages.some((message) => message.state === "queued" && atNow - message.updatedAt >= orphanQueuedTtlMs)
      ) {
        let sweptState: TeamState | undefined
        await ledger.transact(
          rootId,
          (tx) => {
            const swept = sweepOrphanQueued(tx.state, tx.now)
            if (swept.events.length === 0) return
            for (const event of swept.events) tx.append(event)
            sweptState = swept.state
          },
          signal,
        )
        if (sweptState !== undefined) await publishTelemetry(rootId, sweptState)
        continue
      }
      const unread = inboxFor(state, sessionID, 50)
      if (unread.length > 0) {
        let readState: TeamState | undefined
        let changed = false
        const read = await ledger.transact(
          rootId,
          (tx) => {
            const results: TeamMessageSnapshot[] = []
            let nextState = tx.state
            for (const queued of unread) {
              const current = tx.state.messages.find((message) => message.id === queued.id)
              if (current === undefined) continue
              const next = transitionMessage(current, "read", tx.now)
              if (next !== current) {
                tx.append({ kind: "message", message: next })
                nextState = applyEvent(nextState, { kind: "message", message: next }, config.maxMessagesKept)
                results.push(next)
                changed = true
              }
            }
            readState = nextState
            return results
          },
          signal,
        )
        if (changed && readState !== undefined) await publishTelemetry(rootId, readState)
        if (read.length > 0) return { timedOut: false, messages: read }
      }
      const remaining = deadline - now()
      if (remaining <= 0) return { timedOut: true, messages: [] }
      await sleep(Math.min(pollMs, remaining), signal)
    }
  }

  /** `true` when `ancestorID` is a strict ancestor of `targetID` (index first, bounded parent walk). */
  const isAncestor = async (ancestorID: string, targetID: string): Promise<boolean> => {
    if (ancestorID === targetID) return false
    if (index.descendantsOf(ancestorID).includes(targetID)) return true
    let current = targetID
    const seen = new Set<string>()
    for (let depth = 0; depth < MAX_TREE_DEPTH; depth += 1) {
      if (seen.has(current)) return false
      seen.add(current)
      const info = await sessionInfo(current)
      const parent = typeof info?.parentID === "string" && info.parentID !== "" ? info.parentID : undefined
      if (parent === undefined) return false
      if (parent === ancestorID) return true
      current = parent
    }
    return false
  }

  const interruptAgent = async (
    sessionID: string,
    args: unknown,
    signal?: AbortSignal,
  ): Promise<TeamInterruptReport> => {
    const record = inputRecord(args)
    if (typeof record.agent !== "string" || record.agent.trim() === "")
      throw invalid('"agent" must be a member name or session id')
    const query = record.agent.trim()
    const rootId = await rootOf(sessionID)
    await requireTeamMode(rootId)
    const members = await listMembers(rootId)
    const target = findMember(members, query)
    if (target === undefined)
      throw new TeamError("TEAM_NOT_FOUND", `team member "${query}" was not found`, { agent: query })
    if (target.sessionID === sessionID) throw new TeamError("TEAM_FORBIDDEN", "an agent cannot interrupt itself")
    if (!(await isAncestor(sessionID, target.sessionID))) {
      throw new TeamError("TEAM_FORBIDDEN", `only an ancestor can interrupt "${target.name}"`, {
        target: target.sessionID,
      })
    }
    const interrupt = session !== undefined && typeof session.interrupt === "function" ? session.interrupt : undefined
    if (interrupt === undefined) throw new TeamError("TEAM_UNAVAILABLE", "this host exposes no session.interrupt API")
    try {
      await boundedWait(
        Promise.resolve(
          (interrupt as (input: unknown) => Promise<unknown>).call(session, { sessionID: target.sessionID }),
        ),
        Math.max(timeoutMs, 5000),
        "team interrupt",
        signal,
      )
    } catch (error) {
      if (error instanceof TeamError) throw error
      if (signal?.aborted === true) throw new TeamError("TEAM_ABORTED", "interrupt aborted")
      throw new TeamError("TEAM_UNAVAILABLE", `session.interrupt failed: ${errorMessage(error)}`)
    }
    return { sessionID: target.sessionID, name: target.name }
  }

  /**
   * Team telemetry of the caller's root: coordination counters, wakes and
   * duplicate wakes derived from the durable ledger, plus task counts. Read-only;
   * works even while Team mode is off (the ledger may still hold state).
   */
  const teamStats = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamStatsReport> => {
    inputRecord(args)
    const { rootId } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    const state = await ledger.read(rootId, signal)
    const tasks: Record<string, number> = { pending: 0, in_progress: 0, completed: 0, deleted: 0 }
    for (const task of state.tasks) {
      if (isBookkeepingTask(task)) continue
      tasks[task.status] = (tasks[task.status] ?? 0) + 1
    }
    return { root: rootId, enabled: isEnabled(state), tasks, telemetry: deriveTeamTelemetry(state) }
  }

  /**
   * Read-only board snapshot: one caller/member resolution and one ledger read,
   * so mode, tasks, counts, telemetry and members all derive from the same
   * state. When Team mode is off for the root, tasks and total stay empty while
   * counts, telemetry and members still reflect the snapshot.
   */
  const boardSnapshot = async (sessionID: string, limit: number, signal?: AbortSignal): Promise<TeamBoardSnapshot> => {
    const { rootId, members } = await callerOf(sessionID)
    await requireTeamMode(rootId)
    const state = await ledger.read(rootId, signal)
    const enabled = isEnabled(state)
    const counts: Record<string, number> = { pending: 0, in_progress: 0, completed: 0, deleted: 0 }
    const explicit = state.tasks.filter((task) => !isBookkeepingTask(task))
    for (const task of explicit) counts[task.status] = (counts[task.status] ?? 0) + 1
    const nonDeleted = explicit.filter((task) => task.status !== "deleted")
    const at = now()
    const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 0
    const tasks = enabled ? nonDeleted.slice(0, max).map((task) => projectTaskView(state, task, at)) : []
    return {
      root: rootId,
      enabled,
      tasks,
      total: enabled ? nonDeleted.length : 0,
      counts,
      telemetry: deriveTeamTelemetry(state),
      members: members
        .map((member, index) => {
          const state = activeSessions.get(member.sessionID)
          return {
            member: {
              ...member,
              current: member.sessionID === sessionID,
              active: state?.active === true,
              lastActiveAt: state?.lastActiveAt ?? 0,
            },
            index,
          }
        })
        .sort((left, right) => right.member.lastActiveAt - left.member.lastActiveAt || left.index - right.index)
        .map((entry) => entry.member),
    }
  }

  /** Renew leases of in-progress tasks owned by `sessionID` when less than half the lease remains. */
  const handleActivity = async (sessionID: string): Promise<void> => {
    const rootId = await rootOf(sessionID)
    if (!(await teamModeAllowed(rootId))) return
    const state = await ledger.read(rootId)
    if (!isEnabled(state)) return
    const at = now()
    const half = config.leaseMs / 2
    const expiring = state.tasks.filter(
      (task) =>
        task.status === "in_progress" &&
        task.ownerId === sessionID &&
        task.leaseUntil !== undefined &&
        // Only a still-live lease is renewed: a heartbeat never resurrects an
        // expired lease (that task stays reclaimable on CAS).
        task.leaseUntil > at &&
        task.leaseUntil - at < half,
    )
    if (expiring.length === 0) return
    let renewed: TeamState | undefined
    await ledger.transact(rootId, (tx) => {
      if (!isEnabled(tx.state)) return
      let nextState = tx.state
      for (const task of tx.state.tasks) {
        if (task.status !== "in_progress" || task.ownerId !== sessionID || task.leaseUntil === undefined) continue
        if (task.leaseUntil <= tx.now) continue
        if (task.leaseUntil - tx.now >= half) continue
        const event: TeamEvent = {
          kind: "task",
          // Lease heartbeats keep the CAS revision: only logical mutations bump it.
          task: { ...task, leaseUntil: tx.now + config.leaseMs, updatedAt: tx.now },
        }
        tx.append(event)
        nextState = applyEvent(nextState, event, config.maxMessagesKept)
      }
      renewed = nextState
    })
    if (renewed !== undefined) await publishTelemetry(rootId, renewed)
  }

  /** Release owned in-progress tasks when the owner is dead or ended in a terminal failure. */
  const handleTerminal = async (sessionID: string, deleted: boolean): Promise<void> => {
    const rootId = await rootOf(sessionID)
    if (!(await teamModeAllowed(rootId))) return
    const state = await ledger.read(rootId)
    if (!isEnabled(state)) return
    const owned = state.tasks.filter((task) => task.status === "in_progress" && task.ownerId === sessionID)
    if (owned.length === 0) return
    let release = deleted
    if (!release) {
      const live = await liveness(sessionID)
      if (live === "dead") release = true
      else if (live === "alive") {
        const info = await sessionInfo(sessionID)
        const outcome = info?.outcome
        if (outcome === "failed" || outcome === "interrupted") release = true
      }
    }
    if (!release) return
    let released: TeamState | undefined
    await ledger.transact(rootId, (tx) => {
      let nextState = tx.state
      for (const task of tx.state.tasks) {
        if (task.status !== "in_progress" || task.ownerId !== sessionID) continue
        const event: TeamEvent = { kind: "task", task: releasedTask(task, tx.now) }
        tx.append(event)
        nextState = applyEvent(nextState, event, config.maxMessagesKept)
      }
      released = nextState
    })
    if (released !== undefined) await publishTelemetry(rootId, released)
  }

  const activeTaskCount = (state: TeamState): number => state.tasks.filter((task) => task.status !== "deleted").length

  const autoAgent = (info: Record<string, unknown> | undefined): string | undefined => {
    const agent = info?.agent
    return typeof agent === "string" && agent.trim() !== "" ? agent.trim() : undefined
  }

  const childOwnerName = (sessionID: string, info: Record<string, unknown> | undefined): string =>
    `${autoAgent(info) ?? "member"}-${sessionID.slice(-4)}`

  /** Publish telemetry and tell observers (Desktop panel) that auto tasks changed. */
  const publishAutoState = async (rootId: string, state: TeamState | undefined): Promise<void> => {
    if (state === undefined) return
    await publishTelemetry(rootId, state)
    notifyActivity(rootId)
  }

  /**
   * Auto bookkeeping task for a started delegated child session. Bookkeeping
   * mirrors never require evidence, use their own `auto-*` id namespace, stay
   * hidden from tools/board/counts and are written directly (bypassing the
   * audited task actions). A root session start creates no main task: the main
   * mirror exists only for a `/goal` (`rpc.opencode.goal.changed`).
   */
  const handleAutoStarted = async (sessionID: string): Promise<void> => {
    const rootId = await rootOf(sessionID)
    if (!(await teamModeAllowed(rootId))) return
    // Root session start creates no main task (main mirrors `/goal` only).
    if (rootId === sessionID) return
    const state = await ledger.read(rootId)
    if (!isEnabled(state)) return
    const info = await sessionInfo(sessionID)
    const agent = autoAgent(info)
    const subject = clampText(sessionTitle(info) ?? agent ?? `Session ${sessionID.slice(-4)}`, MAX_SUBJECT)
    const ownerName = childOwnerName(sessionID, info)
    const description = `Auto task for delegated session ${sessionID} (agent ${agent ?? "unknown"}).`
    let committed: TeamState | undefined
    await ledger.transact(rootId, (tx) => {
      if (!isEnabled(tx.state)) return
      const existing = tx.state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
      if (existing?.status === "deleted") return
      const leaseUntil = tx.now + limits.leaseMs
      if (existing === undefined) {
        if (activeTaskCount(tx.state) >= limits.maxTasks) return
        const next: TeamTaskSnapshot = {
          id: `auto-session-${tx.state.nextAutoNumber}`,
          revision: 1,
          subject,
          description,
          status: "in_progress",
          ownerId: sessionID,
          ownerName,
          blockedBy: [],
          writeScopes: [],
          evidenceRequired: false,
          evidence: [],
          leaseUntil,
          generation: 1,
          createdAt: tx.now,
          updatedAt: tx.now,
          origin: "session",
          sessionID,
        }
        const event: TeamEvent = { kind: "task", task: next }
        tx.append(event)
        committed = applyEvent(tx.state, event, config.maxMessagesKept)
        return
      }
      if (existing.status === "in_progress") {
        // Renewal only extends the lease and never bumps the CAS revision.
        if (existing.leaseUntil !== undefined && existing.leaseUntil >= leaseUntil) return
        const next: TeamTaskSnapshot = { ...existing, leaseUntil, updatedAt: tx.now }
        const event: TeamEvent = { kind: "task", task: next }
        tx.append(event)
        committed = applyEvent(tx.state, event, config.maxMessagesKept)
        return
      }
      // A completed or released (pending after failure) auto task resumes on a new run.
      const next: TeamTaskSnapshot = {
        ...existing,
        status: "in_progress",
        ownerId: sessionID,
        ownerName,
        leaseUntil,
        evidence: [],
        generation: existing.generation + 1,
        revision: existing.revision + 1,
        updatedAt: tx.now,
      }
      const event: TeamEvent = { kind: "task", task: next }
      tx.append(event)
      committed = applyEvent(tx.state, event, config.maxMessagesKept)
    })
    await publishAutoState(rootId, committed)
  }

  /** Complete the child session's auto task on idle/success (no evidence gate). */
  const handleAutoFinished = async (sessionID: string, eventCreated?: number): Promise<void> => {
    if (eventCreated !== undefined) {
      const startedCreated = lastStartedCreated.get(sessionID)
      // A reordered idle/success older than the latest start must not complete the task.
      if (startedCreated !== undefined && startedCreated > eventCreated) return
    }
    const rootId = await rootOf(sessionID)
    if (!(await teamModeAllowed(rootId))) return
    const state = await ledger.read(rootId)
    if (!isEnabled(state)) return
    const existing = state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
    if (existing === undefined || existing.status !== "in_progress") return
    let committed: TeamState | undefined
    await ledger.transact(rootId, (tx) => {
      if (!isEnabled(tx.state)) return
      const current = tx.state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
      if (current === undefined || current.status !== "in_progress") return
      const { leaseUntil: _leaseUntil, ...rest } = current
      const next: TeamTaskSnapshot = {
        ...rest,
        status: "completed",
        revision: current.revision + 1,
        updatedAt: tx.now,
      }
      const event: TeamEvent = { kind: "task", task: next }
      tx.append(event)
      committed = applyEvent(tx.state, event, config.maxMessagesKept)
    })
    await publishAutoState(rootId, committed)
  }

  /** Mirror a child session rename into its hidden auto task subject. */
  const handleAutoRenamed = async (sessionID: string, rawTitle: unknown): Promise<void> => {
    if (typeof rawTitle !== "string") return
    const trimmed = rawTitle.trim()
    if (trimmed === "") return
    const subject = clampText(trimmed, MAX_SUBJECT)
    const rootId = await rootOf(sessionID)
    if (!(await teamModeAllowed(rootId))) return
    // Root rename never touches the main task (main mirrors `/goal` only).
    if (rootId === sessionID) return
    const state = await ledger.read(rootId)
    if (!isEnabled(state)) return
    const existing = state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
    if (existing === undefined || existing.status === "deleted" || existing.subject === subject) return
    let committed: TeamState | undefined
    await ledger.transact(rootId, (tx) => {
      if (!isEnabled(tx.state)) return
      const current = tx.state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
      if (current === undefined || current.status === "deleted" || current.subject === subject) return
      const next: TeamTaskSnapshot = {
        ...current,
        subject,
        revision: current.revision + 1,
        updatedAt: tx.now,
      }
      const event: TeamEvent = { kind: "task", task: next }
      tx.append(event)
      committed = applyEvent(tx.state, event, config.maxMessagesKept)
    })
    await publishAutoState(rootId, committed)
  }

  /** Tombstone the deleted session's auto task (after terminal release handling). */
  const handleAutoDeleted = async (sessionID: string): Promise<void> => {
    const rootId = await rootOf(sessionID)
    if (!(await teamModeAllowed(rootId))) return
    const state = await ledger.read(rootId)
    if (!isEnabled(state)) return
    const existing = state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
    if (existing === undefined || existing.status === "deleted") return
    let committed: TeamState | undefined
    await ledger.transact(rootId, (tx) => {
      if (!isEnabled(tx.state)) return
      const current = tx.state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
      if (current === undefined || current.status === "deleted") return
      const { ownerId: _ownerId, ownerName: _ownerName, leaseUntil: _leaseUntil, ...rest } = current
      const next: TeamTaskSnapshot = {
        ...rest,
        status: "deleted",
        revision: current.revision + 1,
        updatedAt: tx.now,
      }
      const event: TeamEvent = { kind: "task", task: next }
      tx.append(event)
      committed = applyEvent(tx.state, event, config.maxMessagesKept)
    })
    await publishAutoState(rootId, committed)
  }

  /**
   * Mirror the built-in `/goal` plugin into the root's main task. Only
   * `rpc.opencode.goal.changed` events are observed; a goal set before this
   * plugin loaded is not read.
   */
  const handleGoalChanged = async (sessionID: string, rawGoal: unknown): Promise<void> => {
    const goal = asRecord(rawGoal)
    if (goal === undefined) return
    if (typeof goal.objective !== "string") return
    const objective = goal.objective.trim()
    if (objective === "") return
    const status = goal.status
    if (status !== "active" && status !== "paused" && status !== "complete") return
    const rootId = await rootOf(sessionID)
    if (!(await teamModeAllowed(rootId))) return
    // Only a positively confirmed root session's goal mirrors into the main task;
    // child goals and unresolvable sessions are ignored.
    if (rootId !== sessionID || !(await isConfirmedRoot(sessionID))) return
    const state = await ledger.read(rootId)
    if (!isEnabled(state)) return
    const subject = clampText(objective, MAX_SUBJECT)
    const description = clampText(`Goal: ${objective}`, MAX_DESCRIPTION)
    let committed: TeamState | undefined
    await ledger.transact(rootId, (tx) => {
      if (!isEnabled(tx.state)) return
      const existing = tx.state.tasks.find((task) => task.origin === "main" && task.status !== "deleted")
      const at = tx.now
      const leaseUntil = at + limits.leaseMs
      if (existing === undefined) {
        // A paused goal leaves status and lease unchanged and never creates a main task.
        if (status === "paused") return
        if (activeTaskCount(tx.state) >= limits.maxTasks) return
        const completed = status === "complete"
        const next: TeamTaskSnapshot = {
          id: `auto-main-${tx.state.nextAutoNumber}`,
          revision: 1,
          subject,
          description,
          status: completed ? "completed" : "in_progress",
          ownerId: rootId,
          ownerName: "lead",
          blockedBy: [],
          writeScopes: [],
          evidenceRequired: false,
          evidence: [],
          ...(completed ? {} : { leaseUntil }),
          generation: 1,
          createdAt: at,
          updatedAt: at,
          origin: "main",
          goalLinked: true,
        }
        const event: TeamEvent = { kind: "task", task: next }
        tx.append(event)
        committed = applyEvent(tx.state, event, config.maxMessagesKept)
        return
      }
      let next: TeamTaskSnapshot = existing
      let changed = false
      if (next.goalLinked !== true) {
        next = { ...next, goalLinked: true }
        changed = true
      }
      if (next.subject !== subject) {
        next = { ...next, subject }
        changed = true
      }
      if (next.description !== description) {
        next = { ...next, description }
        changed = true
      }
      if (status === "complete") {
        if (next.status !== "completed") {
          next = { ...next, status: "completed" }
          changed = true
        }
        if (next.leaseUntil !== undefined) {
          const { leaseUntil: _leaseUntil, ...rest } = next
          next = rest
          changed = true
        }
      } else if (status === "active") {
        if (next.status !== "in_progress") {
          next = { ...next, status: "in_progress" }
          changed = true
        }
        if (next.ownerId !== rootId || next.ownerName !== "lead") {
          next = { ...next, ownerId: rootId, ownerName: "lead" }
          changed = true
        }
        // Keep a live lease; grant one when reopening or when it is missing/expired.
        if (next.leaseUntil === undefined || next.leaseUntil <= at) {
          next = { ...next, leaseUntil }
          changed = true
        }
      }
      // "paused" leaves status and lease as-is; only objective edits apply.
      if (!changed) return
      next = { ...next, revision: existing.revision + 1, updatedAt: at }
      const event: TeamEvent = { kind: "task", task: next }
      tx.append(event)
      committed = applyEvent(tx.state, event, config.maxMessagesKept)
    })
    await publishAutoState(rootId, committed)
  }

  const handleEvent = async (event: unknown): Promise<void> => {
    const record = asRecord(event)
    if (record === undefined) return
    const type = record.type
    if (typeof type !== "string") return
    const data = asRecord(record.data) ?? asRecord(record.properties)
    const sessionID = data?.sessionID
    if (typeof sessionID !== "string" || sessionID === "") return
    try {
      if (!(await teamModeAllowed(sessionID))) {
        if (type === "session.deleted") {
          // In-memory cleanup only: no ledger write and no teamChanged event.
          activeSessions.delete(sessionID)
          lastStartedCreated.delete(sessionID)
        }
        return
      }
    } catch {
      // Fail-open: a mode lookup failure must not break the event stream.
    }
    try {
      if (TEAM_WORKING_EVENTS.has(type)) markActive(sessionID, type === "session.execution.started")
      else if (TEAM_WORKING_CLEAR_EVENTS.has(type)) clearActive(sessionID)
    } catch {
      // Activity tracking is best-effort and must not block lease handling.
    }
    try {
      if (TEAM_ACTIVITY_EVENTS.has(type)) await handleActivity(sessionID)
      else if (TEAM_TERMINAL_EVENTS.has(type)) await handleTerminal(sessionID, type === "session.deleted")
    } catch {
      // The event stream is best-effort: a failed heartbeat or release must
      // never break session execution; the lease TTL remains the backstop.
    }
    try {
      const rawCreated = record.created
      const created = typeof rawCreated === "number" && Number.isFinite(rawCreated) ? rawCreated : undefined
      if (type === "session.execution.started") {
        rememberStartedCreated(sessionID, created)
        await handleAutoStarted(sessionID)
      } else if (type === "session.idle" || type === "session.execution.succeeded") {
        await handleAutoFinished(sessionID, created)
      } else if (type === "session.renamed") await handleAutoRenamed(sessionID, data?.title)
      else if (type === "session.deleted") await handleAutoDeleted(sessionID)
      else if (type === "rpc.opencode.goal.changed") await handleGoalChanged(sessionID, data?.goal)
    } catch {
      // Auto-task bookkeeping is fail-open: it must never break session execution.
    }
  }

  // Single event subscription for lease heartbeats and terminal release.
  const controller = new AbortController()
  let subscriptionTask: Promise<void> | undefined
  if (options.events !== false) {
    const subscribe = (ctx as { event?: { subscribe?: unknown } }).event?.subscribe
    if (typeof subscribe === "function") {
      subscriptionTask = (async () => {
        const aborted = new Promise<"aborted">((resolve) => {
          if (controller.signal.aborted) return resolve("aborted")
          controller.signal.addEventListener("abort", () => resolve("aborted"), { once: true })
        })
        let iterator: AsyncIterator<unknown> | undefined
        try {
          const stream = (subscribe as (input: { signal: AbortSignal }) => AsyncIterable<unknown>).call(ctx.event, {
            signal: controller.signal,
          })
          iterator = stream[Symbol.asyncIterator]()
          while (true) {
            const step = await Promise.race([iterator.next(), aborted])
            if (step === "aborted" || controller.signal.aborted) break
            if (step.done === true) break
            await handleEvent(step.value)
          }
        } catch {
          // stream ended or server went away
        } finally {
          try {
            await iterator?.return?.()
          } catch {
            // ignore
          }
        }
      })()
      void subscriptionTask.catch(() => undefined)
    }
  }

  let disposed = false
  const cleanup = async (): Promise<void> => {
    if (disposed) return
    disposed = true
    controller.abort()
    if (subscriptionTask !== undefined) {
      await boundedWait(subscriptionTask, timeoutMs, "team subscription drain").catch(() => undefined)
    }
    activeSessions.clear()
    lastStartedCreated.clear()
    sendChains.clear()
    deliveredMessageIds.clear()
    uncertainMessageIds.clear()
    lastActivityStamp = undefined
  }

  return {
    available: true,
    config,
    ledger,
    mode,
    createTask,
    getTask,
    listTasks,
    updateTask,
    sendMessage,
    listAgents,
    waitAgent,
    interruptAgent,
    teamStats,
    boardSnapshot,
    handleEvent,
    cleanup,
  }
}

export type { TeamTaskStatus, TeamTaskView }
