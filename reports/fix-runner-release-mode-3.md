# Fix-runner release-mode-3 — close round-3 audit remnants

- Session: `ses_d68277850ffequlBA6eYC2B4qY`
- Commit: `46e5b07c2d7e60b59a6a04fc059f3abafc012b92` (branch `fix/release-mode-3`, tree `e666defb0ce6b72ecbdbe4128d3b2b1f7ca10119`, base `60dc475811eeb54d23d7c26ba6721f14fe59f624`)
- Not pushed; `reports/` audit artifacts and `docs/planning/` untouched.
- Stand: `bun test ./test/` -> 1168 tests / 40 files (1166 pass, 2 skip, 0 fail); `kit-verify` 6/6; `pack-smoke` OK; `typecheck` rc=0.
- Closed: M12, M14, M13, M15.
- Out of scope (declared by fix-runner, same host-await/partial-storage class): `lib/commands.ts command.transform(...)` and `index.ts ctx.reference.transform/ctx.agent.transform` setup awaits remain unbounded; `setMode` rollback on partial `{get,set}` storage with failed apply can leave written key because `storageRemove()` no-ops when `remove` is missing.

```json
{
  "schema": "fix-runner/v1",
  "round": "release-mode-3",
  "commit": "46e5b07c2d7e60b59a6a04fc059f3abafc012b92",
  "workspace": {
    "branch": "fix/release-mode-3",
    "worktree": "E:\\projects\\ai\\opencode-orchestrator-uni",
    "base_commit": "60dc475811eeb54d23d7c26ba6721f14fe59f624"
  },
  "results": [
    {
      "id": "M12",
      "status": "closed",
      "change": "lib/mode-controller.ts:133-165 — reconcile is one-shot (boundedPersist reconcileOnTimeout=false), disposed is checked before queueing and inside the serialized reconcile task; storage.remove is called only when not disposed",
      "before": "bun test ./test/plugin-mode.test.ts (base 60dc475) → 45 pass / 8 fail: persistently-slow storage test fails (remove calls >1, warnings >2, writes after dispose), late-settle-after-dispose test fails (removals=1 after dispose)",
      "after": "bun test ./test/plugin-mode.test.ts → 53 pass / 0 fail: setMode rejects 'timed out'; calls set=1, remove=1, get=0; warnings=1; no storage calls after dispose; late settle compensated test remains green",
      "proof": "new tests FAIL on base 60dc475 (45 pass/8 fail) and PASS after (53 pass/0 fail); existing timeout/rollback/late-settle tests unchanged and green",
      "stand": "baseline bun tools/kit-verify.ts → 6/6 ok (rc=0) → after 6/6 ok (rc=0)",
      "tests": "bun test ./test/ → 1166 pass, 2 skip, 0 fail (1168 tests across 40 files)",
      "note": "Addresses X2 M12 / empiric M5; guard: slow storage delayed 30 ms for first 8 ops with timeoutMs=20, dispose check covered by separate late-settle-after-dispose test"
    },
    {
      "id": "M14",
      "status": "closed",
      "change": "index.ts:649-692,902-964 bounded initial emitChanged, commands/RPC cleanup and agent/reference transform disposal (warn on timeout/error; command non-timeout error still propagates); lib/mode-rpc.ts:137-242 bounded rpc.register (timeout→warn/undefined, late dispose) and registration.dispose (warn); lib/commands.ts:360-373 bounded registration.dispose (timeout warn, non-timeout rethrow); gui/init.js:18,185-208,315,374,435 rpcCall with 10 s local race + request timeout for getMode/getTeam/setMode/resetMode",
      "before": "base 60dc475: bun test ./test/plugin.test.ts -t \"hung\" → 1 pass / 4 fail (setup, rpc cleanup, command cleanup, agent/reference dispose all timed out at 2.5–3.5 s); bun test ./test/hardening-r1.test.ts -t \"registerKitCommands cleanup\" → 1 fail (timeout); bun test ./test/plugin-mode.test.ts → 8 fail including hung RPC register/cleanup and 3 hung GUI RPC tests",
      "after": "bun test ./test/plugin.test.ts -t \"hung|failing command dispose|B3: cleanup disposes\" → 8 pass / 0 fail; bun test ./test/hardening-r1.test.ts -t \"registerKitCommands\" → 2 pass / 0 fail; bun test ./test/plugin-mode.test.ts → 53 pass / 0 fail (hung getMode/setMode/getTeam reset loading/busy, show error, next reload/click works; options.timeout=10000)",
      "proof": "each new hung-host test FAILs on base 60dc475 (timeouts) and PASSes after the bounded changes; failing-dispose test still rejects with 'dispose failed' and aborts subscription",
      "stand": "baseline bun tools/kit-verify.ts → 6/6 ok (rc=0) → after 6/6 ok (rc=0)",
      "tests": "bun test ./test/ → 1166 pass, 2 skip, 0 fail; bun run typecheck → rc=0; bun tools/pack-smoke.ts → OK",
      "note": "GUI test seam: constant RPC_TIMEOUT_MS=10000 and setTimeout monkeypatch to 20 ms in tests; command transform / agent+reference transform registration awaits were not in M14 site list (out_of_scope)"
    },
    {
      "id": "M13",
      "status": "closed",
      "change": "lib/mode-controller.ts:269-275 — resetMode rejects 'plugin storage is unavailable; the mode cannot be reset' before storageRemove/layer/state when persistedMode is set and storage.remove is missing; lib/plugin-mode.ts:44-50 ModeStorage contract comment updated",
      "before": "base 60dc475: bun test ./test/plugin-mode.test.ts → new partial-storage test fails (resetMode resolved, layer swapped to light, state changed to config while override stayed)",
      "after": "bun test ./test/plugin-mode.test.ts → 53 pass / 0 fail: partial {get,set} storage after setMode('team') rejects resetMode, state/layer/storage/events unchanged; normal memoryStorage reset test remains green; missing-storage reset/status test remains green",
      "proof": "partial-storage test FAILs on base 60dc475 and PASSes after; existing reset/rollback tests unchanged and green",
      "stand": "baseline bun tools/kit-verify.ts → 6/6 ok (rc=0) → after 6/6 ok (rc=0)",
      "tests": "bun test ./test/ → 1166 pass, 2 skip, 0 fail; bun run typecheck → rc=0",
      "note": "Fail-closed only when an override exists; reset without an override and without storage stays a usable no-op"
    },
    {
      "id": "M15",
      "status": "closed",
      "change": "test/plugin-mode.test.ts (+8 tests: M12 slow/reconcile-after-dispose, M13 partial reset, RPC register/cleanup timeout, GUI getMode/setMode/getTeam timeout), test/plugin.test.ts (+4 hung host tests, harness faults), test/hardening-r1.test.ts (+1 command cleanup bound test), test/consistency.test.ts SHIPPED_TEST_COUNT=1168, README.md/README.ru.md counts, docs/{en,ru}/reference.md, CHANGELOG.md",
      "before": "base 60dc475 runs: plugin-mode 45 pass/8 fail; plugin.test -t hung 1 pass/4 fail; hardening-r1 registerKitCommands cleanup 1 fail; baseline kit-verify 6/6 ok",
      "after": "bun test ./test/plugin-mode.test.ts → 53 pass/0 fail; bun test ./test/plugin.test.ts -t \"hung|failing command dispose|B3: cleanup disposes\" → 8 pass/0 fail; bun test ./test/hardening-r1.test.ts -t \"registerKitCommands\" → 2 pass/0 fail; full suite 1166 pass/2 skip/0 fail across 1168 tests in 40 files",
      "proof": "new tests FAIL on base 60dc475 and PASS after; README/consistency/test-count agree (kit-verify test-count PASS)",
      "stand": "baseline bun tools/kit-verify.ts → 6/6 ok (rc=0) → after 6/6 ok (rc=0)",
      "tests": "bun run typecheck → rc=0; bunx biome check --write <changed 10 ts/js files> → Checked 10, Fixed 3; bun test ./test/ → 1166 pass/2 skip/0 fail (40.11s); bun tools/kit-verify.ts → 6/6 ok; bun tools/pack-smoke.ts → OK (docs/GUI payload OK)",
      "note": "Docs markdown-shape parity ru/en preserved (locale-check + translation tests PASS); untracked reports/* and docs/planning untouched"
    }
  ],
  "out_of_scope": [
    {
      "note": "lib/commands.ts command.transform(...) and index.ts ctx.reference.transform/ctx.agent.transform setup awaits remain unbounded",
      "why_suspicious": "same host-await class as M14, but not among the M14 sites enumerated for this round; left unchanged to respect the closing list"
    },
    {
      "note": "lib/mode-controller.ts setMode rollback on partial {get,set} storage (previousPersisted === undefined) calls storageRemove() which silently no-ops when remove is missing, so a written key can remain after a failed apply",
      "why_suspicious": "same partial-storage/missing-remove class as M13, but M13 names resetMode only; left unchanged to avoid out-of-scope behaviour change"
    }
  ]
}
```
