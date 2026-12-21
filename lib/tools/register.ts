/**
 * tools/register — registerAuditTools: session index, tool transform and cleanup.
 */

import type { Plugin } from "@opencode/plugin"
import { boundedWait } from "../bounded"
import { errorMessage } from "../util"
import {
  COMPATIBILITY_VALIDATE_REPORT,
  CONTEXT_LINT_INPUT,
  LIST_TOOLS_INPUT,
  MAX_TOOL_EXAMPLE_CHARS,
  SCHEMAS_DIRECTORY,
  SESSION_STATS_INPUT,
  SESSIONS_INPUT,
  SNAPSHOT_INPUT,
  TOOL_NAMESPACE,
  VALIDATE_REPORT_INPUT,
} from "./catalog"
import { createReadSchemas } from "./read-schemas"
import { DEFAULT_AUDIT_TOOL_TIMEOUT_MS, SessionIndex, startSessionIndexSubscription } from "./session-index"
import { createSessionStatsTool } from "./session-stats-tool"
import { createSessionsTool } from "./sessions-tool"
import { createContextLintTool, createListToolsTool, createSnapshotTool } from "./small-tools"
import type { RegisterAuditToolsOptions } from "./types"
import { createValidateReport } from "./validate-report-tool"

/**
 * Register the audit tools on the plugin context. The session index is loaded
 * before the transform callback, because transforms are synchronous; the report
 * schemas are not: they are re-read on every `validate_report` call, so a schema
 * edited while the plugin is live is applied without a reload (a price of a few
 * small JSON reads per validation).
 */
export async function registerAuditTools(
  context: Plugin.Context,
  options: RegisterAuditToolsOptions = {},
): Promise<() => void> {
  const schemasDirectory = options.schemasDirectory ?? SCHEMAS_DIRECTORY
  const directory = context.location.directory
  const session = context.session
  const warn = options.warn ?? (() => {})
  const configuredTimeout = options.timeoutMs
  const timeoutMs =
    typeof configuredTimeout === "number" && Number.isFinite(configuredTimeout) && configuredTimeout > 0
      ? Math.floor(configuredTimeout)
      : DEFAULT_AUDIT_TOOL_TIMEOUT_MS
  const index = options.sessionIndex ?? new SessionIndex(context.storage, { timeoutMs })
  await index.ensureLoaded()
  const subscription = new AbortController()
  let indexTask: Promise<void> | undefined
  const indexed = startSessionIndexSubscription(context, index, subscription.signal, (task) => {
    indexTask = task
  })

  const readSchemas = createReadSchemas({ schemasDirectory })
  const validateReport = createValidateReport({ directory, readSchemas, options })
  const snapshotTool = createSnapshotTool({ directory })
  const contextLintTool = createContextLintTool({ directory })
  const listToolsTool = createListToolsTool({ schemasDirectory })
  const sessionsTool = createSessionsTool({ session, timeoutMs, index, indexed })
  const sessionStatsTool = createSessionStatsTool({ session, timeoutMs, index, options })

  let toolsRegistration: { dispose: () => Promise<void> | void }
  try {
    toolsRegistration = await context.tool.transform((editor) => {
      editor.namespace({
        name: TOOL_NAMESPACE,
        description:
          "Deterministic, read-only tools of the orchestrator agent kit (SGR validation, context-file lint, state snapshots, session accounting).",
      })
      editor.add({
        name: "context_lint",
        description:
          'Canonical call: tools.orch_uni.context_lint({ path: "." }). ' +
          "Deterministic, read-only audit of AGENTS.md/SPEC.md/CLAUDE.md: line/token/word budget, distinct vague phrases, duplicate lines, " +
          "broken relative links, placeholders, dates in the first three lines, required sections, AC test columns. " +
          "A directory target is scanned to depth 3 and capped at max_files (the walk stops at the first file above the limit); " +
          "a scan started at the root also picks up fixture trees such as eval/ (pass an explicit path for the canonical files); " +
          "undocumented directories below depth 3, unclosed fences and links that resolve outside the workspace root are reported " +
          "as INFO findings and never checked silently. Commands count only inside code, a Task table or a Commands section; " +
          "tokens are estimated as Cyrillic/3 + the rest/4. " +
          "Returns JSON {schema, ok, verdict, closing_list, files, summary, truncated?}; each file carries lines, words, chars " +
          "and tokens_est. A per-file cap drops findings and sets truncated=true, max_total_findings keeps MAJOR first and turns " +
          "the MAJOR overflow into one MAJOR truncated finding in closing_list. A file target is capped by max_file_bytes, " +
          'also while it is read. A failure is JSON {schema:"context-lint-failure/v1", ok:false, code, message, path?, bytes?, ' +
          "files?, max?} with a typed code " +
          "(E_INPUT|E_NOT_FOUND|E_NO_FILES|E_IO|E_ABORTED|E_LIMIT_FILE|E_LIMIT_FILES|E_OUT_OF_ROOT).",
        input: CONTEXT_LINT_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: contextLintTool,
      })
      editor.add({
        name: "validate_report",
        description:
          'Canonical call: tools.orch_uni.validate_report({ text: "<report>" }) or ' +
          '({ path: "reports/empiric-r1.md", schema: "empiric/v1" }). ' +
          "Validate an SGR report: extract the single ```json block, resolve its schema, validate it and list prompt-level warnings. " +
          "Read-only. Returns JSON {valid, schema, errors, warnings, truncated?}; a failure body carries a code, a short hint, the error list " +
          "(each error has a hint; capped at 50, then truncated=true) and, for schema problems, the available schema ids. " +
          "Typed codes: E_INPUT|E_NO_JSON|E_PARSE|E_MULTIPLE_BLOCKS|E_UNKNOWN_SCHEMA|E_SCHEMA_MISMATCH|E_INVALID|E_INTERNAL|E_SCHEMA_IO|E_ABORTED.",
        input: VALIDATE_REPORT_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: validateReport,
      })
      editor.add({
        name: "snapshot",
        description:
          'Canonical call: tools.orch_uni.snapshot({ path: "." }). ' +
          "Deterministic revision of a directory tree: per-file sha256 + aggregate hash of sorted `<path>\\0<sha256>\\n` lines. " +
          "Read-only, excludes node_modules/.git/.ae by default, limits 5000 files, 50 MiB per file, 256 MiB in total " +
          "and 30 s wall-clock; a limit or timeout fails the whole snapshot (E_LIMIT_FILES|E_LIMIT_BYTES|E_ABORTED), " +
          "never returning a partial aggregate.",
        input: SNAPSHOT_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: snapshotTool,
      })
      editor.add({
        name: "sessions",
        description:
          "Canonical call: tools.orch_uni.sessions({ recursive: true }). " +
          "List child sessions of a session (sessionID, parentID, agent, model, title, cost, tokens {input, output, " +
          "reasoning, cacheRead, cacheWrite, total}, cacheHitRate, created, updated). A child whose session.get failed " +
          "carries unavailable:true and zero tokens. Defaults to the calling session; `recursive: true` walks the whole " +
          "subtree and adds `totals` (cost, tokens, cacheHitRate, partial, missing) summed over the children. " +
          "`sessionIndex` reports the bounded child index ({size, maxEntries, evicted, partial, truncated}); the index keeps the " +
          "newest 5000 entries and flags a capped listing with partial:true/truncated:true plus `limits.indexMaxEntries`. " +
          "A listing answer without a `data` array is E_INTERNAL (never an authoritative empty list); a host call that " +
          "does not answer within the tool bound is E_TIMEOUT. Read-only.",
        input: SESSIONS_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: sessionsTool,
      })
      editor.add({
        name: "session_stats",
        description:
          'Canonical call: tools.orch_uni.session_stats({ sessionID: "ses_..." }). ' +
          "Session protocol counters of a session: requests, estimated prompt tokens (last/max/median), budget band, " +
          "confirmed compactions (lossy), handoff-backed compactions (`handoffCompactions`, instance-scoped), " +
          "compaction attempts, failed compactions, the live compaction source, reminders " +
          "injected, tool calls and capped tool outputs (totals and per normalized tool name), chars kept out of " +
          "context (`outputCharsSaved` and the alias `outputCharsSavedEstimate`), whole-output accounting " +
          "(`toolOutputChars`, `toolOutputCharsByTool`, `toolInputCharsByTool`), advisory notes for protected tools " +
          "(`toolOutputAdvisories`, `toolOutputAdvisoryByTool`), capped-output read-backs (`stubReads`, `stubReadByTool`), " +
          "and `usage` — source (none|steps|session), available, partial, cost, tokens {input, output, reasoning, " +
          "cacheRead, cacheWrite, total}, cacheHitRate, effectiveUsdPerM and coldMisses {count, inputTokens, costUsd} " +
          "collected from V1 message.updated / V2 session.step.* events, with a terminal session.usage.updated or " +
          "session.get fallback (source:none with available:false when no numeric usage was seen), plus `budgetStop` " +
          "(the hard prompt budget was reached), `hardStopMode` (note|block|handoff) and `blockedTools` (refused " +
          "calls under block/handoff), `sessionOutputStop`/`sessionOutputBlocked` (the session output budget and " +
          "refused calls under it), `estimatePartial` (input.tools had an unknown shape and was left out), " +
          "`persisted`/`instanceCount`/`partial` (stored counters merged across plugin instances), " +
          "`evicted`/`evictedMessages`/`messagesTracked` (bounded in-memory maps; eviction makes the report partial), " +
          "`costPolicyWarnings`, and the configured limits (including `limits.hardPromptTokens`, " +
          "`limits.scope` (slice|session), `limits.compactionTransfer` (handoff|native), `limits.maxCharsPerSession`, " +
          "`limits.sessionMode`, `limits.advisoryChars`, " +
          "`limits.costGuard`, `limits.auditBudget`, `limits.autoCompact`, `limits.persistence`, " +
          "`limits.memory` {maxSessions, trackedSessions, evictedSessions, maxMessagesPerSession, maxDeletedSessions, " +
          "deletedSessions}) and toolsPerTurn. `sessionIndex` reports the bounded child index " +
          "({size, maxEntries, evicted, partial, truncated}) and `slice` reports the root+descendants budget view " +
          "({root, sessionIDs, unknownMembers, partial, promptTokensLast, promptTokensMax, budgetStop, scope}) for the " +
          "requested session, or null when no session tree is wired (the guard then falls back to per-session counters); " +
          "unknownMembers are counters that could not be proven loaded and partial is true at the cap or with any unknown member. " +
          "The optional `journal` field carries the persisted protocol events " +
          "({available, counts, events}); it is available:false when journaling is off or storage failed, never an " +
          "E_NOT_FOUND. The `protocol` field carries the loop/artifact snapshot of the protocol guard ({loop, writes, " +
          "audits, pair, fix, handoff, state, reports, ...}), or null when the guard did not classify the session yet. " +
          "Read-only; counters belong to this plugin instance. `sessionID` may name any " +
          "session on this server, not only a child of the caller. A host call that does not answer within the tool bound " +
          "leaves a normal success shape with `partial: true` and a `timeouts` list (or E_TIMEOUT when the session cannot be " +
          "reported at all). Returns JSON {ok, sessionID, counters, limits, overBudget, " +
          "budgetStop, compactionLimitReached, toolsPerTurn, tracked, guard, journal, protocol, session?, limitations?} or a typed code " +
          "(E_INPUT|E_NOT_FOUND|E_INTERNAL|E_NO_API|E_UNAVAILABLE|E_ABORTED|E_TIMEOUT).",
        input: SESSION_STATS_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: sessionStatsTool,
      })
      editor.add({
        name: "list_tools",
        description:
          'Canonical call: tools.orch_uni.list_tools({ tool: "validate_report" }). ' +
          "Discovery tool: returns the namespace, the canonical call and a one-line summary of every tool, and — with " +
          'tool:"validate_report" — the shipped schema ids with required fields and one minimal valid example each ' +
          `(examples are capped at ${MAX_TOOL_EXAMPLE_CHARS} characters). Read-only.`,
        input: LIST_TOOLS_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: listToolsTool,
      })
      // Compatibility alias only: older prompts named the validator
      // `orch_uni_validate_report`. It is registered a second time without a
      // namespace so the flat name stays callable; `not_verified` on a live host
      // (the harness registers it, the packaged host has not been observed), and
      // every prompt/doc prefers `tools.orch_uni.validate_report`. The registration
      // is best-effort: a host that rejects namespace-less tools must not take the
      // six working namespaced tools down with it.
      try {
        editor.add({
          name: COMPATIBILITY_VALIDATE_REPORT,
          description:
            "Compatibility flat alias of tools.orch_uni.validate_report for older prompts. " +
            'Prefer the canonical call: tools.orch_uni.validate_report({ text: "<report>" }) or ' +
            '({ path: "reports/x.md", schema: "empiric/v1" }). Same input and output as validate_report. ' +
            "If the host rejects a namespace-less registration, this alias is skipped with one warning and the " +
            "canonical tools.orch_uni.validate_report remains available. Registration of this flat name on a live " +
            "host is not_verified.",
          input: VALIDATE_REPORT_INPUT,
          execute: validateReport,
        })
      } catch (error) {
        warn(
          `compatibility flat alias ${COMPATIBILITY_VALIDATE_REPORT} skipped: the host rejected a namespace-less ` +
            `tool registration (${errorMessage(error)}); use tools.orch_uni.validate_report`,
        )
      }
      // Team layer tools share the `orch_uni` namespace: the same transform, so
      // the namespace is declared once and cleanup stays one disposer.
      for (const definition of options.teamTools ?? []) {
        editor.add({
          name: definition.name,
          description: definition.description,
          input: definition.input,
          options: { namespace: TOOL_NAMESPACE, codemode: true },
          execute: (input: unknown, toolContext: { readonly signal: AbortSignal; readonly sessionID: string }) =>
            definition.execute(input, { sessionID: toolContext.sessionID, signal: toolContext.signal }),
        })
      }
    })
  } catch (error) {
    // A failing tool registration must not leave the session-index subscription
    // behind: no caller ever receives the cleanup that would abort it.
    subscription.abort()
    throw error
  }

  let disposed = false
  return async () => {
    // Idempotent: a repeated cleanup must not dispose the transform twice.
    if (disposed) return
    disposed = true
    subscription.abort()
    // Bounded drain of the subscription task: a host that ignores abort must
    // not keep the loop (and a late storage write) alive after unload.
    if (indexTask !== undefined) {
      await boundedWait(indexTask, timeoutMs, "session index subscription").catch(() => undefined)
    }
    // Persist the last recorded children before releasing the instance; both the
    // flush and its storage calls are bounded, so a dead storage cannot hang unload.
    await boundedWait(index.flush(), timeoutMs, "session index flush").catch(() => undefined)
    await toolsRegistration.dispose()
  }
}
