# Риски / ограничения — `teamwork-2026-12-23` (ветка `fix/teamwork-1`, Xn `d42b580`)

- Ревизия: `fix/teamwork-1` HEAD `d42b580b2b323c7677d0ad7c8cbbe07305045c41` (tree `071bc94429631e0e750e409d5ec40b92dc66aaf5`), база `main` `4eba23c`; ветка не запушена. Свод: `reports/summary-teamwork-2026-12-23.md`; бриф: `reports/case-teamwork-2026-12-23.md`.
- Итог: empiric `ready`, invariant `ready` (круг 4); findings = 0 открытых; все находки (F1/E3, E1–E8, F2–F14) закрыты коммитами `ecce8d9`, `f2f40fc`, `b9c10a3`, `d42b580` и подтверждены re-audit'ом.

## Принятие владельцем (2026-12-23)

- Владелец: «1. задай full» — owner-level риски/покрытия #1–8 **приняты**; глобальная настройка плагина изменена на `options.mode: "full"` в `~/.config/opencode/opencode.jsonc` (запись плагина объектом `{ "package": "opencode-orchestrator-uni", "options": { "mode": "full" } }`). Требуется перезапуск OpenCode/Rune для применения.
- Пункт 2 (commit артефактов / push `fix/teamwork-1` / PR / merge / publish) — **ожидает явного подтверждения владельца**.

## Owner-level (требуют принятия владельцем для SHIP/мержа)

1. **Живые смоуки вне цикла:** `live-team-lease-smoke`, `live-team-interrupt-smoke`, `live-mode-smoke` не запускались (вне списка цели); `tools/live-team-lease-smoke.ts` всё ещё хардкодит `task-1` в промпте/проверке (по коду первый explicit = `task-1`, но не проверялось живьём).
2. **Живой `/uni` и Desktop GUI:** переключение per-session `/uni` на живом хосте и Desktop Team-панель (getTeam/board counts после скрытия auto) отдельно не прогонялись; unit-тесты plugin-mode/plugin.test зелёные.
3. **Child в `full` live:** живьём проверены team root+child (natural/peer/team) и full root; child в full (заметка/видимость/evidence) — unit F5/F6.
4. **Idle-wake host-defined:** пробуждение бездействующего получателя `send_message` (дефолт `session.synthetic`/resume) не проверялось живьём; проверено, что плагин не ставит `resume:false`; контракт хоста может отличаться между сборками (задокументировано).
5. **Смоуки на финальном SHA:** на `d42b580` перезапущен только natural smoke (rc=0, peers=1); `peer`/`full`/`team` — rc=0 на `b9c10a3`; `lib/` и `agents/` с тех пор не менялись (изменён только natural-smoke детектор/тесты/README).
6. **Окружение владельца (обновление 0.21.0):** в npm-кэше теперь 0.21.0 (`.../1798002173115`), но `~/.config/opencode/opencode.jsonc` содержит плагин строкой без `options.mode`; после 0.21.0 v1 per-location override игнорируется → новые корневые сессии будут `light`, пока владелец не задаст `{"package":"opencode-orchestrator-uni","options":{"mode":"team"|"full"}}` или не переключит `/uni`. Перезапуск OpenCode/Rune нужен для загрузки 0.21.0 (проверить лог).
7. **Артефакты и ветка:** ветка `fix/teamwork-1` не запушена; `reports/{case,summary,risks}-teamwork-2026-12-23.md`, `state.md`, `docs/planning/handoff-2026-12-23.md` не закоммичены; PR/merge/publish — только после явного подтверждения владельца.
8. **Not_verified meta:** полный `verify:kit` в temp-копии без `.git` даёт 5/6 (release-truth no tag); в репо 6/6 подтверждён empiric; мутации F14/E8 не перепроверялись независимо empiric (подтверждены invariant-мутациями и probe); `logical`/`overrides`/`roots` read-кэши не имеют LRU-лимита (pre-existing, вне F8).

## Root-accepted (принятые инженерные границы; не требуют решения владельца)

9. **LRU cap 512 для knownModes/knownSources/knownRootOf:** last-known — best-effort; вытесненная сессия при storage error падает в `options.mode` (оговорено в docs EN/RU); `forget(sessionID)` на `session.deleted`, `dispose` очищает.
10. **Session-scoped last-known только при совпадении текущего root (`knownRootOf`);** `invalidate()` сохраняет last-known (root и session), сбрасывает только read-кэши; reparent-утечка закрыта (dropStaleSessionKnown).
11. **Protocol note при `team_mode(enabled:false)`** — доставляется всегда в team/full, содержит caveat: Team tools → `TEAM_DISABLED`, лид может включить `team_mode({enabled:true})` (вариант «не слать заметку» отклонён — лишний storage-read/гонки).
12. **Ack-правило:** no-ack внесено в динамическую заметку и docs; `agents/*/orchestrator.md:88` его не содержит из-за бюджета RU mandatory 6670/6670 (1 токен запаса; статический промпт не расширяли).
13. **Bookkeeping mirrors (`origin` main/session) внутренние:** скрыты из list/get/update/stats/board/GUI, id `auto-main-<n>`/`auto-session-<n>`, не занимают `task-N`, не гейтятся evidence; `/goal`-main скрыт (зеркало внутреннее); legacy-ledger с auto `task-N` декодируется и скрывается, следующий explicit продолжает нумерацию.
14. **E5 в code-mode:** host API OpenCode 2.6.7 не даёт фильтровать `orch_uni.*` в code-mode каталоге; light-скрытие действует для direct-tools (`session.context` tools record), в code-mode Team tools видны в `search`, вызов отклоняется `TEAM_MODE_UNAVAILABLE` (docs EN/RU честные).
15. **Natural smoke как метрика:** проверяет реальную координацию (child claim+complete+send_message, lead не complete; peer message read) по ledger + session_part; детектор fail-closed/conservative: variable `task_id` атрибутируется только при 1 explicit, lead complete с неразрешимым id — нарушение; live natural 2/2+ rc=0, peers=1.
16. **Прочее:** RU prompt budget 6670/6670; tests 1301/40 = 1299 pass/2 skip/0 fail; verify:kit 6/6; locale 17/17; typecheck/node OK; `CHANGELOG.md` не трогали; snapshot с артефактами `fb09b237…` (563 файла).
