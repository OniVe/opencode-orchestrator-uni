# Case: release audit — runtime mode switch, Desktop UI, additive mode semantics and Team tasks panel (0.19.0 candidate)

- Mode: release audit with fixes (owner: «релиз с аудитом»; scope extended by owner: «Хочу в UI видеть работу team (задачи)»)
- Final candidate: code `84c73d62158da2f72a984aa86e246f6e449ee99b` (tree `36db7d463f8ba7df2f406dade89495451dcef2b0`), docs commit `15e685b48288e28305f03e1938f1728ac4ba1639` (tree `51228955c2f40663548beb4403c71d0fc610f755`)
- Base: `b11234b4578f63f5b6bfb40f2344e4daafb61225` (`v0.18.0`, `origin/main`)
- Commits under audit: `9656157` (runtime mode switch + `/uni` + RPC + Desktop GUI), `38bb798` (additive semantics: light keeps orchestrator kit), `a098066` (Team tasks Desktop panel + `getTeam`/`teamChanged` + stale CHANGELOG fix), `60dc475` (round-2 audit fixes), `46e5b07` (round-3 fixes), `6f28159` (round-4 fixes), `df121e1` (plan status), `84c73d6` (redteam round-5 R1/R2/R4 fixes), `15e685b` (plan status 1184)
- Snapshot aggregates (excluding audit artifacts in `reports/`):
  - X0 `38bb798`: `0e23b77e58d4775fc70655843d03aad0df8a6bd608f54bb752d05ec8ab2a09c4` (512 files)
  - X1 `a098066`: `556574978f57dac092b589fce7b68a8056b3e6377863d6facb65f0d08f25bb58` (513 files)
  - X2 `60dc475`: `0319af62931c3c5ed340146e3625c9a2e391793aa804d3d6d32fcd7a91de0b8d` (513 files)
  - X3 `46e5b07`: `9c0a73b9ea10a7999fd585c8a91f9684cbc95aed4d6db44e747dcdc123f271a8` (513 files)
  - X4 `6f28159`: `8ee40ff4142c0efb4a1f449b45ff8bfd77187188b5beea8fa5aac3e899b9a458` (513 files)
  - Final tree (+docs `df121e1`): `ad0df0cbb552e1c72417bdb5d03023c72d9e1d38f52a41ee2b45da8613bd254d` (513 files)
  - X5 clean archive `84c73d6`/`15e685b` (git archive, no ignored `eval/results`): `6ba2918356a69635752510aabd6e898cc58be31e3985d7cd50a84ce2f2177117` (503 files); earlier working-tree aggregates include 10 gitignored `eval/results/*` not in commits (R3 disclosure); clean `6f28159` archive was `59161c16...` (503 files)
- Diff context (base..X0): `reports/context-b11234b4578f-38bb79811d7f.md` (23 files, truncated); full diff `b11234b..84c73d6` via git.

## Contract and scope

- Owner requests: release with audit; Desktop UI mode switch light/team/full; intuitive semantics where light does not disable orchestrator; Team work (tasks) visible in UI.
- Every mode registers orchestrator kit (9 agents) + reference + model/agents/costPolicy; additive profiles: light = orchestrator without Team/guards; team = + Team core; full = + write/protocol guards + evidence gate.
- Runtime `/uni` + `orchestrator.uni` RPC (`getMode`/`setMode`/`resetMode`, `changed`), per-location persisted override, rollback/concurrency/bounded host calls; Desktop GUI (`./gui-experimental`, contract 1.22, capability `server-rpc`): composer pill, Settings row, Team tasks panel; Team RPC `getTeam` (read-only atomic `boardSnapshot`, limit 100 + total, team_error for storage-unavailable) + `teamChanged` (mutating Team tools only); release truth/docs/tests/packaging.
- Constraints: root writes only artifacts; code/docs/tests via fix-runner; no push until SHIP gates; auditors budget 150 calls; role reports validate against shipped schemas.

## Materials and rounds

- Reports: `factcheck-release-mode.md`, `empiric-release-mode.md`, `invariant-release-mode.md`, `fix-runner-release-mode-{1,2,3,4,5}.md`, `summary-release-mode.md`, `risks-release-mode.md`, plus gate reports `redteam-release-mode.md`, `meta-release-mode.md`.
- Rounds: X0 factcheck ok + stale CHANGELOG; X1 audit (empiric 1 MINOR/3 NIT, invariant 7 MINOR/3 NIT) -> fix-runner-2 `60dc475`; X2 re-audit (empiric M5 reconcile loop; invariant not_ready M12/M14 + M13/M15) -> fix-runner-3 `46e5b07`; X3 re-audit (invariant ready M16/M17 NIT/M18 trade-off; empiric M6/M7/M8) -> fix-runner-4 `6f28159`; X4 final re-audit: empiric ready 0 findings, invariant ready (M18 accepted trade-off); redteam not_ready R1/R2 (task.delay vs task.wait; unbounded /uni synthetic/journal) + R3/R4 NIT -> fix-runner-5 `84c73d6` (R1/R2/R4 closed; tests 1184/40) + root R3 disclosure and plan `15e685b`; redteam re-audit X5: ready, closing_list empty (R5 comment-header NIT accepted, R6 report-hygiene fixed); factcheck X5 ok; empiric and invariant X5 re-audit ready; meta first run gate=fail only on report/acceptance hygiene (closing_list empty), all violations fixed in reports and meta re-run pending.
- Final evidence: `bun test ./test/` 1184/40 (1182 pass, 2 skip, 0 fail); typecheck rc=0; biome rc=0; kit-verify 6/6; pack-smoke OK; release-truth OK; live-mode-smoke rc=0 on OpenCode 2.6.6 and CLI 2.5.1 (light/team/full/reset, getTeam stages, 9 agents); final redteam X5 report: live-mode-smoke rc=0 on 2.6.6/2.5.1, R1–R4 closures verified by independent probes, HTTP SSE changed/teamChanged with location.directory (R5 evidence); clean git archive HEAD snapshot `6ba29183...`/503 files.
- Accepted residual risks/coverage gaps: **all** gaps in `reports/risks-release-mode.md` — M18 trade-off, transitive `tool.transform` 5 s bound, R5 comment NIT, ModeState seq gap, detached `rpc.register`; real Desktop window unlaunched (narrow/mobile, `ServerResponse.error`, icons, `#:schema`), production failure injection, live >100 tasks / two-location isolation, base suite/2 skip tests, post-SHIP publish, meta live-smoke/Desktop/publish limits.
- Gaps from factcheck: plan status updated in `15e685b` (1184/40); final factcheck X5 delta recorded in `reports/factcheck-release-mode.md` (verdict ok).
- Remote state at audit: branch `fix/release-mode-5`; `origin/main` = `b11234b4...`; not pushed. **Released:** reports commit `423fb8a` pushed to `main`; semantic-release created release commit `72c27b7` (`chore(release): 0.19.0 [skip ci]`), tag `v0.19.0`, GitHub Release `v0.19.0`, npm `opencode-orchestrator-uni@0.19.0` dist-tag `latest` (verified `gitHead` `72c27b7`), post-release `release-truth: OK (v0.19.0, release)`. Follow-up docs commit `c05dcc6`: CI/Commitlint/Release all success (Release: no new version, release-truth OK); old CI run 423fb8a failed only via macos runner cancellation after queue; old Commitlint failed on pre-release history line-length (recorded in risks).
