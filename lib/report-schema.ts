/**
 * report-schema — extraction and validation of the kit's SGR reports.
 *
 * An SGR report is a Markdown answer that ends with a fenced ```json block whose
 * `schema` field names one of the kit's report schemas (`factcheck/v1`,
 * `empiric/v1`, …). This module turns such a text into a deterministic
 * verdict: which schema it claims, whether it validates, and which prompt rules
 * a structurally valid report still misses.
 *
 * Everything here is pure: no filesystem, no plugin context, no I/O. Loading
 * `schemas/*.json` and the tool plumbing live in `lib/tools.ts`.
 *
 * The validator implements the documented subset of JSON Schema and nothing
 * else — `type` (single name or array of names, `null` included), `const`,
 * `enum`, `required`, `properties`, `additionalProperties`, `items`,
 * `minItems`. Unknown keywords are ignored on purpose: the subset is a contract,
 * and the test suite asserts that every shipped schema stays inside it.
 *
 * Two deliberate readings of that subset:
 * - `enum` is applied to scalar values; when the value is an array, `items`
 *   is applied instead. This is what lets `prism` (a string from an enum *or*
 *   an array of such strings) be expressed without a union keyword.
 * - unknown properties are allowed unless a schema sets
 *   `"additionalProperties": false`. Reports legitimately carry extra fields
 *   (`verdict_label`, `check`, …) and the agent prompts export that.
 */

/** Type names understood by the validator. */
export type JsonTypeName = "object" | "array" | "string" | "number" | "boolean" | "null"

/** A node of the supported JSON Schema subset. */
export interface JsonSchemaNode {
  readonly type?: JsonTypeName | readonly JsonTypeName[]
  readonly const?: unknown
  readonly enum?: readonly unknown[]
  readonly required?: readonly string[]
  readonly properties?: Readonly<Record<string, JsonSchemaNode>>
  readonly items?: JsonSchemaNode
  readonly additionalProperties?: boolean
  readonly minItems?: number
}

/** Keys the validator implements; the test suite refuses schemas that use others. */
export const SUPPORTED_KEYWORDS: ReadonlySet<string> = new Set([
  "type",
  "const",
  "enum",
  "required",
  "properties",
  "items",
  "additionalProperties",
  "minItems",
])

/** Typed failure codes returned by `checkReport` and the `tools.orch_uni.validate_report` tool. */
export type ValidationCode =
  | "E_NO_JSON"
  | "E_PARSE"
  | "E_MULTIPLE_BLOCKS"
  | "E_UNKNOWN_SCHEMA"
  | "E_SCHEMA_MISMATCH"
  | "E_INVALID"
  | "E_INTERNAL"
  | "E_INPUT"

export interface SchemaError {
  readonly path: string
  readonly message: string
  /** Short, actionable repair hint (≤300 chars); computed by `checkReport`. */
  readonly hint?: string
}

export interface ValidationReport {
  readonly valid: boolean
  /** Set when `valid` is false. */
  readonly code?: ValidationCode
  /** Schema the report was validated against, when it could be determined. */
  readonly schema?: string
  readonly errors: readonly SchemaError[]
  readonly warnings: readonly string[]
  /** Short human-readable summary; always set for extraction failures. */
  readonly message?: string
  /** Set when the error list was capped at `MAX_ERRORS`; only the first errors are shown. */
  readonly truncated?: boolean
  /** Repair hint for a typed failure (≤300 chars). */
  readonly hint?: string
  /** Schema ids the registry knows, set on `E_UNKNOWN_SCHEMA` / `E_SCHEMA_MISMATCH`. */
  readonly available?: readonly string[]
}

export interface CheckReportOptions {
  /** Schema id the caller expects (mismatch with the report is an error). */
  readonly expectedSchema?: string
  readonly schemas: ReadonlyMap<string, JsonSchemaNode>
}

/** Root path used in `SchemaError.path` (`$.findings[0].severity`). */
const ROOT = "$"

/** Maximum nesting depth `validateValue` descends into; deeper documents are refused. */
export const MAX_NESTING_DEPTH = 64

/** Maximum number of validation errors kept in a report (`errors` is capped, `truncated` is set). */
export const MAX_ERRORS = 50

/**
 * Internal ceiling on the errors `validateValue` collects before it stops
 * descending. It bounds time and memory for a hostile or accidentally huge
 * document (a report-sized array can produce hundreds of thousands of errors)
 * and is far above `MAX_ERRORS`, so the user-facing cap is unchanged.
 */
export const MAX_VALIDATION_ERRORS = 1000

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function typeNameOf(value: unknown): JsonTypeName {
  if (value === null) return "null"
  if (Array.isArray(value)) return "array"
  switch (typeof value) {
    case "string":
      return "string"
    case "number":
      return "number"
    case "boolean":
      return "boolean"
    default:
      return "object"
  }
}

function normalizeTypes(type: JsonSchemaNode["type"]): readonly JsonTypeName[] | undefined {
  if (type === undefined) return undefined
  return Array.isArray(type) ? type : [type as JsonTypeName]
}

/** JSON deep equality, enough for `const`/`enum` comparisons. */
function deepEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => deepEqual(item, right[index]))
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left)
    if (leftKeys.length !== Object.keys(right).length) return false
    return leftKeys.every((key) => Object.hasOwn(right, key) && deepEqual(left[key], right[key]))
  }
  return false
}

function brief(value: unknown): string {
  const text = JSON.stringify(value)
  if (text === undefined) return String(value)
  return text.length > 60 ? `${text.slice(0, 57)}...` : text
}

/**
 * Report values are never echoed: a validator error is visible to the model and
 * may quote private text. Only the JSON type and, for containers/strings, the
 * length are reported; the path already says where the value sits.
 */
function redacted(value: unknown): string {
  if (value === null) return "null"
  if (Array.isArray(value)) return `array(length ${value.length})`
  switch (typeof value) {
    case "string":
      return `string(length ${value.length})`
    case "object":
      return `object(keys ${Object.keys(value).length})`
    default:
      return typeof value
  }
}

interface ValidationOutcome {
  readonly errors: SchemaError[]
  /** `true` when the internal ceiling stopped the walk before it finished. */
  readonly truncated: boolean
}

/**
 * Bounded core of `validateValue`. Errors go into one shared array instead of
 * being returned and spread, so the walk stops at `cap` entries instead of
 * materializing a report-sized error list (`RangeError` on a huge array was the
 * defect this ceiling closes).
 */
function validateBounded(
  value: unknown,
  node: JsonSchemaNode,
  path: string,
  depth: number,
  cap: number,
): ValidationOutcome {
  const errors: SchemaError[] = []
  let truncated = false
  const add = (error: SchemaError): void => {
    if (errors.length >= cap) {
      truncated = true
      return
    }
    errors.push(error)
  }
  const full = (): boolean => {
    if (errors.length < cap) return false
    truncated = true
    return true
  }
  const walk = (current: unknown, currentSchema: JsonSchemaNode, currentPath: string, currentDepth: number): void => {
    // Depth grows on every array/object transition; a hostile or broken document
    // must not drive unbounded recursion.
    if (currentDepth > MAX_NESTING_DEPTH) {
      add({ path: currentPath, message: `maximum nesting depth ${MAX_NESTING_DEPTH} exceeded` })
      return
    }
    const types = normalizeTypes(currentSchema.type)
    const actual = typeNameOf(current)
    if (types && !types.includes(actual)) {
      add({ path: currentPath, message: `expected type ${types.join("|")}, got ${actual}` })
      return
    }
    if (currentSchema.const !== undefined && !deepEqual(current, currentSchema.const)) {
      add({ path: currentPath, message: `expected const ${brief(currentSchema.const)}, got ${redacted(current)}` })
      return
    }
    if (
      currentSchema.enum !== undefined &&
      !Array.isArray(current) &&
      !currentSchema.enum.some((candidate) => deepEqual(current, candidate))
    ) {
      add({
        path: currentPath,
        message: `expected one of ${currentSchema.enum.map((item) => brief(item)).join(", ")}, got ${redacted(current)}`,
      })
    }
    if (Array.isArray(current)) {
      if (typeof currentSchema.minItems === "number" && current.length < currentSchema.minItems) {
        add({ path: currentPath, message: `expected at least ${currentSchema.minItems} items, got ${current.length}` })
      }
      if (currentSchema.items) {
        for (let index = 0; index < current.length; index += 1) {
          if (full()) break
          walk(current[index], currentSchema.items, `${currentPath}[${index}]`, currentDepth + 1)
        }
      }
      return
    }
    if (isPlainObject(current)) {
      const properties = currentSchema.properties ?? {}
      for (const key of currentSchema.required ?? []) {
        if (full()) return
        if (!Object.hasOwn(current, key)) {
          add({ path: `${currentPath}.${key}`, message: "required field is missing" })
        }
      }
      for (const [key, child] of Object.entries(properties)) {
        if (full()) return
        if (Object.hasOwn(current, key)) walk(current[key], child, `${currentPath}.${key}`, currentDepth + 1)
      }
      if (currentSchema.additionalProperties === false) {
        for (const key of Object.keys(current)) {
          if (full()) return
          if (!Object.hasOwn(properties, key)) {
            add({ path: `${currentPath}.${key}`, message: "additional property is not allowed" })
          }
        }
      }
    }
  }
  walk(value, node, path, depth)
  return { errors, truncated }
}

/**
 * Validate `value` against one schema node. Paths are JSON-pointer-ish and start
 * at `$`; the first failure at a node stops descending into it so a single
 * mistake does not flood the report. The walk is bounded by
 * `MAX_VALIDATION_ERRORS`.
 */
export function validateValue(
  value: unknown,
  node: JsonSchemaNode,
  path: string = ROOT,
  depth: number = 0,
): SchemaError[] {
  return validateBounded(value, node, path, depth, MAX_VALIDATION_ERRORS).errors
}

/**
 * Repair hints are bounded: a failed validation must not turn into a second
 * report-sized payload in the model's context.
 */
export const HINT_LIMIT = 300

function clipHint(text: string): string {
  return text.length <= HINT_LIMIT ? text : `${text.slice(0, HINT_LIMIT - 3)}...`
}

/** Last addressed field of a `$.a.b[0].c` path (`$` when the root itself failed). */
function lastField(path: string): string {
  const match = /(?:^|\.)([A-Za-z0-9_-]+)(?=\[(?:\d+)\]$|$)/.exec(path)
  return match?.[1] ?? path
}

/**
 * Deterministic repair hint for one schema error, keyed by its message. The
 * validator messages are stable (`test/report-schema.test.ts` pins them), so a
 * message-prefix switch stays in sync without threading the schema node through.
 */
export function schemaErrorHint(error: SchemaError): string {
  const field = lastField(error.path)
  const { message } = error
  if (message === "required field is missing") {
    return clipHint(`Required field "${field}" is missing; add it at ${error.path}.`)
  }
  if (message.startsWith("expected type ")) {
    return clipHint(
      `Field "${field}" has the wrong type (${message.slice("expected ".length)}); use the stated JSON type.`,
    )
  }
  if (message.startsWith("expected one of ")) {
    return clipHint(`Field "${field}" is not an allowed value; copy one of the enum values from the message exactly.`)
  }
  if (message === "additional property is not allowed") {
    return clipHint(`Property "${field}" is not in the schema; remove it or move the fact into a documented field.`)
  }
  if (message.startsWith("expected at least ")) {
    return clipHint(`Field "${field}" is too short; ${message.slice("expected ".length)}.`)
  }
  if (message.startsWith("expected const ")) {
    return clipHint(`Field "${field}" is pinned; set it to the exact const value shown in the message.`)
  }
  return clipHint(`${error.path}: ${message}`)
}

/** `E_NO_JSON`: the exact block shape the extractor accepts. */
function noJsonHint(): string {
  return clipHint(
    'End the answer with a fenced block:\n```json\n{"schema":"<id>", ...}\n```\nThe opening fence is ```json; the closing fence must be a line of its own.',
  )
}

/** `E_PARSE`: the three mistakes that most often break a copied JSON block. */
function parseHint(): string {
  return clipHint(
    "The ```json block is not valid JSON: remove trailing commas and comments, escape newlines inside strings, and quote every key.",
  )
}

/** `E_MULTIPLE_BLOCKS`: a report is exactly one report block. */
function multipleBlocksHint(): string {
  return clipHint(
    'More than one ```json block carries a "schema" field; keep exactly one report block and remove or merge the others.',
  )
}

function availableHint(available: readonly string[]): string {
  return clipHint(
    `Available schemas: ${available.join(", ")}. Call tools.orch_uni.list_tools({tool:"validate_report"}) for minimal examples.`,
  )
}

function mismatchHint(expected: string, reported: string, available: readonly string[]): string {
  return clipHint(
    `The report declares "${reported}", but "${expected}" was expected; set "schema":"${expected}" or drop the expected schema. ${availableHint(available)}`,
  )
}

/**
 * Every fenced ```` ```json ```` block body in the text, in order of appearance.
 * An unterminated block is ignored; fences are matched per line so CRLF and LF
 * texts behave identically.
 *
 * An opening fence must start the line (leading spaces/tabs allowed) and the
 * rest of that line must be a valid info string; an inline mention of the
 * template (for example the prompts' "Один блок ```json по схеме: …") is prose
 * and does not open a block, so it cannot swallow the real report block that
 * follows. The closing fence must be a line of its own.
 */
export function extractJsonBlocks(text: string): string[] {
  const blocks: string[] = []
  let info: string | undefined
  let buffer: string[] = []
  for (const line of text.split(/\r?\n/)) {
    if (info === undefined) {
      const open = /^\s*```+\s*([A-Za-z0-9_+.#-]*)\s*$/.exec(line)
      if (open) {
        info = open[1] ?? ""
        buffer = []
      }
      continue
    }
    if (/^\s*```+\s*$/.test(line)) {
      if (/^json/i.test(info)) blocks.push(buffer.join("\n"))
      info = undefined
      buffer = []
      continue
    }
    buffer.push(line)
  }
  return blocks
}

/**
 * V8 JSON.parse errors quote the source in the message (`Unexpected token 'x',
 * "secret…" is not valid JSON`). Keep only the numeric offset: the report text
 * must not be echoed back through the error body.
 */
function parseErrorSummary(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const position = /\bposition (\d+)/i.exec(message)
  return position === null ? "invalid JSON" : `invalid JSON at position ${position[1]}`
}

/**
 * Pick the report block: exactly one ```json block that parses and carries a
 * string `schema` field. More than one is ambiguous (a report is one block) and
 * is refused; with none, the last block that parses at all is used.
 */
export function selectReportJson(
  text: string,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly code: "E_NO_JSON" | "E_PARSE" | "E_MULTIPLE_BLOCKS"; readonly message: string } {
  const blocks = extractJsonBlocks(text)
  if (blocks.length === 0) {
    return { ok: false, code: "E_NO_JSON", message: "no fenced ```json block found in the report" }
  }
  let lastParsed: unknown
  let hasParsed = false
  let withSchema: unknown
  let schemaBlocks = 0
  let firstError: string | undefined
  for (const block of blocks) {
    let value: unknown
    try {
      value = JSON.parse(block)
    } catch (error) {
      firstError ??= parseErrorSummary(error)
      continue
    }
    lastParsed = value
    hasParsed = true
    if (isPlainObject(value) && typeof value.schema === "string") {
      schemaBlocks += 1
      if (schemaBlocks === 1) withSchema = value
    }
  }
  if (schemaBlocks > 1) {
    return {
      ok: false,
      code: "E_MULTIPLE_BLOCKS",
      message: `${schemaBlocks} fenced json blocks carry a "schema" field; keep exactly one report block`,
    }
  }
  if (schemaBlocks === 1) return { ok: true, value: withSchema }
  if (hasParsed) return { ok: true, value: lastParsed }
  return {
    ok: false,
    code: "E_PARSE",
    message: `no json block could be parsed as JSON: ${firstError ?? "unknown error"}`,
  }
}

/** Lower-case with `ё` folded to `е`: one Cyrillic spelling for prompts and detectors. */
function foldKbText(text: string): string {
  return text.toLowerCase().replaceAll("ё", "е")
}

/** `true` when `text[index]` starts a word: the preceding character is not a letter or digit. */
function startsWord(text: string, index: number): boolean {
  if (index === 0) return true
  return !/[\p{L}\p{N}]/u.test(text[index - 1]!)
}

/**
 * `true` when `line` covers `keyword` as a word prefix, not as an arbitrary
 * substring. The keyword itself is a stem ("отмен" covers "отмена"), so a
 * following letter is allowed — but the match must start at a word boundary and
 * a short keyword (≤3 chars, e.g. "лок") must also end on one, so "блокировок"
 * cannot cover "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА" and "верси" cannot hide inside another
 * word. Exact labels are matched separately by the caller.
 */
function coversKeyword(line: string, keyword: string): boolean {
  const needle = foldKbText(keyword)
  if (needle === "") return false
  let from = 0
  while (from <= line.length - needle.length) {
    const index = line.indexOf(needle, from)
    if (index < 0) return false
    if (startsWord(line, index)) {
      const after = line[index + needle.length]
      if (needle.length > 3 || after === undefined || !/[\p{L}\p{N}]/u.test(after)) return true
    }
    from = index + 1
  }
  return false
}

/** Mandatory lines of the `invariant` report (prompt wording → match keywords). */
const INVARIANT_LINES: readonly { readonly label: string; readonly keywords: readonly string[] }[] = [
  { label: "ОТМЕНА/ТАЙМАУТЫ", keywords: ["отмен", "таймаут", "timeout", "cancel"] },
  {
    label: "СОГЛАСОВАННОСТЬ ПРОИЗВОДНЫХ ДАННЫХ",
    keywords: ["производн", "согласован", "snapshot", "кэш", "cache", "derived", "consistent"],
  },
  { label: "МОНОТОННОСТЬ МЕТОК", keywords: ["монотон", "эпох", "верси", "счётчик", "счетчик", "monoton"] },
  { label: "ВРАЖДЕБНЫЙ ВВОД", keywords: ["враждебн", "hostile", "инъекц", "quoting"] },
  { label: "ПОЛНОТА КЛАССА", keywords: ["полнота класса", "полнот", "однотипн", "class completeness"] },
  {
    label: "КОНТРАКТЫ «НЕИЗВЕСТНО»",
    keywords: ["contracts of unknown", 'contracts of "unknown"', "контракты неизвестно", "unknown result", "неизвестн"],
  },
  {
    label: "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА",
    keywords: ["жизненный цикл", "shutdown", "сигнал", "лок", "pid", "lifecycle"],
  },
  { label: "ТОЧНОСТЬ ДЕТЕКТОРОВ", keywords: ["детектор", "порог", "ложн", "detector"] },
  {
    label: "«ИЗВЕСТНЫЕ ФАКТЫ / УЖЕ УЧТЕНО»",
    keywords: ["известные факты", "уже учтено", "known facts"],
  },
]

/** Self-check items the empiric prompt requires (приёмы 1–19). */
const EMPIRIC_SELF_CHECK_ITEMS = 19

/**
 * Cross-field rules the JSON Schema subset cannot express. These are prompt
 * requirements stated in prose ("rc обязателен ВСЕГДА", "lines_checked обязан
 * покрывать ВСЕ обязательные линии", redteam's closing_list/verdict invariant),
 * reported as warnings: a report can be structurally valid and still miss them.
 * Warnings are only computed for structurally valid reports.
 */
export function reportWarnings(schemaId: string, value: unknown): string[] {
  const warnings: string[] = []
  if (!isPlainObject(value)) return warnings
  const list = (key: string): readonly unknown[] =>
    Array.isArray(value[key]) ? (value[key] as readonly unknown[]) : []
  const strings = (key: string): readonly string[] =>
    list(key).filter((item): item is string => typeof item === "string")

  if (schemaId === "empiric/v1") {
    list("claims_checked").forEach((item, index) => {
      if (!isPlainObject(item)) return
      const method = item.method
      if (method !== "run" && method !== "measure" && method !== "compare_base") return
      const rc = item.rc
      if (rc === undefined || rc === null || rc === "") {
        warnings.push(`claims_checked[${index}]: rc is mandatory for method=${method} (SGR rules)`)
      }
    })
    const seen = new Set<number>()
    const duplicates: number[] = []
    for (const item of list("self_check")) {
      if (!isPlainObject(item) || typeof item.item !== "number") continue
      if (seen.has(item.item)) duplicates.push(item.item)
      seen.add(item.item)
    }
    const missing: number[] = []
    for (let item = 1; item <= EMPIRIC_SELF_CHECK_ITEMS; item += 1) if (!seen.has(item)) missing.push(item)
    if (missing.length > 0) {
      warnings.push(`self_check: items ${missing.join(", ")} of 1..${EMPIRIC_SELF_CHECK_ITEMS} are missing`)
    }
    if (duplicates.length > 0) warnings.push(`self_check: duplicate items ${duplicates.join(", ")}`)
  }

  if (schemaId === "invariant/v1") {
    list("invariants").forEach((item, index) => {
      if (!isPlainObject(item) || item.verdict !== "violated") return
      const counterexample = item.counterexample
      if (counterexample === undefined || counterexample === null || counterexample === "") {
        warnings.push(`invariants[${index}]: verdict=violated without a counterexample (SGR rules)`)
      }
    })
    const lines = list("lines_checked")
      .filter(isPlainObject)
      .map((item) => (typeof item.line === "string" ? foldKbText(item.line) : ""))
    for (const required of INVARIANT_LINES) {
      const label = foldKbText(required.label)
      const covered = lines.some(
        (line) =>
          (label !== "" && line.includes(label)) || required.keywords.some((keyword) => coversKeyword(line, keyword)),
      )
      if (!covered) warnings.push(`lines_checked: mandatory line "${required.label}" is not covered`)
    }
  }

  if (schemaId === "meta/v1") {
    if (typeof value.gate === "string" && typeof value.verdict === "string" && value.gate !== value.verdict) {
      warnings.push(`verdict (${value.verdict}) differs from gate (${value.gate}); verdict is a synonym of gate`)
    }
    // The gate summarizes the reports: `gate=pass` over a failed or violated
    // child report is a claim the report cannot support. Warning only: older
    // reports must stay valid.
    if (value.gate === "pass") {
      const failed: number[] = []
      const violated: number[] = []
      list("reports").forEach((item, index) => {
        if (!isPlainObject(item)) return
        if (item.result === "fail") failed.push(index)
        if (Array.isArray(item.violations) && item.violations.length > 0) violated.push(index)
      })
      if (failed.length > 0) {
        warnings.push(`gate=pass with a failing report: reports[${failed.join(", ")}].result=fail`)
      }
      if (violated.length > 0) {
        warnings.push(`gate=pass with recorded violations: reports[${violated.join(", ")}].violations is not empty`)
      }
    }
  }

  if (schemaId === "redteam/v1") {
    const closing = strings("closing_list")
    const gaps = strings("coverage_gaps")
    if (value.verdict === "ready" && closing.length > 0) {
      warnings.push("invariant violated: closing_list is not empty while verdict=ready")
    }
    if (value.verdict === "not_ready" && closing.length === 0 && gaps.length === 0) {
      warnings.push("verdict=not_ready with an empty closing_list and coverage_gaps; rules demote it to ready")
    }
    // `closing_list` is the set of finding ids the red team closed: every id
    // must exist in `findings`, and a repeated id hides a missing one.
    const findingIds = new Set(
      list("findings")
        .filter(isPlainObject)
        .map((item) => item.id)
        .filter((id): id is string => typeof id === "string"),
    )
    const ghosts = closing.filter((id) => !findingIds.has(id))
    if (ghosts.length > 0) {
      warnings.push(`closing_list references ids not present in findings: ${[...new Set(ghosts)].join(", ")}`)
    }
    const duplicates = closing.filter((id, index) => closing.indexOf(id) !== index)
    if (duplicates.length > 0) {
      warnings.push(`closing_list has duplicate ids: ${[...new Set(duplicates)].join(", ")}`)
    }
  }

  if (schemaId === "context-lint/v1") {
    const files = list("files").filter(isPlainObject)
    const findings = files.flatMap((file) => (Array.isArray(file.findings) ? file.findings.filter(isPlainObject) : []))
    const majorIds = findings
      .filter((finding) => finding.severity === "MAJOR")
      .map((finding) => finding.id)
      .filter((id): id is string => typeof id === "string")
    const closing = strings("closing_list")
    // The verdict is a function of the findings, and `closing_list` is the set of
    // MAJOR ids: a report that claims `pass` over its own MAJOR finding, or that
    // lists something else, is a report whose closing_list cannot be trusted.
    if (value.verdict === "pass" && majorIds.length > 0) {
      warnings.push("verdict=pass with a MAJOR finding: verdict must be fail")
    }
    // Set equality, not just containment: a repeated id hides a missing one.
    const uniqueClosing = new Set(closing)
    if (
      uniqueClosing.size !== closing.length ||
      closing.length !== majorIds.length ||
      closing.some((id) => !majorIds.includes(id))
    ) {
      warnings.push(`closing_list must equal the MAJOR finding ids (${majorIds.join(", ") || "none"})`)
    }
    if (value.verdict === "pass" && files.length === 0) {
      warnings.push("verdict=pass with files=[]: no file was measured")
    }
    if (value.truncated === true) {
      warnings.push(
        "truncated=true: the finding list is capped; MAJOR findings are prioritized and a dropped MAJOR leaves a MAJOR marker, MINOR/INFO may be missing",
      )
      if (value.verdict === "pass") {
        warnings.push("truncated=true with verdict=pass: the capped list may hide a later finding; re-run after fixes")
      }
    }
  }

  return warnings
}

/**
 * Full pipeline: extract the report block, resolve its schema, validate it and
 * collect prompt-level warnings. Never throws for malformed input — every
 * outcome is a `ValidationReport` with a typed `code` when `valid` is false.
 */
export function checkReport(text: string, options: CheckReportOptions): ValidationReport {
  const available = [...options.schemas.keys()].sort()
  const expected = options.expectedSchema

  // The expected id is a property of the call, not of the report: it is checked
  // before extraction, so an unknown expected schema is E_UNKNOWN_SCHEMA even
  // when the text/file has no JSON block at all.
  if (expected !== undefined && !options.schemas.has(expected)) {
    return {
      valid: false,
      code: "E_UNKNOWN_SCHEMA",
      schema: expected,
      errors: [],
      warnings: [],
      message: `unknown expected schema "${expected}"`,
      hint: availableHint(available),
      available,
    }
  }

  const selected = selectReportJson(text)
  if (!selected.ok) {
    return {
      valid: false,
      code: selected.code,
      errors: [],
      warnings: [],
      message: selected.message,
      hint:
        selected.code === "E_NO_JSON"
          ? noJsonHint()
          : selected.code === "E_MULTIPLE_BLOCKS"
            ? multipleBlocksHint()
            : parseHint(),
    }
  }
  const value = selected.value
  const reported = isPlainObject(value) && typeof value.schema === "string" ? value.schema : undefined

  const schemaId = reported ?? expected
  if (schemaId === undefined) {
    return {
      valid: false,
      code: "E_UNKNOWN_SCHEMA",
      errors: [],
      warnings: [],
      message: 'the report has no "schema" field and no schema was expected',
      hint: availableHint(available),
      available,
    }
  }
  const schema = options.schemas.get(schemaId)
  if (schema === undefined) {
    return {
      valid: false,
      code: "E_UNKNOWN_SCHEMA",
      schema: schemaId,
      errors: [],
      warnings: [],
      message: `unknown schema id "${schemaId}"`,
      hint: availableHint(available),
      available,
    }
  }
  if (expected !== undefined && reported !== undefined && reported !== expected) {
    return {
      valid: false,
      code: "E_SCHEMA_MISMATCH",
      schema: reported,
      errors: [],
      warnings: [],
      message: `expected schema "${expected}", report declares "${reported}"`,
      hint: mismatchHint(expected, reported, available),
      available,
    }
  }
  let outcome: ValidationOutcome
  try {
    outcome = validateBounded(value, schema, ROOT, 0, MAX_VALIDATION_ERRORS)
  } catch (error) {
    // A validator defect must stay a typed answer, never an exception escaping
    // into the tool call (the public contract is "validate_report never throws").
    return {
      valid: false,
      code: "E_INTERNAL",
      schema: schemaId,
      errors: [],
      warnings: [],
      message: `validator could not process the report: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  const allErrors = outcome.errors.map((error) => ({ ...error, hint: schemaErrorHint(error) }))
  const truncated = outcome.truncated || allErrors.length > MAX_ERRORS
  const errors = truncated ? allErrors.slice(0, MAX_ERRORS) : allErrors
  if (errors.length > 0 || !isPlainObject(value)) {
    const first = errors[0]
    return {
      valid: false,
      code: "E_INVALID",
      schema: schemaId,
      errors,
      warnings: [],
      ...(truncated ? { truncated: true } : {}),
      message: truncated
        ? `report does not satisfy ${schemaId}: ${outcome.truncated ? "at least " : ""}${allErrors.length} validation error(s); first ${MAX_ERRORS} shown`
        : `report does not satisfy ${schemaId}: ${errors.length} validation error(s)`,
      ...(first === undefined ? {} : { hint: clipHint(`Fix ${first.path} first: ${first.hint ?? first.message}`) }),
    }
  }
  return {
    valid: true,
    schema: schemaId,
    errors: [],
    warnings: reportWarnings(schemaId, value),
  }
}

/**
 * Collect every keyword used anywhere in a schema document, including nested
 * `properties`/`items` nodes. Used by the test suite to reject schemas that
 * step outside `SUPPORTED_KEYWORDS`.
 */
export function collectSchemaKeywords(node: unknown, keywords: Set<string> = new Set()): Set<string> {
  if (!isPlainObject(node)) return keywords
  for (const [key, child] of Object.entries(node)) {
    keywords.add(key)
    if (key === "properties" && isPlainObject(child)) {
      for (const property of Object.values(child)) collectSchemaKeywords(property, keywords)
    } else if (key === "items") {
      collectSchemaKeywords(child, keywords)
    }
  }
  return keywords
}
