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
    text: { type: "string", description: "Report text to validate (use either text or path)." },
    path: { type: "string", description: "Path to a report file, absolute or relative to the location directory." },
    schema: { type: "string", description: 'Expected schema id, e.g. "empiric/v1".' },
    allowOutside: {
      type: "boolean",
      description: "Opt-in: allow a path outside the location directory. Default false (typed E_OUT_OF_ROOT, no read).",
    },
    max_bytes: {
      type: "number",
      description: "Largest report (file read or inline text) in bytes. Default: 2000000.",
    },
  },
} as const

/** `context_lint` input contract. */
export const CONTEXT_LINT_INPUT = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description:
        "File or directory to inspect, absolute or relative to the location directory. Default: the location directory.",
    },
    max_lines: { type: "number", description: "AGENTS/CLAUDE line budget. Default: 200." },
    max_tokens: { type: "number", description: "AGENTS/CLAUDE estimated token budget. Default: 2500." },
    max_words: {
      type: "number",
      description: "SPEC word budget. Default: 1500 (the authoring target); the documented ceiling is 2000.",
    },
    max_file_bytes: { type: "number", description: "Largest file that may be read, in bytes. Default: 2000000." },
    max_files: { type: "number", description: "Most files a directory target may expand to. Default: 500." },
    max_findings: {
      type: "number",
      description:
        "Per-file cap: MINOR/INFO findings kept, and the hard cap for MAJOR (excess becomes one MAJOR truncated finding). Default: 100.",
    },
    max_total_findings: {
      type: "number",
      description:
        "Global cap for all findings; MAJOR are kept first, the MAJOR overflow becomes one MAJOR truncated marker in closing_list. Default: 1000.",
    },
  },
} as const

/** `snapshot` input contract. */
export const SNAPSHOT_INPUT = {
  type: "object",
  required: ["path"],
  properties: {
    path: { type: "string", description: "Directory to snapshot, absolute or relative to the location directory." },
    exclude: {
      type: "array",
      items: { type: "string" },
      description: `Extra names or relative prefixes to skip, on top of ${DEFAULT_EXCLUDE.join(", ")}.`,
    },
    allowOutside: {
      type: "boolean",
      description: "Opt-in: allow a path outside the location directory. Default false (typed E_OUT_OF_ROOT, no scan).",
    },
    max_total_bytes: {
      type: "number",
      description: "Total bytes that may be hashed across the snapshot. Default: 268435456 (256 MiB).",
    },
    timeout_ms: {
      type: "number",
      description: "Wall-clock bound for the whole snapshot in ms. Default: 30000; 0 disables the bound.",
    },
  },
} as const

/** `sessions` input contract. */
export const SESSIONS_INPUT = {
  type: "object",
  properties: {
    sessionID: { type: "string", description: "Parent session id. Default: the calling session." },
    recursive: { type: "boolean", description: "Walk the whole subtree instead of direct children only." },
    cursor: {
      type: "string",
      description:
        "Opaque `session.list` cursor to resume from (a `next[].cursor` of a truncated non-recursive answer); " +
        "not valid with recursive:true.",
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
      description: 'Optional tool name to expand, e.g. "validate_report" (adds schema ids and minimal examples).',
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
