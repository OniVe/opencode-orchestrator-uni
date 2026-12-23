# PR draft — `fix/teamwork-1`: real teamwork in `team`/`full` (protocol, hidden bookkeeping, mode fallback, smokes)

## Summary

- **Team protocol (real teamwork):** new `lib/team/protocol-note.ts` (RU/EN) delivered as a transient tail `role:"system"` note in `session.context` for `team`/`full` sessions — root **and** children (no note in `light`). It spells out the loop: lead creates a task (`team_task_create`), passes `task_id` to the child, child claims/completes (in `full` with evidence) and `send_message`s the lead, lead uses `list_agents`/`wait_agent`; includes a no-ack finish rule and `TEAM_DISABLED`/`team_mode` caveat; wake wording matches host-defined `session.synthetic` behavior. `agents/{ru,en}/orchestrator.md:88` updated within the RU prompt budget (6670/6670); docs/README EN/RU updated (honest: no auto-spawn/assignment/wake).
- **Auto bookkeeping tasks hidden/internal:** no phantom `origin=main` on root start (`/goal` mirror only, hidden); `origin` main/session tasks are excluded from `team_task_list`/`get`/`update`, `team_stats`, `getTeam`/board/GUI counts; dedicated ids `auto-main-<n>`/`auto-session-<n>` + `nextAutoNumber` (`nextTaskNumber` is explicit-only → first `team_task_create` is `task-1`); bookkeeping never goes through the evidence gate; legacy ledgers with auto `task-N` decode and stay hidden; `maxTasks` counts explicit tasks.
- **Mode resolution resilience (F2/F3):** last-known confirmed effective mode survives storage read errors/timeouts and `session.get` failures (session-scoped only when the current root matches via `knownRootOf`; `invalidate()` keeps last-known, `forget(sessionID)` on `session.deleted`, LRU cap 512, `dispose` clears); no silent `full`/`team` → `light` degradation; unconfirmed roots are not cached; warning distinguishes last-known vs `options.mode`.
- **`wait_agent` timeout cap:** `timeout_ms > waitMaxMs` is clamped (`Math.min`) instead of rejecting.
- **Light/code-mode honesty:** docs/README state direct-tools hiding works where `session.context` exposes them; in code-mode hosts Team tools may remain in `search` and `execute` refuses with `TEAM_MODE_UNAVAILABLE`.
- **Live smokes:** `live-team-smoke`, `live-team-peer-smoke`, `live-team-full-smoke` locate the explicit task by subject (no hardcoded `task-1`, prompts don't assume ids); new `tools/live-team-natural-smoke.ts` uses a natural prompt (no tool names), verifies the child (not the lead) called `team_task_update` claim+complete and `send_message`, the lead didn't complete, and the peer message reached the lead inbox (ledger + `session_part` trace).

## Commits

- `ecce8d9` fix(team): teamwork protocol, hidden bookkeeping tasks, mode fallback and smokes
- `f2f40fc` fix(team): close round-1 teamwork findings
- `b9c10a3` fix(team): close round-2 teamwork findings
- `d42b580` fix(team): harden natural smoke trace attribution
- `c16f9e4` docs(planning): record teamwork audit teamwork-2026-12-23 and owner acceptance (+ this PR description)

## Verification (Xn `d42b580`, re-confirmed)

- `bun test ./test/` — 1301 tests / 40 files: **1299 pass, 2 skip, 0 fail** (8153 expect)
- `bun run verify:kit` — **6/6**; `bun run check:locales` — **17/17**; `bun run typecheck`; `node --check gui/init.js`
- Prompt budget RU mandatory 6670/6670; `SHIPPED_TEST_COUNT` 1301; `CHANGELOG.md` untouched
- Live smokes on OpenCode 2.6.7 (`deepseek/deepseek-flash`, `OPENCODE_BIN`): `live-team-smoke` / `live-team-peer-smoke` / `live-team-full-smoke` rc=0; `live-team-natural-smoke` rc=0 ×2+ (`explicit task-1 completed owner=child`, `peers=1`, trace: child claim+complete+send_message, lead no complete)
- Audit: initial 3-role audit confirmed the owner's complaint; 4 fix commits; 4 re-audit rounds (empiric + invariant, same sessions) — round 4 both **ready**, findings 0; **meta gate=pass**, `closing_list: []`
- Details: `reports/summary-teamwork-2026-12-23.md`; risks: `reports/risks-teamwork-2026-12-23.md` (owner-level #1–8 accepted by owner, root-level #9–16)

## Notes / breaking changes

- `options.mode: "full"` set by owner in `~/.config/opencode/opencode.jsonc`; new root sessions default to `full` after 0.21.0+.
- Auto bookkeeping mirrors are no longer visible as work items (`team_task_list`/panel show explicit tasks only; `/goal` main mirror is internal).
- `wait_agent(timeout_ms > waitMaxMs)` is clamped instead of erroring.
- Residual not_verified (accepted in risks #1–8): `live-team-lease-smoke` (still hardcodes `task-1`), `live-team-interrupt-smoke`, `live-mode-smoke`, live `/uni`, Desktop GUI, child in `full` live, idle-wake host-defined.
