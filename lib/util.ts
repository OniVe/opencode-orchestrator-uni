/**
 * util — small, dependency-free helpers shared by the guard modules.
 *
 * Every helper here is a pure value function with no host or module state:
 * `asRecord` narrows an unknown to a plain record (arrays and primitives are
 * rejected), `errorMessage` renders an unknown error the same way everywhere,
 * `addSaturated` is the saturating non-negative accumulator used by the
 * session counters, and `isPathInside` is the one lexical containment check
 * shared by the write guard's consumers. The copies in `event-journal`,
 * `protocol-guard`, `session-budget`, `tools` and the hard stop were identical;
 * they now import from here so the modules cannot drift apart.
 */
import path from "node:path"

/** Plain object view of an unknown value: arrays, `null` and primitives are `undefined`. */
export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** Message of an `Error`, or `String(error)` for any other thrown value. */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Saturating non-negative add: a hostile huge value can neither overflow nor make the aggregate negative. */
export function addSaturated(current: number, delta: number): number {
  if (!Number.isFinite(current)) return Number.MAX_SAFE_INTEGER
  if (!Number.isFinite(delta)) return current
  const next = current + delta
  if (!Number.isFinite(next) || next > Number.MAX_SAFE_INTEGER) return Number.MAX_SAFE_INTEGER
  return next < 0 ? 0 : next
}

/**
 * Lexical containment: `target` is inside `root` (or equal to it). Only an
 * actual `..` segment (`..` or `../x`) escapes; `..foo` is a normal in-root
 * name and must stay inside. Windows comparisons fold case and trailing
 * dots/spaces are already resolved by the caller's lexical contract.
 */
export function isPathInside(root: string, target: string): boolean {
  const fold = (value: string): string => {
    const resolved = path.resolve(value)
    return process.platform === "win32" ? resolved.toLowerCase() : resolved
  }
  const relative = path.relative(fold(root), fold(target))
  if (relative === "") return true
  if (path.isAbsolute(relative)) return false
  return relative !== ".." && !relative.startsWith(`..${path.sep}`)
}
