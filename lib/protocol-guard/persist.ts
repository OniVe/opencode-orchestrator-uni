/**
 * protocol-guard/persist — persisted protocol facts: the protocol journal
 * (`loop`/`artifact` events), the journal-backed snapshot fallback after a
 * reload, and the bounded session-metadata publisher.
 */
import type { EventJournal, JournalEvent } from "../event-journal"
import { asRecord, errorMessage } from "../util"
import { PROTOCOL_METADATA_KEY, type Warn } from "./options"
import { bounded, metadataSignature, type ProtocolSnapshot, type RootState } from "./state"

/** Append the loop metric to the protocol journal (no-op without a journal). */
export function journalLoop(
  journal: EventJournal | undefined,
  rootID: string,
  state: RootState,
): Promise<void> | undefined {
  return journal?.append(rootID, {
    kind: "loop",
    loop: state.loop,
    writes: state.writes,
    audits: state.audits,
    pair: state.pair,
    fix: state.fix,
    warning: state.warnedLoop,
  })
}

/** Append the artifact-gate fact to the protocol journal (no-op without a journal). */
export function journalArtifact(
  journal: EventJournal | undefined,
  rootID: string,
  state: RootState,
): Promise<void> | undefined {
  return journal?.append(rootID, {
    kind: "artifact",
    handoff: state.handoff,
    state: state.state,
    reports: state.reports,
    warning: state.warnedArtifacts,
  })
}

/**
 * Latest persisted loop/artifact metric of one root, rebuilt from the protocol
 * journal (the append-only log of protocol facts). Used after a reload when the
 * live in-memory snapshot is gone; a dead or empty journal answers `undefined`,
 * never a fabricated zero.
 */
export async function snapshotFromJournal(
  journal: EventJournal | undefined,
  rootID: string,
): Promise<ProtocolSnapshot | undefined> {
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

/** Session API subset the metadata publisher uses (`session.get` / `session.update`). */
export interface MetadataSession {
  readonly get?: unknown
  readonly update?: unknown
}

export interface MetadataPublisher {
  /** Persist on snapshot change only; writes are serialized per root. */
  schedule(rootID: string, state: RootState): void
  /** Wait for the queued metadata writes (cleanup barrier). */
  flush(): Promise<void>
}

/**
 * Publishes the loop snapshot into the root session metadata
 * (`metadata["orchestrator.uni"]`), merging with existing metadata. Both calls
 * are bounded (500 ms); a missing pair of session methods or a metadata failure
 * is reported once and the guard keeps working from memory and the journal.
 */
export function createMetadataPublisher(session: MetadataSession | undefined, warn: Warn): MetadataPublisher {
  let failed = false
  let warned = false
  const chains = new Map<string, Promise<void>>()

  const warnMetadata = (message: string): void => {
    failed = true
    if (warned) return
    warned = true
    warn(message)
  }

  const persistMetadata = async (rootID: string, state: RootState): Promise<void> => {
    if (failed) return
    const get = session?.get
    const update = session?.update
    if (typeof get !== "function" || typeof update !== "function") {
      warnMetadata("protocol guard: session.get/session.update is unavailable; the loop snapshot stops at the journal")
      return
    }
    try {
      const info = (await bounded(
        (get as (input: { sessionID: string }) => Promise<unknown>).call(session, { sessionID: rootID }),
        500,
      )) as { readonly metadata?: unknown } | undefined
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
        Promise.resolve(
          (update as (input: { sessionID: string; metadata: Record<string, unknown> }) => Promise<unknown>).call(
            session,
            { sessionID: rootID, metadata: { ...existing, [PROTOCOL_METADATA_KEY]: value } },
          ),
        ),
        500,
      )
    } catch (error) {
      warnMetadata(`protocol guard: cannot persist the loop snapshot in session metadata: ${errorMessage(error)}`)
    }
  }

  return {
    schedule: (rootID: string, state: RootState): void => {
      if (failed) return
      const signature = metadataSignature(state)
      if (signature === state.metadataSignature) return
      state.metadataSignature = signature
      const previous = chains.get(rootID) ?? Promise.resolve()
      const next = previous
        .catch(() => undefined)
        .then(() => persistMetadata(rootID, state))
        .catch(() => undefined)
      chains.set(rootID, next)
      void next.finally(() => {
        if (chains.get(rootID) === next) chains.delete(rootID)
      })
    },
    flush: async (): Promise<void> => {
      await Promise.allSettled([...chains.values()])
    },
  }
}
