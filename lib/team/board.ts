/**
 * team/board — the pure Team state machine: task board, leases, inbox.
 *
 * Everything here is pure with respect to the host: state comes in, a new
 * snapshot or derived view comes out, and failures are typed `TeamError`s.
 * Persistence and host calls live in `ledger.ts` / `service.ts`, so the whole
 * contract (compare-and-set revisions, dependency DAG, leases, evidence gate,
 * advisory write scopes, request-id idempotency) is testable without a host.
 */
import { createHash } from "node:crypto"
import {
  TEAM_LEDGER_VERSION,
  TEAM_METRIC_NAMES,
  TEAM_TASK_ACTIONS,
  TEAM_TASK_STATUSES,
  type TeamCaller,
  type TeamCheckpoint,
  type TeamCounters,
  TeamError,
  type TeamEvent,
  type TeamLogDocument,
  type TeamLogEvent,
  type TeamMessageSnapshot,
  type TeamMessageState,
  type TeamMetricName,
  type TeamRequestRecord,
  type TeamState,
  type TeamTaskAction,
  type TeamTaskSnapshot,
  type TeamTaskStatus,
  type TeamTaskView,
} from "./types"

export const MAX_SUBJECT = 200
export const MAX_DESCRIPTION = 16_384
export const MAX_BLOCKERS = 256
export const MAX_SCOPE_ITEMS = 64
export const MAX_SCOPE_LEN = 256
export const MAX_EVIDENCE_ITEMS = 32
export const MAX_EVIDENCE_REF = 200

/** FIFO cap of the persistent request_id registry (independent of message retention). */
export const MAX_REQUEST_REGISTRY = 2048

/** `request_id` shape for idempotent sends (same alphabet as ensemble's). */
export const REQUEST_ID_PATTERN = /^[a-zA-Z0-9._:-]{1,128}$/

/** Audit-profile evidence references: a state snapshot, a validated SGR report, a test or a diff. */
export const EVIDENCE_SNAPSHOT = /^snapshot:[0-9a-f]{64}$/
export const EVIDENCE_REPORT = /^report:[a-z][a-z0-9-]*\/v1$/

export interface TeamLimits {
  readonly maxTasks: number
  readonly leaseMs: number
  readonly maxMessageBytes: number
  readonly maxPendingMessagesPerMember: number
  readonly maxMessagesKept: number
  readonly requireEvidence: boolean
}

export const DEFAULT_TEAM_LIMITS: TeamLimits = {
  maxTasks: 256,
  leaseMs: 120_000,
  maxMessageBytes: 65_536,
  maxPendingMessagesPerMember: 64,
  maxMessagesKept: 500,
  requireEvidence: false,
}

export function emptyState(rootId: string): TeamState {
  return {
    rootId,
    enabled: undefined,
    nextTaskNumber: 1,
    nextAutoNumber: 1,
    nextMessageNumber: 1,
    tasks: [],
    messages: [],
    requests: [],
    counters: { claimCollisions: 0, staleLeaseReclaims: 0 },
  }
}

const EMPTY_COUNTERS: TeamCounters = { claimCollisions: 0, staleLeaseReclaims: 0 }

function requestKey(fromId: string, toId: string, requestId: string): string {
  return `${fromId}\u0000${toId}\u0000${requestId}`
}

function textHashOf(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

/** Compact tombstone of one request_id message (reuses the previous hash for the same message id). */
function nextRequestRecord(previous: TeamRequestRecord | undefined, message: TeamMessageSnapshot): TeamRequestRecord {
  const requestId = message.requestId as string
  const textHash =
    previous !== undefined && previous.messageId === message.id ? previous.textHash : textHashOf(message.text)
  return {
    requestId,
    fromId: message.fromId,
    toId: message.toId,
    messageId: message.id,
    textHash,
    state: message.state,
    revision: message.revision,
    fromName: message.fromName,
    toName: message.toName,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    ...(message.error === undefined ? {} : { error: message.error }),
    ...(message.maybeDelivered === true ? { maybeDelivered: true } : {}),
  }
}

/** Insert/update one request record in a mutable FIFO map (O(1) amortized). */
function upsertRequestRecordInto(map: Map<string, TeamRequestRecord>, message: TeamMessageSnapshot): void {
  const requestId = message.requestId
  if (requestId === undefined) return
  const key = requestKey(message.fromId, message.toId, requestId)
  const previous = map.get(key)
  if (previous === undefined && map.size >= MAX_REQUEST_REGISTRY) {
    const oldest = map.keys().next().value
    if (oldest !== undefined) map.delete(oldest)
  }
  map.set(key, nextRequestRecord(previous, message))
}

/** Pure registry upsert for one event (keeps FIFO order; updates in place). */
function upsertRequestRecords(
  requests: readonly TeamRequestRecord[] | undefined,
  message: TeamMessageSnapshot,
): readonly TeamRequestRecord[] {
  const requestId = message.requestId
  if (requestId === undefined) return requests ?? []
  const current = requests ?? []
  const index = current.findIndex(
    (candidate) =>
      candidate.requestId === requestId && candidate.fromId === message.fromId && candidate.toId === message.toId,
  )
  const previous = index === -1 ? undefined : current[index]
  const record = nextRequestRecord(previous, message)
  if (index === -1) {
    const next = [...current, record]
    return next.length > MAX_REQUEST_REGISTRY ? next.slice(next.length - MAX_REQUEST_REGISTRY) : next
  }
  return current.map((candidate, at) => (at === index ? record : candidate))
}

/** Recover the registry from retained messages of a legacy state/checkpoint. */
function deriveRequestRegistry(messages: readonly TeamMessageSnapshot[]): TeamRequestRecord[] {
  const map = new Map<string, TeamRequestRecord>()
  for (const message of messages) upsertRequestRecordInto(map, message)
  return [...map.values()]
}

function tombstoneFromRequest(record: TeamRequestRecord): TeamMessageSnapshot {
  return {
    id: record.messageId,
    revision: record.revision,
    fromId: record.fromId,
    fromName: record.fromName,
    toId: record.toId,
    toName: record.toName,
    text: "",
    requestId: record.requestId,
    state: record.state,
    ...(record.error === undefined ? {} : { error: record.error }),
    ...(record.maybeDelivered === true ? { maybeDelivered: true } : {}),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

/** Apply one ledger event; returns a new state, never mutates the input. */
export function applyEvent(
  state: TeamState,
  event: TeamEvent,
  maxMessagesKept = DEFAULT_TEAM_LIMITS.maxMessagesKept,
): TeamState {
  if (event.kind === "mode") return { ...state, enabled: event.enabled }
  if (event.kind === "metric") {
    const counters = state.counters ?? EMPTY_COUNTERS
    if (event.name === "claim_collision") {
      return { ...state, counters: { ...counters, claimCollisions: counters.claimCollisions + 1 } }
    }
    return { ...state, counters: { ...counters, staleLeaseReclaims: counters.staleLeaseReclaims + 1 } }
  }
  if (event.kind === "task") {
    const task = event.task
    const existing = state.tasks.findIndex((candidate) => candidate.id === task.id)
    const tasks =
      existing === -1
        ? [...state.tasks, task]
        : state.tasks.map((candidate) => (candidate.id === task.id ? task : candidate))
    const number = taskNumber(task.id)
    const nextTaskNumber = number !== undefined && number + 1 > state.nextTaskNumber ? number + 1 : state.nextTaskNumber
    const autoNumber = autoTaskNumber(task.id)
    const currentAuto = isFiniteNumber(state.nextAutoNumber) && state.nextAutoNumber >= 1 ? state.nextAutoNumber : 1
    const nextAutoNumber = autoNumber !== undefined && autoNumber + 1 > currentAuto ? autoNumber + 1 : currentAuto
    return { ...state, tasks, nextTaskNumber, nextAutoNumber }
  }
  const message = event.message
  const existing = state.messages.findIndex((candidate) => candidate.id === message.id)
  let messages =
    existing === -1
      ? [...state.messages, message]
      : state.messages.map((candidate) => (candidate.id === message.id ? message : candidate))
  if (messages.length > maxMessagesKept) {
    // Drop the oldest terminal (read/failed) messages first; never drop a live
    // queued/accepted one silently, so the array may temporarily exceed the cap
    // while live messages exist. The request_id registry below keeps idempotency
    // independent of this retention window.
    let overflow = messages.length - maxMessagesKept
    messages = messages.filter((candidate) => {
      if (overflow > 0 && (candidate.state === "read" || candidate.state === "failed")) {
        overflow -= 1
        return false
      }
      return true
    })
  }
  const requests = upsertRequestRecords(state.requests, message)
  const number = messageNumber(message.id)
  const nextMessageNumber =
    number !== undefined && number + 1 > state.nextMessageNumber ? number + 1 : state.nextMessageNumber
  return { ...state, messages, requests, nextMessageNumber }
}

/** Rebuild projected state: checkpoint first, then the event suffix. */
export function rebuildState(
  rootId: string,
  checkpoint: TeamCheckpoint | undefined,
  events: readonly TeamLogEvent[],
  maxMessagesKept = DEFAULT_TEAM_LIMITS.maxMessagesKept,
): TeamState {
  let state = checkpoint?.state ?? emptyState(rootId)
  // Checkpoints written before coordination counters existed decode with zeros.
  if (state.counters === undefined) state = { ...state, counters: { ...EMPTY_COUNTERS } }
  // Checkpoints written before bookkeeping ids/counter existed start at 1.
  if (!isFiniteNumber(state.nextAutoNumber) || state.nextAutoNumber < 1) state = { ...state, nextAutoNumber: 1 }
  // Checkpoints written before the request registry existed recover keys from
  // the retained message snapshots.
  if (state.requests === undefined) state = { ...state, requests: deriveRequestRegistry(state.messages) }
  if (events.length === 0) return state
  // Linear replay: mutable maps for tasks/messages/request registry, so each
  // event is O(1) amortized (no per-event array copy/scan of the registry).
  let enabled = state.enabled
  let nextTaskNumber = state.nextTaskNumber
  let nextAutoNumber = isFiniteNumber(state.nextAutoNumber) && state.nextAutoNumber >= 1 ? state.nextAutoNumber : 1
  let nextMessageNumber = state.nextMessageNumber
  const counters = { ...state.counters }
  const tasks = [...state.tasks]
  const taskIndex = new Map<string, number>()
  for (let index = 0; index < tasks.length; index += 1) taskIndex.set(tasks[index]!.id, index)
  const messageMap = new Map<string, TeamMessageSnapshot>()
  for (const message of state.messages) messageMap.set(message.id, message)
  const messageSeq = new Map<string, number>()
  const seqToId: string[] = []
  let nextSeq = 0
  for (const id of messageMap.keys()) {
    messageSeq.set(id, nextSeq)
    seqToId[nextSeq] = id
    nextSeq += 1
  }
  // Min-heap of terminal message insertion sequences: O(log n) eviction of the
  // oldest read/failed snapshot (array order == insertion order).
  const terminalHeap: number[] = []
  const pushTerminal = (seq: number): void => {
    terminalHeap.push(seq)
    let at = terminalHeap.length - 1
    while (at > 0) {
      const parent = (at - 1) >> 1
      if ((terminalHeap[parent] as number) <= (terminalHeap[at] as number)) break
      const tmp = terminalHeap[parent] as number
      terminalHeap[parent] = terminalHeap[at] as number
      terminalHeap[at] = tmp
      at = parent
    }
  }
  const popTerminal = (): number | undefined => {
    if (terminalHeap.length === 0) return undefined
    const min = terminalHeap[0] as number
    const last = terminalHeap.pop() as number
    if (terminalHeap.length > 0) {
      terminalHeap[0] = last
      let at = 0
      while (true) {
        const left = at * 2 + 1
        const right = left + 1
        let smallest = at
        if (left < terminalHeap.length && (terminalHeap[left] as number) < (terminalHeap[smallest] as number)) {
          smallest = left
        }
        if (right < terminalHeap.length && (terminalHeap[right] as number) < (terminalHeap[smallest] as number)) {
          smallest = right
        }
        if (smallest === at) break
        const tmp = terminalHeap[at] as number
        terminalHeap[at] = terminalHeap[smallest] as number
        terminalHeap[smallest] = tmp
        at = smallest
      }
    }
    return min
  }
  for (const message of messageMap.values()) {
    if (message.state === "read" || message.state === "failed") {
      pushTerminal(messageSeq.get(message.id) as number)
    }
  }
  const requestMap = new Map<string, TeamRequestRecord>()
  for (const record of state.requests ?? []) {
    requestMap.set(requestKey(record.fromId, record.toId, record.requestId), record)
  }
  for (const entry of events) {
    const event = entry.event
    if (event.kind === "mode") {
      enabled = event.enabled
      continue
    }
    if (event.kind === "metric") {
      if (event.name === "claim_collision") counters.claimCollisions += 1
      else counters.staleLeaseReclaims += 1
      continue
    }
    if (event.kind === "task") {
      const task = event.task
      const taskAt = taskIndex.get(task.id)
      if (taskAt === undefined) {
        taskIndex.set(task.id, tasks.length)
        tasks.push(task)
      } else {
        tasks[taskAt] = task
      }
      const number = taskNumber(task.id)
      if (number !== undefined && number + 1 > nextTaskNumber) nextTaskNumber = number + 1
      const autoNumber = autoTaskNumber(task.id)
      if (autoNumber !== undefined && autoNumber + 1 > nextAutoNumber) nextAutoNumber = autoNumber + 1
      continue
    }
    const message = event.message
    const previous = messageMap.get(message.id)
    const terminal = message.state === "read" || message.state === "failed"
    if (previous === undefined) {
      const seq = nextSeq
      messageSeq.set(message.id, seq)
      seqToId[seq] = message.id
      nextSeq += 1
      messageMap.set(message.id, message)
      if (terminal) pushTerminal(seq)
    } else {
      messageMap.set(message.id, message)
      if (terminal && previous.state !== "read" && previous.state !== "failed") {
        pushTerminal(messageSeq.get(message.id) as number)
      }
    }
    while (messageMap.size > maxMessagesKept) {
      const seq = popTerminal()
      if (seq === undefined) break
      const id = seqToId[seq]
      const candidate = messageMap.get(id)
      if (candidate !== undefined && (candidate.state === "read" || candidate.state === "failed")) {
        messageMap.delete(id)
      }
    }
    upsertRequestRecordInto(requestMap, message)
    const number = messageNumber(message.id)
    if (number !== undefined && number + 1 > nextMessageNumber) nextMessageNumber = number + 1
  }
  return {
    rootId,
    enabled,
    nextTaskNumber,
    nextAutoNumber,
    nextMessageNumber,
    tasks,
    messages: [...messageMap.values()],
    requests: [...requestMap.values()],
    counters,
  }
}

function taskNumber(id: string): number | undefined {
  const match = /^task-(\d+)$/.exec(id)
  if (match === null) return undefined
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value >= 1 ? value : undefined
}

/** Bookkeeping task numbers live in their own namespace (`auto-main-<n>` / `auto-session-<n>`). */
function autoTaskNumber(id: string): number | undefined {
  const match = /^auto-(?:main|session)-(\d+)$/.exec(id)
  if (match === null) return undefined
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value >= 1 ? value : undefined
}

/**
 * `true` for internal bookkeeping mirrors (auto tasks): old ledgers used
 * `task-<n>` ids with an `origin`, current ones use `auto-*` ids. Bookkeeping
 * tasks are hidden from tools/board/counts and cannot be mutated manually.
 */
export function isBookkeepingTask(task: Pick<TeamTaskSnapshot, "id" | "origin">): boolean {
  return task.origin !== undefined || autoTaskNumber(task.id) !== undefined
}

function messageNumber(id: string): number | undefined {
  const match = /^msg-(\d+)$/.exec(id)
  if (match === null) return undefined
  const value = Number(match[1])
  return Number.isSafeInteger(value) && value >= 1 ? value : undefined
}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function invalid(message: string, details?: Record<string, unknown>): TeamError {
  return new TeamError("TEAM_INVALID_ARGUMENT", message, details)
}

function requiredText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw invalid(`"${field}" must be a string`)
  const text = value.trim()
  if (text === "") throw invalid(`"${field}" must not be empty`)
  if (text.length > max) throw invalid(`"${field}" is limited to ${max} characters (got ${text.length})`)
  return text
}

function requiredTaskId(value: unknown, field = "task_id"): string {
  if (typeof value !== "string" || value.trim() === "") throw invalid(`"${field}" must be a non-empty string`)
  return value.trim()
}

function requiredRevision(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 1) {
    throw invalid('"expected_revision" must be a positive integer')
  }
  return value
}

/** Normalize advisory workspace-relative write scopes; reject absolute and `..` paths. */
export function normalizeWriteScopes(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw invalid('"write_scopes" must be an array of workspace-relative path prefixes')
  if (value.length > MAX_SCOPE_ITEMS) throw invalid(`"write_scopes" is limited to ${MAX_SCOPE_ITEMS} entries`)
  const scopes: string[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== "string") throw invalid('"write_scopes" entries must be strings')
    let scope = raw.trim().replaceAll("\\", "/")
    while (scope.startsWith("./")) scope = scope.slice(2)
    scope = scope.replace(/\/{2,}/g, "/").replace(/\/+$/, "")
    if (scope === "" || scope === ".") throw invalid(`write scope ${JSON.stringify(raw)} is empty`)
    if (scope.length > MAX_SCOPE_LEN) throw invalid(`write scope is limited to ${MAX_SCOPE_LEN} characters`)
    if (scope.startsWith("/") || /^[A-Za-z]:/.test(scope) || scope.startsWith("~")) {
      throw invalid(`write scope ${JSON.stringify(raw)} must be relative to the workspace root`)
    }
    const segments = scope.split("/")
    if (segments.some((segment) => segment === ".." || segment === "." || segment === "")) {
      throw invalid(`write scope ${JSON.stringify(raw)} must not contain "." or ".." segments`)
    }
    if (hasControlOrGlob(scope)) {
      throw invalid(`write scope ${JSON.stringify(raw)} must be a plain path prefix, not a glob`)
    }
    if (!seen.has(scope)) {
      seen.add(scope)
      scopes.push(scope)
    }
  }
  return scopes
}

/** Normalize evidence references (short non-empty strings, deduplicated). */
export function normalizeEvidence(value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw invalid('"evidence" must be an array of non-empty references')
  if (value.length > MAX_EVIDENCE_ITEMS) throw invalid(`"evidence" is limited to ${MAX_EVIDENCE_ITEMS} entries`)
  const refs: string[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== "string") throw invalid('"evidence" entries must be strings')
    const ref = raw.trim()
    if (ref === "") throw invalid('"evidence" entries must not be empty')
    if (ref.length > MAX_EVIDENCE_REF)
      throw invalid(`an evidence reference is limited to ${MAX_EVIDENCE_REF} characters`)
    if (hasControl(ref)) throw invalid("an evidence reference must not contain control characters")
    if (!seen.has(ref)) {
      seen.add(ref)
      refs.push(ref)
    }
  }
  return refs
}

/** Any C0 control character or DEL. */
function hasControl(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/** Control characters or a glob metacharacter. */
function hasControlOrGlob(value: string): boolean {
  if (hasControl(value)) return true
  for (const character of value) {
    if (character === "*" || character === "?" || character === "[" || character === "]") return true
  }
  return false
}

function booleanField(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "boolean") throw invalid(`"${field}" must be a boolean`)
  return value
}

/** Validate and normalize `blocked_by` against the board (no self-reference, no missing/deleted tasks). */
export function normalizeBlockedBy(state: TeamState, value: unknown, selfId?: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw invalid('"blocked_by" must be an array of task ids')
  if (value.length > MAX_BLOCKERS) throw invalid(`"blocked_by" is limited to ${MAX_BLOCKERS} entries`)
  const blockers: string[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (typeof raw !== "string" || raw.trim() === "") throw invalid('"blocked_by" entries must be non-empty task ids')
    const id = raw.trim()
    if (id === selfId)
      throw new TeamError("TEAM_TASK_DEPENDENCY_CYCLE", `task "${id}" cannot depend on itself`, { taskId: id })
    if (seen.has(id)) continue
    seen.add(id)
    const target = state.tasks.find((task) => task.id === id)
    if (target === undefined || target.status === "deleted" || isBookkeepingTask(target)) {
      throw new TeamError("TEAM_TASK_NOT_FOUND", `blocked_by task "${id}" was not found`, { taskId: id })
    }
    blockers.push(id)
  }
  return blockers
}

/** Throw TEAM_TASK_DEPENDENCY_CYCLE when `candidate`'s blockers reach `candidate` again. */
function assertNoCycle(state: TeamState, candidate: TeamTaskSnapshot): void {
  const edges = new Map<string, readonly string[]>()
  for (const task of state.tasks) {
    edges.set(task.id, task.id === candidate.id ? candidate.blockedBy : task.blockedBy)
  }
  edges.set(candidate.id, candidate.blockedBy)
  const stack = [...candidate.blockedBy]
  const visited = new Set<string>()
  while (stack.length > 0) {
    const current = stack.pop() as string
    if (current === candidate.id) {
      throw new TeamError(
        "TEAM_TASK_DEPENDENCY_CYCLE",
        `task "${candidate.id}" would create a dependency cycle through "${current}"`,
        { taskId: candidate.id },
      )
    }
    if (visited.has(current)) continue
    visited.add(current)
    for (const next of edges.get(current) ?? []) stack.push(next)
  }
}

// ---------------------------------------------------------------------------
// Derived views
// ---------------------------------------------------------------------------

/** A pending task whose blockers are all completed. */
export function taskReady(state: TeamState, task: TeamTaskSnapshot): boolean {
  if (task.status !== "pending") return false
  return task.blockedBy.every((id) => state.tasks.find((candidate) => candidate.id === id)?.status === "completed")
}

/** `true` when an in_progress task's lease has elapsed at `now`. */
export function isLeaseExpired(task: TeamTaskSnapshot, now: number): boolean {
  return task.status === "in_progress" && task.leaseUntil !== undefined && task.leaseUntil <= now
}

/** Prefix overlap of two normalized workspace-relative scopes. */
export function scopesOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

/** Advisory warning texts for scopes of `task` that overlap another in_progress task. */
export function writeScopeWarnings(state: TeamState, task: TeamTaskSnapshot): string[] {
  if (task.status !== "pending" && task.status !== "in_progress") return []
  const warnings: string[] = []
  for (const other of state.tasks) {
    if (other.id === task.id || other.status !== "in_progress") continue
    for (const mine of task.writeScopes) {
      for (const theirs of other.writeScopes) {
        if (scopesOverlap(mine, theirs)) {
          warnings.push(`write scope "${mine}" overlaps in_progress task ${other.id} (${theirs})`)
        }
      }
    }
  }
  return warnings
}

export function projectTaskView(state: TeamState, task: TeamTaskSnapshot, now: number): TeamTaskView {
  return {
    id: task.id,
    revision: task.revision,
    subject: task.subject,
    description: task.description,
    status: task.status,
    ...(task.ownerId === undefined ? {} : { ownerId: task.ownerId }),
    ...(task.ownerName === undefined ? {} : { ownerName: task.ownerName }),
    ...(task.ownerId === undefined ? {} : { owner: task.ownerName ?? task.ownerId }),
    blockedBy: task.blockedBy,
    writeScopes: task.writeScopes,
    evidenceRequired: task.evidenceRequired,
    evidence: task.evidence,
    ...(task.leaseUntil === undefined ? {} : { leaseUntil: task.leaseUntil }),
    generation: task.generation,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    ready: taskReady(state, task),
    leaseExpired: isLeaseExpired(task, now),
    writeScopeWarnings: writeScopeWarnings(state, task),
  }
}

/**
 * Unread accepted messages addressed to `sessionID`, oldest first. A `queued`
 * message still in flight is not returned: the sender's request_id retry heals
 * an orphan queued message, and the delivery finalization moves it to
 * `accepted`, so the content is never returned twice.
 */
export function inboxFor(state: TeamState, sessionID: string, limit = 50): TeamMessageSnapshot[] {
  return state.messages.filter((message) => message.toId === sessionID && message.state === "accepted").slice(0, limit)
}

/** Count of unread (queued|accepted) messages for one recipient. */
export function pendingMessageCount(state: TeamState, toId: string): number {
  let count = 0
  for (const message of state.messages) {
    if (message.toId === toId && (message.state === "queued" || message.state === "accepted")) count += 1
  }
  return count
}

/** Coordination counters and inbox telemetry derived from the projected state. */
export interface TeamTelemetry {
  /** Claim attempts rejected because another member held a live lease. */
  readonly claimCollisions: number
  /** Expired-lease tasks reclaimed by a claim on CAS. */
  readonly staleLeaseReclaims: number
  /** Delivered messages (`accepted` or `read`). */
  readonly wakes: number
  /**
   * Delivered messages that repeated the same sender → recipient text while an
   * earlier copy had already been delivered, read or unread (a repeat that
   * slipped past `request_id` deduplication; a repeat after a read is still
   * observable).
   */
  readonly duplicateWakes: number
  /** `duplicateWakes / wakes`, or `null` when no wake was recorded. */
  readonly duplicateWakeRate: number | null
}

/**
 * Pure telemetry derivation from one projected Team state (the durable
 * ledger). Counters live in `state.counters`; wakes and duplicate wakes are
 * derived from the retained message snapshots: a delivered message is a
 * duplicate wake when any earlier delivered message has the same sender,
 * recipient and text, regardless of whether the earlier copy was read.
 */
export function deriveTeamTelemetry(state: TeamState): TeamTelemetry {
  const delivered = state.messages
    .filter((message) => message.state === "accepted" || message.state === "read")
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt || (messageNumber(a.id) ?? 0) - (messageNumber(b.id) ?? 0))
  let duplicateWakes = 0
  for (let index = 0; index < delivered.length; index += 1) {
    const current = delivered[index] as TeamMessageSnapshot
    const duplicate = delivered
      .slice(0, index)
      .some(
        (previous) =>
          previous.fromId === current.fromId && previous.toId === current.toId && previous.text === current.text,
      )
    if (duplicate) duplicateWakes += 1
  }
  const counters = state.counters ?? EMPTY_COUNTERS
  return {
    claimCollisions: counters.claimCollisions,
    staleLeaseReclaims: counters.staleLeaseReclaims,
    wakes: delivered.length,
    duplicateWakes,
    duplicateWakeRate: delivered.length > 0 ? duplicateWakes / delivered.length : null,
  }
}

// ---------------------------------------------------------------------------
// Task commands
// ---------------------------------------------------------------------------

export interface CreateTaskInput {
  readonly subject: unknown
  readonly description: unknown
  readonly blockedBy?: unknown
  readonly writeScopes?: unknown
  readonly evidenceRequired?: unknown
}

/** Plan one new pending unowned task (`task-<n>`, revision 1). */
export function createTaskSnapshot(
  state: TeamState,
  input: CreateTaskInput,
  now: number,
  limits: TeamLimits,
): TeamTaskSnapshot {
  const active = state.tasks.filter((task) => task.status !== "deleted" && !isBookkeepingTask(task)).length
  if (active >= limits.maxTasks) {
    throw new TeamError("TEAM_TASK_LIMIT", `Team task limit ${limits.maxTasks} reached`, { maxTasks: limits.maxTasks })
  }
  const id = `task-${state.nextTaskNumber}`
  const snapshot: TeamTaskSnapshot = {
    id,
    revision: 1,
    subject: requiredText(input.subject, "subject", MAX_SUBJECT),
    description: requiredText(input.description, "description", MAX_DESCRIPTION),
    status: "pending",
    blockedBy: normalizeBlockedBy(state, input.blockedBy),
    writeScopes: normalizeWriteScopes(input.writeScopes),
    evidenceRequired: booleanField(input.evidenceRequired, "evidence_required") ?? limits.requireEvidence,
    evidence: [],
    generation: 0,
    createdAt: now,
    updatedAt: now,
  }
  assertNoCycle(state, snapshot)
  return snapshot
}

export interface UpdateTaskInput {
  readonly taskId: unknown
  readonly expectedRevision: unknown
  readonly action: unknown
  readonly subject?: unknown
  readonly description?: unknown
  readonly blockedBy?: unknown
  readonly writeScopes?: unknown
  readonly evidenceRequired?: unknown
  readonly evidence?: unknown
  /** Resolved reassign target; `null` unassigns. Only consulted for `reassign`. */
  readonly reassignTo?: { readonly id: string; readonly name: string } | null
}

type TaskPatch = { -readonly [K in keyof TeamTaskSnapshot]?: TeamTaskSnapshot[K] }

/**
 * Apply one compare-and-set task command and return the next snapshot.
 * Checks run in a fixed order: task exists (not deleted) → revision → action
 * authorization → state transition → field validation.
 */
export function applyTaskAction(
  state: TeamState,
  caller: TeamCaller,
  input: UpdateTaskInput,
  now: number,
  limits: TeamLimits,
  evidenceCheck?: (evidence: readonly string[]) => string | undefined,
): TeamTaskSnapshot {
  const taskId = requiredTaskId(input.taskId)
  const expectedRevision = requiredRevision(input.expectedRevision)
  const action = input.action
  if (typeof action !== "string" || !(TEAM_TASK_ACTIONS as readonly string[]).includes(action)) {
    throw invalid(`"action" must be one of: ${TEAM_TASK_ACTIONS.join(", ")}`)
  }
  const current = state.tasks.find((task) => task.id === taskId)
  if (current === undefined || isBookkeepingTask(current)) {
    throw new TeamError("TEAM_TASK_NOT_FOUND", `team task "${taskId}" not found`, { taskId })
  }
  if (current.status === "deleted") {
    throw new TeamError("TEAM_TASK_NOT_FOUND", `team task "${taskId}" was deleted`, { taskId })
  }
  if (current.revision !== expectedRevision) {
    throw new TeamError(
      "TEAM_TASK_STALE_REVISION",
      `team task "${taskId}" is at revision ${current.revision}, not ${expectedRevision}; re-read it before retrying`,
      { taskId, currentRevision: current.revision, expectedRevision },
    )
  }
  const ownerOrLead = current.ownerId === caller.id || caller.isLead
  const next = (patch: Partial<TeamTaskSnapshot>): TeamTaskSnapshot => ({
    ...current,
    ...patch,
    revision: current.revision + 1,
    updatedAt: now,
  })
  switch (action as TeamTaskAction) {
    case "claim": {
      if (current.status === "pending") {
        const blockers = current.blockedBy.filter(
          (id) => state.tasks.find((candidate) => candidate.id === id)?.status !== "completed",
        )
        if (blockers.length > 0) {
          throw new TeamError("TEAM_TASK_BLOCKED", `team task "${taskId}" is blocked by unfinished dependencies`, {
            taskId,
            blockedBy: blockers,
          })
        }
        return next({
          status: "in_progress",
          ownerId: caller.id,
          ownerName: caller.name,
          generation: current.generation + 1,
          leaseUntil: now + limits.leaseMs,
        })
      }
      if (current.status === "in_progress" && isLeaseExpired(current, now)) {
        // Reclaim of an expired lease: compare-and-set on the revision already
        // passed, so two reclaimers cannot both win.
        return next({
          ownerId: caller.id,
          ownerName: caller.name,
          generation: current.generation + 1,
          leaseUntil: now + limits.leaseMs,
        })
      }
      throw new TeamError(
        "TEAM_TASK_BLOCKED",
        current.status === "in_progress"
          ? `team task "${taskId}" is already owned by ${current.ownerName ?? current.ownerId} and its lease has not expired`
          : `team task "${taskId}" is ${current.status}, not claimable`,
        {
          taskId,
          status: current.status,
          ...(current.status === "in_progress" ? { reason: "lease_active" } : {}),
          ...(current.ownerId === undefined ? {} : { ownerId: current.ownerId }),
          ...(current.leaseUntil === undefined ? {} : { leaseUntil: current.leaseUntil }),
        },
      )
    }
    case "renew": {
      if (current.status !== "in_progress") {
        throw new TeamError("TEAM_TASK_INVALID_STATE", `team task "${taskId}" is ${current.status}, not in_progress`, {
          taskId,
          status: current.status,
        })
      }
      if (current.ownerId !== caller.id) {
        throw new TeamError("TEAM_FORBIDDEN", `only the owner may renew the lease of task "${taskId}"`, { taskId })
      }
      // Lease extension is a liveness signal, not a logical mutation: the CAS
      // revision stays unchanged so a background heartbeat never invalidates
      // the owner's next compare-and-set action on the task.
      return { ...current, leaseUntil: now + limits.leaseMs, updatedAt: now }
    }
    case "release": {
      if (current.status !== "in_progress") {
        throw new TeamError("TEAM_TASK_INVALID_STATE", `team task "${taskId}" is ${current.status}, not in_progress`, {
          taskId,
          status: current.status,
        })
      }
      if (!ownerOrLead)
        throw new TeamError("TEAM_FORBIDDEN", `only the owner or the lead may release task "${taskId}"`, { taskId })
      return next({ status: "pending", ownerId: undefined, ownerName: undefined, leaseUntil: undefined, evidence: [] })
    }
    case "complete": {
      if (current.status !== "in_progress") {
        throw new TeamError("TEAM_TASK_INVALID_STATE", `team task "${taskId}" is ${current.status}, not in_progress`, {
          taskId,
          status: current.status,
        })
      }
      // The lead never completes a member-claimed task: an in-progress task
      // owned by another session may only be completed by that owner (review
      // with get/list; reassign or release instead). Lead own/unowned tasks stay
      // completable.
      if (current.ownerId !== caller.id && !(caller.isLead && current.ownerId === undefined)) {
        const memberClaimed = current.ownerId !== undefined && caller.isLead
        throw new TeamError(
          "TEAM_FORBIDDEN",
          memberClaimed
            ? `the lead never completes a task claimed by ${current.ownerName ?? current.ownerId}; task "${taskId}" is completed by its owner (reassign or release it instead)`
            : `only the owner may complete task "${taskId}"`,
          { taskId, ...(current.ownerId === undefined ? {} : { ownerId: current.ownerId }) },
        )
      }
      const added = normalizeEvidence(input.evidence)
      const merged: string[] = []
      for (const ref of [...current.evidence, ...added]) if (!merged.includes(ref)) merged.push(ref)
      if ((current.evidenceRequired || limits.requireEvidence) && merged.length === 0) {
        throw new TeamError(
          "TEAM_EVIDENCE_REQUIRED",
          `task "${taskId}" requires evidence before it can be completed (pass evidence: ["snapshot:<sha256>" | "report:<schema>/v1" | "test:<name>" | "diff:<ref>"])`,
          { taskId },
        )
      }
      if (evidenceCheck !== undefined && merged.length > 0 && (current.evidenceRequired || limits.requireEvidence)) {
        const refused = evidenceCheck(merged)
        if (refused !== undefined) throw new TeamError("TEAM_EVIDENCE_REQUIRED", refused, { taskId, evidence: merged })
      }
      return next({ status: "completed", evidence: merged, leaseUntil: undefined })
    }
    case "reopen": {
      if (current.status !== "completed") {
        throw new TeamError(
          "TEAM_TASK_INVALID_STATE",
          `team task "${taskId}" is ${current.status}, only a completed task can be reopened`,
          {
            taskId,
            status: current.status,
          },
        )
      }
      if (!ownerOrLead)
        throw new TeamError("TEAM_FORBIDDEN", `only the owner or the lead may reopen task "${taskId}"`, { taskId })
      return next({ status: "pending", ownerId: undefined, ownerName: undefined, leaseUntil: undefined, evidence: [] })
    }
    case "edit": {
      if (current.status === "completed") {
        throw new TeamError("TEAM_TASK_INVALID_STATE", `team task "${taskId}" is completed; reopen it before editing`, {
          taskId,
          status: current.status,
        })
      }
      if (!ownerOrLead)
        throw new TeamError("TEAM_FORBIDDEN", `only the owner or the lead may edit task "${taskId}"`, { taskId })
      const patch: TaskPatch = {}
      if (input.subject !== undefined) patch.subject = requiredText(input.subject, "subject", MAX_SUBJECT)
      if (input.description !== undefined)
        patch.description = requiredText(input.description, "description", MAX_DESCRIPTION)
      if (input.writeScopes !== undefined) patch.writeScopes = normalizeWriteScopes(input.writeScopes)
      const evidenceRequired = booleanField(input.evidenceRequired, "evidence_required")
      if (evidenceRequired !== undefined) patch.evidenceRequired = evidenceRequired
      if (input.blockedBy !== undefined) {
        const blockedBy = normalizeBlockedBy(state, input.blockedBy, current.id)
        const candidate: TeamTaskSnapshot = { ...current, ...patch, blockedBy }
        assertNoCycle(state, candidate)
        patch.blockedBy = blockedBy
      }
      return next(patch)
    }
    case "set_dependencies": {
      if (current.status === "completed") {
        throw new TeamError(
          "TEAM_TASK_INVALID_STATE",
          `team task "${taskId}" is completed; reopen it before editing dependencies`,
          {
            taskId,
            status: current.status,
          },
        )
      }
      if (!ownerOrLead) {
        throw new TeamError("TEAM_FORBIDDEN", `only the owner or the lead may set dependencies of task "${taskId}"`, {
          taskId,
        })
      }
      const blockedBy = normalizeBlockedBy(state, input.blockedBy ?? [], current.id)
      assertNoCycle(state, { ...current, blockedBy })
      return next({ blockedBy })
    }
    case "reassign": {
      if (!caller.isLead)
        throw new TeamError("TEAM_FORBIDDEN", `only the team lead may reassign task "${taskId}"`, { taskId })
      if (current.status === "completed") {
        throw new TeamError(
          "TEAM_TASK_INVALID_STATE",
          `team task "${taskId}" is completed; reopen it before reassigning`,
          {
            taskId,
            status: current.status,
          },
        )
      }
      const target = input.reassignTo ?? null
      if (target === null) {
        return next({ status: "pending", ownerId: undefined, ownerName: undefined, leaseUntil: undefined })
      }
      // S5: the lead cannot bypass the owner-only `complete` rule by
      // reassigning a member-claimed task to itself while the owner's lease is
      // still live (after lease expiry, or after an explicit release to the
      // pool, the lead may take it over).
      if (
        target.id === caller.id &&
        current.ownerId !== undefined &&
        current.ownerId !== caller.id &&
        !isLeaseExpired(current, now)
      ) {
        throw new TeamError(
          "TEAM_FORBIDDEN",
          `the lead cannot reassign a task claimed by ${current.ownerName ?? current.ownerId} to itself while its lease is live; wait for the lease to expire or release it to the pool`,
          {
            taskId,
            ownerId: current.ownerId,
            ...(current.leaseUntil === undefined ? {} : { leaseUntil: current.leaseUntil }),
          },
        )
      }
      return next({
        status: "in_progress",
        ownerId: target.id,
        ownerName: target.name,
        generation: current.generation + 1,
        leaseUntil: now + limits.leaseMs,
      })
    }
    case "delete": {
      if (!ownerOrLead)
        throw new TeamError("TEAM_FORBIDDEN", `only the owner or the lead may delete task "${taskId}"`, { taskId })
      return next({ status: "deleted", leaseUntil: undefined })
    }
  }
  throw invalid(`unsupported action ${JSON.stringify(action)}`)
}

/** Task event for one next snapshot. */
export function taskEvent(task: TeamTaskSnapshot): TeamEvent {
  return { kind: "task", task }
}

// ---------------------------------------------------------------------------
// Inbox commands
// ---------------------------------------------------------------------------

export interface PlanMessageInput {
  readonly from: TeamCaller
  readonly to: { readonly id: string; readonly name: string }
  readonly text: unknown
  readonly requestId: unknown
}

export interface PlannedMessage {
  /** Existing message when `request_id` repeats an identical send. */
  readonly existing?: TeamMessageSnapshot
  /** `true` when the existing message snapshot is still retained in `state.messages`. */
  readonly retained?: boolean
  /** New queued snapshot to append when `existing` is absent. */
  readonly snapshot?: TeamMessageSnapshot
}

/** Plan one direct message: validate, deduplicate by `request_id`, enforce the pending cap. */
export function planMessage(
  state: TeamState,
  input: PlanMessageInput,
  now: number,
  limits: TeamLimits,
): PlannedMessage {
  if (typeof input.text !== "string") throw invalid('"text" must be a string')
  // Reject oversized raw input before trim/encode: in UTF-8 one UTF-16 code
  // unit is at least one byte, so a raw string longer than the byte limit can
  // never pass; this keeps hostile huge arguments O(1).
  if (input.text.length > limits.maxMessageBytes) {
    throw invalid(`"text" exceeds the ${limits.maxMessageBytes}-byte message limit (got ${input.text.length} chars)`)
  }
  const text = requiredText(input.text, "text", Number.MAX_SAFE_INTEGER)
  const bytes = new TextEncoder().encode(text).length
  if (bytes > limits.maxMessageBytes) {
    throw invalid(`"text" exceeds the ${limits.maxMessageBytes}-byte message limit (got ${bytes})`)
  }
  let requestId: string | undefined
  if (input.requestId !== undefined && input.requestId !== null) {
    if (typeof input.requestId !== "string" || !REQUEST_ID_PATTERN.test(input.requestId)) {
      throw invalid('"request_id" must match [a-zA-Z0-9._:-]{1,128}')
    }
    requestId = input.requestId
    const textHash = textHashOf(text)
    const matchesRecord = (record: TeamRequestRecord): boolean =>
      record.requestId === requestId && record.fromId === input.from.id && record.toId === input.to.id
    const matchesMessage = (message: TeamMessageSnapshot): boolean =>
      message.requestId === requestId && message.fromId === input.from.id && message.toId === input.to.id
    const priorRecord = (state.requests ?? []).find(matchesRecord)
    const priorMessage = state.messages.find(matchesMessage)
    if (priorRecord !== undefined || priorMessage !== undefined) {
      const sameText =
        priorRecord !== undefined
          ? priorRecord.textHash === textHash
          : (priorMessage as TeamMessageSnapshot).text === text
      if (!sameText) {
        throw new TeamError("TEAM_REQUEST_CONFLICT", `request_id "${requestId}" was already used with different text`, {
          requestId,
          messageId: priorRecord?.messageId ?? priorMessage?.id,
        })
      }
      const existing = priorMessage ?? (priorRecord === undefined ? undefined : tombstoneFromRequest(priorRecord))
      if (existing !== undefined) return { existing, retained: priorMessage !== undefined }
    }
  }
  const pending = pendingMessageCount(state, input.to.id)
  if (pending >= limits.maxPendingMessagesPerMember) {
    throw new TeamError(
      "TEAM_MESSAGE_LIMIT",
      `inbox of ${input.to.name} already holds ${pending} unread messages (limit ${limits.maxPendingMessagesPerMember})`,
      { to: input.to.id, pending, limit: limits.maxPendingMessagesPerMember },
    )
  }
  const snapshot: TeamMessageSnapshot = {
    id: `msg-${state.nextMessageNumber}`,
    revision: 1,
    fromId: input.from.id,
    fromName: input.from.name,
    toId: input.to.id,
    toName: input.to.name,
    text,
    ...(requestId === undefined ? {} : { requestId }),
    state: "queued",
    createdAt: now,
    updatedAt: now,
  }
  return { snapshot }
}

/**
 * Next snapshot of one message after a state transition. `read` is terminal: a
 * late delivery finalization never moves it to `accepted`/`failed`/`queued` and
 * never bumps its revision. A repeated `failed` transition with a new error
 * still bumps the revision so the retry outcome is recorded; a successful
 * transition clears a stale delivery error.
 */
export function transitionMessage(
  current: TeamMessageSnapshot,
  state: TeamMessageState,
  now: number,
  error?: string,
  maybeDelivered = false,
): TeamMessageSnapshot {
  if (current.state === "read") return current
  const wantsFlag = state === "failed" && maybeDelivered
  if (
    current.state === state &&
    (error === undefined || error === current.error) &&
    Boolean(current.maybeDelivered) === wantsFlag
  )
    return current
  const next: { -readonly [K in keyof TeamMessageSnapshot]: TeamMessageSnapshot[K] } = {
    ...current,
    revision: current.revision + 1,
    state,
    updatedAt: now,
  }
  delete next.error
  delete next.maybeDelivered
  if (error !== undefined) next.error = error
  if (wantsFlag) next.maybeDelivered = true
  return next
}

// ---------------------------------------------------------------------------
// Ledger document decoding (used by the ledger before rebuilding state)
// ---------------------------------------------------------------------------

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string")
}

function decodeTask(value: unknown): TeamTaskSnapshot | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (
    typeof record.id !== "string" ||
    (taskNumber(record.id) === undefined && autoTaskNumber(record.id) === undefined)
  ) {
    return undefined
  }
  if (!isFiniteNumber(record.revision) || record.revision < 1) return undefined
  if (typeof record.subject !== "string" || typeof record.description !== "string") return undefined
  if (typeof record.status !== "string" || !(TEAM_TASK_STATUSES as readonly string[]).includes(record.status))
    return undefined
  if (!isStringArray(record.blockedBy) || !isStringArray(record.writeScopes) || !isStringArray(record.evidence))
    return undefined
  if (typeof record.evidenceRequired !== "boolean") return undefined
  if (!isFiniteNumber(record.generation) || !isFiniteNumber(record.createdAt) || !isFiniteNumber(record.updatedAt))
    return undefined
  if (record.ownerId !== undefined && typeof record.ownerId !== "string") return undefined
  if (record.ownerName !== undefined && typeof record.ownerName !== "string") return undefined
  if (record.leaseUntil !== undefined && !isFiniteNumber(record.leaseUntil)) return undefined
  // Internal auto-task markers are decoded leniently: unknown/invalid values are
  // treated as absent so old or future ledger documents stay readable.
  const origin =
    record.origin === "main" || record.origin === "session" ? (record.origin as "main" | "session") : undefined
  const sessionID = typeof record.sessionID === "string" && record.sessionID !== "" ? record.sessionID : undefined
  const goalLinked = record.goalLinked === true ? true : undefined
  return {
    id: record.id,
    revision: record.revision,
    subject: record.subject,
    description: record.description,
    status: record.status as TeamTaskStatus,
    ...(record.ownerId === undefined ? {} : { ownerId: record.ownerId }),
    ...(record.ownerName === undefined ? {} : { ownerName: record.ownerName }),
    blockedBy: record.blockedBy,
    writeScopes: record.writeScopes,
    evidenceRequired: record.evidenceRequired,
    evidence: record.evidence,
    ...(record.leaseUntil === undefined ? {} : { leaseUntil: record.leaseUntil }),
    generation: record.generation,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(origin === undefined ? {} : { origin }),
    ...(sessionID === undefined ? {} : { sessionID }),
    ...(goalLinked === undefined ? {} : { goalLinked }),
  }
}

function decodeMessage(value: unknown): TeamMessageSnapshot | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.id !== "string" || messageNumber(record.id) === undefined) return undefined
  if (!isFiniteNumber(record.revision) || record.revision < 1) return undefined
  if (typeof record.fromId !== "string" || typeof record.fromName !== "string") return undefined
  if (typeof record.toId !== "string" || typeof record.toName !== "string") return undefined
  if (typeof record.text !== "string") return undefined
  if (typeof record.state !== "string" || !["queued", "accepted", "failed", "read"].includes(record.state))
    return undefined
  if (!isFiniteNumber(record.createdAt) || !isFiniteNumber(record.updatedAt)) return undefined
  if (record.requestId !== undefined && typeof record.requestId !== "string") return undefined
  if (record.error !== undefined && typeof record.error !== "string") return undefined
  if (record.maybeDelivered !== undefined && typeof record.maybeDelivered !== "boolean") return undefined
  return {
    id: record.id,
    revision: record.revision,
    fromId: record.fromId,
    fromName: record.fromName,
    toId: record.toId,
    toName: record.toName,
    text: record.text,
    ...(record.requestId === undefined ? {} : { requestId: record.requestId }),
    state: record.state as TeamMessageState,
    ...(record.error === undefined ? {} : { error: record.error }),
    ...(record.maybeDelivered === undefined ? {} : { maybeDelivered: record.maybeDelivered }),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  }
}

/**
 * Decode one registry record. Compact tombstones are the current shape; legacy
 * v1 checkpoints that stored full message snapshots in `requests` migrate to a
 * compact tombstone (hash computed once from their text).
 */
function decodeRequestRecord(value: unknown): TeamRequestRecord | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (record.messageId === undefined && typeof record.id === "string" && typeof record.text === "string") {
    const legacy = decodeMessage(value)
    if (legacy === undefined || legacy.requestId === undefined) return undefined
    return nextRequestRecord(undefined, legacy)
  }
  if (typeof record.requestId !== "string" || record.requestId === "") return undefined
  if (typeof record.fromId !== "string" || typeof record.toId !== "string") return undefined
  if (typeof record.messageId !== "string" || messageNumber(record.messageId) === undefined) return undefined
  if (typeof record.textHash !== "string" || !/^[0-9a-f]{64}$/.test(record.textHash)) return undefined
  if (typeof record.state !== "string" || !["queued", "accepted", "failed", "read"].includes(record.state))
    return undefined
  if (!isFiniteNumber(record.revision) || record.revision < 1) return undefined
  if (typeof record.fromName !== "string" || typeof record.toName !== "string") return undefined
  if (!isFiniteNumber(record.createdAt) || !isFiniteNumber(record.updatedAt)) return undefined
  if (record.error !== undefined && typeof record.error !== "string") return undefined
  if (record.maybeDelivered !== undefined && typeof record.maybeDelivered !== "boolean") return undefined
  return {
    requestId: record.requestId,
    fromId: record.fromId,
    toId: record.toId,
    messageId: record.messageId,
    textHash: record.textHash,
    state: record.state as TeamMessageState,
    revision: record.revision,
    fromName: record.fromName,
    toName: record.toName,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    ...(record.error === undefined ? {} : { error: record.error }),
    ...(record.maybeDelivered === undefined ? {} : { maybeDelivered: record.maybeDelivered }),
  }
}

function decodeState(value: unknown, rootId: string): TeamState | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (typeof record.enabled !== "boolean" && record.enabled !== undefined) return undefined
  if (!isFiniteNumber(record.nextTaskNumber) || record.nextTaskNumber < 1) return undefined
  if (record.nextAutoNumber !== undefined && (!isFiniteNumber(record.nextAutoNumber) || record.nextAutoNumber < 1)) {
    return undefined
  }
  if (!isFiniteNumber(record.nextMessageNumber) || record.nextMessageNumber < 1) return undefined
  if (!Array.isArray(record.tasks) || !Array.isArray(record.messages)) return undefined
  const tasks: TeamTaskSnapshot[] = []
  for (const raw of record.tasks) {
    const task = decodeTask(raw)
    if (task === undefined) return undefined
    tasks.push(task)
  }
  const messages: TeamMessageSnapshot[] = []
  for (const raw of record.messages) {
    const message = decodeMessage(raw)
    if (message === undefined) return undefined
    messages.push(message)
  }
  let counters: TeamCounters = EMPTY_COUNTERS
  if (record.counters !== undefined) {
    if (typeof record.counters !== "object" || record.counters === null || Array.isArray(record.counters)) {
      return undefined
    }
    const raw = record.counters as Record<string, unknown>
    if (!isFiniteNumber(raw.claimCollisions) || raw.claimCollisions < 0) return undefined
    if (!isFiniteNumber(raw.staleLeaseReclaims) || raw.staleLeaseReclaims < 0) return undefined
    counters = { claimCollisions: raw.claimCollisions, staleLeaseReclaims: raw.staleLeaseReclaims }
  }
  let requests: TeamRequestRecord[] = deriveRequestRegistry(messages)
  if (record.requests !== undefined) {
    if (!Array.isArray(record.requests)) return undefined
    requests = []
    for (const raw of record.requests) {
      const request = decodeRequestRecord(raw)
      if (request === undefined) return undefined
      requests.push(request)
    }
    if (requests.length > MAX_REQUEST_REGISTRY) requests = requests.slice(requests.length - MAX_REQUEST_REGISTRY)
  }
  return {
    rootId,
    enabled: record.enabled as boolean | undefined,
    nextTaskNumber: record.nextTaskNumber,
    nextAutoNumber: record.nextAutoNumber === undefined ? 1 : (record.nextAutoNumber as number),
    nextMessageNumber: record.nextMessageNumber,
    tasks,
    messages,
    requests,
    counters,
  }
}

function decodeEvent(value: unknown): TeamEvent | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (record.kind === "mode")
    return typeof record.enabled === "boolean" ? { kind: "mode", enabled: record.enabled } : undefined
  if (record.kind === "task") {
    const task = decodeTask(record.task)
    return task === undefined ? undefined : { kind: "task", task }
  }
  if (record.kind === "message") {
    const message = decodeMessage(record.message)
    return message === undefined ? undefined : { kind: "message", message }
  }
  if (record.kind === "metric") {
    return typeof record.name === "string" && (TEAM_METRIC_NAMES as readonly string[]).includes(record.name)
      ? { kind: "metric", name: record.name as TeamMetricName }
      : undefined
  }
  return undefined
}

/**
 * Decode a stored ledger document. Returns `undefined` for anything that is
 * not a structurally valid v1 document for `rootId`; the caller maps that to
 * `TEAM_STATE_CORRUPT` instead of guessing.
 */
export function decodeLogDocument(value: unknown, rootId: string): TeamLogDocument | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (record.v !== TEAM_LEDGER_VERSION) return undefined
  if (record.rootId !== rootId) return undefined
  if (!isFiniteNumber(record.seq) || record.seq < 0) return undefined
  if (record.writerId !== null && typeof record.writerId !== "string") return undefined
  if (!isFiniteNumber(record.writerSeenAt)) return undefined
  if (!isFiniteNumber(record.epoch) || record.epoch < 0) return undefined
  if (!Array.isArray(record.events)) return undefined
  let checkpoint: TeamCheckpoint | undefined
  if (record.checkpoint !== undefined) {
    if (typeof record.checkpoint !== "object" || record.checkpoint === null || Array.isArray(record.checkpoint))
      return undefined
    const raw = record.checkpoint as Record<string, unknown>
    if (!isFiniteNumber(raw.seq) || raw.seq < 0) return undefined
    const state = decodeState(raw.state, rootId)
    if (state === undefined) return undefined
    checkpoint = { seq: raw.seq, state }
  }
  const events: TeamLogEvent[] = []
  let lastSeq = checkpoint?.seq ?? 0
  for (const raw of record.events) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined
    const entry = raw as Record<string, unknown>
    if (!isFiniteNumber(entry.seq) || entry.seq <= lastSeq) return undefined
    if (!isFiniteNumber(entry.at)) return undefined
    const event = decodeEvent(entry.event)
    if (event === undefined) return undefined
    lastSeq = entry.seq
    events.push({ seq: entry.seq, at: entry.at, event })
  }
  if (lastSeq !== record.seq) return undefined
  return {
    v: TEAM_LEDGER_VERSION,
    rootId,
    seq: record.seq,
    writerId: record.writerId as string | null,
    writerSeenAt: record.writerSeenAt,
    epoch: record.epoch,
    ...(checkpoint === undefined ? {} : { checkpoint }),
    events,
  }
}
