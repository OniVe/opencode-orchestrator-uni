/**
 * tools — registration of the kit's deterministic, read-only audit tools.
 *
 * `registerAuditTools(ctx)` publishes five core tools in the `orch_uni`
 * namespace (canonical calls `tools.orch_uni.validate_report`,
 * `tools.orch_uni.context_lint`, `tools.orch_uni.snapshot`,
 * `tools.orch_uni.sessions`, `tools.orch_uni.session_stats`), a sixth
 * discovery tool `tools.orch_uni.list_tools`, and one flat compatibility alias
 * `orch_uni_validate_report`. The alias exists only because older prompts and
 * docs named the validator as `orch_uni_validate_report`; its live-host
 * registration is `not_verified` (the unit harness registers it, the packaged
 * host has not been observed), so every prompt uses the canonical dot form.
 *
 * - `validate_report` — extract the SGR JSON block of an agent report, resolve
 *   its schema, validate it and report prompt-level warnings;
 * - `context_lint` — deterministic, read-only checks for AGENTS.md/SPEC.md/CLAUDE.md:
 *   budget, vague phrases, duplicates, broken relative links, placeholders,
 *   dates in the first lines, required sections;
 * - `snapshot` — deterministic revision of a directory tree (per-file sha256 +
 *   aggregate hash) for "the state the verdict was fixed on";
 * - `sessions` — child sessions of a session (agent, model, cost, tokens, time),
 *   read through the plugin's session API only;
 * - `session_stats` — the session-protocol counters and limits of one session,
 *   including the hard-stop mode, blocked-call counter, estimate partiality,
 *   persisted cross-instance counters and the persisted protocol journal;
 * - `list_tools` — the canonical call of every tool and, for
 *   `validate_report`, the schema ids with minimal examples.
 *
 * Every tool answers with a JSON text body. Failures are typed (`E_*`) codes in
 * the body rather than thrown tool errors, so an agent can branch on the code.
 * All are read-only: they never write to the workspace or the config; the only
 * state kept is the plugin-scoped session index (`sessions`) and the protocol
 * journal read by `session_stats`, both in `ctx.storage` (see the notes below).
 * `validate_report` and `snapshot` are confined to the location directory by
 * default (`E_OUT_OF_ROOT`); `allowOutside: true` is the explicit per-call
 * opt-out, and `validate_report` also caps the report file (`max_bytes`, 2 MB).
 */

export type { ValidationCode } from "./report-schema"
export * from "./tools/catalog"
export * from "./tools/files"
export { registerAuditTools } from "./tools/register"
export * from "./tools/schema-registry"
export * from "./tools/session-format"
export * from "./tools/session-index"
export * from "./tools/types"
