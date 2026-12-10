/**
 * Unit tests for the report validator: block extraction, the documented JSON
 * Schema subset, the schema-selection pipeline (one negative case per typed
 * code) and the prompt-level warnings.
 */
import { describe, expect, test } from "bun:test"
import {
  checkReport,
  extractJsonBlocks,
  type JsonSchemaNode,
  reportWarnings,
  schemaErrorHint,
  selectReportJson,
  validateValue,
} from "../lib/report-schema"
import { loadSchemas } from "../lib/tools"

const schemas = await loadSchemas()

function fence(body: string): string {
  return ["# Отчёт", "", "```json", body, "```", ""].join("\n")
}

const META_OK = {
  schema: "meta/v1",
  verdict: "pass",
  gate: "pass",
  closing_list: [],
  coverage_gaps: [],
  reports: [{ report: "reports/empiric-r1.md", result: "pass", violations: [] }],
}

describe("fenced block extraction", () => {
  test("reads json blocks in order and ignores other languages", () => {
    const text = ["```ts", "const a = 1", "```", "```json", "{}", "```", "```JSON", '{"a":1}', "```"].join("\n")
    expect(extractJsonBlocks(text)).toEqual(["{}", '{"a":1}'])
  })

  test("handles CRLF and an unterminated block", () => {
    const text = '```json\r\n{ }\r\n```\r\n```json\r\n{ "a": 1 }'
    expect(extractJsonBlocks(text)).toEqual(["{ }"])
  })

  test("an inline mention of the template does not open or swallow the real block", () => {
    const text = ["Один блок ```json по схеме:", "", fence(JSON.stringify(META_OK))].join("\n")
    expect(extractJsonBlocks(text)).toEqual([JSON.stringify(META_OK)])
    const report = checkReport(text, { schemas })
    expect(report).toMatchObject({ valid: true, schema: "meta/v1" })
  })

  test("a fence with trailing prose after the info string does not open a block", () => {
    expect(extractJsonBlocks(["```json extra", '{"a":1}', "```"].join("\n"))).toEqual([])
  })

  test("selects the single block carrying a schema field", () => {
    const text = [fence('{"other":true}'), fence('{"schema":"meta/v1"}')].join("\n")
    const selected = selectReportJson(text)
    expect(selected.ok).toBe(true)
    if (selected.ok) expect(selected.value).toEqual({ schema: "meta/v1" })
  })

  test("E_MULTIPLE_BLOCKS when more than one block carries a schema field", () => {
    const text = [fence('{"schema":"meta/v1"}'), fence('{"schema":"empiric/v1"}')].join("\n")
    const selected = selectReportJson(text)
    expect(selected.ok).toBe(false)
    if (!selected.ok) {
      expect(selected.code).toBe("E_MULTIPLE_BLOCKS")
      expect(selected.message).toContain("2 fenced json blocks")
    }
    const report = checkReport(text, { schemas })
    expect(report).toMatchObject({ valid: false, code: "E_MULTIPLE_BLOCKS" })
    expect(report.hint).toContain("exactly one")
    expect(report.errors).toEqual([])
  })

  test("falls back to the last parsable block without a schema field", () => {
    const text = [fence('{"a":1}'), fence('{"b":2}')].join("\n")
    const selected = selectReportJson(text)
    expect(selected.ok).toBe(true)
    if (selected.ok) expect(selected.value).toEqual({ b: 2 })
  })

  test("E_NO_JSON when there is no json block", () => {
    const report = checkReport("просто текст", { schemas })
    expect(report.valid).toBe(false)
    expect(report.code).toBe("E_NO_JSON")
    expect(report.errors).toEqual([])
    expect(report.message).toContain("fenced")
  })

  test("E_PARSE when no block is valid JSON", () => {
    const report = checkReport(fence('{"a": }'), { schemas })
    expect(report.code).toBe("E_PARSE")
    expect(report.message).toContain("could be parsed")
  })
})

describe("schema selection", () => {
  test("valid report passes", () => {
    const report = checkReport(fence(JSON.stringify(META_OK)), { schemas })
    expect(report).toEqual({ valid: true, schema: "meta/v1", errors: [], warnings: [] })
  })

  test("invariant/v1 findings require evidence", () => {
    const base = {
      schema: "invariant/v1",
      verdict: "ready",
      invariants: [],
      lines_checked: [],
      contract_gaps: [],
      not_verified: [],
    }
    const finding = { id: "M1", severity: "MAJOR", location: "x:1", scenario: "s", consequence: "c", fix: "f" }
    const missing = checkReport(fence(JSON.stringify({ ...base, findings: [finding] })), { schemas })
    expect(missing.code).toBe("E_INVALID")
    expect(missing.errors.map((error) => error.path)).toContain("$.findings[0].evidence")
    const withEvidence = checkReport(
      fence(JSON.stringify({ ...base, findings: [{ ...finding, evidence: "bun test ./test/x.test.ts → rc=1" }] })),
      { schemas },
    )
    expect(withEvidence.valid).toBe(true)
  })

  test("extra fields are allowed", () => {
    const value = { ...META_OK, verdict_label: "пройдено", reports: [{ ...META_OK.reports[0], hint: "x" }] }
    expect(checkReport(fence(JSON.stringify(value)), { schemas }).valid).toBe(true)
  })

  test("E_UNKNOWN_SCHEMA for an unshipped id", () => {
    const report = checkReport(fence('{"schema":"audit-nope/v1"}'), { schemas })
    expect(report.code).toBe("E_UNKNOWN_SCHEMA")
    expect(report.schema).toBe("audit-nope/v1")
  })

  test("E_UNKNOWN_SCHEMA for an unknown expected schema", () => {
    const report = checkReport(fence(JSON.stringify(META_OK)), { schemas, expectedSchema: "audit-nope/v1" })
    expect(report.code).toBe("E_UNKNOWN_SCHEMA")
    expect(report.message).toContain("expected")
  })

  test("an unknown expected schema is refused before extraction", () => {
    // The id is a property of the call: no JSON block is needed to detect it.
    const report = checkReport("no json here", { schemas, expectedSchema: "audit-nope/v1" })
    expect(report.code).toBe("E_UNKNOWN_SCHEMA")
    expect(report.available).toContain("meta/v1")
    expect(report.hint).toContain("Available schemas")
  })

  test("E_UNKNOWN_SCHEMA when the report names no schema and none is expected", () => {
    const report = checkReport(fence('{"verdict":"pass"}'), { schemas })
    expect(report.code).toBe("E_UNKNOWN_SCHEMA")
  })

  test("E_SCHEMA_MISMATCH when the report names another schema than expected", () => {
    const report = checkReport(fence(JSON.stringify(META_OK)), { schemas, expectedSchema: "empiric/v1" })
    expect(report.code).toBe("E_SCHEMA_MISMATCH")
    expect(report.schema).toBe("meta/v1")
  })

  test("expected schema is used when the report omits the field", () => {
    const report = checkReport(fence(JSON.stringify({ verdict: "pass" })), { schemas, expectedSchema: "meta/v1" })
    expect(report.code).toBe("E_INVALID")
    expect(report.errors.some((error) => error.path === "$.schema")).toBe(true)
  })

  test("more than 50 errors are capped at 50 with truncated=true and the total in the message", () => {
    const value = {
      schema: "meta/v1",
      verdict: "fail",
      gate: "fail",
      closing_list: [],
      coverage_gaps: [],
      reports: Array.from({ length: 100 }, () => ({})),
    }
    const report = checkReport(fence(JSON.stringify(value)), { schemas })
    expect(report.code).toBe("E_INVALID")
    expect(report.errors).toHaveLength(50)
    expect(report.truncated).toBe(true)
    expect(report.message).toContain("300 validation error(s)")
    expect(report.message).toContain("first 50 shown")
    // A small error set is not marked truncated.
    const small = checkReport(fence(JSON.stringify({ ...META_OK, verdict: "maybe" })), { schemas })
    expect(small.errors).toHaveLength(1)
    expect(small.truncated).toBeUndefined()
  })

  test("a report-sized error list is bounded: 300k empty items do not throw and stay capped", () => {
    // ~900 KB of `reports: [{}, {}, …]`: every item misses three required
    // fields, so the raw error list would be ~900k entries. The validator must
    // stop at its internal ceiling instead of collecting/spreading all of them.
    const value = {
      schema: "meta/v1",
      verdict: "fail",
      gate: "fail",
      closing_list: [],
      coverage_gaps: [],
      reports: Array.from({ length: 300_000 }, () => ({})),
    }
    const text = fence(JSON.stringify(value))
    let report: ReturnType<typeof checkReport> | undefined
    expect(() => {
      report = checkReport(text, { schemas })
    }).not.toThrow()
    expect(report?.valid).toBe(false)
    expect(report?.code).toBe("E_INVALID")
    expect(report?.errors).toHaveLength(50)
    expect(report?.truncated).toBe(true)
    expect(report?.message).toContain("at least 1000 validation error(s)")
  })

  test("E_INVALID lists structured errors", () => {
    const value = { ...META_OK, verdict: "maybe", reports: [{ report: "x", result: "pass" }] }
    const report = checkReport(fence(JSON.stringify(value)), { schemas })
    expect(report.code).toBe("E_INVALID")
    expect(report.errors.map((error) => error.path).sort()).toEqual(["$.reports[0].violations", "$.verdict"])
    expect(report.warnings).toEqual([])
  })
})

describe("validator subset", () => {
  test("type: names, arrays of names and null", () => {
    expect(validateValue("x", { type: "string" })).toEqual([])
    expect(validateValue(1, { type: "string" })).toEqual([{ path: "$", message: "expected type string, got number" }])
    expect(validateValue(null, { type: ["string", "null"] })).toEqual([])
    expect(validateValue([], { type: "object" })).toEqual([{ path: "$", message: "expected type object, got array" }])
  })

  test("const and enum, including the array reading used by prism", () => {
    expect(validateValue("a", { const: "a" })).toEqual([])
    expect(validateValue("b", { const: "a" })).toEqual([
      { path: "$", message: 'expected const "a", got string(length 1)' },
    ])
    expect(validateValue("x", { enum: ["a", "b"] })[0]?.message).toContain("expected one of")
    const prism: JsonSchemaNode = {
      type: ["string", "array"],
      enum: ["a", "b"],
      items: { type: "string", enum: ["a", "b"] },
    }
    expect(validateValue("a", prism)).toEqual([])
    expect(validateValue(["a", "b"], prism)).toEqual([])
    expect(validateValue(["a", "c"], prism)).toEqual([
      { path: "$[1]", message: 'expected one of "a", "b", got string(length 1)' },
    ])
    expect(validateValue("c", prism)).toHaveLength(1)
  })

  test("required, properties, nested items and minItems", () => {
    const schema: JsonSchemaNode = {
      type: "object",
      required: ["a"],
      properties: {
        a: { type: "string" },
        b: {
          type: "array",
          minItems: 2,
          items: { type: "object", required: ["c"], properties: { c: { type: "number" } } },
        },
      },
    }
    expect(validateValue({ a: "x" }, schema)).toEqual([])
    expect(validateValue({}, schema)).toEqual([{ path: "$.a", message: "required field is missing" }])
    expect(validateValue({ a: "x", b: [{}] }, schema).map((error) => error.path)).toEqual(["$.b", "$.b[0].c"])
    expect(validateValue({ a: "x", b: [1, { c: 1 }] }, schema)[0]?.path).toBe("$.b[0]")
  })

  test("additionalProperties defaults to permissive and can be closed", () => {
    const open: JsonSchemaNode = { type: "object", properties: { a: { type: "string" } } }
    expect(validateValue({ a: "x", z: 1 }, open)).toEqual([])
    const closed: JsonSchemaNode = { ...open, additionalProperties: false }
    expect(validateValue({ a: "x", z: 1 }, closed)).toEqual([
      { path: "$.z", message: "additional property is not allowed" },
    ])
  })

  test("a wrong node type stops descending", () => {
    const schema: JsonSchemaNode = { type: "object", properties: { a: { type: "string", enum: ["x"] } } }
    expect(validateValue({ a: 5 }, schema)).toHaveLength(1)
  })

  test("refuses documents nested deeper than 64 levels", () => {
    let schema: JsonSchemaNode = { type: "string" }
    let value: unknown = "leaf"
    for (let level = 0; level < 70; level += 1) {
      schema = { type: "object", required: ["a"], properties: { a: schema } }
      value = { a: value }
    }
    expect(validateValue(value, schema)).toEqual([
      { path: expect.any(String), message: "maximum nesting depth 64 exceeded" },
    ])
    // A chain below the limit still validates.
    const shallow: JsonSchemaNode = {
      type: "object",
      properties: { a: { type: "object", properties: { a: { type: "string" } } } },
    }
    expect(validateValue({ a: { a: "x" } }, shallow)).toEqual([])
  })
})

describe("repair hints", () => {
  test("required, type, enum and additionalProperties have distinct hints", () => {
    expect(schemaErrorHint({ path: "$.gate", message: "required field is missing" })).toContain('"gate"')
    const type = schemaErrorHint({ path: "$.reports", message: "expected type array, got object" })
    expect(type).toContain("wrong type")
    expect(type).toContain("got object")
    expect(schemaErrorHint({ path: "$.verdict", message: 'expected one of "pass", "fail", got "maybe"' })).toContain(
      "enum values",
    )
    expect(schemaErrorHint({ path: "$.note", message: "additional property is not allowed" })).toContain(
      "not in the schema",
    )
  })

  test("a long message is clipped to the 300-char limit", () => {
    const hint = schemaErrorHint({ path: "$.x", message: "z".repeat(400) })
    expect(hint.length).toBe(300)
    expect(hint.endsWith("...")).toBe(true)
  })

  test("checkReport adds a per-error hint and a top-level first-error hint", () => {
    const value = { ...META_OK, verdict: "maybe", reports: [{ report: "x", result: "pass" }] }
    const report = checkReport(fence(JSON.stringify(value)), { schemas })
    expect(report.code).toBe("E_INVALID")
    expect(report.errors.every((error) => typeof error.hint === "string")).toBe(true)
    expect(report.hint).toContain("Fix $.")
    expect(report.hint!.length).toBeLessThanOrEqual(300)
  })
})

describe("prompt-level warnings", () => {
  test("empiric: rc for run|measure|compare_base and self_check items 1..19", () => {
    const value = {
      schema: "empiric/v1",
      claims_checked: [
        { claim: "a", method: "run", result: "x", verdict: "confirmed" },
        { claim: "b", method: "source", result: "y", verdict: "unverifiable" },
      ],
      self_check: [{ item: 1, title: "t", status: "applied", note: "n" }],
    }
    const warnings = reportWarnings("empiric/v1", value)
    expect(warnings).toContain("claims_checked[0]: rc is mandatory for method=run (SGR rules)")
    expect(warnings.some((line) => line.startsWith("self_check: items 2, 3"))).toBe(true)
    expect(warnings.some((line) => line.includes("rc is mandatory for method=source"))).toBe(false)
  })

  test("empiric: duplicates in self_check", () => {
    const value = { self_check: [{ item: 1 }, { item: 1 }] }
    expect(reportWarnings("empiric/v1", value).some((line) => line.includes("duplicate items 1"))).toBe(true)
  })

  test("invariant: violated invariants without a counterexample", () => {
    const warnings = reportWarnings("invariant/v1", {
      invariants: [
        { id: "I1", statement: "s", verdict: "violated" },
        { id: "I2", statement: "s", verdict: "violated", counterexample: "T1→T2" },
        { id: "I3", statement: "s", verdict: "held" },
      ],
    })
    expect(warnings).toContain("invariants[0]: verdict=violated without a counterexample (SGR rules)")
    expect(warnings.some((line) => line.includes("invariants[1]"))).toBe(false)
    expect(warnings.some((line) => line.includes("invariants[2]"))).toBe(false)
  })

  test("invariant: uncovered mandatory lines", () => {
    const warnings = reportWarnings("invariant/v1", {
      lines_checked: [{ line: "ОТМЕНА/ТАЙМАУТЫ", status: "checked", note: "n" }],
    })
    expect(warnings).toHaveLength(8)
    expect(warnings.every((line) => line.startsWith("lines_checked:"))).toBe(true)
    const covered = reportWarnings("invariant/v1", {
      lines_checked: [
        { line: "ОТМЕНА/ТАЙМАУТЫ" },
        { line: "СОГЛАСОВАННОСТЬ ПРОИЗВОДНЫХ ДАННЫХ" },
        { line: "МОНОТОННОСТЬ МЕТОК" },
        { line: "ВРАЖДЕБНЫЙ ВВОД" },
        { line: "ПОЛНОТА КЛАССА" },
        { line: "КОНТРАКТЫ «НЕИЗВЕСТНО»" },
        { line: "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА" },
        { line: "ТОЧНОСТЬ ДЕТЕКТОРОВ" },
        { line: "«ИЗВЕСТНЫЕ ФАКТЫ / УЖЕ УЧТЕНО»" },
      ],
    })
    expect(covered).toEqual([])
  })

  test("English invariant labels cover all nine mandatory lines", () => {
    const warnings = reportWarnings("invariant/v1", {
      lines_checked: [
        { line: "CANCELLATION/TIMEOUTS" },
        { line: "CONSISTENCY OF DERIVED DATA" },
        { line: "MONOTONICITY OF MARKERS" },
        { line: "HOSTILE INPUT" },
        { line: "CLASS COMPLETENESS" },
        { line: 'CONTRACTS OF "UNKNOWN"' },
        { line: "PROCESS LIFECYCLE" },
        { line: "DETECTOR ACCURACY" },
        { line: '"KNOWN FACTS / ALREADY ACCOUNTED FOR"' },
      ],
    })
    expect(warnings).toEqual([])
  })

  test("R2: mandatory lines need an exact label or a word-boundary keyword, not a substring", () => {
    const warnings = reportWarnings("invariant/v1", {
      lines_checked: [{ line: "блокировок нет" }, { line: "version" }],
    })
    expect(warnings).toContain('lines_checked: mandatory line "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА" is not covered')
    expect(warnings).toContain('lines_checked: mandatory line "МОНОТОННОСТЬ МЕТОК" is not covered')
    // A stem keyword still matches a word form ("отмена" starts at a boundary),
    // and an exact label is accepted verbatim.
    const covered = reportWarnings("invariant/v1", {
      lines_checked: [{ line: "отмена по таймауту" }, { line: "версия 3" }, { line: "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА" }],
    })
    expect(covered.some((line) => line.includes("ОТМЕНА/ТАЙМАУТЫ"))).toBe(false)
    expect(covered.some((line) => line.includes("МОНОТОННОСТЬ МЕТОК"))).toBe(false)
    expect(covered.some((line) => line.includes("ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА"))).toBe(false)
  })

  test("M14/NIT: a bare 'unknown' does not cover the contracts line; RU/EN labels and phrases do", () => {
    const otherLines = [
      { line: "ОТМЕНА/ТАЙМАУТЫ" },
      { line: "СОГЛАСОВАННОСТЬ ПРОИЗВОДНЫХ ДАННЫХ" },
      { line: "МОНОТОННОСТЬ МЕТОК" },
      { line: "ВРАЖДЕБНЫЙ ВВОД" },
      { line: "ПОЛНОТА КЛАССА" },
      { line: "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА" },
      { line: "ТОЧНОСТЬ ДЕТЕКТОРОВ" },
      { line: "«ИЗВЕСТНЫЕ ФАКТЫ / УЖЕ УЧТЕНО»" },
    ]
    const contractsWarning = 'lines_checked: mandatory line "КОНТРАКТЫ «НЕИЗВЕСТНО»" is not covered'
    // The broad keyword `unknown` used to close the line by itself.
    expect(reportWarnings("invariant/v1", { lines_checked: [...otherLines, { line: "unknown" }] })).toEqual([
      contractsWarning,
    ])
    // The RU wording without the typographic label and the EN label still cover it.
    expect(
      reportWarnings("invariant/v1", {
        lines_checked: [...otherLines, { line: "контракты неизвестно: причины различаются" }],
      }),
    ).toEqual([])
    expect(
      reportWarnings("invariant/v1", {
        lines_checked: [...otherLines, { line: 'CONTRACTS OF "UNKNOWN": causes are distinguished' }],
      }),
    ).toEqual([])
    expect(
      reportWarnings("invariant/v1", {
        lines_checked: [...otherLines, { line: "contracts of unknown: an unknown result is not an error" }],
      }),
    ).toEqual([])
  })

  test("meta: verdict is a synonym of gate", () => {
    expect(reportWarnings("meta/v1", { gate: "pass", verdict: "fail" })[0]).toContain("differs from gate")
    expect(reportWarnings("meta/v1", { gate: "fail", verdict: "fail" })).toEqual([])
  })

  test("meta: gate=pass is checked against the child reports", () => {
    const failing = reportWarnings("meta/v1", {
      gate: "pass",
      verdict: "pass",
      reports: [
        { report: "reports/a.md", result: "pass", violations: [] },
        { report: "reports/b.md", result: "fail", violations: [] },
      ],
    })
    expect(failing.some((line) => line.startsWith("gate=pass with a failing report: reports[1]"))).toBe(true)

    const violated = reportWarnings("meta/v1", {
      gate: "pass",
      verdict: "pass",
      reports: [
        {
          report: "reports/a.md",
          result: "pass",
          violations: [{ kind: "missing_evidence", detail: "no repro" }],
        },
      ],
    })
    expect(violated.some((line) => line.startsWith("gate=pass with recorded violations: reports[0]"))).toBe(true)

    // A failing gate, or a passing gate over clean reports, adds no warning.
    expect(
      reportWarnings("meta/v1", {
        gate: "fail",
        verdict: "fail",
        reports: [{ report: "reports/a.md", result: "fail", violations: [] }],
      }),
    ).toEqual([])
    expect(
      reportWarnings("meta/v1", {
        gate: "pass",
        verdict: "pass",
        reports: [{ report: "reports/a.md", result: "pass", violations: [] }],
      }),
    ).toEqual([])
  })

  test("redteam: closing_list/verdict invariants", () => {
    expect(reportWarnings("redteam/v1", { verdict: "ready", closing_list: ["R1"] })[0]).toContain("invariant violated")
    expect(reportWarnings("redteam/v1", { verdict: "not_ready", closing_list: [], coverage_gaps: [] })[0]).toContain(
      "demote",
    )
    expect(
      reportWarnings("redteam/v1", {
        verdict: "not_ready",
        closing_list: ["R1"],
        coverage_gaps: [],
        findings: [{ id: "R1" }],
      }),
    ).toEqual([])
  })

  test("redteam: closing_list ids must exist in findings and be unique", () => {
    const ghost = reportWarnings("redteam/v1", {
      verdict: "not_ready",
      closing_list: ["R1", "R9"],
      coverage_gaps: [],
      findings: [{ id: "R1" }],
    })
    expect(ghost.some((line) => line.startsWith("closing_list references ids not present in findings: R9"))).toBe(true)

    const duplicate = reportWarnings("redteam/v1", {
      verdict: "not_ready",
      closing_list: ["R1", "R1"],
      coverage_gaps: [],
      findings: [{ id: "R1" }, { id: "R2" }],
    })
    expect(duplicate.some((line) => line.startsWith("closing_list has duplicate ids: R1"))).toBe(true)
    expect(duplicate.some((line) => line.startsWith("closing_list references ids"))).toBe(false)

    // A structurally valid report keeps its warning list empty.
    const clean = reportWarnings("redteam/v1", {
      verdict: "not_ready",
      closing_list: ["R1", "R2"],
      coverage_gaps: [],
      findings: [{ id: "R1" }, { id: "R2" }],
    })
    expect(clean).toEqual([])
  })

  test("context-lint: verdict, closing_list and files agree with the findings", () => {
    const finding = (id: string, severity: string) => ({
      id,
      severity,
      kind: "other",
      evidence: "AGENTS.md:1",
      detail: "d",
      fix: "f",
    })
    const file = (findings: unknown[]) => ({
      path: "AGENTS.md",
      kind: "agents",
      lines: 1,
      words: 1,
      chars: 1,
      tokens_est: 1,
      findings,
    })
    // pass over a MAJOR with an empty closing_list: three rules fire.
    const lying = reportWarnings("context-lint/v1", {
      verdict: "pass",
      closing_list: [],
      files: [],
    })
    expect(lying).toContain("verdict=pass with files=[]: no file was measured")

    const withMajor = reportWarnings("context-lint/v1", {
      verdict: "pass",
      closing_list: [],
      files: [file([finding("CTX-001", "MAJOR")])],
    })
    expect(withMajor).toContain("verdict=pass with a MAJOR finding: verdict must be fail")
    expect(withMajor.some((line) => line.startsWith("closing_list must equal the MAJOR finding ids (CTX-001)"))).toBe(
      true,
    )

    const mismatched = reportWarnings("context-lint/v1", {
      verdict: "fail",
      closing_list: ["CTX-002"],
      files: [file([finding("CTX-001", "MAJOR")])],
    })
    expect(mismatched.some((line) => line.startsWith("closing_list must equal"))).toBe(true)

    const clean = reportWarnings("context-lint/v1", {
      verdict: "fail",
      closing_list: ["CTX-001"],
      files: [file([finding("CTX-001", "MAJOR"), finding("CTX-002", "MINOR")])],
    })
    expect(clean).toEqual([])

    const passing = reportWarnings("context-lint/v1", {
      verdict: "pass",
      closing_list: [],
      files: [file([finding("CTX-001", "MINOR")])],
    })
    expect(passing).toEqual([])

    // A duplicate id hides a missing one: set equality, not containment.
    const duplicates = reportWarnings("context-lint/v1", {
      verdict: "fail",
      closing_list: ["CTX-001", "CTX-001"],
      files: [file([finding("CTX-001", "MAJOR"), finding("CTX-002", "MAJOR")])],
    })
    expect(duplicates.some((line) => line.startsWith("closing_list must equal"))).toBe(true)

    // A capped list is reported: MAJOR is kept but MINOR/INFO may be missing.
    const truncated = reportWarnings("context-lint/v1", {
      verdict: "pass",
      closing_list: [],
      truncated: true,
      files: [file([finding("CTX-001", "MINOR")])],
    })
    expect(truncated.some((line) => line.startsWith("truncated=true"))).toBe(true)
  })

  test("warnings are only computed for structurally valid reports", () => {
    const value = { ...META_OK, verdict: "maybe", gate: "pass" }
    const report = checkReport(fence(JSON.stringify(value)), { schemas })
    expect(report.valid).toBe(false)
    expect(report.warnings).toEqual([])
  })
})
