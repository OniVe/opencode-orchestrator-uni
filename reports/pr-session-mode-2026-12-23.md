# PR draft — `fix/session-mode-1`: per-session plugin mode (light|team|full)

## Summary

- **Per-session mode:** mode override is stored per root session (`orchestrator.uni/plugin-mode/v2/session/<rootID>`, `{version:2, mode}`); child/subagent sessions inherit the root session's mode; a new root session uses the plugin's global `options.mode`. Switching mode in one session no longer changes other sessions. Legacy v1 per-location overrides (`orchestrator.uni/plugin-mode/v1/<dir>`) are ignored.
- **Static layer:** agents/reference/tools/TeamService/guards/sessionBudget are registered once per location (no layer rebuild on mode switch). Per-session gating: Team tools hidden from `session.context` `input.tools` in light (execute rejects `TEAM_MODE_UNAVAILABLE`); write guard active only in full; protocol guard active only in full (snapshot null outside full); Team auto/goal/lease/`teamChanged` suppressed for light roots (`getTeam` → `emptyTeamBoard`); evidence required in full, not in team (explicit `options.team.requireEvidence` wins).
- **Commands/RPC/GUI:** `/uni`, `getMode/setMode/resetMode` and `changed` events are session-scoped (`sessionID`, `rootID` in state); RPC without `sessionID` → `mode_error`; global startup `changed` removed (GUI loads per-session state); GUI Team boards reload for the same root on root-scoped changes.
- **Storage resilience:** fail-open reads to `options.mode`, fail-closed writes, one-shot reconcile with bounded follow-up attempts after timeout (raw reconcile write retained; late settle cannot roll back a newer switch; sync storage throws handled), read-cache synchronized after reconcile, unknown previous (read error/invalid) never deletes an existing stored override.

## Commits

- `850feee` feat: switch plugin modes per session root
- `4ee41e9` fix-session-mode-1: reconcile generation, uncached errors, canonical cycle root, GUI event invalidation, namespace matcher, rootID
- `672e755` + `fd39e0f` fix-session-mode-1: logical override only from committed mutations; reconcile snapshot/logical survives invalidate; epoch-guarded root cache; GUI board reload; deep cycle canonical; docs/tests
- `4cd3080` fix-session-mode-1: sync read cache after reconcile, unknown previous semantics, docs/tests
- `176494e` fix-session-mode-1: bounded reconcile retry on late settle, diff-context test timeout, docs/tests
- `532d4f8` fix-session-mode-1: handle sync storage throws in reconcile, exhaustion docs, tests

## Verification

- `bun test ./test/` — 1286 tests / 40 files: 1284 pass, 2 skip, 0 fail
- `bun run verify:kit` — 6/6; `bun run check:locales` — 17/17; `bun run typecheck`; `node --check gui/init.js`
- Live smoke on OpenCode 2.6.7 (`tools/live-mode-smoke.ts --model deepseek/deepseek-flash`, two sessions A/B): OK
- Independent audit: 6 re-audit rounds (empiric + invariant), all findings closed (3 MAJOR, 10 MINOR, 7 NIT), meta gate=pass. Details: `reports/summary-session-mode-2026-12-23.md`.

## Breaking changes / decisions to accept

- v1 per-location mode overrides are ignored (no migration); new root sessions take `options.mode`.
- `getMode/setMode/resetMode` require `sessionID`; global startup `changed` event removed.
- Coverage gaps / accepted risks: `reports/risks-session-mode-2026-12-23.md` (owner-level #1–8 and root-level #9–16).
