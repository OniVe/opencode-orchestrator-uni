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
import type {
  TeamAgentsReport,
  TeamModeReport,
  TeamService,
  TeamStatsReport,
  TeamTaskListReport,
} from "../lib/team/service"
import type { TeamTaskView } from "../lib/team/types"
import {
  buildTeamBoard,
  emptyTeamBoard,
  TEAM_BOARD_JSON_SCHEMA,
  type TeamBoard,
  type TeamBoardTask,
} from "../lib/team/ui-board"

const ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)))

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
    await expect(controller.setMode("team")).rejects.toThrow("storage is unavailable")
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
})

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
      properties: { sessionID: { type: "string" } },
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
    expect(memberSchema.required).toEqual(["name", "sessionID", "role", "agent", "current"])
    expect(memberSchema.properties.role.enum).toEqual(["lead", "member"])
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

  test("buildTeamBoard answers the empty board when the service is missing or unavailable", async () => {
    expect(await buildTeamBoard(undefined, "ses_root")).toEqual(emptyTeamBoard())
    const calls: string[] = []
    const unavailable = teamServiceStub({
      available: false,
      mode: async () => {
        calls.push("mode")
        throw new Error("must not be called")
      },
    })
    expect(await buildTeamBoard(unavailable, "ses_root")).toEqual(emptyTeamBoard())
    expect(calls).toEqual([])
  })

  test("buildTeamBoard rejects an empty sessionID", async () => {
    const service = teamServiceStub()
    await expect(buildTeamBoard(service, "")).rejects.toThrow("sessionID")
    await expect(buildTeamBoard(service, "   ")).rejects.toThrow("sessionID")
    await expect(buildTeamBoard(service, 42 as unknown as string)).rejects.toThrow("sessionID")
  })

  test("disabled Team mode keeps counts/telemetry from teamStats and skips task/member listing", async () => {
    const signal = new AbortController().signal
    const seen: string[] = []
    const service = teamServiceStub({
      mode: async (sessionID, args, passed): Promise<TeamModeReport> => {
        seen.push(`mode:${sessionID}:${JSON.stringify(args)}:${passed === signal}`)
        return { root: "ses_root", enabled: false, selection: null, defaultEnabled: false }
      },
      teamStats: async (sessionID, args, passed): Promise<TeamStatsReport> => {
        seen.push(`stats:${sessionID}:${JSON.stringify(args)}:${passed === signal}`)
        return {
          root: "ses_root",
          enabled: false,
          tasks: { pending: 2, in_progress: 1, completed: 3, deleted: 4 },
          telemetry: {
            claimCollisions: 1,
            staleLeaseReclaims: 2,
            wakes: 3,
            duplicateWakes: 1,
            duplicateWakeRate: 1 / 3,
          },
        }
      },
      listTasks: async (): Promise<TeamTaskListReport> => {
        seen.push("listTasks")
        throw new Error("must not list tasks when Team mode is off")
      },
      listAgents: async (): Promise<TeamAgentsReport> => {
        seen.push("listAgents")
        throw new Error("must not list agents when Team mode is off")
      },
    })
    const board = await buildTeamBoard(service, "ses_root", signal)
    expect(seen).toEqual(["mode:ses_root:{}:true", "stats:ses_root:{}:true"])
    expect(board).toEqual({
      available: true,
      enabled: false,
      root: "ses_root",
      tasks: [],
      total: 0,
      members: [],
      counts: { pending: 2, in_progress: 1, completed: 3, deleted: 4 },
      telemetry: { claimCollisions: 1, staleLeaseReclaims: 2, wakes: 3, duplicateWakes: 1, duplicateWakeRate: 1 / 3 },
    })
  })

  test("disabled Team mode fills missing counts and a null duplicateWakeRate with zeros", async () => {
    const service = teamServiceStub({
      mode: async () => ({ root: "ses_root", enabled: false, selection: false, defaultEnabled: false }),
      teamStats: async () => ({
        root: "ses_root",
        enabled: false,
        tasks: { pending: 5 },
        telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: null },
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

  test("enabled Team mode lists up to 100 tasks and members with the documented fallbacks", async () => {
    const signal = new AbortController().signal
    const calls: string[] = []
    const service = teamServiceStub({
      mode: async (): Promise<TeamModeReport> => ({
        root: "ses_root",
        enabled: true,
        selection: true,
        defaultEnabled: false,
      }),
      teamStats: async (): Promise<TeamStatsReport> => ({
        root: "ses_root",
        enabled: true,
        tasks: { pending: 1, in_progress: 1, completed: 0, deleted: 0 },
        telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 2, duplicateWakes: 1, duplicateWakeRate: 0.5 },
      }),
      listTasks: async (sessionID, args, passed): Promise<TeamTaskListReport> => {
        calls.push(`listTasks:${sessionID}:${JSON.stringify(args)}:${passed === signal}`)
        return {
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
        }
      },
      listAgents: async (sessionID, passed): Promise<TeamAgentsReport> => {
        calls.push(`listAgents:${sessionID}:${passed === signal}`)
        return {
          teamRoot: "ses_root",
          members: [
            { name: "lead", sessionID: "ses_root", role: "lead", current: true },
            { name: "empiric", sessionID: "ses_child", role: "member", agent: "empiric", current: false },
          ],
        }
      },
    })
    const board = await buildTeamBoard(service, "ses_root", signal)
    expect(calls).toEqual(['listTasks:ses_root:{"limit":100}:true', "listAgents:ses_root:true"])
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
      { name: "lead", sessionID: "ses_root", role: "lead", agent: "", current: true },
      { name: "empiric", sessionID: "ses_child", role: "member", agent: "empiric", current: false },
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

function guiMock(options: {
  readonly dictionary: Record<string, string>
  readonly directory: string
  readonly teamBoards?: Record<string, unknown>
  readonly teamEnvelope?: "direct" | "output" | "data" | "dataOutput"
}) {
  const calls: { id: string; method: string; input: unknown; options: unknown }[] = []
  const toasts: unknown[] = []
  const events: { prefix: string; callback: (event: unknown) => void }[] = []
  const routedCallbacks: ((session: { id: string; directory: string } | undefined) => void)[] = []
  const signals: { version: number }[] = []
  let pill:
    | {
        show: (props: { sessionId: string; directory: string }) => Record<string, unknown> | null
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
  let failNextGet = false
  let failNextSet = false
  let failNextTeam = false

  const t = (key: string, params?: Record<string, unknown>): string => {
    const template = options.dictionary[key] ?? key
    return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params?.[name] ?? ""))
  }
  const Server = {
    IsLive: () => true,
    RpcAsync: async (id: string, method: string, input: unknown, requestOptions: unknown) => {
      calls.push({ id, method, input, options: requestOptions })
      if (method === "getMode") {
        if (failNextGet) {
          failNextGet = false
          return { ok: false, status: 500, error: "RPC unavailable" }
        }
        return { ok: true, status: 200, json: state[options.directory] }
      }
      if (method === "setMode") {
        if (failNextSet) {
          failNextSet = false
          return { ok: false, status: 500, error: "RPC unavailable" }
        }
        const mode = (input as { mode: string }).mode
        state[options.directory] = {
          mode,
          source: "stored",
          configuredMode: state[options.directory]?.configuredMode ?? "light",
        }
        return { ok: true, status: 200, json: state[options.directory] }
      }
      if (method === "resetMode") {
        state[options.directory] = {
          mode: state[options.directory]?.configuredMode ?? "light",
          source: "config",
          configuredMode: state[options.directory]?.configuredMode ?? "light",
        }
        return { ok: true, status: 200, json: state[options.directory] }
      }
      if (method === "getTeam") {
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
    Connected: { Connect: () => {} },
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
    Composer: { Directory: () => options.directory },
    I18n,
    Toast: {
      Error: (...args: unknown[]) => {
        toasts.push(args)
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
    for (let tick = 0; tick < 12; tick += 1) await Promise.resolve()
  }
  return {
    ctx,
    calls,
    toasts,
    events,
    routedCallbacks,
    state,
    teamState,
    flush,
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
    setTeamBoard: (sessionId: string, board: unknown) => {
      teamState[sessionId] = board
    },
    setTeamEnvelope: (value: "direct" | "output" | "data" | "dataOutput") => {
      teamEnvelope = value
    },
    view: {
      Memo: (_key: string, _version: string, build: () => GuiNode) => build(),
      Handler: (callback: (event: unknown) => void) => callback,
    },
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
      { name: "lead", sessionID: "ses_root", role: "lead", agent: "build", current: true },
      { name: "empiric", sessionID: "ses_child", role: "member", agent: "empiric", current: false },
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
    expect(resetButton?.props).toMatchObject({ text: "Reset" })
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
      width: 360,
    })
    const noSession = mock.panel?.render(mock.view, { directory }) as GuiNode
    expect(noSession).toMatchObject({ kind: "text", text: "Loading Team tasks…", props: { color: "text-weak" } })
    const noDirectory = mock.panel?.render(mock.view, { sessionId: "ses_gui" }) as GuiNode
    expect(noDirectory).toMatchObject({ kind: "text", text: "Loading Team tasks…", props: { color: "text-weak" } })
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
    expect(loading).toMatchObject({ kind: "text", text: "Loading Team tasks…", props: { color: "text-weak" } })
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
    expect(textValues(unavailable)).toContain(dictionary["team.unavailable"])
  })

  test("enabled Team board renders tasks, flags, telemetry and follows refresh/teamChanged/changed events", async () => {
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
    const texts = textValues(rendered)
    expect(texts).toContain("2 pending · 1 in progress · 3 completed")
    expect(texts).toContain("Members: lead, empiric")
    expect(texts).toContain("Audit the parser")
    expect(texts).toContain("Reproduce the defect and fix it")
    expect(texts).toContain("Owner: lead")
    expect(texts).toContain("Owner: unassigned")
    expect(texts).toContain("rev 2 · blocked by task-0 · lease expired · evidence required · evidence: test:parser")
    expect(texts).toContain("rev 1 · ready")
    expect(texts).toContain("Showing 2 of 5 tasks (limit 100).")
    expect(texts).toContain("Collisions 1 · reclaims 2 · wakes 5 · duplicate wakes 1")
    const pills = collectNodes(rendered, "pill")
    expect(pills.map((pill) => pill.props)).toEqual([
      { text: "in progress", tone: "accent" },
      { text: "pending", tone: "warning" },
    ])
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

  test("a Team RPC failure renders the error text with Refresh and does not loop the render", async () => {
    const directory = path.join(ROOT, "work", "gui-team-error")
    const mock = guiMock({ dictionary, directory })
    loadGuiPlugin()(mock.ctx)
    await mock.flush()
    mock.failNextTeam()
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    const rendered = mock.panel?.render(mock.view, { sessionId: "ses_gui", directory }) as GuiNode
    const errorText = collectNodes(rendered, "text").find((node) => node.text === "RPC unavailable")
    expect(errorText?.props).toMatchObject({ color: "status-danger" })
    expect(findNode(rendered, "button")?.props).toMatchObject({ text: "Refresh" })
    const count = mock.calls.filter((call) => call.method === "getTeam").length
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    mock.panel?.render(mock.view, { sessionId: "ses_gui", directory })
    await mock.flush()
    expect(mock.calls.filter((call) => call.method === "getTeam")).toHaveLength(count)
  })
})
