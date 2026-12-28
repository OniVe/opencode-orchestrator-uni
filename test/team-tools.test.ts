/** Team tool definitions: canonical calls, JSON schemas, and the JSON answer envelope. */
import { describe, expect, test } from "bun:test"
import { DEFAULT_TEAM_CONFIG } from "../lib/team/options"
import type { TeamService } from "../lib/team/service"
import { TEAM_TOOL_NAMES, teamToolDefinitions } from "../lib/team/tools"
import { TeamError, type TeamTaskView } from "../lib/team/types"

const taskView: TeamTaskView = {
  id: "task-1",
  revision: 1,
  subject: "s",
  description: "d",
  status: "pending",
  blockedBy: [],
  writeScopes: [],
  evidenceRequired: false,
  evidence: [],
  generation: 0,
  createdAt: 1,
  updatedAt: 1,
  ready: true,
  leaseExpired: false,
  writeScopeWarnings: [],
}

function stubService(overrides: Partial<TeamService> = {}): TeamService {
  return {
    available: true,
    config: DEFAULT_TEAM_CONFIG,
    mode: async () => ({ root: "ses_root", enabled: true, selection: true, defaultEnabled: false }),
    createTask: async () => taskView,
    getTask: async () => taskView,
    listTasks: async () => ({ tasks: [taskView], total: 1 }),
    updateTask: async () => ({ ...taskView, status: "in_progress", revision: 2, owner: "empiric" }),
    sendMessage: async () => ({
      message: {
        id: "msg-1",
        revision: 2,
        fromId: "ses_root",
        fromName: "lead",
        toId: "ses_a",
        toName: "empiric",
        text: "hi",
        state: "accepted",
        createdAt: 1,
        updatedAt: 2,
      },
      deduplicated: false,
      delivered: true,
    }),
    listAgents: async () => ({ teamRoot: "ses_root", members: [] }),
    waitAgent: async () => ({ timedOut: true, messages: [] }),
    interruptAgent: async () => ({ sessionID: "ses_a", name: "empiric" }),
    teamStats: async () => ({
      root: "ses_root",
      enabled: true,
      tasks: { pending: 1, in_progress: 0, completed: 2, deleted: 0 },
      telemetry: { claimCollisions: 1, staleLeaseReclaims: 2, wakes: 4, duplicateWakes: 1, duplicateWakeRate: 0.25 },
    }),
    boardSnapshot: async () => ({
      root: "ses_root",
      enabled: true,
      tasks: [taskView],
      total: 1,
      counts: { pending: 1, in_progress: 0, completed: 2, deleted: 0 },
      telemetry: { claimCollisions: 1, staleLeaseReclaims: 2, wakes: 4, duplicateWakes: 1, duplicateWakeRate: 0.25 },
      members: [],
    }),
    handleEvent: async () => {},
    cleanup: async () => {},
    ...overrides,
  }
}

const context = { sessionID: "ses_root", signal: new AbortController().signal }

async function call(service: TeamService, name: string, input: unknown = {}) {
  const tool = teamToolDefinitions(service).find((candidate) => candidate.name === name)
  if (tool === undefined) throw new Error(`missing tool ${name}`)
  const response = await tool.execute(input, context)
  return JSON.parse(response.content) as Record<string, unknown>
}

describe("team tools", () => {
  test("ten tools are defined in the orch_uni namespace, each naming its canonical call and an object input", () => {
    const tools = teamToolDefinitions(stubService())
    expect(tools.map((tool) => tool.name)).toEqual([...TEAM_TOOL_NAMES])
    expect(tools).toHaveLength(10)
    for (const tool of tools) {
      expect(tool.description, tool.name).toContain(`Canonical call: tools.orch_uni.${tool.name}({`)
      expect(tool.description.length, tool.name).toBeGreaterThan(120)
      expect(tool.input.type, tool.name).toBe("object")
      expect(typeof tool.execute, tool.name).toBe("function")
      // Team tools add no system-prompt text: the static-prefix rule is testable here.
      expect(JSON.stringify(tool.input), tool.name).not.toContain("system")
    }
    const update = tools.find((tool) => tool.name === "team_task_update")!
    expect(update.input.required).toEqual(["task_id", "expected_revision", "action"])
    expect((update.input.properties as Record<string, { enum?: string[] }>).action?.enum).toEqual([
      "claim",
      "release",
      "renew",
      "complete",
      "reopen",
      "edit",
      "set_dependencies",
      "reassign",
      "delete",
    ])
    const create = tools.find((tool) => tool.name === "team_task_create")!
    expect(create.input.required).toEqual(["subject", "description"])
    expect(update.description).toContain("Mutations allow owner or lead")
    expect(update.description).toContain("lead never completes a member-claimed task")
    expect(update.description).toContain("complete only the owner")
    expect(update.description).toContain("TEAM_FORBIDDEN")
    expect(update.description).toContain("nor reassigns it to itself while its lease is live")
    expect(update.description).not.toContain("owner only")
    expect(update.description).toContain("TEAM_TASK_STALE_REVISION")
    expect(update.description).toContain("re-read team_task_get")
    expect(update.description).toContain("do not repeat complete or resend")
    const send = tools.find((tool) => tool.name === "send_message")!
    expect(send.description).toContain("retry SAME request_id+text")
    expect(send.description).toContain("failed/queued retry once in-process")
    expect(send.description).toContain("serialized")
    expect(send.description).toContain("abort after start finalizes")
    expect(send.description).toMatch(/codes \([^)]*TEAM_FENCED\|/)
    expect(send.description).toContain("never new request_id")
    expect(send.description).toContain("(sender,recipient,id)")
    expect(send.description).toContain("2048-key registry")
    expect(send.description).toContain("maybeDelivered")
    expect(send.description).toContain("evicted:true")
    // R12: text schema carries maxLength 65536.
    const sendSchema = send.input as {
      properties?: { text?: { maxLength?: number }; request_id?: { description?: string } }
    }
    expect(sendSchema.properties?.text?.maxLength).toBe(65536)
    expect(sendSchema.properties?.request_id?.description).toContain("(sender, recipient, id)")
    const wait = tools.find((tool) => tool.name === "wait_agent")!
    expect(wait.description).toContain("accepted messages")
    expect(wait.description).toContain("queued in-flight not returned")
    expect(wait.description).toContain("orphan healed by sender retry while failed snapshot retained")
    expect(wait.description).toContain("delivered:false, evicted:true")
    const stats = tools.find((tool) => tool.name === "team_stats")!
    expect(stats.description).toContain("(read or unread)")
  })

  test("successful answers are compact JSON with ok:true and the operation payload", async () => {
    const service = stubService()
    expect(await call(service, "team_mode", {})).toMatchObject({ ok: true, root: "ses_root", enabled: true })
    expect(await call(service, "team_task_create", { subject: "s", description: "d" })).toMatchObject({
      ok: true,
      task: { id: "task-1", revision: 1 },
    })
    expect(await call(service, "team_task_list", {})).toEqual({ ok: true, tasks: [taskView], total: 1 })
    expect(await call(service, "team_task_get", { task_id: "task-1" })).toMatchObject({
      ok: true,
      task: { id: "task-1" },
    })
    expect(
      await call(service, "team_task_update", { task_id: "task-1", expected_revision: 1, action: "claim" }),
    ).toMatchObject({
      ok: true,
      task: { status: "in_progress", owner: "empiric", revision: 2 },
    })
    expect(await call(service, "send_message", { to: "empiric", text: "hi" })).toMatchObject({
      ok: true,
      deduplicated: false,
      delivered: true,
      message: { id: "msg-1", state: "accepted" },
    })
    expect(await call(service, "list_agents", {})).toEqual({ ok: true, teamRoot: "ses_root", members: [] })
    expect(await call(service, "wait_agent", {})).toEqual({ ok: true, timedOut: true, messages: [] })
    expect(await call(service, "interrupt_agent", { agent: "empiric" })).toEqual({
      ok: true,
      sessionID: "ses_a",
      name: "empiric",
    })
    expect(await call(service, "team_stats", {})).toEqual({
      ok: true,
      root: "ses_root",
      enabled: true,
      tasks: { pending: 1, in_progress: 0, completed: 2, deleted: 0 },
      telemetry: { claimCollisions: 1, staleLeaseReclaims: 2, wakes: 4, duplicateWakes: 1, duplicateWakeRate: 0.25 },
    })
  })

  test("TeamError answers {ok:false, code, message, details}; any other failure is TEAM_INTERNAL", async () => {
    const disabled = stubService({
      createTask: async () => {
        throw new TeamError("TEAM_DISABLED", "Agent Teams is disabled", { root: "ses_root" })
      },
    })
    expect(await call(disabled, "team_task_create", {})).toEqual({
      ok: false,
      code: "TEAM_DISABLED",
      message: "Agent Teams is disabled",
      details: { root: "ses_root" },
    })
    const broken = stubService({
      getTask: async () => {
        throw new TypeError("boom")
      },
    })
    expect(await call(broken, "team_task_get", { task_id: "task-1" })).toEqual({
      ok: false,
      code: "TEAM_INTERNAL",
      message: "boom",
    })
  })

  test("tools forward the calling session id and the abort signal", async () => {
    const seen: Array<{ id: string; signal?: AbortSignal }> = []
    const service = stubService({
      listTasks: async (sessionID, _args, signal) => {
        seen.push({ id: sessionID, signal })
        return { tasks: [], total: 0 }
      },
    })
    const controller = new AbortController()
    const tool = teamToolDefinitions(service).find((candidate) => candidate.name === "team_task_list")!
    await tool.execute({}, { sessionID: "ses_caller", signal: controller.signal })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.id).toBe("ses_caller")
    expect(seen[0]?.signal).toBe(controller.signal)
  })

  test("TEAM_MODE_UNAVAILABLE from a light session is returned as the typed JSON refusal", async () => {
    const service = stubService({
      createTask: async () => {
        throw new TeamError("TEAM_MODE_UNAVAILABLE", "Team is unavailable in light mode")
      },
    })
    expect(await call(service, "team_task_create", { subject: "s", description: "d" })).toEqual({
      ok: false,
      code: "TEAM_MODE_UNAVAILABLE",
      message: "Team is unavailable in light mode",
    })
  })
})
