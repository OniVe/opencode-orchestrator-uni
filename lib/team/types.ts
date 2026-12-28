/**
 * team/types — domain types, typed errors and constants of the Team core.
 *
 * The Team core is the durable shared task board and peer inbox of the kit.
 * It follows the DSH Agent Teams shape adapted to OpenCode V2: one Team is the
 * live session tree of its root Session (`rootId` is the root Session id),
 * tasks are whole versioned snapshots mutated compare-and-set, and every
 * durable change is an event in an append-only ledger per root.
 */

/** Storage key prefix of one root's Team ledger (`<prefix><encoded rootId>`). */
export const TEAM_LEDGER_KEY_PREFIX = "orchestrator.uni/team-ledger/v1/"

/** Session metadata key of the published Team telemetry block (`orchestrator.uni.team`). */
export const TEAM_METADATA_KEY = "orchestrator.uni.team"

/** Current ledger document version. */
export const TEAM_LEDGER_VERSION = 1

/** Durable task lifecycle. Deleted tasks stay as tombstones in the ledger. */
export type TeamTaskStatus = "pending" | "in_progress" | "completed" | "deleted"

/**
 * Internal provenance of an auto-created task: `"main"` is the root session's
 * main task (mirrors `/goal`), `"session"` is one delegated child session's
 * task. Never exposed in tool views or the board projection.
 */
export type TeamTaskOrigin = "main" | "session"

/** Task transitions accepted by `team_task_update`. */
export type TeamTaskAction =
  | "claim"
  | "release"
  | "renew"
  | "complete"
  | "reopen"
  | "edit"
  | "set_dependencies"
  | "reassign"
  | "delete"

export const TEAM_TASK_ACTIONS: readonly TeamTaskAction[] = [
  "claim",
  "release",
  "renew",
  "complete",
  "reopen",
  "edit",
  "set_dependencies",
  "reassign",
  "delete",
]

export const TEAM_TASK_STATUSES: readonly TeamTaskStatus[] = ["pending", "in_progress", "completed", "deleted"]

/** Durable message lifecycle in the peer inbox. */
export type TeamMessageState = "queued" | "accepted" | "failed" | "read"

/** Typed Team failure codes. A tool answer carries the code in its JSON body. */
export type TeamErrorCode =
  | "TEAM_DISABLED"
  | "TEAM_MODE_UNAVAILABLE"
  | "TEAM_INVALID_ARGUMENT"
  | "TEAM_TASK_NOT_FOUND"
  | "TEAM_TASK_BLOCKED"
  | "TEAM_TASK_INVALID_STATE"
  | "TEAM_TASK_STALE_REVISION"
  | "TEAM_TASK_LIMIT"
  | "TEAM_TASK_DEPENDENCY_CYCLE"
  | "TEAM_FORBIDDEN"
  | "TEAM_EVIDENCE_REQUIRED"
  | "TEAM_NOT_FOUND"
  | "TEAM_REQUEST_CONFLICT"
  | "TEAM_MESSAGE_LIMIT"
  | "TEAM_STATE_CORRUPT"
  | "TEAM_FENCED"
  | "TEAM_UNCONFIRMED"
  | "TEAM_UNAVAILABLE"
  | "TEAM_TIMEOUT"
  | "TEAM_ABORTED"
  | "TEAM_INTERNAL"

/** One typed Team failure: `code` is stable, `details` is JSON-safe context. */
export class TeamError extends Error {
  readonly code: TeamErrorCode
  readonly details?: Record<string, unknown>

  constructor(code: TeamErrorCode, message: string, details?: Record<string, unknown>) {
    super(message)
    this.name = "TeamError"
    this.code = code
    if (details !== undefined) this.details = details
  }
}

/** The living caller of a Team operation, resolved from the session tree. */
export interface TeamCaller {
  readonly id: string
  readonly name: string
  readonly isLead: boolean
}

/** Whole durable task snapshot; every mutation increments `revision`. */
export interface TeamTaskSnapshot {
  readonly id: string
  /** CAS revision: incremented by every logical mutation; lease-only extensions keep it. */
  readonly revision: number
  readonly subject: string
  readonly description: string
  readonly status: TeamTaskStatus
  readonly ownerId?: string
  readonly ownerName?: string
  readonly blockedBy: readonly string[]
  readonly writeScopes: readonly string[]
  readonly evidenceRequired: boolean
  readonly evidence: readonly string[]
  readonly leaseUntil?: number
  /** Incremented each time ownership is acquired, reassigned or reclaimed. */
  readonly generation: number
  readonly createdAt: number
  readonly updatedAt: number
  /** Internal origin marker; absent on explicitly created tasks. */
  readonly origin?: TeamTaskOrigin
  /** Internal child session id for `origin: "session"` tasks. */
  readonly sessionID?: string
  /** Internal marker: the main task mirrors a `/goal` and keeps its objective over renames. */
  readonly goalLinked?: boolean
}

/** Task view returned to tools: snapshot fields plus derived readiness/warnings. */
export interface TeamTaskView {
  readonly id: string
  readonly revision: number
  readonly subject: string
  readonly description: string
  readonly status: TeamTaskStatus
  readonly owner?: string
  readonly ownerId?: string
  readonly ownerName?: string
  readonly blockedBy: readonly string[]
  readonly writeScopes: readonly string[]
  readonly evidenceRequired: boolean
  readonly evidence: readonly string[]
  readonly leaseUntil?: number
  readonly generation: number
  readonly createdAt: number
  readonly updatedAt: number
  readonly ready: boolean
  readonly leaseExpired: boolean
  readonly writeScopeWarnings: readonly string[]
}

/** Whole durable inbox message snapshot; every state change increments `revision`. */
export interface TeamMessageSnapshot {
  readonly id: string
  readonly revision: number
  readonly fromId: string
  readonly fromName: string
  readonly toId: string
  readonly toName: string
  readonly text: string
  readonly requestId?: string
  readonly state: TeamMessageState
  readonly error?: string
  /**
   * Set when a delivery attempt timed out: the host call may have delivered
   * the message, so an at-most-once retry must not resend it.
   */
  readonly maybeDelivered?: boolean
  readonly createdAt: number
  readonly updatedAt: number
}

/**
 * Compact persistent tombstone of one `request_id` send. It never stores the
 * message text — only its SHA-256 — so the bounded registry (2048 records)
 * stays small regardless of message length.
 */
export interface TeamRequestRecord {
  readonly requestId: string
  readonly fromId: string
  readonly toId: string
  readonly messageId: string
  readonly textHash: string
  readonly state: TeamMessageState
  readonly revision: number
  readonly fromName: string
  readonly toName: string
  readonly createdAt: number
  readonly updatedAt: number
  readonly error?: string
  readonly maybeDelivered?: boolean
}

export type TeamEvent =
  | { readonly kind: "mode"; readonly enabled: boolean }
  | { readonly kind: "task"; readonly task: TeamTaskSnapshot }
  | { readonly kind: "message"; readonly message: TeamMessageSnapshot }
  | { readonly kind: "metric"; readonly name: TeamMetricName }

/** Durable coordination counters recorded as ledger metric events. */
export type TeamMetricName = "claim_collision" | "stale_lease_reclaim"

export const TEAM_METRIC_NAMES: readonly TeamMetricName[] = ["claim_collision", "stale_lease_reclaim"]

/** Durable coordination counters kept in the projected Team state. */
export interface TeamCounters {
  /** Claim attempts rejected because another member held a live lease. */
  readonly claimCollisions: number
  /** Expired-lease tasks reclaimed by a claim on CAS. */
  readonly staleLeaseReclaims: number
}

/** One ledger event with its monotonic per-root sequence number. */
export interface TeamLogEvent {
  readonly seq: number
  readonly at: number
  readonly event: TeamEvent
}

/** Projected Team state: the derived result of replaying the ledger. */
export interface TeamState {
  readonly rootId: string
  /** Explicit Team mode selection; `undefined` means no selection was saved. */
  readonly enabled: boolean | undefined
  /** Next explicit task number (`task-<n>`); bookkeeping tasks never consume it. */
  readonly nextTaskNumber: number
  /** Next bookkeeping task number (`auto-main-<n>` / `auto-session-<n>`). */
  readonly nextAutoNumber: number
  readonly nextMessageNumber: number
  readonly tasks: readonly TeamTaskSnapshot[]
  readonly messages: readonly TeamMessageSnapshot[]
  /**
   * Persistent bounded request_id registry, keyed by (fromId, toId, requestId)
   * and independent of message retention (`maxMessagesKept`). Holds the last
   * compact tombstone (text hash, never the text) of every request_id send
   * (FIFO cap 2048) so idempotency survives message eviction and checkpoint/restart.
   */
  readonly requests: readonly TeamRequestRecord[]
  readonly counters: TeamCounters
}

/** Compaction checkpoint: full state at `seq`; events after it are the suffix. */
export interface TeamCheckpoint {
  readonly seq: number
  readonly state: TeamState
}

/** One root's stored append-only ledger document. */
export interface TeamLogDocument {
  readonly v: typeof TEAM_LEDGER_VERSION
  readonly rootId: string
  readonly seq: number
  /** Fencing: the single writer currently owning the root. */
  readonly writerId: string | null
  readonly writerSeenAt: number
  readonly epoch: number
  readonly checkpoint?: TeamCheckpoint
  readonly events: readonly TeamLogEvent[]
}

/** A team member derived from the session tree at query time. */
export interface TeamMember {
  readonly name: string
  readonly sessionID: string
  readonly role: "lead" | "member"
  readonly agent?: string
  readonly parentID?: string
  /** Session title for display; omitted when empty or unavailable. */
  readonly title?: string
}
