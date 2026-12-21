/**
 * tools/small-tools — executors of snapshot, context_lint and list_tools.
 */

import { lintContext } from "../context-lint"
import { DEFAULT_EXCLUDE, DEFAULT_LIMITS, isSnapshotFailure, snapshotTree } from "../snapshot"
import { asRecord, errorMessage } from "../util"
import {
  boundedExample,
  COMPATIBILITY_VALIDATE_REPORT,
  failure,
  json,
  MAX_TOOL_EXAMPLE_CHARS,
  TOOL_CATALOG,
  TOOL_NAMES,
  TOOL_NAMESPACE,
} from "./catalog"
import { escapesRoot, outOfRoot, resolveRoot } from "./files"
import { loadSchemaRegistry, type SchemaEntry, SchemaIoError } from "./schema-registry"

export function createSnapshotTool({
  directory,
}: {
  readonly directory: string
}): (input: unknown, toolContext: { readonly signal: AbortSignal }) => Promise<{ content: string }> {
  const snapshotTool = async (
    input: unknown,
    toolContext: { readonly signal: AbortSignal },
  ): Promise<{ content: string }> => {
    const record = asRecord(input)
    if (record === undefined) return failure("E_INPUT", 'input must be an object with a "path" field')
    const { path: target, exclude, allowOutside, max_total_bytes, timeout_ms } = record
    if (typeof target !== "string" || target === "") return failure("E_INPUT", '"path" must be a non-empty string')
    if (exclude !== undefined && (!Array.isArray(exclude) || exclude.some((item) => typeof item !== "string"))) {
      return failure("E_INPUT", '"exclude" must be an array of strings')
    }
    if (allowOutside !== undefined && typeof allowOutside !== "boolean") {
      return failure("E_INPUT", '"allowOutside" must be a boolean')
    }
    if (
      max_total_bytes !== undefined &&
      (typeof max_total_bytes !== "number" || !Number.isFinite(max_total_bytes) || max_total_bytes <= 0)
    ) {
      return failure("E_INPUT", '"max_total_bytes" must be a positive number')
    }
    if (
      timeout_ms !== undefined &&
      (typeof timeout_ms !== "number" || !Number.isFinite(timeout_ms) || timeout_ms < 0)
    ) {
      return failure("E_INPUT", '"timeout_ms" must be a non-negative number')
    }
    const root = resolveRoot(directory, target)
    if (allowOutside !== true && (await escapesRoot(directory, root))) {
      return outOfRoot(target, root, directory)
    }
    const outcome = await snapshotTree({
      root,
      exclude: [...new Set([...DEFAULT_EXCLUDE, ...((exclude as string[] | undefined) ?? [])])],
      ...(max_total_bytes === undefined ? {} : { limits: { ...DEFAULT_LIMITS, maxTotalBytes: max_total_bytes } }),
      ...(timeout_ms === undefined ? {} : { timeoutMs: timeout_ms }),
      signal: toolContext.signal,
    })
    if (isSnapshotFailure(outcome)) return failure(outcome.code, outcome.message)
    return json({ root: outcome.root, files: outcome.files, aggregate: outcome.aggregate })
  }
  return snapshotTool
}

export function createContextLintTool({
  directory,
}: {
  readonly directory: string
}): (input: unknown, toolContext: { readonly signal?: AbortSignal } | undefined) => Promise<{ content: string }> {
  const contextLintTool = async (
    input: unknown,
    toolContext: { readonly signal?: AbortSignal } | undefined,
  ): Promise<{ content: string }> => {
    // A failure is not a report: it carries the `context-lint-failure/v1` id so it
    // validates against that schema and never passes as a `context-lint/v1` report.
    const lintFailure = (code: string, message: string, extra: Record<string, unknown> = {}) =>
      failure(code, message, { schema: "context-lint-failure/v1", ...extra })
    const record = input === undefined ? {} : asRecord(input)
    if (record === undefined)
      return lintFailure(
        "E_INPUT",
        "input must be an object ({path?, max_lines?, max_tokens?, max_words?, max_file_bytes?, max_files?, max_findings?, max_total_findings?})",
      )
    const {
      path: target,
      max_lines,
      max_tokens,
      max_words,
      max_file_bytes,
      max_files,
      max_findings,
      max_total_findings,
    } = record
    if (target !== undefined && (typeof target !== "string" || target === "")) {
      return lintFailure("E_INPUT", '"path" must be a non-empty string')
    }
    for (const [key, value] of [
      ["max_lines", max_lines],
      ["max_tokens", max_tokens],
      ["max_words", max_words],
      ["max_file_bytes", max_file_bytes],
      ["max_files", max_files],
      ["max_findings", max_findings],
      ["max_total_findings", max_total_findings],
    ] as const) {
      if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value <= 0)) {
        return lintFailure("E_INPUT", `"${key}" must be a positive number`)
      }
    }
    // The host may call an executor without a context (`execute(input, {})`), and
    // some builds pass no signal at all: fall back to a local controller instead
    // of throwing on `undefined.signal`.
    const controller = new AbortController()
    const signal = toolContext?.signal ?? controller.signal
    if (signal.aborted) return lintFailure("E_ABORTED", "context lint aborted")
    const outcome = await lintContext({
      root: directory,
      ...(target === undefined ? {} : { target: target as string }),
      ...(max_lines === undefined ? {} : { maxLines: max_lines as number }),
      ...(max_tokens === undefined ? {} : { maxTokens: max_tokens as number }),
      ...(max_words === undefined ? {} : { maxWords: max_words as number }),
      ...(max_file_bytes === undefined ? {} : { maxFileBytes: max_file_bytes as number }),
      ...(max_files === undefined ? {} : { maxFiles: max_files as number }),
      ...(max_findings === undefined ? {} : { maxFindingsPerFile: max_findings as number }),
      ...(max_total_findings === undefined ? {} : { maxTotalFindings: max_total_findings as number }),
      signal,
    })
    if (!outcome.ok) {
      const extra: Record<string, unknown> = {}
      if (outcome.path !== undefined) extra.path = outcome.path
      if (outcome.bytes !== undefined) extra.bytes = outcome.bytes
      if (outcome.files !== undefined) extra.files = outcome.files
      if (outcome.max !== undefined) extra.max = outcome.max
      return lintFailure(outcome.code, outcome.message, extra)
    }
    return json(outcome)
  }
  return contextLintTool
}

export function createListToolsTool({
  schemasDirectory,
}: {
  readonly schemasDirectory: string
}): (input: unknown, toolContext: { readonly signal?: AbortSignal } | undefined) => Promise<{ content: string }> {
  const listToolsTool = async (
    input: unknown,
    toolContext: { readonly signal?: AbortSignal } | undefined,
  ): Promise<{ content: string }> => {
    const record = input === undefined ? {} : asRecord(input)
    if (record === undefined) return failure("E_INPUT", "input must be an object ({tool?})")
    const { tool } = record
    if (tool !== undefined && (typeof tool !== "string" || tool === "")) {
      return failure("E_INPUT", '"tool" must be a non-empty string')
    }
    const wanted = tool as string | undefined
    if (wanted !== undefined && !TOOL_NAMES.includes(wanted)) {
      return failure("E_INPUT", `unknown tool "${wanted}"`, {
        available: TOOL_NAMES,
        hint: `Use tools.orch_uni.list_tools() or one of: ${TOOL_NAMES.join(", ")}.`,
      })
    }
    const response: Record<string, unknown> = {
      ok: true,
      namespace: TOOL_NAMESPACE,
      canonical: "tools.orch_uni.<name>({...})",
      tools: TOOL_CATALOG.map((entry) => ({ name: entry.name, call: entry.call, summary: entry.summary })),
      compatibility: {
        [COMPATIBILITY_VALIDATE_REPORT]: {
          preferred: "tools.orch_uni.validate_report",
          note: "flat alias kept for older prompts; registration on a live host is not_verified",
        },
      },
    }
    if (wanted === "validate_report") {
      if (toolContext?.signal?.aborted === true) return failure("E_ABORTED", "listing aborted")
      let registry: Map<string, SchemaEntry>
      try {
        registry = await loadSchemaRegistry(schemasDirectory)
      } catch (error) {
        if (error instanceof SchemaIoError) {
          return failure(error.code, error.message, {
            directory: error.directory,
            ...(error.file === undefined ? {} : { file: error.file }),
          })
        }
        return failure("E_SCHEMA_IO", `cannot load schemas from ${schemasDirectory}: ${errorMessage(error)}`, {
          directory: schemasDirectory,
        })
      }
      response.schemas = [...registry].map(([id, entry]) => ({
        id,
        required: entry.schema.required ?? [],
        example: boundedExample(entry.example),
      }))
      response.exampleMaxChars = MAX_TOOL_EXAMPLE_CHARS
      response.hint =
        'Paste one example into a fenced ```json block, replace the sample values, and keep the "schema" field. Warnings are advisory; errors block the report.'
    }
    return json(response)
  }
  return listToolsTool
}
