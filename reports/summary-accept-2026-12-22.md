# Свод приёмки `accept-2026-12-22` — ветка `fix/cache-notes-1`

- Ревизия круга 1: HEAD `6cbe59543ea9fe614446f2f73f9dc1a7c22acbff` (tree `8df18129f1c0c158fa769f260d157e1fd2c6f3df`), база `8a7b6a2c632872e734caf504e508f1645ef1c04e`, prior ready `337d65cc29f840ede114c400b3bfb42ed1314924`. Диапазон: полный 64 файла (+9547/−2331), дельта `337d65c..HEAD` 56 файлов (+8736/−2177). Ветка не запушена.
- Бриф: `reports/case-accept-2026-12-22.md`; риски: `reports/risks-accept-2026-12-22.md`; diff-context: `reports/context-337d65cc29f8-6cbe59543ea9.md`, `reports/context-8a7b6a2c6328-6cbe59543ea9.md`; snapshot: `222d7e9b24970854eb0d970075294038e7bc4b965708acba15c2d267ec507d39`.
- Режим: приёмка (аудит диапазона); правки только после фиксации свода; писатель — `fix-runner`; re-audit — resume тех же сессий.

## Вердикты ролей (круг 1)

| Роль | Сессия | Вердикт | Ключевое |
|---|---|---|---|
| factcheck | `ses_d6429b07bffe4FWGAudq4irQG6` | ok | 20 коммитов/файлы/guard-строки/baseline подтверждены; нюансы: warm cost, RU 6669/6670, JSON head 110309d (раскрыто в MD) |
| empiric | `ses_d64276089ffej8Hk6TzSkLLkcc` | ready | Базовые прогоны: 1221/40 (1219 pass, 2 skip, 0 fail), verify:kit 6/6, locale 17/17, typecheck, node check, pack-smoke OK; A1–A8 подтверждены независимыми пробами (schema-diff 17 tools=0; Team scenario 17/17 + 115 tests; cache-metrics 5000 fuzz=0 mismatches; baseline пересчитан 99.1317%; note-persist reload/2M/`/handoff` ок); findings E1–E3 (доки); not_verified: живой Desktop, полный live-cache-smoke, live task-4/5/7/8, mutation P0–P2 |
| invariant | `ses_d64276089ffdGqxdlfo6y0bNTq` | ready | 12/12 инвариантов held; temp-копия: bun test 1221/40 (1218 pass, 3 skip, 0 fail), locale parity 68/68, prompt-budget 5/5 (RU 6669/6670); ledger BC/fail-open/идемпотентность/note-persist/cache-metrics/context-notes/GUI/modes — held; мутации убиты 5/6 (выжила I3); findings I1–I4 |

- **MAJOR-находок нет** → перекрёстная верификация MAJOR (Фаза 3.5) не применима. **Refuted list: пуст** (находок с вердиктом refuted нет).
- Статус круга: `ready` у обеих ролей при 0 MAJOR, 5 MINOR + 2 NIT → по критерию ready их нужно закрыть или явно принять; блокирующих нет; правки MINOR/NIT — через `fix-runner`, затем re-audit тех же сессий и ворота redteam → meta.

## Консолидированные находки

| ID | Severity | Источник | Локация | Суть | Решение |
|---|---|---|---|---|---|
| C1 | MINOR | invariant I1 | `lib/team/service.ts:1143-1144` | main auto task корня после idle + рестарта за границей lease залипает `in_progress + leaseExpired` (root-ветка `handleAutoStarted` не продлевает lease и не переоткрывает; спасает только goal.changed(active)); искажает counts/telemetry | исправить: продлевать lease существующей in_progress main-задачи при новом started (без bump revision, как child) либо переоткрывать; тест idle→>leaseMs→started |
| C2 | MINOR | invariant I2 | `lib/team/service.ts:1328-1345` | `rpc.opencode.goal.changed` дочерней сессии (`ses_a`) перезаписывает main-задачу корня (subject/description/lease) | исправить: зеркалить только при `sessionID === rootId` (root-only); тест: goal ребёнка не трогает main корня |
| C3 | MINOR | invariant I3 | `lib/team/board.ts:622` | мутационная дыра: удаление `|| limits.requireEvidence` в `complete` проходит весь suite (1218 pass); нет теста для `requireEvidence:true` + `evidence_required:false` (ручной complete без evidence должен быть `TEAM_EVIDENCE_REQUIRED` и evidenceCheck-отказ) | исправить: добавить тест(ы) на policy OR (не ослаблять гейт) |
| C4 | MINOR | empiric E1 | `README.md:118`, `README.ru.md:118` | README обещает «первые 100 задач» в таблице, GUI показывает 10 строк + Show more/Collapse (RPC грузит до 100; reference точен) | исправить формулировку README EN/RU (100 = лимит загрузки RPC, 10 = превью с Show more/Collapse) |
| C5 | MINOR | empiric E2 + factcheck | `docs/planning/cache-round2-2026-12-22.md:20` | тёплый cost 0.000417 (усечение), точное 0.000417684 → округление 0.000418 | исправить на 0.000418 |
| C6 | NIT | empiric E3 + factcheck | `docs/planning/cache-round2-2026-12-22.md:33`, `docs/planning/plan-tool-description-diet-2026-12-22.md:20` | «RU mandatory 6670/6670 zero headroom» устарело: фактически 6669/6670 (1 токен; 6670 было на 337d65c до 3425532) | исправить обе planning-строки на 6669/6670 (1 токен запаса); guard не менять |
| C7 | NIT | invariant I4 | `lib/team/tools.ts:307-308` | описание `list_agents` не перечисляет новые поля `title/active/lastActiveAt` (дрейф контракта) | исправить описание в пределах бюджета (max desc ≤260, sum ≤4800; проверить prompt-budget) |

## Доказательства (кратко)

- Empiric: `bun test ./test/` → 1219 pass, 2 skip, 0 fail, 1221/40; `verify:kit` 6/6; `check:locales` 17/17; `typecheck`/`node --check` OK; `pack-smoke` OK; A1 schema-diff=0 (17 tools, изменены 16 descriptions), бюджет 4706/4800, max 250/260; A2/A5 own scenario 17/17 + 115 tests; A7 baseline recompute: warm 99.1317%, all 81.3796%, cost 0.000417684; cache-metrics 20 asserts + 5000-input differential 0 mismatches; note-persist: 8 tests + C1 11 + own parse/merge 5/5; 2M/`0` opt-out и `/handoff` шаг 7 EN/RU.
- Invariant: ledger legacy/битые origin/sessionID декодируются, origin/sessionID не текут в view/board; maxTasks skip; 2 параллельных started → 1 задача/seq=1/revision=1; 16 hostile-событий + ошибка storage → 0 исключений; note-persist warned/pending reload и сброс pending после доставки; cache-metrics границы/cold/warm/fallback; locale keys 68/68; мутации: origin-leak 2 fail, settle-latch 1 fail, GUI-color 1 fail, cache-hint 2 fail, cold-boundary ловится; выжила OR evidence (I3).
- Factcheck: ветка/HEAD/tree/main/диапазоны/коммиты/файлы/guard-строки/shipped-files/baseline JSON↔MD подтверждены; нюансы C5/C6 и JSON head 110309d (раскрыто в MD), summary.warmHitRate 81.38% из-за seed (99.13% — turns 2–5, объяснено).

## Coverage gaps / not_verified (кандидаты; см. `risks-accept-2026-12-22.md`)

- Живой Desktop-рендер GUI после фиксов (marker/wrap/renderMenu/detail/таблица) — unit/mock + исходники; нужен перезапуск/скриншот владельца.
- Полный live-прогон `tools/live-cache-smoke.ts` не повторялся (baseline пересчитан из сохранённого JSON; n=1, один провайдер/модель).
- Live-наблюдение task-4/5/7/8 и живые host-события — авторские/mock; полный набор `verify:kit`/`typecheck` invariant не гонял (гонял empiric).
- Raw `cache-ab-2026-12-21.md` удалён (перенесённый принятый риск; частично закрыт `cache-round2-…json`).
- Контрактные пробелы (invariant): rename корня не обновляет subject main; область goal.changed дочерних (закрывается C2 root-only); переупорядоченный idle после нового started завершит активную auto-задачу; смена `maxCharsPerSession` на 0 после reload при persisted pending=true доставит заметку (лимит 0).
- RU prompt budget 6669/6670 (1 токен запаса) — нулевой/почти нулевой запас сохраняется как принятый риск.

## Статус

- Круг 1 зафиксирован на ревизии `6cbe595` до правок. Правки C1–C7 — в `fix-runner` (один писатель), затем re-audit дельты в тех же сессиях (`empiric` `ses_d64276089ffej8Hk6TzSkLLkcc`, `invariant` `ses_d64276089ffdGqxdlfo6y0bNTq`), свод обновляется; далее ворота `redteam` → `meta` (SHIP ⟺ meta.gate=pass ∧ closing_list пуст/закрыт ∧ coverage_gaps приняты владельцем).

## Круг 2 (после правок C1–C7, коммит `277712482da1dd72068b024401f063d047ad2f12`)

- Ревизия: HEAD `277712482da1dd72068b024401f063d047ad2f12` (tree `78863f442d788e0d9bffb9766d278c550adfe534`), дельта `6cbe595..2777124` 10 файлов (+211/−15). Fix-runner: `fix-runner/v1` commit `2777124…`, все C1–C7 `closed`.
- **empiric** (`ses_d64276089ffej8Hk6TzSkLLkcc`): **ready**; прогоны: 1224/40 (1222 pass, 2 skip, 0 fail), verify:kit 6/6, locale 17/17, typecheck/node check OK; C1–C7 — **confirmed** (независимые сценарии + temp-мутации убивают новые тесты); новая находка **E4 NIT** (`lib/team/options.ts:31` JSDoc и `lib/team/tools.ts:87` описание `evidence_required` намекают на override, политика — OR).
- **invariant** (`ses_d64276089ffdGqxdlfo6y0bNTq`): **ready**; C1–C7 — **confirmed**; temp-копия: 1224/40 (1221 pass, 3 skip — env-расхождение), мутации дельты 7/7 убиты (C1 rollback/revbump/shorten, C2 guard, C3 OR@622/629/both); новая находка **I5 NIT** (гонка: удаление main между `ledger.read` и `transact` → новая main с fallback-subject `"Main task"` вместо title); contract gap: root-started продлевает lease любой in_progress main независимо от ownerId; root rename не зеркалится (принятый ранее).
- MAJOR/refuted: нет. Открыты только **E4 (NIT) + I5 (NIT)** → fix-runner resume (`ses_d641f3dcafferhFmukWTOnIuqh`) закрывает E4 (формулировки OR, бюджет описаний) и I5 (subject внутри ветки создания `transact` + тест). После отчёта — финальный re-audit круга 3 (обе сессии, точечно) → ворота redteam → meta.

## Круг 3 (после правок E4–I5, коммит `dd3eb91edf8d234aa3a8d9d7ee313c5222d185af`)

- Ревизия кандидата Xn: HEAD `dd3eb91edf8d234aa3a8d9d7ee313c5222d185af` (tree `2a18be1508fe6cbae7fe0cb8c8c6a7eff74a52d3`), база `8a7b6a2c632872e734caf504e508f1645ef1c04e`, дельта `2777124..dd3eb91` 7 файлов (+75/−9). Fix-runner resume `ses_d641f3dcafferhFmukWTOnIuqh`: E4/I5 `closed` (7 файлов; тесты 1225/40). Snapshot на фиксации Xn (включает audit-артефакты): `a5dca7b674bffc03a330cbe43ff8b989bcea93021279a4fc6a211fc6ca4a0cc3`; авторитет — commit/tree.
- **empiric** (`ses_d64276089ffej8Hk6TzSkLLkcc`): **ready**; 1225/40 (1223 pass, 2 skip, 0 fail), verify:kit 6/6, locale 17/17, typecheck/node OK; **E4 confirmed** (OR-формулировки, бюджет 4734/4800, max 250/260), **I5 confirmed** (старый код 2777124 + новый race-тест → rc=1; новый код → rc=0); C1–C3/C7 не ослаблены; новых находок нет.
- **invariant** (`ses_d64276089ffdGqxdlfo6y0bNTq`): **ready**; I5/E4 confirmed; мутации 5/5 убиты (откат service к 2777124, subject-const, OR-removed, root-only-removed, renew-rollback); async-transact оценён (bounded ≤timeoutMs, без deadlock, fail-open, renew без лишнего sessionInfo); temp 1225/40 (1222 pass, 3 skip — env); новых находок нет.
- **Итог приёмки: `ready`** у обеих ролей, MAJOR = 0, открытых findings нет, refuted пуст. Принятые риски/coverage gaps — `reports/risks-accept-2026-12-22.md` (требуют принятия владельцем для SHIP). Ветка: `fix/cache-notes-1`, HEAD `dd3eb91`, не запушена; правок после вердикта нет. Дальше — ворота: Фаза 8 `redteam` → Фаза 6 `meta`.

## Ворота redteam и круги 4–5 (фикс R1–R5, I6)

- **Redteam на `dd3eb91`** (`ses_d640eed87ffefvaHR9RBchR872`): **not_ready**, `closing_list: [R1]`; R1 MINOR (`cacheHitRateWarm` после reload по усечённому 64-сообщ. окну вместо fallback lifetime), R2 NIT (`goal.changed(paused)` первым событием создаёт активный main), R3 NIT (`rootOf`-fallback делает неразрешимую сессию корнем → ghost ledger), R4 NIT (`--min-warm-hit` гейтит summary 81.38% вместо steady 99.13%). База/A1–A4/A6/A8 confirmed.
- **Fix `c418a38`** (`fix(cache): close redteam findings R1-R4`, 13 файлов +354/−37; тесты 1230/40): R1 `messagesTruncated`/`windowTruncated` + fallback warm→lifetime + tests/docs; R2 paused no-op; R3 `isConfirmedRoot` guard + tests/docs; R4 `summarizeSteadyTurns` + steady-гейт + unit-тест.
- **Круг 4** (на `c418a38`): empiric `ready` (R1–R4 confirmed; 1230/40; verify:kit 6/6; locale 17/17; typecheck); invariant `ready` (R1–R4 confirmed; мутации 7/8 убиты; новая **I6 NIT** — wiring гейта `--min-warm-hit` не покрыт тестом: мутация `steadyWarmPercent→warmPercent` выживает); redteam resume `ready`, `closing_list: []` (R1/R2/R4 confirmed, R3 partial → новая **R5 NIT** — activity-heartbeat продлевает lease pre-existing ledger неразрешимой сессии, reference говорит «renewals skipped»; база 3×1230/40, verify:kit 6/6; один транзиентный сбой test-шага не воспроизвёлся).
- **Fix `68ba3b5`** (`fix(team): close final acceptance NITs R5-I6`, 9 файлов +128/−11; тесты 1232/40): R5 — EN/RU reference уточнены (auto-started renewal requires confirmed root; activity heartbeats renew live owned lease by sessionID in existing ledger, no ledger creation, no expired resurrection) + тест; I6 — `evaluateMinWarmHitGate` в `lib/cache-metrics.ts`, wiring в `live-cache-smoke.ts`, unit-тест (steady vs summary; undefined; <2 ходов; мутация steady→summary убита).
- **Круг 5** (на `68ba3b5`): empiric `ready` (R5/I6 confirmed; 1232/40 = 1230 pass, 2 skip, 0 fail; verify:kit 6/6; locale 17/17; typecheck/node OK; новая **E6 NIT** — reference пишет `session.step.*` продлевает аренду, но `session.step.streamed` в ledger не ходит (TEAM_ACTIVITY_EVENTS = started/ended/failed/execution.started); поведение корректно); invariant `ready` (I6/R5 confirmed; мутации I6 3/3 убиты; temp 1232/40 = 1229 pass, 3 skip); redteam resume **ready**, `closing_list: []` (R5/I6 confirmed; новых находок нет; 3×1232/40, verify:kit 6/6). Инцидент: при параллельном прогоне temp-мутация на мгновение затронула рабочий `lib/cache-metrics.ts` (invariant восстановил `git checkout --`); проверено: hash файла == HEAD, `git status` по коду чист (только ожидаемые modified `state.md`/`handoff` и untracked audit-артефакты); первый прогон empiric/redteam из-за этого дал транзиентный fail, повторные чистые прогоны зелёные.

## Финальный статус приёмки

- **Кандидат Xn (финал):** HEAD `68ba3b5ac4060c266a8b50c8a9da7398403d2b54` (tree `fcef15ecaef4b3e6ec682942ea08d4a1c28207a5`), ветка `fix/cache-notes-1`, база `8a7b6a2c632872e734caf504e508f1645ef1c04e`, не запушена. Правок кода/доков/тестов после вердиктов круга 5 нет.
- **Вердикты (круг 5):** empiric `ready` (`ses_d64276089ffej8Hk6TzSkLLkcc`), invariant `ready` (`ses_d64276089ffdGqxdlfo6y0bNTq`), redteam `ready` / `closing_list: []` (`ses_d640eed87ffefvaHR9RBchR872`). Factcheck ок (круг 1). **MAJOR = 0; refuted пуст.**
- **Findings:** всего 16 (C1–C7, E4, I5, R1–R5, I6, E6). Закрыто 15: C1–C7 → `2777124`; E4, I5 → `dd3eb91`; R1–R4 → `c418a38`; R5, I6 → `68ba3b5`. **E6 (NIT)** — не исправлялся, принят root как docs-nit (формулировка `session.step.*` в reference; код/комментарий `TEAM_ACTIVITY_EVENTS` точны) — зафиксирован в `risks-accept-2026-12-22.md` (#11) для принятия владельцем.
- **Проверки Xn:** `bun test ./test/` 1232/40 (1230 pass, 2 skip, 0 fail); `verify:kit` 6/6; `check:locales` 17/17; `typecheck`; `node --check gui/init.js` — подтверждены независимо (empiric/invariant/redteam).
- **Принятые риски / coverage gaps:** `reports/risks-accept-2026-12-22.md` — требуют явного принятия владельцем для SHIP. Дальше — Фаза 6 `meta` (после неё SHIP ⟺ `meta.gate=pass` ∧ `closing_list` пуст/закрыт ∧ `coverage_gaps` приняты владельцем).

## Фаза 6 — meta (завершена)

- **meta** (`ses_d63f0e5b0ffe8nLC1RaSwFDTui`): **verdict pass / gate=pass**, `closing_list: []`, `issues: []` (Xn `68ba3b5`, tree `fcef15ec…`, ветка не запушена). Независимо проверено: git HEAD/tree/base/дельты коммитов совпали со сводом; `bun test ./test/` 1232/40 (1230 pass, 2 skip, 0 fail, rc=0); prompt-budget+consistency 20 pass; `check:locales` 17/17; `tsc` rc=0; `node --check gui/init.js` ok; hash `lib/cache-metrics.ts` == HEAD blob, код в дереве чист; baseline пересчитан (99.1317% warm, cost 0.000418); роли: factcheck/v1 ×1, empiric/v1 ×5, invariant/v1 ×5, redteam/v1 ×3, fix-runner/v1 ×4 — валидные SGR в журналах; E6 корректно оформлен как принятый docs-nit; coverage_gaps честно перечислены. Meta-ограничение: сырые SGR ролей не материализованы файлами в `reports/` (подтверждены сводом и журналами сессий).
- **Итог:** `meta.gate=pass` ∧ `closing_list` пуст; **SHIP допускается после принятия владельцем только owner-level coverage_gaps** (`reports/risks-accept-2026-12-22.md`: #1–5, #9–10 — живой Desktop, провенанс/n=1 baseline, живые host-события, провайдеры кроме DeepSeek, mutation P0–P2, отложенные рычаги кэша, RU budget 1 токен) и решения о merge/publish. Инженерные пункты #6–#8, #11–#12 закрыты/приняты на уровне root (переклассификация в risks), не требуют решения владельца. Ветка `fix/cache-notes-1` не запушена; push/merge не выполнялись.

## Круги 6–7 (инженерные #6–#8, находки E6/E7/I7/R6/R7; Xn `e0c6491`)

- Владелец: «Делай 6,7,8» → **`4e1cff4`** `fix(team): close engineering items 6-8 …` (12 файлов, +408/−35; тесты 1238/40): #6 `TeamLedger.transact` post-write verify (bounded re-read, сверка writerId/epoch/seq → `TEAM_FENCED`, verify-read fail best-effort), #8a внутренний `goalLinked?` + root rename→main subject, #8b renew только root-owned main, #8c stale reordered idle guard по `event.created`, #8d pending session-output note drop при лимите 0, #8e `sessionInfo` вне transact (короткий lock), #7 verified, #8f docs. Артефакты приёмки — **`82245f1`**.
- **Круг 6** (empiric/invariant/redteam на `82245f1`/код `4e1cff4`): все **ready**; #6/#8a–#8e confirmed; найдены E7 MINOR (reordered started понижает watermark), I7 MINOR (тест #6 не покрывает same-seq overwrite), R6 NIT (root rename без confirmed-root для pre-existing main ghost), R7 NIT (=E7); E6 NIT оставался открыт. База: 1238/40, verify:kit 6/6, locale 17/17, typecheck.
- **`e0c6491`** `fix(team): close round-6 findings E6/E7/I7/R6/R7` (7 файлов, +155/−31; тесты **1241/40 = 1239 pass, 2 skip, 0 fail**; verify:kit 6/6; locale 17/17; typecheck; node check):
  - E7/R7: `rememberStartedCreated` — монотонный максимум `created`; тест 6000→4500→idle5000 in_progress, idle6500 completed; 2000→1000→idle1500 in_progress.
  - I7: тест same-seq overwrite writerId-only и epoch-only → `TEAM_FENCED` с actualSeq===expectedSeq.
  - R6: root-ветка `handleAutoRenamed` требует confirmed root (`sessionInfo`, без parentID, вне lock) до `ledger.read/transact`; ghost с pre-existing main не мутирует; тест.
  - E6: reference EN/RU — точный список `session.step.started|ended|failed` + оговорка `step.streamed` activity-only; grep чист.
  - contract docs: `goalLinked` не сбрасывается; verify-read `undefined/null` = best-effort успех.
- **Круг 7** (на `e0c6491`, tree `6c98ff033c8855727c798350e1a600de91cb6208`): empiric `ses_d64276089ffej8Hk6TzSkLLkcc` **ready** (E7/R7, I7, R6, E6, contract confirmed; прогоны 1241/40, verify:kit 6/6, locale 17/17, typecheck/node OK; новых находок нет); invariant `ses_d64276089ffdGqxdlfo6y0bNTq` **ready** (все confirmed; мутации watermark/writerId/epoch/R6-guard убиты; новая **I8 NIT** — удаление `|| verified.seq !== seq` выживает suite, seq-конъюнкт не засвидетельствован изолированно; код корректен, риск низкий — defense-in-depth); redteam `ses_d640eed87ffefvaHR9RBchR872` **ready**, `closing_list: []`, `findings: []` (R6/R7/I7/E6/contract confirmed; 3× прогоны 1241/40, verify:kit 6/6; прежде закрытые не ослаблены).
- **Финальный Xn: HEAD `e0c64918c436cbe72ef0c40d23868f852313fb33`** (tree `6c98ff033c8855727c798350e1a600de91cb6208`), ветка `fix/cache-notes-1`, база `8a7b6a2`; код в дереве == HEAD (незакоммичены только state/handoff — root). Правок после вердикта круга 7 нет.
- **Findings:** закрыты C1–C7 (→ `2777124`), E4/I5 (→ `dd3eb91`), R1–R4 (→ `c418a38`), R5/I6 (→ `68ba3b5`), E6/E7/R7/I7/R6 (→ `e0c6491`); **I8 (NIT)** принят root как engineering-NIT (defense-in-depth, код корректен) — зафиксирован в `risks-accept-2026-12-22.md`. MAJOR = 0; refuted пуст.
- **meta (Фаза 6):** предыдущий pass был на Xn `68ba3b5`; требуется повторный meta на Xn `e0c6491` (отчёты/свод/риски обновлены). SHIP ⟺ новый `meta.gate=pass` ∧ `closing_list` пуст ∧ owner-level coverage_gaps приняты владельцем + решение о merge/publish.

## Повторный meta на Xn `e0c6491` — ФИНАЛ

- **meta** (`ses_d63f0e5b0ffe8nLC1RaSwFDTui`, resume): **verdict pass / gate=pass**, `closing_list: []`, `issues: []`; Xn `e0c64918c436cbe72ef0c40d23868f852313fb33` (tree `6c98ff033c8855727c798350e1a600de91cb6208`), ветка не запушена. Независимо: git/дельты совпали; `bun test ./test/` 1241/40 (1239 pass, 2 skip, 0 fail), `verify:kit` 6/6, `check:locales` 17/17, `node --check gui/init.js` ok; код в дереве == HEAD; закрытие findings подтверждено re-audit'ом круга 7 (журналы SGR: factcheck ×1, empiric ×8, invariant ×7, redteam ×7, fix-runner ×6 — ok); I8 корректно оформлен как root-accepted NIT; owner-level coverage gaps #1–8 перечислены; 10/10 self_check applied; meta/v1 valid=true.
- Замечание meta (не блокирует): в строке 96 свода формулировка «15 закрыто ранее … E6 закрыт в e0c6491» смешивала «ранее» и E6 — исправлено выше на точный перечень.
- **Итог: `meta.gate=pass` ∧ `closing_list` пуст.** Для SHIP остаётся: явное принятие владельцем owner-level coverage_gaps #1–8 (`reports/risks-accept-2026-12-22.md`) и решение о commit артефактов/merge/publish; ветка `fix/cache-notes-1` не запушена, push/merge/релиз не выполнялись. PR-описание подготовлено: `reports/pr-accept-2026-12-22.md`.
