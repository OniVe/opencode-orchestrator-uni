# Fix-runner release-mode-4 — close round-4 audit leftovers

- Session: `ses_d681afd4effe5mM6n6nMHRyONv`
- Commit: `6f28159ff294b3d5132606a60f36d44abbacd06a` (branch `fix/release-mode-4`, tree `8f31ded27576b4b0411d96924196bb7ab25483af`, base `46e5b07c2d7e60b59a6a04fc059f3abafc012b92`)
- Not pushed; `reports/` audit artifacts and `docs/planning/` untouched.
- Stand: `bun test ./test/` -> 1175 tests / 40 files (1173 pass, 2 skip, 0 fail); `kit-verify` 6/6; `pack-smoke` OK; `typecheck` rc=0; `locale-check` 17/17.
- Closed: M6 (setup transform bounds), M7 (partial storage setMode fail-closed), M8 (GUI timeout seconds=10), M15 (tests/docs/counts).
- Out of scope: `lib/tools/register.ts:66 context.tool.transform(...)` awaited directly without own boundedWait, but transitively bounded by mode-controller layer apply timeout (5 s default).

```json
{
  "schema": "fix-runner/v1",
  "round": "release-mode-4",
  "commit": "6f28159ff294b3d5132606a60f36d44abbacd06a",
  "workspace": {
    "branch": "fix/release-mode-4",
    "worktree": "E:\\projects\\ai\\opencode-orchestrator-uni",
    "base_commit": "46e5b07c2d7e60b59a6a04fc059f3abafc012b92"
  },
  "results": [
    {
      "id": "M6",
      "status": "closed",
      "change": "index.ts:694-762 — registerTransform bounds ctx.reference.transform/ctx.agent.transform via boundedWait(DEFAULT_BOUNDED_WAIT_MS): timeout warns and setup continues fail-open (registration undefined), late registration disposed bounded and silently; non-timeout error rethrown (rollback unchanged); lib/commands.ts:247-388 bounds command.transform via boundedWait(timeoutMs): timeout warns 'command transform timed out' and returns no-op cleanup, late dispose bounded, non-timeout rethrown; docs/en+ru/reference.md bounded-setup wording updated; test/plugin.test.ts +5 tests (hung reference/agent/command setup+late dispose, failing reference/agent).",
      "before": "base 46e5b07: bun test test/plugin.test.ts -t \"hung reference transform registration|hung agent transform registration|hung command transform registration|failing reference transform|failing agent transform\" → 2 pass, 3 fail (all three hung setups timedOut=true at 3500 ms)",
      "after": "bun test test/plugin.test.ts -t \"hung reference transform registration|hung agent transform registration|hung command transform registration|failing reference transform|failing agent transform\" → 5 pass, 0 fail (3.21s): hung setups complete ~1s with warning, late settle disposals=1, failing transforms reject setup and roll back",
      "proof": "three hung transform tests FAIL on base 46e5b07 (timedOut=true) and PASS after; failing-transforms control cases and existing failingCommands rollback tests (plugin.test.ts:624/1292/1361) stay green",
      "stand": "baseline bun tools/kit-verify.ts → 6/6 ok (rc=0) → after 6/6 ok (rc=0)",
      "tests": "bun test ./test/ → 1173 pass, 2 skip, 0 fail (1175 tests across 40 files); bun run typecheck → rc=0",
      "note": "No contract choice; late dispose is a silent catch to avoid log spam; tool.transform already bounded transitively via mode-layer apply timeout (out_of_scope)"
    },
    {
      "id": "M7",
      "status": "closed",
      "change": "lib/mode-controller.ts:225-236 — setMode requires both storage.set and storage.remove before any write/layer/state change and rejects 'plugin storage is unavailable; the mode cannot be persisted'; comments lib/plugin-mode.ts:44-53 and lib/mode-controller.ts:31-36 updated; docs/en+ru/reference.md Mode section updated; test/plugin-mode.test.ts partial setMode fail-closed test + failed-apply rollback-remove regression, partial reset test starts from stored state, missing-storage message pinned.",
      "before": "base 46e5b07: bun test test/plugin-mode.test.ts -t \"setMode fails closed on partial storage|a failing apply with no previous override removes|resetMode fails closed on partial storage|missing storage makes\" → 3 pass, 1 fail (setMode resolved on partial {get,set} storage)",
      "after": "same command → 4 pass, 0 fail: partial setMode rejects with exact message, setCalls=0, state/layer/events unchanged; failed-apply removes override on normal storage; partial reset rejects 'cannot be reset'; missing storage fails closed",
      "proof": "partial setMode test FAILs on base (resolved) and PASSes after; failed-apply-remove and partial-reset are control/regression green before+after; existing failing-apply restore test unchanged",
      "stand": "baseline bun tools/kit-verify.ts → 6/6 ok (rc=0) → after 6/6 ok (rc=0)",
      "tests": "bun test ./test/ → 1173 pass, 2 skip, 0 fail (1175 tests across 40 files); bun run typecheck → rc=0",
      "note": "resetMode without override stays a no-op; resetMode logic unchanged (already fail-closed on missing remove)"
    },
    {
      "id": "M8",
      "status": "closed",
      "change": "gui/init.js:195-199 — rpcCall passes timeout: RPC_TIMEOUT_MS / 1000 (=10 seconds) to Server.RpcAsync while local race remains 10000 ms; comment notes host contract clamps timeout 1..300 s; test/plugin-mode.test.ts GUI expectations set to { directory, timeout: 10 }; docs/en+ru/reference.md and CHANGELOG.md updated to 10 s local / 10 s request timeout.",
      "before": "base 46e5b07: bun test test/plugin-mode.test.ts -t \"hung getMode RPC|hung getTeam RPC\" → 0 pass, 2 fail (received timeout: 10000, expected 10)",
      "after": "same command → 2 pass, 0 fail (options equal { directory, timeout: 10 }; local race still 10000 ms)",
      "proof": "GUI option tests FAIL on base (10000) and PASS after (10 seconds); local timeout seam matches 10000 ms unchanged",
      "stand": "baseline bun tools/kit-verify.ts → 6/6 ok (rc=0) → after 6/6 ok (rc=0)",
      "tests": "bun test ./test/ → 1173 pass, 2 skip, 0 fail (1175 tests across 40 files); bun run typecheck → rc=0",
      "note": "ServerRequestOptions.timeout is in seconds (clamp 1..300), so request timeout now matches the 10 s local bound"
    },
    {
      "id": "M15",
      "status": "closed",
      "change": "tests/docs/counts: test/plugin.test.ts +5 (hung agent/reference/command transform setup+late dispose, failing reference/agent rollback), test/plugin-mode.test.ts +2 net (partial setMode fail-closed, failed-apply remove regression; GUI timeout=10), test/consistency.test.ts SHIPPED_TEST_COUNT=1175, README.md/README.ru.md 1175 tests/40 files (1173 pass/2 skip), docs/en+ru/reference.md, CHANGELOG.md.",
      "before": "base 46e5b07 targeted: plugin.test hung/failing 2 pass/3 fail; plugin-mode partial 3 pass/1 fail; GUI timeout 0 pass/2 fail; baseline suite 1168 tests/40 files",
      "after": "plugin.test 5 pass/0 fail; plugin-mode filtered 6 pass/0 fail; full suite 1173 pass/2 skip/0 fail across 1175 tests in 40 files; locale-check 17/17; kit-verify 6/6",
      "proof": "each new witness test FAILs on base 46e5b07 and PASSes after commit; README/consistency/test-count agree; markdown-shape parity preserved (locale-check + translation tests)",
      "stand": "baseline bun tools/kit-verify.ts → 6/6 ok (rc=0) → after 6/6 ok (rc=0)",
      "tests": "bun test ./test/ → 1173 pass, 2 skip, 0 fail (1175/40); bun run typecheck → rc=0; bunx biome check --write <8 changed ts/js> → Checked 8, Fixed 1; bun tools/kit-verify.ts → 6/6 ok; bun tools/pack-smoke.ts → OK; bun tools/locale-check.ts → 17/17 ok",
      "note": "docs/planning untouched; untracked reports/ artifacts untouched; no push"
    }
  ],
  "out_of_scope": [
    {
      "note": "lib/tools/register.ts:66 context.tool.transform(...) is awaited directly without its own boundedWait",
      "why_suspicious": "same host-transform class as M6, but not among the M6 enumerated sites; activateMode is bounded by mode-controller layer apply timeout (5 s default), so setup cannot hang forever; left unchanged to respect the closing list"
    }
  ]
}
```
