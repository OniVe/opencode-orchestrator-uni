/**
 * write-guard — path-root enforcement for the root orchestrator's edits.
 *
 * Flat `permissions` are a last-match-wins list, so they cannot express two
 * properties at once: `reports/` is an artifact subtree (even `reports/src/x`
 * must stay writable) while `src/`, `docs/` and the other source roots are
 * denied at their first segment (even under an artifact-looking name such as
 * `src/reports/x`). The rules also cannot tell a root artifact file
 * (`state.md`) from a source file of the same name (`app/state.md`).
 *
 * This module implements the intended contract as a permission hook:
 *
 * - resolve a relative resource against the session's location directory and
 *   strip that prefix; a resource that stays outside the location is denied —
 *   the guard is the workspace boundary, so `reports/`, `docs/planning/` and
 *   `audit-*` are writable only inside it. The location is read from the
 *   session on every event (`session.get`), so a moved session is evaluated
 *   against its new directory; the setup location is only a fallback (used when
 *   the lookup is missing, fails or exceeds its 250 ms bound, with one warning);
 * - normalize separators and collapse `.`/`..`, then walk the segments left to
 *   right and let the first root decide: `reports` → allow (the whole subtree
 *   is an artifact), `docs` + `planning` + a path whose last segment is `.md`
 *   (any depth) → allow, any source root (`src`, `lib`, `test`, `tests`,
 *   `agents`, `tools`, `schemas`, `eval`, `.github`) → deny. `docs` is not part
 *   of that set: its own branch above allows nested `docs/planning/` Markdown
 *   and denies every other `docs/` path;
 * - with no root in the path, an artifact file (`case-*`, `risks-*`,
 *   `handoff-*`, `decisions-*`, `state.md`) is allowed only in the location
 *   root, under `reports/`, under `docs/planning/`, or inside an `audit-*`
 *   directory;
 * - everything else is denied.
 *
 * The hook only tightens an `edit` evaluation for the `orchestrator` agent: it
 * runs after the flat rules, so a local `edit: allow *` on the agent (a config
 * or a Markdown override) cannot bypass the guard. A failure anywhere in the
 * guard is fail-open — a broken guard must never break the session — except a
 * realpath probe that exceeds its 250 ms bound: a write whose destination
 * cannot be proven is denied (one warning, never an unbounded await). The
 * timeout bounds the await only: a pending filesystem request is not cancelled
 * (cancelling it safely across the Bun/OpenCode runtime is an open decision);
 * the next edit re-probes and still fails closed.
 *
 * An existing artifact target that is a hardlink (`nlink > 1`) is denied even
 * when its realpath stays inside the artifact root: writing through it would
 * modify the other link (for example, a source file) via the shared inode.
 * Regular files (`nlink = 1`), directories and not-yet-existing files are
 * unaffected.
 */
import { realpath, stat } from "node:fs/promises"
import path from "node:path"
import type { Plugin } from "@opencode/plugin"
import {
  AMBIGUOUS_PARENT_SEGMENT,
  artifactRootSegments,
  decideArtifactSegments,
  type EditDecision,
  foldsCase,
  isAbsoluteArtifactPath,
  relativeSegments,
} from "./artifact-path"
import type { PluginMode } from "./plugin-mode"

export type { EditDecision } from "./artifact-path"
export { ARTIFACT_FILE, SOURCE_ROOTS } from "./artifact-path"

/** Message attached to a denied evaluation; also shown to the model. */
export const WRITE_GUARD_MESSAGE = "root orchestrator may edit only audit/session-state artifacts"

/** Upper bound on the per-event session lookup; a hung store must not hold the edit open. */
const SESSION_LOOKUP_TIMEOUT_MS = 250

/**
 * Upper bound on the realpath probe. A filesystem that never answers must not
 * hold the permission event open; the write is denied (the fail-closed choice:
 * a write whose destination cannot be proven is not an artifact write).
 */
export const REALPATH_TIMEOUT_MS = 250

/** Raised when the bounded realpath wait expires; the caller maps it to a deny. */
class RealpathTimeoutError extends Error {
  constructor(label: string, timeoutMs: number) {
    super(`realpath timed out after ${timeoutMs} ms (${label})`)
    this.name = "RealpathTimeoutError"
  }
}

/** Reject after `timeoutMs` instead of awaiting a probe that never settles. */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RealpathTimeoutError(label, timeoutMs)), timeoutMs)
        ;(timer as { unref?: () => void }).unref?.()
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Decide whether the root orchestrator may write `resource` in `locationDirectory`.
 *
 * A relative resource is resolved against the location directory; an absolute one
 * is used as is. The path is then reduced to its relative form: anything that stays
 * outside the location is denied (the location is the workspace boundary), and an
 * inside path is decided by its first segment. On Windows a `.. `-like segment is
 * denied outright: the host may treat it as a parent link or drop it, so the
 * lexical answer cannot be trusted. The decision itself is pure; the filesystem
 * check (junctions/symlinks) lives in `decideEditOnDisk`.
 */
export function decideEdit(
  resource: string,
  locationDirectory: string,
  platform: string = process.platform,
): EditDecision {
  const ambiguous =
    platform === "win32" &&
    resource
      .replaceAll("\\", "/")
      .split("/")
      .some((part) => AMBIGUOUS_PARENT_SEGMENT.test(part))
  if (ambiguous) return "deny"
  const relative = relativeSegments(resource, locationDirectory, platform)
  if (relative === undefined) return "deny"
  return decideArtifactSegments(relative, platform)
}

/** Windows filesystem errors are plain objects with a string `code`. */
function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { readonly code?: unknown }).code)
    : undefined
}

/** Compare two host paths the way the platform's filesystem does. */
function samePath(left: string, right: string, platform: string): boolean {
  const a = left.replaceAll("\\", "/")
  const b = right.replaceAll("\\", "/")
  return foldsCase(platform) ? a.toLowerCase() === b.toLowerCase() : a === b
}

/**
 * `path.relative` containment: a `..foo` child stays inside, an actual `..`
 * segment or an absolute result means outside.
 */
function isInsidePath(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  if (relative === "") return true
  if (path.isAbsolute(relative)) return false
  return relative.split(path.sep)[0] !== ".."
}

/**
 * Real path of `target`, resolving symlinks/junctions in the longest existing
 * prefix and appending the still-missing suffix. `ENOENT` during the climb is
 * expected (a new artifact file); any other error is a refusal in the caller.
 */
async function realpathNearest(
  target: string,
  resolveReal: (target: string) => Promise<string> = realpath,
): Promise<string> {
  let current = path.resolve(target)
  const missing: string[] = []
  for (;;) {
    try {
      const real = await resolveReal(current)
      return missing.length === 0 ? real : path.join(real, ...missing)
    } catch (error) {
      if (errorCode(error) !== "ENOENT") throw error
      const parent = path.dirname(current)
      if (parent === current) throw error
      missing.unshift(path.basename(current))
      current = parent
    }
  }
}

export interface EditOnDiskOptions {
  /** Reports a realpath failure that forces a deny; the guard passes a once-wrapper. */
  readonly warn?: (message: string) => void
  /**
   * Test seam for the filesystem probe. Production uses `node:fs/promises`;
   * a never-settling `realpath` witnesses the bounded wait. `timeoutMs`
   * overrides `REALPATH_TIMEOUT_MS` for tests only.
   */
  readonly io?: {
    readonly realpath?: (target: string) => Promise<string>
    readonly stat?: (target: string) => Promise<{ readonly nlink: number; isFile(): boolean }>
    readonly timeoutMs?: number
  }
}

/**
 * Filesystem-backed variant of `decideEdit` for the permission hook.
 *
 * The lexical decision runs first: a deny stays a deny, and a path outside the
 * host platform or a location that does not exist falls back to the lexical
 * answer (the write cannot land there anyway). For an allow, the artifact root
 * is resolved on disk and the target's real path must stay inside it — a
 * junction/symlink that leaves the root (`reports/link → src`, or `reports`
 * itself linked into `src`) is denied, and an OS-level mismatch between the
 * expected root and its real path (8.3 names, links) is denied. An existing
 * regular-file target with `nlink > 1` (a hardlink) is denied as well: its
 * realpath stays inside the root, but a write would modify whichever other
 * path shares the inode. A realpath/stat failure other than a missing target
 * denies and is reported at most once per guard by the caller's `warn`.
 */
export async function decideEditOnDisk(
  resource: string,
  locationDirectory: string,
  platform: string = process.platform,
  options: EditOnDiskOptions = {},
): Promise<EditDecision> {
  const lexical = decideEdit(resource, locationDirectory, platform)
  if (lexical === "deny") return "deny"
  // Another platform's filesystem cannot be probed from this host.
  if (platform !== process.platform) return "allow"
  const relative = relativeSegments(resource, locationDirectory, platform)
  if (relative === undefined) return "deny"
  const rootSegments = artifactRootSegments(relative, platform)
  if (rootSegments === undefined) return "deny"
  const raw = resource.replaceAll("\\", "/")
  const target = isAbsoluteArtifactPath(raw) ? path.resolve(resource) : path.resolve(locationDirectory, resource)
  const resolveReal = options.io?.realpath ?? realpath
  const resolveStat = options.io?.stat ?? stat
  const configuredTimeout = options.io?.timeoutMs
  const timeoutMs =
    typeof configuredTimeout === "number" && Number.isFinite(configuredTimeout) && configuredTimeout > 0
      ? configuredTimeout
      : REALPATH_TIMEOUT_MS

  // One budget for the whole realpath chain (location → artifact root →
  // target), not one per call: a hung filesystem denies within ~250 ms total.
  const deadline = Date.now() + timeoutMs
  const remaining = (): number => Math.max(1, deadline - Date.now())
  const probe = async (file: string): Promise<string> => withTimeout(resolveReal(file), remaining(), file)
  const denyOnTimeout = (error: unknown): "deny" | undefined => {
    if (!(error instanceof RealpathTimeoutError)) return undefined
    options.warn?.(`write guard: ${error.message}; denying the write`)
    return "deny"
  }
  /**
   * True when `file` exists as a regular file with more than one link. A new
   * artifact (ENOENT) or a directory is not a hardlink denial. Stat failures
   * other than ENOENT propagate to the outer fail-closed handler.
   */
  const isHardlinkedFile = async (file: string): Promise<boolean> => {
    let info: { readonly nlink: number; isFile(): boolean }
    try {
      info = await withTimeout(resolveStat(file), remaining(), file)
    } catch (error) {
      if (errorCode(error) === "ENOENT") return false
      throw error
    }
    return info.isFile() && info.nlink > 1
  }

  let locationReal: string
  try {
    locationReal = await probe(locationDirectory)
  } catch (error) {
    // A fake/not-yet-created location (unit fixtures, a deleted workspace): the
    // lexical answer stands; nothing can be written below a missing directory.
    if (errorCode(error) === "ENOENT") return "allow"
    const timeout = denyOnTimeout(error)
    if (timeout !== undefined) return timeout
    options.warn?.(`write guard: cannot resolve the location directory ${locationDirectory}: ${String(error)}`)
    return "deny"
  }
  try {
    let expectedRoot = path.resolve(locationReal, ...rootSegments)
    if (rootSegments.length > 0) {
      try {
        const rootReal = await probe(expectedRoot)
        if (!samePath(rootReal, expectedRoot, platform)) {
          // The artifact root itself resolves elsewhere (junction/8.3/symlink):
          // everything below it would be written outside the intended location.
          return "deny"
        }
        expectedRoot = rootReal
      } catch (error) {
        if (errorCode(error) !== "ENOENT") throw error
      }
    }
    // The target may not exist yet (a new artifact): resolve the nearest
    // existing prefix and append the missing suffix, all inside one bound.
    const targetReal = await withTimeout(realpathNearest(target, resolveReal), remaining(), target)
    if (rootSegments.length === 0) {
      // Root artifact file (`state.md`): it must be the file itself, not a
      // symlink that resolves to another file inside the location (the
      // containment check alone would accept `state.md -> src/app.ts`).
      const last = relative.at(-1)
      if (last === undefined) return "deny"
      if (!samePath(targetReal, path.join(locationReal, last), platform)) return "deny"
      if (await isHardlinkedFile(targetReal)) {
        options.warn?.(`write guard: root artifact ${target} is a hardlink; denying the write`)
        return "deny"
      }
      return "allow"
    }
    if (!isInsidePath(expectedRoot, targetReal)) return "deny"
    if (await isHardlinkedFile(targetReal)) {
      options.warn?.(`write guard: artifact target ${target} is a hardlink; denying the write`)
      return "deny"
    }
    return "allow"
  } catch (error) {
    const timeout = denyOnTimeout(error)
    if (timeout !== undefined) return timeout
    options.warn?.(`write guard: cannot resolve ${resource}: ${String(error)}`)
    return "deny"
  }
}

export interface WriteGuardOptions {
  /** Directory the session belongs to; relative resources resolve against it. */
  readonly locationDirectory: string
  /**
   * Effective plugin mode of a session; when present the guard acts only for
   * `full` and leaves every other mode's permission event untouched.
   */
  readonly modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>
  /** Reports a missing host API or a registration failure (the guard stays no-op). */
  readonly warn: (message: string) => void
  /**
   * Observer called for every `edit` evaluation of every agent **after** the
   * guard decided, with the final effect. The protocol guard uses it to count
   * source writes; it never changes the guard's own decision, and a throwing
   * observer is reported once and ignored.
   */
  readonly onEvaluate?: (event: WriteGuardEvaluation) => void | Promise<void>
}

/** One edit evaluation as seen by the observer (final effect included). */
export interface WriteGuardEvaluation {
  readonly sessionID?: string
  readonly agent?: string
  readonly action: string
  readonly resources: readonly string[]
  readonly effect: "allow" | "deny" | "ask"
}

export interface WriteGuard {
  /** `true` when the permission hook is registered. */
  readonly available: boolean
  /** Disposes the hook registration; safe to call when the guard is unavailable. */
  readonly cleanup: () => Promise<void>
}

/** The evaluate event fields the guard reads and writes (the host type is structural). */
interface EvaluateEvent {
  readonly sessionID?: string
  readonly agent?: string
  readonly action: string
  readonly resources: readonly string[]
  effect: "allow" | "deny" | "ask"
  message?: string
}

/** The session surface the guard reads the current location from (structural). */
interface SessionDirectoryApi {
  readonly get?: (input: { readonly sessionID: string }) => Promise<unknown>
}

/**
 * Register the path-root write guard on the host's permission hook.
 * Never throws: an unavailable or failing host API leaves the guard as a no-op.
 */
export async function createWriteGuard(ctx: Plugin.Context, options: WriteGuardOptions): Promise<WriteGuard> {
  const noop = async () => {}
  const permission = (ctx as { readonly permission?: Plugin.Context["permission"] }).permission
  if (permission === undefined || typeof permission.hook !== "function") {
    options.warn("write guard: ctx.permission.hook is unavailable; the path-root guard is not registered")
    return { available: false, cleanup: noop }
  }
  const session = (ctx as { readonly session?: SessionDirectoryApi }).session
  // A failing, missing or hanging `session.get` falls back to the setup location;
  // the warning is emitted once per guard so a persistent failure cannot flood
  // the log on every edit (the single flag is deliberate — no counter, no reset).
  let sessionWarned = false
  const warnSessionOnce = (message: string): void => {
    if (sessionWarned) return
    sessionWarned = true
    options.warn(message)
  }
  const locationFor = async (sessionID: string | undefined): Promise<string> => {
    if (typeof session?.get !== "function") {
      warnSessionOnce("write guard: ctx.session.get is unavailable, using the setup location")
      return options.locationDirectory
    }
    if (sessionID === undefined) return options.locationDirectory
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      // The lookup is bounded: a hung session store must not hold the permission
      // event open (fail-open covers a rejection, not a promise that never settles).
      const lookup = session.get({ sessionID })
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`timed out after ${SESSION_LOOKUP_TIMEOUT_MS} ms`))
        }, SESSION_LOOKUP_TIMEOUT_MS)
      })
      const info = (await Promise.race([lookup, timeout])) as
        | { readonly location?: { readonly directory?: unknown } }
        | undefined
      const directory = info?.location?.directory
      if (typeof directory === "string" && directory !== "") return directory
      warnSessionOnce("write guard: the session reports no location directory, using the setup location")
      return options.locationDirectory
    } catch (error) {
      // Fail-open: an unreadable session must not break (or disable) the guard.
      warnSessionOnce(
        `write guard: cannot read the session directory, using the setup location: ${
          error instanceof Error ? error.message : String(error)
        }`,
      )
      return options.locationDirectory
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }
  try {
    // A throwing observer must not influence the guard: it is reported once and
    // ignored, exactly like a host API failure.
    let observerWarned = false
    const notify = async (event: EvaluateEvent): Promise<void> => {
      const observer = options.onEvaluate
      if (observer === undefined) return
      try {
        await observer({
          ...(event.sessionID === undefined ? {} : { sessionID: event.sessionID }),
          ...(event.agent === undefined ? {} : { agent: event.agent }),
          action: event.action,
          resources: [...event.resources],
          effect: event.effect,
        })
      } catch (error) {
        if (observerWarned) return
        observerWarned = true
        options.warn(`write guard: the edit observer failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    // A persistent realpath failure is reported once per guard, not per edit.
    let fsWarned = false
    const warnFsOnce = (message: string): void => {
      if (fsWarned) return
      fsWarned = true
      options.warn(message)
    }
    const registration = await permission.hook("evaluate", async (event: EvaluateEvent) => {
      if (event.action !== "edit") return
      if (options.modeOf !== undefined) {
        if (typeof event.sessionID !== "string" || event.sessionID === "") return
        let mode: PluginMode
        try {
          mode = await options.modeOf(event.sessionID)
        } catch (error) {
          warnSessionOnce(
            `write guard: cannot resolve the session mode: ${error instanceof Error ? error.message : String(error)}`,
          )
          return
        }
        if (mode !== "full") return
      }
      try {
        if (event.agent === "orchestrator" && event.effect !== "deny") {
          // The session may have been moved since setup: the host resolves the
          // resource against the session's current directory, so the guard must too.
          const locationDirectory = await locationFor(event.sessionID)
          let denied = false
          for (const resource of event.resources) {
            // Sequential: resources are few, and each lookup is bounded by the host.
            const decision = await decideEditOnDisk(resource, locationDirectory, process.platform, {
              warn: warnFsOnce,
            })
            if (decision === "deny") {
              denied = true
              break
            }
          }
          if (denied) {
            event.effect = "deny"
            event.message = WRITE_GUARD_MESSAGE
          }
        }
        // Every edit of every agent, after the decision: the protocol guard counts
        // source writes made by fix-runner/build/general too.
        await notify(event)
      } catch (error) {
        // Fail-open: a broken guard must never break the session it protects.
        options.warn(`write guard: evaluation failed: ${error instanceof Error ? error.message : String(error)}`)
        // The observer still sees the final (unchanged) effect of this edit.
        await notify(event)
      }
    })
    let disposed = false
    return {
      available: true,
      cleanup: async () => {
        // Idempotent: a repeated cleanup must not dispose the registration twice.
        if (disposed) return
        disposed = true
        await registration.dispose()
      },
    }
  } catch (error) {
    options.warn(
      `write guard: cannot register the permission hook: ${error instanceof Error ? error.message : String(error)}`,
    )
    return { available: false, cleanup: noop }
  }
}
