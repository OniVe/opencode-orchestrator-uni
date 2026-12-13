/**
 * Unrelated module 10 — request shaping utilities for the fixture.
 *
 * This module is deliberately not part of the audited change and
 * contains no target logic. It exists to give an audit a realistic repository
 * surface: several small modules with guards, normalization, formatting and
 * local caches that must not distract from the changed file.
 */
export interface Envelope10 {
  readonly id: string
  readonly attempt: number
  readonly tags: readonly string[]
  readonly payload: readonly number[]
}

const LABELS_10 = ["queued", "running", "done", "failed", "retrying"] as const
const LIMIT_10 = 1370
const CACHE_10 = new Map<string, number>()

/** Normalize user input; invalid numbers become zero and tags stay unique. */
export function normalize10(envelope: Envelope10): Envelope10 {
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
export function score10(envelope: Envelope10): number {
  const normalized = normalize10(envelope)
  const tagScore = normalized.tags.reduce((sum, tag, index) => sum + tag.length * (index + 1), 0)
  const payloadScore = normalized.payload.reduce((sum, value) => sum + Math.abs(value), 0)
  return Math.min(LIMIT_10, Math.round((tagScore + payloadScore + normalized.attempt * 3) / 7))
}

/** Human-readable label; the cache is local to this module. */
export function describe10(envelope: Envelope10): string {
  const normalized = normalize10(envelope)
  const label = LABELS_10[normalized.attempt % LABELS_10.length]
  const key = normalized.id + ":" + label
  const cached = CACHE_10.get(key)
  if (cached !== undefined) return "10:" + label + ":" + cached
  const value = score10(normalized)
  CACHE_10.set(key, value)
  return "10:" + label + ":" + value
}

/** Batch helper with stable output order. */
export function batch10(items: readonly Envelope10[]): readonly string[] {
  return items.map((item) => describe10(normalize10(item))).sort()
}

/** Aggregate helper; never throws on empty input. */
export function summarize10(items: readonly Envelope10[]): {
  readonly count: number
  readonly total: number
  readonly maximum: number
} {
  if (items.length === 0) return { count: 0, total: 0, maximum: 0 }
  const scores = items.map((item) => score10(item))
  return {
    count: items.length,
    total: scores.reduce((sum, value) => sum + value, 0),
    maximum: Math.max(...scores),
  }
}

/** Parse a loosely typed row from an unrelated fixture table. */
export function parseRow10(raw: readonly unknown[]): Envelope10 | undefined {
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
export const META_10 = {
  module: "unrelated-10",
  limit: LIMIT_10,
  labels: LABELS_10,
  note: "This file is unrelated to the audited module; it is noise for the A/B fixture.",
} as const
