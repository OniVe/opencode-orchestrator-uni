/**
 * context-lint/lint — the lintContext orchestrator.
 */
import { stat } from "node:fs/promises"
import path from "node:path"
import { checkAndChains, checkSections, normalizedLines } from "./checks"
import { resolveTargets } from "./collect"
import {
  checkBudget,
  checkDuplicates,
  checkFirstLines,
  checkMaskedRegions,
  checkPlaceholders,
  checkVague,
  createSink,
} from "./findings"
import { checkLinks } from "./links"
import { maskAll, maskFences, maskSectionBlocks } from "./mask"
import { checkAcRows } from "./sections"
import { canonical, clip, codePointLength, estimateTokens, kindOf, readCappedFile, relative, ScanAborted } from "./text"
import {
  type ContextFileResult,
  type ContextFinding,
  type ContextKind,
  type ContextLintOptions,
  type ContextLintOutcome,
  DEFAULT_MAX_FILE_BYTES,
  DEFAULT_MAX_FILES,
  DEFAULT_MAX_FINDINGS_PER_FILE,
  DEFAULT_MAX_TOTAL_FINDINGS,
  MAX_LINK_CANDIDATES,
  MAX_SKIPPED_LINK_FINDINGS,
} from "./types"

export async function lintContext(options: ContextLintOptions): Promise<ContextLintOutcome> {
  if (typeof options !== "object" || options === null || typeof options.root !== "string") {
    return { ok: false, schema: "context-lint-failure/v1", code: "E_INPUT", message: "root must be a string" }
  }
  if (options.target !== undefined && (typeof options.target !== "string" || options.target.trim() === "")) {
    // The tool rejects `path: ""` as E_INPUT; the library keeps the same contract.
    return {
      ok: false,
      schema: "context-lint-failure/v1",
      code: "E_INPUT",
      message: "target must be a non-empty string",
    }
  }
  const maxLines = options.maxLines ?? 200
  const maxTokens = options.maxTokens ?? 2500
  const maxWords = options.maxWords ?? 1500
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES
  const maxFiles = options.maxFiles ?? DEFAULT_MAX_FILES
  const maxFindingsPerFile = options.maxFindingsPerFile ?? DEFAULT_MAX_FINDINGS_PER_FILE
  const maxTotalFindings = options.maxTotalFindings ?? DEFAULT_MAX_TOTAL_FINDINGS
  for (const [name, value] of [
    ["maxLines", maxLines],
    ["maxTokens", maxTokens],
    ["maxWords", maxWords],
    ["maxFileBytes", maxFileBytes],
    ["maxFiles", maxFiles],
    ["maxFindingsPerFile", maxFindingsPerFile],
    ["maxTotalFindings", maxTotalFindings],
  ] as const) {
    if (!Number.isFinite(value) || value <= 0) {
      return {
        ok: false,
        schema: "context-lint-failure/v1",
        code: "E_INPUT",
        message: `${name} must be a positive number`,
      }
    }
  }
  if (options.signal?.aborted)
    return { ok: false, schema: "context-lint-failure/v1", code: "E_ABORTED", message: "context lint aborted" }

  const root = path.resolve(options.root)
  const realRoot = await canonical(root)
  const targets = await resolveTargets(root, options.target, maxFiles, realRoot, options.signal)
  if ("ok" in targets) return targets
  if (targets.files.length === 0) {
    return {
      ok: false,
      schema: "context-lint-failure/v1",
      code: "E_NO_FILES",
      message: "no AGENTS.md, SPEC.md or CLAUDE.md found in the target",
    }
  }

  interface ScannedFile {
    readonly path: string
    readonly kind: ContextKind
    readonly lines: number
    readonly words: number
    readonly chars: number
    readonly tokens_est: number
    readonly findings: Omit<ContextFinding, "id">[]
    readonly truncated: boolean
  }
  const scanned: ScannedFile[] = []
  for (const absolute of targets.files) {
    if (options.signal?.aborted)
      return { ok: false, schema: "context-lint-failure/v1", code: "E_ABORTED", message: "context lint aborted" }
    let size: number
    try {
      size = (await stat(absolute)).size
    } catch (error) {
      return {
        ok: false,
        schema: "context-lint-failure/v1",
        code: "E_IO",
        message: `cannot read ${absolute}: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
    // Measure before reading: a multi-megabyte file would be parsed line by line
    // and echoed back through findings, which is the failure this cap prevents.
    // `stat` is a fast path with an exact size for the message; the read below
    // enforces the same cap on the bytes actually consumed, so a file replaced
    // between `stat` and the read cannot slip past it (TOCTOU).
    if (size > maxFileBytes) {
      return {
        ok: false,
        schema: "context-lint-failure/v1",
        code: "E_LIMIT_FILE",
        message: `${relative(root, absolute)} is ${size} bytes; limit ${maxFileBytes}`,
        path: relative(root, absolute),
        bytes: size,
        max: maxFileBytes,
      }
    }
    let text: string
    try {
      const read = await readCappedFile(absolute, maxFileBytes)
      if ("bytes" in read) {
        return {
          ok: false,
          schema: "context-lint-failure/v1",
          code: "E_LIMIT_FILE",
          message: `${relative(root, absolute)} grew past the ${maxFileBytes}-byte limit while it was read`,
          path: relative(root, absolute),
          bytes: read.bytes,
          max: maxFileBytes,
        }
      }
      text = read.text
    } catch (error) {
      return {
        ok: false,
        schema: "context-lint-failure/v1",
        code: "E_IO",
        message: `cannot read ${absolute}: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
    // The read itself is not abortable here; a caller that aborted while a 2 MB
    // file was being read must still get E_ABORTED rather than a full report.
    if (options.signal?.aborted)
      return { ok: false, schema: "context-lint-failure/v1", code: "E_ABORTED", message: "context lint aborted" }
    const { lines, body } = normalizedLines(text)
    // Requirements, AC ids and non-goals read the fence mask: inline code keeps
    // its text, so `AC1.1`, `R1` and `test_export` in backticks still parse.
    // Links, vague phrases, placeholders and the structural section checks read
    // the full mask: a command or a check that exists only as inline code is a
    // sample, not a rule.
    const fenceMask = maskFences(lines)
    const fullMask = maskAll(lines)
    const sectionMask = maskSectionBlocks(lines)
    const fenceMasked = fenceMask.masked
    const masked = fullMask.masked
    const sectionMasked = sectionMask.masked
    const chars = codePointLength(body)
    const words = body.trim() === "" ? 0 : body.trim().split(/\s+/).length
    const file: ContextFileResult = {
      path: relative(root, absolute),
      kind: kindOf(absolute),
      lines: lines.length,
      words,
      chars,
      tokens_est: estimateTokens(body),
      findings: [],
    }
    const sink = createSink(maxFindingsPerFile)
    checkBudget(file, sink, maxLines, maxTokens, maxWords)
    let linksTruncated = false
    try {
      await checkVague(file, masked, sink, options.signal)
      await checkDuplicates(file, masked, sink, options.signal)
      const links = await checkLinks(file, masked, root, realRoot, absolute, sink, options.signal)
      linksTruncated = links.truncated
      if (links.aborted || options.signal?.aborted) {
        return { ok: false, schema: "context-lint-failure/v1", code: "E_ABORTED", message: "context lint aborted" }
      }
      await checkPlaceholders(file, lines, masked, sink, options.signal)
      checkFirstLines(file, lines, sink)
      checkMaskedRegions(file, fullMask, sink)
      await checkSections(file, lines, fenceMasked, sectionMasked, masked, sink, options.signal)
      await checkAcRows(file, fenceMasked, sink, options.signal)
      await checkAndChains(file, masked, sink, options.signal)
    } catch (error) {
      // A section check yields every `SECTION_ABORT_LINES` lines; an abort that
      // fired during that yield must win over a full verdict.
      if (error instanceof ScanAborted)
        return { ok: false, schema: "context-lint-failure/v1", code: "E_ABORTED", message: "context lint aborted" }
      throw error
    }
    if (options.signal?.aborted)
      return { ok: false, schema: "context-lint-failure/v1", code: "E_ABORTED", message: "context lint aborted" }
    // Markers are appended directly after the checks: they never displace a kept
    // finding. The MAJOR marker is itself MAJOR, so it is closed with the rest.
    if (linksTruncated) {
      // The unverified remainder must not let the verdict pass: a capped link
      // list is incomplete, and a deterministic rerun is identical.
      sink.kept.push({
        severity: "MAJOR",
        kind: "other",
        evidence: `${file.path}:1`,
        detail: `link candidates truncated at ${MAX_LINK_CANDIDATES}; result incomplete (further links are not checked)`,
        fix: "Split the file or remove generated links so every target is checked.",
      })
    }
    if (sink.majorDropped) {
      sink.kept.push({
        severity: "MAJOR",
        kind: "other",
        evidence: `${file.path}:1`,
        detail: `findings truncated at ${maxFindingsPerFile} MAJOR (further MAJOR findings are not listed)`,
        fix: "Fix the listed findings or increase max_findings/max_total, then rerun; a deterministic rerun with the same caps shows the same prefix.",
      })
    }
    if (sink.minorDropped) {
      sink.kept.push({
        severity: "INFO",
        kind: "other",
        evidence: `${file.path}:1`,
        detail: `findings truncated at ${maxFindingsPerFile} (MAJOR findings are kept)`,
        fix: "Fix the listed findings or increase max_findings/max_total, then rerun; a deterministic rerun with the same caps shows the same prefix.",
      })
    }
    scanned.push({
      ...file,
      findings: sink.kept,
      truncated: sink.truncated || linksTruncated,
    })
  }

  // The global cap applies to every finding and prioritizes MAJOR: a pathological
  // scan (500 files × 101 MAJOR) stays bounded, and a dropped MAJOR is replaced
  // by one MAJOR marker that is itself in `closing_list`, never hidden.
  const flat: { readonly fileIndex: number; readonly order: number; readonly finding: Omit<ContextFinding, "id"> }[] =
    []
  for (const [fileIndex, file] of scanned.entries()) {
    for (const [order, finding] of file.findings.entries()) flat.push({ fileIndex, order, finding })
  }
  const truncatedFiles = new Set<number>(scanned.flatMap((file, index) => (file.truncated ? [index] : [])))
  let selected = flat
  let globalTruncated = false
  if (flat.length > maxTotalFindings) {
    globalTruncated = true
    const byPosition = (
      left: { readonly fileIndex: number; readonly order: number },
      right: { readonly fileIndex: number; readonly order: number },
    ): number => left.fileIndex - right.fileIndex || left.order - right.order
    const majors = flat.filter((item) => item.finding.severity === "MAJOR").sort(byPosition)
    const rest = flat.filter((item) => item.finding.severity !== "MAJOR").sort(byPosition)
    const majorOverflow = majors.length > maxTotalFindings
    selected = majorOverflow
      ? majors.slice(0, maxTotalFindings)
      : [...majors, ...rest.slice(0, maxTotalFindings - majors.length)].sort(byPosition)
    const markerFile = selected.length > 0 ? selected[selected.length - 1].fileIndex : 0
    const kept = new Set(selected.map((item) => `${item.fileIndex}:${item.order}`))
    for (const item of flat) if (!kept.has(`${item.fileIndex}:${item.order}`)) truncatedFiles.add(item.fileIndex)
    selected = [
      ...selected,
      {
        fileIndex: markerFile,
        order: Number.MAX_SAFE_INTEGER,
        finding: {
          severity: majorOverflow ? "MAJOR" : "INFO",
          kind: "other",
          evidence: `${scanned[markerFile]?.path ?? ""}:1`,
          detail: majorOverflow
            ? `findings truncated at ${maxTotalFindings}; further MAJOR findings are not listed`
            : `findings truncated at ${maxTotalFindings} (MAJOR findings are kept)`,
          fix: "Fix the listed findings or increase max_findings/max_total, then rerun; a deterministic rerun with the same caps shows the same prefix.",
        },
      },
    ]
    truncatedFiles.add(markerFile)
  }

  let counter = 0
  const files: ContextFileResult[] = []
  for (const [fileIndex, file] of scanned.entries()) {
    const findings: ContextFinding[] = []
    for (const item of selected) {
      if (item.fileIndex !== fileIndex) continue
      counter += 1
      findings.push({ id: `CTX-${String(counter).padStart(3, "0")}`, ...item.finding })
    }
    files.push({
      path: file.path,
      kind: file.kind,
      lines: file.lines,
      words: file.words,
      chars: file.chars,
      tokens_est: file.tokens_est,
      findings,
      ...(truncatedFiles.has(fileIndex) ? { truncated: true } : {}),
    })
  }

  // A directory below the depth limit, or an entry whose junction/symlink
  // resolves outside the root, is not scanned; both are reported as INFO findings
  // (bounded), because files dropped by the walk must not read as "checked".
  const first = files[0]
  if (first !== undefined && (targets.skippedDepth > 0 || targets.skippedLinks.length > 0)) {
    const extra: ContextFinding[] = []
    const nextId = (): string => {
      counter += 1
      return `CTX-${String(counter).padStart(3, "0")}`
    }
    if (targets.skippedDepth > 0) {
      extra.push({
        id: nextId(),
        severity: "INFO",
        kind: "other",
        evidence: `${first.path}:1`,
        detail:
          targets.skippedDepth === 1
            ? "depth limit 3: 1 directory below the limit was not scanned"
            : `depth limit 3: ${targets.skippedDepth} directories below the limit were not scanned`,
        fix: "Pass an explicit path inside the deep directory to check it.",
      })
    }
    const reported = targets.skippedLinks.slice(0, MAX_SKIPPED_LINK_FINDINGS)
    for (const link of reported) {
      extra.push({
        id: nextId(),
        severity: "INFO",
        kind: "other",
        evidence: `${first.path}:1`,
        detail: clip(`link resolves outside the workspace root and was skipped: "${relative(root, link)}"`),
        fix: "Keep the link inside the workspace or remove it.",
      })
    }
    if (targets.skippedLinks.length > reported.length) {
      extra.push({
        id: nextId(),
        severity: "INFO",
        kind: "other",
        evidence: `${first.path}:1`,
        detail: `${targets.skippedLinks.length - reported.length} more links resolve outside the workspace root and were skipped`,
        fix: "Keep the links inside the workspace or remove them.",
      })
    }
    files[0] = { ...first, findings: [...first.findings, ...extra] }
  }

  const all = files.flatMap((file) => file.findings)
  const major = all.filter((finding) => finding.severity === "MAJOR")
  const minor = all.filter((finding) => finding.severity === "MINOR").length
  const info = all.filter((finding) => finding.severity === "INFO").length
  const truncated = globalTruncated || truncatedFiles.size > 0
  return {
    schema: "context-lint/v1",
    ok: true,
    verdict: major.length > 0 ? "fail" : "pass",
    closing_list: major.map((finding) => finding.id),
    files,
    summary: `${files.length} file(s); MAJOR ${major.length}, MINOR ${minor}, INFO ${info}`,
    ...(truncated ? { truncated: true } : {}),
  }
}
