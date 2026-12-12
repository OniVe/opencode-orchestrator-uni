/**
 * W9b benchmark: pure helpers of `eval/w9b.ts` without live models.
 *
 * Covered: prompt contract replacement, JSONL text/sessionID parsing, JSON
 * findings extraction, union of kit roles with sums, clean-case metrics
 * (recall N/A, false positives), MAJOR/BLOCKER severity from baseline JSON and
 * kit SGR reports, separate clean/defect aggregates, budget stop and the
 * `результаты:` line parser.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { DefectKey } from "../eval/matcher"
import { latestResultsDir } from "../eval/recompute"
import { makeRunId, runTagDigest, sanitizeRunTag } from "../eval/run"
import {
  baselineMajorFindings,
  baselinePrompt,
  type ComparisonRow,
  type ConditionMetrics,
  compareMetrics,
  countMajorFindings,
  extractFindings,
  extractKitRuns,
  kitCellMetrics,
  kitRoleTimeoutMs,
  kitRunOk,
  majorFindingsFromReport,
  mergeKitRunJson,
  parseKitResultsDir,
  parseW9bStream,
  remainingBudget,
  shouldStopForBudget,
  summarizeRows,
  unionKitRuns,
  W9B_REPORT_CONTRACT,
  wrapperRunId,
} from "../eval/w9b"
import {
  analyzeComparisons,
  bootstrapMeanCI,
  h1Verdict,
  h2Verdict,
  h3Verdict,
  loadComparisonDocs,
  resolveComparisonPaths,
  spreadStats,
  wilcoxonSignedRank,
} from "../eval/w9b-analyze"
import { loadSchemas } from "../lib/tools"

function metrics(overrides: Partial<ConditionMetrics> = {}): ConditionMetrics {
  return {
    recall: 1,
    recallMajor: 1,
    costUsd: 0.1,
    durationMs: 1000,
    valid: true,
    findings: 2,
    findingsMajor: 1,
    falsePositives: null,
    filesModified: false,
    ...overrides,
  }
}

const tempRoots: string[] = []

afterAll(async () => {
  await Promise.all(tempRoots.map((root) => rm(root, { recursive: true, force: true })))
})

async function tempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "w9b-analyze-"))
  tempRoots.push(root)
  return root
}

function row(
  caseId: string,
  repeat: number,
  clean: boolean,
  kit: ConditionMetrics | null,
  baseline: ConditionMetrics | null,
): ComparisonRow {
  return { case: caseId, repeat, clean, kit, baseline, delta: null }
}

async function writeComparison(
  root: string,
  name: string,
  rows: ComparisonRow[],
  options: {
    model?: string
    cases?: string[]
    cleanCases?: string[]
    repeats?: number
    isolation?: unknown
    kit?: unknown
  } = {},
): Promise<string> {
  const dir = path.join(root, name)
  await mkdir(dir, { recursive: true })
  const doc = {
    harness: "eval/w9b.ts",
    version: 2,
    tag: name,
    model: options.model ?? "deepseek/deepseek-flash",
    cases: options.cases ?? [...new Set(rows.map((entry) => entry.case))],
    cleanCases: options.cleanCases ?? [],
    repeats: options.repeats ?? rows.length,
    conditions: ["kit", "baseline"],
    isolation: options.isolation ?? {
      kit: { pluginRef: "file:///kit", pluginPath: "C:\\kit" },
      baseline: { runs: rows.length, isolatedRuns: rows.length },
    },
    ...(options.kit === undefined ? {} : { kit: options.kit }),
    budgetExceeded: false,
    comparison: { rows },
  }
  await writeFile(path.join(dir, "comparison.json"), JSON.stringify(doc, null, 2), "utf8")
  return dir
}

describe("w9b prompt", () => {
  test("replaces the final report-contract paragraph, keeps the assignment and leaves markerless text alone", () => {
    const original = [
      "# Аудит кейса `demo`",
      "",
      "Контекст: учебный модуль, менять файлы нельзя.",
      "",
      "Контракт отчёта: SGR (краткое резюме + один блок ```json по схеме роли).",
      "",
    ].join("\n")
    const prompt = baselinePrompt(original)
    expect(prompt).toBe(
      ["# Аудит кейса `demo`", "", "Контекст: учебный модуль, менять файлы нельзя.", "", W9B_REPORT_CONTRACT, ""].join(
        "\n",
      ),
    )
    expect(prompt).not.toContain("SGR")
    expect(prompt).toContain("```json")
    expect(prompt).toContain("Не изменяй файлы кейса")

    const markerless = "# no contract\n\nbody\n"
    expect(baselinePrompt(markerless)).toBe(markerless)
  })
})

describe("w9b JSONL stream", () => {
  test("collects sessionID/text parts and survives non-JSONL stdout", () => {
    const stdout = [
      '{"sessionID":"ses_first","type":"text","part":{"type":"text","text":"первый"}}',
      "not json at all",
      '{"sessionID":"ses_second","type":"step-start","part":{"type":"step-start"}}',
      '{"sessionID":"ses_second","type":"text","part":{"type":"text","text":"второй"}}',
      '{"type":"error","error":{"message":"boom"}}',
    ].join("\n")
    const parsed = parseW9bStream(stdout)
    expect(parsed.sessionID).toBe("ses_first")
    expect(parsed.text).toBe("первый\nвторой")
    expect(parsed.events).toBe(4)
    expect(parsed.errors).toEqual(["boom"])

    const plain = parseW9bStream("plain text\nanother line")
    expect(plain.events).toBe(0)
    expect(plain.sessionID).toBeNull()
    expect(plain.text).toBe("")
  })
})

describe("w9b JSON findings", () => {
  test("parses an array and an object with findings, keeping missing fields null", () => {
    const arrayText = [
      "Отчёт.",
      "```json",
      '[{"file":"a.ts","line":3,"severity":"MAJOR","title":"t","evidence":"e"}]',
      "```",
    ].join("\n")
    expect(extractFindings(arrayText)).toEqual({
      findingsParsed: true,
      findings: [{ file: "a.ts", line: 3, severity: "MAJOR", title: "t", evidence: "e" }],
    })

    const objectText = [
      "```json",
      '{"findings":[{"file":"a.ts","line":"7","severity":"MINOR","title":"t"}]}',
      "```",
    ].join("\n")
    const parsed = extractFindings(objectText)
    expect(parsed.findingsParsed).toBe(true)
    expect(parsed.findings).toEqual([{ file: "a.ts", line: 7, severity: "MINOR", title: "t", evidence: null }])
  })

  test("uses the last JSON block and reports broken or missing blocks", () => {
    const lastWins = ["```json", "[]", "```", "```json", '{"findings":[]}', "```"].join("\n")
    expect(extractFindings(lastWins)).toEqual({ findingsParsed: true, findings: [] })

    const broken = ["```json", "{oops", "```"].join("\n")
    expect(extractFindings(broken)).toEqual({ findingsParsed: false, findings: [] })
    expect(extractFindings("no block")).toEqual({ findingsParsed: false, findings: [] })
    expect(extractFindings('```json\n{"other":[]}\n```')).toEqual({ findingsParsed: false, findings: [] })
  })
})

const defects: DefectKey[] = [
  { id: "A", severity: "MAJOR", signatures: [] },
  { id: "B", severity: "MAJOR", signatures: [] },
  { id: "C", severity: "MINOR", signatures: [] },
]

describe("w9b comparison", () => {
  test("defect case: unions role findings, sums cost/duration and stays backward compatible", () => {
    const union = unionKitRuns(
      [
        {
          reportValid: true,
          costUsd: 0.01,
          durationMs: 1000,
          findings: 2,
          findingsMajor: 1,
          matched: ["A"],
          missed: ["B", "C"],
          filesModified: false,
        },
        {
          reportValid: false,
          costUsd: 0.02,
          durationMs: 2000,
          findings: 3,
          findingsMajor: 1,
          matched: ["B"],
          missed: ["A", "C"],
          filesModified: true,
        },
      ],
      defects,
    )
    expect(union.matched).toEqual(["A", "B"])
    expect(union.missed).toEqual(["C"])
    expect(union.missedMajor).toEqual([])
    expect(union.recall).toBe(0.67)
    expect(union.recallMajor).toBe(1)
    expect(union.findingsMajor).toBe(2)
    expect(union.falsePositives).toBeNull()
    expect(union.costUsd).toBeCloseTo(0.03, 10)
    expect(union.durationMs).toBe(3000)
    expect(union.findings).toBe(5)
    expect(union.valid).toBe(false)
    expect(union.filesModified).toBe(true)
  })

  test("clean case: recall is null and false positives are the MAJOR/BLOCKER count", () => {
    const clean = unionKitRuns(
      [
        { reportValid: true, costUsd: 0.01, durationMs: 1000, findings: 5, findingsMajor: 2, matched: [] },
        { reportValid: true, costUsd: 0.02, durationMs: 2000, findings: 6, findingsMajor: 1, matched: [] },
      ],
      [],
    )
    expect(clean.recall).toBeNull()
    expect(clean.recallMajor).toBeNull()
    expect(clean.findingsMajor).toBe(3)
    expect(clean.falsePositives).toBe(3)
    expect(clean.findings).toBe(11)

    const unknown = unionKitRuns(
      [{ reportValid: true, costUsd: null, durationMs: 0, findings: 1, findingsMajor: null, matched: [] }],
      [],
    )
    expect(unknown.findingsMajor).toBeNull()
    expect(unknown.falsePositives).toBeNull()
  })

  test("baseline severity: MAJOR and BLOCKER count, MINOR/NIT do not", () => {
    const parsed = extractFindings(
      '```json\n[{"severity":"MAJOR"},{"severity":"MINOR"},{"severity":"BLOCKER"},{"severity":null}]\n```',
    )
    expect(parsed.findingsParsed).toBe(true)
    expect(countMajorFindings(parsed.findings)).toBe(2)
    expect(countMajorFindings([])).toBe(0)
  })

  test("kit severity comes from the SGR report and an invalid report is marked unknown", async () => {
    const schemas = await loadSchemas()
    const report = {
      schema: "empiric/v1",
      verdict: "ready",
      claims_checked: [],
      modes_measured: [],
      self_check: [],
      findings: [
        { id: "M1", severity: "MAJOR", location: "a.ts:1", mechanism: "m", evidence: "e", fix: "f" },
        { id: "M2", severity: "MINOR", location: "a.ts:2", mechanism: "m", evidence: "e", fix: "f" },
        { id: "M3", severity: "NIT", location: "a.ts:3", mechanism: "m", evidence: "e", fix: "f" },
      ],
      contract_gaps: [],
      not_verified: [],
    }
    const text = `отчёт\n\`\`\`json\n${JSON.stringify(report)}\n\`\`\`\n`
    expect(majorFindingsFromReport(text, "empiric", schemas)).toMatchObject({ findingsMajor: 1, valid: true })
    expect(majorFindingsFromReport(text, "invariant", schemas).findingsMajor).toBeNull()
    expect(majorFindingsFromReport("no json block", "empiric", schemas)).toMatchObject({
      findingsMajor: null,
      valid: false,
    })
  })

  test("kit cell validity requires exit 0, no timeout and no error", () => {
    const run = (role: string, overrides: Record<string, unknown> = {}) => ({
      case: "c",
      role,
      repeat: 1,
      reportValid: true,
      exitCode: 0,
      costUsd: 0.01,
      durationMs: 1,
      findings: 1,
      matched: [],
      missed: [],
      ...overrides,
    })
    const timedOut = extractKitRuns({ runs: [run("empiric", { timedOut: true, exitCode: 1 }), run("invariant")] })
    expect(timedOut[0]).toMatchObject({ timedOut: true, exitCode: 1 })
    expect(kitCellMetrics(timedOut, "c", 1, { defects: [] }, true)?.valid).toBe(false)

    const failed = extractKitRuns({ runs: [run("empiric", { exitCode: 1 }), run("invariant")] })
    expect(kitCellMetrics(failed, "c", 1, { defects: [] }, true)?.valid).toBe(false)

    const errored = extractKitRuns({ runs: [run("empiric", { error: "agent error: boom" }), run("invariant")] })
    expect(kitCellMetrics(errored, "c", 1, { defects: [] }, true)?.valid).toBe(false)

    const ok = extractKitRuns({ runs: [run("empiric"), run("invariant")] })
    expect(kitCellMetrics(ok, "c", 1, { defects: [] }, true)?.valid).toBe(true)
  })

  test("unknown cost stays null instead of zero in unions and totals", () => {
    const union = unionKitRuns(
      [
        { reportValid: true, costUsd: 0.01, durationMs: 1, findings: 1, matched: [] },
        { reportValid: true, costUsd: null, durationMs: 1, findings: 1, matched: [] },
      ],
      defects,
    )
    expect(union.costUsd).toBeNull()
    expect(union.costKnown).toBe(false)

    const rows = [
      row("d", 1, false, metrics({ recall: 0.5, costUsd: null }), metrics({ recall: 0.2 })),
      row("d", 2, false, metrics({ recall: 1, costUsd: 0.2 }), metrics({ recall: 0.4 })),
    ]
    const totals = summarizeRows(rows, "kit")
    expect(totals.costUsd).toBeNull()
    expect(totals.costKnown).toBe(false)
    expect(totals.cells).toBe(2)
  })

  test("invalid cells are excluded from comparison totals", () => {
    const rows = [
      row(
        "d",
        1,
        false,
        metrics({ valid: false, recall: 1, findings: 9, findingsMajor: 9, costUsd: 0.5 }),
        metrics({}),
      ),
      row("d", 2, false, metrics({ recall: 0.5, findings: 2, findingsMajor: 1, costUsd: 0.1 }), metrics({})),
    ]
    const totals = summarizeRows(rows, "kit")
    expect(totals).toMatchObject({ cells: 1, rawCells: 2, invalidCells: 1, findings: 2, recall: 0.5 })
    expect(totals.costUsd).toBeCloseTo(0.1, 10)
    expect(totals.validCells).toBe(1)
  })

  test("unknown baseline severity invalidates FP instead of counting as zero", () => {
    const unknown = baselineMajorFindings(extractFindings('```json\n[{"severity":"HIGH"}]\n```'))
    expect(unknown).toEqual({ findingsMajor: null, findingsMajorValid: false })
    const missing = baselineMajorFindings(extractFindings('```json\n[{"severity":null}]\n```'))
    expect(missing).toEqual({ findingsMajor: null, findingsMajorValid: false })
    const known = baselineMajorFindings(
      extractFindings('```json\n[{"severity":"MAJOR"},{"severity":"MINOR"},{"severity":"BLOCKER"}]\n```'),
    )
    expect(known).toEqual({ findingsMajor: 2, findingsMajorValid: true })
  })

  test("deltas are numeric for defect cases and null for clean recall", () => {
    const defect = compareMetrics(
      metrics({ recall: 1, recallMajor: 1, findingsMajor: 2 }),
      metrics({ recall: 0.5, recallMajor: 0.5, findingsMajor: 1 }),
    )
    expect(defect).toMatchObject({ recall: 0.5, recallMajor: 0.5, findingsMajor: 1, falsePositives: null })
    expect(defect?.costUsd).toBeCloseTo(0, 10)

    const clean = compareMetrics(
      metrics({ recall: null, recallMajor: null, findingsMajor: 3, falsePositives: 3 }),
      metrics({ recall: null, recallMajor: null, findingsMajor: 1, falsePositives: 1 }),
    )
    expect(clean?.recall).toBeNull()
    expect(clean?.recallMajor).toBeNull()
    expect(clean?.falsePositives).toBe(2)
    expect(clean?.findingsMajor).toBe(2)
    expect(compareMetrics(null, null)).toBeNull()
  })

  test("aggregates average recall only over defect cells and FP only over clean cells", () => {
    const rows: ComparisonRow[] = [
      {
        case: "defect",
        repeat: 1,
        clean: false,
        kit: metrics({ recall: 1, recallMajor: 1, findingsMajor: 2 }),
        baseline: metrics({ recall: 0.5, recallMajor: 0.5, findingsMajor: 1 }),
        delta: null,
      },
      {
        case: "clean",
        repeat: 1,
        clean: true,
        kit: metrics({ recall: null, recallMajor: null, findings: 5, findingsMajor: 3, falsePositives: 3 }),
        baseline: metrics({ recall: null, recallMajor: null, findings: 0, findingsMajor: 1, falsePositives: 1 }),
        delta: null,
      },
    ]
    const kit = summarizeRows(rows, "kit")
    expect(kit.recall).toBe(1)
    expect(kit.recallCells).toBe(1)
    expect(kit.falsePositives).toBe(3)
    expect(kit.falsePositiveCells).toBe(1)
    expect(kit.findingsMajor).toBe(5)
    expect(kit.findings).toBe(7)

    const baseline = summarizeRows(rows, "baseline")
    expect(baseline.recall).toBe(0.5)
    expect(baseline.recallCells).toBe(1)
    expect(baseline.falsePositives).toBe(1)
    expect(baseline.falsePositiveCells).toBe(1)
  })
})

describe("w9b analyze", () => {
  test("groups by model/case, averages repeats and keeps clean/defect deltas separate", async () => {
    const root = await tempRoot()
    const d1 = await writeComparison(
      root,
      "w9b-confirm-d1",
      [
        row(
          "d1",
          1,
          false,
          metrics({ recall: 0.5, costUsd: 0.1 }),
          metrics({ recall: 0.2, costUsd: 0.05, findingsMajor: 0 }),
        ),
        row(
          "d1",
          2,
          false,
          metrics({ recall: 1, costUsd: 0.3 }),
          metrics({ recall: 0.4, costUsd: 0.15, findingsMajor: 0 }),
        ),
      ],
      { cases: ["d1"] },
    )
    const c1 = await writeComparison(
      root,
      "w9b-confirm-c1",
      [
        row(
          "c1",
          1,
          true,
          metrics({ recall: null, recallMajor: null, findings: 5, findingsMajor: 2, falsePositives: 2, costUsd: 0.1 }),
          metrics({ recall: null, recallMajor: null, findings: 0, findingsMajor: 1, falsePositives: 1, costUsd: 0.02 }),
        ),
        row(
          "c1",
          2,
          true,
          metrics({ recall: null, recallMajor: null, findings: 3, findingsMajor: 0, falsePositives: 0, costUsd: 0.1 }),
          metrics({ recall: null, recallMajor: null, findings: 0, findingsMajor: 1, falsePositives: 1, costUsd: 0.02 }),
        ),
      ],
      { cases: ["c1"], cleanCases: ["c1"] },
    )
    const d3pro = await writeComparison(
      root,
      "w9b-confirm-d3pro",
      [row("d3", 1, false, metrics({ recall: 0.6 }), metrics({ recall: 0.3 }))],
      { model: "deepseek/deepseek-v4-pro", cases: ["d3"] },
    )
    const paths = await resolveComparisonPaths({ results: [c1, d1, d3pro] })
    expect(paths).toHaveLength(3)
    const loaded = await loadComparisonDocs(paths)
    expect(loaded.issues).toEqual([])
    const analysis = analyzeComparisons(loaded.docs)
    expect(analysis.models).toHaveLength(2)
    const model = analysis.models.find((entry) => entry.label === "flash")!
    expect(model.primary).toBe(true)
    const secondary = analysis.models.find((entry) => entry.label === "v4-pro")!
    expect(secondary.primary).toBe(false)
    expect(secondary.h1.n).toBe(1)
    expect(secondary.cases[0]!.delta?.recall).toBe(0.3)
    expect(model.h0.status).toBe("pass")
    expect(model.h1.status).toBe("pass")
    expect(model.h3.status).toBe("pass")
    expect(analysis.invalid).toEqual([])

    const defect = model.cases.find((entry) => entry.case === "d1")!
    expect(defect.kit.recall).toBe(0.75)
    expect(defect.baseline.recall).toBe(0.3)
    expect(defect.delta?.recall).toBe(0.45)
    expect(defect.kit.costUsd).toBeCloseTo(0.2, 6)
    expect(defect.delta?.costUsd).toBeCloseTo(0.1, 6)
    expect(defect.delta?.falsePositives).toBeNull()

    const clean = model.cases.find((entry) => entry.case === "c1")!
    expect(clean.kit.recall).toBeNull()
    expect(clean.baseline.recall).toBeNull()
    expect(clean.kit.falsePositives).toBe(1)
    expect(clean.baseline.falsePositives).toBe(1)
    expect(clean.delta?.falsePositives).toBe(0)
    expect(clean.delta?.recall).toBeNull()
  })

  test("tag-prefix matches inside run-id dirs and skips dirs without comparison.json", async () => {
    const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`
    const prefix = `w9b-confirm-test-${suffix}`
    const resultsDir = path.resolve(import.meta.dir, "..", "eval", "results")
    const matching = await writeComparison(
      resultsDir,
      `w9b-20261211-000000-${prefix}-case`,
      [row("prefix-case", 1, false, metrics({ recall: 0.5 }), metrics({ recall: 0.2 }))],
      { cases: ["prefix-case"] },
    )
    const missing = path.join(resultsDir, `w9b-20261211-000000-${prefix}-missing`)
    await mkdir(missing, { recursive: true })
    const other = await writeComparison(resultsDir, `w9b-pilot-${suffix}`, [], { cases: ["pilot"] })
    try {
      const paths = await resolveComparisonPaths({ tagPrefix: prefix })
      expect(paths).toEqual([path.join(matching, "comparison.json")])
      expect(paths).not.toContain(path.join(other, "comparison.json"))
      expect(paths).not.toContain(path.join(missing, "comparison.json"))
    } finally {
      await Promise.all([matching, missing, other].map((directory) => rm(directory, { recursive: true, force: true })))
    }
  })

  test("excludes invalid runs from means and lists them with reasons", async () => {
    const root = await tempRoot()
    const d2 = await writeComparison(
      root,
      "w9b-confirm-d2",
      [
        row("d2", 1, false, metrics({ recall: 0.8 }), metrics({ recall: 0.5 })),
        row("d2", 2, false, metrics({ recall: 0.9, valid: false }), metrics({ recall: 0.6 })),
      ],
      { cases: ["d2"] },
    )
    const c2 = await writeComparison(
      root,
      "w9b-confirm-c2",
      [
        row(
          "c2",
          1,
          true,
          metrics({ recall: null, recallMajor: null, findings: 4, findingsMajor: null, falsePositives: null }),
          metrics({ recall: null, recallMajor: null, findings: 0, findingsMajor: 0, falsePositives: 0 }),
        ),
      ],
      { cases: ["c2"], cleanCases: ["c2"], repeats: 2 },
    )
    const bad = path.join(root, "w9b-confirm-bad")
    await mkdir(bad, { recursive: true })
    await writeFile(path.join(bad, "comparison.json"), JSON.stringify({ version: 1 }), "utf8")

    const loaded = await loadComparisonDocs(await resolveComparisonPaths({ results: [d2, c2, bad] }))
    expect(loaded.docs).toHaveLength(2)
    expect(loaded.issues).toHaveLength(1)
    const analysis = analyzeComparisons(loaded.docs, loaded.issues)
    const defect = analysis.models[0]!.cases.find((entry) => entry.case === "d2")!
    expect(defect.kit.n).toBe(1)
    expect(defect.baseline.n).toBe(2)
    expect(defect.kit.recall).toBe(0.8)
    expect(
      analysis.invalid.some(
        (issue) =>
          issue.case === "d2" && issue.repeat === 2 && issue.side === "kit" && issue.reason === "reportValid=false",
      ),
    ).toBe(true)

    const clean = analysis.models[0]!.cases.find((entry) => entry.case === "c2")!
    expect(clean.kit.n).toBe(0)
    expect(clean.baseline.n).toBe(1)
    expect(clean.delta).toBeNull()
    expect(
      analysis.invalid.some(
        (issue) => issue.case === "c2" && issue.side === "kit" && (issue.reason ?? "").includes("findingsMajor"),
      ),
    ).toBe(true)
    expect(analysis.invalid.some((issue) => issue.reason.includes("unsupported version"))).toBe(true)
    expect(
      analysis.invalid.some((issue) => issue.case === "c2" && issue.repeat === 2 && issue.reason === "missing repeat"),
    ).toBe(true)
  })

  test("bootstrap is deterministic, seeded and contains the mean", () => {
    const values = [0.1, 0.2, 0.3]
    const first = bootstrapMeanCI(values)!
    const second = bootstrapMeanCI(values)!
    expect(first).toEqual(second)
    expect(first.mean).toBeCloseTo(0.2, 10)
    expect(first.seed).toBe(20261211)
    expect(first.resamples).toBe(10000)
    expect(first.low).toBeLessThanOrEqual(first.mean)
    expect(first.high).toBeGreaterThanOrEqual(first.mean)
  })

  test("Wilcoxon is exact for n≤10 and normal-approximate above it", () => {
    const exact = wilcoxonSignedRank([1, 2, 3, 4, 5])
    expect(exact).toMatchObject({ n: 5, wPlus: 15, wMinus: 0, method: "exact" })
    expect(exact.p).toBeCloseTo(0.0625, 10)

    const normal = wilcoxonSignedRank([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(normal.method).toBe("normal")
    expect(normal.p).toBeLessThan(0.01)

    expect(wilcoxonSignedRank([0, 0])).toMatchObject({ n: 0, p: 1 })
  })

  test("H1/H2/H3 verdicts follow the frozen thresholds", () => {
    expect(h1Verdict([0.2, 0.3, 0.15, 0.25]).status).toBe("pass")
    expect(h1Verdict([0.05, 0.02]).status).toBe("fail")
    expect(h1Verdict([]).status).toBe("insufficient")

    expect(h2Verdict([1, 2], [0.2, 0.3]).status).toBe("pass")
    expect(h2Verdict([3, 3], [0.2, 0.2]).status).toBe("fail")
    expect(h2Verdict([], []).status).toBe("insufficient")

    const h3Pass = h3Verdict([0, 1], [1, 1])
    expect(h3Pass.status).toBe("pass")
    expect(h3Pass.meanDelta).toBe(-0.5)
    expect(h3Pass.ci).not.toBeNull()
    expect(h3Pass.wilcoxon?.n).toBe(1)
    expect(h3Pass.effectSize).not.toBeNull()
    expect(h3Verdict([3, 3], [1, 1]).status).toBe("fail")
    expect(h3Verdict([], []).status).toBe("insufficient")
  })

  test("H1/H2/H3 thresholds sit exactly on their frozen boundaries", () => {
    const h1Edge = h1Verdict([0.1, 0.1])
    expect(h1Edge.meanDelta).toBeCloseTo(0.1, 10)
    expect(h1Edge.status).toBe("pass")

    // mean > 0.10, но CI low = 0: pass требует строго ci.low > 0.
    const h1CiZero = h1Verdict([0, 0.3, 0.3])
    expect(h1CiZero.meanDelta).toBeCloseTo(0.2, 10)
    expect(h1CiZero.ci?.low).toBe(0)
    expect(h1CiZero.status).toBe("fail")

    expect(h2Verdict([9], [1]).status).toBe("pass")
    expect(h2Verdict([10], [1]).status).toBe("pass")
    expect(h2Verdict([10.01], [1]).status).toBe("fail")

    expect(h3Verdict([1.5], [1]).status).toBe("pass")
    expect(h3Verdict([1.51], [1]).status).toBe("fail")
  })

  test("H0 fails on zero baseline runs and an incomplete kit plan", async () => {
    const root = await tempRoot()
    const zero = await writeComparison(root, "w9b-confirm-h0-zero", [row("h0", 1, false, metrics(), metrics())], {
      cases: ["h0"],
      repeats: 1,
      isolation: { kit: { pluginRef: "file:///kit" }, baseline: { runs: 0, isolatedRuns: 0 } },
    })
    const partial = await writeComparison(root, "w9b-confirm-h0-partial", [row("h0", 1, false, metrics(), metrics())], {
      cases: ["h0"],
      repeats: 1,
      kit: { plannedRuns: 2, executedRuns: 1 },
    })
    const ok = await writeComparison(root, "w9b-confirm-h0-ok", [row("h0", 1, false, metrics(), metrics())], {
      cases: ["h0"],
      repeats: 1,
      kit: { plannedRuns: 2, executedRuns: 2 },
    })

    const zeroAnalysis = analyzeComparisons((await loadComparisonDocs([path.join(zero, "comparison.json")])).docs)
    expect(zeroAnalysis.models[0]!.h0.status).toBe("fail")
    expect(zeroAnalysis.models[0]!.h0.failures.some((failure) => failure.includes("baseline"))).toBe(true)

    const partialAnalysis = analyzeComparisons((await loadComparisonDocs([path.join(partial, "comparison.json")])).docs)
    expect(partialAnalysis.models[0]!.h0.status).toBe("fail")
    expect(partialAnalysis.models[0]!.h0.failures.some((failure) => failure.includes("kit runs 1/2"))).toBe(true)

    const okAnalysis = analyzeComparisons((await loadComparisonDocs([path.join(ok, "comparison.json")])).docs)
    expect(okAnalysis.models[0]!.h0).toMatchObject({ status: "pass", failures: [] })
  })

  test("latest run dir skips W9b artifacts and dirs without run.json", async () => {
    const root = await tempRoot()
    const run = path.join(root, "20260101-000000")
    await mkdir(run, { recursive: true })
    await writeFile(path.join(run, "run.json"), "{}", "utf8")
    const w9b = path.join(root, "20260102-000000-w9b-confirm")
    await mkdir(w9b, { recursive: true })
    await writeFile(path.join(w9b, "comparison.json"), "{}", "utf8")
    const analysis = path.join(root, "w9b-analysis")
    await mkdir(analysis, { recursive: true })
    await writeFile(path.join(analysis, "analysis.json"), "{}", "utf8")

    expect(await latestResultsDir(root)).toBe(run)
    const empty = await tempRoot()
    await expect(latestResultsDir(empty)).rejects.toThrow()
  })

  test("duplicate repeats are ignored by default and become samples with the flag", async () => {
    const root = await tempRoot()
    const dirs: string[] = []
    for (let index = 1; index <= 3; index += 1) {
      dirs.push(
        await writeComparison(
          root,
          `w9b-confirm-dup-${index}`,
          [
            row(
              "dup",
              1,
              false,
              metrics({ recall: 0.2 * index, costUsd: 0.1 }),
              metrics({ recall: 0.1 * index, costUsd: 0.05 }),
            ),
          ],
          { cases: ["dup"] },
        ),
      )
    }
    const loaded = await loadComparisonDocs(await resolveComparisonPaths({ results: dirs }))
    const ignored = analyzeComparisons(loaded.docs, loaded.issues)
    const ignoredCase = ignored.models[0]!.cases[0]!
    expect(ignored.allowDuplicateRepeats).toBe(false)
    expect(ignoredCase.cells).toBe(1)
    expect(ignoredCase.kit.n).toBe(1)
    expect(ignored.invalid.some((issue) => issue.reason.includes("duplicate repeat ignored"))).toBe(true)

    const allowed = analyzeComparisons(loaded.docs, loaded.issues, { allowDuplicateRepeats: true })
    const allowedCase = allowed.models[0]!.cases[0]!
    expect(allowed.allowDuplicateRepeats).toBe(true)
    expect(allowedCase.cells).toBe(3)
    expect(allowedCase.kit.n).toBe(3)
    expect(allowedCase.baseline.n).toBe(3)
    expect(allowedCase.sampleLabels).toEqual(["r1#1", "r1#2", "r1#3"])
    expect(allowedCase.kit.recall).toBeCloseTo(0.4, 10)
    expect(allowedCase.baseline.recall).toBeCloseTo(0.2, 10)
    expect(allowedCase.delta?.recall).toBeCloseTo(0.2, 10)
    expect(allowed.models[0]!.h1.n).toBe(1)
    expect(allowed.models[0]!.samples).toEqual({ cells: 3, kit: 3, baseline: 3 })
    expect(allowed.invalid.some((issue) => issue.reason.includes("duplicate repeat ignored"))).toBe(false)
  })

  test("two duplicate documents give two samples; H4 IQR uses samples and missing repeat is still reported", async () => {
    const root = await tempRoot()
    const dirs: string[] = []
    for (const [index, recall] of [0.3, 0.5].entries()) {
      dirs.push(
        await writeComparison(
          root,
          `w9b-confirm-two-${index + 1}`,
          [row("two", 1, false, metrics({ recall }), metrics({ recall: 0.1 }))],
          { cases: ["two"] },
        ),
      )
    }
    const loaded = await loadComparisonDocs(await resolveComparisonPaths({ results: dirs }))
    const analysis = analyzeComparisons(loaded.docs, loaded.issues, { allowDuplicateRepeats: true })
    const model = analysis.models[0]!
    const caseAnalysis = model.cases[0]!
    expect(caseAnalysis.cells).toBe(2)
    expect(caseAnalysis.sampleLabels).toEqual(["r1#1", "r1#2"])
    expect(caseAnalysis.delta?.recall).toBeCloseTo(0.3, 10)
    expect(model.h1.n).toBe(1)
    expect(model.h1.meanDelta).toBeCloseTo(0.3, 10)
    expect(model.h1.ci?.mean).toBeCloseTo(0.3, 10)
    expect(model.h4.defect.n).toBe(2)
    expect(model.h4.defect.iqr).toBeCloseTo(0.1, 10)
    const spread = spreadStats([0.2, 0.4])
    expect(spread).toMatchObject({ n: 2, min: 0.2, max: 0.4 })
    expect(spread.iqr).toBeCloseTo(0.1, 10)

    const partialRoot = await tempRoot()
    const partial = await writeComparison(
      partialRoot,
      "w9b-confirm-partial",
      [row("partial", 1, false, metrics({ recall: 0.4 }), metrics({ recall: 0.2 }))],
      { cases: ["partial"], repeats: 3 },
    )
    const partialLoaded = await loadComparisonDocs(await resolveComparisonPaths({ results: [partial] }))
    const partialAnalysis = analyzeComparisons(partialLoaded.docs, partialLoaded.issues, {
      allowDuplicateRepeats: true,
    })
    expect(partialAnalysis.models[0]!.cases[0]!.cells).toBe(1)
    expect(
      partialAnalysis.invalid.some(
        (issue) => issue.case === "partial" && issue.repeat === 2 && issue.reason === "missing repeat",
      ),
    ).toBe(true)
    expect(
      partialAnalysis.invalid.some(
        (issue) => issue.case === "partial" && issue.repeat === 3 && issue.reason === "missing repeat",
      ),
    ).toBe(true)
  })
})

describe("w9b run id", () => {
  test("sanitizes tags and isolates parallel run directories", () => {
    expect(sanitizeRunTag(" W9b Confirm 2026/12/11!!! ")).toBe("w9b-confirm-2026-12-11")
    expect(sanitizeRunTag("A__B  C")).toBe("a-b-c")
    expect(sanitizeRunTag("---")).toBe("")
    expect(sanitizeRunTag("a".repeat(60))).toMatch(/^a{40}-[0-9a-f]{8}$/)

    expect(makeRunId("20261211-111005", "same-tag")).toBe("20261211-111005-same-tag")
    expect(makeRunId("20261211-111005", "")).toBe("20261211-111005")
    const ids = ["w1", "w2", "w3", "w4"].map((tag) => makeRunId("20261211-111005", tag))
    expect(new Set(ids).size).toBe(4)

    expect(wrapperRunId("20261211-111005", "same-a")).toBe("w9b-20261211-111005-same-a")
    expect(wrapperRunId("20261211-111005", "same-b")).toBe("w9b-20261211-111005-same-b")
    expect(wrapperRunId("20261211-111005", "")).toBe("w9b-20261211-111005")
  })

  test("long and non-ASCII tags stay distinct after the 40-char prefix", () => {
    const ts = "20261212-101010"
    const empiric = "w9b-kit-w9b-confirm2-flash-normalize-tags-empiric"
    const invariant = "w9b-kit-w9b-confirm2-flash-normalize-tags-invariant"
    expect(sanitizeRunTag(empiric)).toMatch(/^w9b-kit-w9b-confirm2-flash-normalize-tag-[0-9a-f]{8}$/)
    expect(sanitizeRunTag(empiric)).not.toBe(sanitizeRunTag(invariant))
    expect(makeRunId(ts, empiric)).not.toBe(makeRunId(ts, invariant))
    expect(wrapperRunId(ts, empiric)).not.toBe(wrapperRunId(ts, invariant))

    const s1 = "w9b-confirm2-flash-normalize-tags-clean-s1"
    const s2 = "w9b-confirm2-flash-normalize-tags-clean-s2"
    expect(makeRunId(ts, s1)).not.toBe(makeRunId(ts, s2))

    const ru1 = "подтверждение-флеш-нормализация-тегов-чистый-образец-один"
    const ru2 = "подтверждение-флеш-нормализация-тегов-чистый-образец-два"
    expect(makeRunId(ts, ru1)).toBe(`${ts}-${runTagDigest(ru1)}`)
    expect(makeRunId(ts, ru1)).not.toBe(makeRunId(ts, ru2))
    expect(wrapperRunId(ts, ru1)).not.toBe(wrapperRunId(ts, ru2))
  })
})

describe("w9b kit process merge", () => {
  test("merges both role run.json files, sums totals and drops duplicate case::role::repeat", () => {
    const empiric = {
      provenance: { commit: "first" },
      runs: [
        { case: "c", role: "empiric", repeat: 1 },
        { case: "c", role: "empiric", repeat: 2 },
      ],
      totals: {
        runs: 2,
        costUsd: 0.1,
        tokensInput: 10,
        tokensOutput: 20,
        validReports: 2,
        budgetLimitUsd: 0.5,
        budgetExceeded: false,
      },
    }
    const invariant = {
      provenance: { commit: "second" },
      runs: [
        { case: "c", role: "invariant", repeat: 1 },
        { case: "c", role: "invariant", repeat: 2 },
        { case: "c", role: "empiric", repeat: 1 },
      ],
      totals: {
        runs: 3,
        costUsd: 0.2,
        tokensInput: 30,
        tokensOutput: 40,
        validReports: 2,
        budgetLimitUsd: 0.5,
        budgetExceeded: false,
      },
    }
    const merged = mergeKitRunJson(
      [
        { role: "empiric", runJson: empiric },
        { role: "invariant", runJson: invariant },
      ],
      4,
    )
    expect(merged.runs).toHaveLength(4)
    expect(merged.roles).toEqual(["empiric", "invariant"])
    expect(merged.provenance).toEqual({ commit: "first" })
    expect(merged.totals).toMatchObject({
      runs: 4,
      executedRuns: 4,
      plannedRuns: 4,
      costUsd: expect.closeTo(0.3, 10),
      tokensInput: 40,
      tokensOutput: 60,
      validReports: 4,
      budgetExceeded: false,
    })
  })

  test("one failed role is recorded without losing the other and invalidates kit", () => {
    const empiric = {
      runs: [{ case: "c", role: "empiric", repeat: 1 }],
      totals: { runs: 1, costUsd: 0.1, tokensInput: 5, tokensOutput: 7, validReports: 1 },
    }
    const merged = mergeKitRunJson(
      [
        { role: "empiric", runJson: empiric },
        { role: "invariant", runJson: null },
      ],
      2,
    )
    expect(merged.runs).toHaveLength(1)
    expect((merged.totals as Record<string, unknown>).executedRuns).toBe(1)
    expect(
      kitRunOk([
        { runJson: empiric, error: null },
        { runJson: null, error: "eval/run.ts rc=127" },
      ]),
    ).toBe(false)
    expect(kitRunOk([{ runJson: empiric, error: null }])).toBe(false)
    expect(
      kitRunOk([
        { runJson: empiric, error: null },
        { runJson: { runs: [] }, error: null },
      ]),
    ).toBe(true)
  })
})

describe("w9b budget and kit results", () => {
  test("stops before exceeding the shared limit and parses the results line", () => {
    expect(shouldStopForBudget(0.99, 1)).toBe(false)
    expect(shouldStopForBudget(1, 1)).toBe(true)
    expect(shouldStopForBudget(1.5, 1)).toBe(true)

    expect(parseKitResultsDir("итог\nрезультаты: C:\\Temp\\eval\\20261211-101010\r\nдальше")).toBe(
      "C:\\Temp\\eval\\20261211-101010",
    )
    expect(parseKitResultsDir("no results line")).toBeNull()
  })

  test("role timeout covers every case and each role gets the remaining budget", () => {
    expect(kitRoleTimeoutMs(2, 3)).toBe(12 * 60 * 1000 * 2 * 3 + 120_000)
    expect(kitRoleTimeoutMs(1, 1)).toBe(12 * 60 * 1000 + 120_000)

    const limit = 0.3
    const role1 = remainingBudget(limit, 0)
    const role2 = remainingBudget(limit, 0.1)
    expect(role1).toBe(0.3)
    expect(role2).toBeCloseTo(0.2, 10)
    expect(remainingBudget(limit, 0.25)).toBeCloseTo(0.05, 10)
    expect(remainingBudget(limit, 0.3)).toBe(0)
    expect(remainingBudget(limit, 0.4)).toBe(0)
  })
})
