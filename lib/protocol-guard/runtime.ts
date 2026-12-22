/**
 * protocol-guard/runtime — the live guard: event subscription, write
 * attribution, loop/artifact classification, the context warning hook and the
 * single metadata/journal persistence wiring (see ./options, ./state,
 * ./artifacts, ./persist).
 */
import type { Plugin } from "@opencode/plugin"
import { appendContextNotes } from "../context-notes"
import { asyncIteratorOf } from "../session-budget"
import { errorMessage } from "../util"
import { ArtifactScanCache, artifactSignature } from "./artifacts"
import {
  artifactWarningText,
  DEFAULT_ARTIFACT_CACHE_TTL_MS,
  DEFAULT_PROTOCOL_GUARD,
  loopWarningText,
  MAX_ROOT_STATES,
  MAX_TRACKED_SESSIONS,
  MAX_WRITE_SESSIONS,
  normalizeAgent,
  type ProtocolGuardConfig,
  type ProtocolLocale,
  type Warn,
} from "./options"
import { createMetadataPublisher, journalArtifact, journalLoop, snapshotFromJournal } from "./persist"
import {
  bounded,
  computeLoop,
  drainSubscription,
  emptyState,
  eventSubscriber,
  loopSignature,
  type ProtocolGuard,
  type ProtocolGuardRuntime,
  type ProtocolSnapshot,
  type RootState,
  SEEN_TERMINAL_EVENTS,
  type SessionEventLike,
  type SessionRecord,
  STREAM_DRAIN_TIMEOUT_MS,
  snapshotOf,
  TERMINAL_EVENTS,
  TerminalDedupe,
  unavailableGuard,
} from "./state"
import { attributeSourceWrites } from "./writes"

/**
 * Register the protocol guard. Never throws: a host without the event stream or
 * the session hook API yields a warned no-op, and every later failure is
 * fail-open.
 */
export async function createProtocolGuard(
  ctx: Plugin.Context,
  config: ProtocolGuardConfig = DEFAULT_PROTOCOL_GUARD,
  locale: ProtocolLocale = "en",
  warn: Warn = () => {},
  runtime: ProtocolGuardRuntime = {},
): Promise<ProtocolGuard> {
  if (!config.enabled) return unavailableGuard(config)
  const subscribe = eventSubscriber(ctx)
  const session = (ctx as { session?: { hook?: unknown; get?: unknown; update?: unknown } }).session
  const sessionHook = session?.hook
  if (subscribe === undefined || typeof sessionHook !== "function") {
    warn("protocol guard disabled: this OpenCode build exposes no event stream or no session context hook API")
    return unavailableGuard(config)
  }

  const location = (ctx as { location?: { directory?: unknown } }).location?.directory
  // An empty setup location must not turn artifact paths into source writes:
  // `process.cwd()` is the documented fallback for a write attribution.
  const fallbackDirectory = typeof location === "string" && location !== "" ? location : process.cwd()
  const journal = runtime.journal
  /** `sessionID → creation facts`; filled from `session.created`. */
  const sessions = new Map<string, SessionRecord>()
  /** `sessionID → allowed source writes`; summed by parent chain at root idle. */
  const writes = new Map<string, number>()
  /** `rootID → writes of the root and every descendant`; updated incrementally. */
  const rootWrites = new Map<string, number>()
  const roots = new Map<string, RootState>()
  /** Incremental `parentID → child sessionIDs` index (avoids a full sessions scan per terminal). */
  const childIndex = new Map<string, Set<string>>()
  let loopVisits = 0
  let sessionsEvicted = 0
  let rootsEvicted = 0
  /** Write-map entries examined to answer a root total; the incremental path never scans. */
  const writesRootScanEntries = 0
  const cacheTtlMs =
    typeof runtime.artifactCacheTtlMs === "number" && Number.isFinite(runtime.artifactCacheTtlMs)
      ? Math.max(0, runtime.artifactCacheTtlMs)
      : DEFAULT_ARTIFACT_CACHE_TTL_MS
  const now = runtime.now ?? Date.now
  const artifactCache = new ArtifactScanCache(cacheTtlMs, now)
  /** `sessionID → tombstone`; late events for a deleted id are ignored until `session.created`. */
  const deletedSessions = new Set<string>()
  const deletedOrder: string[] = []

  const publisher = createMetadataPublisher(session, warn)
  const terminalDedupe = new TerminalDedupe()

  const abort = new AbortController()
  let disposed = false
  let registration: { dispose: () => Promise<void> | void } | undefined

  const stateFor = (rootID: string): RootState => {
    let state = roots.get(rootID)
    if (state === undefined) {
      state = emptyState()
      roots.set(rootID, state)
      // Bound the roots map: evict the oldest snapshot that has nothing queued
      // for delivery. A condition that disappears is dropped anyway; an evicted
      // idle root is simply classified again on its next terminal.
      while (roots.size > MAX_ROOT_STATES) {
        let victim: string | undefined
        for (const [id, candidate] of roots) {
          if (id === rootID) continue
          if (!candidate.pendingLoop && !candidate.pendingArtifacts) {
            victim = id
            break
          }
        }
        if (victim === undefined) break
        roots.delete(victim)
        rootsEvicted += 1
      }
    }
    return state
  }

  /** Every known parent link above `sessionID`; the topmost id is the root. */
  const rootOf = (sessionID: string): string => {
    let current = sessionID
    const seen = new Set<string>()
    while (!seen.has(current)) {
      seen.add(current)
      const parentID = sessions.get(current)?.parentID
      if (parentID === undefined || parentID === "") return current
      // A parent that is not a known session (deleted, or not seen yet) ends the
      // chain at the current session: the orphan is its own root.
      if (!sessions.has(parentID)) return current
      current = parentID
    }
    return current
  }

  /** Add `delta` to one root's incremental write total, dropping zeros. */
  const addRootWrites = (rootID: string, delta: number): void => {
    if (rootID === "" || delta === 0) return
    const next = (rootWrites.get(rootID) ?? 0) + delta
    if (next <= 0) rootWrites.delete(rootID)
    else rootWrites.set(rootID, next)
  }

  /** Writes of `sessionID` and every known descendant (cycle-safe). */
  const subtreeWrites = (sessionID: string): number => {
    let total = 0
    const stack = [sessionID]
    const seen = new Set<string>()
    while (stack.length > 0) {
      const current = stack.pop() as string
      if (seen.has(current)) continue
      seen.add(current)
      total += writes.get(current) ?? 0
      const children = childIndex.get(current)
      if (children !== undefined) for (const child of children) stack.push(child)
    }
    return total
  }

  /**
   * Recompute every root total from the write map. Used only when a session is
   * forgotten (a deletion rewires the parent chains below it), never on a root
   * request — that is the O(N) path this counter removes from the hot path.
   */
  const reindexRootWrites = (): void => {
    rootWrites.clear()
    for (const [sessionID, count] of writes) addRootWrites(rootOf(sessionID), count)
  }

  /**
   * Drop the oldest write entry (and its root contribution) when the map is
   * full. A session that contributes to another root's total (a child of a
   * known root) is kept when possible: evicting a child would silently shrink a
   * live root's counter. Standalone writers (their own root, no children) are
   * evicted first; the hard cap wins when every entry is linked.
   */
  const boundWrites = (): void => {
    while (writes.size > MAX_WRITE_SESSIONS) {
      let victim: string | undefined
      for (const sessionID of writes.keys()) {
        if (rootOf(sessionID) !== sessionID) continue
        if ((childIndex.get(sessionID)?.size ?? 0) > 0) continue
        victim = sessionID
        break
      }
      if (victim === undefined) victim = writes.keys().next().value
      if (victim === undefined) return
      const count = writes.get(victim) ?? 0
      const rootID = rootOf(victim)
      writes.delete(victim)
      addRootWrites(rootID, -count)
    }
  }

  /** Drop the oldest childless session record when the sessions map is full. */
  const boundSessions = (): void => {
    while (sessions.size > MAX_TRACKED_SESSIONS) {
      let victimID: string | undefined
      for (const id of sessions.keys()) {
        if ((childIndex.get(id)?.size ?? 0) > 0) continue
        if (roots.has(id)) continue
        victimID = id
        break
      }
      if (victimID === undefined) return
      const victim = sessions.get(victimID)
      const rootID = rootOf(victimID)
      const record = victim
      if (record !== undefined) unlinkChild(victimID, record.parentID)
      sessions.delete(victimID)
      const count = writes.get(victimID) ?? 0
      if (count > 0) {
        writes.delete(victimID)
        addRootWrites(rootID, -count)
      }
      sessionsEvicted += 1
    }
  }

  /** Keep the parent→children index in step with one session record. */
  const linkChild = (sessionID: string, parentID: string): void => {
    let children = childIndex.get(parentID)
    if (children === undefined) {
      children = new Set<string>()
      childIndex.set(parentID, children)
    }
    children.add(sessionID)
  }

  const unlinkChild = (sessionID: string, parentID: string | undefined): void => {
    if (parentID === undefined || parentID === "") return
    const children = childIndex.get(parentID)
    if (children === undefined) return
    children.delete(sessionID)
    if (children.size === 0) childIndex.delete(parentID)
  }

  /**
   * Apply a parent link change (creation, later `session.get`, move), moving the
   * session's write subtree between the old and the new root total. `previousRoot`
   * is the root that held this subtree before the caller changed the record; it
   * cannot be derived from the previous parent after a deletion, so the caller
   * passes it.
   */
  const applyParent = (
    sessionID: string,
    previous: string | undefined,
    next: string | undefined,
    previousRoot?: string,
  ): void => {
    if (previous === next) return
    const oldRoot = previousRoot ?? (previous === undefined || previous === "" ? sessionID : rootOf(previous))
    unlinkChild(sessionID, previous)
    if (next !== undefined && next !== "") linkChild(sessionID, next)
    const newRoot = next === undefined || next === "" ? sessionID : rootOf(sessionID)
    if (oldRoot === newRoot) return
    const total = subtreeWrites(sessionID)
    if (total === 0) return
    addRootWrites(oldRoot, -total)
    addRootWrites(newRoot, total)
  }

  /**
   * Move the write subtrees of every direct child of `parentID` under its root.
   * Called when the parent record itself appears (a child can be linked before
   * its parent is known); without this, writes of such a child would stay
   * attributed to the child as its own root.
   */
  const reattachChildren = (parentID: string): void => {
    const children = childIndex.get(parentID)
    if (children === undefined) return
    const parentRoot = rootOf(parentID)
    for (const childID of children) {
      const childRoot = rootOf(childID)
      if (childRoot === parentRoot) continue
      const total = subtreeWrites(childID)
      if (total === 0) continue
      addRootWrites(childRoot, -total)
      addRootWrites(parentRoot, total)
    }
  }

  /** Forget a directory's cached artifact scan (any edit may add or remove an artifact). */
  const invalidateArtifacts = (directory: string | undefined): void => {
    artifactCache.invalidate(directory)
  }

  const directoryOf = (sessionID: string): string => sessions.get(sessionID)?.directory ?? fallbackDirectory

  /**
   * Read one session's creation facts from the host, bounded and fail-open. A
   * terminal event may arrive without a `session.created` (a session created
   * before this instance started), and a root may carry no agent in the event:
   * both are resolved here before any classification.
   */
  const fetchSession = async (sessionID: string): Promise<SessionRecord | undefined> => {
    const get = session?.get
    if (typeof get !== "function") return sessions.get(sessionID)
    try {
      const info = (await bounded(get.call(session, { sessionID }), 500)) as
        | {
            readonly parentID?: unknown
            readonly agent?: unknown
            readonly location?: { readonly directory?: unknown }
          }
        | null
        | undefined
      if (info === null || info === undefined) return sessions.get(sessionID)
      const record = sessions.get(sessionID) ?? { created: Date.now() }
      // Root that holds this session's writes before the parent link is applied.
      const previousRoot = rootOf(sessionID)
      sessions.set(sessionID, record)
      if (typeof info.parentID === "string" && info.parentID !== "") {
        const previous = record.parentID
        record.parentID = info.parentID
        applyParent(sessionID, previous, record.parentID, previousRoot)
      }
      const agent = normalizeAgent(info.agent)
      if (agent !== undefined) record.agent = agent
      const directory = info.location?.directory
      if (typeof directory === "string" && directory !== "") {
        if (record.directory !== undefined && record.directory !== directory) invalidateArtifacts(record.directory)
        record.directory = directory
      }
      reattachChildren(sessionID)
      boundSessions()
      return record
    } catch {
      // Fail-open: a timed-out or failing lookup leaves the known record as is.
      return sessions.get(sessionID)
    }
  }

  /** Known record, or one fetched from the host when `force` is set. */
  const sessionRecord = async (sessionID: string, force = false): Promise<SessionRecord | undefined> => {
    const known = sessions.get(sessionID)
    if (!force && known !== undefined) return known
    return (await fetchSession(sessionID)) ?? known
  }

  /** Resolve a root directory for the artifact gate; a failed lookup is fail-open. */
  const resolveDirectory = async (sessionID: string): Promise<string> => {
    const known = sessions.get(sessionID)?.directory
    if (known !== undefined) return known
    const record = await fetchSession(sessionID)
    return record?.directory ?? fallbackDirectory
  }

  /** Forget a deleted session and plant a bounded tombstone against late events. */
  const forgetSession = (sessionID: string): void => {
    const record = sessions.get(sessionID)
    if (record !== undefined) {
      unlinkChild(sessionID, record.parentID)
      invalidateArtifacts(record.directory)
    }
    childIndex.delete(sessionID)
    sessions.delete(sessionID)
    writes.delete(sessionID)
    roots.delete(sessionID)
    // A deletion rewires every parent chain below the deleted session: rebuild
    // the per-root totals (deletions are rare; root requests stay O(1)).
    reindexRootWrites()
    if (deletedSessions.has(sessionID)) return
    deletedSessions.add(sessionID)
    deletedOrder.push(sessionID)
    if (deletedOrder.length > SEEN_TERMINAL_EVENTS) {
      const oldest = deletedOrder.shift()
      if (oldest !== undefined) deletedSessions.delete(oldest)
    }
  }

  /**
   * Root + every descendant by parent chain. The total is maintained
   * incrementally in `rootWrites` (see `recordWrite`, `applyParent` and
   * `forgetSession`), so a root request is one map lookup instead of a scan of
   * every session that ever wrote.
   */
  const writesFor = (rootID: string): number => rootWrites.get(rootID) ?? 0

  const loopIncomplete = (state: RootState): boolean => {
    if (state.writes <= 0) return false
    return config.requirePair ? state.loop !== "audit+fix" : state.loop === "none"
  }

  /** Recompute the loop from live children; journal and metadata only on change. */
  const updateLoop = async (rootID: string, state: RootState): Promise<void> => {
    // Only direct children of this root: the incremental index keeps this O(children)
    // instead of O(all sessions) on every terminal/context request.
    const childIDs = [...(childIndex.get(rootID) ?? [])]
    const computed = computeLoop(childIDs, sessions)
    loopVisits += computed.visits
    const before = loopSignature(state)
    state.loop = computed.kind
    state.writes = writesFor(rootID)
    state.audits = computed.audits
    state.pair = computed.pair
    state.fix = computed.fix
    state.pendingLoop = state.warnedLoop ? false : loopIncomplete(state)
    const after = loopSignature(state)
    if (after === before) return
    state.at = Date.now()
    await journalLoop(journal, rootID, state)
  }

  /** Short-TTL artifact scan cache; an edit/move or a directory mtime change invalidates it. */
  const scanArtifactsCached = (directory: string, cap: number) => artifactCache.scan(directory, cap)

  /** Shallow artifact gate for a root terminal; silent on truncation. */
  const updateArtifacts = async (rootID: string, state: RootState, fresh = false): Promise<void> => {
    if (!config.artifactWarnings) {
      state.pendingArtifacts = false
      return
    }
    if (state.writes <= 0 && state.loop === "none") {
      state.pendingArtifacts = false
      return
    }
    const directory = await resolveDirectory(rootID)
    if (fresh) invalidateArtifacts(directory)
    const scan = await scanArtifactsCached(directory, config.maxArtifactEntries)
    const before = artifactSignature(state)
    state.handoff = scan.handoff
    state.state = scan.state
    state.reports = scan.reports
    state.truncated = scan.truncated
    // A truncated listing may hide the very files the gate looks for: never
    // turn an incomplete scan into a warning.
    const missing = !scan.handoff && !scan.state && scan.reports === 0 && !scan.truncated
    state.pendingArtifacts = missing && !state.warnedArtifacts
    const after = artifactSignature(state)
    if (after === before) return
    state.at = Date.now()
    await journalArtifact(journal, rootID, state)
  }

  const classifyRoot = async (rootID: string): Promise<void> => {
    const state = stateFor(rootID)
    await updateLoop(rootID, state)
    await updateArtifacts(rootID, state, true)
    publisher.schedule(rootID, state)
  }

  const handleEvent = async (event: SessionEventLike): Promise<void> => {
    const type = event.type
    const data = event.data
    if (type === undefined || data === undefined) return
    const sessionID = data.sessionID
    if (typeof sessionID !== "string" || sessionID === "") return
    if (type === "session.created") {
      // A reused id starts clean: `session.created` is the only event allowed
      // to lift a `session.deleted` tombstone.
      deletedSessions.delete(sessionID)
      const parentID = typeof data.parentID === "string" && data.parentID !== "" ? data.parentID : undefined
      const created = typeof event.created === "number" && Number.isFinite(event.created) ? event.created : Date.now()
      const directory =
        typeof data.location?.directory === "string" && data.location.directory !== ""
          ? data.location.directory
          : undefined
      const record = sessions.get(sessionID) ?? { created }
      // Root that holds this session's writes before the creation event is applied.
      const previousRoot = rootOf(sessionID)
      const agent = normalizeAgent(data.agent)
      // Upsert: a repeated creation event must not lose a learned location.
      const next: SessionRecord = {
        ...record,
        ...(parentID === undefined ? {} : { parentID }),
        ...(agent === undefined ? {} : { agent }),
        created,
        ...(directory === undefined ? {} : { directory }),
      }
      sessions.set(sessionID, next)
      applyParent(sessionID, record.parentID, next.parentID, previousRoot)
      if (record.directory !== undefined && record.directory !== next.directory) invalidateArtifacts(record.directory)
      // A child may have been linked before this parent record existed: move its
      // write subtree under the parent's root now.
      reattachChildren(sessionID)
      boundSessions()
      return
    }
    // A late event for a deleted session must not recreate its state.
    if (deletedSessions.has(sessionID)) return
    if (type === "session.deleted") {
      forgetSession(sessionID)
      // The journal is cleaned here as well, not only by the session guard:
      // journaling must not depend on that guard being enabled.
      await journal?.clear(sessionID)
      return
    }
    if (!TERMINAL_EVENTS.has(type)) return
    // Children's terminal events do not classify: only a parentless orchestrator
    // session is a root end-of-turn. Child writes are already attributed by
    // parent chain.
    let record = sessions.get(sessionID)
    if (record?.parentID !== undefined && record.parentID !== "") return
    // A session created before this instance started has no `session.created`:
    // ask the host for parentID/agent/location before deciding root vs child.
    let lookedUp = false
    if (record === undefined || record.agent === undefined) {
      record = (await sessionRecord(sessionID, true)) ?? record
      lookedUp = true
    }
    if (record?.parentID !== undefined && record.parentID !== "") return
    // P1 is the orchestrator's metric only: build/general/plan roots must not
    // emit warnings or journal/metadata snapshots.
    if (normalizeAgent(record?.agent) !== "orchestrator") return
    if (!terminalDedupe.remember(event)) return
    // The session may have been moved (the host resolves a relative artifact
    // path against the current directory): refresh once per terminal, bounded
    // and fail-open, so the artifact gate scans the directory in force now.
    if (!lookedUp) record = (await sessionRecord(sessionID, true)) ?? record
    if (record?.parentID !== undefined && record.parentID !== "") return
    if (normalizeAgent(record?.agent) !== "orchestrator") return
    await classifyRoot(sessionID)
  }

  /** Inject queued warnings into the root's next context as one transient tail system message. */
  const onContext = async (input: unknown): Promise<void> => {
    const payload = input as
      | { readonly sessionID?: unknown; readonly system?: unknown; readonly messages?: unknown }
      | null
      | undefined
    if (payload === null || payload === undefined) return
    const sessionID = payload.sessionID
    if (typeof sessionID !== "string" || sessionID === "") return
    // Only the root's own request consumes its warning: a child's context must
    // not steal it from the root.
    const rootID = rootOf(sessionID)
    if (rootID !== sessionID) return
    const state = roots.get(rootID)
    if (state === undefined) return
    try {
      // Recompute before delivery: a condition that disappeared (the fix-runner
      // finished, the handoff appeared) drops the pending note instead of lying.
      await updateLoop(rootID, state)
      if (state.pendingArtifacts) await updateArtifacts(rootID, state)
      const parts: string[] = []
      if (state.pendingLoop) parts.push(loopWarningText(locale, state.writes))
      if (state.pendingArtifacts) parts.push(artifactWarningText(locale))
      if (parts.length === 0) return
      // All warnings in one note: one text block, one delivery point, appended
      // as a transient tail `role:"system"` message so the system prompt prefix
      // stays cacheable; a legacy host without `messages` falls back to `system`.
      appendContextNotes(payload, [parts.join("\n")])
      // Flags move only after the append succeeded: a rejected push (frozen
      // messages/system) keeps the warning queued for the next request.
      if (state.pendingLoop) {
        state.pendingLoop = false
        state.warnedLoop = true
        state.at = Date.now()
        void journalLoop(journal, rootID, state)
      }
      if (state.pendingArtifacts) {
        state.pendingArtifacts = false
        state.warnedArtifacts = true
        state.at = Date.now()
        void journalArtifact(journal, rootID, state)
      }
      publisher.schedule(rootID, state)
    } catch {
      // Fail-open: the guard must never break a request.
    }
  }

  try {
    registration = await sessionHook.call(session, "context", onContext)
  } catch (error) {
    warn(`protocol guard disabled: cannot register the context hook: ${errorMessage(error)}`)
    return unavailableGuard(config)
  }

  let stream: unknown
  try {
    stream = subscribe({ signal: abort.signal })
  } catch (error) {
    warn(`protocol guard disabled: cannot subscribe to events: ${errorMessage(error)}`)
    try {
      if (registration !== undefined) await registration.dispose()
    } catch {
      // best effort
    }
    return unavailableGuard(config)
  }
  // A non-iterable return used to fail inside the fire-and-forget task below,
  // where the catch was silent and `available` stayed true. Validate the shape
  // up front: a guard that cannot see the stream must say so, not look alive.
  let iterator: AsyncIterator<unknown>
  try {
    iterator = asyncIteratorOf(stream)
  } catch (error) {
    warn(`protocol guard disabled: event.subscribe returned no async iterator: ${errorMessage(error)}`)
    abort.abort()
    try {
      if (registration !== undefined) await registration.dispose()
    } catch {
      // best effort
    }
    return unavailableGuard(config)
  }

  const streamTask = drainSubscription(iterator, abort.signal, handleEvent)
  // Last barrier: no path may surface as an unhandled rejection.
  void streamTask.catch(() => {})

  const recordWrite: ProtocolGuard["recordWrite"] = (event) => {
    try {
      if (event.action !== "edit" || event.effect === "deny") return
      const sessionID = event.sessionID
      if (typeof sessionID !== "string" || sessionID === "") return
      attributeSourceWrites(event, sessionID, directoryOf(sessionID), {
        writes,
        invalidateArtifacts,
        addRootWrites,
        rootOf,
        boundWrites,
      })
    } catch {
      // Fail-open: observation must never affect the guarded edit.
    }
  }

  return {
    available: true,
    config,
    recordWrite,
    snapshot: async (sessionID: string): Promise<ProtocolSnapshot | undefined> => {
      if (disposed) return undefined
      const rootID = rootOf(sessionID)
      const state = roots.get(rootID)
      if (state !== undefined) return snapshotOf(state)
      // The in-memory snapshot is lost on reload; the journal is the durable
      // log of loop/artifact facts, so read the latest metric back from it.
      return snapshotFromJournal(journal, rootID)
    },
    diagnostics: () => {
      let childLinks = 0
      for (const children of childIndex.values()) childLinks += children.size
      return {
        sessions: sessions.size,
        childLinks,
        loopVisits,
        artifactScans: artifactCache.scans,
        artifactCacheHits: artifactCache.hits,
        artifactCacheSize: artifactCache.size(),
        sessionsEvicted,
        rootsEvicted,
        artifactCacheEvicted: artifactCache.evicted,
        writesEntries: writes.size,
        roots: roots.size,
        writesRootScanEntries,
        rootWriteEntries: rootWrites.size,
      }
    },
    cleanup: async () => {
      // Idempotent: a repeated cleanup must not dispose twice.
      if (disposed) return
      disposed = true
      abort.abort()
      try {
        await registration?.dispose()
      } catch {
        // best effort
      }
      // A terminal handler already in flight may still be writing; wait for it
      // (bounded) before dropping the state so a late event cannot recreate it.
      try {
        await bounded(streamTask, STREAM_DRAIN_TIMEOUT_MS)
      } catch {
        // A host that ignores abort must not hang unload.
      }
      await publisher.flush()
      sessions.clear()
      writes.clear()
      rootWrites.clear()
      roots.clear()
      childIndex.clear()
      artifactCache.clear()
      terminalDedupe.clear()
      deletedSessions.clear()
      deletedOrder.length = 0
    },
  }
}

export type { Warn as ProtocolGuardWarn }
