/**
 * session-mode — per-root-session mode storage, root-tree inheritance and
 * serialized persistence.
 *
 * The effective mode of a session is the stored override of its root session
 * (children and subagents inherit it), else `options.mode`. Storage reads fail
 * open to the configured mode with one bounded warning; writes fail closed and
 * reconcile once after a timed-out call. Only confirmed reads (miss/found
 * override, or a fully verified parent chain) are cached: a failed storage or
 * `session.get` call retries on the next lookup instead of pinning a wrong root
 * or a fake "no override". A parent cycle resolves to its lexicographically
 * smallest session id, matching `SessionIndex.rootOf`.
 */
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
import {
  type ModeState,
  type ModeStorage,
  modeSessionIDError,
  type PluginMode,
  parsePluginMode,
  readStoredSessionModeResult,
  sessionModeStorageKey,
  storedModeRecord,
} from "./plugin-mode"
import type { SessionIndex } from "./tools/session-index"
import { asRecord, errorMessage } from "./util"

const MAX_ROOT_DEPTH = 32

export interface SessionModeServiceOptions {
  /** Plugin storage (`ctx.storage`); missing storage keeps reads fail-open. */
  readonly storage?: ModeStorage | undefined
  /** `options.mode`, the default for every new root session. */
  readonly configuredMode: PluginMode
  /** Session index used for synchronous parent links. */
  readonly sessionIndex?: Pick<SessionIndex, "parentOf">
  /** Bounded `ctx.session.get` fallback for parents unknown to the index. */
  readonly sessionGet?: (input: { readonly sessionID: string }) => Promise<unknown>
  /** Warning sink (defaults to a silent sink; the plugin passes its warn). */
  readonly warn?: (message: string) => void
  /** Bound for one storage/session call, ms. */
  readonly timeoutMs?: number
}

export interface SessionModeService {
  /** Root session id of `sessionID` (cycle-safe, bounded). */
  resolveSessionRoot(sessionID: string): Promise<string>
  /** Effective mode of the session (inherited from its root). */
  effectiveModeFor(sessionID: string): Promise<PluginMode>
  /** Effective state for `sessionID` (stored override of its root or config). */
  getSessionModeState(sessionID: string): Promise<ModeState>
  /** Persist an explicit mode override on the session's root. */
  setSessionMode(sessionID: string, mode: string): Promise<ModeState>
  /** Remove the root's override and return to `options.mode`. */
  resetSessionMode(sessionID: string): Promise<ModeState>
  /** Drop cached root/override lookups (all, or one session). */
  invalidate(sessionID?: string): void
  /** Observe effective state changes (RPC event emitter, tests). */
  setOnChange(listener: ((state: ModeState) => Promise<void> | void) | undefined): void
  /** Stop accepting writes; queued behind an in-flight mutation. */
  dispose(): Promise<void>
}

export function createSessionModeService(options: SessionModeServiceOptions): SessionModeService {
  const warn = options.warn ?? (() => {})
  const timeoutMs = options.timeoutMs ?? DEFAULT_BOUNDED_WAIT_MS
  const storage = options.storage
  const configuredMode = options.configuredMode
  const index = options.sessionIndex
  const sessionGet = options.sessionGet

  const roots = new Map<string, string>()
  /** rootID → stored override; `null` caches a confirmed "no override". */
  const overrides = new Map<string, PluginMode | null>()
  const loading = new Map<string, Promise<PluginMode | null>>()
  const warned = new Set<string>()
  /** rootID → mutation epoch; bumped on every set/reset attempt (even timed-out ones). */
  const generations = new Map<string, number>()
  /** Bumped on every `invalidate()` so in-flight loads never repopulate the cache. */
  let cacheEpoch = 0
  let listener: ((state: ModeState) => Promise<void> | void) | undefined
  let disposed = false

  let tail: Promise<void> = Promise.resolve()
  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task, task)
    tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }

  const warnOnce = (key: string, message: string): void => {
    if (warned.has(key)) return
    warned.add(key)
    warn(message)
  }

  const validateSession = (sessionID: string): void => {
    const invalid = modeSessionIDError(sessionID)
    if (invalid !== undefined) throw new Error(invalid)
  }

  /**
   * Walk the parent chain without trusting an unconfirmed answer. Only a chain
   * that reached a confirmed root (no parent, or a cycle cut to its canonical
   * representative) is cached; a `session.get` error/timeout returns the best
   * known ancestor for this call but leaves the cache empty so a later retry
   * can discover the real root.
   */
  async function resolveRoot(sessionID: string): Promise<{ readonly root: string; readonly confirmed: boolean }> {
    if (typeof sessionID !== "string" || sessionID === "") return { root: sessionID, confirmed: false }
    const cached = roots.get(sessionID)
    if (cached !== undefined) return { root: cached, confirmed: true }
    const chain: string[] = [sessionID]
    const positions = new Map<string, number>([[sessionID, 0]])
    let current = sessionID
    let confirmed = true
    let root = sessionID
    for (let depth = 0; depth < MAX_ROOT_DEPTH; depth += 1) {
      let parentID: string | undefined
      const indexed = index?.parentOf(current)
      if (indexed !== undefined) {
        parentID = indexed
      } else if (sessionGet !== undefined) {
        try {
          const info = await boundedWait(
            Promise.resolve(sessionGet({ sessionID: current })),
            timeoutMs,
            "session mode root lookup",
          )
          const record = asRecord(info)
          if (typeof record?.parentID === "string" && record.parentID !== "") parentID = record.parentID
        } catch (error) {
          warnOnce(
            `root-read:${current}`,
            `plugin mode: cannot resolve the session parent (${errorMessage(error)}); using ${
              current === sessionID ? "the session as its root" : "the last known ancestor"
            } (not cached)`,
          )
          confirmed = false
          break
        }
      } else {
        break
      }
      if (parentID === undefined) break
      const cycleStart = positions.get(parentID)
      if (cycleStart !== undefined) {
        // Canonical representative of a parent cycle: the lexicographically
        // smallest session id among the cycle nodes (same rule as
        // SessionIndex.rootOf), so every node of the cycle resolves to one root.
        root = chain.slice(cycleStart).reduce((min, id) => (id < min ? id : min))
        break
      }
      if (chain.length >= MAX_ROOT_DEPTH) {
        confirmed = false
        break
      }
      chain.push(parentID)
      positions.set(parentID, chain.length - 1)
      current = parentID
      root = current
    }
    if (confirmed) roots.set(sessionID, root)
    return { root, confirmed }
  }

  async function resolveSessionRoot(sessionID: string): Promise<string> {
    return (await resolveRoot(sessionID)).root
  }

  async function loadOverride(rootID: string): Promise<PluginMode | null> {
    if (overrides.has(rootID)) return overrides.get(rootID) ?? null
    const pending = loading.get(rootID)
    if (pending !== undefined) return pending
    const epoch = cacheEpoch
    const load = (async () => {
      const result = await readStoredSessionModeResult(
        storage,
        rootID,
        (message) => warnOnce(`read:${rootID}`, message),
        timeoutMs,
      )
      if (result.status === "found") {
        if (cacheEpoch === epoch) overrides.set(rootID, result.mode)
        return result.mode
      }
      if (result.status === "miss") {
        if (cacheEpoch === epoch) overrides.set(rootID, null)
        return null
      }
      // `invalid` and `error` are not confirmed overrides: stay fail-open for
      // this call and do not cache, so the next lookup reads storage again.
      return null
    })()
    loading.set(rootID, load)
    try {
      return await load
    } finally {
      if (loading.get(rootID) === load) loading.delete(rootID)
    }
  }

  const stateOf = (sessionID: string, rootID: string, override: PluginMode | null): ModeState =>
    override === null
      ? { mode: configuredMode, source: "config", configuredMode, sessionID, rootID }
      : { mode: override, source: "stored", configuredMode, sessionID, rootID }

  async function getSessionModeState(sessionID: string): Promise<ModeState> {
    validateSession(sessionID)
    const rootID = await resolveSessionRoot(sessionID)
    const override = await loadOverride(rootID)
    return stateOf(sessionID, rootID, override)
  }

  async function effectiveModeFor(sessionID: string): Promise<PluginMode> {
    validateSession(sessionID)
    const rootID = await resolveSessionRoot(sessionID)
    const override = await loadOverride(rootID)
    return override ?? configuredMode
  }

  async function notify(next: ModeState): Promise<void> {
    const current = listener
    if (current === undefined) return
    try {
      await boundedWait(
        Promise.resolve().then(() => current(next)),
        timeoutMs,
        "plugin mode change listener",
      )
    } catch (error) {
      if (isTimeoutError(error)) {
        warn(`plugin mode: change listener timed out after ${timeoutMs} ms`)
      } else {
        warn(`plugin mode: change listener failed (${errorMessage(error)})`)
      }
    }
  }

  const persistTarget = (rootID: string, target: PluginMode | undefined): Promise<void> => {
    const key = sessionModeStorageKey(rootID)
    if (target === undefined) {
      if (storage === undefined || typeof storage.remove !== "function") return Promise.resolve()
      return Promise.resolve(storage.remove(key))
    }
    if (storage === undefined || typeof storage.set !== "function") {
      return Promise.reject(new Error("plugin storage is unavailable; the mode cannot be persisted"))
    }
    return Promise.resolve(storage.set(key, storedModeRecord(target)))
  }

  const bumpGeneration = (rootID: string): number => {
    const next = (generations.get(rootID) ?? 0) + 1
    generations.set(rootID, next)
    return next
  }

  function scheduleReconcile(rootID: string, generation: number): void {
    if (disposed) return
    void serialize(async () => {
      if (disposed) return
      const newer = (generations.get(rootID) ?? 0) !== generation
      const desired = overrides.get(rootID)
      if (desired === undefined) return
      // Reconcile always re-asserts the *current* logical override at settle
      // time, never the stale pre-timeout snapshot. When a newer set/reset
      // landed meanwhile (`newer`), the current override is the newer value:
      // this repairs a late raw write from the timed-out call and can never
      // roll back a newer successful switch. With no newer mutation the
      // current override is exactly the previous choice being restored.
      const target = newer ? (overrides.get(rootID) ?? undefined) : (desired ?? undefined)
      try {
        await boundedPersist(rootID, target, undefined, "plugin mode reconcile", false)
      } catch (error) {
        warn(`plugin mode: cannot restore the stored mode (${errorMessage(error)})`)
      }
    })
  }

  async function boundedPersist(
    rootID: string,
    target: PluginMode | undefined,
    reconcile: { readonly generation: number } | undefined,
    what: string,
    reconcileOnTimeout = true,
  ): Promise<void> {
    const raw = persistTarget(rootID, target)
    try {
      await boundedWait(raw, timeoutMs, what)
    } catch (error) {
      if (reconcileOnTimeout && isTimeoutError(error) && reconcile !== undefined) {
        const generation = reconcile.generation
        const run = (): void => scheduleReconcile(rootID, generation)
        raw.then(run, run)
      }
      throw error
    }
  }

  async function setSessionMode(sessionID: string, rawMode: string): Promise<ModeState> {
    validateSession(sessionID)
    return serialize(async () => {
      if (disposed) throw new Error("plugin mode controller is disposed")
      const nextMode = parsePluginMode(rawMode)
      if (nextMode === undefined) throw new Error(`unknown plugin mode: ${JSON.stringify(rawMode)}`)
      if (storage === undefined || typeof storage.set !== "function") {
        throw new Error("plugin storage is unavailable; the mode cannot be persisted")
      }
      const rootID = await resolveSessionRoot(sessionID)
      const previousOverride = await loadOverride(rootID)
      const previousState = stateOf(sessionID, rootID, previousOverride)
      const generation = bumpGeneration(rootID)
      await boundedPersist(rootID, nextMode, { generation }, "plugin mode write")
      overrides.set(rootID, nextMode)
      const nextState: ModeState = { mode: nextMode, source: "stored", configuredMode, sessionID, rootID }
      if (nextState.mode !== previousState.mode || nextState.source !== previousState.source) {
        await notify(nextState)
      }
      return nextState
    })
  }

  async function resetSessionMode(sessionID: string): Promise<ModeState> {
    validateSession(sessionID)
    return serialize(async () => {
      if (disposed) throw new Error("plugin mode controller is disposed")
      const rootID = await resolveSessionRoot(sessionID)
      const previousOverride = await loadOverride(rootID)
      const previousState = stateOf(sessionID, rootID, previousOverride)
      if (previousOverride === null) return previousState
      if (storage === undefined || typeof storage.remove !== "function") {
        throw new Error("plugin storage is unavailable; the mode cannot be reset")
      }
      const generation = bumpGeneration(rootID)
      await boundedPersist(rootID, undefined, { generation }, "plugin mode clear")
      overrides.set(rootID, null)
      const nextState: ModeState = { mode: configuredMode, source: "config", configuredMode, sessionID, rootID }
      if (nextState.mode !== previousState.mode || nextState.source !== previousState.source) {
        await notify(nextState)
      }
      return nextState
    })
  }

  function invalidate(sessionID?: string): void {
    cacheEpoch += 1
    if (sessionID === undefined) {
      roots.clear()
      overrides.clear()
      loading.clear()
      warned.clear()
      return
    }
    const rootID = roots.get(sessionID)
    roots.delete(sessionID)
    overrides.delete(sessionID)
    loading.delete(sessionID)
    if (rootID !== undefined) {
      overrides.delete(rootID)
      loading.delete(rootID)
      warned.delete(`read:${rootID}`)
    }
    warned.delete(`read:${sessionID}`)
    warned.delete(`root-read:${sessionID}`)
  }

  async function dispose(): Promise<void> {
    await serialize(async () => {
      disposed = true
      listener = undefined
    })
  }

  return {
    resolveSessionRoot,
    effectiveModeFor,
    getSessionModeState,
    setSessionMode,
    resetSessionMode,
    invalidate,
    setOnChange: (nextListener) => {
      listener = nextListener
    },
    dispose,
  }
}
