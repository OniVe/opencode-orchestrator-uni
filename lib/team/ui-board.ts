/**
 * team/ui-board — read-only projection of the Team task board for the Desktop
 * `getTeam` RPC (`orchestrator.uni`).
 *
 * The board is derived from one `TeamService.boardSnapshot` call on every
 * request: one root/member resolution plus one ledger read, so mode, tasks,
 * counts, telemetry and members come from the same state. `available: false`
 * means Team is not part of the active mode layer (`light`); an active Team
 * layer whose storage is missing throws and answers `team_error` instead.
 * Nothing here mutates the ledger; the RPC output shape is pinned by
 * `TEAM_BOARD_JSON_SCHEMA`.
 */
import type { PluginMode } from "../plugin-mode"
import type { TeamService } from "./service"
import type { TeamTaskStatus } from "./types"

/** One task entry shown on the Desktop Team board. */
export interface TeamBoardTask {
  readonly id: string
  readonly subject: string
  readonly description: string
  readonly status: TeamTaskStatus
  readonly owner: string
  readonly revision: number
  readonly blockedBy: string[]
  readonly writeScopes: string[]
  readonly ready: boolean
  readonly leaseExpired: boolean
  readonly leaseUntil: number
  readonly evidenceRequired: boolean
  readonly evidence: string[]
  readonly updatedAt: number
}

/** One Team member derived from the live session tree. */
export interface TeamBoardMember {
  readonly name: string
  readonly sessionID: string
  readonly role: "lead" | "member"
  readonly agent: string
  readonly current: boolean
  readonly active: boolean
  readonly lastActiveAt: number
  readonly title: string
}

/** Task counts by status of the caller's root. */
export interface TeamBoardCounts {
  pending: number
  in_progress: number
  completed: number
  deleted: number
}

/** Coordination telemetry of the caller's root (duplicateWakeRate is 0 without wakes). */
export interface TeamBoardTelemetry {
  claimCollisions: number
  staleLeaseReclaims: number
  wakes: number
  duplicateWakes: number
  duplicateWakeRate: number
}

/** Read-only board returned by `orchestrator.uni.getTeam`. */
export interface TeamBoard {
  available: boolean
  enabled: boolean
  root: string
  tasks: TeamBoardTask[]
  total: number
  members: TeamBoardMember[]
  counts: TeamBoardCounts
  telemetry: TeamBoardTelemetry
}

const TEAM_TASK_STATUS_VALUES = ["pending", "in_progress", "completed", "deleted"] as const

const TASK_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "subject",
    "description",
    "status",
    "owner",
    "revision",
    "blockedBy",
    "writeScopes",
    "ready",
    "leaseExpired",
    "leaseUntil",
    "evidenceRequired",
    "evidence",
    "updatedAt",
  ],
  properties: {
    id: { type: "string" },
    subject: { type: "string" },
    description: { type: "string" },
    status: { type: "string", enum: [...TEAM_TASK_STATUS_VALUES] },
    owner: { type: "string" },
    revision: { type: "integer" },
    blockedBy: { type: "array", items: { type: "string" } },
    writeScopes: { type: "array", items: { type: "string" } },
    ready: { type: "boolean" },
    leaseExpired: { type: "boolean" },
    leaseUntil: { type: "integer" },
    evidenceRequired: { type: "boolean" },
    evidence: { type: "array", items: { type: "string" } },
    updatedAt: { type: "integer" },
  },
} as const

const MEMBER_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["name", "sessionID", "role", "agent", "current", "active", "lastActiveAt", "title"],
  properties: {
    name: { type: "string" },
    sessionID: { type: "string" },
    role: { type: "string", enum: ["lead", "member"] },
    agent: { type: "string" },
    current: { type: "boolean" },
    active: { type: "boolean" },
    lastActiveAt: { type: "integer" },
    title: { type: "string" },
  },
} as const

const COUNTS_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["pending", "in_progress", "completed", "deleted"],
  properties: {
    pending: { type: "integer" },
    in_progress: { type: "integer" },
    completed: { type: "integer" },
    deleted: { type: "integer" },
  },
} as const

const TELEMETRY_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["claimCollisions", "staleLeaseReclaims", "wakes", "duplicateWakes", "duplicateWakeRate"],
  properties: {
    claimCollisions: { type: "integer" },
    staleLeaseReclaims: { type: "integer" },
    wakes: { type: "integer" },
    duplicateWakes: { type: "integer" },
    duplicateWakeRate: { type: "number" },
  },
} as const

/** Strict JSON Schema (draft 2020-12) of the `getTeam` RPC output. */
export const TEAM_BOARD_JSON_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  type: "object",
  additionalProperties: false,
  required: ["available", "enabled", "root", "tasks", "total", "members", "counts", "telemetry"],
  properties: {
    available: { type: "boolean" },
    enabled: { type: "boolean" },
    root: { type: "string" },
    tasks: { type: "array", items: TASK_JSON_SCHEMA },
    total: { type: "integer" },
    members: { type: "array", items: MEMBER_JSON_SCHEMA },
    counts: COUNTS_JSON_SCHEMA,
    telemetry: TELEMETRY_JSON_SCHEMA,
  },
} as const

/** Board returned when Team is not part of the active mode layer (e.g. `light`). */
export function emptyTeamBoard(): TeamBoard {
  return {
    available: false,
    enabled: false,
    root: "",
    tasks: [],
    total: 0,
    members: [],
    counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
    telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: 0 },
  }
}

/** Longest accepted `getTeam` session id. */
export const TEAM_SESSION_ID_MAX_LENGTH = 512

/** Validation message for the `getTeam` session id, or `undefined` when valid. */
export function teamSessionIDError(sessionID: unknown): string | undefined {
  if (typeof sessionID !== "string" || sessionID.trim() === "") return "sessionID must be a non-empty string"
  if (sessionID.length > TEAM_SESSION_ID_MAX_LENGTH) {
    return `sessionID must be at most ${TEAM_SESSION_ID_MAX_LENGTH} characters`
  }
  return undefined
}

function countOf(tasks: Readonly<Record<string, number>>, status: TeamTaskStatus): number {
  const value = tasks[status]
  return typeof value === "number" && Number.isFinite(value) ? value : 0
}

/**
 * Build the read-only board for one session from the active Team service.
 * A missing service (`light`) answers the empty unavailable board; an invalid
 * session id or an active service without storage throws. Never mutates the
 * ledger or the Team mode.
 */
export async function buildTeamBoard(
  service: TeamService | undefined,
  sessionID: string,
  signal?: AbortSignal,
  modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>,
): Promise<TeamBoard> {
  const invalid = teamSessionIDError(sessionID)
  if (invalid !== undefined) throw new Error(invalid)
  if (service === undefined) return emptyTeamBoard()
  if (modeOf !== undefined) {
    let mode: PluginMode | undefined
    try {
      mode = await modeOf(sessionID)
    } catch {
      mode = undefined
    }
    if (mode === "light") return emptyTeamBoard()
  }
  if (!service.available) throw new Error("team service is unavailable: plugin storage is missing")
  const snapshot = await service.boardSnapshot(sessionID, 100, signal)
  const tasks: TeamBoardTask[] = snapshot.tasks.map((task) => ({
    id: task.id,
    subject: task.subject,
    description: task.description,
    status: task.status,
    owner: task.owner ?? "",
    revision: task.revision,
    blockedBy: [...task.blockedBy],
    writeScopes: [...task.writeScopes],
    ready: task.ready,
    leaseExpired: task.leaseExpired,
    leaseUntil: task.leaseUntil ?? 0,
    evidenceRequired: task.evidenceRequired,
    evidence: [...task.evidence],
    updatedAt: task.updatedAt,
  }))
  const members: TeamBoardMember[] = snapshot.members.map((member) => ({
    name: member.name,
    sessionID: member.sessionID,
    role: member.role,
    agent: member.agent ?? "",
    current: member.current,
    active: member.active === true,
    lastActiveAt:
      typeof member.lastActiveAt === "number" && Number.isFinite(member.lastActiveAt) ? member.lastActiveAt : 0,
    title: member.title ?? "",
  }))
  const telemetry = snapshot.telemetry
  return {
    available: true,
    enabled: snapshot.enabled,
    root: snapshot.root,
    tasks,
    total: snapshot.total,
    members,
    counts: {
      pending: countOf(snapshot.counts, "pending"),
      in_progress: countOf(snapshot.counts, "in_progress"),
      completed: countOf(snapshot.counts, "completed"),
      deleted: countOf(snapshot.counts, "deleted"),
    },
    telemetry: {
      claimCollisions: telemetry.claimCollisions,
      staleLeaseReclaims: telemetry.staleLeaseReclaims,
      wakes: telemetry.wakes,
      duplicateWakes: telemetry.duplicateWakes,
      duplicateWakeRate: telemetry.duplicateWakeRate ?? 0,
    },
  }
}
