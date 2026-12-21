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
import type { SessionIndex } from "../tools"
import { asRecord, errorMessage } from "../util"
import {
  applyEvent,
  applyTaskAction,
  createTaskSnapshot,
  EVIDENCE_REPORT,
  EVIDENCE_SNAPSHOT,
  inboxFor,
  planMessage,
  projectTaskView,
  type TeamLimits,
  taskEvent,
  taskReady,
  transitionMessage,
} from "./board"
import { TeamLedger } from "./ledger"
import { DEFAULT_TEAM_CONFIG, type TeamConfig } from "./options"
import {
  TEAM_TASK_STATUSES,
  type TeamCaller,
  TeamError,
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

/** Events after which the liveness check decides whether owned tasks are released. */
export const TEAM_TERMINAL_EVENTS: ReadonlySet<string> = new Set([
  "session.execution.failed",
  "session.execution.interrupted",
  "session.deleted",
])

const MAX_MEMBERS = 128
const MAX_TREE_DEPTH = 32
const WAIT_POLL_MS = 150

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

export interface TeamServiceOptions {
  readonly sessionIndex: SessionIndex
  readonly config?: Partial<TeamConfig>
  readonly requireEvidence?: boolean
  readonly warn?: (message: string) => void
  readonly now?: () => number
  /** Bound for one storage/session call, ms. Default 1000. */
  readonly timeoutMs?: number
  readonly writerId?: string
  readonly storage?: Plugin.Context["storage"]
  /** Audit-profile evidence validator; defaults to the snapshot/report/test/diff rule. */
  readonly evidenceCheck?: (caller: TeamCaller, evidence: readonly string[]) => string | undefined
  /** `wait_agent` poll interval, ms (test seam). */
  readonly pollMs?: number
  /** Disable the event subscription (tests drive `handleEvent` directly). */
  readonly events?: boolean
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
  const now = options.now ?? Date.now
  const timeoutMs = options.timeoutMs ?? 1000
  const pollMs = options.pollMs ?? WAIT_POLL_MS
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

  /** Members of the tree rooted at `rootId`: the lead plus indexed descendants, named stably. */
  const listMembers = async (rootId: string): Promise<TeamMember[]> => {
    const rootInfo = await sessionInfo(rootId)
    const rootAgent = typeof rootInfo?.agent === "string" && rootInfo.agent !== "" ? rootInfo.agent : undefined
    const lead: TeamMember = {
      name: "lead",
      sessionID: rootId,
      role: "lead",
      ...(rootAgent === undefined ? {} : { agent: rootAgent }),
    }
    const descendantIDs = index
      .descendantsOf(rootId)
      .filter((id) => id !== rootId)
      .slice(0, MAX_MEMBERS)
    const infos = await Promise.all(descendantIDs.map(async (id) => ({ id, info: await sessionInfo(id) })))
    const bases = infos.map(({ id, info }) => {
      const agent = typeof info?.agent === "string" && info.agent !== "" ? info.agent : "member"
      return { id, parentID: typeof info?.parentID === "string" ? info.parentID : undefined, base: agent }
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
    if (enabled === undefined) {
      const state = await ledger.read(rootId, signal)
      return modeReport(rootId, state)
    }
    if (!caller.isLead) {
      throw new TeamError("TEAM_FORBIDDEN", "only the team lead session (the root) can change Team mode")
    }
    return ledger.transact(
      rootId,
      (tx) => {
        tx.append({ kind: "mode", enabled })
        return modeReport(rootId, applyEvent(tx.state, { kind: "mode", enabled }, config.maxMessagesKept))
      },
      signal,
    )
  }

  const createTask = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskView> => {
    const record = inputRecord(args)
    const { rootId } = await callerOf(sessionID)
    return ledger.transact(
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
          limits,
        )
        const event = taskEvent(snapshot)
        tx.append(event)
        return projectTaskView(applyEvent(tx.state, event, config.maxMessagesKept), snapshot, tx.now)
      },
      signal,
    )
  }

  const getTask = async (sessionID: string, taskId: unknown, signal?: AbortSignal): Promise<TeamTaskView> => {
    if (typeof taskId !== "string" || taskId.trim() === "") throw invalid('"task_id" must be a non-empty string')
    const id = taskId.trim()
    const { rootId } = await callerOf(sessionID)
    const state = await ledger.read(rootId, signal)
    requireEnabled(state)
    const task = state.tasks.find((candidate) => candidate.id === id)
    if (task === undefined) throw new TeamError("TEAM_TASK_NOT_FOUND", `team task "${id}" not found`, { taskId: id })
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
    return ledger.transact(
      rootId,
      (tx) => {
        requireEnabled(tx.state)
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
          limits,
          (evidence) => evidenceCheck(caller, evidence),
        )
        const event = taskEvent(snapshot)
        tx.append(event)
        return projectTaskView(applyEvent(tx.state, event, config.maxMessagesKept), snapshot, tx.now)
      },
      signal,
    )
  }

  /** Send the message text to one session via the host session API. */
  const deliverMessage = async (
    toId: string,
    text: string,
    fromName: string,
    messageID: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> => {
    const api = (ctx as { session?: Record<string, unknown> }).session
    if (api === undefined) return { ok: false, error: "host session API is unavailable" }
    const body = `[Team message ${messageID} from ${fromName}]\n${text}\n\nReply with send_message({ to: "${fromName === "lead" ? "lead" : fromName}", ... }).`
    const deliveryMs = Math.max(timeoutMs, 5000)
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
      if (isTimeoutError(error)) return { ok: false, error: `delivery timed out after ${deliveryMs} ms` }
      return { ok: false, error: errorMessage(error) }
    }
  }

  const sendMessage = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamSendReport> => {
    const record = inputRecord(args)
    if (typeof record.to !== "string" || record.to.trim() === "")
      throw invalid('"to" must be a member name, "lead" or a session id')
    const toQuery = record.to.trim()
    const { rootId, caller, members } = await callerOf(sessionID)
    const recipient = findMember(members, toQuery)
    if (recipient === undefined) {
      throw new TeamError("TEAM_NOT_FOUND", `team member "${toQuery}" was not found`, { to: toQuery })
    }
    if (recipient.sessionID === caller.id) throw invalid("cannot send a message to yourself")
    const planned = await ledger.transact(
      rootId,
      (tx) => {
        requireEnabled(tx.state)
        const plan = planMessage(
          tx.state,
          {
            from: caller,
            to: { id: recipient.sessionID, name: recipient.name },
            text: record.text,
            requestId: record.request_id,
          },
          tx.now,
          limits,
        )
        if (plan.existing !== undefined) return { existing: plan.existing }
        const snapshot = plan.snapshot as TeamMessageSnapshot
        tx.append({ kind: "message", message: snapshot })
        return { snapshot }
      },
      signal,
    )
    if ("existing" in planned && planned.existing !== undefined) {
      const delivered = planned.existing.state === "accepted" || planned.existing.state === "read"
      return { message: planned.existing, deduplicated: true, delivered }
    }
    const snapshot = planned.snapshot as TeamMessageSnapshot
    const delivery = await deliverMessage(recipient.sessionID, snapshot.text, caller.name, snapshot.id)
    const final = await ledger.transact(
      rootId,
      (tx) => {
        const current = tx.state.messages.find((message) => message.id === snapshot.id)
        if (current === undefined) return snapshot
        const next = delivery.ok
          ? transitionMessage(current, "accepted", tx.now)
          : transitionMessage(current, "failed", tx.now, delivery.error)
        if (next !== current) tx.append({ kind: "message", message: next })
        return next
      },
      signal,
    )
    return { message: final, deduplicated: false, delivered: delivery.ok }
  }

  const listAgents = async (sessionID: string, _signal?: AbortSignal): Promise<TeamAgentsReport> => {
    const rootId = await rootOf(sessionID)
    const members = await listMembers(rootId)
    return {
      teamRoot: rootId,
      members: members.map((member) => ({ ...member, current: member.sessionID === sessionID })),
    }
  }

  const waitAgent = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamWaitReport> => {
    const record = inputRecord(args)
    const requested = optionalInteger(record.timeout_ms, "timeout_ms", 0, config.waitMaxMs)
    const timeout = Math.min(requested ?? config.waitDefaultMs, config.waitMaxMs)
    const { rootId } = await callerOf(sessionID)
    const deadline = now() + timeout
    while (true) {
      if (signal?.aborted === true) throw new TeamError("TEAM_ABORTED", "wait_agent aborted")
      const state = await ledger.read(rootId, signal)
      requireEnabled(state)
      const unread = inboxFor(state, sessionID, 50)
      if (unread.length > 0) {
        const read = await ledger.transact(
          rootId,
          (tx) => {
            const results: TeamMessageSnapshot[] = []
            for (const queued of unread) {
              const current = tx.state.messages.find((message) => message.id === queued.id)
              if (current === undefined) continue
              const next = transitionMessage(current, "read", tx.now)
              if (next !== current) tx.append({ kind: "message", message: next })
              results.push(next)
            }
            return results
          },
          signal,
        )
        return { timedOut: false, messages: read }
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

  /** Renew leases of in-progress tasks owned by `sessionID` when less than half the lease remains. */
  const handleActivity = async (sessionID: string): Promise<void> => {
    const rootId = await rootOf(sessionID)
    const state = await ledger.read(rootId)
    if (!isEnabled(state)) return
    const at = now()
    const half = config.leaseMs / 2
    const expiring = state.tasks.filter(
      (task) =>
        task.status === "in_progress" &&
        task.ownerId === sessionID &&
        task.leaseUntil !== undefined &&
        task.leaseUntil - at < half,
    )
    if (expiring.length === 0) return
    await ledger.transact(rootId, (tx) => {
      if (!isEnabled(tx.state)) return
      for (const task of tx.state.tasks) {
        if (task.status !== "in_progress" || task.ownerId !== sessionID || task.leaseUntil === undefined) continue
        if (task.leaseUntil - tx.now >= half) continue
        tx.append({
          kind: "task",
          task: { ...task, leaseUntil: tx.now + config.leaseMs, revision: task.revision + 1, updatedAt: tx.now },
        })
      }
    })
  }

  /** Release owned in-progress tasks when the owner is dead or ended in a terminal failure. */
  const handleTerminal = async (sessionID: string, deleted: boolean): Promise<void> => {
    const rootId = await rootOf(sessionID)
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
    await ledger.transact(rootId, (tx) => {
      for (const task of tx.state.tasks) {
        if (task.status !== "in_progress" || task.ownerId !== sessionID) continue
        tx.append({ kind: "task", task: releasedTask(task, tx.now) })
      }
    })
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
      if (TEAM_ACTIVITY_EVENTS.has(type)) await handleActivity(sessionID)
      else if (TEAM_TERMINAL_EVENTS.has(type)) await handleTerminal(sessionID, type === "session.deleted")
    } catch {
      // The event stream is best-effort: a failed heartbeat or release must
      // never break session execution; the lease TTL remains the backstop.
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
    handleEvent,
    cleanup,
  }
}

export type { TeamTaskStatus, TeamTaskView }
