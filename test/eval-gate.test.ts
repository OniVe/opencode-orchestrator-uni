import { describe, expect, test } from "bun:test"
import { type GateRun, gateFailures } from "../eval/gate"

/** One baseline cell: a valid report, perfect recall and a known cost. */
const cell = (overrides: Partial<GateRun> = {}): GateRun => ({
  case: "csv-split-line",
  role: "empiric",
  reportValid: true,
  recall: 1,
  recallMajor: 1,
  costUsd: 0.02,
  ...overrides,
})

const failing = (current: readonly GateRun[], baseline: readonly GateRun[]): string[] => gateFailures(current, baseline)

describe("eval gate: pass", () => {
  test("identical metrics pass", () => {
    expect(failing([cell()], [cell()])).toEqual([])
  })

  test("small recall drop within the 0.10 allowance passes", () => {
    expect(failing([cell({ recall: 0.95 })], [cell()])).toEqual([])
  })

  test("cost at the threshold passes (strictly greater-than comparison)", () => {
    // 0.02 × 1.25 + 0.05 = 0.075
    expect(failing([cell({ costUsd: 0.075 })], [cell()])).toEqual([])
  })
})

describe("eval gate: recall regressions", () => {
  test("recall drop beyond 0.10 fails", () => {
    const failures = failing([cell({ recall: 0.89 })], [cell()])
    expect(failures.length).toBe(1)
    expect(failures[0]).toContain("csv-split-line::empiric")
    expect(failures[0]).toContain("recall 0.89")
  })

  test("any recallMajor drop fails", () => {
    const failures = failing([cell({ recallMajor: 0.99 })], [cell()])
    expect(failures.length).toBe(1)
    expect(failures[0]).toContain("recall MAJOR")
  })

  test("custom recallDrop tightens the allowance", () => {
    expect(gateFailures([cell({ recall: 0.95 })], [cell()], { recallDrop: 0.05 })).toEqual([])
    expect(gateFailures([cell({ recall: 0.94 })], [cell()], { recallDrop: 0.01 }).length).toBe(1)
  })
})

describe("eval gate: validity and pairs", () => {
  test("invalid current report fails", () => {
    const failures = failing([cell({ reportValid: false })], [cell()])
    expect(failures.length).toBe(1)
    expect(failures[0]).toContain("отчёт невалиден")
  })

  test("a current cell with no baseline pair fails", () => {
    const failures = failing([cell({ case: "normalize-tags" })], [cell()])
    expect(failures.length).toBe(1)
    expect(failures[0]).toContain("normalize-tags::empiric")
    expect(failures[0]).toContain("нет пары в baseline")
  })
})

describe("eval gate: cost regression", () => {
  test("cost spike above baseline×1.25+$0.05 fails", () => {
    const failures = failing([cell({ costUsd: 0.08 })], [cell()])
    expect(failures.length).toBe(1)
    expect(failures[0]).toContain("стоимость")
  })

  test("unknown cost on either side is not a failure", () => {
    expect(failing([cell({ costUsd: null })], [cell()])).toEqual([])
    expect(failing([cell()], [cell({ costUsd: null })])).toEqual([])
  })

  test("custom cost thresholds are honored", () => {
    expect(gateFailures([cell({ costUsd: 0.06 })], [cell()], { costFactor: 2, costSlackUsd: 0.02 })).toEqual([])
    expect(gateFailures([cell({ costUsd: 0.06 })], [cell()], { costFactor: 1.25, costSlackUsd: 0.01 }).length).toBe(1)
  })
})

describe("eval gate: empty inputs", () => {
  test("empty baseline fails", () => {
    const failures = failing([cell()], [])
    expect(failures.length).toBe(1)
    expect(failures[0]).toContain("baseline пуст")
  })

  test("empty current run fails", () => {
    const failures = failing([], [cell()])
    expect(failures.length).toBe(1)
    expect(failures[0]).toContain("текущий прогон пуст")
  })
})
