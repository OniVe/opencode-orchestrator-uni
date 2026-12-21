/**
 * protocol-guard/artifacts — the shallow artifact gate scan (root, docs/planning,
 * reports/, audit-*) and the directory signature that invalidates its cache.
 */
import type { Dirent } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import path from "node:path"
import { MAX_ARTIFACT_CACHE_ENTRIES } from "./options"
import type { RootState } from "./state"

const HANDOFF_FILE = /^handoff-.*\.md$/i
const STATE_FILE = /^state\.md$/i
const MARKDOWN_FILE = /\.md$/i

/** Upper bound on `audit-*` directories scanned per artifact gate (the rest is truncation). */
const AUDIT_DIR_LIMIT = 20

/** `audit-*` subtree: the write guard treats it as an artifact location (see `write-guard.ts`). */
const AUDIT_DIR = /^audit-/i

export function artifactSignature(state: RootState): string {
  return [state.handoff, state.state, state.reports, state.warnedArtifacts].join("|")
}

export interface ArtifactScan {
  readonly handoff: boolean
  readonly state: boolean
  readonly reports: number
  readonly truncated: boolean
}

/** List file names (sorted) in one directory; an absent/unreadable directory is empty. */
async function listFiles(
  directory: string,
  cap: number,
): Promise<{ readonly names: string[]; readonly truncated: boolean }> {
  let entries: Dirent[]
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    // ENOENT (or any other read error) means "no artifacts here": the gate must
    // not fabricate a warning from an unreadable directory.
    return { names: [], truncated: false }
  }
  // Only regular files: a symlink/junction is a `Dirent` of another kind and is
  // skipped here; file names are never returned to a caller.
  const names = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort()
  return { names: names.slice(0, cap), truncated: names.length > cap }
}

/** Directory mtimes that change when a root/planning/report/audit artifact is added or removed. */
export async function artifactScanSignature(directory: string): Promise<string> {
  const targets = [directory, path.join(directory, "docs", "planning"), path.join(directory, "reports")]
  const parts = await Promise.all(
    targets.map(async (target) => {
      try {
        const info = await stat(target)
        return `${info.mtimeMs}:${info.size}`
      } catch {
        return "-"
      }
    }),
  )
  // A file added inside an existing `audit-*` directory changes that directory's
  // mtime, not the root's: include the first bounded set of audit dirs too.
  let entries: Dirent[] = []
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    // absent directory: the scan itself will report "no artifacts"
  }
  const audits = entries
    .filter((entry) => entry.isDirectory() && AUDIT_DIR.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .slice(0, AUDIT_DIR_LIMIT)
  for (const name of audits) {
    try {
      const info = await stat(path.join(directory, name))
      parts.push(`${name}:${info.mtimeMs}:${info.size}`)
    } catch {
      parts.push(`${name}:-`)
    }
  }
  return parts.join("|")
}

function matchesRootArtifact(names: readonly string[], pattern: RegExp): boolean {
  return names.some((name) => pattern.test(name))
}

/**
 * Shallow `audit-*` scan: the write guard counts an `audit-*` directory as an
 * artifact location, so a handoff/state there closes the slice too. Only regular
 * files of the first `AUDIT_DIR_LIMIT` such directories are listed; more
 * directories or more files than `cap` mark the scan truncated.
 */
async function listAuditFiles(
  directory: string,
  cap: number,
): Promise<{ readonly names: string[]; readonly truncated: boolean }> {
  let entries: Dirent[]
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return { names: [], truncated: false }
  }
  const directories = entries
    .filter((entry) => entry.isDirectory() && AUDIT_DIR.test(entry.name))
    .map((entry) => entry.name)
    .sort()
  const names: string[] = []
  let truncated = directories.length > AUDIT_DIR_LIMIT
  for (const name of directories.slice(0, AUDIT_DIR_LIMIT)) {
    const listing = await listFiles(path.join(directory, name), cap)
    names.push(...listing.names)
    truncated ||= listing.truncated
  }
  return { names, truncated }
}

/** Shallow artifact gate: root, `docs/planning`, top-level `reports/` and `audit-*` directories. */
export async function scanArtifacts(directory: string, cap: number): Promise<ArtifactScan> {
  const root = await listFiles(directory, cap)
  const planning = await listFiles(path.join(directory, "docs", "planning"), cap)
  const reports = await listFiles(path.join(directory, "reports"), cap)
  const rootHandoff = matchesRootArtifact(root.names, HANDOFF_FILE) || matchesRootArtifact(planning.names, HANDOFF_FILE)
  const rootState = matchesRootArtifact(root.names, STATE_FILE) || matchesRootArtifact(planning.names, STATE_FILE)
  // The audit-* subtree can only add the same two booleans and never the report
  // count: skip its readdir calls when both are already found. The common case
  // (handoff + state at the root) then costs three listings instead of 3 + N.
  const audit =
    rootHandoff && rootState ? { names: [] as string[], truncated: false } : await listAuditFiles(directory, cap)
  return {
    handoff: rootHandoff || matchesRootArtifact(audit.names, HANDOFF_FILE),
    state: rootState || matchesRootArtifact(audit.names, STATE_FILE),
    reports: reports.names.filter((name) => MARKDOWN_FILE.test(name)).length,
    truncated: root.truncated || planning.truncated || reports.truncated || audit.truncated,
  }
}

/**
 * Short-TTL artifact scan cache: one root terminal → its next context reuse.
 * A cached "no artifacts" answer is revalidated by the directory signature
 * (out-of-band shell writes change the directory mtimes), so it cannot outlive
 * an artifact that appeared before delivery. Entries are bounded by
 * `MAX_ARTIFACT_CACHE_ENTRIES` (the oldest evicted first).
 */
export class ArtifactScanCache {
  private readonly cache = new Map<
    string,
    { readonly scan: ArtifactScan; readonly at: number; readonly cap: number; readonly signature: string }
  >()
  /** Full scans run since setup. */
  scans = 0
  /** Scans answered from the cache. */
  hits = 0
  /** Entries evicted by the `MAX_ARTIFACT_CACHE_ENTRIES` bound. */
  evicted = 0

  constructor(
    private readonly ttlMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  size(): number {
    return this.cache.size
  }

  invalidate(directory: string | undefined): void {
    if (directory === undefined || directory === "") return
    this.cache.delete(directory)
  }

  clear(): void {
    this.cache.clear()
  }

  async scan(directory: string, cap: number): Promise<ArtifactScan> {
    if (this.ttlMs > 0) {
      const cached = this.cache.get(directory)
      if (cached !== undefined && cached.cap === cap && this.now() - cached.at <= this.ttlMs) {
        if ((await artifactScanSignature(directory)) === cached.signature) {
          this.hits += 1
          return cached.scan
        }
      }
      this.cache.delete(directory)
    }
    const scan = await scanArtifacts(directory, cap)
    this.scans += 1
    if (this.ttlMs > 0) {
      this.cache.set(directory, { scan, at: this.now(), cap, signature: await artifactScanSignature(directory) })
      while (this.cache.size > MAX_ARTIFACT_CACHE_ENTRIES) {
        const oldest = this.cache.keys().next().value
        if (oldest === undefined) break
        this.cache.delete(oldest)
        this.evicted += 1
      }
    }
    return scan
  }
}
