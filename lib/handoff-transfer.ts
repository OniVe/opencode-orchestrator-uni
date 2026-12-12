/**
 * handoff-transfer — locate a fresh handoff/state checkpoint and turn it into a
 * compaction summary.
 *
 * OpenCode V2 lets the `session.compaction` hook set `result.summary`; the host
 * then records that text as the compaction and skips the model request. The
 * session guard uses this to carry the **actual** handoff (and `state.md`) into
 * the same session instead of accepting a lossy paraphrase.
 *
 * The module is a leaf of the dependency graph: it imports only `node:fs`,
 * `node:path` and the `Locale` type. It never throws on filesystem errors and
 * never reads more than a bounded slice of a file, so a broken symlink, a huge
 * file or a missing directory degrades to `undefined` — the caller keeps the
 * native host compaction.
 */
import type { Dirent } from "node:fs"
import { lstat, open, readdir } from "node:fs/promises"
import path from "node:path"
import type { Locale } from "./locale"

/** Whole-summary character cap; the host writes this text as the compaction. */
export const HANDOFF_SUMMARY_MAX_CHARS = 20_000

/** Upper bound on bytes read from one source file (~200 KB). */
const READ_LIMIT_BYTES = 200 * 1024

/** Windows mtime granularity and clock skew: this close to the baseline still counts as fresh. */
const FRESHNESS_SLACK_MS = 5_000

/** Bound on scanned `audit-*` directories. */
const MAX_AUDIT_DIRECTORIES = 32

/**
 * Bound on `lstat` calls of candidate-looking names per `findHandoffTransfer`
 * call (all locations together). Exceeding it means the workspace cannot be
 * classified cheaply, so the caller falls back to the native host compaction.
 */
export const MAX_SCAN_CANDIDATES = 512

/**
 * Bound on fresh candidates collected per slot (handoff/state). Exceeding it
 * returns `undefined` (native fallback): picking a "newest" file out of a
 * truncated listing would be a guess, and every further file would only add
 * reads.
 */
export const MAX_CANDIDATES_PER_SLOT = 64

/** Reserved room so a fresh handoff does not swallow a fresh `state.md` entirely. */
const STATE_RESERVE_CHARS = 400

const HANDOFF_PREFIX = "handoff-"
const STATE_NAME = "state.md"
const TRUNCATION_MARKER =
  "\n\n[... truncated by the orch_uni session guard: the source is longer than the handoff transfer limit ...]"

/** One selected checkpoint file: the content is already bounded and decoded. */
export interface HandoffSource {
  /** Absolute path used only for reading; never logged by the caller. */
  readonly absolutePath: string
  /** Path relative to the session directory, in POSIX form. */
  readonly relativePath: string
  /** Last modification time observed by `lstat`. */
  readonly mtimeMs: number
  /** Bounded UTF-8 content, possibly ending with the explicit truncation marker. */
  readonly content: string
  /** `content.length` after truncation. */
  readonly chars: number
  /** The source or the read slice exceeded the configured limit. */
  readonly truncated: boolean
}

/** A fresh checkpoint: a handoff, a state file, or both. */
export interface HandoffTransfer {
  /** Newest fresh `handoff-*.md`; preferred over `state.md` when both exist. */
  readonly handoff?: HandoffSource
  /** Newest fresh `state.md`. */
  readonly state?: HandoffSource
}

/** Options of `findHandoffTransfer`. */
export interface HandoffTransferOptions {
  /**
   * Freshness baseline in epoch milliseconds: the last confirmed compaction
   * (`lastCompactionAt`) or the first touch of the session (`firstSeenAt`).
   * A file is fresh when `mtimeMs >= sinceMs - 5000`.
   */
  readonly sinceMs: number
  /** Per-source character cap; defaults to `HANDOFF_SUMMARY_MAX_CHARS`. */
  readonly maxChars?: number
  /**
   * Override of `MAX_CANDIDATES_PER_SLOT` (tests and unusual layouts); the
   * global `MAX_SCAN_CANDIDATES` bound still applies.
   */
  readonly maxCandidates?: number
}

type Slot = "handoff" | "state"

interface Candidate {
  readonly slot: Slot
  readonly absolutePath: string
  readonly relativePath: string
  readonly mtimeMs: number
}

/** A finite positive character limit, or the summary default. */
function contentLimit(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return HANDOFF_SUMMARY_MAX_CHARS
  return Math.floor(value)
}

/** Windows paths become `/`-separated relative paths in the summary and metadata. */
function toPosix(relative: string): string {
  return relative.split(path.sep).join("/")
}

/** Explicit truncation: stay within `limit` characters including the marker. */
function truncateWithMarker(text: string, limit: number): { readonly text: string; readonly truncated: boolean } {
  if (text.length <= limit) return { text, truncated: false }
  if (limit <= TRUNCATION_MARKER.length) return { text: TRUNCATION_MARKER.slice(0, limit), truncated: true }
  let cut = text.slice(0, limit - TRUNCATION_MARKER.length)
  // Do not split a surrogate pair at the cut point.
  const last = cut.charCodeAt(cut.length - 1)
  if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1)
  return { text: `${cut}${TRUNCATION_MARKER}`, truncated: true }
}

/** Drop a leading UTF-8 BOM; it is not part of the checkpoint text. */
function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/** Read at most `READ_LIMIT_BYTES` of a regular file; any failure skips the candidate. */
async function readCandidate(candidate: Candidate, limit: number): Promise<HandoffSource | undefined> {
  let handle: Awaited<ReturnType<typeof open>> | undefined
  try {
    const info = await lstat(candidate.absolutePath)
    if (!info.isFile()) return undefined
    const readSize = Math.min(info.size, READ_LIMIT_BYTES)
    handle = await open(candidate.absolutePath, "r")
    const buffer = Buffer.alloc(readSize)
    let filled = 0
    while (filled < readSize) {
      const { bytesRead } = await handle.read(buffer, filled, readSize - filled, filled)
      if (bytesRead <= 0) break
      filled += bytesRead
    }
    const decoded = stripBom(buffer.subarray(0, filled).toString("utf8"))
    // An empty or whitespace-only file is not a checkpoint: a header-only
    // summary would replace the native compaction with nothing useful.
    if (decoded.trim() === "") return undefined
    const bounded = truncateWithMarker(decoded, limit)
    if (bounded.text.trim() === "") return undefined
    return {
      absolutePath: candidate.absolutePath,
      relativePath: candidate.relativePath,
      mtimeMs: Number.isFinite(info.mtimeMs) ? info.mtimeMs : candidate.mtimeMs,
      content: bounded.text,
      chars: bounded.text.length,
      truncated: bounded.truncated || info.size > READ_LIMIT_BYTES,
    }
  } catch {
    return undefined
  } finally {
    if (handle !== undefined) await handle.close().catch(() => undefined)
  }
}

/** Mutable scan budget: one `lstat` counter and one overflow flag for all locations. */
interface ScanLimits {
  readonly perSlot: number
  lstatCount: number
  overflow: boolean
}

/** A finite positive integer override, or `undefined` (default applies). */
function positiveCount(value: number | undefined): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined
  return Math.floor(value)
}

/** Collect fresh candidates of one directory; a missing/unreadable directory is empty. */
async function scanDirectory(
  directory: string,
  workspace: string,
  sinceMs: number,
  found: Record<Slot, Candidate[]>,
  limits: ScanLimits,
): Promise<void> {
  let entries: Dirent<string>[]
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    // A directory entry is enough to reject non-regular names cheaply; `lstat`
    // below is the authoritative regular-file check.
    if (!entry.isFile()) continue
    const lower = entry.name.toLowerCase()
    const slot: Slot | undefined =
      lower === STATE_NAME ? "state" : lower.startsWith(HANDOFF_PREFIX) && lower.endsWith(".md") ? "handoff" : undefined
    if (slot === undefined) continue
    // The scan itself is bounded: a workspace with thousands of matching names
    // must not turn one compaction into thousands of `lstat` calls. Hitting the
    // bound is a native fallback, not an error and not a guess.
    if (limits.lstatCount >= MAX_SCAN_CANDIDATES) {
      limits.overflow = true
      return
    }
    limits.lstatCount += 1
    const absolutePath = path.join(directory, entry.name)
    try {
      const info = await lstat(absolutePath)
      if (!info.isFile()) continue
      if (!(info.mtimeMs >= sinceMs - FRESHNESS_SLACK_MS)) continue
      if (found[slot].length >= limits.perSlot) {
        limits.overflow = true
        return
      }
      found[slot].push({
        slot,
        absolutePath,
        relativePath: toPosix(path.relative(workspace, absolutePath)),
        mtimeMs: info.mtimeMs,
      })
    } catch {
      // A broken link or a vanished file is not a checkpoint.
    }
  }
}

/** Newest first; a stable path tiebreak keeps equal mtimes deterministic. */
function newestFirst(candidates: readonly Candidate[]): Candidate[] {
  return [...candidates].sort(
    (left, right) => right.mtimeMs - left.mtimeMs || left.relativePath.localeCompare(right.relativePath),
  )
}

/** First candidate whose bounded read succeeds. */
async function firstReadable(candidates: readonly Candidate[], limit: number): Promise<HandoffSource | undefined> {
  for (const candidate of newestFirst(candidates)) {
    const source = await readCandidate(candidate, limit)
    if (source !== undefined) return source
  }
  return undefined
}

/**
 * Find the newest fresh handoff and `state.md` across `<directory>/docs/planning`,
 * the directory root and up to 32 `audit-*` directories. The newest file wins
 * globally across those locations; there is no per-location priority. Handoff
 * and state are selected independently; a handoff is preferred by the caller
 * when both exist. The scan is bounded (at most 512 `lstat` calls and 64
 * candidates per slot): hitting the bound returns `undefined` — the caller
 * falls back to the native host compaction instead of guessing or reading
 * further files.
 */
export async function findHandoffTransfer(
  directory: string,
  options: HandoffTransferOptions,
): Promise<HandoffTransfer | undefined> {
  if (typeof directory !== "string" || directory === "") return undefined
  const workspace = path.resolve(directory)
  const sinceMs = Number.isFinite(options.sinceMs) ? options.sinceMs : 0
  const limit = contentLimit(options.maxChars)
  const found: Record<Slot, Candidate[]> = { handoff: [], state: [] }
  const limits: ScanLimits = {
    perSlot: positiveCount(options.maxCandidates) ?? MAX_CANDIDATES_PER_SLOT,
    lstatCount: 0,
    overflow: false,
  }
  await scanDirectory(path.join(workspace, "docs", "planning"), workspace, sinceMs, found, limits)
  await scanDirectory(workspace, workspace, sinceMs, found, limits)
  let auditDirectories: string[] = []
  try {
    const entries = await readdir(workspace, { withFileTypes: true })
    auditDirectories = entries
      .filter((entry) => entry.isDirectory() && entry.name.toLowerCase().startsWith("audit-"))
      .map((entry) => entry.name)
      .sort()
      .slice(0, MAX_AUDIT_DIRECTORIES)
  } catch {
    // The workspace root itself is unreadable: no audit candidates.
  }
  for (const name of auditDirectories) {
    if (limits.overflow) break
    await scanDirectory(path.join(workspace, name), workspace, sinceMs, found, limits)
  }
  // A truncated listing cannot prove it saw the newest file: native fallback.
  if (limits.overflow) return undefined
  const handoff = await firstReadable(found.handoff, limit)
  const state = await firstReadable(found.state, limit)
  if (handoff === undefined && state === undefined) return undefined
  return {
    ...(handoff === undefined ? {} : { handoff }),
    ...(state === undefined ? {} : { state }),
  }
}

/** What building the compaction summary actually cut; the note names the full file. */
export interface HandoffSummaryDetails {
  /** The bounded summary written to `result.summary`. */
  readonly summary: string
  /** A source was read truncated, omitted, or cut by the summary cap. */
  readonly truncated: boolean
  /**
   * Relative path of the source actually cut. A source-level cut is named
   * first; an outer-cap cut names the last source appended. Absent when
   * nothing was cut.
   */
  readonly truncatedPath?: string
}

/**
 * Build the compaction summary and report what was cut. The header names the
 * primary checkpoint; the handoff and `state.md` bodies are appended in order
 * and each one is bounded by the room left, so the result stays within
 * `HANDOFF_SUMMARY_MAX_CHARS`. Any cut carries the explicit marker and is
 * recorded with the relative path of the source that was actually truncated
 * (a state-only cut must not be reported as a handoff cut).
 */
export function buildHandoffSummaryDetails(transfer: HandoffTransfer, locale: Locale): HandoffSummaryDetails {
  const primary = transfer.handoff ?? transfer.state
  if (primary === undefined) return { summary: "", truncated: false }
  const header =
    locale === "ru"
      ? `Handoff checkpoint (дословно): ${primary.relativePath}\n\n` +
        "Это сам handoff среза, а не lossy-пересказ. Продолжай этот же срез в этой же сессии; " +
        "handoff/state ниже — контрольная точка, а не краткое изложение."
      : `Handoff checkpoint (verbatim): ${primary.relativePath}\n\n` +
        "This is the slice handoff itself, not a lossy summary. Continue the same slice in this same session; " +
        "the handoff/state below is the checkpoint, not a paraphrase."
  const parts: string[] = [header]
  let used = header.length
  let truncated = false
  let truncatedPath: string | undefined
  const markCut = (source: HandoffSource): void => {
    truncated = true
    truncatedPath ??= source.relativePath
  }
  const append = (label: string, source: HandoffSource, reserve: number): void => {
    const prefix = `\n\n${label}${source.relativePath}\n`
    const available = HANDOFF_SUMMARY_MAX_CHARS - used - prefix.length - reserve
    if (available <= 0) {
      // No room at all: the source is not carried, which is a truncation too.
      markCut(source)
      return
    }
    const body =
      source.content.length <= available ? source.content : truncateWithMarker(source.content, available).text
    if (source.truncated || source.content.length > available) markCut(source)
    parts.push(`${prefix}${body}`)
    used += prefix.length + body.length
  }
  if (transfer.handoff !== undefined) {
    append("## Handoff: ", transfer.handoff, transfer.state === undefined ? 0 : STATE_RESERVE_CHARS)
  }
  if (transfer.state !== undefined) append("## State: ", transfer.state, 0)
  const summary = parts.join("")
  if (summary.length <= HANDOFF_SUMMARY_MAX_CHARS) {
    return { summary, truncated, ...(truncatedPath === undefined ? {} : { truncatedPath }) }
  }
  // Defensive outer cap: the tail (the last appended source) is what gets cut.
  const last = transfer.state?.relativePath ?? transfer.handoff?.relativePath
  const cutPath = truncatedPath ?? last
  return {
    summary: truncateWithMarker(summary, HANDOFF_SUMMARY_MAX_CHARS).text,
    truncated: true,
    ...(cutPath === undefined ? {} : { truncatedPath: cutPath }),
  }
}

/**
 * Build the compaction summary: a short header naming the checkpoint type and
 * its relative path, an explicit "this is the handoff, not a paraphrase"
 * statement, then the handoff and `state.md` contents. The whole string stays
 * within `HANDOFF_SUMMARY_MAX_CHARS`; any cut carries the explicit marker.
 */
export function buildHandoffSummary(transfer: HandoffTransfer, locale: Locale): string {
  return buildHandoffSummaryDetails(transfer, locale).summary
}
