import { describe, expect, test } from "bun:test"
import {
  aggregateGateRuns,
  aggregateRuns,
  type GateRun,
  gateCompleteness,
  gateFailures,
  gateProvenanceFailures,
} from "../eval/gate"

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

describe("eval gate: provenance", () => {
  const hashes = { "agents/ru/empiric.md": "hash-a", "agents/ru/invariant.md": "hash-b" }

  test("matching locale and prompt hashes pass", () => {
    expect(
      gateProvenanceFailures({ locale: "ru", promptHashes: hashes }, { locale: "ru", promptHashes: hashes }),
    ).toEqual([])
  })

  test("a different locale fails", () => {
    const failures = gateProvenanceFailures(
      { locale: "en", promptHashes: { "agents/en/empiric.md": "hash-a" } },
      { locale: "ru", promptHashes: hashes },
    )
    expect(failures.some((line) => line.startsWith("locale:"))).toBe(true)
  })

  test("a changed prompt hash fails", () => {
    const failures = gateProvenanceFailures(
      { locale: "ru", promptHashes: { ...hashes, "agents/ru/empiric.md": "hash-changed" } },
      { locale: "ru", promptHashes: hashes },
    )
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain("agents/ru/empiric.md")
  })

  test("a prompt present on one side only fails (no silent key-set drift)", () => {
    const failures = gateProvenanceFailures(
      { locale: "ru", promptHashes: { ...hashes, "agents/ru/extra.md": "hash-c" } },
      { locale: "ru", promptHashes: hashes },
    )
    expect(failures.some((line) => line.includes("agents/ru/extra.md") && line.includes("отсутствует"))).toBe(true)
  })

  test("historical provenance without locale/promptHashes is not checked", () => {
    expect(gateProvenanceFailures({ relabeled: true }, { relabeled: true })).toEqual([])
    expect(gateProvenanceFailures({ promptHashes: hashes }, { relabeled: true })).toEqual([])
  })
})

describe("eval gate: completeness", () => {
  test("a full run passes the completeness check", () => {
    expect(gateCompleteness(2, 2, false)).toEqual([])
  })

  test("a subset run fails with the executed/planned count", () => {
    const failures = gateCompleteness(4, 2, false)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain("исполнено 2 из 4 ячеек")
  })

  test("a budget stop fails even when the gate could compare the measured cells", () => {
    const failures = gateCompleteness(4, 3, true)
    expect(failures.some((line) => line.includes("бюджет"))).toBe(true)
    expect(failures.some((line) => line.includes("исполнено 3 из 4"))).toBe(true)
    // A budget stop with no missing cell is still a failure.
    expect(gateCompleteness(4, 4, true).some((line) => line.includes("бюджет"))).toBe(true)
  })

  test("completeness is independent of the metric comparison", () => {
    // The metric comparison passes (same cell) while the run was a subset.
    expect(aggregateGateRuns([cell()], [cell()])).toEqual([])
    expect(gateCompleteness(2, 1, false)).toHaveLength(1)
  })
})

describe("eval gate: repeat aggregation", () => {
  test("mean recall, recallMajor and cost over repeats", () => {
    const aggregated = aggregateRuns([
      cell({ recall: 1, recallMajor: 1, costUsd: 0.02 }),
      cell({ recall: 0.5, recallMajor: 1, costUsd: 0.04 }),
      cell({ recall: 0.9, recallMajor: 0.4, costUsd: 0.03 }),
    ])
    expect(aggregated).toHaveLength(1)
    expect(aggregated[0]!.recall).toBeCloseTo(0.8)
    expect(aggregated[0]!.recallMajor).toBeCloseTo(0.8)
    expect(aggregated[0]!.costUsd).toBeCloseTo(0.03)
  })

  test("a cell is valid only when every repeat is valid", () => {
    const aggregated = aggregateRuns([cell(), cell({ reportValid: false })])
    expect(aggregated[0]!.reportValid).toBe(false)
  })

  test("a single repeat aggregates to the same cell", () => {
    expect(aggregateRuns([cell()])).toEqual([cell()])
  })

  test("aggregated repeats compare against a one-run baseline", () => {
    const current = [cell(), cell({ recall: 0.92, costUsd: 0.03 })]
    expect(aggregateGateRuns(current, [cell()])).toEqual([])
  })

  test("gate compares means: a weak repeat beyond the drop fails", () => {
    const failures = aggregateGateRuns([cell(), cell({ recall: 0.7 })], [cell()])
    expect(failures.length).toBe(1)
    expect(failures[0]).toContain("recall 0.85")
  })

  test("cost policy: mean of known costs; any unknown cost makes the aggregate unknown", () => {
    const known = aggregateRuns([cell({ costUsd: 0.02 }), cell({ costUsd: 0.04 })])
    expect(known[0]!.costUsd).toBeCloseTo(0.03)
    const unknown = aggregateRuns([cell({ costUsd: 0.02 }), cell({ costUsd: null })])
    expect(unknown[0]!.costUsd).toBeUndefined()
    expect(aggregateGateRuns([cell({ costUsd: 0.02 }), cell({ costUsd: null })], [cell()])).toEqual([])
  })
})
