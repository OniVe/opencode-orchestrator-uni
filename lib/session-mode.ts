/**
 * session-mode — per-root-session mode storage, root-tree inheritance and
 * serialized persistence.
 *
 * The effective mode of a session is the stored override of its root session
 * (children and subagents inherit it), else `options.mode`. Storage reads fail
 * open to the configured mode with one bounded warning; writes fail closed and
 * reconcile after a timed-out call with bounded follow-up attempts (max 3
 * total, `MAX_RECONCILE_ATTEMPTS`). Only confirmed reads (miss/found
 * override, or a fully verified parent chain) are cached: a failed storage or
 * `session.get` call retries on the next lookup instead of pinning a wrong root
 * or a fake "no override"; without `session.get`, an index node with no parent
 * entry is not a confirmed root (an unindexed child looks the same). A
 * last-known confirmed effective mode per session/root survives read failures
 * and `invalidate()`: when a storage read fails or the parent chain stays
 * unresolved, `effectiveModeFor` answers that last-known mode (fail-closed
 * relative to a known team/full) before falling back to `options.mode`. A
 * parent cycle resolves to its lexicographically smallest session id, matching
 * `SessionIndex.rootOf`.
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
/** Total reconcile write attempts after a timed-out mutation (initial + retries). */
const MAX_RECONCILE_ATTEMPTS = 3
/** Cap of the last-known mode cache per map: oldest (LRU) entries are evicted first. */
export const MAX_KNOWN_MODE_ENTRIES = 512

export interface SessionModeServiceOptions {
  /** Plugin storage (`ctx.storage`); missing storage keeps reads fail-open. */
  readonly storage?: ModeStorage | undefined
  /** `options.mode`, the default for every new root session. */
  readonly configuredMode: PluginMode
  /** Session index used for synchronous parent links. */
  readonly sessionIndex?: Pick<SessionIndex, "parentOf" | "rootOf">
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
  /** Drop all cached state and last-known mode of a deleted session. */
  forget(sessionID: string): void
  /** Diagnostics of the bounded last-known mode cache (tests, maintenance). */
  knownCacheSizes(): { readonly modes: number; readonly sources: number; readonly roots: number }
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
  /**
   * sessionID/rootID → last confirmed effective mode (and its source). Written
   * only for a confirmed root resolution plus a confirmed override read (or a
   * successful set/reset of this process); survives `invalidate()`, is never
   * written with an unknown read, and is the fallback before `configuredMode`
   * when a storage read fails or a parent chain cannot be resolved.
   */
  const knownModes = new Map<string, PluginMode>()
  const knownSources = new Map<string, "stored" | "config">()
  /**
   * key → rootID the known entry belongs to. Root-scoped entries map a rootID
   * to itself; session-scoped entries are usable only while the session still
   * resolves to that same root (a reparented child must not inherit the mode
   * of its previous root).
   */
  const knownRootOf = new Map<string, string>()
  /**
   * rootID → last override committed by a successful set/reset of this
   * process, independent of the read caches above: `invalidate()` clears
   * `roots`/`overrides`/`loading` but must not make a pending reconcile forget
   * the state to restore/assert. Reads never write here, so a late raw write
   * re-read by another consumer cannot poison the target of a reconcile.
   */
  const logical = new Map<string, PluginMode | null>()
  const loading = new Map<string, Promise<OverrideRead>>()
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
   * Walk the parent chain without trusting an unconfirmed answer. Index-backed
   * chains are resolved through `SessionIndex.rootOf` in one jump, so a deep
   * index cycle resolves to the same canonical representative as the index
   * (lexicographically smallest node) instead of hitting the local depth bound.
   * Only a chain that reached a confirmed root (no parent, or a cycle cut to
   * its canonical representative) is cached; a `session.get` error/timeout
   * returns the best known ancestor for this call but leaves the cache empty so
   * a later retry can discover the real root. The `session.get` fallback itself
   * stays bounded by `MAX_ROOT_DEPTH` (a deeper unindexed chain is unconfirmed
   * and not cached).
   */
  async function walkRoot(sessionID: string): Promise<{ readonly root: string; readonly confirmed: boolean }> {
    const chain: string[] = [sessionID]
    const positions = new Map<string, number>([[sessionID, 0]])
    let current = sessionID
    let confirmed = true
    let root = sessionID
    for (let depth = 0; depth < MAX_ROOT_DEPTH; depth += 1) {
      if (index !== undefined) {
        const jump = index.rootOf(current)
        if (jump !== current) {
          const seenAt = positions.get(jump)
          if (seenAt !== undefined) {
            root = chain.slice(seenAt).reduce((min, id) => (id < min ? id : min))
            return { root, confirmed }
          }
          chain.push(jump)
          positions.set(jump, chain.length - 1)
          current = jump
          root = current
        }
      }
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
          return { root, confirmed: false }
        }
      } else {
        // No `session.get` and no index entry for `current`: absence is not
        // proof of a root (an unindexed child looks the same), so the walk is
        // unconfirmed and its best-known ancestor is never cached as a root.
        confirmed = false
        break
      }
      if (parentID === undefined) break
      const next = index !== undefined ? index.rootOf(parentID) : parentID
      const cycleStart = positions.get(next)
      if (cycleStart !== undefined) {
        // Canonical representative of a cycle: the lexicographically smallest
        // session id among the cycle nodes (same rule as SessionIndex.rootOf),
        // so every node of the cycle resolves to one root.
        root = chain.slice(cycleStart).reduce((min, id) => (id < min ? id : min))
        break
      }
      if (chain.length >= MAX_ROOT_DEPTH) {
        confirmed = false
        break
      }
      chain.push(next)
      positions.set(next, chain.length - 1)
      current = next
      root = current
    }
    return { root, confirmed }
  }

  async function resolveRoot(sessionID: string): Promise<{ readonly root: string; readonly confirmed: boolean }> {
    if (typeof sessionID !== "string" || sessionID === "") return { root: sessionID, confirmed: false }
    const cached = roots.get(sessionID)
    if (cached !== undefined) return { root: cached, confirmed: true }
    let last: { readonly root: string; readonly confirmed: boolean } = { root: sessionID, confirmed: false }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const epoch = cacheEpoch
      const resolution = await walkRoot(sessionID)
      last = resolution
      // Invalidated while the walk was awaiting `session.get`: retry against
      // the fresh index instead of caching (or trusting) the stale answer.
      if (cacheEpoch !== epoch) continue
      if (resolution.confirmed) roots.set(sessionID, resolution.root)
      return resolution
    }
    return last
  }

  async function resolveSessionRoot(sessionID: string): Promise<string> {
    return (await resolveRoot(sessionID)).root
  }

  /**
   * Result of reading a root override: `known` is true only for a confirmed
   * answer (`found` or `miss`); an error, timeout or invalid document leaves
   * `known: false` (fail-open value `null`, never cached, and never treated as
   * a confirmed "no key" by a mutation/reconcile).
   */
  interface OverrideRead {
    readonly value: PluginMode | null
    readonly known: boolean
    /** Error text of a failed read (the caller emits the fallback-specific warning). */
    readonly error?: string
  }

  async function readOverride(rootID: string): Promise<OverrideRead> {
    if (overrides.has(rootID)) return { value: overrides.get(rootID) ?? null, known: true }
    const pending = loading.get(rootID)
    if (pending !== undefined) return pending
    const epoch = cacheEpoch
    const generation = generations.get(rootID) ?? 0
    const load = (async (): Promise<OverrideRead> => {
      const result = await readStoredSessionModeResult(
        storage,
        rootID,
        (message) => warnOnce(`read:${rootID}`, message),
        timeoutMs,
      )
      const fresh = cacheEpoch === epoch && (generations.get(rootID) ?? 0) === generation
      if (result.status === "found") {
        if (fresh) overrides.set(rootID, result.mode)
        return { value: result.mode, known: true }
      }
      if (result.status === "miss") {
        if (fresh) overrides.set(rootID, null)
        return { value: null, known: true }
      }
      if (result.status === "error") {
        return { value: null, known: false, error: result.message }
      }
      // `invalid` and `error` are not confirmed overrides: stay fail-open for
      // this call and do not cache, so the next lookup reads storage again.
      return { value: null, known: false }
    })()
    loading.set(rootID, load)
    try {
      return await load
    } finally {
      if (loading.get(rootID) === load) loading.delete(rootID)
    }
  }

  const forgetKnown = (key: string): void => {
    knownModes.delete(key)
    knownSources.delete(key)
    knownRootOf.delete(key)
  }

  const setKnown = (key: string, mode: PluginMode, source: "stored" | "config", rootID: string): void => {
    if (knownModes.has(key)) {
      // Refresh insertion order (LRU) for an existing key.
      knownModes.delete(key)
      knownSources.delete(key)
      knownRootOf.delete(key)
    } else if (knownModes.size >= MAX_KNOWN_MODE_ENTRIES) {
      const oldest = knownModes.keys().next().value
      if (oldest !== undefined) forgetKnown(oldest)
    }
    knownModes.set(key, mode)
    knownSources.set(key, source)
    knownRootOf.set(key, rootID)
  }

  const recordKnown = (sessionID: string, rootID: string, mode: PluginMode, source: "stored" | "config"): void => {
    if (sessionID !== rootID) {
      const previousRoot = knownRootOf.get(sessionID)
      if (previousRoot !== undefined && previousRoot !== rootID && previousRoot !== sessionID) {
        forgetKnown(sessionID)
      }
    }
    setKnown(rootID, mode, source, rootID)
    if (sessionID !== rootID) setKnown(sessionID, mode, source, rootID)
  }

  /** Drop a session-scoped record whose session moved to another root. */
  const dropStaleSessionKnown = (sessionID: string, rootID: string): void => {
    if (sessionID === rootID) return
    const recordedRoot = knownRootOf.get(sessionID)
    if (recordedRoot !== undefined && recordedRoot !== rootID) forgetKnown(sessionID)
  }

  /** Last confirmed/committed mode for the session or its best-known root/ancestor. */
  const lastKnown = (
    sessionID: string,
    rootID: string,
  ): { readonly mode: PluginMode; readonly source: "stored" | "config" } | undefined => {
    if (knownRootOf.get(rootID) === rootID) {
      const mode = knownModes.get(rootID)
      if (mode !== undefined) {
        return { mode, source: knownSources.get(rootID) ?? (mode === configuredMode ? "config" : "stored") }
      }
    }
    // An unconfirmed candidate that is the session itself may use its own
    // last-known record regardless of which root recorded it (F2: a confirmed
    // child keeps its mode when the parent lookup fails).
    if (sessionID === rootID) {
      const mode = knownModes.get(rootID)
      if (mode !== undefined) {
        return { mode, source: knownSources.get(rootID) ?? (mode === configuredMode ? "config" : "stored") }
      }
    } else if (knownRootOf.get(sessionID) === rootID) {
      const mode = knownModes.get(sessionID)
      if (mode !== undefined) {
        return { mode, source: knownSources.get(sessionID) ?? (mode === configuredMode ? "config" : "stored") }
      }
    }
    if (logical.has(rootID)) {
      const value = logical.get(rootID) ?? null
      return { mode: value ?? configuredMode, source: value === null ? "config" : "stored" }
    }
    if (overrides.has(rootID)) {
      const value = overrides.get(rootID) ?? null
      return { mode: value ?? configuredMode, source: value === null ? "config" : "stored" }
    }
    return undefined
  }

  interface EffectiveResolution {
    readonly rootID: string
    readonly mode: PluginMode
    readonly source: "stored" | "config"
  }

  async function resolveEffective(sessionID: string): Promise<EffectiveResolution> {
    validateSession(sessionID)
    const { root: rootID, confirmed } = await resolveRoot(sessionID)
    if (!confirmed) {
      // Unresolved parent chain: never cache this candidate as a root, never
      // write it into the caches. A found override stays authoritative; a miss
      // or failed read falls back to the last confirmed/committed mode before
      // configuredMode, so a known team/full session does not degrade to light
      // while session.get is failing.
      const read = await readOverride(rootID)
      if (read.known) {
        if (read.value !== null) {
          recordKnown(sessionID, rootID, read.value, "stored")
          return { rootID, mode: read.value, source: "stored" }
        }
        const remembered = lastKnown(sessionID, rootID)
        if (remembered !== undefined) return { rootID, ...remembered }
        return { rootID, mode: configuredMode, source: "config" }
      }
      const remembered = lastKnown(sessionID, rootID)
      if (read.error !== undefined) {
        warnOnce(
          `read:${rootID}`,
          `plugin mode: cannot read the stored mode (${read.error}); ${
            remembered === undefined ? "using options.mode" : `using the last known mode (${remembered.mode})`
          }`,
        )
      }
      if (remembered !== undefined) return { rootID, ...remembered }
      return { rootID, mode: configuredMode, source: "config" }
    }
    dropStaleSessionKnown(sessionID, rootID)
    const read = await readOverride(rootID)
    if (read.known) {
      const mode = read.value ?? configuredMode
      const source = read.value === null ? "config" : "stored"
      recordKnown(sessionID, rootID, mode, source)
      return { rootID, mode, source }
    }
    // Override read failed/timed out/invalid: a previously confirmed full/team
    // mode stays effective (fail-closed relative to the known mode) and only a
    // session with no last-known mode falls back to configuredMode.
    const remembered = lastKnown(sessionID, rootID)
    if (read.error !== undefined) {
      warnOnce(
        `read:${rootID}`,
        `plugin mode: cannot read the stored mode (${read.error}); ${
          remembered === undefined ? "using options.mode" : `using the last known mode (${remembered.mode})`
        }`,
      )
    }
    if (remembered !== undefined) return { rootID, ...remembered }
    return { rootID, mode: configuredMode, source: "config" }
  }

  const stateOf = (sessionID: string, rootID: string, override: PluginMode | null): ModeState =>
    override === null
      ? { mode: configuredMode, source: "config", configuredMode, sessionID, rootID }
      : { mode: override, source: "stored", configuredMode, sessionID, rootID }

  async function getSessionModeState(sessionID: string): Promise<ModeState> {
    const resolution = await resolveEffective(sessionID)
    return {
      mode: resolution.mode,
      source: resolution.source,
      configuredMode,
      sessionID,
      rootID: resolution.rootID,
    }
  }

  async function effectiveModeFor(sessionID: string): Promise<PluginMode> {
    return (await resolveEffective(sessionID)).mode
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

  interface ReconcileTarget {
    readonly skip: boolean
    readonly value: PluginMode | null
  }

  /**
   * Re-read storage for a reconcile whose previous value was unknown (the
   * pre-timeout read errored or was invalid): found → re-assert that mode;
   * confirmed miss → remove; still error/invalid → leave storage untouched.
   */
  async function readReconcileFallback(rootID: string): Promise<ReconcileTarget> {
    const result = await readStoredSessionModeResult(
      storage,
      rootID,
      (message) => warnOnce(`reconcile-read:${rootID}`, message),
      timeoutMs,
    )
    if (result.status === "found") return { skip: false, value: result.mode }
    if (result.status === "miss") return { skip: false, value: null }
    if (result.status === "error") {
      warnOnce(
        `reconcile-read:${rootID}`,
        `plugin mode: cannot read the stored mode (${result.message}); leaving storage untouched`,
      )
    }
    return { skip: true, value: null }
  }

  /** Drop the read cache of one root and block in-flight loads from caching. */
  function dropReadCache(rootID: string): void {
    cacheEpoch += 1
    loading.delete(rootID)
    overrides.delete(rootID)
  }

  function scheduleReconcile(
    rootID: string,
    generation: number,
    previous: PluginMode | null,
    previousKnown: boolean,
    attemptsLeft: number = MAX_RECONCILE_ATTEMPTS,
  ): void {
    if (disposed) return
    void serialize(async () => {
      if (disposed) return
      const newer = (generations.get(rootID) ?? 0) !== generation
      // The reconcile target never depends on the read cache (`overrides` may
      // be wiped by `invalidate()` while the timed-out write is still in
      // flight). With no newer mutation the captured previous snapshot
      // (including "no key") is restored; with a newer mutation the current
      // logical value wins (falling back to the captured snapshot when the
      // newer attempt never confirmed one), so a late settlement can neither
      // roll back a newer successful switch nor resurrect a failed write. An
      // unknown previous (pre-timeout read errored/invalid) is never treated as
      // a confirmed "no key": storage is re-read (found → re-assert, miss →
      // remove, still error/invalid → leave untouched).
      const known = logical.get(rootID)
      let target: PluginMode | null
      if (previousKnown) {
        target = newer ? (known === undefined ? previous : known) : previous
      } else if (known !== undefined) {
        // Previous unknown, but this process committed a logical value: keep it.
        target = known
      } else {
        const fallback = await readReconcileFallback(rootID)
        if (fallback.skip) {
          dropReadCache(rootID)
          return
        }
        target = fallback.value
      }
      // `Promise.resolve().then` turns a synchronous throw from a broken host
      // storage into a rejection handled by the same catch as an async failure.
      const raw = Promise.resolve().then(() => persistTarget(rootID, target ?? undefined))
      try {
        await boundedWait(raw, timeoutMs, "plugin mode reconcile")
        // Sync the read cache with what was just written (and bump the epoch so
        // an in-flight load started before the reconcile write cannot cache the
        // stale late-raw value afterwards).
        cacheEpoch += 1
        loading.delete(rootID)
        overrides.set(rootID, target)
        setKnown(rootID, target ?? configuredMode, target === null ? "config" : "stored", rootID)
      } catch (error) {
        // A reconcile write that exceeds its timeout is not lost: wait for the
        // raw promise to settle and re-run the reconcile (bounded attempts) so
        // its late settle cannot leave stale storage after a newer successful
        // mutation (the retry recomputes the target from the latest generation
        // and logical value, and is idempotent when nothing newer happened).
        if (isTimeoutError(error) && attemptsLeft > 1) {
          dropReadCache(rootID)
          const retry = (): void => {
            if (disposed) return
            scheduleReconcile(rootID, generation, previous, previousKnown, attemptsLeft - 1)
          }
          raw.then(retry, retry)
          return
        }
        warn(`plugin mode: cannot restore the stored mode (${errorMessage(error)})`)
        // A failed reconcile must not leave a stale read-cache entry behind.
        dropReadCache(rootID)
      }
    })
  }

  async function boundedPersist(
    rootID: string,
    target: PluginMode | undefined,
    reconcile:
      | {
          readonly generation: number
          readonly previous: PluginMode | null
          readonly previousKnown: boolean
        }
      | undefined,
    what: string,
    reconcileOnTimeout = true,
  ): Promise<void> {
    const raw = Promise.resolve().then(() => persistTarget(rootID, target))
    try {
      await boundedWait(raw, timeoutMs, what)
    } catch (error) {
      if (reconcileOnTimeout && isTimeoutError(error) && reconcile !== undefined) {
        const { generation, previous, previousKnown } = reconcile
        const run = (): void => scheduleReconcile(rootID, generation, previous, previousKnown)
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
      const previousRead = await readOverride(rootID)
      if (!previousRead.known && previousRead.error !== undefined) {
        warnOnce(
          `read:${rootID}`,
          `plugin mode: cannot read the stored mode (${previousRead.error}); using options.mode`,
        )
      }
      const previousOverride = previousRead.value
      const previousState = stateOf(sessionID, rootID, previousOverride)
      const generation = bumpGeneration(rootID)
      await boundedPersist(
        rootID,
        nextMode,
        { generation, previous: previousOverride, previousKnown: previousRead.known },
        "plugin mode write",
      )
      overrides.set(rootID, nextMode)
      logical.set(rootID, nextMode)
      recordKnown(sessionID, rootID, nextMode, "stored")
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
      const previousRead = await readOverride(rootID)
      if (!previousRead.known && previousRead.error !== undefined) {
        warnOnce(
          `read:${rootID}`,
          `plugin mode: cannot read the stored mode (${previousRead.error}); using options.mode`,
        )
      }
      const previousOverride = previousRead.value
      const previousState = stateOf(sessionID, rootID, previousOverride)
      // A confirmed "no override" and an unknown previous (read error/invalid)
      // both fail open to the configured mode; neither removes the stored key
      // (unknown previous must never be treated as a confirmed absence).
      if (previousOverride === null) return previousState
      if (storage === undefined || typeof storage.remove !== "function") {
        throw new Error("plugin storage is unavailable; the mode cannot be reset")
      }
      const generation = bumpGeneration(rootID)
      await boundedPersist(
        rootID,
        undefined,
        { generation, previous: previousOverride, previousKnown: previousRead.known },
        "plugin mode clear",
      )
      overrides.set(rootID, null)
      logical.set(rootID, null)
      recordKnown(sessionID, rootID, configuredMode, "config")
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
      // Keep both root-scoped and session-scoped last-known records: a global
      // cache drop (for example any `session.created` with a parent link) must
      // not erase a confirmed child's mode. F7 is enforced by the root-scope
      // check in `lastKnown` and by `dropStaleSessionKnown` on a confirmed root
      // change; `forget(sessionID)` removes a deleted session's records.
      return
    }
    const rootID = roots.get(sessionID) ?? index?.rootOf(sessionID)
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

  /** session.deleted: drop the session's last-known records (and its read caches). */
  function forget(sessionID: string): void {
    cacheEpoch += 1
    roots.delete(sessionID)
    overrides.delete(sessionID)
    loading.delete(sessionID)
    warned.delete(`read:${sessionID}`)
    warned.delete(`root-read:${sessionID}`)
    for (const [key, root] of [...knownRootOf]) {
      if (key !== sessionID && root === sessionID) forgetKnown(key)
    }
    forgetKnown(sessionID)
  }

  async function dispose(): Promise<void> {
    await serialize(async () => {
      disposed = true
      listener = undefined
      roots.clear()
      overrides.clear()
      loading.clear()
      logical.clear()
      knownModes.clear()
      knownSources.clear()
      knownRootOf.clear()
    })
  }

  return {
    resolveSessionRoot,
    effectiveModeFor,
    getSessionModeState,
    setSessionMode,
    resetSessionMode,
    invalidate,
    forget,
    knownCacheSizes: () => ({ modes: knownModes.size, sources: knownSources.size, roots: knownRootOf.size }),
    setOnChange: (nextListener) => {
      listener = nextListener
    },
    dispose,
  }
}
