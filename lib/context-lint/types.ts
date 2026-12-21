export type ContextKind = "agents" | "spec" | "claude" | "other"
export type ContextSeverity = "MAJOR" | "MINOR" | "INFO"
export type ContextFindingKind =
  | "budget"
  | "vague"
  | "duplicate"
  | "broken_link"
  | "missing_section"
  | "conflict"
  | "unverified_command"
  | "other"

export interface ContextFinding {
  readonly id: string
  readonly severity: ContextSeverity
  readonly kind: ContextFindingKind
  readonly evidence: string
  readonly detail: string
  readonly fix: string
}

export interface ContextFileResult {
  readonly path: string
  readonly kind: ContextKind
  readonly lines: number
  readonly words: number
  readonly chars: number
  readonly tokens_est: number
  readonly findings: ContextFinding[]
  /**
   * True when a cap dropped MINOR/INFO findings of this file or replaced excess
   * MAJOR findings with one MAJOR `truncated` marker (which stays in
   * `closing_list`).
   */
  readonly truncated?: boolean
}

export interface ContextLintResult {
  /** Schema id of this result, so the raw tool output is self-describing. */
  readonly schema: "context-lint/v1"
  readonly ok: true
  readonly verdict: "pass" | "fail"
  readonly closing_list: string[]
  readonly files: ContextFileResult[]
  readonly summary: string
  /**
   * True when a cap dropped findings. Above `maxTotalFindings` MAJOR findings
   * are kept first and the overflow is replaced by one MAJOR `truncated` marker
   * that stays in `closing_list`.
   */
  readonly truncated?: boolean
}

/** Typed refusal codes of `lintContext`. */
export type ContextLintCode =
  | "E_INPUT"
  | "E_NOT_FOUND"
  | "E_NO_FILES"
  | "E_IO"
  | "E_ABORTED"
  | "E_LIMIT_FILE"
  | "E_LIMIT_FILES"
  | "E_OUT_OF_ROOT"

export interface ContextLintFailure {
  /** Schema id of this payload, so a failure is self-describing like a report. */
  readonly schema: "context-lint-failure/v1"
  readonly ok: false
  readonly code: ContextLintCode
  readonly message: string
  /** Path the refusal refers to (limits, out-of-root). */
  readonly path?: string
  /** Observed size in bytes (`E_LIMIT_FILE`). */
  readonly bytes?: number
  /** Observed number of files (`E_LIMIT_FILES`). */
  readonly files?: number
  /** Limit that fired (`E_LIMIT_FILE`, `E_LIMIT_FILES`). */
  readonly max?: number
}

export type ContextLintOutcome = ContextLintResult | ContextLintFailure

export interface ContextLintOptions {
  /** Repository root; relative targets are resolved against it. */
  readonly root: string
  /** File or directory to inspect. Defaults to `root`. */
  readonly target?: string
  /** AGENTS/CLAUDE line budget. Default: 200. */
  readonly maxLines?: number
  /** AGENTS/CLAUDE token budget (estimated). Default: 2500. */
  readonly maxTokens?: number
  /** SPEC word budget. Default: 1500 (the authoring target; 2000 is the ceiling). */
  readonly maxWords?: number
  /** Largest file that may be read, in bytes. Default: 2_000_000. */
  readonly maxFileBytes?: number
  /** Most files a directory target may expand to. Default: 500. */
  readonly maxFiles?: number
  /** MINOR/INFO findings kept per file and the hard cap for MAJOR. Default: 100. */
  readonly maxFindingsPerFile?: number
  /**
   * Global cap for every finding. MAJOR findings are kept first; when they
   * overflow, `maxTotal` findings plus one MAJOR `truncated` marker are kept.
   * Default: 1000.
   */
  readonly maxTotalFindings?: number
  /** Optional abort signal, checked around reads and inside directory walks. */
  readonly signal?: AbortSignal
}

export const DEFAULT_MAX_FILE_BYTES = 2_000_000
export const DEFAULT_MAX_FILES = 500
export const DEFAULT_MAX_FINDINGS_PER_FILE = 100
export const DEFAULT_MAX_TOTAL_FINDINGS = 1000
/** Upper bound of a `detail` field that echoes source text. */
export const MAX_DETAIL_LENGTH = 120
/** Skipped-link INFO findings per scan; the rest is one counter finding. */
export const MAX_SKIPPED_LINK_FINDINGS = 10
/**
 * Link candidates collected from one file before the list is truncated; above
 * the cap the file is reported incomplete (MAJOR marker) instead of failing on
 * a merely large link list.
 */
export const MAX_LINK_CANDIDATES = 50_000
/** Candidates between abort checks and a macrotask yield. */
export const LINK_CHECK_YIELD = 100
/** Source characters between abort checks inside the linear link scanner. */
export const LINK_SCAN_ABORT_INTERVAL = 1_000
/**
 * Upper bound of every link-check cache (parent real paths, target real paths,
 * probed paths). A pathological file can mention 50k distinct parents/targets;
 * capping keeps the caches small without changing which links are reported
 * (a cache miss only costs one extra `realpath`/`existsSync`).
 */
export const LINK_CACHE_LIMIT = 5_000

export const SKIP = new Set(["node_modules", ".git", ".ae", "dist", "build", "target", "vendor"])
export const TARGET_NAME = /^(AGENTS|SPEC|CLAUDE)\.md$/i
/**
 * Linear: `<...>` (three or more dots) or a TODO/TBD/FIXME marker. A tag such
 * as `<DoD>` or a named slot `<name>` is markup, not a placeholder.
 */
export const PLACEHOLDER = /<\.{3,}>|\b(?:TODO|TBD|FIXME)\b/g
export const URI_SCHEME = /^[a-z][a-z0-9+.-]*:/i
export const HEADING = /^#{1,6}\s/
export const HEADING_LEVEL = /^(#{1,6})\s/
export const TABLE_ROW = /^\s*\|/
/** Optional `1.`/`2)` numbering after the `##` marker: `## 4. Requirements`. */
export const HEADING_PREFIX = "^#{1,6}\\s*(?:\\d+[.)]\\s*)?"
export const OPEN_QUESTIONS_HEADING = new RegExp(
  `${HEADING_PREFIX}(?:open questions|открытые вопросы)(?=$|[\\s:.,;—–-])`,
  "i",
)

export const COMMANDS_HEADING = new RegExp(`${HEADING_PREFIX}(?:commands?|команды)(?=$|[\\s:.,;—–-])`, "i")
export const TASK_TABLE_HEADER = /\|\s*(?:задача|task)\s*\|/i
/**
 * Shell tools a command section may name. `make` is matched separately: prose
 * "Make sure to be careful" is not a command, only a `make <target>` form is.
 */
export const SHELL_TOOL = /\b(?:npm|bun|pnpm|yarn|cargo|pytest)\b|\bgo[ \t]+test\b/i
/** `make` with a target; the stoplist keeps ordinary English prose out. */
export const MAKE_TARGET =
  /\bmake[ \t]+(?!sure\b|sense\b|it\b|them\b|this\b|that\b|these\b|those\b|a\b|an\b|the\b|no\b|not\b|any\b|both\b|your\b|our\b|their\b|him\b|her\b|me\b|us\b)(?:-{1,2}[\w-]+|[\w][\w./:-]*)/i
export const BOUNDARIES = /(never|никогда|ask first|сначала спроси|do not|не редактир|не коммит)/i
export const VERIFICATION = /(verification|verify|definition of done|определение готовности|готовност|готово|проверк)/i
export const DEFINITION_OF_DONE = /(definition of done|\bdod\b|готовност|готово)/i

/**
 * A non-goals heading: `## Non-goals`, `## 2. Goal and non-goals`,
 * `## Non-goals: A; B; C`. The optional group is the inline list after the label.
 * Every whitespace run is bounded: an unbounded `\s*` next to the lazy `.*?`
 * made a line of N spaces cost O(N²). `.*?` itself is linear because the tail
 * after the label is bounded.
 */
export const NON_GOALS_HEADING =
  /^#{1,6}[ \t]{0,8}(?:\d+[.)][ \t]{0,8})?.*?(?:non-goals?|non goals?|out of scope|не-цели|не цели|не делаем)(?:[ \t]{0,8}:[ \t]{0,8}(.*)|[ \t]{0,8})$/i

/** A wrapped or inline `Non-goals:` label. */
export const NON_GOALS_INLINE =
  /^\s*(?:[-*+]\s+)?(?:\*\*)?(?:non-goals?|non goals?|out of scope|не-цели|не цели|не делаем)(?:\*\*)?\s*[::]\s*(?:\*\*)?\s*(.*)$/i
export const NONE_ITEM = /^(?:none|nothing|n\/a|na|нет|никаких|отсутствуют)\s*[.!]?$/i

export const VAGUE: readonly { readonly term: string; readonly pattern: RegExp }[] = [
  { term: "clean", pattern: /\bclean\b/i },
  { term: "best practices", pattern: /\bbest practices?\b/i },
  { term: "robust", pattern: /\brobust\b/i },
  { term: "properly", pattern: /\bproperly\b/i },
  { term: "carefully", pattern: /\bcarefully\b/i },
  { term: "optimally", pattern: /\boptimally\b/i },
  { term: "аккуратно", pattern: /аккуратн/i },
  { term: "правильно", pattern: /правильн/i },
  { term: "оптимально", pattern: /оптимальн/i },
  { term: "качественно", pattern: /качественн/i },
  { term: "удобно", pattern: /удобн/i },
  { term: "надёжно", pattern: /надёжн/i },
]

/** Thrown by the directory walk when the caller aborted; mapped to `E_ABORTED`. */
