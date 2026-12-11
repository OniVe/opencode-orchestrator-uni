/**
 * W9b benchmark: pure helpers of `eval/w9b.ts` without live models.
 *
 * Covered: prompt contract replacement, JSONL text/sessionID parsing, JSON
 * findings extraction, union of kit roles with sums, clean-case metrics
 * (recall N/A, false positives), MAJOR/BLOCKER severity from baseline JSON and
 * kit SGR reports, separate clean/defect aggregates, budget stop and the
 * `результаты:` line parser.
 */
import { describe, expect, test } from "bun:test"
import type { DefectKey } from "../eval/matcher"
import {
  baselinePrompt,
  type ComparisonRow,
  type ConditionMetrics,
  compareMetrics,
  countMajorFindings,
  extractFindings,
  majorFindingsFromReport,
  parseKitResultsDir,
  parseW9bStream,
  shouldStopForBudget,
  summarizeRows,
  unionKitRuns,
  W9B_REPORT_CONTRACT,
} from "../eval/w9b"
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
})
