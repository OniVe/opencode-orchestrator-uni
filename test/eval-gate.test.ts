import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import {
  aggregateGateRuns,
  aggregateRuns,
  type GateRun,
  gateBaselineCoverage,
  gateCompleteness,
  gateFailures,
  gateProvenanceFailures,
  gateRunScopeFailures,
} from "../eval/gate"

const KIT_ROOT = path.resolve(import.meta.dir, "..")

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
  const baseline = { locale: "ru", promptHashes: hashes }
  const staleHash = { locale: "ru", promptHashes: { ...hashes, "agents/ru/empiric.md": "hash-changed" } }

  test("matching locale and prompt hashes pass", () => {
    expect(gateProvenanceFailures({ locale: "ru", promptHashes: hashes }, baseline)).toEqual({
      failures: [],
      warnings: [],
    })
  })

  test("a different locale fails", () => {
    const { failures, warnings } = gateProvenanceFailures(
      { locale: "en", promptHashes: { "agents/en/empiric.md": "hash-a" } },
      baseline,
    )
    expect(warnings).toEqual([])
    expect(failures.some((line) => line.startsWith("locale:"))).toBe(true)
  })

  test("a changed prompt hash fails", () => {
    const { failures } = gateProvenanceFailures(staleHash, baseline)
    expect(failures).toHaveLength(1)
    expect(failures[0]).toContain("agents/ru/empiric.md")
  })

  test("a prompt present on one side only fails (no silent key-set drift)", () => {
    const { failures } = gateProvenanceFailures(
      { locale: "ru", promptHashes: { ...hashes, "agents/ru/extra.md": "hash-c" } },
      baseline,
    )
    expect(failures.some((line) => line.includes("agents/ru/extra.md") && line.includes("отсутствует"))).toBe(true)
  })

  test("historical provenance without locale/promptHashes is not checked", () => {
    expect(gateProvenanceFailures({ relabeled: true }, { relabeled: true })).toEqual({
      failures: [],
      warnings: [],
    })
    expect(gateProvenanceFailures({ promptHashes: hashes }, { relabeled: true })).toEqual({
      failures: [],
      warnings: [],
    })
  })

  test("a mismatch without the flag fails (fail-closed default)", () => {
    const { failures, warnings } = gateProvenanceFailures(staleHash, baseline)
    expect(failures).toHaveLength(1)
    expect(warnings).toEqual([])
  })

  test("allowStale moves a prompt-hash mismatch to a warning", () => {
    const { failures, warnings } = gateProvenanceFailures(staleHash, baseline, true)
    expect(failures).toEqual([])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("agents/ru/empiric.md")
  })

  test("allowStale moves a locale mismatch to a warning", () => {
    const { failures, warnings } = gateProvenanceFailures(
      { locale: "en", promptHashes: { "agents/en/empiric.md": "hash-a" } },
      baseline,
      true,
    )
    expect(failures).toEqual([])
    expect(warnings.some((line) => line.startsWith("locale:"))).toBe(true)
  })

  test("a missing provenance block fails even with allowStale (unverifiable is not stale)", () => {
    const noBaseline = gateProvenanceFailures(baseline, undefined, true)
    expect(noBaseline.failures.some((line) => line.includes("baseline не содержит provenance"))).toBe(true)
    expect(noBaseline.warnings).toEqual([])
    const noCurrent = gateProvenanceFailures(undefined, baseline, true)
    expect(noCurrent.failures.some((line) => line.includes("текущий прогон не содержит provenance"))).toBe(true)
  })
})

describe("eval gate: historical baselines and --allow-stale-provenance", () => {
  // The three historical gate baselines were captured before the B5/B11 prompt
  // edits, so their `promptHashes` are stale against the current tree. README
  // gate commands rely on the explicit opt-in to keep working; this test binds
  // the documented behaviour to the real files without live models.
  const HISTORICAL = ["head-2026-12-09.json", "merge-flash-2026-12-10.json", "merge-v4pro-2026-12-10.json"]

  test("allowStale never fails provenance against the historical gate baselines", async () => {
    const directory = path.join(KIT_ROOT, "agents", "ru")
    const promptHashes: Record<string, string> = {}
    for (const name of (await readdir(directory)).filter((entry) => entry.endsWith(".md")).sort()) {
      promptHashes[`agents/ru/${name}`] = createHash("sha256")
        .update(await readFile(path.join(directory, name)))
        .digest("hex")
    }
    for (const file of HISTORICAL) {
      const baseline = JSON.parse(await readFile(path.join(KIT_ROOT, "eval", "baselines", file), "utf8")) as {
        provenance?: unknown
      }
      const current = { locale: "ru", promptHashes }
      const strict = gateProvenanceFailures(current, baseline.provenance)
      const stale = gateProvenanceFailures(current, baseline.provenance, true)
      expect(stale.failures, `${file}: allowStale never fails provenance`).toEqual([])
      // The flag hides nothing: every strict failure is still reported as a warning.
      expect(stale.warnings, `${file}: warnings mirror strict failures`).toEqual(strict.failures)
    }
  })
})

describe("eval run CLI: stale provenance flag", () => {
  const runCli = (...args: string[]) =>
    Bun.spawnSync([process.execPath, path.join(KIT_ROOT, "eval", "run.ts"), ...args], {
      cwd: KIT_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    })

  test("--allow-stale-provenance without --gate is ignored, a dry plan still exits 0", () => {
    const proc = runCli("--allow-stale-provenance", "--dry")
    expect(proc.exitCode).toBe(0)
    expect(proc.stdout.toString()).toContain("dry-run")
    expect(proc.stderr.toString()).toContain("--allow-stale-provenance без --gate игнорируется")
  })

  test("--gate --dry still exits 1 (a gate needs a real run)", () => {
    const proc = runCli("--gate", "--dry")
    expect(proc.exitCode).toBe(1)
  })

  test("--allow-subset without --gate is ignored, a dry plan still exits 0", () => {
    const proc = runCli("--allow-subset", "--dry")
    expect(proc.exitCode).toBe(0)
    expect(proc.stdout.toString()).toContain("dry-run")
    expect(proc.stderr.toString()).toContain("--allow-subset без --gate игнорируется")
  })

  test("--allow-subset does not relax the --gate --dry rejection", () => {
    const proc = runCli("--allow-subset", "--gate", "--dry")
    expect(proc.exitCode).toBe(1)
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

describe("eval gate: exact baseline coverage (D1)", () => {
  const BASELINE = ["csv-split-line::empiric", "csv-split-line::invariant"]

  test("exact 2/2 coverage passes with no failure and no warning", () => {
    expect(gateBaselineCoverage(BASELINE, BASELINE)).toEqual({ failures: [], warnings: [] })
    expect(gateRunScopeFailures(2, 2, false, BASELINE, BASELINE)).toEqual({ failures: [], warnings: [] })
  })

  test("a current subset 1/2 fails by default with the missing baseline cell", () => {
    const coverage = gateBaselineCoverage(BASELINE, ["csv-split-line::empiric"])
    expect(coverage.warnings).toEqual([])
    expect(coverage.failures).toEqual(["baseline cell csv-split-line::invariant was not executed"])
    // The gate scope composes completeness and coverage: a 1-case invocation
    // covers its own plan but not the baseline, so the same cell fails it.
    expect(gateRunScopeFailures(1, 1, false, BASELINE, ["csv-split-line::empiric"])).toEqual({
      failures: ["baseline cell csv-split-line::invariant was not executed"],
      warnings: [],
    })
  })

  test("--allow-subset turns the missing cells into a warning; metrics may pass", () => {
    const coverage = gateBaselineCoverage(BASELINE, ["csv-split-line::empiric"], true)
    expect(coverage.failures).toEqual([])
    expect(coverage.warnings).toEqual(["baseline cells not executed: csv-split-line::invariant"])
    expect(gateRunScopeFailures(1, 1, false, BASELINE, ["csv-split-line::empiric"], true)).toEqual({
      failures: [],
      warnings: ["baseline cells not executed: csv-split-line::invariant"],
    })
    // The subset itself is not a metric regression: the warning is the only trace.
    expect(aggregateGateRuns([cell()], [cell()])).toEqual([])
  })

  test("an extra current cell is not coverage drift; the pair rule still fails it", () => {
    expect(gateBaselineCoverage([BASELINE[0]!], [...BASELINE, "merge-intervals::empiric"])).toEqual({
      failures: [],
      warnings: [],
    })
    expect(gateRunScopeFailures(2, 2, false, [BASELINE[0]!], [...BASELINE, "merge-intervals::empiric"])).toEqual({
      failures: [],
      warnings: [],
    })
    const failures = aggregateGateRuns([cell(), cell({ case: "merge-intervals" })], [cell({ case: "csv-split-line" })])
    expect(
      failures.some((line) => line.includes("merge-intervals::empiric") && line.includes("нет пары в baseline")),
    ).toBe(true)
  })

  test("a budget stop stays a completeness failure regardless of coverage", () => {
    expect(gateBaselineCoverage(BASELINE, BASELINE).failures).toEqual([])
    expect(gateCompleteness(2, 2, true).some((line) => line.includes("бюджет"))).toBe(true)
    expect(gateRunScopeFailures(2, 2, true, BASELINE, BASELINE).failures.some((line) => line.includes("бюджет"))).toBe(
      true,
    )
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
