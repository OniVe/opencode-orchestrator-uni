/**
 * team/ledger — the durable append-only Team log per root Session.
 *
 * One document per root in `ctx.storage`:
 *   key:   `orchestrator.uni/team-ledger/v1/<path-safe rootId>`
 *   value: `{ v: 1, rootId, seq, writerId, writerSeenAt, epoch, checkpoint?, events }`
 *
 * Design commitments (see the synthesis decision matrix):
 * - Durable log, derived state: tasks/mode/messages are whole snapshots
 *   appended as events; state is rebuilt by replay (checkpoint + suffix).
 * - One writer per root: a writer token claims the document; a foreign live
 *   claim (seen within `writerTtlMs`) rejects mutations with `TEAM_FENCED`
 *   instead of silently interleaving two writers.
 * - Bounded and honest: every storage call is bounded; a failed write is
 *   `TEAM_UNCONFIRMED` ("may be visible, not confirmed persisted — read first").
 * - Compaction: above `maxLogEvents` the log folds into a checkpoint state.
 */
import { randomUUID } from "node:crypto"
import type { Plugin } from "@opencode/plugin"
import { boundedWait, isTimeoutError } from "../bounded"
import { encodeStorageKeySegment } from "../storage-keys"
import { withStorageLock } from "../storage-lock"
import { errorMessage } from "../util"
import { applyEvent, DEFAULT_TEAM_LIMITS, decodeLogDocument, rebuildState, type TeamLimits } from "./board"
import {
  TEAM_LEDGER_KEY_PREFIX,
  TEAM_LEDGER_VERSION,
  TeamError,
  type TeamEvent,
  type TeamLogDocument,
  type TeamLogEvent,
  type TeamState,
} from "./types"

export const TEAM_LEDGER_PREFIX = TEAM_LEDGER_KEY_PREFIX
export const DEFAULT_WRITER_TTL_MS = 30_000
export const DEFAULT_MAX_LOG_EVENTS = 2000
/** Bounded wait for a foreign live writer's claim window before TEAM_FENCED. */
export const DEFAULT_FENCE_WAIT_MS = 500

const PROCESS_WRITER_ID = Symbol.for("opencode-orchestrator-uni.team.process-writer-id")

/**
 * Process-scoped writer token: every TeamLedger default in one OS process
 * shares it, so plugin instances of one root (root heartbeat/auto tasks and a
 * child completing/sending) never fence each other. Another OS process has its
 * own token and stays fenced.
 */
function processWriterId(): string {
  const holder = globalThis as unknown as Record<symbol, unknown>
  const existing = holder[PROCESS_WRITER_ID]
  if (typeof existing === "string" && existing !== "") return existing
  const created = randomUUID()
  holder[PROCESS_WRITER_ID] = created
  return created
}

export interface TeamLedgerOptions {
  /** Bound for one storage read/write, ms (0 disables; test seam). Default 1000. */
  readonly timeoutMs?: number
  readonly now?: () => number
  readonly writerId?: string
  readonly writerTtlMs?: number
  /** Bounded wait for a foreign claim window before TEAM_FENCED (default 500, 0 disables). */
  readonly fenceWaitMs?: number
  readonly maxLogEvents?: number
  /** Message retention limit used when replaying events. */
  readonly maxMessagesKept?: number
}

/** Transaction view handed to a ledger mutation. */
export interface TeamTransaction {
  readonly now: number
  readonly state: TeamState
  /** Queue one event; the ledger assigns seq/at and commits after the callback returns. */
  append(event: TeamEvent): void
}

function isAborted(error: unknown): boolean {
  return error instanceof Error && error.message === "E_ABORTED"
}

function aborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true
}

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  if (signal?.aborted === true) return Promise.reject(new TeamError("TEAM_ABORTED", "team operation aborted"))
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    ;(timer as { unref?: () => void }).unref?.()
    const onAbort = () => {
      clearTimeout(timer)
      reject(new TeamError("TEAM_ABORTED", "team operation aborted"))
    }
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

export class TeamLedger {
  private readonly storage: Plugin.Context["storage"]
  private readonly timeoutMs: number
  private readonly clock: () => number
  readonly writerId: string
  private readonly writerTtlMs: number
  private readonly fenceWaitMs: number
  private readonly maxLogEvents: number
  private readonly maxMessagesKept: number

  constructor(
    storage: Plugin.Context["storage"],
    options: TeamLedgerOptions = {},
    limits: TeamLimits = DEFAULT_TEAM_LIMITS,
  ) {
    this.storage = storage
    this.timeoutMs = options.timeoutMs ?? 1000
    this.clock = options.now ?? Date.now
    this.writerId = options.writerId ?? processWriterId()
    this.writerTtlMs = options.writerTtlMs ?? DEFAULT_WRITER_TTL_MS
    this.fenceWaitMs = Math.max(0, options.fenceWaitMs ?? DEFAULT_FENCE_WAIT_MS)
    this.maxLogEvents = options.maxLogEvents ?? DEFAULT_MAX_LOG_EVENTS
    this.maxMessagesKept = options.maxMessagesKept ?? limits.maxMessagesKept
  }

  /** Storage key of one root's ledger. */
  keyFor(rootId: string): string {
    return `${TEAM_LEDGER_PREFIX}${encodeStorageKeySegment(rootId)}`
  }

  private async loadDocument(rootId: string, signal?: AbortSignal): Promise<TeamLogDocument> {
    const key = this.keyFor(rootId)
    let raw: unknown
    try {
      raw = await boundedWait(Promise.resolve(this.storage.get(key)), this.timeoutMs, "team ledger read", signal)
    } catch (error) {
      if (isAborted(error) || aborted(signal)) throw new TeamError("TEAM_ABORTED", "team ledger read aborted")
      if (isTimeoutError(error)) {
        throw new TeamError("TEAM_TIMEOUT", `team ledger read timed out after ${this.timeoutMs} ms`)
      }
      throw new TeamError("TEAM_UNAVAILABLE", `team ledger read failed: ${errorMessage(error)}`)
    }
    if (raw === undefined || raw === null) {
      return { v: TEAM_LEDGER_VERSION, rootId, seq: 0, writerId: null, writerSeenAt: 0, epoch: 0, events: [] }
    }
    const doc = decodeLogDocument(raw, rootId)
    if (doc === undefined) {
      throw new TeamError(
        "TEAM_STATE_CORRUPT",
        `stored team ledger for root "${rootId}" is corrupt or from an unsupported version`,
        { rootId },
      )
    }
    return doc
  }

  /** Read the current projected state of one root (rebuilds from the log). */
  async read(rootId: string, signal?: AbortSignal): Promise<TeamState> {
    const doc = await this.loadDocument(rootId, signal)
    return rebuildState(rootId, doc.checkpoint, doc.events, this.maxMessagesKept)
  }

  /** Fence check without writing: TEAM_FENCED while a foreign process owns a live claim. */
  async assertWritable(rootId: string, signal?: AbortSignal): Promise<void> {
    if (aborted(signal)) throw new TeamError("TEAM_ABORTED", "team operation aborted")
    const doc = await this.loadDocument(rootId, signal)
    if (aborted(signal)) throw new TeamError("TEAM_ABORTED", "team operation aborted")
    const now = this.clock()
    const foreign = doc.writerId !== null && doc.writerId !== this.writerId && now - doc.writerSeenAt < this.writerTtlMs
    if (foreign) {
      throw new TeamError(
        "TEAM_FENCED",
        `another live plugin process owns team root "${rootId}" (epoch ${doc.epoch}, writerId ${doc.writerId}, writerTtlMs ${this.writerTtlMs}); retry after its claim window expires`,
        { rootId, writerId: doc.writerId, epoch: doc.epoch, writerTtlMs: this.writerTtlMs },
      )
    }
  }

  /**
   * Serialized read-check-append transaction for one root. The callback reads
   * `tx.state` and queues events; nothing is written when no event was queued.
   * A completed write is confirmed by `storage.set` resolving; any failure or
   * timeout there is `TEAM_UNCONFIRMED`.
   */
  async transact<T>(rootId: string, fn: (tx: TeamTransaction) => T | Promise<T>, signal?: AbortSignal): Promise<T> {
    const key = this.keyFor(rootId)
    return withStorageLock(`team-ledger:${key}`, async () => {
      let waited = 0
      while (true) {
        if (aborted(signal)) throw new TeamError("TEAM_ABORTED", "team operation aborted")
        const doc = await this.loadDocument(rootId, signal)
        const state = rebuildState(rootId, doc.checkpoint, doc.events, this.maxMessagesKept)
        const appended: TeamEvent[] = []
        const now = this.clock()
        const tx: TeamTransaction = { now, state, append: (event) => appended.push(event) }
        const result = await fn(tx)
        if (appended.length === 0) return result

        const nowAtWrite = this.clock()
        const foreign =
          doc.writerId !== null && doc.writerId !== this.writerId && nowAtWrite - doc.writerSeenAt < this.writerTtlMs
        if (foreign) {
          const remaining = Math.max(1, doc.writerSeenAt + this.writerTtlMs - nowAtWrite)
          const budget = this.fenceWaitMs - waited
          if (budget <= 0 || aborted(signal)) {
            throw new TeamError(
              "TEAM_FENCED",
              `another live plugin process owns team root "${rootId}" (epoch ${doc.epoch}, writerId ${doc.writerId}, writerTtlMs ${this.writerTtlMs}); bounded wait ${this.fenceWaitMs} ms did not free the claim — retry after its claim window expires`,
              { rootId, writerId: doc.writerId, epoch: doc.epoch, writerTtlMs: this.writerTtlMs, waitedMs: waited },
            )
          }
          // Bounded wait/backoff for the claim window, then re-read and re-run
          // the plan on the fresh state (if another writer committed meanwhile,
          // CAS errors surface normally).
          const sleepFor = Math.min(remaining, budget)
          await pause(sleepFor, signal)
          waited += sleepFor
          continue
        }
        const epoch = doc.writerId === this.writerId ? doc.epoch : doc.epoch + 1
        let nextState = state
        let seq = doc.seq
        const nextEvents: TeamLogEvent[] = [...doc.events]
        for (const event of appended) {
          seq += 1
          nextEvents.push({ seq, at: nowAtWrite, event })
          nextState = applyEvent(nextState, event, this.maxMessagesKept)
        }
        let checkpoint = doc.checkpoint
        let events = nextEvents
        if (nextEvents.length > this.maxLogEvents) {
          checkpoint = { seq, state: nextState }
          events = []
        }
        const nextDoc: TeamLogDocument = {
          v: TEAM_LEDGER_VERSION,
          rootId,
          seq,
          writerId: this.writerId,
          writerSeenAt: nowAtWrite,
          epoch,
          ...(checkpoint === undefined ? {} : { checkpoint }),
          events,
        }
        if (aborted(signal)) throw new TeamError("TEAM_ABORTED", "team operation aborted before commit")
        try {
          await boundedWait(
            Promise.resolve(
              this.storage.set(key, nextDoc as unknown as Parameters<Plugin.Context["storage"]["set"]>[1]),
            ),
            this.timeoutMs,
            "team ledger write",
          )
        } catch (error) {
          throw new TeamError(
            "TEAM_UNCONFIRMED",
            `team change was not confirmed as persisted (${errorMessage(error)}); read the board before retrying`,
            { rootId, appended: appended.length },
          )
        }
        // Best-effort post-write verification: the storage API has no compare-and-swap,
        // so another OS process may overwrite the document between our read and write.
        // Re-read once (bounded); if the stored document is not ours, answer TEAM_FENCED
        // instead of a silent success. A failed verification read is ignored: the write
        // itself was confirmed by storage.set.
        try {
          const raw = await boundedWait(
            Promise.resolve(this.storage.get(key)),
            this.timeoutMs,
            "team ledger verification read",
          )
          if (raw !== undefined && raw !== null) {
            const verified = decodeLogDocument(raw, rootId)
            const mismatch =
              verified === undefined ||
              verified.writerId !== this.writerId ||
              verified.epoch !== epoch ||
              verified.seq !== seq
            if (mismatch) {
              throw new TeamError(
                "TEAM_FENCED",
                `team ledger write was overwritten by another writer before verification for root "${rootId}"; re-read the board and retry`,
                {
                  rootId,
                  expectedSeq: seq,
                  actualSeq: verified?.seq,
                  expectedWriterId: this.writerId,
                  actualWriterId: verified?.writerId,
                  expectedEpoch: epoch,
                  actualEpoch: verified?.epoch,
                },
              )
            }
          }
        } catch (error) {
          if (error instanceof TeamError) throw error
          // Verification read failed or timed out: best-effort, keep the confirmed write.
        }
        return result
      }
    })
  }
}
