/**
 * event-journal — a small, plugin-scoped, fail-open journal of protocol facts.
 *
 * The session guard keeps its counters in memory: a plugin reload or a server
 * restart loses them, and `tools.orch_uni.session_stats` cannot explain a slice that
 * was closed before the current instance started. This journal persists the few
 * facts a later review actually needs — a reminder was injected, a compaction
 * was confirmed or failed, a slash command ran, a report was validated — in
 * `ctx.storage`, one document per session:
 *
 *   key:   `orchestrator.uni/session-journal/v1/<sessionID>`
 *   value: `{ v: 1, counts: { <kind>: number }, events: JournalEvent[] }`
 *
 * `counts` is an all-time aggregate: it survives ring eviction, so a capped
 * journal still says how many reminders/compactions/commands/validations/loop/
 * artifact/cost facts happened. `events` keeps the newest `maxEvents` entries.
 *
 * The journal stores only whitelisted primitives of the seven kinds below. It
 * never stores prompt text, tool arguments, file paths or report bodies: a
 * caller that passes extra fields gets them dropped by `sanitizeEvent`, and the
 * append call sites only pass the documented shape.
 *
 * Everything here is fail-open. A storage failure produces one warning (never a
 * throw), the journal stops writing for the rest of the plugin instance, and
 * `read()` reports `available: false` instead of breaking the session. Writes
 * to one session are serialized through a promise chain and a process-wide
 * per-key lock, so two events in the same turn (or two plugin instances in one
 * process) cannot lose each other through a read-modify-write race; a bounded
 * merge-retry repairs a stale cross-process write, and an unrepaired one
 * disables the journal with a warning. `flush()` awaits every queued write,
 * bounded. `read()` is bounded as well: a storage that does not answer returns
 * `available: false` with `timeout: true` rather than hanging the caller.
 * `read()` returns `available: false` when journaling is off, storage failed,
 * or the session has no journal document yet.
 */
import type { Plugin } from "@opencode/plugin"
import { boundedWait, isTimeoutError } from "./bounded"
import { encodeStorageKeySegment } from "./storage-keys"
import { withStorageLock } from "./storage-lock"
import { asRecord, errorMessage } from "./util"

/**
 * Storage key prefix; the session id is stored percent-encoded as one path-safe
 * segment (a host may back `ctx.storage` with a filesystem path).
 */
export const JOURNAL_KEY_PREFIX = "orchestrator.uni/session-journal/v1/"

/** Journal defaults: on, newest 200 events per session, 30 days, 256 KiB per document. */
export const DEFAULT_SESSION_JOURNAL = {
  enabled: true,
  maxEvents: 200,
  /** Events older than this are pruned; `0` disables the age bound. */
  maxAgeMs: 30 * 24 * 60 * 60 * 1000,
  /** Serialized size bound of one session document; `0` disables the size bound. */
  maxBytes: 256 * 1024,
} as const

/** Hard ceiling for `options.sessionJournal.maxEvents`; a typo must not grow storage without bound. */
export const MAX_JOURNAL_EVENTS = 10_000

/** Hard ceiling for `options.sessionJournal.maxAgeMs` (365 days) and `maxBytes` (1 MiB). */
export const MAX_JOURNAL_AGE_MS = 365 * 24 * 60 * 60 * 1000
export const MAX_JOURNAL_BYTES = 1024 * 1024

/** Default bound on `flush()`: plugin unload must not hang on a dead storage. */
export const DEFAULT_JOURNAL_FLUSH_TIMEOUT_MS = 2000

/** Default bound on `read()`: `session_stats` must answer even on a dead storage. */
export const DEFAULT_JOURNAL_READ_TIMEOUT_MS = 1000

export interface SessionJournalConfig {
  readonly enabled: boolean
  readonly maxEvents: number
  /** Optional for backward compatibility; defaults to `DEFAULT_SESSION_JOURNAL.maxAgeMs`. */
  readonly maxAgeMs?: number
  /** Optional for backward compatibility; defaults to `DEFAULT_SESSION_JOURNAL.maxBytes`. */
  readonly maxBytes?: number
}

/** Protocol facts the journal understands; anything else is refused. */
export type JournalKind = "reminder" | "compaction" | "command" | "validation" | "loop" | "artifact" | "cost-note"

const KINDS: ReadonlySet<string> = new Set<JournalKind>([
  "reminder",
  "compaction",
  "command",
  "validation",
  "loop",
  "artifact",
  "cost-note",
])

/** Loop classes reported by the protocol guard. */
export type JournalLoop = "none" | "audit" | "audit+fix"

const LOOPS: ReadonlySet<string> = new Set<JournalLoop>(["none", "audit", "audit+fix"])

export type JournalCommand = "handoff" | "spec" | "agents-md" | "uni"

const COMMANDS: ReadonlySet<string> = new Set(["handoff", "spec", "agents-md", "uni"])

/** Whitelisted event payloads (the journal adds `at` itself). */
export type JournalEventInput =
  | { readonly kind: "reminder"; readonly band: number; readonly compactionCount?: number }
  | {
      readonly kind: "compaction"
      readonly count: number
      readonly limitReached?: boolean
      readonly failed?: boolean
      /** The summary was a handoff checkpoint, not a lossy model paraphrase. */
      readonly handoff?: boolean
      /**
       * A pending/metadata-tagged handoff compaction still ran the model
       * (`tokens`/`cost` present): counted as lossy, journaled as an anomaly.
       */
      readonly handoffMismatch?: boolean
    }
  | {
      readonly kind: "command"
      readonly command: JournalCommand
      readonly skipped?: boolean
    }
  | {
      readonly kind: "validation"
      readonly schema: string
      readonly valid: boolean
      readonly code?: string
      readonly errorCount: number
      readonly warningCount: number
    }
  | {
      readonly kind: "loop"
      readonly loop: JournalLoop
      readonly writes: number
      readonly audits: number
      readonly pair: boolean
      readonly fix: boolean
      readonly warning: boolean
    }
  | {
      readonly kind: "artifact"
      readonly handoff: boolean
      readonly state: boolean
      readonly reports: number
      readonly warning: boolean
    }
  | {
      readonly kind: "cost-note"
      readonly coldMisses: number
      readonly coldMissInputTokens: number
      /** Cold-miss spend in integer micro-USD (the journal stores integers only). */
      readonly coldMissCostMicroUsd: number
    }

/** A stored event: the whitelisted payload plus the wall-clock time of the fact. */
export type JournalEvent = JournalEventInput & { readonly at: number }

/** One session's persisted document. */
export interface JournalDocument {
  readonly v: 1
  readonly counts: Readonly<Record<string, number>>
  readonly events: readonly JournalEvent[]
  /** Cumulative number of events dropped by the age/size/ring bounds. */
  readonly pruned?: number
}

/** What `read()` returns; `available: false` means journaling is off or storage failed. */
export interface JournalSnapshot {
  readonly available: boolean
  readonly counts: Readonly<Record<string, number>>
  readonly events: readonly JournalEvent[]
  /**
   * `true` when some events were dropped by the age/size/ring bounds: `counts`
   * is still the all-time aggregate, but `events` is not the full history.
   */
  readonly partial?: boolean
  /** `true` when the read hit its bound: storage did not answer in time. */
  readonly timeout?: boolean
}

type Warn = (message: string) => void

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && Number.isInteger(value)
}

function safeSchemaId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  // A report-controlled id: keep it a short identifier, never prose/JSON.
  return /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(value) ? value : "unknown"
}

function safeCode(value: unknown): string | undefined {
  return typeof value === "string" && /^E_[A-Z_]{1,40}$/.test(value) ? value : undefined
}

/**
 * Rebuild an event from known fields only. Extra properties (prompt text, tool
 * arguments, paths) are dropped; a malformed or unknown event is refused with
 * `undefined` rather than persisted in a half-valid shape.
 */
export function sanitizeEvent(input: unknown, at: number = Date.now()): JournalEvent | undefined {
  const record = asRecord(input)
  const kind = record?.kind
  if (typeof kind !== "string" || !KINDS.has(kind)) return undefined
  if (!Number.isFinite(at)) return undefined
  const timestamp = Math.trunc(at)
  switch (kind as JournalKind) {
    case "reminder": {
      const band = record?.band
      if (!isCount(band)) return undefined
      const compactionCount = record?.compactionCount
      return {
        kind: "reminder",
        at: timestamp,
        band,
        ...(isCount(compactionCount) ? { compactionCount } : {}),
      }
    }
    case "compaction": {
      const count = record?.count
      if (!isCount(count)) return undefined
      const limitReached = record?.limitReached
      const failed = record?.failed
      const handoff = record?.handoff
      const handoffMismatch = record?.handoffMismatch
      return {
        kind: "compaction",
        at: timestamp,
        count,
        ...(typeof limitReached === "boolean" ? { limitReached } : {}),
        ...(typeof failed === "boolean" ? { failed } : {}),
        ...(typeof handoff === "boolean" ? { handoff } : {}),
        ...(typeof handoffMismatch === "boolean" ? { handoffMismatch } : {}),
      }
    }
    case "command": {
      const command = record?.command
      if (typeof command !== "string" || !COMMANDS.has(command)) return undefined
      const skipped = record?.skipped
      return {
        kind: "command",
        at: timestamp,
        command: command as JournalCommand,
        ...(typeof skipped === "boolean" ? { skipped } : {}),
      }
    }
    case "validation": {
      const schema = safeSchemaId(record?.schema)
      const valid = record?.valid
      const errorCount = record?.errorCount
      const warningCount = record?.warningCount
      if (schema === undefined || typeof valid !== "boolean" || !isCount(errorCount) || !isCount(warningCount)) {
        return undefined
      }
      const code = safeCode(record?.code)
      return {
        kind: "validation",
        at: timestamp,
        schema,
        valid,
        ...(code === undefined ? {} : { code }),
        errorCount,
        warningCount,
      }
    }
    case "loop": {
      const loop = record?.loop
      const writes = record?.writes
      const audits = record?.audits
      const pair = record?.pair
      const fix = record?.fix
      const warning = record?.warning
      if (
        typeof loop !== "string" ||
        !LOOPS.has(loop) ||
        !isCount(writes) ||
        !isCount(audits) ||
        typeof pair !== "boolean" ||
        typeof fix !== "boolean" ||
        typeof warning !== "boolean"
      ) {
        return undefined
      }
      return { kind: "loop", at: timestamp, loop: loop as JournalLoop, writes, audits, pair, fix, warning }
    }
    case "artifact": {
      const handoff = record?.handoff
      const state = record?.state
      const reports = record?.reports
      const warning = record?.warning
      if (
        typeof handoff !== "boolean" ||
        typeof state !== "boolean" ||
        !isCount(reports) ||
        typeof warning !== "boolean"
      ) {
        return undefined
      }
      return { kind: "artifact", at: timestamp, handoff, state, reports, warning }
    }
    case "cost-note": {
      const coldMisses = record?.coldMisses
      const coldMissInputTokens = record?.coldMissInputTokens
      const coldMissCostMicroUsd = record?.coldMissCostMicroUsd
      if (!isCount(coldMisses) || !isCount(coldMissInputTokens) || !isCount(coldMissCostMicroUsd)) {
        return undefined
      }
      return { kind: "cost-note", at: timestamp, coldMisses, coldMissInputTokens, coldMissCostMicroUsd }
    }
  }
  return undefined
}

function emptyDocument(): JournalDocument {
  return { v: 1, counts: {}, events: [] }
}

/** UTF-8 byte length without Buffer: the journal must stay platform-neutral. */
function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length
}

interface PruneResult {
  readonly events: JournalEvent[]
  /** Events dropped by this pass (age, ring or byte bound). */
  readonly dropped: number
}

/**
 * Apply the age, ring and byte bounds to an event list. The counts are never
 * touched: they stay the all-time aggregate even when every event is pruned.
 */
function pruneEvents(
  events: readonly JournalEvent[],
  counts: Readonly<Record<string, number>>,
  config: SessionJournalConfig,
  now: number,
): PruneResult {
  const maxEvents = config.maxEvents
  const maxAgeMs = config.maxAgeMs ?? DEFAULT_SESSION_JOURNAL.maxAgeMs
  const maxBytes = config.maxBytes ?? DEFAULT_SESSION_JOURNAL.maxBytes
  const cutoff = maxAgeMs > 0 ? now - maxAgeMs : undefined
  let kept: JournalEvent[] = []
  let dropped = 0
  for (const event of events) {
    if (cutoff !== undefined && event.at < cutoff) {
      dropped += 1
      continue
    }
    kept.push(event)
  }
  if (kept.length > maxEvents) {
    dropped += kept.length - maxEvents
    kept = kept.slice(-maxEvents)
  }
  if (maxBytes > 0) {
    // Drop the oldest events first; each pass re-measures the serialized
    // document, so a many-event document is reduced to a size that fits.
    while (kept.length > 0) {
      const bytes = utf8Bytes(JSON.stringify({ v: 1, counts, events: kept }))
      if (bytes <= maxBytes) break
      kept.shift()
      dropped += 1
    }
  }
  return { events: kept, dropped }
}

/** Parse a stored value, dropping anything that is not a valid event/count. */
function parseDocument(raw: unknown): JournalDocument | undefined {
  const record = asRecord(raw)
  if (record === undefined || record.v !== 1) return undefined
  const countsRecord = asRecord(record.counts)
  const counts: Record<string, number> = {}
  if (countsRecord !== undefined) {
    for (const [key, value] of Object.entries(countsRecord)) {
      if (KINDS.has(key) && isCount(value)) counts[key] = value
    }
  }
  const events: JournalEvent[] = []
  if (Array.isArray(record.events)) {
    for (const entry of record.events) {
      const at = asRecord(entry)?.at
      // A stored event without a usable timestamp is dropped rather than revived
      // with "now", which would corrupt the order of a reloaded journal.
      if (typeof at !== "number" || !Number.isFinite(at)) continue
      const event = sanitizeEvent(entry, at)
      if (event !== undefined) events.push(event)
    }
  }
  const pruned = isCount(record.pruned) ? record.pruned : 0
  return { v: 1, counts, events, pruned }
}

function journalKey(sessionID: string): string {
  return `${JOURNAL_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`
}

/**
 * Persist protocol events per session. Construct one per plugin instance and
 * pass the same instance to the session guard, the tools and the commands.
 */
export class EventJournal {
  readonly config: SessionJournalConfig
  readonly enabled: boolean
  private readonly storage: Plugin.Context["storage"]
  private readonly warn: Warn
  private readonly now: () => number
  /** One promise chain per session; keeps read-modify-write ordered. */
  private readonly chains = new Map<string, Promise<void>>()
  private failed = false
  private warned = false

  constructor(
    storage: Plugin.Context["storage"],
    config: SessionJournalConfig = DEFAULT_SESSION_JOURNAL,
    warn: Warn = () => {},
    now: () => number = Date.now,
  ) {
    this.storage = storage
    this.config = {
      enabled: config.enabled,
      maxEvents: config.maxEvents,
      maxAgeMs: config.maxAgeMs ?? DEFAULT_SESSION_JOURNAL.maxAgeMs,
      maxBytes: config.maxBytes ?? DEFAULT_SESSION_JOURNAL.maxBytes,
    }
    this.enabled = config.enabled
    this.warn = warn
    this.now = now
  }

  /** `false` after the first storage failure: the journal fails open and stays off. */
  get available(): boolean {
    return this.enabled && !this.failed
  }

  private fail(error: unknown): void {
    this.failed = true
    if (!this.warned) {
      this.warned = true
      this.warn(`session journal disabled after a storage error: ${errorMessage(error)}`)
    }
  }

  private enqueue(sessionID: string, operation: () => Promise<void>): Promise<void> {
    if (!this.enabled || this.failed) return Promise.resolve()
    const previous = this.chains.get(sessionID) ?? Promise.resolve()
    // `previous` never rejects (commit swallows), but a defensive catch keeps a
    // broken chain from skipping every later event.
    const next = previous.catch(() => undefined).then(operation)
    this.chains.set(sessionID, next)
    return next.finally(() => {
      if (this.chains.get(sessionID) === next) this.chains.delete(sessionID)
    })
  }

  private async commit(sessionID: string, event: JournalEvent): Promise<void> {
    const key = journalKey(sessionID)
    try {
      // Process-wide per-key lock: two journal instances sharing one storage
      // must not read the same document and overwrite each other's counts.
      await withStorageLock(`journal:${key}`, async () => {
        const document = parseDocument(await this.storage.get(key)) ?? emptyDocument()
        let next = this.appended(document, event)
        await this.storage.set(key, next as unknown as Parameters<Plugin.Context["storage"]["set"]>[1])
        // Merge-retry against a stale cross-process writer: if the stored count
        // for this kind went backwards, our event was overwritten; merge the
        // stored document and write once more (bounded).
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const stored = parseDocument(await this.storage.get(key))
          if (stored === undefined) return
          if ((stored.counts[event.kind] ?? 0) >= (next.counts[event.kind] ?? 0)) return
          next = this.appended(stored, event)
          await this.storage.set(key, next as unknown as Parameters<Plugin.Context["storage"]["set"]>[1])
        }
        this.fail(new Error("session journal write was overwritten by a concurrent writer"))
      })
    } catch (error) {
      this.fail(error)
    }
  }

  /** New document after appending one event (counts, ring/age/size bounds). */
  private appended(document: JournalDocument, event: JournalEvent): JournalDocument {
    const counts = { ...document.counts }
    counts[event.kind] = (counts[event.kind] ?? 0) + 1
    const pruned = pruneEvents([...document.events, event], counts, this.config, this.now())
    return {
      v: 1,
      counts,
      events: pruned.events,
      pruned: (document.pruned ?? 0) + pruned.dropped,
    }
  }

  /**
   * Append one whitelisted fact. Serialized with every other write to the same
   * session; a malformed event is ignored. Never throws.
   */
  append(sessionID: string, event: JournalEventInput): Promise<void> {
    if (!this.enabled || this.failed) return Promise.resolve()
    if (typeof sessionID !== "string" || sessionID === "") return Promise.resolve()
    const sanitized = sanitizeEvent(event, this.now())
    if (sanitized === undefined) return Promise.resolve()
    return this.enqueue(sessionID, () => this.commit(sessionID, sanitized))
  }

  /** Current journal of one session, after every write already queued. Never throws. */
  async read(sessionID: string, timeoutMs: number = DEFAULT_JOURNAL_READ_TIMEOUT_MS): Promise<JournalSnapshot> {
    if (!this.enabled || this.failed) return { available: false, counts: {}, events: [] }
    try {
      return await boundedWait(this.readOnce(sessionID), timeoutMs, "journal read")
    } catch (error) {
      if (isTimeoutError(error)) {
        // A dead storage must not hang the caller: an unavailable, explicitly
        // timed-out snapshot is the honest answer.
        return { available: false, counts: {}, events: [], timeout: true }
      }
      this.fail(error)
      return { available: false, counts: {}, events: [] }
    }
  }

  private async readOnce(sessionID: string): Promise<JournalSnapshot> {
    await this.chains.get(sessionID)
    const raw = await this.storage.get(journalKey(sessionID))
    // No key yet (no facts recorded) is reported as "no journal", not as an
    // error: `available` means there is a readable journal document.
    if (raw === undefined) return { available: false, counts: {}, events: [] }
    const document = parseDocument(raw)
    if (document === undefined) return { available: false, counts: {}, events: [] }
    // Apply the current bounds to the view as well: a journal written under a
    // larger budget must not hand old events to a caller. The stored document
    // is pruned on the next append; reading never writes.
    const view = pruneEvents(document.events, document.counts, this.config, this.now())
    const partial = view.dropped > 0 || (document.pruned ?? 0) > 0
    return {
      available: true,
      counts: document.counts,
      events: view.events,
      ...(partial ? { partial: true } : {}),
    }
  }

  /** Remove one session's journal (called on `session.deleted`). Never throws. */
  clear(sessionID: string): Promise<void> {
    if (!this.enabled || this.failed) return Promise.resolve()
    if (typeof sessionID !== "string" || sessionID === "") return Promise.resolve()
    return this.enqueue(sessionID, async () => {
      const key = journalKey(sessionID)
      try {
        // Serialized with commits on the same key: a clear cannot land in the
        // middle of another instance's read-merge-write cycle.
        await withStorageLock(`journal:${key}`, () => this.storage.remove(key))
      } catch (error) {
        this.fail(error)
      }
    })
  }

  /**
   * Await every queued write; used by tests and on plugin unload. Never throws.
   * The wait is bounded: a storage whose promise never settles must not hold
   * unload open. A timeout disables journaling for the instance and warns once.
   */
  async flush(timeoutMs: number = DEFAULT_JOURNAL_FLUSH_TIMEOUT_MS): Promise<void> {
    const pending = Promise.all([...this.chains.values()].map((chain) => chain.catch(() => undefined)))
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      await pending
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs)
      ;(timer as { unref?: () => void }).unref?.()
    })
    const outcome = await Promise.race([pending.then(() => "done" as const), timeout])
    if (timer !== undefined) clearTimeout(timer)
    if (outcome === "timeout") {
      this.fail(new Error(`flush timed out after ${timeoutMs} ms`))
    }
  }
}

function booleanOption(value: unknown, fallback: boolean, where: string, warn: Warn): boolean {
  if (value === undefined) return fallback
  if (typeof value !== "boolean") {
    warn(`${where}: expected a boolean, using ${fallback}`)
    return fallback
  }
  return value
}

function maxEventsOption(value: unknown, warn: Warn): number {
  if (value === undefined) return DEFAULT_SESSION_JOURNAL.maxEvents
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    warn(`options.sessionJournal.maxEvents: expected a number >= 1, using ${DEFAULT_SESSION_JOURNAL.maxEvents}`)
    return DEFAULT_SESSION_JOURNAL.maxEvents
  }
  return Math.min(MAX_JOURNAL_EVENTS, Math.floor(value))
}

function maxAgeOption(value: unknown, warn: Warn): number {
  if (value === undefined) return DEFAULT_SESSION_JOURNAL.maxAgeMs
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    warn(`options.sessionJournal.maxAgeMs: expected a number >= 0, using ${DEFAULT_SESSION_JOURNAL.maxAgeMs}`)
    return DEFAULT_SESSION_JOURNAL.maxAgeMs
  }
  return Math.min(MAX_JOURNAL_AGE_MS, Math.floor(value))
}

function maxBytesOption(value: unknown, warn: Warn): number {
  if (value === undefined) return DEFAULT_SESSION_JOURNAL.maxBytes
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    warn(`options.sessionJournal.maxBytes: expected a number >= 0, using ${DEFAULT_SESSION_JOURNAL.maxBytes}`)
    return DEFAULT_SESSION_JOURNAL.maxBytes
  }
  return Math.min(MAX_JOURNAL_BYTES, Math.floor(value))
}

/**
 * Parse `options.sessionJournal` by the same rule as `readSessionBudgetOptions`:
 * a bad field is reported and replaced by its default, setup never fails.
 */
export function readSessionJournalOptions(options: unknown, warn: Warn): SessionJournalConfig {
  const root = asRecord(options)
  const journal = asRecord(root?.sessionJournal)
  if (root?.sessionJournal !== undefined && journal === undefined) {
    warn("options.sessionJournal: expected an object, ignored")
  }
  return {
    enabled: booleanOption(journal?.enabled, DEFAULT_SESSION_JOURNAL.enabled, "options.sessionJournal.enabled", warn),
    maxEvents: maxEventsOption(journal?.maxEvents, warn),
    maxAgeMs: maxAgeOption(journal?.maxAgeMs, warn),
    maxBytes: maxBytesOption(journal?.maxBytes, warn),
  }
}

export type { Warn as SessionJournalWarn }
