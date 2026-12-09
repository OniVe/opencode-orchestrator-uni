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
 *   append one short reminder to the request's system parts. The reminder text is
 *   constant within a band, so prefix caching is not broken on every turn. At
 *   the first soft-band crossing it may request one host compaction
 *   (`ctx.session.compact`) — the plugin itself makes no LLM call;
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
 * - `tool.execute.after` — cap the model-facing content of configured tools
 *   (exact names and trailing-`*` prefixes such as `browse_*`/`mcp.*`; defaults
 *   `shell`/`bash`/`webfetch`/`grep`/`websearch`). The full output is written to
 *   a temp file; the model gets a head plus the path. Only tools that produce
 *   read-only text are capped — `read`, `execute` (Code Mode), edit tools and the
 *   kit's own tools keep their contract: over `advisoryChars` they only get one
 *   advisory note per tool/session, never a cap. The same hook counts every
 *   completed output against an opt-in session budget (`maxCharsPerSession`,
 *   `sessionMode: "note" | "stop"`), tracks per-tool output/input characters and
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
import { lstat, mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Plugin } from "@opencode/plugin"
import type { Locale } from "../index"
import type { EventJournal } from "./event-journal"
import { encodeStorageKeySegment } from "./storage-keys"
import { withStorageLock } from "./storage-lock"
import { ARTIFACT_FILE, decideEdit, SOURCE_ROOTS } from "./write-guard"

/**
 * How a reached hard slice budget is handled: `note` keeps the v0.9 behaviour
 * (one system note, tools stay usable); `block` also refuses expensive tool
 * calls until the slice is closed; `handoff` is `block` with a stronger note.
 * `block`/`handoff` are opt-in and degrade to `note` when the host has no
 * `tool.execute.before` hook.
 */
export type HardStopMode = "note" | "block" | "handoff"

/**
 * What `sessionGuard.hardPromptTokens` measures: `slice` (default) sums the
 * estimated prompt tokens of the root session and every descendant known to the
 * session index; `session` keeps the per-session estimate of earlier versions.
 * Without a wired session tree the guard falls back to per-session accounting.
 */
export type SessionGuardScope = "session" | "slice"

/**
 * How a reached session output budget is handled: `note` queues one system note
 * and keeps every tool usable; `stop` additionally refuses expensive tools
 * through the same `tool.execute.before` policy as the hard stop (`orch_uni.*`,
 * `question` and artifact writes stay available). `stop` is opt-in.
 */
export type SessionOutputMode = "note" | "stop"

/** Session guard defaults: 150k soft prompt tokens, a 200k hard stop, at most one compaction. */
export const DEFAULT_SESSION_GUARD = {
  enabled: true,
  promptTokensSoft: 150_000,
  hardPromptTokens: 200_000,
  maxCompactions: 1,
  hardStopMode: "note",
  /** `slice` (default) sums root + indexed descendants; `session` keeps per-session accounting. */
  scope: "slice",
  /** Request one host compaction when the soft band is first crossed; opt-in (no API → note only). */
  autoCompact: false,
} as const

/**
 * Tool-output guard defaults: cap read-only text tools at 20k chars (4k head
 * kept), count every completed tool result against a session budget that is off
 * by default (`maxCharsPerSession: 0`), and warn once per protected tool whose
 * output exceeds 50k chars. `grep`/`websearch` are capped by default; `read`,
 * `execute` and `subagent` stay protected and only receive the advisory.
 */
export const DEFAULT_TOOL_OUTPUT_GUARD = {
  enabled: true,
  maxChars: 20_000,
  headChars: 4_000,
  maxCharsPerSession: 0,
  sessionMode: "note",
  advisoryChars: 50_000,
  tools: ["shell", "bash", "webfetch", "grep", "websearch"],
  /**
   * Sweep roots older than this on setup; `0` disables the sweep. A root
   * registered by a live instance of this process and a root naming another
   * live PID are never removed, whatever their age.
   */
  tempRootMaxAgeHours: 24,
} as const

/** Soft auditor budget defaults: one warning at 150 tool calls for the audit pair. */
export const DEFAULT_AUDIT_BUDGET = {
  enabled: true,
  softToolCalls: 150,
  agents: ["empiric", "invariant"],
  includeHostAgents: false,
} as const

/**
 * Host agents the audit budget can opt into with `includeHostAgents`; they are
 * deliberately not in the default list — they are not mechanical auditors.
 */
export const AUDIT_HOST_AGENTS = ["general", "explore", "fix-runner"] as const

/**
 * Cost telemetry defaults: a cold miss is a prompt with at least 130k fresh
 * tokens (`input + cache.write`), at most 20k cache-read tokens and at least
 * 150k prompt tokens (read + write included). The 130k floor is the effective
 * minimum: with a 150k prompt and at most 20k cache read, fresh tokens cannot
 * be lower. Reaching 3 cold misses or $0.05 of cold-miss spend queues one note.
 */
export const DEFAULT_COST_GUARD = {
  enabled: true,
  coldMissInputTokens: 130_000,
  coldMissCacheTokens: 20_000,
  coldMissPromptTokens: 150_000,
  maxColdMisses: 3,
  maxColdCostUsd: 0.05,
} as const

export interface SessionGuardConfig {
  readonly enabled: boolean
  readonly promptTokensSoft: number
  /** Hard slice budget in estimated prompt tokens; `0` disables the stop. */
  readonly hardPromptTokens: number
  readonly maxCompactions: number
  /** `note` (default), `block` or `handoff`; see `readSessionBudgetOptions`. */
  readonly hardStopMode: HardStopMode
  /** `slice` (default) or `session`; see `SessionGuardScope`. */
  readonly scope: SessionGuardScope
  /** Request one host compaction when the soft band is first crossed. */
  readonly autoCompact: boolean
}

export interface ToolOutputGuardConfig {
  readonly enabled: boolean
  readonly maxChars: number
  readonly headChars: number
  /**
   * Cumulative completed-output characters after which the session budget fires;
   * `0` (default) keeps the budget off. Recommended 2–4 million.
   */
  readonly maxCharsPerSession: number
  /** `note` (default) or `stop` (refuse expensive tools once the budget is reached). */
  readonly sessionMode: SessionOutputMode
  /** Advisory threshold for protected tools (`read`/`execute`/`subagent`); `0` disables it. */
  readonly advisoryChars: number
  /** Exact normalized names and trailing-`*` prefixes (`browse_*`, `mcp.*`). */
  readonly tools: readonly string[]
  /** Setup sweep age for `opencode-tool-output-*` roots; `0` disables the sweep. */
  readonly tempRootMaxAgeHours: number
}

export interface AuditBudgetConfig {
  readonly enabled: boolean
  readonly softToolCalls: number
  readonly agents: readonly string[]
  /** Append `general`/`explore`/`fix-runner` to the effective list (opt-in). */
  readonly includeHostAgents: boolean
}

export interface CostGuardConfig {
  readonly enabled: boolean
  readonly coldMissInputTokens: number
  readonly coldMissCacheTokens: number
  readonly coldMissPromptTokens: number
  /** Cold-miss count that queues the note; `0` disables this trigger. */
  readonly maxColdMisses: number
  /** Cold-miss spend in USD that queues the note; `0` disables this trigger. */
  readonly maxColdCostUsd: number
}

export interface SessionBudgetConfig {
  readonly session: SessionGuardConfig
  readonly toolOutput: ToolOutputGuardConfig
  readonly auditBudget: AuditBudgetConfig
  readonly costGuard: CostGuardConfig
}

/** Accumulated token usage of one session; `total` is the sum of the five components. */
export interface SessionUsageTokens {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly total: number
}

/** Cold-cache misses observed in one session (diagnostic, never a verdict). */
export interface SessionColdMisses {
  readonly count: number
  readonly inputTokens: number
  readonly costUsd: number
}

/** Where the usage aggregate came from: per-step events, a session-level cumulative snapshot, or nothing. */
export type SessionUsageSource = "none" | "steps" | "session"

/** Per-session usage telemetry collected from assistant step/message events. */
export interface SessionUsage {
  /**
   * `steps` — per-message `message.updated` / `session.step.*` usage;
   * `session` — a cumulative `session.usage.updated` snapshot or a `session.get`
   * fallback (no per-message breakdown, so cold-miss detection is unavailable);
   * `none` — no usage was ever observed.
   */
  readonly source: SessionUsageSource
  /** `true` only when the source exists **and** at least one numeric usage field was seen. */
  readonly available: boolean
  /**
   * `true` while the aggregate may lack cost or token totals: a step/message
   * snapshot arrived without one of them and no complete session-level snapshot
   * filled the gap yet. Absence of `cache.read` is tracked separately (cold rule).
   */
  readonly partial: boolean
  readonly costUsd: number
  readonly tokens: SessionUsageTokens
  /** `cacheRead / (input + cacheRead)`, `0` without prompt tokens. */
  readonly cacheHitRate: number
  /** `costUsd` per 1M total tokens, `0` without tokens. */
  readonly effectiveUsdPerM: number
  readonly coldMisses: SessionColdMisses
}

/** Where compaction counts come from: the event stream, or the legacy hook fallback. */
export type CompactionSource = "event" | "hook"

/** Counters of one session, as exposed by `tools.orch_uni.session_stats`. */
export interface SessionBudgetCounters {
  readonly sessionID: string
  readonly requests: number
  readonly promptTokensLast: number
  readonly promptTokensMax: number
  readonly promptTokensMedian: number
  readonly band: number
  /** The hard slice budget (`sessionGuard.hardPromptTokens`) was reached; the note is one-shot. */
  readonly budgetStop: boolean
  /** Confirmed compactions only: `session.compaction.ended` events on an event host. */
  readonly compactions: number
  /** Compaction attempts observed through the always-registered hook. */
  readonly compactionAttempts: number
  readonly compactionFailures: number
  readonly compactionSource: CompactionSource
  readonly reminders: number
  readonly toolCalls: number
  readonly outputsCapped: number
  /** Characters kept out of context by capping (upper estimate; the stub is subtracted). */
  readonly outputCharsSaved: number
  /** Same value under the metric name used by new reports (kept for compatibility). */
  readonly outputCharsSavedEstimate: number
  /** Characters of every completed tool result in the session (capped or not). */
  readonly toolOutputChars: number
  /** Completed output characters by normalized tool name; every called tool has an entry. */
  readonly toolOutputCharsByTool: Readonly<Record<string, number>>
  /** Input-argument characters by normalized tool name (0 when the payload carries no input). */
  readonly toolInputCharsByTool: Readonly<Record<string, number>>
  /** Advisory notes queued for protected tools (`read`/`execute`/`subagent`). */
  readonly toolOutputAdvisories: number
  /** Advisory notes by protected tool name (one per tool per session). */
  readonly toolOutputAdvisoryByTool: Readonly<Record<string, number>>
  /** Reads that opened a capped output path (detected through the tool input path). */
  readonly stubReads: number
  /** Stub read-backs by the tool whose output was capped. */
  readonly stubReadByTool: Readonly<Record<string, number>>
  /** The session output budget was reached under `sessionMode: "stop"` (sticky). */
  readonly sessionOutputStop: boolean
  /** Calls refused because of the session output stop. */
  readonly sessionOutputBlocked: number
  /** Hard-stop policy refusals (`hardStopMode: "block"|"handoff"`). */
  readonly blockedTools: number
  /** `block`/`handoff` calls allowed fail-open because a write path could not be determined. */
  readonly hardStopUnknown: number
  /** Host compactions requested by the soft-threshold policy (not confirmed compactions). */
  readonly compactionRequests: number
  /** `true` when `input.tools` had an unknown shape and was left out of the estimate. */
  readonly estimatePartial: boolean
  /**
   * Counters that include a stored record from an earlier plugin instance
   * (`session-state` document). `instanceCount` is the number of distinct
   * instances that contributed; `partial` means persistence was unavailable or
   * a read/write failed, so a cross-instance view cannot be guaranteed.
   */
  readonly persisted: boolean
  readonly instanceCount: number
  readonly partial: boolean
  /**
   * This session's in-memory state was evicted from the bounded map and later
   * re-created: counters that are not persisted (requests, band, tool calls)
   * start from zero, so the report is partial.
   */
  readonly evicted: boolean
  /** Assistant message snapshots dropped from the bounded per-session dedup window. */
  readonly evictedMessages: number
  /** Assistant message snapshots currently tracked (bounded by `limits.memory`). */
  readonly messagesTracked: number
  /** Runtime cost-policy warnings emitted for host/kit agents (`#max` outside the allowlist). */
  readonly costPolicyWarnings: number
  /** Hook errors plus bounded terminal `session.get` timeouts/failures; a dead event stream is in `guard.streamFailures`. */
  readonly errors: number
  /** All tool calls by normalized tool name (namespace stripped, lower-case). */
  readonly toolCallsByTool: Readonly<Record<string, number>>
  /** Capped outputs by normalized tool name; every called tool has an entry (possibly 0). */
  readonly toolOutputsCappedByTool: Readonly<Record<string, number>>
  /** Cost/cache telemetry from assistant `message.updated` events (zeros until one arrives). */
  readonly usage: SessionUsage
}

/** Last cumulative usage snapshot of one assistant message, deduplicated by its id. */
interface MutableMessageUsage {
  costUsd: number
  input: number
  output: number
  reasoning: number
  /** `undefined` until an event carried a finite `cache.read`: absence is not 0 for cold detection. */
  cacheRead: number | undefined
  cacheWrite: number
  /** The message currently satisfies the cold-miss rule. */
  cold: boolean
}

/** One parsed cumulative usage snapshot; a field stays `undefined` when it was absent or invalid. */
interface ParsedUsage {
  readonly costUsd?: number
  readonly input?: number
  readonly output?: number
  readonly reasoning?: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
}

interface MutableUsage {
  costUsd: number
  input: number
  output: number
  reasoning: number
  cacheRead: number
  cacheWrite: number
  coldMissCount: number
  coldMissInputTokens: number
  coldMissCostUsd: number
  source: SessionUsageSource
  /** At least one numeric usage field was observed; an id alone is not usage. */
  hasNumbers: boolean
  /** A cost field was observed in some per-message snapshot. */
  hasCost: boolean
  /** A token component (input/output/reasoning) was observed in some per-message snapshot. */
  hasTokens: boolean
  /** Some per-message snapshot lacked cost or token components. */
  sawIncomplete: boolean
  /** A late per-step event arrived after `source` became `session`: refresh at the next terminal. */
  sessionDirty: boolean
  /** Last cumulative session-level snapshot (`session.usage.updated`), applied only at terminal. */
  sessionSnapshot?: ParsedUsage
  /** Message id → its last cumulative snapshot (repeated events add only the growth). */
  messages: Map<string, MutableMessageUsage>
  /** Message ids whose snapshot was evicted from the bounded window (late events are ignored). */
  retiredMessages: Set<string>
  /** Number of message snapshots dropped by the bound. */
  evictedMessages: number
}

interface MutableCounters {
  sessionID: string
  requests: number
  promptTokensLast: number
  promptTokensMax: number
  samples: number[]
  band: number
  /** The hard prompt budget was reached; stays true even if the note is not delivered. */
  budgetStop: boolean
  /** The hard-stop note already fired for this session (once per session). */
  hardStopWarned: boolean
  /** The hard-stop note is waiting for the next context request. */
  pendingHardStop: boolean
  compactions: number
  compactionAttempts: number
  compactionFailures: number
  /** Confirmed compactions whose lossy note was not delivered yet. */
  pendingConfirmed: number
  /** An attempt is in flight: a terminal event has not arrived yet. */
  tentative: boolean
  reminders: number
  toolCalls: number
  /** The auditor budget warning already fired for this session (once per session). */
  auditBudgetWarned: boolean
  /** The auditor budget warning is waiting for the next context request. */
  pendingAuditBudget: boolean
  outputsCapped: number
  outputCharsSaved: number
  /** Every completed tool result, capped or not. */
  toolOutputChars: number
  toolOutputCharsByTool: Record<string, number>
  toolInputCharsByTool: Record<string, number>
  /** Advisory notes queued for protected tools (unique per tool/session). */
  toolOutputAdvisories: number
  toolOutputAdvisoryByTool: Record<string, number>
  stubReads: number
  stubReadByTool: Record<string, number>
  /** Capped output path (normalized) → producing tool; bounded insertion order. */
  cappedOutputPaths: Map<string, string>
  sessionOutputStop: boolean
  sessionOutputBlocked: number
  /** The one-shot session-output note already fired. */
  sessionOutputNoteWarned: boolean
  pendingSessionOutputNote: boolean
  /** Protected tool names whose advisory note is waiting for the next context request. */
  pendingAdvisoryTools: Set<string>
  /** The one-shot stub read-back note already fired. */
  stubReadNoteWarned: boolean
  pendingStubReadNote: boolean
  blockedTools: number
  hardStopUnknown: number
  compactionRequests: number
  /** A soft-threshold compaction request was already made for this session. */
  autoCompactionRequested: boolean
  /** `input.tools` arrived in an unknown shape and was left out of the estimate. */
  estimatePartial: boolean
  /** A stored counter document was merged into this state. */
  persisted: boolean
  /** Persistence read/write failed for this session (or the storage API is absent). */
  partial: boolean
  /**
   * A legacy document without the output subset was merged: the session-output
   * counters before this instance are unknown, and every later document keeps
   * `outputPersisted: false` so the gap stays visible across reloads.
   */
  outputPartial: boolean
  /** One stored-counter write per session is queued at a time. */
  persistQueued: boolean
  /** Distinct plugin instances that contributed to this session's counters. */
  instances: Set<string>
  /** Runtime cost-policy warnings already emitted, by agent id. */
  costPolicyWarnedAgents: Set<string>
  /** Runtime cost-policy warnings emitted (warning-only; no model is changed). */
  costPolicyWarnings: number
  errors: number
  toolCallsByTool: Record<string, number>
  toolOutputsCappedByTool: Record<string, number>
  /** Cost/cache telemetry and the per-message deduplication window. */
  usage: MutableUsage
  /** The cold-miss note already fired for this session (once per session). */
  costNoteWarned: boolean
  /** The cold-miss note is waiting for the next context request. */
  pendingCostNote: boolean
  /** Deduplication window for compaction events (`event.id` / durable position). */
  seenCompactionEvents: Set<string>
  /** Last time any hook/event touched this state (LRU order for the map bound). */
  lastUsed: number
  /** This state was evicted and re-created: counters before the eviction are gone. */
  evicted: boolean
}

/** The guard's live wiring state, as exposed by `tools.orch_uni.session_stats`. */
export interface SessionBudgetGuard {
  /** `false` when this host has no hook API or the registration failed. */
  readonly available: boolean
  readonly hooksRegistered: boolean
  readonly sessionEnabled: boolean
  /**
   * `true` only when capping can actually fire: the private root exists **and**
   * the effective tool list is not empty.
   */
  readonly toolOutputEnabled: boolean
  /** The effective (normalized, protected names removed) list of capped tools/prefixes. */
  readonly toolOutputTools: readonly string[]
  /** Session output budget in characters (`0` = off). */
  readonly toolOutputMaxCharsPerSession: number
  /** Effective session output mode (`note` or `stop`). */
  readonly toolOutputSessionMode: SessionOutputMode
  /** Advisory threshold for protected tools (`0` = off). */
  readonly toolOutputAdvisoryChars: number
  /** `true` only when the `tool.execute.before` hook can refuse calls under the session output stop. */
  readonly sessionOutputStopEnforced: boolean
  readonly compactionSource: CompactionSource
  /** `true` while the compaction event stream is subscribed and consuming. */
  readonly eventLive: boolean
  /** Number of event-stream failures (0 or 1); kept out of the per-session `errors`. */
  readonly streamFailures: number
  /** Hook calls without a usable `sessionID`; they are dropped, not bucketed under `""`. */
  readonly unkeyedCalls: number
}

/** Read-only cost-policy view used by the session guard at request time. */
export interface CostPolicyView {
  readonly enabled: boolean
  readonly maxVariantAgents: readonly string[]
}

/** Effective hard-stop wiring, as reported by `session_stats.limits`. */
export interface HardStopView {
  readonly mode: HardStopMode
  /** `true` only when the `tool.execute.before` hook is registered and can refuse a call. */
  readonly enforced: boolean
}

/** Bound on the sessions one slice aggregation reads (root included). */
export const MAX_SLICE_MEMBERS = 64

/**
 * Structural view of the child-session tree. The plugin passes its
 * `SessionIndex`; the interface lives here (not in `lib/tools`) so the budget
 * never imports the tools module and the two stay acyclic.
 */
export interface SessionTreeLookup {
  /** Root of the known parent chain; an unknown parent returns the current id. */
  rootOf(sessionID: string): string
  /** Known descendants of `root` without the root itself, duplicate-free. */
  descendantsOf(root: string): string[]
}

/** Root+descendants budget view of one session, exposed by `session_stats.slice`. */
export interface SessionSlice {
  readonly root: string
  /** Root plus known descendants, at most `MAX_SLICE_MEMBERS` ids. */
  readonly sessionIDs: readonly string[]
  /** `true` when the slice was cut at the cap; the totals cover the first members only. */
  readonly partial: boolean
  /** Sum of `promptTokensLast` over the loaded members (the value the hard stop compares). */
  readonly promptTokensLast: number
  /** Sum of `promptTokensMax` over the loaded members. */
  readonly promptTokensMax: number
  /** A loaded member's sticky stop, or the slice total at/above the hard threshold. */
  readonly budgetStop: boolean
  readonly scope: SessionGuardScope
}

/** Read-only view handed to the tools; keeps the hook state private. */
export interface SessionBudgetReport {
  readonly available: boolean
  readonly config: SessionBudgetConfig
  readonly stats: (sessionID: string) => SessionBudgetCounters
  /** Loads and merges the stored counters of one session (fail-open). */
  readonly ensureLoaded?: (sessionID: string) => Promise<void>
  /** Awaits queued counter writes; used by tests and `session_stats`. */
  readonly flush?: () => Promise<void>
  readonly hardStop?: () => HardStopView
  readonly autoCompact?: () => { readonly enabled: boolean; readonly available: boolean }
  readonly persistence?: () => { readonly available: boolean }
  /** Root+descendants budget view; `undefined` without a tree or under `scope: "session"`. */
  readonly slice?: (sessionID: string) => Promise<SessionSlice | undefined>
  /** Runtime cost policy (warnings only; never changes a model). */
  readonly costPolicy?: CostPolicyView
  /** `true` once any event or hook observed this session; `session.deleted` forgets it. */
  readonly tracked: (sessionID: string) => boolean
  readonly guard: () => SessionBudgetGuard
  /** Bounded-map accounting; newer instances always provide it. */
  readonly memory?: () => SessionBudgetMemory
}

export interface SessionBudget extends SessionBudgetReport {
  readonly cleanup: Plugin.Cleanup
}

/**
 * Test seam for the private output root: a failing factory simulates an unusable
 * temp directory (`mkdtemp` throws), and a factory returning a known path lets a
 * test inspect modes and cleanup. Production always uses the default.
 */
export interface SessionBudgetRuntime {
  readonly createOutputRoot?: () => Promise<string>
  /**
   * Test seam between `mkdir` of the session directory and the link/realpath
   * check: the containment test swaps the directory for a junction to prove
   * that a link planted there is refused. Production never sets it.
   */
  readonly afterSessionDirectoryCreated?: (directory: string) => Promise<void> | void
  /** Persisted protocol journal, written after a real reminder/compaction fact. */
  readonly journal?: EventJournal
  /**
   * Test seam for the terminal `session.get` fallback: the bound in ms.
   * Production keeps `DEFAULT_SESSION_GET_TIMEOUT_MS`; a test shortens it to
   * witness the fail-open path without waiting.
   */
  readonly sessionGetTimeoutMs?: number
  /**
   * Effective `options.costPolicy` (warnings only). The plugin entry passes it
   * so the guard can warn about host agents (`general`, `explore`) whose final
   * request model uses variant `#max`; the model is never changed.
   */
  readonly costPolicy?: CostPolicyView
  /**
   * Child-session tree for slice accounting. The plugin entry passes its one
   * `SessionIndex`; tests may pass a structural stub. Without it `scope:
   * "slice"` falls back to the historical per-session budget.
   */
  readonly tree?: SessionTreeLookup
  /**
   * Test seam for the in-memory map bounds. Production keeps
   * `DEFAULT_MEMORY_BOUNDS`; a small cap lets a test witness eviction and the
   * partial/evicted flags without creating thousands of sessions.
   */
  readonly bounds?: Partial<SessionBudgetMemoryBounds>
}

const DEFAULT_RUNTIME: SessionBudgetRuntime = {}

/**
 * Bounds of the guard's in-memory maps. Generous by default: a long-lived
 * server must not grow without bound, but 2000 sessions / 10 000 message
 * snapshots per session / 10 000 delete tombstones are far above a normal run.
 * A smaller value is a test seam (`runtime.bounds`); production uses these.
 */
export interface SessionBudgetMemoryBounds {
  readonly maxSessions: number
  readonly maxMessagesPerSession: number
  readonly maxDeletedSessions: number
  /** Sessions whose stored counters are considered loaded/looked up (bounded ids only). */
  readonly maxLoadedSessions: number
  /** Cached `sessionID → output directory` entries (a capped session needs one). */
  readonly maxSessionDirectories: number
}

export const DEFAULT_MEMORY_BOUNDS: SessionBudgetMemoryBounds = {
  maxSessions: 2000,
  maxMessagesPerSession: 10_000,
  maxDeletedSessions: 10_000,
  maxLoadedSessions: 20_000,
  maxSessionDirectories: 2_000,
}

/** Read-only memory accounting for `session_stats.limits.memory`. */
export interface SessionBudgetMemory {
  readonly maxSessions: number
  readonly trackedSessions: number
  /** Sessions dropped from the map since setup (their next event starts a partial state). */
  readonly evictedSessions: number
  readonly maxMessagesPerSession: number
  readonly maxDeletedSessions: number
  /** Tombstones currently held against late events for deleted sessions. */
  readonly deletedSessions: number
  /** Ids remembered as loaded/looked up (bounded LRU, never a second storage read while present). */
  readonly loadedSessions: number
  readonly maxLoadedSessions: number
  /** Cached per-session output directories. */
  readonly sessionDirectories: number
  readonly maxSessionDirectories: number
}

/** A hung terminal `session.get` pauses the event stream for at most this bound (500 ms). */
export const DEFAULT_SESSION_GET_TIMEOUT_MS = 500

/** Upper bound on waiting for the event task on cleanup (a host may ignore abort). */
const STREAM_DRAIN_TIMEOUT_MS = 1000

const DEFAULT_CONFIG: SessionBudgetConfig = {
  session: DEFAULT_SESSION_GUARD,
  toolOutput: DEFAULT_TOOL_OUTPUT_GUARD,
  auditBudget: DEFAULT_AUDIT_BUDGET,
  costGuard: DEFAULT_COST_GUARD,
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * `JSON.stringify` throws on BigInt and cyclic values; `String` throws on a
 * hostile `toString`/`toJSON`. A warning formatter must never be the reason a
 * guard fails to parse its options, so the total form has a last-resort marker.
 */
export function safeJson(value: unknown): string {
  try {
    const text = JSON.stringify(value)
    if (typeof text === "string") return text
  } catch {
    // BigInt, a cycle or a throwing toJSON: try the plain string form.
  }
  try {
    return String(value)
  } catch {
    return "[unserializable]"
  }
}

function finiteNumber(value: unknown, fallback: number, min: number, where: string, warn: Warn): number {
  if (value === undefined) return fallback
  if (typeof value !== "number" || !Number.isFinite(value) || value < min) {
    warn(`${where}: expected a number >= ${min}, got ${safeJson(value)}, using ${fallback}`)
    return fallback
  }
  return value
}

function booleanOption(value: unknown, fallback: boolean, where: string, warn: Warn): boolean {
  if (value === undefined) return fallback
  if (typeof value !== "boolean") {
    warn(`${where}: expected a boolean, got ${safeJson(value)}, using ${fallback}`)
    return fallback
  }
  return value
}

type Warn = (message: string) => void

/** Tools whose full output is part of their contract; capping them breaks work. */
const PROTECTED_TOOLS: ReadonlySet<string> = new Set([
  "read",
  "write",
  "edit",
  "patch",
  "execute",
  "subagent",
  "question",
])

/**
 * The kit's own tools are never capped. Runtime names are namespaced
 * (`orch_uni.session_stats`) and the `orch_uni` prefix is caught by
 * `isProtectedTool`, but a config entry may name the bare segment
 * (`session_stats`); those are refused by segment so the protection cannot be
 * configured away.
 */
const KIT_TOOL_NAMES: ReadonlySet<string> = new Set([
  "session_stats",
  "sessions",
  "snapshot",
  "context_lint",
  "validate_report",
  "list_tools",
])

/**
 * Runtime tool names may carry a namespace (`functions.shell`); the guard cares
 * about the tool itself. Normalization strips the namespace, trims and
 * lower-cases, and is applied to both the config list and the runtime name.
 */
function normalizeToolName(value: string): string {
  const lower = value.trim().toLowerCase()
  const dot = lower.lastIndexOf(".")
  return dot === -1 ? lower : lower.slice(dot + 1)
}

function isProtectedTool(name: string): boolean {
  return PROTECTED_TOOLS.has(name) || name.startsWith("orch_uni")
}

/**
 * Audit agent ids may arrive with the legacy `audit-` prefix and/or the role's
 * `-d` suffix. Both the configured list and the runtime `agent` field go through
 * the same normal form.
 */
function normalizeAuditAgent(value: string): string {
  let name = value.trim().toLowerCase()
  while (name.startsWith("audit-")) name = name.slice("audit-".length)
  while (name.endsWith("-d")) name = name.slice(0, -"-d".length)
  return name
}

/** `options.auditBudget.agents`: a non-empty, normalized, deduplicated list. */
function readAuditAgents(value: unknown, warn: Warn): readonly string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    warn(
      `options.auditBudget.agents: expected an array of strings, got ${safeJson(value)}, ` +
        `using ${DEFAULT_AUDIT_BUDGET.agents.join("|")}`,
    )
    return undefined
  }
  const agents: string[] = []
  for (const item of value) {
    const name = normalizeAuditAgent(item)
    if (name !== "" && !agents.includes(name)) agents.push(name)
  }
  if (agents.length === 0) {
    warn("options.auditBudget.agents: the list is empty, the audit budget is disabled")
    return []
  }
  return agents
}

/** `options.sessionGuard.hardStopMode`: one of the documented modes, default `note`. */
function readHardStopMode(value: unknown, warn: Warn): HardStopMode {
  if (value === undefined) return DEFAULT_SESSION_GUARD.hardStopMode
  if (value === "note" || value === "block" || value === "handoff") return value
  warn(
    `options.sessionGuard.hardStopMode: expected note|block|handoff, got ${safeJson(value)}, ` +
      `using ${DEFAULT_SESSION_GUARD.hardStopMode}`,
  )
  return DEFAULT_SESSION_GUARD.hardStopMode
}

/** `options.sessionGuard.scope`: `slice` (default) or `session`. */
function readSessionGuardScope(value: unknown, warn: Warn): SessionGuardScope {
  if (value === undefined) return DEFAULT_SESSION_GUARD.scope
  if (value === "slice" || value === "session") return value
  warn(
    `options.sessionGuard.scope: expected slice|session, got ${safeJson(value)}, ` +
      `using ${DEFAULT_SESSION_GUARD.scope}`,
  )
  return DEFAULT_SESSION_GUARD.scope
}

/** `options.toolOutputGuard.sessionMode`: `note` (default) or `stop`. */
function readSessionOutputMode(value: unknown, warn: Warn): SessionOutputMode {
  if (value === undefined) return DEFAULT_TOOL_OUTPUT_GUARD.sessionMode
  if (value === "note" || value === "stop") return value
  warn(
    `options.toolOutputGuard.sessionMode: expected note|stop, got ${safeJson(value)}, ` +
      `using ${DEFAULT_TOOL_OUTPUT_GUARD.sessionMode}`,
  )
  return DEFAULT_TOOL_OUTPUT_GUARD.sessionMode
}

/**
 * Normalize one `toolOutputGuard.tools` entry. A trailing `*` marks a prefix
 * pattern (`browse_*`, `mcp.*`) and keeps its literal base — a namespace is not
 * stripped from a prefix, otherwise `mcp.*` would collapse to `*` and match
 * every tool. Exact entries keep the historical namespace stripping
 * (`functions.SHELL` → `shell`). A `*` anywhere but the end is rejected.
 */
function normalizeToolPattern(value: string): string | undefined {
  const lower = value.trim().toLowerCase()
  if (lower === "") return undefined
  if (lower.includes("*")) {
    if (!lower.endsWith("*") || lower.indexOf("*") !== lower.length - 1) return undefined
    const base = lower.slice(0, -1)
    return base === "" ? undefined : `${base}*`
  }
  const name = normalizeToolName(lower)
  return name === "" ? undefined : name
}

/**
 * Parse `options.sessionGuard` / `options.toolOutputGuard` / `options.auditBudget`
 * from the plugin entry. Invalid fields are reported and replaced by the
 * defaults; the guard never fails setup because of a typo in the config.
 */
export function readSessionBudgetOptions(options: unknown, warn: Warn): SessionBudgetConfig {
  const root = asRecord(options)
  const sessionRaw = asRecord(root?.sessionGuard)
  const outputRaw = asRecord(root?.toolOutputGuard)
  const auditRaw = asRecord(root?.auditBudget)
  const costRaw = asRecord(root?.costGuard)
  if (root?.sessionGuard !== undefined && sessionRaw === undefined) {
    warn("options.sessionGuard: expected an object, ignored")
  }
  if (root?.toolOutputGuard !== undefined && outputRaw === undefined) {
    warn("options.toolOutputGuard: expected an object, ignored")
  }
  if (root?.auditBudget !== undefined && auditRaw === undefined) {
    warn("options.auditBudget: expected an object, ignored")
  }
  if (root?.costGuard !== undefined && costRaw === undefined) {
    warn("options.costGuard: expected an object, ignored")
  }

  const session: SessionGuardConfig = {
    enabled: booleanOption(sessionRaw?.enabled, DEFAULT_SESSION_GUARD.enabled, "options.sessionGuard.enabled", warn),
    promptTokensSoft: finiteNumber(
      sessionRaw?.promptTokensSoft,
      DEFAULT_SESSION_GUARD.promptTokensSoft,
      1000,
      "options.sessionGuard.promptTokensSoft",
      warn,
    ),
    hardPromptTokens: finiteNumber(
      sessionRaw?.hardPromptTokens,
      DEFAULT_SESSION_GUARD.hardPromptTokens,
      0,
      "options.sessionGuard.hardPromptTokens",
      warn,
    ),
    maxCompactions: Math.max(
      0,
      Math.floor(
        finiteNumber(
          sessionRaw?.maxCompactions,
          DEFAULT_SESSION_GUARD.maxCompactions,
          0,
          "options.sessionGuard.maxCompactions",
          warn,
        ),
      ),
    ),
    hardStopMode: readHardStopMode(sessionRaw?.hardStopMode, warn),
    scope: readSessionGuardScope(sessionRaw?.scope, warn),
    autoCompact: booleanOption(
      sessionRaw?.autoCompact,
      DEFAULT_SESSION_GUARD.autoCompact,
      "options.sessionGuard.autoCompact",
      warn,
    ),
  }

  let tools: readonly string[] = DEFAULT_TOOL_OUTPUT_GUARD.tools
  if (outputRaw?.tools !== undefined) {
    if (Array.isArray(outputRaw.tools) && outputRaw.tools.every((item) => typeof item === "string")) {
      const normalized: string[] = []
      for (const item of outputRaw.tools) {
        const full = item.trim().toLowerCase()
        const pattern = normalizeToolPattern(item)
        if (pattern === undefined) {
          if (full !== "") {
            warn(`options.toolOutputGuard.tools: "${full}" is not a valid tool name or trailing-* prefix, ignored`)
          }
          continue
        }
        const base = pattern.endsWith("*") ? pattern.slice(0, -1) : pattern
        if (isProtectedTool(full) || isProtectedTool(base) || isProtectedTool(pattern)) {
          warn(`options.toolOutputGuard.tools: "${full}" is a protected tool and cannot be capped, ignored`)
          continue
        }
        if (KIT_TOOL_NAMES.has(base) || KIT_TOOL_NAMES.has(pattern)) {
          warn(`options.toolOutputGuard.tools: "${full}" is a kit tool and cannot be capped, ignored`)
          continue
        }
        if (!normalized.includes(pattern)) normalized.push(pattern)
      }
      if (normalized.length === 0) {
        warn(
          outputRaw.tools.length === 0
            ? "options.toolOutputGuard.tools: the list is empty, tool output capping is disabled"
            : "options.toolOutputGuard.tools: every entry was empty or protected, tool output capping is disabled",
        )
      }
      tools = normalized
    } else {
      warn(
        `options.toolOutputGuard.tools: expected an array of strings, got ${safeJson(outputRaw.tools)}, using ${DEFAULT_TOOL_OUTPUT_GUARD.tools.join("|")}`,
      )
    }
  }

  const maxChars = finiteNumber(
    outputRaw?.maxChars,
    DEFAULT_TOOL_OUTPUT_GUARD.maxChars,
    100,
    "options.toolOutputGuard.maxChars",
    warn,
  )
  const headChars = finiteNumber(
    outputRaw?.headChars,
    DEFAULT_TOOL_OUTPUT_GUARD.headChars,
    0,
    "options.toolOutputGuard.headChars",
    warn,
  )
  const maxCharsPerSession = finiteNumber(
    outputRaw?.maxCharsPerSession,
    DEFAULT_TOOL_OUTPUT_GUARD.maxCharsPerSession,
    0,
    "options.toolOutputGuard.maxCharsPerSession",
    warn,
  )
  const advisoryChars = finiteNumber(
    outputRaw?.advisoryChars,
    DEFAULT_TOOL_OUTPUT_GUARD.advisoryChars,
    0,
    "options.toolOutputGuard.advisoryChars",
    warn,
  )
  const sessionMode = readSessionOutputMode(outputRaw?.sessionMode, warn)
  const tempRootMaxAgeHours = Math.min(
    24 * 365,
    finiteNumber(
      outputRaw?.tempRootMaxAgeHours,
      DEFAULT_TOOL_OUTPUT_GUARD.tempRootMaxAgeHours,
      0,
      "options.toolOutputGuard.tempRootMaxAgeHours",
      warn,
    ),
  )

  let auditAgents: readonly string[] = DEFAULT_AUDIT_BUDGET.agents
  const parsedAgents = readAuditAgents(auditRaw?.agents, warn)
  if (parsedAgents !== undefined) auditAgents = parsedAgents
  const includeHostAgents = booleanOption(
    auditRaw?.includeHostAgents,
    DEFAULT_AUDIT_BUDGET.includeHostAgents,
    "options.auditBudget.includeHostAgents",
    warn,
  )
  // An explicit empty list disables the audit budget; `includeHostAgents` must
  // not resurrect it. Otherwise host agents are appended, never used to replace
  // the configured auditors.
  if (includeHostAgents && auditAgents.length > 0) {
    const expanded = [...auditAgents]
    for (const id of AUDIT_HOST_AGENTS) {
      if (!expanded.includes(id)) expanded.push(id)
    }
    auditAgents = expanded
  }
  const softToolCalls = Math.min(
    2000,
    Math.floor(
      finiteNumber(
        auditRaw?.softToolCalls,
        DEFAULT_AUDIT_BUDGET.softToolCalls,
        20,
        "options.auditBudget.softToolCalls",
        warn,
      ),
    ),
  )
  const auditEnabled =
    booleanOption(auditRaw?.enabled, DEFAULT_AUDIT_BUDGET.enabled, "options.auditBudget.enabled", warn) &&
    auditAgents.length > 0

  const costGuard: CostGuardConfig = {
    enabled: booleanOption(costRaw?.enabled, DEFAULT_COST_GUARD.enabled, "options.costGuard.enabled", warn),
    coldMissInputTokens: finiteNumber(
      costRaw?.coldMissInputTokens,
      DEFAULT_COST_GUARD.coldMissInputTokens,
      0,
      "options.costGuard.coldMissInputTokens",
      warn,
    ),
    coldMissCacheTokens: finiteNumber(
      costRaw?.coldMissCacheTokens,
      DEFAULT_COST_GUARD.coldMissCacheTokens,
      0,
      "options.costGuard.coldMissCacheTokens",
      warn,
    ),
    coldMissPromptTokens: finiteNumber(
      costRaw?.coldMissPromptTokens,
      DEFAULT_COST_GUARD.coldMissPromptTokens,
      0,
      "options.costGuard.coldMissPromptTokens",
      warn,
    ),
    maxColdMisses: Math.max(
      0,
      Math.floor(
        finiteNumber(
          costRaw?.maxColdMisses,
          DEFAULT_COST_GUARD.maxColdMisses,
          0,
          "options.costGuard.maxColdMisses",
          warn,
        ),
      ),
    ),
    maxColdCostUsd: finiteNumber(
      costRaw?.maxColdCostUsd,
      DEFAULT_COST_GUARD.maxColdCostUsd,
      0,
      "options.costGuard.maxColdCostUsd",
      warn,
    ),
  }

  return {
    session,
    toolOutput: {
      enabled: booleanOption(
        outputRaw?.enabled,
        DEFAULT_TOOL_OUTPUT_GUARD.enabled,
        "options.toolOutputGuard.enabled",
        warn,
      ),
      maxChars,
      headChars: Math.min(headChars, maxChars),
      maxCharsPerSession,
      sessionMode,
      advisoryChars,
      tools,
      tempRootMaxAgeHours,
    },
    auditBudget: {
      enabled: auditEnabled,
      softToolCalls,
      agents: auditAgents,
      includeHostAgents,
    },
    costGuard,
  }
}

/** Rough token estimate of any JSON-ish value: text characters / 3.3. */
export function estimateTokens(value: unknown): number {
  return Math.round(countChars(value, new Set()) / 3.3)
}

/**
 * `session.context.tools` estimate. The host contract declares a record of
 * `{description, input}` definitions; a plain object is assumed to be that
 * shape. A missing/`null` field adds nothing; an unknown shape (array, string,
 * number) is left out and reported as `known: false` so the caller can mark the
 * estimate partial instead of failing the request — fail-open by construction.
 */
export function estimateToolsTokens(value: unknown): { readonly tokens: number; readonly known: boolean } {
  if (value === undefined || value === null) return { tokens: 0, known: true }
  if (typeof value !== "object" || Array.isArray(value)) return { tokens: 0, known: false }
  return { tokens: estimateTokens(value), known: true }
}

function countChars(value: unknown, seen: Set<object>): number {
  if (typeof value === "string") return value.length
  if (typeof value !== "object" || value === null) return 0
  if (ArrayBuffer.isView(value)) return value.byteLength
  if (seen.has(value)) return 0
  seen.add(value)
  if (Array.isArray(value)) {
    let total = 0
    for (const item of value) total += countChars(item, seen)
    return total
  }
  let total = 0
  for (const item of Object.values(value as Record<string, unknown>)) total += countChars(item, seen)
  return total
}

/** Threshold label without rounding: 1000 → `1k`, 1500 → `1.5k`, 150000 → `150k`. */
export function formatThreshold(value: number): string {
  if (value < 1000) return String(value)
  return `${value / 1000}k`
}

/** `maxCompactions: 0` disables the limit; otherwise the comparison is inclusive. */
export function compactionLimitReached(config: SessionBudgetConfig, count: number): boolean {
  return config.session.maxCompactions > 0 && count >= config.session.maxCompactions
}

/**
 * The cold-miss note fires when either limit is reached; `0` disables that
 * trigger. Reaching the limit is inclusive (`count >= maxColdMisses`), matching
 * `maxCompactions` / `auditBudget.softToolCalls`.
 */
export function coldMissLimitReached(
  config: CostGuardConfig,
  coldMisses: { readonly count: number; readonly costUsd: number },
): boolean {
  return (
    (config.maxColdMisses > 0 && coldMisses.count >= config.maxColdMisses) ||
    (config.maxColdCostUsd > 0 && coldMisses.costUsd >= config.maxColdCostUsd)
  )
}

/** Aggregate counters saturate at `Number.MAX_SAFE_INTEGER` instead of drifting into imprecise floats. */
const MAX_SAFE_SUM = Number.MAX_SAFE_INTEGER

/** Saturating non-negative add: a hostile huge value can neither overflow nor make the aggregate negative. */
function addSaturated(current: number, delta: number): number {
  if (!Number.isFinite(current)) return MAX_SAFE_SUM
  if (!Number.isFinite(delta)) return current
  const next = current + delta
  if (!Number.isFinite(next) || next > MAX_SAFE_SUM) return MAX_SAFE_SUM
  return next < 0 ? 0 : next
}

/** A finite non-negative value clamped to the safe integer range, or `0`. */
function clampSaturated(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.min(value, MAX_SAFE_SUM)
}

/** A hostile usage number: a finite non-negative number clamped to MAX_SAFE_SUM, or `undefined` (absent ≠ 0). */
function optionalUsageNumber(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined
  return Math.min(value, MAX_SAFE_SUM)
}

/** Parse one cumulative usage snapshot (V1 `info`, V2 `data`, or a `session.get` answer). */
function parseUsage(record: Record<string, unknown> | undefined): ParsedUsage {
  const tokens = asRecord(record?.tokens)
  const cache = asRecord(tokens?.cache)
  return {
    costUsd: optionalUsageNumber(record?.cost),
    input: optionalUsageNumber(tokens?.input),
    output: optionalUsageNumber(tokens?.output),
    reasoning: optionalUsageNumber(tokens?.reasoning),
    cacheRead: optionalUsageNumber(cache?.read),
    cacheWrite: optionalUsageNumber(cache?.write),
  }
}

/** At least one numeric usage field: an id alone is not usage, a zero is. */
function hasUsageNumbers(usage: ParsedUsage | undefined): boolean {
  return (
    usage !== undefined &&
    (usage.costUsd !== undefined ||
      usage.input !== undefined ||
      usage.output !== undefined ||
      usage.reasoning !== undefined ||
      usage.cacheRead !== undefined ||
      usage.cacheWrite !== undefined)
  )
}

/** A session-level snapshot with both cost and every token component (cache is tracked separately). */
function isCompleteUsage(usage: ParsedUsage | undefined): boolean {
  return (
    usage !== undefined &&
    usage.costUsd !== undefined &&
    usage.input !== undefined &&
    usage.output !== undefined &&
    usage.reasoning !== undefined
  )
}

/** Merge a newer cumulative snapshot into the stored one; an absent field keeps its last value. */
function mergeSnapshot(previous: ParsedUsage | undefined, next: ParsedUsage): ParsedUsage {
  return {
    costUsd: next.costUsd ?? previous?.costUsd,
    input: next.input ?? previous?.input,
    output: next.output ?? previous?.output,
    reasoning: next.reasoning ?? previous?.reasoning,
    cacheRead: next.cacheRead ?? previous?.cacheRead,
    cacheWrite: next.cacheWrite ?? previous?.cacheWrite,
  }
}

/**
 * One cold miss: a large fresh prompt with a **known** small cache read.
 * `fresh = input + cache.write`, `prompt = input + cache.read + cache.write`;
 * an event without a finite `cache.read` is never a cold miss.
 */
function isColdMiss(cacheRead: number | undefined, fresh: number, prompt: number, config: CostGuardConfig): boolean {
  return (
    cacheRead !== undefined &&
    fresh >= config.coldMissInputTokens &&
    cacheRead <= config.coldMissCacheTokens &&
    prompt >= config.coldMissPromptTokens
  )
}

function emptyUsage(): SessionUsage {
  return {
    source: "none",
    available: false,
    partial: false,
    costUsd: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    cacheHitRate: 0,
    effectiveUsdPerM: 0,
    coldMisses: { count: 0, inputTokens: 0, costUsd: 0 },
  }
}

function emptyMutableUsage(): MutableUsage {
  return {
    costUsd: 0,
    input: 0,
    output: 0,
    reasoning: 0,
    cacheRead: 0,
    cacheWrite: 0,
    coldMissCount: 0,
    coldMissInputTokens: 0,
    coldMissCostUsd: 0,
    source: "none",
    hasNumbers: false,
    hasCost: false,
    hasTokens: false,
    sawIncomplete: false,
    sessionDirty: false,
    messages: new Map<string, MutableMessageUsage>(),
    retiredMessages: new Set<string>(),
    evictedMessages: 0,
  }
}

/** The aggregate may still lack cost or token totals. */
function isPartialUsage(usage: MutableUsage): boolean {
  return usage.sawIncomplete || !usage.hasCost || !usage.hasTokens || usage.evictedMessages > 0
}

/** Read-only view of the mutable aggregate, with derived rates recomputed per call. */
function usageView(usage: MutableUsage): SessionUsage {
  let total = addSaturated(0, usage.input)
  total = addSaturated(total, usage.output)
  total = addSaturated(total, usage.reasoning)
  total = addSaturated(total, usage.cacheRead)
  total = addSaturated(total, usage.cacheWrite)
  const tokens: SessionUsageTokens = {
    input: usage.input,
    output: usage.output,
    reasoning: usage.reasoning,
    cacheRead: usage.cacheRead,
    cacheWrite: usage.cacheWrite,
    total,
  }
  const promptTokens = usage.input + usage.cacheRead
  const cacheHitRate = promptTokens > 0 ? usage.cacheRead / promptTokens : 0
  const effectiveUsdPerM = total > 0 ? (usage.costUsd / total) * 1_000_000 : 0
  return {
    source: usage.source,
    available: usage.source !== "none" && usage.hasNumbers,
    partial: usage.source === "none" ? false : isPartialUsage(usage),
    costUsd: usage.costUsd,
    tokens,
    cacheHitRate: Number.isFinite(cacheHitRate) ? cacheHitRate : 0,
    effectiveUsdPerM: Number.isFinite(effectiveUsdPerM) ? effectiveUsdPerM : 0,
    coldMisses: {
      count: usage.coldMissCount,
      inputTokens: usage.coldMissInputTokens,
      costUsd: usage.coldMissCostUsd,
    },
  }
}

/** Queue the one-shot cold-miss note when either configured limit is reached. */
function triggerCostNote(state: MutableCounters, config: CostGuardConfig): void {
  if (!config.enabled || state.costNoteWarned) return
  if (!coldMissLimitReached(config, { count: state.usage.coldMissCount, costUsd: state.usage.coldMissCostUsd })) {
    return
  }
  state.costNoteWarned = true
  state.pendingCostNote = true
}

/**
 * Fold one cumulative per-message usage snapshot into the session aggregate.
 *
 * `message.updated` (V1, key `info.id`) and `session.step.ended/failed` (V2, key
 * `assistantMessageID`) arrive several times per message and carry the
 * **cumulative** usage of that message. The guard keeps the component-wise
 * maximum seen for the id and adds only the growth: a repeated snapshot adds
 * nothing, a later larger one adds exactly the delta, and an out-of-order
 * smaller one never subtracts. Cold misses are recomputed for the message's
 * current cumulative snapshot, so the cold aggregate counts each cold message
 * once and follows its growth without double counting.
 *
 * Once a session-level aggregate (`source: "session"`) was applied, per-message
 * events are not added (that aggregate already includes them, and adding more
 * would double count); a numeric late event marks the aggregate dirty so the
 * next terminal refreshes it. A snapshot without cost or without a token
 * component sets `partial`, which a complete session snapshot at a terminal
 * clears. Returns `true` when numeric usage was folded.
 */
function recordCumulativeMessage(
  state: MutableCounters,
  id: string,
  parsed: ParsedUsage,
  config: CostGuardConfig,
  maxMessages: number,
): boolean {
  const usage = state.usage
  const parsedHasNumbers = hasUsageNumbers(parsed)
  if (usage.source === "session") {
    // The session aggregate already includes this step; adding it would double
    // count, but the aggregate is now stale and needs a terminal refresh.
    if (parsedHasNumbers) usage.sessionDirty = true
    return false
  }
  if (!parsedHasNumbers) return false
  // A snapshot evicted from the bounded window cannot be re-added: the delta
  // against its old value is unknown, and adding the full amount would double
  // count. The fact is already reported through `usage.evictedMessages`/partial.
  if (usage.retiredMessages.has(id)) return false
  const eventHasCost = parsed.costUsd !== undefined
  const eventHasTokens = parsed.input !== undefined || parsed.output !== undefined || parsed.reasoning !== undefined
  if (eventHasCost) usage.hasCost = true
  if (eventHasTokens) usage.hasTokens = true
  if (!eventHasCost || !eventHasTokens) usage.sawIncomplete = true
  const previous = usage.messages.get(id)
  if (previous === undefined && usage.messages.size >= maxMessages) {
    // Drop the oldest snapshot and remember its id: a late redelivery must be
    // ignored rather than counted from zero.
    const oldest = usage.messages.keys().next().value
    if (oldest !== undefined) {
      usage.messages.delete(oldest)
      usage.retiredMessages.add(oldest)
      usage.evictedMessages += 1
      while (usage.retiredMessages.size > maxMessages) {
        const retired = usage.retiredMessages.values().next().value
        if (retired === undefined) break
        usage.retiredMessages.delete(retired)
      }
    }
  }
  const snapshot: MutableMessageUsage = {
    costUsd: Math.max(previous?.costUsd ?? 0, parsed.costUsd ?? 0),
    input: Math.max(previous?.input ?? 0, parsed.input ?? 0),
    output: Math.max(previous?.output ?? 0, parsed.output ?? 0),
    reasoning: Math.max(previous?.reasoning ?? 0, parsed.reasoning ?? 0),
    cacheRead:
      parsed.cacheRead === undefined ? previous?.cacheRead : Math.max(previous?.cacheRead ?? 0, parsed.cacheRead),
    cacheWrite: Math.max(previous?.cacheWrite ?? 0, parsed.cacheWrite ?? 0),
    cold: false,
  }
  usage.costUsd = addSaturated(usage.costUsd, snapshot.costUsd - (previous?.costUsd ?? 0))
  usage.input = addSaturated(usage.input, snapshot.input - (previous?.input ?? 0))
  usage.output = addSaturated(usage.output, snapshot.output - (previous?.output ?? 0))
  usage.reasoning = addSaturated(usage.reasoning, snapshot.reasoning - (previous?.reasoning ?? 0))
  usage.cacheRead = addSaturated(usage.cacheRead, (snapshot.cacheRead ?? 0) - (previous?.cacheRead ?? 0))
  usage.cacheWrite = addSaturated(usage.cacheWrite, snapshot.cacheWrite - (previous?.cacheWrite ?? 0))

  const fresh = snapshot.input + snapshot.cacheWrite
  const prompt = snapshot.input + (snapshot.cacheRead ?? 0) + snapshot.cacheWrite
  const cold = isColdMiss(snapshot.cacheRead, fresh, prompt, config)
  const wasCold = previous?.cold === true
  const previousFresh = previous === undefined ? 0 : previous.input + previous.cacheWrite
  snapshot.cold = cold
  if (cold !== wasCold) usage.coldMissCount += cold ? 1 : -1
  usage.coldMissInputTokens = addSaturated(
    usage.coldMissInputTokens,
    (cold ? fresh : 0) - (wasCold ? previousFresh : 0),
  )
  usage.coldMissCostUsd = addSaturated(
    usage.coldMissCostUsd,
    (cold ? snapshot.costUsd : 0) - (wasCold ? (previous?.costUsd ?? 0) : 0),
  )
  usage.messages.set(id, snapshot)
  usage.hasNumbers = true
  if (usage.source === "none") usage.source = "steps"
  triggerCostNote(state, config)
  return true
}

/** V1 `message.updated`: assistant info keyed by `info.id`; a user message or a missing id is ignored. */
function recordMessageUsage(state: MutableCounters, info: unknown, config: CostGuardConfig, maxMessages: number): void {
  const record = asRecord(info)
  if (record?.role !== "assistant") return
  const id = record.id
  if (typeof id !== "string" || id === "") return
  recordCumulativeMessage(state, id, parseUsage(record), config, maxMessages)
}

/** V2 `session.step.ended/failed`: a per-message snapshot keyed by `assistantMessageID`. */
function recordStepUsage(state: MutableCounters, data: unknown, config: CostGuardConfig, maxMessages: number): void {
  const record = asRecord(data)
  const id = record?.assistantMessageID
  if (typeof id !== "string" || id === "") return
  recordCumulativeMessage(state, id, parseUsage(record), config, maxMessages)
}

/**
 * V2 `session.usage.updated`: a **cumulative session aggregate**. It is stored,
 * never added; the terminal handler applies it when no per-step usage was
 * observed. Once the source is already `session`, the new snapshot is applied
 * immediately (component-wise max is safe and late step events are ignored), so
 * `session_stats` does not show a stale cumulative value until the next idle.
 */
function recordSessionSnapshot(state: MutableCounters, data: unknown): void {
  const parsed = parseUsage(asRecord(data))
  // An empty/stale event is not a snapshot: it must not merge the old values
  // back in and must not clear a dirty flag.
  if (!hasUsageNumbers(parsed)) return
  const merged = mergeSnapshot(state.usage.sessionSnapshot, parsed)
  state.usage.sessionSnapshot = merged
  if (state.usage.source === "session") {
    const result = applySessionSnapshot(state.usage, merged)
    // Only a genuine advance proves the aggregate is fresh; an equal/stale
    // snapshot leaves the dirty flag for the next terminal.
    if (result.advanced) state.usage.sessionDirty = false
  }
}

/** Result of applying a cumulative session snapshot: whether it applied and whether it grew the aggregate. */
interface SnapshotApplyResult {
  readonly applied: boolean
  readonly advanced: boolean
}

/**
 * Apply a cumulative session-level snapshot (replacing, never adding) and mark
 * the source `session`. Per-step events observed afterwards are ignored by
 * `recordCumulativeMessage`; cold-miss detection is unavailable for this
 * source because there is no per-message breakdown, while cold misses already
 * detected on steps are retained. `advanced` is true only when cost or a token
 * component grew; callers clear the dirty flag only on a genuine advance.
 */
function applySessionSnapshot(usage: MutableUsage, snapshot: ParsedUsage | undefined): SnapshotApplyResult {
  if (!hasUsageNumbers(snapshot)) return { applied: false, advanced: false }
  const nextCost = Math.max(usage.costUsd, clampSaturated(snapshot?.costUsd ?? 0))
  const nextInput = Math.max(usage.input, clampSaturated(snapshot?.input ?? 0))
  const nextOutput = Math.max(usage.output, clampSaturated(snapshot?.output ?? 0))
  const nextReasoning = Math.max(usage.reasoning, clampSaturated(snapshot?.reasoning ?? 0))
  const nextCacheRead = Math.max(usage.cacheRead, clampSaturated(snapshot?.cacheRead ?? 0))
  const nextCacheWrite = Math.max(usage.cacheWrite, clampSaturated(snapshot?.cacheWrite ?? 0))
  const advanced =
    nextCost > usage.costUsd ||
    nextInput > usage.input ||
    nextOutput > usage.output ||
    nextReasoning > usage.reasoning ||
    nextCacheRead > usage.cacheRead ||
    nextCacheWrite > usage.cacheWrite
  usage.costUsd = nextCost
  usage.input = nextInput
  usage.output = nextOutput
  usage.reasoning = nextReasoning
  usage.cacheRead = nextCacheRead
  usage.cacheWrite = nextCacheWrite
  if (snapshot?.costUsd !== undefined) usage.hasCost = true
  if (snapshot?.input !== undefined || snapshot?.output !== undefined || snapshot?.reasoning !== undefined) {
    usage.hasTokens = true
  }
  if (isCompleteUsage(snapshot)) usage.sawIncomplete = false
  usage.source = "session"
  usage.hasNumbers = true
  return { applied: true, advanced }
}

/** Terminal event names that may finalize session-level usage. */
const TERMINAL_EVENTS: ReadonlySet<string> = new Set([
  "session.idle",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
])

type SessionGetLike = (input: { readonly sessionID: string }) => Promise<unknown>

/** `ctx.session.get` when this build exposes it; a missing API is never fatal. */
function sessionGetter(ctx: Plugin.Context): SessionGetLike | undefined {
  const session = (ctx as { session?: unknown }).session
  if (typeof session !== "object" || session === null) return undefined
  const get = (session as Record<string, unknown>).get
  return typeof get === "function" ? (get.bind(session) as SessionGetLike) : undefined
}

type SessionCompactLike = (input: { readonly sessionID: string }) => Promise<unknown>

/** `ctx.session.compact` when this build exposes it; host compaction is requested, never emulated. */
function sessionCompactor(ctx: Plugin.Context): SessionCompactLike | undefined {
  const session = (ctx as { session?: unknown }).session
  if (typeof session !== "object" || session === null) return undefined
  const compact = (session as Record<string, unknown>).compact
  return typeof compact === "function" ? (compact.bind(session) as SessionCompactLike) : undefined
}

type McpListLike = () => Promise<unknown>

/** Bound on the best-effort MCP server list at setup; a slow catalog must not delay loading. */
const MCP_LIST_TIMEOUT_MS = 250

/**
 * Normalized MCP server names (`<server>_<tool>` per the host naming rules).
 * The list is best-effort: an absent API, a slow call or a failed call yields
 * `[]`, and the prefix heuristics in `isMcpOrBrowseTool` still catch `mcp*` and
 * `browse*` names.
 */
async function mcpServerPrefixes(ctx: Plugin.Context, warn: Warn): Promise<string[]> {
  const mcp = (ctx as { mcp?: unknown }).mcp
  if (typeof mcp !== "object" || mcp === null) return []
  const list = (mcp as { list?: unknown }).list
  if (typeof list !== "function") return []
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  try {
    const result = await Promise.race([
      (list as McpListLike).call(mcp),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true
          resolve(undefined)
        }, MCP_LIST_TIMEOUT_MS) as unknown as ReturnType<typeof setTimeout>
        ;(timer as { unref?: () => void }).unref?.()
      }),
    ])
    if (timedOut) {
      warn("hard stop: MCP server list timed out; MCP detection falls back to mcp*/browse* tool names")
      return []
    }
    const data = asRecord(result)?.data
    if (!Array.isArray(data)) return []
    const names: string[] = []
    for (const item of data) {
      const name = asRecord(item)?.name
      if (typeof name !== "string" || name === "") continue
      const normalized = name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "_")
      if (normalized !== "" && !names.includes(normalized)) names.push(normalized)
    }
    return names
  } catch (error) {
    warn(
      `hard stop: cannot list MCP servers (${errorMessage(error)}); ` +
        "MCP detection falls back to mcp*/browse* tool names",
    )
    return []
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

type SessionGetOutcome =
  | { readonly status: "resolved"; readonly info: unknown }
  | { readonly status: "timeout" }
  | { readonly status: "aborted" }
  | { readonly status: "failed" }

/**
 * Race the host `session.get` against a timeout and the guard's abort signal.
 * The pending host promise keeps its own `.then(…, …)` handlers attached, so a
 * rejection arriving after the timeout is consumed instead of becoming an
 * unhandled rejection. The timer is cleared and the abort listener removed on
 * every exit path.
 */
function boundedSessionGet(
  get: SessionGetLike,
  sessionID: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<SessionGetOutcome> {
  return new Promise<SessionGetOutcome>((resolve) => {
    let settled = false
    function finish(outcome: SessionGetOutcome): void {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener("abort", onAbort)
      resolve(outcome)
    }
    function onAbort(): void {
      finish({ status: "aborted" })
    }
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => finish({ status: "timeout" }), timeoutMs)
    const handle = timer as { unref?: () => void }
    handle.unref?.()
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener("abort", onAbort, { once: true })
    try {
      Promise.resolve(get({ sessionID })).then(
        (info) => finish({ status: "resolved", info }),
        () => finish({ status: "failed" }),
      )
    } catch {
      finish({ status: "failed" })
    }
  })
}

/**
 * Wait for `promise` but never longer than `ms`; `cleanup` uses it so a host
 * that ignores abort cannot hang unload.
 */
async function boundedDrain(promise: Promise<void> | undefined, ms: number): Promise<void> {
  if (promise === undefined) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
        ;(timer as { unref?: () => void }).unref?.()
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Terminal settlement, fail-open:
 * 1. a complete `source: "session"` aggregate applies the stored snapshot and
 *    returns; a dirty one skips it and asks the store, so a late step is
 *    reflected without double counting;
 * 2. a per-step aggregate (`source: "steps"`) is reconciled at **every**
 *    terminal even when it looks complete: a step stream that started in the
 *    middle of the session (or lost events) undercounts, and the cumulative
 *    session snapshot/`session.get` covers the whole session. The merge is a
 *    component-wise max, so it can only raise a value — never add it twice. If
 *    neither the stored snapshot nor `session.get` completes it, the aggregate
 *    keeps `source: "steps"` and is marked `partial` (`sawIncomplete`): its
 *    coverage of the whole session is unproven, and `partial` is the honest
 *    signal instead of a silently complete-looking sum;
 * 3. `source: "none"` asks the store once.
 * `session.get` is bounded by a timeout and the guard's abort signal; a
 * timeout/failure increments the visible `errors` counter, leaves usage
 * untouched, and keeps the dirty flag for the next terminal.
 * Applying is a component-wise max of a cumulative snapshot, never an add.
 */
async function settleTerminalUsage(
  state: MutableCounters,
  sessionID: string,
  get: SessionGetLike | undefined,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<void> {
  const usage = state.usage
  const stepsSource = usage.source === "steps"
  const dirtySession = usage.source === "session" && usage.sessionDirty
  if (!dirtySession) {
    const stored = applySessionSnapshot(usage, usage.sessionSnapshot)
    if (!stepsSource && stored.applied && !isPartialUsage(usage)) return
  }
  if (get !== undefined) {
    const outcome = await boundedSessionGet(get, sessionID, timeoutMs, signal)
    if (outcome.status === "timeout" || outcome.status === "failed") {
      state.errors += 1
    } else if (outcome.status === "resolved") {
      const result = applySessionSnapshot(usage, parseUsage(asRecord(outcome.info)))
      // An equal/stale store answer does not prove freshness: keep the dirty
      // flag so the next terminal retries.
      if (result.advanced) usage.sessionDirty = false
    }
  }
  // A step aggregate that is still `steps` after the reconcile attempt was not
  // proven to cover the whole session (get is missing/empty/timed out): mark it
  // partial without changing the source or any value. A complete session
  // snapshot above already switched the source and cleared `sawIncomplete`.
  if (usage.source === "steps") usage.sawIncomplete = true
}

/** One hard-stop note per session; text depends on the configured mode and on real enforcement. */
function hardStopText(locale: Locale, hardPromptTokens: number, mode: HardStopMode = "note", enforced = false): string {
  const threshold = formatThreshold(hardPromptTokens)
  const closing =
    mode === "handoff"
      ? locale === "ru"
        ? "Закрой срез сейчас: handoff/state, фиксация решений и рисков; не начинай новые циклы."
        : "Close the slice now: write handoff/state, pin decisions and risks; do not start new cycles."
      : locale === "ru"
        ? "Останови сбор, запиши handoff/state, верни итог; не начинай новые tool-циклы."
        : "Stop collecting, write handoff/state, return the result; do not start new tool cycles."
  const blocked =
    mode === "note"
      ? ""
      : enforced
        ? locale === "ru"
          ? " Дорогие инструменты заблокированы; разрешены orch_uni.*, question и запись artifact-путей."
          : " Expensive tools are blocked; orch_uni.*, question and artifact-path writes remain available."
        : locale === "ru"
          ? " Этот хост не умеет блокировать инструменты; стоп зафиксирован, закрой срез."
          : " This host cannot block tools; the stop is recorded, close the slice."
  if (locale === "ru") {
    return `[Гигиена сессии] Жёсткий бюджет среза достигнут (${threshold} токенов): ${closing}${blocked}`
  }
  return `[Session hygiene] Hard slice budget reached (${threshold} tokens): ${closing}${blocked}`
}

/** Refusal text for a hard-stop `block`/`handoff` decision (the tool call is aborted). */
function hardStopBlockText(locale: Locale, tool: string, mode: HardStopMode): string {
  if (locale === "ru") {
    return (
      `[Гигиена сессии] Жёсткий бюджет среза достигнут (${mode}): вызов "${tool}" заблокирован. ` +
      "Закрой срез: handoff/state, отчёт/заметки, затем новая сессия. " +
      "Разрешены orch_uni.*, question и запись artifact-путей (reports/, docs/planning/**, " +
      "artifact-файлы внутри audit-*/, case-*, risks-*, handoff-*, decisions-*, state.md)."
    )
  }
  return (
    `[Session hygiene] Hard slice budget reached (${mode}): "${tool}" is blocked. ` +
    "Close the slice: handoff/state, reports/notes, then a new session. " +
    "orch_uni.*, question and artifact-path writes remain available (reports/, docs/planning/**, " +
    "artifact files inside audit-*/, case-*, risks-*, handoff-*, decisions-*, state.md)."
  )
}

/** One session-output note: `note` is informational, `stop` says what is blocked. */
function sessionOutputText(
  locale: Locale,
  chars: number,
  limit: number,
  mode: SessionOutputMode,
  enforced: boolean,
): string {
  if (locale === "ru") {
    if (mode === "stop") {
      const blocked = enforced
        ? "Дорогие инструменты заблокированы; разрешены orch_uni.*, question и запись artifact-путей."
        : "Этот хост не умеет блокировать инструменты; стоп зафиксирован, закрой срез."
      return (
        `[Гигиена сессии] Бюджет вывода инструментов достигнут (${chars}/${limit} символов). ${blocked} ` +
        "Закрой срез: handoff/state, отчёт/заметки, затем новая сессия."
      )
    }
    return (
      `[Гигиена сессии] Вывод инструментов за сессию достиг ${chars} символов (лимит ${limit}). ` +
      "Батчинг, длинный вывод — в файл, используй limit/offset; для широкого сбора начни новую сессию."
    )
  }
  if (mode === "stop") {
    const blocked = enforced
      ? "Expensive tools are blocked; orch_uni.*, question and artifact-path writes remain available."
      : "This host cannot block tools; the stop is recorded, close the slice."
    return (
      `[Session hygiene] Session output budget reached (${chars}/${limit} chars). ${blocked} ` +
      "Close the slice: handoff/state, reports/notes, then a new session."
    )
  }
  return (
    `[Session hygiene] Tool output this session reached ${chars} chars (limit ${limit}). ` +
    "Batch, redirect long output to files, use limit/offset; start a new session for broad collection."
  )
}

/** Refusal text for a session-output `stop` decision (the tool call is aborted). */
function sessionOutputBlockText(locale: Locale, tool: string): string {
  if (locale === "ru") {
    return (
      `[Гигиена сессии] Бюджет вывода инструментов достигнут (stop): вызов "${tool}" заблокирован. ` +
      "Закрой срез: handoff/state, отчёт/заметки, затем новая сессия. " +
      "Разрешены orch_uni.*, question и запись artifact-путей."
    )
  }
  return (
    `[Session hygiene] Session output budget reached (stop): "${tool}" is blocked. ` +
    "Close the slice: handoff/state, reports/notes, then a new session. " +
    "orch_uni.*, question and artifact-path writes remain available."
  )
}

/** Advisory text for a protected tool; the output is measured, never capped. */
function advisoryText(locale: Locale, tool: string, chars: number, limit: number): string {
  if (locale === "ru") {
    return (
      `[Вывод инструмента] "${tool}": суммарно ${chars} символов (advisory ${limit}). ` +
      "Используй limit/offset или более узкую цель; вывод не урезан, но остаётся в контексте и тарифицируется."
    )
  }
  return (
    `[Tool output] "${tool}" totals ${chars} chars (advisory ${limit}). ` +
    "Use limit/offset or a narrower target; the output is not capped, but it stays in context and is billed."
  )
}

/** One-shot note: a capped full output was opened back through `read`. */
function stubReadText(locale: Locale, reads: number, byTool: string): string {
  if (locale === "ru") {
    return (
      `[Вывод инструмента] Полный вывод, урезанный в контексте, прочитан обратно (${reads}; источник: ${byTool}). ` +
      "Не перечитывай cap-файл целиком: используй limit/offset или исходный инструмент с фильтром."
    )
  }
  return (
    `[Tool output] A capped output was read back in full (${reads}; source: ${byTool}). ` +
    "Do not re-read the whole cap file: use limit/offset or the original tool with a filter."
  )
}

/** Tools whose large outputs only get an advisory (their contract forbids capping). */
const ADVISORY_TOOLS: ReadonlySet<string> = new Set(["read", "execute", "subagent"])

/** Tools refused under `hardStopMode: "block"|"handoff"` (normalized names). */
const HARD_STOP_TOOLS: ReadonlySet<string> = new Set(["shell", "bash", "read", "execute", "subagent"])

/** Write-like tools whose path may still be an allowed artifact. */
const HARD_STOP_WRITERS: ReadonlySet<string> = new Set(["write", "edit", "patch", "apply_patch"])

/** `apply_patch` carries the destination inside the patch text: never inspectable, always refused. */
const HARD_STOP_PATCH_TOOL = "apply_patch"

/** Input keys that carry a write destination in the host builds seen so far. */
const TOOL_PATH_KEYS = [
  "filePath",
  "file_path",
  "filepath",
  "path",
  "filename",
  "file",
  "target",
  "destination",
] as const

interface HardStopDecision {
  readonly action: "allow" | "block"
  /** Normalized tool name for diagnostics. */
  readonly tool: string
  /** A write-like call without a determinable path: allowed fail-open, counted. */
  readonly unknownPath: boolean
}

/** First non-empty path-like string in a tool input; `undefined` when the shape is unknown. */
function toolInputPath(input: unknown): string | undefined {
  const record = asRecord(input)
  if (record === undefined) return undefined
  for (const key of TOOL_PATH_KEYS) {
    const value = record[key]
    if (typeof value === "string" && value.trim() !== "") return value
  }
  return undefined
}

/**
 * `true` when `candidate` is one of the artifact paths the agent needs for a
 * handoff. The decision reuses the write guard's path rules, so the hard stop
 * and the orchestrator's artifact-only edit contract cannot drift (reports,
 * planning Markdown under docs, `audit-*` locations, root case/risks/handoff/
 * decisions/state files, Windows case/trailing-dot folding).
 */
export function isHardStopArtifactPath(candidate: string, locationDirectory: string): boolean {
  const raw = candidate.trim()
  if (raw === "") return false
  return decideEdit(raw, locationDirectory) === "allow"
}

/** MCP/browse tool names are expensive: any external resource call is refused. */
function isMcpOrBrowseTool(raw: string, normalized: string, mcpServers: readonly string[] = []): boolean {
  if (normalized === "browse" || normalized.startsWith("browse_") || normalized.startsWith("browse.")) return true
  if (raw === "browse" || raw.startsWith("browse_") || raw.startsWith("browse.")) return true
  if (raw.startsWith("mcp.") || raw.startsWith("mcp_") || raw.startsWith("mcp__")) return true
  if (raw.includes("__mcp__") || raw.includes(".mcp.")) return true
  // OpenCode names an MCP tool `<server>_<tool>` (characters outside
  // [A-Za-z0-9_-] are normalized to `_`); a configured server prefix catches
  // names that do not carry `mcp` themselves.
  return mcpServers.some((server) => server !== "" && raw.startsWith(`${server}_`))
}

/** `true` for write-like tools whose destination decides allow vs block under a hard stop. */
export function isHardStopWriterTool(tool: string): boolean {
  return HARD_STOP_WRITERS.has(normalizeToolName(tool.trim().toLowerCase()))
}

/**
 * Classify one tool call for the hard-stop policy. Kit tools, `question` and
 * artifact writes stay available so the agent can close the slice; expensive
 * local tools and every MCP/browse call are refused. Every other tool that
 * carries a path-like input is treated as a writer (fail-closed): the path must
 * be an artifact path. `apply_patch` cannot expose its destination and is
 * refused; the handoff goes through `write`. A write-like call whose path cannot
 * be determined at all is allowed fail-open and marked `unknownPath` (never
 * silently blocked).
 *
 * `locationKnown: false` means the bounded `session.get` location lookup failed
 * (moved/unreadable session): an absolute path is then checked by artifact shape
 * only and marked `unknownPath` (fail-open, counted in `hardStopUnknown`), so a
 * handoff in the moved location is not blocked by a lookup failure. Without the
 * session location only an artifact **location** qualifies (`reports/`,
 * `audit-*`, `docs/planning/*.md`) or an artifact file at the root of the
 * fallback location; `..` segments and artifact file names elsewhere are
 * refused because their location cannot be proven.
 */
export function classifyHardStopTool(
  tool: string,
  input: unknown,
  locationDirectory: string,
  mcpServers: readonly string[] = [],
  locationKnown = true,
): HardStopDecision {
  const raw = tool.trim().toLowerCase()
  const name = normalizeToolName(raw)
  if (raw.startsWith("orch_uni") || name.startsWith("orch_uni")) {
    return { action: "allow", tool: name, unknownPath: false }
  }
  if (raw === "question" || name === "question") return { action: "allow", tool: name, unknownPath: false }
  if (name === HARD_STOP_PATCH_TOOL) return { action: "block", tool: name, unknownPath: false }
  const candidate = toolInputPath(input)
  if (HARD_STOP_WRITERS.has(name)) {
    if (candidate === undefined) return { action: "allow", tool: name, unknownPath: true }
    return { tool: name, ...hardStopPathDecision(candidate, locationDirectory, locationKnown) }
  }
  if (HARD_STOP_TOOLS.has(name)) return { action: "block", tool: name, unknownPath: false }
  if (isMcpOrBrowseTool(raw, name, mcpServers)) return { action: "block", tool: name, unknownPath: false }
  // Unknown tools are not trusted to be read-only: a path-bearing call is a
  // write-like candidate for the artifact gate (fail-closed); without a path the
  // old fail-open allow stands.
  if (candidate !== undefined) {
    return { tool: name, ...hardStopPathDecision(candidate, locationDirectory, locationKnown) }
  }
  return { action: "allow", tool: name, unknownPath: false }
}

/** POSIX root or a Windows drive path (mirrors the write guard's `isAbsolute`). */
function isAbsoluteToolPath(candidate: string): boolean {
  const normalized = candidate.replaceAll("\\", "/")
  return normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)
}

/** Windows drops trailing dots/spaces from a path component before the filesystem resolves it. */
function trimToolSegment(segment: string): string {
  return process.platform === "win32" ? segment.replace(/[. ]+$/, "") : segment
}

/**
 * Windows may resolve a `.. `-like segment (`.. `, `...`, `..  .`) as a parent
 * link or drop it; the write guard refuses it, and the hard stop refuses it too.
 */
const AMBIGUOUS_PARENT_SEGMENT = /^\.\.[. ]+$/

/** `true` when a raw segment is an ambiguous parent link on this host. */
function isAmbiguousParentSegment(segment: string): boolean {
  return process.platform === "win32" && AMBIGUOUS_PARENT_SEGMENT.test(segment)
}

/**
 * Artifact shape of an absolute path outside the fallback location (a moved or
 * otherwise untrusted session). The decision follows the write guard's
 * precedence, because the hard stop and the edit contract must not disagree:
 * the first root decides — `reports/` allows the whole subtree, `docs` +
 * `planning` + a final `.md` allows, and any source root refuses even when an
 * artifact directory follows (`src/reports/x`). Below no root, only an artifact
 * file name (`case-*`, `risks-*`, `handoff-*`, `decisions-*`, `state.md`) inside
 * an `audit-*` **directory** qualifies: `audit-notes.md`, `audit-secret.ts` and
 * `audit-1/x.md` are not artifacts. An exact `..` segment and an ambiguous
 * `.. `-style segment (`.. `, `...`) are refused outright: the host may treat
 * them as a parent link, so their location cannot be proven. Windows trailing
 * dots/spaces are folded before the scan (`src./reports/x` is a source path).
 */
function artifactShapeDecision(normalized: string): boolean {
  const segments: string[] = []
  for (const raw of normalized.split("/")) {
    if (raw === "" || raw === ".") continue
    if (isAmbiguousParentSegment(raw)) return false
    const part = trimToolSegment(raw)
    if (part === "" || part === ".") continue
    segments.push(part)
  }
  const last = segments.at(-1)
  if (last === undefined) return false
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!.toLowerCase()
    if (segment === "reports") return true
    if (segment === "docs") {
      return segments[index + 1]?.toLowerCase() === "planning" && last.toLowerCase().endsWith(".md")
    }
    if (SOURCE_ROOTS.has(segment)) return false
  }
  const inAuditDirectory = segments.slice(0, -1).some((segment) => segment.toLowerCase().startsWith("audit-"))
  return inAuditDirectory && ARTIFACT_FILE.test(last.toLowerCase())
}

/**
 * Artifact shape of an absolute path without a trusted session location (the
 * lookup failed and the setup location is the fallback).
 *
 * A candidate inside the fallback location is the write guard's own boundary:
 * the exact `decideEdit` contract decides there, so `reports/handoff.md` stays
 * writable even when the fallback path itself contains `src`
 * (`D:/src/myproject/reports/handoff.md`), while `src/reports/x` is refused. An
 * artifact file at the root of the fallback location (`state.md`) is allowed by
 * the same contract. A path outside it (a moved session) is checked by shape
 * only (`artifactShapeDecision`). A `..` segment is refused outright:
 * `reports/../src/x.ts` names a source file while carrying an artifact
 * directory in front; a `.. `-style segment is refused for the same reason
 * (the host may resolve it as a parent link). This is the fail-open branch for a moved session: the
 * write guard still applies its own boundary, and the degraded allow is counted
 * in `hardStopUnknown`.
 */
function isArtifactShapedAbsolutePath(candidate: string, locationDirectory: string): boolean {
  const normalized = candidate.replaceAll("\\", "/")
  if (normalized.split("/").includes("..")) return false
  // The fallback location is the trusted boundary: inside it the write guard's
  // exact contract applies (`reports/**` allowed, `src/reports/**` refused).
  if (isInside(locationDirectory, candidate)) return isHardStopArtifactPath(candidate, locationDirectory)
  if (artifactShapeDecision(normalized)) return true
  // No artifact shape: a bare artifact file elsewhere (`src/state.md`, an
  // external `state.md`) says nothing about its directory; the write guard's
  // boundary decides and denies a path outside the fallback location.
  return isHardStopArtifactPath(candidate, locationDirectory)
}

/** Path decision shared by known writers and path-bearing unknown tools. */
function hardStopPathDecision(
  candidate: string,
  locationDirectory: string,
  locationKnown: boolean,
): Pick<HardStopDecision, "action" | "unknownPath"> {
  if (!locationKnown && isAbsoluteToolPath(candidate)) {
    return isArtifactShapedAbsolutePath(candidate, locationDirectory)
      ? { action: "allow", unknownPath: true }
      : { action: "block", unknownPath: false }
  }
  return { action: isHardStopArtifactPath(candidate, locationDirectory) ? "allow" : "block", unknownPath: false }
}

/** One cost note per session; count and spend only, no prompt text or paths. */
function costNoteText(locale: Locale, coldMisses: SessionColdMisses): string {
  const usd = coldMisses.costUsd.toFixed(4)
  if (locale === "ru") {
    return (
      `[Стоимость] Холодный кэш на большом промпте: промахов ${coldMisses.count}, $${usd}. ` +
      "Закрой срез по handoff/state и начни новую сессию; не переигрывай всю историю."
    )
  }
  return (
    `[Cost] Cold cache on a large prompt: ${coldMisses.count} misses, $${usd}. ` +
    "Close the slice via handoff/state and start a new session; do not replay the whole history."
  )
}

function reminderText(locale: Locale, band: number, config: SessionBudgetConfig): string {
  const threshold = formatThreshold(config.session.promptTokensSoft)
  const max = config.toolOutput.maxChars
  if (locale === "ru") {
    return (
      `[Гигиена сессии] Оценка контекста выше бюджета (уровень ${band}×${threshold} токенов). ` +
      "Закрой срез сейчас: handoff по session-discipline.md → коммит → новая сессия. " +
      `Батчинг: ≥3 независимых команд за ход; вывод больше ${max} символов — в файл.`
    )
  }
  return (
    `[Session hygiene] Estimated context is above the budget (level ${band}×${threshold} tokens). ` +
    "Close the slice now: handoff per session-discipline.md → commit → new session. " +
    `Batch: ≥3 independent commands per turn; output over ${max} chars → file.`
  )
}

function compactionText(locale: Locale, count: number, config: SessionBudgetConfig): string {
  const max = config.session.maxCompactions
  const over = max > 0 && count >= max
  if (locale === "ru") {
    return (
      `[Гигиена сессии] Компакция #${count} (${max > 0 ? `лимит ${max}` : "лимит отключён"}). Компакция lossy: ` +
      `зафиксируй решения, риски и следующий шаг в handoff; ` +
      `не полагайся на пересказ.${over ? " Лимит исчерпан — новая сессия обязательна." : ""}`
    )
  }
  return (
    `[Session hygiene] Compaction #${count} (${max > 0 ? `limit ${max}` : "limit disabled"}). Compaction is lossy: ` +
    `pin decisions, risks and the next step ` +
    `to the handoff; do not trust the summary.${over ? " Limit reached — start a new session." : ""}`
  )
}

/**
 * A compaction attempt was observed through the always-registered hook, but no
 * terminal event has confirmed or failed it yet. The text deliberately names no
 * compaction number and no limit: only a confirmed compaction may do that.
 */
function tentativeCompactionText(locale: Locale): string {
  if (locale === "ru") {
    return (
      "[Гигиена сессии] Попытка компакции, подтверждение ожидается. " +
      "Зафиксируй решения, риски и следующий шаг в handoff — не полагайся на пересказ."
    )
  }
  return (
    "[Session hygiene] Compaction attempt in progress, confirmation pending. " +
    "Pin decisions, risks and the next step to the handoff; do not trust the summary."
  )
}

/** One soft-budget note per auditor session; the text stays under 300 characters. */
function auditBudgetText(locale: Locale, toolCalls: number, softToolCalls: number): string {
  if (locale === "ru") {
    return (
      `[Бюджет аудита] ${toolCalls} tool-вызовов (мягкий лимит ${softToolCalls}). ` +
      "Останови сбор, зафиксируй not_verified по непокрытым пунктам и сдай SGR."
    )
  }
  return (
    `[Audit budget] ${toolCalls} tool calls (soft limit ${softToolCalls}). ` +
    "Stop collecting, mark uncovered items as not_verified and submit the SGR."
  )
}

interface ToolContentText {
  readonly type: "text"
  readonly text: string
}

interface ToolContentFile {
  readonly type: "file"
  readonly uri: string
  readonly mime: string
  readonly name?: string
}

type ToolContent = ToolContentText | ToolContentFile

/** Model-facing text of a tool result: a string or the text parts of an array. */
export function toolResultText(content: string | ReadonlyArray<ToolContent> | undefined): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .filter((part): part is ToolContentText => part.type === "text")
    .map((part) => part.text)
    .join("\n")
}

/** Replace the model-facing text, keeping file parts (images, attachments) intact. */
function cappedContent(
  content: string | ReadonlyArray<ToolContent>,
  stub: string,
): string | ReadonlyArray<ToolContent> {
  if (typeof content === "string") return stub
  const files = content.filter((part): part is ToolContentFile => part.type === "file")
  return [{ type: "text", text: stub }, ...files]
}

/**
 * Characters of a tool's input arguments. `undefined` when the payload carries
 * no input at all; a hostile/cyclic value is also treated as unavailable
 * (fail-open: the metric is skipped, the tool result is untouched).
 */
export function toolInputChars(input: unknown): number | undefined {
  if (input === undefined || input === null) return undefined
  try {
    return countChars(input, new Set())
  } catch {
    return undefined
  }
}

/** `true` when a normalized tool name matches an exact entry or a trailing-`*` prefix. */
export function matchesToolPattern(name: string, raw: string, pattern: string): boolean {
  if (pattern.endsWith("*")) {
    const base = pattern.slice(0, -1)
    return base !== "" && (raw.startsWith(base) || name.startsWith(base))
  }
  return name === pattern || raw === pattern
}

/** `true` when any configured entry (exact or prefix) matches the runtime tool. */
export function matchesConfiguredTool(name: string, raw: string, tools: readonly string[]): boolean {
  return tools.some((pattern) => matchesToolPattern(name, raw, pattern))
}

/** Capped paths remembered per session; the oldest entry is evicted beyond the bound. */
export const MAX_CAPPED_OUTPUT_PATHS = 128

/** Platform-folded absolute path used as the capped-output map key. */
function cappedPathKey(file: string): string {
  const resolved = path.resolve(file)
  return process.platform === "win32" || process.platform === "darwin" ? resolved.toLowerCase() : resolved
}

/** Remember one capped output path (bounded, newest last). */
function rememberCappedPath(state: MutableCounters, file: string, tool: string): void {
  const key = cappedPathKey(file)
  state.cappedOutputPaths.delete(key)
  state.cappedOutputPaths.set(key, tool)
  while (state.cappedOutputPaths.size > MAX_CAPPED_OUTPUT_PATHS) {
    const oldest = state.cappedOutputPaths.keys().next().value
    if (oldest === undefined) break
    state.cappedOutputPaths.delete(oldest)
  }
}

/** Producing tool of a capped output the `read` input points at, or `undefined`. */
function cappedPathReadBack(state: MutableCounters, input: unknown): string | undefined {
  const candidate = toolInputPath(input)
  if (candidate === undefined) return undefined
  try {
    return state.cappedOutputPaths.get(cappedPathKey(candidate))
  } catch {
    return undefined
  }
}

/**
 * Prefix of the private root; `mkdtemp` appends its own random suffix. The PID
 * is part of the name so a sweep can tell a live process from a crashed one.
 */
export const OUTPUT_ROOT_PREFIX = "opencode-tool-output-"

/** Default setup sweep age: roots older than 24 hours and owned by a dead instance. */
export const DEFAULT_OUTPUT_ROOT_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** Platform-folded absolute key of one private root (registry and sweep compare it). */
function outputRootKey(root: string): string {
  const resolved = path.resolve(root)
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

/**
 * Roots created by live plugin instances **in this process**. A PID cannot tell
 * two instances of the same process apart (independent locations each get their
 * own instance), so the sweep consults this registry: a root stays while its
 * instance is live, and cleanup unregisters it. Without the registry a 24h-old
 * root of a second live instance would be swept as a leftover.
 */
const ACTIVE_OUTPUT_ROOTS = new Set<string>()

/** Register the roots of a live instance; returns the keys cleanup must unregister. */
function registerActiveOutputRoots(...roots: readonly string[]): string[] {
  const keys: string[] = []
  for (const root of roots) {
    const key = outputRootKey(root)
    ACTIVE_OUTPUT_ROOTS.add(key)
    keys.push(key)
  }
  return keys
}

function unregisterActiveOutputRoots(keys: readonly string[]): void {
  for (const key of keys) ACTIVE_OUTPUT_ROOTS.delete(key)
}

/** Summary of one setup sweep; paths are bare names inside `os.tmpdir()`. */
export interface OutputRootSweepResult {
  readonly scanned: number
  readonly removed: readonly string[]
  readonly kept: number
  readonly failed: readonly string[]
  /** Set when the temp directory itself could not be listed. */
  readonly readError?: string
}

export interface OutputRootSweepOptions {
  /** Directory to scan; defaults to `os.tmpdir()`. */
  readonly directory?: string
  /** Root just created by this instance; never removed. */
  readonly currentRoot?: string
  /** Age above which an unowned root is stale; `0` disables the sweep. */
  readonly maxAgeMs?: number
  /** Clock seam for tests. */
  readonly now?: number
  /** Liveness seam for tests; production uses `process.kill(pid, 0)`. */
  readonly isProcessAlive?: (pid: number) => boolean
}

/** PID encoded in a root name (`opencode-tool-output-<pid>-<random>`), if any. */
function outputRootPid(name: string): number | undefined {
  const match = /^opencode-tool-output-(\d+)-/.exec(name)
  if (match === null) return undefined
  const pid = Number(match[1])
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
}

/**
 * `process.kill(pid, 0)` is the portable liveness probe on POSIX and Windows.
 * `EPERM` means the process exists but is not signalable by us: treat it as live
 * (a later sweep must not delete its root).
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/**
 * Remove stale private roots at setup. Only direct children of `os.tmpdir()`
 * whose name starts with `opencode-tool-output-` are considered; symlinks and
 * junctions are skipped (never dereferenced), a root owned by another live PID is
 * kept whatever its age, and a root registered by a live instance of this
 * process (the current one included) is always kept. A root carrying this
 * process's PID but not registered as active is a leftover of an earlier
 * instance: it is swept once it is older than the limit (the same rule as any
 * other dead owner). Failures are reported per name, never thrown: a leftover
 * temp directory must not break setup.
 */
export async function sweepStaleOutputRoots(options: OutputRootSweepOptions = {}): Promise<OutputRootSweepResult> {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_OUTPUT_ROOT_MAX_AGE_MS
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return { scanned: 0, removed: [], kept: 0, failed: [] }
  const directory = options.directory ?? tmpdir()
  const now = options.now ?? Date.now()
  const alive = options.isProcessAlive ?? isProcessAlive
  const current = options.currentRoot === undefined ? undefined : path.resolve(options.currentRoot)
  const removed: string[] = []
  const failed: string[] = []
  let scanned = 0
  let kept = 0

  const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => error)
  if (!Array.isArray(entries)) {
    // A missing/unreadable temp directory is not a setup failure; the caller
    // reports it as a warning.
    return { scanned, removed, kept, failed, readError: errorMessage(entries) }
  }

  for (const entry of entries) {
    if (!entry.name.startsWith(OUTPUT_ROOT_PREFIX) || entry.name === "opencode-tool-output") continue
    const candidate = path.join(directory, entry.name)
    const candidateKey = outputRootKey(candidate)
    if (current !== undefined && candidateKey === outputRootKey(current)) {
      kept += 1
      continue
    }
    // A root registered by a live instance of this process (another location's
    // plugin instance may be old and idle) is kept; same-PID alone cannot stand
    // in for that, because independent instances share the PID.
    if (ACTIVE_OUTPUT_ROOTS.has(candidateKey)) {
      kept += 1
      continue
    }
    // A live foreign PID owns the root; PID reuse can only delay a sweep, never
    // delete a live root. A same-PID root that is not registered is a leftover
    // of an earlier instance and follows the age rule below (otherwise a stale
    // same-PID root would survive every sweep, contradicting the docs).
    const pid = outputRootPid(entry.name)
    if (pid !== undefined && pid !== process.pid && alive(pid)) {
      kept += 1
      continue
    }
    scanned += 1
    let info: Awaited<ReturnType<typeof lstat>>
    try {
      info = await lstat(candidate)
    } catch {
      // Raced with another sweep/unload: nothing left to do.
      continue
    }
    // Never follow a link: a junction/symlink planted under the prefix could
    // point at user data. Only a real directory older than the limit is removed.
    if (info.isSymbolicLink() || !info.isDirectory()) {
      kept += 1
      continue
    }
    if (now - info.mtimeMs < maxAgeMs) {
      kept += 1
      continue
    }
    try {
      // Re-check just before removal; `rm` on a symlink removes the link, not
      // its target, but a directory swapped in after the first check is still
      // refused.
      const confirmed = await lstat(candidate)
      if (confirmed.isSymbolicLink() || !confirmed.isDirectory()) {
        kept += 1
        continue
      }
      await rm(candidate, { recursive: true, force: true })
      removed.push(entry.name)
    } catch {
      failed.push(entry.name)
    }
  }
  return { scanned, removed, kept, failed }
}

/**
 * One path inside the root? `path.relative` also catches `..` escapes.
 */
function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

function emptyCounters(sessionID: string, source: CompactionSource): SessionBudgetCounters {
  return {
    sessionID,
    requests: 0,
    promptTokensLast: 0,
    promptTokensMax: 0,
    promptTokensMedian: 0,
    band: 0,
    budgetStop: false,
    compactions: 0,
    compactionAttempts: 0,
    compactionFailures: 0,
    compactionSource: source,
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
    blockedTools: 0,
    hardStopUnknown: 0,
    compactionRequests: 0,
    estimatePartial: false,
    persisted: false,
    instanceCount: 0,
    partial: false,
    evicted: false,
    evictedMessages: 0,
    messagesTracked: 0,
    costPolicyWarnings: 0,
    errors: 0,
    toolCallsByTool: {},
    toolOutputsCappedByTool: {},
    usage: emptyUsage(),
  }
}

/** Storage key of one session's persisted counters; the session id is encoded as one path-safe segment. */
export const SESSION_STATE_KEY_PREFIX = "orchestrator.uni/session-state/v1/"

/** Counter document version; a different version is left untouched and ignored. */
const PERSISTED_STATE_VERSION = 2

/** Newest message snapshots kept for reload deduplication (ids and numbers only). */
const MAX_PERSISTED_MESSAGES = 64

/** Instance ids kept for `instanceCount`; older ids are dropped. */
const MAX_INSTANCE_IDS = 8

/** Bound on waiting for queued counter writes at unload. */
const STATE_FLUSH_TIMEOUT_MS = 1000

/** Bound on a hook waiting for the stored counters of a session (fail-open). */
const STATE_LOAD_WAIT_MS = 500

interface PersistedMessageUsage {
  readonly costUsd: number
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead?: number
  readonly cacheWrite: number
  readonly cold: boolean
}

interface PersistedUsage {
  readonly costUsd: number
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly coldMissCount: number
  readonly coldMissInputTokens: number
  readonly coldMissCostUsd: number
  readonly hasNumbers: boolean
  readonly hasCost: boolean
  readonly hasTokens: boolean
  readonly sawIncomplete: boolean
  readonly source: SessionUsageSource
  readonly messages: ReadonlyArray<readonly [string, PersistedMessageUsage]>
}

/** Session-output counters persisted for a reload (the per-tool breakdown stays instance-scoped). */
interface PersistedOutput {
  readonly sessionOutputStop: boolean
  readonly toolOutputChars: number
  readonly sessionOutputBlocked: number
  readonly toolOutputAdvisories: number
  readonly stubReads: number
}

interface PersistedSessionState {
  readonly v: 2
  readonly instances: readonly string[]
  readonly budgetStop: boolean
  readonly hardStopWarned: boolean
  readonly pendingHardStop: boolean
  readonly compactions: number
  readonly compactionAttempts: number
  readonly compactionRequests: number
  readonly autoCompactionRequested: boolean
  readonly blockedTools: number
  readonly hardStopUnknown: number
  /** `sessionMode: "stop"` flag and cumulative output characters survive a reload. */
  readonly output: PersistedOutput
  /**
   * `false` for a legacy v1 document: the output counters were never stored, so a
   * load must mark the counters partial instead of claiming a complete view.
   */
  readonly outputPersisted: boolean
  readonly usage: PersistedUsage
}

function nonNegative(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(value, MAX_SAFE_SUM) : undefined
}

function persistedBoolean(value: unknown): boolean {
  return value === true
}

function persistedMessage(value: unknown): PersistedMessageUsage | undefined {
  const record = asRecord(value)
  if (record === undefined) return undefined
  const cacheRead = nonNegative(record.cacheRead)
  return {
    costUsd: nonNegative(record.costUsd) ?? 0,
    input: nonNegative(record.input) ?? 0,
    output: nonNegative(record.output) ?? 0,
    reasoning: nonNegative(record.reasoning) ?? 0,
    ...(cacheRead === undefined ? {} : { cacheRead }),
    cacheWrite: nonNegative(record.cacheWrite) ?? 0,
    cold: persistedBoolean(record.cold),
  }
}

function persistedUsage(value: unknown): PersistedUsage {
  const record = asRecord(value)
  const source =
    record?.source === "session" || record?.source === "steps" || record?.source === "none" ? record.source : "none"
  const messages: Array<readonly [string, PersistedMessageUsage]> = []
  if (Array.isArray(record?.messages)) {
    for (const item of record.messages) {
      if (!Array.isArray(item) || typeof item[0] !== "string" || item[0] === "") continue
      const parsed = persistedMessage(item[1])
      if (parsed !== undefined) messages.push([item[0], parsed])
    }
  }
  return {
    costUsd: nonNegative(record?.costUsd) ?? 0,
    input: nonNegative(record?.input) ?? 0,
    output: nonNegative(record?.output) ?? 0,
    reasoning: nonNegative(record?.reasoning) ?? 0,
    cacheRead: nonNegative(record?.cacheRead) ?? 0,
    cacheWrite: nonNegative(record?.cacheWrite) ?? 0,
    coldMissCount: nonNegative(record?.coldMissCount) ?? 0,
    coldMissInputTokens: nonNegative(record?.coldMissInputTokens) ?? 0,
    coldMissCostUsd: nonNegative(record?.coldMissCostUsd) ?? 0,
    hasNumbers: persistedBoolean(record?.hasNumbers),
    hasCost: persistedBoolean(record?.hasCost),
    hasTokens: persistedBoolean(record?.hasTokens),
    sawIncomplete: persistedBoolean(record?.sawIncomplete),
    source,
    messages: messages.slice(-MAX_PERSISTED_MESSAGES),
  }
}

/** Parse one stored document; unknown versions/shapes are ignored, never fatal. */
function parsePersistedState(raw: unknown): PersistedSessionState | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined
  // v1 documents predate the persisted session-output counters; they are still
  // merged (counters are never lost on a version bump), but the caller marks the
  // state partial because the output subset is missing.
  const version = record.v
  if (version !== 1 && version !== PERSISTED_STATE_VERSION) return undefined
  const instances: string[] = []
  if (Array.isArray(record.instances)) {
    for (const item of record.instances) {
      if (typeof item === "string" && item !== "" && !instances.includes(item)) instances.push(item)
    }
  }
  const output = asRecord(record.output)
  return {
    v: PERSISTED_STATE_VERSION,
    instances: instances.slice(-MAX_INSTANCE_IDS),
    budgetStop: persistedBoolean(record.budgetStop),
    hardStopWarned: persistedBoolean(record.hardStopWarned),
    pendingHardStop: persistedBoolean(record.pendingHardStop),
    compactions: nonNegative(record.compactions) ?? 0,
    compactionAttempts: nonNegative(record.compactionAttempts) ?? 0,
    compactionRequests: nonNegative(record.compactionRequests) ?? 0,
    autoCompactionRequested: persistedBoolean(record.autoCompactionRequested),
    blockedTools: nonNegative(record.blockedTools) ?? 0,
    hardStopUnknown: nonNegative(record.hardStopUnknown) ?? 0,
    output: {
      sessionOutputStop: persistedBoolean(output?.sessionOutputStop),
      toolOutputChars: nonNegative(output?.toolOutputChars) ?? 0,
      sessionOutputBlocked: nonNegative(output?.sessionOutputBlocked) ?? 0,
      toolOutputAdvisories: nonNegative(output?.toolOutputAdvisories) ?? 0,
      stubReads: nonNegative(output?.stubReads) ?? 0,
    },
    outputPersisted: version === PERSISTED_STATE_VERSION && record.outputPersisted === true,
    usage: persistedUsage(record.usage),
  }
}

/** Merge a loaded document into live counters; max/OR only, so no counter can move backwards. */
function mergePersistedIntoState(state: MutableCounters, doc: PersistedSessionState, maxMessages: number): void {
  state.budgetStop = state.budgetStop || doc.budgetStop
  state.hardStopWarned = state.hardStopWarned || doc.hardStopWarned
  state.pendingHardStop = state.pendingHardStop || doc.pendingHardStop
  state.compactions = Math.max(state.compactions, doc.compactions)
  state.compactionAttempts = Math.max(state.compactionAttempts, doc.compactionAttempts)
  state.compactionRequests = Math.max(state.compactionRequests, doc.compactionRequests)
  state.autoCompactionRequested = state.autoCompactionRequested || doc.autoCompactionRequested
  state.blockedTools = Math.max(state.blockedTools, doc.blockedTools)
  state.hardStopUnknown = Math.max(state.hardStopUnknown, doc.hardStopUnknown)
  state.sessionOutputStop = state.sessionOutputStop || doc.output.sessionOutputStop
  state.toolOutputChars = Math.max(state.toolOutputChars, doc.output.toolOutputChars)
  state.sessionOutputBlocked = Math.max(state.sessionOutputBlocked, doc.output.sessionOutputBlocked)
  state.toolOutputAdvisories = Math.max(state.toolOutputAdvisories, doc.output.toolOutputAdvisories)
  state.stubReads = Math.max(state.stubReads, doc.output.stubReads)
  // A legacy v1 document cannot prove the output counters: mark the merged view
  // partial instead of presenting zeros as a complete answer, and remember the
  // gap so later documents keep saying `outputPersisted: false`.
  if (!doc.outputPersisted) {
    state.outputPartial = true
    state.partial = true
  }
  for (const id of doc.instances) state.instances.add(id)
  const usage = state.usage
  const stored = doc.usage
  usage.costUsd = Math.max(usage.costUsd, stored.costUsd)
  usage.input = Math.max(usage.input, stored.input)
  usage.output = Math.max(usage.output, stored.output)
  usage.reasoning = Math.max(usage.reasoning, stored.reasoning)
  usage.cacheRead = Math.max(usage.cacheRead, stored.cacheRead)
  usage.cacheWrite = Math.max(usage.cacheWrite, stored.cacheWrite)
  usage.coldMissCount = Math.max(usage.coldMissCount, stored.coldMissCount)
  usage.coldMissInputTokens = Math.max(usage.coldMissInputTokens, stored.coldMissInputTokens)
  usage.coldMissCostUsd = Math.max(usage.coldMissCostUsd, stored.coldMissCostUsd)
  usage.hasNumbers = usage.hasNumbers || stored.hasNumbers
  usage.hasCost = usage.hasCost || stored.hasCost
  usage.hasTokens = usage.hasTokens || stored.hasTokens
  usage.sawIncomplete = usage.sawIncomplete || stored.sawIncomplete
  if (stored.source !== "none") {
    // A stored aggregate ends at the previous unload: new step events must add
    // their growth, and a terminal event must reconcile it with `session.get`.
    if (usage.source === "none") usage.source = "steps"
    usage.sessionDirty = usage.sessionDirty || stored.source === "session"
    usage.sawIncomplete = true
  }
  for (const [id, snapshot] of stored.messages) {
    if (usage.messages.has(id)) continue
    if (usage.messages.size >= maxMessages) {
      const oldest = usage.messages.keys().next().value
      if (oldest !== undefined) {
        usage.messages.delete(oldest)
        usage.retiredMessages.add(oldest)
        usage.evictedMessages += 1
      }
    }
    usage.messages.set(id, {
      costUsd: snapshot.costUsd,
      input: snapshot.input,
      output: snapshot.output,
      reasoning: snapshot.reasoning,
      cacheRead: snapshot.cacheRead,
      cacheWrite: snapshot.cacheWrite,
      cold: snapshot.cold,
    })
  }
  state.persisted = true
}

/** Serialize live counters; ids and numbers only — never prompt text, arguments or paths. */
function persistedFromState(state: MutableCounters, instanceID: string): PersistedSessionState {
  const instances = [...state.instances]
  if (!instances.includes(instanceID)) instances.push(instanceID)
  while (instances.length > MAX_INSTANCE_IDS) instances.shift()
  const messages: Array<readonly [string, PersistedMessageUsage]> = []
  for (const [id, snapshot] of state.usage.messages) {
    messages.push([
      id,
      {
        costUsd: snapshot.costUsd,
        input: snapshot.input,
        output: snapshot.output,
        reasoning: snapshot.reasoning,
        ...(snapshot.cacheRead === undefined ? {} : { cacheRead: snapshot.cacheRead }),
        cacheWrite: snapshot.cacheWrite,
        cold: snapshot.cold,
      },
    ])
  }
  return {
    v: PERSISTED_STATE_VERSION,
    instances: instances.slice(-MAX_INSTANCE_IDS),
    budgetStop: state.budgetStop,
    hardStopWarned: state.hardStopWarned,
    pendingHardStop: state.pendingHardStop,
    compactions: state.compactions,
    compactionAttempts: state.compactionAttempts,
    compactionRequests: state.compactionRequests,
    autoCompactionRequested: state.autoCompactionRequested,
    blockedTools: state.blockedTools,
    hardStopUnknown: state.hardStopUnknown,
    output: {
      sessionOutputStop: state.sessionOutputStop,
      toolOutputChars: state.toolOutputChars,
      sessionOutputBlocked: state.sessionOutputBlocked,
      toolOutputAdvisories: state.toolOutputAdvisories,
      stubReads: state.stubReads,
    },
    outputPersisted: !state.outputPartial,
    usage: {
      costUsd: state.usage.costUsd,
      input: state.usage.input,
      output: state.usage.output,
      reasoning: state.usage.reasoning,
      cacheRead: state.usage.cacheRead,
      cacheWrite: state.usage.cacheWrite,
      coldMissCount: state.usage.coldMissCount,
      coldMissInputTokens: state.usage.coldMissInputTokens,
      coldMissCostUsd: state.usage.coldMissCostUsd,
      hasNumbers: state.usage.hasNumbers,
      hasCost: state.usage.hasCost,
      hasTokens: state.usage.hasTokens,
      sawIncomplete: state.usage.sawIncomplete,
      source: state.usage.source,
      messages: messages.slice(-MAX_PERSISTED_MESSAGES),
    },
  }
}

function mergePersistedUsage(base: PersistedUsage, next: PersistedUsage): PersistedUsage {
  const messages = new Map<string, PersistedMessageUsage>()
  for (const [id, snapshot] of [...base.messages, ...next.messages]) {
    const previous = messages.get(id)
    if (previous === undefined) {
      messages.set(id, snapshot)
      continue
    }
    // Component-wise max: another instance may have written a stale/smaller
    // snapshot for the same message; a merge must never move a value backwards.
    const cacheRead =
      previous.cacheRead === undefined
        ? snapshot.cacheRead
        : snapshot.cacheRead === undefined
          ? previous.cacheRead
          : Math.max(previous.cacheRead, snapshot.cacheRead)
    messages.set(id, {
      costUsd: Math.max(previous.costUsd, snapshot.costUsd),
      input: Math.max(previous.input, snapshot.input),
      output: Math.max(previous.output, snapshot.output),
      reasoning: Math.max(previous.reasoning, snapshot.reasoning),
      ...(cacheRead === undefined ? {} : { cacheRead }),
      cacheWrite: Math.max(previous.cacheWrite, snapshot.cacheWrite),
      cold: previous.cold || snapshot.cold,
    })
  }
  return {
    costUsd: Math.max(base.costUsd, next.costUsd),
    input: Math.max(base.input, next.input),
    output: Math.max(base.output, next.output),
    reasoning: Math.max(base.reasoning, next.reasoning),
    cacheRead: Math.max(base.cacheRead, next.cacheRead),
    cacheWrite: Math.max(base.cacheWrite, next.cacheWrite),
    coldMissCount: Math.max(base.coldMissCount, next.coldMissCount),
    coldMissInputTokens: Math.max(base.coldMissInputTokens, next.coldMissInputTokens),
    coldMissCostUsd: Math.max(base.coldMissCostUsd, next.coldMissCostUsd),
    hasNumbers: base.hasNumbers || next.hasNumbers,
    hasCost: base.hasCost || next.hasCost,
    hasTokens: base.hasTokens || next.hasTokens,
    sawIncomplete: base.sawIncomplete || next.sawIncomplete,
    // A session snapshot on either side includes all earlier events; keep the
    // stronger source so a future load still reconciles at a terminal.
    source:
      base.source === "session" || next.source === "session"
        ? "session"
        : base.source === "steps" || next.source === "steps"
          ? "steps"
          : "none",
    messages: [...messages.entries()].slice(-MAX_PERSISTED_MESSAGES),
  }
}

/** Merge two stored documents; another instance may have written since our snapshot. */
function mergePersistedDocuments(
  base: PersistedSessionState | undefined,
  next: PersistedSessionState,
): PersistedSessionState {
  if (base === undefined) return next
  const instances = [...base.instances]
  for (const id of next.instances) if (!instances.includes(id)) instances.push(id)
  return {
    v: PERSISTED_STATE_VERSION,
    instances: instances.slice(-MAX_INSTANCE_IDS),
    budgetStop: base.budgetStop || next.budgetStop,
    hardStopWarned: base.hardStopWarned || next.hardStopWarned,
    pendingHardStop: base.pendingHardStop || next.pendingHardStop,
    compactions: Math.max(base.compactions, next.compactions),
    compactionAttempts: Math.max(base.compactionAttempts, next.compactionAttempts),
    compactionRequests: Math.max(base.compactionRequests, next.compactionRequests),
    autoCompactionRequested: base.autoCompactionRequested || next.autoCompactionRequested,
    blockedTools: Math.max(base.blockedTools, next.blockedTools),
    hardStopUnknown: Math.max(base.hardStopUnknown, next.hardStopUnknown),
    output: {
      sessionOutputStop: base.output.sessionOutputStop || next.output.sessionOutputStop,
      toolOutputChars: Math.max(base.output.toolOutputChars, next.output.toolOutputChars),
      sessionOutputBlocked: Math.max(base.output.sessionOutputBlocked, next.output.sessionOutputBlocked),
      toolOutputAdvisories: Math.max(base.output.toolOutputAdvisories, next.output.toolOutputAdvisories),
      stubReads: Math.max(base.output.stubReads, next.output.stubReads),
    },
    outputPersisted: base.outputPersisted && next.outputPersisted,
    usage: mergePersistedUsage(base.usage, next.usage),
  }
}

type CounterStorage = Pick<Plugin.Context["storage"], "get" | "set" | "remove">

function counterStorage(ctx: Plugin.Context): CounterStorage | undefined {
  const storage = (ctx as { storage?: unknown }).storage
  if (typeof storage !== "object" || storage === null) return undefined
  const { get, set, remove } = storage as Record<string, unknown>
  if (typeof get !== "function" || typeof set !== "function" || typeof remove !== "function") return undefined
  return storage as CounterStorage
}

/**
 * Lone surrogates (a JSON string escaped as `\ud800`, a sliced UTF-16 buffer) are
 * not encodable as UTF-8: `writeFile` substitutes U+FFFD, so the file would not
 * match the text whose length the stub reports. Normalize once, up front, and use
 * the same string for the file, the head and the counters.
 */
function wellFormed(text: string): string {
  return text.isWellFormed() ? text : text.toWellFormed()
}

/** `headChars` code units, extended by one when the cut would split a surrogate pair. */
function headOf(text: string, headChars: number): string {
  if (headChars <= 0) return ""
  if (headChars >= text.length) return text
  const last = text.charCodeAt(headChars - 1)
  const end = last >= 0xd800 && last <= 0xdbff ? headChars + 1 : headChars
  return text.slice(0, end)
}

function cappedStub(head: string, text: string, file: string): string {
  return `${head}\n\n[... ${text.length} chars total; showing first ${head.length}; full output: ${file}]\n`
}

/** Reject a symlink or an NTFS junction planted at a path the guard writes through. */
async function assertNotLink(target: string, what: string): Promise<void> {
  const entry = await lstat(target)
  if (entry.isSymbolicLink()) {
    throw new Error(`refusing to write a capped tool output: ${what} ${target} is a symlink/junction`)
  }
}

/**
 * Create the per-process private root: a fresh directory under `os.tmpdir()`
 * with a random name (`mkdtemp` appends its own suffix, mode 0700 on POSIX).
 * The PID in the prefix is the liveness hint for roots of other processes; a
 * root of this process is protected by the active-root registry while its
 * instance is live. A pre-created `opencode-tool-output` directory or junction
 * is never looked at.
 */
async function createPrivateOutputRoot(): Promise<string> {
  return await mkdtemp(path.join(tmpdir(), `${OUTPUT_ROOT_PREFIX}${process.pid}-`))
}

/**
 * POSIX: the private root must belong to this user and be closed to group and
 * other. A root that fails the check is never used — the caller disables the
 * tool-output guard instead of writing through a shared directory. Windows has
 * no POSIX ownership/mode bits here, so the check is skipped there.
 */
async function assertPrivateRoot(root: string): Promise<void> {
  if (process.platform === "win32") return
  const entry = await stat(root)
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined
  if (uid !== undefined && entry.uid !== uid) {
    throw new Error(`output root ${root} is owned by uid ${entry.uid}, expected ${uid}`)
  }
  if ((entry.mode & 0o077) !== 0) {
    throw new Error(`output root ${root} mode ${(entry.mode & 0o777).toString(8)} grants group/other access`)
  }
}

/**
 * Reuse the session directory from the cache or create one random 0700 directory
 * inside the root. The directory is `lstat`ed (a symlink/junction is refused) and
 * its `realpath` must stay inside the real root. The returned path is the written
 * one. Fail-open at the call site: a throw leaves the tool result untouched.
 */
async function sessionOutputDirectory(
  root: string,
  sessionID: string,
  cache: Map<string, string>,
  runtime: SessionBudgetRuntime,
): Promise<string> {
  const cached = cache.get(sessionID)
  if (cached !== undefined) return cached
  const directory = path.join(root, `s-${randomUUID()}`)
  await mkdir(directory, { mode: 0o700 })
  await runtime.afterSessionDirectoryCreated?.(directory)
  await assertNotLink(directory, "session directory")
  const realDirectory = await realpath(directory)
  if (!isInside(root, realDirectory)) {
    throw new Error(`refusing to write a capped tool output outside ${root} (got ${realDirectory})`)
  }
  cache.set(sessionID, realDirectory)
  return realDirectory
}

/** Best effort: a leftover temp file must never break the tool result. */
async function removeFileQuietly(file: string): Promise<void> {
  try {
    await rm(file, { force: true })
  } catch {
    // best effort: nothing else to do with an orphaned temp file
  }
}

/**
 * Write the full output under a random `c-<uuid>.txt` name with `wx` and mode
 * 0600. A name collision is practically impossible; one retry with a fresh random
 * name is kept as a fallback.
 */
async function writeCappedOutput(directory: string, text: string): Promise<string> {
  const attempt = async (): Promise<string> => {
    const target = path.join(directory, `c-${randomUUID()}.txt`)
    await writeFile(target, text, { encoding: "utf8", mode: 0o600, flag: "wx" })
    return target
  }
  try {
    return await attempt()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
  }
  return await attempt()
}

/** Median of a small sample window; `0` for an empty window. */
function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? Math.round((sorted[middle - 1]! + sorted[middle]!) / 2) : sorted[middle]!
}

interface SessionDurableEnvelopeLike {
  readonly aggregateID?: unknown
  readonly seq?: unknown
}

interface SessionEventLike {
  readonly id?: unknown
  readonly type?: unknown
  readonly data?: { readonly sessionID?: unknown; readonly info?: unknown }
  readonly durable?: SessionDurableEnvelopeLike
}

/** How many compaction event keys one session remembers for deduplication. */
const SEEN_COMPACTION_EVENTS = 256

/**
 * Stable identity of a compaction event: the event id when the host sends one,
 * otherwise the durable log position. Without either the event cannot be told
 * apart from a repeat, so it is processed (fail-open in the direction of counting).
 */
function compactionEventKey(event: SessionEventLike): string | undefined {
  if (typeof event.id === "string" && event.id !== "") return `id:${event.id}`
  const durable = event.durable
  if (
    durable !== undefined &&
    typeof durable.aggregateID === "string" &&
    durable.aggregateID !== "" &&
    (typeof durable.seq === "number" || typeof durable.seq === "string")
  ) {
    return `durable:${durable.aggregateID}:${String(durable.seq)}`
  }
  return undefined
}

/** Remember one event key; `false` means it was already processed. */
function firstSighting(state: MutableCounters, key: string): boolean {
  if (state.seenCompactionEvents.has(key)) return false
  state.seenCompactionEvents.add(key)
  if (state.seenCompactionEvents.size > SEEN_COMPACTION_EVENTS) {
    const oldest = state.seenCompactionEvents.values().next().value
    if (oldest !== undefined) state.seenCompactionEvents.delete(oldest)
  }
  return true
}

type EventSubscribe = (options: { signal: AbortSignal }) => AsyncIterable<unknown>

/** `ctx.event.subscribe` is optional at runtime even though the type declares it. */
function eventSubscriber(ctx: Plugin.Context): EventSubscribe | undefined {
  const event = (ctx as { event?: unknown }).event
  if (typeof event !== "object" || event === null) return undefined
  const subscribe = (event as Record<string, unknown>).subscribe
  return typeof subscribe === "function" ? (subscribe.bind(event) as EventSubscribe) : undefined
}

/**
 * The host contract says `event.subscribe` returns an `AsyncIterable`. A version
 * skew can return `undefined`, a `Promise`, a plain object or a factory that
 * yields garbage; the guard treats all of that as a dead stream (hook fallback)
 * instead of throwing during setup.
 *
 * Exported for the test seam: this is the first of the two independent lines that
 * keep a broken host from leaving the guard lying (the second is the `.catch`
 * barrier on the subscription task). A single mutation of either line still
 * degrades correctly, so the suite pins each line on its own here and in
 * `closeIteratorQuietly`.
 */
export function asyncIteratorOf(stream: unknown): AsyncIterator<unknown> {
  const factory = (stream as { [Symbol.asyncIterator]?: unknown } | null | undefined)?.[Symbol.asyncIterator]
  if (typeof factory !== "function") {
    throw new TypeError("event.subscribe did not return an async iterable")
  }
  const iterator = (factory as () => unknown).call(stream)
  if (typeof iterator !== "object" || iterator === null) {
    throw new TypeError("event.subscribe returned an async iterable without an iterator")
  }
  return iterator as AsyncIterator<unknown>
}

/**
 * Best effort: close a host iterator so its own resources (socket, timer) are
 * released. The whole body is guarded: a hostile host can expose a throwing
 * `return` getter, and this helper runs inside the subscription task's `finally`,
 * which must stay total.
 *
 * Exported for the test seam (see `asyncIteratorOf`).
 */
export function closeIteratorQuietly(iterator: AsyncIterator<unknown> | null | undefined): void {
  try {
    const close = iterator?.return
    if (typeof close !== "function") return
    void Promise.resolve(close.call(iterator)).catch(() => {})
  } catch {
    // best effort: a failing close must not affect the guard state
  }
}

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
    if (isInside(path.resolve(workspace), temp)) {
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
  /** Sanitized map bounds (`runtime.bounds` is a test seam; production uses the generous defaults). */
  const configuredBounds = runtime.bounds ?? {}
  const boundValue = (value: unknown, fallback: number): number =>
    typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback
  const memoryBounds: SessionBudgetMemoryBounds = {
    maxSessions: boundValue(configuredBounds.maxSessions, DEFAULT_MEMORY_BOUNDS.maxSessions),
    maxMessagesPerSession: boundValue(
      configuredBounds.maxMessagesPerSession,
      DEFAULT_MEMORY_BOUNDS.maxMessagesPerSession,
    ),
    maxDeletedSessions: boundValue(configuredBounds.maxDeletedSessions, DEFAULT_MEMORY_BOUNDS.maxDeletedSessions),
    maxLoadedSessions: boundValue(configuredBounds.maxLoadedSessions, DEFAULT_MEMORY_BOUNDS.maxLoadedSessions),
    maxSessionDirectories: boundValue(
      configuredBounds.maxSessionDirectories,
      DEFAULT_MEMORY_BOUNDS.maxSessionDirectories,
    ),
  }
  const states = new Map<string, MutableCounters>()
  /** Sessions whose stored counters were already loaded (or looked up); insertion-ordered LRU. */
  const loadedSessions = new Set<string>()
  /**
   * Remember one loaded/looked-up id as the newest entry, evicting the oldest
   * beyond `maxLoadedSessions`. Without this a host that reports millions of
   * session ids grows the set unbounded even though `states` is capped.
   */
  const markLoaded = (sessionID: string): void => {
    loadedSessions.delete(sessionID)
    loadedSessions.add(sessionID)
    while (loadedSessions.size > memoryBounds.maxLoadedSessions) {
      const oldest = loadedSessions.values().next().value
      if (oldest === undefined) break
      loadedSessions.delete(oldest)
    }
  }
  /** In-flight load per session, so concurrent hooks share one storage read. */
  const stateLoads = new Map<string, Promise<void>>()
  /** Serialized counter writes per session. */
  const stateWrites = new Map<string, Promise<void>>()
  /** LRU bookkeeping for the bounded `states` map. */
  let evictedSessions = 0
  const evictedSessionIDs = new Set<string>()
  const evictedSessionOrder: string[] = []
  const rememberEvictedSession = (sessionID: string): void => {
    if (evictedSessionIDs.has(sessionID)) return
    evictedSessionIDs.add(sessionID)
    evictedSessionOrder.push(sessionID)
    while (evictedSessionOrder.length > memoryBounds.maxSessions) {
      const oldest = evictedSessionOrder.shift()
      if (oldest !== undefined) evictedSessionIDs.delete(oldest)
    }
  }
  /** Drop the least recently used state (never `protectedID`, i.e. the session of the current hook). */
  const evictStatesIfNeeded = (protectedID: string): void => {
    while (states.size > memoryBounds.maxSessions) {
      let victimID: string | undefined
      for (const id of states.keys()) {
        if (id !== protectedID) {
          victimID = id
          break
        }
      }
      if (victimID === undefined) return
      states.delete(victimID)
      // A later event must reload the persisted counters instead of starting at
      // zero silently; the re-created state also carries `partial: true`.
      loadedSessions.delete(victimID)
      evictedSessions += 1
      rememberEvictedSession(victimID)
    }
  }
  const storage = counterStorage(ctx)
  let persistenceAvailable = storage !== undefined
  let persistenceWarned = false
  if (storage === undefined) {
    warn(
      "session counter persistence unavailable: ctx.storage is missing; " +
        "session_stats reports partial counters (this plugin instance only)",
    )
  }
  const failPersistence = (error: unknown): void => {
    persistenceAvailable = false
    for (const state of states.values()) state.partial = true
    if (persistenceWarned) return
    persistenceWarned = true
    warn(`session counter persistence disabled after a storage error: ${errorMessage(error)}`)
  }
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
  const sessionOutputMode: SessionOutputMode = config.toolOutput.sessionMode === "stop" ? "stop" : "note"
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
  let hardStopLocationWarned = false
  const warnHardStopLocationOnce = (message: string): void => {
    if (hardStopLocationWarned) return
    hardStopLocationWarned = true
    warn(message)
  }
  /**
   * Current session directory for hard-stop artifact checks. A moved session
   * would otherwise deny a handoff in its new location. The lookup runs only
   * after the stop is active (rare), is bounded, and falls back to the setup
   * location with one warning — the write guard's fail-open contract. `known:
   * false` marks a fallback: an absolute artifact path is then accepted by shape
   * and counted in `hardStopUnknown` instead of being blocked by a failed lookup.
   */
  const hardStopLocationFor = async (sessionID: string): Promise<{ directory: string; known: boolean }> => {
    if (sessionGet === undefined) {
      warnHardStopLocationOnce("hard stop: ctx.session.get is unavailable, using the setup location")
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
      warnHardStopLocationOnce("hard stop: the session reports no location directory, using the setup location")
      return { directory: setupLocation, known: false }
    } catch (error) {
      // Fail-open: a moved/unreadable session must not block the handoff.
      warnHardStopLocationOnce(
        `hard stop: cannot read the session directory, using the setup location: ${errorMessage(error)}`,
      )
      return { directory: setupLocation, known: false }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
  /** `sessionID → realpath` of its private directory, evicted with `session.deleted`. */
  const sessionDirectories = new Map<string, string>()
  /** Keep the directory cache bounded: a long-lived host can see many capped sessions. */
  const boundSessionDirectories = (): void => {
    while (sessionDirectories.size > memoryBounds.maxSessionDirectories) {
      const oldest = sessionDirectories.keys().next().value
      if (oldest === undefined) break
      sessionDirectories.delete(oldest)
    }
  }
  /** Ids whose `session.deleted` was observed: late events/hooks must not resurrect them. */
  const deletedSessions = new Set<string>()
  const deletedOrder: string[] = []
  /**
   * Per-session generation counter. A load started before a delete/re-create
   * must not merge its stale document into the fresh state: it compares the
   * generation after `storage.get` and discards a result for a session that was
   * deleted or re-created while the read was in flight.
   */
  const sessionEpochs = new Map<string, number>()
  const currentEpoch = (sessionID: string): number => sessionEpochs.get(sessionID) ?? 0
  const bumpEpoch = (sessionID: string): void => {
    sessionEpochs.set(sessionID, currentEpoch(sessionID) + 1)
  }
  const rememberDeleted = (sessionID: string): void => {
    bumpEpoch(sessionID)
    if (deletedSessions.has(sessionID)) return
    deletedSessions.add(sessionID)
    deletedOrder.push(sessionID)
    while (deletedOrder.length > memoryBounds.maxDeletedSessions) {
      const oldest = deletedOrder.shift()
      if (oldest !== undefined) {
        deletedSessions.delete(oldest)
        sessionEpochs.delete(oldest)
      }
    }
  }
  let compactionSource: CompactionSource = "hook"
  let eventLive = false
  let streamFailures = 0
  /** Hook calls whose `sessionID` was missing or empty: dropped, never bucketed under `""`. */
  let unkeyedCalls = 0
  const stateFor = (sessionID: string): MutableCounters => {
    let state = states.get(sessionID)
    if (state !== undefined) {
      // Re-insert to keep the map's insertion order as an LRU list.
      states.delete(sessionID)
      states.set(sessionID, state)
      state.lastUsed = Date.now()
      return state
    }
    const wasEvicted = evictedSessionIDs.has(sessionID)
    state = {
      sessionID,
      requests: 0,
      promptTokensLast: 0,
      promptTokensMax: 0,
      samples: [],
      band: 0,
      budgetStop: false,
      hardStopWarned: false,
      pendingHardStop: false,
      compactions: 0,
      compactionAttempts: 0,
      compactionFailures: 0,
      pendingConfirmed: 0,
      tentative: false,
      reminders: 0,
      toolCalls: 0,
      auditBudgetWarned: false,
      pendingAuditBudget: false,
      outputsCapped: 0,
      outputCharsSaved: 0,
      toolOutputChars: 0,
      toolOutputCharsByTool: Object.create(null) as Record<string, number>,
      toolInputCharsByTool: Object.create(null) as Record<string, number>,
      toolOutputAdvisories: 0,
      toolOutputAdvisoryByTool: Object.create(null) as Record<string, number>,
      stubReads: 0,
      stubReadByTool: Object.create(null) as Record<string, number>,
      cappedOutputPaths: new Map<string, string>(),
      sessionOutputStop: false,
      sessionOutputBlocked: 0,
      sessionOutputNoteWarned: false,
      pendingSessionOutputNote: false,
      pendingAdvisoryTools: new Set<string>(),
      stubReadNoteWarned: false,
      pendingStubReadNote: false,
      blockedTools: 0,
      hardStopUnknown: 0,
      compactionRequests: 0,
      autoCompactionRequested: false,
      estimatePartial: false,
      persisted: false,
      // An evicted session's in-memory counters (requests, band, tool calls)
      // are gone; the stored document restores only the persisted subset.
      partial: !persistenceAvailable || wasEvicted,
      outputPartial: wasEvicted,
      persistQueued: false,
      instances: new Set([instanceID]),
      costPolicyWarnedAgents: new Set<string>(),
      costPolicyWarnings: 0,
      errors: 0,
      // Null-prototype maps: a tool literally named `constructor` or `__proto__`
      // must not collide with `Object.prototype`.
      toolCallsByTool: Object.create(null) as Record<string, number>,
      toolOutputsCappedByTool: Object.create(null) as Record<string, number>,
      usage: emptyMutableUsage(),
      costNoteWarned: false,
      pendingCostNote: false,
      seenCompactionEvents: new Set<string>(),
      lastUsed: Date.now(),
      evicted: wasEvicted,
    }
    states.set(sessionID, state)
    evictStatesIfNeeded(sessionID)
    return state
  }

  /**
   * Load one session's stored counters once and merge them (max/OR only). A
   * storage failure marks the state partial and disables persistence with one
   * warning; it never rejects — a guard must stay fail-open.
   *
   * A `session.deleted` (or a re-create) observed while the read is in flight
   * bumps the session generation: the stale document is discarded instead of
   * resurrecting the state. The event consumer calls this fire-and-forget, so a
   * hung read blocks nothing.
   */
  const ensureLoaded = (sessionID: string): Promise<void> => {
    const pending = stateLoads.get(sessionID)
    if (pending !== undefined) return pending
    if (loadedSessions.has(sessionID) || deletedSessions.has(sessionID)) return Promise.resolve()
    if (storage === undefined || !persistenceAvailable) {
      markLoaded(sessionID)
      return Promise.resolve()
    }
    const epoch = currentEpoch(sessionID)
    const holder: { promise: Promise<void> } = { promise: Promise.resolve() }
    holder.promise = (async () => {
      try {
        const raw = await storage.get(`${SESSION_STATE_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`)
        // The session was deleted, or deleted and re-created, while the read was
        // in flight: drop the document, never merge it or create a state.
        if (currentEpoch(sessionID) !== epoch || deletedSessions.has(sessionID)) return
        const document = parsePersistedState(raw)
        if (document !== undefined)
          mergePersistedIntoState(stateFor(sessionID), document, memoryBounds.maxMessagesPerSession)
        markLoaded(sessionID)
      } catch (error) {
        if (deletedSessions.has(sessionID)) return
        stateFor(sessionID).partial = true
        failPersistence(error)
      } finally {
        if (stateLoads.get(sessionID) === holder.promise) stateLoads.delete(sessionID)
      }
    })()
    stateLoads.set(sessionID, holder.promise)
    return holder.promise
  }

  /**
   * Hook-side load: wait at most `STATE_LOAD_WAIT_MS`. A hung storage must not
   * freeze every request/tool call; the load still completes in the background
   * and merges with max/OR semantics.
   */
  const loadForHook = async (sessionID: string): Promise<void> => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        ensureLoaded(sessionID),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, STATE_LOAD_WAIT_MS) as unknown as ReturnType<typeof setTimeout>
          ;(timer as { unref?: () => void }).unref?.()
        }),
      ])
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /**
   * Root plus known descendants of `sessionID`, capped at `MAX_SLICE_MEMBERS`.
   * `undefined` under `scope: "session"` or when no tree was wired: the guard
   * then keeps the historical per-session accounting.
   */
  const sliceMembers = (
    sessionID: string,
  ): { readonly root: string; readonly ids: readonly string[]; readonly partial: boolean } | undefined => {
    const tree = runtime.tree
    if (config.session.scope !== "slice" || tree === undefined) return undefined
    const root = tree.rootOf(sessionID)
    const all: string[] = []
    const seen = new Set<string>()
    for (const id of [root, ...tree.descendantsOf(root)]) {
      if (typeof id !== "string" || id === "" || seen.has(id)) continue
      seen.add(id)
      all.push(id)
    }
    return {
      root,
      ids: all.slice(0, MAX_SLICE_MEMBERS),
      partial: all.length > MAX_SLICE_MEMBERS,
    }
  }

  /**
   * Best-effort load of the slice members. Each read is bounded by
   * `loadForHook`, and the members are loaded in parallel, so a dead storage
   * costs one wait, not one per member. The current session is already loaded
   * by the caller.
   */
  const loadSliceMembers = async (ids: readonly string[], skip: string): Promise<void> => {
    // allSettled: a single member's unexpected rejection must not fail the
    // request hook; an unloaded member simply contributes zero.
    await Promise.allSettled(ids.map((id) => (id === skip ? Promise.resolve() : loadForHook(id))))
  }

  /** Sums the loaded members; an unknown/unloaded member contributes zero. */
  const sliceTotals = (
    ids: readonly string[],
  ): { readonly last: number; readonly max: number; readonly stop: boolean } => {
    let last = 0
    let max = 0
    let stop = false
    for (const id of ids) {
      const member = states.get(id)
      if (member === undefined) continue
      last += member.promptTokensLast
      max += member.promptTokensMax
      stop = stop || member.budgetStop
    }
    return { last, max, stop }
  }

  /**
   * Slice total the hard stop must compare: the per-session estimate unless a
   * tree-backed slice exists, in which case the sum over root+descendants after
   * a bounded best-effort load. The current state's `promptTokensLast` must
   * already be the current request's estimate.
   */
  const slicePromptTokens = async (sessionID: string): Promise<number | undefined> => {
    const members = sliceMembers(sessionID)
    if (members === undefined) return undefined
    await loadSliceMembers(members.ids, sessionID)
    return sliceTotals(members.ids).last
  }

  /** `session_stats.slice`: the same aggregation, reported as data. */
  const sliceView = async (sessionID: string): Promise<SessionSlice | undefined> => {
    const members = sliceMembers(sessionID)
    if (members === undefined) return undefined
    await loadSliceMembers(members.ids, sessionID)
    const totals = sliceTotals(members.ids)
    const armed = config.session.hardPromptTokens > 0 && totals.last >= config.session.hardPromptTokens
    return {
      root: members.root,
      sessionIDs: members.ids,
      partial: members.partial,
      promptTokensLast: totals.last,
      promptTokensMax: totals.max,
      budgetStop: totals.stop || armed,
      scope: config.session.scope,
    }
  }

  /** Stable structural equality of two persisted documents (same constructor order). */
  const persistedEqual = (left: PersistedSessionState, right: PersistedSessionState): boolean =>
    JSON.stringify(left) === JSON.stringify(right)

  const writeState = async (sessionID: string): Promise<void> => {
    if (storage === undefined || !persistenceAvailable || deletedSessions.has(sessionID)) return
    const state = states.get(sessionID)
    if (state === undefined) return
    const key = `${SESSION_STATE_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`
    // One read-merge-write cycle per key across every plugin instance of this
    // process: a second instance cannot write back the snapshot it read before
    // the first instance wrote `budgetStop`.
    await withStorageLock(`session-state:${key}`, async () => {
      // `session.deleted` may have been observed while this write was queued.
      if (deletedSessions.has(sessionID)) return
      const existing = parsePersistedState(await storage.get(key))
      if (deletedSessions.has(sessionID)) return
      let document = mergePersistedDocuments(existing, persistedFromState(state, instanceID))
      await storage.set(key, document as unknown as Parameters<CounterStorage["set"]>[1])
      // Merge-retry against a stale writer from another process: re-read and
      // merge until the stored document carries every sticky counter this
      // instance observed. Bounded; an unresolved conflict marks the counters
      // partial (the docs state that cross-process writes are best-effort).
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const stored = parsePersistedState(await storage.get(key))
        if (stored === undefined) return
        const merged = mergePersistedDocuments(stored, document)
        if (persistedEqual(merged, stored)) return
        document = merged
        await storage.set(key, document as unknown as Parameters<CounterStorage["set"]>[1])
      }
      const stored = parsePersistedState(await storage.get(key))
      if (stored !== undefined && !persistedEqual(mergePersistedDocuments(stored, document), stored)) {
        state.partial = true
      }
    })
  }

  /**
   * Queue one counter write per session, coalesced within the current tick and
   * serialized across ticks. Writes merge with the stored document, so a second
   * instance cannot reset a counter it did not observe.
   */
  const requestPersist = (sessionID: string): void => {
    if (storage === undefined || !persistenceAvailable || deletedSessions.has(sessionID)) return
    const state = states.get(sessionID)
    if (state === undefined || state.persistQueued) return
    state.persistQueued = true
    queueMicrotask(() => {
      state.persistQueued = false
      if (!persistenceAvailable || deletedSessions.has(sessionID)) return
      const previous = stateWrites.get(sessionID) ?? Promise.resolve()
      const next = previous.catch(() => undefined).then(() => writeState(sessionID))
      stateWrites.set(sessionID, next)
      void next
        .catch((error) => failPersistence(error))
        .finally(() => {
          if (stateWrites.get(sessionID) === next) stateWrites.delete(sessionID)
        })
    })
  }

  /** Remove one session's stored counters; a pending write cannot resurrect it. */
  const removePersistedState = (sessionID: string): Promise<void> => {
    if (storage === undefined) return Promise.resolve()
    const key = `${SESSION_STATE_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`
    const previous = stateWrites.get(sessionID) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(() => withStorageLock(`session-state:${key}`, () => storage.remove(key)))
    stateWrites.set(sessionID, next)
    return next
      .catch((error) => {
        failPersistence(error)
      })
      .finally(() => {
        if (stateWrites.get(sessionID) === next) stateWrites.delete(sessionID)
      })
  }

  /** Await queued writes (bounded); a dead storage must not hang unload. */
  const flushStates = async (timeoutMs: number = STATE_FLUSH_TIMEOUT_MS): Promise<void> => {
    const drainWrites = async (): Promise<void> => {
      for (let round = 0; round < 100; round += 1) {
        await Promise.resolve()
        if (stateWrites.size === 0) return
        await Promise.all([...stateWrites.values()].map((write) => write.catch(() => undefined)))
      }
    }
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      await drainWrites()
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        drainWrites(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs)
          ;(timer as { unref?: () => void }).unref?.()
        }),
      ])
      if (stateWrites.size > 0) {
        warn("session counter persistence flush timed out; stored counters may be incomplete")
      }
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  const registrations: { dispose: () => Promise<void> | void }[] = []
  const compactionSubscription = new AbortController()
  let available = true
  let hooksRegistered = false
  /** `true` only after a successful `tool.execute.before` registration. */
  let hardStopEnforced = false
  /** `true` only when the same hook can actually refuse calls under the session output stop. */
  let sessionOutputStopEnforced = false
  /** The event consumer task; `cleanup` waits for it (bounded) before returning. */
  let streamTask: Promise<void> | undefined

  try {
    const subscribe = eventSubscriber(ctx)
    if (subscribe !== undefined) {
      try {
        const stream = subscribe({ signal: compactionSubscription.signal })
        compactionSource = "event"
        eventLive = true
        const task = (async () => {
          // Race every read against the abort signal: a host that ignores the
          // signal (or a `next()` that never settles) must not keep this loop and
          // its closures alive after `cleanup()`.
          const aborted = new Promise<"aborted">((resolve) => {
            const signal = compactionSubscription.signal
            if (signal.aborted) {
              resolve("aborted")
              return
            }
            signal.addEventListener("abort", () => resolve("aborted"), { once: true })
          })
          // Two independent lines keep a broken host from leaving the guard lying:
          // the iterator is built inside this try, and the task carries a `.catch`
          // barrier (below). A single mutation of either line still degrades
          // correctly on purpose; each line has its own witness in the unit tests.
          let iterator: AsyncIterator<unknown> | undefined
          try {
            iterator = asyncIteratorOf(stream)
            while (true) {
              const step = await Promise.race([iterator.next(), aborted])
              if (step === "aborted") break
              if (step.done === true) break
              const record = step.value as SessionEventLike | null | undefined
              if (record === null || record === undefined) continue
              const sessionID = record.data?.sessionID
              if (typeof sessionID !== "string" || sessionID === "") continue
              const type = record.type
              // `session.deleted` forgets the session and plants a tombstone: counters
              // and the dedup window go away, so a reused id starts clean, and late
              // events for the deleted id are ignored instead of resurrecting it.
              // `session.created` is the only event allowed to lift the tombstone.
              if (type === "session.deleted") {
                states.delete(sessionID)
                sessionDirectories.delete(sessionID)
                loadedSessions.delete(sessionID)
                rememberDeleted(sessionID)
                // The event consumer must never wait for storage: a hung
                // `remove` would stop every other session's events. Both
                // operations are fail-open (they swallow their errors) and the
                // unload flush/states drain stays bounded; the tombstone above
                // already blocks writes of a late event.
                void journal?.clear(sessionID).catch(() => undefined)
                void removePersistedState(sessionID)
                continue
              }
              if (deletedSessions.has(sessionID)) {
                if (type !== "session.created") continue
                deletedSessions.delete(sessionID)
                const deletedIndex = deletedOrder.indexOf(sessionID)
                if (deletedIndex >= 0) deletedOrder.splice(deletedIndex, 1)
                // A re-created session starts clean: drop any state a load that
                // raced the delete may have created and bump the generation so a
                // still-pending load cannot merge the old document.
                bumpEpoch(sessionID)
                states.delete(sessionID)
                sessionDirectories.delete(sessionID)
                loadedSessions.delete(sessionID)
                evictedSessionIDs.delete(sessionID)
                const evictedIndex = evictedSessionOrder.indexOf(sessionID)
                if (evictedIndex >= 0) evictedSessionOrder.splice(evictedIndex, 1)
              }
              // A user message or a build whose event carries no assistant info
              // has no usage: it must not create a tracked session bucket.
              // `session.usage.updated` is kept for terminal settlement even when
              // its numbers are unusable.
              if (type === "message.updated" && asRecord(record.data?.info)?.role !== "assistant") continue
              // Fire-and-forget: the stored counters merge later with max/OR
              // semantics, so a hung `storage.get` cannot stop the stream.
              void ensureLoaded(sessionID)
              const state = stateFor(sessionID)
              try {
                if (type === "message.updated") {
                  recordMessageUsage(state, record.data?.info, config.costGuard, memoryBounds.maxMessagesPerSession)
                  requestPersist(sessionID)
                } else if (type === "session.step.ended" || type === "session.step.failed") {
                  recordStepUsage(state, record.data, config.costGuard, memoryBounds.maxMessagesPerSession)
                  requestPersist(sessionID)
                } else if (type === "session.usage.updated") {
                  recordSessionSnapshot(state, record.data)
                  requestPersist(sessionID)
                } else if (typeof type === "string" && TERMINAL_EVENTS.has(type)) {
                  await settleTerminalUsage(
                    state,
                    sessionID,
                    sessionGet,
                    sessionGetTimeoutMs,
                    compactionSubscription.signal,
                  )
                  requestPersist(sessionID)
                } else if (type === "session.compaction.ended") {
                  const key = compactionEventKey(record)
                  if (key !== undefined && !firstSighting(state, key)) continue
                  state.compactions += 1
                  state.pendingConfirmed = state.compactions
                  state.tentative = false
                  requestPersist(sessionID)
                  // Fire-and-forget: journaling is fail-open and must not block
                  // the event stream on a hung storage.
                  void journal?.append(sessionID, {
                    kind: "compaction",
                    count: state.compactions,
                    limitReached: compactionLimitReached(config, state.compactions),
                  })
                } else if (type === "session.compaction.failed") {
                  const key = compactionEventKey(record)
                  if (key !== undefined && !firstSighting(state, key)) continue
                  state.compactionFailures += 1
                  // A failed attempt produces no lossy summary: drop only the tentative
                  // slot; a confirmed compaction still waiting for delivery is kept.
                  state.tentative = false
                  requestPersist(sessionID)
                  void journal?.append(sessionID, {
                    kind: "compaction",
                    count: state.compactions,
                    failed: true,
                  })
                }
              } catch {
                state.errors += 1
              }
            }
          } catch {
            // Subscription ended or the server went away; the finally block flips
            // the source to the hook, which is registered either way.
          } finally {
            // Best effort, whatever the exit path (done or abort): the host may hold
            // a socket, a timer or an unsubscribe callback in `return()`.
            closeIteratorQuietly(iterator)
            eventLive = false
            compactionSource = "hook"
            if (!compactionSubscription.signal.aborted) streamFailures = 1
          }
        })()
        streamTask = task
        void task.catch(() => {
          // Last barrier: no path of this task may surface as an unhandled
          // rejection, and a task that died must never leave the guard lying.
          eventLive = false
          compactionSource = "hook"
          if (!compactionSubscription.signal.aborted) streamFailures = 1
        })
      } catch {
        compactionSource = "hook"
        eventLive = false
        streamFailures = 1
      }
    }

    registrations.push(
      await ctx.session.hook("context", async (input) => {
        const payload = input as { sessionID?: unknown } | null | undefined
        if (payload === null || payload === undefined) return
        const sessionID = payload.sessionID
        if (typeof sessionID !== "string" || sessionID === "") {
          unkeyedCalls += 1
          return
        }
        if (deletedSessions.has(sessionID)) return
        let state: MutableCounters | undefined
        /** A stored field changed in this request; only then is a write queued. */
        let persistNeeded = false
        try {
          await loadForHook(sessionID)
          state = stateFor(sessionID)
          state.requests += 1
          const tools = estimateToolsTokens((input as { tools?: unknown }).tools)
          if (!tools.known) state.estimatePartial = true
          const tokens = estimateTokens(input.system) + estimateTokens(input.messages) + tools.tokens
          state.promptTokensLast = tokens
          if (tokens > state.promptTokensMax) state.promptTokensMax = tokens
          state.samples.push(tokens)
          if (state.samples.length > 256) state.samples.shift()

          // Cost policy is warning-only and sees every agent, including host
          // agents (`general`, `explore`) the kit does not define: the request
          // model is the final configured one. The model is never rewritten.
          if (costPolicy?.enabled) {
            const agent = typeof input.agent === "string" ? input.agent.trim().toLowerCase() : ""
            const model = input.model as { readonly variant?: unknown } | undefined
            const variant = typeof model?.variant === "string" ? model.variant.trim().toLowerCase() : undefined
            if (
              agent !== "" &&
              variant === "max" &&
              !costPolicyAllowed.has(agent) &&
              !state.costPolicyWarnedAgents.has(agent)
            ) {
              state.costPolicyWarnedAgents.add(agent)
              state.costPolicyWarnings += 1
              warn(
                `options.costPolicy: ${agent} uses variant "max"; use "default" for mechanical work ` +
                  "or add it to maxVariantAgents",
              )
            }
          }

          const parts: string[] = []
          // The audit-budget note is evaluated before the session-guard flag:
          // disabling the prompt/compaction policy must not swallow it.
          const auditPending = state.pendingAuditBudget
          if (auditPending) {
            parts.push(auditBudgetText(locale, state.toolCalls, config.auditBudget.softToolCalls))
          }
          // Tool-output notes are their own policy: they are delivered even when
          // the prompt/compaction guard is disabled. Each one is one-shot.
          const sessionOutputPending = state.pendingSessionOutputNote
          if (sessionOutputPending) {
            parts.push(
              sessionOutputText(
                locale,
                state.toolOutputChars,
                maxCharsPerSession,
                sessionOutputMode,
                sessionOutputStopEnforced,
              ),
            )
          }
          const advisoryPending = [...state.pendingAdvisoryTools]
          for (const tool of advisoryPending) {
            parts.push(advisoryText(locale, tool, state.toolOutputCharsByTool[tool] ?? advisoryChars, advisoryChars))
          }
          const stubReadPending = state.pendingStubReadNote
          if (stubReadPending) {
            const source = Object.keys(state.stubReadByTool)[0] ?? "read"
            parts.push(stubReadText(locale, state.stubReads, source))
          }
          let level = state.band
          let deliveredCompactions = 0
          let sessionNote = false
          /** A real session-band, hard-stop or compaction part was delivered (cost/audit notes are not this). */
          let sessionPart = false
          let hardPending = false
          if (config.session.enabled) {
            // Hard slice budget: one note, the counter is sticky even when the
            // push fails; `block`/`handoff` add refusal of expensive tools in a
            // separate before-hook, `note` keeps the v0.9 behaviour. Under
            // `scope: "slice"` the threshold is checked against the sum over the
            // root+descendants slice; without a tree the value is the session's
            // own estimate (the historical behaviour).
            const sliceTokens = await slicePromptTokens(sessionID)
            const budgetTokens = sliceTokens ?? tokens
            if (config.session.hardPromptTokens > 0 && budgetTokens >= config.session.hardPromptTokens) {
              if (!state.budgetStop) persistNeeded = true
              state.budgetStop = true
              if (!state.hardStopWarned && !state.pendingHardStop) persistNeeded = true
              if (!state.hardStopWarned) state.pendingHardStop = true
            }
            hardPending = state.pendingHardStop
            if (hardPending) {
              parts.push(
                hardStopText(locale, config.session.hardPromptTokens, config.session.hardStopMode, hardStopEnforced),
              )
              sessionPart = true
            }
            const band = Math.floor((tokens - 1) / config.session.promptTokensSoft)
            if (band > state.band) {
              // Soft threshold: ask the host for one compaction when the API is
              // available. The reminder below is still delivered — compaction is
              // asynchronous and lossy, so the model must see the close-the-slice
              // instruction either way. A missing API leaves the note path only
              // (never emulated, never an LLM call from this plugin).
              if (
                config.session.autoCompact &&
                compactSession !== undefined &&
                !state.autoCompactionRequested &&
                !compactionLimitReached(config, state.compactions)
              ) {
                state.autoCompactionRequested = true
                state.compactionRequests += 1
                persistNeeded = true
                try {
                  const request = compactSession({ sessionID })
                  void Promise.resolve(request).catch((error) => {
                    state!.errors += 1
                    warn(`auto-compaction request failed: ${errorMessage(error)}`)
                  })
                } catch (error) {
                  state.errors += 1
                  warn(`auto-compaction request failed: ${errorMessage(error)}`)
                }
              }
              parts.push(reminderText(locale, band, config))
              level = band
              sessionPart = true
            }
            // Confirmed note first: only `session.compaction.ended` raises
            // `pendingConfirmed`, so the number and the limit are facts even if the
            // event stream died after the event arrived. Otherwise an attempt note
            // goes out without a number and without a limit claim.
            const confirmedNote = state.pendingConfirmed > 0
            const tentativeNote = !confirmedNote && state.tentative
            if (confirmedNote) {
              parts.push(compactionText(locale, state.pendingConfirmed, config))
              deliveredCompactions = state.pendingConfirmed
              sessionPart = true
            } else if (tentativeNote) {
              parts.push(tentativeCompactionText(locale))
              sessionPart = true
            }
            sessionNote = confirmedNote || tentativeNote
          }
          // Cost telemetry is its own policy: the note is delivered even when the
          // prompt/compaction guard is disabled, gated only by `costGuard.enabled`.
          // Re-check the trigger at delivery: a transient cold miss may have grown
          // a cache read by now, in which case the pending note is dropped and the
          // one-shot is not spent.
          let costPending = state.pendingCostNote && config.costGuard.enabled
          const coldMisses: SessionColdMisses = {
            count: state.usage.coldMissCount,
            inputTokens: state.usage.coldMissInputTokens,
            costUsd: state.usage.coldMissCostUsd,
          }
          if (costPending && !coldMissLimitReached(config.costGuard, coldMisses)) {
            state.pendingCostNote = false
            state.costNoteWarned = false
            costPending = false
          }
          if (costPending) parts.push(costNoteText(locale, coldMisses))
          if (parts.length === 0) {
            if (persistNeeded) requestPersist(sessionID)
            return
          }
          input.system.push(...parts.map((text) => ({ type: "text" as const, text })))
          // Marks move only after the reminder was actually delivered to the
          // request: a host whose `system` array rejects the push (frozen/foreign
          // array) must not lose the note for this level forever.
          if (config.session.enabled) {
            state.band = level
            if (deliveredCompactions > 0) state.pendingConfirmed = 0
            if (sessionNote) state.tentative = false
            if (hardPending) {
              state.hardStopWarned = true
              state.pendingHardStop = false
              persistNeeded = true
            }
          }
          if (auditPending) state.pendingAuditBudget = false
          if (costPending) state.pendingCostNote = false
          if (sessionOutputPending) state.pendingSessionOutputNote = false
          for (const tool of advisoryPending) state.pendingAdvisoryTools.delete(tool)
          if (stubReadPending) state.pendingStubReadNote = false
          state.reminders += parts.length
          if (persistNeeded) requestPersist(sessionID)
          // One journal event per delivered request, not per part: the fact is
          // "a reminder went out at this level", not "two strings were pushed".
          // Only a real session-band/compaction part is a reminder fact; a
          // cost-note-only or audit-only delivery is not.
          if (sessionPart) {
            void journal?.append(sessionID, {
              kind: "reminder",
              band: state.band,
              ...(deliveredCompactions > 0 ? { compactionCount: deliveredCompactions } : {}),
            })
          }
          // The cold-miss fact is journaled separately: counts and spend only,
          // never prompt text or paths.
          if (costPending) {
            void journal?.append(sessionID, {
              kind: "cost-note",
              coldMisses: Math.round(coldMisses.count),
              coldMissInputTokens: Math.round(coldMisses.inputTokens),
              coldMissCostMicroUsd: Math.round(coldMisses.costUsd * 1_000_000),
            })
          }
        } catch {
          if (state !== undefined) state.errors += 1
          if (persistNeeded) requestPersist(sessionID)
        }
      }),
    )

    // `session.compaction` is registered on every host: the hook sees every attempt,
    // so the counters keep moving even when the event stream is absent or dies. The
    // hook only records a tentative attempt — `compactions` grows on
    // `session.compaction.ended` (event hosts), and only that count raises the limit.
    registrations.push(
      await ctx.session.hook("compaction", async (input) => {
        const payload = input as { sessionID?: unknown } | null | undefined
        if (payload === null || payload === undefined) return
        const sessionID = payload.sessionID
        if (typeof sessionID !== "string" || sessionID === "") {
          unkeyedCalls += 1
          return
        }
        if (deletedSessions.has(sessionID)) return
        let state: MutableCounters | undefined
        try {
          await loadForHook(sessionID)
          state = stateFor(sessionID)
          state.compactionAttempts += 1
          // Tentative: the nearest primary after an attempt gets an attempt note even
          // when the terminal event is delayed. Never touches `compactions` or a
          // confirmed note that is still waiting for delivery.
          state.tentative = true
          requestPersist(sessionID)
        } catch {
          if (state !== undefined) state.errors += 1
        }
      }),
    )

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
          registrations.push(
            await ctx.tool.hook("execute.before", async (input) => {
              const payload = input as { sessionID?: unknown; tool?: unknown; input?: unknown } | null | undefined
              if (payload === null || payload === undefined) return
              const sessionID = payload.sessionID
              if (typeof sessionID !== "string" || sessionID === "") {
                unkeyedCalls += 1
                return
              }
              if (deletedSessions.has(sessionID)) return
              await loadForHook(sessionID)
              const state = states.get(sessionID)
              if (state === undefined) return
              const coldLimit =
                config.costGuard.enabled &&
                coldMissLimitReached(config.costGuard, {
                  count: state.usage.coldMissCount,
                  costUsd: state.usage.coldMissCostUsd,
                })
              // Any member of an over-budget slice is blocked, not only the
              // session whose own context crossed the threshold.
              const sliceArmed =
                hardStopConfigured &&
                config.session.hardPromptTokens > 0 &&
                ((await slicePromptTokens(sessionID)) ?? 0) >= config.session.hardPromptTokens
              const hardArmed = hardStopConfigured && (state.budgetStop || coldLimit || sliceArmed)
              const outputStop = state.sessionOutputStop
              if (!hardArmed && !outputStop) return
              const tool = String(payload.tool ?? "")
              // Only an absolute path needs the session's current directory; a
              // relative artifact path is decided by its shape alone. A read-only
              // tool without a path never triggers the lookup.
              const candidatePath = toolInputPath(payload.input)
              const location =
                candidatePath !== undefined && isAbsoluteToolPath(candidatePath)
                  ? await hardStopLocationFor(sessionID)
                  : { directory: setupLocation, known: true }
              const decision = classifyHardStopTool(tool, payload.input, location.directory, mcpServers, location.known)
              if (decision.action === "allow") {
                // Fail-open by contract: a write whose destination cannot be
                // determined is allowed, but the degraded decision is counted
                // only while the hard stop itself is armed (an output stop is a
                // different policy and must not inflate `hardStopUnknown`).
                if (decision.unknownPath && hardArmed) {
                  state.hardStopUnknown += 1
                  requestPersist(sessionID)
                }
                return
              }
              state.blockedTools += 1
              if (outputStop) state.sessionOutputBlocked += 1
              requestPersist(sessionID)
              throw new Error(
                hardArmed
                  ? hardStopBlockText(locale, decision.tool, config.session.hardStopMode)
                  : sessionOutputBlockText(locale, decision.tool),
              )
            }),
          )
          if (hardStopConfigured) hardStopEnforced = true
          if (sessionOutputStopConfigured) sessionOutputStopEnforced = true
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
      registrations.push(
        await ctx.tool.hook("execute.after", async (input) => {
          const payload = input as { sessionID?: unknown; agent?: unknown; input?: unknown } | null | undefined
          if (payload === null || payload === undefined) return
          const sessionID = payload.sessionID
          if (typeof sessionID !== "string" || sessionID === "") {
            unkeyedCalls += 1
            return
          }
          if (deletedSessions.has(sessionID)) return
          let state: MutableCounters | undefined
          try {
            await loadForHook(sessionID)
            state = stateFor(sessionID)
            state.toolCalls += 1
            // Soft auditor budget: one pending note per session, delivered on the
            // next context request. The counter keeps moving; nothing is blocked.
            const agent = typeof payload.agent === "string" ? normalizeAuditAgent(payload.agent) : ""
            if (
              config.auditBudget.enabled &&
              !state.auditBudgetWarned &&
              auditAgents.has(agent) &&
              state.toolCalls >= config.auditBudget.softToolCalls
            ) {
              state.auditBudgetWarned = true
              state.pendingAuditBudget = true
            }
            const rawName = String(input.tool).trim().toLowerCase()
            const name = normalizeToolName(rawName)
            state.toolCallsByTool[name] = (state.toolCallsByTool[name] ?? 0) + 1
            state.toolOutputsCappedByTool[name] ??= 0
            // New metrics own an entry for every called tool, even a failed one
            // (zero characters); only completed results add length below.
            state.toolOutputCharsByTool[name] ??= 0
            state.toolInputCharsByTool[name] ??= 0
            if (input.status !== "completed") return

            const result = input.result as {
              content?: string | ReadonlyArray<ToolContent>
              metadata?: Record<string, unknown>
            }
            // One normalized string for the file, the head and the counters: a lone
            // surrogate would otherwise be replaced by U+FFFD on disk only.
            const text = wellFormed(toolResultText(result.content))

            // C1: every completed tool result counts, capped or not. Input
            // characters are counted when the payload carries arguments.
            state.toolOutputChars = addSaturated(state.toolOutputChars, text.length)
            state.toolOutputCharsByTool[name] = addSaturated(state.toolOutputCharsByTool[name] ?? 0, text.length)
            const inputChars = toolInputChars(payload.input)
            if (inputChars !== undefined) {
              state.toolInputCharsByTool[name] = addSaturated(state.toolInputCharsByTool[name] ?? 0, inputChars)
            }
            // C1 counters are persisted for a reload (`sessionMode: "stop"` is
            // sticky): coalesced within the tick, serialized per session.
            requestPersist(sessionID)

            // C5: a `read` that opens a path this guard capped is a stub read-back.
            // Without a path in the after payload detection is impossible; the
            // counter stays untouched (fail-open, not verified) — no path is invented.
            if (name === "read") {
              const source = cappedPathReadBack(state, payload.input)
              if (source !== undefined) {
                state.stubReads = addSaturated(state.stubReads, 1)
                state.stubReadByTool[source] = addSaturated(state.stubReadByTool[source] ?? 0, 1)
                if (!state.stubReadNoteWarned) {
                  state.stubReadNoteWarned = true
                  state.pendingStubReadNote = true
                }
              }
            }

            // C1: the session output budget is evaluated on the cumulative count;
            // the note is one-shot and the stop flag is sticky.
            if (sessionOutputConfigured && !state.sessionOutputStop && state.toolOutputChars >= maxCharsPerSession) {
              if (!state.sessionOutputNoteWarned) {
                state.sessionOutputNoteWarned = true
                state.pendingSessionOutputNote = true
              }
              if (sessionOutputMode === "stop") state.sessionOutputStop = true
            }

            // C2: protected tools are measured, never capped; one advisory per
            // tool per session, delivered on the next context request.
            if (advisoryConfigured && ADVISORY_TOOLS.has(name) && text.length > advisoryChars) {
              if ((state.toolOutputAdvisoryByTool[name] ?? 0) === 0) {
                state.toolOutputAdvisoryByTool[name] = 1
                state.toolOutputAdvisories += 1
                state.pendingAdvisoryTools.add(name)
              }
            }

            if (!outputGuardEnabled || outputRoot === undefined) return
            // The kit's own tools are checked on the raw name too: a namespace-less
            // config entry (`session_stats`) must not turn one into a capped tool, and
            // the segment list is enforced here as well so a hand-built config cannot
            // skip the parser.
            if (isProtectedTool(rawName) || isProtectedTool(name) || KIT_TOOL_NAMES.has(name)) {
              return
            }
            if (!matchesConfiguredTool(name, rawName, config.toolOutput.tools)) return
            if (text.length <= config.toolOutput.maxChars) return

            const head = headOf(text, config.toolOutput.headChars)
            const root = outputRoot
            const writeOnce = async (): Promise<string> => {
              const directory = await sessionOutputDirectory(root, sessionID, sessionDirectories, runtime)
              boundSessionDirectories()
              return await writeCappedOutput(directory, text)
            }
            let written: string
            try {
              written = await writeOnce()
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
                state.errors += 1
                return
              }
              // The cached session directory (or the root itself) was removed outside
              // the plugin (`%TEMP%` cleanup): drop the stale path and retry once.
              sessionDirectories.delete(sessionID)
              try {
                written = await writeOnce()
              } catch {
                state.errors += 1
                return
              }
            }
            const stub = cappedStub(head, text, written)
            // Capping must shrink the context: a stub at least as long as the text
            // would make the guard itself the problem, so the file is removed and the
            // result stays untouched.
            if (stub.length >= text.length) {
              await removeFileQuietly(written)
              return
            }
            // Assign, then verify: a host may hand out a frozen/readonly result. An
            // unapplied stub leaves an orphaned file, so it is removed and the result
            // is left exactly as it came.
            const original = result.content
            const replacement = cappedContent(original as string | ReadonlyArray<ToolContent>, stub)
            try {
              result.content = replacement
              if (result.content !== replacement) throw new Error("tool result content is readonly")
              result.metadata = {
                ...(result.metadata ?? {}),
                toolOutputGuard: { chars: text.length, path: written },
              }
            } catch {
              try {
                result.content = original
              } catch {
                // frozen object: there is nothing to restore
              }
              await removeFileQuietly(written)
              state.errors += 1
              return
            }
            state.outputsCapped += 1
            state.toolOutputsCappedByTool[name] = (state.toolOutputsCappedByTool[name] ?? 0) + 1
            state.outputCharsSaved += Math.max(0, text.length - stub.length)
            rememberCappedPath(state, written, name)
          } catch {
            if (state !== undefined) state.errors += 1
          }
        }),
      )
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
    eventLive = false
    compactionSource = "hook"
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
    await flushStates()
    sessionDirectories.clear()
    states.clear()
    loadedSessions.clear()
    deletedSessions.clear()
    deletedOrder.length = 0
    evictedSessionIDs.clear()
    evictedSessionOrder.length = 0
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
    sessionOutputStopEnforced,
    compactionSource,
    eventLive,
    streamFailures,
    unkeyedCalls,
  })

  return {
    available,
    config,
    cleanup,
    guard,
    ensureLoaded,
    flush: flushStates,
    slice: sliceView,
    hardStop: () => ({ mode: config.session.hardStopMode, enforced: hardStopEnforced }),
    autoCompact: () => ({ enabled: config.session.autoCompact, available: compactSession !== undefined }),
    persistence: () => ({ available: persistenceAvailable }),
    ...(costPolicy === undefined ? {} : { costPolicy }),
    tracked: (sessionID) => states.has(sessionID),
    memory: () => ({
      maxSessions: memoryBounds.maxSessions,
      trackedSessions: states.size,
      evictedSessions,
      maxMessagesPerSession: memoryBounds.maxMessagesPerSession,
      maxDeletedSessions: memoryBounds.maxDeletedSessions,
      deletedSessions: deletedSessions.size,
      loadedSessions: loadedSessions.size,
      maxLoadedSessions: memoryBounds.maxLoadedSessions,
      sessionDirectories: sessionDirectories.size,
      maxSessionDirectories: memoryBounds.maxSessionDirectories,
    }),
    stats: (sessionID: string): SessionBudgetCounters => {
      const state = states.get(sessionID)
      if (state === undefined) {
        return emptyCounters(sessionID, compactionSource)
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
        compactionAttempts: state.compactionAttempts,
        compactionFailures: state.compactionFailures,
        compactionSource,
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
        blockedTools: state.blockedTools,
        hardStopUnknown: state.hardStopUnknown,
        compactionRequests: state.compactionRequests,
        estimatePartial: state.estimatePartial,
        persisted: state.persisted,
        instanceCount: state.instances.size,
        partial: !persistenceAvailable || state.partial,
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
