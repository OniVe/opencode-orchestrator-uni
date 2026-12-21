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
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS } from "./bounded"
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
  /** Plugin storage (`ctx.storage`); missing/partial storage keeps reads fail-open and makes writes fail. */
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
    if (listener === undefined) return
    try {
      await listener(next)
    } catch (error) {
      warn(`plugin mode: change listener failed (${errorMessage(error)})`)
    }
  }

  async function storageWrite(mode: PluginMode): Promise<void> {
    if (storage === undefined || typeof storage.set !== "function") throw new Error("plugin storage is unavailable")
    await boundedWait(Promise.resolve(storage.set(key, storedModeRecord(mode))), timeoutMs, "plugin mode write")
  }

  async function storageRemove(): Promise<void> {
    if (storage === undefined || typeof storage.remove !== "function") return
    await boundedWait(Promise.resolve(storage.remove(key)), timeoutMs, "plugin mode clear")
  }

  async function replaceLayer(mode: PluginMode): Promise<void> {
    const previous = layer
    layer = undefined
    if (previous !== undefined) {
      try {
        await previous()
      } catch (error) {
        warn(`plugin mode: previous layer cleanup failed (${errorMessage(error)})`)
      }
    }
    layer = await options.apply(mode)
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
      if (options.storage === undefined || typeof options.storage.set !== "function") {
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
        try {
          await previous()
        } catch (error) {
          warn(`plugin mode: layer cleanup failed (${errorMessage(error)})`)
        }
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
