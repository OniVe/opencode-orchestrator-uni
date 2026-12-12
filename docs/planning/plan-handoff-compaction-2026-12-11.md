# Handoff-backed compaction (same session)

- Дата: 2026-12-11
- Ветка: `feat/handoff-compaction` (от `67e09f2` = merge PR #8, после `v0.11.1`)
- Статус: реализовано и проверено (kit-verify 6/6); коммит/публикация — после подтверждения владельца
- Решение владельца: handoff-компакция **по умолчанию** (`compactionTransfer: "handoff"`)

## 1. Проблема

Сейчас политика «один срез = одна сессия» после первой компакции требует новый чат.
Пользователь получает `В этой сессии продолжать нельзя — открой новый чат`, хотя
handoff уже содержит решения и следующий шаг. Компакция lossy: пересказ теряет
детали, а новый чат требует ручного переключения.

OpenCode V2 позволяет хуку `session.compaction` задать `event.result.summary`:
хост запишет этот текст как компакцию и пропустит вызов модели. Это позволяет
перенести **сам handoff** в ту же сессию без lossy-пересказа.

## 2. Поведение (принято)

Новая опция `sessionGuard.compactionTransfer: "handoff" | "native"`, дефолт
`"handoff"`.

При `"handoff"` и `sessionGuard.enabled: true`:

1. В хуке `session.compaction` плагин ищет свежий handoff в каталоге сессии:
   - `docs/planning/handoff-*.md`, затем `docs/planning/state.md`;
   - корень локации: `handoff-*.md`, `state.md`;
   - `audit-*/handoff-*.md` (не более 32 каталогов `audit-*`).
   Свежесть: `mtimeMs >= baseline - 5s`, где baseline — время последней
   подтверждённой компакции (`lastCompactionAt`), иначе первого касания сессии
   (`firstSeenAt`). Handoff и state выбираются раздельно; handoff приоритетнее.
   Локация читается bounded `session.get` (тот же helper, что у hard stop). Если
   локация неизвестна — **native fallback**, без угадывания.
2. Если найден хотя бы один файл — `event.result = { summary, metadata }`:
   - summary: короткий заголовок «Handoff checkpoint (verbatim)», относительный
     путь, пояснение «это handoff, а не пересказ; продолжай срез в этой сессии»,
     затем содержимое handoff (и `state.md`, если он тоже свежий);
   - лимит `HANDOFF_SUMMARY_MAX_CHARS = 20_000` символов на весь summary,
     усечение с явным маркером;
   - `metadata: { source: "orch_uni.handoff", handoff: relPath, state?: relPath }`.
3. `session.compaction.ended`:
   - если был pending transfer — `handoffCompactions += 1`, `lastCompactionAt = now`,
     `compactions` **не** растёт, `pendingHandoffNote` ставится для следующего
     контекста; журнал: `compaction` c `handoff: true`;
   - иначе — текущее поведение (`compactions += 1`, `pendingConfirmed`).
4. `session.compaction.failed` — снять pending transfer, текущее поведение.
5. На следующем `session.context` — один note:
   - RU: компакция перенесена из handoff `<path>` (N символов); summary — сам
     handoff, не пересказ; продолжай в этой же сессии; перед следующей
     компакцией обнови handoff; lossy-компакций Y/max.
   - EN: зеркально.
6. Нет свежего handoff/state — native-компакция и **текущий** лимит
   `maxCompactions` (note «новая сессия» остаётся). Это safety net, не норма.
7. `compactionTransfer: "native"` — поведение 0.11.1 без изменений.

`maxCompactions` считает только **lossy** компакции. `maxCompactions: 0` —
лимит отключён (handoff-компакция всё равно работает).

## 3. Тексты и статистика

- `reminderText` при `compactionTransfer: "handoff"`: «запиши/обнови handoff;
  следующая компакция перенесёт его в эту же сессию; без свежего handoff —
  lossy-компакция и лимит». Native-текст не менять.
- `hardStopText` при transfer: «запиши handoff/state; следующая компакция
  перенесёт его в эту сессию; не начинай новые циклы сбора». Native-текст не
  менять.
- `compactionText` (подтверждённая lossy) явно называет компакцию lossy.
- Новый `handoffCompactionText`.
- `SessionBudgetCounters.handoffCompactions`; `session_stats`:
  `limits.compactionTransfer`, `handoffCompactions`, описание tool обновить.
  Поле не персистится (instance-scoped) — это диагностика, не вердикт.
- Журнал: `kind: "compaction"`, новое необязательное `handoff?: boolean`.

## 4. Файлы

Новое:
- `lib/handoff-transfer.ts` — поиск/чтение/сборка summary, без импорта
  `session-budget`/`index`; bounded, fail-open, тестируемое через seams.
- `test/handoff-transfer.test.ts` — unit-тесты модуля.

Правки:
- `lib/session-budget-options.ts` — тип, дефолт, парсер `compactionTransfer`.
- `lib/session-budget-state.ts` — поля `firstSeenAt`, `lastCompactionAt`,
  `handoffCompactions`, `handoffCompactionPending`, `pendingHandoffNote`;
  `emptyCounters`.
- `lib/session-budget.ts` — hook, ended/failed, note, stats, `session_stats`
  limits, переиспользование bounded location lookup.
- `lib/session-budget-text.ts` — тексты.
- `lib/event-journal.ts` — `handoff?: boolean` в compaction event.
- `lib/tools.ts` — `limits.compactionTransfer`, `handoffCompactions`, описание.
- `test/session-budget.test.ts` — сценарии hook/ended/note/fallback.
- `test/session-budget-options.test.ts` — парсер.
- `test/session-budget-text.test.ts` — тексты.
- `agents/{ru,en}/orchestrator.md` — правило гигиены: handoff-компакция
  продолжает ту же сессию; новый чат — новый срез/fallback.
- `docs/{ru,en}/session-discipline.md` — протокол: `≤1 lossy`, handoff как
  payload компакции, guard §8.
- `docs/{ru,en}/reference.md` — опция, поведение, stats/guard.
- `README.md`, `README.ru.md` — опция и краткое поведение; обновить pinned
  test-count после прогона.

## 5. Приёмка

- [ ] `bun tools/kit-verify.ts` — все шаги PASS (locale parity, release truth,
      tests, biome, tsc, test-count).
- [ ] Новые unit-тесты: fresh handoff → `result.summary` содержит handoff,
      ended → `handoffCompactions=1`, `compactions=0`, note один раз;
      stale/missing/unknown location → native, `compactions=1`;
      state fallback; truncation; `compactionTransfer: "native"` не трогает hook.
- [ ] `compactionTransfer` невалиден → warning + дефолт `handoff`.
- [ ] README test-count совпадает с фактическим прогоном.
- [ ] Нет публикации/релиза/тега; коммит — после проверки root.

## 6. Verification (2026-12-11)

- `bun tools/kit-verify.ts` → `6/6 ok` (locale-check, release-truth, test, test-count, biome, tsc).
- `bun test ./test/` → 941 test / 30 files, 939 pass, 2 skip, 0 fail; `bunx tsc --noEmit` и `bunx biome check .` — rc=0.
- Независимая проверка модуля (`bun -e`, temp dir): fresh handoff → `Handoff checkpoint (дословно)` + тело; stale baseline → `undefined`.
- Независимая проверка hook-обвязки (`bun -e`, fake context + event stream): fresh handoff → `result.metadata.source = "orch_uni.handoff"`; `session.compaction.ended` → `compactions=0`, `handoffCompactions=1`; следующий context → note `Handoff compactions: 1; lossy: 0/1`.
- **Live smoke на OpenCode 2.5.1** (`opencode-cli.exe`, temp project с `plugins: [file:///.../lucky-orchid]`, session API): первый prompt → handoff записан после первого context → `POST /compact` → `POST /continue`; `GET /api/session/{id}/context` вернул compaction-summary `Handoff checkpoint (дословно): docs/planning/handoff-live.md ... HANDOFF-LIVE-SENTINEL-4242` — хост применил `result.summary` дословно, lossy-модель не вызывалась. Сессия удалена, temp project убран.
- Ревью первого прохода нашло и закрыло дефект: note подписывал `handoffCompactions` как lossy (`1/1` после первой handoff-компакции). Исправлено раздельными счётчиками, regression-тест в `test/session-budget.test.ts` и `test/session-budget-text.test.ts`.

## 7. Риски / not_verified

- Хост может игнорировать `event.result` на другой версии 2.x: на OpenCode
  2.5.1 live smoke подтвердил применение дословно; более старые/новые 2.x хосты
  не проверялись. Fallback-поведение (native + лимит) остаётся safety net, но
  при игнорировании `result` классификация handoff-компакции может разойтись —
  проверять `result` на релизном live smoke.
- Reload плагина посреди среза сбрасывает `firstSeenAt`/`lastCompactionAt`:
  handoff может считаться несвежим → native fallback (fail-closed,
  безопасно). Задокументировать в reference.
- mtime на Windows: допуск 5 с; при равных timestamp возможен native fallback;
  checkout/copy может обновить mtime старого handoff (эвристика, не proof).
- Свежесть handoff после каждой компакции требует обновления файла; note это
  напоминает. Иначе — native и лимит.
