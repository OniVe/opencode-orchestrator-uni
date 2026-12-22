/**
 * session-budget-state — the usage/counters state model of the session protocol.
 *
 * Extracted from `session-budget` (W8b-2) without behaviour changes: the public
 * counters/usage views, the mutable per-session aggregates, the cumulative
 * usage parsers/mergers and the snapshot appliers live here. `session-budget`
 * keeps the runtime hooks and re-exports the public types, so every existing
 * import from `lib/session-budget` keeps working.
 *
 * The module depends only on `./session-budget-options` (cost-guard
 * thresholds) and `./util`; it must not import `session-budget` or `index`
 * — the runtime imports this module, never the reverse, so the graph stays
 * acyclic.
 */
import { type CostGuardConfig, coldMissLimitReached } from "./session-budget-options"
import { addSaturated, asRecord } from "./util"

/** Accumulated token usage of one session; `total` is the sum of the five components. */
export interface SessionUsageTokens {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly total: number
}

/** Cold-cache misses observed in one session (diagnostic, never a verdict). */
export interface SessionColdMisses {
  readonly count: number
  readonly inputTokens: number
  readonly costUsd: number
}

/** Where the usage aggregate came from: per-step events, a session-level cumulative snapshot, or nothing. */
export type SessionUsageSource = "none" | "steps" | "session"

/** Per-session usage telemetry collected from assistant step/message events. */
export interface SessionUsage {
  /**
   * `steps` — per-message `message.updated` / `session.step.*` usage;
   * `session` — a cumulative `session.usage.updated` snapshot or a `session.get`
   * fallback (no per-message breakdown, so cold-miss detection is unavailable);
   * `none` — no usage was ever observed.
   */
  readonly source: SessionUsageSource
  /** `true` only when the source exists **and** at least one numeric usage field was seen. */
  readonly available: boolean
  /**
   * `true` while the aggregate may lack cost or token totals: a step/message
   * snapshot arrived without one of them and no complete session-level snapshot
   * filled the gap yet. Absence of `cache.read` is tracked separately (cold rule).
   */
  readonly partial: boolean
  readonly costUsd: number
  readonly tokens: SessionUsageTokens
  /** `cacheRead / (input + cacheRead)`, `0` without prompt tokens. */
  readonly cacheHitRate: number
  /**
   * `cacheRead / (fresh + cacheRead)` over non-cold steps, `0` without warm
   * prompt tokens. Falls back to `cacheHitRate` when the per-step breakdown is
   * unavailable (`source: "session"`, an empty message window, or evicted
   * messages), because the cold split is unknown.
   */
  readonly cacheHitRateWarm: number
  /** `costUsd` per 1M total tokens, `0` without tokens. */
  readonly effectiveUsdPerM: number
  readonly coldMisses: SessionColdMisses
}

/** Where compaction counts come from: the event stream, or the legacy hook fallback. */
export type CompactionSource = "event" | "hook"

/** Counters of one session, as exposed by `tools.orch_uni.session_stats`. */
export interface SessionBudgetCounters {
  readonly sessionID: string
  readonly requests: number
  readonly promptTokensLast: number
  readonly promptTokensMax: number
  readonly promptTokensMedian: number
  readonly band: number
  /** The hard slice budget (`sessionGuard.hardPromptTokens`) was reached; the note is one-shot. */
  readonly budgetStop: boolean
  /** Confirmed **lossy** compactions only; handoff-backed compactions are in `handoffCompactions`. */
  readonly compactions: number
  /**
   * Confirmed handoff-backed compactions (the summary was the handoff itself).
   * Instance-scoped: not persisted, so a reload resets it; diagnostic, never a
   * verdict.
   */
  readonly handoffCompactions: number
  /** Compaction attempts observed through the always-registered hook. */
  readonly compactionAttempts: number
  readonly compactionFailures: number
  readonly compactionSource: CompactionSource
  readonly reminders: number
  readonly toolCalls: number
  readonly outputsCapped: number
  /** Characters kept out of context by capping (upper estimate; the stub is subtracted). */
  readonly outputCharsSaved: number
  /** Same value under the metric name used by new reports (kept for compatibility). */
  readonly outputCharsSavedEstimate: number
  /** Characters of every completed tool result in the session (capped or not). */
  readonly toolOutputChars: number
  /** Completed output characters by normalized tool name; every called tool has an entry. */
  readonly toolOutputCharsByTool: Readonly<Record<string, number>>
  /** Input-argument characters by normalized tool name (0 when the payload carries no input). */
  readonly toolInputCharsByTool: Readonly<Record<string, number>>
  /** Advisory notes queued for protected tools (`read`/`execute`/`subagent`). */
  readonly toolOutputAdvisories: number
  /** Advisory notes by protected tool name (one per tool per session). */
  readonly toolOutputAdvisoryByTool: Readonly<Record<string, number>>
  /** Reads that opened a capped output path (detected through the tool input path). */
  readonly stubReads: number
  /** Stub read-backs by the tool whose output was capped. */
  readonly stubReadByTool: Readonly<Record<string, number>>
  /** The session output budget was reached under `sessionMode: "stop"` (sticky). */
  readonly sessionOutputStop: boolean
  /** Calls refused because of the session output stop. */
  readonly sessionOutputBlocked: number
  /** The one-shot session-output note already fired (persisted, survives a reload). */
  readonly sessionOutputNoteWarned: boolean
  /** Hard-stop policy refusals (`hardStopMode: "block"|"handoff"`). */
  readonly blockedTools: number
  /** `block`/`handoff` calls allowed fail-open because a write path could not be determined. */
  readonly hardStopUnknown: number
  /** Host compactions requested by the soft-threshold policy (not confirmed compactions). */
  readonly compactionRequests: number
  /** `true` when `input.tools` had an unknown shape and was left out of the estimate. */
  readonly estimatePartial: boolean
  /**
   * Counters that include a stored record from an earlier plugin instance
   * (`session-state` document). `instanceCount` is the number of distinct
   * instances that contributed; `partial` means persistence was unavailable or
   * a read/write failed, so a cross-instance view cannot be guaranteed.
   */
  readonly persisted: boolean
  readonly instanceCount: number
  readonly partial: boolean
  /**
   * This session's in-memory state was evicted from the bounded map and later
   * re-created: counters that are not persisted (requests, band, tool calls)
   * start from zero, so the report is partial.
   */
  readonly evicted: boolean
  /** Assistant message snapshots dropped from the bounded per-session dedup window. */
  readonly evictedMessages: number
  /** Assistant message snapshots currently tracked (bounded by `limits.memory`). */
  readonly messagesTracked: number
  /** Runtime cost-policy warnings emitted for host/kit agents (`#max` outside the allowlist). */
  readonly costPolicyWarnings: number
  /** Hook errors plus bounded terminal `session.get` timeouts/failures; a dead event stream is in `guard.streamFailures`. */
  readonly errors: number
  /** All tool calls by normalized tool name (namespace stripped, lower-case). */
  readonly toolCallsByTool: Readonly<Record<string, number>>
  /** Capped outputs by normalized tool name; every called tool has an entry (possibly 0). */
  readonly toolOutputsCappedByTool: Readonly<Record<string, number>>
  /** Cost/cache telemetry from assistant `message.updated` events (zeros until one arrives). */
  readonly usage: SessionUsage
}

/** Last cumulative usage snapshot of one assistant message, deduplicated by its id. */
interface MutableMessageUsage {
  costUsd: number
  input: number
  output: number
  reasoning: number
  /** `undefined` until an event carried a finite `cache.read`: absence is not 0 for cold detection. */
  cacheRead: number | undefined
  cacheWrite: number
  /** The message currently satisfies the cold-miss rule. */
  cold: boolean
}

/** One parsed cumulative usage snapshot; a field stays `undefined` when it was absent or invalid. */
export interface ParsedUsage {
  readonly costUsd?: number
  readonly input?: number
  readonly output?: number
  readonly reasoning?: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
}

export interface MutableUsage {
  costUsd: number
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  coldMissCount: number
  coldMissInputTokens: number
  coldMissCostUsd: number
  source: SessionUsageSource
  /** At least one numeric usage field was observed; an id alone is not usage. */
  hasNumbers: boolean
  /** A cost field was observed in some per-message snapshot. */
  hasCost: boolean
  /** A token component (input/output/reasoning) was observed in some per-message snapshot. */
  hasTokens: boolean
  /** Some per-message snapshot lacked cost or token components. */
  sawIncomplete: boolean
  /** A late per-step event arrived after `source` became `session`: refresh at the next terminal. */
  sessionDirty: boolean
  /** Last cumulative session-level snapshot (`session.usage.updated`), applied only at terminal. */
  sessionSnapshot?: ParsedUsage
  /** Message id → its last cumulative snapshot (repeated events add only the growth). */
  messages: Map<string, MutableMessageUsage>
  /** Message ids whose snapshot was evicted from the bounded window (late events are ignored). */
  retiredMessages: Set<string>
  /** Number of message snapshots dropped by the bound. */
  evictedMessages: number
  /** The persisted message window was truncated or evicted on reload: the warm split is incomplete. */
  windowTruncated: boolean
}

/** One handoff checkpoint carried into a compaction; `path` is relative to the session directory. */
export interface HandoffCompactionNote {
  readonly path: string
  readonly chars: number
  readonly truncated: boolean
  /** The source actually cut at a limit; the note names it as the full file. */
  readonly truncatedPath?: string
}

export interface MutableCounters {
  sessionID: string
  requests: number
  promptTokensLast: number
  promptTokensMax: number
  samples: number[]
  band: number
  /**
   * Reset generation of the hard-stop flags. A confirmed handoff compaction
   * increments it and clears the sticky flags; a persisted document with an
   * older epoch may not resurrect them on reload (equal epochs still OR).
   */
  budgetEpoch: number
  /** The hard prompt budget was reached; stays true even if the note is not delivered. */
  budgetStop: boolean
  /** The hard-stop note already fired for this session (once per session). */
  hardStopWarned: boolean
  /** The hard-stop note is waiting for the next context request. */
  pendingHardStop: boolean
  compactions: number
  compactionAttempts: number
  compactionFailures: number
  /** First time this instance touched the session; the fallback freshness baseline. */
  firstSeenAt: number
  /** Last confirmed compaction (handoff or native); `0` until one is confirmed. */
  lastCompactionAt: number
  /** Confirmed handoff-backed compactions (instance-scoped). */
  handoffCompactions: number
  /** A handoff summary was written by the hook; waiting for `session.compaction.ended`. */
  handoffCompactionPending: HandoffCompactionNote | undefined
  /** A confirmed handoff compaction whose note is waiting for the next context. */
  pendingHandoffNote: HandoffCompactionNote | undefined
  /** Confirmed compactions whose lossy note was not delivered yet. */
  pendingConfirmed: number
  /** An attempt is in flight: a terminal event has not arrived yet. */
  tentative: boolean
  reminders: number
  toolCalls: number
  /** The auditor budget warning already fired for this session (once per session). */
  auditBudgetWarned: boolean
  /** The auditor budget warning is waiting for the next context request. */
  pendingAuditBudget: boolean
  outputsCapped: number
  outputCharsSaved: number
  /** Every completed tool result, capped or not. */
  toolOutputChars: number
  toolOutputCharsByTool: Record<string, number>
  toolInputCharsByTool: Record<string, number>
  /** Advisory notes queued for protected tools (unique per tool/session). */
  toolOutputAdvisories: number
  toolOutputAdvisoryByTool: Record<string, number>
  stubReads: number
  stubReadByTool: Record<string, number>
  /** Capped output path (normalized) → producing tool; bounded insertion order. */
  cappedOutputPaths: Map<string, string>
  sessionOutputStop: boolean
  sessionOutputBlocked: number
  /** The one-shot session-output note already fired (persisted). */
  sessionOutputNoteWarned: boolean
  /** The session-output note is waiting for the next context request (persisted). */
  pendingSessionOutputNote: boolean
  /** Protected tool names whose advisory note is waiting for the next context request. */
  pendingAdvisoryTools: Set<string>
  /** The one-shot stub read-back note already fired. */
  stubReadNoteWarned: boolean
  pendingStubReadNote: boolean
  blockedTools: number
  hardStopUnknown: number
  compactionRequests: number
  /** A soft-threshold compaction request was already made for this session. */
  autoCompactionRequested: boolean
  /** `input.tools` arrived in an unknown shape and was left out of the estimate. */
  estimatePartial: boolean
  /** A stored counter document was merged into this state. */
  persisted: boolean
  /** Persistence read/write failed for this session (or the storage API is absent). */
  partial: boolean
  /**
   * A legacy document without the output subset was merged: the session-output
   * counters before this instance are unknown, and every later document keeps
   * `outputPersisted: false` so the gap stays visible across reloads.
   */
  outputPartial: boolean
  /** One stored-counter write per session is queued at a time. */
  persistQueued: boolean
  /** Distinct plugin instances that contributed to this session's counters. */
  instances: Set<string>
  /** Runtime cost-policy warnings already emitted, by agent id. */
  costPolicyWarnedAgents: Set<string>
  /** Runtime cost-policy warnings emitted (warning-only; no model is changed). */
  costPolicyWarnings: number
  errors: number
  toolCallsByTool: Record<string, number>
  toolOutputsCappedByTool: Record<string, number>
  /** Cost/cache telemetry and the per-message deduplication window. */
  usage: MutableUsage
  /** The cold-miss note already fired for this session (once per session). */
  costNoteWarned: boolean
  /** The cold-miss note is waiting for the next context request. */
  pendingCostNote: boolean
  /** Deduplication window for compaction events (`event.id` / durable position). */
  seenCompactionEvents: Set<string>
  /** Last time any hook/event touched this state (LRU order for the map bound). */
  lastUsed: number
  /** This state was evicted and re-created: counters before the eviction are gone. */
  evicted: boolean
}

/** Aggregate counters saturate at `Number.MAX_SAFE_INTEGER` instead of drifting into imprecise floats. */
export const MAX_SAFE_SUM = Number.MAX_SAFE_INTEGER

/** A finite non-negative value clamped to the safe integer range, or `0`. */
function clampSaturated(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(value, MAX_SAFE_SUM)
}

/** A hostile usage number: a finite non-negative number clamped to MAX_SAFE_SUM, or `undefined` (absent ≠ 0). */
function optionalUsageNumber(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  return Math.min(value, MAX_SAFE_SUM)
}

/** Parse one cumulative usage snapshot (V1 `info`, V2 `data`, or a `session.get` answer). */
export function parseUsage(record: Record<string, unknown> | undefined): ParsedUsage {
  const tokens = asRecord(record?.tokens)
  const cache = asRecord(tokens?.cache)
  return {
    costUsd: optionalUsageNumber(record?.cost),
    input: optionalUsageNumber(tokens?.input),
    output: optionalUsageNumber(tokens?.output),
    reasoning: optionalUsageNumber(tokens?.reasoning),
    cacheRead: optionalUsageNumber(cache?.read),
    cacheWrite: optionalUsageNumber(cache?.write),
  }
}

/** At least one numeric usage field: an id alone is not usage, a zero is. */
function hasUsageNumbers(usage: ParsedUsage | undefined): boolean {
  return (
    usage !== undefined &&
    (usage.costUsd !== undefined ||
      usage.input !== undefined ||
      usage.output !== undefined ||
      usage.reasoning !== undefined ||
      usage.cacheRead !== undefined ||
      usage.cacheWrite !== undefined)
  )
}

/** A session-level snapshot with both cost and every token component (cache is tracked separately). */
function isCompleteUsage(usage: ParsedUsage | undefined): boolean {
  return (
    usage !== undefined &&
    usage.costUsd !== undefined &&
    usage.input !== undefined &&
    usage.output !== undefined &&
    usage.reasoning !== undefined
  )
}

/** Merge a newer cumulative snapshot into the stored one; an absent field keeps its last value. */
export function mergeSnapshot(previous: ParsedUsage | undefined, next: ParsedUsage): ParsedUsage {
  return {
    costUsd: next.costUsd ?? previous?.costUsd,
    input: next.input ?? previous?.input,
    output: next.output ?? previous?.output,
    reasoning: next.reasoning ?? previous?.reasoning,
    cacheRead: next.cacheRead ?? previous?.cacheRead,
    cacheWrite: next.cacheWrite ?? previous?.cacheWrite,
  }
}

/**
 * One cold miss: a large fresh prompt with a **known** small cache read.
 * `fresh = input + cache.write`, `prompt = input + cache.read + cache.write`;
 * an event without a finite `cache.read` is never a cold miss.
 */
export function isColdMiss(
  cacheRead: number | undefined,
  fresh: number,
  prompt: number,
  config: CostGuardConfig,
): boolean {
  return (
    cacheRead !== undefined &&
    fresh >= config.coldMissInputTokens &&
    cacheRead <= config.coldMissCacheTokens &&
    prompt >= config.coldMissPromptTokens
  )
}

function emptyUsage(): SessionUsage {
  return {
    source: "none",
    available: false,
    partial: false,
    costUsd: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    cacheHitRate: 0,
    cacheHitRateWarm: 0,
    effectiveUsdPerM: 0,
    coldMisses: { count: 0, inputTokens: 0, costUsd: 0 },
  }
}

export function emptyMutableUsage(): MutableUsage {
  return {
    costUsd: 0,
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    coldMissCount: 0,
    coldMissInputTokens: 0,
    coldMissCostUsd: 0,
    source: "none",
    hasNumbers: false,
    hasCost: false,
    hasTokens: false,
    sawIncomplete: false,
    sessionDirty: false,
    messages: new Map<string, MutableMessageUsage>(),
    retiredMessages: new Set<string>(),
    evictedMessages: 0,
    windowTruncated: false,
  }
}

/** The aggregate may still lack cost or token totals. */
export function isPartialUsage(usage: MutableUsage): boolean {
  return usage.sawIncomplete || !usage.hasCost || !usage.hasTokens || usage.evictedMessages > 0 || usage.windowTruncated
}

/**
 * Warm cache hit rate from the per-message window, excluding cold-miss steps.
 * A session-level snapshot, an empty message window, an evicted window or a
 * truncated persisted window has no reliable cold split: fall back to the
 * lifetime rate instead of reporting a partial-window ratio as if it were the
 * whole session.
 */
function warmCacheHitRate(usage: MutableUsage, lifetimeHitRate: number): number {
  if (usage.source !== "steps" || usage.messages.size === 0 || usage.evictedMessages > 0 || usage.windowTruncated) {
    return lifetimeHitRate
  }
  let warmFresh = 0
  let warmCacheRead = 0
  for (const message of usage.messages.values()) {
    if (message.cold) continue
    warmFresh = addSaturated(warmFresh, addSaturated(message.input, message.cacheWrite))
    warmCacheRead = addSaturated(warmCacheRead, message.cacheRead ?? 0)
  }
  const warmPrompt = addSaturated(warmFresh, warmCacheRead)
  if (warmPrompt <= 0) return 0
  const rate = warmCacheRead / warmPrompt
  return Number.isFinite(rate) ? rate : 0
}

/** Read-only view of the mutable aggregate, with derived rates recomputed per call. */
export function usageView(usage: MutableUsage): SessionUsage {
  let total = addSaturated(0, usage.input)
  total = addSaturated(total, usage.output)
  total = addSaturated(total, usage.reasoning)
  total = addSaturated(total, usage.cacheRead)
  total = addSaturated(total, usage.cacheWrite)
  const tokens: SessionUsageTokens = {
    input: usage.input,
    output: usage.output,
    reasoning: usage.reasoning,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    total,
  }
  const promptTokens = usage.input + usage.cacheRead
  const cacheHitRate = promptTokens > 0 ? usage.cacheRead / promptTokens : 0
  const lifetimeHitRate = Number.isFinite(cacheHitRate) ? cacheHitRate : 0
  const effectiveUsdPerM = total > 0 ? (usage.costUsd / total) * 1_000_000 : 0
  return {
    source: usage.source,
    available: usage.source !== "none" && usage.hasNumbers,
    partial: usage.source === "none" ? false : isPartialUsage(usage),
    costUsd: usage.costUsd,
    tokens,
    cacheHitRate: lifetimeHitRate,
    cacheHitRateWarm: warmCacheHitRate(usage, lifetimeHitRate),
    effectiveUsdPerM: Number.isFinite(effectiveUsdPerM) ? effectiveUsdPerM : 0,
    coldMisses: {
      count: usage.coldMissCount,
      inputTokens: usage.coldMissInputTokens,
      costUsd: usage.coldMissCostUsd,
    },
  }
}

/** Queue the one-shot cold-miss note when either configured limit is reached. */
function triggerCostNote(state: MutableCounters, config: CostGuardConfig): void {
  if (!config.enabled || state.costNoteWarned) return
  if (!coldMissLimitReached(config, { count: state.usage.coldMissCount, costUsd: state.usage.coldMissCostUsd })) {
    return
  }
  state.costNoteWarned = true
  state.pendingCostNote = true
}

/**
 * Fold one cumulative per-message usage snapshot into the session aggregate.
 *
 * `message.updated` (V1, key `info.id`) and `session.step.ended/failed` (V2, key
 * `assistantMessageID`) arrive several times per message and carry the
 * **cumulative** usage of that message. The guard keeps the component-wise
 * maximum seen for the id and adds only the growth: a repeated snapshot adds
 * nothing, a later larger one adds exactly the delta, and an out-of-order
 * smaller one never subtracts. Cold misses are recomputed for the message's
 * current cumulative snapshot, so the cold aggregate counts each cold message
 * once and follows its growth without double counting.
 *
 * Once a session-level aggregate (`source: "session"`) was applied, per-message
 * events are not added (that aggregate already includes them, and adding more
 * would double count); a numeric late event marks the aggregate dirty so the
 * next terminal refreshes it. A snapshot without cost or without a token
 * component sets `partial`, which a complete session snapshot at a terminal
 * clears. Returns `true` when numeric usage was folded.
 */
function recordCumulativeMessage(
  state: MutableCounters,
  id: string,
  parsed: ParsedUsage,
  config: CostGuardConfig,
  maxMessages: number,
): boolean {
  const usage = state.usage
  const parsedHasNumbers = hasUsageNumbers(parsed)
  if (usage.source === "session") {
    // The session aggregate already includes this step; adding it would double
    // count, but the aggregate is now stale and needs a terminal refresh.
    if (parsedHasNumbers) usage.sessionDirty = true
    return false
  }
  if (!parsedHasNumbers) return false
  // A snapshot evicted from the bounded window cannot be re-added: the delta
  // against its old value is unknown, and adding the full amount would double
  // count. The fact is already reported through `usage.evictedMessages`/partial.
  if (usage.retiredMessages.has(id)) return false
  const eventHasCost = parsed.costUsd !== undefined
  const eventHasTokens = parsed.input !== undefined || parsed.output !== undefined || parsed.reasoning !== undefined
  if (eventHasCost) usage.hasCost = true
  if (eventHasTokens) usage.hasTokens = true
  if (!eventHasCost || !eventHasTokens) usage.sawIncomplete = true
  const previous = usage.messages.get(id)
  if (previous === undefined && usage.messages.size >= maxMessages) {
    // Drop the oldest snapshot and remember its id: a late redelivery must be
    // ignored rather than counted from zero.
    const oldest = usage.messages.keys().next().value
    if (oldest !== undefined) {
      usage.messages.delete(oldest)
      usage.retiredMessages.add(oldest)
      usage.evictedMessages += 1
      while (usage.retiredMessages.size > maxMessages) {
        const retired = usage.retiredMessages.values().next().value
        if (retired === undefined) break
        usage.retiredMessages.delete(retired)
      }
    }
  }
  const snapshot: MutableMessageUsage = {
    costUsd: Math.max(previous?.costUsd ?? 0, parsed.costUsd ?? 0),
    input: Math.max(previous?.input ?? 0, parsed.input ?? 0),
    output: Math.max(previous?.output ?? 0, parsed.output ?? 0),
    reasoning: Math.max(previous?.reasoning ?? 0, parsed.reasoning ?? 0),
    cacheRead:
      parsed.cacheRead === undefined ? previous?.cacheRead : Math.max(previous?.cacheRead ?? 0, parsed.cacheRead),
    cacheWrite: Math.max(previous?.cacheWrite ?? 0, parsed.cacheWrite ?? 0),
    cold: false,
  }
  usage.costUsd = addSaturated(usage.costUsd, snapshot.costUsd - (previous?.costUsd ?? 0))
  usage.input = addSaturated(usage.input, snapshot.input - (previous?.input ?? 0))
  usage.output = addSaturated(usage.output, snapshot.output - (previous?.output ?? 0))
  usage.reasoning = addSaturated(usage.reasoning, snapshot.reasoning - (previous?.reasoning ?? 0))
  usage.cacheRead = addSaturated(usage.cacheRead, (snapshot.cacheRead ?? 0) - (previous?.cacheRead ?? 0))
  usage.cacheWrite = addSaturated(usage.cacheWrite, snapshot.cacheWrite - (previous?.cacheWrite ?? 0))

  const fresh = snapshot.input + snapshot.cacheWrite
  const prompt = snapshot.input + (snapshot.cacheRead ?? 0) + snapshot.cacheWrite
  const cold = isColdMiss(snapshot.cacheRead, fresh, prompt, config)
  const wasCold = previous?.cold === true
  const previousFresh = previous === undefined ? 0 : previous.input + previous.cacheWrite
  snapshot.cold = cold
  if (cold !== wasCold) usage.coldMissCount += cold ? 1 : -1
  usage.coldMissInputTokens = addSaturated(
    usage.coldMissInputTokens,
    (cold ? fresh : 0) - (wasCold ? previousFresh : 0),
  )
  usage.coldMissCostUsd = addSaturated(
    usage.coldMissCostUsd,
    (cold ? snapshot.costUsd : 0) - (wasCold ? (previous?.costUsd ?? 0) : 0),
  )
  usage.messages.set(id, snapshot)
  usage.hasNumbers = true
  if (usage.source === "none") usage.source = "steps"
  triggerCostNote(state, config)
  return true
}

/** V1 `message.updated`: assistant info keyed by `info.id`; a user message or a missing id is ignored. */
export function recordMessageUsage(
  state: MutableCounters,
  info: unknown,
  config: CostGuardConfig,
  maxMessages: number,
): void {
  const record = asRecord(info)
  if (record?.role !== "assistant") return
  const id = record.id
  if (typeof id !== "string" || id === "") return
  recordCumulativeMessage(state, id, parseUsage(record), config, maxMessages)
}

/** V2 `session.step.ended/failed`: a per-message snapshot keyed by `assistantMessageID`. */
export function recordStepUsage(
  state: MutableCounters,
  data: unknown,
  config: CostGuardConfig,
  maxMessages: number,
): void {
  const record = asRecord(data)
  const id = record?.assistantMessageID
  if (typeof id !== "string" || id === "") return
  recordCumulativeMessage(state, id, parseUsage(record), config, maxMessages)
}

/**
 * V2 `session.usage.updated`: a **cumulative session aggregate**. It is stored,
 * never added; the terminal handler applies it when no per-step usage was
 * observed. Once the source is already `session`, the new snapshot is applied
 * immediately (component-wise max is safe and late step events are ignored), so
 * `session_stats` does not show a stale cumulative value until the next idle.
 */
export function recordSessionSnapshot(state: MutableCounters, data: unknown): void {
  const parsed = parseUsage(asRecord(data))
  // An empty/stale event is not a snapshot: it must not merge the old values
  // back in and must not clear a dirty flag.
  if (!hasUsageNumbers(parsed)) return
  const merged = mergeSnapshot(state.usage.sessionSnapshot, parsed)
  state.usage.sessionSnapshot = merged
  if (state.usage.source === "session") {
    const result = applySessionSnapshot(state.usage, merged)
    // Only a genuine advance proves the aggregate is fresh; an equal/stale
    // snapshot leaves the dirty flag for the next terminal.
    if (result.advanced) state.usage.sessionDirty = false
  }
}

/** Result of applying a cumulative session snapshot: whether it applied and whether it grew the aggregate. */
export interface SnapshotApplyResult {
  readonly applied: boolean
  readonly advanced: boolean
}

/**
 * Apply a cumulative session-level snapshot (replacing, never adding) and mark
 * the source `session`. Per-step events observed afterwards are ignored by
 * `recordCumulativeMessage`; cold-miss detection is unavailable for this
 * source because there is no per-message breakdown, while cold misses already
 * detected on steps are retained. `advanced` is true only when cost or a token
 * component grew; callers clear the dirty flag only on a genuine advance.
 */
export function applySessionSnapshot(usage: MutableUsage, snapshot: ParsedUsage | undefined): SnapshotApplyResult {
  if (!hasUsageNumbers(snapshot)) return { applied: false, advanced: false }
  const nextCost = Math.max(usage.costUsd, clampSaturated(snapshot?.costUsd ?? 0))
  const nextInput = Math.max(usage.input, clampSaturated(snapshot?.input ?? 0))
  const nextOutput = Math.max(usage.output, clampSaturated(snapshot?.output ?? 0))
  const nextReasoning = Math.max(usage.reasoning, clampSaturated(snapshot?.reasoning ?? 0))
  const nextCacheRead = Math.max(usage.cacheRead, clampSaturated(snapshot?.cacheRead ?? 0))
  const nextCacheWrite = Math.max(usage.cacheWrite, clampSaturated(snapshot?.cacheWrite ?? 0))
  const advanced =
    nextCost > usage.costUsd ||
    nextInput > usage.input ||
    nextOutput > usage.output ||
    nextReasoning > usage.reasoning ||
    nextCacheRead > usage.cacheRead ||
    nextCacheWrite > usage.cacheWrite
  usage.costUsd = nextCost
  usage.input = nextInput
  usage.output = nextOutput
  usage.reasoning = nextReasoning
  usage.cacheRead = nextCacheRead
  usage.cacheWrite = nextCacheWrite
  if (snapshot?.costUsd !== undefined) usage.hasCost = true
  if (snapshot?.input !== undefined || snapshot?.output !== undefined || snapshot?.reasoning !== undefined) {
    usage.hasTokens = true
  }
  if (isCompleteUsage(snapshot)) usage.sawIncomplete = false
  usage.source = "session"
  usage.hasNumbers = true
  return { applied: true, advanced }
}

export function emptyCounters(sessionID: string, source: CompactionSource): SessionBudgetCounters {
  return {
    sessionID,
    requests: 0,
    promptTokensLast: 0,
    promptTokensMax: 0,
    promptTokensMedian: 0,
    band: 0,
    budgetStop: false,
    compactions: 0,
    handoffCompactions: 0,
    compactionAttempts: 0,
    compactionFailures: 0,
    compactionSource: source,
    reminders: 0,
    toolCalls: 0,
    outputsCapped: 0,
    outputCharsSaved: 0,
    outputCharsSavedEstimate: 0,
    toolOutputChars: 0,
    toolOutputCharsByTool: {},
    toolInputCharsByTool: {},
    toolOutputAdvisories: 0,
    toolOutputAdvisoryByTool: {},
    stubReads: 0,
    stubReadByTool: {},
    sessionOutputStop: false,
    sessionOutputBlocked: 0,
    sessionOutputNoteWarned: false,
    blockedTools: 0,
    hardStopUnknown: 0,
    compactionRequests: 0,
    estimatePartial: false,
    persisted: false,
    instanceCount: 0,
    partial: false,
    evicted: false,
    evictedMessages: 0,
    messagesTracked: 0,
    costPolicyWarnings: 0,
    errors: 0,
    toolCallsByTool: {},
    toolOutputsCappedByTool: {},
    usage: emptyUsage(),
  }
}
