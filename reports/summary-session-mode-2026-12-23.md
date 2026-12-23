# Свод аудита `session-mode-2026-12-23` — per-session режим плагина (ветка `fix/session-mode-1`)

- **Кандидат Xn (финал):** HEAD `532d4f87fb670692e1ba3dd4507b96dec7f26123` (tree `81f952a66fe16fcf64e17029307afde50149a576`), база `main` = `3dccd288cc138312a919f69b2c0ad1fe9a599e87` (PR #25 merged, npm 0.20.0), ветка не запушена. Правок кода/доков/тестов после вердиктов круга 6 нет.
- **Диапазон:** `3dccd28..532d4f8` — 38 файлов (+4952/−1776); коммиты: `850feee` (feat), `4ee41e9`, `672e755`, `fd39e0f`, `4cd3080`, `176494e`, `532d4f8`.
- **Артефакты:** бриф `reports/case-session-mode-2026-12-23.md`; риски `reports/risks-session-mode-2026-12-23.md`; research `reports/research-session-mode-2026-12-23.md`; diff-context `reports/context-3dccd288cc13-850feee4cf86.md`; snapshot на финале (с audit-артефактами): `b365d90b924f8af620227624e69cdaa9c4845013b103c996a2f38ec196ff6a7b`. Авторитет — commit/tree.
- **Задача владельца:** переключатель режимов (light|full|team) на сессию; переключение в одной не ломает другие; новая (корневая) сессия берёт `options.mode`.
- **Решение:** override на корневой сессии `orchestrator.uni/plugin-mode/v2/session/<rootID>` (v1 per-location игнорируются; дети наследуют корень); один статический слой на локацию; per-session гейтинг tools/guards/Team/evidence; `/uni`/RPC/GUI с sessionID/rootID.

## Коммиты и круговая история

| Круг | Ревизия | Вердикты (empiric / invariant) | Находки и закрытие |
|---|---|---|---|
| — | `850feee` | impl (34 файла, 1244/40; verify:kit 6/6; locale 17/17; live smoke 2.6.7 OK) | — |
| 1 | `850feee` | empiric **ready** (E1 MINOR, E2/E3 NIT); invariant **not_ready** (**I1 MAJOR**, I2–I5 MINOR, I6/I7 NIT) | I1 подтверждён независимо empiric (4/4 пробы: reconcile после timeout откатывал новое переключение) → **`4ee41e9`** (I1–I7, E1–E3, contract gaps: generation/reconcile, error-cache, canonical cycle, GUI invalidation, namespace matcher, requireEvidence warn, rootID в ModeState/RPC/changed, docs; 1260/40) |
| 2 | `4ee41e9..fd39e0f` | invariant **not_ready** (**I8 MAJOR** = E4, I9 MINOR, I10 NIT); empiric **not_ready** (**E4 MAJOR**, E5 MINOR) | E4 подтверждён обеими ролями end-to-end (timeout setMode → успешный full → session.created(parent)→invalidate → release → storage/getMode team) → **`672e755`+`fd39e0f`** (logical map отдельно от read-кэша, reconcile captured previous+generation, walkRoot cacheEpoch/retry, GUI Team board reload, index jump/fallback 32, docs; 1271/40) |
| 3 | `4ee41e9..fd39e0f` | invariant **ready** (I11 MINOR, I12 MINOR, contract gaps); empiric **ready** (E6 MINOR = I11) | I11/E6 — reconcile не синхронизирует read-кэш `overrides` (оконное чтение кэширует late-raw team); I12 — read error/invalid перед timeout set трактует previous как no-key и удаляет существующий stored override → **`4cd3080`** (sync read-cache + cacheEpoch/loading, `readOverride {value,known}`, unknown previous bounded re-read, reset unknown no-op, E4 RPC-тест на оконное чтение, docs unknown previous/retry 3/ModeState gap; 1278/40) |
| 4 | `4cd3080` | invariant **ready** (2 contract gaps); empiric resume **ready** (без runtime-проб, not_verified); свежая empiric `ses_d5f4bc380ffeCvvcE7Run3Jn7Z` **not_ready** (**E7 MAJOR**, E8 NIT); MAJOR-верификация E7 invariant → **confirmed** | E7 — `scheduleReconcile` терял raw reconcile-promise при таймауте: поздний settle перезаписывал/удалял результат более новой mutation (S5: state full/storage пуст/reload light; S5b: state light/storage full/reload full); E8 — флак `test/diff-context.test.ts:269` (5s timeout) → **`176494e`** (bounded retry: raw сохраняется, по settle повторный reconcile, MAX_RECONCILE_ATTEMPTS=3, target пересчитывается по generation/logical/previous, dispose-guard; diff-context timeout 15s; docs reconcile timeout + unknown previous late-raw + «nor resurrect»; 1284/40) |
| 5 | `176494e` | invariant **ready** (I13 MINOR + contract gap exhaustion); empiric **ready** (E9 NIT) | I13 — синхронный throw `storage.set/remove` в `scheduleReconcile` обходил catch (нет warning/`dropReadCache`, stale read-кэш); E9 — устаревший комментарий шапки «reconcile once»; contract gap — при исчерпании 3 попыток raw 3-й записи не отслеживается, docs-формулировка сильнее гарантии → **`532d4f8`** (`persistTarget` в `scheduleReconcile` и `boundedPersist` обёрнут в `Promise.resolve().then(...)`, sync-throw → rejection → warning + dropReadCache; шапка «bounded follow-up attempts (max 3 total)»; docs-оговорка про exhaustion; тесты sync-throw set/remove; 1286/40) |
| 6 | `532d4f8` | empiric **ready**; invariant **ready** | I13, E9, docs exhaustion, регрессии — confirmed; новых находок нет; 5/5 мутаций (I13 unwrapped 2 fail, E7 retry-off 5, I11 sync-off 2, I12 unknown→remove 3, E4 stale previous 8); temp 1283 pass/3 skip/0 fail |

## Финальные вердикты (круг 6, Xn `532d4f8`)

- **empiric** (`ses_d5f7effb6ffeWUexX69CuxkDkD`): **ready**. Собственные пробы: I13 sync-throw set/remove (warning + drop read-cache, state читает storage, после восстановления full/light согласованы), boundedPersist sync-throw fail-closed (unhandledRejections `[]`), E7/E4/I11/I12 регрессии (S5 retry, window-read, read-error+reject), E9, docs exhaustion, live smoke 2.6.7 OK.
- **invariant** (`ses_d5f7effb6ffdII48zaU5ZMwGV5`): **ready**. I13/E9/docs/regressions confirmed; 5/5 мутаций убиты; 2 принятых contract-gap (глобальный cacheEpoch; ModeState без seq/epoch).
- **MAJOR = 0; открытых findings нет; refuted пуст.** Свежая empiric `ses_d5f4bc380ffeCvvcE7Run3Jn7Z` закрыта (E7 нашла и подтвердила; после `176494e`/`532d4f8` findings не заявляла).
- **Проверки Xn (независимо, круг 6):** `bun test ./test/` **1286/40 = 1284 pass, 2 skip, 0 fail**; `verify:kit` **6/6**; `check:locales` **17/17**; `typecheck`; `node --check gui/init.js`; live smoke OpenCode 2.6.7 (deepseek/deepseek-flash, `OPENCODE_BIN`) rc=0. Temp-копии удалены; рабочее дерево содержит только root-артефакты (`state.md`, `handoff-*`, `reports/*`).

## Находки и закрытие

- **MAJOR (3):** I1 (`4ee41e9`, подтверждён empiric), E4/I8 (`672e755`+`fd39e0f`, подтверждён обеими ролями; end-to-end RPC), E7 (`176494e`, подтверждён invariant; S5/S5b). Все закрыты и подтверждены re-audit'ом.
- **MINOR (10):** E1, I2, I3, I4, I5 (`4ee41e9`), I9, E5 (`672e755`+`fd39e0f`), I11/E6, I12 (`4cd3080`), I13 (`532d4f8`). Все закрыты и подтверждены.
- **NIT (7):** E2, E3, I6, I7 (`4ee41e9`), I10 (`672e755`+`fd39e0f`), E8 (`176494e`), E9 (`532d4f8`). Все закрыты и подтверждены.
- **Всего находок: 20** (3 MAJOR + 10 MINOR + 7 NIT); все закрыты, MAJOR = 0, открытых нет, refuted пуст.
- **Contract gaps:** unknown previous семантика, retry limit 3, ModeState seq/epoch, exhaustion docs, «nor resurrect» — исправлены в доках EN/RU (`4cd3080`, `176494e`, `532d4f8`); принятые root-level — см. риски.

## Coverage gaps / not_verified (требуют принятия владельцем — `reports/risks-session-mode-2026-12-23.md`)

1. Живое удаление Team-tools из `session.context` `input.tools` и code-mode catalog в живом запросе модели на хосте 2.6.7 — код хоста + mock-тесты; live smoke payload не инспектирует.
2. Живой порядок `session.context` хуков (visibility до session-budget) — source/registration order + mock.
3. Реальный Desktop 2.6.7 GUI (Team board reload по rootID, in-flight инвалидация, pill/Settings per-session) — mocked-тесты + исходники.
4. Реальные задержки/sync-throw/таймауты storage хоста (окна E6/E7/I13, reconcile retry) — управляемые deferred/sync-throw storage в temp.
5. Live RPC schema enforcement отсутствующего/невалидного sessionID и rootID — handler/schema в mock/suite; live smoke использует валидные входы.
6. Поведенческие решения (осознанные): v1 per-location override игнорируются (breaking change без миграции; новая сессия берёт `options.mode`); `getMode/setMode/resetMode` без `sessionID` → `mode_error`; глобальное стартовое `changed` удалено; unknown `sessionID` трактуется как собственный корень.
7. Принятые инженерные границы (root-level): ModeState без seq/epoch (changed авторитетны, GUI request-guard); resolve retry limit 3 (последний ответ без кэша); глобальный `cacheEpoch` → кросс-рутовые in-flight retry (корректность ок, возможны лишние вызовы); fallback parent-chain >32 unconfirmed; unknown previous + persistent read error оставляет late raw в storage (существующий ключ не удаляется); исчерпание 3 reconcile-попыток — raw 3-й записи не отслеживается (поздний settle может оставить storage stale; docs-оговорка); dispose late raw accepted.
8. RU prompt budget 6669/6670 (1 токен) — не менялся; owner-level coverage gaps предыдущего релиза (`risks-accept-2026-12-22.md` #1–8) остаются.

## Фаза 6 — meta (завершена)

- **meta** (`ses_d5f30db3effedy2XWS69ttQ09R`, новая сессия, resume для перепроверки) на Xn `532d4f8`: первый прогон **gate=fail** только по report hygiene (M1: в своде «NIT (5)» при 7 NIT → 18 vs 20 находок; N1: устаревшие шапки state/handoff), `closing_list: []` — код/доки/тесты замечаний не получили. После исправления свода («NIT (7)», строка «Всего находок: 20») и синхронизации state/handoff — повторный прогон: **verdict pass / gate=pass**, `closing_list: []`, `issues: []`; отчёты summary/risks/case/research — pass.
- Независимо подтверждено meta: HEAD `532d4f87…`/tree `81f952a6…` (сверено с `.git/HEAD` и refs), 7 коммитов, 38 файлов (+4952/−1776), `git status` только root-артефакты (код/доки/тесты == HEAD); `bun test ./test/` 1284 pass/2 skip/0 fail (1286/40), `verify:kit` 6/6, `check:locales` 17/17, `typecheck`, `node --check gui/init.js`, `SHIPPED_TEST_COUNT=1286`; точечно фикс `532d4f8` (`Promise.resolve().then` вокруг `persistTarget`, тесты I13), RPC-схемы с обязательным `sessionID`/`mode_error`, игнорирование v1-ключей; журналы ролей — валидные SGR (valid=true).
- Meta не перепроверяла: live smoke (заявлен empiric; подтверждён в круге 5/6), тексты SGR-вердиктов в журналах, авторские mutation-claims, snapshot-хэш (авторитет — commit/tree).

## Статус

- **Итог аудита: `ready`** у обеих ролей на Xn `532d4f8`, MAJOR = 0, открытых findings нет; **`meta.gate=pass`**, `closing_list` пуст.
- Для SHIP остаётся: **явное принятие владельцем owner-level coverage_gaps** (`reports/risks-session-mode-2026-12-23.md` #1–8) и его решение о PR/merge/publish.
- Ветка `fix/session-mode-1` не запушена; PR/merge/publish — только после явного подтверждения владельца. Артефакты аудита не закоммичены (коммит — по решению владельца).
