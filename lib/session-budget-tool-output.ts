/**
 * session-budget-tool-output — capped tool output and the private temp root.
 *
 * Extracted from `session-budget` (W8b-4) without behaviour changes: the
 * model-facing content helpers, the private per-process output root, the setup
 * sweep of stale roots, the per-session directory cache and the capped-file
 * writer live here. `session-budget` keeps the runtime hooks and re-exports the
 * public names, so every existing import from `lib/session-budget` keeps
 * working.
 *
 * The module depends only on `node:*` and `./util`; per-instance seams
 * (`afterSessionDirectoryCreated`) are passed as a minimal parameter interface.
 * It must not import `session-budget` or `index` — the runtime imports this
 * module, never the reverse, so the graph stays acyclic.
 */
import { randomUUID } from "node:crypto"
import { lstat, mkdir, mkdtemp, readdir, realpath, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { errorMessage, isPathInside } from "./util"

export interface ToolContentText {
  readonly type: "text"
  readonly text: string
}

export interface ToolContentFile {
  readonly type: "file"
  readonly uri: string
  readonly mime: string
  readonly name?: string
}

export type ToolContent = ToolContentText | ToolContentFile

/** Model-facing text of a tool result: a string or the text parts of an array. */
export function toolResultText(content: string | ReadonlyArray<ToolContent> | undefined): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .filter((part): part is ToolContentText => part.type === "text")
    .map((part) => part.text)
    .join("\n")
}

/** Replace the model-facing text, keeping file parts (images, attachments) intact. */
export function cappedContent(
  content: string | ReadonlyArray<ToolContent>,
  stub: string,
): string | ReadonlyArray<ToolContent> {
  if (typeof content === "string") return stub
  const files = content.filter((part): part is ToolContentFile => part.type === "file")
  return [{ type: "text", text: stub }, ...files]
}

/**
 * Prefix of the private root; `mkdtemp` appends its own random suffix. The PID
 * is part of the name so a sweep can tell a live process from a crashed one.
 */
export const OUTPUT_ROOT_PREFIX = "opencode-tool-output-"

/** Default setup sweep age: roots older than 24 hours and owned by a dead instance. */
export const DEFAULT_OUTPUT_ROOT_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** Platform-folded absolute key of one private root (registry and sweep compare it). */
export function outputRootKey(root: string): string {
  const resolved = path.resolve(root)
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

/**
 * Roots created by live plugin instances **in this process**. A PID cannot tell
 * two instances of the same process apart (independent locations each get their
 * own instance), so the sweep consults this registry: a root stays while its
 * instance is live, and cleanup unregisters it. Without the registry a 24h-old
 * root of a second live instance would be swept as a leftover.
 */
const ACTIVE_OUTPUT_ROOTS = new Set<string>()

/** Register the roots of a live instance; returns the keys cleanup must unregister. */
export function registerActiveOutputRoots(...roots: readonly string[]): string[] {
  const keys: string[] = []
  for (const root of roots) {
    const key = outputRootKey(root)
    ACTIVE_OUTPUT_ROOTS.add(key)
    keys.push(key)
  }
  return keys
}

export function unregisterActiveOutputRoots(keys: readonly string[]): void {
  for (const key of keys) ACTIVE_OUTPUT_ROOTS.delete(key)
}

/** Summary of one setup sweep; paths are bare names inside `os.tmpdir()`. */
export interface OutputRootSweepResult {
  readonly scanned: number
  readonly removed: readonly string[]
  readonly kept: number
  readonly failed: readonly string[]
  /** Set when the temp directory itself could not be listed. */
  readonly readError?: string
}

export interface OutputRootSweepOptions {
  /** Directory to scan; defaults to `os.tmpdir()`. */
  readonly directory?: string
  /** Root just created by this instance; never removed. */
  readonly currentRoot?: string
  /** Age above which an unowned root is stale; `0` disables the sweep. */
  readonly maxAgeMs?: number
  /** Clock seam for tests. */
  readonly now?: number
  /** Liveness seam for tests; production uses `process.kill(pid, 0)`. */
  readonly isProcessAlive?: (pid: number) => boolean
}

/** PID encoded in a root name (`opencode-tool-output-<pid>-<random>`), if any. */
export function outputRootPid(name: string): number | undefined {
  const match = /^opencode-tool-output-(\d+)-/.exec(name)
  if (match === null) return undefined
  const pid = Number(match[1])
  return Number.isSafeInteger(pid) && pid > 0 ? pid : undefined
}

/**
 * `process.kill(pid, 0)` is the portable liveness probe on POSIX and Windows.
 * `EPERM` means the process exists but is not signalable by us: treat it as live
 * (a later sweep must not delete its root).
 */
function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM"
  }
}

/**
 * Remove stale private roots at setup. Only direct children of `os.tmpdir()`
 * whose name starts with `opencode-tool-output-` are considered; symlinks and
 * junctions are skipped (never dereferenced), a root owned by another live PID is
 * kept whatever its age, and a root registered by a live instance of this
 * process (the current one included) is always kept. A root carrying this
 * process's PID but not registered as active is a leftover of an earlier
 * instance: it is swept once it is older than the limit (the same rule as any
 * other dead owner). Failures are reported per name, never thrown: a leftover
 * temp directory must not break setup.
 */
export async function sweepStaleOutputRoots(options: OutputRootSweepOptions = {}): Promise<OutputRootSweepResult> {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_OUTPUT_ROOT_MAX_AGE_MS
  if (!Number.isFinite(maxAgeMs) || maxAgeMs <= 0) return { scanned: 0, removed: [], kept: 0, failed: [] }
  const directory = options.directory ?? tmpdir()
  const now = options.now ?? Date.now()
  const alive = options.isProcessAlive ?? isProcessAlive
  const current = options.currentRoot === undefined ? undefined : path.resolve(options.currentRoot)
  const removed: string[] = []
  const failed: string[] = []
  let scanned = 0
  let kept = 0

  const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => error)
  if (!Array.isArray(entries)) {
    // A missing/unreadable temp directory is not a setup failure; the caller
    // reports it as a warning.
    return { scanned, removed, kept, failed, readError: errorMessage(entries) }
  }

  for (const entry of entries) {
    if (!entry.name.startsWith(OUTPUT_ROOT_PREFIX) || entry.name === "opencode-tool-output") continue
    const candidate = path.join(directory, entry.name)
    const candidateKey = outputRootKey(candidate)
    if (current !== undefined && candidateKey === outputRootKey(current)) {
      kept += 1
      continue
    }
    // A root registered by a live instance of this process (another location's
    // plugin instance may be old and idle) is kept; same-PID alone cannot stand
    // in for that, because independent instances share the PID.
    if (ACTIVE_OUTPUT_ROOTS.has(candidateKey)) {
      kept += 1
      continue
    }
    // A live foreign PID owns the root; PID reuse can only delay a sweep, never
    // delete a live root. A same-PID root that is not registered is a leftover
    // of an earlier instance and follows the age rule below (otherwise a stale
    // same-PID root would survive every sweep, contradicting the docs).
    const pid = outputRootPid(entry.name)
    if (pid !== undefined && pid !== process.pid && alive(pid)) {
      kept += 1
      continue
    }
    scanned += 1
    let info: Awaited<ReturnType<typeof lstat>>
    try {
      info = await lstat(candidate)
    } catch {
      // Raced with another sweep/unload: nothing left to do.
      continue
    }
    // Never follow a link: a junction/symlink planted under the prefix could
    // point at user data. Only a real directory older than the limit is removed.
    if (info.isSymbolicLink() || !info.isDirectory()) {
      kept += 1
      continue
    }
    if (now - info.mtimeMs < maxAgeMs) {
      kept += 1
      continue
    }
    try {
      // Re-check just before removal; `rm` on a symlink removes the link, not
      // its target, but a directory swapped in after the first check is still
      // refused.
      const confirmed = await lstat(candidate)
      if (confirmed.isSymbolicLink() || !confirmed.isDirectory()) {
        kept += 1
        continue
      }
      await rm(candidate, { recursive: true, force: true })
      removed.push(entry.name)
    } catch {
      failed.push(entry.name)
    }
  }
  return { scanned, removed, kept, failed }
}

/**
 * Lone surrogates (a JSON string escaped as `\ud800`, a sliced UTF-16 buffer) are
 * not encodable as UTF-8: `writeFile` substitutes U+FFFD, so the file would not
 * match the text whose length the stub reports. Normalize once, up front, and use
 * the same string for the file, the head and the counters.
 */
export function wellFormed(text: string): string {
  return text.isWellFormed() ? text : text.toWellFormed()
}

/** `headChars` code units, extended by one when the cut would split a surrogate pair. */
export function headOf(text: string, headChars: number): string {
  if (headChars <= 0) return ""
  if (headChars >= text.length) return text
  const last = text.charCodeAt(headChars - 1)
  const end = last >= 0xd800 && last <= 0xdbff ? headChars + 1 : headChars
  return text.slice(0, end)
}

export function cappedStub(head: string, text: string, file: string): string {
  return `${head}\n\n[... ${text.length} chars total; showing first ${head.length}; full output: ${file}]\n`
}

/** Reject a symlink or an NTFS junction planted at a path the guard writes through. */
async function assertNotLink(target: string, what: string): Promise<void> {
  const entry = await lstat(target)
  if (entry.isSymbolicLink()) {
    throw new Error(`refusing to write a capped tool output: ${what} ${target} is a symlink/junction`)
  }
}

/**
 * Create the per-process private root: a fresh directory under `os.tmpdir()`
 * with a random name (`mkdtemp` appends its own suffix, mode 0700 on POSIX).
 * The PID in the prefix is the liveness hint for roots of other processes; a
 * root of this process is protected by the active-root registry while its
 * instance is live. A pre-created `opencode-tool-output` directory or junction
 * is never looked at.
 */
export async function createPrivateOutputRoot(): Promise<string> {
  return await mkdtemp(path.join(tmpdir(), `${OUTPUT_ROOT_PREFIX}${process.pid}-`))
}

/**
 * POSIX: the private root must belong to this user and be closed to group and
 * other. A root that fails the check is never used — the caller disables the
 * tool-output guard instead of writing through a shared directory. Windows has
 * no POSIX ownership/mode bits here, so the check is skipped there.
 */
export async function assertPrivateRoot(root: string): Promise<void> {
  if (process.platform === "win32") return
  const entry = await stat(root)
  const uid = typeof process.getuid === "function" ? process.getuid() : undefined
  if (uid !== undefined && entry.uid !== uid) {
    throw new Error(`output root ${root} is owned by uid ${entry.uid}, expected ${uid}`)
  }
  if ((entry.mode & 0o077) !== 0) {
    throw new Error(`output root ${root} mode ${(entry.mode & 0o777).toString(8)} grants group/other access`)
  }
}

/** Runtime seams `sessionOutputDirectory` needs; the caller's runtime object satisfies it. */
export interface SessionOutputDirectoryRuntime {
  readonly afterSessionDirectoryCreated?: (directory: string) => Promise<void> | void
}

/**
 * Reuse the session directory from the cache or create one random 0700 directory
 * inside the root. The root and the directory are `lstat`ed (a symlink/junction
 * is refused), and the directory `realpath` must stay inside the root `realpath`
 * captured before creation: a root swapped for a link mid-call is refused, while
 * an 8.3 short root is accepted because both sides are resolved `realpath`s.
 * The returned path is the written one. Fail-open at the call site: a throw
 * leaves the tool result untouched.
 */
export async function sessionOutputDirectory(
  root: string,
  sessionID: string,
  cache: Map<string, string>,
  runtime: SessionOutputDirectoryRuntime,
): Promise<string> {
  const cached = cache.get(sessionID)
  if (cached !== undefined) return cached
  await assertNotLink(root, "output root")
  // Capture the real root before creating anything inside it: the seam below
  // can replace the root with a link, and a later `realpath(root)` would then
  // resolve to the attacker's target. `root` itself may be an 8.3 short path
  // (`C:\Users\RUNNER~1\...` on Windows CI) while every `realpath` is long, so
  // containment compares realpath against realpath.
  const realRoot = await realpath(root)
  const directory = path.join(root, `s-${randomUUID()}`)
  await mkdir(directory, { mode: 0o700 })
  await runtime.afterSessionDirectoryCreated?.(directory)
  await assertNotLink(directory, "session directory")
  const realDirectory = await realpath(directory)
  if (!isPathInside(realRoot, realDirectory)) {
    throw new Error(`refusing to write a capped tool output outside ${root} (got ${realDirectory})`)
  }
  cache.set(sessionID, realDirectory)
  return realDirectory
}

/** Best effort: a leftover temp file must never break the tool result. */
export async function removeFileQuietly(file: string): Promise<void> {
  try {
    await rm(file, { force: true })
  } catch {
    // best effort: nothing else to do with an orphaned temp file
  }
}

/**
 * Write the full output under a random `c-<uuid>.txt` name with `wx` and mode
 * 0600. A name collision is practically impossible; one retry with a fresh random
 * name is kept as a fallback.
 */
export async function writeCappedOutput(directory: string, text: string): Promise<string> {
  const attempt = async (): Promise<string> => {
    const target = path.join(directory, `c-${randomUUID()}.txt`)
    await writeFile(target, text, { encoding: "utf8", mode: 0o600, flag: "wx" })
    return target
  }
  try {
    return await attempt()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
  }
  return await attempt()
}

/** Keep the `sessionID → directory` cache bounded: a long-lived host can see many capped sessions. */
export function boundSessionDirectories(cache: Map<string, string>, maxEntries: number): void {
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value
    if (oldest === undefined) break
    cache.delete(oldest)
  }
}
