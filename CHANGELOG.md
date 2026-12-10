# Changelog

All notable changes to this kit are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow the
repository's pre-1.0 rule (a breaking change bumps the minor version).

## [0.10.0] - 2026-12-09

The plugin-hardening series ships as `0.10.0` (npm, tags and GitHub Releases).
Live OpenCode smoke against the final HEAD is outstanding and is **not** part of
the 0.10.0 verification (see `risks-p0-cost.md`); the released tree is verified
by the deterministic stand (`bun tools/kit-verify.ts`) and the test suite.
Rounds 1–5 of the plugin-hardening review are included; R3–R5 cover
session-index, scan and degraded-artifact hardening plus the acceptance
cleanups.

### Added

- `sessionGuard.hardStopMode: "note" | "block" | "handoff"` with a
  `tool.execute.before` policy that keeps `orch_uni.*`, `question` and
  artifact-path writes available for a handoff.
- Artifact allowlist shared with the write guard (`reports/**`,
  `docs/planning/**/*.md`, `audit-*` locations, root `case-*`/`risks-*`/
  `handoff-*`/`decisions-*`/`state.md`).
- `toolOutputGuard.maxCharsPerSession` / `sessionMode: "note" | "stop"`, session
  output notes, per-tool output/input counters, protected-tool advisories and
  capped-output read-back detection.
- `sessionGuard.autoCompact` (opt-in host compaction request) and
  `costGuard` cold-miss telemetry; `auditBudget` soft tool-call warning.
- `tools.orch_uni.sessions` pagination fields (`partial`, `truncated`, `next`,
  `limits`) and an additive `cursor` input to resume a truncated page.
- Bounded map accounting in `session_stats.limits.memory`
  (`loadedSessions`/`maxLoadedSessions`, `sessionDirectories`/
  `maxSessionDirectories`).
- `CHANGELOG.md`, `docs/en/migration.md`, `docs/ru/migration.md`.

### Changed

- Session counters persist a `v2` document; `sessionOutputStop`,
  `toolOutputChars`, `sessionOutputBlocked`, `toolOutputAdvisories` and
  `stubReads` now survive a reload. A legacy `v1` document still loads and is
  reported `partial: true` (its output subset is not recoverable).
- A hard-stop note no longer claims "tools are blocked" when the host has no
  `tool.execute.before`: it says the host cannot block and the stop is recorded
  (`limits.hardStopEnforced: false`).
- Path-bearing tools that are not in the known allowlist (for example
  `multiedit`) are treated as write-like under the stop: the path must be an
  artifact path. `apply_patch` is always refused (its destination is inside the
  patch text); use `write` for the handoff.
- `hardStopUnknown` counts only decisions made while the hard stop is armed; an
  output stop no longer inflates it.
- An unreachable/moved-session location lookup falls back to the setup directory;
  an absolute artifact path is then accepted by shape and counted in
  `hardStopUnknown` (fail-open), while a non-artifact absolute path stays denied.
- `validate_report.max_bytes` caps inline `text` as well as a file read
  (`E_LIMIT_BYTES`); `snapshot.timeout_ms` is clamped to `2^31-1` instead of
  aborting instantly on huge values.
- Session ids are percent-encoded into storage keys (session state and event
  journal), so `../` and path separators cannot leave the plugin namespace.
- Mandatory `lines_checked` coverage in `invariant/v1` reports matches exact
  labels or keyword prefixes at a word boundary, not arbitrary substrings.
- Stable timer bounds for host calls: setup/tool waits answer a typed
  `E_TIMEOUT`/partial instead of hanging; the event consumer never awaits
  storage.

### Fixed

- A hung `storage.get/set/remove` no longer stops the event stream of other
  sessions; cleanup flushes stay bounded.
- Concurrent persisted writes merge with max/OR under a per-key lock; a stale
  second instance cannot reset `budgetStop`, and an unrepaired cross-process
  conflict is marked `partial`.
- A `session.deleted` racing an in-flight load no longer resurrects counters; a
  re-created session starts clean.
- A late index event after cleanup is not written; a malformed `session.list`
  answer is a typed `E_INTERNAL`, never `authoritative: true, count: 0`.
- `loadedSessions` and the session-directory cache are bounded; incremental
  per-root write counters replace the O(N) scan.
- Stale same-PID temp roots are removed by the setup sweep; the write guard
  handles Windows trailing-dot names and macOS case folding.
- A session id with an unpaired surrogate code unit is encoded as `%uXXXX`
  instead of the shared U+FFFD replacement byte, so such ids no longer address
  the same persisted state/journal key.

### Known release-tree drift

- The historical `v0.10.0` tag tree (and the npm tarball built from it)
  predates the release commit: its `package.json` is 0.1.0 and its README still
  names 0.5.1. The working tree at HEAD is the corrected 0.10.0 tree; history is
  not rewritten. `bun tools/release-truth.ts --release` now reads the tag tree
  with `git show` and reports the mismatch, while the default HEAD check
  verifies the working tree. Later tags are checked against their own tree.

### Not verified

- Live OpenCode smoke: `tool.execute.before` refusal, `ctx.session.compact`,
  `ctx.mcp.list()`, moved-session `session.get`, long-lived 2990-session runs.
- macOS/APFS behaviour, Windows reserved names/ADS/8.3.
- Cross-process counter writes remain best-effort (no compare-and-swap in the
  storage API); treat multi-process counters as diagnostic unless
  `partial: false`.
- Output metrics/advisories/stub-reads per-tool breakdown are instance-scoped;
  only the scalars listed above persist.
