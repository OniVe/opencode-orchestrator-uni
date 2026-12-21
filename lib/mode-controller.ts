/**
 * mode-controller — serialized, persistent runtime switching between the
 * plugin's `light`, `team` and `full` layers.
 *
 * The controller owns:
 * - the initial mode (`stored` override, else `options.mode`);
 * - the active mode layer through an async `apply(mode)` factory returning a
 *   cleanup; a switch disposes the previous layer and activates the next one;
 * - persistence of explicit choices per location (`setMode` stores, `resetMode`
 *   removes the key and returns to `options.mode`);
 * - serialization of concurrent switches and a fail-safe rollback to the
 *   previous mode + stored value when a new layer cannot be activated.
 */

import type { Plugin } from "@opencode/plugin"
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
import {
  type ModeSource,
  type ModeState,
  type ModeStorage,
  modeStorageKey,
  type PluginMode,
  parsePluginMode,
  storedModeRecord,
} from "./plugin-mode"
import { errorMessage } from "./util"

export interface ModeControllerOptions {
  /** Workspace directory whose persisted choice this instance owns. */
  readonly directory: string
  /**
   * Plugin storage (`ctx.storage`); missing/partial storage keeps reads fail-open.
   * `setMode` requires both `set` and `remove`, and resetting an existing
   * override requires `remove`; both fail closed on partial storage. Resetting
   * without an override is a no-op.
   */
  readonly storage?: ModeStorage | undefined
  /** `options.mode` resolved at setup time. */
  readonly configuredMode: PluginMode
  /** Initial effective mode (stored override or configured mode). */
  readonly initialMode: PluginMode
  /** Where `initialMode` came from. */
  readonly initialSource: ModeSource
  /** Build and register one mode layer; the returned cleanup removes it. */
  readonly apply: (mode: PluginMode) => Promise<Plugin.Cleanup>
  /** Warning sink for cleanup/listener failures. */
  readonly warn?: (message: string) => void
  /** Bound for one storage call. */
  readonly timeoutMs?: number
  /** Bound for one layer apply or cleanup call, ms. Default `max(timeoutMs, 5000)`. */
  readonly layerTimeoutMs?: number
}

export interface ModeController {
  /** Current effective state plus the configured mode. */
  state(): ModeState
  /** Activate the initial layer during setup. */
  start(): Promise<void>
  /** Persist and activate an explicit mode choice. */
  setMode(mode: string): Promise<ModeState>
  /** Remove the stored choice and return to `options.mode`. */
  resetMode(): Promise<ModeState>
  /** Observe state changes (RPC event emitter, tests). */
  setOnChange(listener: ((state: ModeState) => Promise<void> | void) | undefined): void
  /** Dispose the active layer; idempotent; queued behind an in-flight switch. */
  dispose(): Promise<void>
}

export function createModeController(options: ModeControllerOptions): ModeController {
  const warn = options.warn ?? (() => {})
  const timeoutMs = options.timeoutMs ?? DEFAULT_BOUNDED_WAIT_MS
  const layerTimeoutMs = options.layerTimeoutMs ?? Math.max(timeoutMs, 5_000)
  const storage = options.storage
  const key = modeStorageKey(options.directory)
  const configuredMode = options.configuredMode
  let state: ModeState = {
    mode: options.initialMode,
    source: options.initialSource,
    configuredMode,
  }
  let persistedMode: PluginMode | undefined = options.initialSource === "stored" ? options.initialMode : undefined
  let layer: Plugin.Cleanup | undefined
  let disposed = false
  let started = false
  let listener: ((state: ModeState) => Promise<void> | void) | undefined

  // Every state transition runs on one promise chain so two concurrent
  // `/uni`/RPC requests cannot interleave their dispose/apply sequences.
  let tail: Promise<void> = Promise.resolve()
  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task, task)
    tail = result.then(
      () => undefined,
      () => undefined,
    )
    return result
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

  /** Run one storage mutation exactly as requested; `undefined` removes the key. */
  function persistTarget(target: PluginMode | undefined): Promise<void> {
    if (target === undefined) {
      if (storage === undefined || typeof storage.remove !== "function") return Promise.resolve()
      return Promise.resolve(storage.remove(key))
    }
    if (storage === undefined || typeof storage.set !== "function") {
      return Promise.reject(new Error("plugin storage is unavailable"))
    }
    return Promise.resolve(storage.set(key, storedModeRecord(target)))
  }

  /**
   * A timed-out storage call may still settle and mutate the key after the
   * caller has seen the error. Once it settles, re-apply the logical persisted
   * choice through the serialized queue so a late write cannot win.
   *
   * The reconcile is one-shot: its own timed write never schedules another
   * reconcile (a persistently slow storage would loop forever), and nothing is
   * written once the controller is disposed.
   */
  function scheduleReconcile(): void {
    if (disposed) return
    void serialize(async () => {
      if (disposed) return
      try {
        await boundedPersist("plugin mode reconcile", persistedMode, false)
      } catch (error) {
        warn(`plugin mode: cannot restore the stored mode (${errorMessage(error)})`)
      }
    })
  }

  async function boundedPersist(
    what: string,
    target: PluginMode | undefined,
    reconcileOnTimeout = true,
  ): Promise<void> {
    const raw = persistTarget(target)
    try {
      await boundedWait(raw, timeoutMs, what)
    } catch (error) {
      if (reconcileOnTimeout && isTimeoutError(error)) {
        const reconcile = (): void => scheduleReconcile()
        raw.then(reconcile, reconcile)
      }
      throw error
    }
  }

  async function storageWrite(mode: PluginMode): Promise<void> {
    if (storage === undefined || typeof storage.set !== "function") throw new Error("plugin storage is unavailable")
    await boundedPersist("plugin mode write", mode)
  }

  async function storageRemove(): Promise<void> {
    if (storage === undefined || typeof storage.remove !== "function") return
    await boundedPersist("plugin mode clear", undefined)
  }

  async function runCleanup(cleanup: Plugin.Cleanup, what: string): Promise<void> {
    try {
      await boundedWait(
        Promise.resolve().then(() => cleanup()),
        layerTimeoutMs,
        `plugin mode ${what}`,
      )
    } catch (error) {
      if (isTimeoutError(error)) {
        warn(`plugin mode: ${what} timed out after ${layerTimeoutMs} ms`)
      } else {
        warn(`plugin mode: ${what} failed (${errorMessage(error)})`)
      }
    }
  }

  async function replaceLayer(mode: PluginMode): Promise<void> {
    const previous = layer
    layer = undefined
    if (previous !== undefined) {
      await runCleanup(previous, "previous layer cleanup")
    }
    const applying = Promise.resolve().then(() => options.apply(mode))
    try {
      layer = await boundedWait(applying, layerTimeoutMs, "plugin mode layer apply")
    } catch (error) {
      if (isTimeoutError(error)) {
        warn(`plugin mode: layer apply timed out after ${layerTimeoutMs} ms`)
        // The late apply may still resolve with a cleanup; run it so a timed-out
        // switch does not leak the layer it eventually created.
        void applying.then(
          (cleanup) => {
            if (typeof cleanup === "function") void runCleanup(cleanup, "late layer cleanup")
          },
          (lateError) => {
            warn(`plugin mode: late layer apply failed (${errorMessage(lateError)})`)
          },
        )
      }
      throw error
    }
  }

  async function start(): Promise<void> {
    if (started) return
    started = true
    await replaceLayer(state.mode)
  }

  async function setMode(rawMode: string): Promise<ModeState> {
    return serialize(async () => {
      if (disposed) throw new Error("plugin mode controller is disposed")
      const nextMode = parsePluginMode(rawMode)
      if (nextMode === undefined) throw new Error(`unknown plugin mode: ${JSON.stringify(rawMode)}`)
      if (storage === undefined || typeof storage.set !== "function" || typeof storage.remove !== "function") {
        throw new Error("plugin storage is unavailable; the mode cannot be persisted")
      }
      const previousState = state
      const previousPersisted = persistedMode
      await storageWrite(nextMode)
      if (nextMode !== state.mode) {
        try {
          await replaceLayer(nextMode)
        } catch (error) {
          // The new layer did not activate: restore the stored choice and the
          // previous layer so a failed switch does not leave the instance dead.
          try {
            if (previousPersisted === undefined) await storageRemove()
            else await storageWrite(previousPersisted)
          } catch (restoreError) {
            warn(`plugin mode: cannot restore the stored mode (${errorMessage(restoreError)})`)
          }
          try {
            await replaceLayer(previousState.mode)
          } catch (restoreError) {
            warn(`plugin mode: cannot restore the previous layer (${errorMessage(restoreError)})`)
          }
          throw error
        }
      }
      persistedMode = nextMode
      const nextState: ModeState = { mode: nextMode, source: "stored", configuredMode }
      const changed = nextState.mode !== state.mode || nextState.source !== state.source
      state = nextState
      if (changed) await notify(nextState)
      return nextState
    })
  }

  async function resetMode(): Promise<ModeState> {
    return serialize(async () => {
      if (disposed) throw new Error("plugin mode controller is disposed")
      if (persistedMode === undefined && state.source === "config") return state
      const previousState = state
      const previousPersisted = persistedMode
      if (previousPersisted === undefined) return state
      if (storage === undefined || typeof storage.remove !== "function") {
        throw new Error("plugin storage is unavailable; the mode cannot be reset")
      }
      await storageRemove()
      if (configuredMode !== state.mode) {
        try {
          await replaceLayer(configuredMode)
        } catch (error) {
          try {
            await storageWrite(previousPersisted)
          } catch (restoreError) {
            warn(`plugin mode: cannot restore the stored mode (${errorMessage(restoreError)})`)
          }
          try {
            await replaceLayer(previousState.mode)
          } catch (restoreError) {
            warn(`plugin mode: cannot restore the previous layer (${errorMessage(restoreError)})`)
          }
          throw error
        }
      }
      persistedMode = undefined
      const nextState: ModeState = { mode: configuredMode, source: "config", configuredMode }
      const changed = nextState.mode !== state.mode || nextState.source !== state.source
      state = nextState
      if (changed) await notify(nextState)
      return nextState
    })
  }

  async function dispose(): Promise<void> {
    await serialize(async () => {
      if (disposed) return
      disposed = true
      const previous = layer
      layer = undefined
      if (previous !== undefined) {
        await runCleanup(previous, "layer cleanup")
      }
    })
  }

  return {
    state: () => state,
    start,
    setMode,
    resetMode,
    setOnChange: (nextListener) => {
      listener = nextListener
    },
    dispose,
  }
}
