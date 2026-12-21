# План доработок opencode-orchestrator-uni

- Дата: 2026-12-09
- База: `324de05` (= tag `v0.10.0`), npm latest `0.10.0`
- Основание: критический разбор проекта (сессия 2026-12-09)
- Статус (2026-12-14): W1–W9b, W8a–W8b-4, audit-loop, token-plan W1a/W2a, live CI auth + macOS CI выполнены. PR #6/#7/#10/#13/#14/#15/#16; релизы 0.11.0–0.14.1. W9b 0.14.0: flash Δ recall +10.3 п.п. (CI 2.1–20.5) при **6.40×** cost; cost-цель не достигнута; token-план закрыт (W1b/W3 rejected). D1 — личный/нишевый kit; README/бенчмарк опубликованы. **W8c done:** `session-budget.ts` 673 (<1500), audit ready/0 findings. Residuals: hardlink fixed; pending fs.realpath accepted (risk register); RU/EN synced; temperature/seed wired + live eval; npm README via 0.14.2. Deferred: real-world PR benchmark (owner). См. `docs/planning/handoff-2026-12-14.md`, `risks-residuals-2026-12-14.md`

- Статус (2026-12-21): **W8 protocol-guard done** — `lib/protocol-guard.ts` (1457 строк) разбит на barrel (45) + `lib/protocol-guard/{options,state,artifacts,persist,writes,runtime}.ts` (121/371/206/178/58/694, каждый < 700); поведение без изменений (1095 тестов, 39 файлов, kit-verify 6/6); граф импортов `lib` ацикличен (`test/import-graph.test.ts`, цикл `team/service ↔ tools` разорван листом `lib/team/tool-types.ts`). Live interrupt smoke (`tools/live-team-interrupt-smoke.ts`) зелёный: `outcome=interrupted` за 16 с при 60-секундной команде.
- Статус (2026-12-21, W8 закрыт полностью): **`context-lint` и `tools` разбиты** без изменения поведения и публичной поверхности — `lib/context-lint.ts` (2482) → barrel (51) + `lib/context-lint/{types,text,collect,mask,findings,links,sections,checks,lint}.ts` (198/161/169/281/256/354/522/233/371); `lib/tools.ts` (1992) → barrel (46) + `lib/tools/{catalog,schema-registry,session-format,session-index,files,types,read-schemas,validate-report-tool,small-tools,sessions-tool,session-stats-tool,register}.ts` (233/102/254/406/97/28/27/122/207/212/215/251), каждый < 700 строк; тесты без изменения ожиданий (1097 тестов, 39 файлов), `test/import-graph.test.ts` расширен бюджетами context-lint/tools, граф импортов ацикличен, kit-verify 6/6, pack-smoke OK.

- Статус (2026-12-21, runtime mode switch + Desktop UI): **`light`/`team`/`full` переключаются на лету** без переустановки и перезапуска — `/uni [light|team|full|reset]`, RPC `orchestrator.uni` (`getMode`/`setMode`/`resetMode`, событие `rpc.orchestrator.uni.changed`), GUI-часть Desktop (`./gui-experimental` → `gui/plugin.toml`, capability `server-rpc`: пилюля `Uni · <mode>` над composer'ом и строка «Режим плагина» в Settings › Plugins); выбор хранится per-location в `ctx.storage` (`orchestrator.uni/plugin-mode/v1/<encoded directory>`) и сбрасывается `/uni reset` к `options.mode`; слой режима снимается/создаётся заново, журнал и session index живут. Тесты: 1175 в 40 файлах (1173 pass, 2 skip); live-smoke `tools/live-mode-smoke.ts` на реальном OpenCode 2.6.6: `light → team → full → light` без рестарта.
- Статус (2026-12-21, Team tasks UI + релизный аудит): **Desktop-панель Team tasks** добавлена в GUI-часть (`ctx.AddPanel`: read-only RPC `orchestrator.uni.getTeam` с атомарным `boardSnapshot` (лимит 100 + total), статусы/владельцы/блокеры/аренда/evidence, counts/members/telemetry; live-reload по `rpc.orchestrator.uni.teamChanged` и `changed`, Refresh, состояния loading/error/unavailable/disabled, локали en/ru); релизный кандидат 0.19.0 прошёл 4 раунда правок по находкам `empiric`/`invariant`: bounded host-await (storage/emit/listener/apply/cleanup/transform registration/GUI RPC 10 с), одноразовый reconcile с disposed-guard, fail-closed partial storage, атомарный boardSnapshot, mutating-only `teamChanged`, `event.location.directory`, ошибка поверх кэша; тесты 1184 в 40 файлах (1182 pass, 2 skip), kit-verify 6/6, pack-smoke OK, live-mode-smoke зелёный (light → team → full → light, getTeam-стадии); ворота redteam (R1/R2 закрыты в раунде 5: `task.wait(0.5)` в GUI, bounded synthetic/journal в `/uni`; R4 CHANGELOG) → meta — см. `reports/summary-release-mode.md`.
- Статус (2026-12-21, семантика режимов исправлена по отзыву): **`light` больше не отключает оркестратор** — kit-агенты (`orchestrator`, аудиторские субагенты, `fix-runner`), reference и опции `model`/`agents`/`costPolicy` регистрируются во всех режимах и переживают переключение; профили аддитивны: `light` = оркестратор без Team/guard'ов, `team` = + командное ядро, `full` = + write/protocol guard'ы и гейт доказательств. Обновлены UI-подписи Desktop, `/uni`, README/справочник ru/en, тесты и live-smoke.

## 1. Цель

Привести проект в состояние, где:

1. публичные утверждения (README, CHANGELOG, migration, npm) совпадают с проверенным поведением;
2. критический дефект path-guard закрыт, а границы guard'а описаны честно;
3. бюджет и доказательность измеряются по той единице, которую обещает kit;
4. сложность и prompt-бюджет не растут быстрее ценности;
5. у проекта есть воспроизводимое доказательство пользы — или честная перепозиция в личный инструмент.

## 2. Критерии успеха (Definition of Done плана)

- [ ] `README`, `CHANGELOG`, `docs/*/migration.md`, `package.json`, npm и git-тег говорят одну версию и один статус релиза.
- [ ] `decideEdit("reports/.. /src/x.ts", ...)` и hard-stop-классификатор возвращают `deny`; есть regression-тесты на Windows-адверсарию.
- [ ] `validate_report` не принимает отчёт с несколькими SGR-блоками, глубокой вложенностью или переполненным списком ошибок без явного `truncated`.
- [ ] `session_stats`/hard stop агрегируют root + subagents; тест «root + 2 ребёнка > 200k» блокирует/останавливает срез.
- [ ] `eval --gate` падает при регрессе recall/FP/cost и фиксирует provenance (host, plugin, prompts, model, seed).
- [ ] Live-host smoke на пиннутой версии OpenCode — обязательный release gate.
- [ ] CI зелёный на Ubuntu и Windows; `npm pack` + install-smoke проходит; `verify:kit` работает после `npm install` и `bun install`.
- [ ] `context_lint` по агентам и обязательным докам проходит собственные бюджеты (или исключения явно задокументированы).
- [ ] README содержит ограничения, security-модель, стоимость/время, «когда не использовать»; accepted risks не спрятаны.
- [ ] Решение о позиционировании зафиксировано: публичный продукт или личный kit.

## 3. Рамки

Входит:

- правда о релизе, guard, report integrity, CI/release safety;
- бюджет среза, eval, prompt diet, декомпозиция сложности;
- документация/UX и доказательство ценности.

Не входит:

- новые агенты, tools и фичи до закрытия P0/P1;
- GUI, маркетплейс-продвижение, 1.0;
- обещание macOS-поддержки без CI;
- песочница/полноценный sandbox: если нужна — это отдельный проект.

## 4. Решения владельца (до старта работ)

| ID | Вопрос | Варианты | Рекомендация |
|---|---|---|---|
| D1 | Позиционирование | публичный продукт / личный kit / гибрид | сначала личный kit; публичный — после W6 и W9 |
| D2 | Threat model guard | протокол (случайные ошибки) / граница безопасности (sandbox) | протокол + честное имя; path-баг чинить всё равно; shell-записи документировать |
| D3 | Релизный процесс | auto-publish с main / semantic-release + changelog + approval | changelog-плагин + environment approval; публикация только после live smoke |
| D4 | Платформы | Windows-first / Windows+Linux / +macOS | Windows + Linux в CI; macOS — без обещаний до появления джобы |
| D5 | Бюджет | per session / per slice (root + subagents) | per slice; `hardStopMode: "block"` — opt-in, но реально блокирующий |

Без D1–D5 работы W5, W7 и W9 могут пойти в разную сторону; W1–W4 от них не зависят.

## 5. Волны

| Волна | Работы | Приоритет | Оценка | Результат |
|---|---|---|---|---|
| 0 | D1–D5, release freeze | P0 | 0.5 дня | зафиксированы рамки и решения |
| 1 «Trust» | W1, W2, W3, W4 | P0 | ~10 инженерных дней | публичная правда, закрытый guard-баг, защищённый релиз |
| 2 «Measurement» | W5, W6, W7 | P1 | ~20 дней | бюджет среза, внешний eval, сокращённый prompt |
| 3 «Sustainability» | W8, W9 | P2 | ~18 дней | поддерживаемая архитектура, доказанная/честная ценность |

Минимальный «trust»-срез, если времени мало: **W1 + W2 + W4** (~7 дней). W3 можно сделать сразу после.

## 6. Работы

### W1. Синхронизация правды о релизе

- Приоритет: P0. Оценка: S (0.5–1 день). Зависимости: нет.
- Проблема: README говорит `0.5.1`, CHANGELOG/migration — «0.9.1–0.11.0 не опубликованы, npm на 0.9.0», `package.json` — `0.1.0`, фактически npm/GitHub — `0.10.0`.

Изменения:

- выбрать один источник версии: `semantic-release` + `@semantic-release/changelog` + `@semantic-release/git` **или** версия только в git-теге/npm, а README ссылается на Releases без хардкода;
- переписать `README`/`README.ru`, `CHANGELOG`, `docs/*/migration.md`; убрать «not published» и «still point at v0.9.0»;
- перенести `risks-*.md` в `docs/risks/` или `reports/`, обновить ревизии; включить краткий блок accepted risks в README;
- добавить `tools/release-truth.ts`: сверяет README-строку о релизе, верхнюю секцию CHANGELOG, `package.json` (если политика требует), `git describe --tags`; exit 1 при расхождении;
- добавить шаг `release-truth` в `verify:kit` и CI.

Приёмка:

- [ ] `grep -R "0.5.1\|not been published\|still point at v0.9.0" README.md README.ru.md CHANGELOG.md docs/*/migration.md` пуст;
- [ ] `bun tools/release-truth.ts` → 0 на HEAD и на теге;
- [ ] `npm view opencode-orchestrator-uni version` совпадает с `git describe --tags` (после релиза);
- [ ] в README есть ссылка на accepted risks и фактическую версию.

Проверка:

```sh
bun tools/release-truth.ts
git describe --tags --always
npm view opencode-orchestrator-uni version
```

### W2. Path-guard и hard-stop: закрыть Windows-обход

- Приоритет: P0. Оценка: M (2–3 дня). Зависимости: W1 не нужен; общий path-helper выносится внутри W2, W8a его формализует позже.
- Проблема: `reports/.. /src/x.ts` → `allow` в `decideEdit` и в `classifyHardStopTool`; `trimWindowsTrailing` превращает `.. ` в пустой сегмент. Дополнительно: 8.3-имена (`SRC~1`), symlink/junction, trailing dot/space, shell-записи.

Изменения:

- вынести один общий нормализатор путей для `write-guard` и `session-budget`;
- на Windows: любой сегмент с trailing dot/space считать подозрительным и **deny** (fail-closed), а не эмулировать Win32; `..` обрабатывать до trim;
- после лексической проверки — containment через `realpath` существующего родителя (для нового файла) с таймаутом; ошибка резолва → deny для guard;
- добавить regression-матрицу: `reports/../src`, `reports/.. /src`, `reports/.../src`, `SRC~1/reports`, `reports/link -> src`, `docs/planning/../../src`, нормальные `reports/x.md` и `docs/planning/x.md`;
- проверить фактическое поведение хоста: пропускает ли `edit` путь с trailing space до hook'а; зафиксировать live-репро;
- обновить README/reference: «artifact policy, not sandbox»; убрать «keeps the orchestrator out of source»; прямо описать shell-записи и fail-open.

Приёмка:

- [ ] unit-тесты на всю матрицу; `decideEdit` и `classifyHardStopTool` согласованы;
- [ ] live-репро на Windows: обход отклонён;
- [ ] обычные artifact-пути не задеты;
- [ ] README не обещает sandbox.

Проверка:

```sh
bun test ./test/write-guard.test.ts ./test/session-budget.test.ts
bun -e 'import {decideEdit} from "./lib/write-guard.ts"; console.log(decideEdit("reports/.. /src/x.ts","C:/ws","win32"))'
```

### W3. Целостность отчётов и доказательств

- Приоритет: P0. Оценка: M (2–3 дня). Зависимости: нет.
- Проблема: `validate_report` проверяет форму, берёт последний JSON-блок, не ограничивает глубину/объём ошибок; у `invariant` нет `evidence`; `meta` проверяет поля, а не команды.

Изменения:

- `selectReportJson`: контракт «один SGR-блок»; несколько блоков с `schema` → `E_MULTIPLE_BLOCKS`; либо явный `--allow-multiple` с предупреждением;
- depth-limit (например, 64) и cap ошибок (например, 50) с `truncated: true`; `max_bytes` применять до `JSON.parse`; ловить `RangeError`;
- `schemas/invariant.v1.json`: добавить обязательный `evidence` (команда/наблюдение) к находке; обновить промпт, схему, тесты;
- `meta`: требовать `command`, `rc`, `output` для каждой проверенной находки; sample-тест «отчёт без evidence → fail»;
- добавить adversarial-тесты: два блока, 2-МБ вложенный JSON, 1000 ошибок, битый JSON.

Приёмка:

- [ ] `validate_report` возвращает `E_MULTIPLE_BLOCKS`/`E_LIMIT`/`truncated` на адверсарии;
- [ ] `invariant` без evidence невалиден;
- [ ] `meta` не может пройти на отчёте без проверяемых команд.

### W4. CI и release safety

- Приоритет: P0. Оценка: M (2–3 дня). Зависимости: W1 (release gate), W2/W3 (тесты).
- Проблема: CI только Ubuntu; Windows-специфичный код не исполняется; release публикует с main после Linux-тестов; live smoke нет; `verify:kit` падает после `bun install` на Windows; `npm pack`/install не проверяются.

Изменения:

- `windows-latest` job: `npm ci`, `typecheck`, `test`, `lint`, `bun tools/kit-verify.ts`;
- `verify:kit`: искать `name.cmd`, затем `name.exe`, затем `name`; либо резолвить бинарник через Bun/Node;
- `npm pack` + install-smoke в temp-каталог: импорт плагина, проверка id/агентов/tools;
- live smoke: скрипт поднимает OpenCode с пиннутой версией и временным конфигом, проверяет регистрацию агентов/tools, permission hook и `session_stats`; запуск nightly/перед релизом;
- release workflow: `environment: release` с approval; обязательные `verify:kit` + live smoke; не публиковать каждый push в main до закрытия W1–W3;
- запинить Bun и версию OpenCode в CI.

Приёмка:

- [ ] CI зелёный на Ubuntu и Windows;
- [ ] `npm pack` + install-smoke проходит;
- [ ] `verify:kit` проходит после `npm install` и после `bun install`;
- [ ] релиз без live smoke невозможен.

### W5. Бюджет среза: агрегация root + subagents

- Приоритет: P1. Оценка: L (4–6 дней). Зависимости: D5, W8a (options schema), spike по host API.
- Проблема: бюджет считается по `sessionID`, без `parentID`; каждый субагент получает свои 200k; hard stop не наследуется; `hardCostUsd` и pre-tool block отсутствуют; конфиг без схемы.

Изменения:

- определить срез = root + все descendants; агрегировать usage через `session.get`/session index; `session_stats.slice` с totals;
- hard stop в root проверяет бюджет всего дерева; при `block` — блокировать spawn/дорогие tools; при `note` — один note;
- добавить `hardCostUsd` (или явно объявить вне scope и убрать слово «budget» из обещаний);
- учитывать context window модели (`input.model` или config `contextWindow`), откалибровать `estimateTokens`;
- один типизированный `PluginOptions` + JSON-schema; неизвестные ключи и невалидные enum — warning + безопасный дефолт, для `block` — громкий warning;
- тесты: root + 2 ребёнка, сумма > 200k, block/note; спавн после стопа; конфиг с опечаткой.

Приёмка:

- [ ] тест дерева доказывает агрегацию и наследование;
- [ ] `session_stats` показывает slice totals;
- [ ] `hardStopMode: "block"` реально блокирует инструменты;
- [ ] опечатка в конфиге не проходит молча.

### W6. Eval v2 и live smoke

- Приоритет: P1. Оценка: L (5–8 дней + бюджет моделей). Зависимости: W4 (smoke), W5 не обязателен.
- Проблема: 3 игрушечных кейса, 1 модель, 1 прогон, ключ из отчётов тех же ролей, baseline невоспроизводим, `selfcheck` не падает, гейта нет.

Изменения:

- внешний ключ: человек пишет дефекты до прогона, независимо от отчётов kit;
- 5–10 реальных задач из истории проекта; 2–3 модели; 3 прогона; temperature 0/seed;
- provenance: commit плагина, версия OpenCode, хэши промптов/агентов, модель, seed, конфиг;
- метрики: recall, false positives, invalid reports, cost, time; пороги; `--gate` exit 1;
- `selfcheck` с assert; `recompute` не перезаписывает baseline;
- live smoke как в W4, но с проверкой реальных hooks.

Приёмка:

- [ ] `bun eval/run.ts --gate` падает на искусственном регрессе;
- [ ] отчёт содержит provenance и воспроизводимую команду;
- [ ] live smoke проверяет загрузку плагина и permission hook;
- [ ] baseline-артефакты консистентны (`validReports` = сумме `reportValid`).

### W7. Prompt diet

- Приоритет: P1. Оценка: L (4–6 дней). Зависимости: W6 (baseline для A/B).
- Проблема: orchestrator 4.5k токенов при собственном MAJOR-пороге 2.5k; обязательное чтение ~18.9k; reference 21k; описания tools раздуты.

Изменения:

- цель: orchestrator ≤ 2.5k токенов; обязательные process-доки ≤ 8k; reference — по запросу; описания tools ≤ ~150 слов;
- вынести дублирующиеся правила в один источник; убрать 14 упоминаний ship-условия и повторы «150 tool»;
- сократить `session_stats`/`sessions` descriptions, вынести детали в reference;
- прогнать `context_lint` по агентам/докам; исключения — явно;
- A/B до/после на eval W6: recall не ниже baseline, cost не выше.

Приёмка:

- [ ] `context_lint` по kit проходит (или исключения перечислены);
- [ ] суммарный prompt-бюджет ≤ 8k + orchestrator ≤ 2.5k;
- [ ] eval не хуже baseline;
- [ ] ни одно правило не существует в двух версиях.

### W8. Декомпозиция сложности

- Приоритет: P2. Оценка: L (5–8 дней). Зависимости: W2 (общий path helper), W5 (options schema).
- Проблема: `session-budget.ts` 4463 строки / 160 объявлений; `tools.ts` 1925; `protocol-guard.ts` 1422; дубли утилит; цикл `index.ts ↔ session-budget`.

Изменения:

- W8a (срочно): вынести shared path normalization и options schema;
- W8b: разбить `session-budget` на `options`, `usage`, `compaction`, `persistence`, `hooks`; цель — каждый модуль < 1.5k строк;
- убрать дубли `addSaturated`/`asRecord`/`errorMessage`; разорвать цикл импортов;
- разбить тесты-простыни (< 2k строк на файл), вынести фикстуры в `test/support`;
- без изменения поведения: только переносы + тесты.

Приёмка:

- [ ] tsc/lint/tests зелёные;
- [ ] нет циклов импортов;
- [ ] `session-budget` разбит, каждый модуль < 1.5k строк;
- [ ] тесты не потеряли покрытие.

### W9. Продукт, документация, UX

- Приоритет: P2. Оценка: L (5–10 дней). Зависимости: W6 (цифры), D1.
- Проблема: 0 звёзд/0 issues/1 автор; README без ограничений; quick start без примера; accepted risks не в README/npm; нет доказательства пользы.

Изменения:

- README: «что это / чем не является», security-модель, ограничения, стоимость/время, «когда не использовать», пример сессии, troubleshooting;
- перенести принятые риски в README и в npm (`files`), с датой и ревизией;
- опубликовать benchmark W9 по протоколу из handoff: 20–30 задач (pilot 5), prereg с H1–H4 и порогами, исполнительный оракул, blinded scoring, парная статистика, raw data; 2–3 модели, A/B против single-agent и `oh-my-opencode`;
- если преимущество не доказано — перепозиционировать в личный kit и убрать продуктовый язык;
- bus factor: issue/PR templates, roadmap, good first issues, второй maintainer или явная пометка «personal».

Приёмка:

- [ ] новый пользователь проходит пример аудита < 10 минут;
- [ ] README-обещания подтверждены тестами/eval;
- [x] benchmark воспроизводим локально (prereg + analyzer + 39 comparison.json);
- [ ] benchmark опубликован (push/PR/merge ждёт решения владельца);
- [x] prereg закоммичен до прогона; CI и effect size — в `benchmark-2026-12-11.md`; raw data локально (gitignored);
- [x] решение D1 зафиксировано: рекомендация — личный/нишевый audit kit, не общий продукт.

## 7. Порядок и зависимости

```
Wave 0: D1–D5 + release freeze
   │
Wave 1: W1 ── W2 ── W3 ── W4
   │                    │
Wave 2: W8a ── W5       W6 ── W7
   │                    │
Wave 3: W8b ─────────── W9
```

- W1, W2, W3 можно вести параллельно (разные файлы), W4 — после W1.
- W2 сам выносит общий path-helper (минимум для guard/hard-stop); W8a формализует его и добавляет options schema до W5; W8b — после W5.
- W7 требует baseline W6; W9 требует цифр W6.

## 8. Оценка

| Работа | Оценка | Комментарий |
|---|---|---|
| W1 | 0.5–1 день | в основном текст + один скрипт |
| W2 | 2–3 дня | нормализация, realpath, тесты, live-репро |
| W3 | 2–3 дня | схемы, валидатор, тесты |
| W4 | 2–3 дня | Windows CI, pack/install, release gate |
| W5 | 4–6 дней | агрегация, schema, тесты |
| W6 | 5–8 дней | внешний ключ, модели, гейт |
| W7 | 4–6 дней | prompt diet + A/B |
| W8 | 5–8 дней | рефакторинг |
| W9 | 5–10 дней | README, benchmark, community |
| **Итого** | **~30–48 дней** | один инженер; part-time — 2–3 месяца |

## 9. Риски плана и меры

1. **Prompt diet сломает качество аудита.** Мера: baseline W6, A/B, тег до/после, поэтапное сокращение.
2. **Рефакторинг сломает загрузку плагина.** Мера: contract-тесты, live smoke, без изменения поведения в W8.
3. **Live smoke дорогой/нестабильный.** Мера: пин версий, nightly, отдельный self-hosted runner; без него релиз не публикуется.
4. **Host API не даёт `parentID`/hook для бюджета.** Мера: spike 0.5 дня; fallback на session index; если невозможно — честно оставить per-session и убрать обещание «slice».
5. **Benchmark покажет отсутствие преимущества.** Мера: decision gate после W6; перепозиция в личный kit — валидный исход.
6. **Bus factor/ресурсы.** Мера: WIP-лимит (одна волна), P0 раньше P1, не начинать W9 без W6.

## 10. Что не делаем

- не добавляем новых агентов/tools до закрытия P0;
- не обещаем sandbox/security, пока shell не ограничен;
- не публикуем 1.0 и не идём в маркетинг до W6/W9;
- не поддерживаем macOS без CI-джобы;
- не расширяем eval «на глазок» — только внешний ключ и воспроизводимость.

## 11. Первый спринт (эта неделя)

1. D1–D5, release freeze.
2. W1: убрать четыре версии правды, добавить `release-truth`.
3. W2: воспроизвести `reports/.. /src`, починить нормализатор, добавить regression-тесты.
4. W4 (минимум): Windows job + фикс `verify:kit`.
5. W3: начать с `selectReportJson` (multi-block, depth, caps).

Критерий выхода из спринта: README/CHANGELOG/package/npm согласованы; `reports/.. /src` denied; Windows CI зелёный; тесты не деградировали.
