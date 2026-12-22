# Migration notes (plugin hardening)

These notes cover the plugin-hardening series (published as v0.10.0) and review
rounds 1–5 (session-index, scan, degraded-artifact and acceptance fixes). npm,
tags and GitHub Releases point at 0.10.0. Live OpenCode smoke on the final HEAD
remains outstanding. For HEAD, `bun tools/live-smoke.ts` is available (rc=2 =
skip); it was not part of the 0.10.0 verification. Everything below is additive
unless marked otherwise; the default configuration keeps the v0.9 behaviour,
except `sessionGuard.scope` (default `"slice"`, see below) and
`toolOutputGuard.maxCharsPerSession` (default `2000000`, see Configuration).

## Configuration

- `sessionGuard.hardStopMode` — `note` (default), `block` or `handoff`.
  `block`/`handoff` register `tool.execute.before`; a host without that hook (or
  with a failing registration) degrades to `note` with one warning, and the note
  says the host cannot block tools. `limits.hardStopEnforced` reports the truth.
- `toolOutputGuard.maxCharsPerSession` (default `2000000`; `0` disables) and
  `sessionMode` (`note` default, `stop` opt-in) are independent of
  `sessionGuard`. In the default `note` mode one advisory note is queued when the
  session total crosses the limit and no tool call is blocked. `stop` shares the
  before-hook policy and keeps `orch_uni.*`, `question` and artifact writes
  available.
- `toolOutputGuard.headChars` is still `4000`, `maxChars` `20000`,
  `advisoryChars` `50000`; these values are now pinned by literal tests, so a
  change requires updating the docs and the tests together.
- `sessionGuard.autoCompact` stays off by default; `costGuard`/`auditBudget` are
  warning-only (no request model is rewritten).

## Behaviour changes to expect

- `sessionGuard.scope` now defaults to `"slice"` (a change from v0.9): the hard
  prompt budget sums `promptTokensLast` over the root session and its known
  descendants (at most 64 members per aggregation; a capped slice or counters
  that cannot be proven loaded are reported as `partial`/`unknownMembers`), and
  the hard note plus `block`/`handoff` refusals apply to any member. Set
  `sessionGuard.scope: "session"` to keep the v0.9 per-session accounting.

- Under an armed hard stop (or `sessionMode: "stop"`), any tool that carries a
  path-like input and is not a known allowlisted tool is treated as write-like:
  the path must be an artifact path. This closes the `multiedit` bypass.
  `apply_patch` is always refused — its destination is inside the patch text;
  write the handoff with `write`.
- A write to an artifact path with an absolute destination is accepted when the
  bounded `session.get` location lookup fails (moved/unreadable session), and is
  counted in `hardStopUnknown` (fail-open). A non-artifact absolute path remains
  refused. Relative artifact paths are unaffected.
- `hardStopUnknown` counts only fail-open decisions made while the hard stop
  itself is armed; output-stop decisions never increment it.
- `validate_report.max_bytes` now applies to inline `text` too
  (`E_LIMIT_BYTES`); `snapshot.timeout_ms` above `2^31-1` is clamped instead of
  aborting after ~1 ms.
- `invariant/v1` warnings for uncovered mandatory lines require an exact label or
  a keyword at a word boundary; a substring such as the Russian word for
  "blockages" no longer covers the "process lifecycle" mandatory line.

## Persistence

- The session counter document is now `v2`:
  `sessionOutputStop`, `toolOutputChars`, `sessionOutputBlocked`,
  `toolOutputAdvisories` and `stubReads` survive a reload (max/OR merge). The
  sticky output stop is preserved. Per-tool breakdowns remain instance-scoped.
- A legacy `v1` document still loads; because it has no output subset, the
  counters are reported `partial: true` (never silently zero-complete).
- `session_stats` marks a timed-out counter load with `partial: true` and
  `timeouts: ["session.load"]`; a hung storage no longer presents zeros as a
  complete report.
- Storage keys (`session-state`, `session-journal`) percent-encode the session id
  as one path-safe segment. Real ids (`ses_…`) are unchanged; a hostile id cannot
  escape the prefix.
- Cross-process persisted writes remain best-effort: a per-key lock serializes
  instances of one process, a bounded merge-retry repairs a stale cross-process
  write, and an unrepaired conflict marks the counters `partial`.

## Bounds

- New memory bounds: `maxLoadedSessions` (20 000) and `maxSessionDirectories`
  (2 000), reported in `session_stats.limits.memory`. `maxSessions` (2000),
  `maxMessagesPerSession` (10 000) and `maxDeletedSessions` (10 000) are
  unchanged.
- Setup/tool waits are bounded and answer typed `E_TIMEOUT` or a `partial` body;
  the event consumer never awaits storage, so a hung store cannot stop other
  sessions' events.

## Tools

- `tools.orch_uni.sessions` accepts an additive `cursor` input: pass a
  `next[].cursor` (with that entry's `parentID` as `sessionID`) to resume a
  truncated non-recursive page. `cursor` with `recursive: true` or on an
  index-only build is `E_INPUT`. `next` is a working contract, not diagnostic
  only.
- `session_stats` exposes the effective caps in `limits.memory`, including the
  new loaded-id and directory-cache counters.

## Not verified / release checklist

- Live OpenCode smoke (before-hook refusal, `ctx.session.compact`,
  `ctx.mcp.list()`, moved-session `session.get`, long-lived 2990-session run).
- macOS/APFS, Windows reserved names/ADS/8.3, real 256 MiB snapshot corpus.
- Publishing is done (npm/GitHub Releases 0.10.0); the outstanding release gate
  is the live smoke above.
- The historical `v0.10.0` tag tree (and its npm tarball) is stale: its
  `package.json` is 0.1.0 and its README still names 0.5.1. HEAD is the corrected
  tree and history is not rewritten. `bun tools/release-truth.ts --release`
  checks the tag tree and flags the mismatch; the next release is checked from
  its own tag.
