# Fix-runner release-mode-2 — close round-2 audit findings

- Session: `ses_d683c568efferxIR01U2zmcqIG`
- Commit: `60dc475811eeb54d23d7c26ba6721f14fe59f624` (branch `fix/release-mode-2`, tree `d35a7b73420a6cecb59b9838095bb7b1f7195d98`, base `a0980662b6a1e5cf3cfc0a003df4f744e86e3131`)
- Not pushed; `reports/` audit artifacts and `docs/planning/` untouched.
- Stand: `bun test ./test/` -> 1155 tests / 40 files (1153 pass, 2 skip, 0 fail); `kit-verify` 6/6; `pack-smoke` OK; `typecheck` rc=0; Biome rc=0.
- Closed: I-M2, I-M3, I-M4+I-M5, I-M6+E-M4, I-M5/E-M3, maxLength sessionID, I-M1, E-M1, I-M7, I-M8, I-M10, E-M2/I-M9, docs/tests/counts.

```json
{
  "schema": "fix-runner/v1",
  "round": "release-mode-2",
  "commit": "60dc475811eeb54d23d7c26ba6721f14fe59f624",
  "sessionID": "ses_d683c568efferxIR01U2zmcqIG",
  "workspace": {
    "branch": "fix/release-mode-2",
    "worktree": "E:/projects/ai/opencode-orchestrator-uni",
    "base_commit": "a0980662b6a1e5cf3cfc0a003df4f744e86e3131"
  },
  "results": [
    {
      "id": "I-M2",
      "status": "closed",
      "change": "lib/mode-controller.ts:119-159 — boundedPersist re-applies the logical persisted choice via serialize after a timed-out set/remove settles late; storageWrite/storageRemove use it",
      "before": "base a098066: plugin-mode -t 'timed-out storage' → 2 fail (late set leaves key; late remove deletes stored choice); -t 'late write from a timed-out switch' → fail (team overwrote full)",
      "after": "new tests pass: late set compensated, late remove restored, later successful choice preserved",
      "proof": "base tests FAIL → after PASS; control: existing timeout/storage-fail/rollback tests stay green",
      "stand": "baseline 6/6 ok (1137 tests: 1135 pass, 2 skip) → after 6/6 ok (1155 tests: 1153 pass, 2 skip)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail (1155 tests, 40 files); bun run typecheck rc=0; bunx biome check (changed) rc=0"
    },
    {
      "id": "I-M3",
      "status": "closed",
      "change": "lib/mode-controller.ts:45,67,94-199,292 — listener bounded by timeoutMs; apply/cleanup bounded by layerTimeoutMs (default max(timeoutMs,5000)); late apply cleanup runs on settle with warn; index.ts:717-760 bounds emitTeamChanged with warn",
      "before": "base: plugin-mode -t 'never-resolving change listener' → FAIL (timeout 1500ms); -t 'hung layer apply' → HANG (rc=124, killed at 6s); -t 'hung layer cleanups' → FAIL (timeout 2000ms); plugin.test -t 'hung teamChanged emit' --timeout 1500 → FAIL timeout",
      "after": "PASS: hung listener/apply/cleanup/emit do not block; late apply cleanup invoked and failure warned; tool result intact",
      "proof": "base tests FAIL/HANG → after PASS; control: existing apply-fail rollback and disposal-order tests pass",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail; typecheck rc=0; biome rc=0"
    },
    {
      "id": "I-M4+I-M5",
      "status": "closed",
      "change": "lib/team/service.ts:116-125,159,290,914-940 — TeamBoardSnapshot + boardSnapshot (one callerOf, one ledger.read; limit/total; counts all statuses, telemetry, members current; disabled keeps counts/telemetry/members); ui-board.ts:204-258 maps one snapshot; TeamService stubs updated",
      "before": "base: plugin-mode -t 'buildTeamBoard' → 3 fail; team-service -t 'board snapshot' → 2 fail (service.boardSnapshot is not a function)",
      "after": "PASS: storage.get counted exactly once per snapshot; limit/total and disabled snapshot consistent; stubs updated",
      "proof": "base tests FAIL → after PASS; control: board JSON schema and mapping fallbacks unchanged",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "I-M6+E-M4",
      "status": "closed",
      "change": "lib/team/ui-board.ts:204-213 — service undefined (light) → emptyTeamBoard(); active service unavailable → throw 'team service is unavailable: plugin storage is missing' (RPC team_error); GUI shows error; locales/docs clarify available:false",
      "before": "base: plugin.test -t 'team mode without plugin storage' → FAIL (returned available:false board); plugin-mode buildTeamBoard -t → FAIL (resolved empty instead of reject)",
      "after": "PASS: team mode without storage getTeam → team_error; team tools → TEAM_UNAVAILABLE; light still returns emptyTeamBoard",
      "proof": "base tests FAIL → after PASS; control: light getTeam empty board unchanged",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "I-M5/E-M3",
      "status": "closed",
      "change": "index.ts:717-760 — teamChanged only for ok:true mutating tools (team_task_create, team_task_update, send_message, wait_agent; team_mode only when enabled defined); read-only and interrupt_agent emit nothing; mode-rpc comment/docs/CHANGELOG updated",
      "before": "base: plugin.test -t 'teamChanged is emitted only after successful mutating Team tools' → FAIL (6 events, expected 1)",
      "after": "PASS: read-only tools emit 0; mutating tools emit on ok:true; failed calls emit 0",
      "proof": "base test FAIL → after PASS; control: existing getTeam/teamChanged flow test remains green",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "maxLength-sessionID",
      "status": "closed",
      "change": "lib/mode-rpc.ts:46,176-189 + lib/team/ui-board.ts:182-192,209 — input schema minLength:1/maxLength:512 and handler/builder validation returning team_error",
      "before": "base: plugin-mode -t 'contract exposes getMode/getTeam' → FAIL (schema missing minLength/maxLength); buildTeamBoard over-long → FAIL (no 512 check)",
      "after": "PASS: 512-char id accepted; 513/empty/whitespace/non-string rejected; valid ids unchanged",
      "proof": "base tests FAIL → after PASS; control: existing getTeam calls with normal session ids unchanged",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "I-M1",
      "status": "closed",
      "change": "gui/init.js:319-445 — applyMode always clears busy in finally, guards only state/error/loading writes; forced loadMode during busy sets pending and reruns after apply",
      "before": "base: plugin-mode -t 'forced mode reload during an in-flight setMode' → FAIL (forced getMode invalidated request; busy wedged)",
      "after": "PASS: delayed setMode + forced loadMode → busy=false, state updated, pending getMode runs, next setMode calls RPC",
      "proof": "base test FAIL → after PASS; control: existing pill/Settings switch and failure-toast tests pass",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "E-M1",
      "status": "closed",
      "change": "gui/init.js:250-375 — loadTeam/loadMode forced reload during in-flight sets pending and reruns after completion; stale request guard kept",
      "before": "base: -t 'forced mode reload during an in-flight getMode' → FAIL (1 call, expected 2); -t 'forced team reload during an in-flight getTeam' → FAIL (1 call, expected 2)",
      "after": "PASS: deferred getTeam/getMode + forced event → calls>1 and fresh board/state shown",
      "proof": "base tests FAIL → after PASS; control: single load and non-forced cached load behavior unchanged",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "I-M7",
      "status": "closed",
      "change": "gui/init.js:132-142,452,485 — eventDirectory reads event.directory ?? event.location.directory for changed and teamChanged",
      "before": "base: plugin-mode -t 'event.location.directory' → FAIL (dirB stayed team; location envelope ignored)",
      "after": "PASS: location.directory updates only matching workspace pill/team board; both envelopes supported; missing-directory fallback intact",
      "proof": "base test FAIL → after PASS; control: existing event.directory and no-directory teamChanged tests pass",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "I-M8",
      "status": "closed",
      "change": "gui/init.js:630,673-684,708 — Settings renders cached mode error (status-danger); Team panel shows error banner over cached board / disabled / unavailable hints",
      "before": "base: -t 'refresh failure stays visible' → FAIL (mode refresh error hidden over cached state)",
      "after": "PASS: failed refresh shows status-danger error while cached state and board tasks stay visible",
      "proof": "base test FAIL → after PASS; control: existing no-board error rendering test passes",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "I-M10",
      "status": "closed",
      "change": "gui/init.js:36-130 — unwrapModeState depth cap (level>4 like unwrapTeamBoard); sanitizeTask/sanitizeTeamBoard drops malformed tasks and normalizes rendered fields",
      "before": "base: -t 'deep envelopes and malformed task' → FAIL (deep mode envelope parsed instead of rejected)",
      "after": "PASS: 50-deep envelope rejected without crash; null/broken tasks skipped, valid task renders",
      "proof": "base test FAIL → after PASS; control: normal mode payload and valid task rendering tests pass",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "E-M2/I-M9",
      "status": "closed",
      "change": "gui/locales/en.json,ru.json (+error.teamUnavailable with key parity); gui/init.js:355,359,669 — Team load/panel fallback uses error.teamUnavailable; error.unavailable kept for mode",
      "before": "base: -t 'Team-specific locale key' → FAIL (Team fallback text missing)",
      "after": "PASS: Team RPC failure without message shows error.teamUnavailable; mode key unchanged; locale parity test passes",
      "proof": "base test FAIL → after PASS; control: mode error.unavailable rendering test passes",
      "stand": "baseline 6/6 ok (1137 tests) → after 6/6 ok (1155 tests)",
      "tests": "bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    },
    {
      "id": "M11-docs-tests-count",
      "status": "closed",
      "change": "README.md/README.ru.md, docs/en/reference.md, docs/ru/reference.md, CHANGELOG.md, test/consistency.test.ts:335 — mutating teamChanged wording, available:false vs team_error, shipped count 1155/40 files",
      "before": "baseline kit-verify 6/6 with 1137 tests/40 files; docs said 'after successful Team tool calls' and conflated available:false with unavailable storage",
      "after": "kit-verify 6/6 (1155 tests/40 files); docs/locale/translation parity tests pass; pack-smoke OK",
      "proof": "test-count guard compares READMEs with bun test summary; consistency SHIPPED_TEST_COUNT=1155; locale-check 6/6",
      "stand": "baseline 6/6 ok (1137 tests: 1135 pass, 2 skip) → after 6/6 ok (1155 tests: 1153 pass, 2 skip)",
      "tests": "bun tools/kit-verify.ts → 6/6 ok; bun tools/pack-smoke.ts → OK; bun test ./test/ → 1153 pass, 2 skip, 0 fail"
    }
  ],
  "out_of_scope": []
}
```
