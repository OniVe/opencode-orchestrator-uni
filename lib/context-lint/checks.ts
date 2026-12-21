/**
 * context-lint/checks — command detection, section checks and chain checks.
 */

import type { FindingSink } from "./findings"
import { backtickRun, headingLevel, maskCode } from "./mask"
import { acSkipLines, collectRequirements, countNonGoals, scanAcTables } from "./sections"
import { abortGate, SECTION_ABORT_LINES } from "./text"
import {
  BOUNDARIES,
  COMMANDS_HEADING,
  type ContextFileResult,
  DEFINITION_OF_DONE,
  MAKE_TARGET,
  SHELL_TOOL,
  TABLE_ROW,
  TASK_TABLE_HEADER,
  VERIFICATION,
} from "./types"

export function commandSources(lines: readonly string[], fenceMasked: readonly string[]): string {
  const parts: string[] = []
  // Fences, `<pre>` and indented code only: a comment line is not blanked here,
  // so a commented command is not mistaken for a code block.
  const code = maskCode(lines, { inlineCode: false, comments: false }).masked
  let commandsLevel: number | undefined
  let taskTable = false
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index]
    const level = headingLevel(raw)
    if (level !== undefined) {
      if (COMMANDS_HEADING.test(raw)) commandsLevel = level
      else if (commandsLevel !== undefined && level <= commandsLevel) commandsLevel = undefined
    }
    taskTable = TABLE_ROW.test(raw) ? taskTable || TASK_TABLE_HEADER.test(raw) : false
    const fenced = raw.trim() !== "" && (code[index] ?? "").trim() === ""
    // A line that is blank in the comment-aware mask but not in the code mask is
    // comment content: `<!-- npm install -->` and a backticked command inside a
    // multi-line comment are not commands.
    const commented = !fenced && raw.trim() !== "" && (fenceMasked[index] ?? "").trim() === ""
    if (commented) continue
    if (fenced || commandsLevel !== undefined || taskTable) parts.push(raw)
    if (raw.includes("`")) {
      for (const match of raw.matchAll(/`+([^`\n]*)`+/g)) parts.push(match[1])
    }
  }
  return parts.join("\n")
}

export function hasCommand(commands: string): boolean {
  return SHELL_TOOL.test(commands) || MAKE_TARGET.test(commands)
}

/**
 * Structural section checks. Commands/Boundaries/Verification/Definition of done
 * read the full mask (`masked`): a command or a check that exists only as inline
 * code is a sample, not a rule. Requirements and AC read `fenceMasked`: inline
 * code keeps its text there (`AC1.1`, `R1`). Non-goals read `sectionMasked`,
 * which also keeps 4-space bullets visible: a bullet under the label is an item,
 * not code. `lines` is the raw text: it is the only place where the body of a
 * fenced block is still visible for the commands check.
 */
export async function checkSections(
  file: ContextFileResult,
  lines: readonly string[],
  fenceMasked: readonly string[],
  sectionMasked: readonly string[],
  masked: readonly string[],
  sink: FindingSink,
  signal: AbortSignal | undefined,
): Promise<void> {
  const text = masked.join("\n")
  if (file.kind === "agents" || file.kind === "claude") {
    if (
      !masked.some((line) => COMMANDS_HEADING.test(line)) &&
      !TASK_TABLE_HEADER.test(text) &&
      !hasCommand(commandSources(lines, fenceMasked))
    ) {
      sink.push({
        severity: "MINOR",
        kind: "missing_section",
        evidence: `${file.path}:1`,
        detail: "no commands section",
        fix: "Add install/build/test/lint/run commands.",
      })
    }
    if (!BOUNDARIES.test(text)) {
      sink.push({
        severity: "MINOR",
        kind: "missing_section",
        evidence: `${file.path}:1`,
        detail: "no Never / Ask first boundaries",
        fix: "Add secrets, generated files, prod and migration boundaries.",
      })
    }
    if (!VERIFICATION.test(text)) {
      sink.push({
        severity: "MINOR",
        kind: "missing_section",
        evidence: `${file.path}:1`,
        detail: "no verification / definition of done",
        fix: "Add the check chain that must be green before done.",
      })
    }
  }
  if (file.kind === "spec") {
    const nonGoals = await countNonGoals(sectionMasked, signal)
    if (!nonGoals.present) {
      sink.push({
        severity: "MAJOR",
        kind: "missing_section",
        evidence: `${file.path}:1`,
        detail: "no non-goals",
        fix: "Add 3–7 things the feature deliberately does not do.",
      })
    } else if (nonGoals.count < 3 || nonGoals.count > 7) {
      sink.push({
        severity: "MAJOR",
        kind: "missing_section",
        evidence: `${file.path}:1`,
        detail: `${nonGoals.count} non-goals; expected 3–7 items`,
        fix: "List 3–7 things the feature deliberately does not do.",
      })
    }
    const scan = scanAcTables(fenceMasked)
    const requirements = await collectRequirements(fenceMasked, acSkipLines(scan), signal)
    // A heading alone is not a requirement set: at least one R line or R table
    // row outside the AC material must exist, otherwise a `## Requirements`
    // stub with an AC table R cell would pass.
    if (requirements.size === 0) {
      sink.push({
        severity: "MAJOR",
        kind: "missing_section",
        evidence: `${file.path}:1`,
        detail: "no numbered requirements",
        fix: "Add R1..Rn, one observable behavior per requirement.",
      })
    }
    // Acceptance evidence is block-aware: a valid AC table, a headed AC table
    // that is missing its Test column (reported by `checkAcRows`), or a
    // headerless AC-id row. A headed traceability table is none of these.
    const hasAcceptance = scan.tables.length > 0 || scan.withoutTest.length > 0 || scan.headerless.length > 0
    if (!hasAcceptance) {
      sink.push({
        severity: "MAJOR",
        kind: "missing_section",
        evidence: `${file.path}:1`,
        detail: "no acceptance criteria",
        fix: "Add Given/When/Then AC with a test per row.",
      })
    }
    if (!DEFINITION_OF_DONE.test(text)) {
      sink.push({
        severity: "MINOR",
        kind: "missing_section",
        evidence: `${file.path}:1`,
        detail: "no definition of done",
        fix: "Add a 5–8 item done checklist.",
      })
    }
  }
}

/**
 * A top-level `and`/`и` join: never inside `(…)`, `[…]`, `{…}` or a code span.
 * `and` must be a whole word and `и` a separate word, so `Android` and `импорт`
 * do not match.
 */
export function topLevelJoin(text: string): boolean {
  let depth = 0
  let ticks = 0
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (character === "`") {
      const run = backtickRun(text, index)
      ticks = ticks === 0 ? run : run === ticks ? 0 : ticks
      index += run - 1
      continue
    }
    if (ticks > 0) continue
    if (character === "(" || character === "[" || character === "{") {
      depth += 1
      continue
    }
    if (character === ")" || character === "]" || character === "}") {
      depth = Math.max(0, depth - 1)
      continue
    }
    if (depth > 0 || index === 0) continue
    if (!/[\s,;:(]/.test(text[index - 1])) continue
    const rest = text.slice(index)
    if (/^and\b/i.test(rest)) return true
    if (/^и(?=$|[\s,;:.!?—–-])/i.test(rest)) return true
  }
  return false
}

export async function checkAndChains(
  file: ContextFileResult,
  lines: readonly string[],
  sink: FindingSink,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (file.kind !== "spec") return
  for (let index = 0; index < lines.length; index += 1) {
    if (index % SECTION_ABORT_LINES === 0) await abortGate(signal)
    const line = lines[index]
    // `trimStart()` + a bounded run: the old `^\s*[-*]?\s*\*{0,2}` chain was
    // O(N²) on a line of N spaces.
    if (!/^(?:[-*][ \t]*)?\*{0,2}R\d+/i.test(line.trimStart())) continue
    if (topLevelJoin(line)) {
      sink.push({
        severity: "MINOR",
        kind: "other",
        evidence: `${file.path}:${index + 1}`,
        detail: "requirement joins multiple behaviors",
        fix: "Split into separate R items.",
      })
    }
  }
}

/** BOM out, CRLF/CR in; the trailing newline is not a content line. */
export function normalizedLines(text: string): { readonly lines: string[]; readonly body: string } {
  const normalized = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n")
  const body = normalized.endsWith("\n") ? normalized.slice(0, -1) : normalized
  return { lines: body.split("\n"), body: normalized }
}

/**
 * Lint one file or the target files under a directory.
 * `ok: true` means the check ran; `verdict: "fail"` is a lint verdict, not an execution error.
 */
