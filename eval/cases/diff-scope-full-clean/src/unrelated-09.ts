/**
 * Unrelated module 09 — request shaping utilities for the fixture.
 *
 * This module is deliberately not part of the audited change and
 * contains no target logic. It exists to give an audit a realistic repository
 * surface: several small modules with guards, normalization, formatting and
 * local caches that must not distract from the changed file.
 */
export interface Envelope09 {
  readonly id: string
  readonly attempt: number
  readonly tags: readonly string[]
  readonly payload: readonly number[]
}

const LABELS_09 = ["queued", "running", "done", "failed", "retrying"] as const
const LIMIT_09 = 1333
const CACHE_09 = new Map<string, number>()

/** Normalize user input; invalid numbers become zero and tags stay unique. */
export function normalize09(envelope: Envelope09): Envelope09 {
  const tags = [...new Set(envelope.tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))]
  const payload = envelope.payload.map((value) => (Number.isFinite(value) ? value : 0))
  return {
    ...envelope,
    attempt: Math.max(0, Math.trunc(envelope.attempt)),
    tags,
    payload,
  }
}

/** A deterministic score used by the fixture's unrelated dashboards. */
export function score09(envelope: Envelope09): number {
  const normalized = normalize09(envelope)
  const tagScore = normalized.tags.reduce((sum, tag, index) => sum + tag.length * (index + 1), 0)
  const payloadScore = normalized.payload.reduce((sum, value) => sum + Math.abs(value), 0)
  return Math.min(LIMIT_09, Math.round((tagScore + payloadScore + normalized.attempt * 3) / 7))
}

/** Human-readable label; the cache is local to this module. */
export function describe09(envelope: Envelope09): string {
  const normalized = normalize09(envelope)
  const label = LABELS_09[normalized.attempt % LABELS_09.length]
  const key = normalized.id + ":" + label
  const cached = CACHE_09.get(key)
  if (cached !== undefined) return "09:" + label + ":" + cached
  const value = score09(normalized)
  CACHE_09.set(key, value)
  return "09:" + label + ":" + value
}

/** Batch helper with stable output order. */
export function batch09(items: readonly Envelope09[]): readonly string[] {
  return items.map((item) => describe09(normalize09(item))).sort()
}

/** Aggregate helper; never throws on empty input. */
export function summarize09(items: readonly Envelope09[]): {
  readonly count: number
  readonly total: number
  readonly maximum: number
} {
  if (items.length === 0) return { count: 0, total: 0, maximum: 0 }
  const scores = items.map((item) => score09(item))
  return {
    count: items.length,
    total: scores.reduce((sum, value) => sum + value, 0),
    maximum: Math.max(...scores),
  }
}

/** Parse a loosely typed row from an unrelated fixture table. */
export function parseRow09(raw: readonly unknown[]): Envelope09 | undefined {
  if (raw.length < 4) return undefined
  const [id, attempt, tags, payload] = raw
  if (typeof id !== "string" || typeof attempt !== "number") return undefined
  if (!Array.isArray(tags) || !Array.isArray(payload)) return undefined
  return {
    id,
    attempt,
    tags: tags.filter((tag): tag is string => typeof tag === "string"),
    payload: payload.filter((value): value is number => typeof value === "number"),
  }
}

/** A few constants and explanatory strings for the fixture's docs. */
export const META_09 = {
  module: "unrelated-09",
  limit: LIMIT_09,
  labels: LABELS_09,
  note: "This file is unrelated to the audited module; it is noise for the A/B fixture.",
} as const
