/**
 * session-budget-persist — the persisted counter document of the session guard.
 *
 * One JSON document per session stores the subset of counters that must survive
 * a plugin reload: sticky stops, compaction counters, blocked-tool counts, the
 * session-output totals and the cumulative usage aggregate with its newest
 * message snapshots (ids and numbers only — never prompt text, arguments or
 * paths). Every function here is pure or storage-shaped: the runtime owns the
 * state map, the locks and the write queue, and calls these to parse, merge and
 * serialize.
 *
 * The merge direction is always max/OR: a reload or a second plugin instance may
 * only raise a counter, never move one backwards. A legacy v1 document (it
 * predates the session-output subset) is merged but marks the result
 * `outputPersisted: false`, so a caller can say `partial` instead of presenting
 * missing counters as zeros.
 *
 * This module must stay a leaf: it imports the state model, `./util` and the
 * host's storage type, never `session-budget.ts`/`index.ts` (that would be a
 * cycle).
 */
import type { Plugin } from "@opencode/plugin"
import { MAX_SAFE_SUM, type MutableCounters, type SessionUsageSource } from "./session-budget-state"
import { asRecord } from "./util"

/** Storage key of one session's persisted counters; the session id is encoded as one path-safe segment. */
export const SESSION_STATE_KEY_PREFIX = "orchestrator.uni/session-state/v1/"

/** Counter document version; a different version is left untouched and ignored. */
const PERSISTED_STATE_VERSION = 2

/** Newest message snapshots kept for reload deduplication (ids and numbers only). */
const MAX_PERSISTED_MESSAGES = 64

/** Instance ids kept for `instanceCount`; older ids are dropped. */
const MAX_INSTANCE_IDS = 8

/** Bound on waiting for queued counter writes at unload. */
export const STATE_FLUSH_TIMEOUT_MS = 1000

/** Bound on a hook waiting for the stored counters of a session (fail-open). */
export const STATE_LOAD_WAIT_MS = 500

export interface PersistedMessageUsage {
  readonly costUsd: number
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead?: number
  readonly cacheWrite: number
  readonly cold: boolean
}

export interface PersistedUsage {
  readonly costUsd: number
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly coldMissCount: number
  readonly coldMissInputTokens: number
  readonly coldMissCostUsd: number
  readonly hasNumbers: boolean
  readonly hasCost: boolean
  readonly hasTokens: boolean
  readonly sawIncomplete: boolean
  readonly source: SessionUsageSource
  /**
   * The stored message window was truncated or evicted before persistence, so
   * the warm cold-split is incomplete. Legacy documents without the field read
   * as `false` (exact for ≤64 messages; >64 cannot be detected).
   */
  readonly messagesTruncated: boolean
  readonly messages: ReadonlyArray<readonly [string, PersistedMessageUsage]>
}

/** Session-output counters persisted for a reload (the per-tool breakdown stays instance-scoped). */
export interface PersistedOutput {
  readonly sessionOutputStop: boolean
  readonly sessionOutputNoteWarned: boolean
  readonly pendingSessionOutputNote: boolean
  readonly toolOutputChars: number
  readonly sessionOutputBlocked: number
  readonly toolOutputAdvisories: number
  readonly stubReads: number
}

export interface PersistedSessionState {
  readonly v: 2
  readonly instances: readonly string[]
  /**
   * Reset generation of the hard-stop flags. A newer document wins the flags
   * (a confirmed handoff compaction can clear them), equal epochs OR, and an
   * older document cannot resurrect flags a reset already cleared. Missing in
   * legacy documents → `0`, so the version stays `2`.
   */
  readonly budgetEpoch: number
  readonly budgetStop: boolean
  readonly hardStopWarned: boolean
  readonly pendingHardStop: boolean
  readonly compactions: number
  readonly compactionAttempts: number
  readonly compactionRequests: number
  readonly autoCompactionRequested: boolean
  readonly blockedTools: number
  readonly hardStopUnknown: number
  /** `sessionMode: "stop"` flag and cumulative output characters survive a reload. */
  readonly output: PersistedOutput
  /**
   * `false` for a legacy v1 document: the output counters were never stored, so a
   * load must mark the counters partial instead of claiming a complete view.
   */
  readonly outputPersisted: boolean
  readonly usage: PersistedUsage
}

function nonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(value, MAX_SAFE_SUM) : undefined
}

function persistedBoolean(value: unknown): boolean {
  return value === true
}

function persistedMessage(value: unknown): PersistedMessageUsage | undefined {
  const record = asRecord(value)
  if (record === undefined) return undefined
  const cacheRead = nonNegative(record.cacheRead)
  return {
    costUsd: nonNegative(record.costUsd) ?? 0,
    input: nonNegative(record.input) ?? 0,
    output: nonNegative(record.output) ?? 0,
    reasoning: nonNegative(record.reasoning) ?? 0,
    ...(cacheRead === undefined ? {} : { cacheRead }),
    cacheWrite: nonNegative(record.cacheWrite) ?? 0,
    cold: persistedBoolean(record.cold),
  }
}

function persistedUsage(value: unknown): PersistedUsage {
  const record = asRecord(value)
  const source =
    record?.source === "session" || record?.source === "steps" || record?.source === "none" ? record.source : "none"
  const messages: Array<readonly [string, PersistedMessageUsage]> = []
  if (Array.isArray(record?.messages)) {
    for (const item of record.messages) {
      if (!Array.isArray(item) || typeof item[0] !== "string" || item[0] === "") continue
      const parsed = persistedMessage(item[1])
      if (parsed !== undefined) messages.push([item[0], parsed])
    }
  }
  return {
    costUsd: nonNegative(record?.costUsd) ?? 0,
    input: nonNegative(record?.input) ?? 0,
    output: nonNegative(record?.output) ?? 0,
    reasoning: nonNegative(record?.reasoning) ?? 0,
    cacheRead: nonNegative(record?.cacheRead) ?? 0,
    cacheWrite: nonNegative(record?.cacheWrite) ?? 0,
    coldMissCount: nonNegative(record?.coldMissCount) ?? 0,
    coldMissInputTokens: nonNegative(record?.coldMissInputTokens) ?? 0,
    coldMissCostUsd: nonNegative(record?.coldMissCostUsd) ?? 0,
    hasNumbers: persistedBoolean(record?.hasNumbers),
    hasCost: persistedBoolean(record?.hasCost),
    hasTokens: persistedBoolean(record?.hasTokens),
    sawIncomplete: persistedBoolean(record?.sawIncomplete),
    source,
    messagesTruncated: persistedBoolean(record?.messagesTruncated) || messages.length > MAX_PERSISTED_MESSAGES,
    messages: messages.slice(-MAX_PERSISTED_MESSAGES),
  }
}

/** Parse one stored document; unknown versions/shapes are ignored, never fatal. */
export function parsePersistedState(raw: unknown): PersistedSessionState | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined
  // v1 documents predate the persisted session-output counters; they are still
  // merged (counters are never lost on a version bump), but the caller marks the
  // state partial because the output subset is missing.
  const version = record.v
  if (version !== 1 && version !== PERSISTED_STATE_VERSION) return undefined
  const instances: string[] = []
  if (Array.isArray(record.instances)) {
    for (const item of record.instances) {
      if (typeof item === "string" && item !== "" && !instances.includes(item)) instances.push(item)
    }
  }
  const output = asRecord(record.output)
  return {
    v: PERSISTED_STATE_VERSION,
    instances: instances.slice(-MAX_INSTANCE_IDS),
    budgetEpoch: nonNegative(record.budgetEpoch) ?? 0,
    budgetStop: persistedBoolean(record.budgetStop),
    hardStopWarned: persistedBoolean(record.hardStopWarned),
    pendingHardStop: persistedBoolean(record.pendingHardStop),
    compactions: nonNegative(record.compactions) ?? 0,
    compactionAttempts: nonNegative(record.compactionAttempts) ?? 0,
    compactionRequests: nonNegative(record.compactionRequests) ?? 0,
    autoCompactionRequested: persistedBoolean(record.autoCompactionRequested),
    blockedTools: nonNegative(record.blockedTools) ?? 0,
    hardStopUnknown: nonNegative(record.hardStopUnknown) ?? 0,
    output: {
      sessionOutputStop: persistedBoolean(output?.sessionOutputStop),
      sessionOutputNoteWarned: persistedBoolean(output?.sessionOutputNoteWarned),
      pendingSessionOutputNote: persistedBoolean(output?.pendingSessionOutputNote),
      toolOutputChars: nonNegative(output?.toolOutputChars) ?? 0,
      sessionOutputBlocked: nonNegative(output?.sessionOutputBlocked) ?? 0,
      toolOutputAdvisories: nonNegative(output?.toolOutputAdvisories) ?? 0,
      stubReads: nonNegative(output?.stubReads) ?? 0,
    },
    outputPersisted: version === PERSISTED_STATE_VERSION && record.outputPersisted === true,
    usage: persistedUsage(record.usage),
  }
}

/**
 * Merge the hard-stop flag triple under `budgetEpoch`. A document with a newer
 * epoch wins outright (a confirmed handoff compaction writes epoch+1 with the
 * flags cleared), equal epochs keep the historical max/OR, and an older
 * document cannot resurrect a flag a reset already cleared. The result is
 * `{ epoch, flags }` in the same order in every caller.
 */
function mergeStopFlags(
  epoch: number,
  stop: boolean,
  warned: boolean,
  pending: boolean,
  docEpoch: number,
  docStop: boolean,
  docWarned: boolean,
  docPending: boolean,
): {
  readonly budgetEpoch: number
  readonly budgetStop: boolean
  readonly hardStopWarned: boolean
  readonly pendingHardStop: boolean
} {
  if (docEpoch > epoch) {
    return {
      budgetEpoch: docEpoch,
      budgetStop: docStop,
      hardStopWarned: docWarned,
      pendingHardStop: docPending,
    }
  }
  if (docEpoch < epoch)
    return { budgetEpoch: epoch, budgetStop: stop, hardStopWarned: warned, pendingHardStop: pending }
  return {
    budgetEpoch: epoch,
    budgetStop: stop || docStop,
    hardStopWarned: warned || docWarned,
    pendingHardStop: pending || docPending,
  }
}

/** Merge a loaded document into live counters; max/OR only, so no counter can move backwards. */
export function mergePersistedIntoState(state: MutableCounters, doc: PersistedSessionState, maxMessages: number): void {
  const stop = mergeStopFlags(
    state.budgetEpoch,
    state.budgetStop,
    state.hardStopWarned,
    state.pendingHardStop,
    doc.budgetEpoch,
    doc.budgetStop,
    doc.hardStopWarned,
    doc.pendingHardStop,
  )
  state.budgetEpoch = stop.budgetEpoch
  state.budgetStop = stop.budgetStop
  state.hardStopWarned = stop.hardStopWarned
  state.pendingHardStop = stop.pendingHardStop
  state.compactions = Math.max(state.compactions, doc.compactions)
  state.compactionAttempts = Math.max(state.compactionAttempts, doc.compactionAttempts)
  state.compactionRequests = Math.max(state.compactionRequests, doc.compactionRequests)
  state.autoCompactionRequested = state.autoCompactionRequested || doc.autoCompactionRequested
  state.blockedTools = Math.max(state.blockedTools, doc.blockedTools)
  state.hardStopUnknown = Math.max(state.hardStopUnknown, doc.hardStopUnknown)
  state.sessionOutputStop = state.sessionOutputStop || doc.output.sessionOutputStop
  state.sessionOutputNoteWarned = state.sessionOutputNoteWarned || doc.output.sessionOutputNoteWarned
  state.pendingSessionOutputNote = state.pendingSessionOutputNote || doc.output.pendingSessionOutputNote
  state.toolOutputChars = Math.max(state.toolOutputChars, doc.output.toolOutputChars)
  state.sessionOutputBlocked = Math.max(state.sessionOutputBlocked, doc.output.sessionOutputBlocked)
  state.toolOutputAdvisories = Math.max(state.toolOutputAdvisories, doc.output.toolOutputAdvisories)
  state.stubReads = Math.max(state.stubReads, doc.output.stubReads)
  // A legacy v1 document cannot prove the output counters: mark the merged view
  // partial instead of presenting zeros as a complete answer, and remember the
  // gap so later documents keep saying `outputPersisted: false`.
  if (!doc.outputPersisted) {
    state.outputPartial = true
    state.partial = true
  }
  for (const id of doc.instances) state.instances.add(id)
  const usage = state.usage
  const stored = doc.usage
  usage.costUsd = Math.max(usage.costUsd, stored.costUsd)
  usage.input = Math.max(usage.input, stored.input)
  usage.output = Math.max(usage.output, stored.output)
  usage.reasoning = Math.max(usage.reasoning, stored.reasoning)
  usage.cacheRead = Math.max(usage.cacheRead, stored.cacheRead)
  usage.cacheWrite = Math.max(usage.cacheWrite, stored.cacheWrite)
  usage.coldMissCount = Math.max(usage.coldMissCount, stored.coldMissCount)
  usage.coldMissInputTokens = Math.max(usage.coldMissInputTokens, stored.coldMissInputTokens)
  usage.coldMissCostUsd = Math.max(usage.coldMissCostUsd, stored.coldMissCostUsd)
  usage.hasNumbers = usage.hasNumbers || stored.hasNumbers
  usage.hasCost = usage.hasCost || stored.hasCost
  usage.hasTokens = usage.hasTokens || stored.hasTokens
  usage.sawIncomplete = usage.sawIncomplete || stored.sawIncomplete
  usage.windowTruncated =
    usage.windowTruncated || stored.messagesTruncated || stored.messages.length > MAX_PERSISTED_MESSAGES
  if (stored.source !== "none") {
    // A stored aggregate ends at the previous unload: new step events must add
    // their growth, and a terminal event must reconcile it with `session.get`.
    if (usage.source === "none") usage.source = "steps"
    usage.sessionDirty = usage.sessionDirty || stored.source === "session"
    usage.sawIncomplete = true
  }
  for (const [id, snapshot] of stored.messages) {
    if (usage.messages.has(id)) continue
    if (usage.messages.size >= maxMessages) {
      const oldest = usage.messages.keys().next().value
      if (oldest !== undefined) {
        usage.messages.delete(oldest)
        usage.retiredMessages.add(oldest)
        usage.evictedMessages += 1
      }
    }
    usage.messages.set(id, {
      costUsd: snapshot.costUsd,
      input: snapshot.input,
      output: snapshot.output,
      reasoning: snapshot.reasoning,
      cacheRead: snapshot.cacheRead,
      cacheWrite: snapshot.cacheWrite,
      cold: snapshot.cold,
    })
  }
  state.persisted = true
}

/** Serialize live counters; ids and numbers only — never prompt text, arguments or paths. */
export function persistedFromState(state: MutableCounters, instanceID: string): PersistedSessionState {
  const instances = [...state.instances]
  if (!instances.includes(instanceID)) instances.push(instanceID)
  while (instances.length > MAX_INSTANCE_IDS) instances.shift()
  const messages: Array<readonly [string, PersistedMessageUsage]> = []
  for (const [id, snapshot] of state.usage.messages) {
    messages.push([
      id,
      {
        costUsd: snapshot.costUsd,
        input: snapshot.input,
        output: snapshot.output,
        reasoning: snapshot.reasoning,
        ...(snapshot.cacheRead === undefined ? {} : { cacheRead: snapshot.cacheRead }),
        cacheWrite: snapshot.cacheWrite,
        cold: snapshot.cold,
      },
    ])
  }
  return {
    v: PERSISTED_STATE_VERSION,
    instances: instances.slice(-MAX_INSTANCE_IDS),
    budgetEpoch: state.budgetEpoch,
    budgetStop: state.budgetStop,
    hardStopWarned: state.hardStopWarned,
    pendingHardStop: state.pendingHardStop,
    compactions: state.compactions,
    compactionAttempts: state.compactionAttempts,
    compactionRequests: state.compactionRequests,
    autoCompactionRequested: state.autoCompactionRequested,
    blockedTools: state.blockedTools,
    hardStopUnknown: state.hardStopUnknown,
    output: {
      sessionOutputStop: state.sessionOutputStop,
      sessionOutputNoteWarned: state.sessionOutputNoteWarned,
      pendingSessionOutputNote: state.pendingSessionOutputNote,
      toolOutputChars: state.toolOutputChars,
      sessionOutputBlocked: state.sessionOutputBlocked,
      toolOutputAdvisories: state.toolOutputAdvisories,
      stubReads: state.stubReads,
    },
    outputPersisted: !state.outputPartial,
    usage: {
      costUsd: state.usage.costUsd,
      input: state.usage.input,
      output: state.usage.output,
      reasoning: state.usage.reasoning,
      cacheRead: state.usage.cacheRead,
      cacheWrite: state.usage.cacheWrite,
      coldMissCount: state.usage.coldMissCount,
      coldMissInputTokens: state.usage.coldMissInputTokens,
      coldMissCostUsd: state.usage.coldMissCostUsd,
      hasNumbers: state.usage.hasNumbers,
      hasCost: state.usage.hasCost,
      hasTokens: state.usage.hasTokens,
      sawIncomplete: state.usage.sawIncomplete,
      source: state.usage.source,
      messagesTruncated:
        state.usage.windowTruncated ||
        state.usage.evictedMessages > 0 ||
        state.usage.messages.size > MAX_PERSISTED_MESSAGES,
      messages: messages.slice(-MAX_PERSISTED_MESSAGES),
    },
  }
}

export function mergePersistedUsage(base: PersistedUsage, next: PersistedUsage): PersistedUsage {
  const messages = new Map<string, PersistedMessageUsage>()
  for (const [id, snapshot] of [...base.messages, ...next.messages]) {
    const previous = messages.get(id)
    if (previous === undefined) {
      messages.set(id, snapshot)
      continue
    }
    // Component-wise max: another instance may have written a stale/smaller
    // snapshot for the same message; a merge must never move a value backwards.
    const cacheRead =
      previous.cacheRead === undefined
        ? snapshot.cacheRead
        : snapshot.cacheRead === undefined
          ? previous.cacheRead
          : Math.max(previous.cacheRead, snapshot.cacheRead)
    messages.set(id, {
      costUsd: Math.max(previous.costUsd, snapshot.costUsd),
      input: Math.max(previous.input, snapshot.input),
      output: Math.max(previous.output, snapshot.output),
      reasoning: Math.max(previous.reasoning, snapshot.reasoning),
      ...(cacheRead === undefined ? {} : { cacheRead }),
      cacheWrite: Math.max(previous.cacheWrite, snapshot.cacheWrite),
      cold: previous.cold || snapshot.cold,
    })
  }
  const mergedMessages = [...messages.entries()]
  return {
    costUsd: Math.max(base.costUsd, next.costUsd),
    input: Math.max(base.input, next.input),
    output: Math.max(base.output, next.output),
    reasoning: Math.max(base.reasoning, next.reasoning),
    cacheRead: Math.max(base.cacheRead, next.cacheRead),
    cacheWrite: Math.max(base.cacheWrite, next.cacheWrite),
    coldMissCount: Math.max(base.coldMissCount, next.coldMissCount),
    coldMissInputTokens: Math.max(base.coldMissInputTokens, next.coldMissInputTokens),
    coldMissCostUsd: Math.max(base.coldMissCostUsd, next.coldMissCostUsd),
    hasNumbers: base.hasNumbers || next.hasNumbers,
    hasCost: base.hasCost || next.hasCost,
    hasTokens: base.hasTokens || next.hasTokens,
    sawIncomplete: base.sawIncomplete || next.sawIncomplete,
    // A session snapshot on either side includes all earlier events; keep the
    // stronger source so a future load still reconciles at a terminal.
    source:
      base.source === "session" || next.source === "session"
        ? "session"
        : base.source === "steps" || next.source === "steps"
          ? "steps"
          : "none",
    messagesTruncated:
      base.messagesTruncated || next.messagesTruncated || mergedMessages.length > MAX_PERSISTED_MESSAGES,
    messages: mergedMessages.slice(-MAX_PERSISTED_MESSAGES),
  }
}

/** Merge two stored documents; another instance may have written since our snapshot. */
export function mergePersistedDocuments(
  base: PersistedSessionState | undefined,
  next: PersistedSessionState,
): PersistedSessionState {
  if (base === undefined) return next
  const instances = [...base.instances]
  for (const id of next.instances) if (!instances.includes(id)) instances.push(id)
  const stop = mergeStopFlags(
    base.budgetEpoch,
    base.budgetStop,
    base.hardStopWarned,
    base.pendingHardStop,
    next.budgetEpoch,
    next.budgetStop,
    next.hardStopWarned,
    next.pendingHardStop,
  )
  return {
    v: PERSISTED_STATE_VERSION,
    instances: instances.slice(-MAX_INSTANCE_IDS),
    budgetEpoch: stop.budgetEpoch,
    budgetStop: stop.budgetStop,
    hardStopWarned: stop.hardStopWarned,
    pendingHardStop: stop.pendingHardStop,
    compactions: Math.max(base.compactions, next.compactions),
    compactionAttempts: Math.max(base.compactionAttempts, next.compactionAttempts),
    compactionRequests: Math.max(base.compactionRequests, next.compactionRequests),
    autoCompactionRequested: base.autoCompactionRequested || next.autoCompactionRequested,
    blockedTools: Math.max(base.blockedTools, next.blockedTools),
    hardStopUnknown: Math.max(base.hardStopUnknown, next.hardStopUnknown),
    output: {
      sessionOutputStop: base.output.sessionOutputStop || next.output.sessionOutputStop,
      sessionOutputNoteWarned: base.output.sessionOutputNoteWarned || next.output.sessionOutputNoteWarned,
      pendingSessionOutputNote: base.output.pendingSessionOutputNote || next.output.pendingSessionOutputNote,
      toolOutputChars: Math.max(base.output.toolOutputChars, next.output.toolOutputChars),
      sessionOutputBlocked: Math.max(base.output.sessionOutputBlocked, next.output.sessionOutputBlocked),
      toolOutputAdvisories: Math.max(base.output.toolOutputAdvisories, next.output.toolOutputAdvisories),
      stubReads: Math.max(base.output.stubReads, next.output.stubReads),
    },
    outputPersisted: base.outputPersisted && next.outputPersisted,
    usage: mergePersistedUsage(base.usage, next.usage),
  }
}

/** Stable structural equality of two persisted documents (same constructor order). */
export function persistedEqual(left: PersistedSessionState, right: PersistedSessionState): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export type CounterStorage = Pick<Plugin.Context["storage"], "get" | "set" | "remove">

export function counterStorage(ctx: Plugin.Context): CounterStorage | undefined {
  const storage = (ctx as { storage?: unknown }).storage
  if (typeof storage !== "object" || storage === null) return undefined
  const { get, set, remove } = storage as Record<string, unknown>
  if (typeof get !== "function" || typeof set !== "function" || typeof remove !== "function") return undefined
  return storage as CounterStorage
}
