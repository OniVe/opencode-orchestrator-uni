/**
 * Pure Team state machine: task CAS, dependency DAG, leases, evidence gate,
 * advisory write scopes, tombstones, inbox idempotency and log replay.
 */
import { describe, expect, test } from "bun:test"
import {
  applyEvent,
  applyTaskAction,
  createTaskSnapshot,
  DEFAULT_TEAM_LIMITS,
  decodeLogDocument,
  deriveTeamTelemetry,
  emptyState,
  MAX_REQUEST_REGISTRY,
  normalizeWriteScopes,
  pendingMessageCount,
  planMessage,
  projectTaskView,
  rebuildState,
  type TeamLimits,
  taskEvent,
  taskReady,
  transitionMessage,
} from "../lib/team/board"
import { defaultEvidenceCheck } from "../lib/team/service"
import {
  type TeamCaller,
  TeamError,
  type TeamLogEvent,
  type TeamMessageSnapshot,
  type TeamState,
  type TeamTaskSnapshot,
  type TeamTaskView,
} from "../lib/team/types"

const lead: TeamCaller = { id: "ses_root", name: "lead", isLead: true }
const worker: TeamCaller = { id: "ses_a", name: "empiric", isLead: false }
const workerB: TeamCaller = { id: "ses_b", name: "invariant", isLead: false }
const limits: TeamLimits = { ...DEFAULT_TEAM_LIMITS }
const snapshotRef = `snapshot:${"a".repeat(64)}`

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn()
    return undefined
  } catch (error) {
    return error instanceof TeamError ? error.code : `non-team:${String(error)}`
  }
}

function withTask(state: TeamState, task: TeamTaskSnapshot): TeamState {
  return applyEvent(state, taskEvent(task))
}

function create(
  state: TeamState,
  overrides: Partial<{
    subject: string
    description: string
    blockedBy: string[]
    writeScopes: string[]
    evidenceRequired: boolean
  }> = {},
) {
  const task = createTaskSnapshot(
    state,
    {
      subject: overrides.subject ?? "Map the checkout flow",
      description: overrides.description ?? "Reproduce the bug and collect evidence.",
      blockedBy: overrides.blockedBy,
      writeScopes: overrides.writeScopes,
      evidenceRequired: overrides.evidenceRequired,
    },
    1_000,
    limits,
  )
  return { task, state: withTask(state, task) }
}

function update(
  state: TeamState,
  caller: TeamCaller,
  task: TeamTaskSnapshot,
  action: string,
  extra: Record<string, unknown> = {},
  now = 2_000,
) {
  return applyTaskAction(
    state,
    caller,
    { taskId: task.id, expectedRevision: task.revision, action, ...extra },
    now,
    limits,
    (evidence) => defaultEvidenceCheck(caller, evidence),
  )
}

describe("team board: task create", () => {
  test("creates task-1 at revision 1, pending, unowned, ready", () => {
    const { task, state } = create(emptyState("ses_root"))
    expect(task.id).toBe("task-1")
    expect(task.revision).toBe(1)
    expect(task.status).toBe("pending")
    expect(task.ownerId).toBeUndefined()
    expect(task.generation).toBe(0)
    expect(taskReady(state, task)).toBe(true)
    expect(state.nextTaskNumber).toBe(2)
    const view = projectTaskView(state, task, 5_000)
    expect(view.owner).toBeUndefined()
    expect(view.ready).toBe(true)
    expect(view.leaseExpired).toBe(false)
    expect(view.writeScopeWarnings).toEqual([])
  })

  test("validates subject/description and enforces maxTasks over non-deleted tasks", () => {
    const { state } = create(emptyState("ses_root"))
    expect(codeOf(() => createTaskSnapshot(state, { subject: "  ", description: "x" }, 1, limits))).toBe(
      "TEAM_INVALID_ARGUMENT",
    )
    expect(codeOf(() => createTaskSnapshot(state, { subject: "a".repeat(201), description: "x" }, 1, limits))).toBe(
      "TEAM_INVALID_ARGUMENT",
    )
    expect(codeOf(() => createTaskSnapshot(state, { subject: "ok", description: "d".repeat(16_385) }, 1, limits))).toBe(
      "TEAM_INVALID_ARGUMENT",
    )
    const small: TeamLimits = { ...limits, maxTasks: 1 }
    const base = emptyState("ses_root")
    const firstSmall = createTaskSnapshot(base, { subject: "first", description: "x" }, 1, small)
    expect(
      codeOf(() => createTaskSnapshot(withTask(base, firstSmall), { subject: "second", description: "x" }, 1, small)),
    ).toBe("TEAM_TASK_LIMIT")
  })

  test("deleted tombstones stop consuming the maxTasks budget", () => {
    const small: TeamLimits = { ...limits, maxTasks: 1 }
    const first = createTaskSnapshot(emptyState("ses_root"), { subject: "one", description: "x" }, 1, small)
    let state = withTask(emptyState("ses_root"), first)
    const deleted = applyTaskAction(state, lead, { taskId: "task-1", expectedRevision: 1, action: "delete" }, 2, small)
    state = withTask(state, deleted)
    expect(deleted.status).toBe("deleted")
    expect(codeOf(() => createTaskSnapshot(state, { subject: "two", description: "x" }, 3, small))).toBeUndefined()
    expect(createTaskSnapshot(state, { subject: "two", description: "x" }, 3, small).id).toBe("task-2")
  })

  test("evidence_required defaults to the policy flag and can be set per task", () => {
    const plain = createTaskSnapshot(emptyState("r"), { subject: "s", description: "d" }, 1, limits)
    expect(plain.evidenceRequired).toBe(false)
    const gated = createTaskSnapshot(emptyState("r"), { subject: "s", description: "d" }, 1, limits)
    expect(
      createTaskSnapshot(emptyState("r"), { subject: "s", description: "d", evidenceRequired: true }, 1, limits)
        .evidenceRequired,
    ).toBe(true)
    expect(
      createTaskSnapshot(emptyState("r"), { subject: "s", description: "d" }, 1, { ...limits, requireEvidence: true })
        .evidenceRequired,
    ).toBe(true)
    void gated
  })
})

describe("team board: compare-and-set", () => {
  test("a stale expected_revision answers TEAM_TASK_STALE_REVISION without touching the task", () => {
    const { task, state } = create(emptyState("ses_root"))
    const claimed = update(state, worker, task, "claim")
    expect(claimed.revision).toBe(2)
    const afterClaim = withTask(state, claimed)
    const error = (() => {
      try {
        applyTaskAction(
          afterClaim,
          worker,
          { taskId: "task-1", expectedRevision: 1, action: "complete", evidence: [snapshotRef] },
          3_000,
          limits,
        )
      } catch (caught) {
        return caught as TeamError
      }
      return undefined
    })()
    expect(error?.code).toBe("TEAM_TASK_STALE_REVISION")
    expect(error?.details).toMatchObject({ taskId: "task-1", currentRevision: 2, expectedRevision: 1 })
    expect(afterClaim.tasks[0]?.revision).toBe(2)
  })

  test("unknown and deleted tasks are TEAM_TASK_NOT_FOUND", () => {
    const { task, state } = create(emptyState("ses_root"))
    expect(codeOf(() => update(state, worker, task, "claim", { taskId: "task-9" }))).toBe("TEAM_TASK_NOT_FOUND")
    const deleted = update(state, lead, task, "delete")
    expect(codeOf(() => update(withTask(state, deleted), worker, deleted, "claim"))).toBe("TEAM_TASK_NOT_FOUND")
  })
})

describe("team board: dependencies and readiness", () => {
  test("a blocked task is not ready and claim answers TEAM_TASK_BLOCKED with the unfinished blockers", () => {
    const first = create(emptyState("ses_root"))
    const second = create(first.state, { blockedBy: ["task-1"] })
    expect(taskReady(second.state, second.task)).toBe(false)
    expect(projectTaskView(second.state, second.task, 2_000).ready).toBe(false)
    const error = (() => {
      try {
        update(second.state, worker, second.task, "claim")
      } catch (caught) {
        return caught as TeamError
      }
      return undefined
    })()
    expect(error?.code).toBe("TEAM_TASK_BLOCKED")
    expect(error?.details).toMatchObject({ taskId: "task-2", blockedBy: ["task-1"] })

    const claimed = update(first.state, worker, first.task, "claim")
    const completed = update(withTask(first.state, claimed), worker, claimed, "complete", { evidence: [snapshotRef] })
    const afterComplete = withTask(withTask(second.state, claimed), completed)
    expect(taskReady(afterComplete, second.task)).toBe(true)
    const claimedSecond = update(afterComplete, workerB, second.task, "claim")
    expect(claimedSecond.status).toBe("in_progress")
    expect(claimedSecond.ownerName).toBe("invariant")
  })

  test("self, duplicate-free, missing and cyclic dependencies are rejected", () => {
    const { state } = create(emptyState("ses_root"))
    expect(
      codeOf(() => createTaskSnapshot(state, { subject: "s", description: "d", blockedBy: ["task-9"] }, 1, limits)),
    ).toBe("TEAM_TASK_NOT_FOUND")
    const second = create(state, { blockedBy: ["task-1"] })
    // task-1 blocked by task-2 would close the cycle task-1 → task-2 → task-1.
    expect(
      codeOf(() => update(second.state, lead, second.state.tasks[0]!, "set_dependencies", { blockedBy: ["task-2"] })),
    ).toBe("TEAM_TASK_DEPENDENCY_CYCLE")
    expect(
      codeOf(() => update(second.state, lead, second.state.tasks[0]!, "set_dependencies", { blockedBy: ["task-1"] })),
    ).toBe("TEAM_TASK_DEPENDENCY_CYCLE")
  })
})

describe("team board: ownership, leases and reclaim", () => {
  test("claim grants a lease, renew extends it, a second claim before expiry is blocked, reclaim after expiry bumps generation", () => {
    const { task, state } = create(emptyState("ses_root"))
    const claimed = update(state, worker, task, "claim", {}, 2_000)
    expect(claimed.status).toBe("in_progress")
    expect(claimed.ownerId).toBe("ses_a")
    expect(claimed.ownerName).toBe("empiric")
    expect(claimed.leaseUntil).toBe(2_000 + limits.leaseMs)
    expect(claimed.generation).toBe(1)
    const claimedState = withTask(state, claimed)

    // Another member cannot steal a live lease.
    const blocked = (() => {
      try {
        update(claimedState, workerB, claimed, "claim", {}, 2_000 + 10_000)
      } catch (caught) {
        return caught as TeamError
      }
      return undefined
    })()
    expect(blocked?.code).toBe("TEAM_TASK_BLOCKED")
    expect(blocked?.details).toMatchObject({ status: "in_progress", ownerId: "ses_a" })

    // The owner renews before expiry.
    const renewed = update(claimedState, worker, claimed, "renew", {}, 2_000 + 60_000)
    // Lease extension keeps the CAS revision: a heartbeat must not invalidate
    // the owner's next compare-and-set action on the task.
    expect(renewed.revision).toBe(claimed.revision)
    expect(renewed.leaseUntil).toBe(2_000 + 60_000 + limits.leaseMs)
    expect(renewed.generation).toBe(1)
    const renewedState = withTask(claimedState, renewed)

    // Only the owner may renew.
    expect(codeOf(() => update(renewedState, workerB, renewed, "renew", {}, 2_000 + 61_000))).toBe("TEAM_FORBIDDEN")

    // After the lease elapses another member reclaims it on CAS; generation increments.
    const expiredAt = renewed.leaseUntil! + 1
    const before = projectTaskView(renewedState, renewed, expiredAt)
    expect(before.leaseExpired).toBe(true)
    const reclaimed = update(renewedState, workerB, renewed, "claim", {}, expiredAt)
    expect(reclaimed.ownerId).toBe("ses_b")
    expect(reclaimed.ownerName).toBe("invariant")
    expect(reclaimed.status).toBe("in_progress")
    expect(reclaimed.generation).toBe(2)
    expect(reclaimed.leaseUntil).toBe(expiredAt + limits.leaseMs)
    const reclaimedState = withTask(renewedState, reclaimed)
    // The previous owner lost authority.
    expect(codeOf(() => update(reclaimedState, worker, reclaimed, "renew"))).toBe("TEAM_FORBIDDEN")
    expect(codeOf(() => update(reclaimedState, worker, reclaimed, "complete", { evidence: [snapshotRef] }))).toBe(
      "TEAM_FORBIDDEN",
    )
  })

  test("release returns the task to pending and keeps the generation; only owner or lead may mutate", () => {
    const { task, state } = create(emptyState("ses_root"))
    const claimed = update(state, worker, task, "claim")
    const claimedState = withTask(state, claimed)
    expect(codeOf(() => update(claimedState, workerB, claimed, "release"))).toBe("TEAM_FORBIDDEN")
    expect(codeOf(() => update(claimedState, workerB, claimed, "complete", { evidence: [snapshotRef] }))).toBe(
      "TEAM_FORBIDDEN",
    )
    const released = update(claimedState, lead, claimed, "release")
    expect(released.status).toBe("pending")
    expect(released.ownerId).toBeUndefined()
    expect(released.leaseUntil).toBeUndefined()
    expect(released.generation).toBe(1)
    const releasedState = withTask(claimedState, released)
    expect(taskReady(releasedState, released)).toBe(true)
    expect(codeOf(() => update(releasedState, worker, released, "release"))).toBe("TEAM_TASK_INVALID_STATE")
  })
})

describe("team board: evidence gate and completion", () => {
  test("complete without evidence is TEAM_EVIDENCE_REQUIRED when gated; a snapshot or report reference passes", () => {
    const { task, state } = create(emptyState("ses_root"), { evidenceRequired: true })
    const claimed = update(state, worker, task, "claim")
    const claimedState = withTask(state, claimed)
    const error = (() => {
      try {
        update(claimedState, worker, claimed, "complete")
      } catch (caught) {
        return caught as TeamError
      }
      return undefined
    })()
    expect(error?.code).toBe("TEAM_EVIDENCE_REQUIRED")
    // A weak reference is refused by the audit evidence rule.
    expect(codeOf(() => update(claimedState, worker, claimed, "complete", { evidence: ["looks fine to me"] }))).toBe(
      "TEAM_EVIDENCE_REQUIRED",
    )
    const completed = update(claimedState, worker, claimed, "complete", {
      evidence: [snapshotRef, "report:empiric/v1"],
    })
    expect(completed.status).toBe("completed")
    expect(completed.evidence).toEqual([snapshotRef, "report:empiric/v1"])
    expect(completed.leaseUntil).toBeUndefined()
    expect(completed.ownerId).toBe("ses_a")
    const completedState = withTask(claimedState, completed)
    // Completed tasks are not claimable and cannot be edited without reopen.
    expect(codeOf(() => update(completedState, workerB, completed, "claim"))).toBe("TEAM_TASK_BLOCKED")
    expect(codeOf(() => update(completedState, worker, completed, "edit", { subject: "x" }))).toBe(
      "TEAM_TASK_INVALID_STATE",
    )
    const reopened = update(completedState, worker, completed, "reopen")
    expect(reopened.status).toBe("pending")
    expect(reopened.ownerId).toBeUndefined()
    expect(reopened.evidence).toEqual([])
  })

  test("requireEvidence policy gates every task; ungated tasks accept completion without evidence", () => {
    const policy: TeamLimits = { ...limits, requireEvidence: true }
    const task = createTaskSnapshot(emptyState("r"), { subject: "s", description: "d" }, 1, policy)
    const state = withTask(emptyState("r"), task)
    const claimed = applyTaskAction(
      state,
      worker,
      { taskId: "task-1", expectedRevision: 1, action: "claim" },
      2,
      policy,
    )
    const claimedState = withTask(state, claimed)
    expect(
      codeOf(() =>
        applyTaskAction(claimedState, worker, { taskId: "task-1", expectedRevision: 2, action: "complete" }, 3, policy),
      ),
    ).toBe("TEAM_EVIDENCE_REQUIRED")
    const free = create(emptyState("free"))
    const freeClaimed = update(free.state, worker, free.task, "claim")
    const done = update(withTask(free.state, freeClaimed), worker, freeClaimed, "complete")
    expect(done.status).toBe("completed")
    expect(done.evidence).toEqual([])
  })
})

describe("team board: edit, reassign, delete, write scopes", () => {
  test("edit and set_dependencies are owner-or-lead; reassign is lead-only and grants a new generation", () => {
    const { task, state } = create(emptyState("ses_root"))
    expect(
      codeOf(() => update(state, workerB, task, "reassign", { reassignTo: { id: "ses_b", name: "invariant" } })),
    ).toBe("TEAM_FORBIDDEN")
    expect(codeOf(() => update(state, workerB, task, "edit", { subject: "hijack" }))).toBe("TEAM_FORBIDDEN")
    const edited = update(state, lead, task, "edit", {
      subject: "Renamed",
      description: "New details",
      writeScopes: ["src/a.ts"],
    })
    expect(edited.subject).toBe("Renamed")
    expect(edited.writeScopes).toEqual(["src/a.ts"])
    const editedState = withTask(state, edited)
    const assigned = update(editedState, lead, edited, "reassign", { reassignTo: { id: "ses_b", name: "invariant" } })
    expect(assigned.status).toBe("in_progress")
    expect(assigned.ownerId).toBe("ses_b")
    expect(assigned.ownerName).toBe("invariant")
    expect(assigned.generation).toBe(1)
    expect(assigned.leaseUntil).toBe(2_000 + limits.leaseMs)
    const assignedState = withTask(editedState, assigned)
    const unassigned = update(assignedState, lead, assigned, "reassign", { reassignTo: null })
    expect(unassigned.status).toBe("pending")
    expect(unassigned.ownerId).toBeUndefined()
    expect(unassigned.leaseUntil).toBeUndefined()
  })

  test("write scopes are normalized, validated, and overlap warnings are advisory only", () => {
    expect(normalizeWriteScopes(["./src\\a.ts/", "src//a.ts", "docs/planning/"])).toEqual(["src/a.ts", "docs/planning"])
    expect(normalizeWriteScopes(undefined)).toEqual([])
    for (const bad of [["/abs"], ["C:/x"], ["../x"], ["src/../x"], ["src/*.ts"], [""], "src"]) {
      expect(
        codeOf(() => normalizeWriteScopes(bad)),
        JSON.stringify(bad),
      ).toBe("TEAM_INVALID_ARGUMENT")
    }
    const first = create(emptyState("ses_root"), { writeScopes: ["src"] })
    const second = create(first.state, { writeScopes: ["src/index.ts", "docs"] })
    const claimedFirst = update(first.state, worker, first.task, "claim")
    const claimedSecond = update(second.state, workerB, second.task, "claim")
    const state = withTask(withTask(second.state, claimedFirst), claimedSecond)
    const warnings = projectTaskView(state, claimedSecond, 3_000).writeScopeWarnings
    expect(warnings.length).toBe(1)
    expect(warnings[0]).toContain('scope "src/index.ts" overlaps in_progress task task-1')
    // Advisory: the claim itself succeeded.
    expect(claimedSecond.status).toBe("in_progress")
    // Completed tasks carry no overlap warnings.
    const completed = update(state, workerB, claimedSecond, "complete", { evidence: [snapshotRef] })
    expect(projectTaskView(withTask(state, completed), completed, 3_000).writeScopeWarnings).toEqual([])
  })
})

describe("team board: inbox", () => {
  const target = { id: "ses_a", name: "empiric" }

  test("planMessage deduplicates by request_id, rejects conflicting text and enforces the pending cap", () => {
    const state = emptyState("ses_root")
    const planned = planMessage(state, { from: lead, to: target, text: "hello", requestId: "req-1" }, 10, limits)
    expect(planned.snapshot?.id).toBe("msg-1")
    expect(planned.snapshot?.state).toBe("queued")
    const after = applyEvent(state, { kind: "message", message: planned.snapshot! })
    const repeat = planMessage(after, { from: lead, to: target, text: "hello", requestId: "req-1" }, 11, limits)
    expect(repeat.existing?.id).toBe("msg-1")
    expect(repeat.snapshot).toBeUndefined()
    expect(
      codeOf(() => planMessage(after, { from: lead, to: target, text: "different", requestId: "req-1" }, 12, limits)),
    ).toBe("TEAM_REQUEST_CONFLICT")
    expect(
      codeOf(() => planMessage(after, { from: lead, to: target, text: "x", requestId: "bad id!" }, 12, limits)),
    ).toBe("TEAM_INVALID_ARGUMENT")
    const tiny: TeamLimits = { ...limits, maxPendingMessagesPerMember: 1 }
    let limitError: TeamError | undefined
    try {
      planMessage(after, { from: leader(), to: target, text: "second", requestId: undefined }, 12, tiny)
    } catch (error) {
      limitError = error instanceof TeamError ? error : undefined
    }
    expect(limitError?.code).toBe("TEAM_MESSAGE_LIMIT")
    expect(limitError?.message).toContain("already holds 1 queued messages (limit 1)")
    expect(limitError?.message).not.toContain("unread")
    expect(
      codeOf(() =>
        planMessage(state, { from: lead, to: target, text: "hello", requestId: undefined }, 12, {
          ...limits,
          maxMessageBytes: 3,
        }),
      ),
    ).toBe("TEAM_INVALID_ARGUMENT")
  })

  test("transitions bump the revision; pendingMessageCount counts only in-flight queued; read is legacy terminal", () => {
    const state = emptyState("ses_root")
    const planned = planMessage(state, { from: lead, to: target, text: "hello", requestId: undefined }, 10, limits)
    const current = planned.snapshot!
    let next = applyEvent(state, { kind: "message", message: current })
    expect(pendingMessageCount(next, "ses_a")).toBe(1)
    expect(pendingMessageCount(next, "ses_b")).toBe(0)
    const accepted = transitionMessage(current, "accepted", 20)
    expect(accepted.revision).toBe(2)
    next = applyEvent(next, { kind: "message", message: accepted })
    // accepted is delivered/final and no longer occupies a pending slot
    expect(pendingMessageCount(next, "ses_a")).toBe(0)
    expect(next.messages[0]?.state).toBe("accepted")
    const failed = transitionMessage(accepted, "failed", 30, "boom")
    next = applyEvent(next, { kind: "message", message: failed })
    expect(pendingMessageCount(next, "ses_a")).toBe(0)
    const read = transitionMessage(failed, "read", 40)
    expect(read.state).toBe("read")
    // legacy read is terminal: a later transition returns the same snapshot
    expect(transitionMessage(read, "accepted", 50)).toBe(read)
  })
})

describe("team board: log replay", () => {
  test("incremental applyEvent matches rebuildState from the same event log", () => {
    const base = emptyState("ses_root")
    const first = createTaskSnapshot(base, { subject: "one", description: "a", writeScopes: ["src"] }, 1, limits)
    const claimed = applyTaskAction(
      withTask(base, first),
      worker,
      { taskId: "task-1", expectedRevision: 1, action: "claim" },
      2,
      limits,
    )
    const message = planMessage(
      base,
      { from: worker, to: { id: "ses_root", name: "lead" }, text: "done", requestId: "r1" },
      3,
      limits,
    ).snapshot!
    const events: TeamLogEvent[] = [
      { seq: 1, at: 1, event: { kind: "mode", enabled: true } },
      { seq: 2, at: 1, event: taskEvent(first) },
      { seq: 3, at: 2, event: taskEvent(claimed) },
      { seq: 4, at: 3, event: { kind: "message", message } },
    ]
    let incremental = base
    for (const entry of events) incremental = applyEvent(incremental, entry.event)
    const replayed = rebuildState("ses_root", undefined, events)
    expect(replayed).toEqual(incremental)
    expect(replayed.enabled).toBe(true)
    expect(replayed.tasks[0]?.status).toBe("in_progress")
    expect(replayed.messages[0]?.text).toBe("done")
  })

  test("metric events increment durable counters, survive replay and default to zero for older checkpoints", () => {
    const base = emptyState("r")
    expect(base.counters).toEqual({ claimCollisions: 0, staleLeaseReclaims: 0 })
    const events: TeamLogEvent[] = [
      { seq: 1, at: 1, event: { kind: "metric", name: "claim_collision" } },
      { seq: 2, at: 2, event: { kind: "metric", name: "claim_collision" } },
      { seq: 3, at: 3, event: { kind: "metric", name: "stale_lease_reclaim" } },
    ]
    const replayed = rebuildState("r", undefined, events)
    expect(replayed.counters).toEqual({ claimCollisions: 2, staleLeaseReclaims: 1 })
    expect(deriveTeamTelemetry(replayed)).toMatchObject({
      claimCollisions: 2,
      staleLeaseReclaims: 1,
      wakes: 0,
      duplicateWakeRate: null,
    })
    // A checkpoint written before counters existed stays decodable (zeros).
    const legacy = { ...base, counters: undefined }
    const decoded = rebuildState("r", { seq: 0, state: legacy as unknown as TeamState }, [])
    expect(decoded.counters).toEqual({ claimCollisions: 0, staleLeaseReclaims: 0 })
  })

  test("legacy read state decodes and replays terminal (new deliveries never create read)", () => {
    const queued = {
      id: "msg-1",
      revision: 1,
      fromId: "ses_root",
      fromName: "lead",
      toId: "ses_a",
      toName: "empiric",
      text: "legacy",
      state: "queued" as const,
      createdAt: 1,
      updatedAt: 1,
    }
    const read = transitionMessage(queued, "read", 2)
    const doc = {
      v: 1,
      rootId: "ses_root",
      seq: 1,
      writerId: null,
      writerSeenAt: 0,
      epoch: 0,
      events: [{ seq: 1, at: 2, event: { kind: "message" as const, message: read } }],
    }
    const decoded = decodeLogDocument(doc, "ses_root")
    expect(decoded?.events[0]?.event).toMatchObject({ kind: "message", message: { id: "msg-1", state: "read" } })
    const replayed = rebuildState("ses_root", undefined, decoded?.events ?? [], 500)
    expect(replayed.messages[0]).toMatchObject({ id: "msg-1", state: "read" })
    expect(transitionMessage(replayed.messages[0]!, "accepted", 9)).toBe(replayed.messages[0])
  })
})

describe("team board: coordination telemetry", () => {
  test("deriveTeamTelemetry counts wakes and duplicate deliveries that slipped past request_id while unread", () => {
    const target = { id: "ses_a", name: "empiric" }
    let state = emptyState("ses_root")
    const send = (text: string, at: number, requestId?: string, from: TeamCaller = lead, to = target) => {
      const planned = planMessage(state, { from, to, text, requestId }, at, limits).snapshot as TeamMessageSnapshot
      state = applyEvent(state, { kind: "message", message: planned })
      const accepted = transitionMessage(planned, "accepted", at + 1)
      state = applyEvent(state, { kind: "message", message: accepted })
      return accepted
    }
    const read = (current: TeamMessageSnapshot, at: number) => {
      const next = transitionMessage(current, "read", at)
      state = applyEvent(state, { kind: "message", message: next })
      return next
    }
    // m1 "ping" delivered, then read before anything else.
    const first = send("ping", 10)
    read(first, 15)
    // R9: m2 "ping" delivered after m1 was read is still observable as a repeat.
    const second = send("ping", 20)
    // m3 "ping" delivered while m2 is still unread: duplicate wake.
    send("ping", 25)
    // A different text, a different sender and a different recipient are not duplicates.
    const other = send("pong", 26)
    send("ping", 27, undefined, worker)
    send("ping", 28, undefined, lead, { id: "ses_b", name: "invariant" })
    expect(deriveTeamTelemetry(state)).toEqual({
      claimCollisions: 0,
      staleLeaseReclaims: 0,
      wakes: 6,
      duplicateWakes: 2,
      duplicateWakeRate: 2 / 6,
    })
    // Reading the pending copies late does not erase the fact.
    read(second, 40)
    state = applyEvent(state, { kind: "message", message: transitionMessage(other, "read", 41) })
    expect(deriveTeamTelemetry(state)).toMatchObject({ wakes: 6, duplicateWakes: 2 })

    // A retried send with request_id never creates a second message (dedup), so it is not a duplicate wake.
    const before = state.messages.length
    const withRequest = send("final", 50, "req-final")
    read(withRequest, 55)
    const duplicateRetry = planMessage(
      state,
      { from: lead, to: target, text: "final", requestId: "req-final" },
      56,
      limits,
    )
    expect(duplicateRetry.existing?.id).toBe(withRequest.id)
    expect(state.messages.length).toBe(before + 1)
    expect(deriveTeamTelemetry(state)).toMatchObject({ wakes: 7, duplicateWakes: 2 })

    // Failed deliveries and queued (not yet delivered) messages are not wakes.
    const queued = planMessage(state, { from: lead, to: target, text: "queued", requestId: undefined }, 60, limits)
      .snapshot as TeamMessageSnapshot
    state = applyEvent(state, { kind: "message", message: queued })
    const failed = planMessage(state, { from: lead, to: target, text: "fails", requestId: undefined }, 61, limits)
      .snapshot as TeamMessageSnapshot
    state = applyEvent(state, { kind: "message", message: failed })
    state = applyEvent(state, { kind: "message", message: transitionMessage(failed, "failed", 62, "boom") })
    expect(deriveTeamTelemetry(state)).toMatchObject({ wakes: 7, duplicateWakes: 2 })
  })
})

describe("team board: audit fixes R1/R4/R9/R12", () => {
  const target = { id: "ses_a", name: "empiric" }

  test("R1/R14: request_id registry survives message eviction; key is (sender, recipient, id); conflict on other text", () => {
    let state = emptyState("ses_root")
    const first = planMessage(state, { from: lead, to: target, text: "report", requestId: "req-keep" }, 10, limits)
      .snapshot as TeamMessageSnapshot
    state = applyEvent(state, { kind: "message", message: first }, 2)
    state = applyEvent(state, { kind: "message", message: transitionMessage(first, "accepted", 11) }, 2)
    const accepted = state.messages.find((message) => message.id === first.id) as TeamMessageSnapshot
    state = applyEvent(state, { kind: "message", message: transitionMessage(accepted, "read", 12) }, 2)
    expect(state.messages.some((message) => message.id === "msg-1")).toBe(true)
    // Push terminal messages beyond maxMessagesKept=2 until msg-1 is evicted from messages.
    for (let index = 0; index < 3; index += 1) {
      const filler = planMessage(
        state,
        { from: lead, to: target, text: `filler ${index}`, requestId: undefined },
        20 + index,
        limits,
      ).snapshot as TeamMessageSnapshot
      state = applyEvent(state, { kind: "message", message: filler }, 2)
      state = applyEvent(state, { kind: "message", message: transitionMessage(filler, "accepted", 30 + index) }, 2)
      const delivered = state.messages.find((message) => message.id === filler.id) as TeamMessageSnapshot
      state = applyEvent(state, { kind: "message", message: transitionMessage(delivered, "read", 40 + index) }, 2)
    }
    expect(state.messages.some((message) => message.id === "msg-1")).toBe(false)
    const repeat = planMessage(state, { from: lead, to: target, text: "report", requestId: "req-keep" }, 50, limits)
    expect(repeat.existing).toMatchObject({ id: "msg-1", state: "read", requestId: "req-keep" })
    expect(repeat.retained).toBe(false)
    expect(repeat.snapshot).toBeUndefined()
    expect(
      codeOf(() => planMessage(state, { from: lead, to: target, text: "changed", requestId: "req-keep" }, 51, limits)),
    ).toBe("TEAM_REQUEST_CONFLICT")
    // R14: another recipient or sender is a different scope for the same request_id.
    const otherRecipient = planMessage(
      state,
      { from: lead, to: { id: "ses_b", name: "invariant" }, text: "report", requestId: "req-keep" },
      52,
      limits,
    )
    expect(otherRecipient.snapshot?.requestId).toBe("req-keep")
    const otherSender = planMessage(
      state,
      { from: worker, to: target, text: "report", requestId: "req-keep" },
      53,
      limits,
    )
    expect(otherSender.snapshot?.requestId).toBe("req-keep")
  })

  test("R1: request registry is FIFO-bounded at MAX_REQUEST_REGISTRY (2048) independently of message retention", () => {
    let state = emptyState("ses_root")
    const wide: TeamLimits = { ...limits, maxPendingMessagesPerMember: MAX_REQUEST_REGISTRY + 10 }
    for (let index = 0; index <= MAX_REQUEST_REGISTRY; index += 1) {
      const message = planMessage(
        state,
        { from: lead, to: target, text: `m-${index}`, requestId: `req-${index}` },
        100 + index,
        wide,
      ).snapshot as TeamMessageSnapshot
      state = applyEvent(state, { kind: "message", message }, MAX_REQUEST_REGISTRY + 10)
    }
    expect(state.requests).toHaveLength(MAX_REQUEST_REGISTRY)
    expect(state.requests.find((entry) => entry.requestId === "req-0")).toBeUndefined()
    expect(state.requests[0]).toMatchObject({ requestId: "req-1", messageId: "msg-2" })
    expect(state.requests.at(-1)?.requestId).toBe(`req-${MAX_REQUEST_REGISTRY}`)
    // S2: compact tombstones stay far below 1 MB for 2048 records.
    expect(JSON.stringify(state.requests).length).toBeLessThan(1_000_000)
    // Beyond the registry cap the evicted key behaves like a new one; inside it dedups.
    const inside = planMessage(state, { from: lead, to: target, text: "m-1", requestId: "req-1" }, 5000, wide)
    expect(inside.existing?.id).toBe("msg-2")
  })

  test("R4: retention evicts the oldest terminal (accepted/read/failed) first; live queued is never dropped", () => {
    let state = emptyState("ses_root")
    for (let index = 0; index < 2; index += 1) {
      const message = planMessage(
        state,
        { from: lead, to: target, text: `m${index}`, requestId: undefined },
        10 + index,
        limits,
      ).snapshot as TeamMessageSnapshot
      state = applyEvent(state, { kind: "message", message }, 2)
      state = applyEvent(state, { kind: "message", message: transitionMessage(message, "accepted", 20) }, 2)
    }
    expect(state.messages.map((message) => message.id)).toEqual(["msg-1", "msg-2"])
    // A new queued message pushes over maxMessagesKept=2: the oldest terminal
    // accepted snapshot is evicted, the live queued one stays.
    const queued = planMessage(state, { from: lead, to: target, text: "queued", requestId: undefined }, 30, limits)
      .snapshot as TeamMessageSnapshot
    state = applyEvent(state, { kind: "message", message: queued }, 2)
    expect(state.messages.map((message) => [message.id, message.state])).toEqual([
      ["msg-2", "accepted"],
      ["msg-3", "queued"],
    ])
    // Live queued snapshots are never dropped silently even when they exceed the cap.
    let queuedOnly = emptyState("ses_root")
    for (let index = 0; index < 2; index += 1) {
      const message = planMessage(
        queuedOnly,
        { from: lead, to: target, text: `q${index}`, requestId: undefined },
        40 + index,
        limits,
      ).snapshot as TeamMessageSnapshot
      queuedOnly = applyEvent(queuedOnly, { kind: "message", message }, 1)
    }
    expect(queuedOnly.messages.map((message) => message.id)).toEqual(["msg-1", "msg-2"])
    expect(pendingMessageCount(queuedOnly, "ses_a")).toBe(2)
  })

  test("R12: oversized raw text is rejected before trim/UTF-8 encode while the exact byte boundary still passes", () => {
    const state = emptyState("ses_root")
    const oversizedWhitespace = `${" ".repeat(limits.maxMessageBytes)}x`
    expect(
      codeOf(() =>
        planMessage(state, { from: lead, to: target, text: oversizedWhitespace, requestId: undefined }, 10, limits),
      ),
    ).toBe("TEAM_INVALID_ARGUMENT")
    expect(
      codeOf(() =>
        planMessage(
          state,
          { from: lead, to: target, text: "x".repeat(limits.maxMessageBytes + 1), requestId: undefined },
          10,
          limits,
        ),
      ),
    ).toBe("TEAM_INVALID_ARGUMENT")
    expect(
      planMessage(
        state,
        { from: lead, to: target, text: "x".repeat(limits.maxMessageBytes), requestId: undefined },
        10,
        limits,
      ).snapshot?.id,
    ).toBe("msg-1")
    expect(
      codeOf(() =>
        planMessage(state, { from: lead, to: target, text: "я".repeat(32769), requestId: undefined }, 10, limits),
      ),
    ).toBe("TEAM_INVALID_ARGUMENT")
    expect(
      planMessage(state, { from: lead, to: target, text: "я".repeat(32768), requestId: undefined }, 10, limits).snapshot
        ?.id,
    ).toBe("msg-1")
  })

  test("S2: registry records are compact tombstones without text; equal-length conflict; legacy snapshots migrate", () => {
    const longText = "a".repeat(65_536)
    const state = emptyState("ses_root")
    const planned = planMessage(state, { from: lead, to: target, text: longText, requestId: "req-long" }, 10, limits)
      .snapshot as TeamMessageSnapshot
    const after = applyEvent(state, { kind: "message", message: planned }, 10)
    const record = after.requests[0]
    expect(record).toMatchObject({
      requestId: "req-long",
      fromId: "ses_root",
      toId: "ses_a",
      messageId: "msg-1",
      state: "queued",
    })
    expect(record?.textHash).toMatch(/^[0-9a-f]{64}$/)
    const registryJson = JSON.stringify(after.requests)
    expect(registryJson).not.toContain("a".repeat(100))
    expect(registryJson.length).toBeLessThan(1000)
    // Equal-length different text still conflicts (hash compare).
    expect(
      codeOf(() =>
        planMessage(after, { from: lead, to: target, text: "b".repeat(65_536), requestId: "req-long" }, 11, limits),
      ),
    ).toBe("TEAM_REQUEST_CONFLICT")
    expect(
      planMessage(after, { from: lead, to: target, text: longText, requestId: "req-long" }, 12, limits).existing?.id,
    ).toBe("msg-1")
    // Legacy v1 checkpoint that stored full snapshots in `requests` still decodes.
    const legacyDoc = {
      v: 1,
      rootId: "ses_root",
      seq: 2,
      writerId: null,
      writerSeenAt: 0,
      epoch: 0,
      checkpoint: { seq: 2, state: { ...after, requests: [planned] } },
      events: [],
    }
    const decoded = decodeLogDocument(legacyDoc, "ses_root")
    expect(decoded?.checkpoint?.state.requests[0]).toMatchObject({
      requestId: "req-long",
      messageId: "msg-1",
      textHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    })
    expect(JSON.stringify(decoded?.checkpoint?.state.requests)).not.toContain("a".repeat(100))
  })

  test("S4: linear rebuildState matches sequential applyEvent over a long log with registry and eviction", () => {
    const events: TeamLogEvent[] = []
    let seq = 0
    const add = (event: TeamLogEvent["event"]) => events.push({ seq: ++seq, at: seq, event })
    add({ kind: "mode", enabled: true })
    for (let index = 0; index < 600; index += 1) {
      const message: TeamMessageSnapshot = {
        id: `msg-${index + 1}`,
        revision: 1,
        fromId: lead.id,
        fromName: lead.name,
        toId: target.id,
        toName: target.name,
        text: `text-${index}`,
        requestId: `req-${index}`,
        state: "queued",
        createdAt: index + 1,
        updatedAt: index + 1,
      }
      add({ kind: "message", message })
      add({ kind: "message", message: transitionMessage(message, "read", index + 2) })
    }
    const replayed = rebuildState("ses_root", undefined, events, 500)
    let sequential = emptyState("ses_root")
    for (const entry of events) sequential = applyEvent(sequential, entry.event, 500)
    expect(replayed).toEqual(sequential)
    expect(replayed.requests).toHaveLength(600)
    expect(replayed.messages.length).toBeLessThanOrEqual(500)
    expect(replayed.messages.at(-1)?.id).toBe("msg-600")
  })
})

function leader(): TeamCaller {
  return lead
}
