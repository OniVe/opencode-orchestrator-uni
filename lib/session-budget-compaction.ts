/**
 * session-budget-compaction — the compaction hook and the host event consumer.
 *
 * Extracted from `session-budget` (W8c) without behaviour changes: the
 * always-registered `session.compaction` hook (attempts, tentative note,
 * handoff-backed `result.summary`, pending confirmation), the
 * `session.compaction.ended/failed` event handling, the terminal usage
 * settlement and the defensive async-iterator helpers live here. The module
 * receives the shared `SessionGuardEnv` from `createSessionBudget`; it imports
 * only the extracted leaves plus `handoff-transfer`, so the graph stays acyclic.
 */
import type { Plugin } from "@opencode/plugin"
import { buildHandoffSummaryDetails, findHandoffTransfer } from "./handoff-transfer"
import type { SessionGuardEnv } from "./session-budget-contract"
import { boundedSessionGet, type SessionGetLike, TERMINAL_EVENTS } from "./session-budget-host"
import { compactionLimitReached } from "./session-budget-options"
import {
  applySessionSnapshot,
  isPartialUsage,
  type MutableCounters,
  parseUsage,
  recordMessageUsage,
  recordSessionSnapshot,
  recordStepUsage,
} from "./session-budget-state"
import { asRecord } from "./util"

/**
 * Terminal settlement, fail-open:
 * 1. a complete `source: "session"` aggregate applies the stored snapshot and
 *    returns; a dirty one skips it and asks the store, so a late step is
 *    reflected without double counting;
 * 2. a per-step aggregate (`source: "steps"`) is reconciled at **every**
 *    terminal even when it looks complete: a step stream that started in the
 *    middle of the session (or lost events) undercounts, and the cumulative
 *    session snapshot/`session.get` covers the whole session. The merge is a
 *    component-wise max, so it can only raise a value — never add it twice. If
 *    neither the stored snapshot nor `session.get` completes it, the aggregate
 *    keeps `source: "steps"` and is marked `partial` (`sawIncomplete`): its
 *    coverage of the whole session is unproven, and `partial` is the honest
 *    signal instead of a silently complete-looking sum;
 * 3. `source: "none"` asks the store once.
 * `session.get` is bounded by a timeout and the guard's abort signal; a
 * timeout/failure increments the visible `errors` counter, leaves usage
 * untouched, and keeps the dirty flag for the next terminal.
 * Applying is a component-wise max of a cumulative snapshot, never an add.
 */
async function settleTerminalUsage(
  state: MutableCounters,
  sessionID: string,
  get: SessionGetLike | undefined,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<void> {
  const usage = state.usage
  const stepsSource = usage.source === "steps"
  const dirtySession = usage.source === "session" && usage.sessionDirty
  if (!dirtySession) {
    const stored = applySessionSnapshot(usage, usage.sessionSnapshot)
    if (!stepsSource && stored.applied && !isPartialUsage(usage)) return
  }
  if (get !== undefined) {
    const outcome = await boundedSessionGet(get, sessionID, timeoutMs, signal)
    if (outcome.status === "timeout" || outcome.status === "failed") {
      state.errors += 1
    } else if (outcome.status === "resolved") {
      const result = applySessionSnapshot(usage, parseUsage(asRecord(outcome.info)))
      // An equal/stale store answer does not prove freshness: keep the dirty
      // flag so the next terminal retries.
      if (result.advanced) usage.sessionDirty = false
    }
  }
  // A step aggregate that is still `steps` after the reconcile attempt was not
  // proven to cover the whole session (get is missing/empty/timed out): mark it
  // partial without changing the source or any value. A complete session
  // snapshot above already switched the source and cleared `sawIncomplete`.
  if (usage.source === "steps") usage.sawIncomplete = true
}

interface SessionDurableEnvelopeLike {
  readonly aggregateID?: unknown
  readonly seq?: unknown
}

interface SessionEventLike {
  readonly id?: unknown
  readonly type?: unknown
  readonly data?: { readonly sessionID?: unknown; readonly info?: unknown }
  readonly durable?: SessionDurableEnvelopeLike
}

/** How many compaction event keys one session remembers for deduplication. */
const SEEN_COMPACTION_EVENTS = 256

/**
 * Stable identity of a compaction event: the event id when the host sends one,
 * otherwise the durable log position. Without either the event cannot be told
 * apart from a repeat, so it is processed (fail-open in the direction of counting).
 */
function compactionEventKey(event: SessionEventLike): string | undefined {
  if (typeof event.id === "string" && event.id !== "") return `id:${event.id}`
  const durable = event.durable
  if (
    durable !== undefined &&
    typeof durable.aggregateID === "string" &&
    durable.aggregateID !== "" &&
    (typeof durable.seq === "number" || typeof durable.seq === "string")
  ) {
    return `durable:${durable.aggregateID}:${String(durable.seq)}`
  }
  return undefined
}

/** Remember one event key; `false` means it was already processed. */
function firstSighting(state: MutableCounters, key: string): boolean {
  if (state.seenCompactionEvents.has(key)) return false
  state.seenCompactionEvents.add(key)
  if (state.seenCompactionEvents.size > SEEN_COMPACTION_EVENTS) {
    const oldest = state.seenCompactionEvents.values().next().value
    if (oldest !== undefined) state.seenCompactionEvents.delete(oldest)
  }
  return true
}

type EventSubscribe = (options: { signal: AbortSignal }) => AsyncIterable<unknown>

/** `ctx.event.subscribe` is optional at runtime even though the type declares it. */
function eventSubscriber(ctx: Plugin.Context): EventSubscribe | undefined {
  const event = (ctx as { event?: unknown }).event
  if (typeof event !== "object" || event === null) return undefined
  const subscribe = (event as Record<string, unknown>).subscribe
  return typeof subscribe === "function" ? (subscribe.bind(event) as EventSubscribe) : undefined
}

/**
 * The host contract says `event.subscribe` returns an `AsyncIterable`. A version
 * skew can return `undefined`, a `Promise`, a plain object or a factory that
 * yields garbage; the guard treats all of that as a dead stream (hook fallback)
 * instead of throwing during setup.
 *
 * Exported for the test seam: this is the first of the two independent lines that
 * keep a broken host from leaving the guard lying (the second is the `.catch`
 * barrier on the subscription task). A single mutation of either line still
 * degrades correctly, so the suite pins each line on its own here and in
 * `closeIteratorQuietly`.
 */
export function asyncIteratorOf(stream: unknown): AsyncIterator<unknown> {
  const factory = (stream as { [Symbol.asyncIterator]?: unknown } | null | undefined)?.[Symbol.asyncIterator]
  if (typeof factory !== "function") {
    throw new TypeError("event.subscribe did not return an async iterable")
  }
  const iterator = (factory as () => unknown).call(stream)
  if (typeof iterator !== "object" || iterator === null) {
    throw new TypeError("event.subscribe returned an async iterable without an iterator")
  }
  return iterator as AsyncIterator<unknown>
}

/**
 * Best effort: close a host iterator so its own resources (socket, timer) are
 * released. The whole body is guarded: a hostile host can expose a throwing
 * `return` getter, and this helper runs inside the subscription task's `finally`,
 * which must stay total.
 *
 * Exported for the test seam (see `asyncIteratorOf`).
 */
export function closeIteratorQuietly(iterator: AsyncIterator<unknown> | null | undefined): void {
  try {
    const close = iterator?.return
    if (typeof close !== "function") return
    void Promise.resolve(close.call(iterator)).catch(() => {})
  } catch {
    // best effort: a failing close must not affect the guard state
  }
}

/**
 * Start the `session.compaction` event consumer when the host exposes an event
 * stream. Returns the consumer task (awaited by `cleanup` with a bound) or
 * `undefined` when the host has no stream; a subscribe failure flips the flags
 * to the hook fallback exactly as before the extraction.
 */
export function startCompactionEvents(
  ctx: Plugin.Context,
  env: SessionGuardEnv,
  signal: AbortSignal,
): Promise<void> | undefined {
  const { config, store, flags, journal } = env
  const subscribe = eventSubscriber(ctx)
  if (subscribe === undefined) return undefined
  try {
    const stream = subscribe({ signal })
    flags.compactionSource = "event"
    flags.eventLive = true
    const task = (async () => {
      // Race every read against the abort signal: a host that ignores the
      // signal (or a `next()` that never settles) must not keep this loop and
      // its closures alive after `cleanup()`.
      const aborted = new Promise<"aborted">((resolve) => {
        if (signal.aborted) {
          resolve("aborted")
          return
        }
        signal.addEventListener("abort", () => resolve("aborted"), { once: true })
      })
      // Two independent lines keep a broken host from leaving the guard lying:
      // the iterator is built inside this try, and the task carries a `.catch`
      // barrier (below). A single mutation of either line still degrades
      // correctly on purpose; each line has its own witness in the unit tests.
      let iterator: AsyncIterator<unknown> | undefined
      try {
        iterator = asyncIteratorOf(stream)
        while (true) {
          const step = await Promise.race([iterator.next(), aborted])
          if (step === "aborted") break
          if (step.done === true) break
          const record = step.value as SessionEventLike | null | undefined
          if (record === null || record === undefined) continue
          const sessionID = record.data?.sessionID
          if (typeof sessionID !== "string" || sessionID === "") continue
          const type = record.type
          // `session.deleted` forgets the session and plants a tombstone: counters
          // and the dedup window go away, so a reused id starts clean, and late
          // events for the deleted id are ignored instead of resurrecting it.
          // `session.created` is the only event allowed to lift the tombstone.
          if (type === "session.deleted") {
            store.forgetSession(sessionID)
            // The event consumer must never wait for storage: a hung
            // `remove` would stop every other session's events. Both
            // operations are fail-open (they swallow their errors) and the
            // unload flush/states drain stays bounded; the tombstone above
            // already blocks writes of a late event.
            void journal?.clear(sessionID).catch(() => undefined)
            void store.removePersisted(sessionID)
            continue
          }
          if (store.deletedSessions.has(sessionID)) {
            if (type !== "session.created") continue
            store.reviveSession(sessionID)
          }
          // A user message or a build whose event carries no assistant info
          // has no usage: it must not create a tracked session bucket.
          // `session.usage.updated` is kept for terminal settlement even when
          // its numbers are unusable.
          if (type === "message.updated" && asRecord(record.data?.info)?.role !== "assistant") continue
          // Fire-and-forget: the stored counters merge later with max/OR
          // semantics, so a hung `storage.get` cannot stop the stream.
          void store.ensureLoaded(sessionID)
          const state = store.stateFor(sessionID)
          try {
            if (type === "message.updated") {
              recordMessageUsage(state, record.data?.info, config.costGuard, store.bounds.maxMessagesPerSession)
              store.requestPersist(sessionID)
            } else if (type === "session.step.ended" || type === "session.step.failed") {
              recordStepUsage(state, record.data, config.costGuard, store.bounds.maxMessagesPerSession)
              store.requestPersist(sessionID)
            } else if (type === "session.usage.updated") {
              recordSessionSnapshot(state, record.data)
              store.requestPersist(sessionID)
            } else if (typeof type === "string" && TERMINAL_EVENTS.has(type)) {
              await settleTerminalUsage(state, sessionID, env.sessionGet, env.sessionGetTimeoutMs, signal)
              store.requestPersist(sessionID)
            } else if (type === "session.compaction.ended") {
              const key = compactionEventKey(record)
              if (key !== undefined && !firstSighting(state, key)) continue
              const data = asRecord(record.data)
              // Only a pending summary this instance wrote can prove the
              // compaction carried our handoff. A top-level
              // `metadata.source = "orch_uni.handoff"` is not a trust
              // anchor: any session can produce it, so a tagged event
              // without a local pending stays native/lossy (fail-closed,
              // the 0.12.0 behaviour). `data.model` is present on both
              // shapes and is not a lossy marker; the model-ran gate is
              // tokens/cost.
              const modelRan = data?.tokens !== undefined || data?.cost !== undefined
              const pendingHandoff = state.handoffCompactionPending
              state.handoffCompactionPending = undefined
              if (pendingHandoff !== undefined && !modelRan) {
                // The summary was the handoff itself: the slice continues in
                // this session, so the lossy-compaction count and limit stay
                // untouched. The note is delivered once on the next context.
                state.handoffCompactions += 1
                state.lastCompactionAt = Date.now()
                // A confirmed handoff is a fresh prompt context: clear the
                // sticky prompt-budget stop so shell/read/execute/MCP work
                // again in this same session. The epoch makes the reset
                // survive a reload and stops an older persisted document
                // from OR-ing the flags back on. A cold-miss/cost stop is a
                // separate cumulative signal and is not cleared here.
                state.budgetEpoch += 1
                state.budgetStop = false
                state.hardStopWarned = false
                state.pendingHardStop = false
                // The note path and size come only from our own pending
                // result; host-provided metadata is never injected into the
                // system prompt.
                state.pendingHandoffNote = pendingHandoff
                state.tentative = false
                store.requestPersist(sessionID)
                // Fire-and-forget: journaling is fail-open and must not block
                // the event stream on a hung storage.
                void journal?.append(sessionID, {
                  kind: "compaction",
                  count: state.compactions,
                  handoff: true,
                })
              } else if (pendingHandoff !== undefined) {
                // Anomaly: we armed a handoff, but the event proves the
                // model ran (tokens/cost present), so the host ignored the
                // transfer. Count it as a lossy compaction, journal the
                // mismatch and queue no handoff note.
                state.compactions += 1
                state.pendingConfirmed = state.compactions
                state.tentative = false
                state.lastCompactionAt = Date.now()
                store.requestPersist(sessionID)
                void journal?.append(sessionID, {
                  kind: "compaction",
                  count: state.compactions,
                  limitReached: compactionLimitReached(config, state.compactions),
                  handoffMismatch: true,
                })
              } else {
                state.compactions += 1
                state.pendingConfirmed = state.compactions
                state.tentative = false
                state.lastCompactionAt = Date.now()
                store.requestPersist(sessionID)
                // Fire-and-forget: journaling is fail-open and must not block
                // the event stream on a hung storage.
                void journal?.append(sessionID, {
                  kind: "compaction",
                  count: state.compactions,
                  limitReached: compactionLimitReached(config, state.compactions),
                })
              }
            } else if (type === "session.compaction.failed") {
              const key = compactionEventKey(record)
              if (key !== undefined && !firstSighting(state, key)) continue
              state.compactionFailures += 1
              // A failed attempt produces no summary: drop both the tentative
              // slot and an unconfirmed handoff transfer.
              state.tentative = false
              state.handoffCompactionPending = undefined
              store.requestPersist(sessionID)
              void journal?.append(sessionID, {
                kind: "compaction",
                count: state.compactions,
                failed: true,
              })
            }
          } catch {
            state.errors += 1
          }
        }
      } catch {
        // Subscription ended or the server went away; the finally block flips
        // the source to the hook, which is registered either way.
      } finally {
        // Best effort, whatever the exit path (done or abort): the host may hold
        // a socket, a timer or an unsubscribe callback in `return()`.
        closeIteratorQuietly(iterator)
        flags.eventLive = false
        flags.compactionSource = "hook"
        if (!signal.aborted) flags.streamFailures = 1
      }
    })()
    void task.catch(() => {
      // Last barrier: no path of this task may surface as an unhandled
      // rejection, and a task that died must never leave the guard lying.
      flags.eventLive = false
      flags.compactionSource = "hook"
      if (!signal.aborted) flags.streamFailures = 1
    })
    return task
  } catch {
    flags.compactionSource = "hook"
    flags.eventLive = false
    flags.streamFailures = 1
    return undefined
  }
}

/**
 * `session.compaction`: the always-registered attempt hook. It records a
 * tentative attempt and, under `compactionTransfer: "handoff"`, writes the
 * fresh checkpoint into `result.summary` and arms the pending confirmation.
 * The body is the pre-extraction hook verbatim.
 */
export function createCompactionHook(env: SessionGuardEnv): (input: unknown) => Promise<void> {
  const { store, flags, locale } = env
  return async (input) => {
    const payload = input as
      | {
          sessionID?: unknown
          result?: { summary: string; metadata?: Record<string, unknown> }
        }
      | null
      | undefined
    if (payload === null || payload === undefined) return
    const sessionID = payload.sessionID
    if (typeof sessionID !== "string" || sessionID === "") {
      flags.unkeyedCalls += 1
      return
    }
    if (store.deletedSessions.has(sessionID)) return
    let state: MutableCounters | undefined
    try {
      await store.loadForHook(sessionID)
      state = store.stateFor(sessionID)
      state.compactionAttempts += 1
      // A previous attempt's transfer must never confirm this one.
      state.handoffCompactionPending = undefined
      // Tentative: the nearest primary after an attempt gets an attempt note even
      // when the terminal event is delayed. Never touches `compactions` or a
      // confirmed note that is still waiting for delivery.
      state.tentative = true
      if (env.handoffTransferConfigured) {
        try {
          // No guessing: an unknown session location keeps the native path.
          const location = await env.sessionLocationFor(sessionID)
          if (location.known) {
            const baseline = state.lastCompactionAt > 0 ? state.lastCompactionAt : state.firstSeenAt
            const transfer = await findHandoffTransfer(location.directory, { sinceMs: baseline })
            const primary = transfer?.handoff ?? transfer?.state
            if (transfer !== undefined && primary !== undefined) {
              const details = buildHandoffSummaryDetails(transfer, locale)
              if (details.summary !== "") {
                const metadata: Record<string, unknown> = { source: "orch_uni.handoff" }
                if (transfer.handoff !== undefined) metadata.handoff = transfer.handoff.relativePath
                if (transfer.state !== undefined) metadata.state = transfer.state.relativePath
                const assigned = { summary: details.summary, metadata }
                payload.result = assigned
                // A host may expose a frozen/readonly result: only a successful
                // assignment arms the handoff confirmation.
                if (payload.result !== assigned) throw new Error("compaction result is readonly")
                state.handoffCompactionPending = {
                  path: primary.relativePath,
                  chars: primary.chars,
                  truncated: details.truncated,
                  ...(details.truncatedPath === undefined ? {} : { truncatedPath: details.truncatedPath }),
                }
              }
            }
          }
        } catch {
          // Fail-open: no result and no pending confirmation, so the terminal
          // event keeps the native count and the limit.
          state.handoffCompactionPending = undefined
          state.errors += 1
        }
      }
      store.requestPersist(sessionID)
    } catch {
      if (state !== undefined) state.errors += 1
    }
  }
}
