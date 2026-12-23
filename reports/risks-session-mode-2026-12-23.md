# Risks / coverage gaps — session-mode-2026-12-23 (ветка `fix/session-mode-1`, Xn `532d4f8`)

- **Ревизия:** HEAD `532d4f87fb670692e1ba3dd4507b96dec7f26123` (tree `81f952a66fe16fcf64e17029307afde50149a576`), база `main` `3dccd288cc138312a919f69b2c0ad1fe9a599e87`; ветка не запушена. Бриф: `reports/case-session-mode-2026-12-23.md`; свод: `reports/summary-session-mode-2026-12-23.md`.
- **Проверки Xn (круг 6, независимо):** `bun test ./test/` 1286/40 (1284 pass, 2 skip, 0 fail); `verify:kit` 6/6; `check:locales` 17/17; `typecheck`; `node --check gui/init.js`; live smoke OpenCode 2.6.7 rc=0. Findings: MAJOR = 0, открытых нет; все находки кругов 1–5 закрыты коммитами `4ee41e9`, `672e755`+`fd39e0f`, `4cd3080`, `176494e`, `532d4f8` и подтверждены re-audit'ом.

## Принятие владельцем (2026-12-23)

- Владелец подтвердил: **owner-level coverage gaps #1–8 приняты** («принимаю»), действия (commit артефактов, push, PR/merge/publish) подтверждены.

## Owner-level coverage gaps / not_verified (требуют принятия владельцем для SHIP)

1. **Живое удаление Team-tools из `input.tools`** (`session.context`) и упоминание Team-tools в code-mode catalog (`system`) в реальном запросе модели на хосте 2.6.7 — подтверждено кодом хоста 2.6.7 и mock-тестами; live smoke не инспектирует payload; хост отклоняет вызов скрытого инструмента, execute отказывает (`TEAM_MODE_UNAVAILABLE`).
2. **Живой порядок `session.context` хуков** (visibility-хук до session-budget) — по регистрации/исходникам и mock; живой замер не проводился.
3. **Реальный Desktop 2.6.7 GUI**: перезагрузка Team-досок того же root по `changed`/rootID, инвалидация in-flight `getMode/setMode`, pill/Settings per-session — mocked-тесты + исходники; живого Desktop-прогона нет.
4. **Реальные задержки/ошибки storage хоста** (окна E6/E7/I13, reconcile retry, sync-throw) — воспроизведено управляемыми deferred/sync-throw storage в temp; реальное распределение latency хоста не измерялось.
5. **Live RPC schema enforcement** отсутствующего/невалидного `sessionID` и обязательности `rootID` — handler/schema проверены в mock/suite; live smoke использует валидные входы.

## Поведенческие решения (осознанные; принять или оспорить)

6. **v1 per-location override игнорируются** (`orchestrator.uni/plugin-mode/v1/<dir>`): миграции нет; новая корневая сессия берёт глобальный `options.mode`. Это **breaking change** относительно прежнего per-location поведения (`fix/session-mode-1` рассчитана на следующий релиз).
7. **`getMode/setMode/resetMode` без `sessionID` → `mode_error`**; **глобальное стартовое `changed`-событие удалено** (GUI грузит состояние по сессии); **unknown `sessionID` = собственный корень** (создаётся ключ по этому sessionID); override хранится на корневой сессии, дочерние/субагенты наследуют.
8. **Отложенные/принятые ранее:** RU prompt budget 6669/6670 (1 токен); owner-level coverage gaps предыдущего релиза (`reports/risks-accept-2026-12-22.md` #1–8) остаются в силе.

## Принятые инженерные границы (root-level, не требуют решения владельца)

9. **ModeState без seq/epoch** — `changed` авторитетны для сессии/корня, порядок in-flight `getMode/setMode` регулируется GUI request-guard + инвалидацией; задокументировано в docs EN/RU (`reference.md`).
10. **Resolve retry limit 3** — после исчерпания возвращается последний ответ без кэширования; задокументировано.
11. **Глобальный `cacheEpoch`** — reconcile одного root (успех/ошибка) инкрементит epoch; in-flight `loadOverride`/`resolveRoot` других root могут не закэшировать ответ/повторить вызов (корректность не страдает, возможны лишние storage/session.get вызовы в узком окне).
12. **Fallback parent-chain >32** — unconfirmed, не кэшируется; индексные цепочки прыгают через canonical `SessionIndex.rootOf`; циклы >32 в индексе дают canonical root.
13. **Unknown previous + persistent read error** — существующий stored override не удаляется; поздняя raw-запись может остаться в storage (нельзя откатить без чтения); при успешном re-read поздняя успешная запись закрепляется (re-assert); при known previous восстанавливается captured previous. Задокументировано и закреплено тестами.
14. **Исчерпание 3 reconcile-попыток** — после give-up: warning + `dropReadCache`, записи прекращаются; raw последней (3-й) записи не отслеживается, её ещё более поздний settle после нового успешного переключения может оставить storage stale (принятая граница; docs-оговорка в EN/RU).
15. **Dispose + поздняя raw-запись** — после dispose reconcile/retry не пишут; уже начатая raw-запись может завершиться и сохраниться (accepted semantics, docs EN/RU + тест).
16. **Live smoke** подтверждён empiric на `176494e` и (круг 6) на `532d4f8`; после `532d4f8` правок нет. Авторские mutation-claims и snapshot-хэш не воспроизводились независимо (свод/риски опираются на команды ролей).
