/**
 * context-lint/links — relative link resolution and the broken-link check.
 */
import { existsSync } from "node:fs"
import { realpath } from "node:fs/promises"
import path from "node:path"
import type { FindingSink } from "./findings"
import { clip, isInside, localLinkTarget } from "./text"
import {
  type ContextFileResult,
  LINK_CACHE_LIMIT,
  LINK_CHECK_YIELD,
  LINK_SCAN_ABORT_INTERVAL,
  MAX_LINK_CANDIDATES,
} from "./types"

export async function existingRealPath(target: string): Promise<string | undefined> {
  try {
    return await realpath(target)
  } catch {
    return undefined
  }
}

/** Whitespace test used by the link scanner; `\s` matches CommonMark spaces. */
export const LINK_WHITESPACE = /\s/

/** A UNC (`\\host\share`) or protocol-relative (`//host/x`) destination: never probed. */
export function isNetworkTarget(raw: string): boolean {
  const target = raw.trim()
  return target.startsWith("\\\\") || target.startsWith("//")
}

export function skipLinkWhitespace(line: string, index: number): number {
  let at = index
  while (at < line.length && LINK_WHITESPACE.test(line[at])) at += 1
  return at
}

/** True when the bracket at `open` is escaped by an odd run of backslashes (prose). */
export function isEscapedOpen(line: string, open: number): boolean {
  let backslashes = 0
  while (open - backslashes - 1 >= 0 && line[open - backslashes - 1] === "\\") backslashes += 1
  return backslashes % 2 === 1
}

/**
 * Targets of every `](target)` on one line in a single forward pass, with no
 * stack and no per-candidate scan to the end of the line: `indexOf("](")`
 * locates the next open, the target and the optional title are consumed
 * locally, and `i` either jumps past the closing `)` or past the rejected
 * `](`. Total work is O(line length): a line of `](` without `)` stops at the
 * end of the first target (break), and closed pairs advance past the `)`.
 * A target is the run up to whitespace or `)` (an escaped `](` is prose, and so
 * is a candidate whose enclosing `[` is escaped: `\[o1](m1.md)` is literal text
 * under CommonMark), `<…>` strips the angles (literal spaces are percent-encoded, because an
 * angle destination may contain them), and a `'…'`/`"…"` title may contain
 * `)`, `](` and escaped quotes. An unclosed angle or title rejects only its
 * own candidate and resumes at `open + 2`, so a later valid link on the same
 * line is still checked; only a non-angle target with no `)` left stops the
 * scan (no later link can close). The next `>` is cached, so a run of
 * `](<` without `>` stays linear instead of rescanning to the end.
 * Yields one target at a time instead of collecting a `targets[]` array, so a
 * single line never materializes every link it contains. Aborts are checked at
 * the start, at the end and every `LINK_SCAN_ABORT_INTERVAL` candidates; on an
 * abort the generator stops yielding and the caller sees `signal.aborted`.
 */
function* scanLinkTargets(line: string, signal: AbortSignal | undefined): Generator<string> {
  const length = line.length
  let index = 0
  let checked = 0
  // Cached position of the first `>` at or after `angleFrom` (-1: none left).
  // Candidate cursors only grow, so a found close stays valid until it is
  // passed and a missing close stays missing; a run of unclosed `](<` costs one
  // scan to the end, not one per candidate.
  let angleFrom = -1
  let angleNext = -1
  // Position of the last `[` before the current candidate: an odd backslash run
  // before it (`\[o1](m1.md)`) makes the bracket literal, so the candidate is
  // prose. The pointer only moves forward over the line, so the check stays
  // linear.
  let bracketFrom = 0
  let bracketEscaped = false
  if (signal?.aborted) return
  while (index < length) {
    checked += 1
    if (checked >= LINK_SCAN_ABORT_INTERVAL) {
      if (signal?.aborted) return
      checked = 0
    }
    const open = line.indexOf("](", index)
    if (open < 0) break
    while (bracketFrom < open) {
      const at = line.indexOf("[", bracketFrom)
      if (at < 0 || at >= open) {
        bracketFrom = open
        break
      }
      bracketEscaped = isEscapedOpen(line, at)
      bracketFrom = at + 1
    }
    if (bracketEscaped) {
      index = open + 2
      continue
    }
    if (isEscapedOpen(line, open)) {
      index = open + 2
      continue
    }
    let cursor = open + 2
    let target: string
    if (line[cursor] === "<") {
      if (angleFrom < 0 || (angleNext >= 0 && angleNext < cursor)) {
        angleFrom = cursor
        angleNext = line.indexOf(">", cursor + 1)
      }
      if (angleNext < 0) {
        // Unclosed angle: this candidate is not a link, but the rest of the
        // line may still hold one.
        index = open + 2
        continue
      }
      // An unescaped `<` inside the angle destination makes it malformed
      // (CommonMark forbids `<` there). A later link's `<...>` produces one;
      // a literal `](` in a valid destination does not. Recover at the next
      // `](` instead of swallowing the later link.
      const nestedOpen = line.indexOf("<", cursor + 1)
      if (nestedOpen >= 0 && nestedOpen < angleNext) {
        index = open + 2
        continue
      }
      // An angle destination may contain raw spaces; encode them so the target
      // survives `localLinkTarget`'s whitespace rejection and decodes back.
      // Padding stays trimmed like the non-angle path (the target is trimmed
      // before the whitespace check there too).
      target = line
        .slice(cursor + 1, angleNext)
        .trim()
        .replace(/ /g, "%20")
      cursor = angleNext + 1
    } else {
      const start = cursor
      while (cursor < length && !LINK_WHITESPACE.test(line[cursor]) && line[cursor] !== ")") cursor += 1
      // No `)` can follow the end of the line: stop instead of rescanning.
      if (cursor >= length) break
      target = line.slice(start, cursor)
    }
    let after = skipLinkWhitespace(line, cursor)
    const quote = line[after]
    if (after < length && (quote === "'" || quote === '"')) {
      let at = after + 1
      while (at < length && line[at] !== quote) at += line[at] === "\\" ? 2 : 1
      if (at >= length) {
        // Unclosed title: reject this candidate only; later `](` may be valid.
        index = open + 2
        continue
      }
      after = skipLinkWhitespace(line, at + 1)
    }
    if (after < length && line[after] === ")") {
      yield target
      index = after + 1
    } else {
      index = open + 2
    }
  }
  if (signal?.aborted) return
}

/**
 * Check local relative links. Cost and containment are bounded:
 * - the parser is a single forward state machine with no stack and no
 *   per-candidate scan to the end of the line, so `](` without a closing `)`
 *   cannot trigger quadratic backtracking;
 * - targets are consumed one at a time from the generator and resolved inline:
 *   no `candidates[]` array and no per-candidate record survive, so memory does
 *   not grow with the number of links. At most `MAX_LINK_CANDIDATES` candidates
 *   are counted per file; exceeding the cap returns `truncated: true` and the
 *   caller adds one MAJOR marker (the unverified remainder must never let the
 *   verdict pass); the file itself is capped at 2 MB, so even a pathological
 *   50k-link list keeps only the current line's dedupe set plus the bounded
 *   path caches;
 * - every `LINK_CHECK_YIELD` candidates the signal is checked and the event
 *   loop is yielded to, and `signal.aborted` is checked per line before and
 *   after the generator, so a timer-driven abort wins inside a long line too;
 * - the parent's real path is resolved (and cached) before `existsSync`; an
 *   unknown or out-of-root parent is skipped, so a junction pointing outside
 *   the root is never probed and never reported as a broken link; the real path
 *   of an existing target is cached as well, so 20k anchors to one file cost
 *   one `realpath`. Every cache keeps at most `LINK_CACHE_LIMIT` entries, so a
 *   hostile list of 50k distinct parents/targets cannot grow them without
 *   bound (a miss costs one extra probe, never a wrong finding);
 * There is no per-file cap on reported broken links: the finding sink and the
 * global cap replace overflow with a MAJOR marker instead of dropping MAJORs.
 */
export async function checkLinks(
  file: ContextFileResult,
  lines: readonly string[],
  root: string,
  realRoot: string,
  absolute: string,
  sink: FindingSink,
  signal: AbortSignal | undefined,
): Promise<{ readonly aborted: boolean; readonly truncated: boolean }> {
  const parentRealPaths = new Map<string, string | undefined>()
  const targetRealPaths = new Map<string, string | undefined>()
  const probed = new Map<string, boolean>()
  let candidates = 0
  let sinceYield = 0
  let candidatesTruncated = false
  for (let index = 0; index < lines.length; index += 1) {
    // N56: a timer abort must win at least between lines even if the current
    // line is short.
    if (signal?.aborted) return { aborted: true, truncated: candidatesTruncated }
    const line = lines[index]
    // Fast path: without `](` the scanner yields nothing, so most prose lines
    // never allocate a generator or a dedupe set.
    if (!line.includes("](")) continue
    // Dedupe is per line (`line:target` before): a repeated target on one line
    // is checked once, and the set dies with the line. Created on first use so
    // a link-free line allocates nothing.
    let seen: Set<string> | undefined
    for (const raw of scanLinkTargets(line, signal)) {
      const target = localLinkTarget(raw)
      if (target === undefined) {
        // A UNC or protocol-relative destination is never probed (a network path
        // would block on the SMB timeout); it is reported instead of dropped, so
        // an unchecked target never reads as a checked one. Ordinary URI schemes
        // (`https:`, `mailto:`) are out of scope and stay silent.
        if (isNetworkTarget(raw)) {
          sink.push({
            severity: "INFO",
            kind: "other",
            evidence: `${file.path}:${index + 1}`,
            detail: clip(`network path is outside the workspace root and was not checked: "${raw.trim()}"`),
            fix: "Point the link at a file inside the workspace or remove it.",
          })
        }
        continue
      }
      if (candidates >= MAX_LINK_CANDIDATES) {
        candidatesTruncated = true
        break
      }
      candidates += 1
      sinceYield += 1
      if (sinceYield >= LINK_CHECK_YIELD) {
        sinceYield = 0
        if (signal?.aborted) return { aborted: true, truncated: candidatesTruncated }
        // A macrotask boundary lets setTimeout-driven abort timers fire; microtasks
        // alone would starve them.
        await new Promise<void>((resolve) => setImmediate(resolve))
        if (signal?.aborted) return { aborted: true, truncated: candidatesTruncated }
      }
      if (seen?.has(target)) continue
      seen ??= new Set<string>()
      seen.add(target)
      const resolved = target.startsWith("/")
        ? path.join(root, target.slice(1))
        : path.resolve(path.dirname(absolute), target)
      // Only local, in-root paths reach the filesystem: a path outside the
      // workspace is not ours to check, and a network path would block on SMB.
      // Such a link is reported (INFO): silence would be indistinguishable from
      // "checked and valid".
      if (!isInside(root, resolved)) {
        sink.push({
          severity: "INFO",
          kind: "other",
          evidence: `${file.path}:${index + 1}`,
          detail: clip(`link target is outside the workspace root and was not checked: "${raw.trim()}"`),
          fix: "Point the link at a file inside the workspace or remove it.",
        })
        continue
      }
      const parent = path.dirname(resolved)
      let parentReal = parentRealPaths.get(parent)
      if (!parentRealPaths.has(parent)) {
        parentReal = await existingRealPath(parent)
        if (parentReal === undefined) {
          // A missing suffix cannot contain a junction: resolve the nearest
          // existing ancestor instead and probe only if it is still in-root.
          let ancestor = parent
          while (true) {
            const up = path.dirname(ancestor)
            if (up === ancestor) break
            ancestor = up
            if (!isInside(root, ancestor)) break
            const real = await existingRealPath(ancestor)
            if (real !== undefined) {
              parentReal = real
              break
            }
          }
        }
        if (parentRealPaths.size < LINK_CACHE_LIMIT) parentRealPaths.set(parent, parentReal)
      }
      // Unknown or out-of-root parent: do not probe the child (a junction could
      // otherwise pull `existsSync` outside the workspace). The skip is reported:
      // an unverified link must not read as a verified one.
      if (parentReal === undefined || !isInside(realRoot, parentReal)) {
        sink.push({
          severity: "INFO",
          kind: "other",
          evidence: `${file.path}:${index + 1}`,
          detail: clip(`link target is outside the workspace root and was not checked: "${raw.trim()}"`),
          fix: "Point the link at a file inside the workspace or remove it.",
        })
        continue
      }
      // The probe itself is cached per resolved path: 20k anchors to one file are
      // one probe; a broken target repeated on many lines is still reported per
      // candidate line below. The cache keeps at most LINK_CACHE_LIMIT entries,
      // so 50k distinct broken targets are not retained.
      let exists = probed.get(resolved)
      if (exists === undefined) {
        exists = existsSync(resolved)
        if (probed.size < LINK_CACHE_LIMIT) probed.set(resolved, exists)
      }
      if (exists) {
        // An existing symlink/junction inside the root can still resolve outside
        // it; such a target is not ours to check either. The real path is cached:
        // a list of 20k anchors to one file must not cost 20k `realpath` calls.
        let targetReal = targetRealPaths.get(resolved)
        if (!targetRealPaths.has(resolved)) {
          targetReal = await existingRealPath(resolved)
          if (targetRealPaths.size < LINK_CACHE_LIMIT) targetRealPaths.set(resolved, targetReal)
        }
        if (targetReal === undefined || !isInside(realRoot, targetReal)) {
          sink.push({
            severity: "INFO",
            kind: "other",
            evidence: `${file.path}:${index + 1}`,
            detail: clip(`link target could not be resolved inside the workspace and was not checked: "${raw.trim()}"`),
            fix: "Point the link at a file inside the workspace or remove it.",
          })
          continue
        }
        continue
      }
      sink.push({
        severity: "MAJOR",
        kind: "broken_link",
        evidence: `${file.path}:${index + 1}`,
        detail: clip(`missing path "${target}"`),
        fix: "Fix the link or remove it.",
      })
    }
    // The generator stops on its own abort check (every
    // LINK_SCAN_ABORT_INTERVAL characters); surface that as an abort here.
    if (signal?.aborted) return { aborted: true, truncated: candidatesTruncated }
    if (candidatesTruncated) break
  }
  return { aborted: false, truncated: candidatesTruncated }
}
