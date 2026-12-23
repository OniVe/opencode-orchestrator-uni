/**
 * tools/session-index — the plugin-scoped child session index and its event subscription.
 */

import type { Plugin } from "@opencode/plugin"
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "../bounded"
import { asyncIteratorOf, closeIteratorQuietly } from "../session-budget"
import { withStorageLock } from "../storage-lock"
import { SESSION_INDEX_KEY } from "./catalog"
import { sessionMethod } from "./session-format"

/** Default cap of the plugin-scoped session index. */
export const MAX_SESSION_INDEX_ENTRIES = 5000

/** Default coalescing delay for index writes (one storage write per burst). */
export const DEFAULT_SESSION_INDEX_FLUSH_MS = 50

/** Default bound for one tool-side storage/session call (setup and executors). */
export const DEFAULT_AUDIT_TOOL_TIMEOUT_MS = DEFAULT_BOUNDED_WAIT_MS

export interface SessionIndexOptions {
  /** Cap of known child entries; the oldest entry is evicted first. Default 5000. */
  readonly maxEntries?: number
  /** Write coalescing delay in ms; `0` still batches within the current timer tick. */
  readonly flushDelayMs?: number
  /** Bound for one storage read/write; `0` disables it (tests). Default 1000 ms. */
  readonly timeoutMs?: number
}

/** Read-only diagnostics of the index, exposed by `sessions` and `session_stats`. */
export interface SessionIndexState {
  readonly size: number
  readonly maxEntries: number
  /** Entries dropped by the cap (newest entries are kept). */
  readonly evicted: number
  /** `true` when children were dropped or a stored read (load or flush) failed or timed out. */
  readonly partial: boolean
  /** Alias of `partial` with the listing vocabulary (`sessions` uses `truncated`). */
  readonly truncated: boolean
}

/**
 * Plugin-scoped child-session index: `child sessionID → parentID`.
 *
 * Why it exists: builds without a session listing API (for example OpenCode
 * 2.0.28, whose `ctx.session` has get/create/… but no `list`) cannot enumerate
 * children from the session store. The only remaining route is the event
 * stream, which reports `session.created` with `parentID` — a durable fact for
 * every session created while this plugin instance is loaded. The index is kept
 * in `ctx.storage` so it survives plugin reloads and server restarts, and the
 * per-child details (agent/model/cost/tokens/title/time) are read from
 * `ctx.session.get()` at query time.
 *
 * The index is bounded (`maxEntries`, default 5000): recording a new child when
 * the cap is reached drops the oldest entry and increments `evicted`, so the
 * newest (active) children stay addressable. Writes are coalesced — one storage
 * write per burst instead of one full-map write per `record` — and `flush()`
 * awaits the pending write (the `sessions` tool flushes before answering, and
 * cleanup flushes on unload). A flush is a per-key locked union merge with the
 * stored document (local entries win, `session.deleted` leaves a bounded
 * tombstone), so a second instance or a stale in-memory view cannot drop
 * entries. A flush whose stored read fails or times out writes nothing, keeps
 * the index dirty for the next retry and reports `partial: true`: the local map
 * alone would overwrite the other instance's children. Load, flush and the
 * tool's session calls are bounded: a dead storage never hangs setup or a tool.
 *
 * Limits are reported by the tool (`authoritative: false` + `limitations`):
 * sessions created before the plugin started are not indexed, the index is not
 * a substitute for a real listing API, and `partial: true`/`truncated: true`
 * warn that the cap dropped entries.
 */
export class SessionIndex {
  private readonly entries = new Map<string, string>()
  private readonly maxEntries: number
  private readonly flushDelayMs: number
  private readonly timeoutMs: number
  /** Explicit forgets that a stored union must not resurrect. */
  private readonly forgotten = new Set<string>()
  private loaded = false
  private loading: Promise<void> | undefined
  private loadTimedOut = false
  /** A flush could not read the stored document: the write is deferred, never local-only. */
  private persistReadFailed = false
  private dirty = false
  private evicted = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private writing: Promise<void> | undefined

  constructor(
    private readonly storage: Plugin.Context["storage"],
    options: SessionIndexOptions = {},
  ) {
    const cap = options.maxEntries
    this.maxEntries =
      typeof cap === "number" && Number.isFinite(cap) && cap >= 1 ? Math.floor(cap) : MAX_SESSION_INDEX_ENTRIES
    const delay = options.flushDelayMs
    this.flushDelayMs =
      typeof delay === "number" && Number.isFinite(delay) && delay >= 0
        ? Math.floor(delay)
        : DEFAULT_SESSION_INDEX_FLUSH_MS
    const timeout = options.timeoutMs
    this.timeoutMs =
      typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0
        ? Math.floor(timeout)
        : DEFAULT_AUDIT_TOOL_TIMEOUT_MS
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    this.loading ??= (async () => {
      let raw: unknown
      try {
        // A hung storage must not hang plugin setup: the index starts empty,
        // reports `partial` and retries on a later write.
        raw = await boundedWait(this.storage.get(SESSION_INDEX_KEY), this.timeoutMs, "session index read")
      } catch (error) {
        this.loadTimedOut = isTimeoutError(error)
        raw = undefined
      }
      if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
        const document = raw as { children?: unknown; evicted?: unknown }
        const children = document.children
        if (typeof children === "object" && children !== null && !Array.isArray(children)) {
          const valid: Array<readonly [string, string]> = []
          for (const [child, parent] of Object.entries(children as Record<string, unknown>)) {
            if (typeof parent === "string" && parent !== "") valid.push([child, parent])
          }
          const storedEvicted =
            typeof document.evicted === "number" && Number.isFinite(document.evicted) && document.evicted >= 0
              ? Math.floor(document.evicted)
              : 0
          const overflow = Math.max(0, valid.length - this.maxEntries)
          for (const [child, parent] of valid.slice(overflow)) this.entries.set(child, parent)
          this.evicted = storedEvicted + overflow
        }
      }
      this.loaded = true
    })()
    await this.loading
  }

  /** Coalesce writes: a burst of records produces one storage write. */
  private schedule(): void {
    this.dirty = true
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.flush()
    }, this.flushDelayMs)
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  /**
   * Persist the current index once; awaits an in-flight write. Never throws.
   * The stored document is merged with the local entries (union; local wins;
   * explicit forgets are tombstones), so a second instance or an earlier write
   * cannot drop children this instance knows about. Both storage calls are
   * bounded: a read failure skips the write (the union is unknown) and a write
   * failure keeps the index dirty; either way the next flush retries.
   */
  async flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    if (this.writing !== undefined) {
      await this.writing.catch(() => undefined)
    }
    if (!this.dirty) return
    this.dirty = false
    const write = this.persistOnce()
    this.writing = write
    try {
      await write
    } finally {
      if (this.writing === write) this.writing = undefined
    }
  }

  private async persistOnce(): Promise<void> {
    try {
      await withStorageLock(SESSION_INDEX_KEY, async () => {
        let stored: unknown
        try {
          stored = await boundedWait(this.storage.get(SESSION_INDEX_KEY), this.timeoutMs, "session index read")
        } catch {
          // The stored union is unavailable: writing the local map alone would
          // drop the children another instance stored. Keep the index dirty for
          // the next flush and report `partial` until a read succeeds.
          this.persistReadFailed = true
          this.dirty = true
          return
        }
        this.persistReadFailed = false
        const merged = new Map<string, string>()
        if (typeof stored === "object" && stored !== null && !Array.isArray(stored)) {
          const children = (stored as { children?: unknown }).children
          if (typeof children === "object" && children !== null && !Array.isArray(children)) {
            for (const [child, parent] of Object.entries(children as Record<string, unknown>)) {
              if (typeof parent !== "string" || parent === "" || this.forgotten.has(child)) continue
              merged.set(child, parent)
            }
          }
        }
        for (const [child, parent] of this.entries) merged.set(child, parent)
        while (merged.size > this.maxEntries) {
          const oldest = merged.keys().next().value
          if (oldest === undefined) break
          merged.delete(oldest)
          if (this.entries.delete(oldest)) this.evicted += 1
        }
        await boundedWait(
          this.storage.set(SESSION_INDEX_KEY, {
            version: 2,
            children: Object.fromEntries(merged),
            evicted: this.evicted,
          }),
          this.timeoutMs,
          "session index write",
        )
        // Adopt the stored union: keep every local entry (including one recorded
        // while the write was in flight) and add the other instance's children.
        for (const [child, parent] of merged) {
          if (this.entries.has(child)) continue
          this.entries.set(child, parent)
        }
      })
    } catch {
      // Fail-open: a storage failure keeps the in-memory index; the next
      // record/flush retries.
      this.dirty = true
    }
  }

  async record(childID: string, parentID: string): Promise<void> {
    this.forgotten.delete(childID)
    if (this.entries.get(childID) === parentID) return
    if (!this.entries.has(childID) && this.entries.size >= this.maxEntries) {
      // Newest wins: the oldest child is evicted, which keeps the children of
      // the current run addressable on a long-lived server.
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) {
        this.entries.delete(oldest)
        this.evicted += 1
      }
    }
    this.entries.set(childID, parentID)
    this.schedule()
    await Promise.resolve()
  }

  async forget(sessionID: string): Promise<void> {
    if (this.entries.delete(sessionID)) {
      // A tombstone: the union merge in `persistOnce` must not resurrect the
      // child from a document another instance wrote earlier.
      this.forgotten.add(sessionID)
      while (this.forgotten.size > this.maxEntries) {
        const oldest = this.forgotten.values().next().value
        if (oldest === undefined) break
        this.forgotten.delete(oldest)
      }
      this.schedule()
    }
    await Promise.resolve()
  }

  /** Known direct children of `parentID`, in insertion order. */
  childrenOf(parentID: string): string[] {
    const result: string[] = []
    for (const [child, parent] of this.entries) if (parent === parentID) result.push(child)
    return result
  }

  /** Known direct parent of `sessionID`, or `undefined` when unknown/root. */
  parentOf(sessionID: string): string | undefined {
    const parent = this.entries.get(sessionID)
    return parent === undefined || parent === "" ? undefined : parent
  }

  /**
   * Root of `sessionID`'s known parent chain. An unknown parent (a session the
   * index never saw, or an entry evicted by the cap) ends the walk at the
   * current node; a parent cycle resolves to its canonical representative —
   * the lexicographically smallest session id among the cycle nodes — so every
   * node of the cycle (and chains leading into it) answers the same root. The
   * walk is bounded by `maxEntries`, so a hostile or corrupted chain cannot
   * loop.
   */
  rootOf(sessionID: string): string {
    const chain: string[] = [sessionID]
    const positions = new Map<string, number>([[sessionID, 0]])
    let current = sessionID
    for (let depth = 0; depth < this.maxEntries; depth += 1) {
      const parent = this.entries.get(current)
      if (parent === undefined || parent === "") return current
      const cycleStart = positions.get(parent)
      if (cycleStart !== undefined) {
        return chain.slice(cycleStart).reduce((min, id) => (id < min ? id : min))
      }
      chain.push(parent)
      positions.set(parent, chain.length - 1)
      current = parent
    }
    return current
  }

  /**
   * Every known descendant of `root` (the root itself is not included), in
   * BFS order over insertion-ordered children, without duplicates. Parents are
   * grouped in one pass, so the walk is linear in the index size; `seen` cuts
   * cycles and the result can never exceed the bounded entry count.
   */
  descendantsOf(root: string): string[] {
    const byParent = new Map<string, string[]>()
    for (const [child, parent] of this.entries) {
      const bucket = byParent.get(parent)
      if (bucket === undefined) byParent.set(parent, [child])
      else bucket.push(child)
    }
    const result: string[] = []
    const seen = new Set<string>([root])
    const queue = [root]
    while (queue.length > 0) {
      const current = queue.shift() as string
      for (const child of byParent.get(current) ?? []) {
        if (seen.has(child)) continue
        seen.add(child)
        result.push(child)
        if (seen.size > this.maxEntries) return result
        queue.push(child)
      }
    }
    return result
  }

  get size(): number {
    return this.entries.size
  }

  get state(): SessionIndexState {
    const partial = this.evicted > 0 || this.loadTimedOut || this.persistReadFailed
    return {
      size: this.entries.size,
      maxEntries: this.maxEntries,
      evicted: this.evicted,
      partial,
      truncated: partial,
    }
  }

  /** Drop the pending timer and wait for the current write (used on cleanup). */
  async close(): Promise<void> {
    await this.flush()
  }
}

export interface SessionEventLike {
  readonly type?: string
  readonly data?: { readonly sessionID?: string; readonly parentID?: string }
}

/** One session lifecycle fact observed by the index subscription. */
export interface SessionIndexEvent {
  readonly type: "session.created" | "session.deleted"
  readonly sessionID: string
  readonly parentID?: string
}

/**
 * Feed the session index from the event stream. Returns false when this build
 * has no event subscription to offer. Failures are swallowed: an audit tool must
 * not break session execution.
 *
 * Every read is raced against the abort signal, so a host that ignores the
 * signal (or a `next()` that never settles) cannot keep the loop alive after
 * cleanup and cannot index a session after unload. The optional `onTask`
 * callback hands the subscription task to the caller, which drains it (bounded)
 * in cleanup. The optional `onSessionEvent` callback reports every created /
 * deleted session after the index update (used to invalidate cached mode
 * roots/overrides when a parent link appears or a session disappears).
 */
export function startSessionIndexSubscription(
  context: Plugin.Context,
  index: SessionIndex,
  signal: AbortSignal,
  onTask?: (task: Promise<void>) => void,
  onSessionEvent?: (event: SessionIndexEvent) => void,
): boolean {
  const subscribe = sessionMethod<(options?: { signal?: AbortSignal }) => AsyncIterable<SessionEventLike>>(
    context.event,
    "subscribe",
  )
  if (subscribe === undefined) return false
  const task = (async () => {
    const aborted = new Promise<"aborted">((resolve) => {
      if (signal.aborted) {
        resolve("aborted")
        return
      }
      signal.addEventListener("abort", () => resolve("aborted"), { once: true })
    })
    let iterator: AsyncIterator<unknown> | undefined
    try {
      iterator = asyncIteratorOf(subscribe({ signal }))
      while (true) {
        const step = await Promise.race([iterator.next(), aborted])
        if (step === "aborted" || signal.aborted) break
        if (step.done === true) break
        const event = step.value as SessionEventLike | null | undefined
        const type = event?.type
        const data = event?.data
        if (data === undefined) continue
        const sessionID = data.sessionID
        if (typeof sessionID !== "string") continue
        if (type === "session.created") {
          const parentID = typeof data.parentID === "string" && data.parentID !== "" ? data.parentID : undefined
          if (parentID !== undefined) await index.record(sessionID, parentID)
          if (onSessionEvent !== undefined) {
            try {
              onSessionEvent(parentID === undefined ? { type, sessionID } : { type, sessionID, parentID })
            } catch {
              // An observer failure must not break the index subscription.
            }
          }
        } else if (type === "session.deleted") {
          await index.forget(sessionID)
          if (onSessionEvent !== undefined) {
            try {
              onSessionEvent({ type, sessionID })
            } catch {
              // An observer failure must not break the index subscription.
            }
          }
        }
      }
    } catch {
      // Subscription ended or the server went away; the index keeps its last state.
    } finally {
      closeIteratorQuietly(iterator)
    }
  })()
  onTask?.(task)
  void task.catch(() => undefined)
  return true
}
