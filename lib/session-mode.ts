/**
 * session-mode — per-root-session mode storage, root-tree inheritance and
 * serialized persistence.
 *
 * The effective mode of a session is the stored override of its root session
 * (children and subagents inherit it), else `options.mode`. Storage reads fail
 * open to the configured mode with one bounded warning; writes fail closed and
 * reconcile once after a timed-out call.
 */
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
import {
  type ModeState,
  type ModeStorage,
  modeSessionIDError,
  type PluginMode,
  parsePluginMode,
  readStoredSessionMode,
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
  /** Session index used for synchronous parent chains. */
  readonly sessionIndex?: Pick<SessionIndex, "rootOf">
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
  /** rootID → stored override; `null` caches "no override". */
  const overrides = new Map<string, PluginMode | null>()
  const loading = new Map<string, Promise<PluginMode | null>>()
  const warned = new Set<string>()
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

  async function resolveSessionRoot(sessionID: string): Promise<string> {
    if (typeof sessionID !== "string" || sessionID === "") return sessionID
    const cached = roots.get(sessionID)
    if (cached !== undefined) return cached
    let current = index?.rootOf(sessionID) ?? sessionID
    const seen = new Set<string>([current])
    for (let depth = 0; depth < MAX_ROOT_DEPTH; depth += 1) {
      if (sessionGet === undefined) break
      let parentID: string | undefined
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
          }`,
        )
        break
      }
      if (parentID === undefined) break
      const next = index?.rootOf(parentID) ?? parentID
      if (next === current || seen.has(next)) break
      seen.add(next)
      current = next
    }
    roots.set(sessionID, current)
    return current
  }

  async function loadOverride(rootID: string): Promise<PluginMode | null> {
    if (overrides.has(rootID)) return overrides.get(rootID) ?? null
    const pending = loading.get(rootID)
    if (pending !== undefined) return pending
    const load = (async () => {
      const mode = await readStoredSessionMode(
        storage,
        rootID,
        (message) => warnOnce(`read:${rootID}`, message),
        timeoutMs,
      )
      const value = mode ?? null
      overrides.set(rootID, value)
      return value
    })()
    loading.set(rootID, load)
    try {
      return await load
    } finally {
      loading.delete(rootID)
    }
  }

  const stateOf = (sessionID: string, override: PluginMode | null): ModeState =>
    override === null
      ? { mode: configuredMode, source: "config", configuredMode, sessionID }
      : { mode: override, source: "stored", configuredMode, sessionID }

  async function getSessionModeState(sessionID: string): Promise<ModeState> {
    validateSession(sessionID)
    const rootID = await resolveSessionRoot(sessionID)
    const override = await loadOverride(rootID)
    return stateOf(sessionID, override)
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

  function scheduleReconcile(rootID: string, target: PluginMode | undefined): void {
    if (disposed) return
    void serialize(async () => {
      if (disposed) return
      try {
        await boundedPersist(rootID, target, target, "plugin mode reconcile", false)
      } catch (error) {
        warn(`plugin mode: cannot restore the stored mode (${errorMessage(error)})`)
      }
    })
  }

  async function boundedPersist(
    rootID: string,
    target: PluginMode | undefined,
    reconcileTarget: PluginMode | undefined,
    what: string,
    reconcileOnTimeout = true,
  ): Promise<void> {
    const raw = persistTarget(rootID, target)
    try {
      await boundedWait(raw, timeoutMs, what)
    } catch (error) {
      if (reconcileOnTimeout && isTimeoutError(error)) {
        const reconcile = (): void => scheduleReconcile(rootID, reconcileTarget)
        raw.then(reconcile, reconcile)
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
      const previousState = stateOf(sessionID, previousOverride)
      await boundedPersist(rootID, nextMode, previousOverride ?? undefined, "plugin mode write")
      overrides.set(rootID, nextMode)
      const nextState: ModeState = { mode: nextMode, source: "stored", configuredMode, sessionID }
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
      const previousState = stateOf(sessionID, previousOverride)
      if (previousOverride === null) return previousState
      if (storage === undefined || typeof storage.remove !== "function") {
        throw new Error("plugin storage is unavailable; the mode cannot be reset")
      }
      await boundedPersist(rootID, undefined, previousOverride, "plugin mode clear")
      overrides.set(rootID, null)
      const nextState: ModeState = { mode: configuredMode, source: "config", configuredMode, sessionID }
      if (nextState.mode !== previousState.mode || nextState.source !== previousState.source) {
        await notify(nextState)
      }
      return nextState
    })
  }

  function invalidate(sessionID?: string): void {
    if (sessionID === undefined) {
      roots.clear()
      overrides.clear()
      warned.clear()
      return
    }
    const rootID = roots.get(sessionID)
    roots.delete(sessionID)
    if (rootID !== undefined) {
      overrides.delete(rootID)
      warned.delete(`read:${rootID}`)
    }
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
