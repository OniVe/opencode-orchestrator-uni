/**
 * Session-budget hooks: the protocol is enforced where it is safe and merely
 * observed everywhere else.
 *
 * The tests exercise the hooks with a fake plugin context, because the live host
 * is not available in unit tests: a context request over the token budget gets
 * one reminder per band, a completed compaction is counted and reported on the
 * next request, a failed one only increments `compactionFailures`, and a large
 * tool result is capped with the full text written to a temp file. The
 * `orch_uni_session_stats` tool is checked through the shared tools harness,
 * including the `E_UNAVAILABLE` and `E_NOT_FOUND` paths.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Plugin } from "@opencode/plugin"
import {
  CACHE_COLD_MISS_DEFAULTS,
  evaluateMinWarmHitGate,
  stepCacheMetrics,
  summarizeCacheSteps,
  summarizeSteadyTurns,
} from "../lib/cache-metrics"
import { appendContextNotes, appendSystemNote } from "../lib/context-notes"
import { EventJournal } from "../lib/event-journal"
import {
  AUDIT_HOST_AGENTS,
  asyncIteratorOf,
  classifyHardStopTool,
  closeIteratorQuietly,
  coldMissLimitReached,
  compactionLimitReached,
  DEFAULT_AUDIT_BUDGET,
  DEFAULT_COST_GUARD,
  DEFAULT_OUTPUT_ROOT_MAX_AGE_MS,
  DEFAULT_SESSION_GUARD,
  DEFAULT_TOOL_OUTPUT_GUARD,
  estimateTokens,
  estimateToolsTokens,
  formatThreshold,
  MAX_CAPPED_OUTPUT_PATHS,
  MAX_SLICE_MEMBERS,
  matchesToolPattern,
  OUTPUT_ROOT_PREFIX,
  readSessionBudgetOptions,
  SESSION_STATE_KEY_PREFIX,
  type SessionBudget,
  type SessionBudgetConfig,
  type SessionBudgetCounters,
  type SessionBudgetReport,
  type SessionTreeLookup,
  createSessionBudget as startSessionBudget,
  sweepStaleOutputRoots,
  toolInputChars,
  toolResultText,
} from "../lib/session-budget"
import { mergePersistedDocuments, parsePersistedState } from "../lib/session-budget-persist"
import { MAX_SESSION_INDEX_ENTRIES } from "../lib/tools"
import { SOURCE_ROOTS } from "../lib/write-guard"
import { createHarness, memoryStorage, runTool } from "./support/harness"

type HookCallback = (input: unknown) => unknown

/** Push-driven async iterable: events are yielded as they are pushed. */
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

interface BudgetHarness {
  readonly ctx: Plugin.Context
  readonly hooks: Map<string, HookCallback>
  readonly disposed: string[]
  readonly events: EventStream
  readonly storage: Map<string, unknown>
  readonly subscribed: () => boolean
  readonly aborted: () => boolean
}

interface BudgetHarnessOptions {
  readonly events?: boolean
  readonly workspace?: string
  /** Replace the push stream (a stream that ends or throws). */
  readonly stream?: AsyncIterable<unknown>
  /** Make every hook registration throw. */
  readonly failingHooks?: boolean
  /** Make only the hard-stop `tool.execute.before` registration throw. */
  readonly failingBeforeHook?: boolean
  /** Omit the whole `ctx.tool` domain (note-only host). */
  readonly noToolHooks?: boolean
  /** `ctx.session.get` for the terminal usage fallback. */
  readonly sessionGet?: (input: { readonly sessionID: string }) => Promise<unknown>
  /** `ctx.session.compact` for the soft-threshold auto-compaction path. */
  readonly sessionCompact?: (input: { readonly sessionID: string }) => Promise<unknown>
  /** Reuse an existing storage map (reload/session.deleted tests). */
  readonly storage?: Map<string, unknown>
  /** `ctx.mcp.list()` server names (hard-stop MCP prefix detection). */
  readonly mcpServers?: readonly string[]
}

function createBudgetHarness(options: BudgetHarnessOptions = {}): BudgetHarness {
  const hooks = new Map<string, HookCallback>()
  const disposed: string[] = []
  const events = new EventStream()
  const storage = options.storage ?? new Map<string, unknown>()
  let subscribed = false
  let signal: AbortSignal | undefined
  const ctx: Record<string, unknown> = {
    location: { directory: options.workspace ?? process.cwd() },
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
    session: {
      hook: async (name: string, callback: HookCallback) => {
        if (options.failingHooks === true) throw new Error("hook registration failed")
        hooks.set(`session.${name}`, callback)
        return {
          dispose: async () => {
            disposed.push(`session.${name}`)
          },
        }
      },
      ...(options.sessionGet === undefined ? {} : { get: options.sessionGet }),
      ...(options.sessionCompact === undefined ? {} : { compact: options.sessionCompact }),
    },
  }
  if (options.noToolHooks !== true) {
    ctx.tool = {
      hook: async (name: string, callback: HookCallback) => {
        if (options.failingHooks === true) throw new Error("hook registration failed")
        if (options.failingBeforeHook === true && name === "execute.before") {
          throw new Error("execute.before is not supported")
        }
        hooks.set(`tool.${name}`, callback)
        return {
          dispose: async () => {
            disposed.push(`tool.${name}`)
          },
        }
      },
    }
  }
  if (options.mcpServers !== undefined) {
    ctx.mcp = {
      list: async () => ({ data: options.mcpServers!.map((name) => ({ name })) }),
    }
  }
  if (options.events === true || options.stream !== undefined) {
    ctx.event = {
      subscribe: (requestOptions?: { signal?: AbortSignal }) => {
        subscribed = true
        signal = requestOptions?.signal
        requestOptions?.signal?.addEventListener("abort", () => events.close())
        return options.stream ?? events
      },
    }
  }
  return {
    ctx: ctx as unknown as Plugin.Context,
    hooks,
    disposed,
    events,
    storage,
    subscribed: () => subscribed,
    aborted: () => signal?.aborted ?? false,
  }
}

/** Wait until every pushed event was consumed by the subscription loop. */
async function drain(harness: BudgetHarness): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (harness.events.pushed > 0 && harness.events.consumed === harness.events.pushed) {
      for (let tick = 0; tick < 4; tick += 1) await Promise.resolve()
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error("event drain timed out")
}

/** Poll a condition while the subscription loop runs. */
async function waitFor(condition: () => boolean, what = "condition"): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) {
      for (let tick = 0; tick < 4; tick += 1) await Promise.resolve()
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  throw new Error(`${what} timed out`)
}

/** Unique per run: a crashed earlier run must not turn the next one into a retry. */
function sessionFor(prefix: string): string {
  return `ses_${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`
}

/**
 * Every budget owns a private temp root. The wrapper registers it for cleanup so
 * a test that fails before its own `cleanup()` still leaves no files under
 * `%TEMP%`; `cleanup` is idempotent by contract.
 */
const liveBudgets: SessionBudget[] = []

async function createSessionBudget(...args: Parameters<typeof startSessionBudget>): Promise<SessionBudget> {
  const budget = await startSessionBudget(...args)
  liveBudgets.push(budget)
  return budget
}

afterEach(async () => {
  for (const budget of liveBudgets.splice(0)) await budget.cleanup()
})

/**
 * A stream that fails on its first read: an async iterable, not a generator, so
 * the "no yield" lint rule does not reject a deliberately broken stream.
 */
function failingStream(message: string): AsyncIterable<unknown> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<unknown> {
      return { next: () => Promise.reject(new Error(message)) }
    },
  }
}

/** A stream that ends before its first event. */
const emptyStream: AsyncIterable<unknown> = {
  [Symbol.asyncIterator](): AsyncIterator<unknown> {
    return { next: async () => ({ done: true, value: undefined }) }
  },
}

function config(overrides: Partial<SessionBudgetConfig> = {}): SessionBudgetConfig {
  return {
    session: { ...DEFAULT_SESSION_GUARD, ...overrides.session },
    toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, ...overrides.toolOutput },
    auditBudget: { ...DEFAULT_AUDIT_BUDGET, ...overrides.auditBudget },
    costGuard: { ...DEFAULT_COST_GUARD, ...overrides.costGuard },
  }
}

/** A context request with `chars` text characters in one user message. */
function contextInput(sessionID: string, chars: number) {
  return {
    sessionID,
    system: [] as { type: "text"; text: string }[],
    messages: [{ role: "user", content: [{ type: "text", text: "x".repeat(chars) }] }],
  }
}

/** Text parts of the transient tail `role:"system"` messages appended by the context hook. */
function contextNotes(input: { readonly messages?: unknown }): string[] {
  if (!Array.isArray(input.messages)) return []
  return input.messages.flatMap((message): string[] => {
    const entry = message as { readonly role?: unknown; readonly content?: unknown } | null | undefined
    if (entry?.role !== "system" || !Array.isArray(entry.content)) return []
    return entry.content
      .map((part) => (part as { readonly text?: unknown } | null | undefined)?.text)
      .filter((text): text is string => typeof text === "string")
  })
}

/** The compaction hook payload: `result` is the mutable field the host applies. */
function compactionInput(sessionID: string) {
  return {
    sessionID,
    system: [] as { type: "text"; text: string }[],
    messages: [] as unknown[],
    result: undefined as { summary: string; metadata?: Record<string, unknown> } | undefined,
  }
}

/** Write a checkpoint into a temp session directory; the mtime defaults to now. */
async function writeCheckpoint(directory: string, relative: string, content: string): Promise<string> {
  const absolute = path.join(directory, relative)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, content, "utf8")
  return absolute
}

function toolCall(
  sessionID: string,
  id: string,
  tool: string,
  result: Record<string, unknown>,
  status = "completed",
  toolInput: unknown = {},
) {
  return {
    tool,
    sessionID,
    agent: "build",
    messageID: "msg",
    id,
    input: toolInput,
    status,
    result,
    ...(status === "completed" ? {} : { error: { message: "boom" } }),
  }
}

describe("options", () => {
  test("defaults are used when no options are given", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(undefined, (message) => warnings.push(message))
    // Literal values, not the exported constant: a changed default must fail here.
    expect(parsed.session.promptTokensSoft).toBe(150_000)
    expect(parsed.session.maxCompactions).toBe(1)
    expect(parsed.toolOutput.maxChars).toBe(20_000)
    expect(parsed.auditBudget.softToolCalls).toBe(150)
    expect(parsed.costGuard.maxColdMisses).toBe(3)
    expect(warnings).toEqual([])
  })

  test("valid overrides are applied; head is clamped to maxChars; compaction count is floored", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      {
        sessionGuard: { promptTokensSoft: 1000, maxCompactions: 1.9 },
        toolOutputGuard: { maxChars: 500, headChars: 900, tools: ["shell"] },
      },
      (message) => warnings.push(message),
    )
    expect(parsed.session.promptTokensSoft).toBe(1000)
    expect(parsed.session.maxCompactions).toBe(1)
    expect(parsed.toolOutput.maxChars).toBe(500)
    expect(parsed.toolOutput.headChars).toBe(500)
    expect(parsed.toolOutput.tools).toEqual(["shell"])
    expect(warnings).toEqual([])
  })

  test("hardPromptTokens defaults to 200k, accepts 0, and invalid values warn", () => {
    const defaults = readSessionBudgetOptions(undefined, () => {})
    expect(defaults.session.hardPromptTokens).toBe(200_000)

    const warnings: string[] = []
    const parsed = readSessionBudgetOptions({ sessionGuard: { hardPromptTokens: 120_000 } }, (message) =>
      warnings.push(message),
    )
    expect(parsed.session.hardPromptTokens).toBe(120_000)
    expect(warnings).toEqual([])

    const zero = readSessionBudgetOptions({ sessionGuard: { hardPromptTokens: 0 } }, () => {})
    expect(zero.session.hardPromptTokens).toBe(0)

    const invalid: string[] = []
    const fallback = readSessionBudgetOptions({ sessionGuard: { hardPromptTokens: -1 } }, (message) =>
      invalid.push(message),
    )
    expect(fallback.session.hardPromptTokens).toBe(200_000)
    expect(invalid).toHaveLength(1)
    expect(invalid[0]).toContain("options.sessionGuard.hardPromptTokens")
  })

  test("invalid fields fall back with a warning instead of failing setup", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      { sessionGuard: { enabled: "yes", promptTokensSoft: -1, maxCompactions: "two" } },
      (message) => warnings.push(message),
    )
    expect(parsed.session.enabled).toBe(DEFAULT_SESSION_GUARD.enabled)
    expect(parsed.session.promptTokensSoft).toBe(DEFAULT_SESSION_GUARD.promptTokensSoft)
    expect(parsed.session.maxCompactions).toBe(DEFAULT_SESSION_GUARD.maxCompactions)
    expect(warnings).toHaveLength(3)
  })

  test("a non-object guard section is reported and replaced by defaults", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions({ sessionGuard: true, toolOutputGuard: "on" }, (message) =>
      warnings.push(message),
    )
    expect(parsed).toEqual(config())
    expect(warnings).toHaveLength(2)
  })

  test("tool names are normalized and protected names are dropped with a warning", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      { toolOutputGuard: { tools: [" SHELL ", "shell", "", "read", "orch_uni_session_stats", "webfetch"] } },
      (message) => warnings.push(message),
    )
    expect(parsed.toolOutput.tools).toEqual(["shell", "webfetch"])
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toContain("read")
    expect(warnings[1]).toContain("orch_uni_session_stats")
  })

  test("a namespace prefix is stripped from configured and runtime tool names", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      { toolOutputGuard: { tools: ["functions.SHELL", "orch_uni.session_stats"] } },
      (message) => warnings.push(message),
    )
    expect(parsed.toolOutput.tools).toEqual(["shell"])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("orch_uni.session_stats")
    expect(warnings[0]).toContain("protected")
  })

  test("a namespace-less kit tool name is refused with a warning", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      {
        toolOutputGuard: {
          tools: ["session_stats", "sessions", "snapshot", "context_lint", "validate_report", "shell"],
        },
      },
      (message) => warnings.push(message),
    )
    // Every kit segment is dropped; the ordinary tool survives.
    expect(parsed.toolOutput.tools).toEqual(["shell"])
    expect(warnings).toHaveLength(5)
    expect(warnings.every((line) => line.includes("kit tool"))).toBe(true)
  })

  test("an all-empty or explicit empty tools list disables capping with a warning", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions({ toolOutputGuard: { tools: ["", "  ", "\t"] } }, (message) =>
      warnings.push(message),
    )
    expect(parsed.toolOutput.tools).toEqual([])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("capping is disabled")

    const explicit: string[] = []
    const empty = readSessionBudgetOptions({ toolOutputGuard: { tools: [] } }, (message) => explicit.push(message))
    expect(empty.toolOutput.tools).toEqual([])
    expect(explicit).toHaveLength(1)
    expect(explicit[0]).toContain("the list is empty")
  })

  test("a hostile option value is formatted without throwing", () => {
    const warnings: string[] = []
    const hostile = {
      toJSON() {
        throw new Error("toJSON exploded")
      },
      toString() {
        throw new Error("toString exploded")
      },
    }
    const parsed = readSessionBudgetOptions(
      {
        sessionGuard: { enabled: hostile },
        toolOutputGuard: { tools: [hostile, "shell"] },
      },
      (message) => warnings.push(message),
    )
    expect(parsed.session.enabled).toBe(DEFAULT_SESSION_GUARD.enabled)
    expect(parsed.toolOutput.tools).toEqual(DEFAULT_TOOL_OUTPUT_GUARD.tools)
    expect(warnings.filter((line) => line.includes("[unserializable]"))).toHaveLength(2)
  })

  test("BigInt and cyclic option values do not break parsing", () => {
    const warnings: string[] = []
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const parsed = readSessionBudgetOptions(
      {
        sessionGuard: { enabled: cyclic, promptTokensSoft: 10n, maxCompactions: 10n },
        toolOutputGuard: { enabled: cyclic, tools: cyclic, maxChars: 10n, headChars: 10n },
      },
      (message) => warnings.push(message),
    )
    expect(parsed).toEqual(config())
    expect(warnings).toHaveLength(7)
    expect(warnings.every((line) => line.includes("options."))).toBe(true)
  })

  test("audit budget defaults, agent normalization and the upper clamp", () => {
    const parsed = readSessionBudgetOptions(undefined, () => {})
    expect(parsed.auditBudget).toEqual(DEFAULT_AUDIT_BUDGET)

    const warnings: string[] = []
    const overridden = readSessionBudgetOptions(
      { auditBudget: { softToolCalls: 500, agents: [" audit-empiric ", "invariant-d", "empiric", ""] } },
      (message) => warnings.push(message),
    )
    expect(overridden.auditBudget).toEqual({
      enabled: true,
      softToolCalls: 500,
      agents: ["empiric", "invariant"],
      includeHostAgents: false,
    })
    expect(warnings).toEqual([])

    const clamped = readSessionBudgetOptions({ auditBudget: { softToolCalls: 5000 } }, (message) =>
      warnings.push(message),
    )
    expect(clamped.auditBudget.softToolCalls).toBe(2000)
    expect(warnings).toEqual([])
  })

  test("invalid audit budget fields fall back with warnings; an empty list disables", () => {
    const warnings: string[] = []
    const invalid = readSessionBudgetOptions(
      { auditBudget: { enabled: "on", softToolCalls: 10, agents: "empiric" } },
      (message) => warnings.push(message),
    )
    expect(invalid.auditBudget).toEqual(DEFAULT_AUDIT_BUDGET)
    expect(warnings).toHaveLength(3)

    const emptyWarnings: string[] = []
    const empty = readSessionBudgetOptions({ auditBudget: { agents: [] } }, (message) => emptyWarnings.push(message))
    expect(empty.auditBudget.enabled).toBe(false)
    expect(empty.auditBudget.agents).toEqual([])
    expect(emptyWarnings).toHaveLength(1)
    expect(emptyWarnings[0]).toContain("disabled")

    const nonObjectWarnings: string[] = []
    const fallback = readSessionBudgetOptions({ auditBudget: true }, (message) => nonObjectWarnings.push(message))
    expect(fallback.auditBudget).toEqual(DEFAULT_AUDIT_BUDGET)
    expect(nonObjectWarnings).toHaveLength(1)
  })

  test("cost guard defaults, overrides and ignored unknown keys", () => {
    const defaults = readSessionBudgetOptions(undefined, () => {})
    expect(defaults.costGuard).toEqual(DEFAULT_COST_GUARD)

    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      {
        costGuard: {
          enabled: false,
          coldMissInputTokens: 50_000,
          coldMissCacheTokens: 1000,
          coldMissPromptTokens: 60_000,
          maxColdMisses: 2.9,
          maxColdCostUsd: 0.1,
          unknownKey: "ignored",
        },
      },
      (message) => warnings.push(message),
    )
    expect(parsed.costGuard).toEqual({
      enabled: false,
      coldMissInputTokens: 50_000,
      coldMissCacheTokens: 1000,
      coldMissPromptTokens: 60_000,
      maxColdMisses: 2,
      maxColdCostUsd: 0.1,
    })
    expect(warnings).toEqual([])
  })

  test("invalid cost guard fields fall back with warnings", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      {
        costGuard: {
          enabled: "yes",
          coldMissInputTokens: -1,
          coldMissCacheTokens: "many",
          coldMissPromptTokens: null,
          maxColdMisses: -2,
          maxColdCostUsd: "cheap",
        },
      },
      (message) => warnings.push(message),
    )
    expect(parsed.costGuard).toEqual(DEFAULT_COST_GUARD)
    expect(warnings).toHaveLength(6)

    const nonObjectWarnings: string[] = []
    const fallback = readSessionBudgetOptions({ costGuard: true }, (message) => nonObjectWarnings.push(message))
    expect(fallback.costGuard).toEqual(DEFAULT_COST_GUARD)
    expect(nonObjectWarnings).toHaveLength(1)
  })

  test("cold-miss limits are inclusive and 0 disables one trigger", () => {
    expect(coldMissLimitReached(DEFAULT_COST_GUARD, { count: 3, costUsd: 0 })).toBe(true)
    expect(coldMissLimitReached(DEFAULT_COST_GUARD, { count: 2, costUsd: 0.05 })).toBe(true)
    expect(coldMissLimitReached(DEFAULT_COST_GUARD, { count: 2, costUsd: 0.049 })).toBe(false)
    expect(coldMissLimitReached({ ...DEFAULT_COST_GUARD, maxColdMisses: 0 }, { count: 99, costUsd: 0 })).toBe(false)
    expect(coldMissLimitReached({ ...DEFAULT_COST_GUARD, maxColdCostUsd: 0 }, { count: 0, costUsd: 99 })).toBe(false)
  })
})

describe("estimateTokens", () => {
  test("walks arrays and objects and counts text characters", () => {
    expect(estimateTokens("12345")).toBe(2)
    // Object keys (`type`, `role`, …) are counted too: 33 + 4 chars ≈ 11 tokens.
    expect(estimateTokens([{ type: "text", text: "x".repeat(33) }])).toBe(11)
  })

  test("does not loop on a repeated object", () => {
    const shared = { text: "abcd" }
    expect(estimateTokens([shared, shared])).toBe(1)
  })
})

function auditToolCall(sessionID: string, agent: string, tool = "read") {
  return {
    tool,
    sessionID,
    agent,
    messageID: "msg",
    id: randomUUID(),
    input: {},
    status: "completed",
    result: { content: "ok" },
  }
}

async function callAuditTools(hook: HookCallback, sessionID: string, agent: string, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) await hook(auditToolCall(sessionID, agent))
}

describe("audit budget", () => {
  test("warns once at the soft threshold: 149 quiet, 150 warns, 151 does not repeat", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const tool = harness.hooks.get("tool.execute.after") as HookCallback
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("audit_threshold")

    await callAuditTools(tool, s, "empiric", 149)
    const before = contextInput(s, 100)
    await context(before)
    expect(contextNotes(before)).toHaveLength(0)

    await callAuditTools(tool, s, "empiric", 1)
    const at = contextInput(s, 100)
    await context(at)
    expect(contextNotes(at)).toHaveLength(1)
    expect(contextNotes(at)[0]).toContain("[Бюджет аудита]")
    expect(contextNotes(at)[0]).toContain("150")
    expect(contextNotes(at)[0]).toContain("not_verified")
    expect(contextNotes(at)[0]!.length).toBeLessThanOrEqual(300)

    await callAuditTools(tool, s, "empiric", 1)
    const after = contextInput(s, 100)
    await context(after)
    expect(contextNotes(after)).toHaveLength(0)
    expect(budget.stats(s).toolCalls).toBe(151)
    expect(budget.stats(s).reminders).toBe(1)
  })

  test("agent names normalize; fix-runner, meta and build never get the note", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        auditBudget: { ...DEFAULT_AUDIT_BUDGET, agents: ["audit-empiric", "invariant-d", "invariant"] },
      }),
      "en",
    )
    const tool = harness.hooks.get("tool.execute.after") as HookCallback
    const context = harness.hooks.get("session.context") as HookCallback

    const prefixed = sessionFor("audit_prefixed")
    await callAuditTools(tool, prefixed, "audit-empiric", 150)
    const first = contextInput(prefixed, 100)
    await context(first)
    expect(contextNotes(first)).toHaveLength(1)
    expect(contextNotes(first)[0]).toContain("[Audit budget]")
    expect(contextNotes(first)[0]).toContain("not_verified")

    const suffixed = sessionFor("audit_suffixed")
    await callAuditTools(tool, suffixed, "AUDIT-invariant-d", 150)
    const second = contextInput(suffixed, 100)
    await context(second)
    expect(contextNotes(second)).toHaveLength(1)

    for (const agent of ["fix-runner", "meta", "build"]) {
      const other = sessionFor("audit_other")
      await callAuditTools(tool, other, agent, 160)
      const quiet = contextInput(other, 100)
      await context(quiet)
      expect(contextNotes(quiet), agent).toHaveLength(0)
    }
    expect(budget.stats(prefixed).reminders).toBe(1)
  })

  test("a disabled audit budget never queues a note", async () => {
    const harness = createBudgetHarness()
    await createSessionBudget(harness.ctx, config({ auditBudget: { ...DEFAULT_AUDIT_BUDGET, enabled: false } }), "en")
    const tool = harness.hooks.get("tool.execute.after") as HookCallback
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("audit_disabled")

    await callAuditTools(tool, s, "empiric", 160)
    const input = contextInput(s, 100)
    await context(input)
    expect(contextNotes(input)).toHaveLength(0)
  })

  test("the note is delivered even when sessionGuard is disabled", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, enabled: false } }),
      "ru",
    )
    const tool = harness.hooks.get("tool.execute.after") as HookCallback
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("audit_guard_off")

    await callAuditTools(tool, s, "invariant", 150)
    const input = contextInput(s, 600_000)
    await context(input)
    expect(contextNotes(input)).toHaveLength(1)
    expect(contextNotes(input)[0]).toContain("[Бюджет аудита]")
    expect(budget.stats(s).band).toBe(0)
  })
})

interface UsageFixture {
  readonly cost?: number | null
  readonly input?: number
  readonly output?: number
  readonly reasoning?: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
  readonly role?: string
  /** Replace the whole tokens block (a build without usage, or a hostile value). */
  readonly tokens?: unknown
}

/** One synthetic assistant `message.updated` event (cumulative usage of the message). */
function usageEvent(sessionID: string, id: string, usage: UsageFixture = {}) {
  return {
    type: "message.updated",
    data: {
      sessionID,
      info: {
        id,
        role: usage.role ?? "assistant",
        cost: usage.cost ?? 0,
        tokens:
          usage.tokens !== undefined
            ? usage.tokens
            : {
                input: usage.input ?? 0,
                output: usage.output ?? 0,
                reasoning: usage.reasoning ?? 0,
                cache: { read: usage.cacheRead ?? 0, write: usage.cacheWrite ?? 0 },
              },
        modelID: "deepseek-flash",
        providerID: "deepseek",
        agent: "build",
        variant: "max",
      },
    },
  }
}

/** One synthetic V2 `session.step.ended`/`session.step.failed` payload (cumulative per message). */
function stepEvent(
  sessionID: string,
  id: string,
  usage: UsageFixture = {},
  type: "session.step.ended" | "session.step.failed" = "session.step.ended",
) {
  const data: Record<string, unknown> = {
    sessionID,
    assistantMessageID: id,
    finish: type === "session.step.ended" ? "stop" : "content-filter",
  }
  if (usage.cost !== null) data.cost = usage.cost ?? 0
  if (usage.tokens === null) {
    data.error = { type: "api", message: "boom" }
  } else {
    data.tokens =
      usage.tokens !== undefined
        ? usage.tokens
        : {
            input: usage.input ?? 0,
            output: usage.output ?? 0,
            reasoning: usage.reasoning ?? 0,
            cache: { read: usage.cacheRead ?? 0, write: usage.cacheWrite ?? 0 },
          }
  }
  return { type, data }
}

/** One synthetic V2 `session.usage.updated` cumulative session aggregate. */
function usageUpdatedEvent(sessionID: string, usage: UsageFixture = {}) {
  const data: Record<string, unknown> = { sessionID }
  if (usage.cost !== null) data.cost = usage.cost ?? 0
  if (usage.tokens !== null) {
    data.tokens =
      usage.tokens !== undefined
        ? usage.tokens
        : {
            input: usage.input ?? 0,
            output: usage.output ?? 0,
            reasoning: usage.reasoning ?? 0,
            cache: { read: usage.cacheRead ?? 0, write: usage.cacheWrite ?? 0 },
          }
  }
  return { type: "session.usage.updated", data }
}

/** One synthetic terminal event (`session.idle` by default). */
function terminalEvent(sessionID: string, type = "session.idle") {
  return { type, data: { sessionID } }
}

describe("cost telemetry", () => {
  test("cache metrics: step classification and summary separate warm and cold", () => {
    expect(CACHE_COLD_MISS_DEFAULTS).toEqual({
      coldMissInputTokens: 130_000,
      coldMissCacheTokens: 20_000,
      coldMissPromptTokens: 150_000,
    })
    const empty = summarizeCacheSteps([])
    expect(empty).toEqual({
      steps: 0,
      promptTokens: 0,
      freshInput: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      costUsd: 0,
      hitRate: 0,
      warmHitRate: 0,
      coldMisses: 0,
      coldMissInputTokens: 0,
    })

    // Absent cacheRead is never cold, even with a huge fresh prompt; cacheWrite counts as fresh.
    const noCache = stepCacheMetrics({ input: 200_000, output: 5 })
    expect(noCache.cacheRead).toBeUndefined()
    expect(noCache.fresh).toBe(200_000)
    expect(noCache.prompt).toBe(200_000)
    expect(noCache.cold).toBe(false)
    const writeHeavy = stepCacheMetrics({ input: 100_000, cacheWrite: 60_000, cacheRead: 1000 })
    expect(writeHeavy.fresh).toBe(160_000)
    expect(writeHeavy.prompt).toBe(161_000)
    expect(writeHeavy.cold).toBe(true)

    // Custom thresholds are honored; hostile numbers are sanitized.
    expect(
      stepCacheMetrics(
        { input: 1000, cacheRead: 0 },
        { coldMissInputTokens: 1000, coldMissCacheTokens: 0, coldMissPromptTokens: 1000 },
      ).cold,
    ).toBe(true)
    expect(
      stepCacheMetrics(
        { input: 1000, cacheRead: 0 },
        { coldMissInputTokens: 1001, coldMissCacheTokens: 0, coldMissPromptTokens: 1000 },
      ).cold,
    ).toBe(false)
    expect(
      stepCacheMetrics({
        input: -5,
        cacheRead: Number.NaN,
        cacheWrite: -1,
        output: Number.POSITIVE_INFINITY,
        costUsd: -2,
      }),
    ).toEqual({
      input: 0,
      cacheRead: undefined,
      cacheWrite: 0,
      output: 0,
      costUsd: 0,
      fresh: 0,
      prompt: 0,
      cold: false,
    })

    const summary = summarizeCacheSteps([
      { input: 160_000, cacheRead: 1000, output: 10, costUsd: 0.04 },
      { input: 500, cacheRead: 180_000, output: 10, costUsd: 0.005 },
      { input: 50_000, cacheRead: 1000, output: 10, costUsd: 0.002 },
    ])
    expect(summary.steps).toBe(3)
    expect(summary.freshInput).toBe(210_500)
    expect(summary.cacheRead).toBe(182_000)
    expect(summary.promptTokens).toBe(392_500)
    expect(summary.cacheWrite).toBe(0)
    expect(summary.output).toBe(30)
    expect(summary.costUsd).toBeCloseTo(0.047)
    expect(summary.hitRate).toBeCloseTo(182_000 / 392_500)
    expect(summary.warmHitRate).toBeCloseTo(181_000 / 231_500)
    expect(summary.coldMisses).toBe(1)
    expect(summary.coldMissInputTokens).toBe(160_000)

    // A single cold step leaves no warm data: warmHitRate is 0, lifetime is 0.
    const onlyCold = summarizeCacheSteps([{ input: 200_000, cacheRead: 0 }])
    expect(onlyCold.hitRate).toBe(0)
    expect(onlyCold.warmHitRate).toBe(0)
    expect(onlyCold.coldMisses).toBe(1)
    expect(onlyCold.coldMissInputTokens).toBe(200_000)
  })

  test("cache metrics: steady-state warm hit excludes the first (seed) turn", () => {
    // Baseline-like turns: seed + 4 short turns with cache read.
    const turns = [
      [{ input: 20_976, cacheRead: 2_304 }],
      [{ input: 224, cacheRead: 23_168 }],
      [{ input: 253, cacheRead: 23_168 }],
      [{ input: 154, cacheRead: 23_296 }],
      [{ input: 183, cacheRead: 23_296 }],
    ]
    const summary = summarizeCacheSteps(turns.flat())
    expect(summary.hitRate).toBeCloseTo(95_232 / 117_022)
    expect(summary.warmHitRate).toBeCloseTo(95_232 / 117_022)
    const steady = summarizeSteadyTurns(turns)
    expect(steady.steps).toBe(4)
    expect(steady.freshInput).toBe(814)
    expect(steady.cacheRead).toBe(92_928)
    expect(steady.hitRate).toBeCloseTo(92_928 / 93_742)
    expect(steady.warmHitRate).toBeCloseTo(92_928 / 93_742)
    // Fewer than two turns has no steady-state window: consistent empty summary (rates 0).
    expect(summarizeSteadyTurns([])).toEqual(summarizeCacheSteps([]))
    const single = summarizeSteadyTurns([[{ input: 100, cacheRead: 900 }]])
    expect(single).toEqual(summarizeCacheSteps([]))
    expect(single.warmHitRate).toBe(0)
  })

  test("min-warm-hit gate compares steady-state warm hit, not the lifetime summary", () => {
    const turns = [
      [{ input: 20_976, cacheRead: 2_304 }],
      [{ input: 224, cacheRead: 23_168 }],
      [{ input: 253, cacheRead: 23_168 }],
      [{ input: 154, cacheRead: 23_296 }],
      [{ input: 183, cacheRead: 23_296 }],
    ]
    const summary = summarizeCacheSteps(turns.flat())
    const steady = summarizeSteadyTurns(turns)
    const steadyPercent = steady.warmHitRate * 100
    const summaryPercent = summary.warmHitRate * 100
    expect(steadyPercent).toBeCloseTo(99.1317, 3)
    expect(summaryPercent).toBeCloseTo(81.3796, 3)
    // (a) steady 99.13% passes --min-warm-hit 99 even though the summary warm is 81.38%.
    expect(
      evaluateMinWarmHitGate({ steadyWarmPercent: steadyPercent, summaryWarmPercent: summaryPercent, minWarmHit: 99 })
        .pass,
    ).toBe(true)
    // (b) steady below the threshold fails and reports both percents.
    const failed = evaluateMinWarmHitGate({
      steadyWarmPercent: 98.9,
      summaryWarmPercent: summaryPercent,
      minWarmHit: 99,
    })
    expect(failed.pass).toBe(false)
    expect(failed.message).toContain("steady-state warm hit 98.90%")
    expect(failed.message).toContain("summary warm incl. seed: 81.38%")
    // (c) no threshold always passes.
    expect(evaluateMinWarmHitGate({ steadyWarmPercent: 0, summaryWarmPercent: 0 }).pass).toBe(true)
    // (d) fewer than two turns: steady is 0 and fails any positive threshold.
    const oneTurn = summarizeSteadyTurns([[{ input: 100, cacheRead: 900 }]])
    expect(oneTurn.warmHitRate * 100).toBe(0)
    expect(
      evaluateMinWarmHitGate({
        steadyWarmPercent: oneTurn.warmHitRate * 100,
        summaryWarmPercent: 90,
        minWarmHit: 99,
      }).pass,
    ).toBe(false)
  })

  test("cacheHitRateWarm excludes cold misses while lifetime cacheHitRate includes them", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_warm")

    harness.events.push(usageEvent(s, "msg_cold", { cost: 0.04, input: 160_000, output: 10, cacheRead: 1000 }))
    harness.events.push(usageEvent(s, "msg_warm", { cost: 0.005, input: 500, output: 10, cacheRead: 180_000 }))
    await drain(harness)

    const usage = budget.stats(s).usage
    expect(usage.coldMisses).toEqual({ count: 1, inputTokens: 160_000, costUsd: 0.04 })
    expect(usage.cacheHitRate).toBeCloseTo(181_000 / (160_500 + 181_000))
    expect(usage.cacheHitRateWarm).toBeCloseTo(180_000 / 180_500)
    await budget.cleanup()
  })

  test("cacheHitRateWarm falls back to lifetime for snapshot-only and evicted step windows", async () => {
    const snapshotHarness = createBudgetHarness({ events: true })
    const snapshotBudget = await createSessionBudget(snapshotHarness.ctx, config(), "ru")
    const s = sessionFor("usage_warm_snapshot")
    snapshotHarness.events.push(usageUpdatedEvent(s, { cost: 0.05, input: 5000, cacheRead: 20_000, cacheWrite: 200 }))
    snapshotHarness.events.push(terminalEvent(s))
    await drain(snapshotHarness)
    await waitFor(() => snapshotBudget.stats(s).usage.source === "session", "session snapshot usage")
    const snapshot = snapshotBudget.stats(s).usage
    expect(snapshot.cacheHitRate).toBeCloseTo(20_000 / 25_000)
    expect(snapshot.cacheHitRateWarm).toBeCloseTo(snapshot.cacheHitRate)
    await snapshotBudget.cleanup()

    const evictedHarness = createBudgetHarness({ events: true })
    const evictedBudget = await createSessionBudget(evictedHarness.ctx, config(), "en", () => {}, {
      bounds: { maxSessions: 10, maxMessagesPerSession: 1, maxDeletedSessions: 10 },
    })
    const e = sessionFor("usage_warm_evicted")
    evictedHarness.events.push(usageEvent(e, "msg_cold", { cost: 0.04, input: 160_000, cacheRead: 0 }))
    evictedHarness.events.push(usageEvent(e, "msg_warm", { cost: 0.005, input: 100, cacheRead: 10_000 }))
    await drain(evictedHarness)
    const evicted = evictedBudget.stats(e)
    expect(evicted.evictedMessages).toBe(1)
    // The remaining window holds only the warm message; falling back to lifetime
    // keeps the cold step in the denominator instead of reporting 99%.
    expect(evicted.usage.cacheHitRate).toBeCloseTo(10_000 / 170_100)
    expect(evicted.usage.cacheHitRateWarm).toBeCloseTo(evicted.usage.cacheHitRate)
    await evictedBudget.cleanup()
  })

  test("assistant usage is aggregated with derived rates", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_one")

    harness.events.push(
      usageEvent(s, "msg_1", {
        cost: 0.01,
        input: 1000,
        output: 100,
        reasoning: 50,
        cacheRead: 5000,
        cacheWrite: 200,
      }),
    )
    await drain(harness)

    const usage = budget.stats(s).usage
    expect(usage.source).toBe("steps")
    expect(usage.available).toBe(true)
    expect(usage.costUsd).toBeCloseTo(0.01)
    expect(usage.tokens).toEqual({
      input: 1000,
      output: 100,
      reasoning: 50,
      cacheRead: 5000,
      cacheWrite: 200,
      total: 6350,
    })
    expect(usage.cacheHitRate).toBeCloseTo(5000 / 6000)
    expect(usage.effectiveUsdPerM).toBeCloseTo((0.01 / 6350) * 1_000_000)
    expect(usage.coldMisses).toEqual({ count: 0, inputTokens: 0, costUsd: 0 })
    await budget.cleanup()
  })

  test("a repeated event with the same id adds only the cumulative delta", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_dedup")

    harness.events.push(usageEvent(s, "msg_1", { cost: 0.001, input: 1000, output: 10 }))
    await drain(harness)
    expect(budget.stats(s).usage.tokens.input).toBe(1000)

    // The same message arrives again with a larger cumulative snapshot.
    harness.events.push(usageEvent(s, "msg_1", { cost: 0.002, input: 1500, output: 20 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      costUsd: 0.002,
      tokens: { input: 1500, output: 20, total: 1520 },
    })

    // An identical redelivery changes nothing (no double count).
    harness.events.push(usageEvent(s, "msg_1", { cost: 0.002, input: 1500, output: 20 }))
    await drain(harness)
    expect(budget.stats(s).usage.tokens.input).toBe(1500)
    await budget.cleanup()
  })

  test("two messages add up", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_two")

    harness.events.push(usageEvent(s, "msg_a", { cost: 0.001, input: 1000, output: 10 }))
    harness.events.push(usageEvent(s, "msg_b", { cost: 0.002, input: 2000, output: 20 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      costUsd: 0.003,
      tokens: { input: 3000, output: 30, total: 3030 },
    })
    await budget.cleanup()
  })

  test("a cold miss is classified, a warm large-cache prompt is not", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_cold")

    // Cold: 160k fresh input, 1k cache read, 161k prompt, $0.04.
    harness.events.push(usageEvent(s, "msg_cold", { cost: 0.04, input: 160_000, output: 10, cacheRead: 1000 }))
    // Warm: the cache read dominates.
    harness.events.push(usageEvent(s, "msg_warm_cache", { cost: 0.005, input: 500, output: 10, cacheRead: 180_000 }))
    // Not cold: the whole prompt is below 150k.
    harness.events.push(usageEvent(s, "msg_short", { cost: 0.002, input: 50_000, output: 10, cacheRead: 1000 }))
    await drain(harness)

    expect(budget.stats(s).usage.coldMisses).toEqual({ count: 1, inputTokens: 160_000, costUsd: 0.04 })
    await budget.cleanup()
  })

  test("the cold-miss note is delivered once per session and journaled as cost-note", async () => {
    const harness = createBudgetHarness({ events: true })
    const journal = new EventJournal(harness.ctx.storage)
    const budget = await createSessionBudget(
      harness.ctx,
      config({ costGuard: { ...DEFAULT_COST_GUARD, maxColdMisses: 1, maxColdCostUsd: 0 } }),
      "ru",
      () => {},
      { journal },
    )
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("usage_note")

    harness.events.push(usageEvent(s, "msg_cold_1", { cost: 0.04, input: 160_000, cacheRead: 1000 }))
    await drain(harness)

    const first = contextInput(s, 100)
    await context(first)
    expect(contextNotes(first)).toHaveLength(1)
    expect(contextNotes(first)[0]).toContain("Холодный кэш на большом промпте")
    expect(contextNotes(first)[0]).toContain("промахов 1")
    expect(contextNotes(first)[0]).toContain("handoff/state")

    // The note is one-shot: a second context request carries nothing.
    const second = contextInput(s, 100)
    await context(second)
    expect(contextNotes(second)).toHaveLength(0)

    // Another cold miss raises the counter but never repeats the note.
    harness.events.push(usageEvent(s, "msg_cold_2", { cost: 0.04, input: 160_000, cacheRead: 1000 }))
    await drain(harness)
    const third = contextInput(s, 100)
    await context(third)
    expect(contextNotes(third)).toHaveLength(0)
    expect(budget.stats(s).usage.coldMisses).toMatchObject({ count: 2, inputTokens: 320_000 })

    await journal.flush()
    const snapshot = await journal.read(s)
    expect(snapshot.counts["cost-note"]).toBe(1)
    // A cost-note-only delivery is not a session-band/compaction reminder.
    expect(snapshot.counts.reminder).toBeUndefined()
    expect(snapshot.events.find((event) => event.kind === "cost-note")).toMatchObject({
      kind: "cost-note",
      coldMisses: 1,
      coldMissInputTokens: 160_000,
      coldMissCostMicroUsd: 40_000,
    })
    await budget.cleanup()
  })

  test("costGuard.enabled=false keeps the metrics but never delivers the note", async () => {
    const harness = createBudgetHarness({ events: true })
    const journal = new EventJournal(harness.ctx.storage)
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        costGuard: { ...DEFAULT_COST_GUARD, enabled: false, maxColdMisses: 1, maxColdCostUsd: 0 },
      }),
      "ru",
      () => {},
      { journal },
    )
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("usage_disabled")

    harness.events.push(usageEvent(s, "msg_cold", { cost: 0.04, input: 160_000, cacheRead: 1000 }))
    await drain(harness)
    expect(budget.stats(s).usage.coldMisses.count).toBe(1)

    const input = contextInput(s, 100)
    await context(input)
    expect(contextNotes(input)).toHaveLength(0)
    await journal.flush()
    expect((await journal.read(s)).counts["cost-note"]).toBeUndefined()
    await budget.cleanup()
  })

  test("session.deleted forgets the usage and the dedup window", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_deleted")

    harness.events.push(usageEvent(s, "msg_1", { cost: 0.01, input: 1000, output: 10 }))
    await drain(harness)
    expect(budget.stats(s).usage.available).toBe(true)

    harness.events.push({ type: "session.deleted", data: { sessionID: s } })
    await drain(harness)
    expect(budget.tracked(s)).toBe(false)
    expect(budget.stats(s).usage).toMatchObject({
      available: false,
      costUsd: 0,
      tokens: { input: 0, output: 0, total: 0 },
      coldMisses: { count: 0, inputTokens: 0, costUsd: 0 },
    })

    // A late event for the deleted id does not resurrect the counters either.
    harness.events.push(usageEvent(s, "msg_1", { cost: 0.02, input: 2000, output: 20 }))
    await drain(harness)
    expect(budget.stats(s).usage.costUsd).toBe(0)
    await budget.cleanup()
  })

  test("events without assistant info or tokens never throw and report zeros", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_empty")

    harness.events.push({ type: "message.updated", data: { sessionID: s } })
    harness.events.push(usageEvent(s, "msg_user", { role: "user", cost: 99, input: 999 }))
    harness.events.push({
      type: "message.updated",
      data: { sessionID: s, info: { id: "msg_no_tokens", role: "assistant" } },
    })
    harness.events.push({
      type: "message.updated",
      data: { sessionID: s, info: { id: "msg_hostile", role: "assistant", cost: "cheap", tokens: "nope" } },
    })
    await drain(harness)

    const usage = budget.stats(s).usage
    expect(usage.source).toBe("none")
    expect(usage.available).toBe(false)
    expect(usage.costUsd).toBe(0)
    expect(usage.tokens).toEqual({ input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 })
    expect(usage.cacheHitRate).toBe(0)
    expect(usage.effectiveUsdPerM).toBe(0)
    await budget.cleanup()
  })

  test("V2 session.step.ended is per-message usage keyed by assistantMessageID", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("v2_step")

    harness.events.push(
      stepEvent(s, "msg_step_1", {
        cost: 0.01,
        input: 1000,
        output: 100,
        reasoning: 50,
        cacheRead: 5000,
        cacheWrite: 200,
      }),
    )
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      available: true,
      costUsd: 0.01,
      tokens: { input: 1000, output: 100, reasoning: 50, cacheRead: 5000, cacheWrite: 200, total: 6350 },
    })

    // A redelivered step for the same assistant message adds nothing.
    harness.events.push(
      stepEvent(s, "msg_step_1", {
        cost: 0.01,
        input: 1000,
        output: 100,
        reasoning: 50,
        cacheRead: 5000,
        cacheWrite: 200,
      }),
    )
    await drain(harness)
    expect(budget.stats(s).usage.tokens.input).toBe(1000)

    // A larger cumulative value adds only its delta.
    harness.events.push(stepEvent(s, "msg_step_1", { cost: 0.02, input: 1500, output: 120, cacheRead: 5000 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.02, tokens: { input: 1500, output: 120 } })
    await budget.cleanup()
  })

  test("V2 step after usage.updated: a larger session aggregate wins by max, never added", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("v2_step_first")

    harness.events.push(usageUpdatedEvent(s, { cost: 0.02, input: 2000, output: 20, cacheRead: 200 }))
    harness.events.push(stepEvent(s, "msg_step", { cost: 0.01, input: 1000, output: 10, cacheRead: 100 }))
    harness.events.push(terminalEvent(s))
    await drain(harness)

    // D6: the cumulative session aggregate (stored from usage.updated) covers
    // the whole session; component-wise max selects it without adding the step
    // twice (0.02, not 0.03).
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      available: true,
      costUsd: 0.02,
      tokens: { input: 2000, output: 20, cacheRead: 200 },
    })
    await budget.cleanup()
  })

  test("V2 step before usage.updated: the terminal reconciles with the session aggregate", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("v2_usage_after")

    harness.events.push(stepEvent(s, "msg_step", { cost: 0.01, input: 1000, output: 10, cacheRead: 100 }))
    harness.events.push(usageUpdatedEvent(s, { cost: 0.02, input: 2000, output: 20, cacheRead: 200 }))
    harness.events.push(terminalEvent(s))
    await drain(harness)

    expect(budget.stats(s).usage).toMatchObject({ source: "session", costUsd: 0.02, tokens: { input: 2000 } })

    // A second terminal is idempotent: the aggregate is the max, not the sum.
    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.02, tokens: { input: 2000 } })
    await budget.cleanup()
  })

  test("V2 usage.updated is stored, applied only at terminal, and replaces (never adds)", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("v2_usage_only")

    harness.events.push(
      usageUpdatedEvent(s, { cost: 0.02, input: 2000, output: 100, reasoning: 50, cacheRead: 10_000, cacheWrite: 100 }),
    )
    await drain(harness)
    // Stored but not applied: no source, no availability yet.
    expect(budget.stats(s).usage).toMatchObject({ source: "none", available: false, costUsd: 0 })

    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      available: true,
      costUsd: 0.02,
      tokens: { input: 2000, output: 100, reasoning: 50, cacheRead: 10_000, cacheWrite: 100, total: 12_250 },
    })

    // A newer cumulative snapshot replaces the aggregate on the next terminal.
    harness.events.push(
      usageUpdatedEvent(s, { cost: 0.03, input: 3000, output: 150, reasoning: 60, cacheRead: 12_000, cacheWrite: 200 }),
    )
    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      costUsd: 0.03,
      tokens: { input: 3000, output: 150, reasoning: 60, cacheRead: 12_000, cacheWrite: 200 },
    })
    await budget.cleanup()
  })

  test("terminal fallback through session.get applies cumulative usage and ignores later steps", async () => {
    let calls = 0
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => {
        calls += 1
        return {
          id: sessionID,
          cost: 0.05,
          tokens: { input: 5000, output: 500, reasoning: 100, cache: { read: 20_000, write: 200 } },
        }
      },
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("v2_fallback")

    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.source === "session", "session.get fallback")
    expect(calls).toBe(1)
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      available: true,
      costUsd: 0.05,
      tokens: { input: 5000, output: 500, reasoning: 100, cacheRead: 20_000, cacheWrite: 200 },
      // A session-level aggregate has no per-message breakdown: no cold detection.
      coldMisses: { count: 0, inputTokens: 0, costUsd: 0 },
    })

    // A late step would be double counting (the session aggregate already includes it).
    harness.events.push(stepEvent(s, "msg_late", { cost: 0.01, input: 1000, cacheRead: 0 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ source: "session", costUsd: 0.05, tokens: { input: 5000 } })
    await budget.cleanup()
  })

  test("D6: a complete-looking step sum is reconciled with the store at terminal", async () => {
    let getCalls = 0
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => {
        getCalls += 1
        return {
          id: sessionID,
          cost: 0.03,
          tokens: { input: 3000, output: 30, reasoning: 15, cache: { read: 100, write: 0 } },
        }
      },
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("d6_mid_session")

    // Steps started mid-session: the step sum carries no `partial` flag, yet it
    // covers only the tail of the session.
    harness.events.push(stepEvent(s, "msg_tail", { cost: 0.01, input: 1000, output: 10, cacheRead: 100 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ source: "steps", partial: false, costUsd: 0.01 })

    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.source === "session", "D6 terminal reconcile")
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      partial: false,
      costUsd: 0.03,
      tokens: { input: 3000, output: 30, reasoning: 15 },
    })
    expect(getCalls).toBe(1)

    // A second terminal must not double count the same cumulative snapshot.
    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => getCalls === 2, "D6 second terminal")
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.03, tokens: { input: 3000 } })
    await budget.cleanup()
  })

  test("D6: a step aggregate without session.get is marked partial", async () => {
    // No `session.get` on this host: the step sum cannot be proven to cover the
    // whole session, so `partial` must say so instead of looking complete.
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("d6_no_get")

    harness.events.push(stepEvent(s, "msg_tail", { cost: 0.01, input: 1000, output: 10, cacheRead: 100 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ source: "steps", partial: false, costUsd: 0.01 })

    harness.events.push(terminalEvent(s))
    await drain(harness)
    // Source and values stay the step aggregate; only the coverage flag changes.
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      available: true,
      partial: true,
      costUsd: 0.01,
      tokens: { input: 1000, output: 10, cacheRead: 100 },
    })

    // A repeated terminal keeps the aggregate and the flag without doubling.
    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      partial: true,
      costUsd: 0.01,
      tokens: { input: 1000 },
    })
    await budget.cleanup()
  })

  test("a failing or empty session.get fallback is fail-open", async () => {
    const failing = createBudgetHarness({
      events: true,
      sessionGet: async () => {
        throw new Error("session not found")
      },
    })
    const budget = await createSessionBudget(failing.ctx, config(), "ru")
    const s = sessionFor("v2_fallback_error")
    failing.events.push(terminalEvent(s))
    await drain(failing)
    expect(budget.stats(s).usage).toMatchObject({ source: "none", available: false })
    // A failed fallback is fail-open but visible: the error counter moves.
    expect(budget.stats(s).errors).toBe(1)
    await budget.cleanup()

    const empty = createBudgetHarness({ events: true, sessionGet: async () => ({}) })
    const emptyBudget = await createSessionBudget(empty.ctx, config(), "ru")
    const e = sessionFor("v2_fallback_empty")
    empty.events.push(terminalEvent(e))
    await drain(empty)
    expect(emptyBudget.stats(e).usage).toMatchObject({ source: "none", available: false })
    await emptyBudget.cleanup()
  })

  test("V2 session.step.failed records cost/tokens when present and is ignored when absent", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("v2_failed")

    harness.events.push(stepEvent(s, "msg_failed_1", { cost: 0.01, input: 1000, output: 10 }, "session.step.failed"))
    harness.events.push(stepEvent(s, "msg_failed_2", { tokens: null }, "session.step.failed"))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      costUsd: 0.01,
      tokens: { input: 1000, output: 10 },
    })
    await budget.cleanup()
  })

  test("D1: a cost-only failed step is completed by the terminal session.get fallback without doubling cost", async () => {
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: 0.02,
        tokens: { input: 2000, output: 20, reasoning: 10, cache: { read: 100, write: 0 } },
      }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("d1_cost_only")

    harness.events.push(stepEvent(s, "msg_cost_only", { cost: 0.02, tokens: null }, "session.step.failed"))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      partial: true,
      costUsd: 0.02,
      tokens: { input: 0, output: 0, reasoning: 0 },
    })

    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.source === "session", "partial step fallback")
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      partial: false,
      costUsd: 0.02,
      tokens: { input: 2000, output: 20, reasoning: 10 },
    })
    await budget.cleanup()
  })

  test("D1: a tokens-only failed step gets its cost from the terminal session.get fallback", async () => {
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: 0.03,
        tokens: { input: 3000, output: 30, reasoning: 15, cache: { read: 200, write: 0 } },
      }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("d1_tokens_only")

    harness.events.push(
      stepEvent(
        s,
        "msg_tokens_only",
        { cost: null, input: 1000, output: 10, reasoning: 5, cacheRead: 100 },
        "session.step.failed",
      ),
    )
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      partial: true,
      costUsd: 0,
      tokens: { input: 1000, output: 10, reasoning: 5 },
    })

    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.source === "session", "tokens-only step fallback")
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      partial: false,
      costUsd: 0.03,
      tokens: { input: 3000, output: 30, reasoning: 15 },
    })
    await budget.cleanup()
  })

  test("D2: a late step after source=session dirties the aggregate and the next terminal refreshes it", async () => {
    let snapshot = { cost: 0.05, input: 5000, output: 500, reasoning: 100, cacheRead: 20_000, cacheWrite: 200 }
    let failNext = false
    let getCalls = 0
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => {
        getCalls += 1
        if (failNext) {
          failNext = false
          throw new Error("store locked")
        }
        return {
          id: sessionID,
          cost: snapshot.cost,
          tokens: {
            input: snapshot.input,
            output: snapshot.output,
            reasoning: snapshot.reasoning,
            cache: { read: snapshot.cacheRead, write: snapshot.cacheWrite },
          },
        }
      },
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("d2_dirty")

    harness.events.push(
      usageUpdatedEvent(s, {
        cost: 0.05,
        input: 5000,
        output: 500,
        reasoning: 100,
        cacheRead: 20_000,
        cacheWrite: 200,
      }),
    )
    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ source: "session", costUsd: 0.05, tokens: { input: 5000 } })
    expect(getCalls).toBe(0)

    // A late step is ignored for totals but marks the aggregate dirty.
    harness.events.push(stepEvent(s, "msg_late", { cost: 0.01, input: 1000, cacheRead: 0 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.05, tokens: { input: 5000 } })

    // A failed refresh leaves the aggregate stale and the dirty flag in place.
    failNext = true
    const errorsBefore = budget.stats(s).errors
    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).errors === errorsBefore + 1, "failed dirty refresh")
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.05, tokens: { input: 5000 } })

    // The store catches up; the next terminal retries and applies the cumulative value.
    snapshot = { cost: 0.06, input: 6000, output: 600, reasoning: 120, cacheRead: 21_000, cacheWrite: 220 }
    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.costUsd === 0.06, "dirty refresh")
    expect(budget.stats(s).usage).toMatchObject({ source: "session", costUsd: 0.06, tokens: { input: 6000 } })
    await budget.cleanup()
  })

  test("N5: a stale usage.updated keeps dirty; the next advancing get recovers", async () => {
    let snapshot = { cost: 0.05, input: 5000, output: 500, reasoning: 100, cacheRead: 20_000, cacheWrite: 200 }
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: snapshot.cost,
        tokens: {
          input: snapshot.input,
          output: snapshot.output,
          reasoning: snapshot.reasoning,
          cache: { read: snapshot.cacheRead, write: snapshot.cacheWrite },
        },
      }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("n5_stale")

    harness.events.push(
      usageUpdatedEvent(s, {
        cost: 0.05,
        input: 5000,
        output: 500,
        reasoning: 100,
        cacheRead: 20_000,
        cacheWrite: 200,
      }),
    )
    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ source: "session", costUsd: 0.05, tokens: { input: 5000 } })

    // A late step dirties the aggregate; the store has not caught up yet.
    harness.events.push(stepEvent(s, "msg_late", { cost: 0.06, input: 6000, output: 600, cacheRead: 21_000 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.05, tokens: { input: 5000 } })

    // A stale usage.updated (same as the old snapshot) must not clear dirty.
    harness.events.push(
      usageUpdatedEvent(s, {
        cost: 0.05,
        input: 5000,
        output: 500,
        reasoning: 100,
        cacheRead: 20_000,
        cacheWrite: 200,
      }),
    )
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.05, tokens: { input: 5000 } })

    // The store catches up; the terminal get advances and clears dirty.
    snapshot = { cost: 0.06, input: 6000, output: 600, reasoning: 120, cacheRead: 21_000, cacheWrite: 220 }
    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.costUsd === 0.06, "stale snapshot then get")
    expect(budget.stats(s).usage).toMatchObject({ source: "session", costUsd: 0.06, tokens: { input: 6000 } })
    await budget.cleanup()
  })

  test("N5: an empty usage.updated is ignored and never clears dirty", async () => {
    let snapshot = { cost: 0.05, input: 5000, output: 500, reasoning: 100, cacheRead: 20_000, cacheWrite: 200 }
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: snapshot.cost,
        tokens: {
          input: snapshot.input,
          output: snapshot.output,
          reasoning: snapshot.reasoning,
          cache: { read: snapshot.cacheRead, write: snapshot.cacheWrite },
        },
      }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("n5_empty")

    harness.events.push(
      usageUpdatedEvent(s, {
        cost: 0.05,
        input: 5000,
        output: 500,
        reasoning: 100,
        cacheRead: 20_000,
        cacheWrite: 200,
      }),
    )
    harness.events.push(terminalEvent(s))
    await drain(harness)

    harness.events.push(stepEvent(s, "msg_late", { cost: 0.06, input: 6000, cacheRead: 21_000 }))
    await drain(harness)
    // No numeric fields: the event must be dropped without merging the old snapshot.
    harness.events.push({ type: "session.usage.updated", data: { sessionID: s } })
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.05, tokens: { input: 5000 } })

    snapshot = { cost: 0.06, input: 6000, output: 600, reasoning: 120, cacheRead: 21_000, cacheWrite: 220 }
    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.costUsd === 0.06, "empty snapshot then get")
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.06, tokens: { input: 6000 } })
    await budget.cleanup()
  })

  test("N5: a non-advancing get keeps dirty and the next terminal retries", async () => {
    let snapshot = { cost: 0.05, input: 5000, output: 500, reasoning: 100, cacheRead: 20_000, cacheWrite: 200 }
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: snapshot.cost,
        tokens: {
          input: snapshot.input,
          output: snapshot.output,
          reasoning: snapshot.reasoning,
          cache: { read: snapshot.cacheRead, write: snapshot.cacheWrite },
        },
      }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("n5_non_advancing")

    harness.events.push(
      usageUpdatedEvent(s, {
        cost: 0.05,
        input: 5000,
        output: 500,
        reasoning: 100,
        cacheRead: 20_000,
        cacheWrite: 200,
      }),
    )
    harness.events.push(terminalEvent(s))
    await drain(harness)
    harness.events.push(stepEvent(s, "msg_late", { cost: 0.06, input: 6000, cacheRead: 21_000 }))
    await drain(harness)

    // The store still returns the old values: not advancing, dirty stays.
    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.05, tokens: { input: 5000 } })

    snapshot = { cost: 0.06, input: 6000, output: 600, reasoning: 120, cacheRead: 21_000, cacheWrite: 220 }
    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.costUsd === 0.06, "non-advancing get retry")
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.06, tokens: { input: 6000 } })
    await budget.cleanup()
  })

  test("N5: a fresh advancing usage.updated clears dirty without a get", async () => {
    let getCalls = 0
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async () => {
        getCalls += 1
        return {}
      },
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("n5_advancing")

    harness.events.push(
      usageUpdatedEvent(s, {
        cost: 0.05,
        input: 5000,
        output: 500,
        reasoning: 100,
        cacheRead: 20_000,
        cacheWrite: 200,
      }),
    )
    harness.events.push(terminalEvent(s))
    await drain(harness)
    harness.events.push(stepEvent(s, "msg_late", { cost: 0.06, input: 6000, cacheRead: 21_000 }))
    await drain(harness)

    harness.events.push(
      usageUpdatedEvent(s, {
        cost: 0.06,
        input: 6000,
        output: 600,
        reasoning: 120,
        cacheRead: 21_000,
        cacheWrite: 220,
      }),
    )
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ source: "session", costUsd: 0.06, tokens: { input: 6000 } })

    // Dirty was cleared by the advancing snapshot: the terminal applies the
    // stored snapshot and does not call the store.
    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(getCalls).toBe(0)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.06, tokens: { input: 6000 } })
    await budget.cleanup()
  })

  test("N5: a partial stored session snapshot does not block session.get", async () => {
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: 0.03,
        tokens: { input: 3000, output: 30, reasoning: 15, cache: { read: 200, write: 0 } },
      }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("n5_partial_stored")

    // Stored session snapshot carries tokens only.
    harness.events.push(usageUpdatedEvent(s, { cost: null, input: 1000, output: 10, reasoning: 5, cacheRead: 100 }))
    // A cost-only step makes the per-step aggregate partial.
    harness.events.push(stepEvent(s, "msg_cost", { cost: 0.02, tokens: null }, "session.step.failed"))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      partial: true,
      costUsd: 0.02,
      tokens: { input: 0 },
    })

    // The stored snapshot fills tokens but is still partial: the guard must
    // continue to session.get instead of returning early.
    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.costUsd === 0.03, "partial snapshot then get")
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      partial: false,
      costUsd: 0.03,
      tokens: { input: 3000, output: 30, reasoning: 15 },
    })
    await budget.cleanup()
  })

  test("D5: partial is conservative — a complete per-message snapshot does not clear it", async () => {
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: 0.02,
        tokens: { input: 2000, output: 20, reasoning: 10, cache: { read: 100, write: 0 } },
      }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("d5_sticky")

    harness.events.push(stepEvent(s, "msg_sticky", { cost: 0.02, tokens: null }, "session.step.failed"))
    await drain(harness)
    expect(budget.stats(s).usage.partial).toBe(true)

    // The same message later arrives complete, but partial is historical and
    // stays until a complete session-level snapshot fills the gap.
    harness.events.push(
      stepEvent(s, "msg_sticky", { cost: 0.02, input: 2000, output: 20, reasoning: 10, cacheRead: 100 }),
    )
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ source: "steps", partial: true })

    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.source === "session", "sticky partial fallback")
    expect(budget.stats(s).usage).toMatchObject({ partial: false, costUsd: 0.02, tokens: { input: 2000 } })
    await budget.cleanup()
  })

  test("N6: cold misses detected on steps are retained after source becomes session", async () => {
    const harness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: 0.04,
        tokens: { input: 160_000, output: 10, reasoning: 0, cache: { read: 0, write: 0 } },
      }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ costGuard: { ...DEFAULT_COST_GUARD, maxColdMisses: 2, maxColdCostUsd: 0 } }),
      "ru",
    )
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("n6_cold_retained")

    // Tokens-only step (no cost) is cold and partial.
    harness.events.push(
      stepEvent(
        s,
        "msg_cold",
        { cost: null, input: 160_000, output: 10, cacheRead: 0, cacheWrite: 0 },
        "session.step.failed",
      ),
    )
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      partial: true,
      coldMisses: { count: 1, inputTokens: 160_000, costUsd: 0 },
    })

    harness.events.push(terminalEvent(s))
    await drain(harness)
    await waitFor(() => budget.stats(s).usage.source === "session", "cold step fallback")
    expect(budget.stats(s).usage).toMatchObject({
      source: "session",
      partial: false,
      coldMisses: { count: 1, inputTokens: 160_000, costUsd: 0 },
    })

    // A late cold-looking step is ignored: no new cold detection, no new note.
    harness.events.push(stepEvent(s, "msg_late_cold", { cost: 0.04, input: 160_000, cacheRead: 0 }))
    await drain(harness)
    expect(budget.stats(s).usage.coldMisses).toMatchObject({ count: 1, inputTokens: 160_000 })
    const quiet = contextInput(s, 100)
    await context(quiet)
    expect(contextNotes(quiet)).toHaveLength(0)
    await budget.cleanup()
  })

  test("R7: component-wise max keeps higher step cost/tokens over a lower session snapshot", async () => {
    const costHarness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: 0.02,
        tokens: { input: 2000, output: 20, reasoning: 10, cache: { read: 100, write: 0 } },
      }),
    })
    const costBudget = await createSessionBudget(costHarness.ctx, config(), "ru")
    const sCost = sessionFor("r7_cost")
    costHarness.events.push(stepEvent(sCost, "msg_cost", { cost: 0.09, tokens: null }, "session.step.failed"))
    costHarness.events.push(terminalEvent(sCost))
    await drain(costHarness)
    await waitFor(() => costBudget.stats(sCost).usage.source === "session", "r7 cost fallback")
    expect(costBudget.stats(sCost).usage).toMatchObject({
      source: "session",
      partial: false,
      costUsd: 0.09,
      tokens: { input: 2000 },
    })
    await costBudget.cleanup()

    const tokenHarness = createBudgetHarness({
      events: true,
      sessionGet: async ({ sessionID }) => ({
        id: sessionID,
        cost: 0.02,
        tokens: { input: 2000, output: 20, reasoning: 10, cache: { read: 100, write: 0 } },
      }),
    })
    const tokenBudget = await createSessionBudget(tokenHarness.ctx, config(), "ru")
    const sTokens = sessionFor("r7_tokens")
    tokenHarness.events.push(
      stepEvent(sTokens, "msg_tokens", { cost: null, input: 5000, output: 50, cacheRead: 100 }, "session.step.failed"),
    )
    tokenHarness.events.push(terminalEvent(sTokens))
    await drain(tokenHarness)
    await waitFor(() => tokenBudget.stats(sTokens).usage.source === "session", "r7 token fallback")
    expect(tokenBudget.stats(sTokens).usage).toMatchObject({
      source: "session",
      partial: false,
      costUsd: 0.02,
      tokens: { input: 5000, output: 50 },
    })
    await tokenBudget.cleanup()
  })

  test("V1 message.updated and V2 step.ended for one id do not double count", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("v1_v2_same")

    harness.events.push(usageEvent(s, "msg_same", { cost: 0.01, input: 1000, output: 10, cacheRead: 100 }))
    harness.events.push(stepEvent(s, "msg_same", { cost: 0.01, input: 1000, output: 10, cacheRead: 100 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      source: "steps",
      partial: false,
      costUsd: 0.01,
      tokens: { input: 1000, output: 10 },
    })

    harness.events.push(stepEvent(s, "msg_same", { cost: 0.012, input: 1200, output: 12, cacheRead: 100 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.012, tokens: { input: 1200, output: 12 } })
    await budget.cleanup()
  })

  test("an out-of-order smaller per-message snapshot never subtracts", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_out_of_order")

    harness.events.push(usageEvent(s, "msg_1", { cost: 0.02, input: 1500, output: 20, cacheRead: 5000 }))
    harness.events.push(usageEvent(s, "msg_1", { cost: 0.01, input: 1000, output: 10, cacheRead: 1000 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({
      costUsd: 0.02,
      tokens: { input: 1500, output: 20, cacheRead: 5000 },
    })
    await budget.cleanup()
  })

  test("cold -> warm decrements all three cold fields", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("cold_warm")

    harness.events.push(usageEvent(s, "msg_1", { cost: 0.04, input: 160_000, cacheRead: 0 }))
    await drain(harness)
    expect(budget.stats(s).usage.coldMisses).toEqual({ count: 1, inputTokens: 160_000, costUsd: 0.04 })

    // The same cumulative message now has a large cache read: warm.
    harness.events.push(usageEvent(s, "msg_1", { cost: 0.04, input: 160_000, cacheRead: 200_000 }))
    await drain(harness)
    expect(budget.stats(s).usage.coldMisses).toEqual({ count: 0, inputTokens: 0, costUsd: 0 })
    // The cost of the message itself is still counted.
    expect(budget.stats(s).usage.costUsd).toBeCloseTo(0.04)
    await budget.cleanup()
  })

  test("a missing cache block is never a cold miss", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("no_cache")

    harness.events.push(
      usageEvent(s, "msg_no_cache", { cost: 0.04, tokens: { input: 200_000, output: 10, reasoning: 0 } }),
    )
    harness.events.push(
      stepEvent(s, "msg_step_no_cache", { cost: 0.04, tokens: { input: 200_000, output: 10, reasoning: 0 } }),
    )
    await drain(harness)
    expect(budget.stats(s).usage.coldMisses).toEqual({ count: 0, inputTokens: 0, costUsd: 0 })
    expect(budget.stats(s).usage.tokens.input).toBe(400_000)
    await budget.cleanup()
  })

  test("cache.write is part of fresh tokens; the 130k/20k/150k boundaries are inclusive", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("cold_boundary")

    // Exactly 130k fresh, 20k read, 150k prompt: cold.
    harness.events.push(usageEvent(s, "msg_exact", { cost: 0.01, input: 130_000, cacheRead: 20_000, cacheWrite: 0 }))
    // 20 001 read: above the cache-read limit.
    harness.events.push(
      usageEvent(s, "msg_read_over", { cost: 0.01, input: 130_000, cacheRead: 20_001, cacheWrite: 0 }),
    )
    // 149 999 prompt: below the prompt limit.
    harness.events.push(
      usageEvent(s, "msg_prompt_low", { cost: 0.01, input: 129_999, cacheRead: 20_000, cacheWrite: 0 }),
    )
    // Cache write counts as fresh: 110k + 39k = 149k fresh, 150k prompt.
    harness.events.push(usageEvent(s, "msg_write", { cost: 0.01, input: 110_000, cacheRead: 1000, cacheWrite: 39_000 }))
    await drain(harness)

    const cold = budget.stats(s).usage.coldMisses
    expect(cold.count).toBe(2)
    expect(cold.inputTokens).toBe(130_000 + 149_000)
    expect(cold.costUsd).toBeCloseTo(0.02)
    await budget.cleanup()
  })

  test("a revoked pending cost note is dropped and the one-shot is not spent", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ costGuard: { ...DEFAULT_COST_GUARD, maxColdMisses: 1, maxColdCostUsd: 0 } }),
      "ru",
    )
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("cold_revoked")

    harness.events.push(usageEvent(s, "msg_cold", { cost: 0.04, input: 160_000, cacheRead: 0 }))
    await drain(harness)
    // The trigger is revoked before delivery: the message grew a cache read.
    harness.events.push(usageEvent(s, "msg_cold", { cost: 0.04, input: 160_000, cacheRead: 200_000 }))
    await drain(harness)

    const revoked = contextInput(s, 100)
    await context(revoked)
    expect(contextNotes(revoked)).toHaveLength(0)
    expect(budget.stats(s).usage.coldMisses.count).toBe(0)

    // A fresh cold miss triggers the note again: the one-shot was not spent.
    harness.events.push(usageEvent(s, "msg_cold_2", { cost: 0.04, input: 160_000, cacheRead: 0 }))
    await drain(harness)
    const retriggered = contextInput(s, 100)
    await context(retriggered)
    expect(contextNotes(retriggered)).toHaveLength(1)
    expect(contextNotes(retriggered)[0]).toContain("Холодный кэш")
    await budget.cleanup()
  })

  test("a frozen messages push keeps the pending cost note for the next context", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ costGuard: { ...DEFAULT_COST_GUARD, maxColdMisses: 1, maxColdCostUsd: 0 } }),
      "ru",
    )
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("cold_frozen")

    harness.events.push(usageEvent(s, "msg_cold", { cost: 0.04, input: 160_000, cacheRead: 0 }))
    await drain(harness)

    const base = contextInput(s, 100)
    const frozen = {
      ...base,
      messages: Object.freeze([...base.messages]) as unknown as unknown[],
    }
    await context(frozen)
    expect(budget.stats(s)).toMatchObject({ errors: 1, reminders: 0 })

    const retry = contextInput(s, 100)
    await context(retry)
    expect(contextNotes(retry)).toHaveLength(1)
    expect(contextNotes(retry)[0]).toContain("Холодный кэш")
    expect(budget.stats(s).reminders).toBe(1)
    await budget.cleanup()
  })

  test("maxColdMisses:0 and maxColdCostUsd:0 disable their triggers independently", async () => {
    const noTriggers = createBudgetHarness({ events: true })
    const none = await createSessionBudget(
      noTriggers.ctx,
      config({ costGuard: { ...DEFAULT_COST_GUARD, maxColdMisses: 0, maxColdCostUsd: 0 } }),
      "ru",
    )
    const contextNone = noTriggers.hooks.get("session.context") as HookCallback
    const sNone = sessionFor("cold_no_triggers")
    noTriggers.events.push(usageEvent(sNone, "msg_cold", { cost: 0.04, input: 160_000, cacheRead: 0 }))
    await drain(noTriggers)
    const quiet = contextInput(sNone, 100)
    await contextNone(quiet)
    expect(contextNotes(quiet)).toHaveLength(0)
    await none.cleanup()

    const costOnly = createBudgetHarness({ events: true })
    const byCost = await createSessionBudget(
      costOnly.ctx,
      config({ costGuard: { ...DEFAULT_COST_GUARD, maxColdMisses: 0, maxColdCostUsd: 0.01 } }),
      "ru",
    )
    const contextCost = costOnly.hooks.get("session.context") as HookCallback
    const sCost = sessionFor("cold_cost_only")
    costOnly.events.push(usageEvent(sCost, "msg_cold", { cost: 0.04, input: 160_000, cacheRead: 0 }))
    await drain(costOnly)
    const note = contextInput(sCost, 100)
    await contextCost(note)
    expect(contextNotes(note)).toHaveLength(1)
    await byCost.cleanup()
  })

  test("huge usage values saturate and derived rates stay finite", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_huge")

    harness.events.push(
      usageEvent(s, "msg_huge", {
        cost: 1e308,
        input: 1e308,
        output: 1e308,
        reasoning: 1e308,
        cacheRead: 1e308,
        cacheWrite: 1e308,
      }),
    )
    await drain(harness)
    const usage = budget.stats(s).usage
    expect(usage.tokens.input).toBe(Number.MAX_SAFE_INTEGER)
    expect(usage.tokens.output).toBe(Number.MAX_SAFE_INTEGER)
    expect(usage.tokens.cacheRead).toBe(Number.MAX_SAFE_INTEGER)
    expect(usage.tokens.total).toBe(Number.MAX_SAFE_INTEGER)
    expect(Number.isFinite(usage.cacheHitRate)).toBe(true)
    expect(Number.isFinite(usage.effectiveUsdPerM)).toBe(true)
    await budget.cleanup()
  })

  test("a hung session.get is bounded: the event stream keeps processing", async () => {
    const harness = createBudgetHarness({
      events: true,
      sessionGet: () => new Promise<unknown>(() => {}),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru", () => {}, { sessionGetTimeoutMs: 10 })
    const s1 = sessionFor("bounded_hang")
    const s2 = sessionFor("bounded_next")

    harness.events.push(terminalEvent(s1))
    harness.events.push(stepEvent(s2, "msg_next", { cost: 0.01, input: 1000, cacheRead: 0 }))

    await waitFor(() => budget.stats(s2).usage.source === "steps", "step after a hung terminal")
    await waitFor(() => budget.stats(s1).errors >= 1, "terminal timeout counter")
    expect(budget.guard().eventLive).toBe(true)
    expect(budget.stats(s1).usage).toMatchObject({ source: "none", available: false })
    await budget.cleanup()
  })

  test("usage.updated after source=session is applied immediately (freshness)", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("usage_fresh")

    harness.events.push(usageUpdatedEvent(s, { cost: 0.01, input: 1000, cacheRead: 100 }))
    harness.events.push(terminalEvent(s))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ source: "session", costUsd: 0.01, tokens: { input: 1000 } })

    // No new terminal: the cumulative snapshot is applied immediately.
    harness.events.push(usageUpdatedEvent(s, { cost: 0.02, input: 2000, cacheRead: 200 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.02, tokens: { input: 2000 } })

    harness.events.push(usageUpdatedEvent(s, { cost: 0.03, input: 3000, cacheRead: 300 }))
    await drain(harness)
    expect(budget.stats(s).usage).toMatchObject({ costUsd: 0.03, tokens: { input: 3000 } })
    await budget.cleanup()
  })

  test("huge input+cache.write with zero cache read is cold and saturates inputTokens", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("cold_huge")

    harness.events.push(usageEvent(s, "msg_huge_cold", { cost: 1e308, input: 1e308, cacheRead: 0, cacheWrite: 1e308 }))
    await drain(harness)
    const usage = budget.stats(s).usage
    expect(usage.coldMisses.count).toBe(1)
    expect(usage.coldMisses.inputTokens).toBe(Number.MAX_SAFE_INTEGER)
    expect(Number.isFinite(usage.coldMisses.costUsd)).toBe(true)
    await budget.cleanup()
  })
})

describe("appendContextNotes", () => {
  test("empty notes are a no-op; non-empty notes validate input and keep order", () => {
    expect(() => appendContextNotes(null, [])).not.toThrow()
    expect(() => appendContextNotes(null, ["x"])).toThrow(TypeError)

    const system: { type: "text"; text: string }[] = []
    expect(() => appendContextNotes({ messages: Object.freeze([]), system }, ["x"])).toThrow(TypeError)
    expect(system).toEqual([])

    appendContextNotes({ system }, ["a", "b"])
    expect(system).toEqual([
      { type: "text", text: "a" },
      { type: "text", text: "b" },
    ])

    const messages: unknown[] = []
    appendContextNotes({ messages }, ["a"])
    expect(messages).toEqual([
      {
        role: "system",
        content: [{ type: "text", text: "a" }],
        metadata: { "orchestrator.uni": "context-note" },
      },
    ])
  })

  test("persisted anchor gets an ephemeral cache hint and repeated notes merge into one marked tail", () => {
    const user = { role: "user", content: [{ type: "text", text: "question" }] }
    const assistant = {
      role: "assistant",
      content: [
        { type: "text", text: "thinking" },
        { type: "tool-call", id: "call_1", name: "read", input: {} },
        { type: "text", text: "answer" },
      ],
    }
    const messages: unknown[] = [user, assistant]
    const userSnapshot = structuredClone(user)
    const assistantSnapshot = structuredClone(assistant)
    const cacheParts = (items: readonly unknown[]) =>
      items.flatMap((message) => {
        const content = (message as { content?: unknown }).content
        return Array.isArray(content) ? content.filter((part) => (part as { cache?: unknown }).cache !== undefined) : []
      })

    appendContextNotes({ messages }, ["first note"])
    expect(messages).toHaveLength(3)
    expect(messages[0]).toBe(user)
    expect(messages[1]).not.toBe(assistant)
    expect(user).toEqual(userSnapshot)
    expect(assistant).toEqual(assistantSnapshot)
    expect(messages[1]).toEqual({
      ...assistantSnapshot,
      content: [
        assistantSnapshot.content[0],
        assistantSnapshot.content[1],
        { ...assistantSnapshot.content[2], cache: { type: "ephemeral" } },
      ],
    })
    expect(messages[2]).toEqual({
      role: "system",
      content: [{ type: "text", text: "first note" }],
      metadata: { "orchestrator.uni": "context-note" },
    })
    expect(cacheParts(messages)).toHaveLength(1)

    appendContextNotes({ messages }, ["second note", "third note"])
    expect(messages).toHaveLength(3)
    expect(messages[2]).toEqual({
      role: "system",
      content: [
        { type: "text", text: "first note" },
        { type: "text", text: "second note" },
        { type: "text", text: "third note" },
      ],
      metadata: { "orchestrator.uni": "context-note" },
    })
    expect(messages.filter((message) => (message as { role?: unknown }).role === "system")).toHaveLength(1)
    expect(cacheParts(messages)).toHaveLength(1)

    // Trailing marked notes are skipped when locating the persisted anchor.
    const fresh = { role: "user", content: [{ type: "text", text: "fresh" }] }
    const trailingNote = {
      role: "system",
      content: [{ type: "text", text: "old note" }],
      metadata: { "orchestrator.uni": "context-note" },
    }
    const withTrailing: unknown[] = [fresh, trailingNote]
    appendContextNotes({ messages: withTrailing }, ["merged note"])
    expect(withTrailing).toHaveLength(2)
    expect(withTrailing[0]).toEqual({
      ...fresh,
      content: [{ ...fresh.content[0], cache: { type: "ephemeral" } }],
    })
    expect(withTrailing[1]).toEqual({
      role: "system",
      content: [
        { type: "text", text: "old note" },
        { type: "text", text: "merged note" },
      ],
      metadata: { "orchestrator.uni": "context-note" },
    })
    expect(fresh).toEqual({ role: "user", content: [{ type: "text", text: "fresh" }] })

    // An existing cache hint is preserved; no second breakpoint is added.
    const hinted = {
      role: "assistant",
      content: [
        { type: "text", text: "already hinted", cache: { type: "persistent" } },
        { type: "text", text: "later text" },
      ],
    }
    const hintedMessages: unknown[] = [hinted]
    appendContextNotes({ messages: hintedMessages }, ["note"])
    expect(hintedMessages[0]).toBe(hinted)
    expect(hintedMessages[0]).toEqual({
      role: "assistant",
      content: [
        { type: "text", text: "already hinted", cache: { type: "persistent" } },
        { type: "text", text: "later text" },
      ],
    })

    // Without a text part, the last content part carries the hint.
    const toolOnly = {
      role: "tool",
      content: [{ type: "tool-result", id: "call_1", name: "read", result: { type: "text", value: "ok" } }],
    }
    const toolMessages: unknown[] = [toolOnly]
    appendContextNotes({ messages: toolMessages }, ["note"])
    expect(toolMessages[0]).toEqual({
      ...toolOnly,
      content: [{ ...toolOnly.content[0], cache: { type: "ephemeral" } }],
    })
    expect(toolOnly).toEqual({
      role: "tool",
      content: [{ type: "tool-result", id: "call_1", name: "read", result: { type: "text", value: "ok" } }],
    })

    // Only transient notes, no persisted history: merged without any hint.
    const notesOnly: unknown[] = []
    appendContextNotes({ messages: notesOnly }, ["a"])
    appendContextNotes({ messages: notesOnly }, ["b"])
    expect(notesOnly).toEqual([
      {
        role: "system",
        content: [
          { type: "text", text: "a" },
          { type: "text", text: "b" },
        ],
        metadata: { "orchestrator.uni": "context-note" },
      },
    ])
    expect(cacheParts(notesOnly)).toHaveLength(0)

    // A marked note whose content is not an array falls back to a new tail.
    const oddNote = {
      role: "system",
      content: "not-an-array",
      metadata: { "orchestrator.uni": "context-note" },
    }
    const oddMessages: unknown[] = [oddNote]
    appendContextNotes({ messages: oddMessages }, ["fresh"])
    expect(oddMessages).toEqual([
      oddNote,
      {
        role: "system",
        content: [{ type: "text", text: "fresh" }],
        metadata: { "orchestrator.uni": "context-note" },
      },
    ])

    // Frozen messages reject before any change, keeping the caller's state.
    const persisted = { role: "user", content: [{ type: "text", text: "frozen history" }] }
    const frozenMessages = Object.freeze([persisted]) as unknown as unknown[]
    expect(() => appendContextNotes({ messages: frozenMessages }, ["blocked"])).toThrow(TypeError)
    expect(frozenMessages).toEqual([persisted])
    expect(persisted).toEqual({ role: "user", content: [{ type: "text", text: "frozen history" }] })

    const frozenTail = {
      role: "system",
      content: [{ type: "text", text: "kept" }],
      metadata: { "orchestrator.uni": "context-note" },
    }
    const frozenTailMessages = Object.freeze([frozenTail]) as unknown as unknown[]
    expect(() => appendContextNotes({ messages: frozenTailMessages }, ["blocked"])).toThrow(TypeError)
    expect(frozenTailMessages).toEqual([frozenTail])
  })
})

describe("appendSystemNote", () => {
  test("appends a static note as the last system text part, leaving messages untouched", () => {
    const system = [{ type: "text", text: "base" }]
    const messages = [{ role: "user", content: [{ type: "text", text: "hi" }] }]
    const snapshot = structuredClone(messages)
    expect(appendSystemNote({ system, messages }, "team note")).toBe(true)
    expect(system).toEqual([
      { type: "text", text: "base" },
      { type: "text", text: "team note" },
    ])
    expect(messages).toEqual(snapshot)
  })

  test("falls back to the transient tail when system is missing/non-array/frozen; validates input", () => {
    for (const system of [undefined, "raw", Object.freeze([])]) {
      const messages: unknown[] = [{ role: "user", content: [{ type: "text", text: "hi" }] }]
      expect(appendSystemNote({ system, messages }, "note")).toBe(false)
      expect(messages).toHaveLength(2)
      const tail = messages.at(-1) as {
        readonly role?: string
        readonly metadata?: Record<string, unknown>
        readonly content?: { readonly text?: string }[]
      }
      expect(tail.role).toBe("system")
      expect(tail.metadata?.["orchestrator.uni"]).toBe("context-note")
      expect((tail.content ?? []).map((part) => part.text)).toEqual(["note"])
    }
    expect(() => appendSystemNote(null, "note")).toThrow(TypeError)
    expect(() => appendSystemNote({ system: Object.freeze([]) }, "note")).toThrow(TypeError)
  })

  test("is idempotent: the same note already last in system is not pushed twice", () => {
    const system = [{ type: "text", text: "base" }]
    const payload = { system, messages: [] as unknown[] }
    expect(appendSystemNote(payload, "team note")).toBe(true)
    expect(appendSystemNote(payload, "team note")).toBe(true)
    expect(system).toEqual([
      { type: "text", text: "base" },
      { type: "text", text: "team note" },
    ])
    // A different note, or a non-text part with the same text, still appends.
    expect(appendSystemNote(payload, "other note")).toBe(true)
    expect(system).toEqual([
      { type: "text", text: "base" },
      { type: "text", text: "team note" },
      { type: "text", text: "other note" },
    ])
    const odd = { system: [{ type: "image", text: "team note" }] as unknown[] }
    expect(appendSystemNote(odd, "team note")).toBe(true)
    expect(odd.system).toHaveLength(2)
    // Frozen system with the note already last is a no-op success.
    const frozen = { system: Object.freeze([{ type: "text", text: "team note" }]) }
    expect(appendSystemNote(frozen, "team note")).toBe(true)
    // Frozen system without the note still falls back to the transient tail.
    const messages: unknown[] = []
    expect(appendSystemNote({ system: Object.freeze([]), messages }, "team note")).toBe(false)
    expect(messages).toHaveLength(1)
  })
})

describe("hooks", () => {
  test("one reminder per budget band, none below the budget", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 0 } }),
      "ru",
    )
    const hook = harness.hooks.get("session.context") as HookCallback

    const quiet = contextInput("ses_a", 1000)
    await hook(quiet)
    expect(contextNotes(quiet)).toHaveLength(0)

    const first = contextInput("ses_a", 600_000)
    await hook(first)
    expect(contextNotes(first)).toHaveLength(1)
    expect(contextNotes(first)[0]).toContain("Гигиена сессии")
    expect(contextNotes(first)[0]).toContain("уровень 1×150k")

    const sameBand = contextInput("ses_a", 620_000)
    await hook(sameBand)
    expect(contextNotes(sameBand)).toHaveLength(0)

    const secondBand = contextInput("ses_a", 1_100_000)
    await hook(secondBand)
    expect(contextNotes(secondBand)).toHaveLength(1)
    expect(contextNotes(secondBand)[0]).toContain("уровень 2×150k")

    expect(budget.stats("ses_a").reminders).toBe(2)
    expect(budget.stats("ses_a").band).toBe(2)
    await budget.cleanup()
  })

  test("hard budget: one note at the threshold, budgetStop sticky, no repeat", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("hard_budget")

    const first = contextInput(s, 700_000)
    await hook(first)
    // The hard note and the soft-band note ride in one tail system message,
    // one text part per note in delivery order.
    expect(first.messages).toHaveLength(2)
    const tail = first.messages[1] as { role?: unknown; content?: { type?: unknown; text?: unknown }[] }
    expect(tail.role).toBe("system")
    expect(tail.content).toHaveLength(2)
    expect(tail.content?.[0]?.type).toBe("text")
    expect(tail.content?.[0]?.text).toContain("Жёсткий бюджет среза")
    expect(tail.content?.[1]?.type).toBe("text")
    expect(tail.content?.[1]?.text).toContain("уровень 1×150k")
    const hardParts = contextNotes(first).filter((entry) => entry.includes("Жёсткий бюджет среза"))
    expect(hardParts).toHaveLength(1)
    // The soft band is not swallowed by the hard note.
    expect(contextNotes(first).some((entry) => entry.includes("уровень 1×150k"))).toBe(true)
    expect(budget.stats(s).budgetStop).toBe(true)
    expect(budget.stats(s).reminders).toBe(2)

    const second = contextInput(s, 700_000)
    await hook(second)
    expect(contextNotes(second)).toHaveLength(0)
    expect(budget.stats(s).budgetStop).toBe(true)
    expect(budget.stats(s).reminders).toBe(2)
    await budget.cleanup()
  })

  test("hardPromptTokens: 0 disables the hard stop while the soft band still works", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 0 } }),
      "ru",
    )
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("hard_disabled")

    const input = contextInput(s, 700_000)
    await hook(input)
    expect(contextNotes(input).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
    expect(contextNotes(input).some((entry) => entry.includes("уровень 1×150k"))).toBe(true)
    expect(budget.stats(s).budgetStop).toBe(false)
    await budget.cleanup()
  })

  test("below the hard threshold the soft band is unchanged", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("hard_below")

    // ~181k tokens: above the 150k soft band, below the 200k hard stop.
    const input = contextInput(s, 600_000)
    await hook(input)
    expect(contextNotes(input).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
    expect(contextNotes(input).some((entry) => entry.includes("уровень 1×150k"))).toBe(true)
    expect(budget.stats(s).budgetStop).toBe(false)
    await budget.cleanup()
  })

  test("a refused hard-stop push keeps the pending note and budgetStop", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("hard_frozen")

    const base = contextInput(s, 700_000)
    const frozen = {
      ...base,
      messages: Object.freeze([...base.messages]) as unknown as unknown[],
    }
    await hook(frozen)
    expect(budget.stats(s)).toMatchObject({ errors: 1, budgetStop: true, reminders: 0 })

    // The retry is below the hard threshold on purpose: the pending one-shot
    // must be delivered even though this context no longer crosses 200k.
    const retry = contextInput(s, 1000)
    await hook(retry)
    expect(contextNotes(retry).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(true)
    expect(budget.stats(s).budgetStop).toBe(true)
    expect(budget.stats(s).reminders).toBeGreaterThan(0)

    // One-shot: a third context stays silent.
    const third = contextInput(s, 1000)
    await hook(third)
    expect(contextNotes(third)).toHaveLength(0)
    await budget.cleanup()
  })

  test("sessionGuard.enabled=false disables the hard stop and the band", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, enabled: false } }),
      "ru",
    )
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("hard_guard_off")

    const input = contextInput(s, 700_000)
    await hook(input)
    expect(contextNotes(input).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
    expect(budget.stats(s)).toMatchObject({ budgetStop: false, band: 0 })
    await budget.cleanup()
  })

  test("hard budget boundaries: 199999 tokens no stop, exactly 200000 stops", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("hard_boundary")

    // 659990 chars estimate 199999 tokens; 659991 estimate exactly 200000.
    const below = contextInput(s, 659_990)
    await hook(below)
    expect(contextNotes(below).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
    expect(budget.stats(s).budgetStop).toBe(false)

    const exact = contextInput(s, 659_991)
    await hook(exact)
    expect(contextNotes(exact).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(true)
    expect(budget.stats(s).budgetStop).toBe(true)
    await budget.cleanup()
  })

  test("budgetStop stays sticky after the estimate drops", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("hard_sticky")

    const high = contextInput(s, 700_000)
    await hook(high)
    expect(budget.stats(s).budgetStop).toBe(true)

    const low = contextInput(s, 1000)
    await hook(low)
    expect(contextNotes(low)).toHaveLength(0)
    expect(budget.stats(s).budgetStop).toBe(true)
    await budget.cleanup()
  })

  test("a custom hardPromptTokens threshold is honoured", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 120_000 } }),
      "ru",
    )
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("hard_custom")

    // ~118184 tokens: below 120k.
    const below = contextInput(s, 390_000)
    await hook(below)
    expect(contextNotes(below).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
    expect(budget.stats(s).budgetStop).toBe(false)

    // ~121215 tokens: above 120k.
    const above = contextInput(s, 400_000)
    await hook(above)
    expect(contextNotes(above).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(true)
    expect(budget.stats(s).budgetStop).toBe(true)
    await budget.cleanup()
  })

  test("exactly the soft threshold is not over budget; one token above starts the level", async () => {
    const harness = createBudgetHarness()
    const probe = contextInput("ses_band", 1000)
    const soft = estimateTokens(probe.system) + estimateTokens(probe.messages)
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, promptTokensSoft: soft } }),
      "ru",
    )
    const hook = harness.hooks.get("session.context") as HookCallback

    const atSoft = contextInput("ses_band", 1000)
    expect(estimateTokens(atSoft.system) + estimateTokens(atSoft.messages)).toBe(soft)
    await hook(atSoft)
    expect(contextNotes(atSoft)).toHaveLength(0)

    const above = contextInput("ses_band", 1004)
    expect(estimateTokens(above.system) + estimateTokens(above.messages)).toBeGreaterThan(soft)
    await hook(above)
    expect(contextNotes(above)).toHaveLength(1)
    await budget.cleanup()
  })

  test("a refused reminder push keeps the level for the next request", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("frozen_system")

    // A frozen `messages` array rejects the push: the request is unharmed, the
    // error is counted, but the level must not move — the reminder is still owed.
    const base = contextInput(s, 600_000)
    const frozen = {
      ...base,
      messages: Object.freeze([...base.messages]) as unknown as unknown[],
    }
    await context(frozen)
    expect(budget.stats(s)).toMatchObject({ errors: 1, band: 0, reminders: 0 })

    const retry = contextInput(s, 600_000)
    await context(retry)
    expect(contextNotes(retry)).toHaveLength(1)
    expect(contextNotes(retry)[0]).toContain("уровень 1×150k")
    expect(budget.stats(s)).toMatchObject({ errors: 1, band: 1, reminders: 1 })

    // Delivered once per level: the next request in the same band stays silent.
    const sameBand = contextInput(s, 620_000)
    await context(sameBand)
    expect(contextNotes(sameBand)).toHaveLength(0)
    expect(budget.stats(s).reminders).toBe(1)
    await budget.cleanup()
  })

  test("notes ride as one tail system message and leave the system prefix untouched", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("tail_note")
    const baseSystem = [{ type: "text" as const, text: "BASE-SYSTEM" }]
    const history: { role: string; content: { type: string; text: string; cache?: { type: string } }[] }[] = [
      { role: "user", content: [{ type: "text", text: "x".repeat(600_000) }] },
      { role: "assistant", content: [{ type: "text", text: "prior reply" }] },
    ]
    const tools = { read: { description: "read", input: { type: "object" } } }
    const systemSnapshot = structuredClone(baseSystem)
    const historySnapshot = structuredClone(history)
    const toolsSnapshot = structuredClone(tools)

    const first = { sessionID: s, system: [...baseSystem], messages: [...history], tools }
    await hook(first)
    expect(first.system).toEqual(systemSnapshot)
    expect(first.messages).toHaveLength(3)
    // The last persisted message is cloned with an ephemeral cache hint on its
    // last text part; other history parts stay untouched and unmutated.
    expect(history).toEqual(historySnapshot)
    expect(first.messages[0]).toEqual(historySnapshot[0])
    expect(first.messages[1]).toEqual({
      ...historySnapshot[1],
      content: [{ ...historySnapshot[1].content[0], cache: { type: "ephemeral" } }],
    })
    expect(first.messages[1]).not.toBe(history[1])
    expect(first.tools).toEqual(toolsSnapshot)
    const tail = first.messages[2] as {
      role?: unknown
      content?: { type?: unknown; text?: unknown }[]
      metadata?: unknown
    }
    expect(tail.role).toBe("system")
    expect(tail.content).toHaveLength(1)
    expect(tail.content?.[0]?.type).toBe("text")
    expect(tail.content?.[0]?.text).toContain("уровень 1×150k")
    expect(tail.metadata).toEqual({ "orchestrator.uni": "context-note" })
    expect(contextNotes(first)).toHaveLength(1)

    // Same band: the next request adds nothing and leaves the base prefix alone.
    const secondTools = structuredClone(tools)
    const second = { sessionID: s, system: [...baseSystem], messages: [...history], tools: secondTools }
    await hook(second)
    expect(second.system).toEqual(systemSnapshot)
    expect(second.messages).toEqual(historySnapshot)
    expect(second.tools).toEqual(toolsSnapshot)
    expect(contextNotes(second)).toHaveLength(0)
    await budget.cleanup()
  })

  test("a legacy host without messages still gets notes via the system parts fallback", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("legacy_system_fallback")
    const base = { type: "text" as const, text: "BASE-SYSTEM" }
    const legacy: {
      sessionID: string
      system: { type: string; text: string }[]
      messages?: unknown
    } = {
      sessionID: s,
      system: [base, { type: "text", text: "x".repeat(600_000) }],
    }
    await context(legacy)
    expect(legacy.messages).toBeUndefined()
    expect(legacy.system).toHaveLength(3)
    expect(legacy.system[0]).toEqual(base)
    expect(legacy.system[2]?.text).toContain("уровень 1×150k")
    await budget.cleanup()
  })

  test("a frozen legacy system keeps the pending audit note for a mutable legacy retry", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ auditBudget: { ...DEFAULT_AUDIT_BUDGET, enabled: true } }),
      "en",
    )
    const context = harness.hooks.get("session.context") as HookCallback
    const tool = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("legacy_frozen_audit")
    await callAuditTools(tool, s, "empiric", 150)

    const frozen: { sessionID: string; system: readonly { type: "text"; text: string }[] } = {
      sessionID: s,
      system: Object.freeze([{ type: "text", text: "BASE" }]),
    }
    await context(frozen)
    expect(budget.stats(s)).toMatchObject({ errors: 1, reminders: 0 })
    expect((frozen as { messages?: unknown }).messages).toBeUndefined()

    const legacy = { sessionID: s, system: [{ type: "text", text: "BASE" }] }
    await context(legacy)
    expect(legacy.system).toHaveLength(2)
    expect(legacy.system[0]).toEqual({ type: "text", text: "BASE" })
    expect(legacy.system[1]?.text).toContain("[Audit budget]")
    expect(legacy.system[1]?.text).toContain("not_verified")
    expect(budget.stats(s).reminders).toBe(1)

    const third = { sessionID: s, system: [{ type: "text", text: "BASE" }] }
    await context(third)
    expect(third.system).toHaveLength(1)
    expect(budget.stats(s).reminders).toBe(1)
    await budget.cleanup()
  })

  test("hook calls without a session id are dropped instead of sharing an empty bucket", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const context = harness.hooks.get("session.context") as HookCallback
    const compaction = harness.hooks.get("session.compaction") as HookCallback
    const tool = harness.hooks.get("tool.execute.after") as HookCallback

    await context({ system: [], messages: [] })
    await compaction({ sessionID: "", system: [], messages: [] })
    await tool({ tool: "shell", status: "completed", result: { content: "ok" }, sessionID: null })

    expect(budget.tracked("")).toBe(false)
    expect(budget.stats("")).toMatchObject({ requests: 0, compactionAttempts: 0, toolCalls: 0 })
    expect(budget.guard().unkeyedCalls).toBe(3)
    await budget.cleanup()
  })

  test("the threshold label keeps the configured precision", async () => {
    expect(formatThreshold(999)).toBe("999")
    expect(formatThreshold(1000)).toBe("1k")
    expect(formatThreshold(1500)).toBe("1.5k")
    expect(formatThreshold(150_000)).toBe("150k")

    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, promptTokensSoft: 1500 } }),
      "ru",
    )
    const input = contextInput("ses_format", 6000)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)[0]).toContain("уровень 1×1.5k")
    await budget.cleanup()
  })

  test("without an event stream the hook counts attempts and sends only a tentative note", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    expect(harness.subscribed()).toBe(false)
    expect(harness.hooks.has("session.compaction")).toBe(true)
    const compaction = harness.hooks.get("session.compaction") as HookCallback
    const context = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("fallback")

    await compaction({ sessionID: s, system: [], messages: [] })

    const stats = budget.stats(s)
    expect(stats.compactionAttempts).toBe(1)
    expect(stats.compactions).toBe(0)
    expect(stats.compactionFailures).toBe(0)
    expect(stats.compactionSource).toBe("hook")
    expect(compactionLimitReached(budget.config, stats.compactions)).toBe(false)

    // No success is known on this host: the only note is the tentative one, which
    // names no compaction number and claims no limit.
    const after = contextInput(s, 100)
    await context(after)
    expect(contextNotes(after)).toHaveLength(1)
    expect(contextNotes(after)[0]).toContain("подтверждение ожидается")
    expect(contextNotes(after)[0]).not.toContain("Лимит исчерпан")
    expect(contextNotes(after)[0]).not.toContain("Компакция #")

    // One-shot: the next request carries nothing.
    const next = contextInput(s, 100)
    await context(next)
    expect(contextNotes(next)).toHaveLength(0)

    expect(budget.guard()).toMatchObject({
      available: true,
      hooksRegistered: true,
      sessionEnabled: true,
      toolOutputEnabled: true,
      compactionSource: "hook",
      eventLive: false,
      streamFailures: 0,
    })
    await budget.cleanup()
  })

  test("compaction events: ended counts, failed only increments failures", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    expect(harness.subscribed()).toBe(true)
    // The hook is registered even on an event host: it counts attempts.
    expect(harness.hooks.has("session.compaction")).toBe(true)
    expect(budget.guard()).toMatchObject({ eventLive: true, compactionSource: "event" })

    const s = sessionFor("ev")
    harness.events.push({ id: "evt_f1", type: "session.compaction.failed", data: { sessionID: s } })
    harness.events.push({ id: "evt_e1", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)

    const stats = budget.stats(s)
    expect(stats.compactions).toBe(1)
    expect(stats.compactionFailures).toBe(1)
    expect(stats.compactionSource).toBe("event")
    expect(compactionLimitReached(budget.config, stats.compactions)).toBe(true)

    const after = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(after)
    expect(contextNotes(after)).toHaveLength(1)
    expect(contextNotes(after)[0]).toContain("Компакция #1")
    expect(contextNotes(after)[0]).toContain("Лимит исчерпан")

    // The note is one-shot: the next request carries no compaction text.
    const next = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(next)
    expect(contextNotes(next)).toHaveLength(0)

    await budget.cleanup()
    expect(harness.aborted()).toBe(true)
  })

  test("a repeated compaction event is counted once per event id or durable position", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("dup")

    // The same event delivered twice by a reconnecting stream.
    for (let copy = 0; copy < 2; copy += 1) {
      harness.events.push({ id: "evt_dup_ended", type: "session.compaction.ended", data: { sessionID: s } })
      harness.events.push({ id: "evt_dup_failed", type: "session.compaction.failed", data: { sessionID: s } })
    }
    await drain(harness)
    expect(budget.stats(s)).toMatchObject({ compactions: 1, compactionFailures: 1 })

    // Without `id`, the durable envelope identifies the event.
    for (let copy = 0; copy < 2; copy += 1) {
      harness.events.push({
        type: "session.compaction.ended",
        data: { sessionID: s },
        durable: { aggregateID: s, seq: 7 },
      })
    }
    await drain(harness)
    expect(budget.stats(s)).toMatchObject({ compactions: 2, compactionFailures: 1 })
    await budget.cleanup()
  })

  test("a hook attempt between events sends a tentative note, then the confirmed one", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("race")

    // The compaction hook fires before the `ended` event arrives.
    await (harness.hooks.get("session.compaction") as HookCallback)({ sessionID: s, system: [], messages: [] })
    expect(budget.stats(s)).toMatchObject({ compactionAttempts: 1, compactions: 0 })

    const race = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(race)
    expect(contextNotes(race)).toHaveLength(1)
    expect(contextNotes(race)[0]).toContain("подтверждение ожидается")
    expect(contextNotes(race)[0]).not.toContain("Компакция #")
    expect(contextNotes(race)[0]).not.toContain("Лимит исчерпан")

    // The event confirms the compaction; the next request carries the real note.
    harness.events.push({ id: "evt_race", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)
    expect(budget.stats(s)).toMatchObject({ compactionAttempts: 1, compactions: 1 })
    const confirmed = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(confirmed)
    expect(contextNotes(confirmed)).toHaveLength(1)
    expect(contextNotes(confirmed)[0]).toContain("Компакция #1")
    await budget.cleanup()
  })

  test("a failed compaction clears the tentative note and confirms nothing", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("failed")
    await (harness.hooks.get("session.compaction") as HookCallback)({ sessionID: s, system: [], messages: [] })
    harness.events.push({ id: "evt_failed", type: "session.compaction.failed", data: { sessionID: s } })
    await drain(harness)

    const stats = budget.stats(s)
    expect(stats.compactions).toBe(0)
    expect(stats.compactionFailures).toBe(1)
    expect(stats.compactionAttempts).toBe(1)

    const after = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(after)
    expect(contextNotes(after)).toHaveLength(0)
    expect(compactionLimitReached(budget.config, stats.compactions)).toBe(false)
    await budget.cleanup()
  })

  test("(a) a tentative note never claims a compaction number or the limit", async () => {
    for (const [locale, pending, limit, compaction] of [
      ["ru", "подтверждение ожидается", "Лимит исчерпан", "Компакция #"],
      ["en", "confirmation pending", "Limit reached", "Compaction #"],
    ] as const) {
      const harness = createBudgetHarness({ events: true })
      const budget = await createSessionBudget(
        harness.ctx,
        config({ session: { ...DEFAULT_SESSION_GUARD, maxCompactions: 1 } }),
        locale,
      )
      const s = sessionFor(`tent_${locale}`)
      await (harness.hooks.get("session.compaction") as HookCallback)({ sessionID: s, system: [], messages: [] })

      const input = contextInput(s, 100)
      await (harness.hooks.get("session.context") as HookCallback)(input)
      const note = contextNotes(input)[0] ?? ""
      expect(note).toContain(pending)
      expect(note).not.toContain(limit)
      expect(note).not.toContain(compaction)

      const stats = budget.stats(s)
      expect(stats).toMatchObject({ compactions: 0, compactionAttempts: 1 })
      expect(compactionLimitReached(budget.config, stats.compactions)).toBe(false)
      await budget.cleanup()
    }
  })

  test("(b) a failed attempt after the tentative note leaves no confirmed note", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("tent_failed")
    const compaction = harness.hooks.get("session.compaction") as HookCallback
    const context = harness.hooks.get("session.context") as HookCallback

    await compaction({ sessionID: s, system: [], messages: [] })
    await context(contextInput(s, 100)) // the tentative note is delivered and cleared
    harness.events.push({ id: "evt_tent_failed", type: "session.compaction.failed", data: { sessionID: s } })
    await drain(harness)

    expect(budget.stats(s)).toMatchObject({ compactions: 0, compactionFailures: 1 })
    const after = contextInput(s, 100)
    await context(after)
    expect(contextNotes(after)).toHaveLength(0)
    await budget.cleanup()
  })

  test("(c) an ended event delivers the confirmed note and the limit", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("conf_limit")
    harness.events.push({ id: "evt_conf_c", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)

    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    const note = contextNotes(input)[0] ?? ""
    expect(note).toContain("Компакция #1")
    expect(note).toContain("Лимит исчерпан")
    expect(compactionLimitReached(budget.config, budget.stats(s).compactions)).toBe(true)
    await budget.cleanup()
  })

  test("(d) ended → hook → failed keeps the confirmed note", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("conf_keep")
    harness.events.push({ id: "evt_conf_d1", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)
    await (harness.hooks.get("session.compaction") as HookCallback)({ sessionID: s, system: [], messages: [] })
    harness.events.push({ id: "evt_conf_d2", type: "session.compaction.failed", data: { sessionID: s } })
    await drain(harness)
    expect(budget.stats(s)).toMatchObject({ compactions: 1, compactionFailures: 1, compactionAttempts: 1 })

    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)[0]).toContain("Компакция #1")
    await budget.cleanup()
  })

  test("(e) ended → hook delivers note #1, not #2", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("conf_once")
    harness.events.push({ id: "evt_conf_e", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)
    await (harness.hooks.get("session.compaction") as HookCallback)({ sessionID: s, system: [], messages: [] })

    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)[0]).toContain("Компакция #1")
    expect(contextNotes(input)[0]).not.toContain("Компакция #2")

    const next = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(next)
    expect(contextNotes(next)).toHaveLength(0)
    await budget.cleanup()
  })

  test("(f) a confirmed note survives the event stream dying", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("conf_dead")
    harness.events.push({ id: "evt_conf_f", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)

    harness.events.close()
    await waitFor(() => !budget.guard().eventLive, "stream death after a confirmed compaction")
    expect(budget.guard()).toMatchObject({ compactionSource: "hook", streamFailures: 1 })

    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)[0]).toContain("Компакция #1")
    expect(budget.stats(s).errors).toBe(0)
    await budget.cleanup()
  })

  test("an ended or throwing event stream flips the guard to the hook without inventing compactions", async () => {
    for (const [label, stream] of [
      ["empty", emptyStream],
      ["throwing", failingStream("transport closed")],
    ] as const) {
      const harness = createBudgetHarness({ stream })
      const budget = await createSessionBudget(harness.ctx, config(), "ru")
      expect(harness.subscribed()).toBe(true)
      await waitFor(() => !budget.guard().eventLive, `${label} stream death`)
      expect(budget.guard()).toMatchObject({
        eventLive: false,
        compactionSource: "hook",
        available: true,
        streamFailures: 1,
      })
      expect(harness.hooks.has("session.compaction")).toBe(true)

      const s = sessionFor(`dead_${label}`)
      await (harness.hooks.get("session.compaction") as HookCallback)({ sessionID: s, system: [], messages: [] })
      const stats = budget.stats(s)
      expect(stats.compactionAttempts).toBe(1)
      expect(stats.compactions).toBe(0)
      // The stream failure belongs to the guard, not to the per-session hook errors.
      expect(stats.errors).toBe(0)
      expect(compactionLimitReached(budget.config, stats.compactions)).toBe(false)
      const input = contextInput(s, 100)
      await (harness.hooks.get("session.context") as HookCallback)(input)
      expect(contextNotes(input)).toHaveLength(1)
      expect(contextNotes(input)[0]).toContain("подтверждение ожидается")
      expect(contextNotes(input)[0]).not.toContain("Лимит исчерпан")
      await budget.cleanup()
    }
  })

  test("maxCompactions=0 disables the limit and never claims it is reached", async () => {
    expect(compactionLimitReached(config({ session: { ...DEFAULT_SESSION_GUARD, maxCompactions: 0 } }), 0)).toBe(false)
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, maxCompactions: 0 } }),
      "ru",
    )
    harness.events.push({ type: "session.compaction.ended", data: { sessionID: "ses_zero" } })
    await drain(harness)

    const input = contextInput("ses_zero", 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    const note = contextNotes(input)[0] ?? ""
    expect(note).toContain("лимит отключён")
    expect(note).not.toContain("Лимит исчерпан")
    expect(compactionLimitReached(budget.config, budget.stats("ses_zero").compactions)).toBe(false)
    await budget.cleanup()
  })

  test("handoff transfer: a fresh checkpoint becomes result.summary; ended confirms it without spending the lossy limit", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-budget-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("handoff_fresh")
      // The first touch pins `firstSeenAt`; the checkpoint must be written after it.
      await context(contextInput(s, 100))
      await writeCheckpoint(
        directory,
        "docs/planning/handoff-2026-12-11.md",
        "# Handoff\n\nСледующий шаг: закрыть срез.",
      )

      const input = compactionInput(s)
      await compaction(input)
      expect(input.result?.summary).toContain("Handoff checkpoint (дословно)")
      expect(input.result?.summary).toContain("Следующий шаг: закрыть срез.")
      expect(input.result?.summary).toContain("не lossy-пересказ")
      expect(input.result?.metadata).toMatchObject({
        source: "orch_uni.handoff",
        handoff: "docs/planning/handoff-2026-12-11.md",
      })
      expect(budget.stats(s)).toMatchObject({
        handoffCompactions: 0,
        compactions: 0,
        compactionAttempts: 1,
      })

      harness.events.push({ id: "evt_handoff_fresh", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      expect(budget.stats(s)).toMatchObject({
        handoffCompactions: 1,
        compactions: 0,
        compactionFailures: 0,
      })

      // The note is delivered once and names the verbatim checkpoint.
      const note = contextInput(s, 100)
      await context(note)
      const text = contextNotes(note).find((entry) => entry.includes("Компакция перенесена")) ?? ""
      expect(text).toContain("docs/planning/handoff-2026-12-11.md")
      expect(text).toContain("не пересказ")
      expect(text).toContain("этой же сессии")
      expect(text).toContain("Handoff-компакций: 1; lossy: 0/1")

      const again = contextInput(s, 100)
      await context(again)
      expect(contextNotes(again)).toHaveLength(0)
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("handoff transfer: a fresh state.md alone is a checkpoint (state fallback)", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-state-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "en")
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("handoff_state")
      await context(contextInput(s, 100))
      await writeCheckpoint(directory, "docs/planning/state.md", "# State\n\nNext: run the tests.")

      const input = compactionInput(s)
      await compaction(input)
      expect(input.result?.summary).toContain("Handoff checkpoint (verbatim): docs/planning/state.md")
      expect(input.result?.summary).toContain("## State: docs/planning/state.md")
      expect(input.result?.summary).toContain("Next: run the tests.")
      expect(input.result?.metadata).toMatchObject({
        source: "orch_uni.handoff",
        state: "docs/planning/state.md",
      })

      harness.events.push({ id: "evt_handoff_state", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      expect(budget.stats(s)).toMatchObject({ handoffCompactions: 1, compactions: 0 })
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("handoff transfer: stale, missing, unknown location and no session.get stay native", async () => {
    const cases = ["stale", "missing", "unknown", "no-get"] as const
    for (const label of cases) {
      const directory = await mkdtemp(path.join(tmpdir(), `orch-handoff-${label}-`))
      const harness = createBudgetHarness({
        events: true,
        workspace: directory,
        ...(label === "no-get"
          ? {}
          : {
              sessionGet: async () => (label === "unknown" ? { location: {} } : { location: { directory } }),
            }),
      })
      const budget = await createSessionBudget(harness.ctx, config(), "ru")
      try {
        const context = harness.hooks.get("session.context") as HookCallback
        const compaction = harness.hooks.get("session.compaction") as HookCallback
        const s = sessionFor(`handoff_${label}`)
        await context(contextInput(s, 100))
        if (label === "stale") {
          const stale = path.join(directory, "docs", "planning", "handoff-stale.md")
          await writeCheckpoint(directory, "docs/planning/handoff-stale.md", "# stale")
          await utimes(stale, new Date(Date.now() - 120_000), new Date(Date.now() - 120_000))
        } else if (label === "unknown" || label === "no-get") {
          // The file is fresh on disk, but an unknown location must not be guessed.
          await writeCheckpoint(directory, "docs/planning/handoff-unreachable.md", "# unreachable")
        }

        const input = compactionInput(s)
        await compaction(input)
        expect(input.result).toBeUndefined()
        expect(budget.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 0 })

        harness.events.push({ id: `evt_${label}`, type: "session.compaction.ended", data: { sessionID: s } })
        await drain(harness)
        expect(budget.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 1 })

        const note = contextInput(s, 100)
        await context(note)
        const text = contextNotes(note).join("\n")
        expect(text).toContain("Компакция #1")
        expect(text).toContain("Лимит исчерпан")
      } finally {
        await budget.cleanup()
        await rm(directory, { recursive: true, force: true })
      }
    }
  })

  test("handoff transfer: compactionTransfer native leaves the host result untouched", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-native-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, compactionTransfer: "native" } }),
      "ru",
    )
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("handoff_native")
      await context(contextInput(s, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-2026-12-11.md", "# Handoff\n\nНе трогать.")

      const input = compactionInput(s)
      await compaction(input)
      expect(input.result).toBeUndefined()

      harness.events.push({ id: "evt_handoff_native", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      expect(budget.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 1 })
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("handoff transfer: a failed compaction clears the pending handoff transfer", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-failed-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("handoff_failed")
      await context(contextInput(s, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-2026-12-11.md", "# Handoff")

      const input = compactionInput(s)
      await compaction(input)
      expect(input.result?.summary).toContain("Handoff checkpoint")
      harness.events.push({ id: "evt_handoff_failed", type: "session.compaction.failed", data: { sessionID: s } })
      await drain(harness)
      expect(budget.stats(s)).toMatchObject({
        handoffCompactions: 0,
        compactions: 0,
        compactionFailures: 1,
      })

      // A later ended event must count as a normal lossy compaction, not as the
      // failed attempt's handoff transfer.
      harness.events.push({ id: "evt_handoff_after_failed", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      expect(budget.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 1 })
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a large configured tool result is capped and the full text is written to a file", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 1000, headChars: 100 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("large")

    const result: Record<string, unknown> = { content: "y".repeat(5000), metadata: { previous: true } }
    await hook(toolCall(s, "call_1", "shell", result))

    const content = result.content as string
    expect(content.startsWith("y".repeat(100))).toBe(true)
    expect(content).toContain("5000 chars total")
    expect(content).toContain("full output:")
    expect(result.metadata).toEqual({
      previous: true,
      toolOutputGuard: { chars: 5000, path: expect.any(String) },
    })

    const file = (result.metadata as { toolOutputGuard: { path: string } }).toolOutputGuard.path
    expect(await readFile(file, "utf8")).toBe("y".repeat(5000))

    expect(budget.stats(s).outputsCapped).toBe(1)
    // The saved count is the whole original text minus the stub actually injected,
    // including its head, marker and path.
    expect(budget.stats(s).outputCharsSaved).toBe(5000 - content.length)
    await budget.cleanup()
  })

  test("array results keep file parts and replace only the text", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 1000, headChars: 100 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("array")

    const filePart = { type: "file", uri: "data:image/png;base64,xx", mime: "image/png" }
    const result: Record<string, unknown> = {
      content: [{ type: "text", text: "y".repeat(5000) }, filePart],
      metadata: {},
    }
    await hook(toolCall(s, "call_array", "shell", result))

    const parts = result.content as { type: string; text?: string; uri?: string; mime?: string }[]
    expect(parts).toHaveLength(2)
    expect(parts[0]?.type).toBe("text")
    expect(parts[0]?.text).toContain("5000 chars total")
    expect(parts[1]).toEqual(filePart)

    const file = (result.metadata as { toolOutputGuard: { path: string } }).toolOutputGuard.path
    expect(await readFile(file, "utf8")).toBe("y".repeat(5000))
    await budget.cleanup()
  })

  test("the head never ends on a lone surrogate", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 1000, headChars: 10 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("surrogate")

    const text = `${"a".repeat(9)}\u{1F600}${"b".repeat(1500)}`
    const result: Record<string, unknown> = { content: text, metadata: {} }
    await hook(toolCall(s, "call_surrogate", "shell", result))

    const stub = result.content as string
    const head = stub.slice(0, stub.indexOf("\n\n"))
    expect(head).toBe(`${"a".repeat(9)}\u{1F600}`)
    expect(head.length).toBe(11)
    expect(/[\uD800-\uDBFF]$/.test(head)).toBe(false)
    await budget.cleanup()
  })

  test("a stub that is not shorter than the text is never applied", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 100, headChars: 100 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("stub")

    for (const [id, length] of [
      ["call_exact", 100],
      ["call_over", 101],
    ] as const) {
      const result: Record<string, unknown> = { content: "z".repeat(length), metadata: {} }
      await hook(toolCall(s, id, "shell", result))
      expect(result.content).toHaveLength(length)
      expect(result.metadata).toEqual({})
    }

    expect(budget.stats(s).outputsCapped).toBe(0)
    expect(budget.stats(s).errors).toBe(0)
    await budget.cleanup()
  })

  test("exactly maxChars is untouched and one character more is capped", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 1000, headChars: 100 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("boundary")

    const exact: Record<string, unknown> = { content: "z".repeat(1000), metadata: {} }
    await hook(toolCall(s, "call_exact", "shell", exact))
    expect(exact.content).toHaveLength(1000)
    expect(exact.metadata).toEqual({})

    const over: Record<string, unknown> = { content: "z".repeat(1001), metadata: {} }
    await hook(toolCall(s, "call_over", "shell", over))
    expect((over.content as string).length).toBeLessThan(1001)

    const file = (over.metadata as { toolOutputGuard: { path: string; chars: number } }).toolOutputGuard
    expect(file.chars).toBe(1001)
    expect(typeof file.path).toBe("string")
    expect(await readFile(file.path, "utf8")).toBe("z".repeat(1001))

    expect(budget.stats(s)).toMatchObject({ outputsCapped: 1, errors: 0 })
    await budget.cleanup()
  })

  test("a lone surrogate is normalized once for the file, the head and the stub", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 1000, headChars: 100 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("lone_surrogate")

    const text = `${"a".repeat(50)}\uD800${"b".repeat(4000)}`
    const result: Record<string, unknown> = { content: text, metadata: {} }
    await hook(toolCall(s, "call_lone", "shell", result))

    const stub = result.content as string
    const normalized = text.toWellFormed()
    const file = (result.metadata as { toolOutputGuard: { path: string; chars: number } }).toolOutputGuard
    const written = await readFile(file.path, "utf8")
    const head = stub.slice(0, stub.indexOf("\n\n"))

    // The file holds exactly the string the stub counts and heads.
    expect(written).toBe(normalized)
    expect(head).toBe(normalized.slice(0, head.length))
    expect(written.startsWith(head)).toBe(true)
    expect(stub).toContain(`${written.length} chars total`)
    expect(file.chars).toBe(written.length)
    expect(budget.stats(s).errors).toBe(0)
    await budget.cleanup()
  })

  test("a kit tool named by segment in the config is still never capped at runtime", async () => {
    // `readSessionBudgetOptions` drops such an entry; a config object built in
    // process can bypass the parser, so the runtime refuses the tool by its raw name.
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, tools: ["session_stats"], maxChars: 100, headChars: 10 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("kit_tool")

    for (const tool of ["orch_uni.session_stats", "orch_uni_session_stats", "session_stats"]) {
      const result: Record<string, unknown> = { content: "q".repeat(500), metadata: {} }
      await hook(toolCall(s, `call_${tool}`, tool, result))
      expect(result.content).toHaveLength(500)
      expect(result.metadata).toEqual({})
    }
    expect(budget.stats(s)).toMatchObject({ toolCalls: 3, outputsCapped: 0, errors: 0 })
    await budget.cleanup()
  })

  test("an empty effective tool list reports capping as disabled", async () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      { toolOutputGuard: { tools: [], maxChars: 100, headChars: 10 } },
      (message) => warnings.push(message),
    )
    expect(warnings.some((line) => line.includes("the list is empty"))).toBe(true)

    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, parsed, "ru")
    expect(budget.guard()).toMatchObject({ toolOutputEnabled: false, toolOutputTools: [] })

    const result: Record<string, unknown> = { content: "q".repeat(500), metadata: {} }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(
      toolCall("ses_empty_tools", "call_empty", "shell", result),
    )
    expect(result.content).toHaveLength(500)
    expect(result.metadata).toEqual({})
    expect(budget.stats("ses_empty_tools")).toMatchObject({ outputsCapped: 0, errors: 0 })
    await budget.cleanup()
  })

  test("an externally removed session directory heals on the next cap", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 1000, headChars: 100 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("heal")

    const first: Record<string, unknown> = { content: "a".repeat(5000), metadata: {} }
    await hook(toolCall(s, "call_a", "shell", first))
    await rm(path.dirname((first.metadata as { toolOutputGuard: { path: string } }).toolOutputGuard.path), {
      recursive: true,
      force: true,
    })

    const second: Record<string, unknown> = { content: "b".repeat(5000), metadata: {} }
    await hook(toolCall(s, "call_b", "shell", second))
    expect((second.content as string).length).toBeLessThan(5000)
    const file = (second.metadata as { toolOutputGuard: { path: string } }).toolOutputGuard.path
    expect(await readFile(file, "utf8")).toBe("b".repeat(5000))

    const third: Record<string, unknown> = { content: "c".repeat(5000), metadata: {} }
    await hook(toolCall(s, "call_c", "shell", third))
    expect((third.content as string).length).toBeLessThan(5000)
    expect(budget.stats(s)).toMatchObject({ outputsCapped: 3, errors: 0 })
    await budget.cleanup()
  })

  test("a frozen tool result leaves no orphaned file and counts one error", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "audit-frozen-result-"))
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 100, headChars: 10 } }),
      "ru",
      () => {},
      { createOutputRoot: async () => root },
    )
    const s = sessionFor("frozen_result")
    const result = Object.freeze({ content: "w".repeat(5000), metadata: {} })
    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(s, "call_frozen", "shell", result))

    // Neither the content nor the metadata changed; the written file is gone.
    expect(result.content).toHaveLength(5000)
    expect(result.metadata).toEqual({})
    expect(budget.stats(s)).toMatchObject({ errors: 1, outputsCapped: 0 })
    const entries = await readdir(root, { recursive: true, withFileTypes: true })
    expect(entries.filter((entry) => entry.isFile())).toEqual([])
    await budget.cleanup()
    await rm(root, { recursive: true, force: true })
  })

  test("a silently ignored tool result assignment leaves no orphaned file", async () => {
    // A host may expose `content`/`metadata` as accessors whose setter quietly
    // drops the value: no throw, but the stub never lands. The guard must notice
    // and remove the written file instead of reporting a successful cap.
    const root = await mkdtemp(path.join(tmpdir(), "audit-silent-result-"))
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 100, headChars: 10 } }),
      "ru",
      () => {},
      { createOutputRoot: async () => root },
    )
    const s = sessionFor("silent_result")
    const original = "s".repeat(5000)
    const content = original
    const metadata: Record<string, unknown> = {}
    const result: Record<string, unknown> = {}
    Object.defineProperty(result, "content", {
      enumerable: true,
      get: () => content,
      set: () => {},
    })
    Object.defineProperty(result, "metadata", {
      enumerable: true,
      get: () => metadata,
      set: () => {},
    })

    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(s, "call_silent", "shell", result))

    expect(result.content).toBe(original)
    expect(result.metadata).toEqual({})
    expect(budget.stats(s)).toMatchObject({ errors: 1, outputsCapped: 0 })
    const entries = await readdir(root, { recursive: true, withFileTypes: true })
    expect(entries.filter((entry) => entry.isFile())).toEqual([])
    await budget.cleanup()
    await rm(root, { recursive: true, force: true })
  })

  test("other tools, small outputs and failed calls are untouched", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("other")

    const readResult = { content: "z".repeat(50_000) }
    await hook(toolCall(s, "call_2", "read", readResult))
    expect(readResult.content).toHaveLength(50_000)

    const smallResult = { content: "short" }
    await hook(toolCall(s, "call_3", "shell", smallResult))
    expect(smallResult.content).toBe("short")

    const failed = { content: "e".repeat(50_000) }
    await hook(toolCall(s, "call_4", "shell", failed, "error"))
    expect(failed.content).toHaveLength(50_000)

    expect(budget.stats(s).toolCalls).toBe(3)
    expect(budget.stats(s).outputsCapped).toBe(0)
    expect(budget.stats(s).toolCallsByTool).toEqual({ read: 1, shell: 2 })
    expect(budget.stats(s).toolOutputsCappedByTool).toEqual({ read: 0, shell: 0 })
    await budget.cleanup()
  })

  test("per-tool counters split calls and capped outputs by normalized name", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 100, headChars: 10 } }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("per_tool")

    const capped = { content: "q".repeat(500), metadata: {} }
    const small = { content: "short", metadata: {} }
    const read = { content: "r".repeat(500), metadata: {} }
    await hook(toolCall(s, "per_1", "shell", capped))
    await hook(toolCall(s, "per_2", "shell", small))
    await hook(toolCall(s, "per_3", "read", read))

    const stats = budget.stats(s)
    expect(stats.toolCallsByTool).toEqual({ shell: 2, read: 1 })
    expect(stats.toolOutputsCappedByTool).toEqual({ shell: 1, read: 0 })
    expect(stats.toolCalls).toBe(3)
    expect(stats.outputsCapped).toBe(1)
    await budget.cleanup()
  })

  test("tool names that shadow Object.prototype do not corrupt the per-tool counters", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        toolOutput: {
          ...DEFAULT_TOOL_OUTPUT_GUARD,
          tools: ["constructor", "__proto__"],
          maxChars: 100,
          headChars: 10,
        },
      }),
      "ru",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("proto")

    await hook(toolCall(s, "proto_1", "constructor", { content: "c".repeat(500), metadata: {} }))
    await hook(toolCall(s, "proto_2", "__proto__", { content: "short", metadata: {} }))

    const stats = budget.stats(s)
    expect(stats.toolCalls).toBe(2)
    expect(stats.toolCallsByTool["constructor"]).toBe(1)
    expect(stats.toolCallsByTool["__proto__"]).toBe(1)
    expect(stats.toolOutputsCappedByTool["constructor"]).toBe(1)
    expect(stats.toolOutputsCappedByTool["__proto__"]).toBe(0)
    // The exposed maps are ordinary objects with own data properties.
    expect(Object.getPrototypeOf(stats.toolCallsByTool)).toBe(Object.prototype)
    expect(JSON.stringify(stats.toolCallsByTool)).toBe('{"constructor":1,"__proto__":1}')
    expect(JSON.stringify(stats.toolOutputsCappedByTool)).toBe('{"constructor":1,"__proto__":0}')
    await budget.cleanup()
  })

  test("a namespaced tool name in the config is normalized to the runtime tool", async () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      { toolOutputGuard: { tools: ["functions.SHELL"], maxChars: 100, headChars: 10 } },
      (message) => warnings.push(message),
    )
    expect(parsed.toolOutput.tools).toEqual(["shell"])
    expect(warnings).toEqual([])
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, parsed, "ru")
    const s = sessionFor("upper")
    const result: Record<string, unknown> = { content: "q".repeat(500), metadata: {} }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(
      toolCall(s, "call_upper", "functions.shell", result),
    )
    expect(result.metadata).toMatchObject({ toolOutputGuard: { chars: 500, path: expect.any(String) } })
    expect(budget.stats(s).toolCallsByTool).toEqual({ shell: 1 })
    expect(budget.stats(s).toolOutputsCappedByTool).toEqual({ shell: 1 })
    await budget.cleanup()
  })

  test("cleanup disposes every registration and is idempotent", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    await budget.cleanup()
    await budget.cleanup()
    expect(harness.disposed.sort()).toEqual(["session.compaction", "session.context", "tool.execute.after"])
  })

  test("cleanup reports a terminal guard state even when the host ignores abort", async () => {
    // A stream whose `next()` never settles and which never looks at the signal.
    const pending: ((value: IteratorResult<unknown>) => void)[] = []
    const stubborn: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]: () => ({ next: () => new Promise((resolve) => pending.push(resolve)) }),
    }
    const harness = createBudgetHarness({ stream: stubborn })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    expect(budget.guard()).toMatchObject({ eventLive: true, compactionSource: "event" })

    // The terminal state is visible as soon as unload starts, not one microtask
    // later: a stats call racing the unload must not see a live subscription.
    const unloading = budget.cleanup()
    expect(budget.guard()).toMatchObject({ eventLive: false, compactionSource: "hook" })
    await unloading
    expect(budget.guard()).toMatchObject({
      eventLive: false,
      compactionSource: "hook",
      streamFailures: 0,
    })

    // The host still holds the iterator: an event fed afterwards must not be consumed.
    pending.shift()?.({ done: false, value: { type: "session.created", data: { sessionID: "ses_late_event" } } })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(budget.tracked("ses_late_event")).toBe(false)
  })

  test("a subscription that is not an async iterable degrades to the hook", async () => {
    const rejections: unknown[] = []
    const onRejection = (reason: unknown) => rejections.push(reason)
    process.on("unhandledRejection", onRejection)
    try {
      for (const stream of [
        {},
        Promise.resolve({}),
        // A factory that yields null: the iterable is present but has no iterator.
        { [Symbol.asyncIterator]: () => null },
      ]) {
        const harness = createBudgetHarness({ stream: stream as unknown as AsyncIterable<unknown> })
        // Setup must not throw: a broken host degrades to the always-registered hook.
        const budget = await createSessionBudget(harness.ctx, config(), "ru")
        expect(harness.subscribed()).toBe(true)
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(budget.guard()).toMatchObject({
          compactionSource: "hook",
          eventLive: false,
          streamFailures: 1,
        })
        expect([...harness.hooks.keys()].sort()).toEqual([
          "session.compaction",
          "session.context",
          "tool.execute.after",
        ])
        const s = sessionFor("no_iterator")
        const input = contextInput(s, 100_000)
        await (harness.hooks.get("session.context") as HookCallback)(input)
        expect(budget.stats(s).requests).toBe(1)
        await budget.cleanup()
      }
      // Nothing escaped into the process: the fire-and-forget task handled it.
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(rejections).toEqual([])
    } finally {
      process.off("unhandledRejection", onRejection)
    }
  })

  test("cleanup survives a host iterator with a throwing return getter", async () => {
    const rejections: unknown[] = []
    const onRejection = (reason: unknown) => rejections.push(reason)
    process.on("unhandledRejection", onRejection)
    try {
      const stream: AsyncIterable<unknown> = {
        [Symbol.asyncIterator]: () => {
          const iterator = { next: () => new Promise<IteratorResult<unknown>>(() => {}) }
          Object.defineProperty(iterator, "return", {
            get() {
              throw new Error("hostile return getter")
            },
          })
          return iterator as AsyncIterator<unknown>
        },
      }
      const harness = createBudgetHarness({ stream })
      const budget = await createSessionBudget(harness.ctx, config(), "ru")
      expect(budget.guard().eventLive).toBe(true)

      // The close runs inside the subscription `finally`: it must not throw out of it.
      await budget.cleanup()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(budget.guard()).toMatchObject({ eventLive: false, compactionSource: "hook", streamFailures: 0 })
      expect(rejections).toEqual([])
    } finally {
      process.off("unhandledRejection", onRejection)
    }
  })

  test("cleanup finalizes the host iterator", async () => {
    let finalized = false
    const stream: AsyncIterable<unknown> = {
      [Symbol.asyncIterator]: () => ({
        next: () => new Promise<IteratorResult<unknown>>(() => {}),
        return: async () => {
          finalized = true
          return { done: true, value: undefined }
        },
      }),
    }
    const harness = createBudgetHarness({ stream })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    expect(budget.guard().eventLive).toBe(true)

    await budget.cleanup()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(finalized).toBe(true)
    expect(budget.guard()).toMatchObject({ eventLive: false, compactionSource: "hook", streamFailures: 0 })
  })

  test("undefined or null hook input is ignored without throwing or counting", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    for (const name of ["session.context", "session.compaction", "tool.execute.after"]) {
      const hook = harness.hooks.get(name) as HookCallback
      await hook(undefined)
      await hook(null)
    }
    expect(budget.tracked("")).toBe(false)
    expect(budget.stats("")).toMatchObject({ requests: 0, compactions: 0, toolCalls: 0, errors: 0 })
    await budget.cleanup()
  })

  test("a host without hook domains degrades to counters with a warning", async () => {
    const warnings: string[] = []
    const budget = await createSessionBudget({} as unknown as Plugin.Context, config(), "ru", (message) =>
      warnings.push(message),
    )
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("session guard disabled")
    expect(budget.available).toBe(false)
    expect(budget.tracked("ses_missing")).toBe(false)
    expect(budget.guard()).toEqual({
      available: false,
      hooksRegistered: false,
      sessionEnabled: true,
      toolOutputEnabled: false,
      toolOutputTools: [...DEFAULT_TOOL_OUTPUT_GUARD.tools],
      toolOutputMaxCharsPerSession: 2_000_000,
      toolOutputSessionMode: "note",
      toolOutputAdvisoryChars: 50_000,
      sessionOutputStopEnforced: false,
      compactionSource: "hook",
      eventLive: false,
      streamFailures: 0,
      unkeyedCalls: 0,
    })
    expect(budget.stats("ses_missing")).toMatchObject({
      sessionID: "ses_missing",
      requests: 0,
      errors: 0,
      compactionSource: "hook",
    })
    await budget.cleanup()
  })

  test("a failing hook registration reports an unavailable guard and disposes what was registered", async () => {
    const warnings: string[] = []
    const harness = createBudgetHarness({ failingHooks: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru", (message) => warnings.push(message))
    expect(budget.available).toBe(false)
    expect(budget.guard()).toMatchObject({ available: false, hooksRegistered: false })
    expect(warnings.some((line) => line.includes("hook registration failed"))).toBe(true)
    expect(harness.hooks.size).toBe(0)
    await budget.cleanup()
  })

  test("a disabled guard counts tools but never injects or caps", async () => {
    const harness = createBudgetHarness()
    const disabled = config({
      session: { ...DEFAULT_SESSION_GUARD, enabled: false },
      toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, enabled: false },
    })
    const budget = await createSessionBudget(harness.ctx, disabled, "ru")
    const s = sessionFor("disabled")

    const input = contextInput(s, 600_000)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)).toHaveLength(0)

    const result: Record<string, unknown> = { content: "q".repeat(50_000) }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(s, "call_5", "shell", result))
    expect(result.content).toHaveLength(50_000)
    expect(result.metadata).toBeUndefined()

    const stats = budget.stats(s)
    expect(stats.requests).toBe(1)
    expect(stats.toolCalls).toBe(1)
    expect(stats.outputsCapped).toBe(0)
    expect(stats.toolCallsByTool).toEqual({ shell: 1 })
    expect(stats.toolOutputsCappedByTool).toEqual({ shell: 0 })
    expect(budget.guard()).toEqual({
      available: true,
      hooksRegistered: true,
      sessionEnabled: false,
      toolOutputEnabled: false,
      toolOutputTools: [...DEFAULT_TOOL_OUTPUT_GUARD.tools],
      toolOutputMaxCharsPerSession: 2_000_000,
      toolOutputSessionMode: "note",
      toolOutputAdvisoryChars: 50_000,
      sessionOutputStopEnforced: false,
      compactionSource: "hook",
      eventLive: false,
      streamFailures: 0,
      unkeyedCalls: 0,
    })
    await budget.cleanup()
  })

  test("tracked follows events: session.created marks, session.deleted forgets", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("tracked")

    harness.events.push({ type: "session.created", data: { sessionID: s } })
    await drain(harness)
    expect(budget.tracked(s)).toBe(true)

    harness.events.push({ type: "session.deleted", data: { sessionID: s } })
    await drain(harness)
    expect(budget.tracked(s)).toBe(false)
    expect(budget.stats(s).requests).toBe(0)
    await budget.cleanup()
  })

  test("a late event or hook after session.deleted does not resurrect the session", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const s = sessionFor("tombstone")

    harness.events.push({ type: "session.created", data: { sessionID: s } })
    harness.events.push({ id: "evt_before_delete", type: "session.compaction.ended", data: { sessionID: s } })
    harness.events.push({ type: "session.deleted", data: { sessionID: s } })
    await drain(harness)
    expect(budget.tracked(s)).toBe(false)
    expect(budget.stats(s)).toMatchObject({ requests: 0, compactions: 0 })

    // Late events for the deleted id are ignored, not counted into a fresh state.
    harness.events.push({ id: "evt_after_delete", type: "session.compaction.ended", data: { sessionID: s } })
    harness.events.push({ id: "evt_after_delete_failed", type: "session.compaction.failed", data: { sessionID: s } })
    await drain(harness)
    expect(budget.tracked(s)).toBe(false)
    expect(budget.stats(s)).toMatchObject({ compactions: 0, compactionFailures: 0 })

    // Hooks for the deleted id are ignored too.
    const context = harness.hooks.get("session.context") as HookCallback
    await (harness.hooks.get("session.compaction") as HookCallback)({ sessionID: s, system: [], messages: [] })
    await context(contextInput(s, 100))
    expect(budget.tracked(s)).toBe(false)
    expect(budget.stats(s)).toMatchObject({ requests: 0, compactionAttempts: 0 })

    // `session.created` lifts the tombstone: a reused id starts clean.
    harness.events.push({ type: "session.created", data: { sessionID: s } })
    await drain(harness)
    expect(budget.tracked(s)).toBe(true)
    await context(contextInput(s, 100))
    expect(budget.stats(s).requests).toBe(1)
    await budget.cleanup()
  })

  test("a tmpdir inside the workspace is reported once at setup", async () => {
    // The workspace must contain os.tmpdir() for the warning branch.
    const workspace = path.dirname(path.resolve(tmpdir()))
    const warnings: string[] = []
    const harness = createBudgetHarness({ workspace })
    const budget = await createSessionBudget(harness.ctx, config(), "ru", (message) => warnings.push(message))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("inside the workspace")
    await budget.cleanup()
  })

  test("a write failure leaves the frozen tool result untouched and counts one error", async () => {
    const harness = createBudgetHarness()
    const root = await mkdtemp(path.join(tmpdir(), "audit-write-fail-"))
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 100, headChars: 10 } }),
      "ru",
      () => {},
      { createOutputRoot: async () => root },
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("frozen")
    // The setup succeeded, then the root disappeared: the session directory cannot
    // be created, so the cap fails instead of writing anywhere.
    await rm(root, { recursive: true, force: true })

    const result: Record<string, unknown> = { content: "w".repeat(5000), metadata: { previous: true } }
    await hook(toolCall(s, "call_frozen", "shell", result))

    expect(result.content).toBe("w".repeat(5000))
    expect(result.metadata).toEqual({ previous: true })
    expect(budget.stats(s).errors).toBe(1)
    expect(budget.stats(s).outputsCapped).toBe(0)
    await budget.cleanup()
  })
})

describe("v0.12.1: handoff-ended classification", () => {
  test("a forged top-level handoff tag without a local pending is lossy and does not reset the stop", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-forged-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "ru",
    )
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const before = harness.hooks.get("tool.execute.before") as HookCallback
      const s = sessionFor("forged_tag")
      await context(contextInput(s, 10_000))
      expect(budget.stats(s).budgetStop).toBe(true)
      await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/заблокирован/)

      // No compaction hook ran in this instance: a top-level tag cannot prove
      // the summary was our handoff, so the ended event must not credit it or
      // reset the hard stop (fail-closed, the 0.12.0 behaviour).
      harness.events.push({
        id: "evt_forged_tag",
        type: "session.compaction.ended",
        metadata: { source: "orch_uni.handoff", handoff: "docs/planning/handoff-forged.md" },
        data: { sessionID: s },
      })
      await drain(harness)
      expect(budget.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 1, budgetStop: true })
      await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/заблокирован/)

      const note = contextInput(s, 100)
      await context(note)
      const text = contextNotes(note).join("\n")
      expect(text).toContain("Компакция #1")
      expect(text).not.toContain("Компакция перенесена")
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("an ended event with tokens/cost and a pending handoff is a lossy mismatch", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-mismatch-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const journal = new EventJournal(harness.ctx.storage)
    const budget = await createSessionBudget(harness.ctx, config(), "ru", () => {}, { journal })
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("handoff_mismatch")
      await context(contextInput(s, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-mismatch.md", "# Handoff")
      const input = compactionInput(s)
      await compaction(input)
      expect(input.result?.summary).toContain("Handoff checkpoint")

      harness.events.push({
        id: "evt_handoff_mismatch",
        type: "session.compaction.ended",
        metadata: { source: "orch_uni.handoff" },
        data: {
          sessionID: s,
          tokens: { input: 10, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
          cost: 0.01,
        },
      })
      await drain(harness)
      // The model ran: the host ignored the transfer, so this is a lossy
      // compaction and the anomaly is journaled, not presented as a handoff.
      expect(budget.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 1 })

      const note = contextInput(s, 100)
      await context(note)
      const text = contextNotes(note).join("\n")
      expect(text).toContain("Компакция #1")
      expect(text).not.toContain("Компакция перенесена")

      await journal.flush()
      const events = (await journal.read(s)).events.filter((event) => event.kind === "compaction")
      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ kind: "compaction", count: 1, handoffMismatch: true })
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a native ended event without pending or tags stays lossy", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "en")
    const s = sessionFor("native_ended")
    harness.events.push({ id: "evt_native_ended", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)
    expect(budget.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 1 })
    await budget.cleanup()
  })

  test("untagged multi-instance: only the pending instance credits the handoff; the other counts lossy", async () => {
    const storage = new Map<string, unknown>()
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-multi-"))
    const options = {
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
      storage,
    }
    const firstHarness = createBudgetHarness(options)
    const secondHarness = createBudgetHarness(options)
    const first = await createSessionBudget(firstHarness.ctx, config(), "en")
    const second = await createSessionBudget(secondHarness.ctx, config(), "en")
    try {
      const s = sessionFor("multi_handoff")
      // Instance A owns the pending result (it ran the compaction hook).
      await (firstHarness.hooks.get("session.context") as HookCallback)(contextInput(s, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-multi.md", "# Handoff")
      const input = compactionInput(s)
      await (firstHarness.hooks.get("session.compaction") as HookCallback)(input)
      expect(input.result?.summary).toContain("Handoff checkpoint")

      const event = { id: "evt_multi_handoff", type: "session.compaction.ended", data: { sessionID: s } }
      firstHarness.events.push(event)
      secondHarness.events.push(event)
      await Promise.all([drain(firstHarness), drain(secondHarness)])
      expect(first.stats(s)).toMatchObject({ handoffCompactions: 1, compactions: 0 })
      // B has neither a pending result nor a trusted tag: the same event is
      // classified conservatively as lossy (documented fail-closed limit).
      expect(second.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 1 })
      await first.flush?.()
      await second.flush?.()
      const document = parsePersistedState(storage.get(`${SESSION_STATE_KEY_PREFIX}${s}`))
      expect(document?.compactions).toBe(1)
    } finally {
      await first.cleanup()
      await second.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a forged 100KB metadata.handoff never reaches the context note", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-inject-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const forged = `docs/planning/LEAK${"Z".repeat(100_000)}.md`

      // (a) A local pending exists: the note uses our own relative path and
      // never the host-supplied metadata.
      const withPending = sessionFor("inject_pending")
      await context(contextInput(withPending, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-safe.md", "# Handoff")
      await compaction(compactionInput(withPending))
      harness.events.push({
        id: "evt_inject_pending",
        type: "session.compaction.ended",
        metadata: { source: "orch_uni.handoff", handoff: forged },
        data: { sessionID: withPending },
      })
      await drain(harness)
      expect(budget.stats(withPending)).toMatchObject({ handoffCompactions: 1, compactions: 0 })
      const pendingNote = contextInput(withPending, 100)
      await context(pendingNote)
      const pendingText = contextNotes(pendingNote).join("\n")
      expect(pendingText).toContain("docs/planning/handoff-safe.md")
      expect(pendingText).not.toContain("LEAK")
      expect(pendingText.length).toBeLessThan(2000)

      // (b) No pending: a forged tagged event is lossy and queues no handoff
      // note at all, so there is nothing to inject.
      const withoutPending = sessionFor("inject_none")
      harness.events.push({
        id: "evt_inject_none",
        type: "session.compaction.ended",
        metadata: { source: "orch_uni.handoff", handoff: forged },
        data: { sessionID: withoutPending },
      })
      await drain(harness)
      expect(budget.stats(withoutPending)).toMatchObject({ handoffCompactions: 0, compactions: 1 })
      const lossyNote = contextInput(withoutPending, 100)
      await context(lossyNote)
      const lossyText = contextNotes(lossyNote).join("\n")
      expect(lossyText).toContain("Компакция #1")
      expect(lossyText).not.toContain("LEAK")
      expect(lossyText.length).toBeLessThan(2000)
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a checkpoint cut at 20k adds the truncation warning to the confirmed note", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-cut-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("handoff_cut")
      await context(contextInput(s, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-cut.md", "y".repeat(30_000))
      const input = compactionInput(s)
      await compaction(input)
      expect(input.result?.summary?.length).toBeLessThanOrEqual(20_000)

      harness.events.push({ id: "evt_handoff_cut", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      const note = contextInput(s, 100)
      await context(note)
      const text = contextNotes(note).join("\n")
      expect(text).toContain("summary усечён до 20k")
      expect(text).toContain("полный файл — docs/planning/handoff-cut.md")
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a cut state.md is named in the truncation warning, not the handoff", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-state-cut-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("handoff_state_cut")
      await context(contextInput(s, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-big.md", "h".repeat(15_000))
      await writeCheckpoint(directory, "docs/planning/state.md", "s".repeat(15_000))
      const input = compactionInput(s)
      await compaction(input)
      expect(input.result?.summary?.length).toBeLessThanOrEqual(20_000)

      harness.events.push({ id: "evt_handoff_state_cut", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      const note = contextInput(s, 100)
      await context(note)
      const text = contextNotes(note).join("\n")
      expect(text).toContain("summary усечён до 20k")
      // The state body was the one cut: the warning must name state.md, not the
      // primary handoff.
      expect(text).toContain("полный файл — docs/planning/state.md")
      expect(text).not.toContain("полный файл — docs/planning/handoff-big.md")
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a frozen compaction payload is fail-open: one error, no pending, the ended event is lossy", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-frozen-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("frozen_result")
      await context(contextInput(s, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-frozen.md", "# Handoff")

      const input = Object.freeze(compactionInput(s))
      await expect(compaction(input)).resolves.toBeUndefined()
      expect(input.result).toBeUndefined()
      expect(budget.stats(s).errors).toBe(1)

      harness.events.push({ id: "evt_frozen_result", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      expect(budget.stats(s)).toMatchObject({ handoffCompactions: 0, compactions: 1 })
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("sessionGuard.enabled=false leaves the host result untouched and finds no handoff", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-disabled-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, enabled: false } }),
      "ru",
    )
    try {
      await writeCheckpoint(directory, "docs/planning/handoff-disabled.md", "# Handoff")
      const input = compactionInput(sessionFor("guard_disabled"))
      await (harness.hooks.get("session.compaction") as HookCallback)(input)
      expect(input.result).toBeUndefined()
      expect(budget.stats(input.sessionID)).toMatchObject({
        compactionAttempts: 1,
        handoffCompactions: 0,
        compactions: 0,
      })
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })
})

describe("v0.12.1: a confirmed handoff compaction resets the hard stop", () => {
  for (const mode of ["block", "handoff"] as const) {
    test(`${mode}: the reset clears budgetStop, tools work again, a new growth re-arms`, async () => {
      const directory = await mkdtemp(path.join(tmpdir(), `orch-handoff-reset-${mode}-`))
      const harness = createBudgetHarness({
        events: true,
        workspace: directory,
        sessionGet: async () => ({ location: { directory } }),
      })
      const budget = await createSessionBudget(
        harness.ctx,
        config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: mode } }),
        "ru",
      )
      try {
        const context = harness.hooks.get("session.context") as HookCallback
        const compaction = harness.hooks.get("session.compaction") as HookCallback
        const before = harness.hooks.get("tool.execute.before") as HookCallback
        const s = sessionFor(`reset_${mode}`)

        await context(contextInput(s, 10_000))
        expect(budget.stats(s).budgetStop).toBe(true)
        await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/заблокирован/)

        await writeCheckpoint(directory, "docs/planning/handoff-reset.md", "# Handoff\n\nNext: same session.")
        const input = compactionInput(s)
        await compaction(input)
        expect(input.result?.summary).toContain("Handoff checkpoint")

        harness.events.push({ id: `evt_reset_${mode}`, type: "session.compaction.ended", data: { sessionID: s } })
        await drain(harness)
        expect(budget.stats(s)).toMatchObject({ budgetStop: false, handoffCompactions: 1, compactions: 0 })

        // The next context is small: the confirmed handoff note goes out and
        // shell/read/execute/MCP are allowed again in this same session.
        const small = contextInput(s, 100)
        await context(small)
        const smallText = contextNotes(small).join("\n")
        expect(smallText).toContain("Компакция перенесена")
        expect(smallText).toContain("Продолжай этот же срез в этой же сессии")
        for (const tool of ["shell", "read", "execute", "mcp.server.tool"]) {
          await expect(before({ sessionID: s, tool, input: {} }), tool).resolves.toBeUndefined()
        }

        // The reset is not a bypass: a new growth arms the stop again.
        await context(contextInput(s, 10_000))
        expect(budget.stats(s).budgetStop).toBe(true)
        await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/заблокирован/)
      } finally {
        await budget.cleanup()
        await rm(directory, { recursive: true, force: true })
      }
    })
  }

  test("block: the reset survives a reload; a stale sibling document cannot resurrect budgetStop", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-reload-"))
    const storage = new Map<string, unknown>()
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
      storage,
    })
    const cfg = config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } })
    const first = await createSessionBudget(harness.ctx, cfg, "ru")
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("reset_reload")
      await context(contextInput(s, 10_000))
      expect(first.stats(s).budgetStop).toBe(true)
      await writeCheckpoint(directory, "docs/planning/handoff-reload.md", "# Handoff")
      await compaction(compactionInput(s))

      harness.events.push({ id: "evt_reset_reload", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      expect(first.stats(s).budgetStop).toBe(false)
      await first.flush?.()

      const key = `${SESSION_STATE_KEY_PREFIX}${s}`
      const stored = parsePersistedState(storage.get(key))
      expect(stored?.budgetEpoch).toBe(1)
      // A sibling that still holds the pre-reset flags writes epoch 0; the
      // merge must keep the reset (epoch 1 + false) instead of OR-ing true back.
      const stale = parsePersistedState({
        v: 2,
        instances: ["sibling"],
        budgetEpoch: 0,
        budgetStop: true,
        hardStopWarned: true,
        pendingHardStop: true,
        outputPersisted: true,
        usage: {},
      })
      storage.set(key, mergePersistedDocuments(stored, stale!))
      await first.cleanup()

      const second = await createSessionBudget(harness.ctx, cfg, "ru")
      await second.ensureLoaded?.(s)
      expect(second.stats(s).budgetStop).toBe(false)
      const small = contextInput(s, 100)
      await (harness.hooks.get("session.context") as HookCallback)(small)
      expect(second.stats(s).budgetStop).toBe(false)
      const before = harness.hooks.get("tool.execute.before") as HookCallback
      await expect(before({ sessionID: s, tool: "shell", input: {} })).resolves.toBeUndefined()
      await second.cleanup()
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a native compaction does not reset the stop", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const s = sessionFor("native_keep")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    expect(budget.stats(s).budgetStop).toBe(true)

    harness.events.push({ id: "evt_native_keep", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)
    expect(budget.stats(s)).toMatchObject({ budgetStop: true, compactions: 1, handoffCompactions: 0 })
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/blocked/)
    await budget.cleanup()
  })

  test("note mode remains non-blocking; a confirmed pending handoff resets the flag", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-note-reset-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "note" } }),
      "ru",
    )
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("note_reset")
      await context(contextInput(s, 10_000))
      expect(budget.stats(s).budgetStop).toBe(true)
      expect(harness.hooks.has("tool.execute.before")).toBe(false)

      await writeCheckpoint(directory, "docs/planning/handoff-note.md", "# Handoff")
      await compaction(compactionInput(s))
      harness.events.push({ id: "evt_note_reset", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      expect(budget.stats(s)).toMatchObject({ budgetStop: false, handoffCompactions: 1, compactions: 0 })
      // Note mode never registers the refusal hook: no blocking appears.
      expect(harness.hooks.has("tool.execute.before")).toBe(false)
      const note = contextInput(s, 100)
      await context(note)
      expect(contextNotes(note).join("\n")).toContain("Компакция перенесена")
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a cold-miss/cost stop is separate and keeps blocking after a handoff reset", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-cold-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 0, hardStopMode: "block" },
        costGuard: { ...DEFAULT_COST_GUARD, maxColdMisses: 1, maxColdCostUsd: 0 },
      }),
      "en",
    )
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const before = harness.hooks.get("tool.execute.before") as HookCallback
      const s = sessionFor("cold_keep")
      await context(contextInput(s, 100))
      harness.events.push({
        type: "message.updated",
        data: {
          sessionID: s,
          info: {
            role: "assistant",
            id: "msg_cold_keep",
            cost: 0.02,
            tokens: { input: 150_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          },
        },
      })
      await drain(harness)
      expect(budget.stats(s).usage.coldMisses.count).toBe(1)
      await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/blocked/)

      await writeCheckpoint(directory, "docs/planning/handoff-cold.md", "# Handoff")
      await compaction(compactionInput(s))
      harness.events.push({ id: "evt_cold_keep", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      // The prompt-budget flags are reset; the cumulative cold-miss/cost stop
      // is a different signal and keeps refusing expensive tools.
      expect(budget.stats(s)).toMatchObject({ budgetStop: false, handoffCompactions: 1, compactions: 0 })
      const note = contextInput(s, 100)
      await context(note)
      const text = contextNotes(note).join("\n")
      expect(text).toContain("another stop (cold-miss/cost")
      expect(text).toContain("start a new session")
      expect(text).not.toContain("Continue this same slice")
      await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/blocked/)
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("cold-miss in note mode keeps the same-session handoff note and never claims blocking", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-cold-note-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 0, hardStopMode: "note" },
        costGuard: { ...DEFAULT_COST_GUARD, maxColdMisses: 1, maxColdCostUsd: 0 },
      }),
      "ru",
    )
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const s = sessionFor("cold_note")
      await context(contextInput(s, 100))
      harness.events.push({
        type: "message.updated",
        data: {
          sessionID: s,
          info: {
            role: "assistant",
            id: "msg_cold_note",
            cost: 0.02,
            tokens: { input: 150_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          },
        },
      })
      await drain(harness)
      expect(budget.stats(s).usage.coldMisses.count).toBe(1)
      // Note mode registers no refusal hook: the handoff note must not claim
      // that tools are blocked and keeps the same-session promise.
      expect(harness.hooks.has("tool.execute.before")).toBe(false)

      await writeCheckpoint(directory, "docs/planning/handoff-cold-note.md", "# Handoff")
      await compaction(compactionInput(s))
      harness.events.push({ id: "evt_cold_note", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      const note = contextInput(s, 100)
      await context(note)
      const handoffNote = contextNotes(note).find((entry) => entry.includes("Компакция перенесена")) ?? ""
      expect(handoffNote).toContain("Продолжай этот же срез")
      expect(handoffNote).not.toContain("заблокированы")
      expect(handoffNote).not.toContain("другой stop")
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a re-armed prompt budget after the handoff reset drops the same-session promise", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-rearm-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const before = harness.hooks.get("tool.execute.before") as HookCallback
      const s = sessionFor("rearm_note")
      await context(contextInput(s, 10_000))
      expect(budget.stats(s).budgetStop).toBe(true)
      await writeCheckpoint(directory, "docs/planning/handoff-rearm.md", "# Handoff")
      await compaction(compactionInput(s))
      harness.events.push({ id: "evt_rearm", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      expect(budget.stats(s).budgetStop).toBe(false)

      // The next context is still over budget: it re-arms the stop and delivers
      // the pending handoff note in the same request, so the note must not
      // promise a same-session continuation.
      const big = contextInput(s, 10_000)
      await context(big)
      expect(budget.stats(s).budgetStop).toBe(true)
      const handoffNote = contextNotes(big).find((entry) => entry.includes("Compaction carried the handoff")) ?? ""
      expect(handoffNote).toContain("another stop")
      expect(handoffNote).not.toContain("Continue this same slice")
      expect(contextNotes(big).some((entry) => entry.includes("Hard slice budget reached"))).toBe(true)
      await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/blocked/)
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a slice-armed prompt budget drops the same-session promise in the handoff note", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-slice-"))
    const root = sessionFor("slice_note_root")
    const child = sessionFor("slice_note_child")
    const tree: SessionTreeLookup = {
      rootOf: (id) => (id === child ? root : id),
      descendantsOf: (id) => (id === root ? [child] : []),
    }
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block", scope: "slice" },
      }),
      "en",
      () => {},
      { tree },
    )
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const before = harness.hooks.get("tool.execute.before") as HookCallback
      // The child alone crosses the threshold; the root's own prompt stays small.
      await context(contextInput(child, 10_000))
      await context(contextInput(root, 100))
      await writeCheckpoint(directory, "docs/planning/handoff-slice.md", "# Handoff")
      await compaction(compactionInput(root))
      harness.events.push({ id: "evt_slice_note", type: "session.compaction.ended", data: { sessionID: root } })
      await drain(harness)
      expect(budget.stats(root).budgetStop).toBe(false)

      // The root is small, but the slice sum is still over the hard threshold:
      // the handoff note must not promise a same-session continuation.
      const note = contextInput(root, 100)
      await context(note)
      const handoffNote = contextNotes(note).find((entry) => entry.includes("Compaction carried the handoff")) ?? ""
      expect(handoffNote).toContain("another stop")
      expect(handoffNote).not.toContain("Continue this same slice")
      expect(contextNotes(note).some((entry) => entry.includes("Hard slice budget reached"))).toBe(true)
      await expect(before({ sessionID: root, tool: "shell", input: {} })).rejects.toThrow(/blocked/)
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test("a session-output stop drops the same-session promise in the handoff note", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-output-"))
    const harness = createBudgetHarness({
      events: true,
      workspace: directory,
      sessionGet: async () => ({ location: { directory } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        toolOutput: {
          ...DEFAULT_TOOL_OUTPUT_GUARD,
          enabled: true,
          maxCharsPerSession: 1000,
          sessionMode: "stop",
        },
      }),
      "en",
    )
    try {
      const context = harness.hooks.get("session.context") as HookCallback
      const compaction = harness.hooks.get("session.compaction") as HookCallback
      const after = harness.hooks.get("tool.execute.after") as HookCallback
      const s = sessionFor("output_note")
      await context(contextInput(s, 100))
      await after(toolCall(s, "out_1", "shell", { content: "x".repeat(5000) }))
      expect(budget.stats(s).sessionOutputStop).toBe(true)

      await writeCheckpoint(directory, "docs/planning/handoff-output.md", "# Handoff")
      await compaction(compactionInput(s))
      harness.events.push({ id: "evt_output", type: "session.compaction.ended", data: { sessionID: s } })
      await drain(harness)
      const note = contextInput(s, 100)
      await context(note)
      const handoffNote = contextNotes(note).find((entry) => entry.includes("Compaction carried the handoff")) ?? ""
      expect(handoffNote).toContain("session-output")
      expect(handoffNote).not.toContain("Continue this same slice")
    } finally {
      await budget.cleanup()
      await rm(directory, { recursive: true, force: true })
    }
  })
})

/**
 * A platform either allows a directory link (Windows junction with no extra
 * rights, or a POSIX symlink) or it does not; the containment test reports a
 * skip with the reason instead of failing where creation is impossible.
 */
async function detectLinkStyle(): Promise<"junction" | "symlink" | undefined> {
  const base = await mkdtemp(path.join(tmpdir(), "audit-link-probe-"))
  const source = path.join(base, "source")
  const link = path.join(base, "link")
  await mkdir(source)
  try {
    if (process.platform === "win32") {
      const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", link, source])
      return proc.exitCode === 0 ? "junction" : undefined
    }
    await symlink(source, link, "dir")
    return "symlink"
  } catch {
    return undefined
  } finally {
    await rm(link, { recursive: true, force: true })
    await rm(base, { recursive: true, force: true })
  }
}

const linkStyle = await detectLinkStyle()

describe("private output root", () => {
  const capConfig = config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 1000, headChars: 100 } })

  function pathOf(result: Record<string, unknown>): string {
    return (result.metadata as { toolOutputGuard: { path: string } }).toolOutputGuard.path
  }

  test("a capped output lives in a random root, random session directory and random 0600 file", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, capConfig, "en")
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const session = sessionFor("random")
    const other = sessionFor("random_other")

    const first: Record<string, unknown> = { content: "a".repeat(5000), metadata: {} }
    const second: Record<string, unknown> = { content: "b".repeat(5000), metadata: {} }
    const third: Record<string, unknown> = { content: "c".repeat(5000), metadata: {} }
    await hook(toolCall(session, "call_a", "shell", first))
    await hook(toolCall(session, "call_b", "shell", second))
    await hook(toolCall(other, "call_c", "shell", third))

    const fileA = pathOf(first)
    const fileB = pathOf(second)
    const dir = path.dirname(fileA)
    // The same session reuses one directory; another session gets its own.
    expect(path.dirname(fileB)).toBe(dir)
    expect(path.dirname(pathOf(third))).not.toBe(dir)
    expect(path.basename(dir)).toMatch(/^s-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(path.basename(fileA)).toMatch(/^c-[0-9a-f-]{36}\.txt$/)
    expect(path.basename(fileA)).not.toBe(path.basename(fileB))
    const root = path.dirname(dir)
    expect(path.basename(root)).toMatch(/^opencode-tool-output-.+$/)
    expect(path.dirname(root)).toBe(await realpath(tmpdir()))
    expect(await readFile(fileA, "utf8")).toBe("a".repeat(5000))

    if (process.platform !== "win32") {
      expect((await stat(root)).mode & 0o077).toBe(0)
      const uid = process.getuid?.()
      if (uid !== undefined) expect((await stat(root)).uid).toBe(uid)
      expect((await stat(dir)).mode & 0o777).toBe(0o700)
      expect((await stat(fileA)).mode & 0o777).toBe(0o600)
    }
    await budget.cleanup()
  })

  test("an unavailable temp root disables capping with a warning and leaves results untouched", async () => {
    const warnings: string[] = []
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, capConfig, "ru", (message) => warnings.push(message), {
      createOutputRoot: async () => {
        throw new Error("read-only temp")
      },
    })
    expect(budget.guard()).toMatchObject({ available: true, toolOutputEnabled: false, sessionEnabled: true })
    expect(warnings.some((m) => m.includes("tool output guard disabled") && m.includes("read-only temp"))).toBe(true)

    const session = sessionFor("no_root")
    const result: Record<string, unknown> = { content: "n".repeat(5000), metadata: { previous: true } }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(session, "call_n", "shell", result))
    expect(result.content).toBe("n".repeat(5000))
    expect(result.metadata).toEqual({ previous: true })
    expect(budget.stats(session)).toMatchObject({ toolCalls: 1, errors: 0, outputsCapped: 0 })
    await budget.cleanup()
  })

  test.skipIf(process.platform === "win32")("a root readable by others disables capping", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "audit-public-root-"))
    await chmod(root, 0o777)
    const warnings: string[] = []
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, capConfig, "en", (message) => warnings.push(message), {
      createOutputRoot: async () => root,
    })
    expect(budget.guard().toolOutputEnabled).toBe(false)
    expect(warnings.some((m) => m.includes("tool output guard disabled") && m.includes("group/other"))).toBe(true)

    const session = sessionFor("public_root")
    const result: Record<string, unknown> = { content: "p".repeat(5000), metadata: {} }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(session, "call_p", "shell", result))
    expect(result.content).toBe("p".repeat(5000))
    expect(result.metadata).toEqual({})
    expect(budget.stats(session)).toMatchObject({ toolCalls: 1, errors: 0, outputsCapped: 0 })
    await budget.cleanup()
    await rm(root, { recursive: true, force: true })
  })

  test("session.deleted evicts the cached session directory", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, capConfig, "en")
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const session = sessionFor("evict")
    const first: Record<string, unknown> = { content: "a".repeat(5000), metadata: {} }
    await hook(toolCall(session, "call_1", "shell", first))
    const firstDir = path.dirname(pathOf(first))

    harness.events.push({ type: "session.deleted", data: { sessionID: session } })
    await drain(harness)
    harness.events.push({ type: "session.created", data: { sessionID: session } })
    await drain(harness)

    // The tombstone is lifted and the cache was evicted: a new directory is made.
    const second: Record<string, unknown> = { content: "b".repeat(5000), metadata: {} }
    await hook(toolCall(session, "call_2", "shell", second))
    expect(path.dirname(pathOf(second))).not.toBe(firstDir)
    await budget.cleanup()
  })

  test.skipIf(linkStyle === undefined)("a link planted as the session directory is refused", async () => {
    // The seam swaps the freshly created session directory for a junction (or a
    // symlink) pointing outside the root; the containment check must refuse to
    // write through it, leave the result untouched and count one error.
    const root = await mkdtemp(path.join(tmpdir(), "audit-session-link-"))
    const outside = await mkdtemp(path.join(tmpdir(), "audit-session-outside-"))
    try {
      const harness = createBudgetHarness()
      const budget = await createSessionBudget(harness.ctx, capConfig, "en", () => {}, {
        createOutputRoot: async () => root,
        afterSessionDirectoryCreated: async (directory) => {
          await rm(directory, { recursive: true, force: true })
          if (linkStyle === "junction") {
            const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", directory, outside])
            expect(proc.exitCode).toBe(0)
          } else {
            await symlink(outside, directory, "dir")
          }
        },
      })
      const session = sessionFor("session_link")
      const result: Record<string, unknown> = { content: "l".repeat(5000), metadata: { previous: true } }
      await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(session, "call_link", "shell", result))

      expect(result.content).toBe("l".repeat(5000))
      expect(result.metadata).toEqual({ previous: true })
      expect(budget.stats(session)).toMatchObject({ outputsCapped: 0, errors: 1 })
      expect(await readdir(outside)).toEqual([])
      await budget.cleanup()
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  test.skipIf(linkStyle === undefined)("a session path that resolves outside the root is refused", async () => {
    // The seam swaps the *root* for a link to an outside directory and recreates
    // the session directory through it. The final component is a real directory,
    // so `lstat` sees no link: only the `realpath` containment check can refuse.
    const root = await mkdtemp(path.join(tmpdir(), "audit-realpath-root-"))
    const outside = await mkdtemp(path.join(tmpdir(), "audit-realpath-outside-"))
    const moved = `${root}-moved`
    let sessionDirectory = ""
    try {
      const harness = createBudgetHarness()
      const budget = await createSessionBudget(harness.ctx, capConfig, "en", () => {}, {
        createOutputRoot: async () => root,
        afterSessionDirectoryCreated: async (directory) => {
          sessionDirectory = directory
          const parent = path.dirname(directory)
          await rename(parent, moved)
          if (linkStyle === "junction") {
            const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", parent, outside])
            expect(proc.exitCode).toBe(0)
          } else {
            await symlink(outside, parent, "dir")
          }
          await mkdir(directory, { recursive: true })
        },
      })
      const session = sessionFor("realpath_escape")
      const result: Record<string, unknown> = { content: "e".repeat(5000), metadata: { previous: true } }
      await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(session, "call_escape", "shell", result))

      // The link is transparent here: `assertNotLink` cannot see it, so the refusal
      // below comes from the realpath-inside-root check alone.
      expect(sessionDirectory).not.toBe("")
      expect((await lstat(sessionDirectory)).isSymbolicLink()).toBe(false)
      expect(result.content).toBe("e".repeat(5000))
      expect(result.metadata).toEqual({ previous: true })
      expect(budget.stats(session)).toMatchObject({ outputsCapped: 0, errors: 1 })
      const written = await readdir(outside, { recursive: true, withFileTypes: true })
      expect(written.filter((entry) => entry.isFile())).toEqual([])
      await budget.cleanup()
    } finally {
      await rm(root, { recursive: true, force: true })
      await rm(moved, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  test("B4: the private root name carries the process PID", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, capConfig, "en")
    const session = sessionFor("pid_root")
    const result: Record<string, unknown> = { content: "p".repeat(5000), metadata: {} }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(session, "call_pid", "shell", result))
    const root = path.dirname(path.dirname(pathOf(result)))
    expect(path.basename(root).startsWith(`${OUTPUT_ROOT_PREFIX}${process.pid}-`)).toBe(true)
    await budget.cleanup()
  })

  test("B4: the setup sweep removes only old, dead-PID roots and never follows links", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "audit-sweep-base-"))
    const outside = await mkdtemp(path.join(tmpdir(), "audit-sweep-outside-"))
    const old = new Date(Date.now() - DEFAULT_OUTPUT_ROOT_MAX_AGE_MS - 60 * 60 * 1000)
    const name = (suffix: string) => path.join(base, `${OUTPUT_ROOT_PREFIX}${suffix}`)
    const stale = name("4100-stale")
    const legacyStale = name("legacy-stale")
    const live = name("4101-live")
    const fresh = name("legacy-fresh")
    const current = name("4100-current")
    const link = name("legacy-link")
    const fixed = path.join(base, "opencode-tool-output")
    try {
      for (const directory of [stale, legacyStale, live, fresh, current, fixed]) {
        await mkdir(directory, { recursive: true })
      }
      await utimes(stale, old, old)
      await utimes(legacyStale, old, old)
      await utimes(live, old, old)
      await utimes(current, old, old)
      await writeFile(path.join(outside, "keep.txt"), "keep", "utf8")
      if (linkStyle === "junction") {
        const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", link, outside])
        expect(proc.exitCode).toBe(0)
      } else if (linkStyle === "symlink") {
        await symlink(outside, link, "dir")
      }
      if (linkStyle !== undefined) await utimes(link, old, old)

      const swept = await sweepStaleOutputRoots({
        directory: base,
        currentRoot: current,
        maxAgeMs: DEFAULT_OUTPUT_ROOT_MAX_AGE_MS,
        isProcessAlive: (pid) => pid === 4101,
      })
      expect([...swept.removed].sort()).toEqual([path.basename(stale), path.basename(legacyStale)].sort())
      expect(swept.failed).toEqual([])
      await expect(stat(stale)).rejects.toThrow()
      await expect(stat(legacyStale)).rejects.toThrow()
      await expect(stat(live)).resolves.toBeDefined()
      await expect(stat(fresh)).resolves.toBeDefined()
      await expect(stat(current)).resolves.toBeDefined()
      await expect(stat(fixed)).resolves.toBeDefined()
      if (linkStyle !== undefined) {
        await expect(lstat(link)).resolves.toBeDefined()
        expect(await readFile(path.join(outside, "keep.txt"), "utf8")).toBe("keep")
      }
      expect(await sweepStaleOutputRoots({ directory: base, maxAgeMs: 0 })).toEqual({
        scanned: 0,
        removed: [],
        kept: 0,
        failed: [],
      })
    } finally {
      await rm(base, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })

  test("B4: setup sweeps stale roots under os.tmpdir() and keeps fresh and live ones", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "audit-sweep-setup-"))
    const old = new Date(Date.now() - DEFAULT_OUTPUT_ROOT_MAX_AGE_MS - 60 * 60 * 1000)
    const stale = path.join(base, `${OUTPUT_ROOT_PREFIX}legacy-stale`)
    const fresh = path.join(base, `${OUTPUT_ROOT_PREFIX}legacy-fresh`)
    const live = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.ppid}-live`)
    const samePidStale = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-stale`)
    const previous = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP }
    try {
      await mkdir(stale, { recursive: true })
      await mkdir(fresh, { recursive: true })
      await mkdir(live, { recursive: true })
      await mkdir(samePidStale, { recursive: true })
      await utimes(stale, old, old)
      await utimes(live, old, old)
      await utimes(samePidStale, old, old)
      process.env.TMPDIR = base
      process.env.TMP = base
      process.env.TEMP = base
      expect(path.resolve(tmpdir())).toBe(base)

      const harness = createBudgetHarness()
      const budget = await createSessionBudget(harness.ctx, capConfig, "en")
      await expect(stat(stale)).rejects.toThrow()
      // A stale root of this PID that is not the current instance's root is a
      // leftover of an earlier instance: the sweep removes it.
      await expect(stat(samePidStale)).rejects.toThrow()
      await expect(stat(fresh)).resolves.toBeDefined()
      await expect(stat(live)).resolves.toBeDefined()
      expect(budget.guard().toolOutputEnabled).toBe(true)
      await budget.cleanup()
      await expect(stat(live)).resolves.toBeDefined()
    } finally {
      for (const key of ["TMPDIR", "TMP", "TEMP"] as const) {
        const value = previous[key]
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      await rm(base, { recursive: true, force: true })
    }
  })

  test("E-N2: a sweep keeps the root of a live second instance in the same process", async () => {
    const base = await mkdtemp(path.join(tmpdir(), "audit-sweep-live-"))
    const old = new Date(Date.now() - DEFAULT_OUTPUT_ROOT_MAX_AGE_MS - 60 * 60 * 1000)
    const rootOf = (suffix: string) => path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-${suffix}`)
    const rootA = rootOf("a")
    const rootB = rootOf("b")
    const deadRoot = rootOf("dead")
    const previous = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP }
    let budgetA: SessionBudget | undefined
    let budgetB: SessionBudget | undefined
    try {
      await mkdir(rootA, { mode: 0o700 })
      await mkdir(rootB, { mode: 0o700 })
      // A second instance's live root, idle for longer than the sweep limit.
      await utimes(rootA, old, old)
      process.env.TMPDIR = base
      process.env.TMP = base
      process.env.TEMP = base
      expect(path.resolve(tmpdir())).toBe(base)

      const harnessA = createBudgetHarness()
      budgetA = await createSessionBudget(harnessA.ctx, capConfig, "en", () => {}, {
        createOutputRoot: async () => rootA,
      })
      expect(budgetA.guard().toolOutputEnabled).toBe(true)

      // Instance B runs its setup sweep over the shared temp directory.
      const harnessB = createBudgetHarness()
      budgetB = await createSessionBudget(harnessB.ctx, capConfig, "en", () => {}, {
        createOutputRoot: async () => rootB,
      })
      expect(budgetB.guard().toolOutputEnabled).toBe(true)
      await expect(stat(rootA)).resolves.toBeDefined()

      // A same-PID root nobody registered is a leftover of a dead instance and
      // is swept by age; the two live roots stay.
      await mkdir(deadRoot, { mode: 0o700 })
      await utimes(deadRoot, old, old)
      const swept = await sweepStaleOutputRoots({ directory: base, maxAgeMs: DEFAULT_OUTPUT_ROOT_MAX_AGE_MS })
      expect(swept.removed).toContain(path.basename(deadRoot))
      await expect(stat(rootA)).resolves.toBeDefined()
      await expect(stat(rootB)).resolves.toBeDefined()

      // Cleanup unregisters and removes A; a later leftover of the same name
      // class is no longer protected and can be swept.
      await budgetA.cleanup()
      budgetA = undefined
      await expect(stat(rootA)).rejects.toThrow()
      await mkdir(rootA, { mode: 0o700 })
      await utimes(rootA, old, old)
      const after = await sweepStaleOutputRoots({ directory: base, maxAgeMs: DEFAULT_OUTPUT_ROOT_MAX_AGE_MS })
      expect(after.removed).toContain(path.basename(rootA))
      await expect(stat(rootB)).resolves.toBeDefined()
    } finally {
      await budgetA?.cleanup()
      await budgetB?.cleanup()
      for (const key of ["TMPDIR", "TMP", "TEMP"] as const) {
        const value = previous[key]
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      await rm(base, { recursive: true, force: true })
    }
  })

  test("cleanup removes the private root", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "audit-cleanup-root-"))
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, capConfig, "en", () => {}, {
      createOutputRoot: async () => root,
    })
    await budget.cleanup()
    await expect(stat(root)).rejects.toThrow()
  })

  test.skipIf(linkStyle === undefined)("a pre-created fixed root junction is never used", async () => {
    // The guard creates its own `opencode-tool-output-<random>` root, so a
    // directory or junction pre-created at `<tmp>/opencode-tool-output` no longer
    // blocks or redirects capping. TMPDIR/TEMP/TMP point at a private base so the
    // shared system temp is never touched.
    const base = await mkdtemp(path.join(tmpdir(), "audit-fixed-root-"))
    const outside = await mkdtemp(path.join(tmpdir(), "audit-fixed-outside-"))
    const fixed = path.join(base, "opencode-tool-output")
    const previous = { TMPDIR: process.env.TMPDIR, TMP: process.env.TMP, TEMP: process.env.TEMP }
    try {
      if (linkStyle === "junction") {
        const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", fixed, outside])
        expect(proc.exitCode).toBe(0)
      } else {
        await symlink(outside, fixed, "dir")
      }
      process.env.TMPDIR = base
      process.env.TMP = base
      process.env.TEMP = base
      expect(path.resolve(tmpdir())).toBe(base)

      const harness = createBudgetHarness()
      const budget = await createSessionBudget(
        harness.ctx,
        config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 100, headChars: 10 } }),
        "ru",
      )
      const session = sessionFor("fixed_root")
      const result: Record<string, unknown> = { content: "r".repeat(5000), metadata: { previous: true } }
      await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(session, "call_fixed", "shell", result))

      // Capping works inside the fresh random root; the fixed name is untouched.
      expect((result.content as string).length).toBeLessThan(5000)
      const file = pathOf(result)
      const root = path.dirname(path.dirname(file))
      expect(path.basename(root)).toMatch(/^opencode-tool-output-.+$/)
      expect(path.dirname(root)).toBe(await realpath(base))
      expect(await readdir(outside)).toEqual([])
      expect(budget.stats(session)).toMatchObject({ errors: 0, outputsCapped: 1 })
      await budget.cleanup()
    } finally {
      for (const key of ["TMPDIR", "TMP", "TEMP"] as const) {
        const value = previous[key]
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      await rm(fixed, { recursive: true, force: true })
      await rm(base, { recursive: true, force: true })
      await rm(outside, { recursive: true, force: true })
    }
  })
})

describe("toolResultText", () => {
  test("joins text parts and ignores files", () => {
    expect(
      toolResultText([
        { type: "text", text: "a" },
        { type: "file", uri: "data:image/png;base64,xx", mime: "image/png" },
        { type: "text", text: "b" },
      ]),
    ).toBe("a\nb")
    expect(toolResultText(undefined)).toBe("")
  })
})

describe("asyncIteratorOf", () => {
  test("refuses anything that is not an async iterable", () => {
    for (const value of [
      undefined,
      null,
      {},
      Promise.resolve({}),
      { [Symbol.asyncIterator]: 42 },
      { [Symbol.asyncIterator]: () => null },
    ]) {
      expect(() => asyncIteratorOf(value)).toThrow(/async iterable/)
    }
  })

  test("returns the host iterator and keeps its receiver", () => {
    const iterator = { next: async () => ({ done: true as const, value: undefined }) }
    const stream = {
      [Symbol.asyncIterator]() {
        expect(this).toBe(stream)
        return iterator
      },
    }
    expect(asyncIteratorOf(stream)).toBe(iterator)
  })
})

describe("closeIteratorQuietly", () => {
  test("never throws, even when the host getter or return() throws", () => {
    const throwingGetter = {
      next: async () => ({ done: true as const, value: undefined }),
    }
    Object.defineProperty(throwingGetter, "return", {
      get() {
        throw new Error("hostile return getter")
      },
    })
    expect(() => closeIteratorQuietly(throwingGetter as unknown as AsyncIterator<unknown>)).not.toThrow()

    const throwingReturn = {
      next: async () => ({ done: true as const, value: undefined }),
      return: () => {
        throw new Error("return exploded")
      },
    }
    expect(() => closeIteratorQuietly(throwingReturn as unknown as AsyncIterator<unknown>)).not.toThrow()

    // No `return`, null and undefined are all no-ops.
    expect(() => closeIteratorQuietly({ next: async () => ({ done: true, value: undefined }) })).not.toThrow()
    expect(() => closeIteratorQuietly(null)).not.toThrow()
    expect(() => closeIteratorQuietly(undefined)).not.toThrow()
  })

  test("swallows a rejecting return()", async () => {
    const rejections: unknown[] = []
    const onRejection = (reason: unknown) => rejections.push(reason)
    process.on("unhandledRejection", onRejection)
    try {
      const iterator = {
        next: async () => ({ done: true as const, value: undefined }),
        return: async () => {
          throw new Error("async close failed")
        },
      }
      expect(() => closeIteratorQuietly(iterator as unknown as AsyncIterator<unknown>)).not.toThrow()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(rejections).toEqual([])
    } finally {
      process.off("unhandledRejection", onRejection)
    }
  })
})

describe("event journal: guard facts", () => {
  test("one reminder event per delivered reminder, none for a quiet or repeated band", async () => {
    const harness = createBudgetHarness()
    const journal = new EventJournal(harness.ctx.storage)
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 0 } }),
      "ru",
      () => {},
      { journal },
    )
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("journal_reminder")

    await hook(contextInput(s, 1000))
    await journal.flush()
    expect((await journal.read(s)).events).toEqual([])

    await hook(contextInput(s, 600_000))
    await hook(contextInput(s, 620_000))
    await hook(contextInput(s, 1_100_000))
    await journal.flush()
    const snapshot = await journal.read(s)
    expect(snapshot.counts.reminder).toBe(2)
    expect(snapshot.events).toHaveLength(2)
    expect(snapshot.events[0]).toMatchObject({ kind: "reminder", band: 1 })
    expect(snapshot.events[1]).toMatchObject({ kind: "reminder", band: 2 })
    await budget.cleanup()
  })

  test("compaction events are journaled once after the existing deduplication", async () => {
    const harness = createBudgetHarness({ events: true })
    const journal = new EventJournal(harness.ctx.storage)
    const budget = await createSessionBudget(harness.ctx, config(), "ru", () => {}, { journal })
    const s = sessionFor("journal_compaction")

    harness.events.push({ id: "evt_j_failed", type: "session.compaction.failed", data: { sessionID: s } })
    harness.events.push({ id: "evt_j_ended", type: "session.compaction.ended", data: { sessionID: s } })
    harness.events.push({ id: "evt_j_ended", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)
    await journal.flush()
    const snapshot = await journal.read(s)
    expect(snapshot.events).toHaveLength(2)
    expect(snapshot.events[0]).toMatchObject({ kind: "compaction", count: 0, failed: true })
    expect(snapshot.events[1]).toMatchObject({ kind: "compaction", count: 1, limitReached: true })
    expect(snapshot.events[1]).not.toHaveProperty("failed")
    await budget.cleanup()
  })

  test("session.deleted removes the persisted journal with the counters", async () => {
    const harness = createBudgetHarness({ events: true })
    const journal = new EventJournal(harness.ctx.storage)
    const budget = await createSessionBudget(harness.ctx, config(), "ru", () => {}, { journal })
    const s = sessionFor("journal_deleted")
    await journal.append(s, { kind: "reminder", band: 1 })
    expect((await journal.read(s)).events).toHaveLength(1)

    harness.events.push({ type: "session.deleted", data: { sessionID: s } })
    await drain(harness)
    await journal.flush()
    expect((await journal.read(s)).events).toEqual([])
    expect(harness.storage.size).toBe(0)
    expect(budget.tracked(s)).toBe(false)
    await budget.cleanup()
  })
})

describe("orch_uni_session_stats", () => {
  const counters: SessionBudgetCounters = {
    sessionID: "ses_test",
    requests: 3,
    promptTokensLast: 170_000,
    promptTokensMax: 190_000,
    promptTokensMedian: 170_000,
    band: 1,
    budgetStop: false,
    compactions: 1,
    handoffCompactions: 0,
    compactionAttempts: 1,
    compactionFailures: 0,
    compactionSource: "event",
    reminders: 1,
    toolCalls: 9,
    outputsCapped: 2,
    outputCharsSaved: 40_000,
    outputCharsSavedEstimate: 40_000,
    toolOutputChars: 120_000,
    toolOutputCharsByTool: { shell: 90_000, read: 30_000 },
    toolInputCharsByTool: { shell: 5000, read: 200 },
    toolOutputAdvisories: 1,
    toolOutputAdvisoryByTool: { read: 1 },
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
    toolCallsByTool: { shell: 5, read: 4 },
    toolOutputsCappedByTool: { shell: 2, read: 0 },
    usage: {
      source: "steps",
      available: true,
      partial: false,
      costUsd: 0.1234,
      tokens: {
        input: 250_000,
        output: 4000,
        reasoning: 2000,
        cacheRead: 900_000,
        cacheWrite: 12_000,
        total: 1_168_000,
      },
      cacheHitRate: 900_000 / 1_150_000,
      cacheHitRateWarm: 0.9,
      effectiveUsdPerM: (0.1234 / 1_168_000) * 1_000_000,
      coldMisses: { count: 2, inputTokens: 180_000, costUsd: 0.027 },
    },
  }

  const guard = {
    available: true,
    hooksRegistered: true,
    sessionEnabled: true,
    toolOutputEnabled: true,
    toolOutputTools: [...DEFAULT_TOOL_OUTPUT_GUARD.tools] as readonly string[],
    toolOutputMaxCharsPerSession: 0,
    toolOutputSessionMode: "note" as const,
    toolOutputAdvisoryChars: 50_000,
    sessionOutputStopEnforced: false,
    compactionSource: "event" as const,
    eventLive: true,
    streamFailures: 0,
    unkeyedCalls: 0,
  }

  function report(overrides: Partial<SessionBudgetReport> = {}): SessionBudgetReport {
    return {
      available: true,
      config: config(),
      stats: (sessionID) => ({ ...counters, sessionID }),
      tracked: (sessionID) => sessionID === "ses_test",
      guard: () => guard,
      ...overrides,
    }
  }

  test("reports counters, limits, toolsPerTurn, tracked and the guard state", async () => {
    const harness = await createHarness({ sessionBudget: report() })
    const tool = harness.tools.get("orch_uni_session_stats")
    expect(tool).toBeDefined()
    const response = await tool?.execute({}, { sessionID: "ses_test", signal: new AbortController().signal })
    const body = JSON.parse(String(response?.content)) as Record<string, unknown>
    expect(body.ok).toBe(true)
    expect(body.sessionID).toBe("ses_test")
    expect(body.overBudget).toBe(true)
    expect(body.compactionLimitReached).toBe(true)
    expect(body.toolsPerTurn).toBe(3)
    expect(body.tracked).toBe(true)
    expect(body.guard).toEqual({
      available: true,
      hooksRegistered: true,
      sessionEnabled: true,
      toolOutputEnabled: true,
      toolOutputTools: [...DEFAULT_TOOL_OUTPUT_GUARD.tools],
      toolOutputMaxCharsPerSession: 0,
      toolOutputSessionMode: "note",
      toolOutputAdvisoryChars: 50_000,
      sessionOutputStopEnforced: false,
      compactionSource: "event",
      eventLive: true,
      streamFailures: 0,
      unkeyedCalls: 0,
    })
    expect(body.schema).toBeUndefined()
    expect(body.counters).toMatchObject({
      requests: 3,
      outputsCapped: 2,
      outputCharsSavedEstimate: 40_000,
      toolOutputChars: 120_000,
      toolOutputCharsByTool: { shell: 90_000, read: 30_000 },
      toolInputCharsByTool: { shell: 5000, read: 200 },
      toolOutputAdvisories: 1,
      toolOutputAdvisoryByTool: { read: 1 },
      stubReads: 0,
      sessionOutputStop: false,
      sessionOutputBlocked: 0,
      sessionOutputNoteWarned: false,
      compactionSource: "event",
      compactionAttempts: 1,
      toolCallsByTool: { shell: 5, read: 4 },
      toolOutputsCappedByTool: { shell: 2, read: 0 },
      usage: {
        source: "steps",
        available: true,
        partial: false,
        costUsd: 0.1234,
        tokens: {
          input: 250_000,
          output: 4000,
          reasoning: 2000,
          cacheRead: 900_000,
          cacheWrite: 12_000,
          total: 1_168_000,
        },
        cacheHitRate: 900_000 / 1_150_000,
        cacheHitRateWarm: 0.9,
        coldMisses: { count: 2, inputTokens: 180_000, costUsd: 0.027 },
      },
    })
    expect(body.limits).toMatchObject({
      promptTokensSoft: 150_000,
      hardPromptTokens: 200_000,
      maxCompactions: 1,
      hardStopMode: "note",
      scope: "slice",
      maxCharsPerSession: 0,
      sessionMode: "note",
      advisoryChars: 50_000,
      sessionOutputStopEnforced: false,
      costGuard: DEFAULT_COST_GUARD,
      autoCompact: { enabled: false, available: false },
    })
    expect(body.budgetStop).toBe(false)
    expect(body.toolOutputChars).toBe(120_000)
    expect(body.sessionOutputStop).toBe(false)
    expect(body.sessionOutputBlocked).toBe(0)
    expect(body.journal).toEqual({ available: false, counts: {}, events: [] })
    expect(body.sessionIndex).toMatchObject({
      size: 0,
      maxEntries: MAX_SESSION_INDEX_ENTRIES,
      evicted: 0,
      partial: false,
    })
    harness.dispose()
  })

  test("usage reports cacheHitRateWarm next to lifetime cacheHitRate", async () => {
    const warm = report({
      stats: (sessionID) => ({
        ...counters,
        sessionID,
        usage: { ...counters.usage, cacheHitRate: 0.6, cacheHitRateWarm: 0.99 },
      }),
    })
    const harness = await createHarness({ sessionBudget: warm })
    const body = await runTool(harness, "orch_uni_session_stats", { sessionID: "ses_test" })
    const usage = (body.counters as Record<string, unknown>).usage as Record<string, unknown>
    expect(usage.cacheHitRate).toBeCloseTo(0.6)
    expect(usage.cacheHitRateWarm).toBeCloseTo(0.99)
    harness.dispose()
  })

  test("budgetStop is reported when the hard limit is reached", async () => {
    const stopped = report({
      stats: (sessionID) => ({ ...counters, sessionID, budgetStop: true }),
    })
    const harness = await createHarness({ sessionBudget: stopped })
    const body = await runTool(harness, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect(body.budgetStop).toBe(true)
    expect((body.counters as Record<string, unknown>).budgetStop).toBe(true)
    harness.dispose()
  })

  test("limits report a custom hardPromptTokens", async () => {
    const custom = report({
      config: config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 120_000 } }),
    })
    const harness = await createHarness({ sessionBudget: custom })
    const body = await runTool(harness, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect((body.limits as Record<string, unknown>).hardPromptTokens).toBe(120_000)
    harness.dispose()
  })

  test("slice is null with a limitation when the guard has no session tree", async () => {
    const harness = await createHarness({ sessionBudget: report() })
    const body = await runTool(harness, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect(body.slice).toBeNull()
    expect(body.limitations).toEqual([
      "slice budgeting is unavailable: the guard has no session tree, so it falls back to per-session counters",
    ])
    harness.dispose()
  })

  test("scope: session reports slice null without a limitation", async () => {
    const scoped = report({ config: config({ session: { ...DEFAULT_SESSION_GUARD, scope: "session" } }) })
    const harness = await createHarness({ sessionBudget: scoped })
    const body = await runTool(harness, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect((body.limits as Record<string, unknown>).scope).toBe("session")
    expect(body.slice).toBeNull()
    expect(body.limitations).toBeUndefined()
    harness.dispose()
  })

  test("reports the persisted journal when one is wired", async () => {
    const storage = new Map<string, unknown>()
    const journal = new EventJournal(memoryStorage(storage))
    await journal.append("ses_test", {
      kind: "validation",
      schema: "meta/v1",
      valid: true,
      errorCount: 0,
      warningCount: 2,
    })
    const harness = await createHarness({ sessionBudget: report(), journal, storage })
    const body = await runTool(harness, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect(body.journal).toMatchObject({
      available: true,
      counts: { validation: 1 },
      events: [{ kind: "validation", schema: "meta/v1", valid: true, warningCount: 2 }],
    })
    harness.dispose()
  })

  test("huge session timestamps are null, not RangeError", async () => {
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => ({
          id: sessionID,
          time: { created: 1e20, updated: -1e20 },
        }),
      },
      sessionBudget: report(),
    })
    const body = await runTool(harness, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect(body.ok).toBe(true)
    expect(body.session).toMatchObject({ sessionID: "ses_test", created: null, updated: null })
    harness.dispose()
  })

  test("maxCompactions=0 is not a reached limit", async () => {
    const zero = report({
      config: config({ session: { ...DEFAULT_SESSION_GUARD, maxCompactions: 0 } }),
      stats: (sessionID) => ({ ...counters, sessionID, compactions: 0 }),
    })
    const harness = await createHarness({ sessionBudget: zero })
    const body = JSON.parse(
      String(
        (
          await harness.tools.get("orch_uni_session_stats")?.execute(
            {},
            {
              sessionID: "ses_test",
              signal: new AbortController().signal,
            },
          )
        )?.content,
      ),
    ) as Record<string, unknown>
    expect(body.compactionLimitReached).toBe(false)
    harness.dispose()
  })

  test("is unavailable without the guard", async () => {
    const harness = await createHarness()
    const tool = harness.tools.get("orch_uni_session_stats")
    const response = await tool?.execute({}, { sessionID: "ses_test", signal: new AbortController().signal })
    const body = JSON.parse(String(response?.content)) as Record<string, unknown>
    expect(body.ok).toBe(false)
    expect(body.code).toBe("E_UNAVAILABLE")
    harness.dispose()
  })

  test("is unavailable when the guard could not register its hooks", async () => {
    const harness = await createHarness({ sessionBudget: report({ available: false }) })
    const body = JSON.parse(
      String(
        (
          await harness.tools.get("orch_uni_session_stats")?.execute(
            {},
            {
              sessionID: "ses_test",
              signal: new AbortController().signal,
            },
          )
        )?.content,
      ),
    ) as Record<string, unknown>
    expect(body.ok).toBe(false)
    expect(body.code).toBe("E_UNAVAILABLE")
    harness.dispose()
  })

  test("an unknown session is E_NOT_FOUND when the store rejects it too", async () => {
    const harness = await createHarness({
      sessions: {
        get: async () => {
          throw new Error("session not found")
        },
      },
      sessionBudget: report(),
    })
    const body = JSON.parse(
      String(
        (
          await harness.tools.get("orch_uni_session_stats")?.execute(
            { sessionID: "ses_unknown" },
            {
              sessionID: "ses_caller",
              signal: new AbortController().signal,
            },
          )
        )?.content,
      ),
    ) as Record<string, unknown>
    expect(body.ok).toBe(false)
    expect(body.code).toBe("E_NOT_FOUND")
    harness.dispose()
  })

  test("a session known to the store but not tracked is a valid tracked:false report", async () => {
    const harness = await createHarness({
      sessions: { get: async (input: { sessionID: string }) => ({ id: input.sessionID }) },
      sessionBudget: report({
        tracked: () => false,
        stats: (sessionID) => ({ ...counters, sessionID, requests: 0, toolCalls: 0, compactions: 0 }),
      }),
    })
    const body = JSON.parse(
      String(
        (
          await harness.tools.get("orch_uni_session_stats")?.execute(
            { sessionID: "ses_known" },
            {
              sessionID: "ses_caller",
              signal: new AbortController().signal,
            },
          )
        )?.content,
      ),
    ) as Record<string, unknown>
    expect(body.ok).toBe(true)
    expect(body.tracked).toBe(false)
    expect(body.toolsPerTurn).toBe(0)
    expect((body.session as { sessionID?: string }).sessionID).toBe("ses_known")
    harness.dispose()
  })

  test("a typed not-found error (empty message) is E_NOT_FOUND; unknown database/host stays E_INTERNAL", async () => {
    const cases: { readonly label: string; readonly make: () => unknown; readonly code: string }[] = [
      {
        label: "tagged empty",
        make: () => Object.assign(new Error(""), { _tag: "Session.NotFoundError" }),
        code: "E_NOT_FOUND",
      },
      {
        label: "named empty",
        make: () => Object.assign(new Error(""), { name: "SessionNotFoundError" }),
        code: "E_NOT_FOUND",
      },
      {
        label: "ENOENT",
        make: () => Object.assign(new Error("no such file"), { code: "ENOENT" }),
        code: "E_NOT_FOUND",
      },
      { label: "session not found", make: () => new Error("session not found"), code: "E_NOT_FOUND" },
      { label: "unknown database", make: () => new Error("unknown database"), code: "E_INTERNAL" },
      { label: "unknown host", make: () => new Error("unknown host"), code: "E_INTERNAL" },
    ]
    for (const item of cases) {
      const harness = await createHarness({
        sessions: {
          get: async () => {
            throw item.make()
          },
        },
        sessionBudget: report(),
      })
      const body = JSON.parse(
        String(
          (
            await harness.tools
              .get("orch_uni_session_stats")
              ?.execute({ sessionID: "ses_unknown" }, { sessionID: "ses_caller", signal: new AbortController().signal })
          )?.content,
        ),
      ) as Record<string, unknown>
      expect(body.code, item.label).toBe(item.code)
      harness.dispose()
    }
  })

  test("session.get() returning undefined for an untracked session is E_NOT_FOUND", async () => {
    const harness = await createHarness({
      sessions: { get: async () => undefined },
      sessionBudget: report(),
    })
    const body = JSON.parse(
      String(
        (
          await harness.tools.get("orch_uni_session_stats")?.execute(
            { sessionID: "ses_unknown" },
            {
              sessionID: "ses_caller",
              signal: new AbortController().signal,
            },
          )
        )?.content,
      ),
    ) as Record<string, unknown>
    expect(body).toMatchObject({ ok: false, code: "E_NOT_FOUND" })
    harness.dispose()
  })

  test("a transient session.get failure is E_INTERNAL, a missing session is E_NOT_FOUND", async () => {
    for (const [message, code] of [
      ["database is locked", "E_INTERNAL"],
      ["permission denied", "E_INTERNAL"],
      ["session not found", "E_NOT_FOUND"],
      ["unknown session", "E_NOT_FOUND"],
    ] as const) {
      const harness = await createHarness({
        sessions: {
          get: async () => {
            throw new Error(message)
          },
        },
        sessionBudget: report(),
      })
      const body = JSON.parse(
        String(
          (
            await harness.tools
              .get("orch_uni_session_stats")
              ?.execute({ sessionID: "ses_unknown" }, { sessionID: "ses_caller", signal: new AbortController().signal })
          )?.content,
        ),
      ) as Record<string, unknown>
      expect(body.ok, message).toBe(false)
      expect(body.code, message).toBe(code)
      expect(String(body.message)).toContain(message)
      harness.dispose()
    }
  })

  test("without session.get an untracked session is E_NO_API; a tracked one reports session:null", async () => {
    const harness = await createHarness({ sessions: {}, sessionBudget: report() })

    const untracked = JSON.parse(
      String(
        (
          await harness.tools
            .get("orch_uni_session_stats")
            ?.execute({ sessionID: "ses_unknown" }, { sessionID: "ses_caller", signal: new AbortController().signal })
        )?.content,
      ),
    ) as Record<string, unknown>
    expect(untracked).toMatchObject({ ok: false, code: "E_NO_API" })

    const tracked = JSON.parse(
      String(
        (
          await harness.tools
            .get("orch_uni_session_stats")
            ?.execute({ sessionID: "ses_test" }, { sessionID: "ses_caller", signal: new AbortController().signal })
        )?.content,
      ),
    ) as Record<string, unknown>
    expect(tracked.ok).toBe(true)
    expect(tracked.session).toBeNull()
    expect(tracked.limitations).toEqual([
      "session.get is unavailable in this build",
      "slice budgeting is unavailable: the guard has no session tree, so it falls back to per-session counters",
    ])
    harness.dispose()
  })

  test("a tracked session survives a failing session.get", async () => {
    const harness = await createHarness({
      sessions: {
        get: async () => {
          throw new Error("session not found")
        },
      },
      sessionBudget: report({ tracked: (sessionID) => sessionID === "ses_known" }),
    })
    const body = JSON.parse(
      String(
        (
          await harness.tools.get("orch_uni_session_stats")?.execute(
            { sessionID: "ses_known" },
            {
              sessionID: "ses_caller",
              signal: new AbortController().signal,
            },
          )
        )?.content,
      ),
    ) as Record<string, unknown>
    expect(body.ok).toBe(true)
    expect(body.tracked).toBe(true)
    expect(body.session).toBeUndefined()
    harness.dispose()
  })
})

describe("v0.10 hardening: A1 hard-stop modes", () => {
  test("A1: note mode keeps the v0.9 behaviour — one note, no before-hook, no blocking", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "note" } }),
      "en",
    )
    const s = sessionFor("hardstop_note")
    expect(harness.hooks.has("tool.execute.before")).toBe(false)

    const input = contextInput(s, 10_000)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input).some((entry) => entry.includes("Hard slice budget reached"))).toBe(true)
    expect(budget.stats(s).budgetStop).toBe(true)
    expect(budget.stats(s).blockedTools).toBe(0)
    expect(budget.hardStop?.()).toEqual({ mode: "note", enforced: false })
    await budget.cleanup()
  })

  test("A1: block refuses expensive tools but allows kit tools, question and artifact writes", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const s = sessionFor("hardstop_block")
    const context = harness.hooks.get("session.context") as HookCallback
    await context(contextInput(s, 10_000))
    expect(budget.stats(s).budgetStop).toBe(true)
    expect(budget.hardStop?.()).toEqual({ mode: "block", enforced: true })

    const before = harness.hooks.get("tool.execute.before") as HookCallback
    for (const tool of ["shell", "bash", "read", "execute", "subagent", "browse_navigate", "mcp.server.tool"]) {
      await expect(before({ sessionID: s, tool, input: {} }), tool).rejects.toThrow(/blocked/)
    }
    // Allowed so the slice can still be closed.
    for (const [tool, input] of [
      ["orch_uni.session_stats", {}],
      ["orch_uni_session_stats", {}],
      ["question", { questions: [] }],
      ["write", { filePath: "reports/empiric-r1.md" }],
      ["edit", { path: "docs/planning/slice.md" }],
      ["write", { filePath: "state.md" }],
      ["write", { filePath: "audit-1/handoff-1.md" }],
      ["edit", { filePath: "risks-p0-cost.md" }],
    ] as const) {
      await expect(before({ sessionID: s, tool, input }), tool).resolves.toBeUndefined()
    }
    // A source write and a non-artifact audit file are refused; an
    // undeterminable path is fail-open + counted.
    await expect(before({ sessionID: s, tool: "write", input: { filePath: "lib/tools.ts" } })).rejects.toThrow(
      /blocked/,
    )
    await expect(before({ sessionID: s, tool: "write", input: { filePath: "audit-notes.md" } })).rejects.toThrow(
      /blocked/,
    )
    await expect(before({ sessionID: s, tool: "write", input: {} })).resolves.toBeUndefined()
    expect(budget.stats(s).blockedTools).toBe(9)
    expect(budget.stats(s).hardStopUnknown).toBe(1)
    await budget.cleanup()
  })

  test.skipIf(linkStyle === undefined)(
    "A5: the hard stop inherits the write guard's realpath check for path-bearing writes",
    async () => {
      const location = await mkdtemp(path.join(tmpdir(), "hardstop-realpath-"))
      try {
        await mkdir(path.join(location, "src"), { recursive: true })
        await mkdir(path.join(location, "reports"), { recursive: true })
        const link = path.join(location, "reports", "link")
        if (linkStyle === "junction") {
          const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", link, path.join(location, "src")])
          expect(proc.exitCode).toBe(0)
        } else {
          await symlink(path.join(location, "src"), link, "dir")
        }
        const harness = createBudgetHarness({ workspace: location })
        const budget = await createSessionBudget(
          harness.ctx,
          config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
          "en",
        )
        const s = sessionFor("hardstop_realpath")
        await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
        const before = harness.hooks.get("tool.execute.before") as HookCallback
        // Lexically an artifact path; on disk it resolves into `src`.
        await expect(before({ sessionID: s, tool: "write", input: { filePath: "reports/link/x.ts" } })).rejects.toThrow(
          /blocked/,
        )
        expect(budget.stats(s).blockedTools).toBe(1)
        expect(budget.stats(s).hardStopUnknown).toBe(1)
        // A normal artifact write is still allowed.
        await expect(
          before({ sessionID: s, tool: "write", input: { filePath: "reports/handoff.md" } }),
        ).resolves.toBeUndefined()
        await budget.cleanup()
      } finally {
        await rm(location, { recursive: true, force: true })
      }
    },
  )

  test("A1: configured MCP server prefixes are blocked at the hook", async () => {
    const harness = createBudgetHarness({ mcpServers: ["context7"] })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const s = sessionFor("hardstop_mcp")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: s, tool: "context7_lookup", input: {} })).rejects.toThrow(/blocked/)
    await expect(before({ sessionID: s, tool: "unrelated_tool", input: {} })).resolves.toBeUndefined()
    await budget.cleanup()
  })

  test("A1: before the threshold, block mode allows every tool", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 100_000, hardStopMode: "block" } }),
      "en",
    )
    const s = sessionFor("hardstop_early")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 1000))
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: s, tool: "shell", input: {} })).resolves.toBeUndefined()
    expect(budget.stats(s).blockedTools).toBe(0)
    await budget.cleanup()
  })

  test("A1: handoff is block plus a stronger note", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "handoff" } }),
      "en",
    )
    const s = sessionFor("hardstop_handoff")
    const input = contextInput(s, 10_000)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input).some((entry) => entry.includes("Close the slice now"))).toBe(true)
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/\(handoff\)/)
    await budget.cleanup()
  })

  test("A1: the cold-miss limit also arms block mode", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 0, hardStopMode: "block" } }),
      "en",
    )
    const s = sessionFor("hardstop_cold")
    for (let index = 0; index < 3; index += 1) {
      harness.events.push({
        type: "message.updated",
        data: {
          sessionID: s,
          info: {
            role: "assistant",
            id: `msg_cold_${index}`,
            cost: 0.02,
            tokens: { input: 150_000, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          },
        },
      })
    }
    await drain(harness)
    expect(budget.stats(s).budgetStop).toBe(false)
    expect(budget.stats(s).usage.coldMisses.count).toBe(3)
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/blocked/)
    await budget.cleanup()
  })

  test("A1: a host without before-hook falls back to note with a warning, session notes stay live", async () => {
    const harness = createBudgetHarness({ noToolHooks: true })
    const warnings: string[] = []
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
      (message) => warnings.push(message),
    )
    expect(budget.available).toBe(true)
    expect(warnings.some((line) => line.includes("tool hooks unavailable"))).toBe(true)
    expect(budget.hardStop?.()).toEqual({ mode: "block", enforced: false })
    const input = contextInput(sessionFor("hardstop_nohook"), 10_000)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input).some((entry) => entry.includes("Hard slice budget reached"))).toBe(true)
    expect(harness.hooks.has("tool.execute.before")).toBe(false)
    await budget.cleanup()
  })

  test("A1: a failing execute.before registration degrades to note, never disables the guard", async () => {
    const harness = createBudgetHarness({ failingBeforeHook: true })
    const warnings: string[] = []
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardStopMode: "block" } }),
      "en",
      (message) => warnings.push(message),
    )
    expect(budget.available).toBe(true)
    expect(budget.guard().hooksRegistered).toBe(true)
    expect(warnings.some((line) => line.includes("falls back to note"))).toBe(true)
    expect(budget.hardStop?.()).toEqual({ mode: "block", enforced: false })
    expect(harness.hooks.has("tool.execute.after")).toBe(true)
    await budget.cleanup()
  })

  test("A1: hardStopMode parsing validates and defaults to note", () => {
    const warnings: string[] = []
    expect(readSessionBudgetOptions(undefined, (m) => warnings.push(m)).session.hardStopMode).toBe("note")
    expect(
      readSessionBudgetOptions({ sessionGuard: { hardStopMode: "block" } }, (m) => warnings.push(m)).session
        .hardStopMode,
    ).toBe("block")
    expect(
      readSessionBudgetOptions({ sessionGuard: { hardStopMode: "handoff" } }, (m) => warnings.push(m)).session
        .hardStopMode,
    ).toBe("handoff")
    expect(
      readSessionBudgetOptions({ sessionGuard: { hardStopMode: "drop" } }, (m) => warnings.push(m)).session
        .hardStopMode,
    ).toBe("note")
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("options.sessionGuard.hardStopMode")
  })

  test("A1: pure classifier pins MCP/browse/artifact path boundaries", () => {
    const dir = path.join(tmpdir(), "hard-stop-location")
    expect(classifyHardStopTool("shell", {}, dir).action).toBe("block")
    expect(classifyHardStopTool("browse_navigate", {}, dir).action).toBe("block")
    expect(classifyHardStopTool("mcp.browser.open", {}, dir).action).toBe("block")
    expect(classifyHardStopTool("context7_lookup", {}, dir, ["context7"]).action).toBe("block")
    expect(classifyHardStopTool("orch_uni.snapshot", {}, dir).action).toBe("allow")
    expect(classifyHardStopTool("question", {}, dir).action).toBe("allow")
    expect(classifyHardStopTool("write", { filePath: "reports/x.md" }, dir).action).toBe("allow")
    expect(classifyHardStopTool("write", { filePath: "docs/planning/x.md" }, dir).action).toBe("allow")
    expect(classifyHardStopTool("write", { filePath: "docs/other/x.md" }, dir).action).toBe("block")
    expect(classifyHardStopTool("write", { filePath: "src/state.md" }, dir).action).toBe("block")
    expect(classifyHardStopTool("write", { filePath: "sub/state.md" }, dir).action).toBe("block")
    expect(classifyHardStopTool("write", { filePath: "handoff-1.md" }, dir).action).toBe("allow")
    expect(classifyHardStopTool("write", { filePath: "audit-1/handoff-1.md" }, dir).action).toBe("allow")
    expect(classifyHardStopTool("write", { filePath: "audit-notes.md" }, dir).action).toBe("block")
    if (process.platform === "win32") {
      // D1: a trailing dot is folded on Windows, so this is a source path.
      expect(classifyHardStopTool("write", { filePath: "lib./reports/x.ts" }, dir).action).toBe("block")
    }
    expect(classifyHardStopTool("write", { filePath: path.join(dir, "lib", "tools.ts") }, dir).action).toBe("block")
    expect(classifyHardStopTool("write", { filePath: path.join(dir, "reports", "x.md") }, dir).action).toBe("allow")
    const unknown = classifyHardStopTool("write", { note: "no path" }, dir)
    expect(unknown.action).toBe("allow")
    expect(unknown.unknownPath).toBe(true)
  })

  test("A1: a moved session uses its current location for artifact writes", async () => {
    const setup = path.join(tmpdir(), `hardstop-setup-${randomUUID()}`)
    const moved = path.join(tmpdir(), `hardstop-moved-${randomUUID()}`)
    const harness = createBudgetHarness({
      workspace: setup,
      sessionGet: async () => ({ location: { directory: moved } }),
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const s = sessionFor("hardstop_moved")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    const before = harness.hooks.get("tool.execute.before") as HookCallback

    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: path.join(moved, "reports", "handoff.md") } }),
    ).resolves.toBeUndefined()
    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: path.join(moved, "src", "x.ts") } }),
    ).rejects.toThrow(/blocked/)
    // The setup location is no longer the session's location: its reports path
    // must not be accepted just because it was the setup directory.
    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: path.join(setup, "reports", "handoff.md") } }),
    ).rejects.toThrow(/blocked/)
    await budget.cleanup()
  })

  test.skipIf(linkStyle === undefined)(
    "N2: a moved session checks a relative artifact write against its current location",
    async () => {
      const setup = await mkdtemp(path.join(tmpdir(), "hardstop-rel-setup-"))
      const moved = await mkdtemp(path.join(tmpdir(), "hardstop-rel-moved-"))
      try {
        await mkdir(path.join(setup, "reports"), { recursive: true })
        await mkdir(path.join(moved, "src"), { recursive: true })
        await mkdir(path.join(moved, "reports"), { recursive: true })
        const link = path.join(moved, "reports", "link")
        if (linkStyle === "junction") {
          const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", link, path.join(moved, "src")])
          expect(proc.exitCode).toBe(0)
        } else {
          await symlink(path.join(moved, "src"), link, "dir")
        }
        const harness = createBudgetHarness({
          workspace: setup,
          sessionGet: async () => ({ location: { directory: moved } }),
        })
        const budget = await createSessionBudget(
          harness.ctx,
          config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
          "en",
        )
        const s = sessionFor("hardstop_moved_relative")
        await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
        const before = harness.hooks.get("tool.execute.before") as HookCallback
        // The relative path resolves in the moved session; the setup root has no
        // link, so checking it there would let the write escape into `src`.
        await expect(before({ sessionID: s, tool: "write", input: { filePath: "reports/link/x.ts" } })).rejects.toThrow(
          /blocked/,
        )
        // A normal artifact write in the moved session stays allowed.
        await expect(
          before({ sessionID: s, tool: "write", input: { filePath: "reports/handoff.md" } }),
        ).resolves.toBeUndefined()
        expect(budget.stats(s).blockedTools).toBe(1)
        await budget.cleanup()
      } finally {
        await rm(setup, { recursive: true, force: true })
        await rm(moved, { recursive: true, force: true })
      }
    },
  )

  test("A1: a timed-out session lookup falls back to the setup location and warns once", async () => {
    const setup = path.join(tmpdir(), `hardstop-timeout-${randomUUID()}`)
    const harness = createBudgetHarness({
      workspace: setup,
      sessionGet: () => new Promise(() => {}),
    })
    const warnings: string[] = []
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
      (message) => warnings.push(message),
      { sessionGetTimeoutMs: 25 },
    )
    const s = sessionFor("hardstop_timeout")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: path.join(setup, "reports", "handoff.md") } }),
    ).resolves.toBeUndefined()
    expect(warnings.filter((line) => line.includes("cannot read the session directory"))).toHaveLength(1)
    await budget.cleanup()
  })

  test("A1: without session.get the hard stop uses the setup location and warns", async () => {
    const setup = path.join(tmpdir(), `hardstop-noget-${randomUUID()}`)
    const harness = createBudgetHarness({ workspace: setup })
    const warnings: string[] = []
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
      (message) => warnings.push(message),
    )
    const s = sessionFor("hardstop_noget")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: path.join(setup, "state.md") } }),
    ).resolves.toBeUndefined()
    expect(warnings.some((line) => line.includes("ctx.session.get is unavailable"))).toBe(true)
    await budget.cleanup()
  })
})

describe("v0.10 hardening: A2 tools estimate", () => {
  test("A2: estimateToolsTokens is fail-open on missing and unknown shapes", () => {
    expect(estimateToolsTokens(undefined)).toEqual({ tokens: 0, known: true })
    expect(estimateToolsTokens(null)).toEqual({ tokens: 0, known: true })
    expect(estimateToolsTokens(["x"]).known).toBe(false)
    expect(estimateToolsTokens("x").known).toBe(false)
    expect(
      estimateToolsTokens({ read: { description: "x".repeat(33), input: { type: "object" } } }).tokens,
    ).toBeGreaterThan(0)
  })

  test("A2: input.tools adds tokens; an unknown shape leaves the estimate unchanged and marks it partial", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "en")
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("tools_estimate")

    const base = contextInput(s, 3300)
    await hook(base)
    const withoutTools = budget.stats(s).promptTokensLast
    expect(withoutTools).toBe(estimateTokens(base.system) + estimateTokens(base.messages))
    expect(budget.stats(s).estimatePartial).toBe(false)

    const withTools = {
      ...contextInput(s, 3300),
      tools: { read: { description: "d".repeat(3300), input: { type: "object", properties: {} } } },
    }
    await hook(withTools)
    expect(budget.stats(s).promptTokensLast).toBeGreaterThan(withoutTools)

    const unknown = { ...contextInput(s, 3300), tools: ["not-the-declared-shape"] }
    await hook(unknown)
    expect(budget.stats(s).promptTokensLast).toBe(withoutTools)
    expect(budget.stats(s).estimatePartial).toBe(true)
    await budget.cleanup()
  })
})

describe("v0.10 hardening: A3 auto-compaction", () => {
  test("A3: default autoCompact=false never requests compaction and reports it disabled", async () => {
    const requested: string[] = []
    const harness = createBudgetHarness({
      sessionCompact: async (input) => {
        requested.push(input.sessionID)
        return {}
      },
    })
    const s = sessionFor("autocompact_default")
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, promptTokensSoft: 1000, hardPromptTokens: 0 } }),
      "en",
    )
    const input = contextInput(s, 5000)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    await Promise.resolve()
    expect(requested).toEqual([])
    expect(contextNotes(input).some((entry) => entry.includes("level 1×1k"))).toBe(true)
    expect(budget.stats(s).compactionRequests).toBe(0)
    expect(budget.autoCompact?.()).toEqual({ enabled: false, available: true })
    await budget.cleanup()
  })

  test("A3: default limits.autoCompact.enabled=false in session_stats", async () => {
    const harness = createBudgetHarness({ sessionCompact: async () => ({}) })
    const budget = await createSessionBudget(harness.ctx, config(), "en")
    const tools = await createHarness({ sessionBudget: budget })
    const body = await runTool(tools, "orch_uni_session_stats", { sessionID: "ses_auto_default" })
    expect((body.limits as Record<string, unknown>).autoCompact).toEqual({ enabled: false, available: true })
    tools.dispose()
    await budget.cleanup()
  })

  test("A3: autoCompact=true requests one host compaction and still emits the reminder", async () => {
    const requested: string[] = []
    const harness = createBudgetHarness({
      sessionCompact: async (input) => {
        requested.push(input.sessionID)
        return {}
      },
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, promptTokensSoft: 1000, hardPromptTokens: 0, autoCompact: true },
      }),
      "en",
    )
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("autocompact")
    const first = contextInput(s, 5000)
    await hook(first)
    await Promise.resolve()
    expect(requested).toEqual([s])
    expect(contextNotes(first).some((entry) => entry.includes("level 1×1k"))).toBe(true)
    expect(budget.stats(s).compactionRequests).toBe(1)
    expect(budget.autoCompact?.()).toEqual({ enabled: true, available: true })

    const second = contextInput(s, 9000)
    await hook(second)
    await Promise.resolve()
    expect(requested).toHaveLength(1)
    expect(budget.stats(s).compactionRequests).toBe(1)
    await budget.cleanup()
  })

  test("N2: autoCompact does not request another compaction once the limit is reached", async () => {
    const requested: string[] = []
    const harness = createBudgetHarness({
      events: true,
      sessionCompact: async (input) => {
        requested.push(input.sessionID)
        return {}
      },
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: {
          ...DEFAULT_SESSION_GUARD,
          promptTokensSoft: 1000,
          hardPromptTokens: 0,
          autoCompact: true,
          maxCompactions: 1,
        },
      }),
      "en",
    )
    const s = sessionFor("autocompact_limit")
    // A confirmed compaction already used the only allowed one.
    harness.events.push({ id: "evt_limit_1", type: "session.compaction.ended", data: { sessionID: s } })
    await drain(harness)
    expect(budget.stats(s).compactions).toBe(1)
    expect(compactionLimitReached(budget.config, budget.stats(s).compactions)).toBe(true)

    const input = contextInput(s, 5000)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    await Promise.resolve()
    expect(requested).toEqual([])
    expect(budget.stats(s).compactionRequests).toBe(0)
    // The close-the-slice reminder is still delivered; only the host request is withheld.
    expect(contextNotes(input).some((entry) => entry.includes("level 1×1k"))).toBe(true)
    await budget.cleanup()
  })

  test("A3: without a compact API the reminder is the fallback and nothing is invented", async () => {
    const harness = createBudgetHarness()
    const s = sessionFor("autocompact_missing")
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, promptTokensSoft: 1000, hardPromptTokens: 0, autoCompact: true },
      }),
      "en",
    )
    const input = contextInput(s, 5000)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input).some((entry) => entry.includes("level 1×1k"))).toBe(true)
    expect(budget.stats(s).compactionRequests).toBe(0)
    expect(budget.autoCompact?.()).toEqual({ enabled: true, available: false })
    await budget.cleanup()
  })

  test("A3: autoCompact=false and a failing compact API are fail-open", async () => {
    const disabledHarness = createBudgetHarness({ sessionCompact: async () => ({}) })
    const disabled = await createSessionBudget(
      disabledHarness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, promptTokensSoft: 1000, hardPromptTokens: 0, autoCompact: false },
      }),
      "en",
    )
    const disabledSession = sessionFor("autocompact_off")
    await (disabledHarness.hooks.get("session.context") as HookCallback)(contextInput(disabledSession, 5000))
    expect(disabled.stats(disabledSession).compactionRequests).toBe(0)
    await disabled.cleanup()

    const warnings: string[] = []
    const failingHarness = createBudgetHarness({
      sessionCompact: async () => {
        throw new Error("compact exploded")
      },
    })
    const failing = await createSessionBudget(
      failingHarness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, promptTokensSoft: 1000, hardPromptTokens: 0, autoCompact: true },
      }),
      "en",
      (message) => warnings.push(message),
    )
    const s = sessionFor("autocompact_fail")
    const input = contextInput(s, 5000)
    await (failingHarness.hooks.get("session.context") as HookCallback)(input)
    await Promise.resolve()
    expect(warnings.some((line) => line.includes("auto-compaction request failed"))).toBe(true)
    expect(failing.stats(s).errors).toBe(1)
    await failing.cleanup()
  })
})

describe("v0.10 hardening: A4 persisted counters", () => {
  test("A4: budgetStop survives a reload, merges without reset, and counts instances", async () => {
    const harness = createBudgetHarness()
    const cfg = config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000 } })
    const s = sessionFor("persist_reload")
    const first = await createSessionBudget(harness.ctx, cfg, "en")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 100_000))
    expect(first.stats(s).budgetStop).toBe(true)
    await first.flush?.()
    const key = `${SESSION_STATE_KEY_PREFIX}${s}`
    expect(harness.storage.has(key)).toBe(true)
    await first.cleanup()

    const second = await createSessionBudget(harness.ctx, cfg, "en")
    await second.ensureLoaded?.(s)
    const stats = second.stats(s)
    expect(stats.budgetStop).toBe(true)
    expect(stats.persisted).toBe(true)
    expect(stats.instanceCount).toBe(2)
    expect(stats.partial).toBe(false)
    // A small request does not reset the sticky counter.
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 100))
    expect(second.stats(s).budgetStop).toBe(true)
    await second.cleanup()
  })

  test("A4: a repeated message snapshot after reload is not double counted", async () => {
    const storage = new Map<string, unknown>()
    const s = sessionFor("persist_usage")
    const event = {
      type: "message.updated",
      data: {
        sessionID: s,
        info: {
          role: "assistant",
          id: "msg_persisted",
          cost: 0.5,
          tokens: { input: 1000, output: 100, reasoning: 0, cache: { read: 500, write: 0 } },
        },
      },
    }
    const firstHarness = createBudgetHarness({ events: true, storage })
    const first = await createSessionBudget(firstHarness.ctx, config(), "en")
    firstHarness.events.push(event)
    await drain(firstHarness)
    expect(first.stats(s).usage.costUsd).toBeCloseTo(0.5, 6)
    await first.flush?.()
    await first.cleanup()

    const secondHarness = createBudgetHarness({ events: true, storage })
    const second = await createSessionBudget(secondHarness.ctx, config(), "en")
    await second.ensureLoaded?.(s)
    secondHarness.events.push(event)
    await drain(secondHarness)
    expect(second.stats(s).usage.costUsd).toBeCloseTo(0.5, 6)
    expect(second.stats(s).usage.tokens.input).toBe(1000)
    await second.cleanup()
  })

  test("A4: session.deleted clears the stored counters and a reload does not resurrect them", async () => {
    const storage = new Map<string, unknown>()
    const harness = createBudgetHarness({ events: true, storage })
    const s = sessionFor("persist_deleted")
    const first = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000 } }),
      "en",
    )
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 100_000))
    await first.flush?.()
    const key = `${SESSION_STATE_KEY_PREFIX}${s}`
    expect(storage.has(key)).toBe(true)

    harness.events.push({ type: "session.deleted", data: { sessionID: s } })
    await drain(harness)
    expect(storage.has(key)).toBe(false)
    expect(first.tracked(s)).toBe(false)
    await first.cleanup()

    const reload = createBudgetHarness({ storage })
    const second = await createSessionBudget(reload.ctx, config(), "en")
    await second.ensureLoaded?.(s)
    expect(second.tracked(s)).toBe(false)
    expect(second.stats(s).persisted).toBe(false)
    await second.cleanup()
  })

  test("A4: the stored document carries counters and usage numbers, never prompt text", async () => {
    const storage = new Map<string, unknown>()
    const harness = createBudgetHarness({ storage })
    const s = sessionFor("persist_privacy")
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000 } }),
      "en",
    )
    const input = contextInput(s, 10_000)
    input.messages[0]!.content[0]!.text = `SECRET_PROMPT_MARKER${"x".repeat(10_000)}`
    await (harness.hooks.get("session.context") as HookCallback)(input)
    await budget.flush?.()
    const document = JSON.stringify(storage.get(`${SESSION_STATE_KEY_PREFIX}${s}`))
    expect(document).toContain('"budgetStop":true')
    expect(document).not.toContain("SECRET_PROMPT_MARKER")
    await budget.cleanup()
  })

  test("A4: a storage failure is reported and marks counters partial; the hook stays fail-open", async () => {
    const harness = createBudgetHarness()
    const warnings: string[] = []
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000 } }),
      "en",
      (message) => warnings.push(message),
    )
    const storage = harness.ctx.storage as unknown as { set: (key: string, value: unknown) => Promise<void> }
    storage.set = async () => {
      throw new Error("disk full")
    }
    const s = sessionFor("persist_fail")
    await expect(
      (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000)),
    ).resolves.toBeUndefined()
    await budget.flush?.()
    expect(warnings.some((line) => line.includes("session counter persistence disabled"))).toBe(true)
    expect(budget.stats(s).partial).toBe(true)
    expect(budget.persistence?.()).toEqual({ available: false })
    await budget.cleanup()
  })
})

describe("v0.10 hardening: A5 host-agent policies", () => {
  test("A5: includeHostAgents is opt-in and appends general/explore/fix-runner", () => {
    const defaults = readSessionBudgetOptions(undefined, () => {})
    expect(defaults.auditBudget.includeHostAgents).toBe(false)
    expect(defaults.auditBudget.agents).toEqual(["empiric", "invariant"])

    const expanded = readSessionBudgetOptions({ auditBudget: { includeHostAgents: true } }, () => {})
    expect(expanded.auditBudget.includeHostAgents).toBe(true)
    expect(expanded.auditBudget.agents).toEqual(["empiric", "invariant", ...AUDIT_HOST_AGENTS])

    const explicit = readSessionBudgetOptions(
      { auditBudget: { agents: ["general"], includeHostAgents: true } },
      () => {},
    )
    expect(explicit.auditBudget.agents).toEqual(["general", "explore", "fix-runner"])

    // An explicit empty list still disables the policy.
    const disabled = readSessionBudgetOptions({ auditBudget: { agents: [], includeHostAgents: true } }, () => {})
    expect(disabled.auditBudget.enabled).toBe(false)
    expect(disabled.auditBudget.agents).toEqual([])
  })

  test("A5: the soft audit note reaches general only with includeHostAgents", async () => {
    const call = (sessionID: string, index: number) => ({
      tool: "read",
      sessionID,
      agent: "general",
      messageID: "msg",
      id: `call_${index}`,
      input: {},
      status: "error",
      error: { message: "boom" },
    })

    const auditConfig = (include: boolean) =>
      config({
        auditBudget: {
          ...DEFAULT_AUDIT_BUDGET,
          enabled: true,
          softToolCalls: 20,
          includeHostAgents: include,
        },
      })

    const included = createBudgetHarness()
    const includedBudget = await createSessionBudget(included.ctx, auditConfig(true), "en")
    const includedTool = included.hooks.get("tool.execute.after") as HookCallback
    const includedSession = sessionFor("audit_host_yes")
    for (let index = 0; index < 20; index += 1) await includedTool(call(includedSession, index))
    const includedContext = contextInput(includedSession, 100)
    await (included.hooks.get("session.context") as HookCallback)(includedContext)
    expect(contextNotes(includedContext).some((entry) => entry.includes("[Audit budget]"))).toBe(true)
    await includedBudget.cleanup()

    const excluded = createBudgetHarness()
    const excludedBudget = await createSessionBudget(excluded.ctx, auditConfig(false), "en")
    const excludedTool = excluded.hooks.get("tool.execute.after") as HookCallback
    const excludedSession = sessionFor("audit_host_no")
    for (let index = 0; index < 20; index += 1) await excludedTool(call(excludedSession, index))
    const excludedContext = contextInput(excludedSession, 100)
    await (excluded.hooks.get("session.context") as HookCallback)(excludedContext)
    expect(contextNotes(excludedContext).some((entry) => entry.includes("[Audit budget]"))).toBe(false)
    await excludedBudget.cleanup()
  })

  test("A5: costPolicy warns for general#max once, never rewrites the model", async () => {
    const harness = createBudgetHarness()
    const warnings: string[] = []
    const budget = await createSessionBudget(harness.ctx, config(), "en", (message) => warnings.push(message), {
      costPolicy: { enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] },
    })
    const hook = harness.hooks.get("session.context") as HookCallback
    const s = sessionFor("cost_host")
    const input = {
      ...contextInput(s, 1000),
      agent: "general",
      model: { providerID: "deepseek", id: "deepseek-flash", variant: "max" },
    }
    await hook(input)
    const hostWarnings = warnings.filter((line) => line.includes("general uses variant"))
    expect(hostWarnings).toHaveLength(1)
    expect(input.model.variant).toBe("max")
    expect(budget.stats(s).costPolicyWarnings).toBe(1)

    await hook({
      ...contextInput(s, 1000),
      agent: "general",
      model: { providerID: "deepseek", id: "deepseek-flash", variant: "max" },
    })
    expect(warnings.filter((line) => line.includes("general uses variant"))).toHaveLength(1)

    // An allowlisted agent (or a non-max variant) stays silent.
    await hook({
      ...contextInput(s, 1000),
      agent: "orchestrator",
      model: { providerID: "deepseek", id: "deepseek-flash", variant: "max" },
    })
    await hook({
      ...contextInput(s, 1000),
      agent: "explore",
      model: { providerID: "deepseek", id: "deepseek-flash", variant: "default" },
    })
    expect(warnings).toHaveLength(1)
    await budget.cleanup()
  })
})

describe("v0.10 hardening: session_stats contract", () => {
  const counters: SessionBudgetCounters = {
    sessionID: "ses_test",
    requests: 2,
    promptTokensLast: 1000,
    promptTokensMax: 1000,
    promptTokensMedian: 1000,
    band: 1,
    budgetStop: true,
    compactions: 1,
    handoffCompactions: 0,
    compactionAttempts: 1,
    compactionFailures: 0,
    compactionSource: "event",
    reminders: 1,
    toolCalls: 2,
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
    blockedTools: 3,
    hardStopUnknown: 1,
    compactionRequests: 1,
    estimatePartial: true,
    persisted: true,
    instanceCount: 2,
    partial: true,
    evicted: false,
    evictedMessages: 0,
    messagesTracked: 0,
    costPolicyWarnings: 1,
    errors: 0,
    toolCallsByTool: { shell: 1, read: 1 },
    toolOutputsCappedByTool: { shell: 0, read: 0 },
    usage: {
      source: "steps",
      available: true,
      partial: false,
      costUsd: 0.01,
      tokens: { input: 100, output: 10, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 110 },
      cacheHitRate: 0,
      cacheHitRateWarm: 0,
      effectiveUsdPerM: 0,
      coldMisses: { count: 0, inputTokens: 0, costUsd: 0 },
    },
  }

  const report: SessionBudgetReport = {
    available: true,
    config: config({
      session: { ...DEFAULT_SESSION_GUARD, hardStopMode: "block" },
      auditBudget: { ...DEFAULT_AUDIT_BUDGET, includeHostAgents: true },
    }),
    stats: (sessionID) => ({ ...counters, sessionID }),
    tracked: () => true,
    guard: () => ({
      available: true,
      hooksRegistered: true,
      sessionEnabled: true,
      toolOutputEnabled: false,
      toolOutputTools: [],
      toolOutputMaxCharsPerSession: 0,
      toolOutputSessionMode: "note",
      toolOutputAdvisoryChars: 50_000,
      sessionOutputStopEnforced: false,
      compactionSource: "event",
      eventLive: true,
      streamFailures: 0,
      unkeyedCalls: 0,
    }),
    hardStop: () => ({ mode: "block", enforced: true }),
    autoCompact: () => ({ enabled: true, available: true }),
    persistence: () => ({ available: true }),
    costPolicy: { enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] },
  }

  test("reports hard-stop, persistence and host-policy fields", async () => {
    const harness = await createHarness({ sessionBudget: report })
    const body = await runTool(harness, "orch_uni_session_stats", { sessionID: "ses_test" })
    expect(body.hardStopMode).toBe("block")
    expect(body.blockedTools).toBe(3)
    expect((body.counters as Record<string, unknown>).hardStopUnknown).toBe(1)
    expect((body.counters as Record<string, unknown>).estimatePartial).toBe(true)
    expect((body.counters as Record<string, unknown>).persisted).toBe(true)
    expect((body.counters as Record<string, unknown>).instanceCount).toBe(2)
    expect((body.counters as Record<string, unknown>).partial).toBe(true)
    expect(body.limits).toMatchObject({
      hardStopMode: "block",
      hardStopEnforced: true,
      autoCompact: { enabled: true, available: true },
      persistence: { available: true },
      auditBudget: { enabled: true, softToolCalls: 150, includeHostAgents: true },
      costPolicy: { enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] },
    })
    harness.dispose()
  })
})

describe("v0.10 hardening: C1 session output budget", () => {
  test("C1: enabled by default at 2M, and every completed output is counted per tool", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "en")
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c1_default")
    expect(budget.config.toolOutput.maxCharsPerSession).toBe(2_000_000)
    expect(budget.config.toolOutput.sessionMode).toBe("note")

    const shell = { content: "a".repeat(5000), metadata: {} }
    await hook(toolCall(s, "c1_call_1", "shell", shell, "completed", { command: "b".repeat(100) }))
    const read = { content: "r".repeat(30_000) }
    await hook(toolCall(s, "c1_call_2", "read", read))
    const failed = { content: "e".repeat(90_000) }
    await hook(toolCall(s, "c1_call_3", "shell", failed, "error"))

    const stats = budget.stats(s)
    expect(stats.toolOutputChars).toBe(35_000)
    expect(stats.toolOutputCharsByTool).toEqual({ shell: 5000, read: 30_000 })
    expect(stats.toolInputCharsByTool.shell).toBe(100)
    expect(stats.sessionOutputStop).toBe(false)
    expect(stats.sessionOutputBlocked).toBe(0)

    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)).toHaveLength(0)
    expect(harness.hooks.has("tool.execute.before")).toBe(false)
    await budget.cleanup()
  })

  test("C1: the default 2M session budget queues one advisory note without blocking", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "en")
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c1_default_budget")
    expect(budget.guard()).toMatchObject({
      toolOutputMaxCharsPerSession: 2_000_000,
      toolOutputSessionMode: "note",
      sessionOutputStopEnforced: false,
    })

    const result = { content: "r".repeat(2_000_000) }
    await hook(toolCall(s, "c1_default_big", "read", result))
    // Protected output is untouched and counted in full before any cap.
    expect(result.content).toHaveLength(2_000_000)
    expect(budget.stats(s).toolOutputChars).toBe(2_000_000)
    expect(budget.stats(s).sessionOutputStop).toBe(false)
    expect(harness.hooks.has("tool.execute.before")).toBe(false)

    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    const notes = contextNotes(input)
    expect(
      notes.some((entry) => entry.includes("Tool output this session reached 2000000 chars (limit 2000000)")),
    ).toBe(true)
    // The one-shot does not repeat, and a child session keeps its own budget.
    const input2 = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input2)
    expect(contextNotes(input2)).toHaveLength(0)
    const child = sessionFor("c1_default_child")
    await hook(toolCall(child, "c1_default_child_call", "read", { content: "x".repeat(1000) }))
    expect(budget.stats(child).toolOutputChars).toBe(1000)
    expect(budget.stats(s).toolOutputChars).toBe(2_000_000)
    await budget.cleanup()
  })

  test("C1: note mode queues exactly one note at the threshold", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 1000, sessionMode: "note" },
      }),
      "en",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c1_note")

    await hook(toolCall(s, "c1_n1", "shell", { content: "a".repeat(600) }))
    await hook(toolCall(s, "c1_n2", "shell", { content: "b".repeat(399) }))
    let input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)).toHaveLength(0)
    expect(budget.stats(s).toolOutputChars).toBe(999)

    // Exactly the limit fires (inclusive, like the hard prompt budget).
    await hook(toolCall(s, "c1_n3", "shell", { content: "c".repeat(1) }))
    expect(budget.stats(s).toolOutputChars).toBe(1000)
    input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)).toHaveLength(1)
    expect(contextNotes(input)[0]).toContain("Tool output this session reached 1000 chars (limit 1000)")

    // The one-shot does not repeat, even after more output.
    await hook(toolCall(s, "c1_n4", "shell", { content: "d".repeat(500) }))
    input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)).toHaveLength(0)
    expect(budget.stats(s).sessionOutputStop).toBe(false)
    expect(budget.guard()).toMatchObject({
      toolOutputMaxCharsPerSession: 1000,
      toolOutputSessionMode: "note",
      sessionOutputStopEnforced: false,
    })
    await budget.cleanup()
  })

  test("C1: the one-shot note flag survives a reload and cannot re-queue", async () => {
    const storage = new Map<string, unknown>()
    const cfg = config({
      toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 1000, sessionMode: "note" },
    })
    const s = sessionFor("c1_note_reload")
    const before = createBudgetHarness({ storage })
    const first = await createSessionBudget(before.ctx, cfg, "en")
    const afterHook = before.hooks.get("tool.execute.after") as HookCallback
    const contextHook = before.hooks.get("session.context") as HookCallback
    await afterHook(toolCall(s, "c1_nr_1", "read", { content: "a".repeat(1000) }))
    expect(first.stats(s).sessionOutputNoteWarned).toBe(true)
    const input = contextInput(s, 100)
    await contextHook(input)
    expect(contextNotes(input).filter((entry) => entry.includes("Tool output this session reached 1000"))).toHaveLength(
      1,
    )
    await first.flush?.()
    const stored = parsePersistedState(storage.get(`${SESSION_STATE_KEY_PREFIX}${s}`))
    expect(stored?.output.sessionOutputNoteWarned).toBe(true)
    expect(stored?.output.pendingSessionOutputNote).toBe(false)
    await first.cleanup()

    const after = createBudgetHarness({ storage })
    const second = await createSessionBudget(after.ctx, cfg, "en")
    await second.ensureLoaded?.(s)
    expect(second.stats(s).sessionOutputNoteWarned).toBe(true)
    await (after.hooks.get("tool.execute.after") as HookCallback)(
      toolCall(s, "c1_nr_2", "read", { content: "b".repeat(200) }),
    )
    const next = contextInput(s, 100)
    await (after.hooks.get("session.context") as HookCallback)(next)
    expect(contextNotes(next)).toHaveLength(0)
    expect(second.stats(s).sessionOutputNoteWarned).toBe(true)
    await second.cleanup()
  })

  test("C1: a queued session-output note survives a reload and is delivered once", async () => {
    const storage = new Map<string, unknown>()
    const cfg = config({
      toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 1000, sessionMode: "note" },
    })
    const s = sessionFor("c1_note_pending_reload")
    const before = createBudgetHarness({ storage })
    const first = await createSessionBudget(before.ctx, cfg, "en")
    await (before.hooks.get("tool.execute.after") as HookCallback)(
      toolCall(s, "c1_np_1", "read", { content: "a".repeat(1000) }),
    )
    await first.flush?.()
    const stored = parsePersistedState(storage.get(`${SESSION_STATE_KEY_PREFIX}${s}`))
    expect(stored?.output.sessionOutputNoteWarned).toBe(true)
    expect(stored?.output.pendingSessionOutputNote).toBe(true)
    await first.cleanup()

    const after = createBudgetHarness({ storage })
    const second = await createSessionBudget(after.ctx, cfg, "en")
    await second.ensureLoaded?.(s)
    expect(second.stats(s).sessionOutputNoteWarned).toBe(true)
    const firstRequest = contextInput(s, 100)
    await (after.hooks.get("session.context") as HookCallback)(firstRequest)
    expect(
      contextNotes(firstRequest).filter((entry) => entry.includes("Tool output this session reached 1000")),
    ).toHaveLength(1)
    const secondRequest = contextInput(s, 100)
    await (after.hooks.get("session.context") as HookCallback)(secondRequest)
    expect(contextNotes(secondRequest)).toHaveLength(0)
    await second.flush?.()
    await second.cleanup()

    const thirdHarness = createBudgetHarness({ storage })
    const third = await createSessionBudget(thirdHarness.ctx, cfg, "en")
    await third.ensureLoaded?.(s)
    await (thirdHarness.hooks.get("tool.execute.after") as HookCallback)(
      toolCall(s, "c1_np_2", "read", { content: "b".repeat(200) }),
    )
    const thirdRequest = contextInput(s, 100)
    await (thirdHarness.hooks.get("session.context") as HookCallback)(thirdRequest)
    expect(contextNotes(thirdRequest)).toHaveLength(0)
    expect(third.stats(s).sessionOutputNoteWarned).toBe(true)
    await third.cleanup()
  })

  test("C1: a persisted pending session-output note is dropped when the budget is disabled after reload", async () => {
    const storage = new Map<string, unknown>()
    const enabledConfig = config({
      toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 1000, sessionMode: "note" },
    })
    const s = sessionFor("c1_note_pending_disabled")
    const before = createBudgetHarness({ storage })
    const first = await createSessionBudget(before.ctx, enabledConfig, "en")
    await (before.hooks.get("tool.execute.after") as HookCallback)(
      toolCall(s, "c1_npd_1", "read", { content: "a".repeat(1000) }),
    )
    await first.flush?.()
    const stored = parsePersistedState(storage.get(`${SESSION_STATE_KEY_PREFIX}${s}`))
    expect(stored?.output.sessionOutputNoteWarned).toBe(true)
    expect(stored?.output.pendingSessionOutputNote).toBe(true)
    await first.cleanup()

    // Reload with maxCharsPerSession: 0 (budget disabled): no note text, latch cleared.
    const disabledConfig = config({
      toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 0, sessionMode: "note" },
    })
    const after = createBudgetHarness({ storage })
    const second = await createSessionBudget(after.ctx, disabledConfig, "en")
    await second.ensureLoaded?.(s)
    expect(second.stats(s).sessionOutputNoteWarned).toBe(true)
    const input = contextInput(s, 100)
    await (after.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)).toHaveLength(0)
    await second.flush?.()
    const settled = parsePersistedState(storage.get(`${SESSION_STATE_KEY_PREFIX}${s}`))
    expect(settled?.output.pendingSessionOutputNote).toBe(false)
    expect(settled?.output.sessionOutputNoteWarned).toBe(true)
    await second.cleanup()

    // Re-enabling the budget later does not deliver the dropped note.
    const reenabled = createBudgetHarness({ storage })
    const third = await createSessionBudget(reenabled.ctx, enabledConfig, "en")
    await third.ensureLoaded?.(s)
    const thirdInput = contextInput(s, 100)
    await (reenabled.hooks.get("session.context") as HookCallback)(thirdInput)
    expect(contextNotes(thirdInput)).toHaveLength(0)
    await third.cleanup()
  })

  test("C1: stop blocks shell/read but allows orch_uni, question and artifact writes", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 1000, sessionMode: "stop" },
      }),
      "en",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c1_stop")
    await hook(toolCall(s, "c1_stop_1", "shell", { content: "a".repeat(2000) }))

    const stats = budget.stats(s)
    expect(stats.sessionOutputStop).toBe(true)
    expect(stats.sessionOutputBlocked).toBe(0)
    expect(budget.guard().sessionOutputStopEnforced).toBe(true)
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    for (const tool of ["shell", "bash", "read", "execute", "subagent", "browse_navigate"]) {
      await expect(before({ sessionID: s, tool, input: {} }), tool).rejects.toThrow(/Session output budget/)
    }
    for (const [tool, input] of [
      ["orch_uni.session_stats", {}],
      ["question", { questions: [] }],
      ["write", { filePath: "reports/empiric-r1.md" }],
      ["write", { filePath: "state.md" }],
      ["edit", { path: "docs/planning/slice.md" }],
    ] as const) {
      await expect(before({ sessionID: s, tool, input }), tool).resolves.toBeUndefined()
    }
    expect(budget.stats(s).sessionOutputBlocked).toBe(6)
    expect(budget.stats(s).blockedTools).toBe(6)

    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input).some((entry) => entry.includes("Expensive tools are blocked"))).toBe(true)
    // Sticky: the stop is still armed after the note was delivered.
    await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/Session output budget/)
    expect(budget.stats(s).sessionOutputStop).toBe(true)
    expect(budget.stats(s).sessionOutputBlocked).toBe(7)
    await budget.cleanup()
  })

  test("C1: the per-call cap and the session budget coexist", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        toolOutput: {
          ...DEFAULT_TOOL_OUTPUT_GUARD,
          maxChars: 100,
          headChars: 10,
          maxCharsPerSession: 1000,
        },
      }),
      "en",
    )
    const s = sessionFor("c1_both")
    const result: Record<string, unknown> = { content: "x".repeat(5000), metadata: {} }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(
      toolCall(s, "c1_both_1", "shell", result, "completed", { command: "ls" }),
    )
    expect((result.content as string).length).toBeLessThan(5000)
    const stats = budget.stats(s)
    expect(stats.outputsCapped).toBe(1)
    expect(stats.toolOutputChars).toBe(5000)
    expect(stats.toolOutputCharsByTool).toEqual({ shell: 5000 })
    expect(stats.toolInputCharsByTool.shell).toBe(2)
    expect(stats.outputCharsSaved).toBeGreaterThan(0)
    expect(stats.outputCharsSavedEstimate).toBe(stats.outputCharsSaved)
    await budget.cleanup()
  })
  test("C1: invalid session budget fields fall back with warnings", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      { toolOutputGuard: { maxCharsPerSession: -1, sessionMode: "block", advisoryChars: -5 } },
      (message) => warnings.push(message),
    )
    expect(parsed.toolOutput.maxCharsPerSession).toBe(2_000_000)
    expect(parsed.toolOutput.sessionMode).toBe("note")
    expect(parsed.toolOutput.advisoryChars).toBe(50_000)
    expect(warnings).toHaveLength(3)
    expect(warnings.some((line) => line.includes("options.toolOutputGuard.maxCharsPerSession"))).toBe(true)
    expect(warnings.some((line) => line.includes("options.toolOutputGuard.sessionMode"))).toBe(true)
    expect(warnings.some((line) => line.includes("options.toolOutputGuard.advisoryChars"))).toBe(true)
  })

  test("C1: protected and MCP outputs count against the session budget", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 1000, sessionMode: "note" } }),
      "en",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c1_mixed")
    await hook(toolCall(s, "c1_mix_1", "read", { content: "r".repeat(600) }))
    await hook(toolCall(s, "c1_mix_2", "execute", { content: "e".repeat(500) }))
    await hook(toolCall(s, "c1_mix_3", "mcp.browser.open", { content: "m".repeat(100) }))
    const stats = budget.stats(s)
    expect(stats.toolOutputChars).toBe(1200)
    expect(stats.toolOutputCharsByTool).toEqual({ read: 600, execute: 500, open: 100 })
    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input).some((entry) => entry.includes("Tool output this session reached 1200 chars"))).toBe(
      true,
    )
    await budget.cleanup()
  })

  test("C1: a failing stop hook degrades to the note without pretending to block", async () => {
    const harness = createBudgetHarness({ failingBeforeHook: true })
    const warnings: string[] = []
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 1000, sessionMode: "stop" },
      }),
      "en",
      (message) => warnings.push(message),
    )
    const s = sessionFor("c1_stop_fail")
    await (harness.hooks.get("tool.execute.after") as HookCallback)(
      toolCall(s, "c1_stop_fail_1", "shell", { content: "a".repeat(2000) }),
    )
    expect(budget.stats(s).sessionOutputStop).toBe(true)
    expect(budget.guard().sessionOutputStopEnforced).toBe(false)
    expect(harness.hooks.has("tool.execute.before")).toBe(false)
    expect(warnings.some((line) => line.includes('sessionMode "stop"') && line.includes("falls back to note"))).toBe(
      true,
    )
    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input).some((entry) => entry.includes("This host cannot block tools"))).toBe(true)
    await budget.cleanup()
  })

  test("C1: an output stop hook does not turn a note-mode hard budget into a block", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "note" },
        toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxCharsPerSession: 1_000_000, sessionMode: "stop" },
      }),
      "en",
    )
    const s = sessionFor("c1_note_hard")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    expect(budget.stats(s).budgetStop).toBe(true)
    expect(budget.stats(s).sessionOutputStop).toBe(false)
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    // The hook exists for the output stop, but the hard-stop policy is note-only.
    await expect(before({ sessionID: s, tool: "shell", input: {} })).resolves.toBeUndefined()
    expect(budget.stats(s).blockedTools).toBe(0)
    expect(budget.hardStop?.()).toEqual({ mode: "note", enforced: false })
    await budget.cleanup()
  })
})

describe("v0.10 hardening: C2 protected-tool advisory", () => {
  test("C2: read 100k warns once, 10k is quiet, execute/subagent are measured too", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "en")
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c2_read")

    const large = { content: "r".repeat(100_000) }
    await hook(toolCall(s, "c2_r1", "read", large))
    await hook(toolCall(s, "c2_r2", "read", { content: "s".repeat(100_000) }))
    await hook(toolCall(s, "c2_r3", "read", { content: "t".repeat(10_000) }))
    await hook(toolCall(s, "c2_e1", "execute", { content: "e".repeat(60_000) }))
    await hook(toolCall(s, "c2_s1", "subagent", { content: "u".repeat(60_000) }))
    // The contract is untouched: no cap, the full result stays.
    expect(large.content).toHaveLength(100_000)

    const stats = budget.stats(s)
    expect(stats.toolOutputAdvisories).toBe(3)
    expect(stats.toolOutputAdvisoryByTool).toEqual({ read: 1, execute: 1, subagent: 1 })
    expect(stats.outputsCapped).toBe(0)

    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    const notes = contextNotes(input).filter((text) => text.startsWith("[Tool output]"))
    expect(notes).toHaveLength(3)
    expect(notes.some((text) => text.includes('"read"'))).toBe(true)
    expect(notes.some((text) => text.includes('"execute"'))).toBe(true)
    expect(notes.some((text) => text.includes('"subagent"'))).toBe(true)

    const input2 = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input2)
    expect(contextNotes(input2)).toHaveLength(0)

    const tools = await createHarness({ sessionBudget: budget })
    const body = await runTool(tools, "orch_uni_session_stats", { sessionID: s })
    expect((body.counters as Record<string, unknown>).toolOutputAdvisories).toBe(3)
    tools.dispose()
    await budget.cleanup()
  })

  test("C2: advisoryChars=0 disables the advisory without touching the output", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, advisoryChars: 0 } }),
      "en",
    )
    const s = sessionFor("c2_off")
    const result = { content: "r".repeat(100_000) }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(s, "c2_off_1", "read", result))
    expect(result.content).toHaveLength(100_000)
    expect(budget.stats(s).toolOutputAdvisories).toBe(0)
    const input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)).toHaveLength(0)
    expect(budget.guard().toolOutputAdvisoryChars).toBe(0)
    await budget.cleanup()
  })
})

describe("v0.10 hardening: C3 MCP/browse prefixes", () => {
  test("C3: exact names and trailing-* prefixes are normalized; protected patterns are refused", () => {
    const warnings: string[] = []
    const parsed = readSessionBudgetOptions(
      {
        toolOutputGuard: {
          tools: ["browse_*", "mcp.*", "server_*", "Search*", "functions.SHELL", "read*", "*", "a*b"],
        },
      },
      (message) => warnings.push(message),
    )
    expect(parsed.toolOutput.tools).toEqual(["browse_*", "mcp.*", "server_*", "search*", "shell"])
    expect(warnings).toHaveLength(3)
    expect(warnings.some((line) => line.includes('"read*"'))).toBe(true)
    expect(warnings.some((line) => line.includes('"*"'))).toBe(true)
    expect(warnings.some((line) => line.includes('"a*b"'))).toBe(true)

    expect(matchesToolPattern("browse_navigate", "browse_navigate", "browse_*")).toBe(true)
    expect(matchesToolPattern("open", "mcp.browser.open", "mcp.*")).toBe(true)
    expect(matchesToolPattern("lookup", "server_lookup", "server_*")).toBe(true)
    expect(matchesToolPattern("shell", "functions.shell", "shell")).toBe(true)
    expect(matchesToolPattern("shell", "shell", "browse_*")).toBe(false)
  })

  test("C3: browse_* and mcp.* cap their tools; a plain shell call is untouched", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        toolOutput: {
          ...DEFAULT_TOOL_OUTPUT_GUARD,
          maxChars: 100,
          headChars: 10,
          tools: ["browse_*", "mcp.*"],
        },
      }),
      "en",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c3_runtime")

    const browse: Record<string, unknown> = { content: "b".repeat(500), metadata: {} }
    const mcp: Record<string, unknown> = { content: "m".repeat(500), metadata: {} }
    const shell: Record<string, unknown> = { content: "s".repeat(500), metadata: {} }
    await hook(toolCall(s, "c3_1", "browse_navigate", browse))
    await hook(toolCall(s, "c3_2", "mcp.browser.open", mcp))
    await hook(toolCall(s, "c3_3", "shell", shell))

    expect(browse.metadata).toMatchObject({ toolOutputGuard: { chars: 500, path: expect.any(String) } })
    expect(mcp.metadata).toMatchObject({ toolOutputGuard: { chars: 500, path: expect.any(String) } })
    expect(shell.content).toHaveLength(500)
    const stats = budget.stats(s)
    expect(stats.outputsCapped).toBe(2)
    expect(stats.toolOutputsCappedByTool).toMatchObject({ browse_navigate: 1, open: 1, shell: 0 })
    await budget.cleanup()
  })
})

describe("v0.10 hardening: C4 grep/websearch defaults", () => {
  test("C4: grep and websearch are capped by default; read/execute stay protected", async () => {
    const parsed = readSessionBudgetOptions(undefined, () => {})
    expect(parsed.toolOutput.tools).toEqual(["shell", "bash", "webfetch", "grep", "websearch"])

    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, parsed, "en")
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c4_default")
    const grep: Record<string, unknown> = { content: "g".repeat(25_000), metadata: {} }
    const websearch: Record<string, unknown> = { content: "w".repeat(25_000), metadata: {} }
    const read: Record<string, unknown> = { content: "r".repeat(25_000) }
    const execute: Record<string, unknown> = { content: "e".repeat(25_000) }

    await hook(toolCall(s, "c4_1", "grep", grep))
    await hook(toolCall(s, "c4_2", "websearch", websearch))
    await hook(toolCall(s, "c4_3", "read", read))
    await hook(toolCall(s, "c4_4", "execute", execute))

    expect(grep.metadata).toMatchObject({ toolOutputGuard: { chars: 25_000 } })
    expect(websearch.metadata).toMatchObject({ toolOutputGuard: { chars: 25_000 } })
    expect(read.content).toHaveLength(25_000)
    expect(execute.content).toHaveLength(25_000)
    expect(budget.stats(s).toolOutputsCappedByTool).toEqual({ grep: 1, websearch: 1, read: 0, execute: 0 })
    await budget.cleanup()
  })
})

describe("v0.10 hardening: C5 stub read-back", () => {
  test("C5: reading a capped path is counted and noted once; a missing input path is not invented", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 100, headChars: 10 } }),
      "en",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c5_readback")

    const capped: Record<string, unknown> = { content: "c".repeat(5000), metadata: {} }
    await hook(toolCall(s, "c5_cap", "shell", capped))
    const file = (capped.metadata as { toolOutputGuard: { path: string } }).toolOutputGuard.path

    const readBack = { content: "c".repeat(5000) }
    await hook(toolCall(s, "c5_read_1", "read", readBack, "completed", { filePath: file }))
    expect(budget.stats(s).stubReads).toBe(1)
    expect(budget.stats(s).stubReadByTool).toEqual({ shell: 1 })
    expect(readBack.content).toHaveLength(5000)

    let input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input).some((entry) => entry.includes("read back in full"))).toBe(true)

    await hook(toolCall(s, "c5_read_2", "read", { content: "c".repeat(5000) }, "completed", { filePath: file }))
    expect(budget.stats(s).stubReads).toBe(2)
    input = contextInput(s, 100)
    await (harness.hooks.get("session.context") as HookCallback)(input)
    expect(contextNotes(input)).toHaveLength(0)

    // No input path in the payload: fail-open, not verified, no invented match.
    await hook(toolCall(s, "c5_read_3", "read", { content: "c".repeat(5000) }))
    expect(budget.stats(s).stubReads).toBe(2)
    await budget.cleanup()
  })

  test("C5: the capped-path memory is bounded", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 100, headChars: 10 } }),
      "en",
    )
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    const s = sessionFor("c5_bound")
    const paths: string[] = []
    for (let index = 0; index < MAX_CAPPED_OUTPUT_PATHS + 1; index += 1) {
      const result: Record<string, unknown> = { content: "p".repeat(500), metadata: {} }
      await hook(toolCall(s, `c5_bound_${index}`, "shell", result))
      paths.push((result.metadata as { toolOutputGuard: { path: string } }).toolOutputGuard.path)
    }
    const first = paths[0]!
    const last = paths[paths.length - 1]!
    await hook(toolCall(s, "c5_bound_read_first", "read", { content: "x" }, "completed", { filePath: first }))
    expect(budget.stats(s).stubReads).toBe(0)
    await hook(toolCall(s, "c5_bound_read_last", "read", { content: "x" }, "completed", { filePath: last }))
    expect(budget.stats(s).stubReads).toBe(1)
    expect(budget.stats(s).stubReadByTool).toEqual({ shell: 1 })
    await budget.cleanup()
  })
})

describe("v0.10 hardening: C6 metrics contract", () => {
  test("C6: session_stats exposes output metrics, the estimate alias and the new limits", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        toolOutput: {
          ...DEFAULT_TOOL_OUTPUT_GUARD,
          maxChars: 100,
          headChars: 10,
          maxCharsPerSession: 10_000,
          sessionMode: "note",
        },
      }),
      "en",
    )
    const s = sessionFor("c6_stats")
    const hook = harness.hooks.get("tool.execute.after") as HookCallback
    await hook(toolCall(s, "c6_1", "shell", { content: "s".repeat(5000), metadata: {} }, "completed", { command: "x" }))
    await hook(toolCall(s, "c6_2", "read", { content: "r".repeat(60_000) }, "completed", { filePath: "a.md" }))

    const tools = await createHarness({ sessionBudget: budget })
    const body = await runTool(tools, "orch_uni_session_stats", { sessionID: s })
    const counters = body.counters as Record<string, unknown>
    expect(counters.outputCharsSaved).toBeGreaterThan(0)
    expect(counters.outputCharsSavedEstimate).toBe(counters.outputCharsSaved)
    expect(counters.toolOutputChars).toBe(65_000)
    expect(counters.toolOutputCharsByTool).toEqual({ shell: 5000, read: 60_000 })
    expect(counters.toolInputCharsByTool).toMatchObject({ shell: 1 })
    expect(counters.toolOutputAdvisories).toBe(1)
    expect(counters.toolOutputAdvisoryByTool).toEqual({ read: 1 })
    expect(counters.stubReads).toBe(0)
    expect(body.toolOutputChars).toBe(65_000)
    expect(body.sessionOutputStop).toBe(false)
    expect(body.limits).toMatchObject({
      maxCharsPerSession: 10_000,
      sessionMode: "note",
      advisoryChars: 50_000,
      sessionOutputStopEnforced: false,
    })
    tools.dispose()
    await budget.cleanup()
  })

  test("C6: toolInputChars is fail-open and counts only string content", () => {
    expect(toolInputChars(undefined)).toBeUndefined()
    expect(toolInputChars(null)).toBeUndefined()
    expect(toolInputChars({ command: "abcd", nested: { flag: true } })).toBe(4)
    expect(toolInputChars({ count: 42 })).toBe(0)
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    expect(toolInputChars(cyclic)).toBe(0)
  })
})

describe("E1: bounded in-memory maps", () => {
  test("the LRU cap evicts an idle session and never the active one", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "en", () => {}, {
      bounds: { maxSessions: 2, maxMessagesPerSession: 10, maxDeletedSessions: 10 },
    })
    const context = harness.hooks.get("session.context") as HookCallback
    const a = sessionFor("bound_a")
    const b = sessionFor("bound_b")
    const c = sessionFor("bound_c")
    await context(contextInput(a, 100))
    await context(contextInput(b, 100))
    // Touch a, so b becomes the least recently used state.
    await context(contextInput(a, 100))
    await context(contextInput(c, 100))
    expect(budget.tracked(a)).toBe(true)
    expect(budget.tracked(c)).toBe(true)
    expect(budget.tracked(b)).toBe(false)
    expect(budget.memory?.()).toMatchObject({ maxSessions: 2, trackedSessions: 2, evictedSessions: 1 })

    // An evicted session is re-created with a partial marker instead of a
    // silently exact-looking zero report.
    await context(contextInput(b, 100))
    const stats = budget.stats(b)
    expect(stats.partial).toBe(true)
    expect(stats.evicted).toBe(true)
    expect(stats.requests).toBe(1)
    expect(budget.memory?.().trackedSessions).toBeLessThanOrEqual(2)
    await budget.cleanup()
    expect(budget.memory?.().trackedSessions).toBe(0)
    expect(budget.memory?.().deletedSessions).toBe(0)
  })

  test("the deleted-session tombstone set is bounded", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "en", () => {}, {
      bounds: { maxSessions: 10, maxMessagesPerSession: 10, maxDeletedSessions: 2 },
    })
    for (let index = 0; index < 6; index += 1) {
      harness.events.push({ type: "session.deleted", data: { sessionID: `ses_gone_${index}` } })
    }
    await drain(harness)
    const memory = budget.memory?.()
    expect(memory?.maxDeletedSessions).toBe(2)
    expect(memory?.deletedSessions).toBeLessThanOrEqual(2)
    await budget.cleanup()
  })

  test("usage.messages is capped, late redelivery is ignored and the usage is partial", async () => {
    const harness = createBudgetHarness({ events: true })
    const budget = await createSessionBudget(harness.ctx, config(), "en", () => {}, {
      bounds: { maxSessions: 10, maxMessagesPerSession: 2, maxDeletedSessions: 10 },
    })
    const s = sessionFor("bound_messages")
    harness.events.push(usageEvent(s, "msg_1", { cost: 0.001, input: 100, output: 10 }))
    harness.events.push(usageEvent(s, "msg_2", { cost: 0.002, input: 200, output: 20 }))
    harness.events.push(usageEvent(s, "msg_3", { cost: 0.003, input: 300, output: 30 }))
    await drain(harness)
    const first = budget.stats(s)
    expect(first.usage.costUsd).toBeCloseTo(0.006)
    expect(first.usage.tokens.input).toBe(600)
    expect(first.evictedMessages).toBe(1)
    expect(first.messagesTracked).toBe(2)
    expect(first.usage.partial).toBe(true)

    // A late, larger snapshot for the evicted message must not be added from
    // zero: the aggregate stays exactly the same (no double count).
    harness.events.push(usageEvent(s, "msg_1", { cost: 0.004, input: 400, output: 40 }))
    await drain(harness)
    const second = budget.stats(s)
    expect(second.usage.costUsd).toBeCloseTo(0.006)
    expect(second.usage.tokens.input).toBe(600)
    expect(second.messagesTracked).toBe(2)
    await budget.cleanup()
  })
})

// ---------------------------------------------------------------------------
// Round-2 hardening (plugin-hardening review): note wording, persisted output
// counters, bounded loaded-session ids, path-tool classification, unknown
// counter gating, literal defaults, head default and moved-session fail-open.
// ---------------------------------------------------------------------------

describe("R2 hardening", () => {
  test("E-M2: a block/handoff note does not claim blocked tools when the host cannot block", async () => {
    const fallbackHarness = createBudgetHarness({ noToolHooks: true })
    const fallback = await createSessionBudget(
      fallbackHarness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const fallbackInput = contextInput(sessionFor("r2_note_fallback"), 10_000)
    await (fallbackHarness.hooks.get("session.context") as HookCallback)(fallbackInput)
    const fallbackNote = contextNotes(fallbackInput).join("\n")
    expect(fallbackNote).toContain("Hard slice budget reached")
    expect(fallbackNote).not.toContain("Expensive tools are blocked")
    expect(fallbackNote).toContain("cannot block tools")
    expect(fallback.hardStop?.()).toEqual({ mode: "block", enforced: false })
    await fallback.cleanup()

    const enforcedHarness = createBudgetHarness()
    const enforced = await createSessionBudget(
      enforcedHarness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const enforcedInput = contextInput(sessionFor("r2_note_enforced"), 10_000)
    await (enforcedHarness.hooks.get("session.context") as HookCallback)(enforcedInput)
    const enforcedNote = contextNotes(enforcedInput).join("\n")
    expect(enforcedNote).toContain("Expensive tools are blocked")
    expect(enforced.hardStop?.()).toEqual({ mode: "block", enforced: true })
    await enforced.cleanup()
  })

  test("E-M3: sessionOutputStop and toolOutputChars survive a reload with partial:false", async () => {
    const storage = new Map<string, unknown>()
    const outputConfig = config({
      toolOutput: {
        ...DEFAULT_TOOL_OUTPUT_GUARD,
        maxChars: 1000,
        headChars: 100,
        maxCharsPerSession: 100,
        sessionMode: "stop",
      },
    })
    const before = createBudgetHarness({ storage })
    const first = await createSessionBudget(before.ctx, outputConfig, "en")
    const s = sessionFor("r2_persist_output")
    const result: Record<string, unknown> = { content: "z".repeat(500), metadata: {} }
    await (before.hooks.get("tool.execute.after") as HookCallback)(toolCall(s, "call_r2", "shell", result))
    expect(first.stats(s).sessionOutputStop).toBe(true)
    expect(first.stats(s).toolOutputChars).toBe(500)
    await first.flush?.()
    await first.cleanup()

    const after = createBudgetHarness({ storage })
    const second = await createSessionBudget(after.ctx, outputConfig, "en")
    await second.ensureLoaded?.(s)
    const stats = second.stats(s)
    expect(stats.sessionOutputStop).toBe(true)
    expect(stats.toolOutputChars).toBe(500)
    expect(stats.persisted).toBe(true)
    expect(stats.partial).toBe(false)
    expect(second.memory?.().loadedSessions).toBeGreaterThanOrEqual(1)
    await second.cleanup()
  })

  test("E-M3: a legacy v1 document stays partial after it is rewritten as v2", async () => {
    const storage = new Map<string, unknown>()
    const s = sessionFor("r2_legacy_partial")
    storage.set(`${SESSION_STATE_KEY_PREFIX}${s}`, { v: 1, instances: ["old"], budgetStop: true, usage: {} })
    const before = createBudgetHarness({ storage })
    const first = await createSessionBudget(before.ctx, config(), "en")
    await first.ensureLoaded?.(s)
    expect(first.stats(s).budgetStop).toBe(true)
    expect(first.stats(s).partial).toBe(true)
    // Any write copies the "output subset unknown" fact into the new document.
    await (before.hooks.get("session.compaction") as HookCallback)({ sessionID: s })
    await first.flush?.()
    await first.cleanup()

    const after = createBudgetHarness({ storage })
    const second = await createSessionBudget(after.ctx, config(), "en")
    await second.ensureLoaded?.(s)
    expect(second.stats(s).budgetStop).toBe(true)
    expect(second.stats(s).persisted).toBe(true)
    expect(second.stats(s).partial).toBe(true)
    await second.cleanup()
  })

  test("E-M4: loaded session ids stay bounded by the configured LRU", async () => {
    const harness = createBudgetHarness()
    // No storage: the lookup marks the id as "seen" without creating a state.
    delete (harness.ctx as unknown as { storage?: unknown }).storage
    // The bound itself is the property: a small cap makes a leak visible without
    // paying for 200k `await` round-trips (that volume exceeded the 5 s default
    // and made `verify:kit` flaky).
    const budget = await createSessionBudget(harness.ctx, config(), "en", () => {}, {
      bounds: { maxLoadedSessions: 64 },
    })
    for (let index = 0; index < 2_000; index += 1) {
      await budget.ensureLoaded?.(`ses_bulk_${index}`)
    }
    const memory = budget.memory?.()
    expect(memory).toBeDefined()
    expect(memory?.maxLoadedSessions).toBe(64)
    expect(memory?.loadedSessions).toBe(64)
    expect(memory?.loadedSessions).toBeLessThan(2_000)
    await budget.cleanup()
  })

  test("E-M4: sessionDirectories is bounded", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ toolOutput: { ...DEFAULT_TOOL_OUTPUT_GUARD, maxChars: 50, headChars: 10 } }),
      "en",
      () => {},
      { bounds: { maxSessions: 2, maxSessionDirectories: 2 } },
    )
    const after = harness.hooks.get("tool.execute.after") as HookCallback
    for (let index = 0; index < 3; index += 1) {
      const result: Record<string, unknown> = { content: "q".repeat(200), metadata: {} }
      await after(toolCall(sessionFor(`r2_dir_${index}`), `call_dir_${index}`, "shell", result))
    }
    expect(budget.memory?.().maxSessionDirectories).toBe(2)
    expect(budget.memory?.().sessionDirectories).toBe(2)
    await budget.cleanup()
  })

  test("E-M6: path-bearing unknown tools fail closed; apply_patch is refused under the stop", async () => {
    const dir = path.join(tmpdir(), "hard-stop-r2")
    expect(classifyHardStopTool("multiedit", { filePath: "src/x.ts" }, dir).action).toBe("block")
    expect(classifyHardStopTool("multiedit", { path: "reports/x.md" }, dir).action).toBe("allow")
    expect(classifyHardStopTool("multiedit", { note: "no path" }, dir).action).toBe("allow")
    expect(classifyHardStopTool("apply_patch", { input: "*** Begin Patch" }, dir).action).toBe("block")
    expect(classifyHardStopTool("apply_patch", { filePath: "reports/handoff.md" }, dir).action).toBe("block")

    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const s = sessionFor("r2_path_tools")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: s, tool: "multiedit", input: { filePath: "src/x.ts" } })).rejects.toThrow()
    await expect(before({ sessionID: s, tool: "apply_patch", input: { input: "*** Begin Patch" } })).rejects.toThrow()
    await expect(
      before({ sessionID: s, tool: "multiedit", input: { filePath: "reports/fix.md" } }),
    ).resolves.toBeUndefined()
    await budget.cleanup()
  })

  test("E-M7: an output stop does not increment hardStopUnknown", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, hardStopMode: "block" },
        toolOutput: {
          ...DEFAULT_TOOL_OUTPUT_GUARD,
          maxChars: 1000,
          headChars: 100,
          maxCharsPerSession: 100,
          sessionMode: "stop",
        },
      }),
      "en",
    )
    const s = sessionFor("r2_output_unknown")
    const result: Record<string, unknown> = { content: "y".repeat(500), metadata: {} }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(s, "call_r2_unknown", "shell", result))
    expect(budget.stats(s).sessionOutputStop).toBe(true)
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: s, tool: "write", input: {} })).resolves.toBeUndefined()
    expect(budget.stats(s).hardStopUnknown).toBe(0)
    await budget.cleanup()

    // The same fail-open decision under an armed hard stop is counted.
    const hardHarness = createBudgetHarness()
    const hard = await createSessionBudget(
      hardHarness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const hardSession = sessionFor("r2_hard_unknown")
    await (hardHarness.hooks.get("session.context") as HookCallback)(contextInput(hardSession, 10_000))
    const hardBefore = hardHarness.hooks.get("tool.execute.before") as HookCallback
    await expect(hardBefore({ sessionID: hardSession, tool: "write", input: {} })).resolves.toBeUndefined()
    expect(hard.stats(hardSession).hardStopUnknown).toBe(1)
    await hard.cleanup()
  })

  test("N4: an output stop never re-reads the session location for a relative write", async () => {
    const setup = path.join(tmpdir(), `hardstop-n4-output-${randomUUID()}`)
    let lookups = 0
    const harness = createBudgetHarness({
      workspace: setup,
      // If the lookup were attempted, the bound would turn this hang into one
      // warning within 25 ms; the test asserts the call itself never happens.
      sessionGet: () => {
        lookups += 1
        return new Promise(() => {})
      },
    })
    const warnings: string[] = []
    const budget = await createSessionBudget(
      harness.ctx,
      config({
        session: { ...DEFAULT_SESSION_GUARD, hardStopMode: "block" },
        toolOutput: {
          ...DEFAULT_TOOL_OUTPUT_GUARD,
          maxChars: 1000,
          headChars: 100,
          maxCharsPerSession: 100,
          sessionMode: "stop",
        },
      }),
      "en",
      (message) => warnings.push(message),
      { sessionGetTimeoutMs: 25 },
    )
    const s = sessionFor("r5_output_relative")
    const result: Record<string, unknown> = { content: "y".repeat(500), metadata: {} }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(s, "call_r5_output", "shell", result))
    expect(budget.stats(s).sessionOutputStop).toBe(true)
    expect(budget.stats(s).budgetStop).toBe(false)
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    // The output stop is a different policy: a relative artifact write keeps the
    // setup-root classification and must not pay the hard-stop session lookup.
    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: "reports/handoff.md" } }),
    ).resolves.toBeUndefined()
    expect(lookups).toBe(0)
    expect(warnings.filter((line) => line.includes("cannot read the session directory"))).toHaveLength(0)
    expect(budget.stats(s).hardStopUnknown).toBe(0)
    await budget.cleanup()
  })

  test("N4: an armed hard stop counts a failed relative location lookup as a degraded allow", async () => {
    const setup = path.join(tmpdir(), `hardstop-n4-armed-${randomUUID()}`)
    let lookups = 0
    const harness = createBudgetHarness({
      workspace: setup,
      sessionGet: async () => {
        lookups += 1
        throw new Error("session store unavailable")
      },
    })
    const warnings: string[] = []
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
      (message) => warnings.push(message),
      { sessionGetTimeoutMs: 25 },
    )
    const s = sessionFor("r5_armed_relative")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: "reports/handoff.md" } }),
    ).resolves.toBeUndefined()
    expect(lookups).toBe(1)
    expect(warnings.filter((line) => line.includes("cannot read the session directory"))).toHaveLength(1)
    expect(budget.stats(s).hardStopUnknown).toBe(1)
    await budget.cleanup()

    // A successful lookup keeps the counted-degraded path at zero.
    const moved = await mkdtemp(path.join(tmpdir(), "hardstop-n4-moved-"))
    try {
      const movedHarness = createBudgetHarness({
        workspace: setup,
        sessionGet: async () => ({ location: { directory: moved } }),
      })
      const movedBudget = await createSessionBudget(
        movedHarness.ctx,
        config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
        "en",
      )
      const movedSession = sessionFor("r5_moved_relative")
      await (movedHarness.hooks.get("session.context") as HookCallback)(contextInput(movedSession, 10_000))
      const movedBefore = movedHarness.hooks.get("tool.execute.before") as HookCallback
      await expect(
        movedBefore({ sessionID: movedSession, tool: "write", input: { filePath: "reports/handoff.md" } }),
      ).resolves.toBeUndefined()
      expect(movedBudget.stats(movedSession).hardStopUnknown).toBe(0)
      await movedBudget.cleanup()
    } finally {
      await rm(moved, { recursive: true, force: true })
    }
  })

  test("E-M8: shipped defaults are pinned to literal values", () => {
    const parsed = readSessionBudgetOptions(undefined, () => {})
    expect(parsed.session).toEqual({
      enabled: true,
      promptTokensSoft: 150_000,
      hardPromptTokens: 200_000,
      maxCompactions: 1,
      compactionTransfer: "handoff",
      hardStopMode: "note",
      scope: "slice",
      autoCompact: false,
    })
    expect(parsed.toolOutput).toEqual({
      enabled: true,
      maxChars: 20_000,
      headChars: 4_000,
      maxCharsPerSession: 2_000_000,
      sessionMode: "note",
      advisoryChars: 50_000,
      tools: ["shell", "bash", "webfetch", "grep", "websearch"],
      tempRootMaxAgeHours: 24,
    })
    expect(parsed.auditBudget).toEqual({
      enabled: true,
      softToolCalls: 150,
      agents: ["empiric", "invariant"],
      includeHostAgents: false,
    })
    expect(parsed.costGuard).toEqual({
      enabled: true,
      coldMissInputTokens: 130_000,
      coldMissCacheTokens: 20_000,
      coldMissPromptTokens: 150_000,
      maxColdMisses: 3,
      maxColdCostUsd: 0.05,
    })
  })

  test("E-M9: the default head is exactly 4000 characters", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "en")
    const result: Record<string, unknown> = { content: "h".repeat(25_000), metadata: {} }
    await (harness.hooks.get("tool.execute.after") as HookCallback)(
      toolCall(sessionFor("r2_head"), "call_head", "shell", result),
    )
    const content = result.content as string
    const head = content.slice(0, content.indexOf("\n\n"))
    expect(head).toHaveLength(4000)
    expect(head).toBe("h".repeat(4000))
    await budget.cleanup()
  })

  test("I-N1: the degraded shape refuses `..` segments and bare artifact files", () => {
    const dir = path.join(tmpdir(), "hard-stop-i-n1")
    const moved = path.join(tmpdir(), "hard-stop-moved").replaceAll("\\", "/")
    const shape = (file: string) => classifyHardStopTool("write", { filePath: file }, dir, [], false)

    // An artifact directory in front does not legitimize the `..` escape.
    expect(shape(`${moved}/reports/../src/x.ts`)).toMatchObject({ action: "block", unknownPath: false })
    // Without the location root a bare artifact file name says nothing about its directory.
    expect(shape(`${moved}/src/state.md`)).toMatchObject({ action: "block", unknownPath: false })
    expect(shape(`${moved}/handoff-1.md`)).toMatchObject({ action: "block", unknownPath: false })
    // Real artifact locations stay fail-open and counted.
    expect(shape(`${moved}/reports/x.md`)).toMatchObject({ action: "allow", unknownPath: true })
    expect(shape(`${moved}/docs/planning/x.md`)).toMatchObject({ action: "allow", unknownPath: true })
    expect(shape(`${moved}/audit-1/handoff-1.md`)).toMatchObject({ action: "allow", unknownPath: true })
    // The known-location branch and `decideEdit` are unchanged.
    expect(classifyHardStopTool("write", { filePath: "state.md" }, dir).action).toBe("allow")
    expect(classifyHardStopTool("write", { filePath: "reports/../src/x.ts" }, dir).action).toBe("block")
  })

  test("I-N1-R: the degraded shape follows the write guard's precedence", () => {
    const dir = path.join(tmpdir(), "hard-stop-i-n1r")
    const moved = path.join(tmpdir(), "hard-stop-moved-i-n1r").replaceAll("\\", "/")
    const shape = (file: string) => classifyHardStopTool("write", { filePath: file }, dir, [], false)
    const confirmedOverPermissive = [
      "src/reports/x.md",
      "src/audit-1/x",
      "src/docs/planning/x.md",
      "audit-notes.md",
      "audit-secret.ts",
    ]

    // Confirmed degraded allows: an artifact-looking segment anywhere is not an
    // artifact location, and a source root wins over a later `reports`/`audit-*`.
    for (const rel of confirmedOverPermissive) {
      expect(shape(`${moved}/${rel}`)).toMatchObject({ action: "block", unknownPath: false })
      // Inside the fallback location the write guard's exact contract decides.
      expect(shape(path.join(dir, rel))).toMatchObject({ action: "block", unknownPath: false })
    }
    // Real artifact locations stay fail-open and counted.
    for (const rel of ["reports/x.md", "docs/planning/x.md", "audit-1/handoff-1.md"]) {
      expect(shape(`${moved}/${rel}`)).toMatchObject({ action: "allow", unknownPath: true })
    }
    // An `audit-*` directory needs an artifact file; a bare `audit-*` name is no directory.
    expect(shape(`${moved}/audit-1/x.md`)).toMatchObject({ action: "block", unknownPath: false })
    // `handoff.md` is not an artifact name in the write guard's contract
    // (`handoff-*`): the degraded branch agrees with `decideEdit` instead of widening.
    const bareHandoff = `${moved}/audit-1/handoff.md`
    expect(shape(bareHandoff).action).toBe(classifyHardStopTool("write", { filePath: bareHandoff }, moved).action)

    // The fallback location itself may sit under a source root (`D:/src/project`):
    // inside it the exact write-guard contract still allows `reports/**`.
    const srcFallback = path.join(tmpdir(), "hard-stop-src-fallback", "src", "project")
    const inSrcFallback = (file: string) => classifyHardStopTool("write", { filePath: file }, srcFallback, [], false)
    expect(inSrcFallback(path.join(srcFallback, "reports", "handoff.md"))).toMatchObject({
      action: "allow",
      unknownPath: true,
    })
    expect(inSrcFallback(path.join(srcFallback, "src", "reports", "x.md"))).toMatchObject({
      action: "block",
      unknownPath: false,
    })
    // An artifact file at the root of the fallback location stays allowed.
    expect(shape(path.join(dir, "state.md"))).toMatchObject({ action: "allow", unknownPath: true })

    if (process.platform === "win32") {
      // Windows folds trailing dots/spaces before resolving a name.
      expect(shape(`${moved}/src./reports/x.md`)).toMatchObject({ action: "block", unknownPath: false })
      expect(shape(path.join(dir, "src.", "reports", "x.md"))).toMatchObject({
        action: "block",
        unknownPath: false,
      })
      // `.. ` is not the exact `..` parent link: Windows may resolve it as one
      // or drop it, so both the degraded shape and the known-location branch
      // refuse it (F2.2; R3-N1).
      const dotted = `${moved}/reports/.. /src/x.ts`
      expect(shape(dotted)).toMatchObject({ action: "block", unknownPath: false })
      expect(classifyHardStopTool("write", { filePath: dotted }, moved).action).toBe("block")
      expect(shape(`${moved}/reports/.../x.md`)).toMatchObject({ action: "block", unknownPath: false })
      expect(classifyHardStopTool("write", { filePath: `${moved}/reports/.../x.md` }, moved).action).toBe("block")
    }
    // Exact `..` stays refused; the known-location branch is untouched.
    expect(shape(`${moved}/reports/../src/x.ts`)).toMatchObject({ action: "block", unknownPath: false })
    expect(classifyHardStopTool("write", { filePath: `${moved}/src/reports/x.md` }, moved).action).toBe("block")
    expect(classifyHardStopTool("write", { filePath: `${moved}/reports/x.md` }, moved).action).toBe("allow")
  })

  test("R4-N1: the degraded shape shares the write guard's roots and artifact regex", () => {
    const dir = path.join(tmpdir(), "hard-stop-r4-n1")
    const moved = path.join(tmpdir(), "hard-stop-moved-r4-n1").replaceAll("\\", "/")
    // Same absolute path, two location branches: `locationKnown: false` checks the
    // artifact shape against the fallback `dir`, `locationKnown: true` resolves it
    // against the moved session directory with the write guard's exact contract.
    const degraded = (rel: string) => classifyHardStopTool("write", { filePath: `${moved}/${rel}` }, dir, [], false)
    const known = (rel: string) => classifyHardStopTool("write", { filePath: `${moved}/${rel}` }, moved)

    // `packages/` is a plausible future source root (monorepos). Whatever the
    // shared set says about it, both branches must agree instead of drifting.
    expect(degraded("packages/reports/x").action).toBe(known("packages/reports/x").action)
    // One shared `SOURCE_ROOTS` set: every root wins over a later artifact
    // directory in both branches, never only in the known one.
    for (const root of SOURCE_ROOTS) {
      const rel = `${root}/reports/x.md`
      expect(known(rel).action, root).toBe("block")
      expect(degraded(rel).action, root).toBe("block")
    }
  })

  test("E-M10: a failed location lookup does not block an absolute artifact path", async () => {
    const setup = path.join(tmpdir(), `r2-setup-${randomUUID()}`)
    const moved = path.join(tmpdir(), `r2-moved-${randomUUID()}`)
    const harness = createBudgetHarness({
      workspace: setup,
      sessionGet: async () => {
        throw new Error("session store unavailable")
      },
    })
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1000, hardStopMode: "block" } }),
      "en",
    )
    const s = sessionFor("r2_moved_fallback")
    await (harness.hooks.get("session.context") as HookCallback)(contextInput(s, 10_000))
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: path.join(moved, "reports", "handoff.md") } }),
    ).resolves.toBeUndefined()
    expect(budget.stats(s).hardStopUnknown).toBe(1)
    await expect(
      before({ sessionID: s, tool: "write", input: { filePath: path.join(moved, "src", "x.ts") } }),
    ).rejects.toThrow(/blocked/)
    await budget.cleanup()
  })
})

describe("slice budget: root + descendants", () => {
  const root = "ses_slice_root"
  const childA = "ses_slice_child_a"
  const childB = "ses_slice_child_b"
  const tree: SessionTreeLookup = {
    rootOf: (id) => (id === childA || id === childB ? root : id),
    descendantsOf: (id) => (id === root ? [childA, childB] : []),
  }
  // ~70k estimated tokens per request: each session is far below the 200k
  // hard stop, while the three-session sum is above it.
  const highChars = 230_000
  const hardNote = (input: { readonly messages?: unknown }): boolean =>
    contextNotes(input).some((entry) => entry.includes("Жёсткий бюджет среза"))

  test("the hard note fires when the slice total crosses the threshold, once per session", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru", () => {}, { tree })
    const hook = harness.hooks.get("session.context") as HookCallback

    const rootInput = contextInput(root, highChars)
    await hook(rootInput)
    expect(hardNote(rootInput)).toBe(false)
    const aInput = contextInput(childA, highChars)
    await hook(aInput)
    expect(hardNote(aInput)).toBe(false)

    const bInput = contextInput(childB, highChars)
    await hook(bInput)
    expect(hardNote(bInput)).toBe(true)
    expect(budget.stats(childB).budgetStop).toBe(true)
    // The root's own estimate never crossed; only the slice total did.
    expect(budget.stats(root).budgetStop).toBe(false)

    const repeat = contextInput(childB, highChars)
    await hook(repeat)
    expect(hardNote(repeat)).toBe(false)
    await budget.cleanup()
  })

  test("block mode refuses tools of any slice member once the slice is over budget", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardStopMode: "block" } }),
      "ru",
      () => {},
      { tree },
    )
    const hook = harness.hooks.get("session.context") as HookCallback
    await hook(contextInput(root, highChars))
    await hook(contextInput(childA, highChars))
    await hook(contextInput(childB, highChars))

    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: root, tool: "shell", input: {} })).rejects.toThrow(/заблокирован/)
    expect(budget.stats(root).blockedTools).toBe(1)
    await budget.cleanup()
  })

  test("scope: session keeps per-session accounting and does not arm the slice", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, scope: "session", hardStopMode: "block" } }),
      "ru",
      () => {},
      { tree },
    )
    const hook = harness.hooks.get("session.context") as HookCallback
    for (const id of [root, childA, childB]) await hook(contextInput(id, highChars))

    expect(budget.stats(childB).budgetStop).toBe(false)
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(before({ sessionID: childB, tool: "shell", input: {} })).resolves.toBeUndefined()
    await budget.cleanup()
  })

  test("without a tree the slice view is undefined and the per-session stop still fires", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru")
    const hook = harness.hooks.get("session.context") as HookCallback
    const input = contextInput("ses_no_tree", 700_000) // ~212k tokens
    await hook(input)
    expect(hardNote(input)).toBe(true)
    expect(await budget.slice?.("ses_no_tree")).toBeUndefined()
    await budget.cleanup()
  })

  test("a slice wider than the cap reports partial and aggregates the first 64 members", async () => {
    const wideRoot = "ses_wide_root"
    const children = Array.from({ length: MAX_SLICE_MEMBERS + 6 }, (_, index) => `ses_wide_child_${index}`)
    const childSet = new Set(children)
    const wideTree: SessionTreeLookup = {
      rootOf: (id) => (childSet.has(id) ? wideRoot : id),
      descendantsOf: (id) => (id === wideRoot ? children : []),
    }
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru", () => {}, { tree: wideTree })
    const hook = harness.hooks.get("session.context") as HookCallback
    await hook(contextInput(children[0]!, 400_000))
    await hook(contextInput(children[1]!, 400_000))

    const slice = await budget.slice?.(wideRoot)
    expect(slice).toBeDefined()
    expect(slice?.partial).toBe(true)
    expect(slice?.sessionIDs).toHaveLength(MAX_SLICE_MEMBERS)
    expect(slice?.sessionIDs[0]).toBe(wideRoot)
    expect(slice?.promptTokensLast).toBeGreaterThanOrEqual(200_000)
    await budget.cleanup()
  })

  test("session_stats.slice reports root+descendants totals and limits.scope", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(harness.ctx, config(), "ru", () => {}, { tree })
    const hook = harness.hooks.get("session.context") as HookCallback
    for (const id of [root, childA, childB]) await hook(contextInput(id, highChars))

    const toolsHarness = await createHarness({ sessionBudget: budget })
    const body = await runTool(toolsHarness, "orch_uni_session_stats", { sessionID: childA })
    expect((body.limits as Record<string, unknown>).scope).toBe("slice")
    expect(body.slice).toMatchObject({
      root,
      sessionIDs: [root, childA, childB],
      partial: false,
      scope: "slice",
      budgetStop: true,
    })
    const slice = body.slice as { promptTokensLast: number; promptTokensMax: number }
    expect(slice.promptTokensLast).toBeGreaterThanOrEqual(200_000)
    expect(slice.promptTokensMax).toBe(slice.promptTokensLast)
    toolsHarness.dispose()
    await budget.cleanup()
  })

  test("A7: an unknown slice member makes the slice partial and the hard-stop decision degraded", async () => {
    const harness = createBudgetHarness()
    const budget = await createSessionBudget(
      harness.ctx,
      config({ session: { ...DEFAULT_SESSION_GUARD, hardPromptTokens: 1_000_000, hardStopMode: "block" } }),
      "en",
      () => {},
      { tree },
    )
    const hook = harness.hooks.get("session.context") as HookCallback
    await hook(contextInput(root, highChars))
    await hook(contextInput(childA, highChars))
    // childB has no stored counters and no state: it must not be reported as 0.
    const slice = await budget.slice?.(root)
    expect(slice?.unknownMembers).toContain(childB)
    expect(slice?.partial).toBe(true)
    expect(slice?.promptTokensLast).toBeGreaterThan(0)

    // The threshold is far above the known sum, so the allow below relies on an
    // incomplete sum: the fail-open decision is counted, not hidden.
    const before = harness.hooks.get("tool.execute.before") as HookCallback
    await expect(
      before({ sessionID: root, tool: "write", input: { filePath: "reports/x.md" } }),
    ).resolves.toBeUndefined()
    expect(budget.stats(root).hardStopUnknown).toBeGreaterThan(0)
    await budget.cleanup()
  })

  test("A7: a failing storage marks the affected slice member unknown instead of zero", async () => {
    const harness = createBudgetHarness()
    const storage = (harness.ctx as unknown as { storage: { get: (key: string) => Promise<unknown> } }).storage
    const originalGet = storage.get.bind(storage)
    storage.get = async (key: string) => {
      if (key.includes("child_a")) throw new Error("storage is down")
      return originalGet(key)
    }
    const budget = await createSessionBudget(harness.ctx, config(), "en", () => {}, { tree })
    const hook = harness.hooks.get("session.context") as HookCallback
    await hook(contextInput(root, highChars))
    const slice = await budget.slice?.(root)
    // The failed member is reported, and the whole answer is partial: a zero
    // would claim it was measured.
    expect(slice?.unknownMembers).toContain(childA)
    expect(slice?.partial).toBe(true)
    await budget.cleanup()
  })

  test("scope is parsed with the safe default; a typo warns and falls back to slice", () => {
    const warnings: string[] = []
    const defaults = readSessionBudgetOptions(undefined, (message) => warnings.push(message))
    expect(defaults.session.scope).toBe("slice")
    expect(warnings).toEqual([])

    const explicit = readSessionBudgetOptions({ sessionGuard: { scope: "session" } }, () => {})
    expect(explicit.session.scope).toBe("session")

    const typo: string[] = []
    const fallback = readSessionBudgetOptions({ sessionGuard: { scope: "root" } }, (message) => typo.push(message))
    expect(fallback.session.scope).toBe("slice")
    expect(typo.some((line) => line.includes("options.sessionGuard.scope"))).toBe(true)
  })
})
