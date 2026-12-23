/**
 * Registration and executor tests for the `orch_uni_*` tools, driven by a mock
 * plugin context (same style as `plugin.test.ts`: the harness mimics the engine
 * editors as observed in OpenCode 2.0.x).
 */
import { describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Plugin } from "@opencode/plugin"
import { EventJournal } from "../lib/event-journal"
import {
  COMPATIBILITY_VALIDATE_REPORT,
  DEFAULT_REPORT_MAX_BYTES,
  MAX_SESSION_INDEX_ENTRIES,
  SESSION_INDEX_KEY,
  SessionIndex,
  TOOL_EFFECTIVE_IDS,
  TOOL_IDS,
  TOOL_NAMESPACE,
} from "../lib/tools"
import { createHarness, memoryStorage, runTool } from "./support/harness"

/**
 * A directory link (Windows junction, POSIX `dir` symlink) needs no extra rights
 * on the platforms used here; where it cannot be created the containment test
 * reports a skip instead of failing.
 */
async function detectDirectoryLinkStyle(): Promise<"junction" | "symlink" | undefined> {
  const base = await mkdtemp(path.join(tmpdir(), "audit-tools-link-probe-"))
  const source = path.join(base, "source")
  const link = path.join(base, "link")
  try {
    await mkdir(source)
    await symlink(source, link, process.platform === "win32" ? "junction" : "dir")
    return process.platform === "win32" ? "junction" : "symlink"
  } catch {
    return undefined
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}

const directoryLinkStyle = await detectDirectoryLinkStyle()

describe("audit tool registration", () => {
  test("registers six namespaced tools and the one flat compatibility alias", async () => {
    const harness = await createHarness()
    expect([...harness.tools.keys()].sort()).toEqual([...TOOL_EFFECTIVE_IDS].sort())
    expect(harness.namespaces.map((entry) => entry.name)).toEqual([TOOL_NAMESPACE])
    for (const id of TOOL_IDS) {
      const tool = harness.tools.get(id)!
      expect(tool.options?.namespace).toBe(TOOL_NAMESPACE)
      expect(tool.description.length).toBeGreaterThan(40)
      expect(typeof tool.execute).toBe("function")
    }
    const alias = harness.tools.get(COMPATIBILITY_VALIDATE_REPORT)!
    expect(alias.options).toBeUndefined()
    expect(alias.description).toContain("tools.orch_uni.validate_report")
    expect(alias.description).toContain("not_verified")
    harness.dispose()
  })

  test("every description names the canonical call and a short example", async () => {
    const harness = await createHarness()
    for (const name of TOOL_IDS) {
      const tool = harness.tools.get(name)!
      expect(tool.description, name).toContain(`Canonical call: tools.${name}({`)
    }
    harness.dispose()
  })

  test("declares the documented input fields", async () => {
    const harness = await createHarness()
    const inputs = Object.fromEntries([...harness.tools].map(([id, tool]) => [id, tool.input]))
    expect(Object.keys(inputs).sort()).toEqual([...TOOL_EFFECTIVE_IDS].sort())
    expect(inputs["orch_uni.validate_report"]).toEqual({
      type: "object",
      properties: {
        text: { type: "string", description: expect.any(String) },
        path: { type: "string", description: expect.any(String) },
        schema: { type: "string", description: expect.any(String) },
        allowOutside: { type: "boolean", description: expect.any(String) },
        max_bytes: { type: "number", description: expect.any(String) },
      },
    })
    expect(inputs["orch_uni.context_lint"]).toEqual({
      type: "object",
      properties: {
        path: { type: "string", description: expect.any(String) },
        max_lines: { type: "number", description: expect.any(String) },
        max_tokens: { type: "number", description: expect.any(String) },
        max_words: { type: "number", description: expect.any(String) },
        max_file_bytes: { type: "number", description: expect.any(String) },
        max_files: { type: "number", description: expect.any(String) },
        max_findings: { type: "number", description: expect.any(String) },
        max_total_findings: { type: "number", description: expect.any(String) },
      },
    })
    expect((inputs["orch_uni.snapshot"] as { required: string[] }).required).toEqual(["path"])
    expect((inputs["orch_uni.sessions"] as { properties: Record<string, unknown> }).properties).toEqual({
      sessionID: { type: "string", description: expect.any(String) },
      recursive: { type: "boolean", description: expect.any(String) },
      cursor: { type: "string", description: expect.any(String) },
    })
    expect((inputs["orch_uni.list_tools"] as { properties: Record<string, unknown> }).properties).toEqual({
      tool: { type: "string", description: expect.any(String) },
    })
    expect(inputs[COMPATIBILITY_VALIDATE_REPORT]).toEqual(inputs["orch_uni.validate_report"])
    harness.dispose()
  })

  test("a host that rejects flat tools still registers the six canonical tools", async () => {
    const warnings: string[] = []
    const harness = await createHarness({ rejectFlatTool: true, warn: (message) => warnings.push(message) })
    expect([...harness.tools.keys()].sort()).toEqual([...TOOL_IDS].sort())
    expect(harness.tools.has(COMPATIBILITY_VALIDATE_REPORT)).toBe(false)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]!.toLowerCase()).toContain("compatibility")
    expect(warnings[0]!.toLowerCase()).toContain("flat")
    expect(warnings[0]).toContain("tools.orch_uni.validate_report")
    const text =
      '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```'
    expect(await runTool(harness, "orch_uni.validate_report", { text })).toMatchObject({ valid: true })
    harness.dispose()
  })

  test("no second registration is needed and cleanup only stops the subscription", async () => {
    const harness = await createHarness()
    expect(harness.aborted).toBe(false)
    harness.dispose()
    expect(harness.aborted).toBe(true)
  })
})

describe("orch_uni_validate_report", () => {
  test("validates text and reports the schema and warnings", async () => {
    const harness = await createHarness()
    const text = [
      "Резюме.",
      "```json",
      JSON.stringify({
        schema: "meta/v1",
        verdict: "pass",
        gate: "pass",
        closing_list: [],
        coverage_gaps: [],
        reports: [],
      }),
      "```",
    ].join("\n")
    const result = await runTool(harness, "orch_uni_validate_report", { text })
    expect(result).toEqual({ valid: true, schema: "meta/v1", errors: [], warnings: [] })
    harness.dispose()
  })

  test("reads a report from a location-relative path", async () => {
    const harness = await createHarness()
    const report = path.join(harness.directory, "reports", "empiric.md")
    await mkdir(path.dirname(report), { recursive: true })
    await writeFile(
      report,
      [
        "```json",
        JSON.stringify({
          schema: "empiric/v1",
          verdict: "ready",
          claims_checked: [{ claim: "c", method: "run", rc: "0", result: "r", verdict: "confirmed" }],
          modes_measured: [],
          self_check: [{ item: 1, title: "t", status: "applied", note: "n" }],
          findings: [],
          contract_gaps: [],
          not_verified: [],
        }),
        "```",
      ].join("\n"),
      "utf8",
    )
    const result = await runTool(harness, "orch_uni_validate_report", {
      path: "reports/empiric.md",
      schema: "empiric/v1",
    })
    expect(result).toMatchObject({ valid: true, schema: "empiric/v1" })
    expect((result.warnings as string[]).join(" ")).toContain("self_check: items 2")
    harness.dispose()
  })

  test("D8: a report outside the location is refused unless allowOutside is set", async () => {
    const harness = await createHarness()
    const outside = await mkdtemp(path.join(tmpdir(), "audit-report-outside-"))
    const outsideFile = path.join(outside, "report.md")
    const text =
      '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```'
    await writeFile(outsideFile, text, "utf8")
    try {
      const denied = await runTool(harness, "orch_uni_validate_report", { path: outsideFile })
      expect(denied).toMatchObject({ ok: false, code: "E_OUT_OF_ROOT", root: harness.directory })
      expect(denied).not.toHaveProperty("valid")

      const escaped = await runTool(harness, "orch_uni_validate_report", {
        path: path.join("..", path.basename(outside), "report.md"),
      })
      expect(escaped).toMatchObject({ ok: false, code: "E_OUT_OF_ROOT" })

      const allowed = await runTool(harness, "orch_uni_validate_report", {
        path: outsideFile,
        allowOutside: true,
      })
      expect(allowed).toMatchObject({ valid: true, schema: "meta/v1" })
    } finally {
      await rm(outside, { recursive: true, force: true })
      harness.dispose()
    }
  })

  test.skipIf(directoryLinkStyle === undefined)(
    "N2: a junction/symlink inside the root cannot smuggle a report outside",
    async () => {
      const harness = await createHarness()
      const outside = await mkdtemp(path.join(tmpdir(), "audit-report-link-outside-"))
      const link = path.join(harness.directory, "linked")
      const text =
        '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```'
      try {
        await writeFile(path.join(outside, "report.md"), text, "utf8")
        await symlink(outside, link, directoryLinkStyle === "junction" ? "junction" : "dir")
        // Lexically inside the root, but `realpath` resolves the link outside:
        // only the containment check can refuse this path.
        const denied = await runTool(harness, "orch_uni_validate_report", { path: "linked/report.md" })
        expect(denied).toMatchObject({ ok: false, code: "E_OUT_OF_ROOT", root: harness.directory })
        expect(denied).not.toHaveProperty("valid")

        const allowed = await runTool(harness, "orch_uni_validate_report", {
          path: "linked/report.md",
          allowOutside: true,
        })
        expect(allowed).toMatchObject({ valid: true, schema: "meta/v1" })
      } finally {
        await rm(link, { recursive: true, force: true })
        await rm(outside, { recursive: true, force: true })
        harness.dispose()
      }
    },
  )

  test("D8: a report above max_bytes is E_LIMIT_FILE without being read", async () => {
    const harness = await createHarness()
    const report = path.join(harness.directory, "big.md")
    const text =
      '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```'
    await writeFile(report, text, "utf8")
    expect(DEFAULT_REPORT_MAX_BYTES).toBe(2_000_000)
    const refused = await runTool(harness, "orch_uni_validate_report", { path: "big.md", max_bytes: 32 })
    expect(refused).toMatchObject({ ok: false, code: "E_LIMIT_FILE", max: 32 })
    expect(refused.bytes).toBe(Buffer.byteLength(text))
    expect(await runTool(harness, "orch_uni_validate_report", { path: "big.md", max_bytes: 0 })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    harness.dispose()
  })

  test("R2: max_bytes also caps inline text, not only a file", async () => {
    const harness = await createHarness()
    const text =
      '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```'
    const refused = await runTool(harness, "orch_uni_validate_report", { text, max_bytes: 32 })
    expect(refused).toMatchObject({ ok: false, code: "E_LIMIT_BYTES", max: 32 })
    expect(refused.bytes).toBe(Buffer.byteLength(text))
    // Under the cap the same text is validated normally.
    const accepted = await runTool(harness, "orch_uni_validate_report", { text, max_bytes: 10_000 })
    expect(accepted.valid).toBe(true)
    harness.dispose()
  })

  test("A1: a report-sized error list is a typed answer, not a thrown validator", async () => {
    const harness = await createHarness()
    const reports = Array.from({ length: 300_000 }, () => ({}))
    const text = `\`\`\`json\n${JSON.stringify({
      schema: "meta/v1",
      verdict: "fail",
      gate: "fail",
      closing_list: [],
      coverage_gaps: [],
      reports,
    })}\n\`\`\``
    const result = await runTool(harness, "orch_uni_validate_report", { text })
    expect(result).toMatchObject({ valid: false, code: "E_INVALID", truncated: true })
    expect((result.errors as unknown[]).length).toBe(50)
    harness.dispose()
  })

  test("D8: validator errors and parse failures do not echo report fragments", async () => {
    const harness = await createHarness()
    const sentinel = "SENTINEL-REPORT-TEXT-7d2a"
    const invalid = await runTool(harness, "orch_uni_validate_report", {
      text: `\`\`\`json\n${JSON.stringify({ schema: "meta/v1", verdict: sentinel, gate: "pass", closing_list: [], coverage_gaps: [], reports: [] })}\n\`\`\``,
    })
    expect(invalid).toMatchObject({ valid: false, code: "E_INVALID" })
    expect(JSON.stringify(invalid)).not.toContain(sentinel)
    expect(JSON.stringify(invalid)).toContain("string(length")

    // V8 quotes the source in a JSON.parse error message; the typed body must not.
    const parse = await runTool(harness, "orch_uni_validate_report", {
      text: `\`\`\`json\n{"schema":"meta/v1","verdict":"${sentinel}"\n\`\`\``,
    })
    expect(parse).toMatchObject({ valid: false, code: "E_PARSE" })
    expect(JSON.stringify(parse)).not.toContain(sentinel)
    expect(String(parse.message)).toContain("invalid JSON")
    harness.dispose()
  })

  test("typed input errors", async () => {
    const harness = await createHarness()
    expect(await runTool(harness, "orch_uni_validate_report", {})).toMatchObject({ ok: false, code: "E_INPUT" })
    expect(await runTool(harness, "orch_uni_validate_report", { text: "x", path: "y" })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    expect(await runTool(harness, "orch_uni_validate_report", { text: 42 })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    expect(await runTool(harness, "orch_uni_validate_report", { path: "nope/missing.md" })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    expect(await runTool(harness, "orch_uni_validate_report", "not an object")).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    harness.dispose()
  })

  test("delegates schema failures to their own codes", async () => {
    const harness = await createHarness()
    expect(await runTool(harness, "orch_uni_validate_report", { text: "нет json" })).toMatchObject({
      code: "E_NO_JSON",
    })
    expect(await runTool(harness, "orch_uni_validate_report", { text: "```json\n{nope\n```" })).toMatchObject({
      code: "E_PARSE",
    })
    expect(
      await runTool(harness, "orch_uni_validate_report", { text: '```json\n{"schema":"x/v1"}\n```' }),
    ).toMatchObject({
      code: "E_UNKNOWN_SCHEMA",
    })
    harness.dispose()
  })

  test("preflights an unknown expected schema before reading the report file", async () => {
    const harness = await createHarness()
    const result = await runTool(harness, "orch_uni_validate_report", {
      path: "no/such/report.md",
      schema: "nope/v1",
    })
    expect(result).toMatchObject({ ok: false, code: "E_UNKNOWN_SCHEMA", schema: "nope/v1" })
    expect(result.available).toContain("empiric/v1")
    expect(String(result.hint)).toContain("empiric/v1")
    harness.dispose()
  })

  test("failure bodies carry short repair hints", async () => {
    const harness = await createHarness()
    const noJson = await runTool(harness, "orch_uni_validate_report", { text: "plain prose" })
    expect(noJson.code).toBe("E_NO_JSON")
    expect(String(noJson.hint)).toContain("```json")
    expect(String(noJson.hint)).toContain("closing fence")

    const parse = await runTool(harness, "orch_uni_validate_report", { text: "```json\n{nope\n```" })
    expect(parse.code).toBe("E_PARSE")
    expect(String(parse.hint)).toContain("trailing commas")

    const invalid = await runTool(harness, "orch_uni_validate_report", {
      text: '```json\n{"schema":"meta/v1","verdict":"maybe"}\n```',
    })
    expect(invalid.code).toBe("E_INVALID")
    expect(String(invalid.hint)).toContain("Fix $.")
    const errors = invalid.errors as { hint?: string; path: string }[]
    expect(errors.length).toBeGreaterThan(0)
    for (const error of errors) {
      expect(error.hint, error.path).toBeTruthy()
      expect(error.hint!.length).toBeLessThanOrEqual(300)
    }
    expect(errors.some((error) => error.path === "$.verdict" && error.hint?.includes("enum"))).toBe(true)
    expect(errors.some((error) => error.path === "$.gate" && error.hint?.toLowerCase().includes("required"))).toBe(true)

    const mismatch = await runTool(harness, "orch_uni_validate_report", {
      text: '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```',
      schema: "empiric/v1",
    })
    expect(mismatch.code).toBe("E_SCHEMA_MISMATCH")
    expect(String(mismatch.hint)).toContain('"empiric/v1"')
    expect(mismatch.available).toContain("empiric/v1")
    harness.dispose()
  })

  test("the success shape stays {valid, schema, errors, warnings}", async () => {
    const harness = await createHarness()
    const text =
      '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```'
    const result = await runTool(harness, "orch_uni_validate_report", { text })
    expect(result).toEqual({ valid: true, schema: "meta/v1", errors: [], warnings: [] })
    harness.dispose()
  })

  test("the flat alias is registered and executes the same validator", async () => {
    const harness = await createHarness()
    const alias = harness.tools.get(COMPATIBILITY_VALIDATE_REPORT)!
    expect(alias.options).toBeUndefined()
    const text =
      '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```'
    const result = await runTool(harness, COMPATIBILITY_VALIDATE_REPORT, { text }, true)
    expect(result).toEqual({ valid: true, schema: "meta/v1", errors: [], warnings: [] })
    harness.dispose()
  })
})

describe("orch_uni_list_tools", () => {
  test("lists canonical calls and expands validate_report with examples", async () => {
    const harness = await createHarness()
    const catalogue = await runTool(harness, "orch_uni.list_tools", {})
    expect(catalogue.namespace).toBe(TOOL_NAMESPACE)
    const names = (catalogue.tools as { name: string }[]).map((tool) => tool.name)
    expect(names).toEqual(["validate_report", "context_lint", "snapshot", "sessions", "session_stats", "list_tools"])
    for (const tool of catalogue.tools as { call: string; summary: string }[]) {
      expect(tool.call.startsWith("tools.orch_uni.")).toBe(true)
      expect(tool.summary.length).toBeGreaterThan(20)
    }
    const validateSummary = (catalogue.tools as { name: string; summary: string }[]).find(
      (tool) => tool.name === "validate_report",
    )!.summary
    expect(validateSummary).toContain("exactly one")
    expect(validateSummary).toContain("E_MULTIPLE_BLOCKS")
    expect(validateSummary).not.toContain("last")
    expect(catalogue.compatibility).toMatchObject({
      [COMPATIBILITY_VALIDATE_REPORT]: { preferred: "tools.orch_uni.validate_report" },
    })

    const expanded = await runTool(harness, "orch_uni.list_tools", { tool: "validate_report" })
    const schemas = expanded.schemas as { id: string; required: string[]; example: Record<string, unknown> }[]
    expect(schemas.map((entry) => entry.id)).toContain("empiric/v1")
    expect(schemas.map((entry) => entry.id)).toContain("context-lint-failure/v1")
    const meta = schemas.find((entry) => entry.id === "meta/v1")!
    expect(meta.required).toContain("schema")
    expect(meta.example.schema).toBe("meta/v1")
    // The example is directly usable as a report template.
    const validated = await runTool(harness, "orch_uni_validate_report", {
      text: `\`\`\`json\n${JSON.stringify(meta.example)}\n\`\`\``,
      schema: "meta/v1",
    })
    expect(validated).toMatchObject({ valid: true, schema: "meta/v1" })

    const unknown = await runTool(harness, "orch_uni.list_tools", { tool: "nope" })
    expect(unknown).toMatchObject({ ok: false, code: "E_INPUT" })
    expect(unknown.available).toContain("validate_report")
    harness.dispose()
  })
})

describe("event journal: validation", () => {
  test("records exactly one fact per call and never copies report text", async () => {
    const storage = new Map<string, unknown>()
    const journal = new EventJournal(memoryStorage(storage))
    const harness = await createHarness({ storage, journal })
    const sentinel = "SENTINEL-REPORT-BODY-4f1c"
    const text = [
      "```json",
      JSON.stringify({
        schema: "meta/v1",
        verdict: "pass",
        gate: "pass",
        closing_list: [],
        coverage_gaps: [],
        reports: [],
        note: sentinel,
      }),
      "```",
    ].join("\n")
    expect(await runTool(harness, "orch_uni_validate_report", { text })).toMatchObject({ valid: true })
    const unknown = await runTool(harness, "orch_uni_validate_report", {
      path: "missing/report.md",
      schema: "nope/v1",
    })
    expect(unknown).toMatchObject({ ok: false, code: "E_UNKNOWN_SCHEMA" })
    await journal.flush()
    const snapshot = await journal.read(harness.sessionID)
    expect(snapshot.available).toBe(true)
    expect(snapshot.counts.validation).toBe(2)
    expect(snapshot.events).toHaveLength(2)
    expect(snapshot.events[0]).toMatchObject({
      kind: "validation",
      schema: "meta/v1",
      valid: true,
      errorCount: 0,
      warningCount: 0,
    })
    expect(snapshot.events[1]).toMatchObject({
      kind: "validation",
      schema: "nope/v1",
      valid: false,
      code: "E_UNKNOWN_SCHEMA",
      errorCount: 0,
      warningCount: 0,
    })
    expect(JSON.stringify([...storage.values()])).not.toContain(sentinel)
    harness.dispose()
  })
})

describe("event journal: two harness instances", () => {
  test("a second harness with the same storage reads the first instance's journal", async () => {
    const storage = new Map<string, unknown>()
    const firstJournal = new EventJournal(memoryStorage(storage))
    const first = await createHarness({ storage, journal: firstJournal })
    const text =
      '```json\n{"schema":"meta/v1","verdict":"pass","gate":"pass","closing_list":[],"coverage_gaps":[],"reports":[]}\n```'
    expect(await runTool(first, "orch_uni_validate_report", { text })).toMatchObject({ valid: true })
    first.dispose()

    const secondJournal = new EventJournal(memoryStorage(storage))
    const second = await createHarness({ storage, journal: secondJournal })
    const snapshot = await secondJournal.read(second.sessionID)
    expect(snapshot.available).toBe(true)
    expect(snapshot.counts.validation).toBe(1)
    expect(snapshot.events[0]).toMatchObject({ kind: "validation", schema: "meta/v1", valid: true })
    second.dispose()
  })
})

describe("orch_uni_snapshot", () => {
  test("snapshots a directory and keeps the default exclusions with extras", async () => {
    const harness = await createHarness()
    const root = path.join(harness.directory, "state")
    await mkdir(path.join(root, "node_modules"), { recursive: true })
    await writeFile(path.join(root, "node_modules", "x.js"), "x", "utf8")
    await writeFile(path.join(root, "a.txt"), "a", "utf8")
    await writeFile(path.join(root, "b.txt"), "b", "utf8")
    const result = await runTool(harness, "orch_uni_snapshot", { path: "state", exclude: ["b.txt"] })
    expect(result.root).toBe(root)
    expect((result.files as { path: string }[]).map((file) => file.path)).toEqual(["a.txt"])
    expect(result.aggregate).toMatch(/^[0-9a-f]{64}$/)
    const repeat = await runTool(harness, "orch_uni_snapshot", { path: "state", exclude: ["b.txt"] })
    expect(repeat.aggregate).toBe(result.aggregate)
    const withoutExtras = await runTool(harness, "orch_uni_snapshot", { path: root })
    expect((withoutExtras.files as { path: string }[]).map((file) => file.path)).toEqual(["a.txt", "b.txt"])
    expect(withoutExtras.aggregate).not.toBe(result.aggregate)
    harness.dispose()
  })

  test("D8: a snapshot target outside the location is refused unless allowOutside is set", async () => {
    const harness = await createHarness()
    const outside = await mkdtemp(path.join(tmpdir(), "audit-snapshot-outside-"))
    await writeFile(path.join(outside, "secret.txt"), "secret", "utf8")
    try {
      const denied = await runTool(harness, "orch_uni_snapshot", { path: outside })
      expect(denied).toMatchObject({ ok: false, code: "E_OUT_OF_ROOT", root: harness.directory })
      expect(denied).not.toHaveProperty("files")

      const escaped = await runTool(harness, "orch_uni_snapshot", { path: path.join("..", path.basename(outside)) })
      expect(escaped).toMatchObject({ ok: false, code: "E_OUT_OF_ROOT" })

      const allowed = await runTool(harness, "orch_uni_snapshot", { path: outside, allowOutside: true })
      expect((allowed.files as { path: string }[]).map((file) => file.path)).toEqual(["secret.txt"])
      expect(await runTool(harness, "orch_uni_snapshot", { path: outside, allowOutside: "yes" })).toMatchObject({
        ok: false,
        code: "E_INPUT",
      })
    } finally {
      await rm(outside, { recursive: true, force: true })
      harness.dispose()
    }
  })

  test.skipIf(directoryLinkStyle === undefined)(
    "N2: a junction/symlink inside the root cannot smuggle a directory outside",
    async () => {
      const harness = await createHarness()
      const outside = await mkdtemp(path.join(tmpdir(), "audit-snapshot-link-outside-"))
      const link = path.join(harness.directory, "linked")
      try {
        await writeFile(path.join(outside, "secret.txt"), "secret", "utf8")
        await symlink(outside, link, directoryLinkStyle === "junction" ? "junction" : "dir")
        // Lexically inside the root, `realpath` outside: the snapshot must not
        // follow the link and hash the outside tree.
        const denied = await runTool(harness, "orch_uni_snapshot", { path: "linked" })
        expect(denied).toMatchObject({ ok: false, code: "E_OUT_OF_ROOT", root: harness.directory })
        expect(denied).not.toHaveProperty("files")

        const allowed = await runTool(harness, "orch_uni_snapshot", { path: "linked", allowOutside: true })
        expect((allowed.files as { path: string }[]).map((file) => file.path)).toEqual(["secret.txt"])
      } finally {
        await rm(link, { recursive: true, force: true })
        await rm(outside, { recursive: true, force: true })
        harness.dispose()
      }
    },
  )

  test("typed input and path errors", async () => {
    const harness = await createHarness()
    expect(await runTool(harness, "orch_uni_snapshot", {})).toMatchObject({ ok: false, code: "E_INPUT" })
    expect(await runTool(harness, "orch_uni_snapshot", { path: "" })).toMatchObject({ ok: false, code: "E_INPUT" })
    expect(await runTool(harness, "orch_uni_snapshot", { path: "x", exclude: [1] })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    expect(await runTool(harness, "orch_uni_snapshot", { path: "x", max_total_bytes: 0 })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    expect(await runTool(harness, "orch_uni_snapshot", { path: "x", timeout_ms: -1 })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    expect(await runTool(harness, "orch_uni_snapshot", { path: "no-such-dir" })).toMatchObject({
      ok: false,
      code: "E_NOT_FOUND",
    })
    harness.dispose()
  })

  test("E4: the total byte cap and timeout fail the whole snapshot", async () => {
    const harness = await createHarness()
    const root = path.join(harness.directory, "state")
    await mkdir(root, { recursive: true })
    await writeFile(path.join(root, "a.txt"), "0123456789", "utf8")
    await writeFile(path.join(root, "b.txt"), "0123456789", "utf8")
    const capped = await runTool(harness, "orch_uni_snapshot", { path: "state", max_total_bytes: 10 })
    expect(capped).toMatchObject({ ok: false, code: "E_LIMIT_BYTES" })
    expect(capped).not.toHaveProperty("files")

    const files: Record<string, string> = {}
    for (let index = 0; index < 300; index += 1) files[`f${index}.txt`] = "x".repeat(1024)
    for (const [name, content] of Object.entries(files)) await writeFile(path.join(root, name), content, "utf8")
    const timedOut = await runTool(harness, "orch_uni_snapshot", {
      path: "state",
      timeout_ms: 1,
      max_total_bytes: 1024 * 1024 * 1024,
    })
    expect(timedOut).toMatchObject({ ok: false, code: "E_ABORTED" })
    harness.dispose()
  })

  test("R2: an oversized timeout_ms is clamped, not treated as an immediate abort", async () => {
    const harness = await createHarness()
    const root = path.join(harness.directory, "huge-timeout")
    await mkdir(root, { recursive: true })
    for (let index = 0; index < 300; index += 1) {
      await writeFile(path.join(root, `f${index}.txt`), "x", "utf8")
    }
    const body = await runTool(harness, "orch_uni_snapshot", {
      path: "huge-timeout",
      timeout_ms: 1e300,
      max_total_bytes: 1024 * 1024 * 1024,
    })
    // setTimeout clamps a delay above 2^31-1 to 1 ms; without the clamp this walk
    // would answer E_ABORTED almost immediately.
    expect(body.code).toBeUndefined()
    expect((body.files as unknown[]).length).toBe(300)
    harness.dispose()
  })
})

describe("orch_uni_sessions", () => {
  test("lists children from the authoritative session list when available", async () => {
    const harness = await createHarness({
      sessions: {
        list: async ({ parentID }: { parentID?: string }) => ({
          data:
            parentID === "ses_parent"
              ? [child("ses_child_a", "ses_parent", "empiric"), { ...child("ses_child_b", "ses_parent", "invariant") }]
              : [{ ...child("ses_grand", "ses_child_a", "explore") }],
          cursor: {},
        }),
      },
    })
    const direct = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect(direct).toMatchObject({ source: "session.list", authoritative: true, count: 2 })
    expect((direct.sessions as unknown[])[0]).toEqual({
      sessionID: "ses_child_a",
      parentID: "ses_parent",
      agent: "empiric",
      model: "deepseek/deepseek-flash",
      variant: "default",
      title: "child",
      cost: 0.01,
      tokens: { input: 10, output: 20, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 30 },
      cacheHitRate: 0,
      created: new Date(1_700_000_000_000).toISOString(),
      updated: new Date(1_700_000_001_000).toISOString(),
    })
    const deep = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", recursive: true })
    expect(deep.count).toBe(3)
    expect((deep.sessions as { sessionID: string }[]).map((session) => session.sessionID)).toEqual([
      "ses_child_a",
      "ses_child_b",
      "ses_grand",
    ])
    harness.dispose()
  })

  test("recursive totals sum the children; reasoning and cache tokens are reported", async () => {
    const harness = await createHarness({
      sessions: {
        list: async ({ parentID }: { parentID?: string }) => ({
          data:
            parentID === "ses_parent"
              ? [
                  {
                    ...child("ses_child_a", "ses_parent", "empiric"),
                    cost: 0.01,
                    tokens: { input: 1000, output: 100, reasoning: 50, cache: { read: 9000, write: 200 } },
                  },
                  {
                    ...child("ses_child_b", "ses_parent", "invariant"),
                    cost: 0.02,
                    tokens: { input: 2000, output: 200, reasoning: 100, cache: { read: 8000, write: 300 } },
                  },
                ]
              : [],
          cursor: {},
        }),
      },
    })
    const direct = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect((direct.sessions as Record<string, unknown>[])[0]).toMatchObject({
      tokens: { input: 1000, output: 100, reasoning: 50, cacheRead: 9000, cacheWrite: 200, total: 10350 },
      cacheHitRate: 0.9,
    })
    // `totals` is a recursive-only field.
    expect(direct.totals).toBeUndefined()

    const deep = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", recursive: true })
    const totals = deep.totals as Record<string, unknown>
    expect(totals.tokens).toEqual({
      input: 3000,
      output: 300,
      reasoning: 150,
      cacheRead: 17_000,
      cacheWrite: 500,
      total: 20_950,
    })
    expect(totals.cost as number).toBeCloseTo(0.03)
    expect(totals.cacheHitRate as number).toBeCloseTo(0.85)
    expect(totals.partial).toBe(false)
    expect(totals.missing).toBe(0)
    harness.dispose()
  })

  test("a build without cache/reasoning tokens reports zeros instead of failing", async () => {
    const harness = await createHarness({
      sessions: {
        list: async () => ({
          data: [
            { id: "ses_child", parentID: "ses_parent", agent: "meta", cost: 0.01, tokens: { input: 5, output: 6 } },
          ],
          cursor: {},
        }),
      },
    })
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect((result.sessions as Record<string, unknown>[])[0]).toMatchObject({
      tokens: { input: 5, output: 6, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 11 },
      cacheHitRate: 0,
    })
    harness.dispose()
  })

  test("an unavailable child is marked and makes recursive totals partial", async () => {
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => {
          if (sessionID === "ses_grand") throw new Error("session not found")
          return child(sessionID, "ses_parent", "meta")
        },
      },
      index: { ses_child_a: "ses_parent", ses_grand: "ses_child_a" },
    })
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", recursive: true })
    const rows = result.sessions as Record<string, unknown>[]
    const grand = rows.find((row) => row.sessionID === "ses_grand")
    expect(grand).toMatchObject({ unavailable: true, cost: null })
    const totals = result.totals as Record<string, unknown>
    expect(totals.partial).toBe(true)
    expect(totals.missing).toBe(1)
    harness.dispose()
  })

  test("a nullish child session.get is unavailable, not fatal", async () => {
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => {
          if (sessionID === "ses_parent") return { id: "ses_parent" }
          if (sessionID === "ses_child_a") return undefined
          return null
        },
      },
      index: { ses_child_a: "ses_parent", ses_child_b: "ses_parent" },
    })
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", recursive: true })
    expect(result.count).toBe(2)
    for (const row of result.sessions as Record<string, unknown>[]) {
      expect(row).toMatchObject({ unavailable: true, cost: null, tokens: { total: 0 } })
    }
    const totals = result.totals as Record<string, unknown>
    expect(totals.partial).toBe(true)
    expect(totals.missing).toBe(2)
    harness.dispose()
  })

  test("null or garbage entries in a session.list page are skipped", async () => {
    const harness = await createHarness({
      sessions: {
        list: async () => ({
          data: [null, child("ses_child", "ses_parent", "meta"), "garbage"],
          cursor: {},
        }),
      },
    })
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect(result.count).toBe(1)
    expect((result.sessions as Record<string, unknown>[])[0]).toMatchObject({ sessionID: "ses_child" })
    harness.dispose()
  })

  test("a nullish parent session.get is E_NOT_FOUND on both routes", async () => {
    const listRoute = await createHarness({
      sessions: {
        get: async () => undefined,
        list: async () => ({ data: [child("ses_child", "ses_parent", "meta")], cursor: {} }),
      },
    })
    expect(await runTool(listRoute, "orch_uni_sessions", { sessionID: "ses_parent" })).toMatchObject({
      ok: false,
      code: "E_NOT_FOUND",
    })
    listRoute.dispose()

    const indexRoute = await createHarness({
      sessions: { get: async () => null },
      index: { ses_child: "ses_parent" },
    })
    expect(await runTool(indexRoute, "orch_uni_sessions", { sessionID: "ses_parent" })).toMatchObject({
      ok: false,
      code: "E_NOT_FOUND",
    })
    indexRoute.dispose()
  })

  test("timestamps outside the Date range are null, not a RangeError", async () => {
    const harness = await createHarness({
      sessions: {
        list: async () => ({
          data: [
            {
              ...child("ses_child", "ses_parent", "meta"),
              time: { created: 1e20, updated: -1e20 },
            },
          ],
          cursor: {},
        }),
      },
    })
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect((result.sessions as Record<string, unknown>[])[0]).toMatchObject({
      sessionID: "ses_child",
      created: null,
      updated: null,
    })
    harness.dispose()
  })

  test("negative costs are null and huge values saturate in totals", async () => {
    const harness = await createHarness({
      sessions: {
        list: async () => ({
          data: [
            { id: "ses_negative", parentID: "ses_parent", agent: "meta", cost: -5, tokens: { input: 10 } },
            {
              id: "ses_huge",
              parentID: "ses_parent",
              agent: "meta",
              cost: 1e308,
              tokens: { input: 1e308, output: 1, cache: { read: 1e308, write: 0 } },
            },
          ],
          cursor: {},
        }),
      },
    })
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", recursive: true })
    const rows = result.sessions as Record<string, unknown>[]
    expect(rows[0]).toMatchObject({ sessionID: "ses_negative", cost: null })
    expect(rows[1]).toMatchObject({ cost: Number.MAX_SAFE_INTEGER })
    const totals = result.totals as Record<string, unknown>
    expect(totals.cost).toBe(Number.MAX_SAFE_INTEGER)
    expect((totals.tokens as Record<string, number>).input).toBe(Number.MAX_SAFE_INTEGER)
    expect((totals.tokens as Record<string, number>).total).toBe(Number.MAX_SAFE_INTEGER)
    expect(Number.isFinite(totals.cacheHitRate as number)).toBe(true)
    harness.dispose()
  })

  test("falls back to the persisted session index and flags it as non-authoritative", async () => {
    const harness = await createHarness({
      sessions: { get: async ({ sessionID }: { sessionID: string }) => child(sessionID, "ses_parent", "meta") },
      index: { ses_child_a: "ses_parent", ses_grand: "ses_child_a" },
    })
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", recursive: true })
    expect(result).toMatchObject({ source: "session.index", authoritative: false, count: 2 })
    expect(result.limitations).toHaveLength(3)
    expect((result.sessions as { sessionID: string }[]).map((session) => session.sessionID)).toEqual([
      "ses_child_a",
      "ses_grand",
    ])
    harness.dispose()
  })

  test("D9: a capped page walk reports partial/truncated instead of authoritative:true", async () => {
    let calls = 0
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => child(sessionID, "ses_parent", "meta"),
        list: async ({ cursor }: { parentID?: string; cursor?: string }) => {
          calls += 1
          const start = Number(cursor ?? "0")
          const data = Array.from({ length: 200 }, (_, index) => {
            const n = start + index
            return { id: `ses_page_${n}`, parentID: "ses_parent", agent: "meta" }
          })
          return { data, cursor: { next: String(start + data.length) } }
        },
      },
    })
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect(calls).toBe(50)
    expect(result).toMatchObject({
      source: "session.list",
      authoritative: false,
      partial: true,
      truncated: true,
      count: 10_000,
      limits: { pageSize: 200, maxPages: 50, maxSessions: 10_000 },
    })
    expect(result.next).toEqual([{ parentID: "ses_parent", cursor: "10000" }])
    harness.dispose()
  })

  test("defaults to the calling session and returns an empty list without children", async () => {
    const harness = await createHarness({ index: {} })
    const result = await runTool(harness, "orch_uni_sessions", {})
    expect(result).toMatchObject({ sessionID: harness.sessionID, count: 0, sessions: [] })
    harness.dispose()
  })

  test("E_NO_API when neither listing nor events exist", async () => {
    const harness = await createHarness({ index: {}, events: false })
    const result = await runTool(harness, "orch_uni_sessions", {})
    expect(result).toMatchObject({ ok: false, code: "E_NO_API" })
    expect(result.available).toContain("get")
    harness.dispose()
  })

  test("typed input errors and missing sessions", async () => {
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => {
          if (sessionID === "ses_missing") throw new Error("session not found")
          if (sessionID === "ses_missing_tagged") {
            throw Object.assign(new Error(""), { _tag: "Session.NotFoundError" })
          }
          return child(sessionID, "ses_parent", "meta")
        },
        list: async () => ({ data: [], cursor: {} }),
      },
    })
    expect(await runTool(harness, "orch_uni_sessions", { sessionID: "" })).toMatchObject({ ok: false, code: "E_INPUT" })
    expect(await runTool(harness, "orch_uni_sessions", { recursive: "yes" })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    expect(await runTool(harness, "orch_uni_sessions", { sessionID: "ses_missing" })).toMatchObject({
      ok: false,
      code: "E_NOT_FOUND",
    })
    expect(await runTool(harness, "orch_uni_sessions", { sessionID: "ses_missing_tagged" })).toMatchObject({
      ok: false,
      code: "E_NOT_FOUND",
    })
    harness.dispose()
  })

  test("R2: an optional cursor resumes a non-recursive page; recursive+cursor is E_INPUT", async () => {
    const calls: Array<{ readonly cursor?: string }> = []
    const harness = await createHarness({
      sessions: {
        get: async ({ sessionID }: { sessionID: string }) => ({ id: sessionID }),
        list: async (input: { cursor?: string }) => {
          calls.push(input)
          return input.cursor === "page-2"
            ? { data: [child("ses_page_b", "ses_parent", "empiric")], cursor: {} }
            : { data: [child("ses_page_a", "ses_parent", "empiric")], cursor: {} }
        },
      },
    })
    const first = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect((first.sessions as { sessionID: string }[]).map((session) => session.sessionID)).toEqual(["ses_page_a"])
    const resumed = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", cursor: "page-2" })
    expect((resumed.sessions as { sessionID: string }[]).map((session) => session.sessionID)).toEqual(["ses_page_b"])
    expect(calls.at(-1)?.cursor).toBe("page-2")
    expect(
      await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", recursive: true, cursor: "page-2" }),
    ).toMatchObject({ ok: false, code: "E_INPUT" })
    expect(await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent", cursor: "" })).toMatchObject({
      ok: false,
      code: "E_INPUT",
    })
    harness.dispose()
  })
})

describe("session index", () => {
  test("records events, persists to storage and reloads", async () => {
    const harness = await createHarness({ index: {} })
    harness.pushEvent({ type: "session.created", data: { sessionID: "ses_child", parentID: "ses_parent" } })
    harness.pushEvent({ type: "session.created", data: { sessionID: "ses_root" } })
    await harness.drain()
    expect(harness.indexEntries()).toEqual({ ses_child: "ses_parent" })

    harness.pushEvent({ type: "session.deleted", data: { sessionID: "ses_child" } })
    await harness.drain()
    expect(harness.indexEntries()).toEqual({})

    harness.pushEvent({ type: "session.created", data: { sessionID: "ses_child2", parentID: "ses_parent" } })
    await harness.drain()

    // A second plugin instance in the same process loads the persisted index.
    const reloaded = await createHarness({ storage: harness.storage })
    const result = await runTool(reloaded, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect((result.sessions as { sessionID: string }[]).map((session) => session.sessionID)).toEqual(["ses_child2"])
    reloaded.dispose()
    harness.dispose()
  })

  test("2990 records coalesce into one storage write and reload intact", async () => {
    const map = new Map<string, unknown>()
    let sets = 0
    const storage = {
      get: async (key: string) => map.get(key),
      set: async (key: string, value: unknown) => {
        sets += 1
        map.set(key, value)
      },
      remove: async (key: string) => {
        map.delete(key)
      },
      scan: async () => ({ entries: [] }),
    } as unknown as Plugin.Context["storage"]
    const index = new SessionIndex(storage, { flushDelayMs: 10_000 })
    for (let entry = 0; entry < 2990; entry += 1) await index.record(`ses_child_${entry}`, "ses_parent")
    expect(index.size).toBe(2990)
    // The burst is still in memory: no O(n) write per record.
    expect(sets).toBe(0)
    await index.flush()
    expect(sets).toBe(1)
    const document = map.get(SESSION_INDEX_KEY) as { children: Record<string, string>; version: number }
    expect(Object.keys(document.children)).toHaveLength(2990)
    expect(document.version).toBe(2)

    // A second instance loads the same document.
    const reloaded = new SessionIndex(storage, { flushDelayMs: 10_000 })
    await reloaded.ensureLoaded()
    expect(reloaded.size).toBe(2990)
    expect(reloaded.state).toEqual({
      size: 2990,
      maxEntries: MAX_SESSION_INDEX_ENTRIES,
      evicted: 0,
      partial: false,
      truncated: false,
    })
  })

  test("E-N1: a flush that cannot read the stored document writes nothing and retries the union", async () => {
    const map = new Map<string, unknown>()
    map.set(SESSION_INDEX_KEY, { version: 2, children: { ses_stored: "ses_parent" }, evicted: 0 })
    let sets = 0
    let blockReads = false
    const storage = {
      get: async (key: string) => {
        if (blockReads) return await new Promise<never>(() => undefined)
        return map.get(key)
      },
      set: async (key: string, value: unknown) => {
        sets += 1
        map.set(key, value)
      },
      remove: async (key: string) => {
        map.delete(key)
      },
      scan: async () => ({ entries: [] }),
    } as unknown as Plugin.Context["storage"]
    const index = new SessionIndex(storage, { timeoutMs: 50, flushDelayMs: 10_000 })
    await index.ensureLoaded()
    expect(index.childrenOf("ses_parent")).toEqual(["ses_stored"])

    // The stored document is unreadable (hung `get`): a local-only write would
    // silently drop the other instance's children, so nothing may be written.
    blockReads = true
    await index.record("ses_local", "ses_parent")
    await index.flush()
    expect(sets).toBe(0)
    expect((map.get(SESSION_INDEX_KEY) as { children: Record<string, string> }).children).toEqual({
      ses_stored: "ses_parent",
    })
    expect(index.state.partial).toBe(true)
    expect(index.state.size).toBe(2)

    // The next flush reads the stored document and writes the union.
    blockReads = false
    await index.flush()
    expect(sets).toBe(1)
    expect((map.get(SESSION_INDEX_KEY) as { children: Record<string, string> }).children).toEqual({
      ses_stored: "ses_parent",
      ses_local: "ses_parent",
    })
    expect(index.state.partial).toBe(false)
  })

  test("the cap evicts the oldest entries and reports partial", async () => {
    const map = new Map<string, unknown>()
    const storage = {
      get: async (key: string) => map.get(key),
      set: async (key: string, value: unknown) => {
        map.set(key, value)
      },
      remove: async (key: string) => {
        map.delete(key)
      },
      scan: async () => ({ entries: [] }),
    } as unknown as Plugin.Context["storage"]
    const index = new SessionIndex(storage, { maxEntries: 10, flushDelayMs: 10_000 })
    for (let entry = 0; entry < 25; entry += 1) await index.record(`ses_child_${entry}`, "ses_parent")
    expect(index.size).toBe(10)
    expect(index.state).toEqual({ size: 10, maxEntries: 10, evicted: 15, partial: true, truncated: true })
    // Newest children stay addressable; the oldest seven are gone.
    expect(index.childrenOf("ses_parent")).toEqual(Array.from({ length: 10 }, (_, i) => `ses_child_${15 + i}`))
    await index.flush()
    const reloaded = new SessionIndex(storage, { maxEntries: 10, flushDelayMs: 10_000 })
    await reloaded.ensureLoaded()
    expect(reloaded.state).toEqual({ size: 10, maxEntries: 10, evicted: 15, partial: true, truncated: true })
    expect(reloaded.childrenOf("ses_parent")).toHaveLength(10)
  })

  test("a legacy v1 document larger than the cap reloads trimmed, not broken", async () => {
    const map = new Map<string, unknown>()
    const children: Record<string, string> = {}
    for (let entry = 0; entry < 15; entry += 1) children[`ses_old_${entry}`] = "ses_parent"
    map.set(SESSION_INDEX_KEY, { version: 1, children })
    const storage = {
      get: async (key: string) => map.get(key),
      set: async (key: string, value: unknown) => {
        map.set(key, value)
      },
      remove: async (key: string) => {
        map.delete(key)
      },
      scan: async () => ({ entries: [] }),
    } as unknown as Plugin.Context["storage"]
    const index = new SessionIndex(storage, { maxEntries: 10, flushDelayMs: 10_000 })
    await index.ensureLoaded()
    expect(index.size).toBe(10)
    expect(index.state.evicted).toBe(5)
    expect(index.childrenOf("ses_parent")).toEqual(Array.from({ length: 10 }, (_, i) => `ses_old_${5 + i}`))
  })

  test("tree API: rootOf climbs the chain and descendantsOf walks it in insertion order", async () => {
    const harness = await createHarness({
      index: { ses_a: "ses_root", ses_b: "ses_a", ses_c1: "ses_root", ses_c2: "ses_root" },
    })
    expect(harness.index.rootOf("ses_b")).toBe("ses_root")
    expect(harness.index.rootOf("ses_a")).toBe("ses_root")
    expect(harness.index.rootOf("ses_root")).toBe("ses_root")
    expect(harness.index.rootOf("ses_unknown")).toBe("ses_unknown")
    expect(harness.index.descendantsOf("ses_root")).toEqual(["ses_a", "ses_c1", "ses_c2", "ses_b"])
    expect(harness.index.descendantsOf("ses_a")).toEqual(["ses_b"])
    expect(harness.index.descendantsOf("ses_unknown")).toEqual([])
    harness.dispose()
  })

  test("tree API terminates on a parent cycle at its canonical (lexicographically smallest) root", async () => {
    const harness = await createHarness({ index: {} })
    await harness.index.record("ses_x", "ses_y")
    await harness.index.record("ses_y", "ses_x")
    await harness.index.record("ses_tail", "ses_x")
    // Every node of the cycle (and chains leading into it) resolves to one
    // canonical representative; the descendant list must not contain the start.
    expect(harness.index.rootOf("ses_x")).toBe("ses_x")
    expect(harness.index.rootOf("ses_y")).toBe("ses_x")
    expect(harness.index.rootOf("ses_tail")).toBe("ses_x")
    expect(harness.index.parentOf("ses_tail")).toBe("ses_x")
    expect(harness.index.descendantsOf("ses_x")).toEqual(["ses_y", "ses_tail"])
    harness.dispose()
  })

  test("tree API is bounded: an evicted parent ends the walk at the current node", async () => {
    const harness = await createHarness({ index: {}, maxIndexEntries: 2 })
    await harness.index.record("ses_a", "ses_root")
    await harness.index.record("ses_b", "ses_a")
    await harness.index.record("ses_c", "ses_b") // evicts ses_a, so ses_b's parent is gone
    expect(harness.index.rootOf("ses_c")).toBe("ses_a")
    expect(harness.index.rootOf("ses_b")).toBe("ses_a")
    expect(harness.index.descendantsOf("ses_root")).toEqual([])
    expect(harness.index.descendantsOf("ses_c")).toEqual([])
    harness.dispose()
  })

  test("the sessions tool flags a capped index with partial/truncated", async () => {
    const harness = await createHarness({ index: {}, maxIndexEntries: 2 })
    for (const name of ["a", "b", "c"]) {
      harness.pushEvent({ type: "session.created", data: { sessionID: `ses_${name}`, parentID: "ses_parent" } })
    }
    await harness.drain()
    const result = await runTool(harness, "orch_uni_sessions", { sessionID: "ses_parent" })
    expect(result).toMatchObject({
      source: "session.index",
      partial: true,
      truncated: true,
      indexSize: 2,
      sessionIndex: { size: 2, maxEntries: 2, evicted: 1, partial: true },
      limits: { indexMaxEntries: 2, indexEvicted: 1 },
    })
    expect((result.sessions as { sessionID: string }[]).map((session) => session.sessionID)).toEqual(["ses_b", "ses_c"])
    expect((result.limitations as string[]).some((line) => line.includes("capped at 2"))).toBe(true)
    harness.dispose()
  })
})

describe("shipped files", () => {
  test("the schemas directory is what the tools validate against", async () => {
    const harness = await createHarness()
    const source = await readFile(new URL("../schemas/meta.v1.json", import.meta.url), "utf8")
    expect(JSON.parse(source).id).toBe("meta/v1")
    const result = await runTool(harness, "orch_uni_validate_report", { text: '```json\n{"schema":"meta/v1"}\n```' })
    expect(result.code).toBe("E_INVALID")
    expect((result.errors as { path: string }[]).map((error) => error.path)).toContain("$.verdict")
    harness.dispose()
  })
})

describe("schema freshness", () => {
  test("a schema edited while the plugin is live is applied on the next validation", async () => {
    const schemas = await mkdtemp(path.join(tmpdir(), "audit-schemas-"))
    const document = (required: string[]) =>
      JSON.stringify({
        id: "probe/v1",
        schema: {
          type: "object",
          required,
          properties: { schema: { type: "string" }, verdict: { type: "string" } },
        },
      })
    await writeFile(path.join(schemas, "probe.v1.json"), document(["schema", "verdict"]), "utf8")
    const harness = await createHarness({ schemasDirectory: schemas })
    const text = '```json\n{"schema":"probe/v1","verdict":"pass"}\n```'
    expect(await runTool(harness, "orch_uni_validate_report", { text })).toMatchObject({
      valid: true,
      schema: "probe/v1",
    })

    // Same plugin instance, no reload: the next call must see the new file.
    await writeFile(path.join(schemas, "probe.v1.json"), document(["schema", "verdict", "gate"]), "utf8")
    const fresh = await runTool(harness, "orch_uni_validate_report", { text })
    expect(fresh).toMatchObject({ valid: false, code: "E_INVALID" })
    expect((fresh.errors as { path: string }[]).map((error) => error.path)).toContain("$.gate")

    harness.dispose()
    await rm(schemas, { recursive: true, force: true })
  })
})

describe("schema registry failures", () => {
  test("a broken or missing schemas directory is a typed refusal, not a throw", async () => {
    const text = '```json\n{"schema":"x/v1"}\n```'

    const broken = await mkdtemp(path.join(tmpdir(), "audit-schemas-broken-"))
    await writeFile(path.join(broken, "broken.v1.json"), "{ not json", "utf8")
    const brokenHarness = await createHarness({ schemasDirectory: broken })
    const brokenResult = await runTool(brokenHarness, "orch_uni_validate_report", { text })
    expect(brokenResult).toMatchObject({ ok: false, code: "E_SCHEMA_IO" })
    expect(brokenResult.directory).toBe(broken)
    expect(String(brokenResult.file)).toContain("broken.v1.json")
    expect(String(brokenResult.message)).toContain(broken)
    brokenHarness.dispose()
    await rm(broken, { recursive: true, force: true })

    const missingDirectory = path.join(await mkdtemp(path.join(tmpdir(), "audit-schemas-missing-")), "nope")
    const missingHarness = await createHarness({ schemasDirectory: missingDirectory })
    const missingResult = await runTool(missingHarness, "orch_uni_validate_report", { text })
    expect(missingResult).toMatchObject({ ok: false, code: "E_SCHEMA_IO" })
    expect(missingResult.directory).toBe(missingDirectory)
    expect(missingResult.file).toBeUndefined()
    expect(String(missingResult.message)).toContain(missingDirectory)
    const parent = path.dirname(missingDirectory)
    missingHarness.dispose()
    await rm(parent, { recursive: true, force: true })
  })
})

function child(id: string, parentID: string, agent: string) {
  return {
    id,
    parentID,
    agent,
    model: { id: "deepseek-flash", providerID: "deepseek", variant: "default" },
    title: "child",
    cost: 0.01,
    tokens: { input: 10, output: 20, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 1_700_000_000_000, updated: 1_700_000_001_000 },
  }
}
