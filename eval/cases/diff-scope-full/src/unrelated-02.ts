/**
 * Unrelated module 02 — request shaping utilities for the fixture.
 *
 * This module is deliberately not part of the audited change and
 * contains no target logic. It exists to give an audit a realistic repository
 * surface: several small modules with guards, normalization, formatting and
 * local caches that must not distract from the changed file.
 */
export interface Envelope02 {
  readonly id: string
  readonly attempt: number
  readonly tags: readonly string[]
  readonly payload: readonly number[]
}

const LABELS_02 = ["queued", "running", "done", "failed", "retrying"] as const
const LIMIT_02 = 1074
const CACHE_02 = new Map<string, number>()

/** Normalize user input; invalid numbers become zero and tags stay unique. */
export function normalize02(envelope: Envelope02): Envelope02 {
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
export function score02(envelope: Envelope02): number {
  const normalized = normalize02(envelope)
  const tagScore = normalized.tags.reduce((sum, tag, index) => sum + tag.length * (index + 1), 0)
  const payloadScore = normalized.payload.reduce((sum, value) => sum + Math.abs(value), 0)
  return Math.min(LIMIT_02, Math.round((tagScore + payloadScore + normalized.attempt * 3) / 7))
}

/** Human-readable label; the cache is local to this module. */
export function describe02(envelope: Envelope02): string {
  const normalized = normalize02(envelope)
  const label = LABELS_02[normalized.attempt % LABELS_02.length]
  const key = normalized.id + ":" + label
  const cached = CACHE_02.get(key)
  if (cached !== undefined) return "02:" + label + ":" + cached
  const value = score02(normalized)
  CACHE_02.set(key, value)
  return "02:" + label + ":" + value
}

/** Batch helper with stable output order. */
export function batch02(items: readonly Envelope02[]): readonly string[] {
  return items.map((item) => describe02(normalize02(item))).sort()
}

/** Aggregate helper; never throws on empty input. */
export function summarize02(items: readonly Envelope02[]): {
  readonly count: number
  readonly total: number
  readonly maximum: number
} {
  if (items.length === 0) return { count: 0, total: 0, maximum: 0 }
  const scores = items.map((item) => score02(item))
  return {
    count: items.length,
    total: scores.reduce((sum, value) => sum + value, 0),
    maximum: Math.max(...scores),
  }
}

/** Parse a loosely typed row from an unrelated fixture table. */
export function parseRow02(raw: readonly unknown[]): Envelope02 | undefined {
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
export const META_02 = {
  module: "unrelated-02",
  limit: LIMIT_02,
  labels: LABELS_02,
  note: "This file is unrelated to the audited module; it is noise for the A/B fixture.",
} as const
