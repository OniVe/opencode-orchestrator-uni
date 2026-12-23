/**
 * Protocol guard: the loop metric (`none|audit|audit+fix`), source-write
 * attribution through the write guard's observer, the root artifact gate, the
 * one-shot context warning, journal/metadata facts and the fail-open paths.
 *
 * The harness mimics the V2 host surface the guard uses: a push-driven
 * `ctx.event.subscribe`, `session.hook("context")`, `session.get`/`update` and
 * the setup location. Files for the artifact gate live in a real temp directory
 * (shallow `readdir`, so a real filesystem is the point).
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Plugin } from "@opencode/plugin"
import { EventJournal } from "../lib/event-journal"
import {
  createProtocolGuard,
  DEFAULT_PROTOCOL_GUARD,
  loopWarningText,
  normalizeAgent,
  type ProtocolGuard,
  type ProtocolGuardConfig,
  type ProtocolGuardRuntime,
  readProtocolGuardOptions,
} from "../lib/protocol-guard"
import { createSessionBudget, DEFAULT_COST_GUARD, readSessionBudgetOptions } from "../lib/session-budget"
import { createHarness, memoryStorage, runTool } from "./support/harness"

const directories: string[] = []
const guards: ProtocolGuard[] = []

afterEach(async () => {
  for (const guard of guards.splice(0)) await guard.cleanup()
  for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true })
})

/** Push-driven async iterable: `consumed` moves after the handler finished the event. */
class EventStream {
  private readonly queue: unknown[] = []
  private waiting: ((value: IteratorResult<unknown>) => void) | null = null
  private closed = false
  pushed = 0
  consumed = 0

  push(event: unknown): void {
    this.pushed += 1
    const waiting = this.waiting
    if (waiting !== null) {
      this.waiting = null
      waiting({ value: event, done: false })
      return
    }
    this.queue.push(event)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (this.waiting !== null) {
      const waiting = this.waiting
      this.waiting = null
      waiting({ value: undefined, done: true })
    }
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<unknown> {
    while (!this.closed || this.queue.length > 0) {
      const next: IteratorResult<unknown> =
        this.queue.length > 0
          ? { value: this.queue.shift(), done: false }
          : await new Promise<IteratorResult<unknown>>((resolve) => {
              this.waiting = resolve
            })
      if (next.done === true) return
      yield next.value
      // The consumer has finished handling the yielded event by the time it asks
      // for the next one; that makes `drain` a real barrier.
      this.consumed += 1
    }
  }
}

interface HarnessOptions {
  readonly config?: Partial<ProtocolGuardConfig>
  readonly locale?: "en" | "ru"
  readonly events?: boolean
  readonly contextHook?: boolean
  readonly omitGet?: boolean
  readonly omitUpdate?: boolean
  readonly getThrows?: boolean
  readonly updateThrows?: boolean
  readonly updateHangs?: boolean
  readonly journal?: boolean
  /** Shared journal instance (for reload tests over one persisted log). */
  readonly journalInstance?: EventJournal
  readonly existingMetadata?: Record<string, unknown>
  /** Override the setup location and the location returned by `session.get`. */
  readonly locationDirectory?: string
  /** Directory `session.get` reports; defaults to `locationDirectory` (a moved session differs). */
  readonly getDirectory?: string
  /** Return this value from `ctx.event.subscribe` instead of the push stream (D5). */
  readonly subscribeStream?: unknown
  /** Extra `session.get` fields by session id (parentID/agent). */
  readonly sessionInfo?: Record<string, { readonly parentID?: string; readonly agent?: string }>
  /** Test seams for the guard (artifact cache TTL/clock). */
  readonly runtime?: ProtocolGuardRuntime
}

interface SessionHarness {
  readonly directory: string
  readonly sessionID: string
  readonly ctx: Plugin.Context
  readonly guard: ProtocolGuard
  readonly journal: EventJournal | undefined
  readonly warnings: string[]
  readonly updates: { readonly sessionID: string; readonly metadata: Record<string, unknown> }[]
  readonly contextInputs: string[]
  readonly signals: AbortSignal[]
  readonly disposed: () => number
  push(event: unknown): Promise<void>
  context(sessionID: string, payload?: ContextPayload): Promise<string[]>
  dispose(): Promise<void>
}

interface ContextPayload {
  readonly system?: { type: "text"; text: string }[]
  readonly messages?: unknown[]
  readonly tools?: Record<string, unknown>
  /** Call the hook as a legacy host: `{ sessionID, system }` with no `messages` key. */
  readonly legacy?: boolean
}

/** Text parts of the transient tail `role:"system"` messages appended by the context hook. */
function tailSystemTexts(messages: readonly unknown[]): string[] {
  return messages.flatMap((message): string[] => {
    const entry = message as { readonly role?: unknown; readonly content?: unknown } | null | undefined
    if (entry?.role !== "system" || !Array.isArray(entry.content)) return []
    return entry.content
      .map((part) => (part as { readonly text?: unknown } | null | undefined)?.text)
      .filter((text): text is string => typeof text === "string")
  })
}

function created(
  sessionID: string,
  options: {
    readonly parentID?: string
    readonly agent?: string
    readonly created?: number
    readonly directory?: string
  } = {},
): unknown {
  return {
    id: `ev-created-${sessionID}-${options.created ?? 0}`,
    type: "session.created",
    created: options.created ?? 100,
    data: {
      sessionID,
      ...(options.parentID === undefined ? {} : { parentID: options.parentID }),
      // A parentless test session defaults to the orchestrator: P1 classifies
      // only the orchestrator root.
      ...(options.agent === undefined && options.parentID !== undefined
        ? {}
        : { agent: options.agent ?? "orchestrator" }),
      location: { directory: options.directory ?? "" },
    },
  }
}

let terminalCounter = 0
function terminal(sessionID: string, type = "session.idle"): unknown {
  terminalCounter += 1
  return { id: `ev-terminal-${terminalCounter}`, type, created: Date.now(), data: { sessionID } }
}

async function setup(options: HarnessOptions = {}): Promise<SessionHarness> {
  const directory = await mkdtemp(path.join(tmpdir(), "protocol-guard-"))
  directories.push(directory)
  const locationDirectory = options.locationDirectory ?? directory
  const stream = new EventStream()
  const warnings: string[] = []
  const updates: { sessionID: string; metadata: Record<string, unknown> }[] = []
  const contextHooks: ((input: unknown) => Promise<void> | void)[] = []
  const contextInputs: string[] = []
  const signals: AbortSignal[] = []
  let updateDisposals = 0
  const store = new Map<string, { metadata?: Record<string, unknown> }>()
  if (options.existingMetadata !== undefined) {
    store.set("ses_root", { metadata: options.existingMetadata })
  }
  const journal =
    options.journalInstance ?? (options.journal === true ? new EventJournal(memoryStorage(new Map())) : undefined)

  const session: Record<string, unknown> = {}
  if (options.contextHook !== false) {
    session.hook = async (_name: string, callback: (input: unknown) => Promise<void> | void) => {
      contextHooks.push(callback)
      return {
        dispose: async () => {
          updateDisposals += 1
        },
      }
    }
  }
  if (options.omitGet !== true) {
    session.get = async (input: { sessionID: string }) => {
      if (options.getThrows === true) throw new Error("session store offline")
      const record = store.get(input.sessionID)
      const info = options.sessionInfo?.[input.sessionID]
      return {
        id: input.sessionID,
        location: { directory: options.getDirectory ?? locationDirectory },
        ...(info?.parentID === undefined ? {} : { parentID: info.parentID }),
        ...(info?.agent === undefined ? {} : { agent: info.agent }),
        ...(record?.metadata === undefined ? {} : { metadata: record.metadata }),
      }
    }
  }
  if (options.omitUpdate !== true) {
    session.update = async (input: { sessionID: string; metadata: Record<string, unknown> }) => {
      if (options.updateThrows === true) throw new Error("metadata store offline")
      if (options.updateHangs === true) return new Promise<void>(() => {})
      updates.push({ sessionID: input.sessionID, metadata: input.metadata })
      store.set(input.sessionID, { metadata: input.metadata })
    }
  }

  const ctx: Record<string, unknown> = {
    location: { directory: locationDirectory },
    session,
    storage: memoryStorage(new Map()),
  }
  if (options.events !== false) {
    ctx.event = {
      subscribe: (requestOptions?: { signal?: AbortSignal }) => {
        const signal = requestOptions?.signal
        if (signal !== undefined) {
          signals.push(signal)
          signal.addEventListener("abort", () => stream.close(), { once: true })
        }
        return "subscribeStream" in options ? options.subscribeStream : stream
      },
    }
  }

  const guard = await createProtocolGuard(
    ctx as unknown as Plugin.Context,
    { ...DEFAULT_PROTOCOL_GUARD, ...options.config },
    options.locale ?? "en",
    (message) => warnings.push(message),
    { ...(journal === undefined ? {} : { journal }), ...options.runtime },
  )
  guards.push(guard)

  const drain = async (): Promise<void> => {
    for (let attempt = 0; attempt < 400; attempt += 1) {
      if (stream.consumed === stream.pushed) {
        for (let tick = 0; tick < 6; tick += 1) await Promise.resolve()
        return
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    throw new Error("event drain timed out")
  }

  return {
    directory,
    sessionID: "ses_root",
    ctx: ctx as unknown as Plugin.Context,
    guard,
    journal,
    warnings,
    updates,
    contextInputs,
    signals,
    disposed: () => updateDisposals,
    push: async (event) => {
      stream.push(event)
      await drain()
    },
    context: async (sessionID, payload) => {
      contextInputs.push(sessionID)
      const system = payload?.system ?? []
      const messages = payload?.messages ?? []
      const tools = payload?.tools
      if (payload?.legacy === true) {
        const before = system.length
        for (const hook of contextHooks) {
          await hook({ sessionID, system, ...(tools === undefined ? {} : { tools }) })
        }
        return system
          .slice(before)
          .map((part) => part.text)
          .filter((text): text is string => typeof text === "string")
      }
      for (const hook of contextHooks) {
        await hook({ sessionID, system, messages, ...(tools === undefined ? {} : { tools }) })
      }
      return tailSystemTexts(messages)
    },
    dispose: async () => {
      await guard.cleanup()
    },
  }
}

/** A full audit pair and a fix-runner created after the first auditor. */
async function createAuditLoop(harness: SessionHarness, root = harness.sessionID): Promise<void> {
  await harness.push(created(root, { created: 100 }))
  await harness.push(created(`${root}_empiric`, { parentID: root, agent: "empiric", created: 200 }))
  await harness.push(created(`${root}_invariant`, { parentID: root, agent: "invariant", created: 210 }))
  await harness.push(created(`${root}_fix`, { parentID: root, agent: "fix-runner", created: 300 }))
}

describe("protocol guard: loop metric", () => {
  test("classifies a root with no children as none and writes nothing", async () => {
    const harness = await setup({ config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID))
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.loop).toBe("none")
    expect((await harness.guard.snapshot(harness.sessionID))?.writes).toBe(0)
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("a source write without the pair warns exactly once on the next context", async () => {
    const harness = await setup({ config: { artifactWarnings: false }, journal: true })
    await harness.push(created(harness.sessionID))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    const snapshot = await harness.guard.snapshot(harness.sessionID)
    expect(snapshot).toMatchObject({ loop: "none", writes: 1, warnedLoop: false })

    const first = await harness.context(harness.sessionID)
    expect(first).toHaveLength(1)
    expect(first[0]).toContain("Protocol:")
    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(true)
    const events = (await harness.journal?.read(harness.sessionID))?.events ?? []
    const lastLoop = events.filter((event) => event.kind === "loop").at(-1)
    expect(lastLoop).toMatchObject({ loop: "none", writes: 1, warning: true })
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("after a reload the loop metric is read back from the protocol journal log", async () => {
    const shared = new EventJournal(memoryStorage(new Map()))
    const before = await setup({ config: { artifactWarnings: false }, journalInstance: shared })
    await before.push(created(before.sessionID))
    await before.push(
      created(`${before.sessionID}_empiric`, { parentID: before.sessionID, agent: "empiric", created: 200 }),
    )
    before.guard.recordWrite({
      sessionID: before.sessionID,
      agent: "orchestrator",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await before.push(terminal(before.sessionID))
    const live = await before.guard.snapshot(before.sessionID)
    expect(live).toMatchObject({ loop: "audit", writes: 1, audits: 1, warnedLoop: false })
    expect(live?.source).toBeUndefined()
    // The next context warns and journals the warned loop fact.
    expect(await before.context(before.sessionID)).toHaveLength(1)
    expect((await before.guard.snapshot(before.sessionID))?.warnedLoop).toBe(true)
    await before.dispose()

    // A fresh guard instance has empty memory; the metric comes from the log.
    const after = await setup({ config: { artifactWarnings: false }, journalInstance: shared })
    const restored = await after.guard.snapshot(after.sessionID)
    expect(restored).toMatchObject({
      loop: "audit",
      writes: 1,
      audits: 1,
      pair: false,
      fix: false,
      warnedLoop: true,
      source: "log",
    })
    expect(restored?.at).toBeGreaterThan(0)
    // Without any journal fact for a session there is no fabricated snapshot.
    expect(await after.guard.snapshot("ses_unknown")).toBeUndefined()
  })

  test("pair + fix-runner produced after the first audit is audit+fix (no warning)", async () => {
    const harness = await setup({ config: { artifactWarnings: false } })
    await createAuditLoop(harness)
    harness.guard.recordWrite({
      sessionID: `${harness.sessionID}_fix`,
      agent: "fix-runner",
      action: "edit",
      resources: ["lib/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    const snapshot = await harness.guard.snapshot(harness.sessionID)
    expect(snapshot).toMatchObject({
      loop: "audit+fix",
      writes: 1,
      audits: 2,
      pair: true,
      fix: true,
    })
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("a pair without fix-runner stays audit and warns", async () => {
    const harness = await setup({ config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID, { created: 100 }))
    await harness.push(created("ses_empiric", { parentID: harness.sessionID, agent: "empiric", created: 200 }))
    await harness.push(created("ses_invariant", { parentID: harness.sessionID, agent: "invariant", created: 200 }))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.loop).toBe("audit")
    const system = await harness.context(harness.sessionID)
    expect(system).toHaveLength(1)
    expect(system[0]).toContain("full loop")
  })

  test("a fix-runner created before the first audit does not count as fix", async () => {
    const harness = await setup({ config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID, { created: 100 }))
    await harness.push(created("ses_fix", { parentID: harness.sessionID, agent: "fix-runner", created: 150 }))
    await harness.push(created("ses_empiric", { parentID: harness.sessionID, agent: "empiric", created: 200 }))
    await harness.push(created("ses_invariant", { parentID: harness.sessionID, agent: "invariant", created: 200 }))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.fix).toBe(false)
    expect((await harness.guard.snapshot(harness.sessionID))?.loop).toBe("audit")
  })

  test("legacy audit-* agent ids and the -d suffix normalize", async () => {
    expect(normalizeAgent("audit-empiric")).toBe("empiric")
    expect(normalizeAgent("audit-invariant-d")).toBe("invariant")
    expect(normalizeAgent("fix-runner")).toBe("fix-runner")
    const harness = await setup({ config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID, { created: 100 }))
    await harness.push(created("ses_e", { parentID: harness.sessionID, agent: "audit-empiric", created: 200 }))
    await harness.push(created("ses_i", { parentID: harness.sessionID, agent: "audit-invariant-d", created: 200 }))
    await harness.push(created("ses_f", { parentID: harness.sessionID, agent: "audit-fix-runner", created: 300 }))
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.loop).toBe("audit+fix")
  })

  test("denied, artifact and already-denied orchestrator edits are not writes", async () => {
    const harness = await setup({ config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "deny",
    })
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["reports/x.md", "state.md"],
      effect: "allow",
    })
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      agent: "orchestrator",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "deny",
    })
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "shell",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.writes).toBe(0)
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("writes of every descendant are summed by the parent chain", async () => {
    const harness = await setup({ config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID, { created: 100 }))
    await harness.push(created("ses_child", { parentID: harness.sessionID, agent: "general", created: 200 }))
    await harness.push(created("ses_grandchild", { parentID: "ses_child", agent: "general", created: 300 }))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/a.ts"],
      effect: "allow",
    })
    harness.guard.recordWrite({ sessionID: "ses_child", action: "edit", resources: ["src/b.ts"], effect: "allow" })
    harness.guard.recordWrite({
      sessionID: "ses_grandchild",
      action: "edit",
      resources: ["src/c.ts", "lib/d.ts"],
      effect: "allow",
    })
    harness.guard.recordWrite({ sessionID: "ses_child", action: "edit", resources: ["src/e.ts"], effect: "deny" })
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.writes).toBe(4)
  })

  test("repeated idle and a durable terminal event do not duplicate the warning", async () => {
    const harness = await setup({ config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    await harness.push(terminal(harness.sessionID, "session.execution.succeeded"))
    expect(await harness.context(harness.sessionID)).toHaveLength(1)
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("a child terminal event does not classify the root or check artifacts", async () => {
    const harness = await setup({ config: { requirePair: false } })
    await createAuditLoop(harness)
    harness.guard.recordWrite({
      sessionID: `${harness.sessionID}_fix`,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(`${harness.sessionID}_fix`))
    // No root idle yet: nothing classified, and in particular no artifact warning.
    expect(await harness.guard.snapshot(harness.sessionID)).toBeUndefined()
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("only orchestrator roots classify: a build root is ignored", async () => {
    const build = await setup({ config: { artifactWarnings: false }, journal: true })
    await build.push(created("ses_build", { agent: "build" }))
    build.guard.recordWrite({
      sessionID: "ses_build",
      agent: "build",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await build.push(terminal("ses_build"))
    expect(await build.guard.snapshot("ses_build")).toBeUndefined()
    expect(await build.context("ses_build")).toEqual([])
    expect(build.updates).toEqual([])
    expect((await build.journal?.read("ses_build"))?.available).toBe(false)

    const orchestrator = await setup({ config: { artifactWarnings: false } })
    await orchestrator.push(created(orchestrator.sessionID))
    orchestrator.guard.recordWrite({
      sessionID: orchestrator.sessionID,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await orchestrator.push(terminal(orchestrator.sessionID))
    expect((await orchestrator.guard.snapshot(orchestrator.sessionID))?.writes).toBe(1)
    expect(await orchestrator.context(orchestrator.sessionID)).toHaveLength(1)
  })

  test("an unknown root agent is resolved through session.get", async () => {
    const harness = await setup({
      config: { artifactWarnings: false },
      sessionInfo: { ses_root: { agent: "orchestrator" } },
    })
    await harness.push(created(harness.sessionID, { agent: "" }))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.loop).toBe("none")
    expect(await harness.context(harness.sessionID)).toHaveLength(1)
  })

  test("a terminal for an unknown child resolves parentID and does not classify", async () => {
    const harness = await setup({
      config: { artifactWarnings: false },
      journal: true,
      sessionInfo: { ses_lost_child: { parentID: "ses_root", agent: "general" } },
    })
    harness.guard.recordWrite({
      sessionID: "ses_lost_child",
      agent: "general",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal("ses_lost_child"))
    expect(await harness.guard.snapshot("ses_root")).toBeUndefined()
    expect(await harness.context("ses_root")).toEqual([])
    expect(harness.updates).toEqual([])
    expect((await harness.journal?.read("ses_root"))?.available).toBe(false)
  })

  test("an empty setup location does not count reports/ as a source write", async () => {
    const harness = await setup({ config: { artifactWarnings: false }, locationDirectory: "" })
    await harness.push(created(harness.sessionID))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["reports/x.md"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.writes).toBe(0)
  })

  test("requirePair:false accepts the pair without fix-runner", async () => {
    const harness = await setup({ config: { requirePair: false, artifactWarnings: false } })
    await harness.push(created(harness.sessionID, { created: 100 }))
    await harness.push(created("ses_empiric", { parentID: harness.sessionID, agent: "empiric", created: 200 }))
    await harness.push(created("ses_invariant", { parentID: harness.sessionID, agent: "invariant", created: 200 }))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    expect(await harness.context(harness.sessionID)).toEqual([])
  })
})

describe("protocol guard: artifact gate", () => {
  /** Pair+fix so the loop warning never mixes into an artifact assertion. */
  async function artifactHarness(options: HarnessOptions = {}): Promise<SessionHarness> {
    const harness = await setup({ config: { requirePair: false }, ...options })
    await createAuditLoop(harness)
    harness.guard.recordWrite({
      sessionID: `${harness.sessionID}_fix`,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    return harness
  }

  test("root idle with writes and no artifacts warns once", async () => {
    const harness = await artifactHarness()
    await harness.push(terminal(harness.sessionID))
    const system = await harness.context(harness.sessionID)
    expect(system).toHaveLength(1)
    expect(system[0]).toContain("no handoff/state artifact")
    expect(await harness.context(harness.sessionID)).toEqual([])
    expect((await harness.guard.snapshot(harness.sessionID))?.warnedArtifacts).toBe(true)
  })

  test("a handoff in the location root satisfies the gate", async () => {
    const harness = await artifactHarness()
    await writeFile(path.join(harness.directory, "handoff-2026-11-23.md"), "# handoff\n")
    await harness.push(terminal(harness.sessionID))
    expect(await harness.context(harness.sessionID)).toEqual([])
    expect((await harness.guard.snapshot(harness.sessionID))?.handoff).toBe(true)
  })

  test("a state file in docs/planning satisfies the gate", async () => {
    const harness = await artifactHarness()
    await mkdir(path.join(harness.directory, "docs", "planning"), { recursive: true })
    await writeFile(path.join(harness.directory, "docs", "planning", "state.md"), "# state\n")
    await harness.push(terminal(harness.sessionID))
    expect(await harness.context(harness.sessionID)).toEqual([])
    expect((await harness.guard.snapshot(harness.sessionID))?.state).toBe(true)
  })

  test("a top-level report satisfies the gate", async () => {
    const harness = await artifactHarness()
    await mkdir(path.join(harness.directory, "reports"), { recursive: true })
    await writeFile(path.join(harness.directory, "reports", "meta.md"), "# report\n")
    await harness.push(terminal(harness.sessionID))
    expect(await harness.context(harness.sessionID)).toEqual([])
    expect((await harness.guard.snapshot(harness.sessionID))?.reports).toBe(1)
  })

  test("a non-Markdown or nested report does not count", async () => {
    const harness = await artifactHarness()
    await mkdir(path.join(harness.directory, "reports", "nested"), { recursive: true })
    await writeFile(path.join(harness.directory, "reports", "data.json"), "{}")
    await writeFile(path.join(harness.directory, "reports", "nested", "deep.md"), "# deep\n")
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.reports).toBe(0)
    expect(await harness.context(harness.sessionID)).toHaveLength(1)
  })

  test("a symlink named like a report is not a file and is skipped", async () => {
    const harness = await artifactHarness()
    const target = path.join(harness.directory, "real-target.md")
    await writeFile(target, "# target\n")
    await mkdir(path.join(harness.directory, "reports"), { recursive: true })
    try {
      await symlink(target, path.join(harness.directory, "reports", "link.md"), "file")
    } catch {
      // Windows without symlink privilege: the ENOENT case below covers the same path.
      return
    }
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.reports).toBe(0)
    expect(await harness.context(harness.sessionID)).toHaveLength(1)
  })

  test("ENOENT directories are empty, not an error", async () => {
    const harness = await artifactHarness()
    await harness.push(terminal(harness.sessionID))
    expect(harness.warnings).toEqual([])
    expect(await harness.context(harness.sessionID)).toHaveLength(1)
  })

  test("a truncated listing never fabricates a warning", async () => {
    const harness = await artifactHarness({ config: { requirePair: false, maxArtifactEntries: 1 } })
    // Sorted: "a.md" is kept, the handoff is beyond the cap.
    await writeFile(path.join(harness.directory, "a.md"), "# a\n")
    await writeFile(path.join(harness.directory, "handoff-late.md"), "# handoff\n")
    await harness.push(terminal(harness.sessionID))
    const snapshot = await harness.guard.snapshot(harness.sessionID)
    expect(snapshot?.truncated).toBe(true)
    expect(snapshot?.handoff).toBe(false)
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("an artifact that appears before delivery cancels the pending warning", async () => {
    const harness = await artifactHarness()
    await harness.push(terminal(harness.sessionID))
    await writeFile(path.join(harness.directory, "state.md"), "# state\n")
    expect(await harness.context(harness.sessionID)).toEqual([])
    expect(
      (await harness.guard.snapshot(harness.sessionID))?.handoff ||
        (await harness.guard.snapshot(harness.sessionID))?.state,
    ).toBe(true)
  })

  test("writes below an artifact/audit-only session skip the gate", async () => {
    const harness = await setup()
    await harness.push(created(harness.sessionID))
    await harness.push(terminal(harness.sessionID))
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("D3: a moved session scans the refreshed directory at terminal", async () => {
    const from = await mkdtemp(path.join(tmpdir(), "protocol-moved-a-"))
    const to = await mkdtemp(path.join(tmpdir(), "protocol-moved-b-"))
    directories.push(from, to)
    const harness = await setup({ config: { requirePair: false }, locationDirectory: from, getDirectory: to })
    // The root's creation event carries directory A; `session.get` now answers B.
    await harness.push(created(harness.sessionID, { directory: from, created: 90 }))
    await createAuditLoop(harness)
    harness.guard.recordWrite({
      sessionID: `${harness.sessionID}_fix`,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await writeFile(path.join(to, "handoff-2026-12-09.md"), "# handoff\n")
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.handoff).toBe(true)
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("D4: a handoff inside an audit-* directory satisfies the gate", async () => {
    const harness = await artifactHarness()
    await mkdir(path.join(harness.directory, "audit-1"), { recursive: true })
    await writeFile(path.join(harness.directory, "audit-1", "handoff-x.md"), "# handoff\n")
    await harness.push(terminal(harness.sessionID))
    expect((await harness.guard.snapshot(harness.sessionID))?.handoff).toBe(true)
    expect(await harness.context(harness.sessionID)).toEqual([])
  })
})

describe("protocol guard: event stream failures", () => {
  test("D5: a non-iterable subscription disables the guard with a warning", async () => {
    for (const stream of [{}, null]) {
      const harness = await setup({ subscribeStream: stream })
      expect(harness.guard.available).toBe(false)
      expect(harness.warnings.some((line) => line.includes("no async iterator"))).toBe(true)
      expect(await harness.guard.snapshot("ses_any")).toBeUndefined()
    }
  })

  test("D5: an ordinary async stream stays live", async () => {
    const harness = await setup()
    expect(harness.guard.available).toBe(true)
    expect(harness.warnings).toEqual([])
    await harness.push(created(harness.sessionID))
    await harness.push(terminal(harness.sessionID))
    expect(await harness.guard.snapshot(harness.sessionID)).toBeDefined()
  })
})

describe("protocol guard: journal, metadata and options", () => {
  test("journal gets loop and artifact events without file names or paths", async () => {
    const harness = await setup({ journal: true, config: { requirePair: false } })
    await createAuditLoop(harness)
    harness.guard.recordWrite({
      sessionID: `${harness.sessionID}_fix`,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/secret-name.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    await harness.context(harness.sessionID)
    const snapshot = await harness.journal?.read(harness.sessionID)
    expect(snapshot?.available).toBe(true)
    const kinds = snapshot?.events.map((event) => event.kind) ?? []
    expect(kinds).toContain("loop")
    expect(kinds).toContain("artifact")
    const loops = snapshot?.events.filter((event) => event.kind === "loop") ?? []
    // requirePair:false accepts audit+fix, so the loop condition is satisfied and
    // only the artifact warning is delivered.
    expect(loops.at(-1)).toMatchObject({
      loop: "audit+fix",
      writes: 1,
      audits: 2,
      pair: true,
      fix: true,
      warning: false,
    })
    const artifacts = snapshot?.events.filter((event) => event.kind === "artifact") ?? []
    expect(artifacts.at(-1)).toMatchObject({ handoff: false, state: false, reports: 0, warning: true })
    const stored = JSON.stringify([...snapshot!.events])
    expect(stored).not.toContain("secret-name")
    expect(stored).not.toContain(harness.directory)
  })

  test("metadata merges the snapshot under orchestrator.uni and keeps existing keys", async () => {
    const harness = await setup({ existingMetadata: { owner: "kit" } })
    await harness.push(created(harness.sessionID))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    const update = harness.updates.at(-1)
    expect(update?.sessionID).toBe(harness.sessionID)
    expect(update?.metadata.owner).toBe("kit")
    expect(update?.metadata["orchestrator.uni"]).toMatchObject({
      loop: "none",
      writes: 1,
      audits: 0,
      pair: false,
      fix: false,
      handoff: false,
      state: false,
      reports: 0,
      warnedLoop: false,
      warnedArtifacts: false,
    })
    expect(JSON.stringify(update?.metadata)).not.toContain(harness.directory)
  })

  test("a hanging session.update is bounded: cleanup returns and the journal stays", async () => {
    const harness = await setup({ updateHangs: true, journal: true })
    await harness.push(created(harness.sessionID))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    const classifyStarted = Date.now()
    await harness.push(terminal(harness.sessionID))
    expect(Date.now() - classifyStarted).toBeLessThan(2000)
    expect(await harness.guard.snapshot(harness.sessionID)).toBeDefined()
    const started = Date.now()
    await harness.dispose()
    expect(Date.now() - started).toBeLessThan(3000)
    expect(harness.warnings.filter((line) => line.includes("metadata")).length).toBe(1)
    const events = (await harness.journal?.read(harness.sessionID))?.events ?? []
    expect(events.some((event) => event.kind === "loop")).toBe(true)
  })

  test("session.update throwing is fail-open and warned once", async () => {
    const harness = await setup({ updateThrows: true, config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    expect(harness.warnings.filter((line) => line.includes("metadata")).length).toBe(1)
    expect((await harness.guard.snapshot(harness.sessionID))?.loop).toBe("none")
  })

  test("a host without session.update keeps the journal snapshot", async () => {
    const harness = await setup({ omitUpdate: true, config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID))
    await harness.push(terminal(harness.sessionID))
    expect(harness.warnings.filter((line) => line.includes("session.update")).length).toBe(1)
    expect(await harness.guard.snapshot(harness.sessionID)).toBeDefined()
  })

  test("B5: session.deleted clears the journal without the session guard", async () => {
    const harness = await setup({ journal: true })
    const journal = harness.journal!
    await journal.append(harness.sessionID, { kind: "reminder", band: 1 })
    await journal.flush()
    expect((await journal.read(harness.sessionID)).available).toBe(true)
    await harness.push({ type: "session.deleted", data: { sessionID: harness.sessionID } })
    expect((await journal.read(harness.sessionID)).available).toBe(false)
  })

  test("B5: a late terminal does not resurrect a deleted session", async () => {
    const harness = await setup({ sessionInfo: { ses_root: { agent: "orchestrator" } } })
    await harness.push(created(harness.sessionID))
    await harness.push({ type: "session.deleted", data: { sessionID: harness.sessionID } })
    await harness.push(terminal(harness.sessionID))
    expect(await harness.guard.snapshot(harness.sessionID)).toBeUndefined()
    expect(harness.updates).toEqual([])
  })

  test("disabled config registers nothing and records nothing", async () => {
    const harness = await setup({ config: { enabled: false } })
    expect(harness.guard.available).toBe(false)
    expect(harness.contextInputs).toEqual([])
    expect(harness.signals).toEqual([])
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    expect(await harness.guard.snapshot(harness.sessionID)).toBeUndefined()
  })

  test("a host without an event stream is a warned no-op", async () => {
    const harness = await setup({ events: false })
    expect(harness.guard.available).toBe(false)
    expect(harness.warnings.some((line) => line.includes("event stream"))).toBe(true)
    expect(await harness.guard.snapshot(harness.sessionID)).toBeUndefined()
  })

  test("a host without the context hook is a warned no-op", async () => {
    const harness = await setup({ contextHook: false })
    expect(harness.guard.available).toBe(false)
    expect(harness.warnings.some((line) => line.includes("context hook"))).toBe(true)
  })

  test("cleanup aborts the subscription, disposes the hook and forgets the snapshot", async () => {
    const harness = await setup()
    expect(harness.signals).toHaveLength(1)
    expect(harness.signals[0]?.aborted).toBe(false)
    await harness.dispose()
    expect(harness.signals[0]?.aborted).toBe(true)
    expect(harness.disposed()).toBe(1)
    expect(await harness.guard.snapshot(harness.sessionID)).toBeUndefined()
    await harness.dispose()
    expect(harness.disposed()).toBe(1)
  })

  test("readProtocolGuardOptions parses defaults and warns on bad values", () => {
    const warnings: string[] = []
    const warn = (message: string) => warnings.push(message)
    expect(readProtocolGuardOptions(undefined, warn)).toEqual(DEFAULT_PROTOCOL_GUARD)
    expect(
      readProtocolGuardOptions(
        { protocolGuard: { enabled: false, requirePair: false, artifactWarnings: false, maxArtifactEntries: 7 } },
        warn,
      ),
    ).toEqual({ enabled: false, requirePair: false, artifactWarnings: false, maxArtifactEntries: 7 })
    expect(readProtocolGuardOptions({ protocolGuard: "on" }, warn).enabled).toBe(true)
    expect(readProtocolGuardOptions({ protocolGuard: { enabled: "yes" } }, warn).enabled).toBe(true)
    expect(readProtocolGuardOptions({ protocolGuard: { maxArtifactEntries: -1 } }, warn).maxArtifactEntries).toBe(500)
    expect(warnings.length).toBe(3)
  })

  test("warning texts are short, localized and path-free", () => {
    for (const text of [loopWarningText("en", 3), loopWarningText("ru", 3)]) {
      expect(text.length).toBeLessThanOrEqual(300)
    }
    expect(loopWarningText("ru", 2)).toContain("Протокол")
    expect(loopWarningText("en", 2)).toContain("Protocol")
    expect(loopWarningText("en", 2)).not.toContain("\\")
  })
})

describe("protocol guard: session_stats protocol field", () => {
  test("session_stats carries the protocol snapshot and null without the guard", async () => {
    const counters = {
      sessionID: "ses_test",
      requests: 1,
      promptTokensLast: 10,
      promptTokensMax: 10,
      promptTokensMedian: 10,
      band: 0,
      budgetStop: false,
      compactions: 0,
      handoffCompactions: 0,
      compactionAttempts: 0,
      compactionFailures: 0,
      compactionSource: "hook" as const,
      reminders: 0,
      toolCalls: 0,
      outputsCapped: 0,
      outputCharsSaved: 0,
      outputCharsSavedEstimate: 0,
      toolOutputChars: 0,
      toolOutputCharsByTool: {},
      toolInputCharsByTool: {},
      toolOutputAdvisories: 0,
      toolOutputAdvisoryByTool: {},
      stubReads: 0,
      stubReadByTool: {},
      sessionOutputStop: false,
      sessionOutputBlocked: 0,
      sessionOutputNoteWarned: false,
      blockedTools: 0,
      hardStopUnknown: 0,
      compactionRequests: 0,
      estimatePartial: false,
      persisted: false,
      instanceCount: 1,
      partial: false,
      evicted: false,
      evictedMessages: 0,
      messagesTracked: 0,
      costPolicyWarnings: 0,
      errors: 0,
      toolCallsByTool: {},
      toolOutputsCappedByTool: {},
      usage: {
        source: "none" as const,
        available: false,
        partial: false,
        costUsd: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        cacheHitRate: 0,
        cacheHitRateWarm: 0,
        effectiveUsdPerM: 0,
        coldMisses: { count: 0, inputTokens: 0, costUsd: 0 },
      },
    }
    const budget = {
      available: true,
      config: {
        session: {
          enabled: true,
          promptTokensSoft: 150_000,
          hardPromptTokens: 200_000,
          maxCompactions: 1,
          compactionTransfer: "handoff" as const,
          hardStopMode: "note" as const,
          scope: "slice" as const,
          autoCompact: true,
        },
        toolOutput: {
          enabled: false,
          maxChars: 20_000,
          headChars: 4_000,
          maxCharsPerSession: 0,
          sessionMode: "note" as const,
          advisoryChars: 50_000,
          tools: [] as readonly string[],
          tempRootMaxAgeHours: 24,
        },
        auditBudget: {
          enabled: false,
          softToolCalls: 150,
          agents: [] as readonly string[],
          includeHostAgents: false,
        },
        costGuard: DEFAULT_COST_GUARD,
      },
      stats: (sessionID: string) => ({ ...counters, sessionID }),
      tracked: () => true,
      guard: () => ({
        available: true,
        hooksRegistered: true,
        sessionEnabled: true,
        toolOutputEnabled: false,
        toolOutputTools: [] as readonly string[],
        toolOutputMaxCharsPerSession: 0,
        toolOutputSessionMode: "note" as const,
        toolOutputAdvisoryChars: 50_000,
        sessionOutputStopEnforced: false,
        compactionSource: "hook" as const,
        eventLive: false,
        streamFailures: 0,
        unkeyedCalls: 0,
      }),
    }
    const protocol = {
      available: true,
      config: DEFAULT_PROTOCOL_GUARD,
      snapshot: async () => ({
        loop: "audit" as const,
        writes: 2,
        audits: 1,
        pair: false,
        fix: false,
        handoff: true,
        state: false,
        reports: 1,
        truncated: false,
        warnedLoop: true,
        warnedArtifacts: false,
        at: 1,
      }),
    }
    const withGuard = await createHarness({ sessionBudget: budget, protocolGuard: protocol })
    const body = await runTool(withGuard, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect(body.protocol).toMatchObject({ loop: "audit", writes: 2, audits: 1, warnedLoop: true })
    withGuard.dispose()

    const without = await createHarness({ sessionBudget: budget })
    const plain = await runTool(without, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect(plain).toHaveProperty("protocol", null)
    without.dispose()
  })
})

describe("protocol guard: incremental scans", () => {
  test("a root classification visits only its children, not every known session", async () => {
    const harness = await setup()
    await createAuditLoop(harness)
    for (let index = 0; index < 50; index += 1) {
      await harness.push(
        created(`ses_other_${index}`, {
          parentID: "ses_other_root",
          agent: "empiric",
          created: 100 + index,
        }),
      )
    }
    const before = harness.guard.diagnostics()
    await harness.push(terminal(harness.sessionID))
    const after = harness.guard.diagnostics()
    // Exactly the root's three children were examined; the 50 unrelated
    // sessions were never walked by updateLoop.
    expect(after.loopVisits - before.loopVisits).toBe(3)
    expect(after.sessions).toBe(54)
    expect(after.childLinks).toBe(53)
    expect(after.childLinks).toBeLessThan(after.sessions)
  })

  test("the artifact scan is cached for the next context and invalidated by an edit", async () => {
    let clock = 1_000_000
    const harness = await setup({ runtime: { artifactCacheTtlMs: 1000, now: () => clock } })
    await createAuditLoop(harness)
    harness.guard.recordWrite({
      sessionID: `${harness.sessionID}_fix`,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    const scanned = harness.guard.diagnostics()
    expect(scanned.artifactScans).toBe(1)
    expect(scanned.artifactCacheSize).toBe(1)

    // The next context re-validates the pending artifact warning within the TTL:
    // the directory signature is unchanged, so the cached scan is reused.
    clock += 100
    await harness.context(harness.sessionID)
    const cached = harness.guard.diagnostics()
    expect(cached.artifactScans).toBe(1)
    expect(cached.artifactCacheHits).toBeGreaterThanOrEqual(1)

    // Any edit invalidates the cached truth for that directory.
    harness.guard.recordWrite({
      sessionID: `${harness.sessionID}_fix`,
      agent: "fix-runner",
      action: "edit",
      resources: ["reports/metadata.md"],
      effect: "allow",
    })
    expect(harness.guard.diagnostics().artifactCacheSize).toBe(0)
  })

  test("session.deleted drops the session's cache entry and child links", async () => {
    const harness = await setup()
    await createAuditLoop(harness)
    harness.guard.recordWrite({
      sessionID: `${harness.sessionID}_fix`,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    expect(harness.guard.diagnostics().artifactCacheSize).toBe(1)
    await harness.push({ id: "ev-delete-root", type: "session.deleted", data: { sessionID: harness.sessionID } })
    const after = harness.guard.diagnostics()
    expect(after.artifactCacheSize).toBe(0)
    // The deleted root's child bucket is gone; children records remain until
    // their own delete events, but the loop index no longer points at them.
    expect(after.childLinks).toBe(0)
    expect(await harness.guard.snapshot(harness.sessionID)).toBeUndefined()
  })
})

describe("protocol guard: tail system note delivery", () => {
  async function withPendingLoopWarning(): Promise<SessionHarness> {
    const harness = await setup({ config: { artifactWarnings: false } })
    await harness.push(created(harness.sessionID))
    harness.guard.recordWrite({
      sessionID: harness.sessionID,
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    await harness.push(terminal(harness.sessionID))
    return harness
  }

  test("a warning rides as one tail system message and leaves system untouched", async () => {
    const harness = await withPendingLoopWarning()
    const system: { type: "text"; text: string }[] = [{ type: "text", text: "BASE-SYSTEM" }]
    const history = [
      { role: "user", content: [{ type: "text", text: "hello" }] },
      { role: "assistant", content: [{ type: "text", text: "earlier reply" }] },
    ]
    const messages: unknown[] = [...history]
    const tools = { read: { description: "read", input: { type: "object" } } }
    const systemSnapshot = structuredClone(system)
    const historySnapshot = structuredClone(history)
    const toolsSnapshot = structuredClone(tools)

    const delivered = await harness.context(harness.sessionID, { system, messages, tools })
    expect(delivered).toHaveLength(1)
    expect(delivered[0]).toContain("Protocol:")
    expect(system).toEqual(systemSnapshot)
    expect(messages).toHaveLength(3)
    // The last persisted message is cloned with an ephemeral cache hint on its
    // last text part; other history parts stay untouched and unmutated.
    expect(history).toEqual(historySnapshot)
    expect(messages[0]).toEqual(historySnapshot[0])
    expect(messages[1]).toEqual({
      ...historySnapshot[1],
      content: [{ ...historySnapshot[1].content[0], cache: { type: "ephemeral" } }],
    })
    expect(messages[1]).not.toBe(history[1])
    expect(tools).toEqual(toolsSnapshot)
    const tail = messages[2] as {
      role?: unknown
      content?: { type?: unknown; text?: unknown }[]
      metadata?: unknown
    }
    expect(tail.role).toBe("system")
    expect(tail.content).toHaveLength(1)
    expect(tail.content?.[0]?.type).toBe("text")
    expect(tail.content?.[0]?.text).toContain("Protocol:")
    expect(tail.metadata).toEqual({ "orchestrator.uni": "context-note" })
    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(true)
    expect(await harness.context(harness.sessionID)).toEqual([])
  })

  test("session-budget and protocol-guard notes share one tail system message", async () => {
    const harness = await withPendingLoopWarning()
    const budget = await createSessionBudget(
      harness.ctx,
      readSessionBudgetOptions({ sessionGuard: { hardPromptTokens: 0 } }, () => {}),
      "en",
    )
    try {
      const system: { type: "text"; text: string }[] = [{ type: "text", text: "BASE-SYSTEM" }]
      const history = [{ role: "user", content: [{ type: "text", text: "x".repeat(600_000) }] }]
      const messages: unknown[] = [...history]
      const delivered = await harness.context(harness.sessionID, { system, messages })
      expect(delivered).toHaveLength(2)
      expect(delivered[0]).toContain("Protocol:")
      expect(delivered[1]).toContain("[Session hygiene]")
      expect(messages).toHaveLength(2)
      expect(messages[0]).toEqual({
        ...history[0],
        content: [{ ...history[0].content[0], cache: { type: "ephemeral" } }],
      })
      const tail = messages[1] as {
        role?: unknown
        content?: { type?: unknown; text?: unknown }[]
        metadata?: unknown
      }
      expect(tail.role).toBe("system")
      expect(tail.metadata).toEqual({ "orchestrator.uni": "context-note" })
      expect(tail.content).toHaveLength(2)
      expect(tail.content?.[0]?.text).toContain("Protocol:")
      expect(tail.content?.[1]?.text).toContain("[Session hygiene]")
      expect(messages.filter((message) => (message as { role?: unknown }).role === "system")).toHaveLength(1)
    } finally {
      await budget.cleanup()
    }
  })

  test("frozen messages reject delivery, keep the warning pending and deliver it next context", async () => {
    const harness = await withPendingLoopWarning()
    const system: { type: "text"; text: string }[] = []
    const frozen = Object.freeze([]) as unknown as unknown[]

    expect(await harness.context(harness.sessionID, { system, messages: frozen })).toEqual([])
    // No fallback to system when messages exists but rejects the push.
    expect(system).toEqual([])
    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(false)

    const delivered = await harness.context(harness.sessionID)
    expect(delivered).toHaveLength(1)
    expect(delivered[0]).toContain("Protocol:")
    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(true)
  })

  test("a frozen legacy system rejects delivery, keeps the warning pending and delivers it next context", async () => {
    const harness = await withPendingLoopWarning()
    const frozen = Object.freeze([]) as unknown as { type: "text"; text: string }[]

    expect(await harness.context(harness.sessionID, { system: frozen, legacy: true })).toEqual([])
    expect(frozen).toEqual([])
    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(false)

    const system: { type: "text"; text: string }[] = []
    const delivered = await harness.context(harness.sessionID, { system, legacy: true })
    expect(delivered).toHaveLength(1)
    expect(delivered[0]).toContain("Protocol:")
    expect(system).toHaveLength(1)
    expect(system[0]?.type).toBe("text")
    expect(system[0]?.text).toContain("Protocol:")
    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(true)
  })

  test("modeOf gates context notes, write attribution, terminal classification and snapshots to full roots", async () => {
    let mode: "light" | "team" | "full" = "light"
    const harness = await setup({ runtime: { modeOf: () => mode } })
    await harness.push(created("ses_root"))
    await harness.guard.recordWrite({
      sessionID: "ses_root",
      agent: "fix-runner",
      action: "edit",
      resources: ["src/a.ts"],
      effect: "allow",
    })
    await harness.push(terminal("ses_root"))
    expect(await harness.guard.snapshot("ses_root")).toBeUndefined()

    mode = "full"
    await harness.guard.recordWrite({
      sessionID: "ses_root",
      agent: "fix-runner",
      action: "edit",
      resources: ["src/b.ts"],
      effect: "allow",
    })
    await harness.push(terminal("ses_root"))
    const fullSnapshot = await harness.guard.snapshot("ses_root")
    expect(fullSnapshot).toMatchObject({ writes: 1, loop: "none" })
    expect(fullSnapshot?.warnedLoop).toBe(false)

    // Light/team contexts do not consume or emit the pending warning; full does.
    mode = "light"
    expect(await harness.context("ses_root", { system: [], legacy: true })).toEqual([])
    mode = "team"
    expect(await harness.context("ses_root", { system: [], legacy: true })).toEqual([])
    mode = "full"
    expect(await harness.context("ses_root", { system: [], legacy: true })).toHaveLength(1)

    // A write observed while light/team is not attributed after returning to full.
    mode = "light"
    await harness.guard.recordWrite({
      sessionID: "ses_root",
      agent: "fix-runner",
      action: "edit",
      resources: ["src/c.ts"],
      effect: "allow",
    })
    mode = "team"
    await harness.guard.recordWrite({
      sessionID: "ses_root",
      agent: "fix-runner",
      action: "edit",
      resources: ["src/d.ts"],
      effect: "allow",
    })
    mode = "full"
    await harness.push(terminal("ses_root"))
    expect((await harness.guard.snapshot("ses_root"))?.writes).toBe(1)
    expect(await harness.guard.snapshot("ses_root")).toBeDefined()
    mode = "light"
    expect(await harness.guard.snapshot("ses_root")).toBeUndefined()
  })
})
