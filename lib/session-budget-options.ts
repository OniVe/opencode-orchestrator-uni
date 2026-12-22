/**
 * session-budget-options — the configuration surface of the session protocol.
 *
 * The option types, defaults, the fail-open `readSessionBudgetOptions` parser,
 * the protected/kit tool policy, and the prompt/token estimators live here.
 * `session-budget` keeps the runtime hooks and re-exports this module's public
 * names, so every existing import from `lib/session-budget` keeps working.
 */
import { asRecord } from "./util"

/**
 * How a reached hard slice budget is handled: `note` keeps the v0.9 behaviour
 * (one tail system note on the next context, tools stay usable); `block` also
 * refuses expensive tool calls until the slice is closed; `handoff` is `block`
 * with a stronger note.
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
 * How a reached session output budget is handled: `note` queues one tail system
 * note on the next context and keeps every tool usable; `stop` additionally
 * refuses expensive tools
 * through the same `tool.execute.before` policy as the hard stop (`orch_uni.*`,
 * `question` and artifact writes stay available). `stop` is opt-in.
 */
export type SessionOutputMode = "note" | "stop"

/**
 * How the next compaction is satisfied: `handoff` (default) writes a fresh
 * handoff/state checkpoint as the host compaction summary and keeps the session;
 * `native` leaves the host's lossy summary untouched (the v0.11.1 behaviour).
 */
export type SessionCompactionTransfer = "handoff" | "native"

/** Session guard defaults: 150k soft prompt tokens, a 200k hard stop, at most one lossy compaction. */
export const DEFAULT_SESSION_GUARD = {
  enabled: true,
  promptTokensSoft: 150_000,
  hardPromptTokens: 200_000,
  maxCompactions: 1,
  compactionTransfer: "handoff",
  hardStopMode: "note",
  /** `slice` (default) sums root + indexed descendants; `session` keeps per-session accounting. */
  scope: "slice",
  /** Request one host compaction when the soft band is first crossed; opt-in (no API → note only). */
  autoCompact: false,
} as const

/**
 * Tool-output guard defaults: cap read-only text tools at 20k chars (4k head
 * kept), count every completed tool result against a session budget of
 * 2,000,000 chars (`maxCharsPerSession`; `0` disables) that queues one advisory
 * note when reached, and warn once per protected tool whose output exceeds 50k
 * chars. `grep`/`websearch` are capped by default; `read`, `execute` and
 * `subagent` stay protected and only receive the advisory.
 */
export const DEFAULT_TOOL_OUTPUT_GUARD = {
  enabled: true,
  maxChars: 20_000,
  headChars: 4_000,
  maxCharsPerSession: 2_000_000,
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
  /** `handoff` (default) transfers a fresh checkpoint; `native` keeps the host summary. */
  readonly compactionTransfer: SessionCompactionTransfer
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
   * Cumulative completed-output characters after which the session budget fires
   * one advisory note (`sessionMode: "note"`). Default 2,000,000; `0` disables.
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

export const DEFAULT_CONFIG: SessionBudgetConfig = {
  session: DEFAULT_SESSION_GUARD,
  toolOutput: DEFAULT_TOOL_OUTPUT_GUARD,
  auditBudget: DEFAULT_AUDIT_BUDGET,
  costGuard: DEFAULT_COST_GUARD,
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

export type Warn = (message: string) => void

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
export const KIT_TOOL_NAMES: ReadonlySet<string> = new Set([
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
export function normalizeToolName(value: string): string {
  const lower = value.trim().toLowerCase()
  const dot = lower.lastIndexOf(".")
  return dot === -1 ? lower : lower.slice(dot + 1)
}

export function isProtectedTool(name: string): boolean {
  return PROTECTED_TOOLS.has(name) || name.startsWith("orch_uni")
}

/**
 * Audit agent ids may arrive with the legacy `audit-` prefix and/or the role's
 * `-d` suffix. Both the configured list and the runtime `agent` field go through
 * the same normal form.
 */
export function normalizeAuditAgent(value: string): string {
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

/** `options.sessionGuard.compactionTransfer`: `handoff` (default) or `native`. */
function readCompactionTransfer(value: unknown, warn: Warn): SessionCompactionTransfer {
  if (value === undefined) return DEFAULT_SESSION_GUARD.compactionTransfer
  if (value === "handoff" || value === "native") return value
  warn(
    `options.sessionGuard.compactionTransfer: expected handoff|native, got ${safeJson(value)}, ` +
      `using ${DEFAULT_SESSION_GUARD.compactionTransfer}`,
  )
  return DEFAULT_SESSION_GUARD.compactionTransfer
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
    compactionTransfer: readCompactionTransfer(sessionRaw?.compactionTransfer, warn),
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

export function countChars(value: unknown, seen: Set<object>): number {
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
