import { HEADING_LEVEL } from "./types"

export function backtickRun(text: string, index: number): number {
  let run = 1
  while (text[index + run] === "`") run += 1
  return run
}

/**
 * End index (inclusive) of an HTML open tag `<name …>` starting at `index`, or
 * `undefined` when this position is not that tag. `<code>`/`<code class=…>` and
 * `<pre>`/`<pre class=…>` match; `<codes>` does not.
 */
export function htmlOpenTagEnd(text: string, index: number, name: string): number | undefined {
  if (text.slice(index, index + name.length + 1).toLowerCase() !== `<${name}`) return undefined
  const next = text[index + name.length + 1]
  if (next !== ">" && next !== undefined && !/\s/.test(next)) return undefined
  const close = text.indexOf(">", index + name.length + 1)
  return close === -1 ? undefined : close
}

/**
 * End index (inclusive) of an HTML close tag `</name …>` starting at `index`,
 * or `undefined` when this position is not that tag. Matching is
 * case-insensitive and only whitespace may separate the name from `>`, so
 * `</code >` and `</PRE\t>` close their span while `</codes>` does not.
 */
export function htmlCloseTagEnd(text: string, index: number, name: string): number | undefined {
  if (text.slice(index, index + name.length + 2).toLowerCase() !== `</${name}`) return undefined
  const next = text[index + name.length + 2]
  if (next !== undefined && next !== ">" && !/\s/.test(next)) return undefined
  const close = text.indexOf(">", index + name.length + 2)
  if (close < 0) return undefined
  if (text.slice(index + name.length + 2, close).trim() !== "") return undefined
  return close
}

/**
 * Markup that makes `maskCode` rewrite a line: a backtick, an HTML comment or a
 * `<pre>`/`<code>` open tag (any letter case; a false positive such as
 * `<prefix` only costs the slow path). A line without it masks to itself.
 */
export const MASK_MARKUP = /<!--|<pre|<code/i

/**
 * Result of one mask pass: the masked lines plus the 1-based line where a state
 * that swallows the rest of the file is still open at EOF. One parser reports the
 * masking state, so a marker inside a fence/comment/`<pre>` is never mistaken for
 * an unclosed one.
 */
export interface MaskedLines {
  readonly masked: string[]
  /** A fenced block still open at EOF. */
  readonly unclosedFenceLine?: number
  /** A `<pre>` span still open at EOF. */
  readonly unclosedPreLine?: number
  /** An HTML comment still open at EOF. */
  readonly unclosedCommentLine?: number
}

export interface MaskOptions {
  readonly inlineCode: boolean
  readonly indentedCode?: boolean
  /** Mask HTML comments (default `true`); the commands check reads code with comments visible. */
  readonly comments?: boolean
}

/**
 * Replace code blocks, `<pre>`/`<code>` spans, indented code and (when
 * `options.inlineCode` is set) inline code and HTML comments with spaces,
 * keeping the line count and every line length. A fence opened with N markers
 * closes only with at least N markers of the same character; a code span
 * opened with a run of N backticks closes only on a run of exactly N, so
 * ``a, b`` is one span, and a run without a closing match in the same line is
 * literal text (CommonMark), not a mask to the end of the line.
 * `options.indentedCode` (default `true`) masks 4-space indented code;
 * non-goals counting turns it off to accept its 4-space bullets.
 * A `<pre>…</pre>` span is masked in place, preserving the text before and
 * after it; an unclosed `<pre>` masks the following lines too, but never the
 * current line prefix. The same pass reports which of those states is still open
 * at EOF, so the caller can flag the masked remainder instead of passing it.
 */
export function maskCode(lines: readonly string[], options: MaskOptions): MaskedLines {
  const masked: string[] = []
  let fence: { readonly char: string; readonly length: number; readonly line: number } | undefined
  let inComment = false
  let commentFrom: number | undefined
  let inPre = false
  let preFrom: number | undefined
  let inIndented = false
  let previousBlank = true
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]
    const lineNumber = lineIndex + 1
    const blank = line.trim() === ""
    if (fence !== undefined) {
      const close = new RegExp(`^\\s*${fence.char}{${fence.length},}\\s*$`)
      if (close.test(line)) fence = undefined
      masked.push(" ".repeat(line.length))
      previousBlank = false
      continue
    }
    if (!inComment && !inPre) {
      // CommonMark indented code: four spaces (or a tab) after a blank line.
      const indented = options.indentedCode !== false && /^(?: {4,}|\t)/.test(line)
      if (indented && (inIndented || previousBlank)) {
        inIndented = true
        masked.push(" ".repeat(line.length))
        previousBlank = false
        continue
      }
      if (!indented && !blank) inIndented = false
      const open = /^\s*(`{3,}|~{3,})/.exec(line)
      if (open !== null) {
        fence = { char: open[1][0], length: open[1].length, line: lineNumber }
        masked.push(" ".repeat(line.length))
        previousBlank = false
        continue
      }
    }
    // Fast path: outside a fence/comment/`<pre>` span, a line with no backtick
    // and no `<pre>`/`<code>`/`<!--` masks to itself. Reuse the original string
    // (no per-character rebuild, no copy); the state above was already updated
    // and `previousBlank` is set exactly as the slow path would.
    if (!inComment && !inPre && !line.includes("`") && !MASK_MARKUP.test(line)) {
      masked.push(line)
      previousBlank = blank
      continue
    }
    let out = ""
    let inCodeTag = false
    // Inline code spans: a run of N backticks opens a span only when a later run
    // of exactly N backticks exists on the same line (CommonMark). A run with no
    // closing match stays literal text, so a stray backtick cannot mask the rest
    // of the line and hide a link behind it. Runs are indexed per line and looked
    // up by binary search, so the scan stays O(line length · log runs) instead of
    // rescanning the line for every unmatched run.
    const runStarts = new Map<number, number[]>()
    if (options.inlineCode) {
      let at = line.indexOf("`")
      while (at >= 0) {
        const run = backtickRun(line, at)
        const list = runStarts.get(run)
        if (list === undefined) runStarts.set(run, [at])
        else list.push(at)
        at = line.indexOf("`", at + run)
      }
    }
    const closingRun = (run: number, after: number): number | undefined => {
      const list = runStarts.get(run)
      if (list === undefined) return undefined
      let low = 0
      let high = list.length
      while (low < high) {
        const middle = (low + high) >> 1
        if (list[middle] <= after) low = middle + 1
        else high = middle
      }
      return list[low]
    }
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index]
      if (inPre) {
        const end = htmlCloseTagEnd(line, index, "pre")
        if (end !== undefined) {
          out += " ".repeat(end - index + 1)
          index = end
          inPre = false
          preFrom = undefined
        } else {
          out += " "
        }
        continue
      }
      if (inComment) {
        if (line.startsWith("-->", index)) {
          out += "   "
          index += 2
          inComment = false
          commentFrom = undefined
        } else {
          out += " "
        }
        continue
      }
      if (inCodeTag) {
        const end = htmlCloseTagEnd(line, index, "code")
        if (end !== undefined) {
          out += " ".repeat(end - index + 1)
          index = end
          inCodeTag = false
        } else {
          out += " "
        }
        continue
      }
      if (character === "`" && options.inlineCode) {
        const run = backtickRun(line, index)
        const close = closingRun(run, index + run - 1)
        if (close === undefined) {
          // No closing run of this width: literal text, the line stays checked.
          out += "`".repeat(run)
          index += run - 1
          continue
        }
        const end = close + run - 1
        out += " ".repeat(end - index + 1)
        index = end
        continue
      }

      if (options.comments !== false && line.startsWith("<!--", index)) {
        out += "    "
        index += 3
        inComment = true
        commentFrom ??= lineNumber
        continue
      }
      if (options.inlineCode) {
        const codeEnd = htmlOpenTagEnd(line, index, "code")
        if (codeEnd !== undefined) {
          out += " ".repeat(codeEnd - index + 1)
          index = codeEnd
          inCodeTag = true
          continue
        }
      }
      const preEnd = htmlOpenTagEnd(line, index, "pre")
      if (preEnd !== undefined) {
        out += " ".repeat(preEnd - index + 1)
        index = preEnd
        inPre = true
        preFrom ??= lineNumber
        continue
      }
      out += character
    }
    masked.push(out)
    previousBlank = inPre ? false : blank
  }
  return {
    masked,
    ...(fence === undefined ? {} : { unclosedFenceLine: fence.line }),
    ...(preFrom === undefined ? {} : { unclosedPreLine: preFrom }),
    ...(commentFrom === undefined ? {} : { unclosedCommentLine: commentFrom }),
  }
}

/** Fences, `<pre>`, comments and indented code only: AC/R cells keep their text. */
export function maskFences(lines: readonly string[]): MaskedLines {
  return maskCode(lines, { inlineCode: false })
}

/** Fences plus inline code and comments: links, vague phrases and placeholders. */
export function maskAll(lines: readonly string[]): MaskedLines {
  return maskCode(lines, { inlineCode: true })
}

/**
 * Fences, `<pre>` and comments only: indented code stays visible, so a 4-space
 * bullet under a non-goals label is counted as an item. Inline code keeps its
 * text, like `maskFences`.
 */
export function maskSectionBlocks(lines: readonly string[]): MaskedLines {
  return maskCode(lines, { inlineCode: false, indentedCode: false })
}

/** Heading level of a line, or `undefined` when it is not a heading. */
export function headingLevel(line: string): number | undefined {
  const match = HEADING_LEVEL.exec(line)
  return match === null ? undefined : match[1].length
}

/**
 * One finding sink per file. Both severities respect `maxFindingsPerFile`; the
 * global `maxTotalFindings` cap is applied after the scan, with MAJOR findings
 * prioritized. When a per-file cap fires, one marker is appended (a MAJOR
 * marker for dropped MAJOR findings, an INFO marker for dropped MINOR/INFO), so
 * the verdict and the closing list still reflect what exists. Checks stop
 * pushing through the sink, so a 300k-line file stays bounded.
 */
