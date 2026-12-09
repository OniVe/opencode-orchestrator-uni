/**
 * Guards against drift between the agent prompts and the shipped schemas.
 *
 * Source of truth: the SGR section of every `agents/<locale>/<id>.md` — each
 * locale must carry the same report contract. For each agent we take the JSON
 * template from its prompt, replace the documented enum placeholders with
 * concrete alternatives, and require that it validates against the schema the
 * same prompt names. Each alternative of every enum placeholder is tried, so
 * adding an enum value to a prompt without adding it to the schema fails here.
 */
import { describe, expect, test } from "bun:test"
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { AGENTS_DIRECTORY, SUPPORTED_LOCALES } from "../index"
import { lintContext } from "../lib/context-lint"
import {
  checkReport,
  collectSchemaKeywords,
  type JsonSchemaNode,
  SUPPORTED_KEYWORDS,
  validateValue,
} from "../lib/report-schema"
import { loadSchemaRegistry, loadSchemas, SCHEMAS_DIRECTORY } from "../lib/tools"
import { agentFiles as localeAgentFiles, promptTemplates } from "./support/locales"

/**
 * `name.vN.json` → `name/vN` (the ids shipped with the kit). `REPORT_SCHEMAS` are
 * the ids produced by an agent's SGR template; `context-lint-failure/v1` is the
 * typed failure envelope of the `orch_uni_context_lint` tool and is never a report.
 */
const REPORT_SCHEMAS = [
  "context-lint/v1",
  "factcheck/v1",
  "empiric/v1",
  "invariant/v1",
  "arbiter/v1",
  "meta/v1",
  "redteam/v1",
  "fix-runner/v1",
]
const FAILURE_SCHEMAS = ["context-lint-failure/v1"]
const EXPECTED_SCHEMAS = [...REPORT_SCHEMAS, ...FAILURE_SCHEMAS]

const ENUM_PLACEHOLDER = /[A-Za-z][A-Za-z_]*(\s*\|\s*[A-Za-z_]+)+/

interface EnumPath {
  readonly path: readonly (string | number)[]
  readonly alternatives: readonly string[]
}

function collectEnumPaths(value: unknown, prefix: readonly (string | number)[] = []): EnumPath[] {
  if (typeof value === "string") {
    const match = ENUM_PLACEHOLDER.exec(value)
    if (match === null) return []
    const alternatives = match[0]
      .split("|")
      .map((part) => part.trim())
      .filter((part) => part !== "")
    return alternatives.length > 1 ? [{ path: prefix, alternatives }] : []
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => collectEnumPaths(item, [...prefix, index]))
  }
  if (typeof value === "object" && value !== null) {
    return Object.entries(value).flatMap(([key, child]) => collectEnumPaths(child, [...prefix, key]))
  }
  return []
}

function cloneWith(value: unknown, path: readonly (string | number)[], replacement: unknown): unknown {
  if (path.length === 0) return replacement
  const [head, ...rest] = path
  if (Array.isArray(value)) {
    const copy = value.slice()
    copy[head as number] = cloneWith(copy[head as number], rest, replacement)
    return copy
  }
  const source = value as Record<string, unknown>
  return { ...source, [head as string]: cloneWith(source[head as string], rest, replacement) }
}

/** `locale/file.md` paths of every shipped agent definition. */
async function agentFiles(): Promise<string[]> {
  const files: string[] = []
  for (const locale of SUPPORTED_LOCALES) {
    for (const name of await localeAgentFiles(locale)) files.push(`${locale}/${name}`)
  }
  return files
}

describe("shipped report schemas", () => {
  test("the nine kit schemas are shipped and no others", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    expect([...schemas.keys()].sort()).toEqual([...EXPECTED_SCHEMAS].sort())
    const files = (await readdir(SCHEMAS_DIRECTORY)).filter((name) => name.endsWith(".json"))
    expect(files.length).toBe(EXPECTED_SCHEMAS.length)
  })

  test("every schema uses only supported keywords", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    for (const [id, schema] of schemas) {
      const keywords = collectSchemaKeywords(schema)
      for (const keyword of keywords) {
        expect(SUPPORTED_KEYWORDS.has(keyword), `${id} uses unsupported keyword "${keyword}"`).toBe(true)
      }
      expect((schema as { type?: unknown }).type, `${id} is an object schema`).toBe("object")
    }
  })

  test("every schema carries a minimal example that validates against it", async () => {
    const registry = await loadSchemaRegistry(SCHEMAS_DIRECTORY)
    expect(registry.size).toBe(EXPECTED_SCHEMAS.length)
    for (const [id, entry] of registry) {
      expect(entry.example, `${id} carries a top-level example`).toBeDefined()
      expect(validateValue(entry.example, entry.schema), `${id} example`).toEqual([])
      expect(JSON.stringify(entry.example).length, `${id} example stays small`).toBeLessThanOrEqual(1200)
    }
  })

  test("every schema pins its own id through const", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    for (const [id, schema] of schemas) {
      const schemaField = schema.properties?.schema
      expect(schemaField?.const, `${id} pins its id`).toBe(id)
      expect(schemaField?.type).toBe("string")
    }
  })

  test("requires only the fields the prompt template lists", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    for (const [id, schema] of schemas) {
      for (const field of schema.required ?? []) {
        expect(schema.properties?.[field], `${id}.${field} is required and described`).toBeDefined()
      }
    }
  })

  test("invariant/v1 findings require evidence", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const schema = schemas.get("invariant/v1") as JsonSchemaNode
    const report = {
      schema: "invariant/v1",
      verdict: "ready",
      invariants: [],
      lines_checked: [],
      contract_gaps: [],
      not_verified: [],
    }
    const finding = { id: "M1", severity: "MAJOR", location: "lib/x.ts:1", scenario: "s", consequence: "c", fix: "f" }
    const missing = validateValue({ ...report, findings: [finding] }, schema)
    expect(missing.map((error) => error.path)).toContain("$.findings[0].evidence")
    expect(validateValue({ ...report, findings: [{ ...finding, evidence: "bun test → rc=0" }] }, schema)).toEqual([])
  })
})

describe("agent prompts and schemas agree", () => {
  /** `locale/file.md` → SGR template found in its prompt (only report-producing agents have one). */
  async function templatesByAgent(): Promise<Map<string, Record<string, unknown>>> {
    const templates = new Map<string, Record<string, unknown>>()
    for (const file of await agentFiles()) {
      const markdown = await readFile(path.join(AGENTS_DIRECTORY, file), "utf8")
      const template = promptTemplates(markdown).at(-1)
      if (template !== undefined) templates.set(file.replace(/\.md$/, ""), template)
    }
    return templates
  }

  test("each locale's report-producing agents are exactly the report schemas", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const templates = await templatesByAgent()
    for (const locale of SUPPORTED_LOCALES) {
      const produced = [...templates.entries()]
        .filter(([file]) => file.startsWith(`${locale}/`))
        .map(([, template]) => template.schema as string)
      // The failure envelope has no producer among the agents: it is the typed
      // output of the tool, not an SGR report.
      expect(produced.sort(), `${locale}: produced schemas`).toEqual([...REPORT_SCHEMAS].sort())
      for (const [file, template] of templates) {
        if (!file.startsWith(`${locale}/`)) continue
        expect(schemas.has(template.schema as string), `${file} → ${String(template.schema)}`).toBe(true)
      }
      // The root orchestrator audits nothing itself: it has no SGR template.
      expect(templates.has(`${locale}/orchestrator`)).toBe(false)
    }
  })

  test("the SGR template of every agent validates against its schema", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    for (const [agent, template] of await templatesByAgent()) {
      const schema = schemas.get(template.schema as string) as JsonSchemaNode
      const errors = validateValue(concretize(template), schema)
      expect(errors, `${agent} SGR template: ${JSON.stringify(errors)}`).toEqual([])
    }
  })

  test("every enum alternative named in a prompt is accepted by the schema", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    for (const [agent, template] of await templatesByAgent()) {
      const schema = schemas.get(template.schema as string) as JsonSchemaNode
      for (const { path: where, alternatives } of collectEnumPaths(template)) {
        for (const alternative of alternatives) {
          const variant = cloneWith(concretize(template), where, alternative)
          const errors = validateValue(variant, schema)
          expect(errors, `${agent} ${where.join(".")} = "${alternative}": ${JSON.stringify(errors)}`).toEqual([])
        }
      }
    }
  })
})

/** Replace every enum placeholder with its first alternative. */
function concretize(template: Record<string, unknown>): Record<string, unknown> {
  let value: unknown = template
  for (const { path: where, alternatives } of collectEnumPaths(template)) {
    value = cloneWith(value, where, alternatives[0])
  }
  return value as Record<string, unknown>
}

describe("context-lint/v1 is the report contract, context-lint-failure/v1 the failure one", () => {
  /** A real success payload produced by the library, not a hand-written stub. */
  async function successPayload(): Promise<Record<string, unknown>> {
    const root = await mkdtemp(path.join(tmpdir(), "schema-context-lint-"))
    try {
      await writeFile(
        path.join(root, "AGENTS.md"),
        [
          "# AGENTS",
          "",
          "## Commands",
          "",
          "| Task | Command |",
          "|---|---|",
          "| Tests | bun test |",
          "",
          "<...>",
        ].join("\n"),
        "utf8",
      )
      const outcome = await lintContext({ root, target: "AGENTS.md" })
      return outcome as unknown as Record<string, unknown>
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  /** The failure payload the library emits, with its own schema id. */
  async function failurePayload(): Promise<Record<string, unknown>> {
    const root = await mkdtemp(path.join(tmpdir(), "schema-context-lint-"))
    try {
      await writeFile(path.join(root, "AGENTS.md"), "a".repeat(101), "utf8")
      const failure = await lintContext({ root, target: "AGENTS.md", maxFileBytes: 100 })
      expect(failure.ok).toBe(false)
      return failure as unknown as Record<string, unknown>
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  test("a real success payload validates: ok, chars and the report fields", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const schema = schemas.get("context-lint/v1") as JsonSchemaNode
    const payload = await successPayload()
    expect(validateValue(payload, schema)).toEqual([])
    expect(payload.ok).toBe(true)
    const files = payload.files as { chars?: number }[]
    expect(typeof files[0]?.chars).toBe("number")
  })

  test("a real failure payload validates only against its own schema", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const report = schemas.get("context-lint/v1") as JsonSchemaNode
    const failureSchema = schemas.get("context-lint-failure/v1") as JsonSchemaNode
    const failure = await failurePayload()
    expect(validateValue(failure, failureSchema)).toEqual([])
    // A failure is not a report: it must never pass as one, and vice versa.
    expect(validateValue(failure, report).length).toBeGreaterThan(0)
    const success = await successPayload()
    expect(validateValue(success, failureSchema).length).toBeGreaterThan(0)
  })

  test("truncated and partial payloads are E_INVALID reports", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const report = schemas.get("context-lint/v1") as JsonSchemaNode
    const okOnly = validateValue({ schema: "context-lint/v1", ok: true }, report)
    expect(okOnly.length).toBeGreaterThan(0)
    const okFalseOnly = validateValue({ schema: "context-lint/v1", ok: false }, report)
    expect(okFalseOnly.length).toBeGreaterThan(0)
    const withoutVerdict = validateValue(
      {
        schema: "context-lint/v1",
        ok: true,
        closing_list: [],
        files: [],
        summary: "",
      },
      report,
    )
    expect(withoutVerdict.map((error) => error.path)).toContain("$.verdict")
    const numericFiles = validateValue(
      { schema: "context-lint/v1", ok: true, verdict: "fail", closing_list: [], files: 42, summary: "" },
      report,
    )
    expect(numericFiles.map((error) => error.path)).toContain("$.files")
  })

  test("checkReport returns E_INVALID for a partial or mistyped report", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const asReport = (payload: unknown): string => ["Report.", "```json", JSON.stringify(payload), "```"].join("\n")
    const partial = [
      { schema: "context-lint/v1", ok: true },
      { schema: "context-lint/v1", ok: false },
      { schema: "context-lint/v1", ok: true, closing_list: [], files: [], summary: "" },
      { schema: "context-lint/v1", ok: true, verdict: "fail", closing_list: [], files: 42, summary: "" },
    ]
    for (const payload of partial) {
      const result = checkReport(asReport(payload), { schemas })
      expect(result, JSON.stringify(payload)).toMatchObject({ valid: false, code: "E_INVALID" })
    }
  })

  test("a failure payload is valid by its own id and rejected as a report", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const failure = await failurePayload()
    const text = ["Report.", "```json", JSON.stringify(failure), "```"].join("\n")
    const own = checkReport(text, { schemas })
    expect(own).toMatchObject({ valid: true, schema: "context-lint-failure/v1" })
    const asReport = checkReport(text, { schemas, expectedSchema: "context-lint/v1" })
    expect(asReport).toMatchObject({ valid: false, code: "E_SCHEMA_MISMATCH" })
  })

  test("a failure payload without its schema id is invalid", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const failureSchema = schemas.get("context-lint-failure/v1") as JsonSchemaNode
    const withoutId = validateValue({ ok: false, code: "E_LIMIT_FILE", message: "too big" }, failureSchema)
    expect(withoutId.map((error) => error.path)).toContain("$.schema")
  })

  test("both locales' SGR templates carry ok, verdict, closing_list, files, summary and chars", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const markdown = await readFile(path.join(AGENTS_DIRECTORY, locale, "context-lint.md"), "utf8")
      const template = promptTemplates(markdown).at(-1) as Record<string, unknown>
      for (const field of ["schema", "ok", "verdict", "closing_list", "files", "summary"]) {
        expect(Object.hasOwn(template, field), `${locale}: ${field}`).toBe(true)
      }
      const files = template.files as Record<string, unknown>[]
      expect(Object.hasOwn(files[0]!, "chars"), `${locale}: files[].chars`).toBe(true)
    }
  })
})
