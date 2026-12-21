/**
 * context-lint/collect — target discovery (AGENTS.md/SPEC.md/CLAUDE.md) and containment.
 */
import { readdir, stat } from "node:fs/promises"
import path from "node:path"
import { canonical, FilesLimitExceeded, isInside, ScanAborted } from "./text"
import { type ContextLintFailure, SKIP, TARGET_NAME } from "./types"

export interface CollectState {
  readonly files: string[]
  readonly maxFiles: number
  /** Directories below the depth limit that were not scanned. */
  skippedDepth: number
  /** Entries whose real path resolves outside the root (junction/symlink). */
  readonly skippedLinks: string[]
}

export async function collectFiles(
  start: string,
  realRoot: string,
  signal: AbortSignal | undefined,
  state: CollectState,
  depth = 0,
  visited = new Set<string>(),
): Promise<void> {
  if (depth > 3) {
    state.skippedDepth += 1
    return
  }
  if (signal?.aborted) throw new ScanAborted()
  const identity = await canonical(start)
  if (!isInside(realRoot, identity)) return
  if (visited.has(identity)) return
  visited.add(identity)
  const entries = await readdir(start, { withFileTypes: true })
  const push = (file: string): void => {
    state.files.push(file)
    if (state.files.length > state.maxFiles) throw new FilesLimitExceeded()
  }
  for (const entry of entries) {
    if (signal?.aborted) throw new ScanAborted()
    const full = path.join(start, entry.name)
    const skipOutside = async (candidate: string): Promise<boolean> => {
      if (isInside(realRoot, await canonical(candidate))) return false
      // A junction/symlink that resolves outside the root is never scanned; the
      // skip is recorded so the caller can report it instead of dropping it.
      state.skippedLinks.push(candidate)
      return true
    }
    if (entry.isSymbolicLink()) {
      // A junction/symlink with a skipped name (`node_modules`, `dist`, `vendor`, …)
      // is excluded by name, exactly like a real directory of that name: it is not
      // reported as an out-of-root link, because the name already says it is not a
      // workspace source (on Windows/pnpm `node_modules` is a junction by default).
      if (SKIP.has(entry.name)) continue
      let info: Awaited<ReturnType<typeof stat>>
      try {
        info = await stat(full)
      } catch {
        continue // dangling link
      }
      if (await skipOutside(full)) continue
      if (info.isFile()) {
        if (TARGET_NAME.test(entry.name)) push(full)
      } else if (info.isDirectory() && !SKIP.has(entry.name)) {
        await collectFiles(full, realRoot, signal, state, depth + 1, visited)
      }
      continue
    }
    if (entry.isDirectory()) {
      if (SKIP.has(entry.name)) continue
      if (await skipOutside(full)) continue
      await collectFiles(full, realRoot, signal, state, depth + 1, visited)
    } else if (entry.isFile() && TARGET_NAME.test(entry.name)) {
      if (await skipOutside(full)) continue
      push(full)
    }
  }
}

export interface TargetBatch {
  readonly files: string[]
  /** Directories below the depth limit; reported as an INFO finding. */
  readonly skippedDepth: number
  /** In-root entries whose real path resolves outside the root; reported as INFO. */
  readonly skippedLinks: readonly string[]
}

export async function resolveTargets(
  root: string,
  target: string | undefined,
  maxFiles: number,
  realRoot: string,
  signal: AbortSignal | undefined,
): Promise<TargetBatch | ContextLintFailure> {
  const rootAbsolute = path.resolve(root)
  const start =
    target === undefined
      ? rootAbsolute
      : path.isAbsolute(target)
        ? path.normalize(target)
        : path.resolve(rootAbsolute, target)
  // Lexical fast path: a `../` target never reaches the filesystem.
  if (target !== undefined && !isInside(rootAbsolute, start)) {
    return {
      ok: false,
      schema: "context-lint-failure/v1",
      code: "E_OUT_OF_ROOT",
      message: `target is outside the workspace root: ${start}`,
      path: start,
    }
  }
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(start)
  } catch {
    return { ok: false, schema: "context-lint-failure/v1", code: "E_NOT_FOUND", message: `target not found: ${start}` }
  }
  // Authoritative containment: a symlink/junction may lexically look in-root and
  // still resolve outside it.
  const resolvedStart = await canonical(start)
  if (!isInside(realRoot, resolvedStart)) {
    return {
      ok: false,
      schema: "context-lint-failure/v1",
      code: "E_OUT_OF_ROOT",
      message: `target resolves outside the workspace root: ${start} -> ${resolvedStart}`,
      path: start,
    }
  }
  if (info.isFile()) return { files: [start], skippedDepth: 0, skippedLinks: [] }
  if (!info.isDirectory())
    return {
      ok: false,
      schema: "context-lint-failure/v1",
      code: "E_INPUT",
      message: `target is neither a file nor a directory: ${start}`,
    }
  const state: CollectState = { files: [], maxFiles, skippedDepth: 0, skippedLinks: [] }
  try {
    await collectFiles(start, realRoot, signal, state)
  } catch (error) {
    if (error instanceof FilesLimitExceeded) {
      return {
        ok: false,
        schema: "context-lint-failure/v1",
        code: "E_LIMIT_FILES",
        message: `more than ${maxFiles} files under ${start}; limit ${maxFiles}`,
        path: start,
        files: state.files.length,
        max: maxFiles,
      }
    }
    if (error instanceof ScanAborted || signal?.aborted) {
      return { ok: false, schema: "context-lint-failure/v1", code: "E_ABORTED", message: "context lint aborted" }
    }
    return {
      ok: false,
      schema: "context-lint-failure/v1",
      code: "E_IO",
      message: `cannot read ${start}: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
  state.files.sort()
  state.skippedLinks.sort()
  return { files: state.files, skippedDepth: state.skippedDepth, skippedLinks: state.skippedLinks }
}

/** Length of the backtick run that starts at `index`. */
