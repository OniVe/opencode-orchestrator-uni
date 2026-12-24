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
import type { TeamToolDefinition } from "./tool-types"
import { TeamError } from "./types"

export type { TeamToolContext, TeamToolDefinition } from "./tool-types"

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
      description: "Set Team mode for caller's root; omit to read.",
    },
  },
  additionalProperties: false,
} as const

const TEAM_TASK_CREATE_INPUT = {
  type: "object",
  required: ["subject", "description"],
  properties: {
    subject: { type: "string", description: "Task title (max 200 chars)." },
    description: {
      type: "string",
      description: "Details and acceptance criteria (max 16384 chars).",
    },
    blocked_by: {
      type: "array",
      items: { type: "string" },
      description: "Blocker task ids; must complete before claim.",
    },
    write_scopes: {
      type: "array",
      items: { type: "string" },
      description:
        "Advisory workspace-relative prefixes; no absolute paths, '..' or globs. Omit or [] if no files change.",
    },
    evidence_required: {
      type: "boolean",
      description:
        "Require evidence on complete for this task; effective when this flag or options.team.requireEvidence is true (default from the plugin policy).",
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
      description: "Status filter; deleted tombstones only if requested.",
    },
    owner: {
      type: "string",
      description: "Owner filter: member name, 'lead' or session id; cannot combine with unowned.",
    },
    unowned: { type: "boolean", description: "Unowned filter; cannot combine with owner." },
    ready: { type: "boolean", description: "Filter ready tasks (pending, all blockers completed)." },
    cursor: { type: "integer", description: "Zero-based offset; default 0." },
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
      description: "Current revision from team_task_get/list (CAS precondition).",
    },
    action: {
      type: "string",
      enum: ["claim", "release", "renew", "complete", "reopen", "edit", "set_dependencies", "reassign", "delete"],
      description: "Transition; claim needs pending/ready or expired lease; reassign is lead only.",
    },
    subject: { type: "string", description: "New title for edit." },
    description: { type: "string", description: "New details for edit." },
    blocked_by: {
      type: "array",
      items: { type: "string" },
      description: "Full blocker list for set_dependencies (or edit).",
    },
    write_scopes: {
      type: "array",
      items: { type: "string" },
      description: "New advisory write scopes for edit; [] clears, omit keeps.",
    },
    evidence_required: { type: "boolean", description: "New evidence gate flag for edit." },
    evidence: {
      type: "array",
      items: { type: "string" },
      description:
        "Evidence refs for complete: 'snapshot:<sha256>', 'report:<schema>/v1', 'test:<name>' or 'diff:<ref>'.",
    },
    owner: {
      type: "string",
      description: "Agent name, 'lead' or session id for reassign; omit to unassign.",
    },
  },
  additionalProperties: false,
} as const

const SEND_MESSAGE_INPUT = {
  type: "object",
  required: ["to", "text"],
  properties: {
    to: { type: "string", description: "Recipient: member name from list_agents, 'lead' or session id." },
    text: { type: "string", description: "Message text (byte-bounded)." },
    request_id: {
      type: "string",
      description: "Idempotency key ([a-zA-Z0-9._:-]{1,128}); same key+text does not resend.",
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
      description: "Max wait in ms (default 10000, capped by options.team.waitMaxMs).",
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
        "Canonical call: tools.orch_uni.team_mode({ enabled: true }) from the root session, or team_mode({}) to read it. " +
        "Team mode is enabled by default for new roots in team/full modes; only the lead (root) may disable or enable it " +
        "per root, and descendants follow the live root. While disabled every other team tool answers TEAM_DISABLED; set " +
        "options.team.defaultEnabled:false for opt-in. Returns {ok, root, enabled, selection, defaultEnabled} or typed " +
        "codes TEAM_FORBIDDEN|TEAM_INVALID_ARGUMENT|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_UNCONFIRMED.",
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
        "Create an unowned pending task on the caller's shared Team board (Team mode enabled); any member may create. " +
        "Optional blocked_by, write_scopes (advisory workspace-relative prefixes, never a lock), evidence_required. " +
        "Returns {ok, task} (new view with id task-<n>, revision 1, ready, writeScopeWarnings) or typed codes " +
        "TEAM_DISABLED|TEAM_INVALID_ARGUMENT|TEAM_TASK_NOT_FOUND|TEAM_TASK_LIMIT|TEAM_TASK_DEPENDENCY_CYCLE|" +
        "TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_UNCONFIRMED.",
      input: TEAM_TASK_CREATE_INPUT,
      execute: (input, context) =>
        run(async () => ({ task: await service.createTask(context.sessionID, input, context.signal) })),
    },
    {
      name: "team_task_list",
      description:
        "Canonical call: tools.orch_uni.team_task_list({}). " +
        "List the shared Team board in creation order with readiness, owner, revision, blockers and advisory " +
        "writeScopeWarnings. Filters: status, owner|unowned, ready; cursor and limit (1..100, default 50). Deleted tombstones " +
        "are hidden unless status:'deleted' is requested. Read-only. Returns {ok, tasks, total, nextCursor?} or typed codes " +
        "TEAM_DISABLED|TEAM_INVALID_ARGUMENT|TEAM_NOT_FOUND|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_ABORTED.",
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
        "Read the complete latest value of one shared task, including a deleted tombstone. Read-only. " +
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
        "CAS. Actions: claim (pending/ready or expired lease), release, renew, complete (owner only: " +
        "lead completes only its own task, not a member-claimed one; evidence when required), " +
        "reopen, edit, set_dependencies, reassign (lead only; omit owner to unassign), delete (owner/lead; tombstone). " +
        "Stale expected_revision answers TEAM_TASK_STALE_REVISION with currentRevision: re-read team_task_get; if " +
        "already completed, do not repeat complete or resend. Task changes do not wake; send_message wakes. " +
        "Returns {ok, task} or typed TEAM_* codes (notably TEAM_TASK_STALE_REVISION, TEAM_TASK_BLOCKED, " +
        "TEAM_EVIDENCE_REQUIRED, TEAM_FORBIDDEN, TEAM_DISABLED).",
      input: TEAM_TASK_UPDATE_INPUT,
      execute: (input, context) =>
        run(async () => ({ task: await service.updateTask(context.sessionID, input, context.signal) })),
    },
    {
      name: "send_message",
      description:
        'Canonical call: tools.orch_uni.send_message({ to: "<member name>", text: "..." }). ' +
        "Send to a Team member (name from list_agents, 'lead' or session id). Queued durably, delivered (steer); " +
        "failure marks it failed, never lost. request_id idempotent: same id+text returns the message " +
        "(deduplicated:true); different text is TEAM_REQUEST_CONFLICT. Send one final report per task (no ack); on " +
        "error/TEAM_FENCED/timeout retry the SAME request_id and text: if the first write landed it returns " +
        "deduplicated:true; never resend the same report with a new request_id. " +
        "Returns {ok, message, deduplicated, delivered} or codes (TEAM_DISABLED|" +
        "TEAM_INVALID_ARGUMENT|TEAM_NOT_FOUND|TEAM_REQUEST_CONFLICT|TEAM_MESSAGE_LIMIT|TEAM_UNAVAILABLE|TEAM_TIMEOUT|" +
        "TEAM_UNCONFIRMED).",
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
        "List the caller Team members from the live session tree: lead (root) plus indexed descendants, each " +
        "{name, sessionID, role, agent?, parentID?, title?, current}. Names are accepted by send_message, " +
        "team_task_list(owner) and interrupt_agent; session ids also work. Read-only; works without Team mode. " +
        "Returns {ok, teamRoot, members}.",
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
        "Wait up to timeout_ms (default 10000, capped by options.team.waitMaxMs) for the caller's unread inbox: returns " +
        "messages addressed to the caller and marks them read. Only inbox input ends the wait; task/mode " +
        "changes never wake it. Returns {ok, timedOut, messages} or typed codes " +
        "TEAM_DISABLED|TEAM_INVALID_ARGUMENT|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_ABORTED.",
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
        "Stop a descendant's current turn: only an ancestor (lead or parent) may interrupt, never self or a sibling; " +
        "returns when the host accepted the stop, not when the target is quiet. Queues and ownership unchanged. " +
        "Returns {ok, sessionID, name} or typed codes " +
        "TEAM_INVALID_ARGUMENT|TEAM_NOT_FOUND|TEAM_FORBIDDEN|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_ABORTED.",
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
        "Read-only coordination telemetry of the caller root from the durable ledger: task counts by status and " +
        "{claimCollisions, staleLeaseReclaims, wakes, duplicateWakes, duplicateWakeRate}: claims rejected on a live lease, " +
        "expired-lease claims, delivered messages, repeated unread sender/recipient/text. Works while Team mode is off. " +
        "Returns {ok, root, enabled, tasks, telemetry} or typed codes " +
        "TEAM_INVALID_ARGUMENT|TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_ABORTED.",
      input: TEAM_STATS_INPUT,
      execute: (input, context) =>
        run(async () => {
          const report = await service.teamStats(context.sessionID, input, context.signal)
          return { root: report.root, enabled: report.enabled, tasks: report.tasks, telemetry: report.telemetry }
        }),
    },
  ]
}
