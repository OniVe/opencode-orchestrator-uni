/**
 * W9b benchmark: pure helpers of `eval/w9b.ts` without live models.
 *
 * Covered: prompt contract replacement, JSONL text/sessionID parsing, JSON
 * findings extraction (array/object/broken), union of kit roles with cost and
 * duration sums, the shared budget stop and the `результаты:` line parser.
 */
import { describe, expect, test } from "bun:test"
import type { DefectKey } from "../eval/matcher"
import {
  baselinePrompt,
  compareMetrics,
  extractFindings,
  parseKitResultsDir,
  parseW9bStream,
  shouldStopForBudget,
  unionKitRuns,
  W9B_REPORT_CONTRACT,
} from "../eval/w9b"

describe("w9b prompt", () => {
  test("replaces the final report-contract paragraph and keeps the assignment", () => {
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
  })

  test("a case without the marker is left byte-for-byte", () => {
    const original = "# no contract\n\nbody\n"
    expect(baselinePrompt(original)).toBe(original)
  })
})

describe("w9b JSONL stream", () => {
  test("collects sessionID from the first event and concatenates text parts", () => {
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
  })

  test("non-JSONL stdout yields no events and no crash", () => {
    const parsed = parseW9bStream("plain text\nanother line")
    expect(parsed.events).toBe(0)
    expect(parsed.sessionID).toBeNull()
    expect(parsed.text).toBe("")
  })
})

describe("w9b JSON findings", () => {
  test("parses an array of findings", () => {
    const text = [
      "Отчёт.",
      "```json",
      '[{"file":"a.ts","line":3,"severity":"MAJOR","title":"t","evidence":"e"}]',
      "```",
    ].join("\n")
    expect(extractFindings(text)).toEqual({
      findingsParsed: true,
      findings: [{ file: "a.ts", line: 3, severity: "MAJOR", title: "t", evidence: "e" }],
    })
  })

  test("parses an object with findings and keeps missing fields null", () => {
    const text = ["```json", '{"findings":[{"file":"a.ts","line":"7","severity":"MINOR","title":"t"}]}', "```"].join(
      "\n",
    )
    const parsed = extractFindings(text)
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
  test("unions role findings and sums cost, duration and findings", () => {
    const union = unionKitRuns(
      [
        {
          reportValid: true,
          costUsd: 0.01,
          durationMs: 1000,
          findings: 2,
          matched: ["A"],
          missed: ["B", "C"],
          filesModified: false,
        },
        {
          reportValid: false,
          costUsd: 0.02,
          durationMs: 2000,
          findings: 3,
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
    expect(union.costUsd).toBeCloseTo(0.03, 10)
    expect(union.durationMs).toBe(3000)
    expect(union.findings).toBe(5)
    expect(union.valid).toBe(false)
    expect(union.filesModified).toBe(true)
  })

  test("computes kit-minus-baseline deltas", () => {
    const delta = compareMetrics(
      { recall: 1, recallMajor: 1, costUsd: 0.2, durationMs: 2000, valid: true, findings: 4, filesModified: false },
      {
        recall: 0.5,
        recallMajor: 0.5,
        costUsd: 0.1,
        durationMs: 3000,
        valid: false,
        findings: 2,
        filesModified: true,
      },
    )
    expect(delta).toEqual({
      recall: 0.5,
      recallMajor: 0.5,
      costUsd: expect.closeTo(0.1, 10),
      durationMs: -1000,
      findings: 2,
      valid: 1,
      filesModified: -1,
    })
    expect(compareMetrics(null, null)).toBeNull()
  })
})

describe("w9b budget and kit results", () => {
  test("stops baseline before the run that would exceed the shared limit", () => {
    expect(shouldStopForBudget(0.99, 1)).toBe(false)
    expect(shouldStopForBudget(1, 1)).toBe(true)
    expect(shouldStopForBudget(1.5, 1)).toBe(true)
  })

  test("parses the `результаты:` line of eval/run.ts", () => {
    expect(parseKitResultsDir("итог\nрезультаты: C:\\Temp\\eval\\20261211-101010\r\nдальше")).toBe(
      "C:\\Temp\\eval\\20261211-101010",
    )
    expect(parseKitResultsDir("no results line")).toBeNull()
  })
})
