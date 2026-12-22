# State — 2026-12-22

- Repo: `E:/projects/ai/opencode-orchestrator-uni`, branch `fix/cache-notes-1` (not pushed; `main`/`origin/main` = `8a7b6a2`), HEAD `38d24ed`.
- Read next: `docs/planning/handoff-2026-12-22.md` (full history: cache P0–P2, Team tasks/auto tasks/`/goal`, Team panel detail, README rewrite, cache round 2 baseline + levers, GUI fixes).
- Latest commits: `2430feb` (cache levers: `maxCharsPerSession` default 2,000,000 note-mode; `/handoff` new-session hint), `86ca2df` (selected mode marker `status-success` + semibold), `38d24ed` (popover row text wraps inside width: col `minW:0`, texts `wrap:true`).
- Verification at HEAD: `bun test ./test/` 1218/40 (1216 pass, 2 skip, 0 fail); `verify:kit` 6/6; `check:locales` 17/17; `typecheck`; `node --check gui/init.js` OK.
- Cache round 2: warm turns 99.13% controlled baseline (OpenCode 2.6.6, deepseek/deepseek-flash); long session since Dec22 00:00Z 99.42% / 0 cold misses; `cacheHitRateWarm` in `session_stats`; baseline `docs/planning/cache-round2-2026-12-22.{md,json}`; levers: enabled 2M output budget default + `/handoff` new-session hint; deferred static prefix diet (RU budget 6670/6670), kept session-guard defaults, subagent reuse prompt-only; research `reports/research-cache-levers-2026-12-22.md`.
- User action: restart OpenCode/Rune to load latest `gui/init.js`/locales/defaults/marker/wrap fixes (`110309d`..`38d24ed`).
- Untracked left uncommitted: `state.md`, `docs/planning/handoff-2026-12-22.md`, `docs/planning/plan-tool-description-diet-2026-12-22.md`, `reports/*`.