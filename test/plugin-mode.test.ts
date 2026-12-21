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
  test("the contract exposes getMode/setMode/resetMode and the changed event", () => {
    expect(PluginModeRpc.id).toBe(MODE_RPC_ID)
    expect(MODE_RPC_ID).toBe("orchestrator.uni")
    expect(Object.keys(PluginModeRpc.methods).sort()).toEqual(["getMode", "resetMode", "setMode"])
    expect(Object.keys(PluginModeRpc.events)).toEqual(["changed"])
    expect(PluginModeRpc.methods.setMode.input).toMatchObject({
      type: "object",
      properties: { mode: { enum: ["light", "team", "full"] } },
      required: ["mode"],
      additionalProperties: false,
    })
    expect(PluginModeRpc.events.changed.schema).toMatchObject({
      type: "object",
      required: ["mode", "source", "configuredMode"],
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
    expect(Object.keys(registered.handlers ?? {}).sort()).toEqual(["getMode", "resetMode", "setMode"])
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
    await handle?.emitChanged(state as never)
    expect(emitted).toEqual([{ name: "changed", data: state }])
    await handle?.cleanup()
    expect(disposals).toBe(1)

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
        row: (props: Record<string, unknown>, children: readonly GuiNode[]): GuiNode => ({
          kind: "row",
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

function guiMock(options: { readonly dictionary: Record<string, string>; readonly directory: string }) {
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
  let settingRefreshes = 0
  const state: Record<string, { mode: string; source: string; configuredMode: string }> = {
    [options.directory]: { mode: "light", source: "config", configuredMode: "light" },
  }
  let failNextGet = false
  let failNextSet = false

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
    flush,
    get pill() {
      return pill
    },
    get setting() {
      return setting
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

describe("Desktop GUI part", () => {
  const dictionary = JSON.parse(readFileSync(path.join(ROOT, "gui", "locales", "en.json"), "utf8")) as Record<
    string,
    string
  >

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
})
