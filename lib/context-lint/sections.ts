/**
 * context-lint/sections — section items, AC tables and requirement collection.
 */

import type { FindingSink } from "./findings"
import { backtickRun, htmlCloseTagEnd, htmlOpenTagEnd } from "./mask"
import { abortGate, SECTION_ABORT_LINES } from "./text"
import { type ContextFileResult, HEADING, NON_GOALS_HEADING, NON_GOALS_INLINE, NONE_ITEM, TABLE_ROW } from "./types"

export function splitTopLevelItems(text: string): string[] {
  const parts: string[] = []
  let current = ""
  let depth = 0
  let ticks = 0
  let inCodeTag = false
  let inPre = false
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (inPre) {
      const end = htmlCloseTagEnd(text, index, "pre")
      if (end !== undefined) {
        current += text.slice(index, end + 1)
        index = end
        inPre = false
      } else {
        current += character
      }
      continue
    }
    if (inCodeTag) {
      const end = htmlCloseTagEnd(text, index, "code")
      if (end !== undefined) {
        current += text.slice(index, end + 1)
        index = end
        inCodeTag = false
      } else {
        current += character
      }
      continue
    }
    if (ticks > 0) {
      if (character === "`") {
        const run = backtickRun(text, index)
        current += text.slice(index, index + run)
        index += run - 1
        if (run === ticks) ticks = 0
      } else {
        current += character
      }
      continue
    }
    if (character === "`") {
      const run = backtickRun(text, index)
      current += text.slice(index, index + run)
      index += run - 1
      ticks = run
      continue
    }
    const preEnd = htmlOpenTagEnd(text, index, "pre")
    if (preEnd !== undefined) {
      current += text.slice(index, preEnd + 1)
      index = preEnd
      inPre = true
      continue
    }
    const codeEnd = htmlOpenTagEnd(text, index, "code")
    if (codeEnd !== undefined) {
      current += text.slice(index, codeEnd + 1)
      index = codeEnd
      inCodeTag = true
      continue
    }
    if (character === "(" || character === "[" || character === "{") depth += 1
    else if (character === ")" || character === "]" || character === "}") depth = Math.max(0, depth - 1)
    const previous = index === 0 ? " " : text[index - 1]
    if (depth === 0 && (character === ";" || character === ",")) {
      parts.push(current)
      current = ""
      continue
    }
    const joined = /^(?:and|и)\s+/i.exec(text.slice(index))
    if (depth === 0 && /\s/.test(previous) && joined !== null) {
      parts.push(current)
      current = ""
      index += joined[0].length - 1
      continue
    }
    // A numbered marker starts an item only at the start or after whitespace;
    // `AC1.1` and `v1.2` stay inside their item.
    const numbered = /^\d+[.)]\s+/.exec(text.slice(index))
    if (depth === 0 && /\s/.test(previous) && numbered !== null) {
      parts.push(current)
      current = ""
      index += numbered[0].length - 1
      continue
    }
    current += character
  }
  parts.push(current)
  return parts
}

/** Split an inline `Non-goals: …` value into top-level items (`;`, `,`, `and`/`и`, `1)`). */
export function inlineItems(rest: string): string[] {
  const text = rest.trim()
  if (text === "" || NONE_ITEM.test(text)) return []
  return splitTopLevelItems(text)
    .map((item) =>
      item
        .replace(/^[-*+]\s+/, "")
        .replace(/[.!]+$/, "")
        .trim(),
    )
    .filter((item) => item !== "")
}

/** Separator row of a table: `|---|:--:|`. */
export function isSeparatorRow(line: string): boolean {
  return /^\s*\|[\s:|-]+\|\s*$/.test(line)
}

/**
 * Count top-level items in a section: bullets, numbered items, table rows and
 * paragraphs. A wrapped paragraph is one item (not one per line); a bullet is
 * top-level when it is not nested deeper than the list's base indent, so a
 * 2-space list under a bold label stays top-level. A bullet at 0–4 spaces is
 * an item; anything indented 5+ is code or a continuation, not an item.
 */
export function countSectionItems(lines: readonly string[], start: number): number {
  let count = 0
  let bulletIndent: number | undefined
  let paragraphOpen = false
  for (let index = start; index < lines.length; index += 1) {
    const raw = lines[index]
    if (HEADING.test(raw)) break
    const trimmed = raw.trim()
    if (trimmed === "" || isSeparatorRow(raw)) {
      paragraphOpen = false
      continue
    }
    const indent = raw.length - raw.trimStart().length
    if (TABLE_ROW.test(raw)) {
      // The header row of a table is not an item; its data rows are.
      paragraphOpen = false
      if (isSeparatorRow(lines[index + 1] ?? "")) continue
      count += 1
      continue
    }
    if (/^(?:[-*+]|\d+[.)])\s+/.test(raw.trimStart())) {
      paragraphOpen = false
      if (indent > 4) continue // code, not a list item
      bulletIndent = bulletIndent === undefined ? indent : Math.min(bulletIndent, indent)
      // A sub-bullet belongs to its parent item, not to the count.
      if (indent > bulletIndent + 1) continue
      count += 1
      continue
    }
    // An indented non-bullet line is a continuation of the previous item.
    if (indent >= 2) {
      paragraphOpen = false
      continue
    }
    // Consecutive prose lines are one paragraph, hence one item.
    if (!paragraphOpen) {
      count += 1
      paragraphOpen = true
    }
  }
  return count
}

/**
 * A non-goals section: a heading (numbered too, alone or combined as
 * `Goal and non-goals`), an inline `Non-goals: A; B; C`, or a wrapped label
 * followed by bullets. The count is top-level items, 3–7 by contract; bullets
 * at 0–4 spaces under the label count, deeper indentation and fenced code do not.
 */
export async function countNonGoals(
  lines: readonly string[],
  signal: AbortSignal | undefined,
): Promise<{ readonly present: boolean; readonly count: number }> {
  for (let index = 0; index < lines.length; index += 1) {
    if (index % SECTION_ABORT_LINES === 0) await abortGate(signal)
    const line = lines[index]
    const heading = NON_GOALS_HEADING.exec(line)
    if (heading !== null) {
      const rest = (heading[1] ?? "").trim()
      if (rest !== "") return { present: true, count: inlineItems(rest).length }
      // A combined `Goal and non-goals` section may carry a separate label.
      for (let next = index + 1; next < lines.length; next += 1) {
        if (HEADING.test(lines[next])) break
        const label = NON_GOALS_INLINE.exec(lines[next])
        if (label === null) continue
        const inline = (label[1] ?? "").trim()
        if (inline !== "") return { present: true, count: inlineItems(inline).length }
        return { present: true, count: countSectionItems(lines, next + 1) }
      }
      return { present: true, count: countSectionItems(lines, index + 1) }
    }
    const inline = NON_GOALS_INLINE.exec(line)
    if (inline !== null) {
      const rest = (inline[1] ?? "").trim()
      if (rest !== "") return { present: true, count: inlineItems(rest).length }
      // A wrapped `Non-goals:` label: the bullets below are the items.
      return { present: true, count: countSectionItems(lines, index + 1) }
    }
  }
  return { present: false, count: 0 }
}

/**
 * Cells of one Markdown table row, without the outer pipes. An escaped pipe
 * (`\|`) is cell content, not a separator.
 */
export function splitRow(line: string): string[] {
  let text = line.trim()
  if (text.startsWith("|")) text = text.slice(1)
  if (text.endsWith("|") && !text.endsWith("\\|")) text = text.slice(0, -1)
  const cells: string[] = []
  let current = ""
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]
    if (character === "\\" && text[index + 1] === "|") {
      current += "|"
      index += 1
      continue
    }
    if (character === "|") {
      cells.push(current.trim())
      current = ""
      continue
    }
    current += character
  }
  cells.push(current.trim())
  return cells
}

export interface TableBlock {
  readonly start: number
  readonly end: number
  /** Header cells when the block has a separator row; `undefined` when headerless. */
  readonly header: readonly string[] | undefined
  readonly rows: readonly { readonly line: number; readonly cells: readonly string[] }[]
}

/** Every contiguous table block, with its header row (when it has one). */
export function tableBlocks(lines: readonly string[]): TableBlock[] {
  const blocks: TableBlock[] = []
  let index = 0
  while (index < lines.length) {
    if (!TABLE_ROW.test(lines[index])) {
      index += 1
      continue
    }
    const start = index
    const collected: { line: number; cells: string[] }[] = []
    while (index < lines.length && TABLE_ROW.test(lines[index])) {
      collected.push({ line: index, cells: splitRow(lines[index]) })
      index += 1
    }
    const hasHeader = collected.length >= 2 && isSeparatorRow(lines[collected[1].line])
    blocks.push({
      start,
      end: index - 1,
      header: hasHeader ? collected[0].cells : undefined,
      rows: hasHeader ? collected.slice(2) : collected,
    })
  }
  return blocks
}

export interface AcTable {
  /** Column index of the AC id. */
  readonly ac: number
  /** Column index of the requirement id, or -1. */
  readonly r: number
  /** Column index of the test reference. */
  readonly test: number
  /** Number of header cells; a shorter row is malformed. */
  readonly columns: number
}

export const AC_HEADER = /^ac(?:\s*id)?$/i
export const AC_HEADER_NUMBERED = /^ac\d+$/i
export const AC_ID = /^AC\d+(?:\.\d+)?$/

/** Cell text without surrounding backticks: `` `test_export` `` → `test_export`. */
export function cellText(cell: string | undefined): string {
  const trimmed = (cell ?? "").trim()
  const unwrapped = /^`+([\s\S]*?)`+$/.exec(trimmed)
  return (unwrapped === null ? trimmed : unwrapped[1]).trim()
}

/** A Test cell counts as missing when blank, `-` or an em dash. */
export function hasTestValue(cell: string | undefined): boolean {
  const value = cellText(cell)
  return value !== "" && value !== "-" && value !== "—"
}

export interface AcScan {
  /** Valid AC tables: header has AC, Test and Given/When/Then. */
  readonly tables: readonly { readonly table: AcTable; readonly block: TableBlock }[]
  /** Headed blocks with an AC column but no Test column: a MAJOR, never a pass. */
  readonly withoutTest: readonly { readonly block: TableBlock; readonly r: number }[]
  /** Rows of headerless blocks whose first cell is an AC id. */
  readonly headerless: readonly { readonly line: number; readonly cells: readonly string[] }[]
}

/**
 * Locate AC material by block, not by row shape. An AC table needs a header with
 * an `AC`/`AC1` cell, a `Test`/`Tests` cell and `Given`/`When`/`Then`; a
 * traceability table (`| AC | R | Task | Test |`) is not an AC table. A headed
 * table with AC ids but no Test column is recorded separately, and headerless
 * AC-id rows are collected per block, so a headed traceability table cannot
 * masquerade as headerless acceptance criteria.
 */
export function scanAcTables(lines: readonly string[]): AcScan {
  const tables: { table: AcTable; block: TableBlock }[] = []
  const withoutTest: { block: TableBlock; r: number }[] = []
  const headerless: { line: number; cells: readonly string[] }[] = []
  for (const block of tableBlocks(lines)) {
    const header = block.header
    if (header === undefined) {
      for (const row of block.rows) {
        if (AC_ID.exec(cellText(row.cells[0])) !== null) headerless.push({ line: row.line, cells: row.cells })
      }
      continue
    }
    const cells = header.map((cell) => cellText(cell).toLowerCase())
    const ac = cells.findIndex((cell) => AC_HEADER.test(cell) || AC_HEADER_NUMBERED.test(cell))
    if (ac === -1) continue
    const r = cells.findIndex((cell) => /^(?:r|req|requirement|требование)$/.test(cell))
    const test = cells.findIndex((cell) => /\btests?\b|\bтест/.test(cell))
    const scenario = cells.some((cell) => /^(?:given|when|then|дано|когда|тогда)\b/.test(cell))
    if (test === -1) {
      // Given/When/Then without Test is a defective AC table; no scenario and no
      // Test is a traceability table, not acceptance criteria.
      if (scenario) withoutTest.push({ block, r })
      continue
    }
    if (!scenario) continue
    tables.push({ table: { ac, r, test, columns: cells.length }, block })
  }
  return { tables, withoutTest, headerless }
}

/** Lines that belong to AC material: their R cells are not requirement declarations. */
export function acSkipLines(scan: AcScan): Set<number> {
  const skip = new Set<number>()
  // A defective AC table (no Test column) still maps R→AC: its R cells must not
  // be read as requirement declarations, or the table would declare its own R.
  for (const { block } of [...scan.tables, ...scan.withoutTest]) {
    for (let index = block.start; index <= block.end; index += 1) skip.add(index)
  }
  for (const row of scan.headerless) skip.add(row.line)
  return skip
}

/**
 * Requirement ids: `R\d+` list lines and R cells of tables outside the AC
 * material. An AC R column maps requirements to criteria; it never declares
 * one, so `## Requirements` with only an AC table is empty. The list pattern
 * starts at `trimStart()`, so an N-space line costs one pass instead of the old
 * `^\s*…\s*` backtracking chain (O(N²) on a run of whitespace).
 */
export async function collectRequirements(
  lines: readonly string[],
  skip: ReadonlySet<number>,
  signal: AbortSignal | undefined,
): Promise<Map<string, number>> {
  const found = new Map<string, number>()
  for (let index = 0; index < lines.length; index += 1) {
    if (index % SECTION_ABORT_LINES === 0) await abortGate(signal)
    const line = lines[index]
    // Backticks around an id are markup: `` `R1` `` still declares R1.
    const plain = line.replace(/`/g, "")
    const listMatch = /^(?:[-*][ \t]*)?\*{0,2}(R\d+)(?!\d)/.exec(plain.trimStart())
    if (listMatch !== null) {
      if (!found.has(listMatch[1])) found.set(listMatch[1], index + 1)
      continue
    }
    if (!TABLE_ROW.test(line) || skip.has(index)) continue
    for (const cell of splitRow(line)) {
      const match = /^(R\d+)$/.exec(cellText(cell))
      if (match !== null && !found.has(match[1])) found.set(match[1], index + 1)
    }
  }
  return found
}

/** Headerless AC rows: `AC | R | Given | When | Then | Test` (six cells). */
export const HEADERLESS_TEST_COLUMN = 5
export const HEADERLESS_COLUMNS = 6

export async function checkAcRows(
  file: ContextFileResult,
  lines: readonly string[],
  sink: FindingSink,
  signal: AbortSignal | undefined,
): Promise<void> {
  if (file.kind !== "spec") return
  const scan = scanAcTables(lines)
  const requirements = await collectRequirements(lines, acSkipLines(scan), signal)
  const covered = new Set<string>()
  let hasRequirementColumn = false
  let hasHeaderlessR = false
  // A header-only AC table still declares the mapping contract, so R coverage
  // is checked even when the table has no data rows.
  let sawAc = scan.tables.length > 0 || scan.withoutTest.length > 0 || scan.headerless.length > 0
  // A headed table with an AC column and no Test column is a MAJOR on its own;
  // headerless detection must not hide it.
  for (const { block, r } of scan.withoutTest) {
    sink.push({
      severity: "MAJOR",
      kind: "missing_section",
      evidence: `${file.path}:${block.start + 1}`,
      detail: "AC table lacks Test column",
      fix: "Add the Test column; every AC row needs a test name or reference.",
    })
    if (r === -1) continue
    hasRequirementColumn = true
    for (const row of block.rows) {
      for (const match of cellText(row.cells[r]).matchAll(/R\d+/gi)) covered.add(match[0].toUpperCase())
    }
  }
  for (const { table, block } of scan.tables) {
    if (table.r !== -1) hasRequirementColumn = true
    for (const row of block.rows) {
      const id = AC_ID.exec(cellText(row.cells[table.ac]))
      if (id === null) continue // header, separator or a traceability row
      sawAc = true
      if (row.cells.length < table.columns) {
        sink.push({
          severity: "MINOR",
          kind: "missing_section",
          evidence: `${file.path}:${row.line + 1}`,
          detail: "AC row lacks columns",
          fix: "Use AC | R | Given | When | Then | Test.",
        })
      }
      if (table.r !== -1) {
        for (const match of cellText(row.cells[table.r]).matchAll(/R\d+/gi)) covered.add(match[0].toUpperCase())
      }
      if (!hasTestValue(row.cells[table.test])) {
        sink.push({
          severity: "MAJOR",
          kind: "missing_section",
          evidence: `${file.path}:${row.line + 1}`,
          detail: "AC row has no test",
          fix: "Add a test name or reference.",
        })
      }
    }
  }
  // Headerless rows are inspected even when a normal AC table exists: otherwise
  // a malformed row next to a valid table would pass silently.
  let headerless = 0
  for (const row of scan.headerless) {
    const cells = row.cells
    headerless += 1
    sawAc = true
    // The R column of a headerless row still proves coverage.
    const requirement = cellText(cells[1])
    if (/^R\d+$/.test(requirement)) {
      hasHeaderlessR = true
      covered.add(requirement.toUpperCase())
    }
    // A 5-cell row has no Test column at all; that is a missing test, not a pass.
    if (cells.length < HEADERLESS_COLUMNS || !hasTestValue(cells[HEADERLESS_TEST_COLUMN])) {
      sink.push({
        severity: "MAJOR",
        kind: "missing_section",
        evidence: `${file.path}:${row.line + 1}`,
        detail: "AC row has no test",
        fix: "Add a test name or reference.",
      })
    }
  }
  if (headerless > 0) {
    sink.push({
      severity: "MINOR",
      kind: "missing_section",
      evidence: `${file.path}:1`,
      detail: "AC table lacks header",
      fix: "Add the header AC | R | Given | When | Then | Test.",
    })
  }
  if (!sawAc) return
  if (!hasRequirementColumn && !hasHeaderlessR) {
    // Without an R column there is no R→AC mapping: report the structural gap
    // once instead of one false MAJOR per requirement.
    sink.push({
      severity: "MINOR",
      kind: "missing_section",
      evidence: `${file.path}:1`,
      detail: "AC table lacks R column",
      fix: "Add the R column and map every requirement to its AC rows.",
    })
    return
  }
  for (const [requirement, line] of requirements) {
    if (covered.has(requirement)) continue
    sink.push({
      severity: "MAJOR",
      kind: "missing_section",
      evidence: `${file.path}:${line}`,
      detail: `${requirement} has no acceptance criterion`,
      fix: "Add an AC row for it or drop the requirement.",
    })
  }
}

/**
 * Lines that may carry a shell command: the body of a fenced/indented code
 * block, inline code spans, a table whose header names a Task/Задача, and the
 * body of a Commands/Команды section. Prose outside those regions is not a
 * command source, so "Make sure to be careful" cannot satisfy the commands
 * check; `make` additionally needs a target (`MAKE_TARGET`). An HTML comment is
 * not code: `<!-- npm install -->` must not pass the check, so a line that is
 * blank in the comment-aware mask but not in the code mask is skipped.
 */
