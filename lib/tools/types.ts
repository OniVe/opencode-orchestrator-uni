/**
 * tools/types — RegisterAuditToolsOptions, the plugin-facing options of the audit tools.
 */
import type { EventJournal } from "../event-journal"
import type { ProtocolGuardReport } from "../protocol-guard"
import type { SessionBudgetReport } from "../session-budget"
import type { TeamToolDefinition } from "../team/tool-types"
import type { SessionIndex, SessionIndexEvent } from "./session-index"

/** Optional seams for tests; the plugin calls this with the session-budget report. */
export interface RegisterAuditToolsOptions {
  /** Directory to read `schemas/*.json` from. Defaults to the shipped `schemas/`. */
  readonly schemasDirectory?: string
  /** Session counters from the runtime session guard; absent in isolation. */
  readonly sessionBudget?: SessionBudgetReport
  /** Loop/artifact snapshot of the protocol guard; absent in isolation. */
  readonly protocolGuard?: ProtocolGuardReport
  /** Persisted protocol journal, shared with the session guard and commands. */
  readonly journal?: EventJournal
  /** Warning channel of the plugin entry; a rejected compatibility alias is reported here. */
  readonly warn?: (message: string) => void
  /** Test seam: an existing session index (the plugin always creates its own). */
  readonly sessionIndex?: SessionIndex
  /** Observe created/deleted sessions after the index update (mode cache invalidation). */
  readonly onSessionEvent?: (event: SessionIndexEvent) => void
  /** Bound for one tool-side storage/session call; defaults to `DEFAULT_AUDIT_TOOL_TIMEOUT_MS`. */
  readonly timeoutMs?: number
  /** Team tools (task board, inbox, agents) added to the same namespace in team/full modes. */
  readonly teamTools?: readonly TeamToolDefinition[]
}
