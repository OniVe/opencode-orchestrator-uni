/**
 * context-lint/text — abort gate, path/text helpers, capped file reading and local link targets.
 */
import { open, realpath } from "node:fs/promises"
import path from "node:path"
import { type ContextKind, MAX_DETAIL_LENGTH, URI_SCHEME } from "./types"

export class ScanAborted extends Error {
  constructor() {
    super("context lint aborted")
    this.name = "ScanAborted"
  }
}

/** Thrown by the directory walk when `maxFiles` is exceeded; refusal is early. */
export class FilesLimitExceeded extends Error {
  constructor() {
    super("context lint file limit")
    this.name = "FilesLimitExceeded"
  }
}

/** Lines between abort checks and event-loop yields inside a line-oriented check. */
export const SECTION_ABORT_LINES = 2048

/**
 * Cooperative abort point inside a synchronous per-line check. Called every
 * `SECTION_ABORT_LINES` lines: the yield lets a timer-driven abort fire, and an
 * already-aborted signal surfaces as `ScanAborted` (mapped to `E_ABORTED`) so a
 * section check can never return a full verdict after the caller aborted.
 */
export async function abortGate(signal: AbortSignal | undefined): Promise<void> {
  if (signal === undefined) return
  if (signal.aborted) throw new ScanAborted()
  await new Promise<void>((resolve) => setImmediate(resolve))
  if (signal.aborted) throw new ScanAborted()
}

export function kindOf(file: string): ContextKind {
  const base = path.basename(file).toLowerCase()
  if (base === "agents.md") return "agents"
  if (base === "spec.md") return "spec"
  if (base === "claude.md") return "claude"
  return "other"
}

export function relative(root: string, file: string): string {
  const value = path.relative(root, file)
  return (value === "" ? path.basename(file) : value).split(path.sep).join("/")
}

/** Cut a detail that echoes source text; a long secret must not be copied out. */
export function clip(value: string): string {
  return value.length > MAX_DETAIL_LENGTH ? `${value.slice(0, MAX_DETAIL_LENGTH - 3)}...` : value
}

export function estimateTokens(text: string): number {
  const chars = codePointLength(text)
  const cyrillic = (text.match(/[\u0400-\u04FF]/g) ?? []).length
  return Math.round(cyrillic / 3 + (chars - cyrillic) / 4)
}

/**
 * Number of Unicode code points, counted without materializing `[...text]`
 * (a 2 MB line would otherwise allocate one array entry per character).
 */
export function codePointLength(text: string): number {
  let length = 0
  for (const _ of text) length += 1
  return length
}

/** `..` or `../x` is outside; `..foo` is a normal in-root name. */
export function isInside(root: string, candidate: string): boolean {
  const from = process.platform === "win32" ? path.resolve(root).toLowerCase() : path.resolve(root)
  const to = process.platform === "win32" ? path.resolve(candidate).toLowerCase() : path.resolve(candidate)
  const inside = path.relative(from, to)
  if (inside === "") return true
  if (path.isAbsolute(inside)) return false
  return inside !== ".." && !inside.startsWith(`..${path.sep}`)
}

/** Canonical path of an existing entry; a missing path falls back to the lexical one. */
export async function canonical(target: string): Promise<string> {
  try {
    return await realpath(target)
  } catch {
    return path.resolve(target)
  }
}

/** Chunk size of a capped read; memory stays bounded by the cap, not the file. */
export const READ_CHUNK_BYTES = 64 * 1024

/**
 * Read at most `maxBytes + 1` bytes through a FileHandle. `stat` is only the fast
 * path with the exact size for the message: the authoritative cap is enforced
 * here, so a file that grows between the `stat` and the read (TOCTOU) is refused
 * with its observed size instead of being loaded whole. Exported for the cap
 * test; it is an implementation detail, not part of the tool contract.
 */
export async function readCappedFile(
  file: string,
  maxBytes: number,
): Promise<{ readonly text: string } | { readonly bytes: number }> {
  const handle = await open(file, "r")
  try {
    const chunks: Buffer[] = []
    let total = 0
    while (total <= maxBytes) {
      const chunk = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, maxBytes + 1 - total))
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null)
      if (bytesRead === 0) break
      total += bytesRead
      chunks.push(chunk.subarray(0, bytesRead))
      if (total > maxBytes) return { bytes: total }
    }
    return { text: Buffer.concat(chunks).toString("utf8") }
  } finally {
    await handle.close()
  }
}

/**
 * Normalize a link destination into a local, checkable path.
 * Returns `undefined` for anything that is not a local relative path: URI schemes
 * (`https:`, `ftp:`, `file:`, `ssh:`), protocol-relative `//host/…`, backslash
 * paths and UNC shares (`\\host\share` — touching one would block on SMB),
 * angle-bracketed or whitespace-carrying destinations and ellipses.
 */
export function localLinkTarget(raw: string): string | undefined {
  let target = raw.trim()
  if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1).trim()
  if (target === "") return undefined
  if (target.includes("\\")) return undefined
  if (target.startsWith("//")) return undefined
  if (URI_SCHEME.test(target)) return undefined
  if (/[\s<>{}|$`"']/.test(target)) return undefined
  if (target.includes("...") || target.includes("…")) return undefined
  const withoutAnchor = target.split(/[?#]/)[0]
  if (withoutAnchor === "") return undefined
  try {
    return decodeURIComponent(withoutAnchor)
  } catch {
    return undefined
  }
}

/**
 * Target files under a directory, depth-first, depth ≤ 3. Every entry is
 * resolved through `realpath`; an entry whose real path is outside the real
 * root is skipped, so a junction/symlink cannot pull the scan (or a finding)
 * out of the workspace. The cycle guard also uses real paths: a link to an
 * ancestor stops at the visited set instead of recursing forever.
 *
 * The walk keeps a shared state instead of returning arrays: the file list is
 * bounded by `maxFiles` and refuses *early* (the walk stops on the first file
 * above the limit instead of expanding the whole tree), and every directory cut
 * by the depth limit is counted, so the caller can report it instead of
 * dropping files silently.
 */
