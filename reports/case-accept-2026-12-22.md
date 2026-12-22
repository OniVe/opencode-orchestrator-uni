# Приёмка ветки `fix/cache-notes-1` (accept-2026-12-22)

## Состояние

- Репозиторий: `E:/projects/ai/opencode-orchestrator-uni`
- Ветка: `fix/cache-notes-1` (не запушена; `main` = `origin/main` = `8a7b6a2c632872e734caf504e508f1645ef1c04e`)
- HEAD: `6cbe59543ea9fe614446f2f73f9dc1a7c22acbff` (tree `8df18129f1c0c158fa769f260d157e1fd2c6f3df`)
- Предыдущий аудит: `337d65cc29f840ede114c400b3bfb42ed1314924` — **ready** (`reports/summary-cache-notes.md`); полный диапазон `8a7b6a2..HEAD` — 64 файла (+9547/−2331), дельта после прошлого ready `337d65c..HEAD` — 56 файлов (+8736/−2177).
- Снимок на старте (до брифа, включает untracked audit-артефакты/context): aggregate `222d7e9b24970854eb0d970075294038e7bc4b965708acba15c2d267ec507d39`. Авторитетная ревизия — коммит/tree.
- Рабочее дерево: чистое до создания audit-артефактов (`case-accept-2026-12-22.md`, `risks-accept-2026-12-22.md`, `context-*.md`).
- Запрос владельца: «Делай приемку» — приёмка ветки перед merge/релизом: проверить изменение (диапазон) на дефекты и регрессии; findings — с repro/evidence; правки — только после вердикта/спора, через fix-runner/general.

## Контекст и заявки (матрица для проверки)

Фокус: дельта `337d65c..HEAD`; полная ветка — регрессии и целостность.

1. **Tool-description/schema diet (`e66ec7f`)**: описания/схемы инструментов сокращены без изменения контрактов/имён/типов/required/enum/default; бюджет-тест (`test/prompt-budget.test.ts` max ≤260, sum ≤4800); живой Code Mode префикс не меняется (задокументировано в plan).
2. **Team mode default-on в team/full (`10bbf92`)**: `DEFAULT_TEAM_CONFIG.defaultEnabled: true`; явный `team_mode({enabled:false})` и `options.team.defaultEnabled:false` работают; `light` без Team; README/доки EN+RU; live-mode-smoke ассерты.
3. **Team panel GUI (46ffe27, b015f33, 4ce4117, 89337c3, e4cf954, a4e9712, 7a66e14, 6242fc2, 86ca2df, 38d24ed, 110309d)**:
   - панель задач: таблица, telemetry pills, live refresh, пустые/disabled/unavailable/error состояния; участники: колонка «Сессия» = session title, fallback member name (`TeamMember.title`, `TeamBoardMember.title` + required в `MEMBER_JSON_SCHEMA`), активность `active`/`lastActiveAt`, клик открывает сессию;
   - клик по строке задачи → карточка задачи (полный subject/description с переносом, статус, owner, revision, updated, flags, blockedBy, writeScopes, evidence, кнопка «К списку задач»; выбор живёт per-panel, чистится при исчезновении задачи);
   - composer-pill поповер: `renderMenu` с двухстрочными пунктами, `wrap: true` + `minW: 0` (без выхода текста за окно), маркер выбранного режима `✓` цветом `status-success` + semibold (валидный `Color`, не `Tone`), `Popover.Close()` после выбора, `rows` fallback; формулировки сброса «Вернуть режим по умолчанию (light)» / `menu.resetDetail`; локали EN/RU parity.
4. **Явный Team-протокол (`3425532`)**: `agents/{en,ru}/orchestrator.md` требуют Team-задачи в team/full через `team_task_create/update/list`, evidence в full, `light` пропускает; reference/README EN+RU; RU-бюджет промптов ≤ лимитов (`test/prompt-budget.test.ts`; сумма mandatory 6670/6670).
5. **Автозаведение Team-задач + `/goal` (`03b2f47`)**: root main task на `session.execution.started`; auto task на дочернюю сессию (owner `${agent}-${id.slice(-4)}`, title/agent fallback, in_progress→completed по idle/succeeded, reopen по повторному started, renamed→subject, deleted→tombstone); internal `origin`/`sessionID` не попадают в `TeamTaskView`/board schema; `rpc.opencode.goal.changed` зеркалит objective/status в main task (`complete→completed`, `active→in_progress`, `paused` без изменений, `goal:null`/неизменное игнорируется); auto-записи — direct ledger, `evidenceRequired:false`, лимит `maxTasks`, fail-open, telemetry/`onActivityChange`; live-подтверждение: task-4/5/7/8 созданы/закрыты автоматически в этой сессии.
6. **README для людей EN/RU (`28e623e`) + shipped-files fix (`0a4593e`)**: README.md 19.4KB/176 строк, README.ru.md 29.6KB/176 строк; guard-строки (`**1221 tests in 40 files**` / `**1221 тестов в 40 файлах**`, package/plugin id, handoff path, `team_task_create/update/list`, `light`-фразы, без pre-rename токенов/version-claims); reference shipped-files списки совпадают с `package.json#files` (включая `tools/diff-context.ts`).
7. **Cache round 2 (`553fb29`, `2430feb`, `2dcfdd1`)**:
   - `lib/cache-metrics.ts` (`CACHE_COLD_MISS_DEFAULTS` 130k/20k/150k, `stepCacheMetrics`, `summarizeCacheSteps`); `cacheHitRateWarm` в `SessionUsage`/`session_stats` (warm = non-cold steps; fallback на lifetime при snapshot/evicted);
   - `tools/live-cache-smoke.ts` (temp project + `file://` плагин, `opencode serve`, seed ~20k токенов + 4 коротких хода, usage из `/api/session/:id/context`, raw JSON, `--min-warm-hit`, cleanup/redaction); baseline `docs/planning/cache-round2-2026-12-22.{md,json}`: warm turns 2–5 = 99.13% (fresh 814 / cacheRead 92 928, 0 cold), seed 9.90%, all 81.38%; заявленные числа должны совпадать с JSON/отчётом;
   - `maxCharsPerSession` default 0→2_000_000 (note-mode, одна заметка, `0` выключает; 20k/4k/50k/`stop` не менялись); `/handoff` промпт: шаг 7 — следующий срез в новой сессии по handoff/state;
   - note-persist: `sessionOutputNoteWarned`/`pendingSessionOutputNote` в persisted state (parse/merge/serialize, legacy→false, v2), `sessionOutputNoteWarned` в `session_stats.counters`, persist при queue/clear, сброс persisted pending после доставки (warned && !pending), reload-тесты.
8. **Инварианты**: P0–P2 cache (tail-заметки, CacheHint, CS1 surface, SR1 reuse) не сломаны; ledger backward compat (decode optional origin/sessionID); fail-open event loop; write guard/permissions; RU prompt budgets; EN/RU parity; test count sync; `verify:kit` 6/6.

## Заявленные автором проверки

- `bun test ./test/` → 1221 тест / 40 файлов (1219 pass, 2 skip, 0 fail); `bun run verify:kit` → 6/6 (locale-check, release-truth, test, test-count, biome, tsc); `bun run check:locales` 17/17; `bun run typecheck` чисто; `bun test ./test/prompt-budget.test.ts` 5/5.
- Live baseline cache: OpenCode 2.6.6 (`OPENCODE_BIN`), `deepseek/deepseek-flash`; warm turns 2–5 99.13%; JSON `docs/planning/cache-round2-2026-12-22.json`.
- Live-наблюдение: автозадачи Team появились в живой сессии (`task-4` main, `task-5/7/8` дочерние).
- GUI-фиксы (marker/wrap/renderMenu/detail) проверены unit/mock-тестами; живой Desktop-скриншот после фиксов владельцем не подтверждён (кроме скриншота проблемы до фикса) — `not_verified`.

## Материалы

- Дифф-контекст: `reports/context-337d65cc29f8-6cbe59543ea9.md` (дельта, 236 918 B, truncated=yes); `reports/context-8a7b6a2c6328-6cbe59543ea9.md` (полный, 240 455 B, truncated=yes). Файлы — источник истины; хунки частичные.
- Предыдущий аудит/риски: `reports/summary-cache-notes.md`, `reports/risks-cache-notes.md`, `reports/case-cache-notes.md`.
- Планы/замеры: `docs/planning/plan-prompt-cache-2026-12-21.md`, `docs/planning/cache-ab-2026-12-21.md`, `docs/planning/cache-round2-2026-12-22.md`, `docs/planning/cache-round2-2026-12-22.json`, `reports/research-cache-levers-2026-12-22.md`, `docs/planning/handoff-2026-12-22.md`, `state.md`.
- Тестовые команды: `bun test ./test/`, `bun run verify:kit`, `bun run check:locales`, `bun run typecheck`, `bun test ./test/prompt-budget.test.ts`, `node --check gui/init.js`, `bun tools/pack-smoke.ts`; live CLI на машине есть (см. `tools/opencode-bin.ts` / `OPENCODE_BIN`), сетевые вызовы — только при необходимости (не тратить без нужды).

## Контракт/авторитет

- Задачи владельца (эта сессия): читаемые описания в меню режимов; заголовки сессий в панели Team; явный Team-протокол; автозадачи/`/goal`; карточка задачи; README для людей; cache round 2 (99%+): P1/P2 сделаны, метрика/замер, 2M output budget default, `/handoff` new-session hint, note-persist fix.
- Стандарты: `docs/{en,ru}/reference.md` (фактическое поведение/опции), `docs/{en,ru}/call-mechanics.md` (процесс аудита), `test/prompt-budget.test.ts`, consistency/test-count guard, `tools/release-truth.ts`.
- Инварианты релиза 0.19.0: режимы аддитивны (light/team/full); kit-агенты/модели/reference переживают `/uni`; bounded host calls/fail-open; SGR-схемы/счётчики; EN/RU синхронизация; ledger backward compat; write-guard.
- Искать реальные дефекты/регрессии/ложные утверждения; не переписывать существующие ожидания без причины; не менять поведение вне области.

## Ограничения

- Read-only аудит; эксперименты только во временных каталогах; не редактировать репозиторий, не коммитить, не пушить.
- Бюджет аудитора — 150 tool-вызовов (мягкий): на лимите — SGR с `not_verified`, не сбор.
- Формат отчёта: SGR (краткое резюме + один ```json по своей схеме; валидировать `tools.orch_uni.validate_report` как text/по пути; при недоступности — вручную). Ревизия и матрица заявок — из этого брифа; sessionID сохранять для re-audit/верификации.
