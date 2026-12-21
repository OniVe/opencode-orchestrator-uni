/**
 * context-notes — cache-friendly delivery of dynamic runtime notes.
 *
 * A host `session.context` payload carries a mutable `system: SystemPart[]` and
 * `messages: Message[]`. Appending a note to `system` changes the provider's
 * system-prompt prefix on every delivery and can invalidate prompt caching of
 * tools, system and conversation history. The host accepts a mid-conversation
 * `role: "system"` message, so notes are appended as one transient tail system
 * message on `messages` instead: `system`, tools and history stay untouched.
 * Only a legacy/malformed host without a `messages` array falls back to the
 * old `system` part push.
 *
 * Leaf module: no imports, so the dependency graph stays acyclic.
 */

/**
 * Append dynamic notes to the request as one tail `role:"system"` message with
 * one text part per note (order preserved). Empty `notes` is a no-op and does
 * not validate `input`. For non-empty notes, falls back to `system` parts only
 * when `messages` is not an array; throws `TypeError` when `input` is
 * null/undefined or has neither a `messages` nor a `system` array.
 */
export function appendContextNotes(input: unknown, notes: readonly string[]): void {
  if (notes.length === 0) return
  const payload = input as { messages?: unknown; system?: unknown } | null | undefined
  if (payload === null || payload === undefined) {
    throw new TypeError("context hook input has neither messages nor system array")
  }
  if (Array.isArray(payload.messages)) {
    payload.messages.push({
      role: "system",
      content: notes.map((text) => ({ type: "text", text })),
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
