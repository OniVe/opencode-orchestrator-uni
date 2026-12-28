/**
 * Team service over a mock host: durable ledger, writer fencing, rebuild after
 * reload, mode gating, tree identity, task board tools, lease heartbeats,
 * liveness-checked terminal release, peer inbox and ancestor-only interrupt.
 */
import { describe, expect, test } from "bun:test"
import type { Plugin } from "@opencode/plugin"
import { transitionMessage } from "../lib/team/board"
import type { TeamConfig } from "../lib/team/options"
import { createTeamService, type TeamService } from "../lib/team/service"
import { TEAM_LEDGER_KEY_PREFIX, TEAM_METADATA_KEY, TeamError, type TeamTaskView } from "../lib/team/types"
import { buildTeamBoard } from "../lib/team/ui-board"
import { SESSION_INDEX_KEY, SessionIndex } from "../lib/tools"
import { memoryStorage } from "./support/harness"

interface SessionInfo {
  readonly id: string
  readonly parentID?: string
  readonly agent?: string
  readonly outcome?: string
  readonly title?: string
}

interface HostOptions {
  readonly storage?: Map<string, unknown>
  readonly sessions?: Record<string, SessionInfo>
  readonly index?: Record<string, string>
  readonly config?: Partial<TeamConfig>
  readonly writerId?: string
  readonly fenceWaitMs?: number
  readonly deliveryTimeoutMs?: number
  readonly orphanQueuedTtlMs?: number
  readonly now?: () => number
  readonly timeoutMs?: number
  readonly failSynthetic?: boolean
  readonly failSet?: boolean
  readonly hangGet?: boolean
  readonly metadata?: Record<string, Record<string, unknown>>
  readonly noStorage?: boolean
  readonly onActivityChange?: (sessionID: string) => void
  readonly storageGetHook?: (key: string, value: unknown) => unknown
  readonly storageSetHook?: (key: string, value: unknown) => void
  readonly modeOf?: (sessionID: string) => "light" | "team" | "full"
  readonly requireEvidenceFor?: (rootID: string) => boolean
}

async function host(options: HostOptions = {}) {
  const storage = options.storage ?? new Map<string, unknown>()
  if (options.index !== undefined && !storage.has(SESSION_INDEX_KEY)) {
    storage.set(SESSION_INDEX_KEY, { version: 1, children: { ...options.index } })
  }
  const sessions = new Map<string, SessionInfo>(Object.entries(options.sessions ?? {}))
  const synthetic: unknown[] = []
  const interrupted: string[] = []
  const metadata = new Map<string, Record<string, unknown>>(Object.entries(options.metadata ?? {}))
  const metadataUpdates: Array<{ sessionID: string; metadata: Record<string, unknown> }> = []
  const activityChanges: string[] = []
  let failSet = options.failSet === true
  let failUpdate = false
  const store = memoryStorage(storage)
  const wrappedStorage = {
    ...store,
    get: async (key: string) => {
      if (options.hangGet === true) return await new Promise<unknown>(() => {})
      const value = await store.get(key)
      return options.storageGetHook === undefined ? value : options.storageGetHook(key, value)
    },
    set: async (key: string, value: unknown) => {
      if (failSet) throw new Error("storage write failed")
      await store.set(key, value as Parameters<typeof store.set>[1])
      options.storageSetHook?.(key, value)
    },
  }
  const ctx = {
    location: { directory: process.cwd() },
    options: {},
    ...(options.noStorage === true ? {} : { storage: wrappedStorage }),
    session: {
      get: async (input: { sessionID: string }) => {
        const info = sessions.get(input.sessionID)
        if (info === undefined)
          throw Object.assign(new Error(`session ${input.sessionID} not found`), { _tag: "Session.NotFoundError" })
        const stored = metadata.get(input.sessionID)
        return stored === undefined ? info : { ...info, metadata: stored }
      },
      update: async (input: { sessionID: string; metadata: Record<string, unknown> }) => {
        if (failUpdate) throw new Error("metadata store offline")
        metadataUpdates.push({ sessionID: input.sessionID, metadata: input.metadata })
        metadata.set(input.sessionID, input.metadata)
        return {}
      },
      synthetic: async (input: unknown) => {
        if (options.failSynthetic === true) throw new Error("delivery down")
        synthetic.push(input)
        return { id: "inbox_msg" }
      },
      interrupt: async (input: { sessionID: string }) => {
        interrupted.push(input.sessionID)
        return {}
      },
    },
  }
  const index = new SessionIndex(memoryStorage(storage))
  await index.ensureLoaded()
  const service: TeamService = await createTeamService(ctx as unknown as Plugin.Context, {
    sessionIndex: index,
    ...(options.noStorage === true ? {} : { storage: wrappedStorage as unknown as Plugin.Context["storage"] }),
    events: false,
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.writerId === undefined ? {} : { writerId: options.writerId }),
    ...(options.fenceWaitMs === undefined ? {} : { fenceWaitMs: options.fenceWaitMs }),
    ...(options.deliveryTimeoutMs === undefined ? {} : { deliveryTimeoutMs: options.deliveryTimeoutMs }),
    ...(options.orphanQueuedTtlMs === undefined ? {} : { orphanQueuedTtlMs: options.orphanQueuedTtlMs }),
    ...(options.now === undefined ? {} : { now: options.now }),
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.modeOf === undefined ? {} : { modeOf: options.modeOf }),
    ...(options.requireEvidenceFor === undefined ? {} : { requireEvidenceFor: options.requireEvidenceFor }),
    onActivityChange: (sessionID: string) => {
      activityChanges.push(sessionID)
      options.onActivityChange?.(sessionID)
    },
  })
  return {
    service,
    storage,
    storageApi: wrappedStorage,
    sessions,
    synthetic,
    interrupted,
    metadata,
    metadataUpdates,
    activityChanges,
    index,
    ctx,
    setFailWrite: (value: boolean) => {
      failSet = value
    },
    setFailUpdate: (value: boolean) => {
      failUpdate = value
    },
  }
}

const TREE: Record<string, SessionInfo> = {
  ses_root: { id: "ses_root", agent: "build", title: "  Root goal  " },
  ses_a: { id: "ses_a", parentID: "ses_root", agent: "empiric", title: "Fix parser" },
  ses_b: { id: "ses_b", parentID: "ses_root", agent: "invariant" },
  ses_c: { id: "ses_c", parentID: "ses_a", agent: "empiric", title: "   " },
  // Not present in the session index: only session.get knows its parent.
  ses_x: { id: "ses_x", parentID: "ses_root", agent: "build" },
  ses_other: { id: "ses_other", agent: "build" },
  ses_orphan: { id: "ses_orphan", parentID: "ses_root", agent: "general" },
}
const INDEX: Record<string, string> = { ses_a: "ses_root", ses_b: "ses_root", ses_c: "ses_a" }

async function errorOf(promise: Promise<unknown>): Promise<TeamError | undefined> {
  try {
    await promise
    return undefined
  } catch (error) {
    return error instanceof TeamError ? error : new TeamError("TEAM_INTERNAL", String(error))
  }
}

describe("team service: modes and identity", () => {
  test("team mode is on by default for new roots, lead-only to toggle, and tools answer TEAM_DISABLED once disabled", async () => {
    const { service } = await host({ sessions: TREE, index: INDEX })
    expect(await service.mode("ses_root", {})).toMatchObject({
      root: "ses_root",
      enabled: true,
      selection: null,
      defaultEnabled: true,
    })
    // Descendants follow the live root's default.
    expect(await service.mode("ses_a", {})).toMatchObject({ root: "ses_root", enabled: true })
    const task = await service.createTask("ses_a", { subject: "s", description: "d" })
    expect(task.id).toBe("task-1")
    const forbidden = await errorOf(service.mode("ses_a", { enabled: false }))
    expect(forbidden?.code).toBe("TEAM_FORBIDDEN")
    expect(await service.mode("ses_root", { enabled: false })).toMatchObject({ enabled: false, selection: false })
    expect(await service.mode("ses_a", {})).toMatchObject({ root: "ses_root", enabled: false })
    expect((await errorOf(service.listTasks("ses_root", {})))?.code).toBe("TEAM_DISABLED")
    expect((await errorOf(service.createTask("ses_root", { subject: "s", description: "d" })))?.code).toBe(
      "TEAM_DISABLED",
    )
    expect(await service.mode("ses_root", { enabled: true })).toMatchObject({ enabled: true, selection: true })
    expect((await service.createTask("ses_root", { subject: "s", description: "d" })).id).toBe("task-2")

    // Explicit defaultEnabled:false restores the old per-root opt-in.
    const optIn = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: false } })
    expect(await optIn.service.mode("ses_root", {})).toMatchObject({
      root: "ses_root",
      enabled: false,
      selection: null,
      defaultEnabled: false,
    })
    expect((await errorOf(optIn.service.createTask("ses_root", { subject: "s", description: "d" })))?.code).toBe(
      "TEAM_DISABLED",
    )
    expect((await errorOf(optIn.service.mode("ses_a", { enabled: true })))?.code).toBe("TEAM_FORBIDDEN")
    expect(await optIn.service.mode("ses_root", { enabled: true })).toMatchObject({ enabled: true, selection: true })
    expect((await optIn.service.createTask("ses_root", { subject: "s", description: "d" })).id).toBe("task-1")
  })

  test("defaultEnabled turns Team mode on for roots without a saved selection", async () => {
    const { service } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    expect(await service.mode("ses_root", {})).toMatchObject({ enabled: true, selection: null, defaultEnabled: true })
    expect((await service.createTask("ses_root", { subject: "s", description: "d" })).id).toBe("task-1")
  })

  test("team identity is the session tree: index chain, bounded session.get fallback, and member names", async () => {
    const { service, storage } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    // ses_x is not in the index; its parentID comes from session.get → root is ses_root.
    const task = await service.createTask("ses_x", { subject: "from fallback", description: "d" })
    expect(task.id).toBe("task-1")
    const keys = [...storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))
    expect(keys).toEqual([`${TEAM_LEDGER_KEY_PREFIX}ses_root`])
    const agents = await service.listAgents("ses_c")
    expect(agents.teamRoot).toBe("ses_root")
    expect(agents.members.map((member) => member.name).sort()).toEqual([
      "empiric-es_a",
      "empiric-es_c",
      "invariant",
      "lead",
    ])
    expect(agents.members.find((member) => member.sessionID === "ses_c")).toMatchObject({
      name: "empiric-es_c",
      role: "member",
      agent: "empiric",
      current: true,
    })
    expect(agents.members.find((member) => member.role === "lead")).toMatchObject({
      name: "lead",
      sessionID: "ses_root",
      title: "Root goal",
    })
    // Session titles are display-only: trimmed when set, omitted when untitled or whitespace-only.
    expect(agents.members.find((member) => member.sessionID === "ses_a")).toMatchObject({
      name: "empiric-es_a",
      title: "Fix parser",
    })
    for (const sessionID of ["ses_b", "ses_c"]) {
      const member = agents.members.find((candidate) => candidate.sessionID === sessionID)
      expect(member?.name).toBe(sessionID === "ses_b" ? "invariant" : "empiric-es_c")
      expect(Object.hasOwn(member ?? {}, "title")).toBe(false)
    }
    // The board projection always carries a string title (`""` when unavailable) and keeps its shape.
    const board = await buildTeamBoard(service, "ses_c")
    expect(board.members.find((member) => member.sessionID === "ses_root")?.title).toBe("Root goal")
    expect(board.members.find((member) => member.sessionID === "ses_a")?.title).toBe("Fix parser")
    expect(board.members.find((member) => member.sessionID === "ses_b")?.title).toBe("")
    expect(board.members.find((member) => member.sessionID === "ses_c")?.title).toBe("")
    expect(Object.keys(board).sort()).toEqual([
      "available",
      "counts",
      "enabled",
      "members",
      "root",
      "tasks",
      "telemetry",
      "total",
    ])
    // An unrelated root has its own team.
    expect((await service.listAgents("ses_other")).teamRoot).toBe("ses_other")
  })

  test("light mode refuses every Team operation and suppresses events/ledger writes for its root", async () => {
    let light = true
    const h = await host({
      sessions: TREE,
      index: INDEX,
      modeOf: (sessionID) => (sessionID === "ses_other" && light ? "light" : "team"),
    })
    const refused = await errorOf(h.service.mode("ses_other", {}))
    expect(refused?.code).toBe("TEAM_MODE_UNAVAILABLE")
    for (const operation of [
      h.service.createTask("ses_other", { subject: "s", description: "d" }),
      h.service.getTask("ses_other", "task-1"),
      h.service.listTasks("ses_other", {}),
      h.service.updateTask("ses_other", { task_id: "task-1", expected_revision: 1, action: "claim" }),
      h.service.sendMessage("ses_other", { to: "lead", text: "x" }),
      h.service.listAgents("ses_other"),
      h.service.waitAgent("ses_other", { timeout_ms: 0 }),
      h.service.interruptAgent("ses_other", { agent: "empiric" }),
      h.service.teamStats("ses_other", {}),
      h.service.boardSnapshot("ses_other", 10),
    ]) {
      expect((await errorOf(operation))?.code).toBe("TEAM_MODE_UNAVAILABLE")
    }
    // Events for a light root write no ledger, no auto task and emit no activity change.
    await h.service.handleEvent({ type: "session.execution.started", created: 1, data: { sessionID: "ses_other" } })
    await h.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_other", goal: { objective: "Hidden", status: "active" } },
    })
    await h.service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_other", title: "Renamed" } })
    await h.service.handleEvent({ type: "session.execution.failed", data: { sessionID: "ses_other" } })
    await h.service.handleEvent({ type: "session.deleted", data: { sessionID: "ses_other" } })
    await h.service.handleEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_other" } })
    expect([...h.storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))).toEqual([])
    expect(h.activityChanges).toEqual([])
    // buildTeamBoard with the mode predicate answers the unavailable board without touching the service.
    const board = await buildTeamBoard(h.service, "ses_other", undefined, (sessionID) =>
      sessionID === "ses_other" && light ? "light" : "team",
    )
    expect(board.available).toBe(false)
    // Switching the same root to team later has no hidden state from its light phase.
    light = false
    expect(await h.service.createTask("ses_other", { subject: "visible", description: "d" })).toMatchObject({
      id: "task-1",
      subject: "visible",
    })
    // A light root suppresses lease/terminal bookkeeping even for an existing
    // in-progress task: the ledger and activity stream stay unchanged.
    const claimed = await h.service.updateTask("ses_other", {
      task_id: "task-1",
      expected_revision: 1,
      action: "claim",
    })
    expect(claimed.status).toBe("in_progress")
    const ledgerKey = `${TEAM_LEDGER_KEY_PREFIX}ses_other`
    const ledgerEvents = () => (h.storage.get(ledgerKey) as { readonly events: unknown[] }).events.length
    const beforeEvents = ledgerEvents()
    const beforeChanges = h.activityChanges.length
    light = true
    await h.service.handleEvent({ type: "session.execution.started", created: 2, data: { sessionID: "ses_other" } })
    await h.service.handleEvent({ type: "session.execution.failed", data: { sessionID: "ses_other" } })
    await h.service.handleEvent({ type: "session.deleted", data: { sessionID: "ses_other" } })
    await h.service.handleEvent({ type: "session.idle", data: { sessionID: "ses_other" } })
    await h.service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_other", title: "Renamed again" } })
    await h.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_other", goal: { objective: "Hidden", status: "active" } },
    })
    expect(ledgerEvents()).toBe(beforeEvents)
    expect(h.activityChanges).toHaveLength(beforeChanges)
  })

  test("requireEvidenceFor resolves the evidence gate per root for create and complete", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      requireEvidenceFor: (rootID) => rootID === "ses_root",
    })
    const strict = await h.service.createTask("ses_root", { subject: "strict", description: "d" })
    expect(strict.evidenceRequired).toBe(true)
    await h.service.updateTask("ses_root", { task_id: strict.id, expected_revision: 1, action: "claim" })
    expect(
      (
        await errorOf(
          h.service.updateTask("ses_root", { task_id: strict.id, expected_revision: 2, action: "complete" }),
        )
      )?.code,
    ).toBe("TEAM_EVIDENCE_REQUIRED")
    await h.service.updateTask("ses_root", {
      task_id: strict.id,
      expected_revision: 2,
      action: "complete",
      evidence: ["test:unit"],
    })

    const relaxed = await h.service.createTask("ses_other", { subject: "relaxed", description: "d" })
    expect(relaxed.evidenceRequired).toBe(false)
    await h.service.updateTask("ses_other", { task_id: relaxed.id, expected_revision: 1, action: "claim" })
    expect(
      await h.service.updateTask("ses_other", { task_id: relaxed.id, expected_revision: 2, action: "complete" }),
    ).toMatchObject({ status: "completed" })
  })

  test("F6: policy evidence gate applies to evidence_required:false tasks; task-level gate stays with policy off; switching to full gates existing tasks", async () => {
    // (a) Static policy requireEvidence=true + task evidence_required:false still requires evidence.
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, requireEvidence: true },
    })
    const policyTask = await h.service.createTask("ses_root", {
      subject: "policy",
      description: "d",
      evidence_required: false,
    })
    expect(policyTask.evidenceRequired).toBe(false)
    await h.service.updateTask("ses_root", { task_id: policyTask.id, expected_revision: 1, action: "claim" })
    expect(
      (
        await errorOf(
          h.service.updateTask("ses_root", { task_id: policyTask.id, expected_revision: 2, action: "complete" }),
        )
      )?.code,
    ).toBe("TEAM_EVIDENCE_REQUIRED")
    // Invalid evidence under the policy gate is refused too (covers the evidenceCheck condition).
    expect(
      (
        await errorOf(
          h.service.updateTask("ses_root", {
            task_id: policyTask.id,
            expected_revision: 2,
            action: "complete",
            evidence: ["note:nope"],
          }),
        )
      )?.code,
    ).toBe("TEAM_EVIDENCE_REQUIRED")
    expect(
      await h.service.updateTask("ses_root", {
        task_id: policyTask.id,
        expected_revision: 2,
        action: "complete",
        evidence: ["test:f6"],
      }),
    ).toMatchObject({ status: "completed", evidence: ["test:f6"] })

    // Dynamic requireEvidenceFor=true + evidence_required:false behaves the same.
    const dyn = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, requireEvidence: false },
      requireEvidenceFor: () => true,
    })
    const dynTask = await dyn.service.createTask("ses_root", {
      subject: "dyn",
      description: "d",
      evidence_required: false,
    })
    expect(dynTask.evidenceRequired).toBe(false)
    await dyn.service.updateTask("ses_root", { task_id: dynTask.id, expected_revision: 1, action: "claim" })
    expect(
      (
        await errorOf(
          dyn.service.updateTask("ses_root", { task_id: dynTask.id, expected_revision: 2, action: "complete" }),
        )
      )?.code,
    ).toBe("TEAM_EVIDENCE_REQUIRED")
    expect(
      await dyn.service.updateTask("ses_root", {
        task_id: dynTask.id,
        expected_revision: 2,
        action: "complete",
        evidence: ["test:dyn"],
      }),
    ).toMatchObject({ status: "completed" })

    // (b) Policy off: task-level evidence_required:true still gates; evidence_required:false completes freely.
    const off = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, requireEvidence: false },
      requireEvidenceFor: () => false,
    })
    const requiredTask = await off.service.createTask("ses_root", {
      subject: "required",
      description: "d",
      evidence_required: true,
    })
    expect(requiredTask.evidenceRequired).toBe(true)
    await off.service.updateTask("ses_root", { task_id: requiredTask.id, expected_revision: 1, action: "claim" })
    expect(
      (
        await errorOf(
          off.service.updateTask("ses_root", {
            task_id: requiredTask.id,
            expected_revision: 2,
            action: "complete",
          }),
        )
      )?.code,
    ).toBe("TEAM_EVIDENCE_REQUIRED")
    expect(
      await off.service.updateTask("ses_root", {
        task_id: requiredTask.id,
        expected_revision: 2,
        action: "complete",
        evidence: ["test:required"],
      }),
    ).toMatchObject({ status: "completed" })
    const freeTask = await off.service.createTask("ses_root", {
      subject: "free",
      description: "d",
      evidence_required: false,
    })
    expect(freeTask.evidenceRequired).toBe(false)
    await off.service.updateTask("ses_root", { task_id: freeTask.id, expected_revision: 1, action: "claim" })
    expect(
      await off.service.updateTask("ses_root", {
        task_id: freeTask.id,
        expected_revision: 2,
        action: "complete",
      }),
    ).toMatchObject({ status: "completed", evidence: [] })

    // (c) Task created in team policy (evidence_required:false), then policy switches to true: complete is gated.
    let policy = false
    const switched = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, requireEvidence: false },
      requireEvidenceFor: () => policy,
    })
    const teamTask = await switched.service.createTask("ses_root", {
      subject: "team-created",
      description: "d",
      evidence_required: false,
    })
    expect(teamTask.evidenceRequired).toBe(false)
    await switched.service.updateTask("ses_root", { task_id: teamTask.id, expected_revision: 1, action: "claim" })
    policy = true
    expect(
      (
        await errorOf(
          switched.service.updateTask("ses_root", { task_id: teamTask.id, expected_revision: 2, action: "complete" }),
        )
      )?.code,
    ).toBe("TEAM_EVIDENCE_REQUIRED")
    expect(
      await switched.service.updateTask("ses_root", {
        task_id: teamTask.id,
        expected_revision: 2,
        action: "complete",
        evidence: ["test:switched"],
      }),
    ).toMatchObject({ status: "completed" })
  })
})

describe("team service: durable ledger", () => {
  test("state is rebuilt from the ledger on a fresh instance; a foreign live writer is fenced, takeover bumps epoch", async () => {
    let clock = 10_000
    const storage = new Map<string, unknown>()
    const first = await host({ storage, sessions: TREE, index: INDEX, writerId: "writer-1", now: () => clock })
    await first.service.mode("ses_root", { enabled: true })
    const task = await first.service.createTask("ses_root", { subject: "one", description: "d", writeScopes: ["src"] })
    const claimed = await first.service.updateTask("ses_a", { task_id: task.id, expected_revision: 1, action: "claim" })
    expect(claimed.owner).toBe("empiric-es_a")

    // A second live instance with a fresh writer id cannot interleave writes.
    const second = await host({ storage, sessions: TREE, index: INDEX, writerId: "writer-2", now: () => clock })
    const fenced = await errorOf(second.service.createTask("ses_root", { subject: "two", description: "d" }))
    expect(fenced?.code).toBe("TEAM_FENCED")
    expect(fenced?.details).toMatchObject({ writerId: "writer-1" })
    // Reads still work and see the rebuilt projection.
    expect((await second.service.getTask("ses_root", "task-1")).owner).toBe("empiric-es_a")

    // Once the old writer's claim is stale, the new writer takes over (epoch+1) and keeps going.
    clock += 30_001
    const created = await second.service.createTask("ses_root", { subject: "two", description: "d" })
    expect(created.id).toBe("task-2")
    const doc = storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as {
      writerId: string
      epoch: number
      events: Array<{ seq: number }>
    }
    expect(doc.writerId).toBe("writer-2")
    expect(doc.epoch).toBe(2)
    expect(doc.events.at(-1)?.seq).toBeDefined()
    expect(Math.max(...doc.events.map((entry) => entry.seq))).toBe(doc.events.at(-1)?.seq as number)

    // A later instance with a new writer after the TTL sees every committed task.
    clock += 30_001
    const third = await host({ storage, sessions: TREE, index: INDEX, writerId: "writer-3", now: () => clock })
    const listed = await third.service.listTasks("ses_root", {})
    expect(listed.tasks.map((entry) => entry.id)).toEqual(["task-1", "task-2"])
    expect(listed.tasks[0]).toMatchObject({ status: "in_progress", owner: "empiric-es_a", revision: 2 })
  })

  test("a corrupt ledger document answers TEAM_STATE_CORRUPT", async () => {
    const storage = new Map<string, unknown>([
      [
        `${TEAM_LEDGER_KEY_PREFIX}ses_root`,
        { v: 1, rootId: "ses_root", seq: 5, writerId: null, writerSeenAt: 0, epoch: 0, events: "nope" },
      ],
    ])
    const { service } = await host({ storage, sessions: TREE, index: INDEX })
    expect((await errorOf(service.mode("ses_root", {})))?.code).toBe("TEAM_STATE_CORRUPT")
  })

  test("a failed write is TEAM_UNCONFIRMED; a hung storage read is TEAM_TIMEOUT", async () => {
    const failing = await host({ sessions: TREE, index: INDEX })
    await failing.service.mode("ses_root", { enabled: true })
    failing.setFailWrite(true)
    const unconfirmed = await errorOf(failing.service.createTask("ses_root", { subject: "s", description: "d" }))
    expect(unconfirmed?.code).toBe("TEAM_UNCONFIRMED")

    const hung = await host({ sessions: TREE, index: INDEX, hangGet: true, timeoutMs: 15 })
    const timedOut = await errorOf(hung.service.mode("ses_root", {}))
    expect(timedOut?.code).toBe("TEAM_TIMEOUT")
  })

  test("post-write verification answers TEAM_FENCED when another writer overwrote the ledger", async () => {
    const storage = new Map<string, unknown>()
    const key = `${TEAM_LEDGER_KEY_PREFIX}ses_root`
    let overwrite = false
    const h = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      writerId: "writer-own",
      now: () => 5_000,
      storageSetHook: (setKey) => {
        if (!overwrite || setKey !== key) return
        overwrite = false
        const base = storage.get(key) as Record<string, unknown>
        const baseSeq = base.seq as number
        storage.set(key, {
          ...base,
          writerId: "writer-intruder",
          epoch: (base.epoch as number) + 1,
          seq: baseSeq + 1,
          events: [
            ...(base.events as unknown[]),
            { seq: baseSeq + 1, at: 5_000, event: { kind: "mode", enabled: true } },
          ],
        })
      },
    })
    await h.service.mode("ses_root", { enabled: true })
    const before = storage.get(key) as { seq: number }
    overwrite = true
    const fenced = await errorOf(h.service.createTask("ses_root", { subject: "race", description: "d" }))
    expect(fenced?.code).toBe("TEAM_FENCED")
    expect(fenced?.details).toMatchObject({
      rootId: "ses_root",
      expectedSeq: before.seq + 1,
      actualSeq: before.seq + 2,
      actualWriterId: "writer-intruder",
    })

    // Normal path without interference succeeds and keeps our document stored.
    const clean = await host({ sessions: TREE, index: INDEX, writerId: "writer-own" })
    const created = await clean.service.createTask("ses_root", { subject: "ok", description: "d" })
    expect(created.id).toBe("task-1")
    const doc = clean.storage.get(key) as { writerId: string; seq: number; events: Array<{ seq: number }> }
    expect(doc.writerId).toBe("writer-own")
    expect(doc.events.at(-1)?.seq).toBe(doc.seq)
  })

  test("a failed post-write verification read does not turn a confirmed write into an error", async () => {
    const storage = new Map<string, unknown>()
    const key = `${TEAM_LEDGER_KEY_PREFIX}ses_root`
    let throwNext = false
    const h = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      writerId: "writer-own",
      storageGetHook: (getKey, value) => {
        if (throwNext && getKey === key) {
          throwNext = false
          throw new Error("verification read down")
        }
        return value
      },
      storageSetHook: (setKey) => {
        if (setKey === key) throwNext = true
      },
    })
    const created = await h.service.createTask("ses_root", { subject: "ok", description: "d" })
    expect(created.id).toBe("task-1")
    expect((storage.get(key) as { writerId: string }).writerId).toBe("writer-own")
    expect((await h.service.getTask("ses_root", "task-1")).subject).toBe("ok")
  })

  test("post-write verification catches same-seq overwrites by writerId or epoch", async () => {
    const key = `${TEAM_LEDGER_KEY_PREFIX}ses_root`
    const run = async (
      mutate: (base: Record<string, unknown>) => Record<string, unknown>,
      expected: { actualWriterId: string; actualEpoch: number },
    ) => {
      const storage = new Map<string, unknown>()
      let armed = false
      const h = await host({
        storage,
        sessions: TREE,
        index: INDEX,
        writerId: "writer-own",
        now: () => 5_000,
        storageSetHook: (setKey) => {
          if (!armed || setKey !== key) return
          armed = false
          const base = storage.get(key) as Record<string, unknown>
          storage.set(key, mutate(base))
        },
      })
      await h.service.mode("ses_root", { enabled: true })
      const before = storage.get(key) as { seq: number }
      armed = true
      const fenced = await errorOf(h.service.createTask("ses_root", { subject: "same seq", description: "d" }))
      expect(fenced?.code).toBe("TEAM_FENCED")
      expect(fenced?.details).toMatchObject({
        rootId: "ses_root",
        expectedSeq: before.seq + 1,
        actualSeq: before.seq + 1,
        ...expected,
      })
    }
    // Same seq, different writer only (epoch unchanged).
    await run((base) => ({ ...base, writerId: "writer-intruder" }), {
      actualWriterId: "writer-intruder",
      actualEpoch: 1,
    })
    // Same seq and writer, different epoch only.
    await run((base) => ({ ...base, epoch: (base.epoch as number) + 1 }), {
      actualWriterId: "writer-own",
      actualEpoch: 2,
    })
  })

  test("log compaction folds old events into a checkpoint without losing state", async () => {
    const storage = new Map<string, unknown>()
    let clock = 1_000
    const first = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      config: { maxLogEvents: 3 },
    })
    await first.service.mode("ses_root", { enabled: true })
    const task = await first.service.createTask("ses_root", { subject: "one", description: "d" })
    clock += 1
    await first.service.updateTask("ses_a", { task_id: task.id, expected_revision: 1, action: "claim" })
    clock += 1
    await first.service.updateTask("ses_a", { task_id: task.id, expected_revision: 2, action: "renew" })
    clock += 1
    // Lease renewals keep the CAS revision, so the same revision stays valid.
    await first.service.updateTask("ses_a", { task_id: task.id, expected_revision: 2, action: "renew" })
    const doc = storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as {
      seq: number
      checkpoint?: { seq: number; state: { tasks: Array<{ status: string; revision: number }>; enabled: boolean } }
      events: unknown[]
    }
    // Events compact once the suffix exceeds maxLogEvents (3): the checkpoint
    // holds seq 4 state, the latest event stays as the suffix.
    expect(doc.checkpoint).toBeDefined()
    expect((doc.checkpoint?.seq ?? 0) + doc.events.length).toBe(doc.seq)
    expect(doc.events.length).toBeLessThanOrEqual(3)
    expect(doc.checkpoint?.state.enabled).toBe(true)
    expect(doc.checkpoint?.state.tasks[0]).toMatchObject({ status: "in_progress", revision: 2 })
    // A fresh instance replays the checkpoint and keeps numbering later tasks.
    clock += 30_001
    const second = await host({ storage, sessions: TREE, index: INDEX, now: () => clock, config: { maxLogEvents: 3 } })
    const view = await second.service.getTask("ses_root", "task-1")
    expect(view).toMatchObject({ status: "in_progress", owner: "empiric-es_a", revision: 2, generation: 1 })
    expect((await second.service.createTask("ses_root", { subject: "two", description: "d" })).id).toBe("task-2")
  })
})

describe("team service: task board", () => {
  test("create/list/get/update through the service, with filters, paging and CAS errors", async () => {
    const { service } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    const one = await service.createTask("ses_root", { subject: "one", description: "d", write_scopes: ["src"] })
    const two = await service.createTask("ses_root", { subject: "two", description: "d", blocked_by: ["task-1"] })
    const three = await service.createTask("ses_root", { subject: "three", description: "d" })
    expect([one.id, two.id, three.id]).toEqual(["task-1", "task-2", "task-3"])
    expect(one.owner).toBeUndefined()
    expect(two.ready).toBe(false)
    const claimed = await service.updateTask("ses_a", { task_id: "task-3", expected_revision: 1, action: "claim" })
    expect(claimed).toMatchObject({ status: "in_progress", owner: "empiric-es_a", ownerId: "ses_a", generation: 1 })
    const stale = await errorOf(
      service.updateTask("ses_a", { task_id: "task-3", expected_revision: 1, action: "renew" }),
    )
    expect(stale?.code).toBe("TEAM_TASK_STALE_REVISION")
    expect(stale?.details).toMatchObject({ currentRevision: 2, expectedRevision: 1 })
    // Filters.
    expect((await service.listTasks("ses_root", { owner: "empiric-es_a" })).tasks.map((task) => task.id)).toEqual([
      "task-3",
    ])
    expect((await service.listTasks("ses_root", { unowned: true })).tasks.map((task) => task.id)).toEqual([
      "task-1",
      "task-2",
    ])
    expect((await service.listTasks("ses_root", { ready: true })).tasks.map((task) => task.id)).toEqual(["task-1"])
    const page = await service.listTasks("ses_root", { limit: 2, cursor: 1 })
    expect(page.tasks.map((task) => task.id)).toEqual(["task-2", "task-3"])
    expect(page.total).toBe(3)
    expect(page.nextCursor).toBeUndefined()
    const firstPage = await service.listTasks("ses_root", { limit: 2 })
    expect(firstPage.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"])
    expect(firstPage.nextCursor).toBe(2)
    expect((await errorOf(service.listTasks("ses_root", { owner: "lead", unowned: false })))?.code).toBe(
      "TEAM_INVALID_ARGUMENT",
    )
    expect((await errorOf(service.listTasks("ses_root", { owner: "nobody" })))?.code).toBe("TEAM_NOT_FOUND")
    // Delete tombstone: hidden by default, visible through get and status:'deleted'.
    const deleted = await service.updateTask("ses_root", { task_id: "task-2", expected_revision: 1, action: "delete" })
    expect(deleted.status).toBe("deleted")
    expect((await service.listTasks("ses_root", {})).total).toBe(2)
    expect((await service.listTasks("ses_root", { status: "deleted" })).tasks.map((task) => task.id)).toEqual([
      "task-2",
    ])
    expect((await service.getTask("ses_root", "task-2")).status).toBe("deleted")
  })

  test("R8: complete is owner-only; the lead cannot complete a member-claimed task; owner and lead-owned tasks complete", async () => {
    const { service } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    await service.createTask("ses_root", { subject: "member work", description: "d" })
    await service.createTask("ses_root", { subject: "lead work", description: "d" })
    await service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    const forbidden = await errorOf(
      service.updateTask("ses_root", {
        task_id: "task-1",
        expected_revision: 2,
        action: "complete",
      }),
    )
    expect(forbidden?.code).toBe("TEAM_FORBIDDEN")
    expect(forbidden?.details).toMatchObject({ taskId: "task-1", ownerId: "ses_a" })
    expect(await service.getTask("ses_root", "task-1")).toMatchObject({
      status: "in_progress",
      revision: 2,
      ownerId: "ses_a",
    })
    // The owner completes its own task; the lead completes its own task.
    const ownerDone = await service.updateTask("ses_a", { task_id: "task-1", expected_revision: 2, action: "complete" })
    expect(ownerDone).toMatchObject({ status: "completed", ownerId: "ses_a", revision: 3 })
    await service.updateTask("ses_root", { task_id: "task-2", expected_revision: 1, action: "claim" })
    const leadDone = await service.updateTask("ses_root", {
      task_id: "task-2",
      expected_revision: 2,
      action: "complete",
    })
    expect(leadDone).toMatchObject({ status: "completed", ownerId: "ses_root", revision: 3 })
  })

  test("claim requires readiness; lead-only reassign resolves the member; evidence gate applies in full policy", async () => {
    const { service } = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, requireEvidence: true },
    })
    await service.createTask("ses_root", { subject: "one", description: "d" })
    await service.createTask("ses_root", { subject: "two", description: "d", blocked_by: ["task-1"] })
    const blocked = await errorOf(
      service.updateTask("ses_a", { task_id: "task-2", expected_revision: 1, action: "claim" }),
    )
    expect(blocked?.code).toBe("TEAM_TASK_BLOCKED")
    expect(blocked?.details).toMatchObject({ blockedBy: ["task-1"] })
    const forbidden = await errorOf(
      service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "reassign", owner: "invariant" }),
    )
    expect(forbidden?.code).toBe("TEAM_FORBIDDEN")
    const assigned = await service.updateTask("ses_root", {
      task_id: "task-1",
      expected_revision: 1,
      action: "reassign",
      owner: "invariant",
    })
    expect(assigned).toMatchObject({ status: "in_progress", owner: "invariant", ownerId: "ses_b", generation: 1 })
    const noEvidence = await errorOf(
      service.updateTask("ses_b", { task_id: "task-1", expected_revision: 2, action: "complete" }),
    )
    expect(noEvidence?.code).toBe("TEAM_EVIDENCE_REQUIRED")
    const weak = await errorOf(
      service.updateTask("ses_b", {
        task_id: "task-1",
        expected_revision: 2,
        action: "complete",
        evidence: ["trust me"],
      }),
    )
    expect(weak?.code).toBe("TEAM_EVIDENCE_REQUIRED")
    const snapshotRef = `snapshot:${"b".repeat(64)}`
    const completed = await service.updateTask("ses_b", {
      task_id: "task-1",
      expected_revision: 2,
      action: "complete",
      evidence: [snapshotRef, "report:empiric/v1"],
    })
    expect(completed).toMatchObject({ status: "completed", revision: 3, evidence: [snapshotRef, "report:empiric/v1"] })
    const next = await service.updateTask("ses_a", { task_id: "task-2", expected_revision: 1, action: "claim" })
    expect(next.status).toBe("in_progress")
  })

  test("concurrent claims and reclaims on one revision: exactly one wins, the loser gets TEAM_TASK_STALE_REVISION", async () => {
    let clock = 5_000
    const { service } = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => clock,
    })
    await service.createTask("ses_root", { subject: "one", description: "d" })
    const claims = await Promise.allSettled([
      service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" }),
      service.updateTask("ses_b", { task_id: "task-1", expected_revision: 1, action: "claim" }),
    ])
    const winners = claims.filter(
      (result): result is PromiseFulfilledResult<TeamTaskView> => result.status === "fulfilled",
    )
    const losers = claims.filter((result): result is PromiseRejectedResult => result.status === "rejected")
    expect(winners).toHaveLength(1)
    expect(losers).toHaveLength(1)
    expect((losers[0]!.reason as TeamError).code).toBe("TEAM_TASK_STALE_REVISION")
    const owner = winners[0]!.value.ownerId as string
    const other = owner === "ses_a" ? "ses_b" : "ses_a"
    expect(await service.getTask("ses_root", "task-1")).toMatchObject({
      status: "in_progress",
      revision: 2,
      generation: 1,
    })

    // After the lease expires, two reclaimers race on the same revision: one CAS wins.
    clock = 6_001
    const reclaims = await Promise.allSettled([
      service.updateTask(owner, { task_id: "task-1", expected_revision: 2, action: "claim" }),
      service.updateTask(other, { task_id: "task-1", expected_revision: 2, action: "claim" }),
    ])
    expect(reclaims.filter((result) => result.status === "fulfilled")).toHaveLength(1)
    const reclaimLosers = reclaims.filter((result): result is PromiseRejectedResult => result.status === "rejected")
    expect((reclaimLosers[0]!.reason as TeamError).code).toBe("TEAM_TASK_STALE_REVISION")
    expect(await service.getTask("ses_root", "task-1")).toMatchObject({
      status: "in_progress",
      revision: 3,
      generation: 2,
    })
  })
})

describe("team service: leases, heartbeats and terminal release", () => {
  test("a step event renews an expiring lease; an unrelated session's step event is a no-op", async () => {
    let clock = 5_000
    const { service, storage } = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => clock,
    })
    await service.createTask("ses_root", { subject: "one", description: "d" })
    const claimed = await service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    expect(claimed.leaseUntil).toBe(6_000)
    const seqBefore = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    // Half the lease still remains at t=5300 (700ms): no renewal yet.
    clock = 5_300
    await service.handleEvent({ type: "session.step.ended", data: { sessionID: "ses_a" } })
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seqBefore)
    // At t=5700 only 300ms remain (< half): the step event renews the lease.
    clock = 5_700
    await service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_a" } })
    const renewed = await service.getTask("ses_root", "task-1")
    // The heartbeat extends the lease without bumping the CAS revision.
    expect(renewed).toMatchObject({ revision: 2, leaseUntil: 6_700, owner: "empiric-es_a", generation: 1 })
    // A step event of a session that owns nothing changes nothing.
    const seqAfter = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    await service.handleEvent({ type: "session.step.ended", data: { sessionID: "ses_b" } })
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seqAfter)
    // A heartbeat never resurrects an expired lease: after 6_700 the step event
    // leaves the task expired and reclaimable on CAS.
    clock = 6_701
    await service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_a" } })
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seqAfter)
    const stillExpired = await service.getTask("ses_root", "task-1")
    expect(stillExpired).toMatchObject({ revision: 2, leaseUntil: 6_700, leaseExpired: true })
  })

  test("after the lease expires another member reclaims on CAS; generation increments", async () => {
    let clock = 5_000
    const { service } = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => clock,
    })
    await service.createTask("ses_root", { subject: "one", description: "d" })
    await service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    clock = 6_001
    const reclaimed = await service.updateTask("ses_b", { task_id: "task-1", expected_revision: 2, action: "claim" })
    expect(reclaimed).toMatchObject({
      status: "in_progress",
      owner: "invariant",
      ownerId: "ses_b",
      generation: 2,
      revision: 3,
    })
  })

  test("terminal events release owned tasks only when the liveness check says dead or terminally failed", async () => {
    const clock = 1_000
    const setup = async (outcome: string | undefined, deleteSession = false) => {
      const sessions: Record<string, SessionInfo> = { ...TREE }
      if (outcome !== undefined) sessions.ses_a = { ...TREE.ses_a, outcome }
      if (deleteSession) delete sessions.ses_a
      const handle = await host({
        sessions,
        index: INDEX,
        config: { defaultEnabled: true, leaseMs: 60_000 },
        now: () => clock,
      })
      await handle.service.createTask("ses_root", { subject: "one", description: "d" })
      await handle.service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
      return handle
    }
    // Alive session with a successful (or no) outcome keeps its task.
    const alive = await setup("succeeded")
    await alive.service.handleEvent({ type: "session.execution.failed", data: { sessionID: "ses_a" } })
    expect(await alive.service.getTask("ses_root", "task-1")).toMatchObject({
      status: "in_progress",
      owner: "empiric-es_a",
      revision: 2,
    })
    // A terminally failed session releases its task back to pending (owner/lease cleared, generation kept).
    const failed = await setup("failed")
    await failed.service.handleEvent({ type: "session.execution.failed", data: { sessionID: "ses_a" } })
    const released = await failed.service.getTask("ses_root", "task-1")
    expect(released).toMatchObject({ status: "pending", revision: 3, generation: 1, ready: true })
    expect(released.owner).toBeUndefined()
    expect(released.leaseUntil).toBeUndefined()
    // A vanished session (session.get says not found) is dead and releases too.
    const dead = await setup(undefined, true)
    await dead.service.handleEvent({ type: "session.execution.interrupted", data: { sessionID: "ses_a" } })
    expect((await dead.service.getTask("ses_root", "task-1")).status).toBe("pending")
    // session.deleted releases without consulting the store.
    const deleted = await setup("succeeded")
    await deleted.service.handleEvent({ type: "session.deleted", data: { sessionID: "ses_a" } })
    expect((await deleted.service.getTask("ses_root", "task-1")).status).toBe("pending")
  })
})

describe("team service: inbox, wait and interrupt", () => {
  test("send_message queues then delivers; request_id dedups; delivery failure marks failed without losing the message", async () => {
    const { service, synthetic } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    const sent = await service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "please check the diff",
      request_id: "req-1",
    })
    expect(sent.deduplicated).toBe(false)
    expect(sent.delivered).toBe(true)
    expect(sent.message).toMatchObject({
      id: "msg-1",
      fromName: "lead",
      toName: "empiric-es_a",
      state: "accepted",
      revision: 2,
    })
    expect(synthetic).toHaveLength(1)
    expect(synthetic[0]).toMatchObject({
      sessionID: "ses_a",
      delivery: "steer",
      metadata: { source: "team-message", messageID: "msg-1" },
    })
    const wake = synthetic[0] as { readonly text?: unknown; readonly resume?: unknown }
    expect(wake.resume).not.toBe(false)
    expect(String(wake.text ?? "")).toContain("please check the diff")
    expect(String((synthetic[0] as { text: string }).text)).toContain("[Team message msg-1 from lead]")
    expect(String((synthetic[0] as { text: string }).text)).toContain("please check the diff")

    const repeat = await service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "please check the diff",
      request_id: "req-1",
    })
    expect(repeat).toMatchObject({ deduplicated: true, delivered: true, message: { id: "msg-1", state: "accepted" } })
    expect(synthetic).toHaveLength(1)
    const conflict = await errorOf(
      service.sendMessage("ses_root", { to: "empiric-es_a", text: "other text", request_id: "req-1" }),
    )
    expect(conflict?.code).toBe("TEAM_REQUEST_CONFLICT")
    expect((await errorOf(service.sendMessage("ses_root", { to: "lead", text: "self" })))?.code).toBe(
      "TEAM_INVALID_ARGUMENT",
    )
    expect((await errorOf(service.sendMessage("ses_root", { to: "nobody", text: "x" })))?.code).toBe("TEAM_NOT_FOUND")

    const failing = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true }, failSynthetic: true })
    const failed = await failing.service.sendMessage("ses_root", { to: "invariant", text: "hello" })
    expect(failed).toMatchObject({
      delivered: false,
      deduplicated: false,
      message: { state: "failed", error: "delivery down" },
    })
    expect((await failing.service.listTasks("ses_root", {})).total).toBe(0)
  })

  test("M4: retrying the same request_id after a failed delivery re-delivers the message once and moves failed -> accepted", async () => {
    const opts = { sessions: TREE, index: INDEX, config: { defaultEnabled: true }, failSynthetic: true }
    const h = await host(opts)
    const original = h.ctx.session.synthetic
    let attempts = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      attempts += 1
      return original(input)
    }
    const first = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report ready",
      request_id: "req-retry",
    })
    expect(first).toMatchObject({
      deduplicated: false,
      delivered: false,
      message: { id: "msg-1", state: "failed", error: "delivery down" },
    })
    expect(attempts).toBe(1)
    expect(h.synthetic).toHaveLength(0)
    // Delivery is back: the same request_id+text retries delivery of the same message (no duplicate message/wake).
    opts.failSynthetic = false
    const retried = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report ready",
      request_id: "req-retry",
    })
    expect(retried).toMatchObject({
      deduplicated: true,
      delivered: true,
      message: { id: "msg-1", state: "accepted" },
    })
    expect(retried.message.error).toBeUndefined()
    expect(attempts).toBe(2)
    expect(h.synthetic).toHaveLength(1)
    // accepted/read: deduplicated without a new delivery attempt.
    const repeated = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report ready",
      request_id: "req-retry",
    })
    expect(repeated).toMatchObject({
      deduplicated: true,
      delivered: true,
      message: { id: "msg-1", state: "accepted" },
    })
    expect(attempts).toBe(2)
    expect(h.synthetic).toHaveLength(1)
    const inbox = await h.service.waitAgent("ses_a", { timeout_ms: 0 })
    expect(inbox.messages.map((message) => message.id)).toEqual(["msg-1"])
    const read = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report ready",
      request_id: "req-retry",
    })
    expect(read).toMatchObject({ deduplicated: true, delivered: true, message: { id: "msg-1", state: "read" } })
    expect(attempts).toBe(2)
    // One message only, one wake: telemetry has one wake and no duplicate.
    expect(await h.service.teamStats("ses_root", {})).toMatchObject({ telemetry: { wakes: 1, duplicateWakes: 0 } })
  })

  test("M4: a retry that fails again keeps failed with the updated error; different text on the same request_id stays TEAM_REQUEST_CONFLICT", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    let attempts = 0
    h.ctx.session.synthetic = async () => {
      attempts += 1
      throw new Error(`delivery down ${attempts}`)
    }
    const first = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-fail",
    })
    expect(first).toMatchObject({
      deduplicated: false,
      delivered: false,
      message: { id: "msg-1", state: "failed", error: "delivery down 1" },
    })
    const second = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-fail",
    })
    expect(second).toMatchObject({
      deduplicated: true,
      delivered: false,
      message: { id: "msg-1", state: "failed", error: "delivery down 2" },
    })
    expect(attempts).toBe(2)
    expect(h.synthetic).toHaveLength(0)
    const conflict = await errorOf(
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "other", request_id: "req-fail" }),
    )
    expect(conflict?.code).toBe("TEAM_REQUEST_CONFLICT")
  })

  test("N1: concurrent failed retries with one request_id deliver once and stay deduplicated", async () => {
    const opts = { sessions: TREE, index: INDEX, config: { defaultEnabled: true }, failSynthetic: true }
    const h = await host(opts)
    const failed = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-race",
    })
    expect(failed).toMatchObject({ delivered: false, message: { id: "msg-1", state: "failed" } })
    opts.failSynthetic = false
    const original = h.ctx.session.synthetic
    let deliveries = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      await new Promise((resolve) => setTimeout(resolve, 10))
      return original(input)
    }
    const [left, right] = await Promise.all([
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "report", request_id: "req-race" }),
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "report", request_id: "req-race" }),
    ])
    for (const result of [left, right]) {
      expect(result).toMatchObject({
        deduplicated: true,
        delivered: true,
        message: { id: "msg-1", state: "accepted", revision: 3 },
      })
    }
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
    expect(await h.service.teamStats("ses_root", {})).toMatchObject({ telemetry: { wakes: 1, duplicateWakes: 0 } })
  })

  test("N1: abort during a retry delivery still records accepted; the next retry dedups without another delivery", async () => {
    const opts = { sessions: TREE, index: INDEX, config: { defaultEnabled: true }, failSynthetic: true }
    const h = await host(opts)
    const failed = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-abort",
    })
    expect(failed).toMatchObject({ delivered: false, message: { id: "msg-1", state: "failed" } })
    opts.failSynthetic = false
    const original = h.ctx.session.synthetic
    let deliveries = 0
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      await gate
      return original(input)
    }
    const controller = new AbortController()
    const retry = h.service.sendMessage(
      "ses_root",
      { to: "empiric-es_a", text: "report", request_id: "req-abort" },
      controller.signal,
    )
    while (deliveries === 0) await new Promise((resolve) => setTimeout(resolve, 1))
    controller.abort()
    release()
    const result = await retry
    expect(result).toMatchObject({
      deduplicated: true,
      delivered: true,
      message: { id: "msg-1", state: "accepted" },
    })
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
    const again = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-abort",
    })
    expect(again).toMatchObject({
      deduplicated: true,
      delivered: true,
      message: { id: "msg-1", state: "accepted" },
    })
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
  })

  test("N1: abort before a retry delivery starts answers TEAM_ABORTED and leaves the message failed", async () => {
    const opts = { sessions: TREE, index: INDEX, config: { defaultEnabled: true }, failSynthetic: true }
    const h = await host(opts)
    const failed = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-pre-abort",
    })
    expect(failed).toMatchObject({ delivered: false, message: { id: "msg-1", state: "failed" } })
    opts.failSynthetic = false
    const original = h.ctx.session.synthetic
    let deliveries = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      return original(input)
    }
    const controller = new AbortController()
    controller.abort()
    const aborted = await errorOf(
      h.service.sendMessage(
        "ses_root",
        { to: "empiric-es_a", text: "report", request_id: "req-pre-abort" },
        controller.signal,
      ),
    )
    expect(aborted?.code).toBe("TEAM_ABORTED")
    expect(deliveries).toBe(0)
    expect(h.synthetic).toHaveLength(0)
    // Still failed: the next retry without an abort delivers the same message once.
    const retry = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-pre-abort",
    })
    expect(retry).toMatchObject({
      deduplicated: true,
      delivered: true,
      message: { id: "msg-1", state: "accepted" },
    })
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
  })

  test("N1: two concurrent first sends with one request_id deliver once", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    const original = h.ctx.session.synthetic
    let deliveries = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      await new Promise((resolve) => setTimeout(resolve, 10))
      return original(input)
    }
    const [left, right] = await Promise.all([
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "hello", request_id: "req-first" }),
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "hello", request_id: "req-first" }),
    ])
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
    expect(left.message).toMatchObject({ id: "msg-1", state: "accepted" })
    expect(right.message).toMatchObject({ id: "msg-1", state: "accepted" })
    expect([left.deduplicated, right.deduplicated].sort()).toEqual([false, true])
    expect(left.delivered && right.delivered).toBe(true)
  })

  test("N1: different request_ids deliver independently (no shared lock)", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    const original = h.ctx.session.synthetic
    let releaseAlpha!: () => void
    const alphaGate = new Promise<void>((resolve) => {
      releaseAlpha = resolve
    })
    let alphaStarted = false
    h.ctx.session.synthetic = async (input: unknown) => {
      const text = String((input as { readonly text?: unknown }).text ?? "")
      if (text.includes("alpha")) {
        alphaStarted = true
        await alphaGate
      }
      return original(input)
    }
    const alpha = h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "alpha",
      request_id: "req-alpha",
    })
    while (!alphaStarted) await new Promise((resolve) => setTimeout(resolve, 1))
    const beta = h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "beta",
      request_id: "req-beta",
    })
    const betaResult = await beta
    expect(betaResult).toMatchObject({ delivered: true, deduplicated: false, message: { state: "accepted" } })
    releaseAlpha()
    const alphaResult = await alpha
    expect(alphaResult).toMatchObject({ delivered: true, deduplicated: false, message: { state: "accepted" } })
    expect(h.synthetic).toHaveLength(2)
  })

  test("I3: finalization failure after a successful delivery does not re-deliver on retry", async () => {
    const opts = { sessions: TREE, index: INDEX, config: { defaultEnabled: true }, failSynthetic: true }
    const h = await host(opts)
    const failed = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-finalize",
    })
    expect(failed).toMatchObject({ delivered: false, message: { id: "msg-1", state: "failed" } })
    opts.failSynthetic = false
    const original = h.ctx.session.synthetic
    let deliveries = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      const result = await original(input)
      h.setFailWrite(true)
      return result
    }
    const broken = await errorOf(
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "report", request_id: "req-finalize" }),
    )
    expect(broken?.code).toBe("TEAM_UNCONFIRMED")
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
    // Finalization storage is back: the retry must not deliver again, only finalize accepted.
    h.setFailWrite(false)
    const healed = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-finalize",
    })
    expect(healed).toMatchObject({
      deduplicated: true,
      delivered: true,
      message: { id: "msg-1", state: "accepted" },
    })
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
    expect(await h.service.teamStats("ses_root", {})).toMatchObject({ telemetry: { wakes: 1, duplicateWakes: 0 } })
  })

  test("I3: two concurrent retries after a finalization failure deliver once and converge to accepted", async () => {
    const opts = { sessions: TREE, index: INDEX, config: { defaultEnabled: true }, failSynthetic: true }
    const h = await host(opts)
    await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-finalize-race",
    })
    opts.failSynthetic = false
    const original = h.ctx.session.synthetic
    let deliveries = 0
    let failOnce = true
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      const result = await original(input)
      if (failOnce) {
        failOnce = false
        h.setFailWrite(true)
      }
      return result
    }
    const broken = await errorOf(
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "report", request_id: "req-finalize-race" }),
    )
    expect(broken?.code).toBe("TEAM_UNCONFIRMED")
    expect(deliveries).toBe(1)
    h.setFailWrite(false)
    const [left, right] = await Promise.all([
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "report", request_id: "req-finalize-race" }),
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "report", request_id: "req-finalize-race" }),
    ])
    for (const result of [left, right]) {
      expect(result).toMatchObject({
        deduplicated: true,
        delivered: true,
        message: { id: "msg-1", state: "accepted" },
      })
    }
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
  })

  test("I4: abort arriving after the queue commit still delivers once (no orphan queued)", async () => {
    const controller = new AbortController()
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      storageSetHook: (_key, value) => {
        if (JSON.stringify(value).includes('"state":"queued"')) controller.abort()
      },
    })
    const original = h.ctx.session.synthetic
    let deliveries = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      return original(input)
    }
    const sent = await h.service.sendMessage(
      "ses_root",
      { to: "empiric-es_a", text: "report", request_id: "req-queued-abort" },
      controller.signal,
    )
    expect(controller.signal.aborted).toBe(true)
    expect(sent).toMatchObject({ deduplicated: false, delivered: true, message: { id: "msg-1", state: "accepted" } })
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
    const inbox = await h.service.waitAgent("ses_a", { timeout_ms: 0 })
    expect(inbox.messages.map((message) => message.id)).toEqual(["msg-1"])
    const again = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-queued-abort",
    })
    expect(again).toMatchObject({ deduplicated: true, delivered: true, message: { id: "msg-1", state: "read" } })
    expect(deliveries).toBe(1)
  })

  test("I4: an orphan queued message found on retry is delivered once and finalized", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    const original = h.ctx.session.synthetic
    let deliveries = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      return original(input)
    }
    const orphan = {
      id: "msg-1",
      revision: 1,
      fromId: "ses_root",
      fromName: "lead",
      toId: "ses_a",
      toName: "empiric-es_a",
      text: "orphan report",
      requestId: "req-orphan",
      state: "queued",
      createdAt: 1,
      updatedAt: 1,
    } as const
    const ledger = h.service.ledger
    expect(ledger).toBeDefined()
    await ledger!.transact("ses_root", (tx) => {
      tx.append({ kind: "message", message: orphan })
    })
    const sent = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "orphan report",
      request_id: "req-orphan",
    })
    expect(sent).toMatchObject({
      deduplicated: true,
      delivered: true,
      message: { id: "msg-1", state: "accepted" },
    })
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
  })

  test("R7: wait_agent does not return an in-flight queued message; after acceptance it is returned once", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    const original = h.ctx.session.synthetic
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let deliveryStarted = false
    let deliveries = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      deliveryStarted = true
      await gate
      return original(input)
    }
    const sending = h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "hello",
      request_id: "req-read-race",
    })
    while (!deliveryStarted) await new Promise((resolve) => setTimeout(resolve, 1))
    // The queued in-flight message is not returned (no double content with the pending synthetic delivery).
    const early = await h.service.waitAgent("ses_a", { timeout_ms: 30 })
    expect(early).toEqual({ timedOut: true, messages: [] })
    release()
    const sent = await sending
    expect(sent).toMatchObject({
      deduplicated: false,
      delivered: true,
      message: { id: "msg-1", state: "accepted", revision: 2 },
    })
    expect(deliveries).toBe(1)
    expect(h.synthetic).toHaveLength(1)
    const waited = await h.service.waitAgent("ses_a", { timeout_ms: 0 })
    expect(waited.timedOut).toBe(false)
    expect(waited.messages).toHaveLength(1)
    expect(waited.messages[0]).toMatchObject({ id: "msg-1", state: "read", revision: 3 })
    // Returned exactly once: the inbox is drained now.
    expect(await h.service.waitAgent("ses_a", { timeout_ms: 0 })).toEqual({ timedOut: true, messages: [] })
    expect(await h.service.teamStats("ses_root", {})).toMatchObject({ telemetry: { wakes: 1, duplicateWakes: 0 } })
  })

  test("R7: a failed in-flight delivery is not returned by wait_agent; the message stays failed", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true }, failSynthetic: true })
    const original = h.ctx.session.synthetic
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let deliveryStarted = false
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveryStarted = true
      await gate
      return original(input)
    }
    const sending = h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "hello",
      request_id: "req-read-fail",
    })
    while (!deliveryStarted) await new Promise((resolve) => setTimeout(resolve, 1))
    expect(await h.service.waitAgent("ses_a", { timeout_ms: 30 })).toEqual({ timedOut: true, messages: [] })
    release()
    const sent = await sending
    expect(sent).toMatchObject({
      deduplicated: false,
      delivered: false,
      message: { id: "msg-1", state: "failed" },
    })
    expect(h.synthetic).toHaveLength(0)
    expect(await h.service.waitAgent("ses_a", { timeout_ms: 0 })).toEqual({ timedOut: true, messages: [] })
  })

  test("I6: transitionMessage keeps read terminal for every target without bumping revision", () => {
    const read = {
      id: "msg-1",
      revision: 3,
      fromId: "ses_root",
      fromName: "lead",
      toId: "ses_a",
      toName: "empiric-es_a",
      text: "t",
      state: "read",
      createdAt: 1,
      updatedAt: 5,
    } as const
    for (const state of ["queued", "accepted", "failed", "read"] as const) {
      const next = transitionMessage(read, state, 99, state === "failed" ? "boom" : undefined)
      expect(next).toBe(read)
      expect(next.revision).toBe(3)
      expect(next.updatedAt).toBe(5)
      expect(next.error).toBeUndefined()
    }
  })

  test("wait_agent returns the caller's unread inbox and marks it read; task changes do not end the wait", async () => {
    const { service } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    await service.sendMessage("ses_root", { to: "empiric-es_a", text: "first" })
    const waited = await service.waitAgent("ses_a", { timeout_ms: 100 })
    expect(waited.timedOut).toBe(false)
    expect(waited.messages).toHaveLength(1)
    expect(waited.messages[0]).toMatchObject({ id: "msg-1", text: "first", state: "read", revision: 3 })
    // The inbox is drained now: a second wait times out immediately.
    expect(await service.waitAgent("ses_a", { timeout_ms: 0 })).toEqual({ timedOut: true, messages: [] })

    // A task created while a member waits does not end the wait.
    const pendingWait = service.waitAgent("ses_a", { timeout_ms: 120 })
    await service.createTask("ses_root", { subject: "no wake", description: "d" })
    const result = await pendingWait
    expect(result.timedOut).toBe(true)
    expect(result.messages).toEqual([])
    // A message sent during the wait does end it.
    const liveWait = service.waitAgent("ses_b", { timeout_ms: 2_000 })
    setTimeout(() => {
      void service.sendMessage("ses_root", { to: "invariant", text: "ping" })
    }, 30)
    const delivered = await liveWait
    expect(delivered.timedOut).toBe(false)
    expect(delivered.messages.map((message) => message.text)).toEqual(["ping"])
    expect((await errorOf(service.waitAgent("ses_a", { timeout_ms: -1 })))?.code).toBe("TEAM_INVALID_ARGUMENT")
  })

  test("wait_agent caps timeout_ms above waitMaxMs instead of rejecting; invalid integers still fail", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, waitMaxMs: 40, waitDefaultMs: 10 },
    })
    const started = Date.now()
    const capped = await h.service.waitAgent("ses_root", { timeout_ms: 10_000 })
    const elapsed = Date.now() - started
    expect(capped).toEqual({ timedOut: true, messages: [] })
    expect(elapsed).toBeGreaterThanOrEqual(25)
    expect(elapsed).toBeLessThan(1_500)
    // The cap is also honored when the default exceeds waitMaxMs.
    expect((await errorOf(h.service.waitAgent("ses_root", { timeout_ms: -1 })))?.code).toBe("TEAM_INVALID_ARGUMENT")
    expect((await errorOf(h.service.waitAgent("ses_root", { timeout_ms: 1.5 })))?.code).toBe("TEAM_INVALID_ARGUMENT")
  })

  test("interrupt_agent is ancestor-only: lead or parent may interrupt a descendant, siblings and self may not", async () => {
    const { service, interrupted } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    expect(await service.interruptAgent("ses_root", { agent: "invariant" })).toEqual({
      sessionID: "ses_b",
      name: "invariant",
    })
    // A parent interrupts its own child (indexed nested descendant).
    expect(await service.interruptAgent("ses_a", { agent: "empiric-es_c" })).toEqual({
      sessionID: "ses_c",
      name: "empiric-es_c",
    })
    expect(interrupted).toEqual(["ses_b", "ses_c"])
    expect((await errorOf(service.interruptAgent("ses_a", { agent: "invariant" })))?.code).toBe("TEAM_FORBIDDEN")
    expect((await errorOf(service.interruptAgent("ses_a", { agent: "empiric-es_a" })))?.code).toBe("TEAM_FORBIDDEN")
    expect((await errorOf(service.interruptAgent("ses_root", { agent: "ghost" })))?.code).toBe("TEAM_NOT_FOUND")
    expect((await errorOf(service.interruptAgent("ses_root", { agent: "" })))?.code).toBe("TEAM_INVALID_ARGUMENT")
  })
})

describe("team service: coordination telemetry", () => {
  test("a live-lease claim collision and a stale-lease reclaim are durable counters published to session metadata", async () => {
    let clock = 5_000
    const { service, metadata, metadataUpdates } = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => clock,
      metadata: { ses_root: { keep: "me" } },
    })
    await service.createTask("ses_root", { subject: "one", description: "d" })
    await service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    // A second member's claim on the live lease is refused and counted as a collision.
    clock = 5_500
    const collision = await errorOf(
      service.updateTask("ses_b", { task_id: "task-1", expected_revision: 2, action: "claim" }),
    )
    expect(collision?.code).toBe("TEAM_TASK_BLOCKED")
    expect(collision?.details).toMatchObject({ reason: "lease_active", ownerId: "ses_a" })
    expect((await service.teamStats("ses_root", {})).telemetry).toMatchObject({
      claimCollisions: 1,
      staleLeaseReclaims: 0,
      wakes: 0,
      duplicateWakeRate: null,
    })
    // The published metadata keeps existing keys and mirrors the counters.
    expect(metadata.get("ses_root")).toEqual({
      keep: "me",
      [TEAM_METADATA_KEY]: {
        v: 1,
        claimCollisions: 1,
        staleLeaseReclaims: 0,
        wakes: 0,
        duplicateWakes: 0,
        duplicateWakeRate: null,
      },
    })
    const updateCountAfterCollision = metadataUpdates.length
    expect(updateCountAfterCollision).toBeGreaterThan(0)

    // After the lease expires the same claim succeeds and is counted as a stale reclaim.
    clock = 6_001
    const reclaimed = await service.updateTask("ses_b", { task_id: "task-1", expected_revision: 2, action: "claim" })
    expect(reclaimed).toMatchObject({ status: "in_progress", ownerId: "ses_b", generation: 2 })
    expect(await service.teamStats("ses_a", {})).toMatchObject({
      root: "ses_root",
      enabled: true,
      tasks: { pending: 0, in_progress: 1, completed: 0, deleted: 0 },
      telemetry: { claimCollisions: 1, staleLeaseReclaims: 1 },
    })
    expect(metadata.get("ses_root")?.[TEAM_METADATA_KEY]).toMatchObject({
      claimCollisions: 1,
      staleLeaseReclaims: 1,
    })
    // Completing the task and trying to claim it again is not a lease collision.
    const completed = await service.updateTask("ses_b", {
      task_id: "task-1",
      expected_revision: 3,
      action: "complete",
      evidence: ["report:empiric/v1"],
    })
    expect(completed.status).toBe("completed")
    const finishedClaim = await errorOf(
      service.updateTask("ses_a", { task_id: "task-1", expected_revision: 4, action: "claim" }),
    )
    expect(finishedClaim?.code).toBe("TEAM_TASK_BLOCKED")
    expect((await service.teamStats("ses_root", {})).telemetry.claimCollisions).toBe(1)
  })

  test("duplicate wakes are derived from the ledger and published; metadata failures are fail-open", async () => {
    let clock = 1_000
    const { service, metadata, setFailUpdate, synthetic } = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      now: () => clock,
    })
    await service.sendMessage("ses_root", { to: "empiric-es_a", text: "ping" })
    clock = 1_010
    // The same text without request_id is delivered again while the first copy is unread: a duplicate wake.
    await service.sendMessage("ses_root", { to: "empiric-es_a", text: "ping" })
    expect(synthetic).toHaveLength(2)
    expect((await service.teamStats("ses_root", {})).telemetry).toEqual({
      claimCollisions: 0,
      staleLeaseReclaims: 0,
      wakes: 2,
      duplicateWakes: 1,
      duplicateWakeRate: 0.5,
    })
    expect(metadata.get("ses_root")?.[TEAM_METADATA_KEY]).toMatchObject({
      wakes: 2,
      duplicateWakes: 1,
      duplicateWakeRate: 0.5,
    })
    clock = 1_020
    const read = await service.waitAgent("ses_a", { timeout_ms: 0 })
    expect(read.messages).toHaveLength(2)
    // Late read does not erase the historical duplicate; the mirror still reports it.
    expect((await service.teamStats("ses_root", {})).telemetry).toMatchObject({ wakes: 2, duplicateWakes: 1 })
    // A request_id retry is deduplicated (no second wake) and is not a duplicate.
    clock = 1_030
    await service.sendMessage("ses_root", { to: "empiric-es_a", text: "solo", request_id: "req-solo" })
    await service.sendMessage("ses_root", { to: "empiric-es_a", text: "solo", request_id: "req-solo" })
    expect((await service.teamStats("ses_root", {})).telemetry).toMatchObject({
      wakes: 3,
      duplicateWakes: 1,
      duplicateWakeRate: 1 / 3,
    })

    // Metadata store failure never breaks a Team mutation (fail-open, ledger authoritative).
    setFailUpdate(true)
    const created = await service.createTask("ses_root", { subject: "still works", description: "d" })
    expect(created.id).toBe("task-1")
    expect((await service.teamStats("ses_root", {})).tasks.pending).toBe(1)
  })

  test("team_stats works while Team mode is off and reports the saved ledger state", async () => {
    const { service } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: false } })
    expect(await service.teamStats("ses_root", {})).toEqual({
      root: "ses_root",
      enabled: false,
      tasks: { pending: 0, in_progress: 0, completed: 0, deleted: 0 },
      telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: null },
    })
    expect((await errorOf(service.teamStats("ses_root", "nope")))?.code).toBe("TEAM_INVALID_ARGUMENT")
  })
})

describe("team service: board snapshot", () => {
  test("boardSnapshot uses one ledger read and keeps limit/total, counts, telemetry and members consistent", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    const { service } = h
    await service.createTask("ses_root", { subject: "one", description: "d" })
    await service.createTask("ses_root", { subject: "two", description: "d" })
    await service.createTask("ses_root", { subject: "three", description: "d" })
    await service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    await service.updateTask("ses_root", { task_id: "task-2", expected_revision: 1, action: "delete" })

    const originalGet = h.storageApi.get
    let gets = 0
    h.storageApi.get = async (key: string) => {
      gets += 1
      return await originalGet(key)
    }
    gets = 0
    const full = await service.boardSnapshot("ses_a", 100)
    expect(gets).toBe(1)
    expect(full).toMatchObject({
      root: "ses_root",
      enabled: true,
      total: 2,
      counts: { pending: 1, in_progress: 1, completed: 0, deleted: 1 },
      telemetry: { claimCollisions: 0, staleLeaseReclaims: 0, wakes: 0, duplicateWakes: 0, duplicateWakeRate: null },
    })
    expect(full.tasks.map((task) => task.id)).toEqual(["task-1", "task-3"])
    expect(full.members.find((member) => member.sessionID === "ses_a")).toMatchObject({
      current: true,
      title: "Fix parser",
    })
    expect(full.members.find((member) => member.sessionID === "ses_root")).toMatchObject({
      name: "lead",
      current: false,
    })

    gets = 0
    const limited = await service.boardSnapshot("ses_root", 1)
    expect(gets).toBe(1)
    expect(limited.tasks.map((task) => task.id)).toEqual(["task-1"])
    expect(limited.total).toBe(2)

    // Disabled Team mode: tasks/total are empty, while counts, telemetry and members stay from the snapshot.
    await service.mode("ses_root", { enabled: false })
    const disabled = await service.boardSnapshot("ses_a", 100)
    expect(disabled.enabled).toBe(false)
    expect(disabled.tasks).toEqual([])
    expect(disabled.total).toBe(0)
    expect(disabled.counts).toEqual({ pending: 1, in_progress: 1, completed: 0, deleted: 1 })
    expect(disabled.telemetry).toMatchObject({ claimCollisions: 0, staleLeaseReclaims: 0 })
    expect(disabled.members.find((member) => member.sessionID === "ses_a")).toMatchObject({ current: true })
  })

  test("live member activity tracks active/lastActiveAt, restarts move to the queue front and terminals clear active", async () => {
    let clock = 5_000
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      now: () => clock,
    })
    const { service, activityChanges } = h
    const members = async () => (await service.boardSnapshot("ses_root", 100)).members
    const memberOf = async (sessionID: string) => (await members()).find((member) => member.sessionID === sessionID)
    const initial = await members()
    expect(initial.every((member) => member.active === false && member.lastActiveAt === 0)).toBe(true)
    const initialOrder = initial.map((member) => member.sessionID)

    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    // The member becomes active, then the auto child task mutation refreshes the root panel.
    expect(activityChanges).toEqual(["ses_a", "ses_root"])
    expect(await memberOf("ses_a")).toMatchObject({ active: true, lastActiveAt: 5_000 })
    expect(await memberOf("ses_root")).toMatchObject({ active: false, lastActiveAt: 0 })
    expect((await members())[0]?.sessionID).toBe("ses_a")

    // A repeated step of an already active member is a no-op (no timestamp, no event).
    await service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_a" } })
    await service.handleEvent({ type: "session.step.streamed", data: { sessionID: "ses_a" } })
    expect(activityChanges).toEqual(["ses_a", "ses_root"])
    expect(await memberOf("ses_a")).toMatchObject({ active: true, lastActiveAt: 5_000 })

    // An activity-only event never reads or writes the ledger; the stamp is monotonic.
    const originalGet = h.storageApi.get
    let gets = 0
    h.storageApi.get = async (key: string) => {
      if (key.startsWith(TEAM_LEDGER_KEY_PREFIX)) gets += 1
      return await originalGet(key)
    }
    await service.handleEvent({ type: "session.step.streamed", data: { sessionID: "ses_b" } })
    expect(activityChanges).toEqual(["ses_a", "ses_root", "ses_b"])
    expect(gets).toBe(0)
    h.storageApi.get = originalGet
    expect(await memberOf("ses_b")).toMatchObject({ active: true, lastActiveAt: 5_001 })
    expect((await members()).map((member) => member.sessionID).slice(0, 2)).toEqual(["ses_b", "ses_a"])

    // A restart (even with a backwards clock) bumps lastActiveAt and moves the member to the front.
    clock = 4_000
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    expect(activityChanges).toEqual(["ses_a", "ses_root", "ses_b", "ses_a"])
    expect(await memberOf("ses_a")).toMatchObject({ active: true, lastActiveAt: 5_002 })
    expect((await members()).map((member) => member.sessionID).slice(0, 2)).toEqual(["ses_a", "ses_b"])
    await service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_a" } })
    expect(activityChanges).toHaveLength(4)
    expect(await memberOf("ses_a")).toMatchObject({ active: true, lastActiveAt: 5_002 })

    // Terminal events clear active once and keep lastActiveAt for queue ordering.
    await service.handleEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_a" } })
    expect(activityChanges).toEqual(["ses_a", "ses_root", "ses_b", "ses_a", "ses_a", "ses_root"])
    expect(await memberOf("ses_a")).toMatchObject({ active: false, lastActiveAt: 5_002 })
    await service.handleEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_a" } })
    expect(activityChanges).toHaveLength(6)

    await service.handleEvent({ type: "session.idle", data: { sessionID: "ses_b" } })
    expect(await memberOf("ses_b")).toMatchObject({ active: false, lastActiveAt: 5_001 })
    await service.handleEvent({ type: "session.idle", data: { sessionID: "ses_b" } })
    expect(activityChanges).toEqual(["ses_a", "ses_root", "ses_b", "ses_a", "ses_a", "ses_root", "ses_b"])

    await service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_c" } })
    expect(await memberOf("ses_c")).toMatchObject({ active: true, lastActiveAt: 5_003 })
    await service.handleEvent({ type: "session.deleted", data: { sessionID: "ses_c" } })
    expect(await memberOf("ses_c")).toMatchObject({ active: false, lastActiveAt: 5_003 })
    await service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_c" } })
    expect(await memberOf("ses_c")).toMatchObject({ active: true, lastActiveAt: 5_004 })
    await service.handleEvent({ type: "session.execution.interrupted", data: { sessionID: "ses_c" } })
    expect(await memberOf("ses_c")).toMatchObject({ active: false, lastActiveAt: 5_004 })
    const ordered = await members()
    expect(ordered.map((member) => member.sessionID).slice(0, 3)).toEqual(["ses_c", "ses_a", "ses_b"])
    // Members never active in this instance keep their original relative order at the tail.
    expect(ordered.slice(3).map((member) => member.sessionID)).toEqual(
      initialOrder.filter((id) => !["ses_a", "ses_b", "ses_c"].includes(id)),
    )

    // Unrelated sessions are tracked live but never appear or mark team members active.
    await service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_other" } })
    expect(activityChanges.at(-1)).toBe("ses_other")
    const board = await service.boardSnapshot("ses_root", 100)
    expect(board.members.some((member) => member.sessionID === "ses_other")).toBe(false)
    expect(board.members.every((member) => member.active === false)).toBe(true)
    await service.handleEvent({ type: "session.deleted", data: { sessionID: "ses_other" } })
    expect(activityChanges.at(-1)).toBe("ses_other")
  })

  test("activity callbacks fail open and cleanup/membership cap keep the active map bounded", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      onActivityChange: () => {
        throw new Error("observer failed")
      },
    })
    await h.service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_a" } })
    const activeBoard = await h.service.boardSnapshot("ses_root", 100)
    expect(activeBoard.members.find((member) => member.sessionID === "ses_a")?.active).toBe(true)

    // Cleanup clears the active map silently.
    const beforeCleanup = h.activityChanges.length
    await h.service.cleanup()
    expect(h.activityChanges).toHaveLength(beforeCleanup)
    const cleared = await h.service.boardSnapshot("ses_root", 100)
    expect(cleared.members.every((member) => member.active === false)).toBe(true)
    expect(cleared.members.every((member) => member.lastActiveAt === 0)).toBe(true)

    // Over the 512 cap the oldest session is evicted so memory stays bounded.
    const bulk = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true }, now: () => 1 })
    for (let index = 0; index < 513; index += 1) {
      await bulk.service.handleEvent({ type: "session.step.streamed", data: { sessionID: `ses_bulk_${index}` } })
    }
    expect(bulk.activityChanges[0]).toBe("ses_bulk_0")
    // First session added and evicted, then sessions 1..512 added: 514 toggles total.
    expect(bulk.activityChanges).toHaveLength(514)
    expect(bulk.activityChanges.filter((id) => id === "ses_bulk_0")).toHaveLength(2)
    expect(bulk.activityChanges.at(-1)).toBe("ses_bulk_512")
  })

  test("a service without storage answers TEAM_UNAVAILABLE from boardSnapshot and buildTeamBoard throws", async () => {
    const h = await host({ sessions: TREE, index: INDEX, noStorage: true })
    expect(h.service.available).toBe(false)
    const error = await errorOf(h.service.boardSnapshot("ses_root", 100))
    expect(error?.code).toBe("TEAM_UNAVAILABLE")
    await expect(buildTeamBoard(h.service, "ses_root")).rejects.toThrow(
      "team service is unavailable: plugin storage is missing",
    )
  })
})

describe("team service: auto tasks from session events", () => {
  test("root execution.started creates no main task; explicit tasks stay task-1 after child auto and goal mirror", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 5_000,
    })
    const { service, storage } = h
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_root" } })
    expect((await service.ledger!.read("ses_root")).tasks).toEqual([])
    expect([...storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))).toEqual([])
    expect((await service.listTasks("ses_root", {})).total).toBe(0)

    // Child session start creates a hidden auto-session bookkeeping mirror.
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    const childRaw = (await service.ledger!.read("ses_root")).tasks[0]
    expect(childRaw).toMatchObject({
      id: "auto-session-1",
      subject: "Fix parser",
      description: "Auto task for delegated session ses_a (agent empiric).",
      status: "in_progress",
      ownerId: "ses_a",
      ownerName: "empiric-es_a",
      evidenceRequired: false,
      evidence: [],
      blockedBy: [],
      writeScopes: [],
      revision: 1,
      generation: 1,
      leaseUntil: 6_000,
      createdAt: 5_000,
      updatedAt: 5_000,
      origin: "session",
      sessionID: "ses_a",
    })
    // A /goal mirror creates a hidden auto-main bookkeeping task.
    await service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Ship X", status: "active" } },
    })
    const rawMain = (await service.ledger!.read("ses_root")).tasks.find((task) => task.origin === "main")
    expect(rawMain).toMatchObject({
      id: expect.stringMatching(/^auto-main-\d+$/),
      subject: "Ship X",
      description: "Goal: Ship X",
      status: "in_progress",
      ownerId: "ses_root",
      ownerName: "lead",
      evidenceRequired: false,
      evidence: [],
      blockedBy: [],
      writeScopes: [],
      revision: 1,
      generation: 1,
      leaseUntil: 6_000,
      createdAt: 5_000,
      updatedAt: 5_000,
      origin: "main",
      goalLinked: true,
    })

    // Neither bookkeeping task is visible in tools, stats or the board.
    expect((await service.listTasks("ses_root", {})).total).toBe(0)
    expect((await service.listTasks("ses_root", { status: "in_progress" })).tasks).toEqual([])
    expect((await errorOf(service.getTask("ses_root", "auto-session-1")))?.code).toBe("TEAM_TASK_NOT_FOUND")
    expect((await errorOf(service.getTask("ses_root", "auto-main-1")))?.code).toBe("TEAM_TASK_NOT_FOUND")
    expect(
      (await errorOf(service.updateTask("ses_root", { task_id: "auto-main-1", expected_revision: 1, action: "claim" })))
        ?.code,
    ).toBe("TEAM_TASK_NOT_FOUND")
    expect(
      (
        await errorOf(
          service.updateTask("ses_root", { task_id: "auto-session-1", expected_revision: 1, action: "delete" }),
        )
      )?.code,
    ).toBe("TEAM_TASK_NOT_FOUND")
    expect((await service.teamStats("ses_root", {})).tasks).toEqual({
      pending: 0,
      in_progress: 0,
      completed: 0,
      deleted: 0,
    })
    const board = await service.boardSnapshot("ses_root", 100)
    expect(board.tasks).toEqual([])
    expect(board.total).toBe(0)
    expect(board.counts).toEqual({ pending: 0, in_progress: 0, completed: 0, deleted: 0 })
    expect(board.members.map((member) => member.name)).toContain("lead")
    expect(board.members.map((member) => member.name)).toContain("empiric-es_a")
    const guiBoard = await buildTeamBoard(service, "ses_root")
    expect(guiBoard.tasks).toEqual([])
    expect(guiBoard.total).toBe(0)
    expect(guiBoard.counts).toEqual({ pending: 0, in_progress: 0, completed: 0, deleted: 0 })
    expect(guiBoard.members.length).toBeGreaterThan(1)

    // Bookkeeping never consumes explicit task numbers: the first explicit task is task-1.
    const first = await service.createTask("ses_a", { subject: "Do work", description: "d" })
    expect(first.id).toBe("task-1")
    const second = await service.createTask("ses_root", { subject: "More work", description: "d" })
    expect(second.id).toBe("task-2")
    const listed = await service.listTasks("ses_root", {})
    expect(listed.total).toBe(2)
    expect(listed.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"])
    for (const view of listed.tasks) {
      expect(Object.hasOwn(view, "origin")).toBe(false)
      expect(Object.hasOwn(view, "sessionID")).toBe(false)
    }
    expect((await service.teamStats("ses_root", {})).tasks).toEqual({
      pending: 2,
      in_progress: 0,
      completed: 0,
      deleted: 0,
    })
    const visibleBoard = await service.boardSnapshot("ses_root", 100)
    expect(visibleBoard.total).toBe(2)
    expect(visibleBoard.tasks.map((task) => task.id)).toEqual(["task-1", "task-2"])
    expect(visibleBoard.counts).toEqual({ pending: 2, in_progress: 0, completed: 0, deleted: 0 })
  })

  test("goal mirror lifecycle updates the hidden main task; child goals, clears and paused-first are ignored", async () => {
    let clock = 1_000
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => clock,
    })
    const { service, storage } = h
    const go = async (goal: unknown, sessionID = "ses_root") =>
      await service.handleEvent({ type: "rpc.opencode.goal.changed", data: { sessionID, goal } })
    const mainTask = async () => (await service.ledger!.read("ses_root")).tasks.find((task) => task.origin === "main")

    await go({ id: "g1", objective: "Ship X", status: "active" })
    expect(await mainTask()).toMatchObject({
      id: "auto-main-1",
      subject: "Ship X",
      description: "Goal: Ship X",
      status: "in_progress",
      ownerId: "ses_root",
      ownerName: "lead",
      evidenceRequired: false,
      revision: 1,
      generation: 1,
      leaseUntil: 2_000,
      origin: "main",
      goalLinked: true,
    })
    expect((await service.listTasks("ses_root", {})).total).toBe(0)

    // Repeated identical goal (live lease) does not write or bump revision.
    const seq = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    clock = 1_100
    await go({ id: "g1", objective: "Ship X", status: "active" })
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seq)
    expect(await mainTask()).toMatchObject({ revision: 1 })
    expect((await service.ledger!.read("ses_root")).tasks).toHaveLength(1)

    // Clearing the goal and invalid/missing payloads are ignored (task stays).
    await go(null)
    await go({ id: "g1", objective: "  ", status: "active" })
    await go({ id: "g1", objective: "Ship X", status: "unknown" })
    await go({ id: "g1", status: "active" })
    expect((await service.ledger!.read("ses_root")).tasks).toHaveLength(1)
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seq)

    // Objective edit updates subject and description.
    clock = 1_200
    await go({ id: "g1", objective: "Ship Y", status: "active" })
    expect(await mainTask()).toMatchObject({
      subject: "Ship Y",
      description: "Goal: Ship Y",
      status: "in_progress",
      revision: 2,
    })

    // complete → completed, lease cleared; repeated complete is a no-op; counts stay explicit-only.
    clock = 1_300
    await go({ id: "g1", objective: "Ship Y", status: "complete" })
    let task = await mainTask()
    expect(task).toMatchObject({ status: "completed", revision: 3 })
    expect(task?.leaseUntil).toBeUndefined()
    const seqComplete = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    await go({ id: "g1", objective: "Ship Y", status: "complete" })
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seqComplete)
    expect((await service.teamStats("ses_root", {})).tasks).toEqual({
      pending: 0,
      in_progress: 0,
      completed: 0,
      deleted: 0,
    })

    // active reopens the completed task with a fresh lease.
    clock = 1_500
    await go({ id: "g1", objective: "Ship Y", status: "active" })
    expect(await mainTask()).toMatchObject({
      status: "in_progress",
      ownerName: "lead",
      leaseUntil: 2_500,
      revision: 4,
    })

    // paused leaves status/lease as-is but still applies an objective edit.
    clock = 1_600
    await go({ id: "g1", objective: "Ship Z", status: "paused" })
    expect(await mainTask()).toMatchObject({
      subject: "Ship Z",
      description: "Goal: Ship Z",
      status: "in_progress",
      leaseUntil: 2_500,
      revision: 5,
    })
    const seqPaused = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    await go({ id: "g1", objective: "Ship Z", status: "paused" })
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seqPaused)

    // Long objectives are clamped: subject to 200 chars, description to 16384.
    await go({ id: "g2", objective: "y".repeat(20_000), status: "active" })
    task = await mainTask()
    expect(task?.subject).toBe("y".repeat(200))
    expect(task?.description.length).toBe(16_384)
    expect(task?.description.startsWith("Goal: ")).toBe(true)

    // Child goals never overwrite the root main; root goals still do.
    clock = 2_000
    await go({ id: "g1", objective: "Root goal", status: "active" })
    const beforeChild = JSON.stringify(await mainTask())
    const seqBeforeChild = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    const seqAfterChildStart = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    expect(seqAfterChildStart).toBeGreaterThan(seqBeforeChild)
    expect(JSON.stringify(await mainTask())).toBe(beforeChild)
    await go({ id: "g1", objective: "Child goal", status: "active" }, "ses_a")
    await go({ id: "g2", objective: "Grandchild goal", status: "complete" }, "ses_c")
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seqAfterChildStart)
    expect(JSON.stringify(await mainTask())).toBe(beforeChild)
    clock = 2_100
    await go({ id: "g1", objective: "Root goal updated", status: "active" })
    expect(await mainTask()).toMatchObject({
      subject: "Root goal updated",
      description: "Goal: Root goal updated",
      status: "in_progress",
    })

    // Root execution.started before a goal creates no main; the goal then creates auto-main-1 only.
    const fromStarted = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 4_000,
    })
    await fromStarted.service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_root" } })
    expect((await fromStarted.service.ledger!.read("ses_root")).tasks).toEqual([])
    await fromStarted.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Ship W", status: "active" } },
    })
    const patched = await fromStarted.service.ledger!.read("ses_root")
    expect(patched.tasks).toHaveLength(1)
    expect(patched.tasks[0]).toMatchObject({
      id: "auto-main-1",
      subject: "Ship W",
      description: "Goal: Ship W",
      status: "in_progress",
      revision: 1,
      origin: "main",
      goalLinked: true,
    })

    // A paused goal as the first event creates nothing; active/complete create auto-main-1.
    const paused = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 5_000,
    })
    await paused.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Paused first", status: "paused" } },
    })
    expect((await paused.service.ledger!.read("ses_root")).tasks).toEqual([])
    expect([...paused.storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))).toEqual([])
    await paused.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Paused first", status: "active" } },
    })
    expect((await paused.service.ledger!.read("ses_root")).tasks[0]).toMatchObject({
      id: "auto-main-1",
      subject: "Paused first",
      status: "in_progress",
      origin: "main",
    })
    const fresh = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 5_000,
    })
    await fresh.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g2", objective: "Done first", status: "complete" } },
    })
    expect((await fresh.service.ledger!.read("ses_root")).tasks[0]).toMatchObject({
      id: "auto-main-1",
      subject: "Done first",
      status: "completed",
      origin: "main",
    })
  })

  test("child auto task lifecycle: hidden, evidence-free, renews, completes and resumes with requireEvidence", async () => {
    let clock = 5_000
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, requireEvidence: true, leaseMs: 1_000 },
      now: () => clock,
      requireEvidenceFor: () => true,
    })
    const { service } = h
    const rawTask = async (sessionID: string) =>
      (await service.ledger!.read("ses_root")).tasks.find((task) => task.sessionID === sessionID)

    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    expect(await rawTask("ses_a")).toMatchObject({
      id: "auto-session-1",
      subject: "Fix parser",
      description: "Auto task for delegated session ses_a (agent empiric).",
      status: "in_progress",
      ownerId: "ses_a",
      ownerName: "empiric-es_a",
      evidenceRequired: false,
      revision: 1,
      generation: 1,
      leaseUntil: 6_000,
      origin: "session",
      sessionID: "ses_a",
    })
    expect((await service.listTasks("ses_root", {})).total).toBe(0)
    expect((await service.boardSnapshot("ses_root", 100)).total).toBe(0)

    // Repeat started: same task, lease extended, revision unchanged.
    clock = 5_500
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    expect(await rawTask("ses_a")).toMatchObject({
      id: "auto-session-1",
      revision: 1,
      generation: 1,
      leaseUntil: 6_500,
    })

    // Idle completes without evidence even though requireEvidence is on.
    clock = 5_700
    await service.handleEvent({ type: "session.idle", data: { sessionID: "ses_a" } })
    expect(await rawTask("ses_a")).toMatchObject({ status: "completed", revision: 2, evidence: [] })
    expect((await rawTask("ses_a"))?.leaseUntil).toBeUndefined()
    // Manual completion of the hidden bookkeeping task is impossible: not found, never an evidence verdict.
    expect(
      (
        await errorOf(
          service.updateTask("ses_root", { task_id: "auto-session-1", expected_revision: 2, action: "complete" }),
        )
      )?.code,
    ).toBe("TEAM_TASK_NOT_FOUND")

    // A second execution resumes the completed task with revision and generation bumps.
    clock = 6_000
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    expect(await rawTask("ses_a")).toMatchObject({
      status: "in_progress",
      revision: 3,
      generation: 2,
      ownerId: "ses_a",
      leaseUntil: 7_000,
    })

    // execution.succeeded completes it too.
    clock = 6_100
    await service.handleEvent({ type: "session.execution.succeeded", data: { sessionID: "ses_a" } })
    expect(await rawTask("ses_a")).toMatchObject({ status: "completed", revision: 4 })

    // A failed session releases the auto task to pending (terminal cleanup), and
    // the next start resumes it from pending with the child as owner again.
    h.sessions.set("ses_a", { ...TREE.ses_a, outcome: "failed" })
    clock = 6_200
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    expect(await rawTask("ses_a")).toMatchObject({ status: "in_progress", revision: 5, generation: 3 })
    clock = 6_300
    await service.handleEvent({ type: "session.execution.failed", data: { sessionID: "ses_a" } })
    expect(await rawTask("ses_a")).toMatchObject({ status: "pending", revision: 6, generation: 3 })
    expect((await rawTask("ses_a"))?.ownerId).toBeUndefined()
    expect((await rawTask("ses_a"))?.leaseUntil).toBeUndefined()
    clock = 6_400
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_b" } })
    const rawAll = (await service.ledger!.read("ses_root")).tasks
    expect(rawAll.map((task) => task.id).sort()).toEqual(["auto-session-1", "auto-session-2"])
    clock = 6_500
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    expect(await rawTask("ses_a")).toMatchObject({
      id: "auto-session-1",
      status: "in_progress",
      ownerName: "empiric-es_a",
      revision: 7,
      generation: 4,
      leaseUntil: 7_500,
    })
    expect((await service.listTasks("ses_root", {})).total).toBe(0)
  })

  test("child rename updates its hidden auto subject; root rename never creates or touches main; deletes tombstone hidden", async () => {
    let clock = 1_000
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 5_000 },
      now: () => clock,
    })
    const { service, storage } = h
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    await service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Goal X", status: "active" } },
    })
    const mainBefore = (await service.ledger!.read("ses_root")).tasks.find((task) => task.origin === "main")
    expect(mainBefore).toMatchObject({
      id: expect.stringMatching(/^auto-main-\d+$/),
      subject: "Goal X",
      description: "Goal: Goal X",
      revision: 1,
    })

    // Root rename leaves the goal-linked main untouched and creates nothing.
    const seqBeforeRootRename = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    clock = 1_050
    await service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_root", title: "Renamed root" } })
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seqBeforeRootRename)
    expect((await service.ledger!.read("ses_root")).tasks.find((task) => task.origin === "main")).toMatchObject({
      subject: "Goal X",
      description: "Goal: Goal X",
      revision: 1,
    })

    // A fresh root rename (no goal) creates no main task and no ledger.
    const fresh = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 5_000 },
      now: () => 1_000,
    })
    await fresh.service.handleEvent({
      type: "session.renamed",
      data: { sessionID: "ses_root", title: "Only a rename" },
    })
    expect((await fresh.service.ledger!.read("ses_root")).tasks).toEqual([])
    expect([...fresh.storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))).toEqual([])

    // Child rename updates the hidden auto task subject.
    clock = 1_100
    await service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_a", title: "  Renamed work  " } })
    const childRaw = async () =>
      (await service.ledger!.read("ses_root")).tasks.find((task) => task.origin === "session")
    expect(await childRaw()).toMatchObject({
      id: "auto-session-1",
      subject: "Renamed work",
      revision: 2,
      updatedAt: 1_100,
    })
    expect((await service.listTasks("ses_root", {})).total).toBe(0)

    // Blank and identical titles do not write.
    const seqBefore = (storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq
    clock = 1_200
    await service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_a", title: "   " } })
    await service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_a", title: "Renamed work" } })
    expect((storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as { seq: number }).seq).toBe(seqBefore)
    expect(await childRaw()).toMatchObject({ revision: 2, subject: "Renamed work" })

    // Very long titles are clamped to 200 characters.
    await service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_a", title: "x".repeat(250) } })
    expect((await childRaw())?.subject).toBe("x".repeat(200))

    // session.deleted tombstones the auto task after terminal handling (not pending) and it stays hidden.
    clock = 1_300
    await service.handleEvent({ type: "session.deleted", data: { sessionID: "ses_a" } })
    expect(await childRaw()).toMatchObject({ status: "deleted", origin: "session", sessionID: "ses_a" })
    const deletedRaw = await childRaw()
    expect(deletedRaw?.ownerId).toBeUndefined()
    expect(deletedRaw?.ownerName).toBeUndefined()
    expect(deletedRaw?.leaseUntil).toBeUndefined()
    expect((await service.listTasks("ses_root", {})).total).toBe(0)
    expect((await service.listTasks("ses_root", { status: "deleted" })).total).toBe(0)
    expect((await service.boardSnapshot("ses_root", 100)).total).toBe(0)

    // A started event for a tombstoned auto task does not recreate or revive it.
    clock = 1_400
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    const state = await service.ledger!.read("ses_root")
    expect(state.tasks.filter((task) => task.origin === "session")).toHaveLength(1)
    expect(state.tasks.find((task) => task.origin === "session")?.status).toBe("deleted")

    // A root rename of an unresolvable session leaves its pre-existing main untouched.
    const ghost = await host({
      sessions: { ...TREE, ses_ghost: { id: "ses_ghost", agent: "build" } },
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 5_000,
    })
    await ghost.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_ghost", goal: { id: "g1", objective: "Ghost goal", status: "active" } },
    })
    const ghostKey = `${TEAM_LEDGER_KEY_PREFIX}ses_ghost`
    const ghostSeq = (ghost.storage.get(ghostKey) as { seq: number }).seq
    expect((await ghost.service.ledger!.read("ses_ghost")).tasks[0]).toMatchObject({
      id: "auto-main-1",
      origin: "main",
      subject: "Ghost goal",
    })
    ghost.sessions.delete("ses_ghost")
    await ghost.service.handleEvent({
      type: "session.renamed",
      data: { sessionID: "ses_ghost", title: "Ghost rename" },
    })
    expect((await ghost.service.ledger!.read("ses_ghost")).tasks[0]).toMatchObject({ subject: "Ghost goal" })
    expect((ghost.storage.get(ghostKey) as { seq: number }).seq).toBe(ghostSeq)
  })

  test("nested child session auto task belongs to the root ledger and stays hidden", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      now: () => 2_000,
    })
    await h.service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_c" } })
    const raw = await h.service.ledger!.read("ses_root")
    expect(raw.tasks).toHaveLength(1)
    expect(raw.tasks[0]).toMatchObject({
      id: "auto-session-1",
      subject: "empiric",
      description: "Auto task for delegated session ses_c (agent empiric).",
      status: "in_progress",
      ownerId: "ses_c",
      ownerName: "empiric-es_c",
      origin: "session",
      sessionID: "ses_c",
      generation: 1,
      revision: 1,
    })
    const keys = [...h.storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))
    expect(keys).toEqual([`${TEAM_LEDGER_KEY_PREFIX}ses_root`])
    // ses_x is absent from the index; session.get resolves its parent to ses_root.
    await h.service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_x" } })
    const board = await h.service.boardSnapshot("ses_root", 100)
    expect(board.tasks).toEqual([])
    expect(board.total).toBe(0)
    const state = await h.service.ledger!.read("ses_root")
    expect(state.tasks.map((task) => task.id).sort()).toEqual(["auto-session-1", "auto-session-2"])
    expect(state.tasks.find((task) => task.ownerId === "ses_x")).toMatchObject({
      id: "auto-session-2",
      subject: "build",
      ownerName: "build-es_x",
      status: "in_progress",
      origin: "session",
      sessionID: "ses_x",
    })
    expect((await h.service.listTasks("ses_root", {})).total).toBe(0)
  })

  test("legacy ledger with auto task-1 decodes, hides the auto task and yields task-2 for the next explicit task", async () => {
    const storage = new Map<string, unknown>()
    storage.set(`${TEAM_LEDGER_KEY_PREFIX}ses_root`, {
      v: 1,
      rootId: "ses_root",
      seq: 2,
      writerId: null,
      writerSeenAt: 0,
      epoch: 0,
      events: [
        { seq: 1, at: 1_000, event: { kind: "mode", enabled: true } },
        {
          seq: 2,
          at: 1_000,
          event: {
            kind: "task",
            task: {
              id: "task-1",
              revision: 1,
              subject: "Legacy main",
              description: "Auto-created main task for the root session (team mode).",
              status: "in_progress",
              ownerId: "ses_root",
              ownerName: "lead",
              blockedBy: [],
              writeScopes: [],
              evidenceRequired: false,
              evidence: [],
              leaseUntil: 9_000,
              generation: 1,
              createdAt: 1_000,
              updatedAt: 1_000,
              origin: "main",
            },
          },
        },
      ],
    })
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      now: () => 5_000,
      storage,
    })
    const raw = await h.service.ledger!.read("ses_root")
    expect(raw.tasks).toHaveLength(1)
    expect(raw.tasks[0]).toMatchObject({ id: "task-1", origin: "main" })
    expect(raw.nextTaskNumber).toBe(2)
    expect((await h.service.listTasks("ses_root", {})).total).toBe(0)
    expect((await h.service.listTasks("ses_root", { status: "deleted" })).total).toBe(0)
    expect((await errorOf(h.service.getTask("ses_root", "task-1")))?.code).toBe("TEAM_TASK_NOT_FOUND")
    expect(
      (await errorOf(h.service.updateTask("ses_root", { task_id: "task-1", expected_revision: 1, action: "complete" })))
        ?.code,
    ).toBe("TEAM_TASK_NOT_FOUND")
    expect((await h.service.teamStats("ses_root", {})).tasks).toEqual({
      pending: 0,
      in_progress: 0,
      completed: 0,
      deleted: 0,
    })
    const board = await h.service.boardSnapshot("ses_root", 100)
    expect(board.tasks).toEqual([])
    expect(board.total).toBe(0)
    expect(board.counts).toEqual({ pending: 0, in_progress: 0, completed: 0, deleted: 0 })

    const created = await h.service.createTask("ses_root", { subject: "Explicit", description: "d" })
    expect(created.id).toBe("task-2")
    expect((await h.service.createTask("ses_root", { subject: "Next", description: "d" })).id).toBe("task-3")
    expect((await h.service.listTasks("ses_root", {})).tasks.map((task) => task.id)).toEqual(["task-2", "task-3"])
  })

  test("bookkeeping bypasses the evidence gate; explicit tasks stay gated in full and free in team", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, requireEvidence: true },
      now: () => 5_000,
      requireEvidenceFor: () => true,
    })
    const { service } = h
    await service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Full goal", status: "active" } },
    })
    await service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Full goal", status: "complete" } },
    })
    expect((await service.ledger!.read("ses_root")).tasks.find((task) => task.origin === "main")).toMatchObject({
      id: "auto-main-1",
      status: "completed",
      evidence: [],
    })
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    await service.handleEvent({ type: "session.idle", data: { sessionID: "ses_a" } })
    expect((await service.ledger!.read("ses_root")).tasks.find((task) => task.origin === "session")).toMatchObject({
      id: expect.stringMatching(/^auto-session-\d+$/),
      status: "completed",
      evidence: [],
    })
    expect(
      (
        await errorOf(
          service.updateTask("ses_root", { task_id: "auto-main-1", expected_revision: 1, action: "complete" }),
        )
      )?.code,
    ).toBe("TEAM_TASK_NOT_FOUND")

    const explicit = await service.createTask("ses_root", { subject: "Explicit", description: "d" })
    expect(explicit.id).toBe("task-1")
    expect(explicit.evidenceRequired).toBe(true)
    expect(
      (await errorOf(service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "complete" })))
        ?.code,
    ).toBe("TEAM_TASK_INVALID_STATE")
    await service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    expect(
      (await errorOf(service.updateTask("ses_a", { task_id: "task-1", expected_revision: 2, action: "complete" })))
        ?.code,
    ).toBe("TEAM_EVIDENCE_REQUIRED")
    const done = await service.updateTask("ses_a", {
      task_id: "task-1",
      expected_revision: 2,
      action: "complete",
      evidence: ["test:team-service"],
    })
    expect(done).toMatchObject({ status: "completed", evidence: ["test:team-service"] })

    // Control: in team mode (no policy gate) an explicit complete without evidence still succeeds.
    const team = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, requireEvidence: false },
      now: () => 5_000,
      requireEvidenceFor: () => false,
    })
    const free = await team.service.createTask("ses_root", { subject: "Free", description: "d" })
    expect(free).toMatchObject({ id: "task-1", evidenceRequired: false })
    await team.service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    expect(
      await team.service.updateTask("ses_a", { task_id: "task-1", expected_revision: 2, action: "complete" }),
    ).toMatchObject({ status: "completed", evidence: [] })
  })

  test("unresolvable sessions and disabled roots get no auto tasks or goal mirror", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 5_000,
    })
    // Neither id is indexed; session.get throws because both are absent from TREE.
    await h.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ghost", goal: { id: "g1", objective: "Ghost goal", status: "active" } },
    })
    await h.service.handleEvent({ type: "session.execution.started", data: { sessionID: "child_lost" } })
    expect([...h.storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))).toEqual([])
    expect((await h.service.ledger!.read("ghost")).tasks).toEqual([])
    expect((await h.service.ledger!.read("child_lost")).tasks).toEqual([])

    // Root execution.started alone writes no ledger and no main task.
    await h.service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_other" } })
    expect((await h.service.ledger!.read("ses_other")).tasks).toEqual([])
    expect([...h.storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))).toEqual([])

    // A resolvable root's goal still mirrors into a hidden auto-main.
    await h.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_other", goal: { id: "g1", objective: "Other goal", status: "active" } },
    })
    const other = await h.service.ledger!.read("ses_other")
    expect(other.tasks).toHaveLength(1)
    expect(other.tasks[0]).toMatchObject({
      id: "auto-main-1",
      subject: "Other goal",
      status: "in_progress",
      origin: "main",
    })
    expect((await h.service.listTasks("ses_other", {})).total).toBe(0)
    // The child branch still writes a hidden auto-session task to the root ledger.
    await h.service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    const rootState = await h.service.ledger!.read("ses_root")
    expect(rootState.tasks).toHaveLength(1)
    expect(rootState.tasks[0]).toMatchObject({
      id: "auto-session-1",
      origin: "session",
      ownerId: "ses_a",
    })
    expect((await h.service.listTasks("ses_root", {})).total).toBe(0)

    // Disabled root: no goal mirror and no auto tasks.
    const disabled = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    await disabled.service.mode("ses_root", { enabled: false })
    await disabled.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Ship X", status: "active" } },
    })
    await disabled.service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_root" } })
    await disabled.service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    expect((await disabled.service.ledger!.read("ses_root")).tasks).toEqual([])
  })

  test("auto mutations notify onActivityChange with the root and stay silent on no-ops", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 5_000,
    })
    const { service, activityChanges } = h
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_a" } })
    expect(activityChanges).toEqual(["ses_a", "ses_root"])
    await service.handleEvent({ type: "session.idle", data: { sessionID: "ses_a" } })
    expect(activityChanges).toEqual(["ses_a", "ses_root", "ses_a", "ses_root"])
    await service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_a", title: "Renamed" } })
    expect(activityChanges).toEqual(["ses_a", "ses_root", "ses_a", "ses_root", "ses_root"])
    const afterRename = activityChanges.length
    await service.handleEvent({ type: "session.renamed", data: { sessionID: "ses_a", title: "Renamed" } })
    expect(activityChanges).toHaveLength(afterRename)
    await service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Ship X", status: "active" } },
    })
    expect(activityChanges.at(-1)).toBe("ses_root")
    expect(activityChanges).toHaveLength(afterRename + 1)
    // A repeated unchanged goal is not a mutation: no callback.
    await service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_root", goal: { id: "g1", objective: "Ship X", status: "active" } },
    })
    expect(activityChanges).toHaveLength(afterRename + 1)
    await service.handleEvent({ type: "session.deleted", data: { sessionID: "ses_a" } })
    expect(activityChanges.at(-1)).toBe("ses_root")
    expect(activityChanges).toHaveLength(afterRename + 2)
  })

  test("activity heartbeats still renew a live lease in a pre-existing ledger for an unresolvable session", async () => {
    let clock = 5_000
    const h = await host({
      sessions: { ...TREE, ses_ghost: { id: "ses_ghost", agent: "build" } },
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => clock,
    })
    await h.service.handleEvent({
      type: "rpc.opencode.goal.changed",
      data: { sessionID: "ses_ghost", goal: { id: "g1", objective: "Ghost goal", status: "active" } },
    })
    expect((await h.service.ledger!.read("ses_ghost")).tasks[0]).toMatchObject({
      id: "auto-main-1",
      origin: "main",
      status: "in_progress",
      ownerId: "ses_ghost",
      leaseUntil: 6_000,
      revision: 1,
    })
    // The session becomes unresolvable: session.get now throws.
    h.sessions.delete("ses_ghost")

    // A live lease with less than half remaining is renewed by the heartbeat; revision is unchanged.
    clock = 5_600
    await h.service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_ghost" } })
    expect((await h.service.ledger!.read("ses_ghost")).tasks[0]).toMatchObject({
      status: "in_progress",
      leaseUntil: 6_600,
      revision: 1,
    })
    // An expired lease is not resurrected by a heartbeat.
    clock = 7_000
    await h.service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_ghost" } })
    expect((await h.service.ledger!.read("ses_ghost")).tasks[0]).toMatchObject({
      status: "in_progress",
      leaseUntil: 6_600,
      revision: 1,
    })
  })

  test("a reordered idle after a newer started does not complete the active auto task", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 5_000,
    })
    const { service } = h
    const childTask = async (sessionID: string) =>
      (await service.ledger!.read("ses_root")).tasks.find((task) => task.sessionID === sessionID)
    await service.handleEvent({ type: "session.execution.started", created: 2_000, data: { sessionID: "ses_a" } })
    expect(await childTask("ses_a")).toMatchObject({ status: "in_progress", revision: 1 })
    await service.handleEvent({ type: "session.idle", created: 1_500, data: { sessionID: "ses_a" } })
    expect(await childTask("ses_a")).toMatchObject({ status: "in_progress", revision: 1 })
    await service.handleEvent({ type: "session.idle", created: 2_500, data: { sessionID: "ses_a" } })
    expect(await childTask("ses_a")).toMatchObject({ status: "completed", revision: 2 })

    await service.handleEvent({ type: "session.execution.started", created: 3_000, data: { sessionID: "ses_a" } })
    await service.handleEvent({ type: "session.execution.succeeded", created: 2_900, data: { sessionID: "ses_a" } })
    expect(await childTask("ses_a")).toMatchObject({ status: "in_progress", revision: 3 })
    await service.handleEvent({ type: "session.execution.succeeded", created: 3_500, data: { sessionID: "ses_a" } })
    expect(await childTask("ses_a")).toMatchObject({ status: "completed", revision: 4 })

    // Without created timestamps the old behavior is unchanged.
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_b" } })
    await service.handleEvent({ type: "session.idle", data: { sessionID: "ses_b" } })
    expect(await childTask("ses_b")).toMatchObject({ status: "completed" })
  })

  test("a delayed older started does not lower the reorder watermark", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true, leaseMs: 1_000 },
      now: () => 5_000,
    })
    const { service } = h
    const childTask = async (sessionID: string) =>
      (await service.ledger!.read("ses_root")).tasks.find((task) => task.sessionID === sessionID)
    await service.handleEvent({ type: "session.execution.started", created: 6_000, data: { sessionID: "ses_a" } })
    await service.handleEvent({ type: "session.execution.started", created: 4_500, data: { sessionID: "ses_a" } })
    await service.handleEvent({ type: "session.idle", created: 5_000, data: { sessionID: "ses_a" } })
    expect(await childTask("ses_a")).toMatchObject({ status: "in_progress", revision: 1 })
    await service.handleEvent({ type: "session.idle", created: 6_500, data: { sessionID: "ses_a" } })
    expect(await childTask("ses_a")).toMatchObject({ status: "completed", revision: 2 })

    // started(2000) -> started(1000) -> idle(1500) stays in progress; equal/newer completes.
    await service.handleEvent({ type: "session.execution.started", created: 2_000, data: { sessionID: "ses_b" } })
    await service.handleEvent({ type: "session.execution.started", created: 1_000, data: { sessionID: "ses_b" } })
    await service.handleEvent({ type: "session.idle", created: 1_500, data: { sessionID: "ses_b" } })
    expect(await childTask("ses_b")).toMatchObject({ status: "in_progress", revision: 1 })
    await service.handleEvent({ type: "session.idle", created: 2_000, data: { sessionID: "ses_b" } })
    expect(await childTask("ses_b")).toMatchObject({ status: "completed", revision: 2 })

    // Without created the old behavior remains.
    await service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_c" } })
    await service.handleEvent({ type: "session.idle", data: { sessionID: "ses_c" } })
    expect(await childTask("ses_c")).toMatchObject({ status: "completed" })
  })
})

describe("team service: audit fixes R1-R14", () => {
  test("R1/R14: request_id dedup survives message eviction and checkpoint/restart; key is (sender, recipient, id)", async () => {
    let clock = 1_000
    const storage = new Map<string, unknown>()
    const h = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      writerId: "writer-r1",
      config: { defaultEnabled: true, maxMessagesKept: 2, maxLogEvents: 4 },
    })
    let deliveries = 0
    const original = h.ctx.session.synthetic
    h.ctx.session.synthetic = async (input: unknown) => {
      deliveries += 1
      return original(input)
    }
    const first = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-1",
    })
    expect(first).toMatchObject({ deduplicated: false, delivered: true, message: { id: "msg-1", state: "accepted" } })
    expect((await h.service.waitAgent("ses_a", { timeout_ms: 0 })).messages.map((message) => message.id)).toEqual([
      "msg-1",
    ])
    for (let index = 0; index < 4; index += 1) {
      clock += 1
      await h.service.sendMessage("ses_root", { to: "empiric-es_a", text: `filler ${index}` })
      await h.service.waitAgent("ses_a", { timeout_ms: 0 })
    }
    expect((await h.service.ledger!.read("ses_root")).messages.some((message) => message.id === "msg-1")).toBe(false)
    // Force a checkpoint that stores the projected state including the request registry.
    clock += 1
    await h.service.sendMessage("ses_root", { to: "invariant", text: "compact" })
    const doc = storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as {
      checkpoint?: { state: { requests?: unknown[] } }
    }
    expect(doc.checkpoint).toBeDefined()
    expect(doc.checkpoint?.state.requests?.length ?? 0).toBeGreaterThan(0)
    const beforeRetry = deliveries
    const retry = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-1",
    })
    expect(retry).toMatchObject({
      deduplicated: true,
      delivered: true,
      evicted: true,
      message: { id: "msg-1", state: "read" },
    })
    expect(deliveries).toBe(beforeRetry)
    const conflict = await errorOf(
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "other text", request_id: "req-1" }),
    )
    expect(conflict?.code).toBe("TEAM_REQUEST_CONFLICT")
    const other = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-2",
    })
    expect(other).toMatchObject({ deduplicated: false, delivered: true, message: { state: "accepted" } })
    // Restart from the same storage: the registry persists through checkpoint/replay.
    clock += 30_001
    const restarted = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      writerId: "writer-r1",
      config: { defaultEnabled: true, maxMessagesKept: 2, maxLogEvents: 4 },
    })
    const restartedRetry = await restarted.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-1",
    })
    expect(restartedRetry).toMatchObject({
      deduplicated: true,
      delivered: true,
      evicted: true,
      message: { id: "msg-1" },
    })
    const restartedConflict = await errorOf(
      restarted.service.sendMessage("ses_root", { to: "empiric-es_a", text: "changed", request_id: "req-1" }),
    )
    expect(restartedConflict?.code).toBe("TEAM_REQUEST_CONFLICT")
    // R14: another recipient is a different idempotency scope.
    const otherScope = await restarted.service.sendMessage("ses_root", {
      to: "invariant",
      text: "report",
      request_id: "req-1",
    })
    expect(otherScope).toMatchObject({ deduplicated: false, delivered: true })
  })

  test("R2: two plugin instances in one process share a writer token and never fence each other under root heartbeats", async () => {
    let clock = 1_000
    const storage = new Map<string, unknown>()
    const config = { defaultEnabled: true, leaseMs: 1_000 }
    const root = await host({ storage, sessions: TREE, index: INDEX, now: () => clock, config })
    const child = await host({ storage, sessions: TREE, index: INDEX, now: () => clock, config })
    expect(root.service.ledger!.writerId).toBe(child.service.ledger!.writerId)
    await root.service.createTask("ses_root", { subject: "work", description: "d" })
    await child.service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    // The root instance keeps writing heartbeats and auto-task bookkeeping on the same root.
    for (let index = 0; index < 5; index += 1) {
      clock += 200
      await root.service.handleEvent({ type: "session.step.started", data: { sessionID: "ses_a" } })
      await root.service.handleEvent({ type: "session.execution.started", data: { sessionID: "ses_b" } })
    }
    const done = await child.service.updateTask("ses_a", {
      task_id: "task-1",
      expected_revision: 2,
      action: "complete",
    })
    expect(done).toMatchObject({ status: "completed", revision: 3 })
    const sent = await child.service.sendMessage("ses_a", { to: "lead", text: "done", request_id: "req-r2" })
    expect(sent).toMatchObject({ deduplicated: false, delivered: true, message: { state: "accepted" } })
  })

  test("R2: a foreign OS writer gets a bounded wait to its claim window, then epoch takeover succeeds", async () => {
    const storage = new Map<string, unknown>()
    const key = `${TEAM_LEDGER_KEY_PREFIX}ses_root`
    const foreign = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      writerId: "writer-foreign",
      config: { defaultEnabled: true },
    })
    await foreign.service.createTask("ses_root", { subject: "one", description: "d" })
    const before = storage.get(key) as { epoch: number; writerId: string }
    expect(before.writerId).toBe("writer-foreign")
    const ours = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      writerId: "writer-ours",
      fenceWaitMs: 500,
      config: { defaultEnabled: true, writerTtlMs: 60 },
    })
    const started = Date.now()
    const created = await ours.service.createTask("ses_root", { subject: "two", description: "d" })
    expect(created.id).toBe("task-2")
    expect(Date.now() - started).toBeLessThan(1_000)
    const after = storage.get(key) as { epoch: number; writerId: string }
    expect(after.writerId).toBe("writer-ours")
    expect(after.epoch).toBe(before.epoch + 1)
  })

  test("R2: a continuously refreshing foreign writer hits a bounded TEAM_FENCED wait (no infinite fence)", async () => {
    const storage = new Map<string, unknown>()
    const key = `${TEAM_LEDGER_KEY_PREFIX}ses_root`
    const foreign = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      writerId: "writer-foreign",
      config: { defaultEnabled: true },
    })
    await foreign.service.createTask("ses_root", { subject: "one", description: "d" })
    const ours = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      writerId: "writer-ours",
      fenceWaitMs: 80,
      storageGetHook: (getKey, value) => {
        if (getKey !== key || typeof value !== "object" || value === null) return value
        const doc = value as Record<string, unknown>
        if (doc.writerId !== "writer-foreign") return value
        return { ...doc, writerSeenAt: Date.now() }
      },
    })
    const started = Date.now()
    const fenced = await errorOf(ours.service.createTask("ses_root", { subject: "two", description: "d" }))
    expect(fenced?.code).toBe("TEAM_FENCED")
    expect(fenced?.details).toMatchObject({ writerId: "writer-foreign" })
    expect(fenced?.message).toContain("bounded wait")
    expect(Date.now() - started).toBeLessThan(1_500)
  })

  test("R3: a fenced retry delivers zero times; a finalize-only retry after TEAM_UNCONFIRMED still does not re-deliver", async () => {
    let clock = 5_000
    const h = await host({
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      writerId: "writer-retry",
      fenceWaitMs: 0,
      config: { defaultEnabled: true },
      failSynthetic: true,
    })
    const failed = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-fence",
    })
    expect(failed).toMatchObject({ delivered: false, message: { id: "msg-1", state: "failed" } })
    const key = `${TEAM_LEDGER_KEY_PREFIX}ses_root`
    const doc = h.storage.get(key) as Record<string, unknown>
    h.storage.set(key, { ...doc, writerId: "writer-foreign", writerSeenAt: clock, epoch: (doc.epoch as number) + 1 })
    let deliveries = 0
    h.ctx.session.synthetic = async () => {
      deliveries += 1
      return { id: "should-not-happen" }
    }
    const fenced = await errorOf(
      h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "report", request_id: "req-fence" }),
    )
    expect(fenced?.code).toBe("TEAM_FENCED")
    expect(deliveries).toBe(0)
    expect(h.synthetic).toHaveLength(0)
    // Once the foreign claim is stale the same retry delivers exactly once.
    clock += 30_001
    h.setFailWrite(false)
    const retried = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-fence",
    })
    expect(retried).toMatchObject({ deduplicated: true, delivered: true, message: { id: "msg-1", state: "accepted" } })
    expect(deliveries).toBe(1)

    // Finalize-only retry after TEAM_UNCONFIRMED (existing I3 path): no re-delivery.
    const f = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      failSynthetic: true,
    })
    const initial = await f.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-finalize-only",
    })
    expect(initial).toMatchObject({ delivered: false, message: { id: "msg-1", state: "failed" } })
    let finalizeDeliveries = 0
    f.ctx.session.synthetic = async () => {
      finalizeDeliveries += 1
      f.setFailWrite(true)
      return { id: "ok" }
    }
    const broken = await errorOf(
      f.service.sendMessage("ses_root", { to: "empiric-es_a", text: "report", request_id: "req-finalize-only" }),
    )
    expect(broken?.code).toBe("TEAM_UNCONFIRMED")
    expect(finalizeDeliveries).toBe(1)
    f.setFailWrite(false)
    const healed = await f.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-finalize-only",
    })
    expect(healed).toMatchObject({ deduplicated: true, delivered: true, message: { state: "accepted" } })
    expect(finalizeDeliveries).toBe(1)
  })

  test("R4: wait_agent returns every accepted message; live snapshots are not evicted at retention overflow", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true, maxMessagesKept: 2 } })
    await h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "m1" })
    await h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "m2" })
    await h.service.sendMessage("ses_root", { to: "empiric-es_a", text: "m3" })
    const rawBefore = await h.service.ledger!.read("ses_root")
    expect(rawBefore.messages.map((message) => message.id)).toEqual(["msg-1", "msg-2", "msg-3"])
    const inbox = await h.service.waitAgent("ses_a", { timeout_ms: 0 })
    expect(inbox.messages.map((message) => message.text)).toEqual(["m1", "m2", "m3"])
    const rawAfter = await h.service.ledger!.read("ses_root")
    expect(rawAfter.messages.length).toBeLessThanOrEqual(2)
    expect(rawAfter.messages.every((message) => message.state === "read")).toBe(true)
  })

  test("R5: a delivery timeout marks failed maybeDelivered; a same-request_id retry never resends", async () => {
    const h = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      deliveryTimeoutMs: 25,
    })
    let calls = 0
    h.ctx.session.synthetic = async () => {
      calls += 1
      await new Promise<never>(() => {})
      return { id: "late" }
    }
    const first = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-timeout",
    })
    expect(first).toMatchObject({
      deduplicated: false,
      delivered: false,
      message: { id: "msg-1", state: "failed", maybeDelivered: true },
    })
    expect(first.message.error).toContain("timed out")
    expect(first.message.error).toContain("may have been delivered")
    expect(calls).toBe(1)
    const retry = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-timeout",
    })
    expect(retry).toMatchObject({
      deduplicated: true,
      delivered: false,
      message: { id: "msg-1", state: "failed", maybeDelivered: true },
    })
    expect(calls).toBe(1)
    expect(h.synthetic).toHaveLength(0)
  })

  test("R6: concurrent wait_agent calls never return the same message twice", async () => {
    const { service } = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    await service.sendMessage("ses_root", { to: "empiric-es_a", text: "once" })
    const [left, right] = await Promise.all([
      service.waitAgent("ses_a", { timeout_ms: 40 }),
      service.waitAgent("ses_a", { timeout_ms: 40 }),
    ])
    const delivered = [...left.messages, ...right.messages]
    expect(delivered.map((message) => message.id)).toEqual(["msg-1"])
    expect(delivered[0]).toMatchObject({ state: "read", revision: 3 })
    expect([left.timedOut, right.timedOut].sort()).toEqual([false, true])
  })

  test("R9: a repeat with a new request_id after a read is delivered and observable in duplicateWakes", async () => {
    let clock = 1_000
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true }, now: () => clock })
    await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "final report",
      request_id: "req-a",
    })
    expect((await h.service.waitAgent("ses_a", { timeout_ms: 0 })).messages).toHaveLength(1)
    clock = 2_000
    const repeat = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "final report",
      request_id: "req-b",
    })
    expect(repeat).toMatchObject({ deduplicated: false, delivered: true })
    expect(h.synthetic).toHaveLength(2)
    expect((await h.service.teamStats("ses_root", {})).telemetry).toEqual({
      claimCollisions: 0,
      staleLeaseReclaims: 0,
      wakes: 2,
      duplicateWakes: 1,
      duplicateWakeRate: 0.5,
    })
    expect(h.metadata.get("ses_root")?.[TEAM_METADATA_KEY]).toMatchObject({
      wakes: 2,
      duplicateWakes: 1,
      duplicateWakeRate: 0.5,
    })
  })

  test("R10: buildTeamBoard omits deleted tombstones from tasks/total while counts.deleted keeps them", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    await h.service.createTask("ses_root", { subject: "live", description: "d" })
    await h.service.createTask("ses_root", { subject: "gone", description: "d" })
    await h.service.updateTask("ses_root", { task_id: "task-2", expected_revision: 1, action: "delete" })
    const board = await buildTeamBoard(h.service, "ses_root")
    expect(board.tasks.map((task) => task.id)).toEqual(["task-1"])
    expect(board.total).toBe(1)
    expect(board.counts).toEqual({ pending: 1, in_progress: 0, completed: 0, deleted: 1 })
    const snapshot = await h.service.boardSnapshot("ses_root", 100)
    expect(snapshot.tasks.map((task) => task.id)).toEqual(["task-1"])
    expect(snapshot.total).toBe(1)
  })

  test("R11: abort before the first queue commit writes nothing and delivers nothing", async () => {
    const h = await host({ sessions: TREE, index: INDEX, config: { defaultEnabled: true } })
    const pre = await errorOf(
      h.service.sendMessage(
        "ses_root",
        { to: "empiric-es_a", text: "never", request_id: "req-abort-pre" },
        AbortSignal.abort(),
      ),
    )
    expect(pre?.code).toBe("TEAM_ABORTED")
    expect([...h.storage.keys()].filter((key) => key.startsWith(TEAM_LEDGER_KEY_PREFIX))).toEqual([])
    expect(h.synthetic).toHaveLength(0)
    const controller = new AbortController()
    const h2 = await host({
      sessions: TREE,
      index: INDEX,
      config: { defaultEnabled: true },
      storageGetHook: (key, value) => {
        if (key.startsWith(TEAM_LEDGER_KEY_PREFIX)) controller.abort()
        return value
      },
    })
    const mid = await errorOf(
      h2.service.sendMessage(
        "ses_root",
        { to: "empiric-es_a", text: "never", request_id: "req-abort-mid" },
        controller.signal,
      ),
    )
    expect(mid?.code).toBe("TEAM_ABORTED")
    expect((await h2.service.ledger!.read("ses_root")).messages).toEqual([])
    expect(h2.synthetic).toHaveLength(0)
  })

  test("R13: finalization of an evicted snapshot answers delivered:false with evicted:true", async () => {
    let clock = 1_000
    const h = await host({
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      config: { defaultEnabled: true, maxMessagesKept: 2 },
      failSynthetic: true,
    })
    const failed = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-evict",
    })
    expect(failed).toMatchObject({ delivered: false, message: { id: "msg-1", state: "failed" } })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let deliveryStarted = false
    let deliveries = 0
    h.ctx.session.synthetic = async (input: unknown) => {
      const target = (input as { readonly sessionID?: unknown }).sessionID
      if (target === "ses_a") {
        deliveries += 1
        deliveryStarted = true
        await gate
      }
      return { id: "ok" }
    }
    const retrying = h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "report",
      request_id: "req-evict",
    })
    while (!deliveryStarted) await new Promise((resolve) => setTimeout(resolve, 1))
    for (let index = 0; index < 3; index += 1) {
      clock += 1
      await h.service.sendMessage("ses_root", { to: "invariant", text: `filler ${index}` })
      await h.service.waitAgent("ses_b", { timeout_ms: 0 })
    }
    expect((await h.service.ledger!.read("ses_root")).messages.some((message) => message.id === "msg-1")).toBe(false)
    release()
    const result = await retrying
    expect(result).toMatchObject({
      deduplicated: true,
      delivered: false,
      evicted: true,
      message: { id: "msg-1", state: "failed" },
    })
    expect(deliveries).toBe(1)
    expect((await h.service.ledger!.read("ses_root")).messages.some((message) => message.id === "msg-1")).toBe(false)
  })
})

describe("team service: audit round 2 fixes S2/S3/S5", () => {
  test("S2: evicted request_id retry returns a compact tombstone (empty text) and conflict still works", async () => {
    let clock = 1_000
    const storage = new Map<string, unknown>()
    const longText = "x".repeat(4096)
    const h = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      writerId: "writer-s2",
      config: { defaultEnabled: true, maxMessagesKept: 2, maxLogEvents: 4 },
    })
    const sent = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: longText,
      request_id: "req-s2",
    })
    expect(sent).toMatchObject({ deduplicated: false, delivered: true, message: { id: "msg-1", state: "accepted" } })
    await h.service.waitAgent("ses_a", { timeout_ms: 0 })
    for (let index = 0; index < 3; index += 1) {
      clock += 1
      await h.service.sendMessage("ses_root", { to: "empiric-es_a", text: `filler ${index}` })
      await h.service.waitAgent("ses_a", { timeout_ms: 0 })
    }
    const doc = storage.get(`${TEAM_LEDGER_KEY_PREFIX}ses_root`) as {
      checkpoint?: { state: { requests?: unknown[] } }
    }
    expect(doc.checkpoint).toBeDefined()
    expect(JSON.stringify(doc.checkpoint?.state.requests ?? [])).not.toContain("xxxxxxxx")
    expect(JSON.stringify(doc.checkpoint?.state.requests ?? []).length).toBeLessThan(5_000)
    const retry = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: longText,
      request_id: "req-s2",
    })
    expect(retry).toMatchObject({
      deduplicated: true,
      delivered: true,
      evicted: true,
      message: { id: "msg-1", state: "read", text: "" },
    })
    const sameLengthConflict = await errorOf(
      h.service.sendMessage("ses_root", {
        to: "empiric-es_a",
        text: "y".repeat(4096),
        request_id: "req-s2",
      }),
    )
    expect(sameLengthConflict?.code).toBe("TEAM_REQUEST_CONFLICT")
    clock += 30_001
    const restarted = await host({
      storage,
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      writerId: "writer-s2",
      config: { defaultEnabled: true, maxMessagesKept: 2, maxLogEvents: 4 },
    })
    const restartedRetry = await restarted.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: longText,
      request_id: "req-s2",
    })
    expect(restartedRetry).toMatchObject({
      deduplicated: true,
      delivered: true,
      evicted: true,
      message: { id: "msg-1", state: "read" },
    })
  })

  test("S3: an orphan queued message auto-fails after the TTL, frees the inbox slot, and sender retry still heals", async () => {
    let clock = 1_000
    const h = await host({
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      orphanQueuedTtlMs: 50,
      config: { defaultEnabled: true, maxPendingMessagesPerMember: 64 },
    })
    for (let index = 0; index < 63; index += 1) {
      clock += 1
      await h.service.sendMessage("ses_root", { to: "empiric-es_a", text: `m-${index}` })
    }
    const orphan = {
      id: "msg-64",
      revision: 1,
      fromId: "ses_root",
      fromName: "lead",
      toId: "ses_a",
      toName: "empiric-es_a",
      text: "orphan report",
      requestId: "req-orphan-s3",
      state: "queued",
      createdAt: clock,
      updatedAt: clock,
    } as const
    await h.service.ledger!.transact("ses_root", (tx) => {
      tx.append({ kind: "message", message: orphan })
    })
    const before = await h.service.ledger!.read("ses_root")
    expect(
      before.messages.filter((message) => message.state === "queued" || message.state === "accepted"),
    ).toHaveLength(64)
    clock += 50
    // 64 pending = cap: the new send succeeds because the stale orphan is auto-failed first.
    const fresh = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "after ttl",
      request_id: "req-fresh-s3",
    })
    expect(fresh).toMatchObject({ deduplicated: false, delivered: true, message: { state: "accepted" } })
    const state = await h.service.ledger!.read("ses_root")
    const orphanAfter = state.messages.find((message) => message.id === "msg-64")
    expect(orphanAfter).toMatchObject({ state: "failed" })
    expect(orphanAfter?.error).toContain("orphan queued")
    // Sender retry heals the auto-failed message.
    const healed = await h.service.sendMessage("ses_root", {
      to: "empiric-es_a",
      text: "orphan report",
      request_id: "req-orphan-s3",
    })
    expect(healed).toMatchObject({
      deduplicated: true,
      delivered: true,
      message: { id: "msg-64", state: "accepted" },
    })
    // wait_agent also heals a stale orphan without a new send.
    let clock2 = 1_000
    const h2 = await host({
      sessions: TREE,
      index: INDEX,
      now: () => clock2,
      orphanQueuedTtlMs: 50,
      config: { defaultEnabled: true },
    })
    await h2.service.ledger!.transact("ses_root", (tx) => {
      tx.append({
        kind: "message",
        message: {
          ...orphan,
          id: "msg-1",
          toId: "ses_b",
          toName: "invariant",
          createdAt: clock2,
          updatedAt: clock2,
        },
      })
    })
    clock2 += 50
    expect(await h2.service.waitAgent("ses_b", { timeout_ms: 0 })).toEqual({ timedOut: true, messages: [] })
    expect(
      (await h2.service.ledger!.read("ses_root")).messages.find((message) => message.id === "msg-1"),
    ).toMatchObject({ state: "failed" })
  })

  test("S5: lead cannot reassign a live member-claimed task to itself; after lease expiry and for own tasks it can", async () => {
    let clock = 5_000
    const h = await host({
      sessions: TREE,
      index: INDEX,
      now: () => clock,
      config: { defaultEnabled: true, leaseMs: 1_000 },
    })
    await h.service.createTask("ses_root", { subject: "member work", description: "d" })
    await h.service.updateTask("ses_a", { task_id: "task-1", expected_revision: 1, action: "claim" })
    const denied = await errorOf(
      h.service.updateTask("ses_root", {
        task_id: "task-1",
        expected_revision: 2,
        action: "reassign",
        owner: "lead",
      }),
    )
    expect(denied?.code).toBe("TEAM_FORBIDDEN")
    expect(denied?.details).toMatchObject({ taskId: "task-1", ownerId: "ses_a" })
    expect(await h.service.getTask("ses_root", "task-1")).toMatchObject({
      status: "in_progress",
      ownerId: "ses_a",
      revision: 2,
    })
    // Reassigning to another member stays allowed (review action).
    const toOther = await h.service.updateTask("ses_root", {
      task_id: "task-1",
      expected_revision: 2,
      action: "reassign",
      owner: "invariant",
    })
    expect(toOther).toMatchObject({ ownerId: "ses_b", revision: 3 })
    // After the owner's lease expires the lead may reassign to itself and complete its own task.
    clock = 6_001
    const toSelf = await h.service.updateTask("ses_root", {
      task_id: "task-1",
      expected_revision: 3,
      action: "reassign",
      owner: "lead",
    })
    expect(toSelf).toMatchObject({ status: "in_progress", ownerId: "ses_root", revision: 4 })
    const completed = await h.service.updateTask("ses_root", {
      task_id: "task-1",
      expected_revision: 4,
      action: "complete",
    })
    expect(completed).toMatchObject({ status: "completed", ownerId: "ses_root", revision: 5 })
    // Lead reassigning its own task to itself is allowed.
    await h.service.createTask("ses_root", { subject: "own work", description: "d" })
    await h.service.updateTask("ses_root", { task_id: "task-2", expected_revision: 1, action: "claim" })
    const own = await h.service.updateTask("ses_root", {
      task_id: "task-2",
      expected_revision: 2,
      action: "reassign",
      owner: "lead",
    })
    expect(own).toMatchObject({ status: "in_progress", ownerId: "ses_root", revision: 3 })
  })
})
