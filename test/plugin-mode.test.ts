/**
 * Unit tests for per-session plugin modes: option/storage helpers, root-tree
 * inheritance, the serialized mode store, the session-aware RPC contract and
 * the Desktop GUI part executed against a mocked host.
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
  LEGACY_MODE_STORAGE_KEY_PREFIX,
  MODE_SESSION_ID_MAX_LENGTH,
  MODE_STORAGE_KEY_PREFIX,
  type ModeState,
  type ModeStorage,
  modeSessionIDError,
  parsePluginMode,
  parseStoredModeRecord,
  readModeOptions,
  readStoredSessionMode,
  sessionModeStorageKey,
  storedModeRecord,
} from "../lib/plugin-mode"
import { safeJson } from "../lib/session-budget"
import { MAX_KNOWN_MODE_ENTRIES } from "../lib/session-mode"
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

function fakeIndex(entries: Record<string, string> = {}): {
  rootOf: (sessionID: string) => string
  parentOf: (sessionID: string) => string | undefined
} {
  const map = new Map(Object.entries(entries))
  return {
    rootOf: (sessionID: string) => {
      const chain: string[] = [sessionID]
      const positions = new Map<string, number>([[sessionID, 0]])
      let current = sessionID
      for (let depth = 0; depth < 64; depth += 1) {
        const parent = map.get(current)
        if (parent === undefined || parent === "") return current
        const seenAt = positions.get(parent)
        if (seenAt !== undefined) return chain.slice(seenAt).reduce((min, id) => (id < min ? id : min))
        chain.push(parent)
        positions.set(parent, chain.length - 1)
        current = parent
      }
      return current
    },
    parentOf: (sessionID: string) => {
      const parent = map.get(sessionID)
      return parent === undefined || parent === "" ? undefined : parent
    },
  }
}

function controllerWith(
  store: ModeStorage,
  options: {
    readonly configuredMode?: "light" | "team" | "full"
    readonly timeoutMs?: number
    readonly index?: Record<string, string>
    readonly sessionGet?: (input: { readonly sessionID: string }) => Promise<unknown>
  } = {},
) {
  const warnings: string[] = []
  const events: ModeState[] = []
  const controller = createModeController({
    storage: store,
    configuredMode: options.configuredMode ?? "light",
    ...(options.index === undefined ? {} : { sessionIndex: fakeIndex(options.index) }),
    ...(options.sessionGet === undefined ? {} : { sessionGet: options.sessionGet }),
    warn: (message) => warnings.push(message),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
  })
  controller.setOnChange((state) => {
    events.push(state)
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

  test("mode storage keys are per root session, path-safe and use the v2/session prefix", () => {
    const left = "ses_left/with:odd\\chars"
    const right = "ses_right"
    const keyLeft = sessionModeStorageKey(left)
    expect(MODE_STORAGE_KEY_PREFIX).toBe("orchestrator.uni/plugin-mode/v2/session/")
    expect(LEGACY_MODE_STORAGE_KEY_PREFIX).toBe("orchestrator.uni/plugin-mode/v1/")
    expect(keyLeft.startsWith(MODE_STORAGE_KEY_PREFIX)).toBe(true)
    expect(keyLeft).not.toBe(sessionModeStorageKey(right))
    expect(keyLeft).toBe(sessionModeStorageKey("ses_left/with:odd\\chars"))
    expect(keyLeft).toBe(`${MODE_STORAGE_KEY_PREFIX}${encodeURIComponent(left).replace(/%2F/gi, "%2F")}`)
    const segment = keyLeft.slice(MODE_STORAGE_KEY_PREFIX.length)
    expect(segment).not.toContain("/")
    expect(segment).not.toContain(":")
    expect(segment).not.toContain("\\")
    expect(MODE_SESSION_ID_MAX_LENGTH).toBe(512)
    expect(modeSessionIDError("ses_ok")).toBeUndefined()
    expect(modeSessionIDError("")).toContain("non-empty")
    expect(modeSessionIDError("x".repeat(513))).toContain("at most 512")
  })

  test("stored records are validated strictly as version 2", () => {
    expect(storedModeRecord("team")).toEqual({ version: 2, mode: "team" })
    expect(parseStoredModeRecord({ version: 2, mode: "team" })).toBe("team")
    expect(parseStoredModeRecord({ version: 2, mode: " TEAM " })).toBe("team")
    for (const raw of [
      undefined,
      null,
      "team",
      { mode: "team" },
      { version: 1, mode: "team" },
      { version: 2, mode: "turbo" },
      { version: 2 },
    ]) {
      expect(parseStoredModeRecord(raw)).toBeUndefined()
    }
  })

  test("readStoredSessionMode reads v2 session keys, ignores legacy v1 location keys and fails open", async () => {
    const store = memoryStorage()
    const sessionID = "ses_read"
    expect(await readStoredSessionMode(undefined, sessionID)).toBeUndefined()
    expect(await readStoredSessionMode(store, sessionID)).toBeUndefined()

    // Legacy per-directory v1 keys are ignored on purpose.
    await (store.set as (key: string, value: unknown) => Promise<void>)(
      `${LEGACY_MODE_STORAGE_KEY_PREFIX}${encodeURIComponent(path.join(ROOT, "work"))}`,
      { version: 1, mode: "full" },
    )
    expect(await readStoredSessionMode(store, sessionID)).toBeUndefined()

    await store.set?.(sessionModeStorageKey(sessionID), storedModeRecord("full"))
    expect(await readStoredSessionMode(store, sessionID)).toBe("full")

    const warnings: string[] = []
    await (store.set as (key: string, value: unknown) => Promise<void>)(sessionModeStorageKey(sessionID), {
      version: 9,
      mode: "full",
    })
    expect(await readStoredSessionMode(store, sessionID, (message: string) => warnings.push(message))).toBeUndefined()
    expect(warnings.some((line) => line.includes("stored value") && line.includes("invalid"))).toBe(true)

    const failing: ModeStorage = {
      get: async () => {
        throw new Error("storage offline")
      },
    }
    warnings.length = 0
    expect(await readStoredSessionMode(failing, sessionID, (message: string) => warnings.push(message))).toBeUndefined()
    expect(
      warnings.some((line) => line.includes("cannot read the stored mode") && line.includes("storage offline")),
    ).toBe(true)

    const hanging: ModeStorage = { get: () => new Promise<never>(() => {}) }
    warnings.length = 0
    const started = Date.now()
    expect(
      await readStoredSessionMode(hanging, sessionID, (message: string) => warnings.push(message), 30),
    ).toBeUndefined()
    expect(Date.now() - started).toBeLessThan(1000)
    expect(warnings.some((line) => line.includes("cannot read the stored mode"))).toBe(true)
  })
})

describe("per-session mode controller and root inheritance", () => {
  test("defaults come from options.mode for every session and expose the full service API", async () => {
    const store = memoryStorage()
    const { controller } = controllerWith(store, { configuredMode: "team" })
    expect(await controller.state("ses_a")).toEqual({
      mode: "team",
      source: "config",
      configuredMode: "team",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    expect(await controller.getSessionModeState("ses_a")).toEqual(await controller.state("ses_a"))
    expect(await controller.effectiveModeFor("ses_a")).toBe("team")
    expect(await controller.resolve("ses_a")).toBe("team")
    expect(await controller.resolveSessionRoot("ses_a")).toBe("ses_a")
    await controller.invalidate("ses_a")
    await controller.dispose()
    await controller.dispose()
  })

  test("setMode stores a v2 override on one root session and never changes another session", async () => {
    const store = memoryStorage()
    const { controller, events } = controllerWith(store, { configuredMode: "light" })
    const next = await controller.setMode("ses_a", "team")
    expect(next).toEqual({
      mode: "team",
      source: "stored",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    expect(store.map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
    expect(await controller.state("ses_b")).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_b",
      rootID: "ses_b",
    })
    expect(events).toEqual([next])

    // Repeated same choice keeps the stored source without a duplicate event.
    expect(await controller.setMode("ses_a", "team")).toEqual(next)
    expect(events).toHaveLength(1)

    expect(await controller.setMode("ses_b", "full")).toMatchObject({ mode: "full", source: "stored" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    expect(events).toHaveLength(2)

    expect(await controller.resetMode("ses_a")).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    expect(store.map.has(sessionModeStorageKey("ses_a"))).toBe(false)
    expect(await controller.state("ses_b")).toMatchObject({ mode: "full", source: "stored" })
    expect(events).toHaveLength(3)
  })

  test("setting the configured mode still persists source=stored and emits a source change", async () => {
    const store = memoryStorage()
    const { controller, events } = controllerWith(store, { configuredMode: "light" })
    expect(await controller.setMode("ses_a", "light")).toEqual({
      mode: "light",
      source: "stored",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    expect(store.map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "light" })
    expect(events).toHaveLength(1)
    // Reset without override is a no-op and works even without remove.
    const noRemove: ModeStorage = {
      get: async (key) => store.map.get(key),
      set: async (key, value) => {
        store.map.set(key, value)
      },
    }
    const { controller: resetOnly } = controllerWith(noRemove, { configuredMode: "light" })
    expect(await resetOnly.resetMode("ses_never_stored")).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_never_stored",
      rootID: "ses_never_stored",
    })
  })

  test("root-tree inheritance: child set writes the root key and siblings/descendants inherit", async () => {
    const store = memoryStorage()
    const { controller } = controllerWith(store, {
      configuredMode: "light",
      index: { ses_child: "ses_root", ses_grand: "ses_child", ses_sibling: "ses_root" },
    })
    expect(await controller.resolveSessionRoot("ses_grand")).toBe("ses_root")
    expect(await controller.setMode("ses_child", "team")).toEqual({
      mode: "team",
      source: "stored",
      configuredMode: "light",
      sessionID: "ses_child",
      rootID: "ses_root",
    })
    expect(store.map.has(sessionModeStorageKey("ses_root"))).toBe(true)
    expect(store.map.has(sessionModeStorageKey("ses_child"))).toBe(false)
    for (const sessionID of ["ses_root", "ses_child", "ses_grand", "ses_sibling"]) {
      expect(await controller.state(sessionID)).toEqual({
        mode: "team",
        source: "stored",
        configuredMode: "light",
        sessionID,
        rootID: "ses_root",
      })
      expect(await controller.effectiveModeFor(sessionID)).toBe("team")
    }
    // A new root session still starts from options.mode.
    expect(await controller.state("ses_new")).toMatchObject({ mode: "light", source: "config" })
    expect(await controller.resetMode("ses_grand")).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_grand",
      rootID: "ses_root",
    })
    expect(store.map.has(sessionModeStorageKey("ses_root"))).toBe(false)
    expect(await controller.state("ses_root")).toMatchObject({ mode: "light", source: "config" })
  })

  test("bounded session.get fallback resolves parents missing from the index, cuts cycles and fails open", async () => {
    const store = memoryStorage()
    const parents: Record<string, string | undefined> = {
      ses_unknown: "ses_parent",
      ses_parent: "ses_top",
      ses_top: undefined,
      ses_cycle_a: "ses_cycle_b",
      ses_cycle_b: "ses_cycle_a",
    }
    const { controller, warnings } = controllerWith(store, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => {
        const parentID = parents[sessionID]
        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
      },
    })
    expect(await controller.resolveSessionRoot("ses_unknown")).toBe("ses_top")
    await controller.setMode("ses_unknown", "full")
    expect(store.map.has(sessionModeStorageKey("ses_top"))).toBe(true)
    expect(await controller.effectiveModeFor("ses_unknown")).toBe("full")
    const cycleRoot = await controller.resolveSessionRoot("ses_cycle_a")
    expect(["ses_cycle_a", "ses_cycle_b"]).toContain(cycleRoot)

    const failing = controllerWith(store, {
      configuredMode: "light",
      sessionGet: async () => {
        throw new Error("session store offline")
      },
    })
    expect(await failing.controller.resolveSessionRoot("ses_orphan")).toBe("ses_orphan")
    expect(await failing.controller.effectiveModeFor("ses_orphan")).toBe("light")
    expect(failing.warnings.length).toBeGreaterThan(0)
    expect(warnings).toEqual([])
  })

  test("missing storage makes set fail closed but leaves reads/config and no-op reset usable", async () => {
    const { controller } = controllerWith(undefined as unknown as ModeStorage)
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("plugin storage is unavailable")
    expect(await controller.resetMode("ses_a")).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
  })

  test("setMode needs only set; resetting a stored override fails closed without remove", async () => {
    const map = new Map<string, unknown>()
    const partial: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        map.set(key, value)
      },
    }
    const { controller } = controllerWith(partial, { configuredMode: "light" })
    expect(await controller.setMode("ses_a", "team")).toMatchObject({ mode: "team", source: "stored" })
    await expect(controller.resetMode("ses_a")).rejects.toThrow("cannot be reset")
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
  })

  test("a failing storage write keeps the previous mode and emits nothing", async () => {
    const store = memoryStorage()
    const { controller, events } = controllerWith(store, { configuredMode: "light" })
    const failing: ModeStorage = {
      get: store.get,
      set: async () => {
        throw new Error("storage offline")
      },
      remove: store.remove,
    }
    const { controller: failingController, events: failingEvents } = controllerWith(failing, {
      configuredMode: "light",
    })
    await expect(failingController.setMode("ses_a", "team")).rejects.toThrow("storage offline")
    expect(await failingController.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    expect(failingEvents).toEqual([])
    expect(events).toEqual([])
  })

  test("concurrent switches are serialized, invalid modes reject and listener failures are warned", async () => {
    const store = memoryStorage()
    const map = store.map
    const releases: (() => void)[] = []
    const slow: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        await new Promise<void>((resolve) => {
          releases.push(() => {
            map.set(key, value)
            resolve()
          })
        })
      },
      remove: async (key) => {
        map.delete(key)
      },
    }
    const warnings: string[] = []
    const events: ModeState[] = []
    const controller = createModeController({
      storage: slow,
      configuredMode: "light",
      warn: (message) => warnings.push(message),
    })
    controller.setOnChange((state) => {
      events.push(state)
      throw new Error("listener exploded")
    })
    const first = controller.setMode("ses_a", "team")
    const second = controller.setMode("ses_a", "full")
    await sleep(10)
    expect(releases).toHaveLength(1)
    releases.shift()?.()
    await sleep(10)
    expect(releases).toHaveLength(1)
    releases.shift()?.()
    expect((await first).mode).toBe("team")
    expect((await second).mode).toBe("full")
    expect(events.map((event) => event.mode)).toEqual(["team", "full"])
    expect(warnings.some((line) => line.includes("listener failed"))).toBe(true)

    await expect(controller.setMode("ses_a", "turbo")).rejects.toThrow('unknown plugin mode: "turbo"')
    // Controller is usable after the listener failure; invalid mode changed nothing.
    expect((await controller.state("ses_a")).mode).toBe("full")
  })

  test("a hung storage write is bounded and a late timed-out write is reconciled to the previous choice", async () => {
    const map = new Map<string, unknown>()
    let release: (() => void) | undefined
    let first = true
    const lateStore: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        if (first) {
          first = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.set(key, value)
              resolve()
            }
          })
          return
        }
        map.set(key, value)
      },
      remove: async (key) => {
        map.delete(key)
      },
    }
    const { controller } = controllerWith(lateStore, { configuredMode: "light", timeoutMs: 25 })
    const started = Date.now()
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    expect(Date.now() - started).toBeLessThan(1000)
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    release?.()
    await sleep(30)
    // The late write is reconciled back to the logical previous state (no override).
    expect(map.has(sessionModeStorageKey("ses_a"))).toBe(false)

    const hanging: ModeStorage = {
      get: async () => undefined,
      set: () => new Promise<never>(() => {}),
      remove: async () => {},
    }
    const { controller: hungController } = controllerWith(hanging, { configuredMode: "light", timeoutMs: 20 })
    const hungStarted = Date.now()
    await expect(hungController.setMode("ses_b", "team")).rejects.toThrow("timed out")
    expect(Date.now() - hungStarted).toBeLessThan(1000)
  })

  test("a timed-out remove reconciles back to the previous stored override", async () => {
    const map = new Map<string, unknown>([[sessionModeStorageKey("ses_a"), storedModeRecord("full")]])
    let release: (() => void) | undefined
    let first = true
    const store: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        map.set(key, value)
      },
      remove: async (key) => {
        if (first) {
          first = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.delete(key)
              resolve()
            }
          })
          return
        }
        map.delete(key)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    await expect(controller.resetMode("ses_a")).rejects.toThrow("timed out")
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    release?.()
    await sleep(30)
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "full" })
  })

  test("I1: a reconcile after a timed-out set never rolls back a newer successful switch", async () => {
    const map = new Map<string, unknown>()
    let release: (() => void) | undefined
    let first = true
    const lateStore: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        if (first) {
          first = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.set(key, value)
              resolve()
            }
          })
          return
        }
        map.set(key, value)
      },
      remove: async (key) => {
        map.delete(key)
      },
    }
    const { controller, events } = controllerWith(lateStore, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    const full = await controller.setMode("ses_a", "full")
    expect(full).toMatchObject({ mode: "full", source: "stored", sessionID: "ses_a", rootID: "ses_a" })
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "full" })
    // The late raw write from the timed-out call lands after the newer choice.
    release?.()
    await sleep(40)
    // Reconcile re-asserts the current logical choice, never the stale snapshot.
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored", rootID: "ses_a" })
    expect(events.map((event) => event.mode)).toEqual(["full"])
    const reloaded = controllerWith(lateStore, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({
      mode: "full",
      source: "stored",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
  })

  test("I1: a timed-out reset never rolls back a newer successful set", async () => {
    const map = new Map<string, unknown>([[sessionModeStorageKey("ses_a"), storedModeRecord("full")]])
    let release: (() => void) | undefined
    let firstRemove = true
    const store: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        map.set(key, value)
      },
      remove: async (key) => {
        if (firstRemove) {
          firstRemove = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.delete(key)
              resolve()
            }
          })
          return
        }
        map.delete(key)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    await expect(controller.resetMode("ses_a")).rejects.toThrow("timed out")
    const team = await controller.setMode("ses_a", "team")
    expect(team).toMatchObject({ mode: "team", source: "stored", rootID: "ses_a" })
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
    // The late remove deletes the key; reconcile restores the newer team choice.
    release?.()
    await sleep(40)
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({
      mode: "team",
      source: "stored",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
  })

  test("I1: reconcile of one root leaves another root's mode untouched", async () => {
    const map = new Map<string, unknown>()
    const releases: { a?: () => void } = {}
    const slow: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        if (key === sessionModeStorageKey("ses_a") && releases.a === undefined) {
          await new Promise<void>((resolve) => {
            releases.a = () => {
              map.set(key, value)
              resolve()
            }
          })
          return
        }
        map.set(key, value)
      },
      remove: async (key) => {
        map.delete(key)
      },
    }
    const { controller } = controllerWith(slow, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    await controller.setMode("ses_b", "full")
    releases.a?.()
    await sleep(40)
    // Root A reconciles back to its previous state (no override); root B keeps its stored choice.
    expect(map.has(sessionModeStorageKey("ses_a"))).toBe(false)
    expect(map.get(sessionModeStorageKey("ses_b"))).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    expect(await controller.state("ses_b")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("I1: a timed-out write that settles after dispose is not reconciled", async () => {
    const map = new Map<string, unknown>()
    let release: (() => void) | undefined
    let writes = 0
    const slow: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        writes += 1
        await new Promise<void>((resolve) => {
          release = () => {
            map.set(key, value)
            resolve()
          }
        })
      },
      remove: async (key) => {
        writes += 1
        map.delete(key)
      },
    }
    const { controller } = controllerWith(slow, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    await controller.dispose()
    release?.()
    await sleep(40)
    expect(writes).toBe(1)
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
  })

  test("dispose blocks later switches and queued operations; invalidate drops cached reads", async () => {
    const store = memoryStorage()
    const { controller } = controllerWith(store, { configuredMode: "light" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    await store.set?.(sessionModeStorageKey("ses_a"), storedModeRecord("team"))
    // Cached no-override result stays until invalidated.
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    controller.invalidate("ses_a")
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    await controller.dispose()
    await controller.dispose()
    await expect(controller.setMode("ses_a", "full")).rejects.toThrow("disposed")
    await expect(controller.resetMode("ses_a")).rejects.toThrow("disposed")
    expect(await controller.effectiveModeFor("ses_a")).toBe("team")
  })

  test("I3: storage read errors are not cached; a later read restores the stored mode", async () => {
    const store = memoryStorage()
    await store.set?.(sessionModeStorageKey("ses_a"), storedModeRecord("full"))
    let failGet = true
    const flaky: ModeStorage = {
      get: async (key) => {
        if (failGet) throw new Error("storage offline")
        return store.map.get(key)
      },
      set: store.set,
      remove: store.remove,
    }
    const { controller, warnings } = controllerWith(flaky, { configuredMode: "light" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    expect(warnings.some((line) => line.includes("cannot read the stored mode"))).toBe(true)
    failGet = false
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored", rootID: "ses_a" })
    expect(await controller.effectiveModeFor("ses_a")).toBe("full")
  })

  test("I3: a session.get error is not cached; retry discovers the parent and writes the root key", async () => {
    const store = memoryStorage()
    let fail = true
    const parents: Record<string, string | undefined> = { ses_child: "ses_root" }
    const { controller, warnings } = controllerWith(store, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => {
        if (fail) throw new Error("session store offline")
        const parentID = parents[sessionID]
        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
      },
    })
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_child")
    expect(warnings.length).toBeGreaterThan(0)
    fail = false
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_root")
    await controller.setMode("ses_child", "team")
    expect(store.map.has(sessionModeStorageKey("ses_root"))).toBe(true)
    expect(store.map.has(sessionModeStorageKey("ses_child"))).toBe(false)
    expect(await controller.state("ses_child")).toMatchObject({
      mode: "team",
      source: "stored",
      sessionID: "ses_child",
      rootID: "ses_root",
    })
  })

  test("I3: a child is never cached as a root when its root lookup fails", async () => {
    const store = memoryStorage()
    let failRoot = true
    const { controller } = controllerWith(store, {
      configuredMode: "light",
      index: { ses_child: "ses_root" },
      sessionGet: async ({ sessionID }) => {
        if (sessionID === "ses_root" && failRoot) throw new Error("root lookup timed out")
        return { id: sessionID }
      },
    })
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_root")
    failRoot = false
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_root")
    await controller.setMode("ses_child", "full")
    expect(store.map.has(sessionModeStorageKey("ses_root"))).toBe(true)
    expect(store.map.has(sessionModeStorageKey("ses_child"))).toBe(false)
    expect(await controller.state("ses_child")).toMatchObject({ mode: "full", rootID: "ses_root" })
  })

  test("I3: invalidate drops both the cached root and the root override of a child session", async () => {
    const store = memoryStorage()
    const { controller } = controllerWith(store, { configuredMode: "light", index: { ses_child: "ses_root" } })
    expect(await controller.state("ses_child")).toMatchObject({ mode: "light", rootID: "ses_root" })
    await store.set?.(sessionModeStorageKey("ses_root"), storedModeRecord("team"))
    expect(await controller.state("ses_child")).toMatchObject({ mode: "light", source: "config" })
    controller.invalidate("ses_child")
    expect(await controller.state("ses_child")).toMatchObject({
      mode: "team",
      source: "stored",
      sessionID: "ses_child",
      rootID: "ses_root",
    })
  })

  test("I4: a parent cycle resolves to one canonical root for every node", async () => {
    const store = memoryStorage()
    const { controller } = controllerWith(store, {
      configuredMode: "light",
      index: { ses_cycle_a: "ses_cycle_b", ses_cycle_b: "ses_cycle_a", ses_tail: "ses_cycle_a" },
    })
    expect(await controller.resolveSessionRoot("ses_cycle_a")).toBe("ses_cycle_a")
    expect(await controller.resolveSessionRoot("ses_cycle_b")).toBe("ses_cycle_a")
    expect(await controller.resolveSessionRoot("ses_tail")).toBe("ses_cycle_a")
    await controller.setMode("ses_cycle_b", "team")
    expect(store.map.has(sessionModeStorageKey("ses_cycle_a"))).toBe(true)
    expect(store.map.has(sessionModeStorageKey("ses_cycle_b"))).toBe(false)
    expect(await controller.state("ses_cycle_b")).toMatchObject({ mode: "team", rootID: "ses_cycle_a" })
    await controller.setMode("ses_cycle_a", "full")
    expect(store.map.get(sessionModeStorageKey("ses_cycle_a"))).toEqual({ version: 2, mode: "full" })
    expect(store.map.has(sessionModeStorageKey("ses_cycle_b"))).toBe(false)
    expect(await controller.state("ses_cycle_b")).toMatchObject({
      mode: "full",
      source: "stored",
      rootID: "ses_cycle_a",
    })
  })

  test("I4: a session.get parent cycle uses the same canonical root", async () => {
    const store = memoryStorage()
    const parents: Record<string, string> = { ses_cycle_b: "ses_cycle_a", ses_cycle_a: "ses_cycle_b" }
    const { controller } = controllerWith(store, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => ({ id: sessionID, parentID: parents[sessionID] }),
    })
    const rootA = await controller.resolveSessionRoot("ses_cycle_a")
    const rootB = await controller.resolveSessionRoot("ses_cycle_b")
    expect(rootA).toBe("ses_cycle_a")
    expect(rootB).toBe(rootA)
    expect(await controller.resolveSessionRoot("ses_cycle_a")).toBe("ses_cycle_a")
  })

  test("E4: reconcile after invalidate does not lose the target (timeout set → newer set → invalidate)", async () => {
    const map = new Map<string, unknown>()
    let release: (() => void) | undefined
    let first = true
    const lateStore: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        if (first) {
          first = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.set(key, value)
              resolve()
            }
          })
          return
        }
        map.set(key, value)
      },
      remove: async (key) => {
        map.delete(key)
      },
    }
    const { controller } = controllerWith(lateStore, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    await controller.setMode("ses_a", "full")
    // A session event (session.created with a parent) clears the read caches while the raw write is pending.
    controller.invalidate()
    release?.()
    await sleep(40)
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored", rootID: "ses_a" })
    const reloaded = controllerWith(lateStore, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("E4: reconcile after invalidate restores the captured previous snapshot when nothing newer happened", async () => {
    const map = new Map<string, unknown>([[sessionModeStorageKey("ses_a"), storedModeRecord("team")]])
    let release: (() => void) | undefined
    let first = true
    const lateStore: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        if (first) {
          first = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.set(key, value)
              resolve()
            }
          })
          return
        }
        map.set(key, value)
      },
      remove: async (key) => {
        map.delete(key)
      },
    }
    const { controller } = controllerWith(lateStore, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    await expect(controller.setMode("ses_a", "full")).rejects.toThrow("timed out")
    controller.invalidate()
    release?.()
    await sleep(40)
    // The late failed write is rolled back to the captured previous override (team).
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    const reloaded = controllerWith(lateStore, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
  })

  test("E4: no-override previous snapshot is restored after invalidate (late failed set cannot stick)", async () => {
    const map = new Map<string, unknown>()
    let release: (() => void) | undefined
    let first = true
    const lateStore: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        if (first) {
          first = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.set(key, value)
              resolve()
            }
          })
          return
        }
        map.set(key, value)
      },
      remove: async (key) => {
        map.delete(key)
      },
    }
    const { controller } = controllerWith(lateStore, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    controller.invalidate()
    release?.()
    await sleep(40)
    expect(map.has(sessionModeStorageKey("ses_a"))).toBe(false)
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    const reloaded = controllerWith(lateStore, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
  })

  test("E4: timeout reset → invalidate → late remove is reconciled back to the previous override", async () => {
    const map = new Map<string, unknown>([[sessionModeStorageKey("ses_a"), storedModeRecord("full")]])
    let release: (() => void) | undefined
    let firstRemove = true
    const store: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        map.set(key, value)
      },
      remove: async (key) => {
        if (firstRemove) {
          firstRemove = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.delete(key)
              resolve()
            }
          })
          return
        }
        map.delete(key)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    await expect(controller.resetMode("ses_a")).rejects.toThrow("timed out")
    controller.invalidate()
    release?.()
    await sleep(40)
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("I12: unknown previous (read error) never removes the existing key when the late raw write lands", async () => {
    const map = new Map<string, unknown>([[sessionModeStorageKey("ses_a"), storedModeRecord("full")]])
    let release: (() => void) | undefined
    let firstSet = true
    const store: ModeStorage = {
      get: async () => {
        throw new Error("storage offline")
      },
      set: async (key, value) => {
        if (firstSet) {
          firstSet = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.set(key, value)
              resolve()
            }
          })
          return
        }
        map.set(key, value)
      },
      remove: async (key) => {
        map.delete(key)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    controller.invalidate()
    release?.()
    await sleep(40)
    // The re-read still fails: storage is left as is (not deleted as "no override").
    expect(map.has(sessionModeStorageKey("ses_a"))).toBe(true)
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
  })

  test("I12: read error before timeout + rejected raw write re-reads and restores the existing full override", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>([[key, storedModeRecord("full")]])
    let failGet = true
    let release: (() => void) | undefined
    let firstSet = true
    const store: ModeStorage = {
      get: async (targetKey) => {
        if (failGet) throw new Error("storage offline")
        return map.get(targetKey)
      },
      set: async (targetKey, value) => {
        if (firstSet) {
          firstSet = false
          await new Promise<void>((resolve) => {
            release = resolve
          })
          throw new Error("late write failed")
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    failGet = false
    release?.()
    await sleep(40)
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored", rootID: "ses_a" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("I12: invalid stored document before timeout is left untouched by reconcile (unknown previous)", async () => {
    const key = sessionModeStorageKey("ses_a")
    const invalidDoc = { version: 9, mode: "full" }
    const map = new Map<string, unknown>([[key, invalidDoc]])
    let release: (() => void) | undefined
    let firstSet = true
    let removeCalls = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (_targetKey, _value) => {
        if (firstSet) {
          firstSet = false
          await new Promise<void>((resolve) => {
            release = resolve
          })
          throw new Error("late write failed")
        }
      },
      remove: async (targetKey) => {
        removeCalls += 1
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    release?.()
    await sleep(40)
    expect(map.get(key)).toEqual(invalidDoc)
    expect(removeCalls).toBe(0)
  })

  test("I12: reset timeout restores a cached full override even when reads fail; unknown-previous reset is a no-op", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>([[key, storedModeRecord("full")]])
    let failGet = false
    let release: (() => void) | undefined
    let firstRemove = true
    const store: ModeStorage = {
      get: async (targetKey) => {
        if (failGet) throw new Error("storage offline")
        return map.get(targetKey)
      },
      set: async (targetKey, value) => {
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        if (firstRemove) {
          firstRemove = false
          await new Promise<void>((resolve) => {
            release = () => {
              map.delete(targetKey)
              resolve()
            }
          })
          return
        }
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    failGet = true
    await expect(controller.resetMode("ses_a")).rejects.toThrow("timed out")
    release?.()
    await sleep(40)
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })

    // Unknown previous (read fails, nothing cached): reset is a no-op and never removes the key.
    let removeCalls = 0
    const unknownStore: ModeStorage = {
      get: async () => {
        throw new Error("storage offline")
      },
      set: async (targetKey, value) => {
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        removeCalls += 1
        map.delete(targetKey)
      },
    }
    const { controller: unknownController } = controllerWith(unknownStore, { configuredMode: "light", timeoutMs: 25 })
    await unknownController.resetMode("ses_a")
    expect(removeCalls).toBe(0)
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
  })

  test("I11/E6: reconcile syncs the read cache after a window read (timeout set → set full → invalidate → window read)", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>()
    let releaseRaw: (() => void) | undefined
    let releaseReconcile: (() => void) | undefined
    let setCall = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        setCall += 1
        if (setCall === 1) {
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        if (setCall === 3) {
          await new Promise<void>((resolve) => {
            releaseReconcile = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 150 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    await controller.setMode("ses_a", "full")
    controller.invalidate()
    releaseRaw?.()
    await sleep(30)
    expect(map.get(key)).toEqual({ version: 2, mode: "team" })
    // A read in the window between the late raw settle and the reconcile write caches the late-raw value.
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    releaseReconcile?.()
    await sleep(40)
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
    // After the reconcile the read cache reflects the restored target, not the window read.
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored", rootID: "ses_a" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("I11/E6: reconcile to previous/remove syncs the read cache after a window read", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>()
    let releaseRaw: (() => void) | undefined
    let releaseRemove: (() => void) | undefined
    let firstSet = true
    let firstRemove = true
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        if (firstSet) {
          firstSet = false
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        if (firstRemove) {
          firstRemove = false
          await new Promise<void>((resolve) => {
            releaseRemove = () => {
              map.delete(targetKey)
              resolve()
            }
          })
          return
        }
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 150 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    controller.invalidate()
    releaseRaw?.()
    await sleep(30)
    expect(map.get(key)).toEqual({ version: 2, mode: "team" })
    // Window read caches team while the reconcile remove is still pending.
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    releaseRemove?.()
    await sleep(40)
    expect(map.has(key)).toBe(false)
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config", rootID: "ses_a" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
  })

  test("I11/E6: an in-flight loadOverride started before the reconcile write cannot cache the late-raw value", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>()
    let releaseRaw: (() => void) | undefined
    let releaseReconcile: (() => void) | undefined
    let releaseRead: (() => void) | undefined
    let setCall = 0
    let getCall = 0
    const store: ModeStorage = {
      get: async (targetKey) => {
        getCall += 1
        if (getCall === 2) {
          const captured = map.get(targetKey)
          await new Promise<void>((resolve) => {
            releaseRead = resolve
          })
          return captured
        }
        return map.get(targetKey)
      },
      set: async (targetKey, value) => {
        setCall += 1
        if (setCall === 1) {
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        if (setCall === 3) {
          await new Promise<void>((resolve) => {
            releaseReconcile = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 150 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    await controller.setMode("ses_a", "full")
    controller.invalidate()
    releaseRaw?.()
    await sleep(30)
    // The in-flight read observes the late-raw value (team) and waits.
    const pending = controller.state("ses_a")
    await sleep(10)
    releaseReconcile?.()
    await sleep(30)
    releaseRead?.()
    expect((await pending).mode).toBe("team")
    // The stale answer was not cached: the next read reflects the reconciled full choice.
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
  })

  test("I11/E6: a failed reconcile drops a stale read-cache entry", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>()
    let releaseRaw: (() => void) | undefined
    let releaseReconcile: (() => void) | undefined
    let setCall = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        setCall += 1
        if (setCall === 1) {
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        if (setCall === 3) {
          await new Promise<void>((resolve) => {
            releaseReconcile = () => resolve()
          })
          throw new Error("reconcile write failed")
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller, warnings } = controllerWith(store, { configuredMode: "light", timeoutMs: 150 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    await controller.setMode("ses_a", "full")
    controller.invalidate()
    releaseRaw?.()
    await sleep(30)
    // Window read caches the late-raw team while the reconcile write is pending.
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    releaseReconcile?.()
    await sleep(40)
    expect(warnings.some((line) => line.includes("cannot restore the stored mode"))).toBe(true)
    // Storage is repaired externally/read anew; the stale cached team must not hide it.
    map.set(key, storedModeRecord("full"))
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("E7: a timed-out reconcile set write is retried after its late settle (no newer mutation)", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>([[key, storedModeRecord("full")]])
    let releaseRaw: (() => void) | undefined
    let releaseReconcile: (() => void) | undefined
    let setCall = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        setCall += 1
        if (setCall === 1) {
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        if (setCall === 2) {
          await new Promise<void>((resolve) => {
            releaseReconcile = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    releaseRaw?.()
    await sleep(40)
    expect(map.get(key)).toEqual({ version: 2, mode: "team" })
    expect(setCall).toBe(2)
    releaseReconcile?.()
    await sleep(60)
    expect(setCall).toBe(3)
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored", rootID: "ses_a" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("E7: a timed-out reconcile remove is retried after its late settle", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>()
    let releaseRaw: (() => void) | undefined
    let releaseRemove: (() => void) | undefined
    let firstSet = true
    let removeCalls = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        if (firstSet) {
          firstSet = false
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        removeCalls += 1
        if (removeCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseRemove = () => {
              map.delete(targetKey)
              resolve()
            }
          })
          return
        }
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    releaseRaw?.()
    await sleep(40)
    expect(removeCalls).toBe(1)
    expect(map.has(key)).toBe(true)
    releaseRemove?.()
    await sleep(60)
    expect(removeCalls).toBe(2)
    expect(map.has(key)).toBe(false)
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
  })

  test("E7: a late settled reconcile remove cannot roll back a newer successful set (S5)", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>()
    let releaseRaw: (() => void) | undefined
    let releaseRemove: (() => void) | undefined
    let firstSet = true
    let firstRemove = true
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        if (firstSet) {
          firstSet = false
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        if (firstRemove) {
          firstRemove = false
          await new Promise<void>((resolve) => {
            releaseRemove = () => {
              map.delete(targetKey)
              resolve()
            }
          })
          return
        }
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    releaseRaw?.()
    await sleep(10)
    // The reconcile remove is in flight (deferred past the timeout) while a newer set succeeds.
    const newer = controller.setMode("ses_a", "full")
    await newer
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
    releaseRemove?.()
    await sleep(80)
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored", rootID: "ses_a" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("E7: a late settled reconcile set cannot roll back a newer successful switch (S5b)", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>([[key, storedModeRecord("full")]])
    let releaseRaw: (() => void) | undefined
    let releaseReconcile: (() => void) | undefined
    let setCall = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        setCall += 1
        if (setCall === 1) {
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        if (setCall === 2) {
          await new Promise<void>((resolve) => {
            releaseReconcile = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    releaseRaw?.()
    await sleep(10)
    // The reconcile set(full) is in flight (deferred past the timeout) while a newer set(light) succeeds.
    const newer = controller.setMode("ses_a", "light")
    await newer
    expect(map.get(key)).toEqual({ version: 2, mode: "light" })
    releaseReconcile?.()
    await sleep(80)
    expect(map.get(key)).toEqual({ version: 2, mode: "light" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "stored", rootID: "ses_a" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "light", source: "stored" })
  })

  test("E7: repeated reconcile timeouts are bounded and converge to the target", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>([[key, storedModeRecord("full")]])
    let releaseRaw: (() => void) | undefined
    let setCall = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        setCall += 1
        if (setCall === 1) {
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        await sleep(30)
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 15 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    releaseRaw?.()
    await sleep(260)
    // T1 raw write + at most 3 bounded reconcile attempts (initial + 2 retries).
    expect(setCall).toBe(4)
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("E7: dispose before a late reconcile settle stops the retry (no write after dispose)", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>([[key, storedModeRecord("full")]])
    let releaseRaw: (() => void) | undefined
    let releaseReconcile: (() => void) | undefined
    let setCall = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: async (targetKey, value) => {
        setCall += 1
        if (setCall === 1) {
          await new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        if (setCall === 2) {
          await new Promise<void>((resolve) => {
            releaseReconcile = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
          return
        }
        map.set(targetKey, value)
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    releaseRaw?.()
    await sleep(40)
    await controller.dispose()
    releaseReconcile?.()
    await sleep(60)
    expect(setCall).toBe(2)
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("I13: a synchronous storage.set throw in reconcile warns and drops the stale read cache", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>([[key, storedModeRecord("full")]])
    let releaseRaw: (() => void) | undefined
    let setCall = 0
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: (targetKey, value) => {
        setCall += 1
        if (setCall === 1) {
          return new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
        }
        if (setCall === 2) {
          throw new Error("sync set failure")
        }
        map.set(targetKey, value)
        return Promise.resolve()
      },
      remove: async (targetKey) => {
        map.delete(targetKey)
      },
    }
    const { controller, warnings } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    releaseRaw?.()
    await sleep(40)
    expect(
      warnings.some((line) => line.includes("cannot restore the stored mode") && line.includes("sync set failure")),
    ).toBe(true)
    // The read cache held "full"; after the failed reconcile it is dropped, so
    // the next read reflects storage (the late raw write "team").
    expect(map.get(key)).toEqual({ version: 2, mode: "team" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    // Once storage recovers, a fresh switch yields the actual committed state.
    await controller.setMode("ses_a", "full")
    expect(map.get(key)).toEqual({ version: 2, mode: "full" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
    const reloaded = controllerWith(store, { configuredMode: "light" })
    expect(await reloaded.controller.state("ses_a")).toMatchObject({ mode: "full", source: "stored" })
  })

  test("I13: a synchronous storage.remove throw in reconcile warns and drops the stale read cache", async () => {
    const key = sessionModeStorageKey("ses_a")
    const map = new Map<string, unknown>()
    let releaseRaw: (() => void) | undefined
    let firstSet = true
    const store: ModeStorage = {
      get: async (targetKey) => map.get(targetKey),
      set: (targetKey, value) => {
        if (firstSet) {
          firstSet = false
          return new Promise<void>((resolve) => {
            releaseRaw = () => {
              map.set(targetKey, value)
              resolve()
            }
          })
        }
        map.set(targetKey, value)
        return Promise.resolve()
      },
      remove: () => {
        throw new Error("sync remove failure")
      },
    }
    const { controller, warnings } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    // Cached confirmed miss ("no override" → light/config) before the mutation.
    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("timed out")
    releaseRaw?.()
    await sleep(40)
    expect(
      warnings.some((line) => line.includes("cannot restore the stored mode") && line.includes("sync remove failure")),
    ).toBe(true)
    expect(map.get(key)).toEqual({ version: 2, mode: "team" })
    // The stale "no override" cache was dropped: state reflects storage.
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
  })

  test("E4: repeated timed-out mutations settle to the captured previous snapshot", async () => {
    const map = new Map<string, unknown>([[sessionModeStorageKey("ses_a"), storedModeRecord("team")]])
    let releaseRemove: (() => void) | undefined
    let releaseSet: (() => void) | undefined
    let firstRemove = true
    let firstSet = true
    const store: ModeStorage = {
      get: async (key) => map.get(key),
      set: async (key, value) => {
        if (firstSet) {
          firstSet = false
          await new Promise<void>((resolve) => {
            releaseSet = () => {
              map.set(key, value)
              resolve()
            }
          })
          return
        }
        map.set(key, value)
      },
      remove: async (key) => {
        if (firstRemove) {
          firstRemove = false
          await new Promise<void>((resolve) => {
            releaseRemove = () => {
              map.delete(key)
              resolve()
            }
          })
          return
        }
        map.delete(key)
      },
    }
    const { controller } = controllerWith(store, { configuredMode: "light", timeoutMs: 25 })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
    await expect(controller.resetMode("ses_a")).rejects.toThrow("timed out")
    await expect(controller.setMode("ses_a", "full")).rejects.toThrow("timed out")
    controller.invalidate()
    releaseRemove?.()
    await sleep(30)
    releaseSet?.()
    await sleep(40)
    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
  })

  test("E5: an in-flight resolve that settles after invalidate does not cache the child as a root", async () => {
    const store = memoryStorage()
    const parents = new Map<string, string>()
    let release: (() => void) | undefined
    let deferred = true
    const index = {
      parentOf: (id: string) => parents.get(id),
      rootOf: (id: string) => {
        let current = id
        const seen = new Set<string>([current])
        for (let depth = 0; depth < 64; depth += 1) {
          const parent = parents.get(current)
          if (parent === undefined || parent === "" || seen.has(parent)) return current
          seen.add(parent)
          current = parent
        }
        return current
      },
    }
    const controller = createModeController({
      storage: store,
      configuredMode: "light",
      sessionIndex: index,
      sessionGet: async ({ sessionID }) => {
        if (sessionID === "ses_c" && deferred) {
          deferred = false
          await new Promise<void>((resolve) => {
            release = resolve
          })
          return { id: sessionID }
        }
        return { id: sessionID }
      },
      warn: () => {},
      timeoutMs: 1000,
    })
    const pending = controller.resolveSessionRoot("ses_c")
    // While session.get(ses_c) is in flight the index learns the parent link and invalidates caches.
    parents.set("ses_c", "ses_r")
    controller.invalidate()
    release?.()
    expect(await pending).toBe("ses_r")
    expect(await controller.resolveSessionRoot("ses_c")).toBe("ses_r")
    await controller.setMode("ses_c", "team")
    expect(store.map.has(sessionModeStorageKey("ses_r"))).toBe(true)
    expect(store.map.has(sessionModeStorageKey("ses_c"))).toBe(false)
    expect(await controller.state("ses_c")).toMatchObject({
      mode: "team",
      source: "stored",
      sessionID: "ses_c",
      rootID: "ses_r",
    })
  })

  test("I10: a deep index-backed parent cycle resolves to the same canonical root as SessionIndex.rootOf", async () => {
    const entries: Record<string, string> = {}
    for (let i = 0; i < 40; i += 1) {
      const current = `s${String(i).padStart(2, "0")}`
      const next = `s${String((i + 1) % 40).padStart(2, "0")}`
      entries[current] = next
    }
    const store = memoryStorage()
    const { controller } = controllerWith(store, { configuredMode: "light", index: entries })
    const indexRoot = fakeIndex(entries).rootOf("s00")
    expect(indexRoot).toBe("s00")
    for (const id of ["s00", "s05", "s31", "s39"]) {
      expect(await controller.resolveSessionRoot(id)).toBe(indexRoot)
    }
    await controller.setMode("s05", "team")
    expect(store.map.has(sessionModeStorageKey("s00"))).toBe(true)
    expect(store.map.has(sessionModeStorageKey("s05"))).toBe(false)
    expect(await controller.state("s39")).toMatchObject({ mode: "team", rootID: "s00" })
  })

  test("I10: the unindexed session.get fallback stays bounded, unconfirmed and uncached beyond MAX_ROOT_DEPTH", async () => {
    const store = memoryStorage()
    const parents = new Map<string, string>()
    for (let i = 0; i < 40; i += 1) {
      parents.set(`n${String(i).padStart(2, "0")}`, `n${String(i + 1).padStart(2, "0")}`)
    }
    const { controller } = controllerWith(store, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => {
        const parentID = parents.get(sessionID)
        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
      },
    })
    const first = await controller.resolveSessionRoot("n00")
    expect(first).toBe("n31")
    // Unconfirmed results are not cached: a shorter chain is picked up next.
    parents.set("n00", "short_root")
    expect(await controller.resolveSessionRoot("n00")).toBe("short_root")
  })

  test("F3: a last-known confirmed full/team survives storage read errors and timeouts (fail-closed guards)", async () => {
    const store = memoryStorage()
    let fail: "none" | "throw" | "hang" = "none"
    const flaky: ModeStorage = {
      get: async (key) => {
        if (fail === "throw") throw new Error("storage offline")
        if (fail === "hang") return await new Promise<never>(() => {})
        return store.map.get(key)
      },
      set: store.set,
      remove: store.remove,
    }
    const { controller } = controllerWith(flaky, {
      configuredMode: "light",
      timeoutMs: 30,
      sessionGet: async ({ sessionID }) => ({ id: sessionID }),
    })
    expect(await controller.effectiveModeFor("ses_f3")).toBe("light")
    await controller.setMode("ses_f3", "full")
    expect(await controller.effectiveModeFor("ses_f3")).toBe("full")
    // Drop the read caches, then fail storage reads: the last-known full stays effective.
    controller.invalidate("ses_f3")
    fail = "throw"
    expect(await controller.effectiveModeFor("ses_f3")).toBe("full")
    expect(await controller.getSessionModeState("ses_f3")).toMatchObject({ mode: "full", source: "stored" })
    controller.invalidate()
    fail = "hang"
    expect(await controller.effectiveModeFor("ses_f3")).toBe("full")
    // A committed reset to the configured mode survives the same outage.
    fail = "none"
    await controller.resetMode("ses_f3")
    expect(await controller.effectiveModeFor("ses_f3")).toBe("light")
    controller.invalidate()
    fail = "throw"
    expect(await controller.effectiveModeFor("ses_f3")).toBe("light")
    // A successful stored read also seeds the last-known mode.
    const pre = memoryStorage()
    await pre.set?.(sessionModeStorageKey("ses_read_full"), storedModeRecord("team"))
    let preFail = false
    const readOnce: ModeStorage = {
      get: async (key) => {
        if (preFail) throw new Error("storage offline")
        return pre.map.get(key)
      },
      set: pre.set,
      remove: pre.remove,
    }
    const { controller: reader } = controllerWith(readOnce, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => ({ id: sessionID }),
    })
    expect(await reader.effectiveModeFor("ses_read_full")).toBe("team")
    reader.invalidate("ses_read_full")
    preFail = true
    expect(await reader.effectiveModeFor("ses_read_full")).toBe("team")
  })

  test("F2: an unconfirmed child keeps its last-known mode, is never cached as a root and recovers on retry", async () => {
    const store = memoryStorage()
    const parents: Record<string, string | undefined> = { ses_child: "ses_root" }
    let fail = false
    const { controller, warnings } = controllerWith(store, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => {
        if (fail) throw new Error("session store offline")
        const parentID = parents[sessionID]
        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
      },
    })
    await store.set?.(sessionModeStorageKey("ses_root"), storedModeRecord("full"))
    expect(await controller.effectiveModeFor("ses_child")).toBe("full")
    controller.invalidate("ses_child")
    fail = true
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_child")
    expect(await controller.effectiveModeFor("ses_child")).toBe("full")
    // Still retried on the next lookup (never pinned as a root), then recovers.
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_child")
    fail = false
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_root")
    expect(await controller.effectiveModeFor("ses_child")).toBe("full")
    expect(warnings.length).toBeGreaterThan(0)
  })

  test("F2: without session.get an unindexed child is not cached as a confirmed root and retries", async () => {
    const store = memoryStorage()
    await store.set?.(sessionModeStorageKey("ses_root"), storedModeRecord("full"))
    const parents = new Map<string, string>()
    const index = {
      parentOf: (id: string) => {
        const parent = parents.get(id)
        return parent === undefined || parent === "" ? undefined : parent
      },
      rootOf: (id: string) => {
        let current = id
        const seen = new Set<string>([current])
        for (let depth = 0; depth < 64; depth += 1) {
          const parent = parents.get(current)
          if (parent === undefined || parent === "" || seen.has(parent)) return current
          seen.add(parent)
          current = parent
        }
        return current
      },
    }
    const controller = createModeController({
      storage: store,
      configuredMode: "light",
      sessionIndex: index,
      warn: () => {},
    })
    // No index entry and no session.get: the child stays unconfirmed and reads its own (empty) key.
    expect(await controller.effectiveModeFor("ses_child")).toBe("light")
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_child")
    // Learning the parent later is picked up: the child was not cached as its own root.
    parents.set("ses_child", "ses_root")
    expect(await controller.resolveSessionRoot("ses_child")).toBe("ses_root")
    expect(await controller.effectiveModeFor("ses_child")).toBe("full")
    // Normal unknown session without index/session.get still resolves as itself without error.
    const bare = controllerWith(memoryStorage(), { configuredMode: "team" })
    expect(await bare.controller.resolveSessionRoot("ses_unknown")).toBe("ses_unknown")
    expect(await bare.controller.effectiveModeFor("ses_unknown")).toBe("team")
    expect(await bare.controller.state("ses_unknown")).toMatchObject({
      mode: "team",
      source: "config",
      rootID: "ses_unknown",
    })
  })

  test("F7: a reparented child does not inherit the last-known mode of its former root", async () => {
    const store = memoryStorage()
    const parents = new Map<string, string>()
    let fail = false
    const flaky: ModeStorage = {
      get: async (key) => {
        if (fail) throw new Error("storage offline")
        return store.map.get(key)
      },
      set: store.set,
      remove: store.remove,
    }
    const index = {
      parentOf: (id: string) => parents.get(id),
      rootOf: (id: string) => {
        let current = id
        const seen = new Set<string>([current])
        for (let depth = 0; depth < 64; depth += 1) {
          const parent = parents.get(current)
          if (parent === undefined || parent === "" || seen.has(parent)) return current
          seen.add(parent)
          current = parent
        }
        return current
      },
    }
    const live = createModeController({
      storage: flaky,
      configuredMode: "light",
      sessionIndex: index,
      sessionGet: async ({ sessionID }) => {
        const parentID = parents.get(sessionID)
        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
      },
      warn: () => {},
    })
    // No parent link yet: the child resolves as its own root and /uni team records team.
    expect(await live.effectiveModeFor("ses_child")).toBe("light")
    await live.setMode("ses_child", "team")
    expect(await live.effectiveModeFor("ses_child")).toBe("team")
    // The parent link appears; the session.created(parentID) path invalidates caches.
    parents.set("ses_child", "ses_root")
    live.invalidate()
    fail = true
    // The former root's last-known team must not leak to the new root ses_root.
    expect(await live.resolveSessionRoot("ses_child")).toBe("ses_root")
    expect(await live.effectiveModeFor("ses_child")).toBe("light")
    expect(await live.getSessionModeState("ses_child")).toMatchObject({
      mode: "light",
      rootID: "ses_root",
    })

    // Control: without a reparent the confirmed root=child keeps last-known team across the same outage.
    const store2 = memoryStorage()
    let fail2 = false
    const flaky2: ModeStorage = {
      get: async (key) => {
        if (fail2) throw new Error("storage offline")
        return store2.map.get(key)
      },
      set: store2.set,
      remove: store2.remove,
    }
    const { controller: control } = controllerWith(flaky2, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => ({ id: sessionID }),
    })
    await control.setMode("ses_ctl", "team")
    control.invalidate("ses_ctl")
    fail2 = true
    expect(await control.effectiveModeFor("ses_ctl")).toBe("team")
    expect(await control.resolveSessionRoot("ses_ctl")).toBe("ses_ctl")

    // Unconfirmed parent lookup (session.get fails on the new root): the former
    // self-root record must still not be used for the new root candidate.
    const store3 = memoryStorage()
    const parents3 = new Map<string, string>()
    let fail3 = false
    let failParent3 = false
    const flaky3: ModeStorage = {
      get: async (key) => {
        if (fail3) throw new Error("storage offline")
        return store3.map.get(key)
      },
      set: store3.set,
      remove: store3.remove,
    }
    const index3 = {
      parentOf: (id: string) => parents3.get(id),
      rootOf: (id: string) => {
        let current = id
        const seen = new Set<string>([current])
        for (let depth = 0; depth < 64; depth += 1) {
          const parent = parents3.get(current)
          if (parent === undefined || parent === "" || seen.has(parent)) return current
          seen.add(parent)
          current = parent
        }
        return current
      },
    }
    const unconfirmed = createModeController({
      storage: flaky3,
      configuredMode: "light",
      sessionIndex: index3,
      sessionGet: async ({ sessionID }) => {
        if (failParent3 && sessionID === "ses_root3") throw new Error("session store offline")
        const parentID = parents3.get(sessionID)
        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
      },
      warn: () => {},
    })
    expect(await unconfirmed.effectiveModeFor("ses_child3")).toBe("light")
    await unconfirmed.setMode("ses_child3", "team")
    parents3.set("ses_child3", "ses_root3")
    unconfirmed.invalidate()
    fail3 = true
    failParent3 = true
    expect(await unconfirmed.resolveSessionRoot("ses_child3")).toBe("ses_root3")
    expect(await unconfirmed.effectiveModeFor("ses_child3")).toBe("light")
  })

  test("F8: known-mode cache is capped with LRU eviction, drops session-scoped entries on invalidate and clears on dispose", async () => {
    // Session-scoped record is dropped on invalidate(sessionID); the root record stays.
    const store = memoryStorage()
    await store.set?.(sessionModeStorageKey("ses_root"), storedModeRecord("full"))
    const { controller } = controllerWith(store, {
      configuredMode: "light",
      index: { ses_child: "ses_root" },
    })
    expect(await controller.effectiveModeFor("ses_child")).toBe("full")
    expect(controller.knownCacheSizes()).toEqual({ modes: 2, sources: 2, roots: 2 })
    controller.forget("ses_child")
    expect(controller.knownCacheSizes()).toEqual({ modes: 1, sources: 1, roots: 1 })
    expect(controller.knownCacheSizes().modes).toBeLessThanOrEqual(MAX_KNOWN_MODE_ENTRIES)

    // Cap: inserting more than the cap evicts the oldest entries (LRU by insertion order).
    const capStore = memoryStorage()
    let capFail = false
    const capFlaky: ModeStorage = {
      get: async (key) => {
        if (capFail) throw new Error("storage offline")
        return capStore.map.get(key)
      },
      set: capStore.set,
      remove: capStore.remove,
    }
    const total = MAX_KNOWN_MODE_ENTRIES + 8
    for (let index = 0; index < total; index += 1) {
      await capStore.set?.(sessionModeStorageKey(`ses_cap_${index}`), storedModeRecord("full"))
    }
    const { controller: capped } = controllerWith(capFlaky, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => ({ id: sessionID }),
    })
    for (let index = 0; index < total; index += 1) {
      expect(await capped.effectiveModeFor(`ses_cap_${index}`)).toBe("full")
    }
    expect(capped.knownCacheSizes().modes).toBe(MAX_KNOWN_MODE_ENTRIES)
    expect(capped.knownCacheSizes().sources).toBe(MAX_KNOWN_MODE_ENTRIES)
    expect(capped.knownCacheSizes().roots).toBe(MAX_KNOWN_MODE_ENTRIES)
    capped.invalidate()
    capFail = true
    // Oldest key was evicted: no last-known mode, configuredMode wins.
    expect(await capped.effectiveModeFor("ses_cap_0")).toBe("light")
    // Newest key is still remembered.
    expect(await capped.effectiveModeFor(`ses_cap_${total - 1}`)).toBe("full")
    expect(capped.knownCacheSizes().modes).toBeLessThanOrEqual(MAX_KNOWN_MODE_ENTRIES)

    await capped.dispose()
    expect(capped.knownCacheSizes()).toEqual({ modes: 0, sources: 0, roots: 0 })
  })

  test("E1: an unconfirmed root's found override is remembered across invalidate and storage failures", async () => {
    const store = memoryStorage()
    await store.set?.(sessionModeStorageKey("ses_e1"), storedModeRecord("full"))
    let fail = false
    const flaky: ModeStorage = {
      get: async (key) => {
        if (fail) throw new Error("storage offline")
        return store.map.get(key)
      },
      set: store.set,
      remove: store.remove,
    }
    // No session.get and no index: the session is its own best-known (unconfirmed) root.
    const { controller } = controllerWith(flaky, { configuredMode: "light" })
    expect(await controller.effectiveModeFor("ses_e1")).toBe("full")
    controller.invalidate("ses_e1")
    fail = true
    expect(await controller.effectiveModeFor("ses_e1")).toBe("full")
    // Control: a miss without an override does not seed a last-known mode.
    const emptyStore = memoryStorage()
    let emptyFail = false
    const emptyFlaky: ModeStorage = {
      get: async (key) => {
        if (emptyFail) throw new Error("storage offline")
        return emptyStore.map.get(key)
      },
      set: emptyStore.set,
      remove: emptyStore.remove,
    }
    const { controller: empty } = controllerWith(emptyFlaky, { configuredMode: "light" })
    expect(await empty.effectiveModeFor("ses_empty")).toBe("light")
    emptyFail = true
    expect(await empty.effectiveModeFor("ses_empty")).toBe("light")
  })

  test("E3: fallback warning names the last known mode and options.mode only on a real fallback", async () => {
    const store = memoryStorage()
    await store.set?.(sessionModeStorageKey("ses_e3"), storedModeRecord("full"))
    let fail = false
    const flaky: ModeStorage = {
      get: async (key) => {
        if (fail) throw new Error("storage offline")
        return store.map.get(key)
      },
      set: store.set,
      remove: store.remove,
    }
    const { controller, warnings } = controllerWith(flaky, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => ({ id: sessionID }),
    })
    expect(await controller.effectiveModeFor("ses_e3")).toBe("full")
    controller.invalidate("ses_e3")
    fail = true
    expect(await controller.effectiveModeFor("ses_e3")).toBe("full")
    expect(warnings.some((line) => line.includes("using the last known mode (full)"))).toBe(true)
    expect(warnings.some((line) => line.includes("using options.mode"))).toBe(false)

    const failing: ModeStorage = {
      get: async () => {
        throw new Error("storage offline")
      },
      set: async () => {},
      remove: async () => {},
    }
    const { controller: fallback, warnings: fallbackWarnings } = controllerWith(failing, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => ({ id: sessionID }),
    })
    expect(await fallback.effectiveModeFor("ses_fresh")).toBe("light")
    expect(fallbackWarnings.some((line) => line.includes("using options.mode"))).toBe(true)
    expect(fallbackWarnings.some((line) => line.includes("last known mode"))).toBe(false)
  })

  test("F10: global invalidate() keeps the session-scoped last-known of a confirmed child", async () => {
    const store = memoryStorage()
    await store.set?.(sessionModeStorageKey("ses_f10_root"), storedModeRecord("full"))
    const parents: Record<string, string | undefined> = { ses_f10_child: "ses_f10_root" }
    let failChild = false
    const { controller } = controllerWith(store, {
      configuredMode: "light",
      sessionGet: async ({ sessionID }) => {
        if (sessionID === "ses_f10_child" && failChild) throw new Error("session store offline")
        const parentID = parents[sessionID]
        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
      },
    })
    expect(await controller.effectiveModeFor("ses_f10_child")).toBe("full")
    expect(controller.knownCacheSizes()).toEqual({ modes: 2, sources: 2, roots: 2 })
    // Any session.created(parentID) triggers a global invalidate; last-known stays.
    controller.invalidate()
    expect(controller.knownCacheSizes()).toEqual({ modes: 2, sources: 2, roots: 2 })
    failChild = true
    expect(await controller.effectiveModeFor("ses_f10_child")).toBe("full")
    expect(await controller.getSessionModeState("ses_f10_child")).toMatchObject({
      mode: "full",
      rootID: "ses_f10_child",
    })
    // Control: the reparent F7 scenario still yields light when confirmed under a new root.
    const store2 = memoryStorage()
    const parents2 = new Map<string, string>()
    let fail2 = false
    const flaky2: ModeStorage = {
      get: async (key) => {
        if (fail2) throw new Error("storage offline")
        return store2.map.get(key)
      },
      set: store2.set,
      remove: store2.remove,
    }
    const live = createModeController({
      storage: flaky2,
      configuredMode: "light",
      sessionIndex: {
        parentOf: (id) => parents2.get(id),
        rootOf: (id) => {
          let current = id
          const seen = new Set([current])
          for (let depth = 0; depth < 64; depth += 1) {
            const parent = parents2.get(current)
            if (parent === undefined || parent === "" || seen.has(parent)) return current
            seen.add(parent)
            current = parent
          }
          return current
        },
      },
      sessionGet: async ({ sessionID }) => {
        const parentID = parents2.get(sessionID)
        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
      },
      warn: () => {},
    })
    await live.setMode("ses_child_f10", "team")
    parents2.set("ses_child_f10", "ses_root_f10")
    live.invalidate()
    fail2 = true
    expect(await live.effectiveModeFor("ses_child_f10")).toBe("light")
  })
})

function modeRpcStub(): ModeController {
  const stateFor = (sessionID: string): ModeState => ({
    mode: "light",
    source: "config",
    configuredMode: "light",
    sessionID,
    rootID: sessionID,
  })
  return {
    state: async (sessionID) => stateFor(sessionID),
    resolve: async () => "light",
    resolveSessionRoot: async (sessionID) => sessionID,
    effectiveModeFor: async () => "light",
    getSessionModeState: async (sessionID) => stateFor(sessionID),
    setSessionMode: async (sessionID, mode) => ({
      mode: mode as "light" | "team" | "full",
      source: "stored",
      configuredMode: "light",
      sessionID,
      rootID: sessionID,
    }),
    resetSessionMode: async (sessionID) => stateFor(sessionID),
    setMode: async (sessionID, mode) => ({
      mode: mode as "light" | "team" | "full",
      source: "stored",
      configuredMode: "light",
      sessionID,
      rootID: sessionID,
    }),
    resetMode: async (sessionID) => stateFor(sessionID),
    invalidate: () => {},
    forget: () => {},
    knownCacheSizes: () => ({ modes: 0, sources: 0, roots: 0 }),
    setOnChange: () => {},
    dispose: async () => {},
  } as ModeController
}

describe("mode RPC", () => {
  test("the contract exposes session-scoped getMode/getTeam/setMode/resetMode and changed/teamChanged events", () => {
    expect(PluginModeRpc.id).toBe(MODE_RPC_ID)
    expect(MODE_RPC_ID).toBe("orchestrator.uni")
    expect(Object.keys(PluginModeRpc.methods).sort()).toEqual(["getMode", "getTeam", "resetMode", "setMode"])
    expect(Object.keys(PluginModeRpc.events).sort()).toEqual(["changed", "teamChanged"])
    expect(PluginModeRpc.methods.getMode.input).toMatchObject({
      type: "object",
      properties: { sessionID: { type: "string", minLength: 1, maxLength: 512 } },
      required: ["sessionID"],
      additionalProperties: false,
    })
    expect(PluginModeRpc.methods.setMode.input).toMatchObject({
      type: "object",
      properties: {
        sessionID: { type: "string", minLength: 1, maxLength: 512 },
        mode: { enum: ["light", "team", "full"] },
      },
      required: ["sessionID", "mode"],
      additionalProperties: false,
    })
    expect(PluginModeRpc.methods.resetMode.input).toMatchObject({
      type: "object",
      properties: { sessionID: { type: "string", minLength: 1, maxLength: 512 } },
      required: ["sessionID"],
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
      required: ["mode", "source", "configuredMode", "sessionID", "rootID"],
    })
    expect(PluginModeRpc.events.teamChanged.schema).toMatchObject({
      type: "object",
      properties: { sessionID: { type: "string" } },
      required: ["sessionID"],
      additionalProperties: false,
    })
  })

  test("registerModeRpc validates sessionID, forwards handlers/events and disposes; missing/broken RPC is fail-open", async () => {
    const calls: string[] = []
    const stateFor = (sessionID: string): ModeState => ({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID,
      rootID: sessionID,
    })
    const stub: ModeController = {
      ...modeRpcStub(),
      state: async (sessionID) => stateFor(sessionID),
      resolveSessionRoot: async (sessionID) => sessionID,
      effectiveModeFor: async () => "light",
      getSessionModeState: async (sessionID) => stateFor(sessionID),
      setSessionMode: async (sessionID, mode) => {
        calls.push(`set:${sessionID}:${mode}`)
        return {
          mode: mode as "light" | "team" | "full",
          source: "stored",
          configuredMode: "light",
          sessionID,
          rootID: sessionID,
        }
      },
      setMode: async (sessionID, mode) => {
        calls.push(`set:${sessionID}:${mode}`)
        return {
          mode: mode as "light" | "team" | "full",
          source: "stored",
          configuredMode: "light",
          sessionID,
          rootID: sessionID,
        }
      },
      resetSessionMode: async (sessionID) => {
        calls.push(`reset:${sessionID}`)
        return stateFor(sessionID)
      },
      resetMode: async (sessionID) => {
        calls.push(`reset:${sessionID}`)
        return stateFor(sessionID)
      },
      invalidate: () => {},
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
    expect(await registered.handlers?.getMode?.({ sessionID: "ses_a" }, rpcContext)).toEqual(stateFor("ses_a"))
    expect(await registered.handlers?.setMode?.({ sessionID: "ses_a", mode: "team" }, rpcContext)).toMatchObject({
      mode: "team",
      sessionID: "ses_a",
    })
    expect(await registered.handlers?.resetMode?.({ sessionID: "ses_a" }, rpcContext)).toEqual(stateFor("ses_a"))
    expect(calls).toEqual(["set:ses_a:team", "reset:ses_a"])
    const invalid = await registered.handlers?.setMode?.({ sessionID: "ses_a", mode: "turbo" }, rpcContext)
    expect(invalid).toMatchObject({ type: "mode_error", message: "mode must be one of light, team, full" })
    const missingSession = await registered.handlers?.setMode?.({ mode: "team" }, rpcContext)
    expect(missingSession).toMatchObject({ type: "mode_error", message: "sessionID must be a non-empty string" })
    const missingGet = await registered.handlers?.getMode?.({}, rpcContext)
    expect(missingGet).toMatchObject({ type: "mode_error", message: "sessionID must be a non-empty string" })
    const blankReset = await registered.handlers?.resetMode?.({ sessionID: "  " }, rpcContext)
    expect(blankReset).toMatchObject({ type: "mode_error", message: "sessionID must be a non-empty string" })
    const longSession = await registered.handlers?.getMode?.({ sessionID: "x".repeat(513) }, rpcContext)
    expect(longSession).toMatchObject({
      type: "mode_error",
      message: "sessionID must be at most 512 characters",
    })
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
    const changedState = await stub.state("ses_a")
    await handle?.emitChanged(changedState)
    await handle?.emitTeamChanged("ses_board")
    expect(emitted).toEqual([
      { name: "changed", data: changedState },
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
      state: async () => {
        throw new Error("storage offline")
      },
      setMode: async () => {
        throw new Error("storage offline")
      },
      resetMode: async () => {
        throw new Error("storage offline")
      },
      getSessionModeState: async () => {
        throw new Error("storage offline")
      },
      setSessionMode: async () => {
        throw new Error("storage offline")
      },
      resetSessionMode: async () => {
        throw new Error("storage offline")
      },
    }
    const handle2 = await registerModeRpc(ctx, failingStub)
    const getFail = await registered.handlers?.getMode?.({ sessionID: "ses_a" }, rpcContext)
    expect(getFail).toMatchObject({ type: "mode_error", message: "storage offline" })
    const setFail = await registered.handlers?.setMode?.({ sessionID: "ses_a", mode: "team" }, rpcContext)
    expect(setFail).toMatchObject({
      type: "mode_error",
      message: "storage offline",
      data: { message: "storage offline" },
    })
    const resetFail = await registered.handlers?.resetMode?.({ sessionID: "ses_a" }, rpcContext)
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

  test("buildTeamBoard uses the per-session mode predicate: light answers unavailable without touching the ledger", async () => {
    let snapshots = 0
    const service = teamServiceStub({
      boardSnapshot: async () => {
        snapshots += 1
        return boardSnapshot({ root: "ses_root", enabled: true })
      },
    })
    expect(await buildTeamBoard(service, "ses_light", undefined, () => "light")).toEqual(emptyTeamBoard())
    expect(snapshots).toBe(0)
    expect(await buildTeamBoard(service, "ses_team", undefined, async () => "team" as const)).toMatchObject({
      available: true,
      root: "ses_root",
    })
    expect(await buildTeamBoard(service, "ses_full", undefined, () => "full")).toMatchObject({ available: true })
    expect(snapshots).toBe(2)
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
      const validateProps = (props?: Record<string, unknown>) => {
        if (props === undefined) return
        if (props.shrink !== undefined && typeof props.shrink !== "boolean") {
          throw new Error(`shrink must be a boolean, got ${typeof props.shrink}`)
        }
        if (props.grow !== undefined && typeof props.grow !== "number") {
          throw new Error(`grow must be a number, got ${typeof props.grow}`)
        }
      }
      return {
        text: (text: string, props?: Record<string, unknown>): GuiNode => {
          validateProps(props)
          return { kind: "text", text, props }
        },
        segmented: (props: Record<string, unknown>): GuiNode => {
          validateProps(props)
          return { kind: "segmented", props }
        },
        button: (props: Record<string, unknown>): GuiNode => {
          validateProps(props)
          return { kind: "button", props }
        },
        pill: (props: Record<string, unknown>): GuiNode => {
          validateProps(props)
          return { kind: "pill", props }
        },
        divider: (props: Record<string, unknown>): GuiNode => {
          validateProps(props)
          return { kind: "divider", props }
        },
        spacer: (props?: Record<string, unknown>): GuiNode => {
          validateProps(props)
          return { kind: "spacer", props }
        },
        row: (props: Record<string, unknown>, children: readonly GuiNode[]): GuiNode => {
          validateProps(props)
          return { kind: "row", props, children }
        },
        col: (props: Record<string, unknown>, children: readonly GuiNode[]): GuiNode => {
          validateProps(props)
          return { kind: "col", props, children }
        },
        box: (props: Record<string, unknown>, children: readonly GuiNode[] = []): GuiNode => {
          validateProps(props)
          return { kind: "box", props, children }
        },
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
  readonly noRouted?: boolean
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
  const state: Record<
    string,
    { mode: string; source: string; configuredMode: string; sessionID?: string; rootID?: string }
  > = {
    ses_gui: { mode: "light", source: "config", configuredMode: "light" },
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
        const sessionID = (input as { readonly sessionID?: string } | undefined)?.sessionID ?? ""
        if (sessionID === "") return { ok: false, status: 400, error: "sessionID is required" }
        state[sessionID] ??= { mode: "light", source: "config", configuredMode: "light", sessionID }
        return {
          ok: true,
          status: 200,
          json:
            modeEnvelope === "deep" ? deepWrap({ ...state[sessionID], sessionID }) : { ...state[sessionID], sessionID },
        }
      }
      if (method === "setMode") {
        if (failNextSet) {
          failNextSet = false
          return { ok: false, status: 500, error: "RPC unavailable" }
        }
        const mode = (input as { mode: string }).mode
        const sessionID = (input as { readonly sessionID?: string }).sessionID ?? ""
        if (sessionID === "") return { ok: false, status: 400, error: "sessionID is required" }
        const configuredMode = state[sessionID]?.configuredMode ?? "light"
        state[sessionID] = {
          mode,
          source: "stored",
          configuredMode,
        }
        return { ok: true, status: 200, json: { ...state[sessionID], sessionID } }
      }
      if (method === "resetMode") {
        const sessionID = (input as { readonly sessionID?: string } | undefined)?.sessionID ?? ""
        if (sessionID === "") return { ok: false, status: 400, error: "sessionID is required" }
        const configuredMode = state[sessionID]?.configuredMode ?? "light"
        state[sessionID] = {
          mode: configuredMode,
          source: "config",
          configuredMode,
        }
        return { ok: true, status: 200, json: { ...state[sessionID], sessionID } }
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
    Routed: () => (options.noRouted === true ? undefined : { id: "ses_gui", directory: options.directory }),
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

function guiStatCards(row: GuiNode): { fill: unknown; texts: string[] }[] {
  return (row.children ?? []).map((card) => ({ fill: card.props?.fill, texts: textValues(card) }))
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
    mock.state["ses_gui"] = { mode: "full", source: "config", configuredMode: "light" }
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "full", source: "config", configuredMode: "light", sessionID: "ses_gui" },
      })
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
    expect(mock.calls).toHaveLength(before)
  })

  test("GUI mode cache is per session in one directory; switching A keeps B and Settings asks for a session", async () => {
    const directory = path.join(ROOT, "work", "gui-per-session")
    const mock = guiMock({ dictionary, directory })
    mock.state["ses_a"] = { mode: "light", source: "config", configuredMode: "light" }
    mock.state["ses_b"] = { mode: "team", source: "stored", configuredMode: "light" }
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.pill?.show({ sessionId: "ses_a", directory })
    mock.pill?.show({ sessionId: "ses_b", directory })
    await mock.flush()
    expect(mock.pill?.show({ sessionId: "ses_a", directory })?.label).toBe("Uni · light")
    expect(mock.pill?.show({ sessionId: "ses_b", directory })?.label).toBe("Uni · team")
    expect(mock.calls.filter((call) => call.method === "getMode").map((call) => call.input)).toEqual([
      { sessionID: "ses_gui" },
      { sessionID: "ses_a" },
      { sessionID: "ses_b" },
    ])
    const rowsA = mock.pill?.show({ sessionId: "ses_a", directory })?.rows as { id: string; run: () => void }[]
    rowsA.find((row) => row.id === "full")?.run()
    await mock.flush()
    expect(mock.calls.at(-1)).toMatchObject({
      method: "setMode",
      input: { mode: "full", sessionID: "ses_a" },
      options: { directory },
    })
    expect(mock.pill?.show({ sessionId: "ses_a", directory })?.label).toBe("Uni · full")
    expect(mock.pill?.show({ sessionId: "ses_b", directory })?.label).toBe("Uni · team")

    // A changed event for B updates only B.
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "light", source: "config", configuredMode: "light", sessionID: "ses_b" },
      })
    expect(mock.pill?.show({ sessionId: "ses_a", directory })?.label).toBe("Uni · full")
    expect(mock.pill?.show({ sessionId: "ses_b", directory })?.label).toBe("Uni · light")

    const noSession = guiMock({ dictionary, directory, noRouted: true })
    loadGuiPlugin()(noSession.ctx)
    await noSession.flush()
    const rendered = noSession.setting?.render(noSession.view) as GuiNode
    expect(rendered).toMatchObject({ kind: "text", text: dictionary["settings.noWorkspace"] })
    expect(noSession.calls.filter((call) => call.method === "getMode")).toHaveLength(0)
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
    const loadingCardProps = {
      w: "full",
      gap: 8,
      pad: 12,
      radius: 12,
      fill: "surface-1",
      border: "border-weak",
    }
    const loadingText = { kind: "text", text: "Loading Team tasks…", props: { color: "text-weak", size: 12 } }
    const noSession = mock.panel?.render(mock.view, { directory }) as GuiNode
    expect(noSession).toMatchObject({ kind: "col", props: shellProps })
    expect(noSession.children).toHaveLength(1)
    expect(noSession.children?.[0]).toMatchObject({ kind: "col", props: loadingCardProps })
    expect(findNode(noSession.children?.[0] as GuiNode, "text")).toMatchObject(loadingText)
    const noDirectory = mock.panel?.render(mock.view, { sessionId: "ses_gui" }) as GuiNode
    expect(noDirectory).toMatchObject({ kind: "col", props: shellProps })
    expect(noDirectory.children?.[0]).toMatchObject({ kind: "col", props: loadingCardProps })
    expect(findNode(noDirectory.children?.[0] as GuiNode, "text")).toMatchObject(loadingText)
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
      kind: "col",
      props: {
        w: "full",
        gap: 8,
        pad: 12,
        radius: 12,
        fill: "surface-1",
        border: "border-weak",
      },
    })
    expect(findNode(loading.children?.[0] as GuiNode, "text")).toMatchObject({
      kind: "text",
      text: "Loading Team tasks…",
      props: { color: "text-weak", size: 12 },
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
    expect(texts).not.toContain("●")
    expect(texts).not.toContain("○")
    expect(texts).toContain("60%")
    expect(texts).toContain("3 / 5 tasks completed")
    expect(texts).toContain("Coordination")
    expect(texts).toContain("duplicate rate 20%")
    expect(texts).toContain("Showing 2 of 5 tasks (limit 100).")
    expect(texts).toContain("Tasks: 5")
    expect(texts).toContain("Members: 2")
    expect(texts).toContain("queued")
    expect(texts).not.toContain("Members · 2")
    expect(texts).not.toContain("Members: lead, empiric")
    expect(texts).not.toContain("›")

    const rootChildren = rendered.children ?? []
    expect(rootChildren.map((child) => child.kind)).toEqual(["col", "row", "row", "col", "col", "text", "col"])

    const heroCard = rootChildren[0] as GuiNode
    expect(heroCard).toMatchObject({
      kind: "col",
      props: { w: "full", gap: 10, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
    })
    const heroHeader = heroCard.children?.[0] as GuiNode
    expect(heroHeader).toMatchObject({ kind: "row", props: { w: "full", gap: 10, align: "center" } })
    expect(collectNodes(heroHeader, "text")[0]).toMatchObject({
      kind: "text",
      text: "60%",
      props: { size: 24, weight: "semibold" },
    })
    expect(collectNodes(heroHeader, "text")[1]).toMatchObject({
      kind: "text",
      text: "3 / 5 tasks completed",
      props: { size: 11, color: "text-weak", grow: 1, shrink: true },
    })
    expect(heroHeader.children?.[2]).toMatchObject({
      kind: "button",
      props: { text: "Refresh", icon: "refresh", variant: "ghost", size: "small" },
    })
    const summaryBar = heroCard.children?.[1] as GuiNode
    expect(summaryBar).toMatchObject({ kind: "row", props: { w: "full", h: 6, gap: 2, align: "center" } })
    expect(summaryBar.children?.map((segment) => ({ kind: segment.kind, props: segment.props }))).toEqual([
      { kind: "box", props: { grow: 3, h: 6, radius: 3, fill: "status-success" } },
      { kind: "box", props: { grow: 1, h: 6, radius: 3, fill: "accent" } },
      { kind: "box", props: { grow: 2, h: 6, radius: 3, fill: "status-warning" } },
    ])
    const legendRow = heroCard.children?.[2] as GuiNode
    expect(legendRow).toMatchObject({ kind: "row", props: { w: "full", gap: 10, align: "center", wrap: true } })
    expect(textValues(legendRow)).toEqual(["completed", "3", "in progress", "1", "pending", "2"])
    expect(collectNodes(legendRow, "box").map((dot) => dot.props)).toEqual([
      { w: 6, h: 6, radius: 3, fill: "status-success", shrink: false },
      { w: 6, h: 6, radius: 3, fill: "accent", shrink: false },
      { w: 6, h: 6, radius: 3, fill: "status-warning", shrink: false },
    ])

    const statRowOne = rootChildren[1] as GuiNode
    const statRowTwo = rootChildren[2] as GuiNode
    expect(statRowOne).toMatchObject({ kind: "row", props: { w: "full", gap: 8 } })
    expect(statRowTwo).toMatchObject({ kind: "row", props: { w: "full", gap: 8 } })
    expect(guiStatCards(statRowOne)).toEqual([
      { fill: "accent-subtle", texts: ["Tasks", "5"] },
      { fill: "status-info-bg", texts: ["In progress", "1"] },
      { fill: "status-warning-bg", texts: ["Pending", "2"] },
    ])
    expect(guiStatCards(statRowTwo)).toEqual([
      { fill: "status-success-bg", texts: ["Completed", "3"] },
      { fill: "surface-2", texts: ["Members", "2"] },
      { fill: "status-info-bg", texts: ["Working", "1"] },
    ])
    for (const card of [...(statRowOne.children ?? []), ...(statRowTwo.children ?? [])]) {
      expect(card).toMatchObject({
        kind: "col",
        props: { grow: 1, minW: 0, gap: 2, pad: 10, radius: 10, border: "border-weak" },
      })
    }

    const coordinationCard = rootChildren[3] as GuiNode
    expect(coordinationCard).toMatchObject({
      kind: "col",
      props: { w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
    })
    expect(coordinationCard.children?.[0]).toMatchObject({
      kind: "text",
      text: "Coordination",
      props: { weight: "semibold", size: 13 },
    })
    const coordinationRows = coordinationCard.children?.slice(1) as GuiNode[]
    expect(coordinationRows).toHaveLength(2)
    expect(coordinationRows.every((row) => row.kind === "row" && row.props?.w === "full" && row.props?.gap === 8)).toBe(
      true,
    )
    const coordinationTiles = coordinationRows.flatMap((row) => row.children ?? [])
    expect(coordinationTiles).toHaveLength(4)
    expect(coordinationTiles.map((tile) => ({ fill: tile.props?.fill, texts: textValues(tile) }))).toEqual([
      { fill: "status-danger-bg", texts: ["Collisions", "1"] },
      { fill: "status-warning-bg", texts: ["Reclaims", "2"] },
      { fill: "status-info-bg", texts: ["Wakes", "5", "duplicate rate 20%"] },
      { fill: "status-danger-bg", texts: ["Duplicates", "1"] },
    ])
    expect(coordinationTiles.map((tile) => collectNodes(tile, "box")[0]?.props?.fill)).toEqual([
      "status-danger",
      "status-warning",
      "status-info",
      "status-danger",
    ])
    expect(
      collectNodes(coordinationTiles[0] as GuiNode, "text").find((node) => node.text === "1")?.props,
    ).toMatchObject({ size: 20, weight: "semibold" })

    expect(collectNodes(rendered, "pill").map((pill) => pill.props)).toEqual([
      { text: "In progress 1", tone: "accent", px: 6, py: 2 },
      { text: "in progress", tone: "accent", px: 6, py: 2 },
      { text: "pending", tone: "warning", px: 6, py: 2 },
      { text: "Working agents: 1", tone: "accent", px: 6, py: 2 },
      { text: "working", tone: "accent", px: 6, py: 2 },
    ])
    expect(collectNodes(rendered, "button")).toHaveLength(1)

    const tasksCard = rootChildren[4] as GuiNode
    expect(tasksCard).toMatchObject({
      kind: "col",
      props: { w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
    })
    const taskHeader = tasksCard.children?.[0] as GuiNode
    expect(taskHeader).toMatchObject({ kind: "row", props: { w: "full", gap: 6, align: "center" } })
    expect(textValues(taskHeader)).toEqual(["Tasks: 5"])
    expect(collectNodes(taskHeader, "text")[0]?.props).toMatchObject({ weight: "semibold", size: 13 })
    expect(collectNodes(taskHeader, "pill").map((pill) => pill.props)).toEqual([
      { text: "In progress 1", tone: "accent", px: 6, py: 2 },
    ])
    expect(tasksCard.children?.[1]).toMatchObject({ kind: "divider", props: { w: "full" } })
    expect(collectNodes(tasksCard, "divider")).toHaveLength(1)
    expect(tasksCard.children?.map((child) => child.kind)).toEqual(["row", "divider", "row", "row"])
    const taskRows = tasksCard.children?.slice(2) as GuiNode[]
    expect(taskRows).toHaveLength(2)
    expect(taskRows.map((row) => textValues(row))).toEqual([
      ["task-1", "Audit the parser", "lead"],
      ["task-2", "Write the smoke", "unassigned"],
    ])
    expect(taskRows[0]?.props).toMatchObject({
      key: "task-1",
      w: "full",
      gap: 6,
      align: "center",
      pad: 8,
      radius: 8,
      fill: "accent-subtle",
      role: "button",
      label: "Audit the parser",
    })
    expect(taskRows[1]?.props).toMatchObject({
      key: "task-2",
      w: "full",
      gap: 6,
      align: "center",
      pad: 8,
      radius: 8,
      fill: "surface-2",
      role: "button",
      label: "Write the smoke",
    })
    expect(typeof taskRows[0]?.props?.onPress).toBe("function")
    expect(typeof taskRows[1]?.props?.onPress).toBe("function")
    expect(taskRows[0]?.props?.help).toBe(
      "Reproduce the defect and fix it\nOwner: lead\nrev 2\nwrite scopes: lib/parser\nlease expired; evidence required\nblocked by task-0\nevidence: test:parser",
    )
    expect(taskRows[1]?.props?.help).toBe("Cover the new RPC\nOwner: unassigned\nrev 1\nready")
    expect(taskRows[0]?.children?.map((child) => child.kind)).toEqual(["box", "text", "text", "text", "pill"])
    expect(taskRows[1]?.children?.map((child) => child.kind)).toEqual(["box", "text", "text", "text", "pill"])
    expect(taskRows[0]?.children?.[0]).toMatchObject({
      kind: "box",
      props: { w: 6, h: 6, radius: 3, fill: "accent", shrink: false },
    })
    expect(taskRows[1]?.children?.[0]).toMatchObject({
      kind: "box",
      props: { w: 6, h: 6, radius: 3, fill: "status-warning", shrink: false },
    })
    expect(collectNodes(taskRows[0] as GuiNode, "pill").map((pill) => pill.props)).toEqual([
      { text: "in progress", tone: "accent", px: 6, py: 2 },
    ])
    expect(collectNodes(taskRows[1] as GuiNode, "pill").map((pill) => pill.props)).toEqual([
      { text: "pending", tone: "warning", px: 6, py: 2 },
    ])
    const task1Cells = collectNodes(taskRows[0] as GuiNode, "text")
    expect(task1Cells[0]?.props).toMatchObject({ mono: true, size: 11, w: 54, maxLines: 1 })
    expect(task1Cells[1]?.props).toMatchObject({
      weight: "semibold",
      size: 12,
      grow: 1,
      shrink: true,
      maxLines: 1,
    })
    expect(task1Cells[2]?.props).toMatchObject({ size: 11, w: 76, maxLines: 1, color: "text-weak" })
    const task2Cells = collectNodes(taskRows[1] as GuiNode, "text")
    expect(task2Cells[0]?.props).toMatchObject({ mono: true, size: 11, w: 54, maxLines: 1 })
    expect(task2Cells[1]?.props).toMatchObject({ size: 12, grow: 1, shrink: true, maxLines: 1 })
    expect(task2Cells[1]?.props?.weight).toBeUndefined()
    expect(task2Cells[2]?.props).toMatchObject({ size: 11, w: 76, maxLines: 1, color: "text-weak" })
    expect(collectNodes(rendered, "col").filter((node) => node.props?.key !== undefined)).toHaveLength(0)
    const surfaceCards = collectNodes(rendered, "col").filter((node) => node.props?.fill === "surface-1")
    expect(surfaceCards).toHaveLength(4)
    expect(surfaceCards.every((node) => (node.props?.pad as number) > 0)).toBe(true)
    const truncatedIndex = rootChildren.findIndex(
      (child) => child.kind === "text" && textValues(child).includes("Showing 2 of 5 tasks (limit 100)."),
    )
    expect(truncatedIndex).toBe(5)
    const membersIndex = rootChildren.findIndex(
      (child) => child.kind === "col" && child.props?.fill === "surface-1" && textValues(child).includes("Members: 2"),
    )
    expect(membersIndex).toBe(6)
    expect(rootChildren).toHaveLength(7)

    const membersCard = rootChildren[membersIndex] as GuiNode
    expect(membersCard.props).toMatchObject({
      w: "full",
      gap: 8,
      pad: 12,
      radius: 12,
      fill: "surface-1",
      border: "border-weak",
    })
    const memberHeader = membersCard.children?.[0] as GuiNode
    expect(memberHeader).toMatchObject({ kind: "row", props: { w: "full", gap: 6, align: "center" } })
    expect(textValues(memberHeader)).toEqual(["Members: 2"])
    expect(collectNodes(memberHeader, "text")[0]?.props).toMatchObject({ weight: "semibold", size: 13 })
    expect(collectNodes(memberHeader, "pill").map((pill) => pill.props)).toEqual([
      { text: "Working agents: 1", tone: "accent", px: 6, py: 2 },
    ])
    const dividers = collectNodes(membersCard, "divider")
    expect(dividers).toHaveLength(1)
    expect(dividers.every((node) => node.props?.w === "full")).toBe(true)
    expect(membersCard.children?.map((child) => child.kind)).toEqual(["row", "divider", "row", "row"])
    const memberRows = collectNodes(membersCard, "row").filter((row) => row.props?.role === "button")
    expect(memberRows).toHaveLength(2)
    expect(memberRows[0]?.props).toMatchObject({
      w: "full",
      gap: 8,
      align: "center",
      pad: 8,
      radius: 8,
      fill: "surface-2",
      role: "button",
      label: "empiric",
      help: "Open session empiric",
    })
    expect(memberRows[1]?.props).toMatchObject({
      w: "full",
      gap: 8,
      align: "center",
      pad: 8,
      radius: 8,
      fill: "surface-2",
      role: "button",
      label: "lead",
      help: "Open session lead",
    })
    const empiricStamp = formatStamp(1234567890000)
    expect(memberRows.map((row) => textValues(row))).toEqual([
      ["empiric", "member · empiric", empiricStamp],
      ["lead", "lead · build", "—", "queued"],
    ])
    expect(memberRows[0]?.children?.[0]).toMatchObject({
      kind: "box",
      props: { w: 22, h: 22, radius: 11, fill: "accent-subtle", center: true },
    })
    expect(memberRows[0]?.children?.[0]?.children?.[0]).toMatchObject({
      kind: "box",
      props: { w: 8, h: 8, radius: 4, fill: "accent" },
    })
    expect(memberRows[1]?.children?.[0]).toMatchObject({
      kind: "box",
      props: { w: 22, h: 22, radius: 11, fill: "surface-3", center: true },
    })
    expect(memberRows[1]?.children?.[0]?.children?.[0]).toMatchObject({
      kind: "box",
      props: { w: 8, h: 8, radius: 4, fill: "surface-4" },
    })
    const empiricCells = collectNodes(memberRows[0] as GuiNode, "text")
    expect(empiricCells[0]?.props).toMatchObject({
      weight: "semibold",
      size: 12,
      maxLines: 1,
    })
    expect(empiricCells[1]?.props).toMatchObject({ size: 10, color: "text-weak", maxLines: 1 })
    expect(empiricCells[2]?.props).toMatchObject({ w: 96, size: 10, color: "text-weak", maxLines: 1 })
    expect(collectNodes(memberRows[0] as GuiNode, "pill").map((pill) => pill.props)).toEqual([
      { text: "working", tone: "accent", px: 6, py: 2 },
    ])
    const leadCells = collectNodes(memberRows[1] as GuiNode, "text")
    expect(leadCells[0]?.props).toMatchObject({ size: 12, maxLines: 1 })
    expect(leadCells[0]?.props?.weight).toBeUndefined()
    expect(leadCells[1]?.props).toMatchObject({ size: 10, color: "text-weak", maxLines: 1 })
    expect(collectNodes(memberRows[1] as GuiNode, "pill")).toEqual([])
    const leadIdle = collectNodes(memberRows[1] as GuiNode, "box").find((box) => textValues(box).includes("queued"))
    expect(leadIdle).toMatchObject({
      kind: "box",
      props: { px: 6, py: 2, radius: 10, fill: "surface-3" },
    })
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
    mock.state["ses_gui"] = { mode: "team", source: "stored", configuredMode: "light" }
    const beforeMode = mock.calls.filter((call) => call.method === "getTeam").length
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "team", source: "stored", configuredMode: "light", sessionID: "ses_gui" },
      })
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam").length).toBe(beforeMode + 1)
    expect(textValues(mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode)).toContain(
      dictionary["team.disabled"],
    )
  })

  test("Team summary shows completion percent, segmented bar tones and the empty-track fallback", async () => {
    const directory = path.join(ROOT, "work", "gui-team-summary")
    const segmentedBoard = {
      ...activeBoard,
      total: 10,
      counts: { pending: 1, in_progress: 2, completed: 4, deleted: 1 },
    }
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: segmentedBoard } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const heroCard = (rendered.children ?? [])[0] as GuiNode
    const heroTexts = textValues(heroCard)
    expect(heroTexts[0]).toBe("40%")
    expect(heroTexts[1]).toBe("4 / 10 tasks completed")
    expect(collectNodes(heroCard, "text")[0]?.props).toMatchObject({ size: 24, weight: "semibold" })
    const summaryBar = collectNodes(heroCard, "row").find(
      (row) => row.props?.h === 6 && row.props?.gap === 2,
    ) as GuiNode
    expect(summaryBar.children?.map((segment) => segment.props)).toEqual([
      { grow: 4, h: 6, radius: 3, fill: "status-success" },
      { grow: 2, h: 6, radius: 3, fill: "accent" },
      { grow: 1, h: 6, radius: 3, fill: "status-warning" },
      { grow: 1, h: 6, radius: 3, fill: "surface-4" },
    ])
    const legend = collectNodes(heroCard, "row").find(
      (row) => row.props?.wrap === true && row.children?.length === 4,
    ) as GuiNode
    expect(textValues(legend)).toEqual(["completed", "4", "in progress", "2", "pending", "1", "deleted", "1"])
    expect(collectNodes(legend, "box").map((dot) => dot.props?.fill)).toEqual([
      "status-success",
      "accent",
      "status-warning",
      "surface-4",
    ])

    // A board with no tasks renders 0% and one neutral track instead of an empty row.
    mock.setTeamBoard("ses_gui", {
      ...activeBoard,
      tasks: [],
      total: 0,
      counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
    })
    const refresh = findNode(rendered, "button")?.props?.onPress
    expect(typeof refresh).toBe("function")
    if (typeof refresh === "function") refresh()
    await mock.flush()
    const emptyRendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const emptyHero = (emptyRendered.children ?? [])[0] as GuiNode
    expect(textValues(emptyHero).slice(0, 2)).toEqual(["0%", "0 / 0 tasks completed"])
    const emptyBar = collectNodes(emptyHero, "row").find((row) => row.props?.h === 6 && row.props?.gap === 2) as GuiNode
    expect(emptyBar.children?.map((segment) => segment.props)).toEqual([
      { grow: 1, h: 6, radius: 3, fill: "surface-3" },
    ])
    expect(textValues(emptyHero)).toEqual([
      "0%",
      "0 / 0 tasks completed",
      "completed",
      "0",
      "in progress",
      "0",
      "pending",
      "0",
    ])
  })

  test("Team stat cards and coordination tiles switch pastel fills for zero and non-zero metrics", async () => {
    const directory = path.join(ROOT, "work", "gui-team-tiles")
    const zeroTileBoard = {
      ...activeBoard,
      total: 5,
      counts: { pending: 3, in_progress: 0, completed: 2, deleted: 0 },
      telemetry: { claimCollisions: 0, staleLeaseReclaims: 3, wakes: 4, duplicateWakes: 2, duplicateWakeRate: 0.25 },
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
      ],
    }
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: zeroTileBoard } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const rootChildren = rendered.children ?? []
    expect(guiStatCards(rootChildren[1] as GuiNode)).toEqual([
      { fill: "accent-subtle", texts: ["Tasks", "5"] },
      { fill: "status-info-bg", texts: ["In progress", "0"] },
      { fill: "status-warning-bg", texts: ["Pending", "3"] },
    ])
    expect(guiStatCards(rootChildren[2] as GuiNode)).toEqual([
      { fill: "status-success-bg", texts: ["Completed", "2"] },
      { fill: "surface-2", texts: ["Members", "1"] },
      { fill: "surface-2", texts: ["Working", "0"] },
    ])
    const completedCard = (rootChildren[2] as GuiNode).children?.[0] as GuiNode
    expect(collectNodes(completedCard, "text")[0]?.props).toMatchObject({ size: 11, color: "text-weak" })
    expect(collectNodes(completedCard, "text")[1]?.props).toMatchObject({ size: 20, weight: "semibold" })
    const coordinationCard = rootChildren[3] as GuiNode
    const tiles = (coordinationCard.children ?? []).slice(1).flatMap((row) => row.children ?? [])
    expect(tiles.map((tile) => ({ fill: tile.props?.fill, texts: textValues(tile) }))).toEqual([
      { fill: "surface-2", texts: ["Collisions", "0"] },
      { fill: "status-warning-bg", texts: ["Reclaims", "3"] },
      { fill: "status-info-bg", texts: ["Wakes", "4", "duplicate rate 25%"] },
      { fill: "status-danger-bg", texts: ["Duplicates", "2"] },
    ])
    expect(tiles.map((tile) => collectNodes(tile, "box")[0]?.props?.fill)).toEqual([
      "status-success",
      "status-warning",
      "status-info",
      "status-danger",
    ])
  })

  test("Team task rows use status dots and pills and member rows use avatar badges", async () => {
    const directory = path.join(ROOT, "work", "gui-team-rows")
    const rowsBoard = {
      ...activeBoard,
      total: 4,
      counts: { pending: 1, in_progress: 1, completed: 1, deleted: 1 },
      tasks: [
        { ...activeBoard.tasks[0], id: "task-1", subject: "Active task", status: "in_progress", owner: "lead" },
        { ...activeBoard.tasks[1], id: "task-2", subject: "Pending task", status: "pending", owner: "" },
        { ...activeBoard.tasks[0], id: "task-3", subject: "Done task", status: "completed", owner: "empiric" },
        { ...activeBoard.tasks[1], id: "task-4", subject: "Gone task", status: "deleted", owner: "lead" },
      ],
      members: [
        {
          name: "lead",
          sessionID: "ses_root",
          role: "lead",
          agent: "build",
          current: true,
          active: false,
          lastActiveAt: 0,
          title: "Root session",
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
    }
    const mock = guiMock({ dictionary, directory, teamBoards: { ses_gui: rowsBoard } })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const tasksCard = collectNodes(rendered, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Tasks: 4"),
    ) as GuiNode
    expect(tasksCard).toBeDefined()
    const taskRows = collectNodes(tasksCard, "row").filter(
      (row) => typeof row.props?.key === "string" && row.props.key.startsWith("task-"),
    )
    expect(taskRows.map((row) => row.props?.key)).toEqual(["task-1", "task-2", "task-3"])
    expect(taskRows.map((row) => row.props?.fill)).toEqual(["accent-subtle", "surface-2", "surface-2"])
    expect(taskRows.map((row) => row.children?.[0]?.props?.fill)).toEqual([
      "accent",
      "status-warning",
      "status-success",
    ])
    expect(taskRows.map((row) => collectNodes(row, "pill").map((pill) => pill.props))).toEqual([
      [{ text: "in progress", tone: "accent", px: 6, py: 2 }],
      [{ text: "pending", tone: "warning", px: 6, py: 2 }],
      [{ text: "completed", tone: "success", px: 6, py: 2 }],
    ])
    // R10: deleted tombstones never render as task rows; they stay in counts/legend only.
    expect(collectNodes(tasksCard, "row").some((row) => row.props?.key === "task-4")).toBe(false)
    expect(textValues(tasksCard)).not.toContain("Gone task")
    expect(taskRows[0]?.props).toMatchObject({
      role: "button",
      label: "Active task",
      help: "Reproduce the defect and fix it\nOwner: lead\nrev 2\nwrite scopes: lib/parser\nlease expired; evidence required\nblocked by task-0\nevidence: test:parser",
    })
    expect(taskRows[2]?.props?.help).toBe(
      "Reproduce the defect and fix it\nOwner: empiric\nrev 2\nwrite scopes: lib/parser\nlease expired; evidence required\nblocked by task-0\nevidence: test:parser",
    )
    expect(collectNodes(rendered, "pill").find((pill) => pill.props?.text === "In progress 1")?.props).toEqual({
      text: "In progress 1",
      tone: "accent",
      px: 6,
      py: 2,
    })

    const membersCard = collectNodes(rendered, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Members: 2"),
    ) as GuiNode
    expect(membersCard).toBeDefined()
    const memberRows = collectNodes(membersCard, "row").filter((row) => row.props?.role === "button")
    expect(memberRows.map((row) => row.props?.label)).toEqual(["empiric", "Root session"])
    expect(memberRows.map((row) => row.props?.help)).toEqual(["Open session empiric", "Open session Root session"])
    expect(memberRows[1]?.children?.[0]).toMatchObject({
      kind: "box",
      props: { w: 22, h: 22, radius: 11, fill: "surface-3", center: true },
    })
    expect(memberRows[1]?.children?.[0]?.children?.[0]).toMatchObject({
      kind: "box",
      props: { w: 8, h: 8, radius: 4, fill: "surface-4" },
    })
    expect(collectNodes(memberRows[0] as GuiNode, "pill").map((pill) => pill.props)).toEqual([
      { text: "working", tone: "accent", px: 6, py: 2 },
    ])
    expect(collectNodes(memberRows[1] as GuiNode, "pill")).toEqual([])
    const openEmpiric = memberRows[0]?.props?.onPress
    expect(typeof openEmpiric).toBe("function")
    if (typeof openEmpiric === "function") openEmpiric()
    expect(mock.tabsCalls).toEqual([{ sessionId: "ses_child" }])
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
    expect(detailTexts).toContain("Audit the parser")
    expect(detailTexts).toContain("Reproduce the defect and fix it")
    expect(detailTexts).toContain("lease expired; evidence required")
    expect(detailTexts).toContain("Owner: lead")
    expect(detailTexts).toContain("rev 2")
    expect(detailTexts).toContain(`Updated: ${formatStamp(456)}`)
    expect(detailTexts).toContain("Description")
    expect(detailTexts).toContain("Blocked by")
    expect(detailTexts).toContain("Write scopes")
    expect(detailTexts).toContain("Evidence")
    expect(detailTexts).not.toContain("blocked by task-0")
    expect(detailTexts).not.toContain("write scopes: lib/parser")
    expect(detailTexts).not.toContain("evidence: test:parser")
    expect(detailTexts).not.toContain("Tasks: 5")
    expect(detailTexts).not.toContain("Write the smoke")
    const detailCard = collectNodes(detail, "col").find(
      (node) => node.props?.fill === "surface-1" && textValues(node).includes("Task task-1"),
    ) as GuiNode | undefined
    expect(detailCard).toBeDefined()
    expect(detailCard).toMatchObject({
      kind: "col",
      props: { w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
    })
    const detailHeader = detailCard?.children?.[0] as GuiNode
    expect(detailHeader).toMatchObject({ kind: "row", props: { w: "full", gap: 8, align: "center" } })
    expect(detailHeader.children?.[1]).toMatchObject({ kind: "spacer" })
    expect(collectNodes(detailHeader, "pill").map((pill) => pill.props)).toEqual([
      { text: "in progress", tone: "accent", px: 6, py: 2 },
    ])
    expect(collectNodes(detailHeader, "text")[0]).toMatchObject({
      kind: "text",
      text: "task-1",
      props: { mono: true, size: 11, color: "text-weak" },
    })
    expect(detailCard?.children?.[1]).toMatchObject({
      kind: "text",
      text: "Task task-1",
      props: { weight: "semibold", size: 13 },
    })
    expect(detailCard?.children?.[2]).toMatchObject({ kind: "divider", props: { w: "full" } })
    expect(detailCard?.children?.[3]).toMatchObject({
      kind: "text",
      text: "Audit the parser",
      props: { size: 14, weight: "semibold" },
    })
    const descriptionText = collectNodes(detailCard as GuiNode, "text").find(
      (node) => node.text === "Reproduce the defect and fix it",
    )
    expect(descriptionText?.props).toMatchObject({ size: 12, selectable: true })
    expect(descriptionText?.props?.maxLines).toBeUndefined()
    const descriptionScroll = collectNodes(detailCard as GuiNode, "box").find(
      (node) => node.props?.maxH === 260 && node.props?.scrollY === true,
    )
    expect(descriptionScroll).toBeDefined()
    expect(descriptionScroll?.props).toMatchObject({
      w: "full",
      maxH: 260,
      scrollY: true,
      fill: "surface-2",
      radius: 8,
      pad: 10,
    })
    expect(textValues(descriptionScroll as GuiNode)).toContain("Reproduce the defect and fix it")
    const metaCards = collectNodes(detailCard as GuiNode, "col").filter(
      (node) => node.props?.grow === 1 && node.props?.radius === 8 && node.props?.pad === 8,
    )
    expect(metaCards).toHaveLength(4)
    expect(metaCards.map((card) => card.props?.fill)).toEqual([
      "surface-2",
      "surface-2",
      "surface-2",
      "status-warning-bg",
    ])
    expect(metaCards.map((card) => textValues(card))).toEqual([
      ["Owner: lead"],
      ["rev 2"],
      [`Updated: ${formatStamp(456)}`],
      ["lease expired; evidence required"],
    ])
    const chips = collectNodes(detailCard as GuiNode, "box").filter(
      (node) => node.props?.pad === 6 && node.props?.radius === 6,
    )
    expect(chips.map((chip) => ({ fill: chip.props?.fill, texts: textValues(chip) }))).toEqual([
      { fill: "status-warning-bg", texts: ["task-0"] },
      { fill: "surface-2", texts: ["lib/parser"] },
      { fill: "status-success-bg", texts: ["test:parser"] },
    ])
    expect(collectNodes(chips[0] as GuiNode, "text")[0]?.props).toMatchObject({
      mono: true,
      size: 11,
      maxLines: 1,
    })
    expect(collectNodes(detailCard as GuiNode, "row").filter((row) => row.props?.wrap === true)).toHaveLength(3)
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
    const detailCardOf = (node: GuiNode) =>
      collectNodes(node, "col").find(
        (card) => card.props?.fill === "surface-1" && textValues(card).includes("Task task-1"),
      ) as GuiNode | undefined
    expect(collectNodes(detailCardOf(detail) as GuiNode, "pill").map((pill) => pill.props)).toEqual([
      { text: "in progress", tone: "accent", px: 6, py: 2 },
    ])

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
    expect(collectNodes(detailCardOf(updated) as GuiNode, "pill").map((pill) => pill.props)).toEqual([
      { text: "completed", tone: "success", px: 6, py: 2 },
    ])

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
    expect(texts).toContain("0%")
    expect(texts).toContain("0 / 0 tasks completed")
    expect(texts).toContain("Coordination")
    expect(texts).toContain("Members: 2")
    expect(texts).toContain("queued")
    expect(texts).not.toContain("working")
    expect(collectNodes(rendered, "pill").map((pill) => pill.props)).toEqual([
      { text: "Working agents: 1", tone: "accent", px: 6, py: 2 },
      { text: "working", tone: "accent", px: 6, py: 2 },
    ])
    expect(collectNodes(rendered, "button")).toHaveLength(1)

    const rootChildren = rendered.children ?? []
    expect(rootChildren.map((child) => child.kind)).toEqual(["col", "row", "row", "col", "col", "col"])
    const heroCard = rootChildren[0] as GuiNode
    expect(collectNodes(heroCard, "text")[0]).toMatchObject({
      kind: "text",
      text: "0%",
      props: { size: 24, weight: "semibold" },
    })
    const emptyBar = heroCard.children?.[1] as GuiNode
    expect(emptyBar).toMatchObject({ kind: "row", props: { w: "full", h: 6, gap: 2, align: "center" } })
    expect(emptyBar.children?.map((segment) => ({ kind: segment.kind, props: segment.props }))).toEqual([
      { kind: "box", props: { grow: 1, h: 6, radius: 3, fill: "surface-3" } },
    ])
    expect(textValues(heroCard.children?.[2] as GuiNode)).toEqual([
      "completed",
      "0",
      "in progress",
      "0",
      "pending",
      "0",
    ])
    expect(guiStatCards(rootChildren[1] as GuiNode)).toEqual([
      { fill: "accent-subtle", texts: ["Tasks", "0"] },
      { fill: "status-info-bg", texts: ["In progress", "0"] },
      { fill: "status-warning-bg", texts: ["Pending", "0"] },
    ])
    expect(guiStatCards(rootChildren[2] as GuiNode)).toEqual([
      { fill: "status-success-bg", texts: ["Completed", "0"] },
      { fill: "surface-2", texts: ["Members", "2"] },
      { fill: "status-info-bg", texts: ["Working", "1"] },
    ])
    const coordinationCard = rootChildren[3] as GuiNode
    const coordinationTiles = (coordinationCard.children ?? []).slice(1).flatMap((row) => row.children ?? [])
    expect(coordinationTiles).toHaveLength(4)
    expect(coordinationTiles.map((tile) => ({ fill: tile.props?.fill, texts: textValues(tile) }))).toEqual([
      { fill: "surface-2", texts: ["Collisions", "0"] },
      { fill: "surface-2", texts: ["Reclaims", "0"] },
      { fill: "surface-2", texts: ["Wakes", "0"] },
      { fill: "surface-2", texts: ["Duplicates", "0"] },
    ])
    expect(coordinationTiles.map((tile) => collectNodes(tile, "box")[0]?.props?.fill)).toEqual([
      "status-success",
      "status-success",
      "status-success",
      "status-success",
    ])
    const tasksCard = rootChildren[4] as GuiNode
    expect(tasksCard).toMatchObject({
      kind: "col",
      props: { w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
    })
    expect(tasksCard.children?.map((child) => child.kind)).toEqual(["row", "divider", "box"])
    const tasksHeader = tasksCard.children?.[0] as GuiNode
    expect(tasksHeader).toMatchObject({ kind: "row", props: { w: "full", gap: 6, align: "center" } })
    expect(textValues(tasksHeader)).toEqual(["Tasks: 0"])
    expect(collectNodes(tasksHeader, "text")[0]?.props).toMatchObject({ weight: "semibold", size: 13 })
    expect(collectNodes(tasksHeader, "pill")).toEqual([])
    expect(tasksCard.children?.[1]).toMatchObject({ kind: "divider", props: { w: "full" } })
    const emptyState = tasksCard.children?.[2] as GuiNode
    expect(emptyState).toMatchObject({
      kind: "box",
      props: { w: "full", pad: 14, radius: 8, fill: "surface-2", align: "center" },
    })
    expect(findNode(emptyState, "text")).toMatchObject({
      kind: "text",
      text: "No tasks yet",
      props: { size: 12, color: "text-weak" },
    })
    expect(collectNodes(tasksCard, "divider")).toHaveLength(1)
    expect(collectNodes(tasksCard, "row").filter((row) => row.props?.role === "button")).toHaveLength(0)
    expect(findNode(tasksCard, "button")).toBeUndefined()
    const surfaceCards = collectNodes(rendered, "col").filter((node) => node.props?.fill === "surface-1")
    expect(surfaceCards).toHaveLength(4)
    expect(surfaceCards.every((node) => node.props?.pad === 12)).toBe(true)
    expect(surfaceCards.filter((node) => node.props?.grow === 1)).toHaveLength(0)
    expect(collectNodes(rendered, "col").filter((node) => node.props?.key !== undefined)).toHaveLength(0)
    const membersCard = rootChildren[5] as GuiNode
    expect(membersCard.props).toMatchObject({
      w: "full",
      gap: 8,
      pad: 12,
      radius: 12,
      fill: "surface-1",
      border: "border-weak",
    })
    expect(collectNodes(membersCard, "divider")).toHaveLength(1)
    const membersHeader = membersCard.children?.[0] as GuiNode
    expect(textValues(membersHeader)).toEqual(["Members: 2"])
    expect(collectNodes(membersHeader, "pill").map((pill) => pill.props)).toEqual([
      { text: "Working agents: 1", tone: "accent", px: 6, py: 2 },
    ])
    const memberRows = collectNodes(membersCard, "row").filter((row) => row.props?.role === "button")
    expect(memberRows.map((row) => textValues(row))).toEqual([
      ["empiric", "member · empiric", formatStamp(1234567890000)],
      ["lead", "lead · build", "—", "queued"],
    ])
    const refresh = findNode(rendered, "button")
    expect(refresh?.props).toMatchObject({ text: "Refresh" })
    expect(refresh).toBe(collectNodes(heroCard, "button")[0])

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
    expect(
      allMemberRows.every((row, index) => {
        const role = index === 0 ? "lead" : "member"
        return textValues(row).join("|") === [String(row.props?.label), `${role} · general`, "—", "queued"].join("|")
      }),
    ).toBe(true)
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
      ["Fix parser", "lead · general", "—", "queued"],
      ["general-DyWY", "member · general", "—", "queued"],
      ["empiric-Aa5b", "member · empiric", "—", "queued"],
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
    expect(texts).toContain("0%")
    expect(texts).toContain("Coordination")
    expect(texts).toContain("Members: 2")
    expect(texts).toContain("queued")
    expect(texts).not.toContain("working")
    expect(texts).not.toContain("Working agents: 0")
    expect(collectNodes(rendered, "pill").map((pill) => pill.props)).toEqual([
      { text: "Working agents: 1", tone: "accent", px: 6, py: 2 },
      { text: "working", tone: "accent", px: 6, py: 2 },
    ])
    expect(collectNodes(rendered, "button")).toHaveLength(1)
    const rootChildren = rendered.children ?? []
    expect(rootChildren.map((child) => child.kind)).toEqual(["col", "row", "row", "col", "col", "col"])
    const heroCard = rootChildren[0] as GuiNode
    expect(collectNodes(heroCard, "text")[0]).toMatchObject({
      kind: "text",
      text: "0%",
      props: { size: 24, weight: "semibold" },
    })
    expect(guiStatCards(rootChildren[1] as GuiNode)).toEqual([
      { fill: "accent-subtle", texts: ["Tasks", "0"] },
      { fill: "status-info-bg", texts: ["In progress", "0"] },
      { fill: "status-warning-bg", texts: ["Pending", "0"] },
    ])
    expect(guiStatCards(rootChildren[2] as GuiNode)).toEqual([
      { fill: "status-success-bg", texts: ["Completed", "0"] },
      { fill: "surface-2", texts: ["Members", "2"] },
      { fill: "status-info-bg", texts: ["Working", "1"] },
    ])
    const coordinationTiles = ((rootChildren[3] as GuiNode).children ?? [])
      .slice(1)
      .flatMap((row) => row.children ?? [])
    expect(coordinationTiles.map((tile) => ({ fill: tile.props?.fill, texts: textValues(tile) }))).toEqual([
      { fill: "surface-2", texts: ["Collisions", "0"] },
      { fill: "surface-2", texts: ["Reclaims", "0"] },
      { fill: "surface-2", texts: ["Wakes", "0"] },
      { fill: "surface-2", texts: ["Duplicates", "0"] },
    ])
    const tasksCard = rootChildren[4] as GuiNode
    expect(tasksCard).toMatchObject({
      kind: "col",
      props: { w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
    })
    expect(textValues(tasksCard)).toEqual(["Tasks: 0", "No tasks yet"])
    expect(findNode(tasksCard, "button")).toBeUndefined()
    const membersCard = rootChildren[5] as GuiNode
    expect(membersCard).toMatchObject({
      kind: "col",
      props: { w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
    })
    expect(findNode(membersCard, "button")).toBeUndefined()
    const membersCardFound = rootChildren.find(
      (node) => node.kind === "col" && node.props?.fill === "surface-1" && textValues(node).includes("Members: 2"),
    ) as GuiNode
    expect(membersCardFound).toBe(membersCard)
    const memberRows = collectNodes(membersCard as GuiNode, "row").filter((row) => row.props?.role === "button")
    expect(memberRows.map((row) => row.props?.label)).toEqual(["empiric", "lead"])
    expect(memberRows.map((row) => textValues(row))).toEqual([
      ["empiric", "member · empiric", formatStamp(1234567890000)],
      ["lead", "lead · build", "—", "queued"],
    ])
    const activeName = collectNodes(memberRows[0] as GuiNode, "text").find((node) => node.text === "empiric")
    expect(activeName?.props).toMatchObject({ weight: "semibold", size: 12 })
    const idleName = collectNodes(memberRows[1] as GuiNode, "text").find((node) => node.text === "lead")
    expect(idleName?.props).toMatchObject({ size: 12 })
    expect(idleName?.props?.weight).toBeUndefined()
    expect(collectNodes(memberRows[0] as GuiNode, "pill").map((pill) => pill.props)).toEqual([
      { text: "working", tone: "accent", px: 6, py: 2 },
    ])
    expect(collectNodes(memberRows[1] as GuiNode, "pill")).toEqual([])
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
    expect(collectNodes(many, "pill")).toHaveLength(2)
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
    expect(textValues(manyRows[0] as GuiNode)).toEqual(["member-14", "member · general", formatStamp(999)])
    const manyHeader = (manyMembersCard as GuiNode).children?.[0] as GuiNode
    expect(textValues(manyHeader)).toEqual(["Members: 14"])
    expect(collectNodes(manyHeader, "pill").map((pill) => pill.props)).toEqual([
      { text: "Working agents: 1", tone: "accent", px: 6, py: 2 },
    ])
    expect(collectNodes(manyMembersCard as GuiNode, "divider")).toHaveLength(1)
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
    // R10: task-4 is a deleted tombstone and never renders as a row (11 rows, total stays 12).
    expect(taskShowMore?.props).toMatchObject({ text: "Show 1 more", variant: "ghost", size: "small" })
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
    expect(findNode(collapsedTasksCard, "button")?.props).toMatchObject({ text: "Show 1 more" })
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
    mock.state["ses_gui"] = { mode: "team", source: "stored", configuredMode: "light" }
    mock.triggerConnected()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(1)
    first.release()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(2)
    mock.state["ses_gui"] = { mode: "full", source: "stored", configuredMode: "light" }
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

  test("changed events are session-scoped even in one workspace: only the matching sessionID is updated", async () => {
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
    mock.state["ses_a"] = { mode: "light", source: "config", configuredMode: "light" }
    mock.state["ses_b"] = { mode: "team", source: "stored", configuredMode: "light" }
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.pill?.show({ sessionId: "ses_a", directory: dirA })
    mock.pill?.show({ sessionId: "ses_b", directory: dirB })
    await mock.flush()
    expect(mock.pill?.show({ sessionId: "ses_a", directory: dirA })?.label).toBe("Uni · light")
    expect(mock.pill?.show({ sessionId: "ses_b", directory: dirB })?.label).toBe("Uni · team")
    mock.state["ses_b"] = { mode: "full", source: "stored", configuredMode: "light" }
    const changedCallback = mock.events.find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")?.callback
    // An event without sessionID is ignored (no global layer fallback).
    changedCallback?.({
      type: "rpc.orchestrator.uni.changed",
      location: { directory: dirB },
      data: { mode: "full", source: "stored", configuredMode: "light" },
    })
    expect(mock.pill?.show({ sessionId: "ses_b", directory: dirB })?.label).toBe("Uni · team")
    changedCallback?.({
      type: "rpc.orchestrator.uni.changed",
      location: { directory: dirB },
      data: { mode: "full", source: "stored", configuredMode: "light", sessionID: "ses_b" },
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

  test("I2: a changed event invalidates an in-flight getMode so the stale answer cannot overwrite it", async () => {
    const directory = path.join(ROOT, "work", "gui-event-inflight-get")
    const mock = guiMock({ dictionary, directory })
    mock.state["ses_gui"] = {
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_gui",
      rootID: "ses_gui",
    }
    const gate = mock.deferNext("getMode")
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(1)
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "full", source: "stored", configuredMode: "light", sessionID: "ses_gui", rootID: "ses_gui" },
      })
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
    // The stale getMode response (light) arrives after the event and is ignored.
    gate.release()
    await mock.flush()
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
    // loading was reset, not wedged: a forced reload still applies a newer state.
    mock.state["ses_gui"] = {
      mode: "team",
      source: "stored",
      configuredMode: "light",
      sessionID: "ses_gui",
      rootID: "ses_gui",
    }
    mock.triggerConnected()
    await mock.flush()
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · team")
  })

  test("I2: a changed event invalidates an in-flight setMode answer and does not wedge busy", async () => {
    const directory = path.join(ROOT, "work", "gui-event-inflight-set")
    const mock = guiMock({ dictionary, directory })
    mock.state["ses_gui"] = {
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_gui",
      rootID: "ses_gui",
    }
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    const rows = mock.pill?.show({ sessionId: "ses_gui", directory })?.rows as { id: string; run: () => void }[]
    const gate = mock.deferNext("setMode")
    rows.find((row) => row.id === "team")?.run()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "setMode")).toHaveLength(1)
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "full", source: "stored", configuredMode: "light", sessionID: "ses_gui", rootID: "ses_gui" },
      })
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
    gate.release()
    await mock.flush()
    // The stale setMode response (team) is ignored; the event state stays.
    expect(mock.pill?.show({ sessionId: "ses_gui", directory })?.label).toBe("Uni · full")
    const storedRows = mock.pill?.show({ sessionId: "ses_gui", directory })?.rows as { id: string; run: () => void }[]
    storedRows.find((row) => row.id === "team")?.run()
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "setMode")).toHaveLength(2)
  })

  test("E3: a changed event for a child updates cached root and sibling entries with the same rootID", async () => {
    const directory = path.join(ROOT, "work", "gui-root-cache")
    const mock = guiMock({ dictionary, directory })
    mock.state["ses_root"] = {
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_root",
      rootID: "ses_root",
    }
    mock.state["ses_child"] = {
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_child",
      rootID: "ses_root",
    }
    mock.state["ses_sibling"] = {
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_sibling",
      rootID: "ses_root",
    }
    mock.state["ses_other"] = {
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_other",
      rootID: "ses_other",
    }
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    for (const id of ["ses_root", "ses_child", "ses_sibling", "ses_other"]) {
      mock.pill?.show({ sessionId: id, directory })
    }
    await mock.flush()
    for (const id of ["ses_root", "ses_child", "ses_sibling", "ses_other"]) {
      expect(mock.pill?.show({ sessionId: id, directory })?.label).toBe("Uni · light")
    }
    const before = mock.calls.filter((call) => call.method === "getMode").length
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "team", source: "stored", configuredMode: "light", sessionID: "ses_child", rootID: "ses_root" },
      })
    for (const id of ["ses_root", "ses_child", "ses_sibling"]) {
      expect(mock.pill?.show({ sessionId: id, directory })?.label).toBe("Uni · team")
    }
    expect(mock.pill?.show({ sessionId: "ses_other", directory })?.label).toBe("Uni · light")
    expect(mock.calls.filter((call) => call.method === "getMode")).toHaveLength(before)
  })

  test("I9: a changed event for a child reloads the loaded Team boards of its root and leaves other roots alone", async () => {
    const directory = path.join(ROOT, "work", "gui-root-team-boards")
    const otherBoard = { ...activeBoard, root: "ses_other", tasks: [activeBoard.tasks[0]] }
    const mock = guiMock({
      dictionary,
      directory,
      teamBoards: { ses_root: activeBoard, ses_other: otherBoard },
    })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    const renderRoot = () => mock.panel?.render(mock.view, { sessionId: "ses_root", directory }) as GuiNode
    const renderOther = () => mock.panel?.render(mock.view, { sessionId: "ses_other", directory }) as GuiNode
    renderRoot()
    await mock.flush()
    renderOther()
    await mock.flush()
    expect(textValues(renderRoot())).toContain("Audit the parser")
    expect(textValues(renderOther())).toContain("Audit the parser")
    const teamCalls = (sessionId: string) =>
      mock.calls.filter(
        (call) => call.method === "getTeam" && (call.input as { sessionID?: string }).sessionID === sessionId,
      )
    expect(teamCalls("ses_root")).toHaveLength(1)
    expect(teamCalls("ses_other")).toHaveLength(1)

    mock.setTeamBoard("ses_root", inactiveBoard)
    mock.events
      .find((entry) => entry.prefix === "rpc.orchestrator.uni.changed")
      ?.callback({
        type: "rpc.orchestrator.uni.changed",
        directory,
        data: { mode: "light", source: "stored", configuredMode: "light", sessionID: "ses_child", rootID: "ses_root" },
      })
    await mock.flush()
    // The root board is reloaded and now renders the unavailable hint.
    expect(teamCalls("ses_root")).toHaveLength(2)
    expect(textValues(renderRoot())).toContain(dictionary["team.unavailable"])
    // A foreign root is not touched; a never-loaded sibling board gets no RPC either.
    expect(teamCalls("ses_other")).toHaveLength(1)
    expect(teamCalls("ses_child")).toHaveLength(0)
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
    expect(collectNodes(taskCard as GuiNode, "pill").map((pill) => pill.props)).toEqual([
      { text: "in progress", tone: "accent", px: 6, py: 2 },
    ])
    expect(textValues(taskCard as GuiNode)).toEqual(["task-1", "Valid task", "lead"])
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
      mock.state["ses_gui"] = { mode: "team", source: "stored", configuredMode: "light" }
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
      mock.state["ses_gui"] = { mode: "full", source: "stored", configuredMode: "light" }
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
      mock.state["ses_gui"] = { mode: "full", source: "stored", configuredMode: "light" }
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
