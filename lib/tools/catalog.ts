/**
 * tools/catalog — tool namespace constants, input schemas, the tool catalogue and JSON answer helpers.
 */
import { fileURLToPath } from "node:url"
import { DEFAULT_EXCLUDE } from "../snapshot"
import { asRecord, errorMessage } from "../util"

/** Tool namespace; canonical calls are `tools.orch_uni.<name>`. */
export const TOOL_NAMESPACE = "orch_uni"

/** Names inside the namespace, in registration order. */
export const TOOL_NAMES: readonly string[] = [
  "validate_report",
  "context_lint",
  "snapshot",
  "sessions",
  "session_stats",
  "list_tools",
]

/** Canonical tool ids as a model addresses them through the tool API. */
export const TOOL_IDS: readonly string[] = TOOL_NAMES.map((name) => `${TOOL_NAMESPACE}.${name}`)

/**
 * The only flat compatibility alias: older prompts named the validator
 * `orch_uni_validate_report`. It is registered a second time without a
 * namespace; `not_verified` on a live host (the unit harness covers it).
 */
export const COMPATIBILITY_VALIDATE_REPORT = "orch_uni_validate_report"

/** Flat alias → the canonical name it mirrors. */
export const COMPATIBILITY_ALIASES: Readonly<Record<string, string>> = {
  [COMPATIBILITY_VALIDATE_REPORT]: "validate_report",
}

/** Every effective id a model may see: canonical dot names plus the one alias. */
export const TOOL_EFFECTIVE_IDS: readonly string[] = [...TOOL_IDS, COMPATIBILITY_VALIDATE_REPORT]

/** Directory holding the shipped report schemas (`schemas/*.json`). */
export const SCHEMAS_DIRECTORY = fileURLToPath(new URL("../../schemas/", import.meta.url))

/** Storage key of the plugin-scoped session index. */
export const SESSION_INDEX_KEY = "session-index/v1"

export const SESSIONS_PAGE_SIZE = 200
export const SESSIONS_MAX_PAGES = 50

export function json(value: unknown): { content: string } {
  return { content: JSON.stringify(value) }
}

export function failure(code: string, message: string, extra: Record<string, unknown> = {}): { content: string } {
  return json({ ok: false, code, message, ...extra })
}

/**
 * `session.get` failures that mean the session is genuinely absent.
 *
 * A live host may throw with an empty message but a typed `_tag`/`name`/`code`;
 * the message regex is only a narrow fallback, so a transient `unknown database`
 * or `unknown host` stays `E_INTERNAL` and cannot masquerade as a missing session.
 */
export function isNotFoundError(error: unknown): boolean {
  const record = asRecord(error)
  if (record !== undefined) {
    for (const field of ["_tag", "name", "code"] as const) {
      const value = record[field]
      if (
        value === "Session.NotFoundError" ||
        value === "SessionNotFoundError" ||
        value === "NotFoundError" ||
        value === "ENOENT"
      ) {
        return true
      }
    }
  }
  return /session.*not.?found|unknown session/i.test(errorMessage(error))
}

/** `validate_report` input contract. */
export const VALIDATE_REPORT_INPUT = {
  type: "object",
  properties: {
    text: { type: "string", description: "Report text (use text or path)." },
    path: { type: "string", description: "Report file path (relative or absolute inside location)." },
    schema: { type: "string", description: 'Expected schema id, e.g. "empiric/v1".' },
    allowOutside: {
      type: "boolean",
      description: "Opt-in for paths outside the location; default false (E_OUT_OF_ROOT, no read).",
    },
    max_bytes: {
      type: "number",
      description: "Max size in bytes, file or inline text. Default: 2000000.",
    },
  },
} as const

/** `context_lint` input contract. */
export const CONTEXT_LINT_INPUT = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description: "File or directory to inspect, relative or absolute inside location. Default: location.",
    },
    max_lines: { type: "number", description: "Line budget. Default: 200." },
    max_tokens: { type: "number", description: "Token budget. Default: 2500." },
    max_words: {
      type: "number",
      description: "SPEC word budget. Default: 1500 (ceiling 2000).",
    },
    max_file_bytes: { type: "number", description: "Max file size in bytes. Default: 2000000." },
    max_files: { type: "number", description: "Max files per directory scan. Default: 500." },
    max_findings: {
      type: "number",
      description: "Per-file cap per severity; excess becomes a truncated marker. Default: 100.",
    },
    max_total_findings: {
      type: "number",
      description: "Global cap; MAJOR first, overflow becomes one MAJOR truncated marker. Default: 1000.",
    },
  },
} as const

/** `snapshot` input contract. */
export const SNAPSHOT_INPUT = {
  type: "object",
  required: ["path"],
  properties: {
    path: { type: "string", description: "Directory to snapshot (relative or absolute inside location)." },
    exclude: {
      type: "array",
      items: { type: "string" },
      description: `Extra names/prefixes to skip besides ${DEFAULT_EXCLUDE.join(", ")}.`,
    },
    allowOutside: {
      type: "boolean",
      description: "Opt-in for paths outside the location; default false (E_OUT_OF_ROOT, no scan).",
    },
    max_total_bytes: {
      type: "number",
      description: "Max total bytes hashed. Default: 268435456 (256 MiB).",
    },
    timeout_ms: {
      type: "number",
      description: "Wall-clock bound in ms. Default: 30000; 0 disables.",
    },
  },
} as const

/** `sessions` input contract. */
export const SESSIONS_INPUT = {
  type: "object",
  properties: {
    sessionID: { type: "string", description: "Parent session id. Default: the calling session." },
    recursive: { type: "boolean", description: "Walk the whole subtree, not just direct children." },
    cursor: {
      type: "string",
      description: "Opaque `session.list` cursor from truncated non-recursive next[]; invalid with recursive:true.",
    },
  },
} as const

/** `session_stats` input contract. */
export const SESSION_STATS_INPUT = {
  type: "object",
  properties: {
    sessionID: { type: "string", description: "Session to report. Default: the calling session." },
  },
} as const

/** `list_tools` input contract. */
export const LIST_TOOLS_INPUT = {
  type: "object",
  properties: {
    tool: {
      type: "string",
      description: 'Tool to expand, e.g. "validate_report" (adds schema ids and examples).',
    },
  },
} as const

/** Upper bound for one example in the `list_tools` answer. */
export const MAX_TOOL_EXAMPLE_CHARS = 1200

/** Canonical tool catalogue rendered by `list_tools`. */
export const TOOL_CATALOG: readonly { readonly name: string; readonly call: string; readonly summary: string }[] = [
  {
    name: "validate_report",
    call: 'tools.orch_uni.validate_report({ text: "<report>" }) or ({ path: "reports/x.md", schema: "empiric/v1" })',
    summary:
      "Validate an SGR report: extract exactly one schema ```json block (multiple → E_MULTIPLE_BLOCKS), resolve its schema, report errors, hints and warnings.",
  },
  {
    name: "context_lint",
    call: 'tools.orch_uni.context_lint({ path: "." })',
    summary:
      "Deterministic read-only audit of AGENTS.md/SPEC.md/CLAUDE.md: budget, vague phrases, links, sections, findings.",
  },
  {
    name: "snapshot",
    call: 'tools.orch_uni.snapshot({ path: "." })',
    summary: "Revision of a directory tree: per-file sha256 plus one aggregate hash for the verdict.",
  },
  {
    name: "sessions",
    call: 'tools.orch_uni.sessions({ sessionID: "ses_...", recursive: true })',
    summary: "List child sessions with agent, model, cost, tokens and time.",
  },
  {
    name: "session_stats",
    call: 'tools.orch_uni.session_stats({ sessionID: "ses_..." })',
    summary: "Protocol counters, limits and the persisted event journal of one session.",
  },
  {
    name: "list_tools",
    call: 'tools.orch_uni.list_tools({ tool: "validate_report" })',
    summary: "This catalogue, including schema ids and minimal examples for validate_report.",
  },
]

/** Keep one example small enough to be pasted back as a starting template. */
export function boundedExample(example: unknown): unknown {
  const text = JSON.stringify(example)
  if (text === undefined) return null
  return text.length <= MAX_TOOL_EXAMPLE_CHARS ? example : `${text.slice(0, MAX_TOOL_EXAMPLE_CHARS - 3)}...`
}
