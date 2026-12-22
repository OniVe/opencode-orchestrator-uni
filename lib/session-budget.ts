/**
 * session-budget — the kit's session protocol as runtime behaviour.
 *
 * The process documents describe how to keep a session healthy: a session is one
 * slice with a measurable DoD, the prompt budget is bounded, a compaction is a
 * stop signal, tool output belongs in a file rather than in context, and a
 * handoff is written before the next session starts. Prose alone does not hold:
 * a long-running root drifts past the budget silently. This module makes the
 * protocol observable and, where it is safe, enforced:
 *
 * - `session.context`  — estimate the prompt (`system + messages + input.tools`
 *   when the tools record has the declared object shape), keep counters, and,
 *   when the estimate crosses a budget band or a compaction just happened,
 *   append the short reminder(s) as one transient tail `role:"system"` message
 *   on `messages` (one text part per note), leaving the `system` parts, tools
 *   and history untouched for prefix caching; a legacy host without `messages`
 *   falls back to `system` parts. The reminder text is constant within a band,
 *   so prefix caching is not broken on every turn. At the first soft-band
 *   crossing it may request one host compaction (`ctx.session.compact`) — the
 *   plugin itself makes no LLM call;
 * - `tool.execute.before` — opt-in (`sessionGuard.hardStopMode: "block" |
 *   "handoff"`): after `budgetStop` or the cold-miss limit, refuse expensive
 *   calls (`shell`, `bash`, `read`, `execute`, `subagent`, MCP/browse, writes
 *   outside artifact paths) while keeping `orch_uni.*`, `question` and artifact
 *   writes available for the handoff. A host without the hook, or a failing
 *   registration, degrades to `note` with a warning — never a silent block;
 * - compaction events — the `session.compaction` hook is registered on every host
 *   and counts attempts (`compactionAttempts`) plus a tentative note that names no
 *   compaction number and claims no limit; a compaction is confirmed only by
 *   `session.compaction.ended` (deduplicated), which is what raises the limit.
 *   When the event stream dies, the guard flips `compactionSource` to `hook` and
 *   reports the failure in `guard.streamFailures`; on a host without an event
 *   stream attempts grow but no confirmed compaction or stop signal appears, so a
 *   failed attempt is never mistaken for a lossy summary;
 * - handoff compaction — under the default `compactionTransfer: "handoff"` the
 *   same hook looks up a fresh handoff/state checkpoint (bounded read, summary
 *   capped at 20k chars) and writes it as `result.summary`; the host records it
 *   verbatim and skips the model. `session.compaction.ended` credits
 *   `handoffCompactions` only when this instance armed a pending result and the
 *   event carries no tokens/cost; it spends no lossy `maxCompactions` budget,
 *   clears the sticky prompt-budget stop (a fresh context in the same session;
 *   a cold-miss/cost stop stays separate) and queues one context note. A missing/stale checkpoint, an unknown session
 *   location or `"native"` keeps the host's lossy summary;
 * - `tool.execute.after` — cap the model-facing content of configured tools
 *   (exact names and trailing-`*` prefixes such as `browse_*`/`mcp.*`; defaults
 *   `shell`/`bash`/`webfetch`/`grep`/`websearch`). The full output is written to
 *   a temp file; the model gets a head plus the path. Only tools that produce
 *   read-only text are capped — `read`, `execute` (Code Mode), edit tools and the
 *   kit's own tools keep their contract: over `advisoryChars` they only get one
 *   advisory note per tool/session, never a cap. The same hook counts every
 *   completed output against a session budget (`maxCharsPerSession`, default
 *   2,000,000; `0` disables; `sessionMode: "note" | "stop"`), tracks per-tool
 *   output/input characters and
 *   detects a `read` that opens a path this guard capped (`stubReads`). The same
 *   hook counts tool calls per auditor and queues one soft-budget note at
 *   `auditBudget.softToolCalls`;
 * - `message.updated` — aggregate the assistant usage snapshot (`cost`,
 *   `tokens.input/output/reasoning/cache.read/write`) per session. Snapshots are
 *   cumulative per message id, so a repeated event contributes only its growth;
 *   a prompt with a large fresh input and almost no cache read is classified as
 *   a cold cache miss, and `costGuard` may queue one cost note for the next
 *   context request. The event journal records the fact as `cost-note` (counts
 *   and costs only — never prompt text or paths).
 *
 * W8c split the runtime without behaviour changes: the public contract and the
 * shared hook environment live in `session-budget-contract`, the bounded state
 * and its persistence in `session-budget-store`, the request/tool hook bodies in
 * `session-budget-hooks`, and the compaction hook plus the event consumer in
 * `session-budget-compaction`. The split modules are internal: this file
 * (`lib/session-budget.ts`) is the public API (barrel), and deep imports from
 * the split modules are not part of the contract. This module keeps the public
 * facade, the setup, the registrations and the cleanup; every existing import
 * from `lib/session-budget` keeps working through the re-exports below.
 *
 * Everything here is fail-open: a hook error leaves the request/tool result
 * untouched and increments `errors`, because a broken guard must never break the
 * session it tries to protect. Counters are in-memory and scoped to one plugin
 * instance, then merged with a per-session `ctx.storage` document on a reload
 * (max/OR, never added), so `budgetStop`/compaction/usage survive a restart
 * without double counting. The event consumer never awaits storage: journal
 * appends and counter removes are fire-and-forget and the flush on unload is
 * bounded, so one hung `storage` call cannot stop the events of other sessions.
 * A per-key in-process lock serializes the read-merge-write cycles of the
 * persisted document; a cross-process conflict is repaired by a bounded
 * merge-retry and otherwise marks the counters `partial`.
 * `tools.orch_uni.session_stats` exposes them to the
 * orchestrator, including `blockedTools` and the `persisted`/`instanceCount`/
 * `partial` view.
 */
import { randomUUID } from "node:crypto"
import { realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Plugin } from "@opencode/plugin"
import type { Locale } from "./locale"
import { createCompactionHook, startCompactionEvents } from "./session-budget-compaction"
import type {
  SessionBudget,
  SessionBudgetGuard,
  SessionBudgetRuntime,
  SessionGuardEnv,
  SessionGuardFlags,
} from "./session-budget-contract"
import { createContextHook, createExecuteAfterHook, createExecuteBeforeHook } from "./session-budget-hooks"
import {
  boundedDrain,
  DEFAULT_SESSION_GET_TIMEOUT_MS,
  mcpServerPrefixes,
  STREAM_DRAIN_TIMEOUT_MS,
  sessionCompactor,
  sessionGetter,
} from "./session-budget-host"
import {
  AUDIT_HOST_AGENTS,
  DEFAULT_CONFIG,
  normalizeAuditAgent,
  type SessionBudgetConfig,
} from "./session-budget-options"
import { emptyCounters, type SessionBudgetCounters, usageView } from "./session-budget-state"
import { createSessionStateStore } from "./session-budget-store"
import {
  assertPrivateRoot,
  createPrivateOutputRoot,
  registerActiveOutputRoots,
  sweepStaleOutputRoots,
  unregisterActiveOutputRoots,
} from "./session-budget-tool-output"
import { errorMessage, isPathInside } from "./util"

export { asyncIteratorOf, closeIteratorQuietly } from "./session-budget-compaction"
export type {
  CostPolicyView,
  HardStopView,
  SessionBudget,
  SessionBudgetGuard,
  SessionBudgetReport,
  SessionBudgetRuntime,
} from "./session-budget-contract"
export {
  classifyHardStopTool,
  isHardStopArtifactPath,
  isHardStopWriterTool,
} from "./session-budget-hardstop"
export {
  MAX_CAPPED_OUTPUT_PATHS,
  matchesConfiguredTool,
  matchesToolPattern,
  toolInputChars,
} from "./session-budget-hooks"
export { DEFAULT_SESSION_GET_TIMEOUT_MS } from "./session-budget-host"
export type {
  AuditBudgetConfig,
  CostGuardConfig,
  HardStopMode,
  SessionBudgetConfig,
  SessionCompactionTransfer,
  SessionGuardConfig,
  SessionGuardScope,
  SessionOutputMode,
  ToolOutputGuardConfig,
} from "./session-budget-options"
export {
  AUDIT_HOST_AGENTS,
  coldMissLimitReached,
  compactionLimitReached,
  DEFAULT_AUDIT_BUDGET,
  DEFAULT_COST_GUARD,
  DEFAULT_SESSION_GUARD,
  DEFAULT_TOOL_OUTPUT_GUARD,
  estimateTokens,
  estimateToolsTokens,
  formatThreshold,
  readSessionBudgetOptions,
  safeJson,
} from "./session-budget-options"
export { SESSION_STATE_KEY_PREFIX } from "./session-budget-persist"
export type {
  CompactionSource,
  SessionBudgetCounters,
  SessionColdMisses,
  SessionUsage,
  SessionUsageSource,
  SessionUsageTokens,
} from "./session-budget-state"
export type {
  SessionBudgetMemory,
  SessionBudgetMemoryBounds,
  SessionSlice,
  SessionTreeLookup,
} from "./session-budget-store"
export { DEFAULT_MEMORY_BOUNDS, MAX_SLICE_MEMBERS } from "./session-budget-store"
export type { OutputRootSweepOptions, OutputRootSweepResult } from "./session-budget-tool-output"
export {
  DEFAULT_OUTPUT_ROOT_MAX_AGE_MS,
  OUTPUT_ROOT_PREFIX,
  sweepStaleOutputRoots,
  toolResultText,
} from "./session-budget-tool-output"

/** Median of a small sample window; `0` for an empty window. */
function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? Math.round((sorted[middle - 1]! + sorted[middle]!) / 2) : sorted[middle]!
}

/** Production runtime: every seam is optional and defaults to the real implementation. */
const DEFAULT_RUNTIME: SessionBudgetRuntime = {}

/**
 * Register the hooks. Every host gets the `session.compaction` hook (attempts and
 * a tentative note that names no count and no limit); on a host with an event
 * stream `session.compaction.ended` confirms a compaction and
 * `session.compaction.failed` drops the tentative note. If the stream ends or
 * throws, `compactionSource` flips to `hook` and `guard` exposes `eventLive: false`
 * plus `streamFailures: 1`, so a dead stream is visible instead of silently
 * freezing the count. The tool-output guard writes into one private root per
 * plugin instance, named `opencode-tool-output-<pid>-<random>`; setup sweeps
 * stale roots of dead PIDs older than `tempRootMaxAgeHours` (default 24), never
 * touching a live/current root or a symlink, and cleanup removes the own root
 * best-effort with a warning on failure. A root that cannot be created or is
 * not private (POSIX owner/mode) disables that guard with a warning instead of
 * failing calls. The returned `stats` reports one session's counters; `cleanup`
 * aborts the subscription, disposes every registration (safe to call twice) and
 * removes the private root best-effort. A host without the V2 hook domains
 * degrades to counters only: the guard is a policy layer, it must never be the
 * reason a plugin fails to load.
 */
export async function createSessionBudget(
  ctx: Plugin.Context,
  config: SessionBudgetConfig = DEFAULT_CONFIG,
  locale: Locale = "en",
  warn: (message: string) => void = () => {},
  runtime: SessionBudgetRuntime = DEFAULT_RUNTIME,
): Promise<SessionBudget> {
  const sessionHook = ctx.session?.hook
  if (typeof sessionHook !== "function") {
    warn("session guard disabled: this OpenCode build exposes no session hook API")
    return {
      available: false,
      config,
      cleanup: async () => {},
      stats: (sessionID) => emptyCounters(sessionID, "hook"),
      tracked: () => false,
      guard: () => ({
        available: false,
        hooksRegistered: false,
        sessionEnabled: config.session.enabled,
        // No hooks, no private root: capping cannot fire here at all.
        toolOutputEnabled: false,
        toolOutputTools: config.toolOutput.tools,
        toolOutputMaxCharsPerSession: config.toolOutput.maxCharsPerSession,
        toolOutputSessionMode: config.toolOutput.sessionMode,
        toolOutputAdvisoryChars: config.toolOutput.advisoryChars,
        sessionOutputStopEnforced: false,
        compactionSource: "hook",
        eventLive: false,
        streamFailures: 0,
        unkeyedCalls: 0,
      }),
    }
  }
  // Tool hooks are optional: a host without them keeps the session notes but
  // loses capping, the audit budget and hard-stop blocking. A silent downgrade
  // is forbidden, so the missing API is reported once.
  const toolHook = ctx.tool?.hook
  const toolHooksAvailable = typeof toolHook === "function"
  if (!toolHooksAvailable) {
    warn(
      "tool hooks unavailable: tool-output capping, the audit budget and hard-stop blocking are disabled; " +
        "session notes (reminders/compaction/hard-stop note) remain active",
    )
  }

  const workspace = (ctx as { location?: { directory?: unknown } }).location?.directory
  if (typeof workspace === "string" && workspace !== "") {
    const temp = path.resolve(tmpdir())
    if (isPathInside(path.resolve(workspace), temp)) {
      warn(
        `session guard: os.tmpdir() (${temp}) is inside the workspace (${path.resolve(workspace)}); ` +
          "capped tool outputs will be written there, the private root is removed when the plugin unloads",
      )
    }
  }

  // One private root per plugin instance, created eagerly: a temp directory that
  // cannot be created or is not private (POSIX owner/mode) disables the
  // tool-output guard once, with a warning, instead of failing every capped call.
  // A failure never breaks the session: the tool result is left untouched.
  let outputRoot: string | undefined
  /** Registry keys of this instance's root; cleanup unregisters them. */
  let outputRootRegistryKeys: string[] = []
  if (toolHooksAvailable && config.toolOutput.enabled) {
    try {
      const created = await (runtime.createOutputRoot ?? createPrivateOutputRoot)()
      await assertPrivateRoot(created)
      outputRoot = await realpath(created)
      // Register both the lexical and the resolved path: a sweep enumerates
      // `os.tmpdir()` names, while this instance holds the `realpath`.
      outputRootRegistryKeys = registerActiveOutputRoots(created, outputRoot)
    } catch (error) {
      warn(
        `tool output guard disabled: no private temp root (${errorMessage(error)}); ` +
          "tool results are left untouched",
      )
    }
    // One setup sweep keeps the crash leftovers of earlier processes out of
    // `os.tmpdir()`. The current root (now registered as active), roots of a
    // live instance in this process and roots whose name carries another live
    // PID are kept; only real directories older than the limit are removed.
    // A sweep error never fails setup.
    if (config.toolOutput.tempRootMaxAgeHours > 0) {
      try {
        const swept = await sweepStaleOutputRoots({
          ...(outputRoot === undefined ? {} : { currentRoot: outputRoot }),
          maxAgeMs: config.toolOutput.tempRootMaxAgeHours * 60 * 60 * 1000,
        })
        if (swept.readError !== undefined) {
          warn(`tool output temp sweep could not scan the temp directory: ${swept.readError}`)
        }
        if (swept.failed.length > 0) {
          warn(
            `tool output temp sweep: could not remove ${swept.failed.length} stale root(s) ` +
              `(${swept.failed.slice(0, 3).join(", ")}${swept.failed.length > 3 ? ", ..." : ""}); leaving them in place`,
          )
        }
      } catch (error) {
        warn(`tool output temp sweep failed: ${errorMessage(error)}; stale roots are left in place`)
      }
    }
  }
  // Capping needs a tool hook, a private root and at least one tool to cap: a
  // root with an empty effective list would report an enabled guard that can
  // never fire.
  const outputGuardEnabled = toolHooksAvailable && outputRoot !== undefined && config.toolOutput.tools.length > 0

  const instanceID = randomUUID()
  const store = createSessionStateStore({
    ctx,
    config,
    instanceID,
    warn,
    ...(runtime.bounds === undefined ? {} : { bounds: runtime.bounds }),
    ...(runtime.tree === undefined ? {} : { tree: runtime.tree }),
  })
  /** Normalized once: a hand-built config must not skip the parser's normal form. */
  const auditAgentList = config.auditBudget.agents.map(normalizeAuditAgent).filter((name) => name !== "")
  if (auditAgentList.length > 0 && config.auditBudget.includeHostAgents) {
    for (const id of AUDIT_HOST_AGENTS) {
      if (!auditAgentList.includes(id)) auditAgentList.push(id)
    }
  }
  const auditAgents = new Set(auditAgentList)
  /** Persisted protocol journal; absent in isolation and in older tests. */
  const journal = runtime.journal
  /** Cumulative session fallback (`ctx.session.get`) used only at a terminal event. */
  const sessionGet = sessionGetter(ctx)
  /** Host compaction API (`ctx.session.compact`); a missing API leaves the note path only. */
  const compactSession = sessionCompactor(ctx)
  /** `block`/`handoff` are opt-in: nothing extra is wired for the default `note`. */
  const hardStopConfigured = config.session.enabled && config.session.hardStopMode !== "note"
  /**
   * Handoff-backed compaction is the default: the compaction hook writes a
   * fresh checkpoint into `result.summary` instead of letting the host run a
   * lossy model summary. `native` keeps the v0.11.1 behaviour.
   */
  const handoffTransferConfigured = config.session.enabled && config.session.compactionTransfer === "handoff"
  /**
   * Session output budget (C1): counted even without a private root because it
   * never rewrites a result; `stop` shares the `execute.before` policy with the
   * hard stop. A hand-built config is sanitized here so a non-numeric value
   * cannot arm a comparison accidentally.
   */
  const configuredSessionChars = config.toolOutput.maxCharsPerSession
  const maxCharsPerSession =
    typeof configuredSessionChars === "number" && Number.isFinite(configuredSessionChars) && configuredSessionChars >= 0
      ? configuredSessionChars
      : 0
  const configuredAdvisoryChars = config.toolOutput.advisoryChars
  const advisoryChars =
    typeof configuredAdvisoryChars === "number" &&
    Number.isFinite(configuredAdvisoryChars) &&
    configuredAdvisoryChars >= 0
      ? configuredAdvisoryChars
      : 0
  const sessionOutputMode = config.toolOutput.sessionMode === "stop" ? "stop" : "note"
  const sessionOutputConfigured = toolHooksAvailable && config.toolOutput.enabled && maxCharsPerSession > 0
  const sessionOutputStopConfigured = sessionOutputConfigured && sessionOutputMode === "stop"
  /** Protected-tool advisory is independent of capping and of the session budget. */
  const advisoryConfigured = toolHooksAvailable && config.toolOutput.enabled && advisoryChars > 0
  /** A before-hook is needed by the hard stop and by a session-output `stop`. */
  const blockingConfigured = hardStopConfigured || sessionOutputStopConfigured
  /** Normalized MCP server prefixes for hard-stop classification (best-effort). */
  const mcpServers = blockingConfigured ? await mcpServerPrefixes(ctx, warn) : []
  /** Runtime cost policy: warnings only, the request model is never rewritten. */
  const costPolicy = runtime.costPolicy
  const costPolicyAllowed = new Set((costPolicy?.maxVariantAgents ?? []).map((id) => id.trim().toLowerCase()))
  /** Bounded so a hung store pauses each terminal by at most the bound (runtime seam for tests). */
  const configuredGetTimeout = runtime.sessionGetTimeoutMs
  const sessionGetTimeoutMs =
    typeof configuredGetTimeout === "number" && Number.isFinite(configuredGetTimeout) && configuredGetTimeout > 0
      ? configuredGetTimeout
      : DEFAULT_SESSION_GET_TIMEOUT_MS
  /** Setup location: fail-open fallback when the session directory cannot be read. */
  const setupLocation = String((ctx as { location?: { directory?: unknown } }).location?.directory ?? "")
  /** One warning per instance for a missing/failing `session.get` location lookup. */
  let locationLookupWarned = false
  const warnLocationLookupOnce = (message: string): void => {
    if (locationLookupWarned) return
    locationLookupWarned = true
    warn(message)
  }
  /**
   * Current session directory for hard-stop artifact checks and for the
   * handoff-transfer lookup. A moved session would otherwise read a handoff in
   * the wrong location. The lookup is bounded and falls back to the setup
   * location with one warning — the write guard's fail-open contract. `known:
   * false` marks a fallback: hard stop then accepts an absolute artifact path by
   * shape (counted in `hardStopUnknown`), while the handoff transfer refuses to
   * guess and keeps the native host compaction.
   */
  const sessionLocationFor = async (sessionID: string): Promise<{ directory: string; known: boolean }> => {
    if (sessionGet === undefined) {
      warnLocationLookupOnce("session guard: ctx.session.get is unavailable, the session location is unknown")
      return { directory: setupLocation, known: false }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const lookup = sessionGet({ sessionID })
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`timed out after ${sessionGetTimeoutMs} ms`))
        }, sessionGetTimeoutMs) as unknown as ReturnType<typeof setTimeout>
        ;(timer as { unref?: () => void }).unref?.()
      })
      const info = (await Promise.race([lookup, timeout])) as
        | { readonly location?: { readonly directory?: unknown } }
        | undefined
      const directory = info?.location?.directory
      if (typeof directory === "string" && directory !== "") return { directory, known: true }
      warnLocationLookupOnce("session guard: the session reports no location directory, the location is unknown")
      return { directory: setupLocation, known: false }
    } catch (error) {
      // Fail-open: a moved/unreadable session must not block the handoff.
      warnLocationLookupOnce(`session guard: cannot read the session directory: ${errorMessage(error)}`)
      return { directory: setupLocation, known: false }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
  const flags: SessionGuardFlags = {
    compactionSource: "hook",
    eventLive: false,
    streamFailures: 0,
    unkeyedCalls: 0,
    hardStopEnforced: false,
    sessionOutputStopEnforced: false,
  }
  const env: SessionGuardEnv = {
    config,
    locale,
    warn,
    store,
    flags,
    ...(journal === undefined ? {} : { journal }),
    runtime,
    ...(costPolicy === undefined ? {} : { costPolicy }),
    costPolicyAllowed,
    auditAgents,
    ...(sessionGet === undefined ? {} : { sessionGet }),
    sessionGetTimeoutMs,
    ...(compactSession === undefined ? {} : { compactSession }),
    setupLocation,
    sessionLocationFor,
    warnLocationLookupOnce,
    mcpServers,
    hardStopConfigured,
    handoffTransferConfigured,
    sessionOutputConfigured,
    advisoryConfigured,
    blockingConfigured,
    maxCharsPerSession,
    advisoryChars,
    sessionOutputMode,
    outputGuardEnabled,
    outputRoot,
  }

  const registrations: { dispose: () => Promise<void> | void }[] = []
  const compactionSubscription = new AbortController()
  let available = true
  let hooksRegistered = false
  /** The event consumer task; `cleanup` waits for it (bounded) before returning. */
  let streamTask: Promise<void> | undefined

  try {
    streamTask = startCompactionEvents(ctx, env, compactionSubscription.signal)

    registrations.push(await ctx.session.hook("context", createContextHook(env)))

    // `session.compaction` is registered on every host: the hook sees every attempt,
    // so the counters keep moving even when the event stream is absent or dies. The
    // hook only records a tentative attempt — `compactions` grows on
    // `session.compaction.ended` (event hosts), and only that count raises the limit.
    registrations.push(await ctx.session.hook("compaction", createCompactionHook(env)))

    // Hard-stop and session-output enforcement are opt-in (`block`/`handoff`,
    // `sessionMode: "stop"`). One hook decides per call: a threshold can only be
    // known at request time. A host without `tool.execute.before` (or a failing
    // registration) falls back to the note path with one warning — never a silent
    // downgrade. Kit tools, `question` and artifact writes stay allowed so a
    // slice can still be closed.
    if (blockingConfigured) {
      if (!toolHooksAvailable) {
        warn(
          `hardStopMode "${config.session.hardStopMode}": this host exposes no tool execute.before hook; ` +
            "the mode falls back to note (no tool is blocked)",
        )
      } else {
        try {
          registrations.push(await ctx.tool.hook("execute.before", createExecuteBeforeHook(env)))
          if (hardStopConfigured) flags.hardStopEnforced = true
          if (sessionOutputStopConfigured) flags.sessionOutputStopEnforced = true
        } catch (error) {
          const modeLabel = [
            hardStopConfigured ? `hardStopMode "${config.session.hardStopMode}"` : "",
            sessionOutputStopConfigured ? 'toolOutputGuard.sessionMode "stop"' : "",
          ]
            .filter((label) => label !== "")
            .join(" and ")
          warn(
            `${modeLabel}: cannot register tool execute.before ` +
              `(${errorMessage(error)}); the mode falls back to note (no tool is blocked)`,
          )
        }
      }
    }

    if (toolHooksAvailable) {
      registrations.push(await ctx.tool.hook("execute.after", createExecuteAfterHook(env)))
    }
  } catch (error) {
    available = false
    hooksRegistered = false
    compactionSubscription.abort()
    warn(`session guard disabled: hook registration failed (${errorMessage(error)})`)
    for (const registration of registrations.reverse()) {
      try {
        await registration.dispose()
      } catch {
        // best effort: a failed disposal must not mask the original failure
      }
    }
    registrations.length = 0
  }
  if (available) hooksRegistered = true

  let disposed = false
  const cleanup: Plugin.Cleanup = async () => {
    if (disposed) return
    disposed = true
    // Terminal state first: a host that ignores the abort signal must not leave
    // the guard reporting a live subscription after unload.
    flags.eventLive = false
    flags.compactionSource = "hook"
    compactionSubscription.abort()
    // Wait for a terminal handler already in flight (bounded): a late snapshot
    // must not land after unload returned, and a host ignoring abort must not
    // hang the unload.
    await boundedDrain(streamTask, STREAM_DRAIN_TIMEOUT_MS)
    for (const registration of registrations.reverse()) {
      try {
        await registration.dispose()
      } catch {
        // A failing disposal must not prevent the other hooks from being removed.
      }
    }
    // Flush counters after the hooks are gone; bounded, so a dead storage cannot
    // hold unload open.
    await store.flush()
    store.clear()
    if (outputRoot !== undefined) {
      try {
        await rm(outputRoot, { recursive: true, force: true })
      } catch (error) {
        // best effort: a leftover temp root must not break plugin unload, but it
        // is reported so the next setup sweep can remove it.
        warn(`tool output temp root cleanup failed for ${outputRoot}: ${errorMessage(error)}`)
      } finally {
        // The instance is dead either way: a root left behind now follows the
        // age rule on the next sweep instead of staying "active" forever.
        unregisterActiveOutputRoots(outputRootRegistryKeys)
        outputRootRegistryKeys = []
      }
    }
  }

  const guard = (): SessionBudgetGuard => ({
    available,
    hooksRegistered,
    sessionEnabled: config.session.enabled,
    toolOutputEnabled: outputGuardEnabled,
    toolOutputTools: config.toolOutput.tools,
    toolOutputMaxCharsPerSession: maxCharsPerSession,
    toolOutputSessionMode: sessionOutputMode,
    toolOutputAdvisoryChars: advisoryChars,
    sessionOutputStopEnforced: flags.sessionOutputStopEnforced,
    compactionSource: flags.compactionSource,
    eventLive: flags.eventLive,
    streamFailures: flags.streamFailures,
    unkeyedCalls: flags.unkeyedCalls,
  })

  return {
    available,
    config,
    cleanup,
    guard,
    ensureLoaded: store.ensureLoaded,
    flush: store.flush,
    slice: store.sliceView,
    hardStop: () => ({ mode: config.session.hardStopMode, enforced: flags.hardStopEnforced }),
    autoCompact: () => ({ enabled: config.session.autoCompact, available: compactSession !== undefined }),
    persistence: () => ({ available: store.persistenceAvailable() }),
    ...(costPolicy === undefined ? {} : { costPolicy }),
    tracked: (sessionID) => store.states.has(sessionID),
    memory: store.memory,
    stats: (sessionID: string): SessionBudgetCounters => {
      const state = store.states.get(sessionID)
      if (state === undefined) {
        return emptyCounters(sessionID, flags.compactionSource)
      }
      return {
        sessionID: state.sessionID,
        requests: state.requests,
        promptTokensLast: state.promptTokensLast,
        promptTokensMax: state.promptTokensMax,
        promptTokensMedian: median(state.samples),
        band: state.band,
        budgetStop: state.budgetStop,
        compactions: state.compactions,
        handoffCompactions: state.handoffCompactions,
        compactionAttempts: state.compactionAttempts,
        compactionFailures: state.compactionFailures,
        compactionSource: flags.compactionSource,
        reminders: state.reminders,
        toolCalls: state.toolCalls,
        outputsCapped: state.outputsCapped,
        outputCharsSaved: state.outputCharsSaved,
        outputCharsSavedEstimate: state.outputCharsSaved,
        toolOutputChars: state.toolOutputChars,
        toolOutputCharsByTool: { ...state.toolOutputCharsByTool },
        toolInputCharsByTool: { ...state.toolInputCharsByTool },
        toolOutputAdvisories: state.toolOutputAdvisories,
        toolOutputAdvisoryByTool: { ...state.toolOutputAdvisoryByTool },
        stubReads: state.stubReads,
        stubReadByTool: { ...state.stubReadByTool },
        sessionOutputStop: state.sessionOutputStop,
        sessionOutputBlocked: state.sessionOutputBlocked,
        sessionOutputNoteWarned: state.sessionOutputNoteWarned,
        blockedTools: state.blockedTools,
        hardStopUnknown: state.hardStopUnknown,
        compactionRequests: state.compactionRequests,
        estimatePartial: state.estimatePartial,
        persisted: state.persisted,
        instanceCount: state.instances.size,
        partial: !store.persistenceAvailable() || state.partial,
        evicted: state.evicted,
        evictedMessages: state.usage.evictedMessages,
        messagesTracked: state.usage.messages.size,
        costPolicyWarnings: state.costPolicyWarnings,
        errors: state.errors,
        toolCallsByTool: { ...state.toolCallsByTool },
        toolOutputsCappedByTool: { ...state.toolOutputsCappedByTool },
        usage: usageView(state.usage),
      }
    },
  }
}
