/**
 * protocol-guard — loop metric, write attribution and the artifact gate.
 *
 * The kit's process contract says a slice with source edits runs the audit pair
 * (`empiric` + `invariant`) and then `fix-runner`, and ends with a handoff/state
 * artifact and a report. Flat permissions and the write guard can enforce *who*
 * may write *where*; they cannot see whether the cycle actually happened. This
 * module observes the same permission hook (through the write guard's
 * `onEvaluate` seam) and the event stream, and keeps one in-memory snapshot per
 * root session:
 *
 *   loop:    none | audit | audit+fix
 *   writes:  source writes by the root and every descendant (by parent chain)
 *   audits:  empiric/invariant children; pair = both; fix = fix-runner created
 *            at or after the first auditor
 *
 * A source write is an `edit` evaluation whose final effect is not `deny` and
 * whose resource the write guard classifies as source (`decideEdit` → `deny`).
 * Artifact edits, denied edits and shell writes are not counted. The directory
 * is the session's known location, falling back to the setup directory.
 *
 * When a root session goes idle (or reports a terminal execution event), the
 * snapshot is recomputed. If the root has source writes without `audit+fix`
 * (with `requirePair`), or — for a root terminal with writes/audit activity —
 * the artifact gate finds no `handoff-*.md`/`state.md` in the root or
 * `docs/planning/` and no top-level `reports/*.md`, a warning is queued. It is
 * injected **once per root on the next `context` hook**, as one system part; a
 * condition that disappears before delivery is dropped. File names, paths and
 * prompt text never enter the journal, metadata or the warning.
 *
 * Everything is fail-open: a missing event stream or hook API disables the guard
 * for the instance with one warning, a metadata failure is reported once and
 * ignored, and the in-memory snapshot plus the journal survive it.
 *
 * Known limits (documented in `docs/<locale>/reference.md`): sessions created
 * before this instance started are invisible; shell writes are invisible; the
 * host's `session.update` metadata merge and multiple `context` hooks are
 * `not_verified` on a live host.
 */

import type { Dirent } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import path from "node:path"
import type { Plugin } from "@opencode/plugin"
import type { EventJournal, JournalEvent } from "./event-journal"
import { asyncIteratorOf, closeIteratorQuietly, safeJson } from "./session-budget"
import { asRecord, errorMessage } from "./util"
import { decideEdit } from "./write-guard"

/** Locales the guard can render its warning in. */
export type ProtocolLocale = "ru" | "en"

/** Loop classes of one root session. */
export type LoopKind = "none" | "audit" | "audit+fix"

/** `options.protocolGuard`; every field has a documented default. */
export interface ProtocolGuardConfig {
  readonly enabled: boolean
  readonly requirePair: boolean
  readonly artifactWarnings: boolean
  readonly maxArtifactEntries: number
}

export const DEFAULT_PROTOCOL_GUARD: ProtocolGuardConfig = {
  enabled: true,
  requirePair: true,
  artifactWarnings: true,
  maxArtifactEntries: 500,
}

/** Hard ceiling for `options.protocolGuard.maxArtifactEntries`. */
export const MAX_ARTIFACT_ENTRIES = 10_000

/**
 * In-memory bounds of the guard's maps. A long-lived server sees every session
 * it ever met; without a cap the maps (`sessions`, `writes`, `roots`, the
 * artifact cache) would grow with the server's lifetime. The counters below are
 * generous compared with a real audit run and are reported by `diagnostics()`.
 */
export const MAX_TRACKED_SESSIONS = 20_000
export const MAX_WRITE_SESSIONS = 20_000
export const MAX_ROOT_STATES = 2_000
export const MAX_ARTIFACT_CACHE_ENTRIES = 128

/** Metadata key the snapshot is stored under. */
export const PROTOCOL_METADATA_KEY = "orchestrator.uni"

/** One root's latest snapshot, as exposed to `session_stats` and metadata. */
export interface ProtocolSnapshot {
  readonly loop: LoopKind
  readonly writes: number
  readonly audits: number
  readonly pair: boolean
  readonly fix: boolean
  readonly handoff: boolean
  readonly state: boolean
  readonly reports: number
  /** `true` when a directory scan hit `maxArtifactEntries` (the gate then stays silent). */
  readonly truncated: boolean
  readonly warnedLoop: boolean
  readonly warnedArtifacts: boolean
  readonly at: number
  /** Where the snapshot came from: live memory, or the persisted protocol journal (after a reload). */
  readonly source?: "memory" | "log"
}

/** Read-only view handed to the tools; keeps the hook state private. */
export interface ProtocolGuardReport {
  readonly available: boolean
  readonly config: ProtocolGuardConfig
  /** Latest snapshot of the root session above `sessionID`; `undefined` before the first root idle. */
  readonly snapshot: (sessionID: string) => Promise<ProtocolSnapshot | undefined>
}

export interface ProtocolGuard extends ProtocolGuardReport {
  readonly cleanup: () => Promise<void>
  /**
   * Observe one `edit` evaluation (already decided by the write guard). Source
   * writes of every agent are counted; denied/artifact writes are not.
   */
  readonly recordWrite: (event: {
    readonly sessionID?: string
    readonly agent?: string
    readonly action: string
    readonly resources: readonly string[]
    readonly effect: "allow" | "deny" | "ask"
  }) => void
  /** Internal counters of the incremental scan (tests and diagnostics; no paths). */
  readonly diagnostics: () => ProtocolGuardDiagnostics
}

/** Counters that show the guard avoids full scans (`loopVisits` is child records per classification). */
export interface ProtocolGuardDiagnostics {
  readonly sessions: number
  /** Child links kept by the incremental parent→children index. */
  readonly childLinks: number
  /** Child records examined by `updateLoop` since setup. */
  readonly loopVisits: number
  /** Full artifact directory scans run since setup. */
  readonly artifactScans: number
  /** Artifact scans answered from the short-TTL cache. */
  readonly artifactCacheHits: number
  /** Directories currently cached. */
  readonly artifactCacheSize: number
  /** Sessions evicted by the `MAX_TRACKED_SESSIONS` bound. */
  readonly sessionsEvicted: number
  /** Root snapshots evicted by the `MAX_ROOT_STATES` bound. */
  readonly rootsEvicted: number
  /** Artifact-cache entries evicted by the `MAX_ARTIFACT_CACHE_ENTRIES` bound. */
  readonly artifactCacheEvicted: number
  /** Sessions currently in the write map (bounded by `MAX_WRITE_SESSIONS`). */
  readonly writesEntries: number
  /** Root snapshots currently in memory (bounded by `MAX_ROOT_STATES`). */
  readonly roots: number
  /** Write-map entries examined to answer a root total since setup (`0` = incremental). */
  readonly writesRootScanEntries: number
  /** Per-root write totals maintained incrementally; keyed by root session id. */
  readonly rootWriteEntries: number
}

export interface ProtocolGuardRuntime {
  /** Persisted protocol journal; absent in isolation and in older tests. */
  readonly journal?: EventJournal
  /**
   * Test seam: TTL of the artifact scan cache. Production keeps
   * `DEFAULT_ARTIFACT_CACHE_TTL_MS` (1 s); `0` disables caching.
   */
  readonly artifactCacheTtlMs?: number
  /** Test seam for the cache clock; production uses `Date.now`. */
  readonly now?: () => number
}

type Warn = (message: string) => void

interface SessionRecord {
  parentID?: string
  agent?: string
  created: number
  /** Session location, learned from `session.created` or a later `session.get`. */
  directory?: string
}

interface RootState {
  loop: LoopKind
  writes: number
  audits: number
  pair: boolean
  fix: boolean
  handoff: boolean
  state: boolean
  reports: number
  truncated: boolean
  warnedLoop: boolean
  warnedArtifacts: boolean
  pendingLoop: boolean
  pendingArtifacts: boolean
  at: number
  metadataSignature: string
}

interface SessionEventLike {
  readonly id?: string
  readonly type?: string
  readonly created?: number
  readonly durable?: { readonly aggregateID?: string; readonly seq?: number }
  readonly data?: {
    readonly sessionID?: string
    readonly parentID?: string
    readonly agent?: string
    readonly location?: { readonly directory?: string }
  }
}

const TERMINAL_EVENTS: ReadonlySet<string> = new Set([
  "session.idle",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
])

const AUDIT_AGENTS: ReadonlySet<string> = new Set(["empiric", "invariant"])

const FIX_AGENT = "fix-runner"

const HANDOFF_FILE = /^handoff-.*\.md$/i
const STATE_FILE = /^state\.md$/i
const MARKDOWN_FILE = /\.md$/i

/** Dedup windows: terminal events (durable position) and the per-root snapshots. */
const SEEN_TERMINAL_EVENTS = 500

/** Upper bound on `audit-*` directories scanned per artifact gate (the rest is truncation). */
const AUDIT_DIR_LIMIT = 20

/** `audit-*` subtree: the write guard treats it as an artifact location (see `write-guard.ts`). */
const AUDIT_DIR = /^audit-/i

/** Upper bound on waiting for the subscription task to finish on cleanup. */
const STREAM_DRAIN_TIMEOUT_MS = 1000

/** Short TTL of the artifact scan cache (one root terminal → its next context reuse). */
export const DEFAULT_ARTIFACT_CACHE_TTL_MS = 1000

/**
 * Normalize an agent id: the kit's legacy `audit-` prefix and the historical
 * `-d` suffix are stripped before comparison (the old auditor ids map back to
 * `empiric`/`invariant`).
 */
export function normalizeAgent(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined
  return value.replace(/^audit-/, "").replace(/-d$/, "")
}

function booleanOption(value: unknown, fallback: boolean, where: string, warn: Warn): boolean {
  if (value === undefined) return fallback
  if (typeof value !== "boolean") {
    warn(`${where}: expected a boolean, got ${safeJson(value)}, using ${fallback}`)
    return fallback
  }
  return value
}

function entriesOption(value: unknown, warn: Warn): number {
  if (value === undefined) return DEFAULT_PROTOCOL_GUARD.maxArtifactEntries
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    warn(
      `options.protocolGuard.maxArtifactEntries: expected a number >= 1, using ${DEFAULT_PROTOCOL_GUARD.maxArtifactEntries}`,
    )
    return DEFAULT_PROTOCOL_GUARD.maxArtifactEntries
  }
  return Math.min(MAX_ARTIFACT_ENTRIES, Math.floor(value))
}

/**
 * Parse `options.protocolGuard` by the same rule as `readSessionJournalOptions`:
 * a bad field is reported and replaced by its default, setup never fails.
 */
export function readProtocolGuardOptions(options: unknown, warn: Warn): ProtocolGuardConfig {
  const root = asRecord(options)
  const raw = root?.protocolGuard
  const guard = asRecord(raw)
  if (raw !== undefined && guard === undefined) {
    warn("options.protocolGuard: expected an object, ignored")
  }
  return {
    enabled: booleanOption(guard?.enabled, DEFAULT_PROTOCOL_GUARD.enabled, "options.protocolGuard.enabled", warn),
    requirePair: booleanOption(
      guard?.requirePair,
      DEFAULT_PROTOCOL_GUARD.requirePair,
      "options.protocolGuard.requirePair",
      warn,
    ),
    artifactWarnings: booleanOption(
      guard?.artifactWarnings,
      DEFAULT_PROTOCOL_GUARD.artifactWarnings,
      "options.protocolGuard.artifactWarnings",
      warn,
    ),
    maxArtifactEntries: entriesOption(guard?.maxArtifactEntries, warn),
  }
}

/** `ctx.event.subscribe` is optional at runtime even though the type declares it. */
function eventSubscriber(
  ctx: Plugin.Context,
): ((options: { signal: AbortSignal }) => AsyncIterable<unknown>) | undefined {
  const event = (ctx as { event?: unknown }).event
  if (typeof event !== "object" || event === null) return undefined
  const subscribe = (event as Record<string, unknown>).subscribe
  return typeof subscribe === "function"
    ? (subscribe.bind(event) as (options: { signal: AbortSignal }) => AsyncIterable<unknown>)
    : undefined
}

function emptyState(): RootState {
  return {
    loop: "none",
    writes: 0,
    audits: 0,
    pair: false,
    fix: false,
    handoff: false,
    state: false,
    reports: 0,
    truncated: false,
    warnedLoop: false,
    warnedArtifacts: false,
    pendingLoop: false,
    pendingArtifacts: false,
    at: 0,
    metadataSignature: "",
  }
}

function loopSignature(state: RootState): string {
  return [state.loop, state.writes, state.audits, state.pair, state.fix, state.warnedLoop].join("|")
}

function artifactSignature(state: RootState): string {
  return [state.handoff, state.state, state.reports, state.warnedArtifacts].join("|")
}

function metadataSignature(state: RootState): string {
  return [
    state.loop,
    state.writes,
    state.audits,
    state.pair,
    state.fix,
    state.handoff,
    state.state,
    state.reports,
    state.warnedLoop,
    state.warnedArtifacts,
  ].join("|")
}

function snapshotOf(state: RootState): ProtocolSnapshot {
  return {
    loop: state.loop,
    writes: state.writes,
    audits: state.audits,
    pair: state.pair,
    fix: state.fix,
    handoff: state.handoff,
    state: state.state,
    reports: state.reports,
    truncated: state.truncated,
    warnedLoop: state.warnedLoop,
    warnedArtifacts: state.warnedArtifacts,
    at: state.at,
  }
}

/** One short warning per condition; no paths, file names or user text. */
export function loopWarningText(locale: ProtocolLocale, writes: number): string {
  return locale === "ru"
    ? `Протокол: ${writes} правк(и) вне аудит/артефактных путей без полного цикла (empiric+invariant, затем fix-runner). Проведите обоих аудиторов и закройте находки через fix-runner.`
    : `Protocol: ${writes} edit(s) ran outside audit/artifact paths without the full loop (empiric+invariant, then fix-runner). Run both auditors and close findings with fix-runner.`
}

export function artifactWarningText(locale: ProtocolLocale): string {
  return locale === "ru"
    ? "Протокол: для среза нет артефакта handoff/state и нет отчёта. Закройте срез handoff-артефактом и отчётом."
    : "Protocol: no handoff/state artifact and no report found for this slice. Close it with a handoff and a report."
}

interface ArtifactScan {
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
async function artifactScanSignature(directory: string): Promise<string> {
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
async function scanArtifacts(directory: string, cap: number): Promise<ArtifactScan> {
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

/** Bound a session lookup so a hung store cannot stall the event loop. */
async function bounded<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Register the protocol guard. Never throws: a host without the event stream or
 * the session hook API yields a warned no-op, and every later failure is
 * fail-open.
 */
export async function createProtocolGuard(
  ctx: Plugin.Context,
  config: ProtocolGuardConfig = DEFAULT_PROTOCOL_GUARD,
  locale: ProtocolLocale = "en",
  warn: Warn = () => {},
  runtime: ProtocolGuardRuntime = {},
): Promise<ProtocolGuard> {
  const noop = async () => {}
  const noSnapshot = async () => undefined
  const noDiagnostics = () => ({
    sessions: 0,
    childLinks: 0,
    loopVisits: 0,
    artifactScans: 0,
    artifactCacheHits: 0,
    artifactCacheSize: 0,
    sessionsEvicted: 0,
    rootsEvicted: 0,
    artifactCacheEvicted: 0,
    writesEntries: 0,
    roots: 0,
    writesRootScanEntries: 0,
    rootWriteEntries: 0,
  })
  if (!config.enabled) {
    return {
      available: false,
      config,
      snapshot: noSnapshot,
      recordWrite: () => {},
      cleanup: noop,
      diagnostics: noDiagnostics,
    }
  }
  const subscribe = eventSubscriber(ctx)
  const session = (ctx as { session?: { hook?: unknown; get?: unknown; update?: unknown } }).session
  const sessionHook = session?.hook
  if (subscribe === undefined || typeof sessionHook !== "function") {
    warn("protocol guard disabled: this OpenCode build exposes no event stream or no session context hook API")
    return {
      available: false,
      config,
      snapshot: noSnapshot,
      recordWrite: () => {},
      cleanup: noop,
      diagnostics: noDiagnostics,
    }
  }

  const location = (ctx as { location?: { directory?: unknown } }).location?.directory
  // An empty setup location must not turn artifact paths into source writes:
  // `process.cwd()` is the documented fallback for a write attribution.
  const fallbackDirectory = typeof location === "string" && location !== "" ? location : process.cwd()
  const journal = runtime.journal
  /** `sessionID → creation facts`; filled from `session.created`. */
  const sessions = new Map<string, SessionRecord>()
  /** `sessionID → allowed source writes`; summed by parent chain at root idle. */
  const writes = new Map<string, number>()
  /** `rootID → writes of the root and every descendant`; updated incrementally. */
  const rootWrites = new Map<string, number>()
  const roots = new Map<string, RootState>()
  /** Incremental `parentID → child sessionIDs` index (avoids a full sessions scan per terminal). */
  const childIndex = new Map<string, Set<string>>()
  const artifactCache = new Map<
    string,
    { readonly scan: ArtifactScan; readonly at: number; readonly cap: number; readonly signature: string }
  >()
  let loopVisits = 0
  let artifactScans = 0
  let artifactCacheHits = 0
  let sessionsEvicted = 0
  let rootsEvicted = 0
  let artifactCacheEvicted = 0
  /** Write-map entries examined to answer a root total; the incremental path never scans. */
  const writesRootScanEntries = 0
  const cacheTtlMs =
    typeof runtime.artifactCacheTtlMs === "number" && Number.isFinite(runtime.artifactCacheTtlMs)
      ? Math.max(0, runtime.artifactCacheTtlMs)
      : DEFAULT_ARTIFACT_CACHE_TTL_MS
  const now = runtime.now ?? Date.now
  const seenTerminal = new Set<string>()
  const seenTerminalOrder: string[] = []
  /** `sessionID → tombstone`; late events for a deleted id are ignored until `session.created`. */
  const deletedSessions = new Set<string>()
  const deletedOrder: string[] = []
  let metadataFailed = false
  let metadataWarned = false
  const metadataChains = new Map<string, Promise<void>>()
  const abort = new AbortController()
  let disposed = false
  let registration: { dispose: () => Promise<void> | void } | undefined

  const stateFor = (rootID: string): RootState => {
    let state = roots.get(rootID)
    if (state === undefined) {
      state = emptyState()
      roots.set(rootID, state)
      // Bound the roots map: evict the oldest snapshot that has nothing queued
      // for delivery. A condition that disappears is dropped anyway; an evicted
      // idle root is simply classified again on its next terminal.
      while (roots.size > MAX_ROOT_STATES) {
        let victim: string | undefined
        for (const [id, candidate] of roots) {
          if (id === rootID) continue
          if (!candidate.pendingLoop && !candidate.pendingArtifacts) {
            victim = id
            break
          }
        }
        if (victim === undefined) break
        roots.delete(victim)
        rootsEvicted += 1
      }
    }
    return state
  }

  /** Every known parent link above `sessionID`; the topmost id is the root. */
  const rootOf = (sessionID: string): string => {
    let current = sessionID
    const seen = new Set<string>()
    while (!seen.has(current)) {
      seen.add(current)
      const parentID = sessions.get(current)?.parentID
      if (parentID === undefined || parentID === "") return current
      // A parent that is not a known session (deleted, or not seen yet) ends the
      // chain at the current session: the orphan is its own root.
      if (!sessions.has(parentID)) return current
      current = parentID
    }
    return current
  }

  /** Add `delta` to one root's incremental write total, dropping zeros. */
  const addRootWrites = (rootID: string, delta: number): void => {
    if (rootID === "" || delta === 0) return
    const next = (rootWrites.get(rootID) ?? 0) + delta
    if (next <= 0) rootWrites.delete(rootID)
    else rootWrites.set(rootID, next)
  }

  /** Writes of `sessionID` and every known descendant (cycle-safe). */
  const subtreeWrites = (sessionID: string): number => {
    let total = 0
    const stack = [sessionID]
    const seen = new Set<string>()
    while (stack.length > 0) {
      const current = stack.pop() as string
      if (seen.has(current)) continue
      seen.add(current)
      total += writes.get(current) ?? 0
      const children = childIndex.get(current)
      if (children !== undefined) for (const child of children) stack.push(child)
    }
    return total
  }

  /**
   * Recompute every root total from the write map. Used only when a session is
   * forgotten (a deletion rewires the parent chains below it), never on a root
   * request — that is the O(N) path this counter removes from the hot path.
   */
  const reindexRootWrites = (): void => {
    rootWrites.clear()
    for (const [sessionID, count] of writes) addRootWrites(rootOf(sessionID), count)
  }

  /**
   * Drop the oldest write entry (and its root contribution) when the map is
   * full. A session that contributes to another root's total (a child of a
   * known root) is kept when possible: evicting a child would silently shrink a
   * live root's counter. Standalone writers (their own root, no children) are
   * evicted first; the hard cap wins when every entry is linked.
   */
  const boundWrites = (): void => {
    while (writes.size > MAX_WRITE_SESSIONS) {
      let victim: string | undefined
      for (const sessionID of writes.keys()) {
        if (rootOf(sessionID) !== sessionID) continue
        if ((childIndex.get(sessionID)?.size ?? 0) > 0) continue
        victim = sessionID
        break
      }
      if (victim === undefined) victim = writes.keys().next().value
      if (victim === undefined) return
      const count = writes.get(victim) ?? 0
      const rootID = rootOf(victim)
      writes.delete(victim)
      addRootWrites(rootID, -count)
    }
  }

  /** Drop the oldest childless session record when the sessions map is full. */
  const boundSessions = (): void => {
    while (sessions.size > MAX_TRACKED_SESSIONS) {
      let victimID: string | undefined
      for (const id of sessions.keys()) {
        if ((childIndex.get(id)?.size ?? 0) > 0) continue
        if (roots.has(id)) continue
        victimID = id
        break
      }
      if (victimID === undefined) return
      const victim = sessions.get(victimID)
      const rootID = rootOf(victimID)
      const record = victim
      if (record !== undefined) unlinkChild(victimID, record.parentID)
      sessions.delete(victimID)
      const count = writes.get(victimID) ?? 0
      if (count > 0) {
        writes.delete(victimID)
        addRootWrites(rootID, -count)
      }
      sessionsEvicted += 1
    }
  }

  /** Keep the parent→children index in step with one session record. */
  const linkChild = (sessionID: string, parentID: string): void => {
    let children = childIndex.get(parentID)
    if (children === undefined) {
      children = new Set<string>()
      childIndex.set(parentID, children)
    }
    children.add(sessionID)
  }

  const unlinkChild = (sessionID: string, parentID: string | undefined): void => {
    if (parentID === undefined || parentID === "") return
    const children = childIndex.get(parentID)
    if (children === undefined) return
    children.delete(sessionID)
    if (children.size === 0) childIndex.delete(parentID)
  }

  /**
   * Apply a parent link change (creation, later `session.get`, move), moving the
   * session's write subtree between the old and the new root total. `previousRoot`
   * is the root that held this subtree before the caller changed the record; it
   * cannot be derived from the previous parent after a deletion, so the caller
   * passes it.
   */
  const applyParent = (
    sessionID: string,
    previous: string | undefined,
    next: string | undefined,
    previousRoot?: string,
  ): void => {
    if (previous === next) return
    const oldRoot = previousRoot ?? (previous === undefined || previous === "" ? sessionID : rootOf(previous))
    unlinkChild(sessionID, previous)
    if (next !== undefined && next !== "") linkChild(sessionID, next)
    const newRoot = next === undefined || next === "" ? sessionID : rootOf(sessionID)
    if (oldRoot === newRoot) return
    const total = subtreeWrites(sessionID)
    if (total === 0) return
    addRootWrites(oldRoot, -total)
    addRootWrites(newRoot, total)
  }

  /**
   * Move the write subtrees of every direct child of `parentID` under its root.
   * Called when the parent record itself appears (a child can be linked before
   * its parent is known); without this, writes of such a child would stay
   * attributed to the child as its own root.
   */
  const reattachChildren = (parentID: string): void => {
    const children = childIndex.get(parentID)
    if (children === undefined) return
    const parentRoot = rootOf(parentID)
    for (const childID of children) {
      const childRoot = rootOf(childID)
      if (childRoot === parentRoot) continue
      const total = subtreeWrites(childID)
      if (total === 0) continue
      addRootWrites(childRoot, -total)
      addRootWrites(parentRoot, total)
    }
  }

  /** Forget a directory's cached artifact scan (any edit may add or remove an artifact). */
  const invalidateArtifacts = (directory: string | undefined): void => {
    if (directory === undefined || directory === "") return
    artifactCache.delete(directory)
  }

  const directoryOf = (sessionID: string): string => sessions.get(sessionID)?.directory ?? fallbackDirectory

  /**
   * Read one session's creation facts from the host, bounded and fail-open. A
   * terminal event may arrive without a `session.created` (a session created
   * before this instance started), and a root may carry no agent in the event:
   * both are resolved here before any classification.
   */
  const fetchSession = async (sessionID: string): Promise<SessionRecord | undefined> => {
    const get = session?.get
    if (typeof get !== "function") return sessions.get(sessionID)
    try {
      const info = (await bounded(get.call(session, { sessionID }), 500)) as
        | {
            readonly parentID?: unknown
            readonly agent?: unknown
            readonly location?: { readonly directory?: unknown }
          }
        | null
        | undefined
      if (info === null || info === undefined) return sessions.get(sessionID)
      const record = sessions.get(sessionID) ?? { created: Date.now() }
      // Root that holds this session's writes before the parent link is applied.
      const previousRoot = rootOf(sessionID)
      sessions.set(sessionID, record)
      if (typeof info.parentID === "string" && info.parentID !== "") {
        const previous = record.parentID
        record.parentID = info.parentID
        applyParent(sessionID, previous, record.parentID, previousRoot)
      }
      const agent = normalizeAgent(info.agent)
      if (agent !== undefined) record.agent = agent
      const directory = info.location?.directory
      if (typeof directory === "string" && directory !== "") {
        if (record.directory !== undefined && record.directory !== directory) invalidateArtifacts(record.directory)
        record.directory = directory
      }
      reattachChildren(sessionID)
      boundSessions()
      return record
    } catch {
      // Fail-open: a timed-out or failing lookup leaves the known record as is.
      return sessions.get(sessionID)
    }
  }

  /** Known record, or one fetched from the host when `force` is set. */
  const sessionRecord = async (sessionID: string, force = false): Promise<SessionRecord | undefined> => {
    const known = sessions.get(sessionID)
    if (!force && known !== undefined) return known
    return (await fetchSession(sessionID)) ?? known
  }

  /** Resolve a root directory for the artifact gate; a failed lookup is fail-open. */
  const resolveDirectory = async (sessionID: string): Promise<string> => {
    const known = sessions.get(sessionID)?.directory
    if (known !== undefined) return known
    const record = await fetchSession(sessionID)
    return record?.directory ?? fallbackDirectory
  }

  /** Forget a deleted session and plant a bounded tombstone against late events. */
  const forgetSession = (sessionID: string): void => {
    const record = sessions.get(sessionID)
    if (record !== undefined) {
      unlinkChild(sessionID, record.parentID)
      invalidateArtifacts(record.directory)
    }
    childIndex.delete(sessionID)
    sessions.delete(sessionID)
    writes.delete(sessionID)
    roots.delete(sessionID)
    // A deletion rewires every parent chain below the deleted session: rebuild
    // the per-root totals (deletions are rare; root requests stay O(1)).
    reindexRootWrites()
    if (deletedSessions.has(sessionID)) return
    deletedSessions.add(sessionID)
    deletedOrder.push(sessionID)
    if (deletedOrder.length > SEEN_TERMINAL_EVENTS) {
      const oldest = deletedOrder.shift()
      if (oldest !== undefined) deletedSessions.delete(oldest)
    }
  }

  /**
   * Root + every descendant by parent chain. The total is maintained
   * incrementally in `rootWrites` (see `recordWrite`, `applyParent` and
   * `forgetSession`), so a root request is one map lookup instead of a scan of
   * every session that ever wrote.
   */
  const writesFor = (rootID: string): number => rootWrites.get(rootID) ?? 0

  const warnMetadata = (message: string): void => {
    metadataFailed = true
    if (metadataWarned) return
    metadataWarned = true
    warn(message)
  }

  const persistMetadata = async (rootID: string, state: RootState): Promise<void> => {
    if (metadataFailed) return
    const get = session?.get
    const update = session?.update
    if (typeof get !== "function" || typeof update !== "function") {
      warnMetadata("protocol guard: session.get/session.update is unavailable; the loop snapshot stops at the journal")
      return
    }
    try {
      const info = (await bounded(get.call(session, { sessionID: rootID }), 500)) as
        | { readonly metadata?: unknown }
        | undefined
      const existing = asRecord(info?.metadata) ?? {}
      const value = {
        loop: state.loop,
        writes: state.writes,
        audits: state.audits,
        pair: state.pair,
        fix: state.fix,
        handoff: state.handoff,
        state: state.state,
        reports: state.reports,
        warnedLoop: state.warnedLoop,
        warnedArtifacts: state.warnedArtifacts,
        at: state.at,
      }
      // Both calls are bounded: a hung metadata store must not hold cleanup (or
      // any queued classification) open.
      await bounded(
        update.call(session, { sessionID: rootID, metadata: { ...existing, [PROTOCOL_METADATA_KEY]: value } }),
        500,
      )
    } catch (error) {
      warnMetadata(`protocol guard: cannot persist the loop snapshot in session metadata: ${errorMessage(error)}`)
    }
  }

  /**
   * Persist on snapshot change only. Writes are serialized per root so two
   * classifications cannot interleave their get/merge/update.
   */
  const scheduleMetadata = (rootID: string, state: RootState): void => {
    if (metadataFailed) return
    const signature = metadataSignature(state)
    if (signature === state.metadataSignature) return
    state.metadataSignature = signature
    const previous = metadataChains.get(rootID) ?? Promise.resolve()
    const next = previous
      .catch(() => undefined)
      .then(() => persistMetadata(rootID, state))
      .catch(() => undefined)
    metadataChains.set(rootID, next)
    void next.finally(() => {
      if (metadataChains.get(rootID) === next) metadataChains.delete(rootID)
    })
  }

  const appendLoop = (rootID: string, state: RootState): Promise<void> | undefined =>
    journal?.append(rootID, {
      kind: "loop",
      loop: state.loop,
      writes: state.writes,
      audits: state.audits,
      pair: state.pair,
      fix: state.fix,
      warning: state.warnedLoop,
    })

  const appendArtifact = (rootID: string, state: RootState): Promise<void> | undefined =>
    journal?.append(rootID, {
      kind: "artifact",
      handoff: state.handoff,
      state: state.state,
      reports: state.reports,
      warning: state.warnedArtifacts,
    })

  const loopIncomplete = (state: RootState): boolean => {
    if (state.writes <= 0) return false
    return config.requirePair ? state.loop !== "audit+fix" : state.loop === "none"
  }

  /** Recompute the loop from live children; journal and metadata only on change. */
  const updateLoop = async (rootID: string, state: RootState): Promise<void> => {
    const auditAgents = new Set<string>()
    let audits = 0
    let fix = false
    let firstAudit = Number.POSITIVE_INFINITY
    // Only direct children of this root: the incremental index keeps this O(children)
    // instead of O(all sessions) on every terminal/context request.
    const children = childIndex.get(rootID)
    const childIDs = children === undefined ? [] : [...children]
    loopVisits += childIDs.length
    for (const childID of childIDs) {
      const record = sessions.get(childID)
      if (record === undefined) continue
      const agent = normalizeAgent(record.agent)
      if (agent === undefined || !AUDIT_AGENTS.has(agent)) continue
      auditAgents.add(agent)
      audits += 1
      if (record.created < firstAudit) firstAudit = record.created
    }
    for (const childID of childIDs) {
      const record = sessions.get(childID)
      if (record === undefined) continue
      if (normalizeAgent(record.agent) !== FIX_AGENT) continue
      if (record.created >= firstAudit) fix = true
    }
    const pair = auditAgents.size === AUDIT_AGENTS.size
    const kind: LoopKind = pair && fix ? "audit+fix" : audits > 0 ? "audit" : "none"
    const before = loopSignature(state)
    state.loop = kind
    state.writes = writesFor(rootID)
    state.audits = audits
    state.pair = pair
    state.fix = fix
    state.pendingLoop = state.warnedLoop ? false : loopIncomplete(state)
    const after = loopSignature(state)
    if (after === before) return
    state.at = Date.now()
    await appendLoop(rootID, state)
  }

  /** Short-TTL artifact scan cache; an edit/move or a directory mtime change invalidates it. */
  const scanArtifactsCached = async (directory: string, cap: number): Promise<ArtifactScan> => {
    if (cacheTtlMs > 0) {
      const cached = artifactCache.get(directory)
      if (cached !== undefined && cached.cap === cap && now() - cached.at <= cacheTtlMs) {
        // Out-of-band writes (shell, an external editor) bypass `recordWrite`:
        // the directories' mtimes catch those, so a cached "no artifacts" truth
        // cannot outlive an artifact that appeared before delivery.
        if ((await artifactScanSignature(directory)) === cached.signature) {
          artifactCacheHits += 1
          return cached.scan
        }
      }
      artifactCache.delete(directory)
    }
    const scan = await scanArtifacts(directory, cap)
    artifactScans += 1
    if (cacheTtlMs > 0) {
      artifactCache.set(directory, { scan, at: now(), cap, signature: await artifactScanSignature(directory) })
      // Bound the cache: evict the oldest directory entries (a later scan of an
      // evicted directory is one readdir pass, never a correctness problem).
      while (artifactCache.size > MAX_ARTIFACT_CACHE_ENTRIES) {
        const oldest = artifactCache.keys().next().value
        if (oldest === undefined) break
        artifactCache.delete(oldest)
        artifactCacheEvicted += 1
      }
    }
    return scan
  }

  /** Shallow artifact gate for a root terminal; silent on truncation. */
  const updateArtifacts = async (rootID: string, state: RootState, fresh = false): Promise<void> => {
    if (!config.artifactWarnings) {
      state.pendingArtifacts = false
      return
    }
    if (state.writes <= 0 && state.loop === "none") {
      state.pendingArtifacts = false
      return
    }
    const directory = await resolveDirectory(rootID)
    if (fresh) invalidateArtifacts(directory)
    const scan = await scanArtifactsCached(directory, config.maxArtifactEntries)
    const before = artifactSignature(state)
    state.handoff = scan.handoff
    state.state = scan.state
    state.reports = scan.reports
    state.truncated = scan.truncated
    // A truncated listing may hide the very files the gate looks for: never
    // turn an incomplete scan into a warning.
    const missing = !scan.handoff && !scan.state && scan.reports === 0 && !scan.truncated
    state.pendingArtifacts = missing && !state.warnedArtifacts
    const after = artifactSignature(state)
    if (after === before) return
    state.at = Date.now()
    await appendArtifact(rootID, state)
  }

  const classifyRoot = async (rootID: string): Promise<void> => {
    const state = stateFor(rootID)
    await updateLoop(rootID, state)
    await updateArtifacts(rootID, state, true)
    scheduleMetadata(rootID, state)
  }

  const rememberTerminal = (event: SessionEventLike): boolean => {
    const id = typeof event.id === "string" && event.id !== "" ? event.id : undefined
    const durable = event.durable
    const key =
      id ??
      (typeof durable?.aggregateID === "string" && typeof durable.seq === "number"
        ? `${durable.aggregateID}:${durable.seq}`
        : undefined)
    if (key === undefined) return true
    if (seenTerminal.has(key)) return false
    seenTerminal.add(key)
    seenTerminalOrder.push(key)
    if (seenTerminalOrder.length > SEEN_TERMINAL_EVENTS) {
      const oldest = seenTerminalOrder.shift()
      if (oldest !== undefined) seenTerminal.delete(oldest)
    }
    return true
  }

  const handleEvent = async (event: SessionEventLike): Promise<void> => {
    const type = event.type
    const data = event.data
    if (type === undefined || data === undefined) return
    const sessionID = data.sessionID
    if (typeof sessionID !== "string" || sessionID === "") return
    if (type === "session.created") {
      // A reused id starts clean: `session.created` is the only event allowed
      // to lift a `session.deleted` tombstone.
      deletedSessions.delete(sessionID)
      const parentID = typeof data.parentID === "string" && data.parentID !== "" ? data.parentID : undefined
      const created = typeof event.created === "number" && Number.isFinite(event.created) ? event.created : Date.now()
      const directory =
        typeof data.location?.directory === "string" && data.location.directory !== ""
          ? data.location.directory
          : undefined
      const record = sessions.get(sessionID) ?? { created }
      // Root that holds this session's writes before the creation event is applied.
      const previousRoot = rootOf(sessionID)
      const agent = normalizeAgent(data.agent)
      // Upsert: a repeated creation event must not lose a learned location.
      const next: SessionRecord = {
        ...record,
        ...(parentID === undefined ? {} : { parentID }),
        ...(agent === undefined ? {} : { agent }),
        created,
        ...(directory === undefined ? {} : { directory }),
      }
      sessions.set(sessionID, next)
      applyParent(sessionID, record.parentID, next.parentID, previousRoot)
      if (record.directory !== undefined && record.directory !== next.directory) invalidateArtifacts(record.directory)
      // A child may have been linked before this parent record existed: move its
      // write subtree under the parent's root now.
      reattachChildren(sessionID)
      boundSessions()
      return
    }
    // A late event for a deleted session must not recreate its state.
    if (deletedSessions.has(sessionID)) return
    if (type === "session.deleted") {
      forgetSession(sessionID)
      // The journal is cleaned here as well, not only by the session guard:
      // journaling must not depend on that guard being enabled.
      await journal?.clear(sessionID)
      return
    }
    if (!TERMINAL_EVENTS.has(type)) return
    // Children's terminal events do not classify: only a parentless orchestrator
    // session is a root end-of-turn. Child writes are already attributed by
    // parent chain.
    let record = sessions.get(sessionID)
    if (record?.parentID !== undefined && record.parentID !== "") return
    // A session created before this instance started has no `session.created`:
    // ask the host for parentID/agent/location before deciding root vs child.
    let lookedUp = false
    if (record === undefined || record.agent === undefined) {
      record = (await sessionRecord(sessionID, true)) ?? record
      lookedUp = true
    }
    if (record?.parentID !== undefined && record.parentID !== "") return
    // P1 is the orchestrator's metric only: build/general/plan roots must not
    // emit warnings or journal/metadata snapshots.
    if (normalizeAgent(record?.agent) !== "orchestrator") return
    if (!rememberTerminal(event)) return
    // The session may have been moved (the host resolves a relative artifact
    // path against the current directory): refresh once per terminal, bounded
    // and fail-open, so the artifact gate scans the directory in force now.
    if (!lookedUp) record = (await sessionRecord(sessionID, true)) ?? record
    if (record?.parentID !== undefined && record.parentID !== "") return
    if (normalizeAgent(record?.agent) !== "orchestrator") return
    await classifyRoot(sessionID)
  }

  /** Inject queued warnings into the root's next context, as one system part. */
  const onContext = async (input: unknown): Promise<void> => {
    const payload = input as
      | { readonly sessionID?: unknown; readonly system?: Array<{ type: "text"; text: string }> }
      | null
      | undefined
    if (payload === null || payload === undefined) return
    const sessionID = payload.sessionID
    if (typeof sessionID !== "string" || sessionID === "") return
    // Only the root's own request consumes its warning: a child's context must
    // not steal it from the root.
    const rootID = rootOf(sessionID)
    if (rootID !== sessionID) return
    const state = roots.get(rootID)
    if (state === undefined) return
    try {
      // Recompute before delivery: a condition that disappeared (the fix-runner
      // finished, the handoff appeared) drops the pending note instead of lying.
      await updateLoop(rootID, state)
      if (state.pendingArtifacts) await updateArtifacts(rootID, state)
      const parts: string[] = []
      if (state.pendingLoop) parts.push(loopWarningText(locale, state.writes))
      if (state.pendingArtifacts) parts.push(artifactWarningText(locale))
      if (parts.length === 0) return
      const system = payload.system
      if (!Array.isArray(system)) return
      // All warnings in one part: one text block, one delivery point.
      system.push({ type: "text", text: parts.join("\n") })
      // Flags move only after the push succeeded: a rejected push keeps the
      // warning queued for the next request.
      if (state.pendingLoop) {
        state.pendingLoop = false
        state.warnedLoop = true
        state.at = Date.now()
        void appendLoop(rootID, state)
      }
      if (state.pendingArtifacts) {
        state.pendingArtifacts = false
        state.warnedArtifacts = true
        state.at = Date.now()
        void appendArtifact(rootID, state)
      }
      scheduleMetadata(rootID, state)
    } catch {
      // Fail-open: the guard must never break a request.
    }
  }

  try {
    registration = await sessionHook.call(session, "context", onContext)
  } catch (error) {
    warn(`protocol guard disabled: cannot register the context hook: ${errorMessage(error)}`)
    return {
      available: false,
      config,
      snapshot: noSnapshot,
      recordWrite: () => {},
      cleanup: noop,
      diagnostics: noDiagnostics,
    }
  }

  let stream: unknown
  try {
    stream = subscribe({ signal: abort.signal })
  } catch (error) {
    warn(`protocol guard disabled: cannot subscribe to events: ${errorMessage(error)}`)
    try {
      if (registration !== undefined) await registration.dispose()
    } catch {
      // best effort
    }
    return {
      available: false,
      config,
      snapshot: noSnapshot,
      recordWrite: () => {},
      cleanup: noop,
      diagnostics: noDiagnostics,
    }
  }
  // A non-iterable return used to fail inside the fire-and-forget task below,
  // where the catch was silent and `available` stayed true. Validate the shape
  // up front: a guard that cannot see the stream must say so, not look alive.
  let iterator: AsyncIterator<unknown>
  try {
    iterator = asyncIteratorOf(stream)
  } catch (error) {
    warn(`protocol guard disabled: event.subscribe returned no async iterator: ${errorMessage(error)}`)
    abort.abort()
    try {
      if (registration !== undefined) await registration.dispose()
    } catch {
      // best effort
    }
    return {
      available: false,
      config,
      snapshot: noSnapshot,
      recordWrite: () => {},
      cleanup: noop,
      diagnostics: noDiagnostics,
    }
  }

  const streamTask = (async () => {
    const aborted = new Promise<"aborted">((resolve) => {
      const signal = abort.signal
      if (signal.aborted) {
        resolve("aborted")
        return
      }
      signal.addEventListener("abort", () => resolve("aborted"), { once: true })
    })
    try {
      while (true) {
        const step = await Promise.race([iterator.next(), aborted])
        if (step === "aborted") break
        if (step.done === true) break
        const event = step.value as SessionEventLike | null | undefined
        if (event === null || event === undefined) continue
        try {
          await handleEvent(event)
        } catch {
          // A single malformed event must not kill the stream.
        }
      }
    } catch {
      // Subscription ended or the server went away; the in-memory snapshot stays.
    } finally {
      closeIteratorQuietly(iterator)
    }
  })()
  // Last barrier: no path may surface as an unhandled rejection.
  void streamTask.catch(() => {})

  const recordWrite: ProtocolGuard["recordWrite"] = (event) => {
    try {
      if (event.action !== "edit" || event.effect === "deny") return
      const sessionID = event.sessionID
      if (typeof sessionID !== "string" || sessionID === "") return
      const directory = directoryOf(sessionID)
      // Any edit can add/remove an artifact (including an artifact write this
      // counter does not classify): the gate must rescan that directory.
      invalidateArtifacts(directory)
      let count = 0
      for (const resource of event.resources) {
        // `deny` here means a source path for the write guard; `allow` is an
        // artifact, and an orchestrator source edit already ended as `deny`.
        if (decideEdit(resource, directory) === "deny") count += 1
      }
      if (count === 0) return
      writes.set(sessionID, (writes.get(sessionID) ?? 0) + count)
      // Incremental root total: one lookup at root-idle instead of a scan.
      addRootWrites(rootOf(sessionID), count)
      boundWrites()
    } catch {
      // Fail-open: observation must never affect the guarded edit.
    }
  }

  /**
   * Latest persisted loop/artifact metric of one root, rebuilt from the
   * protocol journal (the append-only log of protocol facts). Used after a
   * reload when the live in-memory snapshot is gone; a dead or empty journal
   * answers `undefined`, never a fabricated zero.
   */
  const snapshotFromJournal = async (rootID: string): Promise<ProtocolSnapshot | undefined> => {
    if (journal === undefined) return undefined
    try {
      const stored = await journal.read(rootID, 1000)
      if (!stored.available || stored.events.length === 0) return undefined
      let loop: Extract<JournalEvent, { kind: "loop" }> | undefined
      let artifact: Extract<JournalEvent, { kind: "artifact" }> | undefined
      for (const event of stored.events) {
        if (event.kind === "loop") loop = event
        else if (event.kind === "artifact") artifact = event
      }
      if (loop === undefined && artifact === undefined) return undefined
      return {
        loop: loop?.loop ?? "none",
        writes: loop?.writes ?? 0,
        audits: loop?.audits ?? 0,
        pair: loop?.pair ?? false,
        fix: loop?.fix ?? false,
        handoff: artifact?.handoff ?? false,
        state: artifact?.state ?? false,
        reports: artifact?.reports ?? 0,
        truncated: false,
        warnedLoop: loop?.warning ?? false,
        warnedArtifacts: artifact?.warning ?? false,
        at: Math.max(loop?.at ?? 0, artifact?.at ?? 0),
        source: "log",
      }
    } catch {
      return undefined
    }
  }

  return {
    available: true,
    config,
    recordWrite,
    snapshot: async (sessionID: string): Promise<ProtocolSnapshot | undefined> => {
      if (disposed) return undefined
      const rootID = rootOf(sessionID)
      const state = roots.get(rootID)
      if (state !== undefined) return snapshotOf(state)
      // The in-memory snapshot is lost on reload; the journal is the durable
      // log of loop/artifact facts, so read the latest metric back from it.
      return snapshotFromJournal(rootID)
    },
    diagnostics: () => {
      let childLinks = 0
      for (const children of childIndex.values()) childLinks += children.size
      return {
        sessions: sessions.size,
        childLinks,
        loopVisits,
        artifactScans,
        artifactCacheHits,
        artifactCacheSize: artifactCache.size,
        sessionsEvicted,
        rootsEvicted,
        artifactCacheEvicted,
        writesEntries: writes.size,
        roots: roots.size,
        writesRootScanEntries,
        rootWriteEntries: rootWrites.size,
      }
    },
    cleanup: async () => {
      // Idempotent: a repeated cleanup must not dispose twice.
      if (disposed) return
      disposed = true
      abort.abort()
      try {
        await registration?.dispose()
      } catch {
        // best effort
      }
      // A terminal handler already in flight may still be writing; wait for it
      // (bounded) before dropping the state so a late event cannot recreate it.
      try {
        await bounded(streamTask, STREAM_DRAIN_TIMEOUT_MS)
      } catch {
        // A host that ignores abort must not hang unload.
      }
      await Promise.allSettled([...metadataChains.values()])
      sessions.clear()
      writes.clear()
      rootWrites.clear()
      roots.clear()
      childIndex.clear()
      artifactCache.clear()
      seenTerminal.clear()
      seenTerminalOrder.length = 0
      deletedSessions.clear()
      deletedOrder.length = 0
    },
  }
}

export type { Warn as ProtocolGuardWarn }
