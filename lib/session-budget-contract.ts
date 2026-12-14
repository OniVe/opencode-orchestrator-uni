/**
 * session-budget-contract — the public runtime contract of the session guard
 * and the environment the extracted hooks/consumer share.
 *
 * Extracted from `session-budget` (W8c) without behaviour changes. The public
 * interfaces (`SessionBudgetGuard`, `SessionBudgetReport`, `SessionBudget`,
 * `SessionBudgetRuntime`, the cost/hard-stop views) are defined here and
 * re-exported by `session-budget`, so every existing import keeps working.
 * The wiring objects (`SessionGuardFlags`, `SessionGuardEnv`) are internal:
 * they replace the closure variables the monolithic factory used to capture
 * when the hook bodies move into their own modules.
 *
 * Dependency direction: this module imports the extracted leaves only
 * (`options`, `state`, `store`, `host`, `event-journal`, `locale`); the hooks,
 * the compaction consumer and `session-budget` import it, never the reverse.
 */
import type { Plugin } from "@opencode/plugin"
import type { EventJournal } from "./event-journal"
import type { Locale } from "./locale"
import type { SessionCompactLike, SessionGetLike } from "./session-budget-host"
import type { SessionBudgetConfig, SessionOutputMode } from "./session-budget-options"
import type { CompactionSource, SessionBudgetCounters } from "./session-budget-state"
import type {
  SessionBudgetMemory,
  SessionBudgetMemoryBounds,
  SessionSlice,
  SessionStateStore,
  SessionTreeLookup,
} from "./session-budget-store"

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
  readonly mode: SessionBudgetConfig["session"]["hardStopMode"]
  /** `true` only when the `tool.execute.before` hook is registered and can refuse a call. */
  readonly enforced: boolean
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

/**
 * Mutable wiring flags of one guard instance. They used to be closure
 * variables of `createSessionBudget`; the extracted hooks/consumer share them
 * through this object. `session-budget` maps them into `guard()`.
 */
export interface SessionGuardFlags {
  compactionSource: CompactionSource
  eventLive: boolean
  streamFailures: number
  /** Hook calls without a usable `sessionID`; dropped, never bucketed under `""`. */
  unkeyedCalls: number
  /** `true` only after a successful `tool.execute.before` registration. */
  hardStopEnforced: boolean
  /** `true` only when the same hook can refuse calls under the session output stop. */
  sessionOutputStopEnforced: boolean
}

/**
 * Everything the extracted hook bodies captured from `createSessionBudget`.
 * Derived policy flags are computed once at setup and are read-only here; the
 * live wiring flags stay mutable through `flags`.
 */
export interface SessionGuardEnv {
  readonly config: SessionBudgetConfig
  readonly locale: Locale
  readonly warn: (message: string) => void
  readonly store: SessionStateStore
  readonly flags: SessionGuardFlags
  /** Persisted protocol journal; absent in isolation and in older tests. */
  readonly journal?: EventJournal
  readonly runtime: SessionBudgetRuntime
  /** Runtime cost policy: warnings only, the request model is never rewritten. */
  readonly costPolicy?: CostPolicyView
  readonly costPolicyAllowed: ReadonlySet<string>
  readonly auditAgents: ReadonlySet<string>
  /** Cumulative session fallback (`ctx.session.get`) used only at a terminal event. */
  readonly sessionGet?: SessionGetLike
  readonly sessionGetTimeoutMs: number
  /** Host compaction API (`ctx.session.compact`); a missing API leaves the note path only. */
  readonly compactSession?: SessionCompactLike
  /** Setup location: fail-open fallback when the session directory cannot be read. */
  readonly setupLocation: string
  /** Current session directory for hard-stop artifact and handoff-transfer checks. */
  readonly sessionLocationFor: (sessionID: string) => Promise<{ directory: string; known: boolean }>
  readonly warnLocationLookupOnce: (message: string) => void
  /** Normalized MCP server prefixes for hard-stop classification (best-effort). */
  readonly mcpServers: readonly string[]
  /** `block`/`handoff` are opt-in: nothing extra is wired for the default `note`. */
  readonly hardStopConfigured: boolean
  /** Handoff-backed compaction is the default (`compactionTransfer: "handoff"`). */
  readonly handoffTransferConfigured: boolean
  readonly sessionOutputConfigured: boolean
  /** Protected-tool advisory is independent of capping and of the session budget. */
  readonly advisoryConfigured: boolean
  /** A before-hook is needed by the hard stop and by a session-output `stop`. */
  readonly blockingConfigured: boolean
  readonly maxCharsPerSession: number
  readonly advisoryChars: number
  readonly sessionOutputMode: SessionOutputMode
  /** Capping needs a tool hook, a private root and at least one tool to cap. */
  readonly outputGuardEnabled: boolean
  readonly outputRoot: string | undefined
}
