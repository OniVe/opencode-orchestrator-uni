/**
 * Unit tests for runtime plugin modes: option/storage helpers, the serialized
 * mode controller (persist/reset/rollback/concurrency), the mode RPC contract
 * and the Desktop GUI part executed against a mocked host.
 */
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Plugin } from "@opencode/plugin"
import { createModeController, type ModeController } from "../lib/mode-controller"
import { MODE_RPC_ID, PluginModeRpc, registerModeRpc } from "../lib/mode-rpc"
import {
  DEFAULT_PLUGIN_MODE,
  MODE_STORAGE_KEY_PREFIX,
  type ModeStorage,
  modeStorageKey,
  normalizeModeDirectory,
  parsePluginMode,
  parseStoredModeRecord,
  readModeOptions,
  readStoredPluginMode,
  storedModeRecord,
} from "../lib/plugin-mode"
import { safeJson } from "../lib/session-budget"
import type { TeamBoardSnapshot, TeamService } from "../lib/team/service"
import type { TeamTaskView } from "../lib/team/types"
import {
  buildTeamBoard,
  emptyTeamBoard,
  TEAM_BOARD_JSON_SCHEMA,
  type TeamBoard,
  type TeamBoardTask,
} from "../lib/team/ui-board"

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)))

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function memoryStorage(): ModeStorage & { readonly map: Map<string, unknown> } {
  const map = new Map<string, unknown>()
  return {
    map,
    get: async (key: string) => map.get(key),
    set: async (key: string, value) => {
      map.set(key, value)
    },
    remove: async (key: string) => {
      map.delete(key)
    },
  }
}

function recorder(options: { readonly failOn?: (mode: string) => boolean; readonly delayMs?: number } = {}) {
  const applied: string[] = []
  const disposed: string[] = []
  const active = new Set<string>()
  const apply = async (mode: string): Promise<(() => Promise<void>) | void> => {
    if (options.delayMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.delayMs))
    if (options.failOn?.(mode) === true) throw new Error(`cannot activate ${mode}`)
    applied.push(mode)
    active.add(mode)
    let cleaned = false
    return async () => {
      if (cleaned) return
      cleaned = true
      active.delete(mode)
      disposed.push(mode)
    }
  }
  return { apply, applied, disposed, active }
}

function controllerWith(
  store: ModeStorage,
  rec: ReturnType<typeof recorder>,
  options: {
    readonly configuredMode?: "light" | "team" | "full"
    readonly initialMode?: "light" | "team" | "full"
    readonly initialSource?: "config" | "stored"
    readonly timeoutMs?: number
    readonly layerTimeoutMs?: number
    readonly directory?: string
  } = {},
) {
  const warnings: string[] = []
  const events: { mode: string; source: string; configuredMode: string }[] = []
  const configuredMode = options.configuredMode ?? "light"
  const controller = createModeController({
    directory: options.directory ?? path.join(ROOT, "test-workdir"),
    storage: store,
    configuredMode,
    initialMode: options.initialMode ?? configuredMode,
    initialSource: options.initialSource ?? "config",
    apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
    warn: (message) => warnings.push(message),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.layerTimeoutMs === undefined ? {} : { layerTimeoutMs: options.layerTimeoutMs }),
  })
  controller.setOnChange((state) => {
    events.push({ mode: state.mode, source: state.source, configuredMode: state.configuredMode })
  })
  return { controller, warnings, events }
}

describe("plugin mode helpers", () => {
  test("parsePluginMode is strict; readModeOptions trims, lowercases and warns with the old message", () => {
    expect(parsePluginMode("  TeAm ")).toBe("team")
    expect(parsePluginMode("light")).toBe("light")
    expect(parsePluginMode("full")).toBe("full")
    for (const value of [undefined, null, 42, "", "turbo", " team extra "]) {
      expect(parsePluginMode(value)).toBeUndefined()
    }
    expect(DEFAULT_PLUGIN_MODE).toBe("light")
    expect(readModeOptions(undefined)).toBe("light")
    expect(readModeOptions({ mode: " FuLl " })).toBe("full")

    const warnings: string[] = []
    expect(readModeOptions({ mode: "turbo" }, (message) => warnings.push(message))).toBe("light")
    expect(warnings).toEqual(['options.mode: expected "full"|"team"|"light", got "turbo", using "light"'])

    const original = console.warn
    const captured: string[] = []
    console.warn = (...args: unknown[]) => captured.push(args.map(String).join(" "))
    try {
      expect(readModeOptions({ mode: { weird: true } })).toBe("light")
    } finally {
      console.warn = original
    }
    expect(captured[0]).toContain("[orchestrator.uni] options.mode: expected")
    expect(captured[0]).toContain(safeJson({ weird: true }))
  })

  test("mode storage keys are per location, path-safe and case-normalized on Windows", () => {
    const left = path.join(ROOT, "work", "a")
    const right = path.join(ROOT, "work", "b")
    const keyLeft = modeStorageKey(left)
    expect(keyLeft.startsWith(MODE_STORAGE_KEY_PREFIX)).toBe(true)
    expect(keyLeft).not.toBe(modeStorageKey(right))
    expect(keyLeft).toBe(modeStorageKey(path.join(left, ".")))
    if (process.platform === "win32") {
      expect(modeStorageKey(left.toUpperCase())).toBe(modeStorageKey(left.toLowerCase()))
    }
    expect(normalizeModeDirectory(left)).toContain(path.basename(left))
    const segment = keyLeft.slice(MODE_STORAGE_KEY_PREFIX.length)
    expect(segment).not.toContain("/")
    expect(segment).not.toContain(":")
    expect(segment).not.toContain("\\")
  })

  test("stored records are validated strictly", () => {
    expect(storedModeRecord("team")).toEqual({ version: 1, mode: "team" })
    expect(parseStoredModeRecord({ version: 1, mode: "team" })).toBe("team")
    expect(parseStoredModeRecord({ version: 1, mode: " TEAM " })).toBe("team")
    for (const raw of [
      undefined,
      null,
      "team",
      { mode: "team" },
      { version: 2, mode: "team" },
      { version: 1, mode: "turbo" },
      { version: 1 },
    ]) {
      expect(parseStoredModeRecord(raw)).toBeUndefined()
    }
  })

  test("readStoredPluginMode reads, warns on corrupt/storage failures and never hangs setup", async () => {
    const store = memoryStorage()
    const directory = path.join(ROOT, "work", "read")
    expect(await readStoredPluginMode(undefined, directory)).toBeUndefined()
    expect(await readStoredPluginMode(store, directory)).toBeUndefined()

    await store.set?.(modeStorageKey(directory), storedModeRecord("full"))
    expect(await readStoredPluginMode(store, directory)).toBe("full")

    const warnings: string[] = []
    await (store.set as (key: string, value: unknown) => Promise<void>)(modeStorageKey(directory), {
      version: 9,
      mode: "full",
    })
    expect(await readStoredPluginMode(store, directory, (message) => warnings.push(message))).toBeUndefined()
    expect(warnings.some((line) => line.includes("stored value") && line.includes("invalid"))).toBe(true)

    const failing: ModeStorage = {
      get: async () => {
        throw new Error("storage offline")
      },
    }
    warnings.length = 0
    expect(await readStoredPluginMode(failing, directory, (message) => warnings.push(message))).toBeUndefined()
    expect(
      warnings.some((line) => line.includes("cannot read the stored mode") && line.includes("storage offline")),
    ).toBe(true)

    const hanging: ModeStorage = { get: () => new Promise<never>(() => {}) }
    warnings.length = 0
    const started = Date.now()
    expect(await readStoredPluginMode(hanging, directory, (message) => warnings.push(message), 30)).toBeUndefined()
    expect(Date.now() - started).toBeLessThan(1000)
    expect(warnings.some((line) => line.includes("cannot read the stored mode"))).toBe(true)
  })
})

describe("mode controller", () => {
  test("start applies the initial layer once; dispose is idempotent and blocks later switches", async () => {
    const store = memoryStorage()
    const rec = recorder()
    const { controller } = controllerWith(store, rec, { configuredMode: "light" })
    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    await controller.start()
    await controller.start()
    expect(rec.applied).toEqual(["light"])
    expect([...rec.active]).toEqual(["light"])
    await controller.dispose()
    await controller.dispose()
    expect(rec.disposed).toEqual(["light"])
    expect(rec.active.size).toBe(0)
    await expect(controller.setMode("team")).rejects.toThrow("disposed")
  })

  test("start propagates an activation failure and leaves no layer behind", async () => {
    const store = memoryStorage()
    const rec = recorder({ failOn: (mode) => mode === "full" })
    const { controller } = controllerWith(store, rec, {
      configuredMode: "light",
      initialMode: "full",
      initialSource: "stored",
    })
    await expect(controller.start()).rejects.toThrow("cannot activate full")
    expect(rec.active.size).toBe(0)
    await controller.dispose()
    expect(rec.disposed).toEqual([])
  })

  test("setMode persists, replaces the layer, emits changed only on real changes; resetMode clears the key", async () => {
    const store = memoryStorage()
    const rec = recorder()
    const directory = path.join(ROOT, "work", "set")
    const { controller, events } = controllerWith(store, rec, { directory })
    await controller.start()

    expect(await controller.setMode("team")).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
    expect(store.map.get(modeStorageKey(directory))).toEqual({ version: 1, mode: "team" })
    expect(rec.applied).toEqual(["light", "team"])
    expect(rec.disposed).toEqual(["light"])
    expect(events).toEqual([{ mode: "team", source: "stored", configuredMode: "light" }])

    expect(await controller.setMode("team")).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
    expect(rec.applied).toEqual(["light", "team"])
    expect(events).toHaveLength(1)

    expect(await controller.setMode("full")).toEqual({ mode: "full", source: "stored", configuredMode: "light" })
    expect(rec.applied).toEqual(["light", "team", "full"])
    expect(events).toHaveLength(2)

    expect(await controller.resetMode()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    expect(store.map.has(modeStorageKey(directory))).toBe(false)
    expect(rec.applied).toEqual(["light", "team", "full", "light"])
    expect(rec.active).toEqual(new Set(["light"]))
    expect(events.at(-1)).toEqual({ mode: "light", source: "config", configuredMode: "light" })

    // Resetting again is a no-op and does not emit.
    expect(await controller.resetMode()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    expect(events).toHaveLength(3)
    await controller.dispose()
  })

  test("setMode stores an explicit choice without a layer swap when it equals the current mode", async () => {
    const store = memoryStorage()
    const rec = recorder()
    const directory = path.join(ROOT, "work", "same")
    const { controller, events } = controllerWith(store, rec, { directory })
    await controller.start()
    expect(await controller.setMode("light")).toEqual({ mode: "light", source: "stored", configuredMode: "light" })
    expect(rec.applied).toEqual(["light"])
    expect(store.map.get(modeStorageKey(directory))).toEqual({ version: 1, mode: "light" })
    expect(events).toEqual([{ mode: "light", source: "stored", configuredMode: "light" }])
    await controller.dispose()
  })

  test("a failing storage write fails the switch without touching the layer", async () => {
    const rec = recorder()
    const controller = createModeController({
      directory: path.join(ROOT, "work", "write-fail"),
      storage: {
        set: async () => {
          throw new Error("storage offline")
        },
        remove: async () => {},
        get: async () => undefined,
      },
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
    })
    await controller.start()
    await expect(controller.setMode("team")).rejects.toThrow("storage offline")
    expect(rec.applied).toEqual(["light"])
    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    await controller.dispose()
  })

  test("missing storage makes explicit switches fail closed but leaves reset/status usable", async () => {
    const rec = recorder()
    const controller = createModeController({
      directory: path.join(ROOT, "work", "no-storage"),
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
    })
    await controller.start()
    await expect(controller.setMode("team")).rejects.toThrow(
      "plugin storage is unavailable; the mode cannot be persisted",
    )
    expect(rec.applied).toEqual(["light"])
    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    expect(await controller.resetMode()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    await controller.dispose()
  })

  test("a failing apply rolls back both the layer and the stored choice", async () => {
    const store = memoryStorage()
    const rec = recorder({ failOn: (mode) => mode === "full" })
    const directory = path.join(ROOT, "work", "rollback")
    const { controller, events } = controllerWith(store, rec, { directory })
    await controller.start()
    await controller.setMode("team")
    events.length = 0
    rec.applied.length = 0
    rec.disposed.length = 0

    await expect(controller.setMode("full")).rejects.toThrow("cannot activate full")
    // The failed full never became active; the previous team layer is active again.
    expect(controller.state()).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
    expect(store.map.get(modeStorageKey(directory))).toEqual({ version: 1, mode: "team" })
    expect(rec.active).toEqual(new Set(["team"]))
    expect(rec.applied).toEqual(["team"])
    expect(events).toEqual([])
    await controller.dispose()
  })

  test("a failing apply with no previous override removes the written override", async () => {
    const store = memoryStorage()
    const rec = recorder({ failOn: (mode) => mode === "full" })
    const directory = path.join(ROOT, "work", "rollback-remove")
    const key = modeStorageKey(directory)
    const { controller, events } = controllerWith(store, rec, { directory })
    await controller.start()
    await expect(controller.setMode("full")).rejects.toThrow("cannot activate full")
    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    expect(store.map.has(key)).toBe(false)
    expect(rec.active).toEqual(new Set(["light"]))
    expect(events).toEqual([])
    await controller.dispose()
  })

  test("a failing reset restores the stored choice and the previous layer", async () => {
    const store = memoryStorage()
    const directory = path.join(ROOT, "work", "reset-fail")
    await store.set?.(modeStorageKey(directory), storedModeRecord("full"))
    const rec = recorder({ failOn: (mode) => mode === "light" })
    const { controller, events } = controllerWith(store, rec, {
      directory,
      configuredMode: "light",
      initialMode: "full",
      initialSource: "stored",
    })
    await controller.start()
    await expect(controller.resetMode()).rejects.toThrow("cannot activate light")
    expect(controller.state()).toEqual({ mode: "full", source: "stored", configuredMode: "light" })
    expect(store.map.get(modeStorageKey(directory))).toEqual({ version: 1, mode: "full" })
    expect(rec.active).toEqual(new Set(["full"]))
    expect(events).toEqual([])
    await controller.dispose()
  })

  test("concurrent switches are serialized and emitted in order", async () => {
    const store = memoryStorage()
    const rec = recorder({ delayMs: 5 })
    const directory = path.join(ROOT, "work", "concurrent")
    const { controller, events } = controllerWith(store, rec, { directory })
    await controller.start()
    const first = controller.setMode("team")
    const second = controller.setMode("full")
    const third = controller.resetMode()
    expect(await Promise.all([first, second, third])).toEqual([
      { mode: "team", source: "stored", configuredMode: "light" },
      { mode: "full", source: "stored", configuredMode: "light" },
      { mode: "light", source: "config", configuredMode: "light" },
    ])
    expect(rec.applied).toEqual(["light", "team", "full", "light"])
    expect(rec.disposed).toEqual(["light", "team", "full"])
    expect(rec.active).toEqual(new Set(["light"]))
    expect(events.map((event) => `${event.mode}:${event.source}`)).toEqual([
      "team:stored",
      "full:stored",
      "light:config",
    ])
    expect(store.map.has(modeStorageKey(directory))).toBe(false)
    await controller.dispose()
  })

  test("invalid mode values reject without storage writes; a throwing listener is reported but does not fail the switch", async () => {
    const store = memoryStorage()
    const rec = recorder()
    const warnings: string[] = []
    const directory = path.join(ROOT, "work", "listener")
    const controller = createModeController({
      directory,
      storage: store,
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
      warn: (message) => warnings.push(message),
    })
    controller.setOnChange(() => {
      throw new Error("listener broke")
    })
    await controller.start()
    await expect(controller.setMode("turbo")).rejects.toThrow('unknown plugin mode: "turbo"')
    expect(store.map.has(modeStorageKey(directory))).toBe(false)
    expect(await controller.setMode("team")).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
    expect(warnings.some((line) => line.includes("change listener failed") && line.includes("listener broke"))).toBe(
      true,
    )
    await controller.dispose()
  })

  test("a hung storage write is bounded by timeoutMs", async () => {
    const rec = recorder()
    const controller = createModeController({
      directory: path.join(ROOT, "work", "hang-write"),
      storage: {
        get: async () => undefined,
        set: () => new Promise<never>(() => {}),
        remove: async () => {},
      },
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
      timeoutMs: 30,
    })
    await controller.start()
    const started = Date.now()
    await expect(controller.setMode("team")).rejects.toThrow("timed out")
    expect(Date.now() - started).toBeLessThan(1000)
    expect(controller.state().mode).toBe("light")
    await controller.dispose()
  })

  test("a timed-out storage set that settles late restores the previous persisted choice", async () => {
    const map = new Map<string, unknown>()
    const directory = path.join(ROOT, "work", "late-set")
    const key = modeStorageKey(directory)
    let settle: (() => void) | undefined
    const storage: ModeStorage = {
      get: async (storageKey) => map.get(storageKey),
      set: (storageKey, value) =>
        new Promise<void>((resolve) => {
          settle = () => {
            map.set(storageKey, value)
            resolve()
          }
        }),
      remove: async (storageKey) => {
        map.delete(storageKey)
      },
    }
    const rec = recorder()
    const controller = createModeController({
      directory,
      storage,
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
      timeoutMs: 20,
    })
    await controller.start()
    await expect(controller.setMode("team")).rejects.toThrow("timed out")
    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    expect(map.has(key)).toBe(false)
    settle?.()
    await sleep(20)
    expect(map.has(key)).toBe(false)
    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    await controller.dispose()
  })

  test("a timed-out storage remove that settles late restores the previous persisted choice", async () => {
    const store = memoryStorage()
    const directory = path.join(ROOT, "work", "late-remove")
    const key = modeStorageKey(directory)
    await store.set?.(key, storedModeRecord("team"))
    let settle: (() => void) | undefined
    const delayedRemove: ModeStorage = {
      get: store.get,
      set: store.set,
      remove: (storageKey) =>
        new Promise<void>((resolve) => {
          settle = () => {
            store.map.delete(storageKey)
            resolve()
          }
        }),
    }
    const rec = recorder()
    const controller = createModeController({
      directory,
      storage: delayedRemove,
      configuredMode: "light",
      initialMode: "team",
      initialSource: "stored",
      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
      timeoutMs: 20,
    })
    await controller.start()
    await expect(controller.resetMode()).rejects.toThrow("timed out")
    expect(controller.state()).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
    expect(store.map.get(key)).toEqual({ version: 1, mode: "team" })
    settle?.()
    await sleep(20)
    expect(store.map.get(key)).toEqual({ version: 1, mode: "team" })
    expect(controller.state()).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
    await controller.dispose()
  })

  test("a late write from a timed-out switch cannot overwrite a later successful choice", async () => {
    const map = new Map<string, unknown>()
    const directory = path.join(ROOT, "work", "late-then-next")
    const key = modeStorageKey(directory)
    let settleFirst: (() => void) | undefined
    let first = true
    const storage: ModeStorage = {
      get: async (storageKey) => map.get(storageKey),
      set: (storageKey, value) => {
        if (first) {
          first = false
          return new Promise<void>((resolve) => {
            settleFirst = () => {
              map.set(storageKey, value)
              resolve()
            }
          })
        }
        map.set(storageKey, value)
        return Promise.resolve()
      },
      remove: async (storageKey) => {
        map.delete(storageKey)
      },
    }
    const rec = recorder()
    const controller = createModeController({
      directory,
      storage,
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
      timeoutMs: 20,
    })
    await controller.start()
    await expect(controller.setMode("team")).rejects.toThrow("timed out")
    expect(await controller.setMode("full")).toEqual({ mode: "full", source: "stored", configuredMode: "light" })
    expect(map.get(key)).toEqual({ version: 1, mode: "full" })
    settleFirst?.()
    await sleep(20)
    expect(map.get(key)).toEqual({ version: 1, mode: "full" })
    expect(controller.state().mode).toBe("full")
    await controller.dispose()
  })

  test("a persistently slow storage reconciles at most once and stops writing storage after dispose", async () => {
    const directory = path.join(ROOT, "work", "slow-storage")
    const key = modeStorageKey(directory)
    const map = new Map<string, unknown>()
    let operations = 0
    const delayed = <T>(run: () => T): Promise<T> =>
      new Promise<T>((resolve) => {
        operations += 1
        const delay = operations <= 8 ? 30 : 0
        setTimeout(() => resolve(run()), delay)
      })
    const calls = { get: 0, set: 0, remove: 0 }
    const storage: ModeStorage = {
      get: (storageKey) => {
        calls.get += 1
        return delayed(() => map.get(storageKey))
      },
      set: (storageKey, value) => {
        calls.set += 1
        return delayed<void>(() => {
          map.set(storageKey, value)
        })
      },
      remove: (storageKey) => {
        calls.remove += 1
        return delayed<void>(() => {
          map.delete(storageKey)
        })
      },
    }
    const rec = recorder()
    const { controller, warnings } = controllerWith(storage, rec, {
      directory,
      timeoutMs: 20,
      layerTimeoutMs: 100,
    })
    await controller.start()
    try {
      await expect(controller.setMode("team")).rejects.toThrow("timed out")
      await sleep(160)
      expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
      expect(rec.applied).toEqual(["light"])
      expect(calls.set).toBe(1)
      expect(calls.remove).toBeLessThanOrEqual(1)
      expect(calls.get).toBe(0)
      expect(warnings.filter((line) => line.includes("cannot restore the stored mode")).length).toBeLessThanOrEqual(2)
      const beforeDispose = { ...calls }
      await controller.dispose()
      await sleep(80)
      expect(calls).toEqual(beforeDispose)
      expect(map.has(key)).toBe(false)
    } finally {
      await controller.dispose()
    }
  })

  test("a late storage settle after dispose does not schedule a reconcile write", async () => {
    const directory = path.join(ROOT, "work", "late-after-dispose")
    const key = modeStorageKey(directory)
    const map = new Map<string, unknown>()
    let settle: (() => void) | undefined
    let removals = 0
    const storage: ModeStorage = {
      get: async (storageKey) => map.get(storageKey),
      set: (storageKey, value) =>
        new Promise<void>((resolve) => {
          settle = () => {
            map.set(storageKey, value)
            resolve()
          }
        }),
      remove: async (storageKey) => {
        removals += 1
        map.delete(storageKey)
      },
    }
    const rec = recorder()
    const controller = createModeController({
      directory,
      storage,
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
      timeoutMs: 20,
    })
    await controller.start()
    await expect(controller.setMode("team")).rejects.toThrow("timed out")
    await controller.dispose()
    settle?.()
    await sleep(30)
    expect(removals).toBe(0)
    expect(map.get(key)).toEqual({ version: 1, mode: "team" })
    await controller.dispose()
    expect(removals).toBe(0)
  })

  test("setMode fails closed on partial storage without remove before any write, layer or state change", async () => {
    const directory = path.join(ROOT, "work", "partial-set")
    const key = modeStorageKey(directory)
    const map = new Map<string, unknown>()
    let setCalls = 0
    const rec = recorder()
    const { controller, events } = controllerWith(
      {
        get: async (storageKey) => map.get(storageKey),
        set: async (storageKey, value) => {
          setCalls += 1
          map.set(storageKey, value)
        },
      },
      rec,
      { directory },
    )
    await controller.start()
    await expect(controller.setMode("team")).rejects.toThrow(
      "plugin storage is unavailable; the mode cannot be persisted",
    )
    expect(setCalls).toBe(0)
    expect(map.has(key)).toBe(false)
    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
    expect(rec.applied).toEqual(["light"])
    expect(rec.disposed).toEqual([])
    expect(rec.active).toEqual(new Set(["light"]))
    expect(events).toEqual([])
    await controller.dispose()
  })

  test("resetMode fails closed on partial storage without remove and keeps the stored override", async () => {
    const directory = path.join(ROOT, "work", "partial-reset")
    const key = modeStorageKey(directory)
    const map = new Map<string, unknown>()
    map.set(key, storedModeRecord("team"))
    const rec = recorder()
    const { controller, events } = controllerWith(
      {
        get: async (storageKey) => map.get(storageKey),
        set: async (storageKey, value) => {
          map.set(storageKey, value)
        },
      },
      rec,
      { directory, configuredMode: "light", initialMode: "team", initialSource: "stored" },
    )
    await controller.start()
    expect(map.get(key)).toEqual({ version: 1, mode: "team" })
    events.length = 0
    const applied = [...rec.applied]
    const disposed = [...rec.disposed]
    await expect(controller.resetMode()).rejects.toThrow("cannot be reset")
    expect(controller.state()).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
    expect(map.get(key)).toEqual({ version: 1, mode: "team" })
    expect(rec.applied).toEqual(applied)
    expect(rec.disposed).toEqual(disposed)
    expect(rec.active).toEqual(new Set(["team"]))
    expect(events).toEqual([])
    await controller.dispose()
  })

  test("a never-resolving change listener is bounded and does not block setMode/resetMode/dispose", async () => {
    const store = memoryStorage()
    const rec = recorder()
    const directory = path.join(ROOT, "work", "hung-listener")
    const { controller, warnings } = controllerWith(store, rec, {
      directory,
      timeoutMs: 20,
      layerTimeoutMs: 100,
    })
    controller.setOnChange(() => new Promise<never>(() => {}))
    await controller.start()
    const started = Date.now()
    expect((await controller.setMode("team")).mode).toBe("team")
    expect((await controller.resetMode()).mode).toBe("light")
    await controller.dispose()
    expect(Date.now() - started).toBeLessThan(1000)
    expect(warnings.filter((line) => line.includes("change listener timed out"))).toHaveLength(2)
    expect(rec.disposed).toContain("team")
  })

  test("a hung layer apply is bounded, rolls back, and runs its late cleanup when it settles", async () => {
    const store = memoryStorage()
    const directory = path.join(ROOT, "work", "hung-apply")
    const applied: string[] = []
    const events: string[] = []
    const warnings: string[] = []
    let releaseApply: ((cleanup: () => Promise<void>) => void) | undefined
    const apply = async (mode: string): Promise<(() => Promise<void>) | void> => {
      applied.push(mode)
      if (mode === "team") {
        return await new Promise<() => Promise<void>>((resolve) => {
          releaseApply = resolve
        })
      }
      return async () => {
        events.push(`cleanup:${mode}`)
      }
    }
    const controller = createModeController({
      directory,
      storage: store,
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
      warn: (message) => warnings.push(message),
      timeoutMs: 50,
      layerTimeoutMs: 30,
    })
    await controller.start()
    const started = Date.now()
    await expect(controller.setMode("team")).rejects.toThrow("timed out")
    expect(Date.now() - started).toBeLessThan(1000)
    expect(controller.state().mode).toBe("light")
    expect(applied).toEqual(["light", "team", "light"])
    expect(warnings.some((line) => line.includes("layer apply timed out"))).toBe(true)
    releaseApply?.(async () => {
      events.push("late-cleanup")
      throw new Error("late cleanup broke")
    })
    await sleep(30)
    expect(events).toContain("late-cleanup")
    expect(
      warnings.some((line) => line.includes("late layer cleanup failed") && line.includes("late cleanup broke")),
    ).toBe(true)
    await controller.dispose()
  })

  test("hung layer cleanups are bounded during a switch and dispose", async () => {
    const store = memoryStorage()
    const directory = path.join(ROOT, "work", "hung-cleanup")
    const applied: string[] = []
    const warnings: string[] = []
    const apply = async (mode: string): Promise<() => Promise<void>> => {
      applied.push(mode)
      return () => new Promise<never>(() => {})
    }
    const controller = createModeController({
      directory,
      storage: store,
      configuredMode: "light",
      initialMode: "light",
      initialSource: "config",
      apply: apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
      warn: (message) => warnings.push(message),
      timeoutMs: 50,
      layerTimeoutMs: 25,
    })
    await controller.start()
    const started = Date.now()
    expect((await controller.setMode("team")).mode).toBe("team")
    expect(Date.now() - started).toBeLessThan(1000)
    await controller.dispose()
    expect(Date.now() - started).toBeLessThan(2000)
    expect(applied).toEqual(["light", "team"])
    expect(warnings.some((line) => line.includes("previous layer cleanup timed out"))).toBe(true)
    expect(warnings.some((line) => line.includes("layer cleanup timed out"))).toBe(true)
  })
})

function modeRpcStub(): ModeController {
  const state = { mode: "light", source: "config", configuredMode: "light" } as const
  return {
    state: () => state,
    start: async () => {},
    setMode: async (mode) => ({ mode: mode as "light" | "team" | "full", source: "stored", configuredMode: "light" }),
    resetMode: async () => ({ mode: "light", source: "config", configuredMode: "light" }),
    setOnChange: () => {},
    dispose: async () => {},
  }
}

describe("mode RPC", () => {
  test("the contract exposes getMode/getTeam/setMode/resetMode and the changed/teamChanged events", () => {
    expect(PluginModeRpc.id).toBe(MODE_RPC_ID)
    expect(MODE_RPC_ID).toBe("orchestrator.uni")
    expect(Object.keys(PluginModeRpc.methods).sort()).toEqual(["getMode", "getTeam", "resetMode", "setMode"])
    expect(Object.keys(PluginModeRpc.events).sort()).toEqual(["changed", "teamChanged"])
    expect(PluginModeRpc.methods.setMode.input).toMatchObject({
      type: "object",
      properties: { mode: { enum: ["light", "team", "full"] } },
      required: ["mode"],
      additionalProperties: false,
    })
    expect(PluginModeRpc.methods.getTeam.input).toMatchObject({
      type: "object",
      properties: { sessionID: { type: "string", minLength: 1, maxLength: 512 } },
      required: ["sessionID"],
      additionalProperties: false,
    })
    expect(PluginModeRpc.methods.getTeam.output).toBe(TEAM_BOARD_JSON_SCHEMA)
    expect(PluginModeRpc.methods.getTeam.errors.team_error).toMatchObject({
      type: "object",
      properties: { message: { type: "string" } },
      required: ["message"],
      additionalProperties: false,
    })
    expect(PluginModeRpc.events.changed.schema).toMatchObject({
      type: "object",
      required: ["mode", "source", "configuredMode"],
    })
    expect(PluginModeRpc.events.teamChanged.schema).toMatchObject({
      type: "object",
      properties: { sessionID: { type: "string" } },
      required: ["sessionID"],
      additionalProperties: false,
    })
  })

  test("registerModeRpc registers handlers, forwards events and disposes; missing/broken RPC is fail-open", async () => {
    const calls: string[] = []
    const state = { mode: "light", source: "config", configuredMode: "light" } as const
    const stub: ModeController = {
      state: () => state,
      start: async () => {},
      setMode: async (mode) => {
        calls.push(`set:${mode}`)
        return { mode: mode as "light" | "team" | "full", source: "stored", configuredMode: "light" }
      },
      resetMode: async () => {
        calls.push("reset")
        return { mode: "light", source: "config", configuredMode: "light" }
      },
      setOnChange: () => {},
      dispose: async () => {},
    }
    const registered: { id?: string; handlers?: Record<string, (...args: unknown[]) => Promise<unknown>> } = {}
    const emitted: unknown[] = []
    let disposals = 0
    const ctx = {
      rpc: {
        register: async (
          definition: { readonly id: string },
          handlers: Record<string, (...args: unknown[]) => Promise<unknown>>,
        ) => {
          registered.id = definition.id
          registered.handlers = handlers
          return {
            dispose: async () => {
              disposals += 1
            },
            events: {
              emit: async (name: string, data: unknown) => {
                emitted.push({ name, data })
              },
            },
          }
        },
      },
    } as unknown as Plugin.Context
    const handle = await registerModeRpc(ctx, stub)
    expect(handle).toBeDefined()
    expect(registered.id).toBe(MODE_RPC_ID)
    expect(Object.keys(registered.handlers ?? {}).sort()).toEqual(["getMode", "getTeam", "resetMode", "setMode"])
    const rpcContext = {
      signal: new AbortController().signal,
      error: (type: string, message: string, data?: unknown) => ({ type, message, data }),
    }
    expect(await registered.handlers?.getMode?.({}, rpcContext)).toEqual(state)
    expect(await registered.handlers?.setMode?.({ mode: "team" }, rpcContext)).toMatchObject({ mode: "team" })
    expect(await registered.handlers?.resetMode?.({}, rpcContext)).toEqual(state)
    expect(calls).toEqual(["set:team", "reset"])
    const invalid = await registered.handlers?.setMode?.({ mode: "turbo" }, rpcContext)
    expect(invalid).toMatchObject({ type: "mode_error", message: "mode must be one of light, team, full" })
    // No Team board provider: the read-only RPC still answers the empty unavailable board.
    expect(await registered.handlers?.getTeam?.({ sessionID: "ses_board" }, rpcContext)).toEqual(emptyTeamBoard())
    const invalidTeam = await registered.handlers?.getTeam?.({ sessionID: "  " }, rpcContext)
    expect(invalidTeam).toMatchObject({
      type: "team_error",
      message: "sessionID must be a non-empty string",
      data: { message: "sessionID must be a non-empty string" },
    })
    const tooLongTeam = await registered.handlers?.getTeam?.({ sessionID: "x".repeat(513) }, rpcContext)
    expect(tooLongTeam).toMatchObject({
      type: "team_error",
      message: "sessionID must be at most 512 characters",
      data: { message: "sessionID must be at most 512 characters" },
    })
    expect(await registered.handlers?.getTeam?.({ sessionID: "x".repeat(512) }, rpcContext)).toEqual(emptyTeamBoard())
    await handle?.emitChanged(state as never)
    await handle?.emitTeamChanged("ses_board")
    expect(emitted).toEqual([
      { name: "changed", data: state },
      { name: "teamChanged", data: { sessionID: "ses_board" } },
    ])
    await handle?.cleanup()
    expect(disposals).toBe(1)

    const teamBoard: TeamBoard = { ...emptyTeamBoard(), available: true, enabled: true, root: "ses_root" }
    const providerSignal = new AbortController().signal
    const providerCalls: Array<{ sessionID: string; signal: AbortSignal | undefined }> = []
    const depsHandle = await registerModeRpc(ctx, stub, undefined, {
      getTeamBoard: async (sessionID, signal) => {
        providerCalls.push({ sessionID, signal })
        return teamBoard
      },
    })
    const teamContext = {
      signal: providerSignal,
      error: (type: string, message: string, data?: unknown) => ({ type, message, data }),
    }
    expect(await registered.handlers?.getTeam?.({ sessionID: "ses_root" }, teamContext)).toEqual(teamBoard)
    expect(providerCalls).toEqual([{ sessionID: "ses_root", signal: providerSignal }])
    await depsHandle?.cleanup()

    const failingDepsHandle = await registerModeRpc(ctx, stub, undefined, {
      getTeamBoard: async () => {
        throw new Error("storage offline")
      },
    })
    expect(await registered.handlers?.getTeam?.({ sessionID: "ses_root" }, rpcContext)).toMatchObject({
      type: "team_error",
      message: "storage offline",
      data: { message: "storage offline" },
    })
    await failingDepsHandle?.cleanup()

    const failingStub: ModeController = {
      ...stub,
      setMode: async () => {
        throw new Error("storage offline")
      },
      resetMode: async () => {
        throw new Error("storage offline")
      },
    }
    const handle2 = await registerModeRpc(ctx, failingStub)
    const setFail = await registered.handlers?.setMode?.({ mode: "team" }, rpcContext)
    expect(setFail).toMatchObject({
      type: "mode_error",
      message: "storage offline",
      data: { message: "storage offline" },
    })
    const resetFail = await registered.handlers?.resetMode?.({}, rpcContext)
    expect(resetFail).toMatchObject({ type: "mode_error", message: "storage offline" })
    await handle2?.cleanup()

    const warnings: string[] = []
    expect(await registerModeRpc({} as Plugin.Context, stub, (message) => warnings.push(message))).toBeUndefined()
    expect(warnings[0]).toContain("no RPC API")

    const brokenCtx = {
      rpc: {
        register: async () => {
          throw new Error("duplicate id")
        },
      },
    } as unknown as Plugin.Context
    warnings.length = 0
    expect(await registerModeRpc(brokenCtx, stub, (message) => warnings.push(message))).toBeUndefined()
    expect(warnings[0]).toContain("mode RPC registration failed")
  })

  test("a hung mode RPC registration is bounded, warns and stays fail-open", async () => {
    const warnings: string[] = []
    const ctx = {
      rpc: {
        register: () => new Promise<never>(() => {}),
      },
    } as unknown as Plugin.Context
    const outcome = await Promise.race([
      registerModeRpc(ctx, modeRpcStub(), (message) => warnings.push(message), {}, 25).then((handle) =>
        handle === undefined ? "undefined" : "handle",
      ),
      sleep(1000).then(() => "timeout"),
    ])
    expect(outcome).toBe("undefined")
    expect(warnings.some((line) => line.includes("mode RPC registration timed out"))).toBe(true)
  })

  test("a hung mode RPC cleanup is bounded and warns instead of hanging unload", async () => {
    const warnings: string[] = []
    let disposals = 0
    const ctx = {
      rpc: {
        register: async () => ({
          dispose: async () => {
            disposals += 1
            await new Promise<never>(() => {})
          },
          events: { emit: async () => {} },
        }),
      },
    } as unknown as Plugin.Context
    const handle = await registerModeRpc(ctx, modeRpcStub(), (message) => warnings.push(message), {}, 25)
    expect(handle).toBeDefined()
    const outcome = await Promise.race([
      handle?.cleanup().then(() => "done" as const),
      sleep(1000).then(() => "timeout" as const),
    ])
    expect(outcome).toBe("done")
    expect(disposals).toBe(1)
    expect(warnings.some((line) => line.includes("mode RPC cleanup timed out"))).toBe(true)
  })
})

function teamServiceStub(overrides: Partial<TeamService> = {}): TeamService {
  const notStubbed = async (): Promise<never> => {
    throw new Error("not stubbed")
  }
  return {
    available: true,
    config: {} as TeamService["config"],
    mode: notStubbed as TeamService["mode"],
    createTask: notStubbed as TeamService["createTask"],
    getTask: notStubbed as TeamService["getTask"],
    listTasks: notStubbed as TeamService["listTasks"],
    updateTask: notStubbed as TeamService["updateTask"],
    sendMessage: notStubbed as TeamService["sendMessage"],
    listAgents: notStubbed as TeamService["listAgents"],
    waitAgent: notStubbed as TeamService["waitAgent"],
    interruptAgent: notStubbed as TeamService["interruptAgent"],
    teamStats: notStubbed as TeamService["teamStats"],
    boardSnapshot: notStubbed as TeamService["boardSnapshot"],
    handleEvent: async () => {},
    cleanup: async () => {},
    ...overrides,
  }
}

const taskView: TeamTaskView = {
  id: "task-1",
  revision: 3,
  subject: "Audit parser",
  description: "Reproduce and fix",
  status: "in_progress",
  owner: "lead",
  ownerId: "ses_root",
  ownerName: "lead",
  blockedBy: ["task-0"],
  writeScopes: ["lib/team"],
  evidenceRequired: true,
  evidence: ["test:team"],
  leaseUntil: 123456,
  generation: 2,
  createdAt: 100,
  updatedAt: 200,
  ready: false,
  leaseExpired: false,
  writeScopeWarnings: [],
}

function boardSnapshot(overrides: Partial<TeamBoardSnapshot> = {}): TeamBoardSnapshot {
  return {
    root: "ses_root",
    enabled: false,
    tasks: [],
    total: 0,
    counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
    telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: null },
    members: [],
    ...overrides,
  }
}

describe("Team board projection", () => {
  test("emptyTeamBoard is the unavailable zero board", () => {
    expect(emptyTeamBoard()).toEqual({
      available: false,
      enabled: false,
      root: "",
      tasks: [],
      total: 0,
      members: [],
      counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
      telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: 0 },
    })
  })

  test("TEAM_BOARD_JSON_SCHEMA pins the TeamBoard shape strictly", () => {
    expect(TEAM_BOARD_JSON_SCHEMA.type).toBe("object")
    expect(TEAM_BOARD_JSON_SCHEMA.additionalProperties).toBe(false)
    expect(TEAM_BOARD_JSON_SCHEMA.required).toEqual([
      "available",
      "enabled",
      "root",
      "tasks",
      "total",
      "members",
      "counts",
      "telemetry",
    ])
    expect(Object.keys(TEAM_BOARD_JSON_SCHEMA.properties).sort()).toEqual([...TEAM_BOARD_JSON_SCHEMA.required].sort())
    const taskSchema = TEAM_BOARD_JSON_SCHEMA.properties.tasks.items
    expect(taskSchema.additionalProperties).toBe(false)
    const taskFields = [
      "id",
      "subject",
      "description",
      "status",
      "owner",
      "revision",
      "blockedBy",
      "writeScopes",
      "ready",
      "leaseExpired",
      "leaseUntil",
      "evidenceRequired",
      "evidence",
      "updatedAt",
    ] as const
    expect([...taskSchema.required]).toEqual([...taskFields])
    expect(Object.keys(taskSchema.properties).sort()).toEqual([...taskFields].sort())
    expect(taskSchema.properties.status.enum).toEqual(["pending", "in_progress", "completed", "deleted"])
    expect(taskSchema.properties.revision.type).toBe("integer")
    expect(taskSchema.properties.leaseUntil.type).toBe("integer")
    const memberSchema = TEAM_BOARD_JSON_SCHEMA.properties.members.items
    expect(memberSchema.additionalProperties).toBe(false)
    expect(memberSchema.required).toEqual([
      "name",
      "sessionID",
      "role",
      "agent",
      "current",
      "active",
      "lastActiveAt",
      "title",
    ])
    expect(memberSchema.properties.role.enum).toEqual(["lead", "member"])
    expect(memberSchema.properties.active.type).toBe("boolean")
    expect(memberSchema.properties.lastActiveAt.type).toBe("integer")
    expect(memberSchema.properties.title.type).toBe("string")
    const countsSchema = TEAM_BOARD_JSON_SCHEMA.properties.counts
    expect(countsSchema.additionalProperties).toBe(false)
    expect(countsSchema.required).toEqual(["pending", "in_progress", "completed", "deleted"])
    const telemetrySchema = TEAM_BOARD_JSON_SCHEMA.properties.telemetry
    expect(telemetrySchema.additionalProperties).toBe(false)
    expect(telemetrySchema.required).toEqual([
      "claimCollisions",
      "staleLeaseReclaims",
      "wakes",
      "duplicateWakes",
      "duplicateWakeRate",
    ])
    expect(telemetrySchema.properties.duplicateWakeRate.type).toBe("number")
  })

  test("buildTeamBoard answers the empty board for light (missing service) and throws for an unavailable active service", async () => {
    expect(await buildTeamBoard(undefined, "ses_root")).toEqual(emptyTeamBoard())
    const calls: string[] = []
    const unavailable = teamServiceStub({
      available: false,
      boardSnapshot: async () => {
        calls.push("boardSnapshot")
        throw new Error("must not be called")
      },
    })
    await expect(buildTeamBoard(unavailable, "ses_root")).rejects.toThrow(
      "team service is unavailable: plugin storage is missing",
    )
    expect(calls).toEqual([])
  })

  test("buildTeamBoard rejects empty, whitespace, non-string and over-long sessionIDs but keeps 512 chars valid", async () => {
    const service = teamServiceStub({ boardSnapshot: async () => boardSnapshot() })
    await expect(buildTeamBoard(service, "")).rejects.toThrow("sessionID")
    await expect(buildTeamBoard(service, "   ")).rejects.toThrow("sessionID")
    await expect(buildTeamBoard(service, 42 as unknown as string)).rejects.toThrow("sessionID")
    await expect(buildTeamBoard(service, "x".repeat(513))).rejects.toThrow("at most 512")
    expect((await buildTeamBoard(service, "x".repeat(512))).available).toBe(true)
  })

  test("disabled Team mode maps one snapshot: empty tasks/total while counts, telemetry and members stay", async () => {
    const signal = new AbortController().signal
    const seen: string[] = []
    const service = teamServiceStub({
      boardSnapshot: async (sessionID, limit, passed) => {
        seen.push(`snapshot:${sessionID}:${limit}:${passed === signal}`)
        return boardSnapshot({
          root: "ses_root",
          enabled: false,
          counts: { pending: 2, in_progress: 1, completed: 3, deleted: 4 },
          telemetry: {
            claimCollisions: 1,
            staleLeaseReclaims: 2,
            wakes: 3,
            duplicateWakes: 1,
            duplicateWakeRate: 1 / 3,
          },
          members: [
            { name: "lead", sessionID: "ses_root", role: "lead", current: true, active: false, lastActiveAt: 100 },
            {
              name: "empiric",
              sessionID: "ses_child",
              role: "member",
              agent: "empiric",
              current: false,
              active: true,
              lastActiveAt: 200,
            },
          ],
        })
      },
    })
    const board = await buildTeamBoard(service, "ses_root", signal)
    expect(seen).toEqual(["snapshot:ses_root:100:true"])
    expect(board).toEqual({
      available: true,
      enabled: false,
      root: "ses_root",
      tasks: [],
      total: 0,
      members: [
        {
          name: "lead",
          sessionID: "ses_root",
          role: "lead",
          agent: "",
          current: true,
          active: false,
          lastActiveAt: 100,
          title: "",
        },
        {
          name: "empiric",
          sessionID: "ses_child",
          role: "member",
          agent: "empiric",
          current: false,
          active: true,
          lastActiveAt: 200,
          title: "",
        },
      ],
      counts: { pending: 2, in_progress: 1, completed: 3, deleted: 4 },
      telemetry: { claimCollisions: 1, staleLeaseReclaims: 2, wakes: 3, duplicateWakes: 1, duplicateWakeRate: 1 / 3 },
    })
  })

  test("buildTeamBoard fills missing counts and a null duplicateWakeRate with zeros", async () => {
    const service = teamServiceStub({
      boardSnapshot: async () =>
        boardSnapshot({
          counts: { pending: 5 },
          telemetry: {
            claimCollisions: 0,
            staleLeaseReclaims: 0,
            wakes: 0,
            duplicateWakes: 0,
            duplicateWakeRate: null,
          },
        }),
    })
    const board = await buildTeamBoard(service, "ses_root")
    expect(board.counts).toEqual({ pending: 5, in_progress: 0, completed: 0, deleted: 0 })
    expect(board.telemetry).toEqual({
      claimCollisions: 0,
      staleLeaseReclaims: 0,
      wakes: 0,
      duplicateWakes: 0,
      duplicateWakeRate: 0,
    })
  })

  test("enabled Team mode maps the snapshot tasks and members with the documented fallbacks", async () => {
    const signal = new AbortController().signal
    const calls: string[] = []
    const service = teamServiceStub({
      boardSnapshot: async (sessionID, limit, passed): Promise<TeamBoardSnapshot> => {
        calls.push(`boardSnapshot:${sessionID}:${limit}:${passed === signal}`)
        return boardSnapshot({
          root: "ses_root",
          enabled: true,
          tasks: [
            taskView,
            {
              ...taskView,
              id: "task-2",
              subject: "Second task",
              description: "Unassigned",
              status: "pending",
              owner: undefined,
              ownerId: undefined,
              ownerName: undefined,
              blockedBy: [],
              writeScopes: [],
              evidenceRequired: false,
              evidence: [],
              leaseUntil: undefined,
              revision: 1,
              updatedAt: 150,
              ready: true,
            },
          ],
          total: 7,
          counts: { pending: 1, in_progress: 1, completed: 0, deleted: 0 },
          telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 2, duplicateWakes: 1, duplicateWakeRate: 0.5 },
          members: [
            { name: "lead", sessionID: "ses_root", role: "lead", current: true, active: false, lastActiveAt: 100 },
            {
              name: "empiric",
              sessionID: "ses_child",
              role: "member",
              agent: "empiric",
              current: false,
              active: true,
              lastActiveAt: 200,
              title: "Fix child",
            },
          ],
        })
      },
    })
    const board = await buildTeamBoard(service, "ses_root", signal)
    expect(calls).toEqual(["boardSnapshot:ses_root:100:true"])
    expect(board.available).toBe(true)
    expect(board.enabled).toBe(true)
    expect(board.root).toBe("ses_root")
    expect(board.total).toBe(7)
    const expectedFirst: TeamBoardTask = {
      id: "task-1",
      subject: "Audit parser",
      description: "Reproduce and fix",
      status: "in_progress",
      owner: "lead",
      revision: 3,
      blockedBy: ["task-0"],
      writeScopes: ["lib/team"],
      ready: false,
      leaseExpired: false,
      leaseUntil: 123456,
      evidenceRequired: true,
      evidence: ["test:team"],
      updatedAt: 200,
    }
    expect(board.tasks[0]).toEqual(expectedFirst)
    expect(Object.keys(board.tasks[0] ?? {}).sort()).toEqual(Object.keys(expectedFirst).sort())
    expect(board.tasks[1]).toMatchObject({
      id: "task-2",
      status: "pending",
      owner: "",
      leaseUntil: 0,
      ready: true,
      evidence: [],
      blockedBy: [],
      writeScopes: [],
    })
    expect(board.members).toEqual([
      {
        name: "lead",
        sessionID: "ses_root",
        role: "lead",
        agent: "",
        current: true,
        active: false,
        lastActiveAt: 100,
        title: "",
      },
      {
        name: "empiric",
        sessionID: "ses_child",
        role: "member",
        agent: "empiric",
        current: false,
        active: true,
        lastActiveAt: 200,
        title: "Fix child",
      },
    ])
    expect(board.counts).toEqual({ pending: 1, in_progress: 1, completed: 0, deleted: 0 })
    expect(board.telemetry).toEqual({
      claimCollisions: 0,
      staleLeaseReclaims: 0,
      wakes: 2,
      duplicateWakes: 1,
      duplicateWakeRate: 0.5,
    })
    expect(Object.keys(board).sort()).toEqual([
      "available",
      "counts",
      "enabled",
      "members",
      "root",
      "tasks",
      "telemetry",
      "total",
    ])
  })
})

interface GuiNode {
  readonly kind: string
  readonly props?: Record<string, unknown>
  readonly text?: string
  readonly children?: readonly GuiNode[]
}

function loadGuiPlugin() {
  const source = readFileSync(path.join(ROOT, "gui", "init.js"), "utf8")
  const module = { exports: {} }
  let definition: ((ctx: unknown) => void) | undefined
  const fakeRequire = (specifier: string) => {
    if (specifier === "@opencode/plugin") {
      return {
        defineWindow: (callback: (ctx: unknown) => void) => {
          definition = callback
          return { id: "fake-window-plugin" }
        },
      }
    }
    if (specifier === "@opencode/ui") {
      return {
        text: (text: string, props?: Record<string, unknown>): GuiNode => ({ kind: "text", text, props }),
        segmented: (props: Record<string, unknown>): GuiNode => ({ kind: "segmented", props }),
        button: (props: Record<string, unknown>): GuiNode => ({ kind: "button", props }),
        pill: (props: Record<string, unknown>): GuiNode => ({ kind: "pill", props }),
        divider: (props: Record<string, unknown>): GuiNode => ({ kind: "divider", props }),
        spacer: (props?: Record<string, unknown>): GuiNode => ({ kind: "spacer", props }),
        row: (props: Record<string, unknown>, children: readonly GuiNode[]): GuiNode => ({
          kind: "row",
          props,
          children,
        }),
        col: (props: Record<string, unknown>, children: readonly GuiNode[]): GuiNode => ({
          kind: "col",
          props,
          children,
        }),
      }
    }
    throw new Error(`unexpected require ${specifier}`)
  }
  new Function("require", "module", "exports", source)(fakeRequire, module, module.exports)
  if (definition === undefined) throw new Error("gui/init.js did not call plugin.defineWindow")
  return definition
}

const GUI_RPC_TIMEOUT_MS = 10_000

async function withFastGuiRpcTimeout(run: () => Promise<void>): Promise<void> {
  const original = globalThis.setTimeout
  globalThis.setTimeout = ((handler: (...args: unknown[]) => void, timeout?: number, ...args: unknown[]) => {
    const delay = timeout === GUI_RPC_TIMEOUT_MS ? 20 : timeout
    return original(handler, delay, ...args)
  }) as typeof setTimeout
  try {
    await run()
  } finally {
    globalThis.setTimeout = original
  }
}

function guiMock(options: {
  readonly dictionary: Record<string, string>
  readonly directory: string
  readonly teamBoards?: Record<string, unknown>
  readonly teamEnvelope?: "direct" | "output" | "data" | "dataOutput"
}) {
  const calls: { id: string; method: string; input: unknown; options: unknown }[] = []
  const toasts: unknown[] = []
  const tabsCalls: { sessionId?: unknown }[] = []
  const popoverCloses: boolean[] = []
  const events: { prefix: string; callback: (event: unknown) => void }[] = []
  const routedCallbacks: ((session: { id: string; directory: string } | undefined) => void)[] = []
  const connectedCallbacks: ((connected: boolean) => void)[] = []
  const submittedCallbacks: (() => void)[] = []
  const signals: { version: number }[] = []
  const deferred: Record<string, { promise: Promise<void>; release: () => void }[]> = {}
  const deferNext = (method: string) => {
    let release: () => void = () => {}
    const promise = new Promise<void>((resolve) => {
      release = resolve
    })
    const gate = { promise, release }
    if (deferred[method] === undefined) deferred[method] = []
    deferred[method].push(gate)
    return gate
  }
  const view = {
    Memo: (_key: string, _version: string, build: () => GuiNode) => build(),
    Handler: (callback: (event: unknown) => void) => callback,
  }
  let pill:
    | {
        show: (props: { sessionId: string; directory: string }) => Record<string, unknown> | null
        renderMenu?: (menuView: typeof view, props: { sessionId: string; directory: string }) => GuiNode | null
      }
    | undefined
  let setting:
    | {
        title: string
        description: string
        render: (view: {
          Memo: (key: string, version: string, build: () => GuiNode) => GuiNode
          Handler: (cb: (ev: unknown) => void) => (ev: unknown) => void
        }) => GuiNode
      }
    | undefined
  let panel:
    | {
        id: string
        title: string
        description: string
        icon: string
        order: number
        width: number
        render: (
          view: {
            Memo: (key: string, version: string, build: () => GuiNode) => GuiNode
            Handler: (cb: (ev: unknown) => void) => (ev: unknown) => void
          },
          props: { readonly sessionId?: string; readonly directory?: string },
        ) => GuiNode
      }
    | undefined
  let settingRefreshes = 0
  const state: Record<string, { mode: string; source: string; configuredMode: string }> = {
    [options.directory]: { mode: "light", source: "config", configuredMode: "light" },
  }
  const teamState: Record<string, unknown> = { ...(options.teamBoards ?? {}) }
  let teamEnvelope = options.teamEnvelope ?? "direct"
  let modeEnvelope: "direct" | "deep" = "direct"
  let failNextGet = false
  let failNextSet = false
  let failNextTeam = false
  let failNextTeamEmpty = false
  const deepWrap = (value: unknown): unknown => {
    let wrapped: unknown = value
    for (let depth = 0; depth < 50; depth += 1) wrapped = { data: wrapped }
    return wrapped
  }

  const t = (key: string, params?: Record<string, unknown>): string => {
    const template = options.dictionary[key] ?? key
    return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))
  }
  const Server = {
    IsLive: () => true,
    RpcAsync: async (id: string, method: string, input: unknown, requestOptions: unknown) => {
      calls.push({ id, method, input, options: requestOptions })
      const gate = deferred[method]?.shift()
      if (gate !== undefined) await gate.promise
      const requestDirectory = (requestOptions as { readonly directory?: string } | undefined)?.directory
      const targetDirectory =
        typeof requestDirectory === "string" && requestDirectory !== "" ? requestDirectory : options.directory
      if (method === "getMode") {
        if (failNextGet) {
          failNextGet = false
          return { ok: false, status: 500, error: "RPC unavailable" }
        }
        state[targetDirectory] ??= { mode: "light", source: "config", configuredMode: "light" }
        return {
          ok: true,
          status: 200,
          json: modeEnvelope === "deep" ? deepWrap(state[targetDirectory]) : state[targetDirectory],
        }
      }
      if (method === "setMode") {
        if (failNextSet) {
          failNextSet = false
          return { ok: false, status: 500, error: "RPC unavailable" }
        }
        const mode = (input as { mode: string }).mode
        state[targetDirectory] = {
          mode,
          source: "stored",
          configuredMode: state[targetDirectory]?.configuredMode ?? "light",
        }
        return { ok: true, status: 200, json: state[targetDirectory] }
      }
      if (method === "resetMode") {
        state[targetDirectory] = {
          mode: state[targetDirectory]?.configuredMode ?? "light",
          source: "config",
          configuredMode: state[targetDirectory]?.configuredMode ?? "light",
        }
        return { ok: true, status: 200, json: state[targetDirectory] }
      }
      if (method === "getTeam") {
        if (failNextTeamEmpty) {
          failNextTeamEmpty = false
          return { ok: false, status: 500 }
        }
        if (failNextTeam) {
          failNextTeam = false
          return { ok: false, status: 500, error: "RPC unavailable" }
        }
        const sessionID = (input as { readonly sessionID?: string } | undefined)?.sessionID ?? ""
        const board = teamState[sessionID] ?? {
          available: false,
          enabled: false,
          root: "",
          tasks: [],
          total: 0,
          members: [],
          counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
          telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: 0 },
        }
        let json: unknown = board
        if (teamEnvelope === "output") json = { output: board }
        else if (teamEnvelope === "data") json = { data: board }
        else if (teamEnvelope === "dataOutput") json = { data: { output: board } }
        return { ok: true, status: 200, json }
      }
      return { ok: false, status: 404, error: "unknown method" }
    },
    OnEvent: (prefix: string) => ({
      Connect: (callback: (event: unknown) => void) => {
        events.push({ prefix, callback })
      },
    }),
    Connected: {
      Connect: (callback: (connected: boolean) => void) => {
        connectedCallbacks.push(callback)
      },
    },
  }
  const Sessions = {
    Routed: () => ({ id: "ses_gui", directory: options.directory }),
    RoutedChanged: {
      Connect: (callback: (session: { id: string; directory: string } | undefined) => void) => {
        routedCallbacks.push(callback)
      },
    },
  }
  const I18n = {
    T: t,
    Changed: { Connect: () => {} },
  }
  const services: Record<string, unknown> = {
    Server,
    Sessions,
    Composer: {
      Directory: () => options.directory,
      Submitted: {
        Connect: (callback: () => void) => {
          submittedCallbacks.push(callback)
        },
      },
    },
    I18n,
    Toast: {
      Error: (...args: unknown[]) => {
        toasts.push(args)
      },
    },
    Tabs: {
      Open: (input: { sessionId?: unknown }) => {
        tabsCalls.push(input)
      },
    },
    Popover: {
      Close: () => {
        popoverCloses.push(true)
      },
    },
  }
  const ctx = {
    GetService: (name: string) => {
      if (services[name] === undefined) throw new Error(`unknown service ${name}`)
      return services[name]
    },
    CreateSignal: () => {
      const signal = {
        version: 0,
        Fire: () => {
          signal.version += 1
        },
        Version: () => signal.version,
      }
      signals.push(signal)
      return signal
    },
    AddComposerPill: (spec: NonNullable<typeof pill>) => {
      pill = spec
      return { Refresh: () => {} }
    },
    AddSetting: (spec: NonNullable<typeof setting>) => {
      setting = spec
      return {
        Refresh: () => {
          settingRefreshes += 1
        },
      }
    },
    AddPanel: (spec: NonNullable<typeof panel>) => {
      panel = spec
      return { Refresh: () => {} }
    },
  }
  const flush = async (): Promise<void> => {
    for (let tick = 0; tick < 40; tick += 1) await Promise.resolve()
  }
  return {
    ctx,
    calls,
    toasts,
    tabsCalls,
    popoverCloses,
    events,
    routedCallbacks,
    state,
    teamState,
    flush,
    deferNext,
    triggerConnected: () => {
      for (const callback of connectedCallbacks) callback(true)
    },
    triggerSubmitted: () => {
      for (const callback of submittedCallbacks) callback()
    },
    get pill() {
      return pill
    },
    get setting() {
      return setting
    },
    get panel() {
      return panel
    },
    get settingRefreshes() {
      return settingRefreshes
    },
    failNextGet: () => {
      failNextGet = true
    },
    failNextSet: () => {
      failNextSet = true
    },
    failNextTeam: () => {
      failNextTeam = true
    },
    failNextTeamEmpty: () => {
      failNextTeamEmpty = true
    },
    setTeamBoard: (sessionId: string, board: unknown) => {
      teamState[sessionId] = board
    },
    setTeamEnvelope: (value: "direct" | "output" | "data" | "dataOutput") => {
      teamEnvelope = value
    },
    setModeEnvelope: (value: "direct" | "deep") => {
      modeEnvelope = value
    },
    view,
  }
}

function findNode(node: GuiNode, kind: string): GuiNode | undefined {
  if (node.kind === kind) return node
  for (const child of node.children ?? []) {
    const found = findNode(child, kind)
    if (found) return found
  }
  return undefined
}

function collectNodes(node: GuiNode, kind: string, out: GuiNode[] = []): GuiNode[] {
  if (node.kind === kind) out.push(node)
  for (const child of node.children ?? []) collectNodes(child, kind, out)
  return out
}

function textValues(node: GuiNode): string[] {
  return collectNodes(node, "text")
    .map((item) => item.text ?? "")
    .filter((text) => text !== "")
}

function formatStamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—"
  const date = new Date(ms)
  const pad2 = (value: number) => String(value).padStart(2, "0")
  return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

describe("Desktop GUI part", () => {
  const dictionary = JSON.parse(readFileSync(path.join(ROOT, "gui", "locales", "en.json"), "utf8")) as Record<
    string,
    string
  >
  const inactiveBoard = {
    available: false,
    enabled: false,
    root: "",
    tasks: [],
    total: 0,
    members: [],
    counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
    telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: 0 },
  }
  const disabledBoard = { ...inactiveBoard, available: true }
  const activeBoard = {
    available: true,
    enabled: true,
    root: "ses_root",
    tasks: [
      {
        id: "task-1",
        subject: "Audit the parser",
        description: "Reproduce the defect and fix it",
        status: "in_progress",
        owner: "lead",
        revision: 2,
        blockedBy: ["task-0"],
        writeScopes: ["lib/parser"],
        ready: false,
        leaseExpired: true,
        leaseUntil: 123,
        evidenceRequired: true,
        evidence: ["test:parser"],
        updatedAt: 456,
      },
      {
        id: "task-2",
        subject: "Write the smoke",
        description: "Cover the new RPC",
        status: "pending",
        owner: "",
        revision: 1,
        blockedBy: [],
        writeScopes: [],
        ready: true,
        leaseExpired: false,
        leaseUntil: 0,
        evidenceRequired: false,
        evidence: [],
        updatedAt: 457,
      },
    ],
    total: 5,
    members: [
      {
        name: "lead",
        sessionID: "ses_root",
        role: "lead",
        agent: "build",
        current: true,
        active: false,
        lastActiveAt: 0,
        title: "",
      },
      {
        name: "empiric",
        sessionID: "ses_child",
        role: "member",
        agent: "empiric",
        current: false,
        active: true,
        lastActiveAt: 1234567890000,
        title: "",
      },
    ],
    counts: { pending: 2, in_progress: 1, completed: 3, deleted: 0 },
    telemetry: { claimCollisions: 1, staleLeaseReclaims: 2, wakes: 5, duplicateWakes: 1, duplicateWakeRate: 0.2 },
  }

  test("package manifest exports the GUI part and RPC; plugin.toml requests only server-rpc", () => {
    const manifest = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      exports: Record<string, string>
      files: string[]
    }
    expect(manifest.exports["./gui-experimental"]).toBe("./gui/plugin.toml")
    expect(manifest.exports["./rpc"]).toBe("./lib/mode-rpc.ts")
    expect(manifest.files).toContain("gui")
    const toml = readFileSync(path.join(ROOT, "gui", "plugin.toml"), "utf8")
    expect(toml).toContain('id = "orchestrator-uni"')
    expect(toml).toContain('contract = "1.22"')
    expect(toml).toContain('entry = "init.js"')
    expect(toml).toContain('capabilities = ["server-rpc"]')
    const english = JSON.parse(readFileSync(path.join(ROOT, "gui", "locales", "en.json"), "utf8")) as Record<
      string,
      unknown
    >
    const russian = JSON.parse(readFileSync(path.join(ROOT, "gui", "locales", "ru.json"), "utf8")) as Record<
      string,
      unknown
    >
    expect(Object.keys(russian).sort()).toEqual(Object.keys(english).sort())
  })

  test("composer pill loads the mode via RPC, switches with clicked rows, resets and follows server events", async () => {
    const directory = path.join(ROOT, "work", "gui")
    const mock = guiMock({ dictionary, directory })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    expect(mock.pill).toBeDefined()
    expect(mock.setting).toBeDefined()
    expect(mock.events.map((entry) => entry.prefix)).toContain("rpc.orchestrator.uni.changed")
    expect(mock.calls[0]).toMatchObject({
      id: "orchestrator.uni",
      method: "getMode",
      input: {},
      options: { directory },
    })

    const initial = mock.pill?.show({ sessionId: "ses_gui", directory })
    expect(initial).toMatchObject({ label: "Uni · light", icon: "outline-steer" })
    const initialRows = initial?.rows as { id: string; label: string; run: () => void }[]
    expect(initialRows.map((row) => row.id)).toEqual(["light", "team", "full"])
    expect(initialRows.map((row) => row.label)).toEqual(["light", "team", "full"])

    initialRows.find((row) => row.id === "team")?.run()
    await mock.flush()
    expect(mock.calls.at(-1)).toMatchObject({
      id: "orchestrator.uni",
      method: "setMode",
      input: { mode: "team" },
      options: { directory },
    })
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · team")
    const storedRows = mock.pill?.show({ sessionId: "ses_gui", directory })?.rows as { id: string; run: () => void }[]
    expect(storedRows.map((row) => row.id)).toEqual(["light", "team", "full", "reset"])
    storedRows.find((row) => row.id === "reset")?.run()
    await mock.flush()
    expect(mock.calls.at(-1)).toMatchObject({ method: "resetMode", input: {} })
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · light")

    // A push event updates the cached state without another RPC call.
    const before = mock.calls.length
    mock.state[directory] = { mode: "full", source: "config", configuredMode: "light" }
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "full", source: "config", configuredMode: "light" },
      })
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
    expect(mock.calls).toHaveLength(before)
  })

  test("composer pill renderMenu shows full two-line mode descriptions, markers and closes on click", async () => {
    const directory = path.join(ROOT, "work", "gui-menu")
    const mock = guiMock({ dictionary, directory })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()

    const menu = mock.pill?.renderMenu?.(mock.view, { sessionId: "ses_gui", directory })
    expect(menu).toBeDefined()
    if (menu === undefined || menu === null) throw new Error("missing renderMenu output")
    expect(menu).toMatchObject({ kind: "col", props: { key: "uni-menu", w: "full", gap: 4, pt: 4, px: 8, pb: 8 } })

    const texts = collectNodes(menu, "text")
    for (const mode of ["light", "team", "full"] as const) {
      const labelNode = texts.find((node) => node.text === dictionary[`mode.${mode}`])
      const detailNode = texts.find((node) => node.text === dictionary[`mode.${mode}.detail`])
      expect(labelNode).toBeDefined()
      expect(detailNode).toBeDefined()
      expect(labelNode?.props?.maxLines).toBeUndefined()
      expect(detailNode?.props?.maxLines).toBeUndefined()
      expect(labelNode?.props).toMatchObject({ wrap: true })
      expect(detailNode?.props).toMatchObject({ size: 11, color: "text-weak", wrap: true })
      expect(detailNode?.props?.noWrap).toBeUndefined()
      // Label and detail are separate text nodes, never one truncated string.
      expect(
        texts.some((node) => node.text === `${dictionary[`mode.${mode}`]} ${dictionary[`mode.${mode}.detail`]}`),
      ).toBe(false)
    }

    const rows = collectNodes(menu, "row")
    expect(rows.map((node) => node.props?.key)).toEqual(["light", "team", "full"])
    const rowFor = (key: string) => rows.find((node) => node.props?.key === key)
    const markerFor = (key: string) => rowFor(key)?.children?.[0]
    const labelFor = (key: string) => rowFor(key)?.children?.[1]?.children?.[0]
    const detailFor = (key: string) => rowFor(key)?.children?.[1]?.children?.[1]
    expect(markerFor("light")?.text).toBe("✓")
    expect(markerFor("team")?.text).toBe(" ")
    expect(markerFor("full")?.text).toBe(" ")
    expect(markerFor("light")?.props).toMatchObject({
      w: 16,
      size: 12,
      maxLines: 1,
      color: "status-success",
      weight: "semibold",
    })
    expect(markerFor("team")?.props).toMatchObject({ color: "text-weaker" })
    expect(markerFor("team")?.props?.weight).toBeUndefined()
    expect(labelFor("light")?.props).toMatchObject({ size: 12, weight: "semibold", wrap: true })
    expect(labelFor("team")?.props?.weight).toBeUndefined()
    expect(labelFor("team")?.props).toMatchObject({ wrap: true })
    expect(detailFor("team")?.props?.maxLines).toBeUndefined()
    expect(detailFor("team")?.props?.noWrap).toBeUndefined()
    expect(detailFor("team")?.props).toMatchObject({ wrap: true })
    const contentColFor = (key: string) => rowFor(key)?.children?.[1]
    expect(contentColFor("light")?.props).toMatchObject({ grow: 1, shrink: true, minW: 0, gap: 2 })
    expect(contentColFor("team")?.props).toMatchObject({ grow: 1, shrink: true, minW: 0, gap: 2 })

    const beforeCloses = mock.popoverCloses.length
    const teamPress = rowFor("team")?.props?.onPress
    expect(typeof teamPress).toBe("function")
    if (typeof teamPress === "function") teamPress()
    await mock.flush()
    expect(mock.calls.at(-1)).toMatchObject({
      id: "orchestrator.uni",
      method: "setMode",
      input: { mode: "team" },
      options: { directory },
    })
    expect(mock.popoverCloses.length).toBe(beforeCloses + 1)

    // Stored state adds a divider and a reset row; clicking it resets and closes.
    const storedMenu = mock.pill?.renderMenu?.(mock.view, { sessionId: "ses_gui", directory })
    expect(storedMenu).toBeDefined()
    if (storedMenu === undefined || storedMenu === null) throw new Error("missing stored renderMenu output")
    const storedRows = collectNodes(storedMenu, "row")
    expect(storedRows.map((node) => node.props?.key)).toEqual(["light", "team", "full", "reset"])
    const storedRowFor = (key: string) => storedRows.find((node) => node.props?.key === key)
    const storedTeamMarker = storedRowFor("team")?.children?.[0]
    expect(storedTeamMarker?.text).toBe("✓")
    expect(storedTeamMarker?.props).toMatchObject({ color: "status-success", weight: "semibold" })
    expect(storedRowFor("light")?.children?.[0]?.text).toBe(" ")
    expect(storedRowFor("light")?.children?.[0]?.props).toMatchObject({ color: "text-weaker" })
    expect(storedRowFor("light")?.children?.[0]?.props?.weight).toBeUndefined()
    const storedChildren = storedMenu.children ?? []
    const resetIndex = storedChildren.findIndex((node) => node.kind === "row" && node.props?.key === "reset")
    expect(resetIndex).toBeGreaterThan(0)
    expect(storedChildren[resetIndex - 1]).toMatchObject({ kind: "divider", props: { w: "full" } })
    const resetRow = storedRows.find((node) => node.props?.key === "reset")
    expect(collectNodes(resetRow as GuiNode, "text").map((node) => node.text)).toEqual([
      " ",
      (dictionary["menu.reset"] ?? "").replace("{{mode}}", "light"),
      dictionary["menu.resetDetail"],
    ])

    const beforeResetCloses = mock.popoverCloses.length
    const resetPress = resetRow?.props?.onPress
    expect(typeof resetPress).toBe("function")
    if (typeof resetPress === "function") resetPress()
    await mock.flush()
    expect(mock.calls.at(-1)).toMatchObject({ method: "resetMode", input: {}, options: { directory } })
    expect(mock.popoverCloses.length).toBe(beforeResetCloses + 1)
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · light")
  })

  test("Settings row renders a segmented mode control, switches, resets and shows RPC failures as a toast", async () => {
    const directory = path.join(ROOT, "work", "gui-settings")
    const mock = guiMock({ dictionary, directory })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()

    const rendered = mock.setting?.render(mock.view)
    expect(rendered).toBeDefined()
    const segmented = findNode(rendered as GuiNode, "segmented")
    if (segmented === undefined || segmented.props === undefined) throw new Error("missing segmented control")
    expect(segmented.props).toMatchObject({ value: "light", showLabels: true })
    expect((segmented.props.items as { id: string; label: string }[]).map((item) => item.id)).toEqual([
      "light",
      "team",
      "full",
    ])
    const onChange = segmented.props.onChange as (event: { value?: string }) => void
    onChange({ value: "team" })
    await mock.flush()
    expect(mock.calls.at(-1)).toMatchObject({ method: "setMode", input: { mode: "team" } })
    const stored = mock.setting?.render(mock.view) as GuiNode
    expect(findNode(stored, "segmented")?.props).toMatchObject({ value: "team" })
    const resetButton = findNode(stored, "button")
    expect(resetButton?.props).toMatchObject({ text: "Use default" })
    const onReset = resetButton?.props?.onPress
    expect(typeof onReset).toBe("function")
    if (typeof onReset === "function") onReset()
    await mock.flush()
    expect(mock.calls.at(-1)).toMatchObject({ method: "resetMode", input: {} })
    expect(findNode(mock.setting?.render(mock.view) as GuiNode, "button")).toBeUndefined()

    mock.failNextSet()
    const configSegmented = findNode(mock.setting?.render(mock.view) as GuiNode, "segmented")
    const onConfigChange = configSegmented?.props?.onChange
    expect(typeof onConfigChange).toBe("function")
    if (typeof onConfigChange === "function") onConfigChange({ value: "full" })
    await mock.flush()
    expect(mock.toasts.at(-1)).toEqual(["Couldn't switch the orchestrator.uni mode", "RPC unavailable"])
    expect(findNode(mock.setting?.render(mock.view) as GuiNode, "segmented")?.props).toMatchObject({ value: "light" })
  })

  test("an unavailable mode RPC hides the pill and renders the error in Settings", async () => {
    const directory = path.join(ROOT, "work", "gui-offline")
    const mock = guiMock({ dictionary, directory })
    mock.failNextGet()
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })).toBeNull()
    const rendered = mock.setting?.render(mock.view)
    expect(rendered).toMatchObject({ kind: "text", text: "RPC unavailable", props: { color: "status-danger" } })
  })

  test("the Team tasks panel is registered and asks for a session before loading", async () => {
    const directory = path.join(ROOT, "work", "gui-team-empty")
    const mock = guiMock({ dictionary, directory })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    expect(mock.panel).toBeDefined()
    expect(mock.panel).toMatchObject({
      id: "team",
      title: "Team tasks",
      description: dictionary["team.description"],
      icon: "outline-steer",
      order: 20,
      width: 420,
    })
    const shellProps = { w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 }
    const loadingText = { kind: "text", text: "Loading Team tasks…", props: { color: "text-weak" } }
    const noSession = mock.panel?.render(mock.view, { directory }) as GuiNode
    expect(noSession).toMatchObject({ kind: "col", props: shellProps })
    expect(noSession.children).toHaveLength(1)
    expect(noSession.children?.[0]).toMatchObject(loadingText)
    const noDirectory = mock.panel?.render(mock.view, { sessionId: "ses_gui" }) as GuiNode
    expect(noDirectory).toMatchObject({ kind: "col", props: shellProps })
    expect(noDirectory.children?.[0]).toMatchObject(loadingText)
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(0)
  })

  test("first load calls getTeam wrapped output; disabled/unavailable Team show hints and Refresh reloads", async () => {
    const directory = path.join(ROOT, "work", "gui-team-disabled")
    const mock = guiMock({
      dictionary,
      directory,
      teamBoards: { ses_gui: disabledBoard },
      teamEnvelope: "dataOutput",
    })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    const loading = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(loading).toMatchObject({
      kind: "col",
      props: { w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 },
    })
    expect(loading.children?.[0]).toMatchObject({
      kind: "text",
      text: "Loading Team tasks…",
      props: { color: "text-weak" },
    })
    await mock.flush()
    const teamCalls = mock.calls.filter((call) => call.method === "getTeam")
    expect(teamCalls).toHaveLength(1)
    expect(teamCalls[0]).toMatchObject({
      id: "orchestrator.uni",
      method: "getTeam",
      input: { sessionID: "ses_gui" },
      options: { directory },
    })
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(rendered).toMatchObject({
      kind: "col",
      props: { w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 },
    })
    expect(textValues(rendered)).toContain(dictionary["team.disabled"])
    const button = findNode(rendered, "button")
    expect(button?.props).toMatchObject({ text: "Refresh", icon: "refresh" })
    mock.setTeamBoard("ses_gui", inactiveBoard)
    const onRefresh = button?.props?.onPress
    expect(typeof onRefresh).toBe("function")
    if (typeof onRefresh === "function") onRefresh()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(2)
    const unavailable = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(unavailable).toMatchObject({
      kind: "col",
      props: { w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 },
    })
    expect(textValues(unavailable)).toContain(dictionary["team.unavailable"])
  })

  test("enabled Team board renders telemetry pills, task and member tables and follows refresh/teamChanged/changed events", async () => {
    const directory = path.join(ROOT, "work", "gui-team-active")
    const mock = guiMock({
      dictionary,
      directory,
      teamBoards: { ses_gui: activeBoard },
    })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(rendered).toMatchObject({
      kind: "col",
      props: { w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 },
    })
    const texts = textValues(rendered)
    expect(texts).toContain("Audit the parser")
    expect(texts).toContain("Write the smoke")
    expect(texts).not.toContain("Reproduce the defect and fix it")
    expect(texts).not.toContain("Owner: lead")
    expect(texts).not.toContain("write scopes: lib/parser")
    expect(texts).not.toContain("blocked by task-0")
    expect(texts).not.toContain("evidence: test:parser")
    expect(texts).not.toContain("lease expired")
    expect(texts).not.toContain("evidence required")
    expect(texts).not.toContain("ready")
    expect(texts).not.toContain("rev 2")
    expect(texts).not.toContain("rev 1")
    expect(texts).toContain("Showing 2 of 5 tasks (limit 100).")
    expect(texts).toContain("Tasks: 5")
    expect(texts).not.toContain("Tasks")
    expect(texts).not.toContain("Coordination")
    expect(texts).toContain("Members: 2")
    expect(texts).toContain("Working agents: 1")
    expect(texts).toContain("working")
    expect(texts).toContain("queued")
    expect(texts).not.toContain("Members · 2")
    expect(texts).not.toContain("Members: lead, empiric")
    expect(texts).not.toContain("›")

    const rootChildren = rendered.children ?? []
    expect(rootChildren.map((child) => child.kind)).toEqual(["row", "col", "text", "col"])
    const pillsRow = rootChildren[0] as GuiNode
    expect(pillsRow).toMatchObject({ kind: "row", props: { w: "full", gap: 6, align: "center" } })
    expect(pillsRow.children?.map((child) => child.kind)).toEqual(["pill", "pill", "pill", "pill", "spacer", "button"])
    const pills = collectNodes(pillsRow, "pill")
    expect(pills.map((pill) => pill.props)).toEqual([
      { text: "Collisions 1", tone: "danger", px: 6, py: 2 },
      { text: "Reclaims 2", tone: "warning", px: 6, py: 2 },
      { text: "Wakes 5", tone: "accent", px: 6, py: 2 },
      { text: "Duplicates 1", tone: "danger", px: 6, py: 2 },
    ])
    expect(pillsRow.children?.[5]).toMatchObject({
      kind: "button",
      props: { text: "Refresh", icon: "refresh", variant: "ghost", size: "small" },
    })
    expect(collectNodes(rendered, "pill")).toHaveLength(4)
    expect(collectNodes(rendered, "button")).toHaveLength(1)

    const tasksCard = rootChildren[1] as GuiNode
    expect(tasksCard).toMatchObject({ kind: "col", props: { w: "full", gap: 6, pad: 10, fill: "surface-1" } })
    expect(tasksCard.children?.[0]).toMatchObject({
      kind: "text",
      text: "Tasks: 5",
      props: { weight: "semibold", size: 12 },
    })
    expect(tasksCard.children?.map((child) => child.kind)).toEqual(["text", "divider", "row", "divider", "row", "row"])
    const taskDividers = collectNodes(tasksCard, "divider")
    expect(taskDividers).toHaveLength(2)
    expect(taskDividers.every((node) => node.props?.w === "full")).toBe(true)
    const taskColumnHeader = tasksCard.children?.[2] as GuiNode
    expect(taskColumnHeader.props).toMatchObject({ w: "full", gap: 8, align: "center" })
    expect(textValues(taskColumnHeader)).toEqual(["ID", "Task", "Owner", "Status"])
    const taskHeaderTexts = collectNodes(taskColumnHeader, "text")
    expect(taskHeaderTexts[0]?.props).toMatchObject({ w: 58, size: 11, color: "text-weak", maxLines: 1 })
    expect(taskHeaderTexts[1]?.props).toMatchObject({
      grow: 1,
      shrink: true,
      maxLines: 1,
      size: 11,
      color: "text-weak",
    })
    expect(taskHeaderTexts[2]?.props).toMatchObject({ w: 94, size: 11, color: "text-weak", maxLines: 1 })
    expect(taskHeaderTexts[3]?.props).toMatchObject({ w: 84, size: 11, color: "text-weak", maxLines: 1 })
    const taskRows = tasksCard.children?.slice(4) as GuiNode[]
    expect(taskRows).toHaveLength(2)
    expect(taskRows.map((row) => textValues(row))).toEqual([
      ["task-1", "Audit the parser", "lead", "in progress"],
      ["task-2", "Write the smoke", "unassigned", "pending"],
    ])
    expect(taskRows[0]?.props).toMatchObject({
      key: "task-1",
      w: "full",
      gap: 8,
      align: "center",
      pad: 6,
      role: "button",
      label: "Audit the parser",
    })
    expect(taskRows[1]?.props).toMatchObject({
      key: "task-2",
      w: "full",
      gap: 8,
      align: "center",
      pad: 6,
      role: "button",
      label: "Write the smoke",
    })
    expect(typeof taskRows[0]?.props?.onPress).toBe("function")
    expect(typeof taskRows[1]?.props?.onPress).toBe("function")
    expect(taskRows[0]?.props?.help).toBe(
      "Reproduce the defect and fix it\nOwner: lead\nrev 2\nwrite scopes: lib/parser\nlease expired; evidence required\nblocked by task-0\nevidence: test:parser",
    )
    expect(taskRows[1]?.props?.help).toBe("Cover the new RPC\nOwner: unassigned\nrev 1\nready")
    const task1Cells = collectNodes(taskRows[0] as GuiNode, "text")
    expect(task1Cells[0]?.props).toMatchObject({ mono: true, size: 11, w: 58, maxLines: 1 })
    expect(task1Cells[1]?.props).toMatchObject({
      weight: "semibold",
      size: 12,
      grow: 1,
      shrink: true,
      maxLines: 1,
    })
    expect(task1Cells[2]?.props).toMatchObject({ size: 11, w: 94, maxLines: 1 })
    expect(task1Cells[3]?.props).toMatchObject({ size: 11, w: 84, maxLines: 1, color: "accent" })
    const task2Cells = collectNodes(taskRows[1] as GuiNode, "text")
    expect(task2Cells[0]?.props).toMatchObject({ mono: true, size: 11, w: 58, maxLines: 1 })
    expect(task2Cells[1]?.props).toMatchObject({ size: 12, grow: 1, shrink: true, maxLines: 1 })
    expect(task2Cells[1]?.props?.weight).toBeUndefined()
    expect(task2Cells[2]?.props).toMatchObject({ size: 11, w: 94, maxLines: 1 })
    expect(task2Cells[3]?.props).toMatchObject({ size: 11, w: 84, maxLines: 1, color: "text-weak" })
    expect(collectNodes(rendered, "col").filter((node) => node.props?.key !== undefined)).toHaveLength(0)
    const surfaceCards = collectNodes(rendered, "col").filter((node) => node.props?.fill === "surface-1")
    expect(surfaceCards).toHaveLength(2)
    expect(surfaceCards.every((node) => (node.props?.pad as number) > 0)).toBe(true)
    const truncatedIndex = rootChildren.findIndex(
      (child) => child.kind === "text" && textValues(child).includes("Showing 2 of 5 tasks (limit 100)."),
    )
    expect(truncatedIndex).toBe(2)
    const membersIndex = rootChildren.findIndex(
      (child) => child.kind === "col" && child.props?.fill === "surface-1" && textValues(child).includes("Members: 2"),
    )
    expect(membersIndex).toBe(3)
    expect(rootChildren).toHaveLength(4)

    const membersCard = rootChildren[membersIndex] as GuiNode
    expect(membersCard.props).toMatchObject({ w: "full", gap: 6, pad: 10, fill: "surface-1" })
    expect(textValues(membersCard.children?.[0] as GuiNode)).toEqual(["Members: 2", "Working agents: 1"])
    const dividers = collectNodes(membersCard, "divider")
    expect(dividers).toHaveLength(2)
    expect(dividers.every((node) => node.props?.w === "full")).toBe(true)
    expect(membersCard.children?.map((child) => child.kind)).toEqual(["row", "divider", "row", "divider", "row", "row"])
    const columnHeader = membersCard.children?.[2] as GuiNode
    expect(textValues(columnHeader)).toEqual(["Mark", "Session", "Last active", "Status"])
    const columnHeaderTexts = collectNodes(columnHeader, "text")
    expect(columnHeaderTexts[0]?.props).toMatchObject({ w: 42, size: 11, color: "text-weak", maxLines: 1 })
    expect(columnHeaderTexts[1]?.props).toMatchObject({
      grow: 1,
      shrink: true,
      maxLines: 1,
      size: 11,
      color: "text-weak",
    })
    expect(columnHeaderTexts[2]?.props).toMatchObject({ w: 108, size: 11, color: "text-weak", maxLines: 1 })
    expect(columnHeaderTexts[3]?.props).toMatchObject({ w: 70, size: 11, color: "text-weak", maxLines: 1 })
    const memberRows = collectNodes(membersCard, "row").filter((row) => row.props?.role === "button")
    expect(memberRows).toHaveLength(2)
    expect(memberRows[0]?.props).toMatchObject({
      w: "full",
      gap: 8,
      align: "center",
      pad: 6,
      role: "button",
      label: "empiric",
      help: "Open session empiric",
    })
    expect(memberRows[1]?.props).toMatchObject({
      w: "full",
      gap: 8,
      align: "center",
      pad: 6,
      role: "button",
      label: "lead",
      help: "Open session lead",
    })
    const empiricStamp = formatStamp(1234567890000)
    expect(memberRows.map((row) => textValues(row))).toEqual([
      ["●", "empiric", empiricStamp, "working"],
      ["○", "lead", "—", "queued"],
    ])
    const empiricCells = collectNodes(memberRows[0] as GuiNode, "text")
    expect(empiricCells[0]?.props).toMatchObject({ w: 42, size: 11, color: "accent", maxLines: 1 })
    expect(empiricCells[1]?.props).toMatchObject({
      weight: "semibold",
      size: 12,
      grow: 1,
      shrink: true,
      maxLines: 1,
    })
    expect(empiricCells[2]?.props).toMatchObject({ w: 108, size: 11, maxLines: 1 })
    expect(empiricCells[3]?.props).toMatchObject({ w: 70, size: 11, color: "accent", maxLines: 1 })
    const leadCells = collectNodes(memberRows[1] as GuiNode, "text")
    expect(leadCells[1]?.props).toMatchObject({ size: 12, grow: 1, shrink: true, maxLines: 1 })
    expect(leadCells[1]?.props?.weight).toBeUndefined()
    expect(leadCells[3]?.props).toMatchObject({ w: 70, size: 11, color: "text-weak", maxLines: 1 })
    const onEmpiric = memberRows[0]?.props?.onPress
    expect(typeof onEmpiric).toBe("function")
    if (typeof onEmpiric === "function") onEmpiric()
    expect(mock.tabsCalls).toEqual([{ sessionId: "ses_child" }])
    const refresh = findNode(rendered, "button")
    expect(refresh?.props).toMatchObject({ text: "Refresh" })
    const beforeRefresh = mock.calls.filter((call) => call.method === "getTeam").length
    const onRefresh = refresh?.props?.onPress
    expect(typeof onRefresh).toBe("function")
    if (typeof onRefresh === "function") onRefresh()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam").length).toBe(beforeRefresh + 1)

    const changedBoard = {
      ...activeBoard,
      tasks: [{ ...activeBoard.tasks[0], subject: "Updated by team" }, activeBoard.tasks[1]],
    }
    mock.setTeamBoard("ses_gui", changedBoard)
    const beforeEvent = mock.calls.filter((call) => call.method === "getTeam").length
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.teamChanged")
      ?.callback({
        type: "rpc.orchestrator.uni.teamChanged",
        directory,
        data: { sessionID: "ses_gui" },
      })
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam").length).toBe(beforeEvent + 1)
    expect(textValues(mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode)).toContain(
      "Updated by team",
    )

    const beforeNoDirectory = mock.calls.filter((call) => call.method === "getTeam").length
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.teamChanged")
      ?.callback({
        type: "rpc.orchestrator.uni.teamChanged",
        data: { sessionID: "ses_gui" },
      })
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam").length).toBe(beforeNoDirectory + 1)

    mock.setTeamBoard("ses_gui", disabledBoard)
    mock.state[directory] = { mode: "team", source: "stored", configuredMode: "light" }
    const beforeMode = mock.calls.filter((call) => call.method === "getTeam").length
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "team", source: "stored", configuredMode: "light" },
      })
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam").length).toBe(beforeMode + 1)
    expect(textValues(mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode)).toContain(
      dictionary["team.disabled"],
    )
  })

  test("clicking a Team task row opens the full task card and Back to tasks returns to the list", async () => {
    const directory = path.join(ROOT, "work", "gui-team-task-detail")
    const mock = guiMock({
      dictionary,
      directory,
      teamBoards: { ses_gui: activeBoard },
    })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const row = collectNodes(rendered, "row").find((node) => node.props?.key === "task-1")
    expect(row?.props).toMatchObject({ role: "button", label: "Audit the parser" })
    const open = row?.props?.onPress
    expect(typeof open).toBe("function")
    if (typeof open === "function") open()
    await mock.flush()

    const detail = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const detailTexts = textValues(detail)
    expect(detailTexts).toContain("Task task-1")
    expect(detailTexts).toContain("in progress")
    expect(detailTexts).toContain("Audit the parser")
    expect(detailTexts).toContain("Reproduce the defect and fix it")
    expect(detailTexts).toContain("lease expired; evidence required")
    expect(detailTexts).toContain("Owner: lead")
    expect(detailTexts).toContain("rev 2")
    expect(detailTexts).toContain(`Updated: ${formatStamp(456)}`)
    expect(detailTexts).toContain("Description")
    expect(detailTexts).toContain("blocked by task-0")
    expect(detailTexts).toContain("write scopes: lib/parser")
    expect(detailTexts).toContain("evidence: test:parser")
    expect(detailTexts).not.toContain("Tasks: 5")
    expect(detailTexts).not.toContain("Write the smoke")
    const detailCard = collectNodes(detail, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Task task-1"),
    ) as GuiNode | undefined
    expect(detailCard).toBeDefined()
    const descriptionText = collectNodes(detailCard as GuiNode, "text").find(
      (node) => node.text === "Reproduce the defect and fix it",
    )
    expect(descriptionText?.props).toMatchObject({ size: 12, selectable: true })
    expect(descriptionText?.props?.maxLines).toBeUndefined()
    const descriptionScroll = collectNodes(detailCard as GuiNode, "col").find(
      (node) => node.props?.maxH === 260 && node.props?.scrollY === true,
    )
    expect(descriptionScroll).toBeDefined()
    expect(textValues(descriptionScroll as GuiNode)).toContain("Reproduce the defect and fix it")
    const back = findNode(detailCard as GuiNode, "button")
    expect(back?.props).toMatchObject({ text: "Back to tasks", variant: "ghost", size: "small" })
    const onBack = back?.props?.onPress
    expect(typeof onBack).toBe("function")
    if (typeof onBack === "function") onBack()
    await mock.flush()

    const returned = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const returnedRows = collectNodes(returned, "row").filter(
      (node) => node.props?.key === "task-1" || node.props?.key === "task-2",
    )
    expect(returnedRows.map((node) => node.props?.key)).toEqual(["task-1", "task-2"])
    expect(textValues(returned)).toContain("Tasks: 5")
  })

  test("an open Team task detail follows live board updates and falls back to the list when the task disappears", async () => {
    const directory = path.join(ROOT, "work", "gui-team-task-detail-live")
    const mock = guiMock({
      dictionary,
      directory,
      teamBoards: { ses_gui: activeBoard },
    })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const open = collectNodes(rendered, "row").find((node) => node.props?.key === "task-1")?.props?.onPress
    expect(typeof open).toBe("function")
    if (typeof open === "function") open()
    await mock.flush()
    const detail = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(textValues(detail)).toContain("Reproduce the defect and fix it")
    expect(textValues(detail)).toContain("in progress")

    mock.setTeamBoard("ses_gui", {
      ...activeBoard,
      tasks: [
        {
          ...activeBoard.tasks[0],
          subject: "Audit the parser again",
          description: "Updated description from the board",
          status: "completed",
          owner: "empiric",
          revision: 3,
          updatedAt: 789,
        },
        activeBoard.tasks[1],
      ],
    })
    const refresh = collectNodes(detail, "button").find((node) => node.props?.text === "Refresh")
    const onRefresh = refresh?.props?.onPress
    expect(typeof onRefresh).toBe("function")
    if (typeof onRefresh === "function") onRefresh()
    await mock.flush()
    const updated = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const updatedTexts = textValues(updated)
    expect(updatedTexts).toContain("Task task-1")
    expect(updatedTexts).toContain("Audit the parser again")
    expect(updatedTexts).toContain("Updated description from the board")
    expect(updatedTexts).toContain("completed")
    expect(updatedTexts).toContain("Owner: empiric")
    expect(updatedTexts).toContain("rev 3")
    expect(updatedTexts).toContain(`Updated: ${formatStamp(789)}`)
    expect(updatedTexts).not.toContain("Reproduce the defect and fix it")

    mock.setTeamBoard("ses_gui", {
      ...activeBoard,
      tasks: [activeBoard.tasks[1]],
      total: 1,
    })
    const refreshAgain = collectNodes(updated, "button").find((node) => node.props?.text === "Refresh")
    const onRefreshAgain = refreshAgain?.props?.onPress
    expect(typeof onRefreshAgain).toBe("function")
    if (typeof onRefreshAgain === "function") onRefreshAgain()
    await mock.flush()
    const fallback = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const fallbackTexts = textValues(fallback)
    expect(fallbackTexts).toContain("Tasks: 1")
    expect(fallbackTexts).toContain("Write the smoke")
    expect(fallbackTexts).not.toContain("Task task-1")
    expect(
      collectNodes(fallback, "row")
        .filter((node) => typeof node.props?.key === "string" && node.props.key.startsWith("task-"))
        .map((node) => node.props?.key),
    ).toEqual(["task-2"])
    expect(findNode(fallback, "button")?.props).toMatchObject({ text: "Refresh" })
  })

  test("an enabled empty Team board renders zero telemetry pills, an empty task table card and the member table", async () => {
    const directory = path.join(ROOT, "work", "gui-team-active-empty")
    const emptyBoard = {
      ...activeBoard,
      tasks: [],
      total: 0,
      counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
      telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: 0 },
    }
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: emptyBoard } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(rendered).toMatchObject({
      kind: "col",
      props: { w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 },
    })
    expect(dictionary["team.emptyTitle"]).toBeUndefined()
    expect(dictionary["team.emptyHint"]).toBeUndefined()
    const texts = textValues(rendered)
    expect(texts).toContain("No tasks yet")
    expect(texts).toContain("Tasks: 0")
    expect(texts).not.toContain("Tasks will appear here as members create them.")
    expect(texts).not.toContain("Tasks")
    expect(texts).not.toContain("Coordination")
    expect(texts).toContain("Members: 2")
    expect(texts).toContain("Working agents: 1")
    expect(texts).toContain("working")
    expect(texts).toContain("queued")
    expect(texts).not.toContain("in progress")
    expect(texts).not.toContain("pending")
    expect(texts).not.toContain("completed")
    expect(texts.filter((text) => text === "Working agents: 1")).toHaveLength(1)

    const rootChildren = rendered.children ?? []
    expect(rootChildren.map((child) => child.kind)).toEqual(["row", "col", "col"])
    const pillsRow = rootChildren[0] as GuiNode
    expect(pillsRow).toMatchObject({ kind: "row", props: { w: "full", gap: 6, align: "center" } })
    expect(pillsRow.children?.map((child) => child.kind)).toEqual(["pill", "pill", "pill", "pill", "spacer", "button"])
    expect(collectNodes(pillsRow, "pill").map((pill) => pill.props)).toEqual([
      { text: "Collisions 0", tone: "success", px: 6, py: 2 },
      { text: "Reclaims 0", tone: "success", px: 6, py: 2 },
      { text: "Wakes 0", tone: "success", px: 6, py: 2 },
      { text: "Duplicates 0", tone: "success", px: 6, py: 2 },
    ])
    expect(pillsRow.children?.[5]).toMatchObject({
      kind: "button",
      props: { text: "Refresh", icon: "refresh", variant: "ghost", size: "small" },
    })
    expect(collectNodes(rendered, "pill")).toHaveLength(4)
    expect(collectNodes(rendered, "button")).toHaveLength(1)
    const tasksCard = rootChildren[1] as GuiNode
    expect(tasksCard).toMatchObject({ kind: "col", props: { w: "full", gap: 6, pad: 10, fill: "surface-1" } })
    expect(tasksCard.children?.map((child) => child.kind)).toEqual(["text", "divider", "text"])
    expect(tasksCard.children?.[0]).toMatchObject({
      kind: "text",
      text: "Tasks: 0",
      props: { weight: "semibold", size: 12 },
    })
    expect(tasksCard.children?.[1]).toMatchObject({ kind: "divider", props: { w: "full" } })
    expect(tasksCard.children?.[2]).toMatchObject({
      kind: "text",
      text: "No tasks yet",
      props: { size: 12, color: "text-weak" },
    })
    expect(collectNodes(tasksCard, "divider")).toHaveLength(1)
    expect(collectNodes(tasksCard, "row")).toHaveLength(0)
    const surfaceCards = collectNodes(rendered, "col").filter((node) => node.props?.fill === "surface-1")
    expect(surfaceCards).toHaveLength(2)
    expect(surfaceCards.filter((node) => node.props?.grow === 1)).toHaveLength(0)
    expect(collectNodes(rendered, "col").filter((node) => node.props?.key !== undefined)).toHaveLength(0)
    expect(
      collectNodes(rendered, "col").filter((node) => node.props?.gap === 6 && node.props?.fill === undefined),
    ).toHaveLength(0)
    const membersCard = rootChildren[2] as GuiNode
    expect(membersCard.props).toMatchObject({ w: "full", gap: 6, pad: 10, fill: "surface-1" })
    expect(collectNodes(membersCard, "divider")).toHaveLength(2)
    expect(textValues(membersCard.children?.[2] as GuiNode)).toEqual(["Mark", "Session", "Last active", "Status"])
    const memberRows = collectNodes(membersCard, "row").filter((row) => row.props?.role === "button")
    expect(memberRows.map((row) => textValues(row))).toEqual([
      ["●", "empiric", formatStamp(1234567890000), "working"],
      ["○", "lead", "—", "queued"],
    ])
    const refresh = findNode(rendered, "button")
    expect(refresh?.props).toMatchObject({ text: "Refresh" })
    expect(refresh).toBe(pillsRow.children?.[5])

    // The member list previews the first 10 rows and offers Show 4 more.
    mock.setTeamBoard("ses_gui", {
      ...emptyBoard,
      members: Array.from({ length: 14 }, (_, index) => ({
        name: `member-${index + 1}`,
        sessionID: `ses_${index + 1}`,
        role: index === 0 ? "lead" : "member",
        agent: "general",
        current: index === 0,
        active: false,
        lastActiveAt: 0,
        title: "",
      })),
    })
    const onRefresh = refresh?.props?.onPress
    expect(typeof onRefresh).toBe("function")
    if (typeof onRefresh === "function") onRefresh()
    await mock.flush()
    const manyMembers = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const membersCardMany = collectNodes(manyMembers, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Members: 14"),
    )
    expect(membersCardMany).toBeDefined()
    const allMemberRows = collectNodes(membersCardMany as GuiNode, "row").filter((row) => row.props?.role === "button")
    expect(allMemberRows).toHaveLength(10)
    expect(allMemberRows.map((row) => row.props?.label)).toEqual(
      Array.from({ length: 10 }, (_, index) => `member-${index + 1}`),
    )
    expect(allMemberRows.every((row) => textValues(row).join("|") === `○|${String(row.props?.label)}|—|queued`)).toBe(
      true,
    )
    expect(findNode(membersCardMany as GuiNode, "button")?.props).toMatchObject({
      text: "Show 4 more",
      variant: "ghost",
      size: "small",
    })
    expect(collectNodes(membersCardMany as GuiNode, "pill")).toEqual([])
    expect(textValues(membersCardMany as GuiNode)).not.toContain("+2 more")
  })

  test("member rows show the session title and fall back to the member name when the title is unavailable", async () => {
    const directory = path.join(ROOT, "work", "gui-team-titles")
    const titledBoard = {
      ...activeBoard,
      members: [
        {
          name: "general-5QQy",
          sessionID: "ses_titled",
          role: "lead",
          agent: "general",
          current: true,
          active: false,
          lastActiveAt: 0,
          title: "Fix parser",
        },
        {
          name: "general-DyWY",
          sessionID: "ses_untitled",
          role: "member",
          agent: "general",
          current: false,
          active: false,
          lastActiveAt: 0,
          title: "",
        },
        {
          // Older host payload without a `title` field still falls back to the generated member name.
          name: "empiric-Aa5b",
          sessionID: "ses_legacy",
          role: "member",
          agent: "empiric",
          current: false,
          active: false,
          lastActiveAt: 0,
        },
      ],
    }
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: titledBoard } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const membersCard = collectNodes(rendered, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Members: 3"),
    ) as GuiNode
    const memberRows = collectNodes(membersCard, "row").filter((row) => row.props?.role === "button")
    expect(memberRows.map((row) => textValues(row))).toEqual([
      ["○", "Fix parser", "—", "queued"],
      ["○", "general-DyWY", "—", "queued"],
      ["○", "empiric-Aa5b", "—", "queued"],
    ])
    expect(memberRows.map((row) => row.props?.label)).toEqual(["Fix parser", "general-DyWY", "empiric-Aa5b"])
    expect(memberRows.map((row) => row.props?.help)).toEqual([
      "Open session Fix parser",
      "Open session general-DyWY",
      "Open session empiric-Aa5b",
    ])
    expect(memberRows.map((row) => row.props?.key)).toEqual(["ses_titled", "ses_untitled", "ses_legacy"])
    const openTitled = memberRows[0]?.props?.onPress
    const openUntitled = memberRows[1]?.props?.onPress
    expect(typeof openTitled).toBe("function")
    expect(typeof openUntitled).toBe("function")
    if (typeof openTitled === "function") openTitled()
    if (typeof openUntitled === "function") openUntitled()
    expect(mock.tabsCalls).toEqual([{ sessionId: "ses_titled" }, { sessionId: "ses_untitled" }])
  })

  test("active members sort to the front, open on click, and task/member lists page independently", async () => {
    const directory = path.join(ROOT, "work", "gui-team-working")
    const workingBoard = {
      ...activeBoard,
      tasks: [],
      total: 0,
      counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
      members: [
        {
          name: "lead",
          sessionID: "ses_root",
          role: "lead",
          agent: "build",
          current: true,
          active: false,
          lastActiveAt: 0,
          title: "",
        },
        {
          name: "empiric",
          sessionID: "ses_child",
          role: "member",
          agent: "empiric",
          current: false,
          active: true,
          lastActiveAt: 1234567890000,
          title: "",
        },
      ],
      telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: 0 },
    }
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: workingBoard } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const texts = textValues(rendered)
    expect(dictionary["team.emptyTitle"]).toBeUndefined()
    expect(texts).toContain("Tasks: 0")
    expect(texts).toContain("No tasks yet")
    expect(texts).not.toContain("Tasks")
    expect(texts).not.toContain("Coordination")
    expect(texts).toContain("Members: 2")
    expect(texts).toContain("Working agents: 1")
    expect(texts).toContain("working")
    expect(texts).toContain("queued")
    expect(texts).not.toContain("in progress")
    expect(texts).not.toContain("pending")
    expect(texts).not.toContain("completed")
    expect(texts.filter((text) => text === "Working agents: 1")).toHaveLength(1)
    expect(texts).not.toContain("Working agents: 0")
    const rootChildren = rendered.children ?? []
    expect(rootChildren.map((child) => child.kind)).toEqual(["row", "col", "col"])
    const pillsRow = rootChildren[0] as GuiNode
    expect(pillsRow).toMatchObject({ kind: "row", props: { w: "full", gap: 6, align: "center" } })
    expect(collectNodes(pillsRow, "pill").map((pill) => pill.props)).toEqual([
      { text: "Collisions 0", tone: "success", px: 6, py: 2 },
      { text: "Reclaims 0", tone: "success", px: 6, py: 2 },
      { text: "Wakes 0", tone: "success", px: 6, py: 2 },
      { text: "Duplicates 0", tone: "success", px: 6, py: 2 },
    ])
    expect(pillsRow.children?.map((child) => child.kind)).toEqual(["pill", "pill", "pill", "pill", "spacer", "button"])
    expect(pillsRow.children?.[5]).toMatchObject({
      kind: "button",
      props: { text: "Refresh", icon: "refresh", variant: "ghost", size: "small" },
    })
    expect(collectNodes(rendered, "pill")).toHaveLength(4)
    expect(collectNodes(rendered, "button")).toHaveLength(1)
    const tasksCard = rootChildren[1] as GuiNode
    expect(tasksCard).toMatchObject({ kind: "col", props: { w: "full", gap: 6, pad: 10, fill: "surface-1" } })
    expect(textValues(tasksCard)).toEqual(["Tasks: 0", "No tasks yet"])
    expect(findNode(tasksCard, "button")).toBeUndefined()
    const membersCard = rootChildren[2] as GuiNode
    expect(membersCard).toMatchObject({ kind: "col", props: { w: "full", gap: 6, pad: 10, fill: "surface-1" } })
    expect(findNode(membersCard, "button")).toBeUndefined()
    const membersCardFound = rootChildren.find(
      (node) => node.kind === "col" && node.props?.fill === "surface-1" && textValues(node).includes("Members: 2"),
    ) as GuiNode
    expect(membersCardFound).toBe(membersCard)
    const memberRows = collectNodes(membersCard as GuiNode, "row").filter((row) => row.props?.role === "button")
    expect(memberRows.map((row) => row.props?.label)).toEqual(["empiric", "lead"])
    expect(memberRows.map((row) => textValues(row))).toEqual([
      ["●", "empiric", formatStamp(1234567890000), "working"],
      ["○", "lead", "—", "queued"],
    ])
    const activeName = collectNodes(memberRows[0] as GuiNode, "text").find((node) => node.text === "empiric")
    expect(activeName?.props).toMatchObject({ weight: "semibold", size: 12 })
    const openEmpiric = memberRows[0]?.props?.onPress
    const openLead = memberRows[1]?.props?.onPress
    expect(typeof openEmpiric).toBe("function")
    expect(typeof openLead).toBe("function")
    if (typeof openEmpiric === "function") openEmpiric()
    if (typeof openLead === "function") openLead()
    expect(mock.tabsCalls).toEqual([{ sessionId: "ses_child" }, { sessionId: "ses_root" }])

    // A long roster previews 10 members; the most recent active member leads the queue.
    mock.setTeamBoard("ses_gui", {
      ...workingBoard,
      members: Array.from({ length: 14 }, (_, index) => ({
        name: `member-${index + 1}`,
        sessionID: `ses_${index + 1}`,
        role: index === 0 ? "lead" : "member",
        agent: "general",
        current: index === 0,
        active: index === 13,
        lastActiveAt: index === 13 ? 999 : index + 1,
        title: "",
      })),
    })
    const onRefresh = findNode(rendered, "button")?.props?.onPress
    expect(typeof onRefresh).toBe("function")
    if (typeof onRefresh === "function") onRefresh()
    await mock.flush()
    const many = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(collectNodes(many, "pill")).toHaveLength(4)
    const manyMembersCard = collectNodes(many, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Members: 14"),
    ) as GuiNode | undefined
    expect(manyMembersCard).toBeDefined()
    const memberRowsOf = (card: GuiNode) => collectNodes(card, "row").filter((row) => row.props?.role === "button")
    const manyRows = memberRowsOf(manyMembersCard as GuiNode)
    expect(manyRows).toHaveLength(10)
    expect(manyRows[0]?.props?.label).toBe("member-14")
    expect(manyRows[1]?.props?.label).toBe("member-13")
    expect(manyRows[9]?.props?.label).toBe("member-5")
    expect(textValues(manyRows[0] as GuiNode)).toEqual(["●", "member-14", formatStamp(999), "working"])
    expect(textValues(manyMembersCard as GuiNode)).toContain("Working agents: 1")
    expect(collectNodes(manyMembersCard as GuiNode, "divider")).toHaveLength(2)
    expect(textValues((manyMembersCard as GuiNode).children?.[2] as GuiNode)).toEqual([
      "Mark",
      "Session",
      "Last active",
      "Status",
    ])
    const openFirst = manyRows[0]?.props?.onPress
    if (typeof openFirst === "function") openFirst()
    expect(mock.tabsCalls.at(-1)).toEqual({ sessionId: "ses_14" })
    const memberShowMore = findNode(manyMembersCard as GuiNode, "button")
    expect(memberShowMore?.props).toMatchObject({ text: "Show 4 more", variant: "ghost", size: "small" })
    const getTeamCallsBeforeToggles = mock.calls.filter((call) => call.method === "getTeam").length
    const showMembers = memberShowMore?.props?.onPress
    expect(typeof showMembers).toBe("function")
    if (typeof showMembers === "function") showMembers()
    await mock.flush()
    const expandedMembers = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const expandedCard = collectNodes(expandedMembers, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Members: 14"),
    ) as GuiNode
    expect(memberRowsOf(expandedCard)).toHaveLength(14)
    expect(memberRowsOf(expandedCard).at(-1)?.props?.label).toBe("member-1")
    const memberCollapse = findNode(expandedCard, "button")
    expect(memberCollapse?.props).toMatchObject({ text: "Collapse", variant: "ghost", size: "small" })
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(getTeamCallsBeforeToggles)
    const hideMembers = memberCollapse?.props?.onPress
    expect(typeof hideMembers).toBe("function")
    if (typeof hideMembers === "function") hideMembers()
    await mock.flush()
    const collapsedMembers = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const collapsedCard = collectNodes(collapsedMembers, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Members: 14"),
    ) as GuiNode
    expect(memberRowsOf(collapsedCard)).toHaveLength(10)
    expect(findNode(collapsedCard, "button")?.props).toMatchObject({ text: "Show 4 more" })
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(getTeamCallsBeforeToggles)

    // A long task list previews the first 10 sorted tasks and expands/collapses in memory.
    const taskStatuses = [
      "completed",
      "pending",
      "in_progress",
      "deleted",
      "pending",
      "in_progress",
      "completed",
      "pending",
      "in_progress",
      "completed",
      "pending",
      "pending",
    ]
    const manyTasks = taskStatuses.map((status, index) => ({
      ...activeBoard.tasks[0],
      id: `task-${index + 1}`,
      subject: `Task ${index + 1}`,
      description: `Description ${index + 1}`,
      status,
      owner: index % 2 === 0 ? "lead" : "",
      blockedBy: [],
      writeScopes: [],
      ready: false,
      leaseExpired: false,
      evidenceRequired: false,
      evidence: [],
    }))
    const sortedTaskIds = [
      "task-3",
      "task-6",
      "task-9",
      "task-2",
      "task-5",
      "task-8",
      "task-11",
      "task-12",
      "task-1",
      "task-7",
      "task-10",
      "task-4",
    ]
    mock.setTeamBoard("ses_gui", { ...workingBoard, tasks: manyTasks, total: 12 })
    const refreshManyTasks = collectNodes(collapsedMembers, "button").find((button) => button.props?.text === "Refresh")
      ?.props?.onPress
    expect(typeof refreshManyTasks).toBe("function")
    if (typeof refreshManyTasks === "function") refreshManyTasks()
    await mock.flush()
    const manyTasksRendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const tasksCardOf = (rendered: GuiNode) =>
      collectNodes(rendered, "col").find(
        (node) => node.props?.fill === "surface-1" && textValues(node).includes("Tasks: 12"),
      ) as GuiNode | undefined
    const taskRowsOf = (card: GuiNode) => collectNodes(card, "row").filter((row) => row.props?.key !== undefined)
    const manyTasksCard = tasksCardOf(manyTasksRendered)
    expect(manyTasksCard).toBeDefined()
    expect(taskRowsOf(manyTasksCard as GuiNode).map((row) => row.props?.key)).toEqual(sortedTaskIds.slice(0, 10))
    expect(textValues(manyTasksCard as GuiNode)).toContain("Tasks: 12")
    const taskShowMore = findNode(manyTasksCard as GuiNode, "button")
    expect(taskShowMore?.props).toMatchObject({ text: "Show 2 more", variant: "ghost", size: "small" })
    const getTeamBeforeTaskToggles = mock.calls.filter((call) => call.method === "getTeam").length
    const showTasks = taskShowMore?.props?.onPress
    expect(typeof showTasks).toBe("function")
    if (typeof showTasks === "function") showTasks()
    await mock.flush()
    const expandedTasksRendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const expandedTasksCard = tasksCardOf(expandedTasksRendered) as GuiNode
    expect(taskRowsOf(expandedTasksCard).map((row) => row.props?.key)).toEqual(sortedTaskIds)
    const taskCollapse = findNode(expandedTasksCard, "button")
    expect(taskCollapse?.props).toMatchObject({ text: "Collapse", variant: "ghost", size: "small" })
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(getTeamBeforeTaskToggles)
    const hideTasks = taskCollapse?.props?.onPress
    expect(typeof hideTasks).toBe("function")
    if (typeof hideTasks === "function") hideTasks()
    await mock.flush()
    const collapsedTasksRendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const collapsedTasksCard = tasksCardOf(collapsedTasksRendered) as GuiNode
    expect(taskRowsOf(collapsedTasksCard).map((row) => row.props?.key)).toEqual(sortedTaskIds.slice(0, 10))
    expect(findNode(collapsedTasksCard, "button")?.props).toMatchObject({ text: "Show 2 more" })
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(getTeamBeforeTaskToggles)
  })

  test("a Team RPC failure renders the error text with Refresh and does not loop the render", async () => {
    const directory = path.join(ROOT, "work", "gui-team-error")
    const mock = guiMock({ dictionary, directory })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.failNextTeam()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(rendered).toMatchObject({
      kind: "col",
      props: { w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 },
    })
    const errorText = collectNodes(rendered, "text").find((node) => node.text === "RPC unavailable")
    expect(errorText?.props).toMatchObject({ color: "status-danger" })
    expect(findNode(rendered, "button")?.props).toMatchObject({ text: "Refresh" })
    const count = mock.calls.filter((call) => call.method === "getTeam").length
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(count)
  })

  test("a forced mode reload during an in-flight setMode does not wedge busy; state updates and the next switch works", async () => {
    const directory = path.join(ROOT, "work", "gui-busy-race")
    const mock = guiMock({ dictionary, directory })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    const initial = mock.pill?.show({ sessionId: "ses_gui", directory })
    const rows = initial?.rows as { id: string; run: () => void }[]
    const gate = mock.deferNext("setMode")
    rows.find((row) => row.id === "team")?.run()
    await mock.flush()
    // setMode is in flight; a forced loadMode (reconnect) arrives during it.
    mock.triggerConnected()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(1)
    gate.release()
    await mock.flush()
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · team")
    expect(mock.calls.filter((call) => call.method === "getMode").length).toBe(2)
    expect(mock.calls.filter((call) => call.method === "setMode")).toHaveLength(1)
    // busy was reset in finally: another switch is accepted.
    const storedRows = mock.pill?.show({ sessionId: "ses_gui", directory })?.rows as { id: string; run: () => void }[]
    storedRows.find((row) => row.id === "full")?.run()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "setMode")).toHaveLength(2)
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
  })

  test("a forced mode reload during an in-flight getMode is not lost and applies the newest state", async () => {
    const directory = path.join(ROOT, "work", "gui-loadmode-pending")
    const mock = guiMock({ dictionary, directory })
    const first = mock.deferNext("getMode")
    const second = mock.deferNext("getMode")
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(1)
    mock.state[directory] = { mode: "team", source: "stored", configuredMode: "light" }
    mock.triggerConnected()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(1)
    first.release()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(2)
    mock.state[directory] = { mode: "full", source: "stored", configuredMode: "light" }
    second.release()
    await mock.flush()
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
  })

  test("a forced team reload during an in-flight getTeam reruns and shows the fresh board", async () => {
    const directory = path.join(ROOT, "work", "gui-team-pending")
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: activeBoard } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    const first = mock.deferNext("getTeam")
    const second = mock.deferNext("getTeam")
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(1)
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.teamChanged")
      ?.callback({
        type: "rpc.orchestrator.uni.teamChanged",
        directory,
        data: { sessionID: "ses_gui" },
      })
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(1)
    first.release()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(2)
    mock.setTeamBoard("ses_gui", {
      ...activeBoard,
      tasks: [{ ...activeBoard.tasks[0], subject: "Fresh task" }, activeBoard.tasks[1]],
    })
    second.release()
    await mock.flush()
    expect(textValues(mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode)).toContain(
      "Fresh task",
    )
  })

  test("events carry the workspace in event.location.directory: only the matching directory is updated", async () => {
    const dirA = path.join(ROOT, "work", "gui-ws-a")
    const dirB = path.join(ROOT, "work", "gui-ws-b")
    const boardA = {
      ...activeBoard,
      root: "ses_a",
      total: 1,
      tasks: [{ ...activeBoard.tasks[0], id: "task-a", subject: "Board A" }],
    }
    const boardB = {
      ...activeBoard,
      root: "ses_b",
      total: 1,
      tasks: [{ ...activeBoard.tasks[0], id: "task-b", subject: "Board B" }],
    }
    const mock = guiMock({ dictionary, directory: dirA, teamBoards: { ses_a: boardA, ses_b: boardB } })
    mock.state[dirB] = { mode: "team", source: "stored", configuredMode: "light" }
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.pill?.show({ sessionId: "ses_a", directory: dirA })
    mock.pill?.show({ sessionId: "ses_b", directory: dirB })
    await mock.flush()
    expect(mock.pill?.show({ sessionId: "ses_a", directory: dirA })?.label).toBe("Uni · light")
    expect(mock.pill?.show({ sessionId: "ses_b", directory: dirB })?.label).toBe("Uni · team")
    mock.state[dirB] = { mode: "full", source: "config", configuredMode: "light" }
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        location: { directory: dirB },
        data: { mode: "full", source: "config", configuredMode: "light" },
      })
    expect(mock.pill?.show({ sessionId: "ses_a", directory: dirA })?.label).toBe("Uni · light")
    expect(mock.pill?.show({ sessionId: "ses_b", directory: dirB })?.label).toBe("Uni · full")
    mock.panel?.render(mock.view, { sessionId: "ses_a", directory: dirA })
    mock.panel?.render(mock.view, { sessionId: "ses_b", directory: dirB })
    await mock.flush()
    const teamCalls = () => mock.calls.filter((call) => call.method === "getTeam")
    expect(teamCalls()).toHaveLength(2)
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.teamChanged")
      ?.callback({
        type: "rpc.orchestrator.uni.teamChanged",
        location: { directory: dirB },
        data: { sessionID: "ses_b" },
      })
    await mock.flush()
    expect(teamCalls()).toHaveLength(3)
    expect(teamCalls().at(-1)).toMatchObject({ input: { sessionID: "ses_b" }, options: { directory: dirB } })
    expect(textValues(mock.panel?.render(mock.view, { sessionId: "ses_a", directory: dirA }) as GuiNode)).toContain(
      "Board A",
    )
    expect(textValues(mock.panel?.render(mock.view, { sessionId: "ses_b", directory: dirB }) as GuiNode)).toContain(
      "Board B",
    )
  })

  test("a refresh failure stays visible over the cached Team board and cached mode state", async () => {
    const directory = path.join(ROOT, "work", "gui-cached-error")
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: activeBoard } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.failNextGet()
    mock.triggerConnected()
    await mock.flush()
    const settings = mock.setting?.render(mock.view) as GuiNode
    expect(findNode(settings, "segmented")?.props).toMatchObject({ value: "light" })
    const modeError = collectNodes(settings, "text").find((node) => node.text === "RPC unavailable")
    expect(modeError?.props).toMatchObject({ color: "status-danger" })
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · light")

    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const loaded = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(textValues(loaded)).toContain("Audit the parser")
    mock.failNextTeam()
    const refresh = findNode(loaded, "button")
    const onRefresh = refresh?.props?.onPress
    expect(typeof onRefresh).toBe("function")
    if (typeof onRefresh === "function") onRefresh()
    await mock.flush()
    const failed = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    expect(textValues(failed)).toContain("RPC unavailable")
    expect(textValues(failed)).toContain("Audit the parser")
    const teamError = collectNodes(failed, "text").find((node) => node.text === "RPC unavailable")
    expect(teamError?.props).toMatchObject({ color: "status-danger" })
  })

  test("deep envelopes and malformed task entries never break the GUI", async () => {
    const deepDir = path.join(ROOT, "work", "gui-deep")
    const deepMock = guiMock({ dictionary, directory: deepDir })
    deepMock.setModeEnvelope("deep")
    loadGuiPlugin()(deepMock.ctx)
    await deepMock.flush()
    const settings = deepMock.setting?.render(deepMock.view) as GuiNode
    const deepError = collectNodes(settings, "text").find((node) => node.text === dictionary["error.unavailable"])
    expect(deepError?.props).toMatchObject({ color: "status-danger" })
    expect(deepMock.pill?.show({ sessionId: "ses_gui", directory: deepDir })).toBeNull()

    const badDir = path.join(ROOT, "work", "gui-bad-tasks")
    const malformed = {
      ...activeBoard,
      tasks: [
        null,
        { id: "broken" },
        { ...activeBoard.tasks[0], subject: "Valid task", blockedBy: null, evidence: "nope" },
        42,
      ],
    }
    const mock = guiMock({ dictionary, directory: badDir, teamBoards: { ses_gui: malformed } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory: badDir })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory: badDir }) as GuiNode
    const texts = textValues(rendered)
    expect(texts).toContain("Valid task")
    expect(texts).not.toContain("broken")
    const taskCard = collectNodes(rendered, "row").find((node) => node.props?.key === "task-1")
    expect(taskCard).toBeDefined()
    expect(collectNodes(taskCard as GuiNode, "pill")).toEqual([])
    expect(textValues(taskCard as GuiNode)).toEqual(["task-1", "Valid task", "lead", "in progress"])
    expect(taskCard?.props?.help).toBe(
      "Reproduce the defect and fix it\nOwner: lead\nrev 2\nwrite scopes: lib/parser\nlease expired; evidence required",
    )
  })

  test("Team RPC failures without a message fall back to the Team-specific locale key", async () => {
    const directory = path.join(ROOT, "work", "gui-team-key")
    const mock = guiMock({ dictionary, directory })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.failNextTeamEmpty()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const text = collectNodes(rendered, "text").find((node) => node.text === dictionary["error.teamUnavailable"])
    expect(text?.props).toMatchObject({ color: "status-danger" })
    expect(dictionary["error.teamUnavailable"]).not.toBe(dictionary["error.unavailable"])
  })

  test("a hung getMode RPC times out: loading resets, the error shows and a forced reload works", async () => {
    const directory = path.join(ROOT, "work", "gui-hung-get")
    const mock = guiMock({ dictionary, directory })
    mock.deferNext("getMode")
    await withFastGuiRpcTimeout(async () => {
      loadGuiPlugin()(mock.ctx)
      await sleep(40)
      await mock.flush()
      expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(1)
      expect(mock.calls[0]?.options).toEqual({ directory, timeout: 10 })
      expect(mock.pill?.show({ sessionId: "ses_gui", directory })).toBeNull()
      const rendered = mock.setting?.render(mock.view) as GuiNode
      const errorText = collectNodes(rendered, "text").find((node) => node.text === dictionary["error.unavailable"])
      expect(errorText?.props).toMatchObject({ color: "status-danger" })
      mock.triggerConnected()
      await mock.flush()
      expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(2)
      expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · light")
    })
  })

  test("a hung setMode RPC times out: busy resets, the error toast shows and the next switch works", async () => {
    const directory = path.join(ROOT, "work", "gui-hung-set")
    const mock = guiMock({ dictionary, directory })
    await withFastGuiRpcTimeout(async () => {
      loadGuiPlugin()(mock.ctx)
      await mock.flush()
      const initial = mock.pill?.show({ sessionId: "ses_gui", directory })
      const rows = initial?.rows as { id: string; run: () => void }[]
      mock.deferNext("setMode")
      rows.find((row) => row.id === "team")?.run()
      await mock.flush()
      await sleep(40)
      await mock.flush()
      expect(mock.calls.filter((call) => call.method === "setMode")).toHaveLength(1)
      expect(mock.toasts.at(-1)).toEqual([dictionary["toast.failed"], dictionary["error.unavailable"]])
      expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · light")
      const rendered = mock.setting?.render(mock.view) as GuiNode
      const errorText = collectNodes(rendered, "text").find((node) => node.text === dictionary["error.unavailable"])
      expect(errorText?.props).toMatchObject({ color: "status-danger" })
      const storedRows = mock.pill?.show({ sessionId: "ses_gui", directory })?.rows as { id: string; run: () => void }[]
      storedRows.find((row) => row.id === "team")?.run()
      await mock.flush()
      expect(mock.calls.filter((call) => call.method === "setMode")).toHaveLength(2)
      expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · team")
    })
  })

  test("a hung getTeam RPC times out: loading resets, the error and Refresh show, refresh reloads", async () => {
    const directory = path.join(ROOT, "work", "gui-hung-team")
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: activeBoard } })
    await withFastGuiRpcTimeout(async () => {
      loadGuiPlugin()(mock.ctx)
      await mock.flush()
      mock.deferNext("getTeam")
      mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
      await mock.flush()
      expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(1)
      expect(mock.calls.find((call) => call.method === "getTeam")?.options).toEqual({
        directory,
        timeout: 10,
      })
      await sleep(40)
      await mock.flush()
      const failed = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
      const errorText = collectNodes(failed, "text").find((node) => node.text === dictionary["error.teamUnavailable"])
      expect(errorText?.props).toMatchObject({ color: "status-danger" })
      const refresh = findNode(failed, "button")
      expect(refresh?.props).toMatchObject({ text: "Refresh" })
      const onRefresh = refresh?.props?.onPress
      expect(typeof onRefresh).toBe("function")
      if (typeof onRefresh === "function") onRefresh()
      await mock.flush()
      expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(2)
      const loaded = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
      expect(textValues(loaded)).toContain("Audit the parser")
    })
  })

  test("Composer.Submitted defers the mode reload through task.wait(0.5), not task.delay(500)", async () => {
    const directory = path.join(ROOT, "work", "gui-composer-wait")
    const waits: number[] = []
    const delays: number[] = []
    const pendingWaits: (() => void)[] = []
    const originalTask = (globalThis as { task?: unknown }).task
    ;(globalThis as { task?: unknown }).task = {
      spawn: (callback: () => Promise<void>) => {
        void Promise.resolve()
          .then(callback)
          .catch(() => undefined)
      },
      wait: (seconds: number) => {
        waits.push(seconds)
        return new Promise<void>((resolve) => {
          pendingWaits.push(resolve)
        })
      },
      delay: (seconds: number) => {
        delays.push(seconds)
        return { id: "task-handle" }
      },
    }
    try {
      const mock = guiMock({ dictionary, directory })
      loadGuiPlugin()(mock.ctx)
      await mock.flush()
      expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · light")
      const initialGets = mock.calls.filter((call) => call.method === "getMode").length
      mock.state[directory] = { mode: "team", source: "stored", configuredMode: "light" }
      mock.triggerSubmitted()
      await mock.flush()
      expect(waits).toEqual([0.5])
      expect(delays).toEqual([])
      expect(pendingWaits).toHaveLength(1)
      expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(initialGets)
      pendingWaits.shift()?.()
      await mock.flush()
      expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(initialGets + 1)
      expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · team")

      // A reload that fails after the wait shows the RPC error over the cached state.
      mock.state[directory] = { mode: "full", source: "stored", configuredMode: "light" }
      mock.failNextGet()
      mock.triggerSubmitted()
      await mock.flush()
      expect(waits).toEqual([0.5, 0.5])
      expect(pendingWaits).toHaveLength(1)
      pendingWaits.shift()?.()
      await mock.flush()
      expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · team")
      const settings = mock.setting?.render(mock.view) as GuiNode
      const errorText = collectNodes(settings, "text").find((node) => node.text === "RPC unavailable")
      expect(errorText?.props).toMatchObject({ color: "status-danger" })
    } finally {
      if (originalTask === undefined) delete (globalThis as { task?: unknown }).task
      else (globalThis as { task?: unknown }).task = originalTask
    }
  })

  test("Composer.Submitted without a host task falls back to the 500 ms setTimeout reload", async () => {
    const directory = path.join(ROOT, "work", "gui-composer-fallback")
    const mock = guiMock({ dictionary, directory })
    const originalTask = (globalThis as { task?: unknown }).task
    delete (globalThis as { task?: unknown }).task
    const originalSetTimeout = globalThis.setTimeout
    const scheduled: number[] = []
    globalThis.setTimeout = ((handler: (...args: unknown[]) => void, timeout?: number, ...args: unknown[]) => {
      scheduled.push(timeout ?? 0)
      // Keep the test fast while recording the delay the GUI requested.
      const delay = timeout === 500 ? 20 : timeout
      return originalSetTimeout(handler, delay, ...args)
    }) as typeof setTimeout
    try {
      loadGuiPlugin()(mock.ctx)
      await mock.flush()
      const initialGets = mock.calls.filter((call) => call.method === "getMode").length
      mock.state[directory] = { mode: "full", source: "stored", configuredMode: "light" }
      mock.triggerSubmitted()
      await mock.flush()
      expect(scheduled).toContain(500)
      expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(initialGets)
      await sleep(40)
      await mock.flush()
      expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(initialGets + 1)
      expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
    } finally {
      globalThis.setTimeout = originalSetTimeout
      if (originalTask === undefined) delete (globalThis as { task?: unknown }).task
      else (globalThis as { task?: unknown }).task = originalTask
    }
  })
})
