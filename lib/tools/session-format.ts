/**
 * tools/session-format — session info helpers: tokens, cost, summaries, child listing.
 */
import { boundedWait } from "../bounded"
import type { SessionBudgetReport } from "../session-budget"
import { addSaturated, asRecord } from "../util"
import { SESSIONS_MAX_PAGES, SESSIONS_PAGE_SIZE } from "./catalog"

/** Bound on the optional counter load before `session_stats` reports (fail-open). */
export const SESSION_STATE_LOAD_TIMEOUT_MS = 500

/**
 * Ask the session guard to load stored counters before reporting. A missing
 * method or a hung storage read leaves the in-memory view; it never fails the
 * tool. A bound that expires answers `false`, so `session_stats` can add
 * `partial: true` + `timeouts: ["session.load"]` instead of presenting zero
 * counters as a complete answer.
 */
export async function ensureSessionLoaded(budget: SessionBudgetReport, sessionID: string): Promise<boolean> {
  if (budget.ensureLoaded === undefined) return true
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      budget.ensureLoaded(sessionID).then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), SESSION_STATE_LOAD_TIMEOUT_MS)
        ;(timer as { unref?: () => void }).unref?.()
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export interface SessionInfoLike {
  readonly id?: string
  readonly parentID?: string | null
  readonly agent?: string | null
  readonly model?: { readonly id?: string; readonly providerID?: string; readonly variant?: string } | null
  readonly title?: string | null
  readonly cost?: number | null
  readonly tokens?: {
    readonly input?: number
    readonly output?: number
    readonly reasoning?: number
    readonly cache?: { readonly read?: number; readonly write?: number } | null
  } | null
  readonly time?: { readonly created?: number; readonly updated?: number } | null
  /** The store could not answer `session.get` for this child: only the id is known. */
  readonly unavailable?: boolean
}

export interface SessionPage {
  readonly data?: readonly SessionInfoLike[]
  readonly cursor?: { readonly next?: string } | null
}

export type SessionListFn = (input?: Record<string, unknown>) => Promise<SessionPage>
export type SessionGetFn = (input: { sessionID: string }) => Promise<SessionInfoLike>

export function sessionMethod<T>(session: unknown, name: string): T | undefined {
  if (typeof session !== "object" || session === null) return undefined
  const candidate = (session as Record<string, unknown>)[name]
  return typeof candidate === "function" ? (candidate.bind(session) as T) : undefined
}

export function isoTime(value: number | null | undefined): string | null {
  // Date's valid range is ±8.64e15 ms; `toISOString()` throws a RangeError outside it.
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 8.64e15) return null
  try {
    return new Date(value).toISOString()
  } catch {
    return null
  }
}

/** Aggregates saturate at `Number.MAX_SAFE_INTEGER`, so a hostile/huge value stays a finite number. */
export const MAX_SAFE_SUM = Number.MAX_SAFE_INTEGER

/** A usage number from the session store: a finite non-negative number capped at MAX_SAFE_SUM, or `0`. */
export function usageNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0
  return Math.min(value, MAX_SAFE_SUM)
}

/** A cost from the session store: a finite non-negative number, or `null`. */
export function sessionCost(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null
  return Math.min(value, MAX_SAFE_SUM)
}

/** Normalized token block of one session; `total` is the saturating sum of the five components. */
export interface SessionTokenCounts {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly total: number
}

/**
 * The build may not expose cache/reasoning tokens (or any tokens at all): every
 * missing or malformed number is reported as `0` instead of failing the listing.
 */
export function sessionTokenCounts(info: SessionInfoLike): SessionTokenCounts {
  const tokens = info.tokens
  const input = usageNumber(tokens?.input)
  const output = usageNumber(tokens?.output)
  const reasoning = usageNumber(tokens?.reasoning)
  const cacheRead = usageNumber(tokens?.cache?.read)
  const cacheWrite = usageNumber(tokens?.cache?.write)
  let total = addSaturated(0, input)
  total = addSaturated(total, output)
  total = addSaturated(total, reasoning)
  total = addSaturated(total, cacheRead)
  total = addSaturated(total, cacheWrite)
  return { input, output, reasoning, cacheRead, cacheWrite, total }
}

/** `cacheRead / (input + cacheRead)`, `0` when the session has no prompt tokens. */
export function sessionCacheHitRate(tokens: { readonly input: number; readonly cacheRead: number }): number {
  const promptTokens = tokens.input + tokens.cacheRead
  const rate = promptTokens > 0 ? tokens.cacheRead / promptTokens : 0
  return Number.isFinite(rate) ? rate : 0
}

/** Defensive summary of a non-object child: the store answered with nullish/garbage. */
export function emptySessionSummary(): Record<string, unknown> {
  const tokens = sessionTokenCounts({})
  return {
    sessionID: null,
    parentID: null,
    agent: null,
    model: null,
    variant: null,
    title: null,
    cost: null,
    tokens,
    cacheHitRate: 0,
    created: null,
    updated: null,
  }
}

export function sessionSummary(info: SessionInfoLike): Record<string, unknown> {
  const value = asRecord(info) as SessionInfoLike | undefined
  if (value === undefined) return emptySessionSummary()
  const model = value.model
  const tokens = sessionTokenCounts(value)
  return {
    sessionID: value.id ?? null,
    parentID: value.parentID ?? null,
    agent: value.agent ?? null,
    model: typeof model?.id === "string" ? `${model.providerID ?? "?"}/${model.id}` : null,
    variant: model?.variant ?? null,
    title: value.title ?? null,
    cost: sessionCost(value.cost),
    tokens,
    cacheHitRate: sessionCacheHitRate(tokens),
    ...(value.unavailable === true ? { unavailable: true } : {}),
    created: isoTime(value.time?.created),
    updated: isoTime(value.time?.updated),
  }
}

/**
 * Sum of a recursive listing's children: cost, tokens and the cache hit rate.
 * A child whose `session.get` failed contributes zeros and is counted in
 * `missing`; `partial` says the totals are incomplete.
 */
export function sessionTotals(children: readonly SessionInfoLike[]): Record<string, unknown> {
  let cost = 0
  const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  let missing = 0
  for (const entry of children) {
    const info = asRecord(entry) as SessionInfoLike | undefined
    if (info === undefined) {
      missing += 1
      continue
    }
    if (info.unavailable === true) missing += 1
    const childCost = sessionCost(info.cost)
    if (childCost !== null) cost = addSaturated(cost, childCost)
    const item = sessionTokenCounts(info)
    tokens.input = addSaturated(tokens.input, item.input)
    tokens.output = addSaturated(tokens.output, item.output)
    tokens.reasoning = addSaturated(tokens.reasoning, item.reasoning)
    tokens.cacheRead = addSaturated(tokens.cacheRead, item.cacheRead)
    tokens.cacheWrite = addSaturated(tokens.cacheWrite, item.cacheWrite)
    tokens.total = addSaturated(tokens.total, item.total)
  }
  return { cost, tokens, cacheHitRate: sessionCacheHitRate(tokens), partial: missing > 0, missing }
}

export interface SessionPage {
  readonly children: SessionInfoLike[]
  /** The page cap was reached and the host still advertises another cursor. */
  readonly truncated: boolean
  /** Opaque host cursor of the first unread page. */
  readonly next?: string
}

export async function listChildren(
  listFn: SessionListFn,
  parentID: string,
  signal: AbortSignal,
  timeoutMs: number,
  startCursor?: string,
): Promise<SessionPage> {
  const collected: SessionInfoLike[] = []
  const seen = new Set<string>()
  let cursor: string | undefined = startCursor
  for (let page = 0; page < SESSIONS_MAX_PAGES; page += 1) {
    if (signal.aborted) throw new Error("E_ABORTED")
    const result = await boundedWait(
      listFn({ parentID, limit: SESSIONS_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) }),
      timeoutMs,
      "session.list",
      signal,
    )
    const record = asRecord(result)
    // A host build that answers in another shape (for example `{items: [...]}`)
    // must not be reported as an authoritative empty list: there is no way to
    // tell "no children" from "the answer was not understood".
    if (record === undefined || !Array.isArray(record.data)) {
      throw new Error(
        "E_INVALID_LIST: session.list returned a malformed answer; expected { data: array, cursor?: { next } }",
      )
    }
    const data = record.data
    for (const item of data) {
      // A host may put a null/garbage entry into the page: it is skipped, not fatal.
      const candidate = asRecord(item) as SessionInfoLike | undefined
      const id = candidate?.id
      if (candidate === undefined || typeof id !== "string" || seen.has(id)) continue
      seen.add(id)
      collected.push(candidate)
    }
    const next = asRecord(record.cursor)?.next
    if (typeof next !== "string" || next === "" || data.length === 0) {
      return { children: collected, truncated: false }
    }
    cursor = next
  }
  // The loop exhausted its page budget with another cursor still advertised:
  // report the cap instead of claiming an authoritative complete list.
  return cursor === undefined
    ? { children: collected, truncated: false }
    : { children: collected, truncated: true, next: cursor }
}
