/**
 * team/tools — model-facing Team tools over the `orch_uni` namespace.
 *
 * Ten tools: `team_mode`, the four task-board tools (`team_task_create`,
 * `team_task_list`, `team_task_get`, `team_task_update`) and the four peer
 * inbox/control tools (`send_message`, `list_agents`, `wait_agent`,
 * `interrupt_agent`), plus `team_stats` (coordination telemetry). Every answer
 * is compact JSON: `{ ok: true, ... }` on
 * success, `{ ok: false, code, message, details? }` on a typed `TeamError`.
 * The tools add no system-prompt text, so the prefix cache stays stable.
 */
import { errorMessage } from "../util"
import type { TeamService } from "./service"
import { TeamError } from "./types"

/** Names of the Team tools inside the `orch_uni` namespace. */
export const TEAM_TOOL_NAMES = [
  "team_mode",
  "team_task_create",
  "team_task_list",
  "team_task_get",
  "team_task_update",
  "send_message",
  "list_agents",
  "wait_agent",
  "interrupt_agent",
  "team_stats",
] as const

export interface TeamToolContext {
  readonly sessionID: string
  readonly signal?: AbortSignal
}

export interface TeamToolDefinition {
  readonly name: string
  readonly description: string
  readonly input: Record<string, unknown>
  readonly execute: (input: unknown, context: TeamToolContext) => Promise<{ content: string }>
}

function json(value: unknown): { content: string } {
  return { content: JSON.stringify(value) }
}

async function run(operation: () => Promise<Record<string, unknown>>): Promise<{ content: string }> {
  try {
    const result = await operation()
    return json({ ok: true, ...result })
  } catch (error) {
    if (error instanceof TeamError) {
      return json({
        ok: false,
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      })
    }
    return json({ ok: false, code: "TEAM_INTERNAL", message: errorMessage(error) })
  }
}

const TEAM_MODE_INPUT = {
  type: "object",
  properties: {
    enabled: {
      type: "boolean",
      description: "Save the Team mode selection for the caller's root session. Omit to read the current selection.",
    },
  },
  additionalProperties: false,
} as const

const TEAM_TASK_CREATE_INPUT = {
  type: "object",
  required: ["subject", "description"],
  properties: {
    subject: { type: "string", description: "Concise task title (up to 200 characters)." },
    description: {
      type: "string",
      description: "Complete task details and acceptance criteria (up to 16384 characters).",
    },
    blocked_by: {
      type: "array",
      items: { type: "string" },
      description: "Task ids that must be completed before this task is claimable.",
    },
    write_scopes: {
      type: "array",
      items: { type: "string" },
      description:
        "Advisory workspace-relative file or directory prefixes; no absolute paths, no '..', no globs. Omit or pass [] if no workspace files will be modified.",
    },
    evidence_required: {
      type: "boolean",
      description: "Require evidence on complete for this task (defaults to the plugin policy).",
    },
  },
  additionalProperties: false,
} as const

const TEAM_TASK_LIST_INPUT = {
  type: "object",
  properties: {
    status: {
      type: "string",
      enum: ["pending", "in_progress", "completed", "deleted"],
      description: "Optional exact status filter; deleted tombstones are listed only when requested explicitly.",
    },
    owner: {
      type: "string",
      description: "Optional owner filter: member name, 'lead' or session id; cannot be combined with unowned.",
    },
    unowned: { type: "boolean", description: "Filter by whether a task has no owner; cannot be combined with owner." },
    ready: { type: "boolean", description: "Filter by readiness (pending with all blockers completed)." },
    cursor: { type: "integer", description: "Zero-based result offset; defaults to 0." },
    limit: { type: "integer", description: "Page size 1..100; defaults to 50." },
  },
  additionalProperties: false,
} as const

const TEAM_TASK_GET_INPUT = {
  type: "object",
  required: ["task_id"],
  properties: {
    task_id: { type: "string", description: "Shared task id, e.g. 'task-1'." },
  },
  additionalProperties: false,
} as const

const TEAM_TASK_UPDATE_INPUT = {
  type: "object",
  required: ["task_id", "expected_revision", "action"],
  properties: {
    task_id: { type: "string", description: "Shared task id." },
    expected_revision: {
      type: "integer",
      description: "Current task revision from team_task_get or team_task_list (compare-and-set precondition).",
    },
    action: {
      type: "string",
      enum: ["claim", "release", "renew", "complete", "reopen", "edit", "set_dependencies", "reassign", "delete"],
      description:
        "Task transition: claim (pending/ready, or an expired lease), release, renew, complete, reopen, edit, " +
        "set_dependencies, reassign (lead only), delete.",
    },
    subject: { type: "string", description: "Replacement title for edit." },
    description: { type: "string", description: "Replacement details for edit." },
    blocked_by: {
      type: "array",
      items: { type: "string" },
      description: "Complete blocker list for set_dependencies (or edit).",
    },
    write_scopes: {
      type: "array",
      items: { type: "string" },
      description: "Replacement advisory write scopes for edit; [] clears them. Omit to keep current scopes.",
    },
    evidence_required: { type: "boolean", description: "Replacement evidence gate flag for edit." },
    evidence: {
      type: "array",
      items: { type: "string" },
      description:
        "Evidence references for complete: 'snapshot:<sha256>', 'report:<schema>/v1', 'test:<name>' or 'diff:<ref>'.",
    },
    owner: {
      type: "string",
      description: "Agent name (or 'lead'/session id) for root-only reassign; omit to unassign the task.",
    },
  },
  additionalProperties: false,
} as const

const SEND_MESSAGE_INPUT = {
  type: "object",
  required: ["to", "text"],
  properties: {
    to: { type: "string", description: "Recipient: a member name from list_agents, 'lead', or a session id." },
    text: { type: "string", description: "Message text (bounded by the configured byte limit)." },
    request_id: {
      type: "string",
      description:
        "Optional idempotency key ([a-zA-Z0-9._:-]{1,128}); repeating it with the same text does not resend.",
    },
  },
  additionalProperties: false,
} as const

const LIST_AGENTS_INPUT = { type: "object", properties: {}, additionalProperties: false } as const

const WAIT_AGENT_INPUT = {
  type: "object",
  properties: {
    timeout_ms: {
      type: "integer",
      description: "Maximum wait in ms (default 10000, capped by options.team.waitMaxMs).",
    },
  },
  additionalProperties: false,
} as const

const INTERRUPT_AGENT_INPUT = {
  type: "object",
  required: ["agent"],
  properties: {
    agent: { type: "string", description: "Descendant to interrupt: a member name from list_agents or a session id." },
  },
  additionalProperties: false,
} as const

const TEAM_STATS_INPUT = { type: "object", properties: {}, additionalProperties: false } as const

/**
 * Tool definitions of the Team layer. `registerAuditTools` adds them to the
 * same `orch_uni` namespace after the read-only audit tools.
 */
export function teamToolDefinitions(service: TeamService): TeamToolDefinition[] {
  return [
    {
      name: "team_mode",
      description:
        "Canonical call: tools.orch_uni.team_mode({ enabled: true }) from the root session, or team_mode({}) to read the selection. " +
        "Agent Teams is opt-in per root session: while it is off every other team tool answers TEAM_DISABLED (code). " +
        "Only the lead (root) session may change the selection; descendants follow the live root. " +
        "Returns JSON {ok, root, enabled, selection, defaultEnabled} or a typed code (TEAM_FORBIDDEN|TEAM_INVALID_ARGUMENT|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_UNCONFIRMED).",
      input: TEAM_MODE_INPUT,
      execute: (input, context) =>
        run(async () => {
          const report = await service.mode(context.sessionID, input, context.signal)
          return {
            root: report.root,
            enabled: report.enabled,
            selection: report.selection,
            defaultEnabled: report.defaultEnabled,
          }
        }),
    },
    {
      name: "team_task_create",
      description:
        'Canonical call: tools.orch_uni.team_task_create({ subject: "...", description: "..." }). ' +
        "Create one unowned pending task on the shared Team task board of the caller's root session (Team mode must be enabled). " +
        "Optional blocked_by (task ids that must complete first), write_scopes (advisory workspace-relative prefixes, never a lock) " +
        "and evidence_required. Any member may create tasks. Returns JSON {ok, task} where task is the new view (id task-<n>, " +
        "revision 1, status pending, ready, writeScopeWarnings) or a typed code (TEAM_DISABLED|TEAM_INVALID_ARGUMENT|" +
        "TEAM_TASK_NOT_FOUND|TEAM_TASK_LIMIT|TEAM_TASK_DEPENDENCY_CYCLE|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_UNCONFIRMED).",
      input: TEAM_TASK_CREATE_INPUT,
      execute: (input, context) =>
        run(async () => ({ task: await service.createTask(context.sessionID, input, context.signal) })),
    },
    {
      name: "team_task_list",
      description:
        "Canonical call: tools.orch_uni.team_task_list({}). " +
        "List the shared Team task board in creation order: current views with readiness, owner, revision, blockers and " +
        "advisory writeScopeWarnings. Filters: status, owner|unowned, ready; paging cursor (offset) and limit (1..100, default 50). " +
        "Deleted tombstones are hidden unless status:'deleted' is requested. Read-only. Returns JSON {ok, tasks, total, nextCursor?} " +
        "or a typed code (TEAM_DISABLED|TEAM_INVALID_ARGUMENT|TEAM_NOT_FOUND|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_ABORTED).",
      input: TEAM_TASK_LIST_INPUT,
      execute: (input, context) =>
        run(async () => {
          const report = await service.listTasks(context.sessionID, input, context.signal)
          return {
            tasks: report.tasks,
            total: report.total,
            ...(report.nextCursor === undefined ? {} : { nextCursor: report.nextCursor }),
          }
        }),
    },
    {
      name: "team_task_get",
      description:
        'Canonical call: tools.orch_uni.team_task_get({ task_id: "task-1" }). ' +
        "Read the complete latest value of one shared task (including a deleted tombstone). Read-only. " +
        "Returns JSON {ok, task} or a typed code (TEAM_DISABLED|TEAM_INVALID_ARGUMENT|TEAM_TASK_NOT_FOUND|TEAM_UNAVAILABLE|TEAM_TIMEOUT).",
      input: TEAM_TASK_GET_INPUT,
      execute: (input, context) =>
        run(async () => {
          const taskId = (input as { task_id?: unknown } | undefined)?.task_id
          return { task: await service.getTask(context.sessionID, taskId, context.signal) }
        }),
    },
    {
      name: "team_task_update",
      description:
        'Canonical call: tools.orch_uni.team_task_update({ task_id: "task-1", expected_revision: 1, action: "claim" }). ' +
        "Compare-and-set task transition. Actions: claim (pending and ready, or reclaim a lease that expired on CAS), release, " +
        "renew (owner extends the lease), complete (owner/lead; evidence is required when the task or `full` policy demands it), " +
        "reopen, edit, set_dependencies, reassign (lead only; omit owner to unassign), delete (owner/lead; tombstone). " +
        "A stale expected_revision answers TEAM_TASK_STALE_REVISION with currentRevision — re-read with team_task_get first. " +
        "Task changes do not wake anyone: send_message is the explicit wake. Returns JSON {ok, task} or a typed code " +
        "(TEAM_DISABLED|TEAM_INVALID_ARGUMENT|TEAM_TASK_NOT_FOUND|TEAM_TASK_STALE_REVISION|TEAM_TASK_BLOCKED|" +
        "TEAM_TASK_INVALID_STATE|TEAM_TASK_DEPENDENCY_CYCLE|TEAM_FORBIDDEN|TEAM_EVIDENCE_REQUIRED|TEAM_NOT_FOUND|" +
        "TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_UNCONFIRMED).",
      input: TEAM_TASK_UPDATE_INPUT,
      execute: (input, context) =>
        run(async () => ({ task: await service.updateTask(context.sessionID, input, context.signal) })),
    },
    {
      name: "send_message",
      description:
        'Canonical call: tools.orch_uni.send_message({ to: "<member name>", text: "..." }). ' +
        "Send one direct message to another member of the caller's Team (to: a name from list_agents, 'lead' or a session id). " +
        "The message is queued in the durable ledger first, then delivered to the target session (steer); a delivery failure " +
        "marks the message failed without losing it. request_id makes the send idempotent: repeating the same id and text " +
        "returns the existing message (deduplicated:true, no second dispatch); different text answers TEAM_REQUEST_CONFLICT. " +
        "Returns JSON {ok, message, deduplicated, delivered} or a typed code (TEAM_DISABLED|TEAM_INVALID_ARGUMENT|TEAM_NOT_FOUND|" +
        "TEAM_REQUEST_CONFLICT|TEAM_MESSAGE_LIMIT|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_UNCONFIRMED).",
      input: SEND_MESSAGE_INPUT,
      execute: (input, context) =>
        run(async () => {
          const report = await service.sendMessage(context.sessionID, input, context.signal)
          return { message: report.message, deduplicated: report.deduplicated, delivered: report.delivered }
        }),
    },
    {
      name: "list_agents",
      description:
        "Canonical call: tools.orch_uni.list_agents({}). " +
        "List the members of the caller's Team derived from the live session tree: the lead (the root session) plus " +
        "indexed descendants, each with {name, sessionID, role, agent?, parentID?, current}. Names are what send_message, " +
        "team_task_list(owner) and interrupt_agent accept; session ids also work. Read-only; works without Team mode. " +
        "Returns JSON {ok, teamRoot, members}.",
      input: LIST_AGENTS_INPUT,
      execute: (_input, context) =>
        run(async () => {
          const report = await service.listAgents(context.sessionID, context.signal)
          return { teamRoot: report.teamRoot, members: report.members }
        }),
    },
    {
      name: "wait_agent",
      description:
        "Canonical call: tools.orch_uni.wait_agent({ timeout_ms: 10000 }). " +
        "Wait up to timeout_ms (default 10000, capped by options.team.waitMaxMs) for the caller's own unread inbox: returns " +
        "the queued/accepted messages addressed to the calling session and marks them read. Only inbox input ends the wait — " +
        "task changes and mode changes never wake or end it. Returns JSON {ok, timedOut, messages} or a typed code " +
        "(TEAM_DISABLED|TEAM_INVALID_ARGUMENT|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_ABORTED).",
      input: WAIT_AGENT_INPUT,
      execute: (input, context) =>
        run(async () => {
          const report = await service.waitAgent(context.sessionID, input, context.signal)
          return { timedOut: report.timedOut, messages: report.messages }
        }),
    },
    {
      name: "interrupt_agent",
      description:
        'Canonical call: tools.orch_uni.interrupt_agent({ agent: "<descendant name>" }). ' +
        "Stop the current turn of a descendant: only an ancestor (the lead or a parent) may interrupt, never self or a sibling; " +
        "the call returns when the host accepted the stop, not when the target is quiet. Queued messages and task ownership " +
        "are unchanged. Returns JSON {ok, sessionID, name} or a typed code (TEAM_INVALID_ARGUMENT|TEAM_NOT_FOUND|" +
        "TEAM_FORBIDDEN|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_ABORTED).",
      input: INTERRUPT_AGENT_INPUT,
      execute: (input, context) =>
        run(async () => {
          const report = await service.interruptAgent(context.sessionID, input, context.signal)
          return { sessionID: report.sessionID, name: report.name }
        }),
    },
    {
      name: "team_stats",
      description:
        "Canonical call: tools.orch_uni.team_stats({}). " +
        "Read-only coordination telemetry of the caller's team root derived from the durable ledger: task counts by " +
        "status and {claimCollisions, staleLeaseReclaims, wakes, duplicateWakes, duplicateWakeRate}. claimCollisions " +
        "counts claim attempts rejected on another member's live lease; staleLeaseReclaims counts expired-lease tasks " +
        "reclaimed on CAS; wakes counts delivered peer messages (accepted|read); duplicateWakes counts delivered " +
        "messages repeating the same sender, recipient and text while an earlier copy was still unread. Works while " +
        "Team mode is off. Returns JSON {ok, root, enabled, tasks, telemetry} or a typed code " +
        "(TEAM_INVALID_ARGUMENT|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_ABORTED).",
      input: TEAM_STATS_INPUT,
      execute: (input, context) =>
        run(async () => {
          const report = await service.teamStats(context.sessionID, input, context.signal)
          return { root: report.root, enabled: report.enabled, tasks: report.tasks, telemetry: report.telemetry }
        }),
    },
  ]
}
