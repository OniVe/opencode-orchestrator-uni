/**
 * Eval team telemetry: derivation of the five gate metrics and the gate rules
 * (lead-cost-share, cache-rewrite ratio, duplicate-wake rate, claim collisions,
 * stale-lease reclaims), including repeat aggregation.
 */
import { describe, expect, test } from "bun:test"
import { aggregateRuns, type GateRun, gateFailures } from "../eval/gate"
import { deriveTeamMetrics, readTeamMetrics, readTeamTelemetry, TEAM_METRIC_KEYS } from "../eval/team-metrics"

const cell = (overrides: Partial<GateRun> = {}): GateRun => ({
  case: "csv-split-line",
  role: "empiric",
  reportValid: true,
  recall: 1,
  recallMajor: 1,
  costUsd: 0.02,
  ...overrides,
})

describe("team metrics: derivation", () => {
  test("derives the five metrics from raw telemetry", () => {
    const metrics = deriveTeamMetrics({
      leadCostUsd: 0.75,
      totalCostUsd: 1.0,
      cacheWriteTokens: 300,
      promptTokens: 1_000,
      wakes: 10,
      duplicateWakes: 2,
      claimCollisions: 3,
      staleLeaseReclaims: 1,
    })
    expect(metrics).toEqual({
      leadCostShare: 0.75,
      cacheRewriteRatio: 0.3,
      duplicateWakeRate: 0.2,
      claimCollisions: 3,
      staleLeaseReclaims: 1,
    })
    expect(Object.keys(metrics).sort()).toEqual([...TEAM_METRIC_KEYS].sort())
  })

  test("missing, zero-denominator and nonsensical inputs stay undefined (never fabricated)", () => {
    expect(deriveTeamMetrics(undefined)).toEqual({})
    expect(deriveTeamMetrics({})).toEqual({})
    expect(
      deriveTeamMetrics({
        leadCostUsd: 1,
        totalCostUsd: 0,
        cacheWriteTokens: 5,
        promptTokens: 0,
        wakes: 0,
        duplicateWakes: 1,
        claimCollisions: -1,
        staleLeaseReclaims: Number.NaN,
      }),
    ).toEqual({})
    // A share above 1 is clamped; a negative cache write is refused.
    expect(deriveTeamMetrics({ leadCostUsd: 2, totalCostUsd: 1 }).leadCostShare).toBe(1)
    expect(deriveTeamMetrics({ cacheWriteTokens: -5, promptTokens: 10 })).toEqual({})
  })

  test("readTeamMetrics decodes a stored block loosely and drops unknown fields", () => {
    expect(readTeamMetrics(undefined)).toBeUndefined()
    expect(readTeamMetrics("nope")).toBeUndefined()
    expect(readTeamMetrics({})).toBeUndefined()
    expect(readTeamMetrics({ leadCostShare: 0.5, cacheRewriteRatio: "x", extra: 1 })).toEqual({ leadCostShare: 0.5 })
  })

  test("readTeamTelemetry decodes the Team core metadata block and feeds all five gate metrics", () => {
    const block = {
      v: 1,
      claimCollisions: 2,
      staleLeaseReclaims: 1,
      wakes: 4,
      duplicateWakes: 1,
      duplicateWakeRate: 0.25,
    }
    expect(readTeamTelemetry(block)).toEqual({ wakes: 4, duplicateWakes: 1, claimCollisions: 2, staleLeaseReclaims: 1 })
    expect(readTeamTelemetry(JSON.stringify({ wakes: 3, duplicateWakes: 0 }))).toEqual({ wakes: 3, duplicateWakes: 0 })
    expect(readTeamTelemetry('{"x":1}')).toBeUndefined()
    expect(readTeamTelemetry("not json")).toBeUndefined()
    expect(readTeamTelemetry({ wakes: -1, duplicateWakes: "x" })).toBeUndefined()
    const telemetry = readTeamTelemetry(block)
    const metrics = deriveTeamMetrics({
      leadCostUsd: 0.3,
      totalCostUsd: 1,
      cacheWriteTokens: 100,
      promptTokens: 1_000,
      ...telemetry,
    })
    expect(metrics).toEqual({
      leadCostShare: 0.3,
      cacheRewriteRatio: 0.1,
      duplicateWakeRate: 0.25,
      claimCollisions: 2,
      staleLeaseReclaims: 1,
    })
  })
})

describe("team metrics: gate rules", () => {
  const baseline = (team: NonNullable<GateRun["team"]>) => [cell({ team })]

  test("historical baselines without a team block keep gating unchanged; new metrics do not fail without a baseline value", () => {
    expect(gateFailures([cell({ team: { leadCostShare: 0.9 } })], [cell()])).toEqual([])
    expect(gateFailures([cell()], [cell()])).toEqual([])
  })

  test("each metric passes at baseline + slack and fails above it", () => {
    const base = baseline({
      leadCostShare: 0.5,
      cacheRewriteRatio: 0.2,
      duplicateWakeRate: 0.1,
      claimCollisions: 1,
      staleLeaseReclaims: 1,
    })
    expect(gateFailures([cell({ team: base[0]!.team })], base)).toEqual([])
    // Exactly at the default slack: pass (strictly greater-than comparison).
    expect(
      gateFailures(
        [
          cell({
            team: {
              leadCostShare: 0.6,
              cacheRewriteRatio: 0.25,
              duplicateWakeRate: 0.15,
              claimCollisions: 1,
              staleLeaseReclaims: 1,
            },
          }),
        ],
        base,
      ),
    ).toEqual([])
    const failures = gateFailures(
      [
        cell({
          team: {
            leadCostShare: 0.61,
            cacheRewriteRatio: 0.26,
            duplicateWakeRate: 0.16,
            claimCollisions: 2,
            staleLeaseReclaims: 2,
          },
        }),
      ],
      base,
    )
    for (const key of TEAM_METRIC_KEYS)
      expect(
        failures.some((line) => line.includes(key)),
        key,
      ).toBe(true)
    expect(failures).toHaveLength(5)
  })

  test("a baseline metric missing from the current run fails closed", () => {
    const base = baseline({ leadCostShare: 0.5, claimCollisions: 0 })
    const failures = gateFailures([cell({ team: { claimCollisions: 0 } })], base)
    expect(failures).toEqual(["csv-split-line::empiric: leadCostShare отсутствует в текущем прогоне (baseline 0.5)"])
  })

  test("slack options are configurable", () => {
    const base = baseline({ leadCostShare: 0.5 })
    expect(gateFailures([cell({ team: { leadCostShare: 0.7 } })], base, { leadCostShareSlack: 0.2 })).toEqual([])
    expect(gateFailures([cell({ team: { leadCostShare: 0.7 } })], base)).toHaveLength(1)
  })

  test("repeats aggregate team metrics by mean only when every repeat measured them", () => {
    const runs = [
      cell({ team: { leadCostShare: 0.4, claimCollisions: 1 } }),
      cell({ team: { leadCostShare: 0.6, claimCollisions: 3 } }),
    ]
    const aggregated = aggregateRuns(runs)
    expect(aggregated).toHaveLength(1)
    expect(aggregated[0]?.team).toEqual({ leadCostShare: 0.5, claimCollisions: 2 })
    const partial = aggregateRuns([
      cell({ team: { leadCostShare: 0.4, claimCollisions: 1 } }),
      cell({ team: { leadCostShare: 0.6 } }),
    ])
    expect(partial[0]?.team).toEqual({ leadCostShare: 0.5 })
  })
})
