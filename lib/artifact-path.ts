/**
 * artifact-path — the pure lexical contract shared by the write guard and the
 * hard stop.
 *
 * The write guard (`lib/write-guard.ts`) enforces an artifact-only edit root for
 * the `orchestrator`; the session guard's hard stop reuses the same path rules
 * so a blocked session can still write its handoff. Both must agree on what an
 * artifact path is, otherwise a path allowed by one and denied by the other
 * makes the handoff unclosable (or widens the edit root). This module holds the
 * platform-aware lexical part:
 *
 * - a path is split on separators and normalized (`.` dropped, `..` collapsed);
 *   on win32 a component loses trailing dots/spaces, because Windows does
 *   before resolving it; `..`-plus-dots/spaces (`.. `, `...`) is ambiguous on
 *   win32 and denied outright;
 * - the first root decides: `reports` allows the whole subtree, `docs` allows
 *   only planning Markdown under `docs/planning/`, every source root denies at its first
 *   segment; with no root, an artifact file name is allowed only at the
 *   location root, inside an `audit-*` directory, or (already handled above)
 *   under `reports/`/`docs/planning/`;
 * - case folding follows the host filesystem: win32/darwin fold, POSIX does
 *   not. `decideArtifactShape` is the absolute-path shape predicate used when
 *   the session location is unknown; it uses the same roots and folding.
 *
 * The filesystem part (realpath/junctions) stays in `write-guard.ts`; nothing
 * here touches the disk, so the module is safe to import from any layer.
 */

/** Source roots that hold project code or kit content; `docs` has its own branch in `decideArtifactSegments`. */
export const SOURCE_ROOTS: ReadonlySet<string> = new Set([
  "src",
  "lib",
  "test",
  "tests",
  "agents",
  "tools",
  "schemas",
  "eval",
  ".github",
])

/** Reserved artifact subtree: everything below it is an audit/state artifact. */
export const ARTIFACT_DIR = "reports"

/** Artifact files allowed only in an artifact location (see `artifactLocation`). */
export const ARTIFACT_FILE = /^(?:case-.*|risks-.*|handoff-.*|decisions-.*|state)\.md$/

/** Ad-hoc audit workspace directory; any depth below it is an artifact location. */
export const AUDIT_DIR = /^audit-/

/** Markdown suffix used by the `docs/planning/` branch. */
export const MARKDOWN_FILE = /\.md$/

/**
 * A segment made of `..` plus only dots/spaces (`.. `, `...`, `..  .`). Windows
 * may resolve it as a parent link or drop it entirely, so the segment is
 * ambiguous by contract: `decideEdit` denies it on win32, and the absolute-shape
 * predicate (`decideArtifactShape`) denies it on every platform because it
 * cannot prove where the write lands.
 */
export const AMBIGUOUS_PARENT_SEGMENT = /^\.\.[. ]+$/

export type EditDecision = "allow" | "deny"

/**
 * Platforms whose filesystems resolve names case-insensitively by default:
 * NTFS on Windows and APFS/HFS+ on macOS.
 */
export function foldsCase(platform: string): boolean {
  return platform === "win32" || platform === "darwin"
}

/** Case-fold one segment the way the host resolves paths on `platform`. */
export function fold(segment: string, platform: string): string {
  return foldsCase(platform) ? segment.toLowerCase() : segment
}

/**
 * Windows drops trailing dots and spaces from every path component before the
 * filesystem sees it (`lib.` and `lib ` both resolve to `lib`). Dropping them
 * here keeps the guard on the same path the host actually writes; POSIX keeps
 * such names verbatim. `.`/`..` are handled before this call and never trimmed.
 */
export function trimWindowsTrailing(part: string): string {
  return part.replace(/[. ]+$/, "")
}

/** Split a path into segments, collapsing `.`/`..` and unifying separators. */
export function normalizeSegments(input: string, platform: string): string[] {
  const segments: string[] = []
  for (const raw of input.replaceAll("\\", "/").split("/")) {
    // Exact `.`/`..` are handled before trimming: stripping the dots of `..`
    // would turn the parent link into an empty (skipped) segment.
    if (raw === "" || raw === ".") continue
    if (raw === "..") {
      segments.pop()
      continue
    }
    const part = platform === "win32" ? trimWindowsTrailing(raw) : raw
    // `decideEdit` refuses `.. `-style segments on win32 before normalization;
    // this branch stays as a definition-level fallback for callers of the helper.
    if (part === "..") {
      segments.pop()
      continue
    }
    // A component made only of trailing dots/spaces (`...`, `. .`) resolves to
    // nothing on Windows; it must not become a segment of its own.
    if (part === "" || part === ".") continue
    segments.push(part)
  }
  return segments
}

/** Whether a resource names an absolute path (POSIX root or a Windows drive). */
export function isAbsoluteArtifactPath(resource: string): boolean {
  const normalized = resource.replaceAll("\\", "/")
  return normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)
}

/** Drop the location prefix when `absolute` is inside it; `undefined` otherwise. */
function stripLocation(
  absolute: readonly string[],
  location: readonly string[],
  platform: string,
): string[] | undefined {
  if (location.length === 0 || location.length > absolute.length) return undefined
  for (let index = 0; index < location.length; index += 1) {
    if (fold(absolute[index]!, platform) !== fold(location[index]!, platform)) return undefined
  }
  return absolute.slice(location.length)
}

/** `reports/` and `docs/planning/` already allow earlier; roots and files are checked here. */
function artifactLocation(segments: readonly string[], platform: string): boolean {
  if (segments.length === 1) return true
  return segments.slice(0, -1).some((segment) => AUDIT_DIR.test(fold(segment, platform)))
}

/** First-root decision over an already normalized path relative to the location. */
export function decideArtifactSegments(segments: readonly string[], platform: string): EditDecision {
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!
    const key = fold(segment, platform)
    if (key === ARTIFACT_DIR) return "allow"
    // `docs` is not part of SOURCE_ROOTS: this branch allows nested planning
    // Markdown and denies every other `docs/` path.
    if (key === "docs") {
      const next = segments[index + 1]
      const last = segments.at(-1)
      if (
        next !== undefined &&
        fold(next, platform) === "planning" &&
        last !== undefined &&
        MARKDOWN_FILE.test(fold(last, platform))
      ) {
        return "allow"
      }
      return "deny"
    }
    if (SOURCE_ROOTS.has(key)) return "deny"
  }
  const last = segments.at(-1)
  if (last !== undefined && ARTIFACT_FILE.test(fold(last, platform)) && artifactLocation(segments, platform)) {
    return "allow"
  }
  return "deny"
}

/** Resource reduced to segments relative to the location; `undefined` when it escapes it. */
export function relativeSegments(
  resource: string,
  locationDirectory: string,
  platform: string,
): readonly string[] | undefined {
  const location = normalizeSegments(locationDirectory, platform)
  const raw = resource.replaceAll("\\", "/")
  const resolved = isAbsoluteArtifactPath(raw)
    ? normalizeSegments(raw, platform)
    : normalizeSegments(`${location.join("/")}/${raw}`, platform)
  return stripLocation(resolved, location, platform)
}

/**
 * Artifact root of an allowed relative path: the segments whose real path bounds
 * the write (`reports` at its first occurrence, `docs/planning`, the `audit-*`
 * directory holding an artifact file, or the location itself for a root artifact
 * file). `undefined` when the path has no such root — an allow without a root
 * would mean the lexical contract drifted.
 */
export function artifactRootSegments(relative: readonly string[], platform: string): readonly string[] | undefined {
  for (let index = 0; index < relative.length; index += 1) {
    const key = fold(relative[index]!, platform)
    if (key === ARTIFACT_DIR) return relative.slice(0, index + 1)
    if (key === "docs") {
      const next = relative[index + 1]
      if (next !== undefined && fold(next, platform) === "planning") return relative.slice(0, index + 2)
      return undefined
    }
    if (SOURCE_ROOTS.has(key)) return undefined
  }
  const last = relative.at(-1)
  if (last === undefined || !ARTIFACT_FILE.test(fold(last, platform))) return undefined
  if (relative.length === 1) return []
  for (let index = 0; index < relative.length - 1; index += 1) {
    if (AUDIT_DIR.test(fold(relative[index]!, platform))) return relative.slice(0, index + 1)
  }
  return undefined
}

/**
 * Artifact shape of an absolute path outside a trusted session location (the
 * lookup failed and the setup location is the fallback). The decision follows
 * the same first-root precedence as `decideArtifactSegments`: `reports/` allows
 * the whole subtree, `docs` + `planning` + a final `.md` allows, and any source
 * root refuses even when an artifact directory follows (`src/reports/x`). Below
 * no root, only an artifact file name inside an `audit-*` directory qualifies;
 * `audit-notes.md` and `audit-1/x.md` are not artifacts. Exact `..` and an
 * ambiguous `.. `-style segment (`.. `, `...`) are refused on every platform:
 * a parent link (or a name the host may fold into one) would make the location
 * unprovable. Folding and trailing dots/spaces follow `platform`
 * (case-sensitive POSIX, folding win32/darwin; trimming on win32).
 */
export function decideArtifactShape(normalized: string, platform: string): boolean {
  const segments: string[] = []
  for (const raw of normalized.split("/")) {
    if (raw === "" || raw === ".") continue
    if (raw === "..") return false
    if (AMBIGUOUS_PARENT_SEGMENT.test(raw)) return false
    const part = platform === "win32" ? trimWindowsTrailing(raw) : raw
    if (part === "" || part === ".") continue
    segments.push(part)
  }
  const last = segments.at(-1)
  if (last === undefined) return false
  for (let index = 0; index < segments.length; index += 1) {
    const key = fold(segments[index]!, platform)
    if (key === ARTIFACT_DIR) return true
    if (key === "docs") {
      const next = segments[index + 1]
      return next !== undefined && fold(next, platform) === "planning" && MARKDOWN_FILE.test(fold(last, platform))
    }
    if (SOURCE_ROOTS.has(key)) return false
  }
  const inAuditDirectory = segments.slice(0, -1).some((segment) => AUDIT_DIR.test(fold(segment, platform)))
  return inAuditDirectory && ARTIFACT_FILE.test(fold(last, platform))
}
