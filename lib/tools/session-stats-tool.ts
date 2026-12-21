/**
 * tools/session-stats-tool — the session_stats executor (counters, limits, journal, protocol and slice).
 */

import type { Plugin } from "@opencode/plugin"
import { boundedWait, isTimeoutError } from "../bounded"
import type { JournalSnapshot } from "../event-journal"
import type { ProtocolGuardReport } from "../protocol-guard"
import { compactionLimitReached, type SessionSlice } from "../session-budget"
import { asRecord, errorMessage } from "../util"
import { failure, isNotFoundError, json } from "./catalog"
import {
  ensureSessionLoaded,
  type SessionGetFn,
  type SessionInfoLike,
  sessionMethod,
  sessionSummary,
} from "./session-format"
import type { SessionIndex } from "./session-index"
import type { RegisterAuditToolsOptions } from "./types"

export function createSessionStatsTool({
  session,
  timeoutMs,
  index,
  options,
}: {
  readonly session: Plugin.Context["session"]
  readonly timeoutMs: number
  readonly index: SessionIndex
  readonly options: RegisterAuditToolsOptions
}): (
  input: unknown,
  toolContext: { readonly signal: AbortSignal; readonly sessionID: string },
) => Promise<{ content: string }> {
  const sessionStatsTool = async (
    input: unknown,
    toolContext: { readonly signal: AbortSignal; readonly sessionID: string },
  ): Promise<{ content: string }> => {
    const record = input === undefined ? {} : asRecord(input)
    if (record === undefined) return failure("E_INPUT", "input must be an object ({sessionID?})")
    const { sessionID } = record
    if (sessionID !== undefined && (typeof sessionID !== "string" || sessionID === "")) {
      return failure("E_INPUT", '"sessionID" must be a non-empty string')
    }
    if (toolContext.signal.aborted) return failure("E_ABORTED", "report aborted")
    const target = (sessionID as string | undefined) ?? toolContext.sessionID
    /** Host calls that hit their bound: the answer is partial, the tool is not hung. */
    const timeouts: string[] = []
    const budget = options.sessionBudget
    if (budget === undefined) {
      return failure("E_UNAVAILABLE", "the session guard is not registered in this plugin instance", {
        sessionID: target,
      })
    }
    if (!budget.available) {
      return failure("E_UNAVAILABLE", "the session guard is unavailable: its hooks could not be registered", {
        sessionID: target,
      })
    }
    const loaded = await ensureSessionLoaded(budget, target)
    if (!loaded) timeouts.push("session.load")
    const tracked = budget.tracked(target)
    const counters = budget.stats(target)
    // Root+descendants view of the hard budget. The guard computes it from the
    // session tree it was wired with; without the tree (or under `scope:
    // "session"`) the view is null and the report carries a limitation instead
    // of inventing a one-session slice.
    let slice: SessionSlice | null = null
    if (budget.slice !== undefined) {
      try {
        slice = (await budget.slice(target)) ?? null
      } catch {
        timeouts.push("slice")
      }
    }
    const limitations: string[] = []
    const getFn = sessionMethod<SessionGetFn>(session, "get")
    if (getFn === undefined) limitations.push("session.get is unavailable in this build")
    if (slice === null && budget.config.session.scope === "slice") {
      limitations.push(
        "slice budgeting is unavailable: the guard has no session tree, so it falls back to per-session counters",
      )
    }
    const { session: sessionConfig, toolOutput } = budget.config
    const guard = budget.guard()
    const hardStop = budget.hardStop?.() ?? { mode: sessionConfig.hardStopMode, enforced: false }
    const autoCompact = budget.autoCompact?.() ?? {
      enabled: sessionConfig.autoCompact,
      available: false,
    }
    const persistence = budget.persistence?.() ?? { available: false }
    const memory = budget.memory?.()
    if (getFn === undefined && !tracked) {
      return failure(
        "E_NO_API",
        "this OpenCode build exposes no session.get() and the session is not tracked by this plugin instance",
        { sessionID: target },
      )
    }
    let info: Record<string, unknown> | undefined
    let getError: unknown
    let getMissing = false
    if (getFn !== undefined) {
      try {
        const fetched: SessionInfoLike | null | undefined = await boundedWait(
          getFn({ sessionID: target }),
          timeoutMs,
          "session.get",
          toolContext.signal,
        )
        if (fetched === undefined || fetched === null) getMissing = true
        else info = sessionSummary(fetched)
      } catch (error) {
        getError = error
        if (isTimeoutError(error)) timeouts.push("session.get")
      }
    }
    // A session this instance never observed is only "not found" when the store
    // says so; a transient error (lock, permission, transport) stays `E_INTERNAL`
    // instead of masquerading as a missing session. A known session with zero
    // requests is a valid `tracked:false` report. `session.get` returning
    // `undefined` without an error is the store's "no such session" answer.
    if (info === undefined && !tracked) {
      if (getError !== undefined) {
        const message = errorMessage(getError)
        if (isTimeoutError(getError)) return failure("E_TIMEOUT", message, { sessionID: target })
        if (isNotFoundError(getError)) {
          return failure("E_NOT_FOUND", `session ${target} was not found: ${message}`, { sessionID: target })
        }
        return failure("E_INTERNAL", message, { sessionID: target })
      }
      if (getMissing) {
        return failure("E_NOT_FOUND", `session ${target} was not found`, { sessionID: target })
      }
    }
    let journal: JournalSnapshot
    if (options.journal === undefined) {
      journal = { available: false, counts: {}, events: [] }
    } else {
      try {
        journal = await boundedWait(
          options.journal.read(target, timeoutMs),
          timeoutMs,
          "journal.read",
          toolContext.signal,
        )
      } catch (error) {
        // A dead journal storage must not hang the report; the field stays a
        // normal success shape and the answer is marked partial.
        journal = { available: false, counts: {}, events: [], timeout: isTimeoutError(error) }
        timeouts.push("journal.read")
      }
      // `EventJournal.read` answers a bounded timeout itself (it never throws).
      if (journal.timeout === true) timeouts.push("journal.read")
    }
    let protocol: Awaited<ReturnType<ProtocolGuardReport["snapshot"]>>
    if (options.protocolGuard !== undefined) {
      try {
        protocol = await boundedWait(
          options.protocolGuard.snapshot(target),
          timeoutMs,
          "protocol.snapshot",
          toolContext.signal,
        )
      } catch {
        timeouts.push("protocol.snapshot")
      }
    }
    return json({
      ok: true,
      sessionID: target,
      ...(timeouts.length === 0 ? {} : { partial: true, timeouts }),
      counters,
      limits: {
        promptTokensSoft: sessionConfig.promptTokensSoft,
        hardPromptTokens: sessionConfig.hardPromptTokens,
        maxCompactions: sessionConfig.maxCompactions,
        compactionTransfer: sessionConfig.compactionTransfer,
        hardStopMode: hardStop.mode,
        hardStopEnforced: hardStop.enforced,
        scope: sessionConfig.scope,
        maxToolOutputChars: toolOutput.maxChars,
        maxCharsPerSession: guard.toolOutputMaxCharsPerSession,
        sessionMode: guard.toolOutputSessionMode,
        advisoryChars: guard.toolOutputAdvisoryChars,
        sessionOutputStopEnforced: guard.sessionOutputStopEnforced,
        costGuard: { ...budget.config.costGuard },
        auditBudget: { ...budget.config.auditBudget },
        autoCompact: { enabled: autoCompact.enabled, available: autoCompact.available },
        persistence: { available: persistence.available },
        ...(memory === undefined ? {} : { memory }),
        ...(budget.costPolicy === undefined ? {} : { costPolicy: { ...budget.costPolicy } }),
      },
      overBudget: counters.promptTokensMax > sessionConfig.promptTokensSoft,
      budgetStop: counters.budgetStop,
      hardStopMode: hardStop.mode,
      blockedTools: counters.blockedTools,
      sessionOutputStop: counters.sessionOutputStop,
      sessionOutputBlocked: counters.sessionOutputBlocked,
      toolOutputChars: counters.toolOutputChars,
      compactionLimitReached: compactionLimitReached(budget.config, counters.compactions),
      toolsPerTurn: counters.requests > 0 ? Math.round((counters.toolCalls / counters.requests) * 100) / 100 : 0,
      tracked,
      guard,
      journal,
      protocol: protocol ?? null,
      sessionIndex: index.state,
      slice,
      ...(getFn === undefined ? { session: null } : info === undefined ? {} : { session: info }),
      ...(limitations.length === 0 ? {} : { limitations }),
    })
  }
  return sessionStatsTool
}
