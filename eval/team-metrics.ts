/**
 * eval/team-metrics — per-run team telemetry for the eval gate.
 *
 * Five cost/coordination metrics of a team-aware run, all derived (never
 * estimated by a model) and nullable: a run that did not observe a quantity
 * leaves it `undefined` so the gate skips the rule instead of guessing.
 *
 * - `leadCostShare` — lead session cost / total tree cost (lower is better;
 *   the DSH/ensemble lesson: an expensive lead dominates the team bill);
 * - `cacheRewriteRatio` — cache-write tokens / all prompt tokens
 *   (input + cache read + cache write): the share of prompt tokens paid as
 *   fresh cache writes; a changing system prompt or prefix shows up here;
 * - `duplicateWakeRate` — duplicate wakes / all wakes (the same idle
 *   transition woken twice — e.g. the host's own notice plus a plugin wake);
 * - `claimCollisions` — task claims rejected because another member owned a
 *   live lease (CAS contention on the board);
 * - `staleLeaseReclaims` — expired leases reclaimed by another member.
 *
 * Pure module: `run.ts` feeds it session statistics, the gate compares it,
 * and tests cover both without a live model.
 */

export const TEAM_METRIC_KEYS = [
  "leadCostShare",
  "cacheRewriteRatio",
  "duplicateWakeRate",
  "claimCollisions",
  "staleLeaseReclaims",
] as const

export type TeamMetricKey = (typeof TEAM_METRIC_KEYS)[number]

/** Derived per-run team metrics; every field is optional and finite when present. */
export type TeamMetrics = {
  readonly [K in TeamMetricKey]?: number
}

/** Raw observations a run may record; ratios are derived from them. */
export interface TeamTelemetry {
  readonly leadCostUsd?: number | null
  readonly totalCostUsd?: number | null
  readonly cacheWriteTokens?: number | null
  readonly promptTokens?: number | null
  readonly wakes?: number | null
  readonly duplicateWakes?: number | null
  readonly claimAttempts?: number | null
  readonly claimCollisions?: number | null
  readonly staleLeaseReclaims?: number | null
}

const finite = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

const nonNegative = (value: unknown): number | undefined => {
  const number = finite(value)
  return number !== undefined && number >= 0 ? number : undefined
}

/** Derive the five gate metrics from raw observations; missing or nonsensical inputs stay undefined. */
export function deriveTeamMetrics(input: TeamTelemetry | undefined): TeamMetrics {
  if (input === undefined) return {}
  const metrics: { -readonly [K in TeamMetricKey]?: number } = {}
  const leadCost = finite(input.leadCostUsd)
  const totalCost = finite(input.totalCostUsd)
  if (leadCost !== undefined && totalCost !== undefined && totalCost > 0 && leadCost >= 0) {
    metrics.leadCostShare = Math.min(1, leadCost / totalCost)
  }
  const cacheWrite = finite(input.cacheWriteTokens)
  const promptTokens = finite(input.promptTokens)
  if (cacheWrite !== undefined && promptTokens !== undefined && promptTokens > 0 && cacheWrite >= 0) {
    metrics.cacheRewriteRatio = cacheWrite / promptTokens
  }
  const wakes = finite(input.wakes)
  const duplicateWakes = finite(input.duplicateWakes)
  if (wakes !== undefined && duplicateWakes !== undefined && wakes > 0 && duplicateWakes >= 0) {
    metrics.duplicateWakeRate = Math.min(1, duplicateWakes / wakes)
  }
  const collisions = nonNegative(input.claimCollisions)
  if (collisions !== undefined) metrics.claimCollisions = collisions
  const reclaims = nonNegative(input.staleLeaseReclaims)
  if (reclaims !== undefined) metrics.staleLeaseReclaims = reclaims
  return metrics
}

/**
 * Decode a stored `team` block of a run record / baseline (loose JSON from
 * history). Unknown fields and non-numeric values are dropped; an empty block
 * is `undefined`.
 */
export function readTeamMetrics(value: unknown): TeamMetrics | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const metrics: { -readonly [K in TeamMetricKey]?: number } = {}
  for (const key of TEAM_METRIC_KEYS) {
    const number = finite(record[key])
    if (number !== undefined) metrics[key] = number
  }
  return Object.keys(metrics).length === 0 ? undefined : metrics
}

/**
 * Decode the Team core's published telemetry block (`metadata["orchestrator.uni.team"]`).
 * Accepts the raw object or its JSON string (as read from `session_v2.metadata`).
 * Only the four raw coordination counters are carried over; anything missing is
 * dropped so the derivation in `deriveTeamMetrics` stays honest.
 */
export function readTeamTelemetry(value: unknown): TeamTelemetry | undefined {
  let record: Record<string, unknown> | undefined
  if (typeof value === "string") {
    try {
      const parsed: unknown = JSON.parse(value)
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        record = parsed as Record<string, unknown>
      }
    } catch {
      return undefined
    }
  } else if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    record = value as Record<string, unknown>
  }
  if (record === undefined) return undefined
  const telemetry: { -readonly [K in keyof TeamTelemetry]: TeamTelemetry[K] } = {}
  for (const key of ["wakes", "duplicateWakes", "claimCollisions", "staleLeaseReclaims"] as const) {
    const number = nonNegative(record[key])
    if (number !== undefined) telemetry[key] = number
  }
  return Object.keys(telemetry).length === 0 ? undefined : telemetry
}
