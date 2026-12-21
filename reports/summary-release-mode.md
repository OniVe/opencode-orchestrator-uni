# Release audit summary — runtime modes, Desktop UI, Team tasks panel (0.19.0 candidate)

- Final candidate: HEAD `15e685b48288e28305f03e1938f1728ac4ba1639` (tree `51228955c2f40663548beb4403c71d0fc610f755`), code commit `84c73d62158da2f72a984aa86e246f6e449ee99b` (tree `36db7d463f8ba7df2f406dade89495451dcef2b0`, parent `df121e1`), branch `fix/release-mode-5`, base `b11234b4578f63f5b6bfb40f2344e4daafb61225` (`v0.18.0`, `origin/main`); not pushed; untracked audit reports not in commits.
- Clean git archive HEAD snapshot: `6ba2918356a69635752510aabd6e898cc58be31e3985d7cd50a84ce2f2177117` (503 files; excludes gitignored `eval/results`). Earlier worktree snapshots X4/final included 10 ignored `eval/results/*` (513 files) — R3 disclosure in case/risks/redteam.
- Scope: runtime mode switch `/uni` + RPC + Desktop GUI, additive mode semantics (`light` keeps orchestrator kit: light = orchestrator without Team/guards, team = +Team core, full = +write/protocol guards + evidence gate), Desktop Team tasks panel (`getTeam`/`teamChanged`), release readiness 0.19.0. Owner requested release with audit and Team tasks UI.
- Reports: `reports/case-release-mode.md`, `reports/factcheck-release-mode.md`, `reports/empiric-release-mode.md`, `reports/invariant-release-mode.md`, `reports/fix-runner-release-mode-{1,2,3,4,5}.md`, `reports/redteam-release-mode.md`, `reports/meta-release-mode.md`, `reports/risks-release-mode.md`.

## Final verdicts

| Role | Session | Verdict | Notes |
|---|---|---|---|
| factcheck | `ses_d6856228affeRpUY4HFdOlh7UK` | ok | X0/X1/X4/X5 confirmed; `reports/factcheck-release-mode.md` final X5 |
| empiric | `ses_d6844ba6bffeUf3MUXkIanAa5b` | ready | X5 re-audit: 0 findings; R1/R2/R4/R3 confirmed; 1184/40 tests; live smoke green |
| invariant | `ses_d6844ba6affeiLrCnETHwvrFNv` | ready | X5 re-audit: I1–I15 held except documented M18 NIT trade-off in I3; M1–M17, R1/R2 closed |
| redteam | `ses_d680e42b6ffeYQRrxNNVQV0Cv1` | ready | X5 re-audit: `closing_list: []`; R1–R4 closed; R5 NIT accepted; R6 fixed |
| meta | `ses_d67f86c59ffe0rnTxL1hvoJpAQ` | **pass** (re-run; first run fail only on report/acceptance hygiene) | gate=pass, closing_list=[]; all 9 SGR + summary/case/risks pass; coverage gaps accepted in risks; SHIP allowed |

## MAJOR verification

- **No MAJOR findings were raised in any round (X0–X5)** across `factcheck`, `empiric`, `invariant`, `redteam`; all findings were MINOR/NIT or contract/coverage gaps. MAJOR cross-verification is therefore **not applicable**.
- **Refuted list: empty.** (No findings were refuted; all MINOR/NIT were closed or explicitly accepted.)
- X4 gate redteam R1/R2 were MINOR (not subject to MAJOR verification) and were closed by fix-runner round 5 `84c73d6`; R3/R4 NIT closed; R5 accepted; R6 report hygiene fixed.

## Audit rounds

1. **X0 `38bb798`** — factcheck ok (1 stale CHANGELOG line); owner added Team tasks UI scope; fix-runner-1 `a098066`: Team tasks panel, `getTeam`, `teamChanged`, stale CHANGELOG fix (1137 tests).
2. **X1 `a098066`** — empiric ready (1 MINOR + 3 NIT), invariant ready (7 MINOR + 3 NIT): GUI in-flight `getTeam` event loss, Team error key, read-only `teamChanged` noise, `available:false` conflating light/storage, GUI busy wedge, late storage write after timeout, hung listener/emit/apply/cleanup, non-atomic board, 4× root/member resolution, `event.location.directory`, hidden refresh error, test gaps. Fix-runner-2 `60dc475`; 1155 tests.
3. **X2 `60dc475`** — empiric ready (new M5 reconcile loop), invariant not_ready (M12 reconcile loop/post-dispose writes, M14 remaining unbounded host awaits, M13 partial storage reset, M15 tests). Fix-runner-3 `46e5b07`: one-shot reconcile + disposed guard, bounded initial emit/RPC/cleanup/transform dispose, GUI RPC timeout, reset fail-closed; 1168 tests.
4. **X3 `46e5b07`** — invariant ready (M16/M17 NIT, M18 trade-off); empiric ready (M6/M7 MINOR confirmed, new M8 GUI timeout units 10000 s). Fix-runner-4 `6f28159`: bounded setup transform registration (fail-open ref/agent/command), setMode fail-closed partial storage, GUI timeout seconds=10; 1175 tests; docs commit `df121e1`.
5. **X4 `6f28159` (+docs `df121e1`)** — empiric ready (0 findings), invariant ready (M18 trade-off); live smoke green on OpenCode 2.6.6. Redteam gate not_ready R1/R2 MINOR + R3/R4 NIT.
6. **X5 `84c73d6` (+docs `15e685b`)** — fix-runner-5 closed R1 (`task.wait(0.5)` + 2 tests), R2 (bounded synthetic/journal for `/uni` and all commands + 7 tests), R4 (CHANGELOG wording); root fixed R3 disclosure/clean aggregate and plan `15e685b`; `1184` tests/40 (1182 pass, 2 skip). Re-audits on X5: redteam ready/closing_list empty, factcheck ok, empiric ready, invariant ready; meta first run failed only report/acceptance hygiene — all fixed in reports and meta re-run pending.

## Verification evidence

- `bun test ./test/` -> 1184 tests / 40 files (1182 pass, 2 skip, 0 fail) [redteam/empiric/meta reran independently]
- `bun run typecheck` -> rc=0; `bunx biome check .` -> rc=0 (4 pre-existing warnings/infos)
- `bun tools/kit-verify.ts` -> 6/6 ok (locale-check, release-truth, test, test-count, biome, tsc)
- `bun tools/pack-smoke.ts` -> OK (tarball 119 files/475749 B at X4; includes `gui/plugin.toml`, `gui/init.js`, `gui/locales/{en,ru}.json`, `lib/team/ui-board.ts`, `lib/mode-rpc.ts`; excludes test/reports/docs-planning/eval/lab except `tools/diff-context.ts`)
- `bun tools/release-truth.ts` -> OK (v0.18.0, head)
- `bun tools/live-mode-smoke.ts --model deepseek/deepseek-flash` -> rc=0 on OpenCode 2.6.6 and CLI 2.5.1: `/uni` listed; 9 kit agents live in light; `/uni team`; `setMode full`; `getTeam` light unavailable / team available+disabled / full available / reset unavailable; `light → team → full → light` without restart (root on 2.6.6; redteam on 2.6.6 and 2.5.1; empiric on 2.6.6)
- Redteam independent probes: partial storage fail-closed, rollback, one-shot reconcile, concurrent serialization, hung listener; boardSnapshot 103 tasks/2 deleted -> 100/total 101, storage delta get=1/set=0; GUI contract 1.22 probe (found R1, verified closure); live HTTP SSE `changed`/`teamChanged` with `location.directory`; persistence across process restart; R1 fake-task probe; R2 hung synthetic/journal probes.
- Witness tests (evidence in fix-runner reports): X4 witness tests fail on base `46e5b07` and pass on `6f28159` (`fix-runner-release-mode-4.md`); X5 witness tests fail on base `df121e1` and pass on `84c73d6` (`fix-runner-release-mode-5.md`: R1 1 pass/1 fail -> 2 pass; R2 0 pass/7 fail -> 7 pass).
- Release policy: `release.config.cjs` `{ breaking: true, release: "minor" }` pre-1.0 -> expected `0.19.0`; workflow `release.yml` runs typecheck/lint/test/release-truth/semantic-release/post-release truth. Actual publish is post-SHIP and verified after push.

## Closed findings

- Empiric: E-M1/E-M2/E-M3/E-M4, M5, M6/M17, M7/M16, M8 — closed across rounds 2–5; final X5 findings empty.
- Invariant: M1–M17 closed; R1/R2 closed in X5; M18 (NIT) accepted trade-off; remaining contract gaps accepted in `risks-release-mode.md`.
- Redteam: R1/R2 closed in `84c73d6`; R3 fixed in reports (clean snapshot disclosure); R4 fixed in CHANGELOG; R5 accepted NIT; R6 report hygiene fixed (factcheck/case/risks updated to X5, empiric/invariant reports re-audited at X5).
- Factcheck: stale CHANGELOG line closed; plan updated in `15e685b` (1184/40, Team tasks UI, rounds 1–5, gates).

## Coverage gaps / accepted risks

All coverage gaps and residual risks are enumerated and **accepted** in `reports/risks-release-mode.md`: real Desktop window not launched (incl. narrow/mobile view, `ServerResponse.error`, icons, `#:schema` path); production failure injection not run; live >100 tasks / two-workspace isolation not run; base v0.18.0 suite not rerun; 2 skip tests not run on other OS/tags; actual publish post-SHIP; meta did not rerun live smoke/Desktop/publish; M18 trade-off; transitive `tool.transform` 5 s fail-closed bound; ModeState no seq/epoch; `rpc.register` detached-this reliance; R5 comment NIT.

## Gate status

- Redteam: **ready**, `closing_list: []`.
- Meta: **pass** on re-run (`gate: pass`, `closing_list: []`); first run failed only on report/acceptance hygiene (`closing_list: []`) — all violations fixed in reports, and factcheck/empiric/invariant reports re-audited on X5; all 9 SGR + summary/case/risks pass in meta `reports/meta-release-mode.md`.
- SHIP condition: `meta.gate=pass` ∧ `closing_list` empty/closed ∧ `coverage_gaps` accepted in `reports/risks-release-mode.md` (accepted list complete). SHIP condition satisfied; release procedure executed — see Post-release verification.

## Post-release verification (0.19.0)

- Audit reports commit `423fb8abe212a0540ab3e4f761e92e7f20d35519` (`docs(audit): record 0.19.0 release audit reports`); merged fast-forward into `main` and pushed (`origin/main` b11234b → 423fb8a); Release workflow run `50776468480` **success** (1m15s).
- semantic-release published **0.19.0**: release commit `72c27b7f26e194316f0e29a9d6dec4fcfb81cb35` (`chore(release): 0.19.0 [skip ci]`, CHANGELOG + package.json + package-lock), tag `v0.19.0` → `72c27b7`; GitHub Release `https://github.com/OniVe/opencode-orchestrator-uni/releases/tag/v0.19.0` (published 2026-12-21T10:06:23Z, not draft/prerelease); post-release `release-truth` in workflow: `OK (v0.19.0, release)`.
- npm registry: `opencode-orchestrator-uni@0.19.0` published to dist-tag `latest` with provenance; verified `npm view` → version `0.19.0`, dist-tags `latest: 0.19.0`, `gitHead` `72c27b7f26e194316f0e29a9d6dec4fcfb81cb35`, integrity `sha512-WYg9oYpuPYUzcgw8xV9we+MvhH5SI0J7GnmAqKVTho8U573vdUduYcOJOwpN+pjyTwy3AxKgeDSFhiDlkXYYwg==`. (Registry was still "processing" at 10:06:23Z; confirmed present at ~10:14Z.)
- CI on release reports commit 423fb8a (run `50776468656`): `windows` and `check` success, `macos` runner queued ~15 min then **cancelled** → run conclusion failure (infra queue, not test failure: same macOS job passed on the next run). Commitlint run `50776468412` **failure** on historical pre-release commits (line-length rules, 3 commits in push range b11234b..423fb8a) — history not rewritten after publication. See risks.
- Follow-up docs commit `c05dcc6` (`docs(audit): record 0.19.0 publication and workflow results`): CI run `50778665183` **success** (windows, check, macos all success); Commitlint run `50778665024` **success**; Release run `50778665044` **success** — semantic-release `no relevant changes, so no new version is released`; `release-truth: OK (v0.19.0, head)` and `OK (v0.19.0, release)`; tag `v0.19.0` still → `72c27b7`, npm latest `0.19.0`.
