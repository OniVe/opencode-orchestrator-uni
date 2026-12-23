# Свод аудита `teamwork-2026-12-23` — реальная командная работа в `team`/`full` (ветка `fix/teamwork-1`)

- **Кандидат Xn (финал):** HEAD `d42b580b2b323c7677d0ad7c8cbbe07305045c41` (tree `071bc94429631e0e750e409d5ec40b92dc66aaf5`), база `main` `4eba23c` (PR #26 merged, release 0.21.0), ветка `fix/teamwork-1` **не запушена**. Правок после вердиктов круга 4 нет.
- **Диапазон:** `4eba23c..d42b580` — 23 файла (+3229/−951); 4 коммита: `ecce8d9` (fix(team): teamwork protocol, hidden bookkeeping tasks, mode fallback and smokes), `f2f40fc` (round-1 findings), `b9c10a3` (round-2 findings), `d42b580` (round-3 findings).
- **Бриф:** `reports/case-teamwork-2026-12-23.md`; риски: `reports/risks-teamwork-2026-12-23.md`; snapshot на финале (с audit-артефактами): `fb09b237804074d1909b4173e27dae0348791305b147f32e74be7c9ba054a7b7` (563 файла; авторитет — commit/tree).
- **Запрос владельца:** «Проверь работу режима `teams` и `full`. По моим ощущениям реальной командной работы нет» → диагноз подтверждён, затем цель: реализовать и доказать реальную командную работу в team/full.

## Первичный аудит (до правок, на `4eba23c`)

**Вердикт: ощущение владельца подтверждается.** Team = пассивные инструменты + бухгалтерские auto-зеркала; координации нет.

- **F1/E3 MAJOR** — нет командного протокола: одна строка `agents/*/orchestrator.md:88` (create/update/list, без `task_id`-хендоффа, `send_message`, `wait_agent`, `list_agents`); у 8 дочерних агентов Team не упомянут; ядро не добавляет system-prompt; авто-спавна/назначения/пробуждения нет. В живой корневой сессии владельца: 0 сообщений, `wakes=0`, 0 клеймов членов; 26 auto-зеркал + 1 main + 4 явные задачи (все lead).
- **E1 MAJOR** — live-смоуки 3/3 падали (`rc=1`): auto-main занимал `task-1`, явные — `task-2/3`, ledger-проверки хардкодили `task-1` (механика при этом работала).
- **E2/E6 MAJOR/MINOR** — phantom `origin=main` (`task-1`, in_progress, owner lead) висит всегда; в `full` ручной complete гейтился evidence, хотя `evidenceRequired:false`.
- **E4 (env)** — Desktop-хост крутил 0.20.0 из npm-кэша; фактический режим был `full` (v1 per-location), не light; после перезапуска на 0.21.0 v1 игнорируется → нужен `options.mode` или `/uni`.
- **E5 MINOR** — «Team tools hidden in light» в code-mode no-op (orch_uni.* не в `session.context` tools record); фактическая защита — execute-отказ `TEAM_MODE_UNAVAILABLE`; доки завышали.
- **F2/F3 MINOR** — при сбое `session.get`/storage режим fail-open'ил в `configuredMode=light` (терялись Team tools и full-guards); **F4 MINOR** — `wait_agent(timeout_ms>waitMaxMs)` → ошибка вместо cap; **F5 MINOR** — пробелы тест-сетки (child-видимость/evidence, wake, fail-open).

Empiric первичного аудита (живьём, OpenCode 2.6.7, deepseek/deepseek-flash): механика peer/full/team работает (claim/complete, evidence, write-guard, `send_message`/`wait_agent`), но всё держится на захардкоженном протоколе в промпте смоука.

## Что реализовано

| Коммит | Закрыто | Тесты |
|---|---|---|
| `ecce8d9` | **Протокол:** `lib/team/protocol-note.ts` (RU/EN, team/full) + tail-заметка `role:"system"` в `session.context` для root и детей (в light нет); `orchestrator.md:88`; docs/README. **Auto:** нет phantom main на старте; bookkeeping скрыт из list/get/update/stats/board/GUI, id `auto-main-<n>`/`auto-session-<n>`, первый explicit = `task-1`, legacy-совместимость, `/goal`-main скрыт и без evidence. **F2/F3:** last-known режим при сбое storage/`session.get`. **F4:** cap. **E5:** честные docs. **Смоуки:** 3 починены + новый `live-team-natural-smoke.ts` (естественный промпт, trace-check). **F5:** тесты. | 1289/40 (1287 pass, 2 skip, 0 fail); 4 смоука rc=0; 6/6 мутаций |
| `f2f40fc` | **F6** policy evidence gate tests; **F7** `knownRootOf` reparent; **F8** LRU 512/forget/dispose; **F9** natural smoke: child claim+complete+send_message, lead не complete; **E1** unconfirmed found override; **E2** no-ack правило (peers 5→1); **E3** warning text; **E4** RU/EN docs; **E5** TEAM_DISABLED caveat + wake wording | 1296/40 (1294 pass, 2 skip, 0 fail); 4 смоука rc=0 (natural×2 peers=1); 6/6 мутаций |
| `b9c10a3` | **F10** `invalidate()` сохраняет session-scoped last-known (F7 root-match цел); **F11/E6** детектор natural smoke: quoted JSON, bracket, token-boundary (`task-1`≠`task-10`), variable `task_id` при 1 explicit; **F12/E7** docs EN/RU sync (last-known/invalidate/LRU 512/forget/dispose/TEAM_DISABLED/ack/auto-*) | 1298/40 (1296 pass, 2 skip, 0 fail); 4 смоука rc=0; 2/2 мутации |
| `d42b580` | **F13** rawHasTaskId whole-token + unit кейсы (мутация `raw.includes` убита); **F14** raw-токен только при single explicit, 2+ explicit variable → fail-closed; **E8** lead complete с variable/null `task_id` флагается всегда | **1301/40 (1299 pass, 2 skip, 0 fail)**; natural rc=0; мутация F13 убита |

## Re-audit цикл (resume тех же сессий: empiric `ses_d5f0a4614ffeGFJVgJ3dp4ic5B`, invariant `ses_d5f0a4614ffdaKbkYuqaVgf7z6`)

- **Круг 1 (`ecce8d9`):** empiric **ready** (F1/E3, auto/ids, F2/F3, F4, E5 confirmed; live natural×2 + peer/full/team rc=0; 1289/40; verify:kit 6/6; locale 17/17; findings E1–E5 MINOR/NIT); invariant **not_ready** (F6, F7, F8, F9 + contract gap; 9/10 мутаций).
- **Круг 2 (`f2f40fc`):** empiric **ready** (F6–F9/E1–E5 confirmed; новой мутацией F6 убита; live 4/4 rc=0; findings E6 NIT, E7 MINOR); invariant **not_ready** (F6/F7/F8/E1/E2/E3/E5 confirmed; F9/E4 partial; findings F10, F11, F12; contract gaps).
- **Круг 3 (`b9c10a3`):** empiric **ready** (F10/F11/E6/F12/E7 confirmed; live 5/5 rc=0 natural×2 peers=1; new E8 NIT); invariant **not_ready** (F10/F12/E7 confirmed; F11 partial; findings F13, F14).
- **Круг 4 (`d42b580`):** empiric **ready** (F13/F14/E8 confirmed; F9/F11/E6 сохранены; live natural rc=0, peers=1, trace-check; findings 0); invariant **ready** (F13/F14/E8 confirmed; мутации f13-raw-includes, f14-drop-single-gate, e8-lead-var-only-single убиты; temp 1301/40 = 1298 pass, 3 skip env, 0 fail; findings 0).

**Итог:** обе роли `ready` на Xn `d42b580`; MAJOR = 0; все находки (F1/E3, E1–E8, F2–F14 — 22 уникальных id) закрыты и подтверждены; открытых findings нет, refuted пуст.

## Доказательство «реальной командной работы» (живьём, HEAD, OpenCode 2.6.7, deepseek/deepseek-flash)

- **Natural smoke (`tools/live-team-natural-smoke.ts`)** — промпт без имён инструментов/протокола («Use the team… delegate to a teammate, have them complete it and report back…»): 2/2 rc=0 (круг 1), 2/2 rc=0 (круг 2, peers=1), natural rc=0 (круг 3/4); ledger: explicit `task-1` completed owner=child (`general`/`fix-runner`), **trace-check по session_part: ребёнок вызвал `team_task_update` claim + complete и `send_message`, lead не вызывал complete**; peer: msg-1 member→lead `read`; ack-петель нет (peers 5/6 → 1).
- **`live-team-smoke`, `live-team-peer-smoke`, `live-team-full-smoke`** — rc=0 (круг 1–3): peer (child claim/complete + send_message + wait_agent read), full (evidence refusal/accept + write guard + metadata), team (2 explicit task-1/task-2 + dependency + TEAM-LIVE-OK). На `d42b580` (изменён только natural-smoke детектор/тесты/README) перезапущен natural rc=0; `lib/` не менялся с `b9c10a3`.
- **Поведение:** в `team`/`full` и root, и child получают tail-заметку с протоколом; в `light` — нет, Team tools execute → `TEAM_MODE_UNAVAILABLE`; auto-задачи невидимы (list/get/update/stats/board/GUI), не занимают `task-N`, без evidence-гейта; `/goal`-main скрыт.

## Финальные проверки Xn `d42b580`

- `bun test ./test/` — **1301/40 = 1299 pass, 2 skip, 0 fail** (8153 expect).
- `bun run verify:kit` — **6/6** (locale-check, release-truth, test, test-count, biome, tsc).
- `bun run check:locales` — **17/17**; `bun run typecheck` — rc=0; `node --check gui/init.js` — rc=0.
- Prompt budget: RU mandatory **6670/6670**, orchestrator 2332/2350, call-mechanics 3344/3350, process-ready-loop 994/1000; tool-desc budget тест зелёный.
- `SHIPPED_TEST_COUNT` = 1301, README EN/RU = 1301; `CHANGELOG.md` и `agents/*` (кроме строки 88 orchestrator.md в `ecce8d9`) не тронуты.
- Temp-мутации: F6 policy-off, F7 root-blind, F8 evict-off, E1 no-record, F10 invalidate-снос, F11/E6 raw.includes, F13 raw.includes, F14 drop-single-gate, E8 lead-var-only-single, note-off, wait-cap, auto-hide, F9 lead-complete — все убиты (baseline rc=0 → mutated rc=1).
- Snapshot: `fb09b237804074d1909b4173e27dae0348791305b147f32e74be7c9ba054a7b7` (563 файла; включает root-артефакты).

## Фаза 6 — meta (завершена)

- **meta** (`ses_d5ce016deffeKn1j5a3J1om4fF`, новая сессия) на Xn `d42b580`: **verdict pass / gate=pass**, `closing_list: []`; отчёты summary/risks/case — pass. Независимо подтверждено: HEAD `d42b580`/tree `071bc944…`, 23 файла +3229/−951, 4 коммита; `git status` — только root-артефакты; `bun test ./test/` 1299 pass/2 skip/0 fail (1301/40); `verify:kit` 6/6; `check:locales` 17/17; typecheck; node check; `lib/` не менялся с `b9c10a3`; `agents/*` — только строка 88 orchestrator.md; `CHANGELOG.md` не тронут; тесты/фиксы на месте.
- Замечания meta (не блокирующие, исправлены): счётчик находок в своде («24» → 22 уникальных id); snapshot `fb09b237…` не воспроизводится после правок root-артефактов (авторитет — commit/tree; актуальный aggregate на момент meta `71fe66aa…`); устаревшие заголовок/хвост `state.md` (обновлён).
- Coverage gaps meta: JSON-отчёты ролей не материализованы в `reports/` (свод/state — источник); живые смоуки повторно не запускались; prompt-budget/SHIPPED_TEST_COUNT подтверждены через verify:kit.

## Статус

- **Итог аудита: `ready`** у обеих ролей на Xn `d42b580`, открытых findings нет; **`meta.gate=pass`**, `closing_list` пуст.
- Ветка `fix/teamwork-1` не запушена; артефакты аудита (`reports/{case,summary,risks}-teamwork-2026-12-23.md`, `state.md`, `handoff`) не закоммичены.
- Для SHIP/мержа остаётся: явное принятие владельцем owner-level рисков/покрытий (`reports/risks-teamwork-2026-12-23.md` #1–8) и его подтверждение commit артефактов / push / PR / merge / publish.
