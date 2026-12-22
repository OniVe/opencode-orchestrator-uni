/**
 * session-budget-store — the per-session state and persistence layer of the
 * session protocol.
 *
 * Extracted from `session-budget` (W8c) without behaviour changes: the bounded
 * in-memory counters map, the per-session storage document (load, coalesced
 * write, cross-process merge-retry, remove, bounded flush), the delete/re-create
 * tombstones and the root+descendants slice aggregation live here. The runtime
 * hooks, the compaction consumer and `createSessionBudget` consume this store;
 * the store imports only the extracted leaves (`options`, `state`, `persist`)
 * and `util`/`storage-*`, so the graph stays acyclic.
 *
 * A storage failure is fail-open by construction: it marks the counters partial
 * and disables persistence with one warning, never rejects a hook.
 */
import type { Plugin } from "@opencode/plugin"
import { DEFAULT_CONFIG, type SessionBudgetConfig, type SessionGuardScope } from "./session-budget-options"
import {
  type CounterStorage,
  counterStorage,
  mergePersistedDocuments,
  mergePersistedIntoState,
  type PersistedSessionState,
  parsePersistedState,
  persistedEqual,
  persistedFromState,
  SESSION_STATE_KEY_PREFIX,
  STATE_FLUSH_TIMEOUT_MS,
  STATE_LOAD_WAIT_MS,
} from "./session-budget-persist"
import { emptyMutableUsage, type MutableCounters } from "./session-budget-state"
import { encodeStorageKeySegment } from "./storage-keys"
import { withStorageLock } from "./storage-lock"
import { errorMessage } from "./util"

/** Bound on the sessions one slice aggregation reads (root included). */
export const MAX_SLICE_MEMBERS = 64

/**
 * Structural view of the child-session tree. The plugin passes its
 * `SessionIndex`; the interface lives here (not in `lib/tools`) so the budget
 * never imports the tools module and the two stay acyclic.
 */
export interface SessionTreeLookup {
  /** Root of the known parent chain; an unknown parent returns the current id. */
  rootOf(sessionID: string): string
  /** Known descendants of `root` without the root itself, duplicate-free. */
  descendantsOf(root: string): string[]
}

/** Root+descendants budget view of one session, exposed by `session_stats.slice`. */
export interface SessionSlice {
  readonly root: string
  /** Root plus known descendants, at most `MAX_SLICE_MEMBERS` ids. */
  readonly sessionIDs: readonly string[]
  /** Members whose counters could not be proven loaded (state missing or `partial`). */
  readonly unknownMembers: readonly string[]
  /** `true` when the slice was cut at the cap or at least one member is unknown. */
  readonly partial: boolean
  /** Sum of `promptTokensLast` over the loaded members (the value the hard stop compares). */
  readonly promptTokensLast: number
  /** Sum of `promptTokensMax` over the loaded members. */
  readonly promptTokensMax: number
  /** A loaded member's sticky stop, or the slice total at/above the hard threshold. */
  readonly budgetStop: boolean
  readonly scope: SessionGuardScope
}

/**
 * Bounds of the guard's in-memory maps. Generous by default: a long-lived
 * server must not grow without bound, but 2000 sessions / 10 000 message
 * snapshots per session / 10 000 delete tombstones are far above a normal run.
 * A smaller value is a test seam (`runtime.bounds`); production uses these.
 */
export interface SessionBudgetMemoryBounds {
  readonly maxSessions: number
  readonly maxMessagesPerSession: number
  readonly maxDeletedSessions: number
  /** Sessions whose stored counters are considered loaded/looked up (bounded ids only). */
  readonly maxLoadedSessions: number
  /** Cached `sessionID → output directory` entries (a capped session needs one). */
  readonly maxSessionDirectories: number
}

export const DEFAULT_MEMORY_BOUNDS: SessionBudgetMemoryBounds = {
  maxSessions: 2000,
  maxMessagesPerSession: 10_000,
  maxDeletedSessions: 10_000,
  maxLoadedSessions: 20_000,
  maxSessionDirectories: 2_000,
}

/** Read-only memory accounting for `session_stats.limits.memory`. */
export interface SessionBudgetMemory {
  readonly maxSessions: number
  readonly trackedSessions: number
  /** Sessions dropped from the map since setup (their next event starts a partial state). */
  readonly evictedSessions: number
  readonly maxMessagesPerSession: number
  readonly maxDeletedSessions: number
  /** Tombstones currently held against late events for deleted sessions. */
  readonly deletedSessions: number
  /** Ids remembered as loaded/looked up (bounded LRU, never a second storage read while present). */
  readonly loadedSessions: number
  readonly maxLoadedSessions: number
  /** Cached per-session output directories. */
  readonly sessionDirectories: number
  readonly maxSessionDirectories: number
}

/** What `createSessionStateStore` needs from the plugin entry and the runtime seam. */
export interface SessionStateStoreOptions {
  readonly ctx: Plugin.Context
  readonly config?: SessionBudgetConfig
  /** One id per plugin instance; persisted documents carry it for instance accounting. */
  readonly instanceID: string
  readonly warn: (message: string) => void
  /** Test seam: partial overrides of the in-memory map bounds. */
  readonly bounds?: Partial<SessionBudgetMemoryBounds>
  /** Child-session tree for slice accounting; `undefined` keeps per-session accounting. */
  readonly tree?: SessionTreeLookup
}

/**
 * The live per-session layer shared by the event consumer, the context/tool
 * hooks and the compaction hook. All maps are bounded; every storage path is
 * fail-open and never rejects.
 */
export interface SessionStateStore {
  readonly states: Map<string, MutableCounters>
  /** Ids whose `session.deleted` was observed: late events/hooks must not resurrect them. */
  readonly deletedSessions: Set<string>
  /** `sessionID → realpath` of its private output directory, evicted with `session.deleted`. */
  readonly sessionDirectories: Map<string, string>
  readonly bounds: SessionBudgetMemoryBounds

  /** Existing state with LRU refresh, or a fresh zero state (partial when evicted). */
  stateFor(sessionID: string): MutableCounters
  /** Load one session's stored counters once and merge them (max/OR only). */
  ensureLoaded(sessionID: string): Promise<void>
  /** Hook-side load: wait at most `STATE_LOAD_WAIT_MS`. */
  loadForHook(sessionID: string): Promise<void>
  /** Queue one coalesced counter write for a session. */
  requestPersist(sessionID: string): void
  /** Remove one session's stored counters; a pending write cannot resurrect it. */
  removePersisted(sessionID: string): Promise<void>
  /** Await queued counter writes (bounded). */
  flush(timeoutMs?: number): Promise<void>
  /** `true` while a storage failure has not disabled persistence. */
  persistenceAvailable(): boolean

  /** Slice total the hard stop must compare, or `undefined` under scope `session`. */
  slicePromptTokens(
    sessionID: string,
  ): Promise<{ readonly tokens: number; readonly unknown: readonly string[] } | undefined>
  /** `session_stats.slice`: the same aggregation, reported as data. */
  sliceView(sessionID: string): Promise<SessionSlice | undefined>

  /** `session.deleted`: drop the state, the cached directory and remember the tombstone. */
  forgetSession(sessionID: string): void
  /** `session.created` after a tombstone: drop stale state and bump the generation. */
  reviveSession(sessionID: string): void
  /** Unload: forget every map entry. */
  clear(): void
  memory(): SessionBudgetMemory
}

/** A finite positive integer override, or the documented default. */
function boundValue(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback
}

/**
 * Build the per-session state store. Setup creates no storage reads and no
 * timers: the maps are empty, the storage capability is probed once
 * (`counterStorage`), and the missing-storage warning is emitted here, exactly
 * where the runtime emitted it before the extraction.
 */
export function createSessionStateStore(options: SessionStateStoreOptions): SessionStateStore {
  const config = options.config ?? DEFAULT_CONFIG
  const { ctx, instanceID, warn } = options
  /** Sanitized map bounds (`runtime.bounds` is a test seam; production uses the generous defaults). */
  const configuredBounds = options.bounds ?? {}
  const memoryBounds: SessionBudgetMemoryBounds = {
    maxSessions: boundValue(configuredBounds.maxSessions, DEFAULT_MEMORY_BOUNDS.maxSessions),
    maxMessagesPerSession: boundValue(
      configuredBounds.maxMessagesPerSession,
      DEFAULT_MEMORY_BOUNDS.maxMessagesPerSession,
    ),
    maxDeletedSessions: boundValue(configuredBounds.maxDeletedSessions, DEFAULT_MEMORY_BOUNDS.maxDeletedSessions),
    maxLoadedSessions: boundValue(configuredBounds.maxLoadedSessions, DEFAULT_MEMORY_BOUNDS.maxLoadedSessions),
    maxSessionDirectories: boundValue(
      configuredBounds.maxSessionDirectories,
      DEFAULT_MEMORY_BOUNDS.maxSessionDirectories,
    ),
  }
  const states = new Map<string, MutableCounters>()
  /** Sessions whose stored counters were already loaded (or looked up); insertion-ordered LRU. */
  const loadedSessions = new Set<string>()
  /**
   * Remember one loaded/looked-up id as the newest entry, evicting the oldest
   * beyond `maxLoadedSessions`. Without this a host that reports millions of
   * session ids grows the set unbounded even though `states` is capped.
   */
  const markLoaded = (sessionID: string): void => {
    loadedSessions.delete(sessionID)
    loadedSessions.add(sessionID)
    while (loadedSessions.size > memoryBounds.maxLoadedSessions) {
      const oldest = loadedSessions.values().next().value
      if (oldest === undefined) break
      loadedSessions.delete(oldest)
    }
  }
  /** In-flight load per session, so concurrent hooks share one storage read. */
  const stateLoads = new Map<string, Promise<void>>()
  /** Serialized counter writes per session. */
  const stateWrites = new Map<string, Promise<void>>()
  /** LRU bookkeeping for the bounded `states` map. */
  let evictedSessions = 0
  const evictedSessionIDs = new Set<string>()
  const evictedSessionOrder: string[] = []
  const rememberEvictedSession = (sessionID: string): void => {
    if (evictedSessionIDs.has(sessionID)) return
    evictedSessionIDs.add(sessionID)
    evictedSessionOrder.push(sessionID)
    while (evictedSessionOrder.length > memoryBounds.maxSessions) {
      const oldest = evictedSessionOrder.shift()
      if (oldest !== undefined) evictedSessionIDs.delete(oldest)
    }
  }
  /** Drop the least recently used state (never `protectedID`, i.e. the session of the current hook). */
  const evictStatesIfNeeded = (protectedID: string): void => {
    while (states.size > memoryBounds.maxSessions) {
      let victimID: string | undefined
      for (const id of states.keys()) {
        if (id !== protectedID) {
          victimID = id
          break
        }
      }
      if (victimID === undefined) return
      states.delete(victimID)
      // A later event must reload the persisted counters instead of starting at
      // zero silently; the re-created state also carries `partial: true`.
      loadedSessions.delete(victimID)
      evictedSessions += 1
      rememberEvictedSession(victimID)
    }
  }
  const storage = counterStorage(ctx)
  let persistenceAvailable = storage !== undefined
  let persistenceWarned = false
  if (storage === undefined) {
    warn(
      "session counter persistence unavailable: ctx.storage is missing; " +
        "session_stats reports partial counters (this plugin instance only)",
    )
  }
  const failPersistence = (error: unknown): void => {
    persistenceAvailable = false
    for (const state of states.values()) state.partial = true
    if (persistenceWarned) return
    persistenceWarned = true
    warn(`session counter persistence disabled after a storage error: ${errorMessage(error)}`)
  }
  /** `sessionID → realpath` of its private directory, evicted with `session.deleted`. */
  const sessionDirectories = new Map<string, string>()
  /** Ids whose `session.deleted` was observed: late events/hooks must not resurrect them. */
  const deletedSessions = new Set<string>()
  const deletedOrder: string[] = []
  /**
   * Per-session generation counter. A load started before a delete/re-create
   * must not merge its stale document into the fresh state: it compares the
   * generation after `storage.get` and discards a result for a session that was
   * deleted or re-created while the read was in flight.
   */
  const sessionEpochs = new Map<string, number>()
  const currentEpoch = (sessionID: string): number => sessionEpochs.get(sessionID) ?? 0
  const bumpEpoch = (sessionID: string): void => {
    sessionEpochs.set(sessionID, currentEpoch(sessionID) + 1)
  }
  const rememberDeleted = (sessionID: string): void => {
    bumpEpoch(sessionID)
    if (deletedSessions.has(sessionID)) return
    deletedSessions.add(sessionID)
    deletedOrder.push(sessionID)
    while (deletedOrder.length > memoryBounds.maxDeletedSessions) {
      const oldest = deletedOrder.shift()
      if (oldest !== undefined) {
        deletedSessions.delete(oldest)
        sessionEpochs.delete(oldest)
      }
    }
  }
  const stateFor = (sessionID: string): MutableCounters => {
    let state = states.get(sessionID)
    if (state !== undefined) {
      // Re-insert to keep the map's insertion order as an LRU list.
      states.delete(sessionID)
      states.set(sessionID, state)
      state.lastUsed = Date.now()
      return state
    }
    const wasEvicted = evictedSessionIDs.has(sessionID)
    state = {
      sessionID,
      requests: 0,
      promptTokensLast: 0,
      promptTokensMax: 0,
      samples: [],
      band: 0,
      budgetEpoch: 0,
      budgetStop: false,
      hardStopWarned: false,
      pendingHardStop: false,
      compactions: 0,
      compactionAttempts: 0,
      compactionFailures: 0,
      firstSeenAt: Date.now(),
      lastCompactionAt: 0,
      handoffCompactions: 0,
      handoffCompactionPending: undefined,
      pendingHandoffNote: undefined,
      pendingConfirmed: 0,
      tentative: false,
      reminders: 0,
      toolCalls: 0,
      auditBudgetWarned: false,
      pendingAuditBudget: false,
      outputsCapped: 0,
      outputCharsSaved: 0,
      toolOutputChars: 0,
      toolOutputCharsByTool: Object.create(null) as Record<string, number>,
      toolInputCharsByTool: Object.create(null) as Record<string, number>,
      toolOutputAdvisories: 0,
      toolOutputAdvisoryByTool: Object.create(null) as Record<string, number>,
      stubReads: 0,
      stubReadByTool: Object.create(null) as Record<string, number>,
      cappedOutputPaths: new Map<string, string>(),
      sessionOutputStop: false,
      sessionOutputBlocked: 0,
      sessionOutputNoteWarned: false,
      pendingSessionOutputNote: false,
      pendingAdvisoryTools: new Set<string>(),
      stubReadNoteWarned: false,
      pendingStubReadNote: false,
      blockedTools: 0,
      hardStopUnknown: 0,
      compactionRequests: 0,
      autoCompactionRequested: false,
      estimatePartial: false,
      persisted: false,
      // An evicted session's in-memory counters (requests, band, tool calls)
      // are gone; the stored document restores only the persisted subset.
      partial: !persistenceAvailable || wasEvicted,
      outputPartial: wasEvicted,
      persistQueued: false,
      instances: new Set([instanceID]),
      costPolicyWarnedAgents: new Set<string>(),
      costPolicyWarnings: 0,
      errors: 0,
      // Null-prototype maps: a tool literally named `constructor` or `__proto__`
      // must not collide with `Object.prototype`.
      toolCallsByTool: Object.create(null) as Record<string, number>,
      toolOutputsCappedByTool: Object.create(null) as Record<string, number>,
      usage: emptyMutableUsage(),
      costNoteWarned: false,
      pendingCostNote: false,
      seenCompactionEvents: new Set<string>(),
      lastUsed: Date.now(),
      evicted: wasEvicted,
    }
    states.set(sessionID, state)
    evictStatesIfNeeded(sessionID)
    return state
  }

  /**
   * Load one session's stored counters once and merge them (max/OR only). A
   * storage failure marks the state partial and disables persistence with one
   * warning; it never rejects — a guard must stay fail-open.
   *
   * A `session.deleted` (or a re-create) observed while the read is in flight
   * bumps the session generation: the stale document is discarded instead of
   * resurrecting the state. The event consumer calls this fire-and-forget, so a
   * hung read blocks nothing.
   */
  const ensureLoaded = (sessionID: string): Promise<void> => {
    const pending = stateLoads.get(sessionID)
    if (pending !== undefined) return pending
    if (loadedSessions.has(sessionID) || deletedSessions.has(sessionID)) return Promise.resolve()
    if (storage === undefined || !persistenceAvailable) {
      markLoaded(sessionID)
      return Promise.resolve()
    }
    const epoch = currentEpoch(sessionID)
    const holder: { promise: Promise<void> } = { promise: Promise.resolve() }
    holder.promise = (async () => {
      try {
        const raw = await storage.get(`${SESSION_STATE_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`)
        // The session was deleted, or deleted and re-created, while the read was
        // in flight: drop the document, never merge it or create a state.
        if (currentEpoch(sessionID) !== epoch || deletedSessions.has(sessionID)) return
        const document = parsePersistedState(raw)
        if (document !== undefined)
          mergePersistedIntoState(stateFor(sessionID), document, memoryBounds.maxMessagesPerSession)
        markLoaded(sessionID)
      } catch (error) {
        if (deletedSessions.has(sessionID)) return
        stateFor(sessionID).partial = true
        failPersistence(error)
      } finally {
        if (stateLoads.get(sessionID) === holder.promise) stateLoads.delete(sessionID)
      }
    })()
    stateLoads.set(sessionID, holder.promise)
    return holder.promise
  }

  /**
   * Hook-side load: wait at most `STATE_LOAD_WAIT_MS`. A hung storage must not
   * freeze every request/tool call; the load still completes in the background
   * and merges with max/OR semantics.
   */
  const loadForHook = async (sessionID: string): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        ensureLoaded(sessionID),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, STATE_LOAD_WAIT_MS) as unknown as ReturnType<typeof setTimeout>
          ;(timer as { unref?: () => void }).unref?.()
        }),
      ])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /**
   * Root plus known descendants of `sessionID`, capped at `MAX_SLICE_MEMBERS`.
   * `undefined` under `scope: "session"` or when no tree was wired: the guard
   * then keeps the historical per-session accounting.
   */
  const sliceMembers = (
    sessionID: string,
  ): { readonly root: string; readonly ids: readonly string[]; readonly partial: boolean } | undefined => {
    const tree = options.tree
    if (config.session.scope !== "slice" || tree === undefined) return undefined
    const root = tree.rootOf(sessionID)
    const all: string[] = []
    const seen = new Set<string>()
    for (const id of [root, ...tree.descendantsOf(root)]) {
      if (typeof id !== "string" || id === "" || seen.has(id)) continue
      seen.add(id)
      all.push(id)
    }
    return {
      root,
      ids: all.slice(0, MAX_SLICE_MEMBERS),
      partial: all.length > MAX_SLICE_MEMBERS,
    }
  }

  /**
   * Best-effort load of the slice members. Each read is bounded by
   * `loadForHook`, and the members are loaded in parallel, so a dead storage
   * costs one wait, not one per member. The current session is already loaded
   * by the caller. Returns the ids whose counters are not provably known: a
   * missing state (no document, failed load) or a `partial` state (the stored
   * counters could not be merged completely). Those members contribute zero to
   * the sum, so the caller must report the slice as partial instead of
   * presenting the zero as measured.
   */
  const loadSliceMembers = async (ids: readonly string[], skip: string): Promise<readonly string[]> => {
    // allSettled: a single member's unexpected rejection must not fail the
    // request hook; the member is then reported unknown instead of zero.
    const outcomes = await Promise.allSettled(
      ids.map(async (id) => {
        if (id !== skip) await loadForHook(id)
        return id
      }),
    )
    const unknown: string[] = []
    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index]!
      const outcome = outcomes[index]!
      const member = states.get(id)
      if (outcome.status === "rejected" || member === undefined || member.partial) unknown.push(id)
    }
    return unknown
  }

  /** Sums the loaded members; an unknown/unloaded member contributes zero (reported separately). */
  const sliceTotals = (
    ids: readonly string[],
  ): { readonly last: number; readonly max: number; readonly stop: boolean } => {
    let last = 0
    let max = 0
    let stop = false
    for (const id of ids) {
      const member = states.get(id)
      if (member === undefined) continue
      last += member.promptTokensLast
      max += member.promptTokensMax
      stop = stop || member.budgetStop
    }
    return { last, max, stop }
  }

  /**
   * Slice total the hard stop must compare: the per-session estimate unless a
   * tree-backed slice exists, in which case the sum over root+descendants after
   * a bounded best-effort load. The current state's `promptTokensLast` must
   * already be the current request's estimate.
   */
  const slicePromptTokens = async (
    sessionID: string,
  ): Promise<{ readonly tokens: number; readonly unknown: readonly string[] } | undefined> => {
    const members = sliceMembers(sessionID)
    if (members === undefined) return undefined
    const unknown = await loadSliceMembers(members.ids, sessionID)
    return { tokens: sliceTotals(members.ids).last, unknown }
  }

  /** `session_stats.slice`: the same aggregation, reported as data. */
  const sliceView = async (sessionID: string): Promise<SessionSlice | undefined> => {
    const members = sliceMembers(sessionID)
    if (members === undefined) return undefined
    const unknownMembers = await loadSliceMembers(members.ids, sessionID)
    const totals = sliceTotals(members.ids)
    const armed = config.session.hardPromptTokens > 0 && totals.last >= config.session.hardPromptTokens
    return {
      root: members.root,
      sessionIDs: members.ids,
      unknownMembers,
      partial: members.partial || unknownMembers.length > 0,
      promptTokensLast: totals.last,
      promptTokensMax: totals.max,
      budgetStop: totals.stop || armed,
      scope: config.session.scope,
    }
  }

  const writeState = async (sessionID: string): Promise<void> => {
    if (storage === undefined || !persistenceAvailable || deletedSessions.has(sessionID)) return
    const state = states.get(sessionID)
    if (state === undefined) return
    const key = `${SESSION_STATE_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`
    // One read-merge-write cycle per key across every plugin instance of this
    // process: a second instance cannot write back the snapshot it read before
    // the first instance wrote `budgetStop`.
    await withStorageLock(`session-state:${key}`, async () => {
      // `session.deleted` may have been observed while this write was queued.
      if (deletedSessions.has(sessionID)) return
      const existing = parsePersistedState(await storage.get(key))
      if (deletedSessions.has(sessionID)) return
      // `pendingSessionOutputNote` is a delivery latch, not a monotonic counter:
      // once this writer has delivered the note (warned && !pending), its cleared
      // value must override a previously stored pending=true, otherwise every
      // reload would re-deliver the one-shot note. The pure document merge stays
      // max/OR for sibling documents; only this live writer settles its own latch.
      const settleOutputNote = (document: PersistedSessionState): PersistedSessionState => {
        if (!state.sessionOutputNoteWarned || state.pendingSessionOutputNote) return document
        if (!document.output.pendingSessionOutputNote) return document
        return { ...document, output: { ...document.output, pendingSessionOutputNote: false } }
      }
      let document = settleOutputNote(mergePersistedDocuments(existing, persistedFromState(state, instanceID)))
      await storage.set(key, document as unknown as Parameters<CounterStorage["set"]>[1])
      // Merge-retry against a stale writer from another process: re-read and
      // merge until the stored document carries every sticky counter this
      // instance observed. Bounded; an unresolved conflict marks the counters
      // partial (the docs state that cross-process writes are best-effort).
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const stored = parsePersistedState(await storage.get(key))
        if (stored === undefined) return
        const merged = settleOutputNote(mergePersistedDocuments(stored, document))
        if (persistedEqual(merged, stored)) return
        document = merged
        await storage.set(key, document as unknown as Parameters<CounterStorage["set"]>[1])
      }
      const stored = parsePersistedState(await storage.get(key))
      if (
        stored !== undefined &&
        !persistedEqual(settleOutputNote(mergePersistedDocuments(stored, document)), stored)
      ) {
        state.partial = true
      }
    })
  }

  /**
   * Queue one counter write per session, coalesced within the current tick and
   * serialized across ticks. Writes merge with the stored document, so a second
   * instance cannot reset a counter it did not observe.
   */
  const requestPersist = (sessionID: string): void => {
    if (storage === undefined || !persistenceAvailable || deletedSessions.has(sessionID)) return
    const state = states.get(sessionID)
    if (state === undefined || state.persistQueued) return
    state.persistQueued = true
    queueMicrotask(() => {
      state.persistQueued = false
      if (!persistenceAvailable || deletedSessions.has(sessionID)) return
      const previous = stateWrites.get(sessionID) ?? Promise.resolve()
      const next = previous.catch(() => undefined).then(() => writeState(sessionID))
      stateWrites.set(sessionID, next)
      void next
        .catch((error) => failPersistence(error))
        .finally(() => {
          if (stateWrites.get(sessionID) === next) stateWrites.delete(sessionID)
        })
    })
  }

  /** Remove one session's stored counters; a pending write cannot resurrect it. */
  const removePersisted = (sessionID: string): Promise<void> => {
    if (storage === undefined) return Promise.resolve()
    const key = `${SESSION_STATE_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`
    const previous = stateWrites.get(sessionID) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(() => withStorageLock(`session-state:${key}`, () => storage.remove(key)))
    stateWrites.set(sessionID, next)
    return next
      .catch((error) => {
        failPersistence(error)
      })
      .finally(() => {
        if (stateWrites.get(sessionID) === next) stateWrites.delete(sessionID)
      })
  }

  /** Await queued writes (bounded); a dead storage must not hang unload. */
  const flush = async (timeoutMs: number = STATE_FLUSH_TIMEOUT_MS): Promise<void> => {
    const drainWrites = async (): Promise<void> => {
      for (let round = 0; round < 100; round += 1) {
        await Promise.resolve()
        if (stateWrites.size === 0) return
        await Promise.all([...stateWrites.values()].map((write) => write.catch(() => undefined)))
      }
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      await drainWrites()
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        drainWrites(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
          ;(timer as { unref?: () => void }).unref?.()
        }),
      ])
      if (stateWrites.size > 0) {
        warn("session counter persistence flush timed out; stored counters may be incomplete")
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /** `session.deleted`: drop the state, the cached directory and remember the tombstone. */
  const forgetSession = (sessionID: string): void => {
    states.delete(sessionID)
    sessionDirectories.delete(sessionID)
    loadedSessions.delete(sessionID)
    rememberDeleted(sessionID)
  }

  /** `session.created` after a tombstone: drop stale state and bump the generation. */
  const reviveSession = (sessionID: string): void => {
    deletedSessions.delete(sessionID)
    const deletedIndex = deletedOrder.indexOf(sessionID)
    if (deletedIndex >= 0) deletedOrder.splice(deletedIndex, 1)
    // A re-created session starts clean: drop any state a load that raced the
    // delete may have created and bump the generation so a still-pending load
    // cannot merge the old document.
    bumpEpoch(sessionID)
    states.delete(sessionID)
    sessionDirectories.delete(sessionID)
    loadedSessions.delete(sessionID)
    evictedSessionIDs.delete(sessionID)
    const evictedIndex = evictedSessionOrder.indexOf(sessionID)
    if (evictedIndex >= 0) evictedSessionOrder.splice(evictedIndex, 1)
  }

  const clear = (): void => {
    sessionDirectories.clear()
    states.clear()
    loadedSessions.clear()
    deletedSessions.clear()
    deletedOrder.length = 0
    evictedSessionIDs.clear()
    evictedSessionOrder.length = 0
  }

  return {
    states,
    deletedSessions,
    sessionDirectories,
    bounds: memoryBounds,
    stateFor,
    ensureLoaded,
    loadForHook,
    requestPersist,
    removePersisted,
    flush,
    persistenceAvailable: () => persistenceAvailable,
    slicePromptTokens,
    sliceView,
    forgetSession,
    reviveSession,
    clear,
    memory: () => ({
      maxSessions: memoryBounds.maxSessions,
      trackedSessions: states.size,
      evictedSessions,
      maxMessagesPerSession: memoryBounds.maxMessagesPerSession,
      maxDeletedSessions: memoryBounds.maxDeletedSessions,
      deletedSessions: deletedSessions.size,
      loadedSessions: loadedSessions.size,
      maxLoadedSessions: memoryBounds.maxLoadedSessions,
      sessionDirectories: sessionDirectories.size,
      maxSessionDirectories: memoryBounds.maxSessionDirectories,
    }),
  }
}
