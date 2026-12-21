/**
 * context-lint — deterministic, read-only checks for instruction files.
 *
 * The tool is the mechanical half of the `context-lint` agent: it measures
 * budget, finds vague phrases, duplicate lines, broken relative links,
 * placeholders, dates in the first lines and missing structural sections. The
 * agent adds the semantic half (conflicts, testability, SPEC intent).
 *
 * Every check is pure with respect to the workspace: files are only read, and
 * the result is a plain object. The caller (`lib/tools.ts`) turns it into a
 * JSON tool body; failures are typed codes, not thrown errors.
 *
 * Containment and cost are part of the contract:
 * - links and explicit targets never leave `root` (`E_OUT_OF_ROOT`); the
 *   lexical check is a fast path, the authoritative one is `realpath`, so a
 *   symlink/junction pointing outside the root is skipped or refused;
 * - a UNC/backslash/URI target is never handed to `existsSync` (a network path
 *   would block the event loop for the SMB timeout);
 * - reads are capped by `maxFileBytes`, directory expansion by `maxFiles`, and
 *   findings by `maxFindingsPerFile`/`maxTotalFindings` during the scan. A cap
 *   never hides MAJOR silently: above the per-file cap the excess is replaced by
 *   one MAJOR `truncated` finding that stays in `closing_list`; `truncated`
 *   reports every capped list;
 * - line-oriented parsers scan every line, however long: the link, placeholder
 *   and section-heading regexes are linear (no unbounded `\s*` chain next to a
 *   lazy `.*?`), so a minified line cannot make matching quadratic and a long
 *   line cannot hide a broken link or placeholder behind a skip; the section
 *   checks yield to the event loop every `SECTION_ABORT_LINES` lines, so a
 *   timer-driven abort wins there too;
 * - code fences, inline code and HTML comments are masked once and every
 *   content check reads the masked lines: a sample is not a rule;
 * - nothing is dropped silently: an unclosed fence, a link target outside the
 *   root and a directory below the depth limit each leave an INFO finding, and
 *   a code span without a closing run is literal text (CommonMark), not a mask
 *   to the end of the line.
 */

export { lintContext } from "./context-lint/lint"
export { readCappedFile } from "./context-lint/text"
export type {
  ContextFileResult,
  ContextFinding,
  ContextFindingKind,
  ContextKind,
  ContextLintCode,
  ContextLintFailure,
  ContextLintOptions,
  ContextLintOutcome,
  ContextLintResult,
  ContextSeverity,
} from "./context-lint/types"
