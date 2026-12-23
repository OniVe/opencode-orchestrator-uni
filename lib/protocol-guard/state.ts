/**
 * protocol-guard/state — guard interfaces, per-root snapshot state, the
 * terminal-event dedup window and small pure helpers (no host calls here).
 */

import type { Plugin } from "@opencode/plugin"
import type { EventJournal } from "../event-journal"
import type { PluginMode } from "../plugin-mode"
import { closeIteratorQuietly } from "../session-budget"
import { type LoopKind, normalizeAgent, type ProtocolGuardConfig } from "./options"

export interface ProtocolGuardRuntime {
  /** Persisted protocol journal; absent in isolation and in older tests. */
  readonly journal?: EventJournal
  /**
   * Test seam: TTL of the artifact scan cache. Production keeps
   * `DEFAULT_ARTIFACT_CACHE_TTL_MS` (1 s); `0` disables caching.
   */
  readonly artifactCacheTtlMs?: number
  /** Test seam for the cache clock; production uses `Date.now`. */
  readonly now?: () => number
  /**
   * Effective plugin mode of a session: the guard observes, warns, journals and
   * reports snapshots only while the session's root is in `full` mode.
   */
  readonly modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>
}

/** One root's latest snapshot, as exposed to `session_stats` and metadata. */
export interface ProtocolSnapshot {
  readonly loop: LoopKind
  readonly writes: number
  readonly audits: number
  readonly pair: boolean
  readonly fix: boolean
  readonly handoff: boolean
  readonly state: boolean
  readonly reports: number
  /** `true` when a directory scan hit `maxArtifactEntries` (the gate then stays silent). */
  readonly truncated: boolean
  readonly warnedLoop: boolean
  readonly warnedArtifacts: boolean
  readonly at: number
  /** Where the snapshot came from: live memory, or the persisted protocol journal (after a reload). */
  readonly source?: "memory" | "log"
}

/** Read-only view handed to the tools; keeps the hook state private. */
export interface ProtocolGuardReport {
  readonly available: boolean
  readonly config: ProtocolGuardConfig
  /** Latest snapshot of the root session above `sessionID`; `undefined` before the first root idle. */
  readonly snapshot: (sessionID: string) => Promise<ProtocolSnapshot | undefined>
}

export interface ProtocolGuard extends ProtocolGuardReport {
  readonly cleanup: () => Promise<void>
  /**
   * Observe one `edit` evaluation (already decided by the write guard). Source
   * writes of every agent are counted; denied/artifact writes are not.
   */
  readonly recordWrite: (event: {
    readonly sessionID?: string
    readonly agent?: string
    readonly action: string
    readonly resources: readonly string[]
    readonly effect: "allow" | "deny" | "ask"
  }) => void | Promise<void>
  /** Internal counters of the incremental scan (tests and diagnostics; no paths). */
  readonly diagnostics: () => ProtocolGuardDiagnostics
}

/** Counters that show the guard avoids full scans (`loopVisits` is child records per classification). */
export interface ProtocolGuardDiagnostics {
  readonly sessions: number
  /** Child links kept by the incremental parent→children index. */
  readonly childLinks: number
  /** Child records examined by `updateLoop` since setup. */
  readonly loopVisits: number
  /** Full artifact directory scans run since setup. */
  readonly artifactScans: number
  /** Artifact scans answered from the short-TTL cache. */
  readonly artifactCacheHits: number
  /** Directories currently cached. */
  readonly artifactCacheSize: number
  /** Sessions evicted by the `MAX_TRACKED_SESSIONS` bound. */
  readonly sessionsEvicted: number
  /** Root snapshots evicted by the `MAX_ROOT_STATES` bound. */
  readonly rootsEvicted: number
  /** Artifact-cache entries evicted by the `MAX_ARTIFACT_CACHE_ENTRIES` bound. */
  readonly artifactCacheEvicted: number
  /** Sessions currently in the write map (bounded by `MAX_WRITE_SESSIONS`). */
  readonly writesEntries: number
  /** Root snapshots currently in memory (bounded by `MAX_ROOT_STATES`). */
  readonly roots: number
  /** Write-map entries examined to answer a root total since setup (`0` = incremental). */
  readonly writesRootScanEntries: number
  /** Per-root write totals maintained incrementally; keyed by root session id. */
  readonly rootWriteEntries: number
}

export interface SessionRecord {
  parentID?: string
  agent?: string
  created: number
  /** Session location, learned from `session.created` or a later `session.get`. */
  directory?: string
}

export interface RootState {
  loop: LoopKind
  writes: number
  audits: number
  pair: boolean
  fix: boolean
  handoff: boolean
  state: boolean
  reports: number
  truncated: boolean
  warnedLoop: boolean
  warnedArtifacts: boolean
  pendingLoop: boolean
  pendingArtifacts: boolean
  at: number
  metadataSignature: string
}

export interface SessionEventLike {
  readonly id?: string
  readonly type?: string
  readonly created?: number
  readonly durable?: { readonly aggregateID?: string; readonly seq?: number }
  readonly data?: {
    readonly sessionID?: string
    readonly parentID?: string
    readonly agent?: string
    readonly location?: { readonly directory?: string }
  }
}

/** Root of `sessionID`'s known parent chain; unknown parents end the walk, `seen` cuts cycles. */
export function rootOfSession(sessions: ReadonlyMap<string, SessionRecord>, sessionID: string): string {
  let current = sessionID
  const seen = new Set<string>()
  while (!seen.has(current)) {
    seen.add(current)
    const parentID = sessions.get(current)?.parentID
    if (parentID === undefined || parentID === "") return current
    if (!sessions.has(parentID)) return current
    current = parentID
  }
  return current
}

/** The guard observes/classifies/reports only while the session's root is in `full` mode. */
export async function modeIsFull(runtime: ProtocolGuardRuntime, sessionID: string): Promise<boolean> {
  if (runtime.modeOf === undefined) return true
  try {
    return (await runtime.modeOf(sessionID)) === "full"
  } catch {
    return false
  }
}

export const TERMINAL_EVENTS: ReadonlySet<string> = new Set([
  "session.idle",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
])

export const AUDIT_AGENTS: ReadonlySet<string> = new Set(["empiric", "invariant"])

export const FIX_AGENT = "fix-runner"

/** Dedup windows: terminal events (durable position) and the per-root snapshots. */
export const SEEN_TERMINAL_EVENTS = 500

/** Upper bound on waiting for the subscription task to finish on cleanup. */
export const STREAM_DRAIN_TIMEOUT_MS = 1000

export function emptyState(): RootState {
  return {
    loop: "none",
    writes: 0,
    audits: 0,
    pair: false,
    fix: false,
    handoff: false,
    state: false,
    reports: 0,
    truncated: false,
    warnedLoop: false,
    warnedArtifacts: false,
    pendingLoop: false,
    pendingArtifacts: false,
    at: 0,
    metadataSignature: "",
  }
}

export function loopSignature(state: RootState): string {
  return [state.loop, state.writes, state.audits, state.pair, state.fix, state.warnedLoop].join("|")
}

export function metadataSignature(state: RootState): string {
  return [
    state.loop,
    state.writes,
    state.audits,
    state.pair,
    state.fix,
    state.handoff,
    state.state,
    state.reports,
    state.warnedLoop,
    state.warnedArtifacts,
  ].join("|")
}

export function snapshotOf(state: RootState): ProtocolSnapshot {
  return {
    loop: state.loop,
    writes: state.writes,
    audits: state.audits,
    pair: state.pair,
    fix: state.fix,
    handoff: state.handoff,
    state: state.state,
    reports: state.reports,
    truncated: state.truncated,
    warnedLoop: state.warnedLoop,
    warnedArtifacts: state.warnedArtifacts,
    at: state.at,
  }
}

/** Bound a session lookup so a hung store cannot stall the event loop. */
export async function bounded<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Dedup window for terminal events (durable position or event id). */
export class TerminalDedupe {
  private readonly seen = new Set<string>()
  private readonly order: string[] = []

  /** Record one terminal event; false when the same durable identity was already seen. */
  remember(event: SessionEventLike): boolean {
    const id = typeof event.id === "string" && event.id !== "" ? event.id : undefined
    const durable = event.durable
    const key =
      id ??
      (typeof durable?.aggregateID === "string" && typeof durable.seq === "number"
        ? `${durable.aggregateID}:${durable.seq}`
        : undefined)
    if (key === undefined) return true
    if (this.seen.has(key)) return false
    this.seen.add(key)
    this.order.push(key)
    if (this.order.length > SEEN_TERMINAL_EVENTS) {
      const oldest = this.order.shift()
      if (oldest !== undefined) this.seen.delete(oldest)
    }
    return true
  }

  clear(): void {
    this.seen.clear()
    this.order.length = 0
  }
}

/** Warned no-op guard for a disabled or unsupported host. */
export function unavailableGuard(config: ProtocolGuardConfig): ProtocolGuard {
  return {
    available: false,
    config,
    snapshot: async () => undefined,
    recordWrite: () => {},
    cleanup: async () => {},
    diagnostics: () => ({
      sessions: 0,
      childLinks: 0,
      loopVisits: 0,
      artifactScans: 0,
      artifactCacheHits: 0,
      artifactCacheSize: 0,
      sessionsEvicted: 0,
      rootsEvicted: 0,
      artifactCacheEvicted: 0,
      writesEntries: 0,
      roots: 0,
      writesRootScanEntries: 0,
      rootWriteEntries: 0,
    }),
  }
}

/** Loop classification of one root computed from its direct children. */
export interface LoopComputation {
  readonly kind: LoopKind
  readonly audits: number
  readonly pair: boolean
  readonly fix: boolean
  /** Child records examined (diagnostics `loopVisits`). */
  readonly visits: number
}

/**
 * Pure loop classification: `empiric` + `invariant` children form the pair;
 * `fix-runner` created at or after the first auditor closes the loop
 * (`audit+fix`); any other auditor activity is `audit`; none is `none`.
 */
export function computeLoop(
  childIDs: readonly string[],
  sessions: ReadonlyMap<string, SessionRecord>,
): LoopComputation {
  const auditAgents = new Set<string>()
  let audits = 0
  let fix = false
  let firstAudit = Number.POSITIVE_INFINITY
  for (const childID of childIDs) {
    const record = sessions.get(childID)
    if (record === undefined) continue
    const agent = normalizeAgent(record.agent)
    if (agent === undefined || !AUDIT_AGENTS.has(agent)) continue
    auditAgents.add(agent)
    audits += 1
    if (record.created < firstAudit) firstAudit = record.created
  }
  for (const childID of childIDs) {
    const record = sessions.get(childID)
    if (record === undefined) continue
    if (normalizeAgent(record.agent) !== FIX_AGENT) continue
    if (record.created >= firstAudit) fix = true
  }
  const pair = auditAgents.size === AUDIT_AGENTS.size
  const kind: LoopKind = pair && fix ? "audit+fix" : audits > 0 ? "audit" : "none"
  return { kind, audits, pair, fix, visits: childIDs.length }
}

/** `ctx.event.subscribe` is optional at runtime even though the type declares it. */
export function eventSubscriber(
  ctx: Plugin.Context,
): ((options: { signal: AbortSignal }) => AsyncIterable<unknown>) | undefined {
  const event = (ctx as { event?: unknown }).event
  if (typeof event !== "object" || event === null) return undefined
  const subscribe = (event as Record<string, unknown>).subscribe
  return typeof subscribe === "function"
    ? (subscribe.bind(event) as (options: { signal: AbortSignal }) => AsyncIterable<unknown>)
    : undefined
}

/**
 * Drain one event async iterator until `signal` aborts, the stream ends or a
 * read rejects. Every event goes through `onEvent`; a malformed event is
 * skipped, the iterator is always closed and the in-memory snapshot stays on
 * an ended stream.
 */
export async function drainSubscription(
  iterator: AsyncIterator<unknown>,
  signal: AbortSignal,
  onEvent: (event: SessionEventLike) => Promise<void>,
): Promise<void> {
  const aborted = new Promise<"aborted">((resolve) => {
    if (signal.aborted) {
      resolve("aborted")
      return
    }
    signal.addEventListener("abort", () => resolve("aborted"), { once: true })
  })
  try {
    while (true) {
      const step = await Promise.race([iterator.next(), aborted])
      if (step === "aborted") break
      if (step.done === true) break
      const event = step.value as SessionEventLike | null | undefined
      if (event === null || event === undefined) continue
      try {
        await onEvent(event)
      } catch {
        // A single malformed event must not kill the stream.
      }
    }
  } catch {
    // Subscription ended or the server went away; the in-memory snapshot stays.
  } finally {
    closeIteratorQuietly(iterator)
  }
}
