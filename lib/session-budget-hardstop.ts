/**
 * session-budget-hardstop — tool classification for the session hard stop.
 *
 * Extracted from `session-budget` (W8b-4) without behaviour changes: the
 * expensive-tool sets, the writer policy and the artifact-path decision used
 * when `hardStopMode` is `block`/`handoff` live here. `session-budget` keeps the
 * runtime hook wiring and re-exports the public names, so every existing import
 * from `lib/session-budget` keeps working.
 *
 * The module depends on `./artifact-path` (artifact shape), `./session-budget-options`
 * (name normalization), `./write-guard` (the artifact-only edit contract) and
 * `./util`; it must not import `session-budget` or `index` — the runtime imports
 * this module, never the reverse, so the graph stays acyclic.
 */
import { decideArtifactShape } from "./artifact-path"
import { normalizeToolName } from "./session-budget-options"
import { asRecord, isPathInside } from "./util"
import { decideEdit } from "./write-guard"

/** Tools whose large outputs only get an advisory (their contract forbids capping). */
export const ADVISORY_TOOLS: ReadonlySet<string> = new Set(["read", "execute", "subagent"])

/** Tools refused under `hardStopMode: "block"|"handoff"` (normalized names). */
const HARD_STOP_TOOLS: ReadonlySet<string> = new Set(["shell", "bash", "read", "execute", "subagent"])

/** Write-like tools whose path may still be an allowed artifact. */
const HARD_STOP_WRITERS: ReadonlySet<string> = new Set(["write", "edit", "patch", "apply_patch"])

/** `apply_patch` carries the destination inside the patch text: never inspectable, always refused. */
const HARD_STOP_PATCH_TOOL = "apply_patch"

/** Input keys that carry a write destination in the host builds seen so far. */
const TOOL_PATH_KEYS = [
  "filePath",
  "file_path",
  "filepath",
  "path",
  "filename",
  "file",
  "target",
  "destination",
] as const

export interface HardStopDecision {
  readonly action: "allow" | "block"
  /** Normalized tool name for diagnostics. */
  readonly tool: string
  /** A write-like call without a determinable path: allowed fail-open, counted. */
  readonly unknownPath: boolean
}

/** First non-empty path-like string in a tool input; `undefined` when the shape is unknown. */
export function toolInputPath(input: unknown): string | undefined {
  const record = asRecord(input)
  if (record === undefined) return undefined
  for (const key of TOOL_PATH_KEYS) {
    const value = record[key]
    if (typeof value === "string" && value.trim() !== "") return value
  }
  return undefined
}

/**
 * `true` when `candidate` is one of the artifact paths the agent needs for a
 * handoff. The decision reuses the write guard's path rules, so the hard stop
 * and the orchestrator's artifact-only edit contract cannot drift (reports,
 * planning Markdown under docs, `audit-*` locations, root case/risks/handoff/
 * decisions/state files, Windows case/trailing-dot folding).
 */
export function isHardStopArtifactPath(candidate: string, locationDirectory: string): boolean {
  const raw = candidate.trim()
  if (raw === "") return false
  return decideEdit(raw, locationDirectory) === "allow"
}

/** MCP/browse tool names are expensive: any external resource call is refused. */
function isMcpOrBrowseTool(raw: string, normalized: string, mcpServers: readonly string[] = []): boolean {
  if (normalized === "browse" || normalized.startsWith("browse_") || normalized.startsWith("browse.")) return true
  if (raw === "browse" || raw.startsWith("browse_") || raw.startsWith("browse.")) return true
  if (raw.startsWith("mcp.") || raw.startsWith("mcp_") || raw.startsWith("mcp__")) return true
  if (raw.includes("__mcp__") || raw.includes(".mcp.")) return true
  // OpenCode names an MCP tool `<server>_<tool>` (characters outside
  // [A-Za-z0-9_-] are normalized to `_`); a configured server prefix catches
  // names that do not carry `mcp` themselves.
  return mcpServers.some((server) => server !== "" && raw.startsWith(`${server}_`))
}

/** `true` for write-like tools whose destination decides allow vs block under a hard stop. */
export function isHardStopWriterTool(tool: string): boolean {
  return HARD_STOP_WRITERS.has(normalizeToolName(tool.trim().toLowerCase()))
}

/**
 * Classify one tool call for the hard-stop policy. Kit tools, `question` and
 * artifact writes stay available so the agent can close the slice; expensive
 * local tools and every MCP/browse call are refused. Every other tool that
 * carries a path-like input is treated as a writer (fail-closed): the path must
 * be an artifact path. `apply_patch` cannot expose its destination and is
 * refused; the handoff goes through `write`. A write-like call whose path cannot
 * be determined at all is allowed fail-open and marked `unknownPath` (never
 * silently blocked).
 *
 * `locationKnown: false` means the bounded `session.get` location lookup failed
 * (moved/unreadable session): an absolute path is then checked by artifact shape
 * only and marked `unknownPath` (fail-open, counted in `hardStopUnknown`), so a
 * handoff in the moved location is not blocked by a lookup failure. A relative
 * path cannot be resolved against the unknown real root either: an allowed
 * relative artifact path is decided against the fallback root and marked
 * `unknownPath` the same way. Without the session location only an artifact
 * **location** qualifies (`reports/`, `audit-*`, `docs/planning/*.md`) or an
 * artifact file at the root of the fallback location; `..` segments and artifact
 * file names elsewhere are refused because their location cannot be proven.
 */
export function classifyHardStopTool(
  tool: string,
  input: unknown,
  locationDirectory: string,
  mcpServers: readonly string[] = [],
  locationKnown = true,
): HardStopDecision {
  const raw = tool.trim().toLowerCase()
  const name = normalizeToolName(raw)
  if (raw.startsWith("orch_uni") || name.startsWith("orch_uni")) {
    return { action: "allow", tool: name, unknownPath: false }
  }
  if (raw === "question" || name === "question") return { action: "allow", tool: name, unknownPath: false }
  if (name === HARD_STOP_PATCH_TOOL) return { action: "block", tool: name, unknownPath: false }
  const candidate = toolInputPath(input)
  if (HARD_STOP_WRITERS.has(name)) {
    if (candidate === undefined) return { action: "allow", tool: name, unknownPath: true }
    return { tool: name, ...hardStopPathDecision(candidate, locationDirectory, locationKnown) }
  }
  if (HARD_STOP_TOOLS.has(name)) return { action: "block", tool: name, unknownPath: false }
  if (isMcpOrBrowseTool(raw, name, mcpServers)) return { action: "block", tool: name, unknownPath: false }
  // Unknown tools are not trusted to be read-only: a path-bearing call is a
  // write-like candidate for the artifact gate (fail-closed); without a path the
  // old fail-open allow stands.
  if (candidate !== undefined) {
    return { tool: name, ...hardStopPathDecision(candidate, locationDirectory, locationKnown) }
  }
  return { action: "allow", tool: name, unknownPath: false }
}

/** POSIX root or a Windows drive path (mirrors the write guard's `isAbsolute`). */
export function isAbsoluteToolPath(candidate: string): boolean {
  const normalized = candidate.replaceAll("\\", "/")
  return normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)
}

/**
 * Artifact shape of an absolute path without a trusted session location (the
 * lookup failed and the setup location is the fallback).
 *
 * A candidate inside the fallback location is the write guard's own boundary:
 * the exact `decideEdit` contract decides there, so `reports/handoff.md` stays
 * writable even when the fallback path itself contains `src`
 * (`D:/src/myproject/reports/handoff.md`), while `src/reports/x` is refused. An
 * artifact file at the root of the fallback location (`state.md`) is allowed by
 * the same contract. A path outside it (a moved session) is checked by shape
 * only (`decideArtifactShape`). A `..` segment is refused outright:
 * `reports/../src/x.ts` names a source file while carrying an artifact
 * directory in front; a `.. `-style segment is refused for the same reason
 * (the host may resolve it as a parent link). This is the fail-open branch for a moved session: the
 * write guard still applies its own boundary, and the degraded allow is counted
 * in `hardStopUnknown`.
 */
function isArtifactShapedAbsolutePath(candidate: string, locationDirectory: string): boolean {
  const normalized = candidate.replaceAll("\\", "/")
  if (normalized.split("/").includes("..")) return false
  // The fallback location is the trusted boundary: inside it the write guard's
  // exact contract applies (`reports/**` allowed, `src/reports/**` refused).
  if (isPathInside(locationDirectory, candidate)) return isHardStopArtifactPath(candidate, locationDirectory)
  if (decideArtifactShape(normalized, process.platform)) return true
  // No artifact shape: a bare artifact file elsewhere (`src/state.md`, an
  // external `state.md`) says nothing about its directory; the write guard's
  // boundary decides and denies a path outside the fallback location.
  return isHardStopArtifactPath(candidate, locationDirectory)
}

/**
 * Path decision shared by known writers and path-bearing unknown tools.
 *
 * With an unknown session location an absolute path is checked by artifact shape
 * only, and a relative path cannot be resolved against the real root at all. In
 * both cases a relative artifact-shaped path is decided against the fallback root
 * (the write guard's exact contract) and an allow is a **degraded** fail-open
 * decision, marked `unknownPath` exactly like an absolute one so the caller
 * counts it in `hardStopUnknown`; a refused path is fail-closed and not counted.
 */
function hardStopPathDecision(
  candidate: string,
  locationDirectory: string,
  locationKnown: boolean,
): Pick<HardStopDecision, "action" | "unknownPath"> {
  if (!locationKnown) {
    if (isAbsoluteToolPath(candidate)) {
      return isArtifactShapedAbsolutePath(candidate, locationDirectory)
        ? { action: "allow", unknownPath: true }
        : { action: "block", unknownPath: false }
    }
    return isHardStopArtifactPath(candidate, locationDirectory)
      ? { action: "allow", unknownPath: true }
      : { action: "block", unknownPath: false }
  }
  return { action: isHardStopArtifactPath(candidate, locationDirectory) ? "allow" : "block", unknownPath: false }
}
