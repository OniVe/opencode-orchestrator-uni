/**
 * session-budget-hooks — the request/tool hook bodies of the session protocol.
 *
 * Extracted from `session-budget` (W8c) without behaviour changes: the
 * `session.context` reminder/auto-compaction hook, the opt-in
 * `tool.execute.before` hard-stop/session-output refusal hook and the
 * `tool.execute.after` capping/accounting hook live here. The module receives
 * the shared `SessionGuardEnv` (state store, flags, derived policy, journal,
 * host lookups) from `createSessionBudget`; it imports only the extracted
 * leaves, so the dependency graph stays acyclic.
 */
import path from "node:path"
import { appendContextNotes } from "./context-notes"
import type { SessionGuardEnv } from "./session-budget-contract"
import {
  ADVISORY_TOOLS,
  classifyHardStopTool,
  isAbsoluteToolPath,
  isHardStopWriterTool,
  toolInputPath,
} from "./session-budget-hardstop"
import {
  coldMissLimitReached,
  compactionLimitReached,
  countChars,
  estimateTokens,
  estimateToolsTokens,
  isProtectedTool,
  KIT_TOOL_NAMES,
  normalizeAuditAgent,
  normalizeToolName,
} from "./session-budget-options"
import type { MutableCounters, SessionColdMisses } from "./session-budget-state"
import {
  advisoryText,
  auditBudgetText,
  compactionText,
  costNoteText,
  handoffCompactionText,
  hardStopBlockText,
  hardStopText,
  reminderText,
  sessionOutputBlockText,
  sessionOutputText,
  stubReadText,
  tentativeCompactionText,
} from "./session-budget-text"
import {
  boundSessionDirectories,
  cappedContent,
  cappedStub,
  headOf,
  removeFileQuietly,
  sessionOutputDirectory,
  type ToolContent,
  toolResultText,
  wellFormed,
  writeCappedOutput,
} from "./session-budget-tool-output"
import { addSaturated, errorMessage } from "./util"
import { decideEditOnDisk } from "./write-guard"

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

/** Minimal structural view of the host `session.context` input used by the hook. */
interface ContextHookInput {
  readonly sessionID?: unknown
  readonly agent?: string
  readonly model?: unknown
  system: { readonly type: "text"; readonly text: string }[]
  messages?: unknown
  tools?: unknown
}

/** Minimal structural view of the host `tool.execute.before` input used by the hook. */
interface ExecuteBeforeInput {
  readonly sessionID?: unknown
  readonly tool?: unknown
  readonly input?: unknown
}

/** Minimal structural view of the host `tool.execute.after` input used by the hook. */
interface ExecuteAfterInput {
  readonly sessionID?: unknown
  readonly agent?: string
  readonly tool?: unknown
  readonly input?: unknown
  readonly status?: string
  readonly result?: {
    content?: string | ReadonlyArray<ToolContent>
    metadata?: Record<string, unknown>
  }
}

/**
 * `session.context`: estimate the prompt, keep the counters, deliver the
 * one-shot notes/reminders as one transient tail `role:"system"` message on
 * `messages` (the `system` parts stay untouched for prefix caching; a legacy
 * host without `messages` falls back to a `system` part) and, on the first
 * soft-band crossing, ask the host for one compaction. The body is the
 * pre-extraction hook verbatim; only the captured closure variables are now
 * read from `env`.
 */
export function createContextHook(env: SessionGuardEnv): (input: ContextHookInput) => Promise<void> {
  const { config, locale, warn, store, flags, journal } = env
  return async (input) => {
    const payload = input as { sessionID?: unknown } | null | undefined
    if (payload === null || payload === undefined) return
    const sessionID = payload.sessionID
    if (typeof sessionID !== "string" || sessionID === "") {
      flags.unkeyedCalls += 1
      return
    }
    if (store.deletedSessions.has(sessionID)) return
    let state: MutableCounters | undefined
    /** A stored field changed in this request; only then is a write queued. */
    let persistNeeded = false
    try {
      await store.loadForHook(sessionID)
      state = store.stateFor(sessionID)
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
      if (env.costPolicy?.enabled) {
        const agent = typeof input.agent === "string" ? input.agent.trim().toLowerCase() : ""
        const model = input.model as { readonly variant?: unknown } | undefined
        const variant = typeof model?.variant === "string" ? model.variant.trim().toLowerCase() : undefined
        if (
          agent !== "" &&
          variant === "max" &&
          !env.costPolicyAllowed.has(agent) &&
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
      const sessionOutputDeliver = sessionOutputPending && env.sessionOutputConfigured
      if (sessionOutputDeliver) {
        parts.push(
          sessionOutputText(
            locale,
            state.toolOutputChars,
            env.maxCharsPerSession,
            env.sessionOutputMode,
            flags.sessionOutputStopEnforced,
          ),
        )
      }
      if (sessionOutputPending && !env.sessionOutputConfigured) {
        // The budget is disabled (maxCharsPerSession 0/unconfigured) after a
        // reload: drop the stale latch instead of delivering a zero-limit note.
        state.pendingSessionOutputNote = false
        persistNeeded = true
      }
      const advisoryPending = [...state.pendingAdvisoryTools]
      for (const tool of advisoryPending) {
        parts.push(
          advisoryText(locale, tool, state.toolOutputCharsByTool[tool] ?? env.advisoryChars, env.advisoryChars),
        )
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
        const slicePrompt = await store.slicePromptTokens(sessionID)
        const budgetTokens = slicePrompt?.tokens ?? tokens
        if (config.session.hardPromptTokens > 0 && budgetTokens >= config.session.hardPromptTokens) {
          if (!state.budgetStop) persistNeeded = true
          state.budgetStop = true
          if (!state.hardStopWarned && !state.pendingHardStop) persistNeeded = true
          if (!state.hardStopWarned) state.pendingHardStop = true
        }
        hardPending = state.pendingHardStop
        if (hardPending) {
          parts.push(
            hardStopText(
              locale,
              config.session.hardPromptTokens,
              config.session.hardStopMode,
              flags.hardStopEnforced,
              env.handoffTransferConfigured,
            ),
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
            env.compactSession !== undefined &&
            !state.autoCompactionRequested &&
            !compactionLimitReached(config, state.compactions)
          ) {
            state.autoCompactionRequested = true
            state.compactionRequests += 1
            persistNeeded = true
            try {
              const request = env.compactSession({ sessionID })
              void Promise.resolve(request).catch((error) => {
                state!.errors += 1
                warn(`auto-compaction request failed: ${errorMessage(error)}`)
              })
            } catch (error) {
              state.errors += 1
              warn(`auto-compaction request failed: ${errorMessage(error)}`)
            }
          }
          parts.push(reminderText(locale, band, config, env.handoffTransferConfigured))
          level = band
          sessionPart = true
        }
        // Confirmed note first: only `session.compaction.ended` raises
        // `pendingConfirmed`, so the number and the limit are facts even if the
        // event stream died after the event arrived. Otherwise an attempt note
        // goes out without a number and without a limit claim.
        // The handoff note may promise a same-session continuation only
        // when no refusal hook is currently blocking tools. A cold-miss/cost
        // stop, a re-armed prompt budget and the session-output stop are
        // separate signals after the handoff reset; note mode (no
        // before-hook) never claims that tools are blocked.
        const coldLimit =
          config.costGuard.enabled &&
          coldMissLimitReached(config.costGuard, {
            count: state.usage.coldMissCount,
            costUsd: state.usage.coldMissCostUsd,
          })
        const sliceArmed =
          env.hardStopConfigured &&
          config.session.hardPromptTokens > 0 &&
          budgetTokens >= config.session.hardPromptTokens
        const promptBlocked = flags.hardStopEnforced && (state.budgetStop || coldLimit || sliceArmed)
        const outputBlocked = flags.sessionOutputStopEnforced && state.sessionOutputStop
        const toolsBlocked = promptBlocked || outputBlocked
        const handoffPending = state.pendingHandoffNote
        if (handoffPending !== undefined) {
          parts.push(
            handoffCompactionText(
              locale,
              handoffPending.path,
              handoffPending.chars,
              state.handoffCompactions,
              state.compactions,
              config.session.maxCompactions,
              handoffPending.truncated,
              handoffPending.truncatedPath,
              toolsBlocked,
            ),
          )
          sessionPart = true
        }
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
        if (persistNeeded) store.requestPersist(sessionID)
        return
      }
      appendContextNotes(input, parts)
      // Marks move only after the reminder was actually delivered to the
      // request: a host whose `messages` (or legacy `system`) array rejects the
      // push (frozen/foreign array) must not lose the note for this level
      // forever. Notes ride as one transient tail `role:"system"` message on
      // `messages`, so the system prompt prefix, tools and history stay
      // cacheable.
      if (config.session.enabled) {
        state.band = level
        if (deliveredCompactions > 0) state.pendingConfirmed = 0
        if (state.pendingHandoffNote !== undefined) state.pendingHandoffNote = undefined
        if (sessionNote) state.tentative = false
        if (hardPending) {
          state.hardStopWarned = true
          state.pendingHardStop = false
          persistNeeded = true
        }
      }
      if (auditPending) state.pendingAuditBudget = false
      if (costPending) state.pendingCostNote = false
      if (sessionOutputDeliver) {
        state.pendingSessionOutputNote = false
        persistNeeded = true
      }
      for (const tool of advisoryPending) state.pendingAdvisoryTools.delete(tool)
      if (stubReadPending) state.pendingStubReadNote = false
      state.reminders += parts.length
      if (persistNeeded) store.requestPersist(sessionID)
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
      if (persistNeeded) store.requestPersist(sessionID)
    }
  }
}

/**
 * `tool.execute.before`: the opt-in hard-stop/session-output refusal. One hook
 * decides per call because a threshold can only be known at request time. The
 * body is the pre-extraction hook verbatim; `runtime` is unused here but kept
 * in the shared env type.
 */
export function createExecuteBeforeHook(env: SessionGuardEnv): (input: ExecuteBeforeInput) => Promise<void> {
  const { config, locale, store, flags, warnLocationLookupOnce } = env
  return async (input) => {
    const payload = input as { sessionID?: unknown; tool?: unknown; input?: unknown } | null | undefined
    if (payload === null || payload === undefined) return
    const sessionID = payload.sessionID
    if (typeof sessionID !== "string" || sessionID === "") {
      flags.unkeyedCalls += 1
      return
    }
    if (store.deletedSessions.has(sessionID)) return
    await store.loadForHook(sessionID)
    const state = store.states.get(sessionID)
    if (state === undefined) return
    const coldLimit =
      config.costGuard.enabled &&
      coldMissLimitReached(config.costGuard, {
        count: state.usage.coldMissCount,
        costUsd: state.usage.coldMissCostUsd,
      })
    // Any member of an over-budget slice is blocked, not only the
    // session whose own context crossed the threshold.
    const slicePrompt = env.hardStopConfigured ? await store.slicePromptTokens(sessionID) : undefined
    const sliceArmed =
      env.hardStopConfigured &&
      config.session.hardPromptTokens > 0 &&
      (slicePrompt?.tokens ?? 0) >= config.session.hardPromptTokens
    // An unknown slice member contributes zero to the sum: the slice
    // is partial, and an allow based on that sum is a degraded
    // fail-open decision, counted instead of being presented as a
    // measured zero.
    if (env.hardStopConfigured && slicePrompt !== undefined && slicePrompt.unknown.length > 0 && !sliceArmed) {
      state.hardStopUnknown += 1
      store.requestPersist(sessionID)
    }
    const hardArmed = env.hardStopConfigured && (state.budgetStop || coldLimit || sliceArmed)
    const outputStop = state.sessionOutputStop
    if (!hardArmed && !outputStop) return
    const tool = String(payload.tool ?? "")
    const candidatePath = toolInputPath(payload.input)
    const absolutePath = candidatePath !== undefined && isAbsoluteToolPath(candidatePath)
    // Only a path-bearing call needs the session's current directory; a
    // call without a path, a kit tool and `question` never trigger the
    // lookup. For a relative path the first classification only needs
    // the artifact shape; the current directory is read below when the
    // write guard's realpath check needs it.
    let location = absolutePath
      ? await env.sessionLocationFor(sessionID)
      : { directory: env.setupLocation, known: true }
    let decision = classifyHardStopTool(tool, payload.input, location.directory, env.mcpServers, location.known)
    if (decision.action === "allow") {
      // A lexical artifact path is not enough for a path-bearing
      // writer: `reports/link -> src` resolves outside the artifact
      // root. The write guard's realpath check (bounded, A6) is
      // inherited here, so the hard stop cannot be bypassed by a
      // junction. Kit tools, `question`, read-only calls without a
      // path and a failed location lookup keep the documented
      // fail-open path.
      const rawTool = tool.trim().toLowerCase()
      const kitTool = rawTool.startsWith("orch_uni") || normalizeToolName(rawTool).startsWith("orch_uni")
      const pathBearingWrite =
        candidatePath !== undefined &&
        !kitTool &&
        rawTool !== "question" &&
        (isHardStopWriterTool(tool) || decision.unknownPath === false)
      // A relative artifact path is resolved by the host against the
      // session's **current** directory, not the setup one (N2): while
      // the hard stop itself is armed, re-read the location so the
      // decision and the realpath guard check the same root the write
      // will land in. An output stop alone never pays this lookup
      // (N4): it is a different policy, so a relative write keeps the
      // setup-root classification. A host without `session.get` keeps
      // the previous setup-root behaviour (the write guard's own
      // fallback); a failed lookup is fail-open (`known: false`),
      // exactly like an absolute path, and the degraded relative
      // allow is counted in `hardStopUnknown`.
      if (hardArmed && pathBearingWrite && !absolutePath && env.sessionGet !== undefined) {
        location = await env.sessionLocationFor(sessionID)
        decision = classifyHardStopTool(tool, payload.input, location.directory, env.mcpServers, location.known)
      }
      if (decision.action === "allow") {
        if (hardArmed && location.known && pathBearingWrite) {
          const onDisk = await decideEditOnDisk(candidatePath, location.directory, process.platform, {
            warn: warnLocationLookupOnce,
          })
          if (onDisk === "deny") {
            state.blockedTools += 1
            state.hardStopUnknown += 1
            store.requestPersist(sessionID)
            throw new Error(
              hardStopBlockText(locale, decision.tool, config.session.hardStopMode, env.handoffTransferConfigured),
            )
          }
        }
        // Fail-open by contract: a write whose destination cannot be
        // determined is allowed, but the degraded decision is counted
        // only while the hard stop itself is armed (an output stop is a
        // different policy and must not inflate `hardStopUnknown`).
        if (decision.unknownPath && hardArmed) {
          state.hardStopUnknown += 1
          store.requestPersist(sessionID)
        }
        return
      }
    }
    state.blockedTools += 1
    if (outputStop) state.sessionOutputBlocked += 1
    store.requestPersist(sessionID)
    throw new Error(
      hardArmed
        ? hardStopBlockText(locale, decision.tool, config.session.hardStopMode, env.handoffTransferConfigured)
        : sessionOutputBlockText(locale, decision.tool),
    )
  }
}

/**
 * `tool.execute.after`: count every completed result, cap configured read-only
 * tools into the private root, detect stub read-backs, queue the audit/advisory
 * notes and enforce the sticky session-output stop. The body is the
 * pre-extraction hook verbatim.
 */
export function createExecuteAfterHook(env: SessionGuardEnv): (input: ExecuteAfterInput) => Promise<void> {
  const { config, store, flags } = env
  const outputRoot = env.outputRoot
  const sessionDirectories = store.sessionDirectories
  return async (input) => {
    const payload = input as { sessionID?: unknown; agent?: unknown; input?: unknown } | null | undefined
    if (payload === null || payload === undefined) return
    const sessionID = payload.sessionID
    if (typeof sessionID !== "string" || sessionID === "") {
      flags.unkeyedCalls += 1
      return
    }
    if (store.deletedSessions.has(sessionID)) return
    let state: MutableCounters | undefined
    try {
      await store.loadForHook(sessionID)
      state = store.stateFor(sessionID)
      state.toolCalls += 1
      // Soft auditor budget: one pending note per session, delivered on the
      // next context request. The counter keeps moving; nothing is blocked.
      const agent = typeof payload.agent === "string" ? normalizeAuditAgent(payload.agent) : ""
      if (
        config.auditBudget.enabled &&
        !state.auditBudgetWarned &&
        env.auditAgents.has(agent) &&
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
      store.requestPersist(sessionID)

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
      if (env.sessionOutputConfigured && !state.sessionOutputStop && state.toolOutputChars >= env.maxCharsPerSession) {
        let outputStateChanged = false
        if (!state.sessionOutputNoteWarned) {
          state.sessionOutputNoteWarned = true
          state.pendingSessionOutputNote = true
          outputStateChanged = true
        }
        if (env.sessionOutputMode === "stop") {
          state.sessionOutputStop = true
          outputStateChanged = true
        }
        if (outputStateChanged) store.requestPersist(sessionID)
      }

      // C2: protected tools are measured, never capped; one advisory per
      // tool per session, delivered on the next context request.
      if (env.advisoryConfigured && ADVISORY_TOOLS.has(name) && text.length > env.advisoryChars) {
        if ((state.toolOutputAdvisoryByTool[name] ?? 0) === 0) {
          state.toolOutputAdvisoryByTool[name] = 1
          state.toolOutputAdvisories += 1
          state.pendingAdvisoryTools.add(name)
        }
      }

      if (!env.outputGuardEnabled || outputRoot === undefined) return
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
        const directory = await sessionOutputDirectory(root, sessionID, sessionDirectories, env.runtime)
        boundSessionDirectories(sessionDirectories, store.bounds.maxSessionDirectories)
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
  }
}
