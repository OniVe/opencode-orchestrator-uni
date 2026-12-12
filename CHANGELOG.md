## [0.12.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.12.0...v0.12.1) (2026-12-12)


### Bug Fixes

* **round-10:** parse banner password last-wins, exact env auth ([64edbcc](https://github.com/OniVe/opencode-orchestrator-uni/commit/64edbcc2e467000b6f6164071e229056d9d26ec6))
* **round-11:** keep generic redaction with exact and prefer digit banner ([e2f0254](https://github.com/OniVe/opencode-orchestrator-uni/commit/e2f025467d925f9e2fa0c09777aa600a310fe8dc))
* **round-12:** treat signal-terminated processes as exited ([8dacb12](https://github.com/OniVe/opencode-orchestrator-uni/commit/8dacb12191164b878adcbfe73385695ee512a208))
* **round-1:** reset hard stop on confirmed handoff compaction; classify ended events ([f733d83](https://github.com/OniVe/opencode-orchestrator-uni/commit/f733d83519f7f06362697d3b8595de20a3ec3563))
* **round-2:** trust only a self-armed handoff pending; bound notes, document limits ([7868564](https://github.com/OniVe/opencode-orchestrator-uni/commit/7868564f7ef3028b2f37e8b5311cb4bea35bbb18))
* **round-3:** cold-stop note wording, docs cross-refs, live compaction smoke ([cc6085a](https://github.com/OniVe/opencode-orchestrator-uni/commit/cc6085a27f0e7caab1cc54cf53fdef8b2bf896f3))
* **round-4:** scope handoff note to real blocking; harden live smoke ([1390fc2](https://github.com/OniVe/opencode-orchestrator-uni/commit/1390fc2c0200cb259a47417e54479c9786c2d7f2))
* **round-5:** neutral blocked-note clause, redaction/cleanup hardening, RU count regex ([dee130c](https://github.com/OniVe/opencode-orchestrator-uni/commit/dee130cf8f81f957057dd356bb71c3e6afdd4658))
* **round-6:** skip kill for exited processes, narrow secret redaction ([ebbe3e7](https://github.com/OniVe/opencode-orchestrator-uni/commit/ebbe3e7b15e245793f72fb6a1bb079580dccfd26))
* **round-7:** treat an exited root as stopped, tighten redaction and PID polling ([3a2bc53](https://github.com/OniVe/opencode-orchestrator-uni/commit/3a2bc53e2ca47d88795de87d0346a89ce0963113))
* **round-8:** redact short base64 and preserve safe prose ([507db14](https://github.com/OniVe/opencode-orchestrator-uni/commit/507db145a6fc338c5c45493f8383aa526ccf2da0))
* **round-9:** exact banner password and targeted base64 redaction ([04306b0](https://github.com/OniVe/opencode-orchestrator-uni/commit/04306b09f625bdc3737a9cf0642148d37b96a71a))

# [0.12.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.11.1...v0.12.0) (2026-12-11)


### Features

* **session:** carry a fresh handoff into compaction ([f0fba00](https://github.com/OniVe/opencode-orchestrator-uni/commit/f0fba00dbd98a96458f3990a0b75032f9c16a7de))

## [0.11.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.11.0...v0.11.1) (2026-12-10)


### Bug Fixes

* **package:** exclude planning docs from the npm tarball ([275b97b](https://github.com/OniVe/opencode-orchestrator-uni/commit/275b97bb401c2aef98d570db451ac483b97bc086))
* **release:** accept semantic-release H1 changelog sections ([c988525](https://github.com/OniVe/opencode-orchestrator-uni/commit/c988525fa50fa063653aa34ff455988b3db5a463))

# [0.11.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.10.0...v0.11.0) (2026-12-10)


### Bug Fixes

* close M2/M12/N1/N2 (gate coverage, prompt margin, hard-stop location, invariant keyword) ([162348b](https://github.com/OniVe/opencode-orchestrator-uni/commit/162348bb22a1a1795d4053de67180d7b7b889540))
* **eval:** isolate the sandbox from the global plugin ([5a5b2e3](https://github.com/OniVe/opencode-orchestrator-uni/commit/5a5b2e35f29da37cab44ad8789841111ecae398b))
* **gate:** test the --gate completeness+coverage scope used by run.ts ([34ac1a9](https://github.com/OniVe/opencode-orchestrator-uni/commit/34ac1a95e81c538325eff0b610a221a5e6e08a24))
* **guard:** harden the realpath write guard and report validator ([4fc8c6c](https://github.com/OniVe/opencode-orchestrator-uni/commit/4fc8c6ca1f59622c2ec0d00df27def558854207d))
* **p0-trust-r1:** bound validator errors, gate completeness, release truth and realpath guards ([f0b584d](https://github.com/OniVe/opencode-orchestrator-uni/commit/f0b584d8d92b2d55b7ad2d93eef99ab5e761f355))
* **p0-trust-r2:** align docs and eval provenance with prompt/path guards ([5968ce9](https://github.com/OniVe/opencode-orchestrator-uni/commit/5968ce9688cfbdb8570528d79bba58b1b75d77dc))
* **p0-trust-r3:** add stale provenance opt-in for historical eval baselines ([6bfc719](https://github.com/OniVe/opencode-orchestrator-uni/commit/6bfc719aab0b45eaccc00ec5821a743377899d25))
* **p0-trust-r5:** close N3/N4/N5, add test-count guard and tighten prompt margin ([776111f](https://github.com/OniVe/opencode-orchestrator-uni/commit/776111fbef85cf764b63d953f9dabf27edff3e40))
* **p0-trust-r6:** accept 8.3 short output roots and sync docs ([7d544e2](https://github.com/OniVe/opencode-orchestrator-uni/commit/7d544e2e7a5ff1543ea07c8c07c9a1c4744978ee))
* **release:** sync 0.10.0 truth and gate releases deterministically ([3107650](https://github.com/OniVe/opencode-orchestrator-uni/commit/31076506c1b95d8d1ce467674ab4ae951672ac67))
* **w6a:** live smoke, eval gate and provenance ([1ae57aa](https://github.com/OniVe/opencode-orchestrator-uni/commit/1ae57aa604b0b87c5a6925edd8d34e635d2b8c75))
* **w7:** diet prompt budgets and add the budget test ([e94b847](https://github.com/OniVe/opencode-orchestrator-uni/commit/e94b84795ad4f7477153199b147142d001d46a6e))
* **w8a:** shared artifact-path contract, util helpers and typed plugin options ([5151706](https://github.com/OniVe/opencode-orchestrator-uni/commit/5151706c92c271f34beb78dca8542327a182177c))


### Features

* **eval:** add merge-intervals oracle case and --repeats aggregation ([09565a0](https://github.com/OniVe/opencode-orchestrator-uni/commit/09565a00ba1975fe4d22ba11e94ed692ccfcea90))
* **session-budget:** aggregate the hard stop over the root+descendants slice ([de3036f](https://github.com/OniVe/opencode-orchestrator-uni/commit/de3036f38299ec8b839c02cc663d9d88988f58f0))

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
