/**
 * session-budget-state: the extracted usage/counters state model keeps the same
 * parsing, merging, cold-miss, snapshot and empty-counter behaviour, and the
 * `session-budget` barrel still exposes the same public types for consumers.
 */
import { describe, expect, test } from "bun:test"
import type {
  SessionColdMisses as BarrelColdMisses,
  CompactionSource as BarrelCompactionSource,
  SessionBudgetCounters as BarrelCounters,
  SessionUsage as BarrelUsage,
  SessionUsageSource as BarrelUsageSource,
  SessionUsageTokens as BarrelUsageTokens,
} from "../lib/session-budget"
import { DEFAULT_COST_GUARD } from "../lib/session-budget-options"
import {
  applySessionSnapshot,
  emptyCounters,
  emptyMutableUsage,
  isColdMiss,
  type MutableCounters,
  mergeSnapshot,
  parseUsage,
  recordMessageUsage,
  usageView,
} from "../lib/session-budget-state"

/**
 * Only `usage`, `costNoteWarned` and `pendingCostNote` are observed by the usage
 * recorders; the other counters fields are not part of this module's contract.
 */
function usageState(): MutableCounters {
  return {
    usage: emptyMutableUsage(),
    costNoteWarned: false,
    pendingCostNote: false,
  } as unknown as MutableCounters
}

describe("session-budget-state", () => {
  test("parseUsage reads cost/tokens/cache and rejects hostile numbers", () => {
    expect(
      parseUsage({ cost: 0.25, tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 7, write: 3 } } }),
    ).toEqual({ costUsd: 0.25, input: 100, output: 20, reasoning: 5, cacheRead: 7, cacheWrite: 3 })
    expect(parseUsage({ cost: -1, tokens: { input: Number.NaN, cache: { read: Number.POSITIVE_INFINITY } } })).toEqual({
      costUsd: undefined,
      input: undefined,
      output: undefined,
      reasoning: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    })
    expect(parseUsage({ cost: Number.MAX_SAFE_INTEGER + 10 })?.costUsd).toBe(Number.MAX_SAFE_INTEGER)
    expect(parseUsage(undefined)).toEqual({
      costUsd: undefined,
      input: undefined,
      output: undefined,
      reasoning: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    })
  })

  test("mergeSnapshot keeps absent fields and never mutates the previous value", () => {
    const previous = { costUsd: 1, input: 10, output: 2, reasoning: 3, cacheRead: 4, cacheWrite: 5 }
    const merged = mergeSnapshot(previous, { input: 11, cacheWrite: 6 })
    expect(merged).toEqual({ costUsd: 1, input: 11, output: 2, reasoning: 3, cacheRead: 4, cacheWrite: 6 })
    expect(previous.input).toBe(10)
    expect(mergeSnapshot(undefined, { output: 7 })).toEqual({
      costUsd: undefined,
      input: undefined,
      output: 7,
      reasoning: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    })
  })

  test("usageView derives totals and rates, and flags an incomplete aggregate as partial", () => {
    const usage = emptyMutableUsage()
    usage.source = "steps"
    usage.hasNumbers = true
    expect(usageView(usage).partial).toBe(true)

    usage.input = 100
    usage.output = 20
    usage.reasoning = 5
    usage.cacheRead = 25
    usage.cacheWrite = 5
    usage.costUsd = 0.5
    usage.hasCost = true
    usage.hasTokens = true
    const view = usageView(usage)
    expect(view.tokens).toEqual({ input: 100, output: 20, reasoning: 5, cacheRead: 25, cacheWrite: 5, total: 155 })
    expect(view.cacheHitRate).toBeCloseTo(25 / 125)
    expect(view.effectiveUsdPerM).toBeCloseTo((0.5 / 155) * 1_000_000)
    expect(view.available).toBe(true)
    expect(view.partial).toBe(false)

    const empty = usageView(emptyMutableUsage())
    expect(empty.source).toBe("none")
    expect(empty.available).toBe(false)
    expect(empty.partial).toBe(false)
    expect(empty.tokens.total).toBe(0)
  })

  test("cold miss needs a known small cache read; the aggregate follows a message's growth", () => {
    expect(isColdMiss(undefined, 140_000, 140_000, DEFAULT_COST_GUARD)).toBe(false)
    expect(isColdMiss(10_000, 140_000, 160_000, DEFAULT_COST_GUARD)).toBe(true)
    expect(isColdMiss(25_000, 140_000, 165_000, DEFAULT_COST_GUARD)).toBe(false)
    expect(isColdMiss(10_000, 120_000, 160_000, DEFAULT_COST_GUARD)).toBe(false)
    expect(isColdMiss(10_000, 140_000, 140_000, DEFAULT_COST_GUARD)).toBe(false)

    const state = usageState()
    recordMessageUsage(
      state,
      { role: "assistant", id: "m1", cost: 0.01, tokens: { input: 150_000, cache: { read: 1_000, write: 0 } } },
      DEFAULT_COST_GUARD,
      8,
    )
    expect(state.usage.coldMissCount).toBe(1)
    expect(usageView(state.usage).coldMisses).toEqual({ count: 1, inputTokens: 150_000, costUsd: 0.01 })

    // The same message reporting a grown cache read is no longer cold: the
    // aggregate subtracts its old contribution instead of double counting.
    recordMessageUsage(
      state,
      { role: "assistant", id: "m1", cost: 0.01, tokens: { input: 150_000, cache: { read: 25_000, write: 0 } } },
      DEFAULT_COST_GUARD,
      8,
    )
    expect(state.usage.coldMissCount).toBe(0)
    expect(usageView(state.usage).coldMisses).toEqual({ count: 0, inputTokens: 0, costUsd: 0 })

    // Three cold messages queue the one-shot cost note.
    for (const id of ["m2", "m3", "m4"]) {
      recordMessageUsage(
        state,
        { role: "assistant", id, cost: 0.02, tokens: { input: 150_000, cache: { read: 0, write: 0 } } },
        DEFAULT_COST_GUARD,
        8,
      )
    }
    expect(state.pendingCostNote).toBe(true)
  })

  test("applySessionSnapshot is a component-wise max that switches the source to session", () => {
    const usage = emptyMutableUsage()
    const applied = applySessionSnapshot(usage, {
      costUsd: 0.2,
      input: 100,
      output: 10,
      reasoning: 1,
      cacheRead: 4,
      cacheWrite: 2,
    })
    expect(applied).toEqual({ applied: true, advanced: true })
    expect(usage.source).toBe("session")
    expect(usageView(usage).tokens).toEqual({
      input: 100,
      output: 10,
      reasoning: 1,
      cacheRead: 4,
      cacheWrite: 2,
      total: 117,
    })

    // A stale/equal snapshot never lowers the aggregate and does not advance.
    expect(applySessionSnapshot(usage, { input: 50 })).toEqual({ applied: true, advanced: false })
    expect(usage.input).toBe(100)
    expect(applySessionSnapshot(usage, {})).toEqual({ applied: false, advanced: false })
    expect(applySessionSnapshot(usage, undefined)).toEqual({ applied: false, advanced: false })
  })

  test("emptyCounters starts every counter at zero with an empty usage view", () => {
    const counters = emptyCounters("session-1", "event")
    expect(counters.sessionID).toBe("session-1")
    expect(counters.compactionSource).toBe("event")
    expect(counters.requests).toBe(0)
    expect(counters.usage).toEqual(usageView(emptyMutableUsage()))
    expect(counters.usage.source).toBe("none")
    expect(counters.toolCallsByTool).toEqual({})
    expect(counters.toolOutputsCappedByTool).toEqual({})
    expect(emptyCounters("session-2", "hook").compactionSource).toBe("hook")
  })

  test("the session-budget barrel re-exports the same public state types", () => {
    const counters: BarrelCounters = emptyCounters("session-1", "hook")
    const usage: BarrelUsage = usageView(emptyMutableUsage())
    const tokens: BarrelUsageTokens = usage.tokens
    const coldMisses: BarrelColdMisses = usage.coldMisses
    const source: BarrelUsageSource = usage.source
    const compactionSource: BarrelCompactionSource = counters.compactionSource
    // Type-level round-trip: a barrel type and the state module type are the same.
    const sameCounters: ReturnType<typeof emptyCounters> = counters
    expect(sameCounters.sessionID).toBe("session-1")
    expect(tokens.total).toBe(0)
    expect(coldMisses.count).toBe(0)
    expect(source).toBe("none")
    expect(compactionSource).toBe("hook")
  })
})
