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
  const indexed = startSessionIndexSubscription(
    context,
    index,
    subscription.signal,
    (task) => {
      indexTask = task
    },
    options.onSessionEvent,
  )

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
          "Deterministic, read-only audit of AGENTS.md/SPEC.md/CLAUDE.md: budgets, vague phrases, duplicates, links, " +
          "placeholders, dates, sections, AC test columns. Directory scans go to depth 3 (max_files); root scans also " +
          "pick up fixture trees such as eval/ (pass explicit canonical paths). Findings cap per file and globally (MAJOR " +
          "first); truncation sets truncated=true and adds a MAJOR marker. Tokens = Cyrillic/3 + rest/4; files report " +
          "chars. Returns {schema, ok, verdict, closing_list, files, summary, truncated?}; failures " +
          '{schema:"context-lint-failure/v1", ok:false, code, message}, codes ' +
          "E_INPUT|E_NOT_FOUND|E_NO_FILES|E_IO|E_ABORTED|E_LIMIT_FILE|E_LIMIT_FILES|E_OUT_OF_ROOT.",
        input: CONTEXT_LINT_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: contextLintTool,
      })
      editor.add({
        name: "validate_report",
        description:
          'Canonical call: tools.orch_uni.validate_report({ text: "<report>" }) or ' +
          '({ path: "reports/x.md", schema: "empiric/v1" }). ' +
          "Read-only SGR report validation: extracts the single ```json block, resolves its schema, validates and lists " +
          "warnings. Returns {valid, schema, errors, warnings, truncated?}; errors capped at 50 with hints. Failures carry " +
          "{code, hint, errors}, unknown schema adds available ids. Codes: E_INPUT|E_NO_JSON|E_PARSE|E_MULTIPLE_BLOCKS|" +
          "E_UNKNOWN_SCHEMA|E_SCHEMA_MISMATCH|E_INVALID|E_INTERNAL|E_SCHEMA_IO|E_ABORTED.",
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
          "Read-only list of child sessions (sessionID, parentID, agent, model, title, cost, tokens, cacheHitRate, created, " +
          "updated). " +
          "Defaults to caller/direct children; recursive walks the subtree and adds summed `totals` " +
          "(partial/missing on unavailable children, which carry unavailable:true and zero tokens). Capped page walks set " +
          "partial:true/truncated:true with next[] cursors. `sessionIndex` reports {size, maxEntries, evicted, partial, " +
          "truncated}; a listing without a `data` array is E_INTERNAL (never an empty list), a hung host call E_TIMEOUT.",
        input: SESSIONS_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: sessionsTool,
      })
      editor.add({
        name: "session_stats",
        description:
          'Canonical call: tools.orch_uni.session_stats({ sessionID: "ses_..." }). ' +
          "Read-only protocol counters/limits of any session on this server (default: caller): requests, prompt tokens, " +
          "compactions, reminders, tool/output counts, usage {source, tokens, cost, cacheHitRate, cacheHitRateWarm, coldMisses}, " +
          "budgetStop/hardStopMode/blockedTools, sessionOutputStop, sessionIndex, root+descendant `slice` (null if unwired; " +
          "partial at cap/unknown), `journal` (available:false if off/failed, never E_NOT_FOUND), and `protocol` snapshot " +
          "or null. Counters are instance-scoped; hung host calls yield partial:true with timeouts, or E_TIMEOUT. Returns " +
          "{ok, sessionID, counters, limits, budgetStop, toolsPerTurn, guard, journal, protocol, session?, limitations?}; " +
          "codes E_INPUT|E_NOT_FOUND|E_INTERNAL|E_NO_API|E_UNAVAILABLE|" +
          "E_ABORTED|E_TIMEOUT.",
        input: SESSION_STATS_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: sessionStatsTool,
      })
      editor.add({
        name: "list_tools",
        description:
          'Canonical call: tools.orch_uni.list_tools({ tool: "validate_report" }). ' +
          "Discovery tool: namespace, canonical call and one-line summary of every tool; " +
          'tool:"validate_report" adds schema ids with required fields and one minimal valid example each ' +
          `(capped at ${MAX_TOOL_EXAMPLE_CHARS} chars). Read-only.`,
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
            "Compatibility flat alias of tools.orch_uni.validate_report for older prompts; same input/output. Prefer the " +
            "canonical call. If the host rejects namespace-less tools, this alias is skipped with one warning; " +
            "tools.orch_uni.validate_report remains available. Live-host registration is not_verified.",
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
