/**
 * Regression net for the plugin's registration logic.
 *
 * The harness mimics the engine editors as observed in OpenCode 2.0.x:
 * `agent.update(id, fn)` upserts — when the id is absent it starts from the
 * default agent shape — and the transform callback runs synchronously.
 * Real end-to-end loading is verified separately against a live server.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Plugin } from "@opencode/plugin"
import plugin, {
  DEFAULT_COST_POLICY,
  DOCS_DIRECTORY,
  type Locale,
  localeDirectory,
  PLUGIN_ID,
  REFERENCE_NAME,
  readCostPolicyOptions,
  readModeOptions,
} from "../index"
import { type CommandModeController, registerKitCommands } from "../lib/commands"
import { appendContextNotes, CONTEXT_NOTE_METADATA_KEY, CONTEXT_NOTE_METADATA_VALUE } from "../lib/context-notes"
import { EventJournal, JOURNAL_KEY_PREFIX } from "../lib/event-journal"
import { type ModeState, type PluginMode, sessionModeStorageKey } from "../lib/plugin-mode"
import { teamProtocolNote } from "../lib/team/protocol-note"
import { TEAM_TOOL_NAMES } from "../lib/team/tools"
import { TEAM_LEDGER_KEY_PREFIX } from "../lib/team/types"
import { emptyTeamBoard } from "../lib/team/ui-board"
import { isTeamToolName } from "../lib/tool-visibility"
import { SESSION_INDEX_KEY } from "../lib/tools"
import { WRITE_GUARD_MESSAGE } from "../lib/write-guard"
import { checkToolTrace, parseToolInvocations } from "../tools/live-team-natural-smoke"
import { agentFiles, docFiles } from "./support/locales"

/**
 * Every successful `setup` creates a per-process private tool-output root; the
 * harness disposes each one after the test so the suite leaves no temp
 * directories behind. Disposal is idempotent for the session guard, and a test
 * that injects a failing dispose is already covered by the catch below.
 */
const pendingCleanups: (() => Promise<void> | void)[] = []

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

async function outcomeWithin<T>(
  promise: Promise<T>,
  ms: number,
): Promise<{ readonly timedOut: true } | { readonly timedOut: false; readonly value: T }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise.then((value) => ({ timedOut: false as const, value })),
      new Promise<{ readonly timedOut: true }>((resolve) => {
        timer = setTimeout(() => resolve({ timedOut: true }), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function trackSetup(ctx: Parameters<typeof plugin.setup>[0]) {
  const pending = plugin.setup(ctx)
  pending.then(
    (cleanup) => {
      if (typeof cleanup === "function") pendingCleanups.push(cleanup)
    },
    () => {
      // the test asserts the rejection; there is nothing to clean up
    },
  )
  return pending
}

afterEach(async () => {
  for (const cleanup of pendingCleanups.splice(0)) {
    try {
      await cleanup()
    } catch {
      // the test may already have disposed the plugin or injected a dispose fault
    }
  }
})

interface RuleDraft {
  action: string
  resource: string
  effect: string
}

interface AgentDraft {
  id: string
  name: string
  request: Record<string, Record<string, unknown>>
  mode: string
  hidden: boolean
  permissions: RuleDraft[]
  description?: string
  system?: string
  model?: unknown
}

interface CommandDraft {
  name: string
  description?: string
  execute: (input: {
    sessionID: string
    prompt: { text: string; files?: unknown; agents?: unknown; skills?: unknown }
    delivery: string
  }) => Promise<void>
}

/**
 * Unique location per harness. The plugin registry is keyed by
 * `ctx.location.directory` (B1), so every test must look like its own project;
 * reusing `process.cwd()` would make all tests share one setup.
 */
let harnessLocations = 0
function uniqueHarnessDirectory(): string {
  harnessLocations += 1
  return path.join(tmpdir(), `plugin-location-${process.pid}-${harnessLocations}`)
}

function createHarness(
  options?: unknown,
  faults: {
    readonly failingCommands?: boolean
    readonly failingAgentTransform?: boolean
    readonly failingReferenceTransform?: boolean
    readonly failingDispose?: boolean
    readonly hangingAgentTransform?: boolean
    readonly hangingCommandTransform?: boolean
    readonly hangingDispose?: boolean
    readonly hangingAgentDispose?: boolean
    readonly hangingReferenceDispose?: boolean
    readonly hangingRpcDispose?: boolean
    readonly hangingReferenceTransform?: boolean
    readonly noCommandApi?: boolean
    readonly failingPrompt?: boolean
    readonly failingToolTransform?: boolean
    readonly hangingRpcEmit?: boolean
    readonly hangingChangedEmit?: boolean
    readonly liveEventStream?: boolean
  } = {},
  directory: string = uniqueHarnessDirectory(),
  sharedStorage?: Map<string, unknown>,
  sessionGet: (input: { sessionID: string }) => Promise<unknown> = async () => ({ location: { directory } }),
) {
  const agents = new Map<string, AgentDraft>()
  const references = new Map<string, unknown>()
  const tools = new Map<string, unknown>()
  const commands = new Map<string, CommandDraft>()
  const prompts: unknown[] = []
  const syntheticNotices: unknown[] = []
  const storage = sharedStorage ?? new Map<string, unknown>()
  const sessionHooks = new Map<string, unknown[]>()
  const toolHooks = new Map<string, unknown[]>()
  const permissionHooks = new Map<string, unknown[]>()
  const subscriptionSignals: AbortSignal[] = []
  const disposalOrder: string[] = []
  const rpcDefinitions = new Map<string, unknown>()
  const rpcHandlers = new Map<string, Record<string, (...args: unknown[]) => Promise<unknown>>>()
  const rpcEvents: { readonly id: string; readonly name: string; readonly data: unknown }[] = []
  const liveEventSubscribers = new Set<{ queue: unknown[]; wake?: () => void }>()
  const pushEvent = (event: unknown): void => {
    for (const subscriber of liveEventSubscribers) {
      subscriber.queue.push(event)
      const wake = subscriber.wake
      subscriber.wake = undefined
      wake?.()
    }
  }
  let subscriptionSignal: AbortSignal | undefined
  let resolveAgentTransform: (() => void) | undefined
  let resolveReferenceTransform: (() => void) | undefined
  let resolveCommandTransform: (() => void) | undefined
  let permissionDisposals = 0
  let rpcDisposals = 0
  let agentTransformDisposals = 0
  let referenceTransformDisposals = 0
  let toolTransformDisposals = 0
  let agentTransformRegistrations = 0
  let referenceTransformRegistrations = 0
  let toolTransformRegistrations = 0
  let commandTransformRegistrations = 0

  const hookRegistration = (hooks: Map<string, unknown[]>, name: string, callback: unknown, onDispose?: () => void) => {
    let disposed = false
    const list = hooks.get(name) ?? []
    list.push(callback)
    hooks.set(name, list)
    return {
      dispose: async () => {
        if (disposed) return
        disposed = true
        const index = list.indexOf(callback)
        if (index >= 0) list.splice(index, 1)
        if (list.length === 0) hooks.delete(name)
        onDispose?.()
      },
    }
  }

  const agentTransform = async (callback: (editor: unknown) => void) => {
    if (faults.failingAgentTransform === true) throw new Error("agent transform failed")
    if (faults.hangingAgentTransform === true) {
      await new Promise<void>((resolve) => {
        resolveAgentTransform = resolve
      })
    }
    agentTransformRegistrations += 1
    const before = new Map<string, AgentDraft | undefined>()
    const editor = {
      list: () => [...agents.values()],
      get: (id: string) => agents.get(id),
      default: () => {},
      update: (id: string, fn: (draft: AgentDraft) => void) => {
        if (!before.has(id)) before.set(id, agents.has(id) ? structuredClone(agents.get(id)!) : undefined)
        const current: AgentDraft = agents.get(id) ?? {
          id,
          name: id,
          request: { settings: {}, headers: {}, body: {} },
          mode: "primary",
          hidden: false,
          permissions: [{ action: "*", resource: "*", effect: "allow" }],
        }
        if (!agents.has(id)) agents.set(id, current)
        fn(current)
        current.id = id
      },
      remove: (id: string) => {
        if (!before.has(id)) before.set(id, agents.has(id) ? structuredClone(agents.get(id)!) : undefined)
        agents.delete(id)
      },
    }
    callback(editor)
    let disposed = false
    return {
      dispose: async () => {
        if (disposed) return
        disposed = true
        agentTransformDisposals += 1
        disposalOrder.push("agent")
        for (const [id, original] of [...before.entries()].reverse()) {
          if (original === undefined) agents.delete(id)
          else agents.set(id, original)
        }
        if (faults.hangingAgentDispose === true) await new Promise<never>(() => {})
      },
    }
  }

  const referenceTransform = async (callback: (editor: unknown) => void) => {
    if (faults.failingReferenceTransform === true) throw new Error("reference transform failed")
    if (faults.hangingReferenceTransform === true) {
      await new Promise<void>((resolve) => {
        resolveReferenceTransform = resolve
      })
    }
    referenceTransformRegistrations += 1
    const before = new Map<string, { readonly present: boolean; readonly value: unknown }>()
    const remember = (name: string): void => {
      if (before.has(name)) return
      before.set(
        name,
        references.has(name) ? { present: true, value: references.get(name) } : { present: false, value: undefined },
      )
    }
    const editor = {
      add: (name: string, source: unknown) => {
        remember(name)
        references.set(name, source)
      },
      remove: (name: string) => {
        remember(name)
        references.delete(name)
      },
      list: () => [...references.entries()],
      get: (name: string) => references.get(name),
    }
    callback(editor)
    let disposed = false
    return {
      dispose: async () => {
        if (disposed) return
        disposed = true
        referenceTransformDisposals += 1
        disposalOrder.push("reference")
        for (const [name, original] of [...before.entries()].reverse()) {
          if (original.present) references.set(name, original.value)
          else references.delete(name)
        }
        if (faults.hangingReferenceDispose === true) await new Promise<never>(() => {})
      },
    }
  }

  const commandEditor = {
    add: (definition: CommandDraft) => {
      commands.set(definition.name, definition)
    },
  }
  const ctx = {
    options,
    location: { directory },
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => {
        storage.set(key, value)
      },
      remove: async (key: string) => {
        storage.delete(key)
      },
      scan: async () => ({ entries: [] }),
    },
    event: {
      subscribe: (requestOptions?: { signal?: AbortSignal }) => {
        subscriptionSignal = requestOptions?.signal
        if (requestOptions?.signal !== undefined) subscriptionSignals.push(requestOptions.signal)
        return {
          async *[Symbol.asyncIterator]() {
            // By default no events are pushed: the subscription ends immediately.
            // Tests that drive live events opt into an open stream via pushEvent.
            if (faults.liveEventStream !== true) return
            const subscriber: { queue: unknown[]; wake?: () => void } = { queue: [] }
            liveEventSubscribers.add(subscriber)
            try {
              while (requestOptions?.signal?.aborted !== true) {
                if (subscriber.queue.length > 0) {
                  yield subscriber.queue.shift()
                  continue
                }
                await new Promise<void>((resolve) => {
                  const signal = requestOptions?.signal
                  const onAbort = () => {
                    subscriber.wake = undefined
                    resolve()
                  }
                  signal?.addEventListener("abort", onAbort, { once: true })
                  subscriber.wake = () => {
                    signal?.removeEventListener("abort", onAbort)
                    resolve()
                  }
                })
                subscriber.wake = undefined
              }
            } finally {
              liveEventSubscribers.delete(subscriber)
            }
          },
        }
      },
    },
    session: {
      get: async (input?: unknown) => sessionGet((input ?? {}) as { sessionID: string }),
      prompt: async (input: unknown) => {
        if (faults.failingPrompt === true) throw new Error("prompt failed")
        prompts.push(input)
        return { id: "msg_test" }
      },
      synthetic: async (input: unknown) => {
        syntheticNotices.push(input)
        return { id: "msg_synthetic_test" }
      },
      hook: async (name: string, callback: unknown) => hookRegistration(sessionHooks, name, callback),
    },
    permission: {
      hook: async (name: string, callback: unknown) =>
        hookRegistration(permissionHooks, name, callback, () => {
          permissionDisposals += 1
        }),
    },
    command: {
      transform: async (callback: (editor: typeof commandEditor) => void) => {
        if (faults.failingCommands) throw new Error("command transform failed")
        if (faults.hangingCommandTransform === true) {
          await new Promise<void>((resolve) => {
            resolveCommandTransform = resolve
          })
        }
        commandTransformRegistrations += 1
        const added = new Map<string, CommandDraft | undefined>()
        callback({
          add: (definition: CommandDraft) => {
            if (!added.has(definition.name)) added.set(definition.name, commands.get(definition.name))
            commands.set(definition.name, definition)
          },
        })
        let disposed = false
        return {
          dispose: async () => {
            if (disposed) return
            disposed = true
            disposalOrder.push("command")
            for (const [name, previous] of [...added.entries()].reverse()) {
              if (previous === undefined) commands.delete(name)
              else commands.set(name, previous)
            }
            if (faults.hangingDispose === true) await new Promise<never>(() => {})
            if (faults.failingDispose) throw new Error("dispose failed")
          },
        }
      },
      list: async () => ({ location: { directory }, data: [...commands.values()] }),
    },
    tool: {
      hook: async (name: string, callback: unknown) => hookRegistration(toolHooks, name, callback),
      transform: async (callback: (editor: unknown) => void) => {
        if (faults.failingToolTransform === true) throw new Error("tool transform failed")
        toolTransformRegistrations += 1
        const added = new Map<string, unknown>()
        const editor = {
          namespace: () => {},
          add: (tool: { name: string; options?: { namespace?: string } }) => {
            const namespace = tool.options?.namespace
            const key = namespace === undefined ? tool.name : `${namespace}.${tool.name}`
            added.set(key, tool)
            tools.set(key, tool)
          },
          list: () => [...tools.values()],
          get: (id: string) => tools.get(id),
          update: () => {},
          remove: (id: string) => {
            tools.delete(id)
          },
        }
        callback(editor)
        let disposed = false
        return {
          dispose: async () => {
            if (disposed) return
            disposed = true
            toolTransformDisposals += 1
            disposalOrder.push("tool")
            for (const key of added.keys()) tools.delete(key)
          },
        }
      },
    },
    agent: {
      transform: agentTransform,
    },
    reference: {
      transform: referenceTransform,
    },
    rpc: {
      register: async (
        definition: { readonly id: string },
        handlers: Record<string, (...args: unknown[]) => Promise<unknown>>,
      ) => {
        rpcDefinitions.set(definition.id, definition)
        rpcHandlers.set(definition.id, handlers)
        let disposed = false
        return {
          dispose: async () => {
            if (disposed) return
            disposed = true
            rpcDisposals += 1
            rpcDefinitions.delete(definition.id)
            if (rpcHandlers.get(definition.id) === handlers) rpcHandlers.delete(definition.id)
            if (faults.hangingRpcDispose === true) await new Promise<never>(() => {})
          },
          events: {
            emit: async (name: string, data: unknown) => {
              if (faults.hangingRpcEmit === true && name === "teamChanged") {
                await new Promise<never>(() => {})
              }
              if (faults.hangingChangedEmit === true && name === "changed") {
                await new Promise<never>(() => {})
              }
              rpcEvents.push({ id: definition.id, name, data })
            },
          },
        }
      },
    },
  }
  return {
    ctx: ctx as unknown as Parameters<typeof plugin.setup>[0],
    agents,
    references,
    tools,
    commands,
    prompts,
    syntheticNotices,
    sessionHooks,
    toolHooks,
    permissionHooks,
    subscriptionSignals,
    rpcDefinitions,
    rpcHandlers,
    rpcEvents,
    pushEvent,
    storage,
    get aborted() {
      return subscriptionSignal?.aborted ?? false
    },
    get activeSubscriptions() {
      return subscriptionSignals.filter((signal) => !signal.aborted).length
    },
    get permissionDisposals() {
      return permissionDisposals
    },
    get rpcDisposals() {
      return rpcDisposals
    },
    get agentTransformDisposals() {
      return agentTransformDisposals
    },
    get referenceTransformDisposals() {
      return referenceTransformDisposals
    },
    get toolTransformDisposals() {
      return toolTransformDisposals
    },
    get registrations() {
      return {
        agent: agentTransformRegistrations,
        reference: referenceTransformRegistrations,
        tool: toolTransformRegistrations,
        command: commandTransformRegistrations,
        sessionHooks: [...sessionHooks.values()].reduce((sum, list) => sum + list.length, 0),
        toolHooks: [...toolHooks.values()].reduce((sum, list) => sum + list.length, 0),
        permissionHooks: [...permissionHooks.values()].reduce((sum, list) => sum + list.length, 0),
      }
    },
    get disposalOrder() {
      return disposalOrder
    },
    releaseAgentTransform() {
      resolveAgentTransform?.()
      resolveAgentTransform = undefined
    },
    releaseCommandTransform() {
      resolveCommandTransform?.()
      resolveCommandTransform = undefined
    },
    releaseReferenceTransform() {
      resolveReferenceTransform?.()
      resolveReferenceTransform = undefined
    },
  }
}

async function runSetup(
  options?: unknown,
  faults: {
    failingCommands?: boolean
    failingDispose?: boolean
    hangingDispose?: boolean
    hangingAgentDispose?: boolean
    hangingReferenceDispose?: boolean
    hangingRpcDispose?: boolean
    noCommandApi?: boolean
    failingPrompt?: boolean
    hangingRpcEmit?: boolean
    hangingChangedEmit?: boolean
    liveEventStream?: boolean
  } = {},
) {
  const harness = createHarness(options, faults)
  if (faults.noCommandApi === true) delete (harness.ctx as unknown as { command?: unknown }).command
  const warnings: string[] = []
  const original = console.warn
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(" "))
  }
  try {
    await trackSetup(harness.ctx)
  } finally {
    console.warn = original
  }
  // Keep the harness getters live when callers inspect state after setup.
  return Object.assign(harness, { warnings })
}

/** Effective permission effect: the last matching rule wins. */
function effectiveEffect(agent: AgentDraft, action: string): string | undefined {
  return agent.permissions.filter((rule) => rule.action === "*" || rule.action === action).at(-1)?.effect
}

/** Whole-value wildcard matching of the host's permission engine (`*`, `?`; case-insensitive on Windows). */
function globMatches(pattern: string, resource: string): boolean {
  const normalizedPattern = pattern.replaceAll("\\", "/")
  const normalizedResource = resource.replaceAll("\\", "/")
  const source = normalizedPattern
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
  return new RegExp(`^${source}$`, process.platform === "win32" ? "i" : "").test(normalizedResource)
}

/** Effective effect for an action on a concrete resource: the last matching rule wins. */
function effectiveEffectFor(agent: AgentDraft, action: string, resource: string): string | undefined {
  return agent.permissions
    .filter((rule) => (rule.action === "*" || rule.action === action) && globMatches(rule.resource, resource))
    .at(-1)?.effect
}

function seedExistingAgent(id: string): AgentDraft {
  return {
    id,
    name: id,
    request: { settings: {}, headers: {}, body: {} },
    mode: "primary",
    hidden: false,
    permissions: [],
    description: "local override",
    system: "local system",
  }
}

/** The opening role line of every shipped prompt, per locale (pinned markers). */
const SYSTEM_MARKERS: Record<Locale, Record<string, string>> = {
  ru: {
    orchestrator: "Ты — root-оркестратор",
    "fix-runner": "Ты — fix-runner",
    factcheck: "Ты — факт-чекер",
    "context-lint": "Ты — read-only аудитор файлов инструкций",
    empiric: "Ты — эмпирический read-only аудитор",
    invariant: "Ты — read-only аудитор защитных инвариантов",
    arbiter: "Ты — арбитр",
    meta: "Ты — мета-аудитор",
    redteam: "Ты — приёмочный ред-тим",
  },
  en: {
    orchestrator: "You are the root orchestrator.",
    "fix-runner": "You are the fix-runner of the audit loop.",
    factcheck: "You are the fact-checker of the audit loop.",
    "context-lint": "You are the read-only auditor of instruction files",
    empiric: "You are the empirical read-only auditor.",
    invariant: "You are the read-only auditor of protective invariants.",
    arbiter: "You are the arbiter of the audit loop.",
    meta: "You are the meta-auditor",
    redteam: "You are the acceptance red team.",
  },
}

describe("opencode-orchestrator-uni", () => {
  test("exports a V2 plugin definition", () => {
    expect(plugin.id).toBe(PLUGIN_ID)
    expect(typeof plugin.setup).toBe("function")
  })

  test("B2: `.` and `./server` resolve to one module and one plugin id", async () => {
    const root = fileURLToPath(new URL("..", import.meta.url))
    const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as {
      exports?: Record<string, string>
    }
    expect(manifest.exports?.["."]).toBe("./index.ts")
    expect(manifest.exports?.["./server"]).toBe("./index.ts")
    const meta = import.meta as ImportMeta & { resolve: (specifier: string) => string }
    expect(meta.resolve("opencode-orchestrator-uni/server")).toBe(meta.resolve("opencode-orchestrator-uni"))
    const server = (await import("opencode-orchestrator-uni/server")) as { default: { id?: string } }
    expect(server.default.id).toBe(PLUGIN_ID)
  })

  test("B1: double setup of one location shares a single registration set and refcounted cleanup", async () => {
    const harness = createHarness({ mode: "full" })
    const first = await plugin.setup(harness.ctx)
    const registered = harness.registrations
    expect(registered.agent).toBe(1)
    expect(registered.reference).toBe(1)
    expect(registered.tool).toBe(1)
    expect(registered.command).toBe(1)
    const signals = harness.subscriptionSignals.length
    expect(signals).toBeGreaterThan(0)

    const second = await plugin.setup(harness.ctx)
    expect(harness.registrations).toEqual(registered)
    expect(harness.subscriptionSignals).toHaveLength(signals)

    await first()
    await first()
    expect(harness.aborted).toBe(false)
    await second()
    expect(harness.aborted).toBe(true)

    // The last cleanup released the registry: a later setup registers afresh.
    const third = await plugin.setup(harness.ctx)
    expect(harness.registrations.agent).toBe(registered.agent + 1)
    await third()
  })

  test("B1: different locations get independent instances", async () => {
    const left = createHarness({ mode: "full" })
    const right = createHarness({ mode: "full" })
    const leftCleanup = await plugin.setup(left.ctx)
    const rightCleanup = await plugin.setup(right.ctx)
    expect(left.registrations.agent).toBe(1)
    expect(right.registrations.agent).toBe(1)
    expect(left.subscriptionSignals.length).toBeGreaterThan(0)
    expect(right.subscriptionSignals.length).toBeGreaterThan(0)

    await leftCleanup()
    expect(left.aborted).toBe(true)
    expect(right.aborted).toBe(false)
    await rightCleanup()
    expect(right.aborted).toBe(true)
  })

  test("B1: a failed setup clears the registry entry", async () => {
    const directory = uniqueHarnessDirectory()
    const broken = createHarness({ mode: "full" }, { failingCommands: true }, directory)
    await expect(plugin.setup(broken.ctx)).rejects.toThrow("command transform failed")

    // A fresh setup of the same location must register instead of replaying the
    // cached rejection.
    const healthy = createHarness({ mode: "full" }, {}, directory)
    const cleanup = await plugin.setup(healthy.ctx)
    pendingCleanups.push(cleanup)
    expect(healthy.registrations.agent).toBe(1)
    expect(healthy.aborted).toBe(false)
    expect(broken.aborted).toBe(true)
  })

  test("A5: setup passes costPolicy to the guard; general#max warns at request time, model unchanged", async () => {
    const harness = createHarness({ mode: "full" })
    const cleanup = await plugin.setup(harness.ctx)
    const contexts = harness.sessionHooks.get("context") ?? []
    expect(contexts.length).toBeGreaterThan(0)
    const input = {
      sessionID: "ses_host_policy",
      agent: "general",
      model: { providerID: "deepseek", id: "deepseek-flash", variant: "max" },
      system: [] as { type: "text"; text: string }[],
      messages: [] as unknown[],
      tools: {},
    }
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map((arg) => String(arg)).join(" "))
    }
    try {
      for (const context of contexts) await (context as (input: unknown) => Promise<void> | void)(input)
    } finally {
      console.warn = original
    }
    expect(warnings.some((line) => line.includes("general uses variant"))).toBe(true)
    expect(input.model.variant).toBe("max")
    await cleanup()
  })

  for (const locale of ["ru", "en"] as const) {
    test(`registers every shipped ${locale} agent definition without warnings`, async () => {
      const shipped = await agentFiles(locale)
      const { agents, warnings } = await runSetup({ mode: "full", locale })

      expect(shipped.length).toBe(Object.keys(SYSTEM_MARKERS[locale]).length)
      expect(shipped.length).toBe(9)
      expect(warnings).toEqual([])
      expect(agents.size).toBe(shipped.length)
      for (const file of shipped) {
        const id = file.replace(/\.md$/, "")
        const agent = agents.get(id)
        expect(agent, `${id} is registered`).toBeDefined()
        expect(agent?.system ?? "").toContain(SYSTEM_MARKERS[locale][id]!)
        expect(agent?.description, `${id} has a description`).toBeTruthy()
      }
    })
  }

  test("an unsupported options.locale warns and falls back to detection", async () => {
    const { agents, warnings } = await runSetup({ mode: "full", locale: "fr" })
    expect(warnings.some((line) => line.includes("options.locale"))).toBe(true)
    expect(agents.size).toBe(9)
  })

  test("hostile options.locale values do not break setup", async () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const hostile = {
      toJSON() {
        throw new Error("toJSON exploded")
      },
      toString() {
        throw new Error("toString exploded")
      },
    }
    for (const value of [10n, cyclic, hostile]) {
      const { agents, warnings } = await runSetup({ mode: "full", locale: value })
      expect(agents.size).toBe(9)
      expect(warnings.some((line) => line.includes("options.locale"))).toBe(true)
    }
  })

  test("default mode (no options) is light: static superset layer is registered once and light sessions hide Team tools", async () => {
    const allTools = [
      "orch_uni.context_lint",
      "orch_uni.list_tools",
      "orch_uni.session_stats",
      "orch_uni.sessions",
      "orch_uni.snapshot",
      "orch_uni.validate_report",
      "orch_uni_validate_report",
      ...TEAM_TOOL_NAMES.map((name) => `orch_uni.${name}`),
    ].sort()
    for (const options of [undefined, {}]) {
      const { agents, references, tools, commands, registrations, warnings, sessionHooks } = await runSetup(options)
      expect(warnings).toEqual([])
      expect(agents.size).toBe(9)
      expect(agents.has("orchestrator")).toBe(true)
      expect(registrations.agent).toBe(1)
      expect(registrations.reference).toBe(1)
      expect(references.has(REFERENCE_NAME)).toBe(true)
      expect(registrations.tool).toBe(1)
      expect(tools.has("orch_uni.session_stats")).toBe(true)
      expect([...tools.keys()].sort()).toEqual(allTools)
      expect([...commands.keys()].sort()).toEqual(["agents-md", "handoff", "spec", "uni"])
      expect(registrations.permissionHooks).toBe(1)
      expect(registrations.sessionHooks).toBeGreaterThan(0)
      expect(registrations.toolHooks).toBeGreaterThan(0)
      // Per-request visibility: a light session's tools record loses Team tools.
      const hooks = sessionHooks.get("context") ?? []
      const payload = {
        sessionID: "ses_light_default",
        system: [] as unknown[],
        messages: [] as unknown[],
        tools: Object.fromEntries(
          allTools.map((name) => [name, { description: "d", input: { type: "object" } }]),
        ) as Record<string, unknown>,
      }
      for (const hook of hooks) await (hook as (input: unknown) => Promise<void> | void)(payload)
      expect(Object.keys(payload.tools).sort()).toEqual(
        [
          "orch_uni.context_lint",
          "orch_uni.list_tools",
          "orch_uni.session_stats",
          "orch_uni.sessions",
          "orch_uni.snapshot",
          "orch_uni.validate_report",
          "orch_uni_validate_report",
        ].sort(),
      )
    }
    // `options.mode: "full"` keeps the same static registrations; only the rollback mode differs.
    const full = await runSetup({ mode: "full" })
    expect(full.warnings).toEqual([])
    expect(full.agents.size).toBe(9)
    expect(full.registrations.agent).toBe(1)
    expect(full.registrations.tool).toBe(1)
  })

  test("light mode keeps the orchestrator kit and gates Team tools/guards per session", async () => {
    const { agents, references, tools, commands, registrations, warnings } = await runSetup({ mode: "light" })
    expect(warnings).toEqual([])
    expect(agents.size).toBe(9)
    expect(agents.has("orchestrator")).toBe(true)
    expect(agents.has("fix-runner")).toBe(true)
    expect(registrations.agent).toBe(1)
    expect(registrations.reference).toBe(1)
    expect(references.has(REFERENCE_NAME)).toBe(true)
    expect(registrations.tool).toBe(1)
    expect(tools.size).toBe(16)
    expect([...commands.keys()].sort()).toEqual(["agents-md", "handoff", "spec", "uni"])
    expect(registrations.command).toBe(1)
    expect(registrations.permissionHooks).toBe(1)
    expect(registrations.sessionHooks).toBeGreaterThan(0)
    expect(registrations.toolHooks).toBeGreaterThan(0)

    const stats = tools.get("orch_uni.session_stats") as
      | { execute: (input: unknown, context: unknown) => Promise<{ content: string }> }
      | undefined
    const response = await stats?.execute({}, { sessionID: "ses_light", signal: new AbortController().signal })
    const body = JSON.parse(String(response?.content)) as Record<string, unknown>
    expect(body.protocol).toBeNull()
    expect((body.limits as Record<string, unknown>).costPolicy).toBeDefined()
    // Team tools refuse direct calls in a light session.
    const teamMode = tools.get("orch_uni.team_mode") as
      | { execute: (input: unknown, context: unknown) => Promise<{ content: string }> }
      | undefined
    const refused = await teamMode?.execute({}, { sessionID: "ses_light", signal: new AbortController().signal })
    expect(JSON.parse(String(refused?.content))).toMatchObject({ ok: false, code: "TEAM_MODE_UNAVAILABLE" })
  })

  test("an invalid options.mode warns and falls back to light; mode is case-insensitive and trimmed", async () => {
    const invalid = await runSetup({ mode: "turbo" })
    expect(invalid.warnings.some((line) => line.includes("options.mode"))).toBe(true)
    expect(invalid.agents.size).toBe(9)
    expect(invalid.agents.has("orchestrator")).toBe(true)
    expect(invalid.registrations.agent).toBe(1)

    const full = await runSetup({ mode: "  FuLl  " })
    expect(full.warnings).toEqual([])
    expect(full.agents.size).toBe(9)
    expect(full.registrations.agent).toBe(1)

    const light = await runSetup({ mode: "  LiGhT  " })
    expect(light.warnings).toEqual([])
    expect(light.agents.size).toBe(9)
    expect(light.agents.has("orchestrator")).toBe(true)
  })

  test("light mode applies options.model, options.agents and costPolicy warnings", async () => {
    const { agents, warnings } = await runSetup({
      mode: "light",
      model: "deepseek/deepseek-flash",
      agents: { meta: "deepseek/deepseek-reasoner" },
    })
    expect(agents.size).toBe(9)
    expect(warnings).toEqual([])
    expect(agents.get("orchestrator")!.model).toEqual({ providerID: "deepseek", id: "deepseek-flash" })
    expect(agents.get("meta")!.model).toEqual({ providerID: "deepseek", id: "deepseek-reasoner" })

    const maxed = await runSetup({ mode: "light", model: "deepseek/deepseek-flash#max" })
    expect(maxed.warnings.filter((line) => line.includes("uses variant"))).toHaveLength(6)
  })

  test("agents carry no model without options (subagents inherit the session model)", async () => {
    const { agents } = await runSetup({ mode: "full" })
    expect(agents.size).toBe(9)
    for (const agent of agents.values()) expect(agent.model).toBeUndefined()
  })

  test("orchestrator delegates code edits: edit is denied except audit/state artifacts", async () => {
    const { agents } = await runSetup({ mode: "full" })
    const orchestrator = agents.get("orchestrator")!
    expect(orchestrator.mode).toBe("primary")
    expect(effectiveEffect(orchestrator, "shell")).toBe("allow")
    expect(
      orchestrator.permissions.some(
        (rule) => rule.action === "edit" && rule.resource === "*" && rule.effect === "deny",
      ),
    ).toBe(true)

    const denied = [
      "src/index.ts",
      "README.md",
      "agents/ru/orchestrator.md",
      // The flat fallback keeps artifact names out of source directories too.
      "src/state.md",
      "src/case-x.md",
      "src/reports/x.md",
      "app/state.md",
    ]
    for (const resource of denied) expect(effectiveEffectFor(orchestrator, "edit", resource), resource).toBe("deny")

    const allowed = ["reports/summary.md", "docs/planning/state.md", "audit-abc/case-x.md", "state.md"]
    for (const resource of allowed) expect(effectiveEffectFor(orchestrator, "edit", resource), resource).toBe("allow")
  })

  test("registers the write guard permission hook", async () => {
    const harness = await runSetup({ mode: "full", locale: "ru" })
    const { permissionHooks } = harness
    interface EvaluateEventDraft {
      sessionID?: string
      agent?: string
      action: string
      resources: readonly string[]
      effect: string
      message?: string
    }
    const evaluate = permissionHooks.get("evaluate")?.at(-1) as
      | ((event: EvaluateEventDraft) => Promise<void>)
      | undefined
    expect(evaluate).toBeDefined()
    if (evaluate === undefined) return

    const decide = async (
      resources: readonly string[],
      agent = "orchestrator",
      effect = "allow",
      action = "edit",
      sessionID = "ses_full",
    ) => {
      const event: EvaluateEventDraft = { sessionID, agent, action, resources, effect }
      await evaluate(event)
      return event
    }

    expect((await decide(["src/index.ts"])).effect).toBe("deny")
    expect((await decide(["src/index.ts"])).message).toBe(WRITE_GUARD_MESSAGE)
    expect((await decide(["reports/summary.md"])).effect).toBe("allow")
    expect((await decide(["src/reports/x"])).effect).toBe("deny")
    expect((await decide(["reports/src/x"])).effect).toBe("allow")
    expect((await decide(["src/docs/planning/x.md"])).effect).toBe("deny")
    expect((await decide(["docs/planning/state.md"])).effect).toBe("allow")
    expect((await decide(["app/state.md"])).effect).toBe("deny")
    expect((await decide(["audit-abc/case-x.md"])).effect).toBe("allow")
    expect((await decide(["../reports/x"])).effect).toBe("deny")
    expect((await decide(["reports/summary.md", "src/index.ts"])).effect).toBe("deny")
    expect((await decide(["src/index.ts"], "fix-runner")).effect).toBe("allow")
    const alreadyDenied = await decide(["src/index.ts"], "orchestrator", "deny")
    expect(alreadyDenied.effect).toBe("deny")
    expect(alreadyDenied.message).toBeUndefined()
    expect((await decide(["src/index.ts"], "orchestrator", "allow", "shell")).effect).toBe("allow")

    // Per-session gate: team and light sessions are not blocked; full still is.
    const uni = harness.commands.get("uni") as CommandDraft | undefined
    await uni?.execute({ sessionID: "ses_team", prompt: { text: "/uni team" }, delivery: "queue" })
    await uni?.execute({ sessionID: "ses_light", prompt: { text: "/uni light" }, delivery: "queue" })
    expect((await decide(["src/index.ts"], "orchestrator", "allow", "edit", "ses_team")).effect).toBe("allow")
    expect((await decide(["src/index.ts"], "orchestrator", "allow", "edit", "ses_light")).effect).toBe("allow")
    expect((await decide(["src/index.ts"], "orchestrator", "allow", "edit", "ses_full")).effect).toBe("deny")
    // A missing sessionID cannot be resolved to full and is left untouched.
    const noSession: EvaluateEventDraft = {
      agent: "orchestrator",
      action: "edit",
      resources: ["src/index.ts"],
      effect: "allow",
    }
    await evaluate(noSession)
    expect(noSession.effect).toBe("allow")
  })

  test("audit subagents are read-only, fix-runner may write", async () => {
    const { agents } = await runSetup({ mode: "full" })
    const auditors = ["factcheck", "empiric", "invariant", "arbiter", "meta", "redteam", "context-lint"]
    for (const id of auditors) {
      const agent = agents.get(id)!
      expect(agent.mode, id).toBe("subagent")
      expect(effectiveEffect(agent, "edit"), id).toBe("deny")
      expect(
        agent.permissions.some((rule) => rule.action === "edit" && rule.effect === "deny"),
        `${id} has an explicit edit deny rule`,
      ).toBe(true)
    }
    const fixRunner = agents.get("fix-runner")!
    expect(fixRunner.mode).toBe("subagent")
    expect(effectiveEffect(fixRunner, "edit")).toBe("allow")
  })

  test("options.model applies to every kit agent", async () => {
    const { agents, warnings } = await runSetup({ mode: "full", model: "deepseek/deepseek-flash" })
    expect(warnings).toEqual([])
    expect(agents.size).toBe(9)
    for (const agent of agents.values()) {
      expect(agent.model).toEqual({ providerID: "deepseek", id: "deepseek-flash" })
    }
  })

  test("options.agents overrides the default per agent (string and expanded forms)", async () => {
    const { agents, warnings } = await runSetup({
      mode: "full",
      model: "deepseek/deepseek-flash",
      agents: {
        meta: "deepseek/deepseek-reasoner",
        "fix-runner": { providerID: "anthropic", model: "claude-sonnet-4-5", variant: "high" },
      },
    })
    expect(warnings).toEqual([])
    expect(agents.get("meta")!.model).toEqual({ providerID: "deepseek", id: "deepseek-reasoner" })
    expect(agents.get("fix-runner")!.model).toEqual({
      providerID: "anthropic",
      id: "claude-sonnet-4-5",
      variant: "high",
    })
    expect(agents.get("orchestrator")!.model).toEqual({ providerID: "deepseek", id: "deepseek-flash" })
  })

  test("invalid options warn and are ignored", async () => {
    const { agents, warnings } = await runSetup({
      mode: "full",
      model: "not-a-model",
      agents: { meta: 42, "no-such-agent": "deepseek/deepseek-flash" },
    })
    expect(warnings.some((line) => line.includes("options.model"))).toBe(true)
    expect(warnings.some((line) => line.includes(`options.agents["meta"]`))).toBe(true)
    expect(warnings.some((line) => line.includes(`options.agents["no-such-agent"]`))).toBe(true)
    for (const agent of agents.values()) expect(agent.model).toBeUndefined()
  })

  test("costPolicy defaults are stable", () => {
    expect(readCostPolicyOptions(undefined)).toEqual(DEFAULT_COST_POLICY)
  })

  test("costPolicy warns for variant max outside the allowlist", async () => {
    const { agents, warnings } = await runSetup({ mode: "full", model: "deepseek/deepseek-flash#max" })
    const policy = warnings.filter((line) => line.includes("options.costPolicy:") && line.includes("uses variant"))
    expect(policy).toHaveLength(6)
    for (const id of ["orchestrator", "arbiter", "redteam"]) {
      expect(
        policy.some((line) => line.includes(`${id} uses`)),
        id,
      ).toBe(false)
    }
    for (const id of ["empiric", "invariant", "meta", "factcheck", "fix-runner", "context-lint"]) {
      expect(
        policy.some((line) => line.includes(`${id} uses`)),
        id,
      ).toBe(true)
    }
    expect(policy[0]).toContain('use "default" for mechanical work')
    expect(policy[0]).toContain("maxVariantAgents")
    // Warning-only: the configured model (and its variant) is not overridden.
    expect(agents.get("empiric")!.model).toEqual({ providerID: "deepseek", id: "deepseek-flash", variant: "max" })
  })

  test("costPolicy.enabled=false suppresses the warnings", async () => {
    const { warnings } = await runSetup({
      mode: "full",
      model: "deepseek/deepseek-flash#max",
      costPolicy: { enabled: false },
    })
    expect(warnings.filter((line) => line.includes("uses variant"))).toEqual([])
  })

  test("a per-agent model override wins over the default for costPolicy", async () => {
    const { warnings } = await runSetup({
      mode: "full",
      model: "deepseek/deepseek-flash#max",
      agents: { "fix-runner": "deepseek/deepseek-flash" },
    })
    const policy = warnings.filter((line) => line.includes("uses variant"))
    expect(policy.some((line) => line.includes("fix-runner uses"))).toBe(false)
    expect(policy.some((line) => line.includes("empiric uses"))).toBe(true)

    const overridden = await runSetup({
      mode: "full",
      model: "deepseek/deepseek-flash",
      agents: { empiric: "deepseek/deepseek-flash#max" },
    })
    const overriddenPolicy = overridden.warnings.filter((line) => line.includes("uses variant"))
    expect(overriddenPolicy).toHaveLength(1)
    expect(overriddenPolicy[0]).toContain("empiric uses")
  })

  test("an empty maxVariantAgents warns for every max agent", async () => {
    const { warnings } = await runSetup({
      mode: "full",
      model: "deepseek/deepseek-flash#max",
      costPolicy: { maxVariantAgents: [] },
    })
    const policy = warnings.filter((line) => line.includes("uses variant"))
    expect(policy).toHaveLength(9)
    expect(policy.some((line) => line.includes("orchestrator uses"))).toBe(true)
  })

  test("invalid costPolicy fields warn and fall back to the defaults", async () => {
    const invalid = await runSetup({
      mode: "full",
      model: "deepseek/deepseek-flash#max",
      costPolicy: { enabled: "yes", maxVariantAgents: "nope" },
    })
    expect(invalid.warnings.some((line) => line.includes("options.costPolicy.enabled"))).toBe(true)
    expect(invalid.warnings.some((line) => line.includes("options.costPolicy.maxVariantAgents"))).toBe(true)
    const policy = invalid.warnings.filter((line) => line.includes("uses variant"))
    expect(policy).toHaveLength(6)
    expect(policy.some((line) => line.includes("orchestrator uses"))).toBe(false)

    const nonObject = await runSetup({
      mode: "full",
      model: "deepseek/deepseek-flash#max",
      costPolicy: true,
    })
    expect(nonObject.warnings.some((line) => line.includes("options.costPolicy: expected an object"))).toBe(true)
    expect(nonObject.warnings.filter((line) => line.includes("uses variant"))).toHaveLength(6)

    const unknownKey = await runSetup({
      mode: "full",
      model: "deepseek/deepseek-flash#max",
      costPolicy: { unknownKey: "ignored" },
    })
    expect(unknownKey.warnings.filter((line) => line.includes("options.costPolicy:"))).toHaveLength(6)
  })

  test("max variant matching is case-insensitive and never rewrites the model", async () => {
    for (const variant of ["MAX", "Max", "max"]) {
      const { agents, warnings } = await runSetup({ mode: "full", model: `deepseek/deepseek-flash#${variant}` })
      expect(
        warnings.filter((line) => line.includes("uses variant")),
        variant,
      ).toHaveLength(6)
      expect(agents.get("empiric")!.model, variant).toEqual({
        providerID: "deepseek",
        id: "deepseek-flash",
        variant,
      })
    }
  })

  test("options.agents.general is unknown and does not trigger costPolicy", async () => {
    const { warnings } = await runSetup({ mode: "full", agents: { general: "deepseek/deepseek-flash#max" } })
    expect(
      warnings.some((line) => line.includes(`options.agents["general"]`) && line.includes("unknown kit agent")),
    ).toBe(true)
    expect(warnings.filter((line) => line.includes("options.costPolicy"))).toEqual([])
  })

  test("a non-max variant and an unset model stay silent", async () => {
    const nonMax = await runSetup({ mode: "full", model: "deepseek/deepseek-flash#default" })
    expect(nonMax.warnings.filter((line) => line.includes("uses variant"))).toEqual([])
  })

  test("existing definitions are not overridden; configured models still apply", async () => {
    // Without model options an existing definition stays fully untouched.
    const plain = createHarness({ mode: "full" })
    plain.agents.set("orchestrator", seedExistingAgent("orchestrator"))
    await trackSetup(plain.ctx)
    const kept = plain.agents.get("orchestrator")!
    expect(kept.description).toBe("local override")
    expect(kept.system).toBe("local system")
    expect(kept.permissions).toEqual([])
    expect(kept.model).toBeUndefined()

    // With options the model is applied, the rest stays untouched.
    const withOptions = createHarness({ mode: "full", model: "deepseek/deepseek-flash" })
    withOptions.agents.set("orchestrator", seedExistingAgent("orchestrator"))
    await trackSetup(withOptions.ctx)
    const updated = withOptions.agents.get("orchestrator")!
    expect(updated.model).toEqual({ providerID: "deepseek", id: "deepseek-flash" })
    expect(updated.description).toBe("local override")
    expect(updated.system).toBe("local system")
    expect(updated.permissions).toEqual([])
  })

  for (const locale of ["ru", "en"] as const) {
    test(`registers the audit-kit reference pointing at the shipped ${locale} docs`, async () => {
      const { references } = await runSetup({ locale })
      const reference = references.get(REFERENCE_NAME) as { type: string; path: string; description: string }
      expect(reference.type).toBe("local")
      expect(reference.path).toBe(localeDirectory(DOCS_DIRECTORY, locale))
      expect(reference.description).toContain("call-mechanics.md")
      const docs = await docFiles(locale)
      for (const name of [
        "call-mechanics.md",
        "process-ready-loop.md",
        "root-runbook.md",
        "instruction-other-session.md",
      ]) {
        expect(docs, name).toContain(name)
      }
    })
  }

  test("an existing reference is not overridden", async () => {
    const harness = createHarness()
    harness.references.set(REFERENCE_NAME, { type: "local", path: "C:/somewhere/else" })
    await trackSetup(harness.ctx)
    expect(harness.references.get(REFERENCE_NAME)).toEqual({ type: "local", path: "C:/somewhere/else" })
  })

  test("setup registers the audit tools", async () => {
    const { tools, warnings } = await runSetup()
    expect(warnings).toEqual([])
    expect([...tools.keys()].sort()).toEqual([
      "orch_uni.context_lint",
      "orch_uni.interrupt_agent",
      "orch_uni.list_agents",
      "orch_uni.list_tools",
      "orch_uni.send_message",
      "orch_uni.session_stats",
      "orch_uni.sessions",
      "orch_uni.snapshot",
      "orch_uni.team_mode",
      "orch_uni.team_stats",
      "orch_uni.team_task_create",
      "orch_uni.team_task_get",
      "orch_uni.team_task_list",
      "orch_uni.team_task_update",
      "orch_uni.validate_report",
      "orch_uni_validate_report",
    ])
  })

  test("setup registers the guard hooks and subscribes to guard events", async () => {
    const { sessionHooks, toolHooks, subscriptionSignals } = await runSetup({ mode: "full", locale: "ru" })
    // The compaction hook is registered on every host (it counts attempts and
    // provides liveness when the stream dies); the event stream is the primary
    // source for confirmed compactions. The protocol guard registers a second
    // context hook for its loop/artifact warning, plus the per-request tool
    // visibility hook registered before the session guard's context hook.
    expect([...sessionHooks.keys()].sort()).toEqual(["compaction", "context"])
    // Three distinct context hooks stay registered: tool visibility, protocol guard and session budget.
    const contextHooks = sessionHooks.get("context") ?? []
    expect(contextHooks.map((hook) => typeof hook)).toEqual(["function", "function", "function"])
    expect(new Set(contextHooks).size).toBe(3)
    expect([...toolHooks.keys()]).toEqual(["execute.after"])
    // session index + compaction events + protocol guard + team service (team/full modes)
    expect(subscriptionSignals).toHaveLength(4)
  })

  test("session_stats exposes the slice view backed by the shared session index", async () => {
    const { tools } = await runSetup({ locale: "en" })
    const tool = tools.get("orch_uni.session_stats") as
      | { execute: (input: unknown, context: unknown) => Promise<{ content: string }> }
      | undefined
    const response = await tool?.execute({}, { sessionID: "ses_live", signal: new AbortController().signal })
    const body = JSON.parse(String(response?.content)) as Record<string, unknown>
    expect((body.limits as Record<string, unknown>).scope).toBe("slice")
    // A non-null slice proves the guard received the same index the tools use;
    // without the tree the report would be `slice: null` plus a limitation.
    expect(body.slice).toMatchObject({
      root: "ses_live",
      sessionIDs: ["ses_live"],
      // No context/tool event ran for this id yet, so its counters are unknown:
      // the slice is partial instead of presenting an unmeasured zero.
      unknownMembers: ["ses_live"],
      partial: true,
      scope: "slice",
    })
    expect(body.limitations).toBeUndefined()
  })

  test("a host without an event stream falls back to the compaction hook", async () => {
    const harness = createHarness({ mode: "full", locale: "ru" })
    delete (harness.ctx as unknown as { event?: unknown }).event
    await trackSetup(harness.ctx)
    expect([...harness.sessionHooks.keys()].sort()).toEqual(["compaction", "context"])
    expect(harness.toolHooks.has("execute.after")).toBe(true)
  })

  test("cleanup aborts every guard event subscription", async () => {
    const harness = createHarness({ mode: "full", locale: "ru" })
    const cleanup = await trackSetup(harness.ctx)
    expect(harness.subscriptionSignals).toHaveLength(4)
    expect(harness.subscriptionSignals.every((signal) => signal.aborted)).toBe(false)
    await cleanup?.()
    expect(harness.subscriptionSignals.every((signal) => signal.aborted)).toBe(true)
  })

  test("setup registers all slash commands", async () => {
    const { commands, warnings } = await runSetup({ locale: "ru" })
    expect(warnings).toEqual([])
    expect([...commands.keys()].sort()).toEqual(["agents-md", "handoff", "spec", "uni"])
    expect(commands.get("agents-md")?.description).toContain("AGENTS.md")
  })

  test("an existing slash command is not overridden", async () => {
    const harness = createHarness()
    const local: CommandDraft = {
      name: "spec",
      description: "local spec command",
      execute: async () => {},
    }
    harness.commands.set("spec", local)
    await trackSetup(harness.ctx)
    expect(harness.commands.get("spec")?.description).toBe("local spec command")
    expect(harness.commands.has("agents-md")).toBe(true)
  })

  test("a command injects its workflow prompt into the session", async () => {
    const { commands, prompts } = await runSetup()
    await commands.get("spec")!.execute({
      sessionID: "ses_test",
      prompt: { text: "export orders" },
      delivery: "queue",
    })
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toMatchObject({ sessionID: "ses_test", delivery: "queue" })
    expect(String((prompts[0] as { text?: string }).text)).toContain("context-efficiency.md")
  })

  test("a command journals exactly one fact and never the goal text", async () => {
    const { commands, storage } = await runSetup()
    const sentinel = "GOAL-SECRET-c41d"
    await commands.get("handoff")!.execute({
      sessionID: "ses_cmd",
      prompt: { text: `/handoff ${sentinel}` },
      delivery: "queue",
    })
    const document = storage.get(`${JOURNAL_KEY_PREFIX}ses_cmd`) as {
      counts?: Record<string, number>
      events?: { kind?: string; command?: string }[]
    }
    expect(document.counts).toEqual({ command: 1 })
    expect(document.events).toHaveLength(1)
    expect(document.events?.[0]).toMatchObject({ kind: "command", command: "handoff" })
    expect(JSON.stringify(document)).not.toContain(sentinel)
  })

  test("a command whose prompt fails journals one skipped fact and still throws", async () => {
    const { commands, storage } = await runSetup(undefined, { failingPrompt: true })
    await expect(
      commands.get("spec")!.execute({
        sessionID: "ses_cmd_fail",
        prompt: { text: "export orders" },
        delivery: "queue",
      }),
    ).rejects.toThrow("prompt failed")
    const document = storage.get(`${JOURNAL_KEY_PREFIX}ses_cmd_fail`) as {
      counts?: Record<string, number>
      events?: { kind?: string; command?: string; skipped?: boolean }[]
    }
    expect(document.counts).toEqual({ command: 1 })
    expect(document.events).toHaveLength(1)
    expect(document.events?.[0]).toMatchObject({ kind: "command", command: "spec", skipped: true })
  })

  test("sessionJournal.enabled=false keeps plugin storage empty", async () => {
    const { commands, storage } = await runSetup({ sessionJournal: { enabled: false } })
    await commands.get("spec")!.execute({
      sessionID: "ses_cmd_off",
      prompt: { text: "export orders" },
      delivery: "queue",
    })
    expect([...storage.keys()]).toEqual([])
  })

  for (const locale of ["ru", "en"] as const) {
    test(`/handoff writes the canonical path, asks before committing and points to a new session (${locale})`, async () => {
      const { commands, prompts } = await runSetup({ locale })
      await commands.get("handoff")!.execute({
        sessionID: "ses_test",
        prompt: { text: "/handoff audit round" },
        delivery: "queue",
      })
      const text = String((prompts.at(-1) as { text?: string } | undefined)?.text ?? "")
      expect(text).toContain("docs/planning/handoff-<YYYY-MM-DD>.md")
      expect(text).toMatch(/коммит|commit/i)
      expect(text).toContain(locale === "ru" ? "не коммить без подтверждения" : "do not commit without the owner")
      expect(text).toContain(
        locale === "ru"
          ? "начать следующий срез в новой сессии с опорой на handoff/state"
          : "starting the next slice in a new session from the handoff/state",
      )
    })
  }

  /** Text the `/agents-md` handler injects for one typed goal. */
  async function agentsMdGoal(locale: Locale, goal: string): Promise<string> {
    const { commands, prompts } = await runSetup({ locale })
    await commands.get("agents-md")!.execute({
      sessionID: "ses_test",
      prompt: { text: `/agents-md ${goal}` },
      delivery: "queue",
    })
    return String((prompts.at(-1) as { text?: string } | undefined)?.text ?? "")
  }

  for (const goal of ["проверь AGENTS.md", "аудит репозитория", "проверить инструкции", "АУДИТ"]) {
    test(`RU "${goal}" selects the audit branch`, async () => {
      const text = await agentsMdGoal("ru", goal)
      expect(text).toContain("Это аудит")
      expect(text).not.toContain("Это черновик")
    })
  }

  for (const goal of ["аудитория проекта", "собери черновик"]) {
    test(`RU "${goal}" selects the draft branch`, async () => {
      const text = await agentsMdGoal("ru", goal)
      expect(text).toContain("Это черновик")
      expect(text).not.toContain("Это аудит")
    })
  }

  for (const goal of ["audit the repo", "review AGENTS.md", "check these rules"]) {
    test(`EN "${goal}" still selects the audit branch`, async () => {
      const text = await agentsMdGoal("en", goal)
      expect(text).toContain("This is an audit")
      expect(text).not.toContain("This is a draft")
    })
  }

  test("a failing command registration aborts the tools subscription", async () => {
    const harness = createHarness({ mode: "full", locale: "ru" }, { failingCommands: true })
    await expect(trackSetup(harness.ctx)).rejects.toThrow("command transform failed")
    expect(harness.aborted).toBe(true)
    // B3: the transforms registered before the failure are disposed as well.
    expect(harness.toolTransformDisposals).toBe(1)
    expect(harness.agentTransformDisposals).toBe(1)
    expect(harness.referenceTransformDisposals).toBe(1)
  })

  test("a host without the command API still registers agents and tools", async () => {
    // PR audit A5: `ctx.command` is optional in a host build; a missing optional
    // API must not take the whole kit down.
    const { agents, tools, warnings } = await runSetup({ mode: "full", locale: "ru" }, { noCommandApi: true })
    expect(agents.size).toBe(9)
    expect(tools.has("orch_uni.context_lint")).toBe(true)
    expect(warnings.some((line) => line.includes("command API"))).toBe(true)
  })

  test("a failing command dispose still aborts the tools subscription", async () => {
    const harness = createHarness({ locale: "ru" }, { failingDispose: true })
    const cleanup = await trackSetup(harness.ctx)
    expect(typeof cleanup).toBe("function")
    expect(harness.aborted).toBe(false)
    if (cleanup === undefined) return
    await expect(cleanup()).rejects.toThrow("dispose failed")
    expect(harness.aborted).toBe(true)
  })

  test("B3: a failing tool transform aborts the session-index subscription and rolls back", async () => {
    const harness = createHarness({ mode: "full", locale: "ru" }, { failingToolTransform: true })
    await expect(trackSetup(harness.ctx)).rejects.toThrow("tool transform failed")
    // The index subscription started before the transform: it must be aborted.
    expect(harness.aborted).toBe(true)
    // The transform callbacks registered before the failure are disposed too.
    expect(harness.agentTransformDisposals).toBe(1)
    expect(harness.referenceTransformDisposals).toBe(1)
    expect(harness.toolTransformDisposals).toBe(0)
  })

  test("B3: cleanup disposes the tool/agent/reference transforms in reverse order", async () => {
    const harness = createHarness({ mode: "full", locale: "ru" })
    const cleanup = await trackSetup(harness.ctx)
    if (cleanup === undefined) throw new Error("setup returned no cleanup")
    expect(harness.toolTransformDisposals).toBe(0)
    await cleanup()
    expect(harness.toolTransformDisposals).toBe(1)
    expect(harness.agentTransformDisposals).toBe(1)
    expect(harness.referenceTransformDisposals).toBe(1)
    expect(harness.disposalOrder).toEqual(["command", "tool", "agent", "reference"])
    // A repeated cleanup is idempotent and does not dispose a transform twice.
    await cleanup()
    expect(harness.toolTransformDisposals).toBe(1)
    expect(harness.agentTransformDisposals).toBe(1)
    expect(harness.referenceTransformDisposals).toBe(1)
  })

  test("a successful cleanup disposes the write guard registration exactly once", async () => {
    const harness = createHarness({ mode: "full", locale: "ru" })
    const cleanup = await trackSetup(harness.ctx)
    if (cleanup === undefined) throw new Error("setup returned no cleanup")
    expect(harness.permissionDisposals).toBe(0)
    await cleanup()
    expect(harness.permissionDisposals).toBe(1)
    // The guard cleanup is idempotent: a repeated call must not dispose twice.
    await cleanup()
    expect(harness.permissionDisposals).toBe(1)
  })

  test("a failing command registration disposes the write guard registration", async () => {
    const harness = createHarness({ mode: "full", locale: "ru" }, { failingCommands: true })
    await expect(trackSetup(harness.ctx)).rejects.toThrow("command transform failed")
    expect(harness.permissionDisposals).toBe(1)
  })

  test("a failing command dispose still disposes the write guard registration", async () => {
    const harness = createHarness({ mode: "full", locale: "ru" }, { failingDispose: true })
    const cleanup = await trackSetup(harness.ctx)
    if (cleanup === undefined) throw new Error("setup returned no cleanup")
    await expect(cleanup()).rejects.toThrow("dispose failed")
    expect(harness.permissionDisposals).toBe(1)
  })

  test("setup emits no global initial changed event; a hung changed emit on /uni is bounded", async () => {
    const harness = createHarness({ locale: "en" }, { hangingChangedEmit: true })
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    const started = Date.now()
    let timedOut = false
    try {
      const outcome = await outcomeWithin(trackSetup(harness.ctx), 2500)
      timedOut = outcome.timedOut
      expect(timedOut).toBe(false)
      expect(harness.rpcEvents.filter((event) => event.name === "changed")).toEqual([])
      const uni = harness.commands.get("uni")
      expect(uni).toBeDefined()
      const switched = await outcomeWithin(
        uni!.execute({ sessionID: "ses_emit_hang", prompt: { text: "/uni team" }, delivery: "queue" }),
        2500,
      )
      expect(switched.timedOut).toBe(false)
    } finally {
      console.warn = original
    }
    expect(timedOut).toBe(false)
    expect(Date.now() - started).toBeLessThan(2500)
    expect(warnings.some((line) => line.includes("change listener timed out") || line.includes("changed event"))).toBe(
      true,
    )
    expect([...harness.commands.keys()].sort()).toEqual(["agents-md", "handoff", "spec", "uni"])
  })

  test("a hung mode RPC dispose is bounded and cleanup still finishes", async () => {
    const harness = createHarness({ locale: "en" }, { hangingRpcDispose: true })
    const cleanup = await trackSetup(harness.ctx)
    if (cleanup === undefined) throw new Error("setup returned no cleanup")
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    const started = Date.now()
    let timedOut = false
    try {
      const outcome = await outcomeWithin(
        Promise.resolve().then(() => cleanup()),
        2500,
      )
      timedOut = outcome.timedOut
      await sleep(20)
    } finally {
      console.warn = original
    }
    expect(timedOut).toBe(false)
    expect(Date.now() - started).toBeLessThan(2500)
    expect(harness.rpcDisposals).toBe(1)
    expect(harness.aborted).toBe(true)
    expect(harness.agentTransformDisposals).toBe(1)
    expect(warnings.some((line) => line.includes("mode RPC cleanup timed out"))).toBe(true)
  })

  test("a hung command cleanup is bounded and cleanup still finishes", async () => {
    const harness = createHarness({ mode: "full", locale: "en" }, { hangingDispose: true })
    const cleanup = await trackSetup(harness.ctx)
    if (cleanup === undefined) throw new Error("setup returned no cleanup")
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    const started = Date.now()
    let timedOut = false
    try {
      const outcome = await outcomeWithin(
        Promise.resolve().then(() => cleanup()),
        2500,
      )
      timedOut = outcome.timedOut
      await sleep(20)
    } finally {
      console.warn = original
    }
    expect(timedOut).toBe(false)
    expect(Date.now() - started).toBeLessThan(2500)
    expect(harness.aborted).toBe(true)
    expect(harness.permissionDisposals).toBe(1)
    expect(harness.agentTransformDisposals).toBe(1)
    expect(harness.referenceTransformDisposals).toBe(1)
    expect(warnings.some((line) => line.includes("timed out") && line.includes("command"))).toBe(true)
  })

  test("hung agent and reference transform disposals are bounded and cleanup still finishes", async () => {
    const harness = createHarness({ locale: "en" }, { hangingAgentDispose: true, hangingReferenceDispose: true })
    const cleanup = await trackSetup(harness.ctx)
    if (cleanup === undefined) throw new Error("setup returned no cleanup")
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    const started = Date.now()
    let timedOut = false
    try {
      const outcome = await outcomeWithin(
        Promise.resolve().then(() => cleanup()),
        3500,
      )
      timedOut = outcome.timedOut
      await sleep(20)
    } finally {
      console.warn = original
    }
    expect(timedOut).toBe(false)
    expect(Date.now() - started).toBeLessThan(3500)
    expect(harness.agentTransformDisposals).toBe(1)
    expect(harness.referenceTransformDisposals).toBe(1)
    expect(warnings.some((line) => line.includes("agent transform") && line.includes("timed out"))).toBe(true)
    expect(warnings.some((line) => line.includes("reference transform") && line.includes("timed out"))).toBe(true)
  })

  test("a hung reference transform registration is bounded, setup continues fail-open and late settle is disposed", async () => {
    const harness = createHarness({ locale: "en" }, { hangingReferenceTransform: true })
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    const started = Date.now()
    let timedOut = false
    try {
      const outcome = await outcomeWithin(trackSetup(harness.ctx), 3500)
      timedOut = outcome.timedOut
    } finally {
      console.warn = original
    }
    expect(timedOut).toBe(false)
    expect(Date.now() - started).toBeLessThan(3500)
    expect(warnings.some((line) => line.includes("reference transform registration timed out"))).toBe(true)
    expect(harness.registrations.reference).toBe(0)
    expect(harness.references.has(REFERENCE_NAME)).toBe(false)
    expect(harness.agents.size).toBe(9)
    expect(harness.commands.has("uni")).toBe(true)

    harness.releaseReferenceTransform()
    await sleep(30)
    expect(harness.registrations.reference).toBe(1)
    expect(harness.referenceTransformDisposals).toBe(1)
    expect(harness.references.has(REFERENCE_NAME)).toBe(false)
  })

  test("a hung agent transform registration is bounded, setup continues fail-open and late settle is disposed", async () => {
    const harness = createHarness({ locale: "en" }, { hangingAgentTransform: true })
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    const started = Date.now()
    let timedOut = false
    try {
      const outcome = await outcomeWithin(trackSetup(harness.ctx), 3500)
      timedOut = outcome.timedOut
    } finally {
      console.warn = original
    }
    expect(timedOut).toBe(false)
    expect(Date.now() - started).toBeLessThan(3500)
    expect(warnings.some((line) => line.includes("agent transform registration timed out"))).toBe(true)
    expect(harness.registrations.agent).toBe(0)
    expect(harness.agents.size).toBe(0)
    expect(harness.references.has(REFERENCE_NAME)).toBe(true)
    expect(harness.commands.has("uni")).toBe(true)

    harness.releaseAgentTransform()
    await sleep(30)
    expect(harness.registrations.agent).toBe(1)
    expect(harness.agentTransformDisposals).toBe(1)
    expect(harness.agents.size).toBe(0)
  })

  test("a hung command transform registration is bounded, setup continues fail-open and late settle is disposed", async () => {
    const harness = createHarness({ locale: "en" }, { hangingCommandTransform: true })
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    const started = Date.now()
    let timedOut = false
    try {
      const outcome = await outcomeWithin(trackSetup(harness.ctx), 3500)
      timedOut = outcome.timedOut
    } finally {
      console.warn = original
    }
    expect(timedOut).toBe(false)
    expect(Date.now() - started).toBeLessThan(3500)
    expect(warnings.some((line) => line.includes("command transform timed out"))).toBe(true)
    expect(harness.registrations.command).toBe(0)
    expect(harness.commands.size).toBe(0)
    expect(harness.tools.has("orch_uni.context_lint")).toBe(true)
    expect(harness.agents.size).toBe(9)

    harness.releaseCommandTransform()
    await sleep(30)
    expect(harness.registrations.command).toBe(1)
    expect(harness.commands.size).toBe(0)
  })

  test("a failing reference transform still fails setup", async () => {
    const harness = createHarness({ mode: "full", locale: "en" }, { failingReferenceTransform: true })
    await expect(trackSetup(harness.ctx)).rejects.toThrow("reference transform failed")
    expect(harness.registrations.reference).toBe(0)
    expect(harness.references.has(REFERENCE_NAME)).toBe(false)
  })

  test("a failing agent transform still fails setup and rolls back the reference", async () => {
    const harness = createHarness({ mode: "full", locale: "en" }, { failingAgentTransform: true })
    await expect(trackSetup(harness.ctx)).rejects.toThrow("agent transform failed")
    expect(harness.registrations.agent).toBe(0)
    expect(harness.referenceTransformDisposals).toBe(1)
    expect(harness.references.has(REFERENCE_NAME)).toBe(false)
  })
})

describe("team mode: the Team core inside the plugin", () => {
  const CORE_TOOL_IDS = [
    "orch_uni.context_lint",
    "orch_uni.list_tools",
    "orch_uni.session_stats",
    "orch_uni.sessions",
    "orch_uni.snapshot",
    "orch_uni.validate_report",
    "orch_uni_validate_report",
  ]
  const TEAM_TOOL_IDS = TEAM_TOOL_NAMES.map((name) => `orch_uni.${name}`)
  type Tool = { execute: (input: unknown, context: unknown) => Promise<{ content: string }> }
  const invoke = async (tools: Map<string, unknown>, id: string, input: unknown, sessionID = "ses_team") => {
    const tool = tools.get(id) as Tool | undefined
    if (tool === undefined) throw new Error(`tool ${id} is not registered`)
    const response = await tool.execute(input, { sessionID, signal: new AbortController().signal })
    return JSON.parse(response.content) as Record<string, unknown>
  }

  test("readModeOptions accepts team (case-insensitive, trimmed) and the invalid warning names all three modes", () => {
    expect(readModeOptions({ mode: "  TeAm " })).toBe("team")
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    try {
      expect(readModeOptions({ mode: "turbo" })).toBe("light")
    } finally {
      console.warn = original
    }
    expect(warnings.some((line) => line.includes('expected "full"|"team"|"light"'))).toBe(true)
  })

  test("team mode registers the nine team tools on the static superset layer, keeps the orchestrator kit and uses per-session guards", async () => {
    const { tools, agents, registrations, warnings } = await runSetup({ mode: "team" })
    expect(warnings).toEqual([])
    expect(agents.size).toBe(9)
    expect(agents.has("orchestrator")).toBe(true)
    expect(registrations.agent).toBe(1)
    expect(registrations.reference).toBe(1)
    expect(registrations.tool).toBe(1)
    expect(registrations.permissionHooks).toBe(1)
    expect([...tools.keys()].sort()).toEqual([...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].sort())
    for (const id of TEAM_TOOL_IDS) {
      expect((tools.get(id) as { options?: { namespace?: string; codemode?: boolean } }).options, id).toMatchObject({
        namespace: "orch_uni",
        codemode: true,
      })
    }
  })

  test("team mode is on by default: team_mode can disable per root and defaultEnabled:false restores opt-in", async () => {
    const { tools } = await runSetup({ mode: "team" })
    expect(await invoke(tools, "orch_uni.team_mode", {})).toEqual({
      ok: true,
      root: "ses_team",
      enabled: true,
      selection: null,
      defaultEnabled: true,
    })
    expect(await invoke(tools, "orch_uni.team_task_list", {})).toMatchObject({ ok: true, tasks: [], total: 0 })
    // Team tools work for a new root without an explicit team_mode({enabled:true}) first.
    const created = await invoke(tools, "orch_uni.team_task_create", {
      subject: "Audit the parser",
      description: "Reproduce the bug.",
    })
    expect(created).toMatchObject({ ok: true, task: { id: "task-1", revision: 1, status: "pending", ready: true } })
    const claimed = await invoke(tools, "orch_uni.team_task_update", {
      task_id: "task-1",
      expected_revision: 1,
      action: "claim",
    })
    expect(claimed).toMatchObject({ ok: true, task: { status: "in_progress", owner: "lead", generation: 1 } })
    // Evidence is not required by default in team mode.
    const completed = await invoke(tools, "orch_uni.team_task_update", {
      task_id: "task-1",
      expected_revision: 2,
      action: "complete",
    })
    expect(completed).toMatchObject({ ok: true, task: { status: "completed", revision: 3 } })
    expect(await invoke(tools, "orch_uni.list_agents", {})).toMatchObject({
      ok: true,
      teamRoot: "ses_team",
      members: [{ name: "lead", sessionID: "ses_team", role: "lead", current: true }],
    })
    expect(await invoke(tools, "orch_uni.team_mode", { enabled: false })).toMatchObject({
      ok: true,
      enabled: false,
      selection: false,
    })
    expect(await invoke(tools, "orch_uni.team_task_list", {})).toMatchObject({ ok: false, code: "TEAM_DISABLED" })
    expect(
      await invoke(tools, "orch_uni.team_task_create", { subject: "After disable", description: "d" }),
    ).toMatchObject({ ok: false, code: "TEAM_DISABLED" })
    expect(await invoke(tools, "orch_uni.team_mode", { enabled: true })).toMatchObject({
      ok: true,
      enabled: true,
      selection: true,
    })

    // Explicit options.team.defaultEnabled:false restores disabled-by-default opt-in.
    const optIn = await runSetup({ mode: "team", team: { defaultEnabled: false } })
    expect(await invoke(optIn.tools, "orch_uni.team_mode", {})).toEqual({
      ok: true,
      root: "ses_team",
      enabled: false,
      selection: null,
      defaultEnabled: false,
    })
    expect(await invoke(optIn.tools, "orch_uni.team_task_list", {})).toMatchObject({
      ok: false,
      code: "TEAM_DISABLED",
    })
    expect(await invoke(optIn.tools, "orch_uni.team_mode", { enabled: true })).toMatchObject({
      ok: true,
      enabled: true,
      selection: true,
    })
    expect(
      await invoke(optIn.tools, "orch_uni.team_task_create", { subject: "Opt-in task", description: "d" }),
    ).toMatchObject({ ok: true, task: { id: "task-1", status: "pending" } })
  })

  test("full mode = team + audit kit: sixteen tools, nine agents, the write guard, and evidence gated on by default", async () => {
    const { tools, agents, registrations, warnings } = await runSetup({ mode: "full", locale: "en" })
    expect(warnings).toEqual([])
    expect(agents.size).toBe(9)
    expect([...tools.keys()].sort()).toEqual([...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].sort())
    expect(registrations.permissionHooks).toBeGreaterThan(0)
    expect(await invoke(tools, "orch_uni.team_mode", {})).toEqual({
      ok: true,
      root: "ses_team",
      enabled: true,
      selection: null,
      defaultEnabled: true,
    })
    const created = await invoke(tools, "orch_uni.team_task_create", { subject: "s", description: "d" })
    expect(created).toMatchObject({ ok: true, task: { evidenceRequired: true } })
    await invoke(tools, "orch_uni.team_task_update", { task_id: "task-1", expected_revision: 1, action: "claim" })
    const refused = await invoke(tools, "orch_uni.team_task_update", {
      task_id: "task-1",
      expected_revision: 2,
      action: "complete",
    })
    expect(refused).toMatchObject({ ok: false, code: "TEAM_EVIDENCE_REQUIRED" })
    const completed = await invoke(tools, "orch_uni.team_task_update", {
      task_id: "task-1",
      expected_revision: 2,
      action: "complete",
      evidence: ["report:empiric/v1"],
    })
    expect(completed).toMatchObject({ ok: true, task: { status: "completed", evidence: ["report:empiric/v1"] } })
  })

  test("light mode keeps the static superset registered but hides Team tools and gates Team execution per request", async () => {
    const light = await runSetup({ mode: "light" })
    expect([...light.tools.keys()].sort()).toEqual([...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].sort())
    expect(light.tools.has("orch_uni.team_mode")).toBe(true)
    expect(light.subscriptionSignals).toHaveLength(4) // index + compaction + protocol + team (all static)
    const team = await runSetup({ mode: "team" })
    expect(team.subscriptionSignals).toHaveLength(4)
    expect(team.tools.has("orch_uni.team_mode")).toBe(true)
    // Static registrations are identical across configured modes.
    expect(team.registrations.sessionHooks).toBe(light.registrations.sessionHooks)
    expect(team.registrations.toolHooks).toBe(light.registrations.toolHooks)
    expect(team.registrations.agent).toBe(light.registrations.agent)
    expect(team.registrations.reference).toBe(light.registrations.reference)
    expect(team.registrations.permissionHooks).toBe(light.registrations.permissionHooks)

    // Team tools execute-refuse for a light session instead of touching the ledger.
    const refused = await invoke(
      light.tools,
      "orch_uni.team_task_create",
      { subject: "s", description: "d" },
      "ses_light",
    )
    expect(refused).toMatchObject({ ok: false, code: "TEAM_MODE_UNAVAILABLE" })
    const lightStats = await invoke(light.tools, "orch_uni.session_stats", {}, "ses_light")
    expect(lightStats.protocol).toBeNull()

    // A full session on the same location gets evidence-gated Team behavior.
    const full = await runSetup({ mode: "light", locale: "en" })
    const uni = full.commands.get("uni") as CommandDraft | undefined
    await uni?.execute({ sessionID: "ses_full_one", prompt: { text: "/uni full" }, delivery: "queue" })
    const created = await invoke(
      full.tools,
      "orch_uni.team_task_create",
      { subject: "s", description: "d" },
      "ses_full_one",
    )
    expect(created).toMatchObject({ ok: true, task: { evidenceRequired: true } })
  })

  test("options.team.requireEvidence false overrides the full-mode default; invalid team options warn without failing setup", async () => {
    const relaxed = await runSetup({ mode: "full", locale: "en", team: { requireEvidence: false } })
    await invoke(relaxed.tools, "orch_uni.team_mode", { enabled: true })
    const created = await invoke(relaxed.tools, "orch_uni.team_task_create", { subject: "s", description: "d" })
    expect(created).toMatchObject({ ok: true, task: { evidenceRequired: false } })

    const warned = await runSetup({ mode: "team", team: { maxTasks: 0 } })
    expect(warned.warnings.some((line) => line.includes("options.team.maxTasks:"))).toBe(true)
    expect(warned.tools.has("orch_uni.team_mode")).toBe(true)
  })

  test("I6: invalid options.team.requireEvidence warns ignored/mode default and the runtime gate follows the mode", async () => {
    const full = await runSetup({ mode: "full", locale: "en", team: { requireEvidence: "yes" } })
    const fullWarn = full.warnings.find((line) => line.includes("options.team.requireEvidence:"))
    expect(fullWarn).toBeDefined()
    expect(fullWarn).toContain("ignored")
    expect(fullWarn).toContain("full=true, team=false")
    expect(fullWarn).not.toContain("using false")
    const createdFull = await invoke(full.tools, "orch_uni.team_task_create", { subject: "s", description: "d" })
    expect(createdFull).toMatchObject({ ok: true, task: { evidenceRequired: true } })

    const team = await runSetup({ mode: "team", locale: "en", team: { requireEvidence: "yes" } })
    expect(
      team.warnings.some((line) => line.includes("options.team.requireEvidence:") && line.includes("ignored")),
    ).toBe(true)
    const createdTeam = await invoke(team.tools, "orch_uni.team_task_create", { subject: "s", description: "d" })
    expect(createdTeam).toMatchObject({ ok: true, task: { evidenceRequired: false } })
  })
})

describe("runtime mode switching (/uni, RPC, persistence, Desktop bridge)", () => {
  const CORE_TOOL_IDS = [
    "orch_uni.context_lint",
    "orch_uni.list_tools",
    "orch_uni.session_stats",
    "orch_uni.sessions",
    "orch_uni.snapshot",
    "orch_uni.validate_report",
    "orch_uni_validate_report",
  ]
  const TEAM_TOOL_IDS = TEAM_TOOL_NAMES.map((name) => `orch_uni.${name}`)
  type RpcError = { readonly type?: string; readonly message?: string; readonly data?: { message?: string } }
  const rpcContext = {
    signal: new AbortController().signal,
    error: (type: string, message: string, data?: unknown) => ({ type, message, data }),
  }
  const callRpc = async (harness: ReturnType<typeof createHarness>, method: string, input: unknown = {}) => {
    const handlers = harness.rpcHandlers.get("orchestrator.uni")
    if (handlers === undefined) throw new Error("mode RPC handlers are not registered")
    const handler = handlers[method]
    if (handler === undefined) throw new Error(`missing RPC method ${method}`)
    return (await handler(input, rpcContext)) as Record<string, unknown>
  }
  const executeUni = async (
    harness: ReturnType<typeof createHarness>,
    text: string,
    sessionID = "ses_mode",
  ): Promise<void> => {
    const command = harness.commands.get("uni")
    if (command === undefined) throw new Error("/uni is not registered")
    await command.execute({ sessionID, prompt: { text }, delivery: "queue" })
  }
  type Tool = { execute: (input: unknown, context: unknown) => Promise<{ content: string }> }
  const invokeTeamTool = async (
    harness: ReturnType<typeof createHarness>,
    name: string,
    input: unknown,
    sessionID: string,
  ) => {
    const tool = harness.tools.get(`orch_uni.${name}`) as Tool | undefined
    if (tool === undefined) throw new Error(`tool ${name} is not registered`)
    const response = await tool.execute(input, { sessionID, signal: new AbortController().signal })
    return JSON.parse(response.content) as Record<string, unknown>
  }
  const activeSubscriptions = (harness: ReturnType<typeof createHarness>): number =>
    harness.subscriptionSignals.filter((signal) => !signal.aborted).length

  test("per-session /uni switches never rebuild the static layer and never affect another session", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    const allTools = [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].sort()
    const initialRegistrations = { ...harness.registrations }
    expect([...harness.tools.keys()].sort()).toEqual(allTools)
    expect(harness.agents.size).toBe(9)
    expect(harness.registrations.agent).toBe(1)
    expect(harness.registrations.reference).toBe(1)
    expect(harness.registrations.tool).toBe(1)
    expect(harness.registrations.permissionHooks).toBe(1)
    expect(activeSubscriptions(harness)).toBe(4)
    expect(harness.rpcEvents).toHaveLength(0)

    await executeUni(harness, "/uni team", "ses_a")
    expect(harness.syntheticNotices).toHaveLength(1)
    expect(harness.syntheticNotices[0]).toMatchObject({
      sessionID: "ses_a",
      description: "Ensemble mode: team",
      resume: false,
      metadata: { source: "orchestrator.uni.mode", mode: "team" },
    })
    expect(String((harness.syntheticNotices[0] as { text?: string }).text)).toContain("light → team")
    expect([...harness.tools.keys()].sort()).toEqual(allTools)
    expect(harness.registrations).toEqual(initialRegistrations)
    expect(harness.toolTransformDisposals).toBe(0)
    expect(activeSubscriptions(harness)).toBe(4)
    expect(await callRpc(harness, "getMode", { sessionID: "ses_a" })).toEqual({
      mode: "team",
      source: "stored",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    expect(await callRpc(harness, "getMode", { sessionID: "ses_b" })).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_b",
      rootID: "ses_b",
    })

    // Team tools succeed in the team session and refuse in the light session.
    expect(
      await invokeTeamTool(harness, "team_task_create", { subject: "Session A", description: "d" }, "ses_a"),
    ).toMatchObject({ ok: true, task: { id: "task-1" } })
    expect(
      await invokeTeamTool(harness, "team_task_create", { subject: "Session B", description: "d" }, "ses_b"),
    ).toMatchObject({ ok: false, code: "TEAM_MODE_UNAVAILABLE" })
    expect(await callRpc(harness, "getTeam", { sessionID: "ses_a" })).toMatchObject({ available: true, total: 1 })
    expect(await callRpc(harness, "getTeam", { sessionID: "ses_b" })).toEqual(
      emptyTeamBoard() as unknown as Record<string, unknown>,
    )

    await executeUni(harness, "/uni full", "ses_a")
    expect(await callRpc(harness, "getMode", { sessionID: "ses_a" })).toMatchObject({
      mode: "full",
      source: "stored",
      sessionID: "ses_a",
    })
    expect(await callRpc(harness, "getMode", { sessionID: "ses_b" })).toMatchObject({
      mode: "light",
      source: "config",
      sessionID: "ses_b",
    })

    await executeUni(harness, "/uni team", "ses_b")
    expect(await callRpc(harness, "getMode", { sessionID: "ses_a" })).toMatchObject({ mode: "full" })
    expect(await callRpc(harness, "getMode", { sessionID: "ses_b" })).toMatchObject({ mode: "team" })

    await executeUni(harness, "/uni reset", "ses_a")
    expect(await callRpc(harness, "getMode", { sessionID: "ses_a" })).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    expect(await callRpc(harness, "getMode", { sessionID: "ses_b" })).toMatchObject({
      mode: "team",
      source: "stored",
      sessionID: "ses_b",
    })
    expect([...harness.tools.keys()].sort()).toEqual(allTools)
    expect(harness.registrations).toEqual(initialRegistrations)
    expect(harness.toolTransformDisposals).toBe(0)
    expect(harness.agentTransformDisposals).toBe(0)
    expect(harness.referenceTransformDisposals).toBe(0)
    expect(activeSubscriptions(harness)).toBe(4)
  })

  test("CS1: static agent/reference/tool surface stays identical across per-session switches", async () => {
    const harness = await runSetup({
      mode: "team",
      locale: "en",
      model: "deepseek/deepseek-flash",
      agents: { meta: "deepseek/deepseek-reasoner" },
    })
    type ToolSnapshot = { readonly description: unknown; readonly input: unknown; readonly options: unknown }
    const snapshot = (target: ReturnType<typeof createHarness>) => {
      const agents = [...target.agents.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([id, draft]) => [id, structuredClone(draft)] as const)
      const references = [...target.references.entries()]
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([name, source]) => [name, structuredClone(source)] as const)
      const tools: Record<string, ToolSnapshot> = {}
      for (const [id, tool] of [...target.tools.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
        const record = tool as ToolSnapshot
        tools[id] = {
          description: record.description,
          input: structuredClone(record.input),
          options: structuredClone(record.options),
        }
      }
      return { agents, references, tools, order: [...target.tools.keys()] }
    }
    const initial = snapshot(harness)
    expect(harness.tools.size).toBe(16)
    expect(harness.agents.size).toBe(9)
    expect(harness.agents.get("meta")?.model).toEqual({ providerID: "deepseek", id: "deepseek-reasoner" })
    await executeUni(harness, "/uni light", "ses_surface_a")
    expect(snapshot(harness)).toEqual(initial)
    await executeUni(harness, "/uni full", "ses_surface_b")
    expect(snapshot(harness)).toEqual(initial)
    // Same registered definitions stay shared for both sessions.
    expect(harness.registrations.agent).toBe(1)
    expect(harness.registrations.reference).toBe(1)
    expect(harness.registrations.tool).toBe(1)
    expect(harness.agentTransformDisposals).toBe(0)
    expect(harness.referenceTransformDisposals).toBe(0)
    expect(harness.toolTransformDisposals).toBe(0)
  })

  test("session.context filters Team tools only for light sessions and keeps core tools", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    await executeUni(harness, "/uni team", "ses_team")
    await executeUni(harness, "/uni full", "ses_full")
    const hooks = harness.sessionHooks.get("context") ?? []
    expect(hooks.length).toBeGreaterThan(0)
    const shapeTools = () => {
      const record: Record<string, { description: string; input: Record<string, unknown> }> = {}
      for (const id of [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS]) {
        record[id] = { description: "d", input: { type: "object" } }
      }
      record["orch_uni_team_mode"] = { description: "flat team", input: { type: "object" } }
      record["tools.orch_uni.send_message"] = { description: "canonical team call", input: { type: "object" } }
      record["vendor.send_message"] = { description: "foreign dot suffix", input: { type: "object" } }
      record["foo_interrupt_agent"] = { description: "foreign underscore suffix", input: { type: "object" } }
      record["orch_uni.context_lint"] = { description: "core dot", input: { type: "object" } }
      record["orch_uni_context_lint"] = { description: "core flat", input: { type: "object" } }
      return record
    }
    const run = async (sessionID: string) => {
      const payload = { sessionID, system: [] as unknown[], messages: [] as unknown[], tools: shapeTools() }
      for (const hook of hooks) await (hook as (input: unknown) => Promise<void> | void)(payload)
      return payload.tools
    }
    const light = await run("ses_light")
    expect(Object.keys(light).sort()).toEqual(
      [...CORE_TOOL_IDS, "foo_interrupt_agent", "orch_uni_context_lint", "vendor.send_message"].sort(),
    )
    const team = await run("ses_team")
    expect(Object.keys(team).sort()).toEqual(Object.keys(shapeTools()).sort())
    const full = await run("ses_full")
    expect(Object.keys(full).sort()).toEqual(Object.keys(shapeTools()).sort())
    expect(isTeamToolName("team_mode")).toBe(true)
    expect(isTeamToolName("orch_uni.team_mode")).toBe(true)
    expect(isTeamToolName("orch_uni_team_mode")).toBe(true)
    expect(isTeamToolName("tools.orch_uni.send_message")).toBe(true)
    expect(isTeamToolName("vendor.send_message")).toBe(false)
    expect(isTeamToolName("foo_interrupt_agent")).toBe(false)
  })

  test("tool visibility hook runs before session-budget context estimation", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    const hooks = harness.sessionHooks.get("context") ?? []
    const huge = "x".repeat(20_000)
    const tools = Object.fromEntries(
      [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [
        id,
        { description: TEAM_TOOL_IDS.includes(id) ? huge : "", input: { type: "object" } },
      ]),
    )
    const payload = { sessionID: "ses_order", system: [] as unknown[], messages: [] as unknown[], tools }
    for (const hook of hooks) await (hook as (input: unknown) => Promise<void> | void)(payload)
    expect(Object.keys(payload.tools).sort()).toEqual([...CORE_TOOL_IDS].sort())
    const stats = harness.tools.get("orch_uni.session_stats") as Tool | undefined
    const response = await stats?.execute(
      { sessionID: "ses_order" },
      { sessionID: "ses_order", signal: new AbortController().signal },
    )
    const body = JSON.parse(String(response?.content)) as {
      readonly counters?: { readonly promptTokensLast?: number }
    }
    // Nine 20k-char Team descriptions would be >50k estimated tokens; after filtering the estimate stays small.
    expect(body.counters?.promptTokensLast).toBeLessThan(10_000)
  })

  test("the tool-visibility hook is the first context hook and hides Team tools for light on its own", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    const hooks = harness.sessionHooks.get("context") ?? []
    expect(hooks).toHaveLength(3)
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const payload = {
      sessionID: "ses_first_hook",
      system: [] as unknown[],
      messages: [] as unknown[],
      tools: makeTools(),
    }
    await (hooks[0] as (input: unknown) => Promise<void> | void)(payload)
    // Only the first hook has run, yet Team tools are already hidden for the
    // light session and no note was added: the first hook is tool visibility.
    expect(Object.keys(payload.tools).sort()).toEqual([...CORE_TOOL_IDS].sort())
    expect(payload.system).toEqual([])
    expect(payload.messages).toEqual([])
    for (const hook of hooks.slice(1)) await (hook as (input: unknown) => Promise<void> | void)(payload)
    expect(Object.keys(payload.tools).sort()).toEqual([...CORE_TOOL_IDS].sort())
  })

  test("/uni with no argument reports this session's status; invalid arguments reject and change nothing", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    await executeUni(harness, "/uni", "ses_status")
    expect(harness.syntheticNotices).toHaveLength(1)
    expect(String((harness.syntheticNotices[0] as { text?: string }).text)).toContain(
      "orchestrator.uni mode for this session: light (from options.mode; options.mode: light)",
    )
    expect(harness.syntheticNotices[0]).toMatchObject({ description: "Ensemble mode: light", resume: false })

    await expect(executeUni(harness, "/uni turbo", "ses_status")).rejects.toThrow('Unknown mode "turbo"')
    expect(harness.syntheticNotices).toHaveLength(1)
    const document = harness.storage.get(`${JOURNAL_KEY_PREFIX}ses_status`) as {
      events?: { command?: string; skipped?: boolean }[]
    }
    expect(document.events?.at(-1)).toMatchObject({ kind: "command", command: "uni", skipped: true })
    expect(await callRpc(harness, "getMode", { sessionID: "ses_status" })).toMatchObject({
      mode: "light",
      source: "config",
    })
  })

  test("/uni reset clears only this session's stored choice and returns to options.mode", async () => {
    const harness = await createHarness({ mode: "team", locale: "en" })
    const cleanup = await plugin.setup(harness.ctx)
    try {
      await executeUni(harness, "/uni full", "ses_reset_a")
      await executeUni(harness, "/uni light", "ses_reset_b")
      const modeKeys = [...harness.storage.keys()].filter((key) =>
        key.startsWith("orchestrator.uni/plugin-mode/v2/session/"),
      )
      expect(modeKeys).toHaveLength(2)
      await executeUni(harness, "/uni reset", "ses_reset_a")
      expect(
        [...harness.storage.keys()].filter((key) => key.startsWith("orchestrator.uni/plugin-mode/v2/session/")),
      ).toHaveLength(1)
      expect(await callRpc(harness, "getMode", { sessionID: "ses_reset_a" })).toEqual({
        mode: "team",
        source: "config",
        configuredMode: "team",
        sessionID: "ses_reset_a",
        rootID: "ses_reset_a",
      })
      expect(await callRpc(harness, "getMode", { sessionID: "ses_reset_b" })).toMatchObject({
        mode: "light",
        source: "stored",
      })
      expect(String((harness.syntheticNotices.at(-1) as { text?: string }).text)).toContain("full → team")
      expect([...harness.tools.keys()].sort()).toEqual([...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].sort())
    } finally {
      await cleanup()
    }
  })

  test("mode RPC requires sessionID, isolates sessions and emits changed events with sessionID", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    expect(harness.rpcDefinitions.has("orchestrator.uni")).toBe(true)
    expect(harness.rpcEvents).toHaveLength(0)
    expect(await callRpc(harness, "getMode", { sessionID: "ses_a" })).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    const missing = (await callRpc(harness, "getMode", {})) as RpcError
    expect(missing).toMatchObject({ type: "mode_error", message: "sessionID must be a non-empty string" })

    expect(await callRpc(harness, "setMode", { sessionID: "ses_a", mode: "team" })).toEqual({
      mode: "team",
      source: "stored",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    expect(harness.rpcEvents).toHaveLength(1)
    expect(harness.rpcEvents[0]).toMatchObject({
      id: "orchestrator.uni",
      name: "changed",
      data: { mode: "team", source: "stored", configuredMode: "light", sessionID: "ses_a" },
    })
    expect(await callRpc(harness, "getMode", { sessionID: "ses_b" })).toMatchObject({
      mode: "light",
      source: "config",
      sessionID: "ses_b",
    })

    // A repeated choice keeps the stored source without emitting a duplicate event.
    expect(await callRpc(harness, "setMode", { sessionID: "ses_a", mode: "team" })).toMatchObject({
      mode: "team",
      source: "stored",
    })
    expect(harness.rpcEvents).toHaveLength(1)

    expect(await callRpc(harness, "setMode", { sessionID: "ses_b", mode: "full" })).toMatchObject({
      mode: "full",
      source: "stored",
      sessionID: "ses_b",
    })
    expect(harness.rpcEvents).toHaveLength(2)
    expect(await callRpc(harness, "resetMode", { sessionID: "ses_a" })).toEqual({
      mode: "light",
      source: "config",
      configuredMode: "light",
      sessionID: "ses_a",
      rootID: "ses_a",
    })
    expect(harness.rpcEvents).toHaveLength(3)
    expect(harness.rpcEvents[2]).toMatchObject({
      name: "changed",
      data: { mode: "light", source: "config", configuredMode: "light", sessionID: "ses_a" },
    })
    expect(await callRpc(harness, "getMode", { sessionID: "ses_b" })).toMatchObject({ mode: "full" })
  })

  test("I3: session events invalidate cached mode roots (a new parent link and session.deleted)", async () => {
    const storage = new Map<string, unknown>()
    const harness = createHarness({ mode: "light", locale: "en" }, { liveEventStream: true }, undefined, storage)
    const sessionApi = (
      harness.ctx as unknown as {
        session: { get: (input: { sessionID: string }) => Promise<unknown> }
      }
    ).session
    const parents: Record<string, string | undefined> = {}
    const originalGet = sessionApi.get
    sessionApi.get = async (input: { sessionID: string }) => {
      const parentID = parents[input.sessionID]
      const base = (await originalGet.call(sessionApi, input)) as Record<string, unknown>
      return parentID === undefined ? base : { ...base, parentID }
    }
    await trackSetup(harness.ctx)
    // Unknown parent first: the child is (confirmed) its own root and cached.
    await executeUni(harness, "/uni team", "ses_child_event")
    expect(await callRpc(harness, "getMode", { sessionID: "ses_child_event" })).toMatchObject({
      mode: "team",
      rootID: "ses_child_event",
      sessionID: "ses_child_event",
    })
    // The parent link appears and the host announces session.created.
    parents.ses_child_event = "ses_root_event"
    harness.pushEvent({
      type: "session.created",
      data: { sessionID: "ses_child_event", parentID: "ses_root_event" },
    })
    await sleep(60)
    // The cached "child is a root" answer is gone: it now inherits the root.
    expect(await callRpc(harness, "getMode", { sessionID: "ses_child_event" })).toMatchObject({
      mode: "light",
      source: "config",
      rootID: "ses_root_event",
      sessionID: "ses_child_event",
    })
    await executeUni(harness, "/uni full", "ses_child_event")
    expect(storage.has(sessionModeStorageKey("ses_root_event"))).toBe(true)
    expect(storage.has(sessionModeStorageKey("ses_child_event"))).toBe(true) // the stale pre-link key stays untouched
    // Deletion drops the cached chain: the child is its own root again.
    harness.pushEvent({ type: "session.deleted", data: { sessionID: "ses_child_event" } })
    await sleep(60)
    delete parents.ses_child_event
    expect(await callRpc(harness, "getMode", { sessionID: "ses_child_event" })).toMatchObject({
      rootID: "ses_child_event",
      sessionID: "ses_child_event",
    })
  })

  test("E4: a late timed-out write after session.created invalidation does not roll back a newer RPC switch", async () => {
    const storage = new Map<string, unknown>()
    const harness = createHarness({ mode: "light", locale: "en" }, { liveEventStream: true }, undefined, storage)
    const ctxStorage = (
      harness.ctx as unknown as {
        storage: {
          get: (key: string) => Promise<unknown>
          set: (key: string, value: unknown) => Promise<void>
          remove: (key: string) => Promise<void>
        }
      }
    ).storage
    const originalSet = ctxStorage.set.bind(ctxStorage)
    let releaseRaw: (() => void) | undefined
    const rawGate = new Promise<void>((resolve) => {
      releaseRaw = resolve
    })
    let releaseReconcile: (() => void) | undefined
    const reconcileGate = new Promise<void>((resolve) => {
      releaseReconcile = resolve
    })
    let modeSetCalls = 0
    ctxStorage.set = async (key, value) => {
      if (key === sessionModeStorageKey("ses_e4")) {
        modeSetCalls += 1
        if (modeSetCalls === 1) {
          await rawGate
          await originalSet(key, value)
          return
        }
        if (modeSetCalls === 3) {
          await reconcileGate
          await originalSet(key, value)
          return
        }
      }
      await originalSet(key, value)
    }
    await trackSetup(harness.ctx)
    // T1: setMode(team) times out (raw storage call stays pending).
    const t1 = (await callRpc(harness, "setMode", { sessionID: "ses_e4", mode: "team" })) as RpcError
    expect(t1.type).toBe("mode_error")
    expect(t1.message).toContain("timed out")
    // T2: a newer setMode(full) succeeds.
    expect(await callRpc(harness, "setMode", { sessionID: "ses_e4", mode: "full" })).toMatchObject({
      mode: "full",
      source: "stored",
      sessionID: "ses_e4",
      rootID: "ses_e4",
    })
    // T3: the late raw write from T1 lands and writes "team"; the reconcile
    // write ("full") is still pending, so E6's read window is open.
    releaseRaw?.()
    await sleep(30)
    expect(storage.get(sessionModeStorageKey("ses_e4"))).toEqual({ version: 2, mode: "team" })
    // T4: session.created with a parent invalidates mode read caches and makes
    // the event consumers read this session's mode (caching the stale team).
    harness.pushEvent({ type: "session.created", data: { sessionID: "ses_e4_child", parentID: "ses_e4" } })
    await sleep(60)
    expect(await callRpc(harness, "getMode", { sessionID: "ses_e4" })).toMatchObject({
      mode: "team",
      source: "stored",
      rootID: "ses_e4",
    })
    // The reconcile write completes and syncs the read cache to the target.
    releaseReconcile?.()
    await sleep(80)
    expect(storage.get(sessionModeStorageKey("ses_e4"))).toEqual({ version: 2, mode: "full" })
    expect(await callRpc(harness, "getMode", { sessionID: "ses_e4" })).toMatchObject({
      mode: "full",
      source: "stored",
      rootID: "ses_e4",
    })
    // A fresh plugin instance over the same storage sees the newer choice.
    const reloaded = createHarness({ mode: "light", locale: "en" }, {}, undefined, storage)
    await trackSetup(reloaded.ctx)
    expect(await callRpc(reloaded, "getMode", { sessionID: "ses_e4" })).toMatchObject({
      mode: "full",
      source: "stored",
      rootID: "ses_e4",
    })
  })

  test("mode RPC validation and switch failures answer mode_error without changing the mode", async () => {
    const harness = createHarness({ mode: "light", locale: "en" })
    const handlers = () => {
      const registered = harness.rpcHandlers.get("orchestrator.uni")
      if (registered === undefined) throw new Error("mode RPC not registered")
      return registered
    }
    const cleanup = await plugin.setup(harness.ctx)
    try {
      const invalid = (await handlers().setMode!({ sessionID: "ses_err", mode: "turbo" }, rpcContext)) as RpcError
      expect(invalid.type).toBe("mode_error")
      expect(invalid.message).toContain("mode must be one of light, team, full")
      const missingSet = (await handlers().setMode!({ mode: "team" }, rpcContext)) as RpcError
      expect(missingSet).toMatchObject({ type: "mode_error", message: "sessionID must be a non-empty string" })
      const missingReset = (await handlers().resetMode!({}, rpcContext)) as RpcError
      expect(missingReset).toMatchObject({ type: "mode_error", message: "sessionID must be a non-empty string" })

      // A failing storage write fails the RPC call closed: the mode stays unchanged.
      const originalSet = (harness.ctx.storage as { set: (key: string, value: unknown) => Promise<void> }).set
      ;(harness.ctx as unknown as { storage: { set: (key: string, value: unknown) => Promise<void> } }).storage.set =
        async () => {
          throw new Error("storage offline")
        }
      const failed = (await handlers().setMode!({ sessionID: "ses_err", mode: "full" }, rpcContext)) as RpcError
      expect(failed.type).toBe("mode_error")
      expect(failed.message).toContain("storage offline")
      expect(harness.agents.size).toBe(9)
      ;(harness.ctx as unknown as { storage: { set: (key: string, value: unknown) => Promise<void> } }).storage.set =
        originalSet
      expect(await callRpc(harness, "getMode", { sessionID: "ses_err" })).toMatchObject({
        mode: "light",
        source: "config",
      })
    } finally {
      await cleanup()
    }
  })

  test("stored mode survives cleanup/reload per session; legacy v1 location keys are ignored", async () => {
    const sharedStorage = new Map<string, unknown>()
    const first = createHarness({ mode: "light", locale: "en" }, {}, undefined, sharedStorage)
    const cleanupFirst = await plugin.setup(first.ctx)
    await executeUni(first, "/uni full", "ses_persist")
    await cleanupFirst()

    // Reload the same location: the session's v2 override wins over options.mode light.
    const reloaded = createHarness({ mode: "light", locale: "en" }, {}, first.ctx.location.directory, sharedStorage)
    const cleanupReloaded = await plugin.setup(reloaded.ctx)
    try {
      expect(await callRpc(reloaded, "getMode", { sessionID: "ses_persist" })).toEqual({
        mode: "full",
        source: "stored",
        configuredMode: "light",
        sessionID: "ses_persist",
        rootID: "ses_persist",
      })
      expect(await callRpc(reloaded, "getMode", { sessionID: "ses_fresh" })).toEqual({
        mode: "light",
        source: "config",
        configuredMode: "light",
        sessionID: "ses_fresh",
        rootID: "ses_fresh",
      })
      // A legacy per-location v1 key never overrides the session default.
      sharedStorage.set("orchestrator.uni/plugin-mode/v1/legacy-directory", { version: 1, mode: "full" })
      expect(await callRpc(reloaded, "getMode", { sessionID: "ses_v1_only" })).toEqual({
        mode: "light",
        source: "config",
        configuredMode: "light",
        sessionID: "ses_v1_only",
        rootID: "ses_v1_only",
      })
    } finally {
      await cleanupReloaded()
    }
  })

  test("a host without the RPC domain still runs /uni and warns once instead of failing setup", async () => {
    const harness = createHarness({ mode: "light", locale: "en" })
    delete (harness.ctx as unknown as { rpc?: unknown }).rpc
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    let cleanup: (() => Promise<void> | void) | undefined
    try {
      cleanup = await plugin.setup(harness.ctx)
    } finally {
      console.warn = original
    }
    try {
      expect(warnings.some((line) => line.includes("RPC API"))).toBe(true)
      expect(harness.tools.has("orch_uni.session_stats")).toBe(true)
      await executeUni(harness, "/uni team")
      expect(harness.tools.has("orch_uni.team_mode")).toBe(true)
    } finally {
      await cleanup?.()
    }
  })

  test("getTeam follows the mode layer; Team tools emit teamChanged and the board stays read-only", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    const teamChangedEvents = () => harness.rpcEvents.filter((event) => event.name === "teamChanged")
    const emptyBoard = emptyTeamBoard() as unknown as Record<string, unknown>
    expect(await callRpc(harness, "getTeam", { sessionID: "ses_board" })).toEqual(emptyBoard)

    await executeUni(harness, "/uni team", "ses_board")
    expect(await callRpc(harness, "getTeam", { sessionID: "ses_board" })).toEqual({
      ...emptyTeamBoard(),
      available: true,
      enabled: true,
      root: "ses_board",
      members: [
        {
          name: "lead",
          sessionID: "ses_board",
          role: "lead",
          agent: "",
          current: true,
          active: false,
          lastActiveAt: 0,
          title: "",
        },
      ],
    })
    expect(teamChangedEvents()).toHaveLength(0)

    expect(await invokeTeamTool(harness, "team_mode", { enabled: true }, "ses_board")).toMatchObject({
      ok: true,
      enabled: true,
    })
    expect(
      await invokeTeamTool(
        harness,
        "team_task_create",
        { subject: "Ship the Team panel", description: "Expose the board over RPC." },
        "ses_board",
      ),
    ).toMatchObject({ ok: true, task: { id: "task-1", revision: 1, status: "pending" } })
    expect(teamChangedEvents().map((event) => event.data)).toEqual([
      { sessionID: "ses_board" },
      { sessionID: "ses_board" },
    ])
    expect(teamChangedEvents()[0]).toMatchObject({ id: "orchestrator.uni", name: "teamChanged" })

    const board = await callRpc(harness, "getTeam", { sessionID: "ses_board" })
    expect(board).toMatchObject({
      available: true,
      enabled: true,
      root: "ses_board",
      total: 1,
      counts: { pending: 1, in_progress: 0, completed: 0, deleted: 0 },
      telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: 0 },
      members: [
        {
          name: "lead",
          sessionID: "ses_board",
          role: "lead",
          agent: "",
          current: true,
          active: false,
          lastActiveAt: 0,
        },
      ],
    })
    const tasks = board.tasks as Record<string, unknown>[]
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({
      id: "task-1",
      subject: "Ship the Team panel",
      description: "Expose the board over RPC.",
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
    })
    expect(typeof tasks[0]?.updatedAt).toBe("number")

    // The read-only RPC and a failed Team tool emit nothing.
    expect(teamChangedEvents()).toHaveLength(2)
    const failed = await invokeTeamTool(harness, "team_task_get", { task_id: "task-404" }, "ses_board")
    expect(failed).toMatchObject({ ok: false, code: "TEAM_TASK_NOT_FOUND" })
    expect(teamChangedEvents()).toHaveLength(2)

    await executeUni(harness, "/uni light", "ses_board")
    expect(await callRpc(harness, "getTeam", { sessionID: "ses_board" })).toEqual(emptyBoard)
    expect(teamChangedEvents()).toHaveLength(2)
    expect(await callRpc(harness, "getTeam", { sessionID: "" })).toMatchObject({
      type: "team_error",
      message: "sessionID must be a non-empty string",
    })
  })

  test("member activity changes emit teamChanged so the Team panel refreshes live", async () => {
    const storage = new Map<string, unknown>()
    storage.set(SESSION_INDEX_KEY, { version: 1, children: { ses_child: "ses_board" } })
    const harness = createHarness(
      { mode: "team", locale: "en", team: { defaultEnabled: true } },
      { liveEventStream: true },
      undefined,
      storage,
    )
    await trackSetup(harness.ctx)
    const events = () => harness.rpcEvents.filter((event) => event.name === "teamChanged")
    const waitForEvents = async (count: number): Promise<void> => {
      for (let attempt = 0; attempt < 100 && events().length < count; attempt += 1) await sleep(10)
    }
    const getTeam = () => callRpc(harness, "getTeam", { sessionID: "ses_board" })
    const initial = await getTeam()
    expect(initial.members).toEqual([
      {
        name: "lead",
        sessionID: "ses_board",
        role: "lead",
        agent: "",
        current: true,
        active: false,
        lastActiveAt: 0,
        title: "",
      },
      {
        name: "member",
        sessionID: "ses_child",
        role: "member",
        agent: "member",
        current: false,
        active: false,
        lastActiveAt: 0,
        title: "",
      },
    ])

    harness.pushEvent({ type: "session.step.started", data: { sessionID: "ses_child" } })
    await waitForEvents(1)
    expect(events().map((event) => event.data)).toEqual([{ sessionID: "ses_child" }])
    const working = await getTeam()
    expect(working.members).toMatchObject([
      { sessionID: "ses_child", active: true },
      { sessionID: "ses_board", active: false },
    ])
    expect((working.members as { readonly lastActiveAt?: number }[])[0]?.lastActiveAt).toBeGreaterThan(0)

    // A repeated working event does not re-emit.
    harness.pushEvent({ type: "session.step.streamed", data: { sessionID: "ses_child" } })
    await sleep(40)
    expect(events()).toHaveLength(1)

    harness.pushEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_child" } })
    await waitForEvents(2)
    expect(events().map((event) => event.data)).toEqual([{ sessionID: "ses_child" }, { sessionID: "ses_child" }])
    const stopped = await getTeam()
    expect(stopped.members).toMatchObject([
      { sessionID: "ses_child", active: false },
      { sessionID: "ses_board", active: false },
    ])
    expect((stopped.members as { readonly lastActiveAt?: number }[])[0]?.lastActiveAt).toBeGreaterThan(0)

    // Clearing an already inactive session emits nothing.
    harness.pushEvent({ type: "session.idle", data: { sessionID: "ses_child" } })
    await sleep(40)
    expect(events()).toHaveLength(2)

    harness.pushEvent({ type: "session.step.started", data: { sessionID: "ses_child" } })
    await waitForEvents(3)
    harness.pushEvent({ type: "session.deleted", data: { sessionID: "ses_child" } })
    await waitForEvents(4)
    expect(events().map((event) => event.data)).toEqual([
      { sessionID: "ses_child" },
      { sessionID: "ses_child" },
      { sessionID: "ses_child" },
      { sessionID: "ses_child" },
    ])
    const afterDelete = await getTeam()
    expect((afterDelete.members as { readonly active?: boolean }[]).every((member) => member.active === false)).toBe(
      true,
    )
  })

  test("teamChanged is emitted only after successful mutating Team tools", async () => {
    const storage = new Map<string, unknown>()
    storage.set(SESSION_INDEX_KEY, { version: 1, children: { ses_child: "ses_board" } })
    const harness = createHarness(
      { mode: "team", locale: "en", team: { defaultEnabled: true } },
      {},
      undefined,
      storage,
    )
    const sessionApi = (harness.ctx as unknown as { session: Record<string, unknown> }).session
    sessionApi.interrupt = async () => ({})
    await trackSetup(harness.ctx)
    const events = () => harness.rpcEvents.filter((event) => event.name === "teamChanged")

    expect(
      await invokeTeamTool(harness, "team_task_create", { subject: "One", description: "d" }, "ses_board"),
    ).toMatchObject({ ok: true, task: { id: "task-1" } })
    expect(events()).toHaveLength(1)

    // Read-only / status tools emit nothing.
    expect(await invokeTeamTool(harness, "team_mode", {}, "ses_board")).toMatchObject({ ok: true })
    expect(await invokeTeamTool(harness, "team_task_list", {}, "ses_board")).toMatchObject({ ok: true })
    expect(await invokeTeamTool(harness, "team_task_get", { task_id: "task-1" }, "ses_board")).toMatchObject({
      ok: true,
    })
    expect(await invokeTeamTool(harness, "list_agents", {}, "ses_board")).toMatchObject({ ok: true })
    expect(await invokeTeamTool(harness, "team_stats", {}, "ses_board")).toMatchObject({ ok: true })
    expect(events()).toHaveLength(1)

    // Mutating tools emit on ok:true.
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 1, action: "claim" },
        "ses_board",
      ),
    ).toMatchObject({ ok: true })
    expect(events()).toHaveLength(2)
    expect(await invokeTeamTool(harness, "send_message", { to: "member", text: "hi" }, "ses_board")).toMatchObject({
      ok: true,
      delivered: true,
    })
    expect(events()).toHaveLength(3)
    expect(await invokeTeamTool(harness, "team_mode", { enabled: true }, "ses_board")).toMatchObject({ ok: true })
    expect(events()).toHaveLength(4)

    // interrupt_agent changes no ledger state.
    expect(await invokeTeamTool(harness, "interrupt_agent", { agent: "member" }, "ses_board")).toMatchObject({
      ok: true,
      name: "member",
    })
    expect(events()).toHaveLength(4)

    // Failed mutating calls emit nothing.
    expect(
      await invokeTeamTool(harness, "team_task_create", { subject: "", description: "" }, "ses_board"),
    ).toMatchObject({ ok: false })
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 1, action: "claim" },
        "ses_board",
      ),
    ).toMatchObject({ ok: false })
    expect(events()).toHaveLength(4)
  })

  test("a hung teamChanged emit is bounded and does not break a Team tool result", async () => {
    const harness = await runSetup(
      { mode: "team", locale: "en", team: { defaultEnabled: true } },
      { hangingRpcEmit: true },
    )
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    let created: Record<string, unknown>
    const started = Date.now()
    try {
      created = await invokeTeamTool(harness, "team_task_create", { subject: "Bounded", description: "d" }, "ses_hang")
    } finally {
      console.warn = original
    }
    expect(created).toMatchObject({ ok: true, task: { id: "task-1" } })
    expect(Date.now() - started).toBeLessThan(3000)
    expect(warnings.some((line) => line.includes("teamChanged event timed out"))).toBe(true)
    expect(harness.rpcEvents.filter((event) => event.name === "teamChanged")).toHaveLength(0)
  })

  test("team mode without plugin storage answers team_error from getTeam and TEAM_UNAVAILABLE from tools", async () => {
    const harness = createHarness({ mode: "team", locale: "en" })
    delete (harness.ctx as unknown as { storage?: unknown }).storage
    const original = console.warn
    const warnings: string[] = []
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    try {
      await trackSetup(harness.ctx)
    } finally {
      console.warn = original
    }
    expect(warnings.some((line) => line.includes("ctx.storage is unavailable"))).toBe(true)
    expect(await callRpc(harness, "getTeam", { sessionID: "ses_board" })).toMatchObject({
      type: "team_error",
      message: "team service is unavailable: plugin storage is missing",
      data: { message: "team service is unavailable: plugin storage is missing" },
    })
    expect(await invokeTeamTool(harness, "team_task_list", {}, "ses_board")).toMatchObject({
      ok: false,
      code: "TEAM_UNAVAILABLE",
    })
    // No Team service/tools -> no Team protocol note (available === false).
    const payload = { sessionID: "ses_board", system: [] as unknown[], messages: [] as unknown[], tools: {} }
    for (const hook of harness.sessionHooks.get("context") ?? []) {
      await (hook as (input: unknown) => Promise<void> | void)(payload)
    }
    expect(payload.system).toEqual([])
    expect(JSON.stringify(payload.messages)).not.toContain("Team protocol")
  })

  test("protocol guard observes, classifies and reports only full-mode roots", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" }, { liveEventStream: true })
    await executeUni(harness, "/uni full", "ses_proto_full")
    harness.pushEvent({
      type: "session.created",
      data: { sessionID: "ses_proto_full", agent: "orchestrator" },
    })
    harness.pushEvent({
      type: "session.created",
      data: { sessionID: "ses_proto_light", agent: "orchestrator" },
    })
    await sleep(20)
    const evaluate = harness.permissionHooks.get("evaluate")?.at(-1) as
      | ((event: Record<string, unknown>) => Promise<void>)
      | undefined
    expect(evaluate).toBeDefined()
    // A source write by fix-runner is attributed only for the full root.
    await evaluate?.({
      sessionID: "ses_proto_full",
      agent: "fix-runner",
      action: "edit",
      resources: ["src/index.ts"],
      effect: "allow",
    })
    await evaluate?.({
      sessionID: "ses_proto_light",
      agent: "fix-runner",
      action: "edit",
      resources: ["src/index.ts"],
      effect: "allow",
    })
    harness.pushEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_proto_full" } })
    harness.pushEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_proto_light" } })
    let fullProtocol: unknown = null
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const body = await invokeTeamTool(harness, "session_stats", { sessionID: "ses_proto_full" }, "ses_proto_full")
      fullProtocol = body.protocol
      if (fullProtocol !== null && fullProtocol !== undefined) break
      await sleep(10)
    }
    expect(fullProtocol).toMatchObject({ writes: 1, loop: "none" })
    const lightBody = await invokeTeamTool(
      harness,
      "session_stats",
      { sessionID: "ses_proto_light" },
      "ses_proto_light",
    )
    expect(lightBody.protocol).toBeNull()
  })

  test("Team auto tasks and goal mirror write only for team/full roots, never for a light root", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" }, { liveEventStream: true })
    await executeUni(harness, "/uni team", "ses_team_auto")
    // Light root events come first so the later team ledger write proves they were processed.
    harness.pushEvent({ type: "session.execution.started", created: 2, data: { sessionID: "ses_light_auto" } })
    harness.pushEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_light_auto", goal: { objective: "Light goal", status: "active" } },
    })
    // Root execution.started alone creates no main task; a /goal mirror creates a hidden auto-main.
    harness.pushEvent({ type: "session.execution.started", created: 1, data: { sessionID: "ses_team_auto" } })
    harness.pushEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_team_auto", goal: { objective: "Team goal", status: "active" } },
    })
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (harness.storage.has(`${TEAM_LEDGER_KEY_PREFIX}ses_team_auto`)) break
      await sleep(10)
    }
    expect(harness.storage.has(`${TEAM_LEDGER_KEY_PREFIX}ses_team_auto`)).toBe(true)
    // Auto tasks (goal mirror; no started main) stay hidden from the board/total/counts.
    const hiddenBoard = (await callRpc(harness, "getTeam", { sessionID: "ses_team_auto" })) as Record<string, unknown>
    expect(hiddenBoard).toMatchObject({
      available: true,
      total: 0,
      tasks: [],
      counts: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
    })
    // Explicit tasks are visible and the hidden goal mirror did not consume task-1.
    const created = await invokeTeamTool(
      harness,
      "team_task_create",
      { subject: "Visible work", description: "d" },
      "ses_team_auto",
    )
    expect(created).toMatchObject({ ok: true, task: { id: "task-1" } })
    const visibleBoard = (await callRpc(harness, "getTeam", { sessionID: "ses_team_auto" })) as {
      readonly total?: number
      readonly tasks?: { readonly id?: string }[]
    }
    expect(visibleBoard.total).toBe(1)
    expect(visibleBoard.tasks?.map((task) => task.id)).toEqual(["task-1"])
    // Light root gets no Team tools/board and no teamChanged events while light.
    expect(harness.storage.has(`${TEAM_LEDGER_KEY_PREFIX}ses_light_auto`)).toBe(false)
    expect(await callRpc(harness, "getTeam", { sessionID: "ses_light_auto" })).toEqual(
      emptyTeamBoard() as unknown as Record<string, unknown>,
    )
    const lightEvents = harness.rpcEvents.filter(
      (event) => event.name === "teamChanged" && (event.data as { sessionID?: string })?.sessionID === "ses_light_auto",
    )
    expect(lightEvents).toHaveLength(0)
    // Switching the light root later must not resurrect hidden auto tasks/goal mirror writes.
    await executeUni(harness, "/uni team", "ses_light_auto")
    const hidden = (await callRpc(harness, "getTeam", { sessionID: "ses_light_auto" })) as Record<string, unknown>
    expect(hidden).toMatchObject({ available: true, total: 0, tasks: [] })
    expect(harness.storage.has(`${TEAM_LEDGER_KEY_PREFIX}ses_light_auto`)).toBe(false)
  })

  test("evidence gate follows each root's effective mode; explicit options.team.requireEvidence wins", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    await executeUni(harness, "/uni team", "ses_ev_team")
    await executeUni(harness, "/uni full", "ses_ev_full")
    const createdTeam = await invokeTeamTool(
      harness,
      "team_task_create",
      { subject: "Team task", description: "d" },
      "ses_ev_team",
    )
    expect(createdTeam).toMatchObject({ ok: true, task: { id: "task-1", evidenceRequired: false } })
    await invokeTeamTool(
      harness,
      "team_task_update",
      { task_id: "task-1", expected_revision: 1, action: "claim" },
      "ses_ev_team",
    )
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete" },
        "ses_ev_team",
      ),
    ).toMatchObject({ ok: true, task: { status: "completed" } })

    const createdFull = await invokeTeamTool(
      harness,
      "team_task_create",
      { subject: "Full task", description: "d" },
      "ses_ev_full",
    )
    expect(createdFull).toMatchObject({ ok: true, task: { id: "task-1", evidenceRequired: true } })
    await invokeTeamTool(
      harness,
      "team_task_update",
      { task_id: "task-1", expected_revision: 1, action: "claim" },
      "ses_ev_full",
    )
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete" },
        "ses_ev_full",
      ),
    ).toMatchObject({ ok: false, code: "TEAM_EVIDENCE_REQUIRED" })
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete", evidence: ["test:unit"] },
        "ses_ev_full",
      ),
    ).toMatchObject({ ok: true, task: { status: "completed" } })

    // Switching the team session to full changes the evidence default dynamically.
    await executeUni(harness, "/uni full", "ses_ev_team")
    expect(
      await invokeTeamTool(harness, "team_task_create", { subject: "Now full", description: "d" }, "ses_ev_team"),
    ).toMatchObject({ ok: true, task: { evidenceRequired: true } })

    const strict = await runSetup({ mode: "team", team: { requireEvidence: true } })
    expect(
      await invokeTeamTool(strict, "team_task_create", { subject: "Explicit", description: "d" }, "ses_explicit"),
    ).toMatchObject({ ok: true, task: { evidenceRequired: true } })
  })

  test("teamProtocolNote covers the coordination cycle in ru/en without dynamic ids; light has none", () => {
    expect(teamProtocolNote("ru", "light")).toBeUndefined()
    expect(teamProtocolNote("en", "light")).toBeUndefined()
    const tokens = [
      "team_task_create",
      "task_id",
      "subagent",
      "claim",
      "complete",
      "send_message",
      "list_agents",
      "team_task_list",
      "team_task_get",
      "team_task_update",
    ]
    const evidence = ["report:<schema>/v1", "test:<name>", "diff:<ref>", "snapshot:<sha256>"]
    for (const locale of ["ru", "en"] as const) {
      for (const mode of ["team", "full"] as const) {
        const note = teamProtocolNote(locale, mode)
        expect(note).toBeDefined()
        for (const token of tokens) expect(note).toContain(token)
        for (const ref of evidence) expect(note).toContain(ref)
        expect(note).toContain("TEAM_DISABLED")
        expect(note).toContain("team_mode")
        expect(note).not.toContain("wait_agent")
        expect(note).toContain("Push-only")
        expect(note).toMatch(locale === "ru" ? /без ack/ : /acknowledgement/)
        // R8: complete is owner-only and the lead cannot complete a member-claimed task (enforced).
        expect(note).toMatch(
          locale === "ru"
            ? /API: мутации владельцу или лиду; complete только владельцу — лид никогда не завершает задачу участника/
            : /API: mutations owner or lead; complete owner only — the lead never completes a member-claimed task/,
        )
        expect(note).toMatch(locale === "ru" ? /ОДИН send_message/ : /ONE send_message/)
        expect(note).toMatch(locale === "ru" ? /без ack\/статусов\/«цикл закрыт»/ : /no ack\/status\/cycle-closed/)
        expect(note).toMatch(
          locale === "ru"
            ? /в ответе пользователю — только результат, без служебки/
            : /user reply only the result, never Team internals/,
        )
        expect(note).toContain("request_id")
        expect(note).toContain("TEAM_FENCED")
        expect(note).toContain("TEAM_TASK_STALE_REVISION")
        expect(note).toContain("deduplicated:true")
        expect(note).toMatch(locale === "ru" ? /тот же request_id и текст/ : /the SAME request_id and text/)
        expect(note).toContain(
          locale === "ru"
            ? "delivered:false/state failed повторяй тот же request_id и текст (failed доставляется повторно; таймаут помечает maybeDelivered, не пересылается; deduplicated:true; accepted/read без повтора"
            : "delivered:false/state failed retry the SAME request_id and text (failed re-delivers; timeout marks maybeDelivered, never resent; deduplicated:true; accepted/read no resend",
        )
        expect(note).toMatch(
          locale === "ru"
            ? /не с новым request_id|никогда не пересылай отчёт с новым request_id/
            : /never new request_id|never resend the report with a new request_id/,
        )
        expect(note).toMatch(
          locale === "ru"
            ? /TEAM_TASK_STALE_REVISION:? перечитай team_task_get; если completed — не повторяй complete/
            : /TEAM_TASK_STALE_REVISION:? re-read team_task_get; if completed, don't repeat complete/,
        )
        expect(note).toContain("send_message")
        expect(note).not.toMatch(/ses_[A-Za-z0-9]|task-\d|msg-\d|auto-/)
        const words = (note ?? "").split(/\s+/).filter(Boolean).length
        expect(words).toBeGreaterThanOrEqual(70)
        // M2: keep headroom >= 5 below the 140-word ceiling.
        expect(words).toBeLessThanOrEqual(135)
      }
    }
    expect(teamProtocolNote("de", "team")).toBe(teamProtocolNote("en", "team"))
  })

  test("session.context appends the Team protocol note as the last system part for root and child team/full sessions, never in light", async () => {
    const shared = new Map<string, unknown>()
    shared.set(SESSION_INDEX_KEY, { version: 2, children: { ses_child_note: "ses_root_note" }, evicted: 0 })
    const harness = createHarness({ mode: "light", locale: "ru" }, {}, uniqueHarnessDirectory(), shared)
    await trackSetup(harness.ctx)
    await executeUni(harness, "/uni full", "ses_root_note")
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const run = async (sessionID: string) => {
      const payload = {
        sessionID,
        system: [] as unknown[],
        messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }] as unknown[],
        tools: makeTools(),
      }
      for (const hook of harness.sessionHooks.get("context") ?? []) {
        await (hook as (input: unknown) => Promise<void> | void)(payload)
      }
      return payload
    }
    const expectedNote = teamProtocolNote("ru", "full")
    expect(expectedNote).toBeDefined()
    const noteText = expectedNote ?? ""
    const light = await run("ses_light_note")
    expect(light.system).toEqual([])
    expect(light.messages).toHaveLength(1)
    expect(JSON.stringify(light.messages)).not.toContain("Протокол Team")
    expect(Object.keys(light.tools).sort()).toEqual([...CORE_TOOL_IDS].sort())
    for (const sessionID of ["ses_root_note", "ses_child_note"]) {
      const payload = await run(sessionID)
      expect(payload.system).toEqual([{ type: "text", text: noteText }])
      expect(payload.messages).toHaveLength(1)
      expect(JSON.stringify(payload.messages)).not.toContain("Протокол Team")
      expect(Object.keys(payload.tools).sort()).toEqual(Object.keys(makeTools()).sort())
      // Dynamic runtime notes still merge into one marked transient tail while
      // the Team note stays in the cached system prefix.
      appendContextNotes(payload, ["budget note"])
      appendContextNotes(payload, ["guard note"])
      expect(payload.system).toEqual([{ type: "text", text: noteText }])
      const tail = payload.messages.at(-1) as {
        readonly role?: string
        readonly metadata?: Record<string, unknown>
        readonly content?: { readonly type?: string; readonly text?: string }[]
      }
      expect(payload.messages).toHaveLength(2)
      expect(tail.role).toBe("system")
      expect(tail.metadata?.[CONTEXT_NOTE_METADATA_KEY]).toBe(CONTEXT_NOTE_METADATA_VALUE)
      expect((tail.content ?? []).map((part) => part.text)).toEqual(["budget note", "guard note"])
    }
  })

  test("session.context skips the Team note when Team is disabled for the root (root and child) and resumes after re-enable", async () => {
    const shared = new Map<string, unknown>()
    shared.set(SESSION_INDEX_KEY, { version: 2, children: { ses_child_off: "ses_root_off" }, evicted: 0 })
    const harness = createHarness({ mode: "light", locale: "en" }, {}, uniqueHarnessDirectory(), shared)
    await trackSetup(harness.ctx)
    await executeUni(harness, "/uni full", "ses_root_off")
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const run = async (sessionID: string) => {
      const payload = {
        sessionID,
        system: [] as unknown[],
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] as unknown[],
        tools: makeTools(),
      }
      for (const hook of harness.sessionHooks.get("context") ?? []) {
        await (hook as (input: unknown) => Promise<void> | void)(payload)
      }
      return payload
    }
    const noteText = teamProtocolNote("en", "full") ?? ""
    expect((await run("ses_root_off")).system).toEqual([{ type: "text", text: noteText }])
    expect(await invokeTeamTool(harness, "team_mode", { enabled: false }, "ses_root_off")).toMatchObject({
      ok: true,
      enabled: false,
    })
    for (const sessionID of ["ses_root_off", "ses_child_off"]) {
      const disabled = await run(sessionID)
      expect(disabled.system).toEqual([])
      expect(JSON.stringify(disabled.messages)).not.toContain("Team protocol")
      expect(Object.keys(disabled.tools).sort()).toEqual(Object.keys(makeTools()).sort())
    }
    expect(await invokeTeamTool(harness, "team_mode", { enabled: true }, "ses_root_off")).toMatchObject({
      ok: true,
      enabled: true,
    })
    expect((await run("ses_root_off")).system).toEqual([{ type: "text", text: noteText }])
    expect((await run("ses_child_off")).system).toEqual([{ type: "text", text: noteText }])
  })

  test("session.context scopes the Team note to orchestrator roots; unknown/failing root agent fails open", async () => {
    const shared = new Map<string, unknown>()
    shared.set(SESSION_INDEX_KEY, {
      version: 2,
      children: {
        ses_child_build: "ses_root_build",
        ses_child_plan: "ses_root_plan",
        ses_child_orch: "ses_root_orch",
        ses_child_unknown: "ses_root_unknown",
      },
      evicted: 0,
    })
    const infos: Record<string, unknown> = {
      ses_root_build: { agent: "build" },
      ses_root_plan: { agent: "plan" },
      ses_root_orch: { agent: "orchestrator" },
      ses_child_orch: { agent: "general", parentID: "ses_root_orch" },
      ses_root_unknown: {},
      ses_child_unknown: {},
    }
    const harness = createHarness(
      { mode: "full", locale: "en" },
      {},
      uniqueHarnessDirectory(),
      shared,
      async ({ sessionID }) => {
        if (sessionID === "ses_root_fail") throw new Error("session.get offline")
        return infos[sessionID] ?? { location: { directory: "unknown" } }
      },
    )
    await trackSetup(harness.ctx)
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const run = async (sessionID: string) => {
      const payload = {
        sessionID,
        system: [] as unknown[],
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] as unknown[],
        tools: makeTools(),
      }
      for (const hook of harness.sessionHooks.get("context") ?? []) {
        await (hook as (input: unknown) => Promise<void> | void)(payload)
      }
      return payload
    }
    const noteText = teamProtocolNote("en", "full") ?? ""
    for (const sessionID of ["ses_root_build", "ses_child_build", "ses_root_plan", "ses_child_plan"]) {
      const skipped = await run(sessionID)
      expect(skipped.system).toEqual([])
      expect(JSON.stringify(skipped.messages)).not.toContain("Team protocol")
      expect(Object.keys(skipped.tools).sort()).toEqual(Object.keys(makeTools()).sort())
    }
    for (const sessionID of [
      "ses_root_orch",
      "ses_child_orch",
      "ses_root_unknown",
      "ses_child_unknown",
      "ses_root_fail",
    ]) {
      const payload = await run(sessionID)
      expect(payload.system).toEqual([{ type: "text", text: noteText }])
      expect(JSON.stringify(payload.messages)).not.toContain("Team protocol")
    }
  })

  test("F2/F3: Team note scope walks unindexed parents, fails open on malformed parentID and legacy agent ids", async () => {
    const shared = new Map<string, unknown>()
    shared.set(SESSION_INDEX_KEY, { version: 2, children: {}, evicted: 0 })
    const chain = Array.from({ length: 20 }, (_, index) => `ses_deep_${index}`)
    const infos: Record<string, unknown> = {
      // Child without an index entry: session.get(parentID) walk reaches an orchestrator root -> note.
      ses_walk_orch_child: { agent: "general", parentID: "ses_walk_orch_parent" },
      ses_walk_orch_parent: { agent: "general", parentID: "ses_walk_orch_root" },
      ses_walk_orch_root: { agent: "orchestrator" },
      // Same walk reaching a build root -> skip.
      ses_walk_build_child: { agent: "general", parentID: "ses_walk_build_root" },
      ses_walk_build_root: { agent: "build" },
      // parentID cycle -> fail-open note (even though one node is build).
      ses_walk_cycle_a: { agent: "general", parentID: "ses_walk_cycle_b" },
      ses_walk_cycle_b: { agent: "build", parentID: "ses_walk_cycle_a" },
      // Malformed non-string parentID -> fail-open note.
      ses_bad_parent: { agent: "general", parentID: 42 },
      // null/empty parentID keep "no parent": the own agent decides.
      ses_null_parent_build: { agent: "build", parentID: null },
      ses_empty_parent_orch: { agent: "orchestrator", parentID: "" },
      // normalizeAgent legacy ids.
      ses_legacy_orch_audit: { agent: "audit-orchestrator" },
      ses_legacy_orch_d: { agent: "orchestrator-d" },
      ses_legacy_invariant: { agent: "audit-invariant" },
    }
    chain.forEach((id, index) => {
      infos[id] = index === chain.length - 1 ? { agent: "build" } : { agent: "general", parentID: chain[index + 1] }
    })
    const harness = createHarness(
      { mode: "full", locale: "en" },
      {},
      uniqueHarnessDirectory(),
      shared,
      async ({ sessionID }) => infos[sessionID] ?? { location: { directory: "unknown" } },
    )
    await trackSetup(harness.ctx)
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const run = async (sessionID: string) => {
      const payload = {
        sessionID,
        system: [] as unknown[],
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] as unknown[],
        tools: makeTools(),
      }
      for (const hook of harness.sessionHooks.get("context") ?? []) {
        await (hook as (input: unknown) => Promise<void> | void)(payload)
      }
      return payload
    }
    const noteText = teamProtocolNote("en", "full") ?? ""
    const delivered = [
      "ses_walk_orch_child",
      "ses_walk_cycle_a",
      "ses_bad_parent",
      "ses_empty_parent_orch",
      "ses_legacy_orch_audit",
      "ses_legacy_orch_d",
      chain[0]!, // chain longer than NOTE_ROOT_WALK_LIMIT (16) -> fail-open even though the far root is build
    ]
    for (const sessionID of delivered) {
      const payload = await run(sessionID)
      expect(payload.system, sessionID).toEqual([{ type: "text", text: noteText }])
      expect(JSON.stringify(payload.messages), sessionID).not.toContain("Team protocol")
    }
    for (const sessionID of ["ses_walk_build_child", "ses_null_parent_build", "ses_legacy_invariant"]) {
      const payload = await run(sessionID)
      expect(payload.system, sessionID).toEqual([])
      expect(JSON.stringify(payload.messages), sessionID).not.toContain("Team protocol")
    }
  })

  test("F1: hung session.get runs the Team note scope checks in parallel within one bounded wait", async () => {
    const shared = new Map<string, unknown>()
    shared.set(SESSION_INDEX_KEY, { version: 2, children: {}, evicted: 0 })
    let hang = false
    const callTimes: number[] = []
    const harness = createHarness(
      { mode: "full", locale: "en" },
      {},
      uniqueHarnessDirectory(),
      shared,
      async ({ sessionID }) => {
        if (hang) {
          callTimes.push(Date.now())
          return await new Promise<never>(() => {})
        }
        return { agent: "orchestrator", sessionID }
      },
    )
    await trackSetup(harness.ctx)
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const run = async (sessionID: string) => {
      const payload = {
        sessionID,
        system: [] as unknown[],
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] as unknown[],
        tools: makeTools(),
      }
      for (const hook of harness.sessionHooks.get("context") ?? []) {
        await (hook as (input: unknown) => Promise<void> | void)(payload)
      }
      return payload
    }
    const noteText = teamProtocolNote("en", "full") ?? ""
    // Warm the session-mode cache while session.get is healthy so only the note scope checks wait.
    expect((await run("ses_hang_note")).system).toEqual([{ type: "text", text: noteText }])
    hang = true
    callTimes.length = 0
    const started = Date.now()
    const payload = await run("ses_hang_note")
    const elapsed = Date.now() - started
    expect(payload.system).toEqual([{ type: "text", text: noteText }])
    // Both scope checks started waiting on session.get together (not ~1s apart).
    expect(callTimes.length).toBeGreaterThanOrEqual(2)
    expect(callTimes[1]! - callTimes[0]!).toBeLessThan(500)
    expect(elapsed).toBeLessThan(2200)
  })

  test("F1: the Team note root walk has one overall deadline and fails open on a slow chain", async () => {
    const shared = new Map<string, unknown>()
    shared.set(SESSION_INDEX_KEY, { version: 2, children: {}, evicted: 0 })
    const chain = Array.from({ length: 20 }, (_, index) => `ses_slow_walk_${index}`)
    const infos: Record<string, unknown> = {}
    chain.forEach((id, index) => {
      infos[id] = index === chain.length - 1 ? { agent: "build" } : { agent: "general", parentID: chain[index + 1] }
    })
    let slow = false
    const harness = createHarness(
      { mode: "full", locale: "en" },
      {},
      uniqueHarnessDirectory(),
      shared,
      async ({ sessionID }) => {
        if (slow) await sleep(150)
        return infos[sessionID] ?? { location: { directory: "unknown" } }
      },
    )
    await trackSetup(harness.ctx)
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const run = async (sessionID: string) => {
      const payload = {
        sessionID,
        system: [] as unknown[],
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] as unknown[],
        tools: makeTools(),
      }
      for (const hook of harness.sessionHooks.get("context") ?? []) {
        await (hook as (input: unknown) => Promise<void> | void)(payload)
      }
      return payload
    }
    const noteText = teamProtocolNote("en", "full") ?? ""
    // Warm the session-mode cache while session.get is fast so the timing
    // measures only the Team note scope walk.
    expect((await run(chain[0]!)).system).toEqual([{ type: "text", text: noteText }])
    slow = true
    const started = Date.now()
    const payload = await run(chain[0]!)
    const elapsed = Date.now() - started
    expect(payload.system).toEqual([{ type: "text", text: noteText }])
    // Without the single overall deadline the 16-step walk alone would take
    // 16×150ms = 2.4s (plus the sequential Team check); with it the scope check
    // stops at the ~1s budget and fails open while the far root is `build`.
    expect(elapsed).toBeLessThan(2200)
  })

  test("F3: Team note fails open without session.get, on isEnabledFor rejection and on a hung ledger read", async () => {
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const run = async (harness: ReturnType<typeof createHarness>, sessionID: string) => {
      const payload = {
        sessionID,
        system: [] as unknown[],
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] as unknown[],
        tools: makeTools(),
      }
      for (const hook of harness.sessionHooks.get("context") ?? []) {
        await (hook as (input: unknown) => Promise<void> | void)(payload)
      }
      return payload
    }
    const noteText = teamProtocolNote("en", "full") ?? ""

    // No ctx.session.get API at all -> fail-open note.
    const noGet = createHarness({ mode: "full", locale: "en" })
    delete (noGet.ctx as unknown as { session: { get?: unknown } }).session.get
    await trackSetup(noGet.ctx)
    expect((await run(noGet, "ses_no_session_get")).system).toEqual([{ type: "text", text: noteText }])

    // TeamService.isEnabledFor rejects (ledger read throws) -> fail-open note.
    const rejecting = createHarness({ mode: "full", locale: "en" })
    await trackSetup(rejecting.ctx)
    const rejectingStorage = (rejecting.ctx as unknown as { storage: { get: (key: string) => Promise<unknown> } })
      .storage
    const rejectingGet = rejectingStorage.get.bind(rejectingStorage)
    rejectingStorage.get = async (key: string) => {
      if (key.startsWith(TEAM_LEDGER_KEY_PREFIX)) throw new Error("ledger offline")
      return await rejectingGet(key)
    }
    expect((await run(rejecting, "ses_ledger_reject")).system).toEqual([{ type: "text", text: noteText }])

    // A hung ledger read is bounded ~1s and still delivers the note.
    const hanging = createHarness({ mode: "full", locale: "en" })
    await trackSetup(hanging.ctx)
    const hangingStorage = (hanging.ctx as unknown as { storage: { get: (key: string) => Promise<unknown> } }).storage
    const hangingGet = hangingStorage.get.bind(hangingStorage)
    hangingStorage.get = async (key: string) => {
      if (key.startsWith(TEAM_LEDGER_KEY_PREFIX)) return await new Promise<never>(() => {})
      return await hangingGet(key)
    }
    const started = Date.now()
    const hung = await run(hanging, "ses_ledger_hang")
    const elapsed = Date.now() - started
    expect(hung.system).toEqual([{ type: "text", text: noteText }])
    expect(elapsed).toBeLessThan(2500)
  })

  test("session.context falls back to a transient tail note when system is absent/non-array/frozen and stays fail-open", async () => {
    const harness = await runSetup({ mode: "full", locale: "en" })
    const hooks = harness.sessionHooks.get("context") ?? []
    const runHooks = async (payload: unknown) => {
      for (const hook of hooks) await (hook as (input: unknown) => Promise<void> | void)(payload)
    }
    const noteText = teamProtocolNote("en", "full") ?? ""
    const tailOf = (messages: unknown[]) =>
      messages.at(-1) as {
        readonly role?: string
        readonly metadata?: Record<string, unknown>
        readonly content?: { readonly type?: string; readonly text?: string }[]
      }
    for (const [sessionID, system] of [
      ["ses_legacy_host", undefined],
      ["ses_legacy_odd", "raw system"],
      ["ses_frozen_system", Object.freeze([])],
    ] as const) {
      const messages: unknown[] = [{ role: "user", content: [{ type: "text", text: "hi" }] }]
      await runHooks({ sessionID, ...(system === undefined ? {} : { system }), messages, tools: {} })
      const tail = tailOf(messages)
      expect(messages).toHaveLength(2)
      expect(tail.role).toBe("system")
      expect(tail.metadata?.[CONTEXT_NOTE_METADATA_KEY]).toBe(CONTEXT_NOTE_METADATA_VALUE)
      expect((tail.content ?? []).map((part) => part.text)).toEqual([noteText])
    }
    const frozen = { sessionID: "ses_frozen_both", system: Object.freeze([]), messages: Object.freeze([]), tools: {} }
    await expect(runHooks(frozen)).resolves.toBeUndefined()
  })

  test("F5: child of a team/full root sees Team tools and gets the evidence gate; child of a light root is hidden and refused", async () => {
    const shared = new Map<string, unknown>()
    shared.set(SESSION_INDEX_KEY, {
      version: 2,
      children: { ses_kid_full: "ses_root_full", ses_kid_team: "ses_root_team", ses_kid_light: "ses_root_light" },
      evicted: 0,
    })
    const harness = createHarness({ mode: "light", locale: "en" }, {}, uniqueHarnessDirectory(), shared)
    await trackSetup(harness.ctx)
    await executeUni(harness, "/uni full", "ses_root_full")
    await executeUni(harness, "/uni team", "ses_root_team")
    const makeTools = () =>
      Object.fromEntries(
        [...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].map((id) => [id, { description: "d", input: { type: "object" } }]),
      )
    const run = async (sessionID: string) => {
      const payload = { sessionID, system: [] as unknown[], messages: [] as unknown[], tools: makeTools() }
      for (const hook of harness.sessionHooks.get("context") ?? []) {
        await (hook as (input: unknown) => Promise<void> | void)(payload)
      }
      return payload
    }
    const kidFull = await run("ses_kid_full")
    expect(Object.keys(kidFull.tools).sort()).toEqual(Object.keys(makeTools()).sort())
    expect(JSON.stringify(kidFull.system)).toContain("Team protocol (team/full)")
    expect(JSON.stringify(kidFull.messages)).not.toContain("Team protocol")
    const kidTeam = await run("ses_kid_team")
    expect(Object.keys(kidTeam.tools).sort()).toEqual(Object.keys(makeTools()).sort())
    const kidLight = await run("ses_kid_light")
    expect(Object.keys(kidLight.tools).sort()).toEqual([...CORE_TOOL_IDS].sort())
    expect(JSON.stringify(kidLight.system)).not.toContain("Team protocol")
    expect(JSON.stringify(kidLight.messages)).not.toContain("Team protocol")

    // Child member in full: claim by the child; complete without evidence is refused, with evidence passes.
    const created = await invokeTeamTool(
      harness,
      "team_task_create",
      { subject: "Child work", description: "d" },
      "ses_kid_full",
    )
    expect(created).toMatchObject({ ok: true, task: { id: "task-1", evidenceRequired: true } })
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 1, action: "claim" },
        "ses_kid_full",
      ),
    ).toMatchObject({ ok: true, task: { status: "in_progress", ownerId: "ses_kid_full" } })
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete" },
        "ses_kid_full",
      ),
    ).toMatchObject({ ok: false, code: "TEAM_EVIDENCE_REQUIRED" })
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete", evidence: ["test:child"] },
        "ses_kid_full",
      ),
    ).toMatchObject({ ok: true, task: { status: "completed", evidence: ["test:child"] } })

    // Child member in team: claim/complete without evidence passes.
    const createdTeam = await invokeTeamTool(
      harness,
      "team_task_create",
      { subject: "Team child work", description: "d" },
      "ses_kid_team",
    )
    expect(createdTeam).toMatchObject({ ok: true, task: { id: "task-1", evidenceRequired: false } })
    await invokeTeamTool(
      harness,
      "team_task_update",
      { task_id: "task-1", expected_revision: 1, action: "claim" },
      "ses_kid_team",
    )
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete" },
        "ses_kid_team",
      ),
    ).toMatchObject({ ok: true, task: { status: "completed", evidence: [] } })

    // Child of a light root: Team tools are refused at execute (TEAM_MODE_UNAVAILABLE).
    expect(await invokeTeamTool(harness, "team_task_list", {}, "ses_kid_light")).toMatchObject({
      ok: false,
      code: "TEAM_MODE_UNAVAILABLE",
    })
  })

  test("E5: a light code-mode tools record without orch_uni names is untouched; execute still refuses Team tools", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" })
    const hooks = harness.sessionHooks.get("context") ?? []
    const payload = {
      sessionID: "ses_light_codemode",
      system: [] as unknown[],
      messages: [] as unknown[],
      tools: {
        read: { description: "d", input: { type: "object" } },
        bash: { description: "d", input: { type: "object" } },
      },
    }
    for (const hook of hooks) await (hook as (input: unknown) => Promise<void> | void)(payload)
    expect(Object.keys(payload.tools).sort()).toEqual(["bash", "read"])
    expect(await invokeTeamTool(harness, "team_task_list", {}, "ses_light_codemode")).toMatchObject({
      ok: false,
      code: "TEAM_MODE_UNAVAILABLE",
    })
  })

  test("F3: guards keep the last-known full mode while the mode storage read fails", async () => {
    const harness = await runSetup({ mode: "light", locale: "en" }, { liveEventStream: true })
    await executeUni(harness, "/uni full", "ses_guard_f3")
    const storageApi = (harness.ctx as unknown as { storage: { get: (key: string) => Promise<unknown> } }).storage
    const originalGet = storageApi.get
    let modeReads = 0
    storageApi.get = async (key: string) => {
      if (key.startsWith("orchestrator.uni/plugin-mode/v2/session/")) {
        modeReads += 1
        throw new Error("storage offline")
      }
      return await originalGet(key)
    }
    const evaluate = harness.permissionHooks.get("evaluate")?.at(-1) as
      | ((event: {
          sessionID?: string
          agent?: string
          action: string
          resources: string[]
          effect: string
          message?: string
        }) => Promise<void>)
      | undefined
    expect(evaluate).toBeDefined()
    const decide = async () => {
      const event: {
        sessionID: string
        agent: string
        action: string
        resources: string[]
        effect: string
        message?: string
      } = {
        sessionID: "ses_guard_f3",
        agent: "orchestrator",
        action: "edit",
        resources: ["src/index.ts"],
        effect: "allow",
      }
      await evaluate?.(event)
      return event
    }
    expect((await decide()).effect).toBe("deny")
    // Invalidate the read caches: the next resolution has to read the failing storage.
    harness.pushEvent({ type: "session.created", data: { sessionID: "ses_other_child", parentID: "ses_other_root" } })
    for (let attempt = 0; attempt < 100 && modeReads === 0; attempt += 1) await sleep(10)
    expect(modeReads).toBeGreaterThan(0)
    const decision = await decide()
    expect(decision.effect).toBe("deny")
    expect(decision.message).toBe(WRITE_GUARD_MESSAGE)
  })

  test("F6: explicit options.team.requireEvidence=false in full keeps the task-level gate; switching team->full gates existing tasks", async () => {
    const explicitOff = await runSetup({ mode: "full", locale: "en", team: { requireEvidence: false } })
    const free = await invokeTeamTool(
      explicitOff,
      "team_task_create",
      { subject: "free", description: "d" },
      "ses_f6_off",
    )
    expect(free).toMatchObject({ ok: true, task: { id: "task-1", evidenceRequired: false } })
    await invokeTeamTool(
      explicitOff,
      "team_task_update",
      { task_id: "task-1", expected_revision: 1, action: "claim" },
      "ses_f6_off",
    )
    expect(
      await invokeTeamTool(
        explicitOff,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete" },
        "ses_f6_off",
      ),
    ).toMatchObject({ ok: true, task: { status: "completed" } })
    const required = await invokeTeamTool(
      explicitOff,
      "team_task_create",
      { subject: "required", description: "d", evidence_required: true },
      "ses_f6_off",
    )
    expect(required).toMatchObject({ ok: true, task: { id: "task-2", evidenceRequired: true } })
    await invokeTeamTool(
      explicitOff,
      "team_task_update",
      { task_id: "task-2", expected_revision: 1, action: "claim" },
      "ses_f6_off",
    )
    expect(
      await invokeTeamTool(
        explicitOff,
        "team_task_update",
        { task_id: "task-2", expected_revision: 2, action: "complete" },
        "ses_f6_off",
      ),
    ).toMatchObject({ ok: false, code: "TEAM_EVIDENCE_REQUIRED" })

    const harness = await runSetup({ mode: "light", locale: "en" })
    await executeUni(harness, "/uni team", "ses_f6_switch")
    const created = await invokeTeamTool(
      harness,
      "team_task_create",
      { subject: "team created", description: "d" },
      "ses_f6_switch",
    )
    expect(created).toMatchObject({ ok: true, task: { id: "task-1", evidenceRequired: false } })
    await invokeTeamTool(
      harness,
      "team_task_update",
      { task_id: "task-1", expected_revision: 1, action: "claim" },
      "ses_f6_switch",
    )
    await executeUni(harness, "/uni full", "ses_f6_switch")
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete" },
        "ses_f6_switch",
      ),
    ).toMatchObject({ ok: false, code: "TEAM_EVIDENCE_REQUIRED" })
    expect(
      await invokeTeamTool(
        harness,
        "team_task_update",
        { task_id: "task-1", expected_revision: 2, action: "complete", evidence: ["test:switched"] },
        "ses_f6_switch",
      ),
    ).toMatchObject({ ok: true, task: { status: "completed" } })
  })

  test("F9: natural smoke trace detector requires child claim/complete/send_message and rejects lead completion", () => {
    const lead = "ses_trace_lead"
    const child = "ses_trace_child"
    const invoke = (sessionID: string, code: string) =>
      parseToolInvocations(sessionID, { name: "execute", state: { input: { code } } })
    const direct = parseToolInvocations(child, {
      name: "orch_uni.send_message",
      state: { input: { to: "lead", text: "done" } },
    })
    expect(direct).toEqual([
      { sessionID: child, tool: "send_message", raw: JSON.stringify({ to: "lead", text: "done" }) },
    ])
    const positive = [
      ...invoke(lead, 'return await tools.orch_uni.team_task_create({subject:"s",description:"d"})'),
      ...invoke(lead, "return await tools.orch_uni.list_agents({})"),
      ...invoke(lead, "return await tools.orch_uni.team_stats({})"),
      ...invoke(child, 'return await tools.orch_uni.team_task_get({task_id: "task-1"})'),
      ...invoke(
        child,
        'return await tools.orch_uni.team_task_update({task_id: "task-1", expected_revision: 1, action: "claim"})',
      ),
      ...invoke(
        child,
        'return await tools.orch_uni.team_task_update({task_id: "task-1", expected_revision: 2, action: "complete", evidence: ["test:x"]})',
      ),
      ...direct,
    ]
    expect(checkToolTrace(positive, lead, child, "task-1")).toEqual([])

    // False-green shape: the lead completes the task and the child only sends a message.
    const falseGreen = [
      ...invoke(
        lead,
        'return await tools.orch_uni.team_task_update({task_id: "task-1", expected_revision: 2, action: "complete"})',
      ),
      ...direct,
    ]
    const falseGreenProblems = checkToolTrace(falseGreen, lead, child, "task-1")
    expect(
      falseGreenProblems.some((line) => line.includes('child session did not call team_task_update action:"claim"')),
    ).toBe(true)
    expect(
      falseGreenProblems.some((line) => line.includes('child session did not call team_task_update action:"complete"')),
    ).toBe(true)
    expect(
      falseGreenProblems.some((line) => line.includes('lead session called team_task_update action:"complete"')),
    ).toBe(true)

    // Child claimed but never completed.
    const noComplete = [
      ...invoke(
        child,
        'return await tools.orch_uni.team_task_update({task_id: "task-1", expected_revision: 1, action: "claim"})',
      ),
      ...direct,
    ]
    const noCompleteProblems = checkToolTrace(noComplete, lead, child, "task-1")
    expect(noCompleteProblems).toHaveLength(1)
    expect(noCompleteProblems[0]).toContain('action:"complete"')
  })

  test("F11/E6: natural smoke trace handles JSON keys, bracket calls, exact task ids and variable task_id", () => {
    const lead = "ses_f11_lead"
    const child = "ses_f11_child"
    const invoke = (sessionID: string, code: string) =>
      parseToolInvocations(sessionID, { name: "execute", state: { input: { code } } })
    const send = parseToolInvocations(child, {
      name: "send_message",
      state: { input: { to: "lead", text: "done" } },
    })
    // Quoted JSON keys.
    const quotedClaim = invoke(
      child,
      'return await tools.orch_uni.team_task_update({"task_id":"task-1","action":"claim"})',
    )
    expect(quotedClaim).toMatchObject([{ tool: "team_task_update", action: "claim", taskId: "task-1" }])
    // Bracket notation (both dot+bracket and tools["orch_uni"][...]).
    const bracketComplete = invoke(
      child,
      'return await tools.orch_uni["team_task_update"]({"task_id":"task-1","action":"complete"})',
    )
    expect(bracketComplete).toMatchObject([{ tool: "team_task_update", action: "complete", taskId: "task-1" }])
    const bracketCreate = invoke(lead, 'return await tools["orch_uni"]["team_task_create"]({"subject":"s"})')
    expect(bracketCreate).toMatchObject([{ tool: "team_task_create" }])
    expect(checkToolTrace([...quotedClaim, ...bracketComplete, ...send], lead, child, "task-1", 1)).toEqual([])

    // task-10 is never counted as task-1.
    const complete10 = invoke(
      child,
      'return await tools.orch_uni.team_task_update({"task_id":"task-10","action":"complete"})',
    )
    expect(complete10).toMatchObject([{ taskId: "task-10", action: "complete" }])
    const problems10 = checkToolTrace([...quotedClaim, ...complete10, ...send], lead, child, "task-1", 1)
    expect(problems10.some((line) => line.includes('action:"complete"'))).toBe(true)
    const leadComplete10 = invoke(
      lead,
      'return await tools.orch_uni.team_task_update({"task_id":"task-10","action":"complete"})',
    )
    expect(
      checkToolTrace([...quotedClaim, ...bracketComplete, ...send, ...leadComplete10], lead, child, "task-1", 2),
    ).toEqual([])

    // Variable task_id: matched only when the ledger has exactly one explicit task; otherwise fail-closed.
    const variableClaim = invoke(child, 'return await tools.orch_uni.team_task_update({task_id: id, action: "claim"})')
    expect(variableClaim[0]?.taskId).toBeUndefined()
    expect(checkToolTrace([...variableClaim, ...bracketComplete, ...send], lead, child, "task-1", 1)).toEqual([])
    const multi = checkToolTrace([...variableClaim, ...bracketComplete, ...send], lead, child, "task-1", 2)
    expect(multi.some((line) => line.includes("task_id variable") && line.includes("2 explicit tasks"))).toBe(true)
    const variableComplete = invoke(
      child,
      'return await tools.orch_uni.team_task_update({task_id: id, action: "complete"})',
    )
    const multiComplete = checkToolTrace([...quotedClaim, ...variableComplete, ...send], lead, child, "task-1", 2)
    expect(
      multiComplete.some(
        (line) => line.includes("task_id variable") && line.includes("cannot confirm it targets task-1"),
      ),
    ).toBe(true)
    // Lead completion via a variable task_id is still treated as a violation with one explicit task.
    const leadVariableComplete = invoke(
      lead,
      'return await tools.orch_uni.team_task_update({task_id: id, action: "complete"})',
    )
    expect(
      checkToolTrace(
        [...quotedClaim, ...bracketComplete, ...send, ...leadVariableComplete],
        lead,
        child,
        "task-1",
        1,
      ).some((line) => line.includes('lead session called team_task_update action:"complete"')),
    ).toBe(true)
  })

  test("F14: 2+ explicit variable task_id is fail-closed even with a task-1 token in raw; single explicit raw token matches", () => {
    const lead = "ses_f14_lead"
    const child = "ses_f14_child"
    const invoke = (sessionID: string, code: string) =>
      parseToolInvocations(sessionID, { name: "execute", state: { input: { code } } })
    const send = parseToolInvocations(child, {
      name: "send_message",
      state: { input: { to: "lead", text: "done" } },
    })
    const bracketComplete = invoke(
      child,
      'return await tools.orch_uni["team_task_update"]({"task_id":"task-1","action":"complete"})',
    )
    // A token in evidence/text must not attribute a variable task_id when 2+ explicit tasks exist.
    const variableClaimWithToken = invoke(
      child,
      'return await tools.orch_uni.team_task_update({ task_id: id, action: "claim", evidence: ["task-1"] })',
    )
    const variableCompleteWithToken = invoke(
      child,
      'return await tools.orch_uni.team_task_update({ task_id: id, action: "complete", evidence: ["task-1"] })',
    )
    expect(variableClaimWithToken[0]?.taskId).toBeUndefined()
    const problems = checkToolTrace(
      [...variableClaimWithToken, ...variableCompleteWithToken, ...send],
      lead,
      child,
      "task-1",
      2,
    )
    expect(problems.length).toBeGreaterThan(0)
    expect(problems.some((line) => line.includes("task_id variable") && line.includes("2 explicit tasks"))).toBe(true)

    // Control: with one explicit task, a variable call whose raw carries the exact target token matches.
    const variableClaimTokenSingle = invoke(
      child,
      'return await tools.orch_uni.team_task_update({ task_id: t.tasks[0].id /* task-1 */, action: "claim" })',
    )
    expect(variableClaimTokenSingle[0]?.taskId).toBeUndefined()
    expect(
      checkToolTrace([...variableClaimTokenSingle, ...bracketComplete, ...send], lead, child, "task-1", 1),
    ).toEqual([])
  })

  test("F13: raw task tokens are matched exactly (task-10 is never task-1)", () => {
    const lead = "ses_f13_lead"
    const child = "ses_f13_child"
    const invoke = (sessionID: string, code: string) =>
      parseToolInvocations(sessionID, { name: "execute", state: { input: { code } } })
    const send = parseToolInvocations(child, {
      name: "send_message",
      state: { input: { to: "lead", text: "done" } },
    })
    const bracketComplete = invoke(
      child,
      'return await tools.orch_uni["team_task_update"]({"task_id":"task-1","action":"complete"})',
    )
    // (a) Single explicit task-1, variable task_id, raw token task-10 only: must not match task-1.
    const singleOtherToken = invoke(
      child,
      'return await tools.orch_uni.team_task_update({ task_id: t.tasks[0].id /* task-10 */, action: "claim" })',
    )
    expect(singleOtherToken[0]?.taskId).toBeUndefined()
    const singleOtherProblems = checkToolTrace(
      [...singleOtherToken, ...bracketComplete, ...send],
      lead,
      child,
      "task-1",
      1,
    )
    expect(singleOtherProblems.some((line) => line.includes('action:"claim"'))).toBe(true)
    // (b) Single explicit task-1, variable task_id, exact token task-1 in raw: matched.
    const singleExactToken = invoke(
      child,
      'return await tools.orch_uni.team_task_update({ task_id: t.tasks[0].id /* task-1 */, action: "claim" })',
    )
    expect(checkToolTrace([...singleExactToken, ...bracketComplete, ...send], lead, child, "task-1", 1)).toEqual([])
    // (c) 2 explicit + raw task-10: fail-closed with the variable error.
    const multiOtherProblems = checkToolTrace(
      [...singleOtherToken, ...bracketComplete, ...send],
      lead,
      child,
      "task-1",
      2,
    )
    expect(
      multiOtherProblems.some((line) => line.includes("task_id variable") && line.includes("2 explicit tasks")),
    ).toBe(true)
  })

  test("E8: lead complete with variable or null task_id is flagged regardless of explicit count", () => {
    const lead = "ses_e8_lead"
    const child = "ses_e8_child"
    const invoke = (sessionID: string, code: string) =>
      parseToolInvocations(sessionID, { name: "execute", state: { input: { code } } })
    const send = parseToolInvocations(child, {
      name: "send_message",
      state: { input: { to: "lead", text: "done" } },
    })
    const quotedClaim = invoke(
      child,
      'return await tools.orch_uni.team_task_update({"task_id":"task-1","action":"claim"})',
    )
    const bracketComplete = invoke(
      child,
      'return await tools.orch_uni["team_task_update"]({"task_id":"task-1","action":"complete"})',
    )
    const leadVariable = invoke(lead, 'return await tools.orch_uni.team_task_update({task_id: id, action: "complete"})')
    const leadNull = invoke(lead, 'return await tools.orch_uni.team_task_update({task_id: null, action: "complete"})')
    for (const leadComplete of [leadVariable, leadNull]) {
      for (const explicitCount of [1, 2]) {
        const problems = checkToolTrace(
          [...quotedClaim, ...bracketComplete, ...send, ...leadComplete],
          lead,
          child,
          "task-1",
          explicitCount,
        )
        expect(problems.some((line) => line.includes('lead session called team_task_update action:"complete"'))).toBe(
          true,
        )
      }
    }
  })
})

// ---------------------------------------------------------------------------
// R2: `/uni` and command journaling bound hung host awaits (session.synthetic,
// journal storage) so a switched mode is never held hostage by a dead host.
// ---------------------------------------------------------------------------

describe("R2 bounded command host awaits", () => {
  const never = () => new Promise<never>(() => {})

  function captureWarnings(): { readonly warnings: string[]; restore: () => void } {
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    return {
      warnings,
      restore: () => {
        console.warn = original
      },
    }
  }

  function journalWithHungStorage(hung: "get" | "set"): EventJournal {
    const storage = {
      get: async (_key: string) => {
        if (hung === "get") await never()
        return undefined
      },
      set: async (_key: string, _value: unknown) => {
        if (hung === "set") await never()
      },
      remove: async () => {},
    }
    return new EventJournal(storage as unknown as Plugin.Context["storage"])
  }

  function fakeModeController(
    initial: PluginMode = "light",
    failSet?: Error,
  ): CommandModeController & { current: () => ModeState } {
    const states = new Map<string, ModeState>()
    const forSession = (sessionID: string): ModeState =>
      states.get(sessionID) ?? {
        mode: initial,
        source: "config",
        configuredMode: "light",
        sessionID,
        rootID: sessionID,
      }
    let last: ModeState = {
      mode: initial,
      source: "config",
      configuredMode: "light",
      sessionID: "ses_default",
      rootID: "ses_default",
    }
    return {
      current: () => last,
      state: (sessionID: string) => forSession(sessionID),
      setMode: async (sessionID: string, mode: PluginMode) => {
        if (failSet !== undefined) throw failSet
        last = { mode, source: "stored", configuredMode: "light", sessionID, rootID: sessionID }
        states.set(sessionID, last)
        return last
      },
      resetMode: async (sessionID: string) => {
        last = { mode: "light", source: "config", configuredMode: "light", sessionID, rootID: sessionID }
        states.set(sessionID, last)
        return last
      },
    }
  }

  async function boundedCommands(
    options: {
      readonly timeoutMs?: number
      readonly journal?: EventJournal
      readonly modeController?: CommandModeController
      readonly synthetic?: (input: unknown) => Promise<unknown>
      readonly prompt?: (input: unknown) => Promise<unknown>
    } = {},
  ): Promise<Map<string, CommandDraft>> {
    const commands = new Map<string, CommandDraft>()
    const ctx = {
      command: {
        list: async () => ({ data: [] }),
        transform: async (callback: (editor: { add: (command: CommandDraft) => void }) => void) => {
          callback({ add: (command) => commands.set(command.name, command) })
          return { dispose: async () => {} }
        },
      },
      session: {
        prompt: options.prompt ?? (async () => ({ id: "msg_prompt" })),
        synthetic: options.synthetic ?? (async () => ({ id: "msg_synthetic" })),
      },
    } as unknown as Plugin.Context
    await registerKitCommands(ctx, "en", options.journal, {
      timeoutMs: options.timeoutMs ?? 25,
      ...(options.modeController === undefined ? {} : { modeController: options.modeController }),
    })
    return commands
  }

  async function runUni(
    commands: Map<string, CommandDraft>,
    text: string,
    sessionID: string,
  ): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
    const command = commands.get("uni")
    if (command === undefined) throw new Error("/uni is not registered")
    try {
      await command.execute({ sessionID, prompt: { text }, delivery: "queue" })
      return { ok: true }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
  }

  test("a hung session.synthetic does not hang /uni and the mode stays switched", async () => {
    const controller = fakeModeController()
    const commands = await boundedCommands({ modeController: controller, synthetic: () => never() })
    const capture = captureWarnings()
    const started = Date.now()
    try {
      const outcome = await outcomeWithin(runUni(commands, "/uni team", "ses_uni_synthetic"), 500)
      expect(outcome.timedOut).toBe(false)
      if (!outcome.timedOut) expect(outcome.value).toEqual({ ok: true })
      expect(Date.now() - started).toBeLessThan(500)
      expect(controller.current().mode).toBe("team")
      expect(capture.warnings.some((line) => line.includes("mode notice") && line.includes("timed out"))).toBe(true)
    } finally {
      capture.restore()
    }
  })

  for (const hung of ["get", "set"] as const) {
    test(`a hung journal storage.${hung} does not hang a successful /uni switch`, async () => {
      const controller = fakeModeController()
      const journal = journalWithHungStorage(hung)
      const commands = await boundedCommands({ modeController: controller, journal })
      const capture = captureWarnings()
      const started = Date.now()
      try {
        const outcome = await outcomeWithin(runUni(commands, "/uni team", `ses_uni_${hung}_ok`), 500)
        expect(outcome.timedOut).toBe(false)
        if (!outcome.timedOut) expect(outcome.value).toEqual({ ok: true })
        expect(Date.now() - started).toBeLessThan(500)
        expect(controller.current().mode).toBe("team")
        expect(capture.warnings.some((line) => line.includes("journal append") && line.includes("timed out"))).toBe(
          true,
        )
      } finally {
        capture.restore()
      }
    })

    test(`a hung journal storage.${hung} does not hang a fail-closed /uni rejection`, async () => {
      const failClosed = new Error("plugin storage is unavailable; the mode cannot be persisted")
      const controller = fakeModeController("light", failClosed)
      const journal = journalWithHungStorage(hung)
      const commands = await boundedCommands({ modeController: controller, journal })
      const capture = captureWarnings()
      const started = Date.now()
      try {
        const outcome = await outcomeWithin(runUni(commands, "/uni team", `ses_uni_${hung}_fail`), 500)
        expect(outcome.timedOut).toBe(false)
        if (!outcome.timedOut) expect(outcome.value).toEqual({ ok: false, message: failClosed.message })
        expect(Date.now() - started).toBeLessThan(500)
        expect(controller.current().mode).toBe("light")
        expect(capture.warnings.some((line) => line.includes("journal append") && line.includes("timed out"))).toBe(
          true,
        )
      } finally {
        capture.restore()
      }
    })
  }

  test("a hung journal append does not hang /handoff and the prompt is still sent", async () => {
    const prompts: unknown[] = []
    const journal = journalWithHungStorage("set")
    const commands = await boundedCommands({
      journal,
      prompt: async (input) => {
        prompts.push(input)
        return { id: "msg_prompt" }
      },
    })
    const capture = captureWarnings()
    const started = Date.now()
    try {
      const outcome = await outcomeWithin(
        commands.get("handoff")!.execute({
          sessionID: "ses_handoff_hung",
          prompt: { text: "/handoff audit round" },
          delivery: "queue",
        }),
        500,
      )
      expect(outcome.timedOut).toBe(false)
      expect(Date.now() - started).toBeLessThan(500)
      expect(prompts).toHaveLength(1)
      expect(capture.warnings.some((line) => line.includes("journal append") && line.includes("timed out"))).toBe(true)
    } finally {
      capture.restore()
    }
  })

  test("a hung journal append does not mask a failing prompt error or hang /spec", async () => {
    const journal = journalWithHungStorage("get")
    const commands = await boundedCommands({
      journal,
      prompt: async () => {
        throw new Error("prompt failed")
      },
    })
    const capture = captureWarnings()
    const started = Date.now()
    try {
      const outcome = await outcomeWithin(
        commands
          .get("spec")!
          .execute({ sessionID: "ses_spec_hung", prompt: { text: "export orders" }, delivery: "queue" })
          .then(
            () => "resolved",
            (error: unknown) => (error instanceof Error ? error.message : String(error)),
          ),
        500,
      )
      expect(outcome.timedOut).toBe(false)
      if (!outcome.timedOut) expect(outcome.value).toBe("prompt failed")
      expect(Date.now() - started).toBeLessThan(500)
      expect(capture.warnings.some((line) => line.includes("journal append") && line.includes("timed out"))).toBe(true)
    } finally {
      capture.restore()
    }
  })
})
