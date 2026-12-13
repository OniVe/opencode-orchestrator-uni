/**
 * Unrelated module 06 — request shaping utilities for the fixture.
 *
 * This module is deliberately not part of the audited change and
 * contains no target logic. It exists to give an audit a realistic repository
 * surface: several small modules with guards, normalization, formatting and
 * local caches that must not distract from the changed file.
 */
export interface Envelope06 {
  readonly id: string
  readonly attempt: number
  readonly tags: readonly string[]
  readonly payload: readonly number[]
}

const LABELS_06 = ["queued", "running", "done", "failed", "retrying"] as const
const LIMIT_06 = 1222
const CACHE_06 = new Map<string, number>()

/** Normalize user input; invalid numbers become zero and tags stay unique. */
export function normalize06(envelope: Envelope06): Envelope06 {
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
export function score06(envelope: Envelope06): number {
  const normalized = normalize06(envelope)
  const tagScore = normalized.tags.reduce((sum, tag, index) => sum + tag.length * (index + 1), 0)
  const payloadScore = normalized.payload.reduce((sum, value) => sum + Math.abs(value), 0)
  return Math.min(LIMIT_06, Math.round((tagScore + payloadScore + normalized.attempt * 3) / 7))
}

/** Human-readable label; the cache is local to this module. */
export function describe06(envelope: Envelope06): string {
  const normalized = normalize06(envelope)
  const label = LABELS_06[normalized.attempt % LABELS_06.length]
  const key = normalized.id + ":" + label
  const cached = CACHE_06.get(key)
  if (cached !== undefined) return "06:" + label + ":" + cached
  const value = score06(normalized)
  CACHE_06.set(key, value)
  return "06:" + label + ":" + value
}

/** Batch helper with stable output order. */
export function batch06(items: readonly Envelope06[]): readonly string[] {
  return items.map((item) => describe06(normalize06(item))).sort()
}

/** Aggregate helper; never throws on empty input. */
export function summarize06(items: readonly Envelope06[]): {
  readonly count: number
  readonly total: number
  readonly maximum: number
} {
  if (items.length === 0) return { count: 0, total: 0, maximum: 0 }
  const scores = items.map((item) => score06(item))
  return {
    count: items.length,
    total: scores.reduce((sum, value) => sum + value, 0),
    maximum: Math.max(...scores),
  }
}

/** Parse a loosely typed row from an unrelated fixture table. */
export function parseRow06(raw: readonly unknown[]): Envelope06 | undefined {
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
export const META_06 = {
  module: "unrelated-06",
  limit: LIMIT_06,
  labels: LABELS_06,
  note: "This file is unrelated to the audited module; it is noise for the A/B fixture.",
} as const
