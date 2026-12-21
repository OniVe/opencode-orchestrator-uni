/**
 * Round-1 hardening tests (plugin-hardening review): event-consumer isolation
 * from a hung storage, concurrent persisted writes, delete/load races, late
 * index events after cleanup, bounded tool/setup waits, same-PID temp-root
 * sweep, malformed `session.list` answers and incremental per-root write
 * counters.
 *
 * Each test is written to fail on the pre-fix code: a hung consumer misses the
 * next event of another session, a racing instance resets `budgetStop`, an
 * in-flight load resurrects a deleted session, a late event is indexed after
 * cleanup, a hung storage hangs setup/tools, a stale same-PID root survives,
 * `{items:...}` is reported as an authoritative empty list and the diagnostics
 * counter for a root write scan is absent.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Plugin } from "@opencode/plugin"
import { registerKitCommands } from "../lib/commands"
import { EventJournal, JOURNAL_KEY_PREFIX } from "../lib/event-journal"
import { createProtocolGuard, DEFAULT_PROTOCOL_GUARD } from "../lib/protocol-guard"
import {
  createSessionBudget,
  DEFAULT_AUDIT_BUDGET,
  DEFAULT_COST_GUARD,
  DEFAULT_OUTPUT_ROOT_MAX_AGE_MS,
  DEFAULT_SESSION_GUARD,
  DEFAULT_TOOL_OUTPUT_GUARD,
  OUTPUT_ROOT_PREFIX,
  SESSION_STATE_KEY_PREFIX,
  type SessionBudget,
  type SessionBudgetConfig,
  sweepStaleOutputRoots,
} from "../lib/session-budget"
import { registerAuditTools, SESSION_INDEX_KEY, SessionIndex } from "../lib/tools"
import { createHarness, memoryStorage, runTool } from "./support/harness"

type HookCallback = (input: unknown) => unknown

/** Bounds the guard is required to keep; kept local so the pre-fix run still loads. */
const MAX_TRACKED_SESSIONS = 20_000
const MAX_WRITE_SESSIONS = 20_000

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const never = () => new Promise<never>(() => {})

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

async function waitFor(condition: () => boolean, what = "condition", timeoutMs = 1500): Promise<void> {
  for (let elapsed = 0; elapsed < timeoutMs; elapsed += 5) {
    if (condition()) {
      for (let tick = 0; tick < 4; tick += 1) await Promise.resolve()
      return
    }
    await sleep(5)
  }
  throw new Error(`${what} timed out`)
}

function budgetConfig(): SessionBudgetConfig {
  return {
    session: { ...DEFAULT_SESSION_GUARD },
    toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD },
    auditBudget: { ...DEFAULT_AUDIT_BUDGET },
    costGuard: { ...DEFAULT_COST_GUARD },
  }
}

/** Push-driven async iterable that ignores abort (the host is the test's to control). */
class EventStream {
  private readonly queue: unknown[] = []
  private waiting: ((value: IteratorResult<unknown>) => void) | null = null
  private closed = false
  pushed = 0
  consumed = 0

  push(event: unknown): void {
    this.pushed += 1
    this.deliver({ value: event, done: false })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.deliver({ value: undefined, done: true })
  }

  private deliver(result: IteratorResult<unknown>): void {
    const waiting = this.waiting
    if (waiting !== null) {
      this.waiting = null
      waiting(result)
      return
    }
    if (!result.done) this.queue.push(result.value)
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<unknown> {
    while (!this.closed || this.queue.length > 0) {
      if (this.queue.length > 0) {
        this.consumed += 1
        yield this.queue.shift() as unknown
        continue
      }
      const next = await new Promise<IteratorResult<unknown>>((resolve) => {
        this.waiting = resolve
      })
      if (next.done) return
      this.consumed += 1
      yield next.value
    }
  }
}

interface BudgetContext {
  readonly ctx: Plugin.Context
  readonly hooks: Map<string, HookCallback>
  readonly stream: EventStream
  readonly aborted: () => boolean
}

interface BudgetContextOptions {
  readonly events?: boolean
  readonly stream?: AsyncIterable<unknown>
  readonly sessionGet?: (input: { readonly sessionID: string }) => Promise<unknown>
  readonly sessionCompact?: (input: { readonly sessionID: string }) => Promise<unknown>
}

function budgetContext(
  storage: {
    get: (key: string) => Promise<unknown>
    set: (key: string, value: unknown) => Promise<void>
    remove: (key: string) => Promise<void>
  },
  options: BudgetContextOptions = {},
): BudgetContext {
  const hooks = new Map<string, HookCallback>()
  const events = new EventStream()
  let signal: AbortSignal | undefined
  const ctx: Record<string, unknown> = {
    location: { directory: process.cwd() },
    storage: { ...storage, scan: async () => ({ entries: [] }) },
    session: {
      hook: async (name: string, callback: HookCallback) => {
        hooks.set(`session.${name}`, callback)
        return { dispose: async () => {} }
      },
      ...(options.sessionGet === undefined ? {} : { get: options.sessionGet }),
      ...(options.sessionCompact === undefined ? {} : { compact: options.sessionCompact }),
    },
    tool: {
      hook: async (name: string, callback: HookCallback) => {
        hooks.set(`tool.${name}`, callback)
        return { dispose: async () => {} }
      },
    },
  }
  if (options.events !== false) {
    ctx.event = {
      subscribe: (request: { signal?: AbortSignal } | undefined) => {
        signal = request?.signal
        return options.stream ?? events
      },
    }
  }
  return {
    ctx: ctx as unknown as Plugin.Context,
    hooks,
    stream: events,
    aborted: () => signal?.aborted ?? false,
  }
}

/** A budget whose private root is removed by `cleanup` in `afterEach`. */
const liveBudgets: SessionBudget[] = []
async function startBudget(
  context: BudgetContext,
  config = budgetConfig(),
  journal?: EventJournal,
): Promise<SessionBudget> {
  const budget = await createSessionBudget(
    context.ctx,
    config,
    "en",
    () => {},
    journal === undefined ? {} : { journal },
  )
  liveBudgets.push(budget)
  return budget
}

afterEach(async () => {
  for (const budget of liveBudgets.splice(0)) await budget.cleanup()
})

function usageEvent(sessionID: string, messageID: string, costUsd = 0.5, input = 1000): Record<string, unknown> {
  return {
    type: "message.updated",
    data: {
      sessionID,
      info: {
        role: "assistant",
        id: messageID,
        cost: costUsd,
        tokens: { input, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
      },
    },
  }
}

function sessionFor(prefix: string): string {
  return `ses_${prefix}_${Math.random().toString(36).slice(2, 12)}`
}

// ---------------------------------------------------------------------------
// R1-1: the event consumer must never wait for storage.
// ---------------------------------------------------------------------------

describe("R1-1 event consumer isolation", () => {
  for (const hung of ["remove", "get", "set"] as const) {
    test(`a hung storage.${hung} does not stop the next event of another session`, async () => {
      const map = new Map<string, unknown>()
      let hang = false
      const storage = {
        get: async (key: string) => {
          if (hung === "get" && hang) await never()
          return map.get(key)
        },
        set: async (key: string, value: unknown) => {
          if (hung === "set" && hang) await never()
          map.set(key, value)
        },
        remove: async (key: string) => {
          if (hung === "remove" && hang) await never()
          map.delete(key)
        },
      }
      const unhandled: unknown[] = []
      const onUnhandled = (error: unknown) => {
        unhandled.push(error)
      }
      process.on("unhandledRejection", onUnhandled)
      try {
        const context = budgetContext(storage)
        // `set` is awaited only by the journal commit; without a journal the
        // consumer already writes counters fire-and-forget.
        const journal = hung === "set" ? new EventJournal(storage as unknown as Plugin.Context["storage"]) : undefined
        const budget = await startBudget(context, budgetConfig(), journal)
        const A = sessionFor("del")
        const B = sessionFor("other")
        const C = sessionFor("next")
        context.stream.push({ type: "session.created", data: { sessionID: A } })
        await waitFor(() => budget.tracked(A), "session A tracked")
        hang = true
        context.stream.push({ type: "session.deleted", data: { sessionID: A } })
        await waitFor(() => !budget.tracked(A), "session A deleted")
        if (journal === undefined) {
          context.stream.push(usageEvent(B, `msg_${B}`))
          const began = Date.now()
          await waitFor(() => budget.stats(B).usage.costUsd > 0, "session B usage")
          expect(Date.now() - began).toBeLessThan(500)
          expect(context.stream.consumed).toBe(3)
          expect(budget.tracked(B)).toBe(true)
          expect(budget.stats(B).usage.costUsd).toBeCloseTo(0.5)
        } else {
          // The compaction branch awaits `journal.append` on the pre-fix code:
          // the following event of session C must still be consumed.
          context.stream.push({
            type: "session.compaction.ended",
            data: { sessionID: B, id: `cmp_${B}` },
          })
          context.stream.push(usageEvent(C, `msg_${C}`))
          const began = Date.now()
          await waitFor(() => budget.stats(C).usage.costUsd > 0, "session C usage")
          expect(Date.now() - began).toBeLessThan(500)
          expect(context.stream.consumed).toBe(4)
          expect(budget.tracked(C)).toBe(true)
          expect(budget.stats(C).usage.costUsd).toBeCloseTo(0.5)
          expect(budget.stats(B).compactions).toBe(1)
        }
        const cleanupBegan = Date.now()
        await budget.cleanup()
        expect(Date.now() - cleanupBegan).toBeLessThan(5000)
        expect(unhandled).toEqual([])
      } finally {
        process.off("unhandledRejection", onUnhandled)
      }
    })
  }
})

// ---------------------------------------------------------------------------
// R1-2: concurrent persisted writes must not reset sticky counters.
// ---------------------------------------------------------------------------

describe("R1-2 concurrent persisted writes", () => {
  test("a stale second instance cannot reset budgetStop", async () => {
    const sessionID = sessionFor("race")
    const map = new Map<string, unknown>()
    const aEntered = deferred()
    const aGate = deferred()
    const bEntered = deferred()
    const bGate = deferred()
    let sets = 0
    const storage = {
      get: async (key: string) => map.get(key),
      set: async (key: string, value: unknown) => {
        sets += 1
        if (sets === 1) {
          aEntered.resolve()
          await aGate.promise
        } else if (sets === 2) {
          bEntered.resolve()
          await bGate.promise
        }
        map.set(key, value)
      },
      remove: async (key: string) => {
        map.delete(key)
      },
    }
    const contextA = budgetContext(storage)
    const contextB = budgetContext(storage)
    const budgetA = await startBudget(contextA)
    const budgetB = await startBudget(contextB)
    await budgetA.ensureLoaded?.(sessionID)
    await budgetB.ensureLoaded?.(sessionID)
    const contextHookA = contextA.hooks.get("session.context") as HookCallback
    const compactionHookB = contextB.hooks.get("session.compaction") as HookCallback

    // A crosses the hard budget; its write blocks inside storage.set.
    void contextHookA({
      sessionID,
      system: [{ type: "text", text: "x".repeat(800_001) }],
      messages: [],
    })
    await aEntered.promise
    // B writes its stale snapshot while A's write is in flight.
    void compactionHookB({ sessionID })
    const bStartedEarly = await Promise.race([bEntered.promise.then(() => true), sleep(150).then(() => false)])
    aGate.resolve()
    await sleep(40)
    bGate.resolve()
    await sleep(40)
    await Promise.all([budgetA.flush?.(), budgetB.flush?.()])

    const raw = map.get(`${SESSION_STATE_KEY_PREFIX}${sessionID}`) as { budgetStop?: boolean } | undefined
    expect(raw?.budgetStop).toBe(true)
    // A process-wide lock serializes the two read-merge-write cycles: B cannot
    // even start its read before A's cycle ends.
    expect(bStartedEarly).toBe(false)

    const reloadContext = budgetContext(storage)
    const reload = await startBudget(reloadContext)
    await reload.ensureLoaded?.(sessionID)
    expect(reload.stats(sessionID).budgetStop).toBe(true)
    expect(reload.stats(sessionID).persisted).toBe(true)
  })

  test("an unrepaired cross-process conflict marks the counters partial", async () => {
    const sessionID = sessionFor("conflict")
    // Another OS process keeps writing a stale (same v2 format) snapshot: every
    // `set` is lost, so the merge-retry can never make the stored document carry
    // `budgetStop`.
    const stale = { v: 2, outputPersisted: true, usage: {} }
    const storage = {
      get: async () => stale,
      set: async () => {},
      remove: async () => {},
    }
    const context = budgetContext(storage)
    const budget = await startBudget(context)
    await (context.hooks.get("session.context") as HookCallback)({
      sessionID,
      system: [{ type: "text", text: "x".repeat(800_001) }],
      messages: [],
    })
    await budget.flush?.()
    expect(budget.stats(sessionID).budgetStop).toBe(true)
    expect(budget.stats(sessionID).partial).toBe(true)
  })

  test("two journal instances appending at once keep both counts", async () => {
    const map = new Map<string, unknown>()
    const storage = memoryStorage(map)
    const first = new EventJournal(storage)
    const second = new EventJournal(storage)
    const sessionID = sessionFor("journal")
    await Promise.all([
      first.append(sessionID, { kind: "reminder", band: 1 }),
      second.append(sessionID, { kind: "reminder", band: 2 }),
    ])
    const snapshot = await first.read(sessionID)
    expect(snapshot.counts.reminder).toBe(2)
    expect(map.has(`${JOURNAL_KEY_PREFIX}${sessionID}`)).toBe(true)
  })

  test("two session-index instances merge their children instead of overwriting", async () => {
    const map = new Map<string, unknown>()
    const storage = memoryStorage(map)
    const first = new SessionIndex(storage, { flushDelayMs: 0 })
    const second = new SessionIndex(storage, { flushDelayMs: 0 })
    await first.ensureLoaded()
    await second.ensureLoaded()
    await first.record("ses_c1", "ses_parent")
    await first.flush()
    await second.record("ses_c2", "ses_parent")
    await second.flush()
    const document = map.get(SESSION_INDEX_KEY) as { children?: Record<string, string> } | undefined
    expect(document?.children).toEqual({ ses_c1: "ses_parent", ses_c2: "ses_parent" })
  })
})

// ---------------------------------------------------------------------------
// R1-3: a load in flight across `session.deleted` must not resurrect state.
// ---------------------------------------------------------------------------

describe("R1-3 delete/load race", () => {
  test("an in-flight ensureLoaded cannot resurrect a deleted session", async () => {
    const sessionID = sessionFor("delete")
    const stateKey = `${SESSION_STATE_KEY_PREFIX}${sessionID}`
    const map = new Map<string, unknown>()
    map.set(stateKey, {
      v: 1,
      instances: ["old"],
      budgetStop: true,
      usage: { costUsd: 9, hasNumbers: true, hasCost: true, source: "steps" },
    })
    let hang = false
    const gate = deferred()
    const storage = {
      get: async (key: string) => {
        const value = map.get(key)
        if (hang && key === stateKey) await gate.promise
        return value
      },
      set: async (key: string, value: unknown) => {
        map.set(key, value)
      },
      remove: async (key: string) => {
        map.delete(key)
      },
    }
    const context = budgetContext(storage)
    const budget = await startBudget(context)
    hang = true
    const load = budget.ensureLoaded?.(sessionID) ?? Promise.resolve()
    context.stream.push({ type: "session.deleted", data: { sessionID } })
    await waitFor(() => !budget.tracked(sessionID), "deleted")
    gate.resolve()
    await load
    expect(budget.tracked(sessionID)).toBe(false)
    expect(map.has(stateKey)).toBe(false)

    // A re-created session starts clean: the old state id is dropped, any
    // in-flight load is discarded by the generation check and no old counter
    // (budgetStop, usage) is merged back.
    context.stream.push({ type: "session.created", data: { sessionID } })
    await sleep(20)
    expect(budget.stats(sessionID).budgetStop).toBe(false)
    expect(budget.stats(sessionID).usage.costUsd).toBe(0)
    context.stream.push(usageEvent(sessionID, `msg_${sessionID}`, 0.1))
    await waitFor(() => budget.stats(sessionID).usage.costUsd > 0, "recreated usage")
    expect(budget.stats(sessionID).usage.costUsd).toBeCloseTo(0.1)
    expect(budget.stats(sessionID).budgetStop).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// R1-4: the index subscription must not outlive cleanup.
// ---------------------------------------------------------------------------

/** A stream whose single pending `next()` is resolved by the test after cleanup. */
function manualStream(): {
  readonly state: { resolveNext: ((result: IteratorResult<unknown>) => void) | undefined; nextCalls: number }
  readonly iterable: AsyncIterable<unknown>
} {
  const state: { resolveNext: ((result: IteratorResult<unknown>) => void) | undefined; nextCalls: number } = {
    resolveNext: undefined,
    nextCalls: 0,
  }
  const iterator: AsyncIterator<unknown> = {
    next: () => {
      state.nextCalls += 1
      return new Promise<IteratorResult<unknown>>((resolve) => {
        state.resolveNext = resolve
      })
    },
    return: async () => ({ value: undefined as unknown, done: true as const }),
  }
  return { state, iterable: { [Symbol.asyncIterator]: () => iterator } }
}

describe("R1-4 late index event after cleanup", () => {
  test("a host that ignores abort cannot index a session after unload", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "late-index-"))
    try {
      const map = new Map<string, unknown>()
      const storage = memoryStorage(map)
      const stream = manualStream()
      const index = new SessionIndex(storage, { flushDelayMs: 0 })
      const context = {
        location: { directory },
        storage,
        event: { subscribe: () => stream.iterable },
        session: { get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }) },
        tool: {
          transform: async (callback: (editor: unknown) => void) => {
            const tools = new Map<string, unknown>()
            callback({
              namespace: () => {},
              add: (tool: { name: string }) => tools.set(tool.name, tool),
              list: () => [...tools.values()],
              get: (id: string) => tools.get(id),
              update: () => {},
              remove: (id: string) => tools.delete(id),
            })
            return { dispose: async () => {} }
          },
        },
      } as unknown as Plugin.Context
      const cleanup = await registerAuditTools(context, { sessionIndex: index })
      await waitFor(() => stream.state.nextCalls > 0, "subscription started")
      await cleanup()
      const late = stream.state.resolveNext
      expect(late).toBeDefined()
      late?.({
        value: { type: "session.created", data: { sessionID: "ses_late", parentID: "ses_parent" } },
        done: false,
      })
      await sleep(120)
      expect(index.childrenOf("ses_parent")).toEqual([])
      expect(map.has(SESSION_INDEX_KEY)).toBe(false)
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------
// R1-5: bounded setup/tool waits with typed timeouts.
// ---------------------------------------------------------------------------

function toolContext(storage: {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown) => Promise<void>
  remove: (key: string) => Promise<void>
}): Plugin.Context {
  return {
    location: { directory: process.cwd() },
    storage: { ...storage, scan: async () => ({ entries: [] }) },
    session: {},
    tool: {
      transform: async (callback: (editor: unknown) => void) => {
        const tools = new Map<string, unknown>()
        callback({
          namespace: () => {},
          add: (tool: { name: string }) => tools.set(tool.name, tool),
          list: () => [...tools.values()],
          get: (id: string) => tools.get(id),
          update: () => {},
          remove: (id: string) => tools.delete(id),
        })
        return { dispose: async () => {} }
      },
    },
  } as unknown as Plugin.Context
}

describe("R1-5 bounded setup and tool waits", () => {
  test("registerAuditTools does not hang on a hung storage.get", async () => {
    const hung = {
      get: async () => never(),
      set: async () => {},
      remove: async () => {},
    }
    const outcome = await Promise.race([
      registerAuditTools(toolContext(hung), { timeoutMs: 250 }).then(() => "ok" as const),
      sleep(2000).then(() => "timeout" as const),
    ])
    expect(outcome).toBe("ok")
  })

  test("sessions returns E_TIMEOUT when session.list hangs", async () => {
    const harness = await createHarness({
      timeoutMs: 250,
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }),
        list: () => never(),
      },
    })
    try {
      const outcome = await Promise.race([
        runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" }).then((body) => ({ body })),
        sleep(2000).then(() => ({ body: undefined })),
      ])
      expect(outcome.body?.code).toBe("E_TIMEOUT")
    } finally {
      harness.dispose()
    }
  })

  test("session_stats returns a partial answer when the journal read hangs", async () => {
    const budgetContextValue = budgetContext({
      get: async () => undefined,
      set: async () => {},
      remove: async () => {},
    })
    const budget = await startBudget(budgetContextValue)
    // The journal reads through its own storage: replace it with a hung one.
    const journalStorage = {
      get: async () => never(),
      set: async () => {},
      remove: async () => {},
      scan: async () => ({ entries: [] }),
    }
    const journal = new EventJournal(journalStorage as unknown as Plugin.Context["storage"])
    const harness = await createHarness({
      timeoutMs: 250,
      sessionBudget: budget,
      journal,
      sessions: { get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }) },
    })
    try {
      const outcome = await Promise.race([
        runTool(harness, "orch_uni_session_stats", { sessionID: "ses_parent" }).then((body) => ({ body })),
        sleep(2000).then(() => ({ body: undefined })),
      ])
      expect(outcome.body?.ok).toBe(true)
      expect(outcome.body?.partial).toBe(true)
      expect(outcome.body?.timeouts).toContain("journal.read")
    } finally {
      harness.dispose()
    }
  })

  test("session_stats marks a timed-out counter load as partial", async () => {
    const budgetContextValue = budgetContext({
      get: async () => never(),
      set: async () => {},
      remove: async () => {},
    })
    const budget = await startBudget(budgetContextValue)
    const harness = await createHarness({
      timeoutMs: 250,
      sessionBudget: budget,
      sessions: { get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }) },
    })
    try {
      const outcome = await Promise.race([
        runTool(harness, "orch_uni_session_stats", { sessionID: "ses_parent" }).then((body) => ({ body })),
        sleep(3000).then(() => ({ body: undefined })),
      ])
      expect(outcome.body?.ok).toBe(true)
      expect(outcome.body?.partial).toBe(true)
      expect(outcome.body?.timeouts).toContain("session.load")
    } finally {
      harness.dispose()
    }
  })

  test("session_stats returns E_TIMEOUT when session.get hangs", async () => {
    const budgetContextValue = budgetContext({
      get: async () => undefined,
      set: async () => {},
      remove: async () => {},
    })
    const budget = await startBudget(budgetContextValue)
    const harness = await createHarness({
      timeoutMs: 250,
      sessionBudget: budget,
      sessions: { get: () => never() },
    })
    try {
      const outcome = await Promise.race([
        runTool(harness, "orch_uni_session_stats", { sessionID: "ses_parent" }).then((body) => ({ body })),
        sleep(2000).then(() => ({ body: undefined })),
      ])
      expect(outcome.body?.code).toBe("E_TIMEOUT")
    } finally {
      harness.dispose()
    }
  })

  test("registerKitCommands does not hang on a hung command.list", async () => {
    const context = {
      command: {
        list: () => never(),
        transform: async (callback: (editor: { add: (command: unknown) => void }) => void) => {
          callback({ add: () => {} })
          return { dispose: async () => {} }
        },
      },
      session: { prompt: async () => {} },
    } as unknown as Plugin.Context
    const outcome = await Promise.race([
      registerKitCommands(context, "en", undefined, { timeoutMs: 250 }).then(() => "ok" as const),
      sleep(2000).then(() => "timeout" as const),
    ])
    expect(outcome).toBe("ok")
  })

  test("registerKitCommands cleanup is bounded when registration.dispose hangs", async () => {
    const context = {
      command: {
        list: async () => ({ data: [] }),
        transform: async (callback: (editor: { add: (command: unknown) => void }) => void) => {
          callback({ add: () => {} })
          return { dispose: () => never() }
        },
      },
      session: { prompt: async () => {} },
    } as unknown as Plugin.Context
    const warnings: string[] = []
    const original = console.warn
    console.warn = (...args: unknown[]) => warnings.push(args.map(String).join(" "))
    try {
      const cleanup = await registerKitCommands(context, "en", undefined, { timeoutMs: 25 })
      const outcome = await Promise.race([
        Promise.resolve(cleanup()).then(() => "done" as const),
        sleep(1000).then(() => "timeout" as const),
      ])
      expect(outcome).toBe("done")
      expect(warnings.some((line) => line.includes("command") && line.includes("timed out"))).toBe(true)
    } finally {
      console.warn = original
    }
  })
})

// ---------------------------------------------------------------------------
// R1-6: the sweep keeps only the current root for this PID.
// ---------------------------------------------------------------------------

describe("R1-6 stale same-PID temp root", () => {
  test("a stale root of the current PID is removed, fresh ones are kept", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "sweep-samepid-"))
    try {
      const old = new Date(Date.now() - DEFAULT_OUTPUT_ROOT_MAX_AGE_MS - 3_600_000)
      const stale = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-leftover`)
      const current = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-current`)
      const fresh = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-fresh`)
      await mkdir(stale, { recursive: true })
      await mkdir(current, { recursive: true })
      await mkdir(fresh, { recursive: true })
      await utimes(stale, old, old)
      const result = await sweepStaleOutputRoots({ directory: base, currentRoot: current })
      expect(result.removed).toContain(path.basename(stale))
      expect(result.removed).not.toContain(path.basename(current))
      expect(result.removed).not.toContain(path.basename(fresh))
    } finally {
      await rm(base, { recursive: true, force: true })
    }
  })
})

// ---------------------------------------------------------------------------
// R1-7: a malformed session.list answer is not an authoritative empty list.
// ---------------------------------------------------------------------------

describe("R1-7 malformed session.list answer", () => {
  test("an {items} answer is a typed failure, not authoritative:true count:0", async () => {
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }),
        list: async () => ({ items: [{ id: "ses_child" }] }),
      },
    })
    try {
      const body = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
      expect(body.code).toBe("E_INTERNAL")
      expect(body.authoritative).toBeUndefined()
    } finally {
      harness.dispose()
    }
  })

  test("a data field of the wrong type is a typed failure too", async () => {
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }),
        list: async () => ({ data: "nope" }),
      },
    })
    try {
      const body = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
      expect(body.code).toBe("E_INTERNAL")
    } finally {
      harness.dispose()
    }
  })

  test("a well-formed empty page stays authoritative", async () => {
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }),
        list: async () => ({ data: [] }),
      },
    })
    try {
      const body = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
      expect(body.code).toBeUndefined()
      expect(body.authoritative).toBe(true)
      expect(body.count).toBe(0)
    } finally {
      harness.dispose()
    }
  })
})

// ---------------------------------------------------------------------------
// R1-8: per-root write totals are incremental, and the maps are bounded.
// ---------------------------------------------------------------------------

describe("R1-8 incremental per-root writes", () => {
  test("root writes are O(1) at 0/10k/40k unrelated write sessions", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "pg-writes-"))
    let seq = 0
    let release: ((result: IteratorResult<unknown>) => void) | undefined
    const context = {
      location: { directory },
      storage: memoryStorage(new Map()),
      session: {
        hook: async () => ({ dispose: async () => {} }),
        get: async ({ sessionID }: { sessionID: string }) => ({
          id: sessionID,
          agent: sessionID === "ses_root" ? "orchestrator" : "general",
          location: { directory },
        }),
        update: async () => {},
      },
      event: {
        subscribe: (request: { signal?: AbortSignal } | undefined) => {
          void request
          return {
            [Symbol.asyncIterator]() {
              return {
                next: () =>
                  new Promise<IteratorResult<unknown>>((resolve) => {
                    release = resolve
                  }),
              }
            },
          }
        },
      },
    } as unknown as Plugin.Context
    const guard = await createProtocolGuard(context, DEFAULT_PROTOCOL_GUARD, "en", () => {}, {
      artifactCacheTtlMs: 0,
    })
    const send = async (event: unknown): Promise<void> => {
      const next = release
      release = undefined
      next?.({ value: event, done: false })
      await sleep(5)
    }
    const created = (sessionID: string, parentID?: string, agent?: string) => ({
      id: `ev_${seq++}`,
      type: "session.created",
      created: 1,
      data: { sessionID, ...(parentID === undefined ? {} : { parentID }), ...(agent === undefined ? {} : { agent }) },
    })
    try {
      await send(created("ses_root", undefined, "orchestrator"))
      await send(created("ses_child", "ses_root", "general"))
      // A late parent link: the write is recorded before the parent is known.
      guard.recordWrite({
        sessionID: "ses_late",
        agent: "general",
        action: "edit",
        resources: [path.join(directory, "src-late.ts")],
        effect: "allow",
      })
      await send(created("ses_late", "ses_root", "general"))
      for (const [index, child] of ["ses_child", "ses_late"].entries()) {
        guard.recordWrite({
          sessionID: child,
          agent: "general",
          action: "edit",
          resources: [path.join(directory, `src-${index}.ts`)],
          effect: "allow",
        })
      }
      const classify = async (): Promise<void> => {
        await send({ id: `ev_${seq++}`, type: "session.idle", data: { sessionID: "ses_root" } })
        await waitFor(() => guard.diagnostics().loopVisits > 0, "classification")
        await sleep(10)
      }
      await classify()
      expect((await guard.snapshot("ses_root"))?.writes).toBe(3)
      expect(guard.diagnostics().writesEntries).toBeLessThanOrEqual(MAX_WRITE_SESSIONS)
      expect(guard.diagnostics().sessions).toBeLessThanOrEqual(MAX_TRACKED_SESSIONS)
      expect(guard.diagnostics().writesRootScanEntries).toBe(0)

      let index = 0
      const flood = (count: number): void => {
        for (let step = 0; step < count; step += 1, index += 1) {
          guard.recordWrite({
            sessionID: `ses_unrelated_${index}`,
            agent: "general",
            action: "edit",
            resources: [path.join(directory, `other-${index}.ts`)],
            effect: "allow",
          })
        }
      }
      flood(10_000)
      await classify()
      expect((await guard.snapshot("ses_root"))?.writes).toBe(3)
      expect(guard.diagnostics().writesRootScanEntries).toBe(0)
      expect(guard.diagnostics().writesEntries).toBeLessThanOrEqual(MAX_WRITE_SESSIONS)
      flood(30_000)
      const began = performance.now()
      await classify()
      const elapsed = performance.now() - began
      expect((await guard.snapshot("ses_root"))?.writes).toBe(3)
      expect(guard.diagnostics().writesRootScanEntries).toBe(0)
      expect(guard.diagnostics().writesEntries).toBeLessThanOrEqual(MAX_WRITE_SESSIONS)
      // A classification must not iterate every write session; the loose wall
      // bound only catches a gross regression (the counter above is the witness).
      expect(elapsed).toBeLessThan(500)
    } finally {
      await guard.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
