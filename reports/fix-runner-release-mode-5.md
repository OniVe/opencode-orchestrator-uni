# Fix-runner release-mode-5 — close redteam gate findings R1, R2, R4

- Session: `ses_d6802506affepoFeV3Jx8beoT9`
- Commit: `84c73d62158da2f72a984aa86e246f6e449ee99b` (branch `fix/release-mode-5`, tree `36db7d463f8ba7df2f406dade89495451dcef2b0`, base `df121e1da8841605ae1376f0d2c5319e7172f343`); root docs commit `15e685b48288e28305f03e1938f1728ac4ba1639`
- Not pushed; `reports/` audit artifacts and `docs/planning/` untouched by fix-runner (root updated plan in `15e685b`).
- Stand: `bun test ./test/` -> 1184 tests / 40 files (1182 pass, 2 skip, 0 fail); `kit-verify` 6/6; `pack-smoke` OK; `typecheck` rc=0; `locale-check` 17/17.
- Closed: R1 (`task.wait(0.5)` + tests), R2 (bounded `/uni` synthetic/journal + tests), R4 (CHANGELOG wording), tests/counts 1184.
- Out of scope note: `tools/live-mode-smoke.ts:18` header claims events verified though script verifies state shapes only (adjacent to R4).

```json
{
  "schema": "fix-runner/v1",
  "round": "release-mode-5",
  "commit": "84c73d62158da2f72a984aa86e246f6e449ee99b",
  "workspace": {
    "branch": "fix/release-mode-5",
    "worktree": "E:/projects/ai/opencode-orchestrator-uni",
    "base_commit": "df121e1da8841605ae1376f0d2c5319e7172f343"
  },
  "results": [
    {
      "id": "R1",
      "status": "closed",
      "change": "gui/init.js:551-552 — Composer.Submitted reload awaits task.wait(0.5) (contract 1.22 Promise, seconds) instead of task.delay(500) (non-thenable TaskHandle, 500 s); fallback without task stays setTimeout 500 ms. test/plugin-mode.test.ts: guiMock exposes Composer.Submitted/triggerSubmitted; +2 tests (witness with global task {spawn, wait, delay}: wait(0.5), deferred getMode, mode and error update, global task restored in finally; fallback no-task 500 ms setTimeout).",
      "before": "base df121e1 + new tests: `bun test ./test/plugin-mode.test.ts -t Composer.Submitted` → 1 pass / 1 fail (waits=[]; task.delay(500) returned TaskHandle and reload ran immediately; fallback test passed).",
      "after": "`bun test ./test/plugin-mode.test.ts -t Composer.Submitted` → 2 pass / 0 fail (85 ms).",
      "proof": "FAIL(base: waits=[] vs [0.5]) → PASS(after): witness run on base before the source edit; rollback of gui/init.js restores the failure.",
      "stand": "baseline: kit-verify 6/6 ok (rc=0) → after: 6/6 ok (rc=0)",
      "tests": "`bun test ./test/plugin-mode.test.ts -t \"Desktop GUI part\"` → 20 pass / 0 fail; full suite 1182 pass / 2 skip / 0 fail."
    },
    {
      "id": "R2",
      "status": "closed",
      "change": "lib/commands.ts:99-153,240-244,305-420 — notifyMode wraps session.synthetic in boundedWait(timeoutMs) (default DEFAULT_BOUNDED_WAIT_MS=1000), warns and swallows timeout; appendCommandFact wraps journal.append for success and skipped facts in /uni, /agents-md, /spec, /handoff, warns and swallows timeout (non-timeout rethrown; skipped path keeps the original command error); existing options.timeoutMs seam reused, default 1000 ms. test/plugin.test.ts +7 tests (hung synthetic; hung journal storage get/set success; hung journal storage get/set fail-closed; /handoff hung journal; /spec failing prompt hung journal).",
      "before": "base df121e1 + new tests: `bun test ./test/plugin.test.ts -t \"R2 bounded command host awaits\"` → 0 pass / 7 fail (outcome.timedOut=true at 500 ms; /uni and journal appends hang).",
      "after": "`bun test ./test/plugin.test.ts -t \"R2 bounded command host awaits\"` → 7 pass / 0 fail (271 ms); hung synthetic leaves mode=team; fail-closed keeps mode=light and rethrows the original error; /handoff prompt still sent; /spec error preserved.",
      "proof": "FAIL(base: all 7 timeout at 500 ms) → PASS(after); rollback of lib/commands.ts restores the hangs.",
      "stand": "baseline: kit-verify 6/6 ok (rc=0) → after: 6/6 ok (rc=0)",
      "tests": "`bun test ./test/plugin.test.ts -t journals` → 2 pass (control: count=1, skipped=true); `-t \"runtime mode switching\"` → 11 pass; full suite 1182 pass / 2 skip / 0 fail."
    },
    {
      "id": "R4",
      "status": "closed",
      "change": "CHANGELOG.md:30 — replaced the false claim (tool/agent/hook/subscription counts verified in unit, integration and the live smoke) with the factual scope: layer counts are verified in unit and integration tests; live tools/live-mode-smoke.ts covers the /api/command names, the nine kit agent ids across switches, the mode states and getTeam availability states. rg found no duplicate of the false claim in docs/README.",
      "before": "`git show df121e1:CHANGELOG.md | rg -n \"counts verified in unit, integration and the live\"` → CHANGELOG.md:30 match (rc=0).",
      "after": "`rg -n \"counts verified in unit, integration and the live\" CHANGELOG.md` → no match (rc=1); new wording at CHANGELOG.md:30; kit-verify release-truth PASS.",
      "proof": "not_applicable: prose correction, no direct test; checked by rg before/after plus release-truth/kit-verify.",
      "stand": "baseline: kit-verify 6/6 ok (rc=0) → after: 6/6 ok (rc=0)",
      "tests": "`bun tools/kit-verify.ts` → PASS release-truth (rc=0); `bun tools/locale-check.ts` → 17/17 ok."
    },
    {
      "id": "tests",
      "status": "closed",
      "change": "test/consistency.test.ts:335 SHIPPED_TEST_COUNT 1175 → 1184; README.md:420 / README.ru.md:432 → 1184 tests in 40 files (1182 pass, 2 skip); +9 tests in test/plugin-mode.test.ts (+2) and test/plugin.test.ts (+7); file count stays 40; README ru/en markdown shape parity intact; docs/planning untouched.",
      "before": "`bun test ./test/` → 1173 pass / 2 skip / 0 fail, 1175 tests across 40 files (baseline df121e1).",
      "after": "`bun test ./test/` → 1182 pass / 2 skip / 0 fail, 1184 tests across 40 files; `bun run typecheck` rc=0; `bunx biome check --write` on changed files rc=0; `bun tools/locale-check.ts` 17/17 ok; `bun tools/pack-smoke.ts` OK; `bun tools/kit-verify.ts` 6/6 ok.",
      "proof": "test-count guard in kit-verify PASS; full suite delta exactly +9 new tests, 0 regressions vs baseline; witness tests FAIL on base / PASS after (R1/R2).",
      "stand": "baseline: kit-verify 6/6 ok (rc=0) → after: 6/6 ok (rc=0)",
      "tests": "baseline 1173 pass / 2 skip / 1175 tests / 40 files → after 1182 pass / 2 skip / 1184 tests / 40 files."
    }
  ],
  "out_of_scope": [
    {
      "note": "Untracked reports/* left untouched; only own files staged/committed.",
      "why_suspicious": "Untracked audit artifacts in shared workspace, not part of closing list."
    },
    {
      "note": "tools/live-mode-smoke.ts:18 header says RPC setMode/resetMode answer the documented state shape and events, but the script verifies state shapes only, not events.",
      "why_suspicious": "Comment/implementation drift adjacent to R4; outside closing list, not changed."
    }
  ]
}
```
