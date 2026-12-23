/**
 * team/options — parse the `options.team` section of the plugin entry.
 *
 * Same rule as every other option section of the kit: an invalid field is
 * reported with an `[orchestrator.uni]` warning and replaced by its default;
 * setup never fails because of a bad option value.
 */
import { asRecord } from "../util"
import { DEFAULT_TEAM_LIMITS } from "./board"

type Warn = (message: string) => void

/** Parsed Team configuration (all fields resolved, no optionals). */
export interface TeamConfig {
  /** Enable Team mode for new roots without a saved selection (default true; false restores per-root opt-in). */
  readonly defaultEnabled: boolean
  /** Maximum non-deleted tasks per board (default 256, 1..1000). */
  readonly maxTasks: number
  /** Lease length granted on claim/reassign/renew, ms (default 120000). */
  readonly leaseMs: number
  /** Maximum size of one message in UTF-8 bytes (default 65536). */
  readonly maxMessageBytes: number
  /** Maximum unread (queued+accepted) messages per recipient (default 64). */
  readonly maxPendingMessagesPerMember: number
  /** Maximum message snapshots kept in the ledger state (default 500). */
  readonly maxMessagesKept: number
  /** Default `wait_agent` timeout, ms (default 10000). */
  readonly waitDefaultMs: number
  /** Maximum `wait_agent` timeout a caller may request, ms (default 60000). */
  readonly waitMaxMs: number
  /**
   * Require evidence on `complete` when `options.team.requireEvidence` is true; a task's
   * `evidence_required` can add the requirement but cannot disable this policy.
   * This field is the static/team-mode default only: the plugin passes a dynamic
   * `requireEvidenceFor(rootID)` policy (`full` → true, `team` → false, an
   * explicit boolean option wins), so `limits.requireEvidence` at runtime comes
   * from that policy rather than from this config value.
   */
  readonly requireEvidence: boolean
  /** A foreign writer's claim is considered live for this long, ms (default 30000). */
  readonly writerTtlMs: number
  /** Log compaction threshold: events kept before folding into a checkpoint (default 2000). */
  readonly maxLogEvents: number
}

export const DEFAULT_TEAM_CONFIG: TeamConfig = {
  defaultEnabled: true,
  maxTasks: DEFAULT_TEAM_LIMITS.maxTasks,
  leaseMs: 120_000,
  maxMessageBytes: 65_536,
  maxPendingMessagesPerMember: 64,
  maxMessagesKept: 500,
  waitDefaultMs: 10_000,
  waitMaxMs: 60_000,
  requireEvidence: false,
  writerTtlMs: 30_000,
  maxLogEvents: 2000,
}

/**
 * Explicit `options.team.requireEvidence` boolean, or `undefined` when absent
 * (or invalid, in which case `readTeamOptions` already warned). Lets the
 * runtime apply the per-root mode policy (full → true, team → false) only when
 * the owner did not pin the evidence gate.
 */
export function explicitTeamRequireEvidence(options: unknown): boolean | undefined {
  const raw = asRecord(asRecord(options)?.team)?.requireEvidence
  return typeof raw === "boolean" ? raw : undefined
}

function readBoolean(raw: unknown, fallback: boolean, where: string, warn: Warn): boolean {
  if (raw === undefined) return fallback
  if (typeof raw === "boolean") return raw
  warn(`${where}: expected a boolean, got ${JSON.stringify(raw)}, using ${fallback}`)
  return fallback
}

function readRequireEvidence(raw: unknown, fallback: boolean, where: string, warn: Warn, dynamic: boolean): boolean {
  if (raw === undefined) return fallback
  if (typeof raw === "boolean") return raw
  if (dynamic) {
    warn(
      `${where}: expected a boolean, got ${JSON.stringify(raw)}, ignored; using the mode default (full=true, team=false)`,
    )
    return fallback
  }
  warn(`${where}: expected a boolean, got ${JSON.stringify(raw)}, using ${fallback}`)
  return fallback
}

function readInteger(raw: unknown, fallback: number, min: number, max: number, where: string, warn: Warn): number {
  if (raw === undefined) return fallback
  if (typeof raw === "number" && Number.isFinite(raw) && Number.isInteger(raw) && raw >= min && raw <= max) return raw
  warn(`${where}: expected an integer in ${min}..${max}, got ${JSON.stringify(raw)}, using ${fallback}`)
  return fallback
}

/**
 * Parse `options.team`. `requireEvidenceDefault` is true in `full` mode (the
 * audit profile gates task completion on evidence); an explicit
 * `options.team.requireEvidence` wins. With `requireEvidenceDynamic` the plugin
 * resolves the gate per root mode at runtime, so an invalid option value warns
 * that it is ignored and the mode default applies (not a static "using false").
 */
export function readTeamOptions(
  options: unknown,
  warn: Warn = () => {},
  requireEvidenceDefault = false,
  requireEvidenceDynamic = false,
): TeamConfig {
  const root = asRecord(options)
  const raw = root?.team
  if (raw !== undefined && asRecord(raw) === undefined) {
    warn("options.team: expected an object, ignored")
  }
  const record = asRecord(raw)
  return {
    defaultEnabled: readBoolean(
      record?.defaultEnabled,
      DEFAULT_TEAM_CONFIG.defaultEnabled,
      "options.team.defaultEnabled",
      warn,
    ),
    maxTasks: readInteger(record?.maxTasks, DEFAULT_TEAM_CONFIG.maxTasks, 1, 1000, "options.team.maxTasks", warn),
    leaseMs: readInteger(record?.leaseMs, DEFAULT_TEAM_CONFIG.leaseMs, 1000, 3_600_000, "options.team.leaseMs", warn),
    maxMessageBytes: readInteger(
      record?.maxMessageBytes,
      DEFAULT_TEAM_CONFIG.maxMessageBytes,
      256,
      1_048_576,
      "options.team.maxMessageBytes",
      warn,
    ),
    maxPendingMessagesPerMember: readInteger(
      record?.maxPendingMessagesPerMember,
      DEFAULT_TEAM_CONFIG.maxPendingMessagesPerMember,
      1,
      1000,
      "options.team.maxPendingMessagesPerMember",
      warn,
    ),
    maxMessagesKept: readInteger(
      record?.maxMessagesKept,
      DEFAULT_TEAM_CONFIG.maxMessagesKept,
      10,
      10_000,
      "options.team.maxMessagesKept",
      warn,
    ),
    waitDefaultMs: readInteger(
      record?.waitDefaultMs,
      DEFAULT_TEAM_CONFIG.waitDefaultMs,
      0,
      300_000,
      "options.team.waitDefaultMs",
      warn,
    ),
    waitMaxMs: readInteger(
      record?.waitMaxMs,
      DEFAULT_TEAM_CONFIG.waitMaxMs,
      0,
      300_000,
      "options.team.waitMaxMs",
      warn,
    ),
    requireEvidence: readRequireEvidence(
      record?.requireEvidence,
      requireEvidenceDefault ? true : DEFAULT_TEAM_CONFIG.requireEvidence,
      "options.team.requireEvidence",
      warn,
      requireEvidenceDynamic,
    ),
    writerTtlMs: readInteger(
      record?.writerTtlMs,
      DEFAULT_TEAM_CONFIG.writerTtlMs,
      1000,
      600_000,
      "options.team.writerTtlMs",
      warn,
    ),
    maxLogEvents: readInteger(
      record?.maxLogEvents,
      DEFAULT_TEAM_CONFIG.maxLogEvents,
      100,
      100_000,
      "options.team.maxLogEvents",
      warn,
    ),
  }
}
