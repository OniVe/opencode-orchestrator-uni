import { headingLevel, type MaskedLines } from "./mask"
import { abortGate, clip, SECTION_ABORT_LINES } from "./text"
import { type ContextFileResult, type ContextFinding, OPEN_QUESTIONS_HEADING, PLACEHOLDER, VAGUE } from "./types"

export interface FindingSink {
  readonly kept: Omit<ContextFinding, "id">[]
  readonly truncated: boolean
  readonly majorDropped: boolean
  readonly minorDropped: boolean
  push(finding: Omit<ContextFinding, "id">): void
}

export function createSink(maxFindingsPerFile: number): FindingSink {
  const kept: Omit<ContextFinding, "id">[] = []
  let majors = 0
  let minors = 0
  let majorDropped = false
  let minorDropped = false
  return {
    kept,
    get truncated() {
      return majorDropped || minorDropped
    },
    get majorDropped() {
      return majorDropped
    },
    get minorDropped() {
      return minorDropped
    },
    push(finding) {
      if (finding.severity === "MAJOR") {
        if (majors >= maxFindingsPerFile) {
          majorDropped = true
          return
        }
        majors += 1
        kept.push(finding)
        return
      }
      if (minors >= maxFindingsPerFile) {
        minorDropped = true
        return
      }
      minors += 1
      kept.push(finding)
    },
  }
}

export function checkBudget(
  file: ContextFileResult,
  sink: FindingSink,
  maxLines: number,
  maxTokens: number,
  maxWords: number,
): void {
  if (file.kind === "agents" || file.kind === "claude") {
    if (file.lines > maxLines) {
      sink.push({
        severity: "MAJOR",
        kind: "budget",
        evidence: `${file.path}:1`,
        detail: `${file.lines} lines > ${maxLines} budget`,
        fix: "Move procedures to docs/skills; keep commands, boundaries and pointers.",
      })
    } else if (file.lines > Math.round(maxLines * 0.75)) {
      sink.push({
        severity: "MINOR",
        kind: "budget",
        evidence: `${file.path}:1`,
        detail: `${file.lines} lines is close to the ${maxLines}-line budget`,
        fix: "Cut rules that are not used in most sessions.",
      })
    }
    if (file.tokens_est > maxTokens) {
      sink.push({
        severity: "MAJOR",
        kind: "budget",
        evidence: `${file.path}:1`,
        detail: `~${file.tokens_est} tokens > ${maxTokens} budget`,
        fix: "Move long procedures to references; keep only high-signal rules.",
      })
    }
  } else if (file.kind === "spec") {
    if (file.words > maxWords) {
      sink.push({
        severity: "MAJOR",
        kind: "budget",
        evidence: `${file.path}:1`,
        detail: `${file.words} words > ${maxWords} budget`,
        fix: "Split the spec via a roadmap/spec-of-specs; keep one feature per file.",
      })
    } else if (file.words > Math.round(maxWords * 0.8)) {
      sink.push({
        severity: "MINOR",
        kind: "budget",
        evidence: `${file.path}:1`,
        detail: `${file.words} words is close to the ${maxWords}-word budget`,
        fix: "Remove restated context and implementation details.",
      })
    }
  }
}

export async function checkVague(
  file: ContextFileResult,
  lines: readonly string[],
  sink: FindingSink,
  signal: AbortSignal | undefined,
): Promise<void> {
  const seen = new Map<string, number>()
  for (let index = 0; index < lines.length; index += 1) {
    if (index % SECTION_ABORT_LINES === 0) await abortGate(signal)
    for (const { term, pattern } of VAGUE) {
      if (pattern.test(lines[index]) && !seen.has(term)) seen.set(term, index + 1)
    }
  }
  if (seen.size >= 3) {
    const [term, line] = [...seen.entries()][0] as [string, number]
    sink.push({
      severity: "MAJOR",
      kind: "vague",
      evidence: `${file.path}:${line}`,
      detail: `${seen.size} distinct vague phrases (${[...seen.keys()].join(", ")}; first: ${term})`,
      fix: "Replace each with a testable rule or delete it.",
    })
    return
  }
  for (const [term, line] of seen) {
    sink.push({
      severity: "MINOR",
      kind: "vague",
      evidence: `${file.path}:${line}`,
      detail: `vague phrase "${term}"`,
      fix: "Make it testable or delete it.",
    })
  }
}

export async function checkDuplicates(
  file: ContextFileResult,
  masked: readonly string[],
  sink: FindingSink,
  signal: AbortSignal | undefined,
): Promise<void> {
  const seen = new Map<string, number>()
  for (let index = 0; index < masked.length; index += 1) {
    if (index % SECTION_ABORT_LINES === 0) await abortGate(signal)
    // Code samples repeat on purpose: the mask blanks fences, inline code and
    // comments, so a copy-pasted snippet is not a duplicate rule.
    const line = masked[index].trim()
    if (line.length < 40 || line.startsWith("|")) continue
    const normalized = line.replace(/\s+/g, " ")
    const first = seen.get(normalized)
    if (first === undefined) {
      seen.set(normalized, index + 1)
      continue
    }
    // No inner duplicate cap: the finding sink bounds the output, and a cap here
    // would silently hide duplicates.
    sink.push({
      severity: "MINOR",
      kind: "duplicate",
      evidence: `${file.path}:${index + 1}`,
      detail: `duplicates line ${first}`,
      fix: "Keep one copy; link to the source instead.",
    })
  }
}

/**
 * Canonical path of an existing entry, or `undefined` when it does not exist or
 * cannot be resolved. Unlike `canonical`, a failure is not replaced by a
 * lexical guess: the caller must not probe a path whose real parent is unknown.
 */

export async function checkPlaceholders(
  file: ContextFileResult,
  lines: readonly string[],
  masked: readonly string[],
  sink: FindingSink,
  signal: AbortSignal | undefined,
): Promise<void> {
  let openQuestionsLevel: number | undefined
  for (let index = 0; index < lines.length; index += 1) {
    if (index % SECTION_ABORT_LINES === 0) await abortGate(signal)
    const raw = lines[index]
    // Masked text loses code and comments but keeps headings: a `## Open
    // questions` inside a fence must not open the allowance.
    const line = masked[index] ?? raw
    const level = headingLevel(line)
    if (level !== undefined) {
      if (OPEN_QUESTIONS_HEADING.test(line)) openQuestionsLevel = level
      else if (openQuestionsLevel !== undefined && level <= openQuestionsLevel) openQuestionsLevel = undefined
    }
    const openQuestions = openQuestionsLevel !== undefined
    for (const match of line.matchAll(PLACEHOLDER)) {
      const marker = /^(?:TODO|TBD|FIXME)$/i.test(match[0])
      if (marker && openQuestions) continue
      sink.push({
        severity: "MAJOR",
        kind: "other",
        evidence: `${file.path}:${index + 1}`,
        detail: clip(`placeholder "${match[0]}"`),
        fix: "Fill it or move it to an explicit open-questions block.",
      })
      break
    }
  }
}

/**
 * Report every region the mask swallowed to the end of the file. The state comes
 * from the same `maskCode` pass that produced the masked lines, so a fence marker
 * inside a comment, `<pre>` or indented code is never mistaken for an unclosed
 * fence. INFO keeps the verdict unchanged (CommonMark says it is code) while
 * making the unchecked remainder visible.
 */
export function checkMaskedRegions(file: ContextFileResult, mask: MaskedLines, sink: FindingSink): void {
  const unclosed: readonly (readonly [string, number | undefined])[] = [
    ["fence", mask.unclosedFenceLine],
    ["<pre>", mask.unclosedPreLine],
    ["HTML comment", mask.unclosedCommentLine],
  ]
  for (const [marker, line] of unclosed) {
    if (line === undefined) continue
    sink.push({
      severity: "INFO",
      kind: "other",
      evidence: `${file.path}:${line}`,
      detail: `unclosed ${marker} at line ${line}; the rest of the file is masked and not checked`,
      fix: `Close the ${marker} so the following content is checked.`,
    })
  }
}

export function checkFirstLines(file: ContextFileResult, lines: readonly string[], sink: FindingSink): void {
  const head = lines.slice(0, 3).join("\n")
  if (/(?:19|20)\d{2}-\d{2}-\d{2}|\bv?\d+\.\d+\.\d+\b/.test(head)) {
    sink.push({
      severity: "MINOR",
      kind: "other",
      evidence: `${file.path}:1`,
      detail: "date or version in the first three lines",
      fix: "Move it down; it breaks prefix caching.",
    })
  }
}

/**
 * Split an inline list at the top level only: never inside `(…)`, `[…]`, `{…}`,
 * a backtick span of any width (``…``), an HTML `<code …>…</code>` span or a
 * `<pre>…</pre>` span. Separators are `;`, `,`, `X and Y` / `X и Y` and a
 * numbered marker (`1.`/`2)`); a comma or semicolon inside brackets or code is
 * content.
 */
