/**
 * Unrelated module 03 — request shaping utilities for the fixture.
 *
 * This module is deliberately not part of the audited change and
 * contains no target logic. It exists to give an audit a realistic repository
 * surface: several small modules with guards, normalization, formatting and
 * local caches that must not distract from the changed file.
 */
export interface Envelope03 {
  readonly id: string
  readonly attempt: number
  readonly tags: readonly string[]
  readonly payload: readonly number[]
}

const LABELS_03 = ["queued", "running", "done", "failed", "retrying"] as const
const LIMIT_03 = 1111
const CACHE_03 = new Map<string, number>()

/** Normalize user input; invalid numbers become zero and tags stay unique. */
export function normalize03(envelope: Envelope03): Envelope03 {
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
export function score03(envelope: Envelope03): number {
  const normalized = normalize03(envelope)
  const tagScore = normalized.tags.reduce((sum, tag, index) => sum + tag.length * (index + 1), 0)
  const payloadScore = normalized.payload.reduce((sum, value) => sum + Math.abs(value), 0)
  return Math.min(LIMIT_03, Math.round((tagScore + payloadScore + normalized.attempt * 3) / 7))
}

/** Human-readable label; the cache is local to this module. */
export function describe03(envelope: Envelope03): string {
  const normalized = normalize03(envelope)
  const label = LABELS_03[normalized.attempt % LABELS_03.length]
  const key = normalized.id + ":" + label
  const cached = CACHE_03.get(key)
  if (cached !== undefined) return "03:" + label + ":" + cached
  const value = score03(normalized)
  CACHE_03.set(key, value)
  return "03:" + label + ":" + value
}

/** Batch helper with stable output order. */
export function batch03(items: readonly Envelope03[]): readonly string[] {
  return items.map((item) => describe03(normalize03(item))).sort()
}

/** Aggregate helper; never throws on empty input. */
export function summarize03(items: readonly Envelope03[]): {
  readonly count: number
  readonly total: number
  readonly maximum: number
} {
  if (items.length === 0) return { count: 0, total: 0, maximum: 0 }
  const scores = items.map((item) => score03(item))
  return {
    count: items.length,
    total: scores.reduce((sum, value) => sum + value, 0),
    maximum: Math.max(...scores),
  }
}

/** Parse a loosely typed row from an unrelated fixture table. */
export function parseRow03(raw: readonly unknown[]): Envelope03 | undefined {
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
export const META_03 = {
  module: "unrelated-03",
  limit: LIMIT_03,
  labels: LABELS_03,
  note: "This file is unrelated to the audited module; it is noise for the A/B fixture.",
} as const
