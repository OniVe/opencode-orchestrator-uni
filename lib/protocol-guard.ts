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
 * injected **once per root on the next `context` hook**, as one transient tail
 * `role:"system"` message on `messages` (the `system` parts stay untouched for
 * prefix caching; a host without `messages` falls back to a `system` part); a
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

export * from "./protocol-guard/artifacts"
export type { Warn as ProtocolGuardWarn } from "./protocol-guard/options"
export * from "./protocol-guard/options"
export { createProtocolGuard } from "./protocol-guard/runtime"
export * from "./protocol-guard/state"
