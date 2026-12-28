/**
 * context-notes — cache-friendly delivery of dynamic runtime notes.
 *
 * A host `session.context` payload carries a mutable `system: SystemPart[]` and
 * `messages: Message[]`. Appending a note to `system` changes the provider's
 * system-prompt prefix on every delivery and can invalidate prompt caching of
 * tools, system and conversation history. The host accepts a mid-conversation
 * `role: "system"` message, so notes are appended as one transient tail system
 * message on `messages` instead: `system`, tools and history stay untouched.
 * The tail message carries message-level metadata
 * `{ "orchestrator.uni": "context-note" }`; a second delivery on the same
 * request (for example the session-budget and protocol-guard hooks) merges its
 * text parts into that marked message instead of pushing another one.
 *
 * The one static note — the Team coordination protocol (locale/mode only, no
 * session or task ids) — is the exception: in `team`/`full` it is appended as
 * the last `system` text part via `appendSystemNote`, so it joins the cached
 * tools+system prefix (the host auto cache policy covers the last `system`
 * part) and is paid once per session instead of on every request. A host
 * without a mutable `system` array falls back to the transient tail.
 *
 * Before appending, the last persisted message (skipping trailing marked
 * transient notes) is cloned with an ephemeral `CacheHint` on its last text
 * part (or its last content part when it has no text). Inline-hint providers
 * spend one of the host's four auto-cache breakpoints on the persisted
 * conversation prefix instead of the transient note that is gone on the next
 * request. A persisted message with an existing cache hint is left unchanged;
 * the hint replacement runs before the merge/push, so a frozen `messages` array
 * throws before any state changes. Only a legacy/malformed host without a
 * `messages` array falls back to the old `system` part push (no metadata, no
 * cache hint).
 *
 * Leaf module: no imports, so the dependency graph stays acyclic.
 */

/** Message-level metadata key marking a transient context-note message. */
export const CONTEXT_NOTE_METADATA_KEY = "orchestrator.uni"
/** Message-level metadata value marking a transient context-note message. */
export const CONTEXT_NOTE_METADATA_VALUE = "context-note"

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined
}

/** True for our metadata-marked transient tail note (`role:"system"`). */
function isContextNote(message: unknown): boolean {
  const record = asRecord(message)
  if (record === undefined || record.role !== "system") return false
  const metadata = asRecord(record.metadata)
  return metadata !== undefined && metadata[CONTEXT_NOTE_METADATA_KEY] === CONTEXT_NOTE_METADATA_VALUE
}

function withEphemeralCache(part: unknown): Record<string, unknown> {
  return { ...(asRecord(part) ?? {}), cache: { type: "ephemeral" } }
}

/**
 * Clone the last persisted message (skipping all trailing marked transient
 * notes) with an ephemeral `CacheHint` on its last text part, or on its last
 * content part when it has no text. Leaves the message unchanged when it has
 * empty content or any content part that already carries `cache !== undefined`.
 */
function hintLastPersistedMessage(messages: unknown[]): void {
  let index = messages.length - 1
  while (index >= 0 && isContextNote(messages[index])) index -= 1
  if (index < 0) return
  const message = asRecord(messages[index])
  if (message === undefined) return
  const content = message.content
  if (!Array.isArray(content) || content.length === 0) return
  if (content.some((part) => asRecord(part)?.cache !== undefined)) return
  let markIndex = content.length - 1
  for (let i = content.length - 1; i >= 0; i -= 1) {
    if (asRecord(content[i])?.type === "text") {
      markIndex = i
      break
    }
  }
  const nextContent = content.map((part, i) => (i === markIndex ? withEphemeralCache(part) : part))
  // Replace the entry instead of mutating the message/content: the host's
  // original history objects stay untouched for the caller.
  messages[index] = { ...message, content: nextContent }
}

/**
 * Append dynamic notes to the request as one merged metadata-marked tail
 * `role:"system"` message with one text part per note (order preserved),
 * anchoring the persisted conversation prefix with an ephemeral cache hint.
 * Empty `notes` is a no-op and does not validate `input`. For non-empty notes,
 * falls back to `system` parts only when `messages` is not an array; throws
 * `TypeError` when `input` is null/undefined or has neither a `messages` nor a
 * `system` array.
 */
export function appendContextNotes(input: unknown, notes: readonly string[]): void {
  if (notes.length === 0) return
  const payload = input as { messages?: unknown; system?: unknown } | null | undefined
  if (payload === null || payload === undefined) {
    throw new TypeError("context hook input has neither messages nor system array")
  }
  if (Array.isArray(payload.messages)) {
    const messages = payload.messages as unknown[]
    // Anchor the persisted prefix first: on a frozen `messages` array the
    // assignment inside throws before any note state changes, so the caller's
    // pending flags stay intact. If the later merge/push throws (an immutable
    // tail), the metadata-only hint is harmless and the caller retries.
    hintLastPersistedMessage(messages)
    const parts = notes.map((text) => ({ type: "text", text }))
    const lastIndex = messages.length - 1
    const tail = lastIndex >= 0 ? asRecord(messages[lastIndex]) : undefined
    if (tail !== undefined && isContextNote(tail) && Array.isArray(tail.content)) {
      messages[lastIndex] = { ...tail, content: [...tail.content, ...parts] }
      return
    }
    messages.push({
      role: "system",
      content: parts,
      metadata: { [CONTEXT_NOTE_METADATA_KEY]: CONTEXT_NOTE_METADATA_VALUE },
    })
    return
  }
  if (Array.isArray(payload.system)) {
    const system = payload.system as { type: "text"; text: string }[]
    system.push(...notes.map((text) => ({ type: "text" as const, text })))
    return
  }
  throw new TypeError("context hook input has neither messages nor system array")
}

/**
 * Append one static note as a text part at the end of the host `system` array
 * (the cached system-prompt prefix), returning `true`. Idempotent: when the
 * last `system` part is already `{ type: "text", text: note }`, nothing is
 * pushed and `true` is returned. Falls back to
 * `appendContextNotes(input, [note])` (transient tail message) and returns
 * `false` when `system` is not an array or is immutable (`push` throws, for
 * example a frozen array). Exceptions from the fallback (null input, no
 * `messages`/`system` arrays) propagate to the caller. Dynamic runtime notes
 * never use this helper, so `appendContextNotes` semantics stay unchanged.
 */
export function appendSystemNote(input: unknown, note: string): boolean {
  const payload = input as { system?: unknown } | null | undefined
  if (payload !== null && payload !== undefined && Array.isArray(payload.system)) {
    const system = payload.system as { type?: unknown; text?: unknown }[]
    try {
      const last = system[system.length - 1]
      if (last !== null && typeof last === "object" && last.type === "text" && last.text === note) return true
      ;(payload.system as { type: "text"; text: string }[]).push({ type: "text", text: note })
      return true
    } catch {
      // Frozen/immutable system array: fall through to the transient tail.
    }
  }
  appendContextNotes(payload, [note])
  return false
}
