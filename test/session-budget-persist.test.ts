/**
 * session-budget-persist: the extracted persisted document keeps its v1/v2
 * parsing, max/OR merge and round-trip contract.
 *
 * The state factory is deliberately complete: the module mutates every counter
 * field it persists, and a partial stub would let a renamed field pass silently.
 */
import { describe, expect, test } from "bun:test"
import {
  mergePersistedDocuments,
  mergePersistedIntoState,
  parsePersistedState,
  persistedEqual,
  persistedFromState,
} from "../lib/session-budget-persist"
import { emptyMutableUsage, isPartialUsage, type MutableCounters, usageView } from "../lib/session-budget-state"

function mutableState(sessionID = "s"): MutableCounters {
  return {
    sessionID,
    requests: 0,
    promptTokensLast: 0,
    promptTokensMax: 0,
    samples: [],
    band: 0,
    budgetEpoch: 0,
    budgetStop: false,
    hardStopWarned: false,
    pendingHardStop: false,
    compactions: 0,
    compactionAttempts: 0,
    compactionFailures: 0,
    firstSeenAt: 0,
    lastCompactionAt: 0,
    handoffCompactions: 0,
    handoffCompactionPending: undefined,
    pendingHandoffNote: undefined,
    pendingConfirmed: 0,
    tentative: false,
    reminders: 0,
    toolCalls: 0,
    auditBudgetWarned: false,
    pendingAuditBudget: false,
    outputsCapped: 0,
    outputCharsSaved: 0,
    toolOutputChars: 0,
    toolOutputCharsByTool: {},
    toolInputCharsByTool: {},
    toolOutputAdvisories: 0,
    toolOutputAdvisoryByTool: {},
    stubReads: 0,
    stubReadByTool: {},
    cappedOutputPaths: new Map(),
    sessionOutputStop: false,
    sessionOutputBlocked: 0,
    sessionOutputNoteWarned: false,
    pendingSessionOutputNote: false,
    pendingAdvisoryTools: new Set(),
    stubReadNoteWarned: false,
    pendingStubReadNote: false,
    blockedTools: 0,
    hardStopUnknown: 0,
    compactionRequests: 0,
    autoCompactionRequested: false,
    estimatePartial: false,
    persisted: false,
    partial: false,
    outputPartial: false,
    persistQueued: false,
    instances: new Set([sessionID]),
    costPolicyWarnedAgents: new Set(),
    costPolicyWarnings: 0,
    errors: 0,
    toolCallsByTool: {},
    toolOutputsCappedByTool: {},
    usage: emptyMutableUsage(),
    costNoteWarned: false,
    pendingCostNote: false,
    seenCompactionEvents: new Set(),
    lastUsed: 0,
    evicted: false,
  }
}

describe("session-budget-persist", () => {
  test("parse v2 reads every persisted counter and normalizes hostile values", () => {
    const doc = parsePersistedState({
      v: 2,
      instances: ["a", "a", "b", ""],
      budgetStop: true,
      hardStopWarned: 1,
      pendingHardStop: true,
      compactions: 2,
      compactionAttempts: -1,
      compactionRequests: 1,
      autoCompactionRequested: true,
      blockedTools: 3,
      hardStopUnknown: 4,
      output: {
        sessionOutputStop: true,
        sessionOutputNoteWarned: true,
        pendingSessionOutputNote: true,
        toolOutputChars: 10,
        sessionOutputBlocked: 2,
        toolOutputAdvisories: 1,
        stubReads: 5,
      },
      outputPersisted: true,
      usage: {
        costUsd: 1.5,
        input: 100,
        output: 20,
        reasoning: 5,
        cacheRead: 7,
        cacheWrite: 3,
        coldMissCount: 1,
        coldMissInputTokens: 90,
        coldMissCostUsd: 0.5,
        hasNumbers: true,
        hasCost: true,
        hasTokens: true,
        sawIncomplete: false,
        source: "session",
        messages: [
          ["m1", { costUsd: 0.1, input: 10, output: 1, reasoning: 0, cacheRead: 2, cacheWrite: 1, cold: true }],
          ["", { input: 1 }],
        ],
      },
    })
    expect(doc).toBeDefined()
    expect(doc?.v).toBe(2)
    expect(doc?.instances).toEqual(["a", "b"])
    expect(doc?.budgetEpoch).toBe(0)
    expect(doc?.budgetStop).toBe(true)
    expect(doc?.hardStopWarned).toBe(false)
    expect(doc?.compactions).toBe(2)
    expect(doc?.compactionAttempts).toBe(0)
    expect(doc?.output).toEqual({
      sessionOutputStop: true,
      sessionOutputNoteWarned: true,
      pendingSessionOutputNote: true,
      toolOutputChars: 10,
      sessionOutputBlocked: 2,
      toolOutputAdvisories: 1,
      stubReads: 5,
    })
    expect(doc?.outputPersisted).toBe(true)
    expect(doc?.usage.source).toBe("session")
    expect(doc?.usage.messages).toEqual([
      ["m1", { costUsd: 0.1, input: 10, output: 1, reasoning: 0, cacheRead: 2, cacheWrite: 1, cold: true }],
    ])
  })

  test("parse v1 merges but marks the output subset unproven; unknown versions are ignored", () => {
    const legacy = parsePersistedState({ v: 1, budgetStop: true, output: { toolOutputChars: 5 } })
    expect(legacy).toBeDefined()
    expect(legacy?.outputPersisted).toBe(false)
    expect(legacy?.output.toolOutputChars).toBe(5)
    expect(legacy?.output.sessionOutputNoteWarned).toBe(false)
    expect(legacy?.output.pendingSessionOutputNote).toBe(false)
    expect(parsePersistedState({ v: 3 })).toBeUndefined()
    expect(parsePersistedState(undefined)).toBeUndefined()
  })

  test("session-output note flags: old v2 docs parse false, serialize round-trips, and merges OR", () => {
    const oldV2 = parsePersistedState({
      v: 2,
      output: { toolOutputChars: 5, sessionOutputStop: false },
      outputPersisted: true,
    })
    expect(oldV2).toBeDefined()
    expect(oldV2?.output.sessionOutputNoteWarned).toBe(false)
    expect(oldV2?.output.pendingSessionOutputNote).toBe(false)

    const live = mutableState()
    live.sessionOutputNoteWarned = true
    const doc = parsePersistedState({
      v: 2,
      output: { sessionOutputNoteWarned: false, pendingSessionOutputNote: true },
      outputPersisted: true,
    })
    expect(doc).toBeDefined()
    mergePersistedIntoState(live, doc!, 64)
    expect(live.sessionOutputNoteWarned).toBe(true)
    expect(live.pendingSessionOutputNote).toBe(true)

    const other = mutableState()
    other.pendingSessionOutputNote = true
    const warned = parsePersistedState({
      v: 2,
      output: { sessionOutputNoteWarned: true, pendingSessionOutputNote: false },
      outputPersisted: true,
    })
    expect(warned).toBeDefined()
    mergePersistedIntoState(other, warned!, 64)
    expect(other.sessionOutputNoteWarned).toBe(true)
    expect(other.pendingSessionOutputNote).toBe(true)

    const left = parsePersistedState({
      v: 2,
      output: { sessionOutputNoteWarned: true, pendingSessionOutputNote: false },
      outputPersisted: true,
    })
    const right = parsePersistedState({
      v: 2,
      output: { sessionOutputNoteWarned: false, pendingSessionOutputNote: true },
      outputPersisted: true,
    })
    expect(left).toBeDefined()
    expect(right).toBeDefined()
    const merged = mergePersistedDocuments(left!, right!)
    expect(merged.output.sessionOutputNoteWarned).toBe(true)
    expect(merged.output.pendingSessionOutputNote).toBe(true)
  })

  test("mergePersistedIntoState is max/OR and a legacy document marks the view partial", () => {
    const state = mutableState()
    state.compactions = 5
    state.usage.input = 40
    const doc = parsePersistedState({
      v: 1,
      budgetStop: true,
      hardStopWarned: true,
      compactions: 2,
      output: { toolOutputChars: 7, sessionOutputStop: true },
      usage: { input: 50, source: "steps", messages: [] },
    })
    expect(doc).toBeDefined()
    mergePersistedIntoState(state, doc!, 64)
    expect(state.budgetStop).toBe(true)
    expect(state.hardStopWarned).toBe(true)
    expect(state.compactions).toBe(5)
    expect(state.toolOutputChars).toBe(7)
    expect(state.sessionOutputStop).toBe(true)
    expect(state.usage.input).toBe(50)
    expect(state.usage.source).toBe("steps")
    expect(state.outputPartial).toBe(true)
    expect(state.partial).toBe(true)
    expect(state.persisted).toBe(true)
  })

  test("mergePersistedIntoState keeps an existing message snapshot and bounds the window", () => {
    const state = mutableState()
    state.usage.messages.set("old", {
      costUsd: 1,
      input: 1,
      output: 1,
      reasoning: 1,
      cacheRead: 1,
      cacheWrite: 1,
      cold: true,
    })
    state.usage.messages.set("keep", {
      costUsd: 9,
      input: 9,
      output: 9,
      reasoning: 9,
      cacheRead: undefined,
      cacheWrite: 9,
      cold: false,
    })
    const doc = parsePersistedState({
      v: 2,
      outputPersisted: true,
      usage: {
        source: "session",
        messages: [
          ["keep", { costUsd: 1, input: 1, output: 1, reasoning: 1, cacheWrite: 1, cold: true }],
          ["new", { costUsd: 2, input: 2, output: 2, reasoning: 2, cacheWrite: 2, cold: true }],
        ],
      },
    })
    expect(doc).toBeDefined()
    mergePersistedIntoState(state, doc!, 2)
    expect([...state.usage.messages.keys()]).toEqual(["keep", "new"])
    expect(state.usage.messages.get("keep")?.costUsd).toBe(9)
    expect(state.usage.retiredMessages.has("old")).toBe(true)
    expect(state.usage.evictedMessages).toBe(1)
  })

  test("persistedFromState round-trips through JSON and parse", () => {
    const state = mutableState()
    state.budgetStop = true
    state.budgetEpoch = 2
    state.compactions = 3
    state.sessionOutputStop = true
    state.sessionOutputNoteWarned = true
    state.pendingSessionOutputNote = true
    state.toolOutputChars = 42
    state.outputPartial = true
    state.instances = new Set(["i1", "i2"])
    state.usage = {
      ...emptyMutableUsage(),
      costUsd: 1.25,
      input: 10,
      output: 2,
      reasoning: 1,
      cacheRead: 4,
      cacheWrite: 3,
      coldMissCount: 1,
      coldMissInputTokens: 8,
      coldMissCostUsd: 0.25,
      hasNumbers: true,
      hasCost: true,
      hasTokens: true,
      source: "steps",
      messages: new Map([
        ["m1", { costUsd: 0.5, input: 6, output: 1, reasoning: 1, cacheRead: 2, cacheWrite: 1, cold: true }],
      ]),
    }
    const document = persistedFromState(state, "i3")
    expect(document.v).toBe(2)
    expect(document.instances).toEqual(["i1", "i2", "i3"])
    expect(document.outputPersisted).toBe(false)
    expect(document.budgetEpoch).toBe(2)
    expect(document.usage.messages).toHaveLength(1)

    const parsed = parsePersistedState(JSON.parse(JSON.stringify(document)))
    expect(parsed).toBeDefined()
    expect(persistedEqual(document, parsed!)).toBe(true)

    const restored = mutableState()
    mergePersistedIntoState(restored, parsed!, 64)
    expect(restored.budgetStop).toBe(true)
    expect(restored.compactions).toBe(3)
    expect(restored.toolOutputChars).toBe(42)
    expect(restored.sessionOutputNoteWarned).toBe(true)
    expect(restored.pendingSessionOutputNote).toBe(true)
    expect(restored.outputPartial).toBe(true)
    expect(restored.usage.input).toBe(10)
    expect(restored.usage.cacheRead).toBe(4)
    expect(restored.instances).toEqual(new Set(["s", "i1", "i2", "i3"]))
    expect(restored.persisted).toBe(true)
  })

  test("budgetEpoch: a newer document clears the stop flags; an older sibling cannot resurrect them", () => {
    const reset = parsePersistedState({
      v: 2,
      budgetEpoch: 1,
      budgetStop: false,
      hardStopWarned: false,
      pendingHardStop: false,
      outputPersisted: true,
    })
    const stale = parsePersistedState({
      v: 2,
      budgetEpoch: 0,
      budgetStop: true,
      hardStopWarned: true,
      pendingHardStop: true,
      outputPersisted: true,
    })
    expect(reset).toBeDefined()
    expect(stale).toBeDefined()

    // Reload of the live state that still holds the pre-reset flags: the newer
    // stored document wins outright (a handoff compaction cleared the stop).
    const live = mutableState()
    live.budgetStop = true
    live.hardStopWarned = true
    live.pendingHardStop = true
    mergePersistedIntoState(live, reset!, 64)
    expect(live.budgetEpoch).toBe(1)
    expect(live.budgetStop).toBe(false)
    expect(live.hardStopWarned).toBe(false)
    expect(live.pendingHardStop).toBe(false)

    // A stale sibling document written after the reset must not OR the flag back.
    mergePersistedIntoState(live, stale!, 64)
    expect(live.budgetEpoch).toBe(1)
    expect(live.budgetStop).toBe(false)
    expect(live.hardStopWarned).toBe(false)
    expect(live.pendingHardStop).toBe(false)

    // Equal epochs keep the historical max/OR semantics.
    const equal = parsePersistedState({ v: 2, budgetEpoch: 1, budgetStop: true, outputPersisted: true })
    mergePersistedIntoState(live, equal!, 64)
    expect(live.budgetStop).toBe(true)

    // The same rule holds for two stored documents in either merge direction.
    const newerFirst = mergePersistedDocuments(reset!, stale!)
    expect(newerFirst.budgetEpoch).toBe(1)
    expect(newerFirst.budgetStop).toBe(false)
    const newerSecond = mergePersistedDocuments(stale!, reset!)
    expect(newerSecond.budgetEpoch).toBe(1)
    expect(newerSecond.budgetStop).toBe(false)
  })

  test("mergePersistedDocuments merges instances, sticky flags and message maxima", () => {
    const base = parsePersistedState({
      v: 2,
      instances: ["a"],
      compactions: 1,
      outputPersisted: true,
      usage: {
        input: 10,
        costUsd: 1,
        source: "steps",
        messages: [["m", { costUsd: 1, input: 10, output: 0, reasoning: 0, cacheRead: 1, cacheWrite: 0, cold: false }]],
      },
    })
    const next = parsePersistedState({
      v: 2,
      instances: ["b"],
      budgetStop: true,
      compactions: 2,
      outputPersisted: false,
      usage: {
        input: 20,
        costUsd: 0.5,
        source: "session",
        messages: [["m", { costUsd: 2, input: 5, output: 0, reasoning: 0, cacheRead: 2, cacheWrite: 0, cold: true }]],
      },
    })
    expect(base).toBeDefined()
    expect(next).toBeDefined()
    const merged = mergePersistedDocuments(base, next!)
    expect(merged.budgetStop).toBe(true)
    expect(merged.compactions).toBe(2)
    expect(merged.instances).toEqual(["a", "b"])
    expect(merged.outputPersisted).toBe(false)
    expect(merged.usage.costUsd).toBe(1)
    expect(merged.usage.input).toBe(20)
    expect(merged.usage.source).toBe("session")
    expect(merged.usage.messages).toEqual([
      ["m", { costUsd: 2, input: 10, output: 0, reasoning: 0, cacheRead: 2, cacheWrite: 0, cold: true }],
    ])
  })

  test("a truncated persisted message window falls back cacheHitRateWarm to lifetime after reload", () => {
    const state = mutableState()
    const snapshot = (input: number, cacheRead: number) => ({
      costUsd: 0.001,
      input,
      output: 0,
      reasoning: 0,
      cacheRead,
      cacheWrite: 0,
      cold: false,
    })
    let inputSum = 0
    let cacheReadSum = 0
    for (let i = 0; i < 200; i += 1) {
      state.usage.messages.set(`warm_lo_${i}`, snapshot(800, 200))
      inputSum += 800
      cacheReadSum += 200
    }
    for (let i = 0; i < 100; i += 1) {
      state.usage.messages.set(`warm_hi_${i}`, snapshot(1, 999))
      inputSum += 1
      cacheReadSum += 999
    }
    Object.assign(state.usage, {
      costUsd: 1,
      input: inputSum,
      cacheRead: cacheReadSum,
      hasNumbers: true,
      hasCost: true,
      hasTokens: true,
      source: "steps",
    })
    const before = usageView(state.usage)
    expect(before.cacheHitRate).toBeCloseTo(cacheReadSum / (inputSum + cacheReadSum))
    expect(before.cacheHitRateWarm).toBeCloseTo(before.cacheHitRate)
    expect(before.partial).toBe(false)

    // Only the newest 64 snapshots are persisted (all high-warm ones), so the
    // stored window alone would report ~99.9% instead of the session's 46.6%.
    const document = persistedFromState(state, "i1")
    expect(document.usage.messages).toHaveLength(64)
    expect(document.usage.messagesTruncated).toBe(true)
    const parsed = parsePersistedState(JSON.parse(JSON.stringify(document)))
    expect(parsed?.usage.messages).toHaveLength(64)
    expect(parsed?.usage.messagesTruncated).toBe(true)

    const restored = mutableState()
    mergePersistedIntoState(restored, parsed!, 512)
    expect(restored.usage.messages.size).toBe(64)
    expect(restored.usage.evictedMessages).toBe(0)
    expect(restored.usage.windowTruncated).toBe(true)
    const after = usageView(restored.usage)
    expect(after.cacheHitRate).toBeCloseTo(before.cacheHitRate)
    expect(after.cacheHitRateWarm).toBeCloseTo(after.cacheHitRate)
    expect(after.cacheHitRateWarm).not.toBeCloseTo(999 / 1000)
    expect(after.partial).toBe(true)
    // Re-persisting keeps the truncation flag.
    expect(persistedFromState(restored, "i2").usage.messagesTruncated).toBe(true)
    // Merging documents ORs the flag in either direction.
    const other = parsePersistedState({ v: 2, outputPersisted: true, usage: { source: "steps", messages: [] } })
    expect(other?.usage.messagesTruncated).toBe(false)
    expect(mergePersistedDocuments(parsed!, other!).usage.messagesTruncated).toBe(true)
    expect(mergePersistedDocuments(other!, parsed!).usage.messagesTruncated).toBe(true)
  })

  test("an untruncated persisted window keeps exact cacheHitRateWarm; legacy docs default to untruncated", () => {
    const state = mutableState()
    state.usage.messages.set("cold", {
      costUsd: 0.04,
      input: 200_000,
      output: 1,
      reasoning: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cold: true,
    })
    state.usage.messages.set("warm", {
      costUsd: 0.005,
      input: 500,
      output: 1,
      reasoning: 0,
      cacheRead: 180_000,
      cacheWrite: 0,
      cold: false,
    })
    Object.assign(state.usage, {
      costUsd: 0.045,
      input: 200_500,
      cacheRead: 180_000,
      hasNumbers: true,
      hasCost: true,
      hasTokens: true,
      source: "steps",
    })
    const document = persistedFromState(state, "i1")
    expect(document.usage.messagesTruncated).toBe(false)
    const parsed = parsePersistedState(JSON.parse(JSON.stringify(document)))
    expect(parsed?.usage.messagesTruncated).toBe(false)
    const restored = mutableState()
    mergePersistedIntoState(restored, parsed!, 64)
    expect(restored.usage.windowTruncated).toBe(false)
    const view = usageView(restored.usage)
    expect(view.cacheHitRate).toBeCloseTo(180_000 / 380_500)
    expect(view.cacheHitRateWarm).toBeCloseTo(180_000 / 180_500)

    // isPartialUsage treats the truncated persisted window as incomplete on its own.
    const plain = emptyMutableUsage()
    plain.hasCost = true
    plain.hasTokens = true
    expect(isPartialUsage(plain)).toBe(false)
    plain.windowTruncated = true
    expect(isPartialUsage(plain)).toBe(true)

    const legacy = parsePersistedState({
      v: 2,
      outputPersisted: true,
      usage: {
        source: "steps",
        messages: [["m1", { costUsd: 1, input: 1, cacheWrite: 0, cold: false }]],
      },
    })
    expect(legacy?.usage.messagesTruncated).toBe(false)
    const legacyOverflow = parsePersistedState({
      v: 2,
      outputPersisted: true,
      usage: {
        source: "steps",
        messages: Array.from({ length: 65 }, (_, i) => [`m${i}`, { costUsd: 1, input: 1, cacheWrite: 0, cold: false }]),
      },
    })
    expect(legacyOverflow?.usage.messages).toHaveLength(64)
    expect(legacyOverflow?.usage.messagesTruncated).toBe(true)
  })
})
