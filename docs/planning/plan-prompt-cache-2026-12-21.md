# План: cache-friendly доставка runtime-заметок (2026-12-21)

- Статус: **P0 выполнен** (ветка `fix/cache-notes-1`, код-коммит `e2b522f`, база `8a7b6a2`; в `main` не смержен, не запушен)
- Цель: снизить стоимость и cold-miss'ы prompt-кэша, не меняя качество аудита: динамические заметки плагина больше не мутируют системный промпт, а доставляются одним временным tail-сообщением.

## Приоритеты улучшений

1. **P0 — cache-friendly доставка runtime-заметок (выполнено).** `session-budget-hooks` и `protocol-guard/runtime` добавляли заметки в `input.system` — каждый такой push менял системный префикс и инвалидировал кэш tools/system/history. Решение: `lib/context-notes.ts` (`appendContextNotes`) добавляет одно временное сообщение `role:"system"` в хвост `input.messages` (одна text-часть на заметку, порядок сохранён); `system`, tools, модель и история остаются неизменным префиксом. Fallback на `system.push` — только если у хоста нет массива `messages`; frozen `messages` не откатывается в `system` и сохраняет pending.
2. **P1 — стабильность tools/agent/model поверхности.** Уже поддерживается: kit-агенты и reference регистрируются один раз и переживают `/uni`; mode switch меняет только слой режима; costPolicy только предупреждает и не переписывает модель. Следующий шаг — закрепить контракт тестом/докой при следующей правке режимов.
3. **P1 — переиспользование субагентских сессий.** В протоколе аудита уже требуется `sessionID` для продолжения; следующий шаг — проверить/закрепить в process-доках и eval, что повторный аудит идёт в той же сессии без нового cold-prefix.
4. **P2 — статический префикс и большие выводы.** W1a prompt diet и `toolOutputGuard` уже в поставке; следующий шаг — точечный замер вклада статического префикса и лимитов на реальных сессиях.
5. **P2 — измерение cold-miss'ов.** Телеметрия `usage.coldMisses` и `cacheHitRate` уже есть в `session_stats`/`sessions`; следующий шаг — сравнение до/после на длинных сессиях после P0.

## Выполнение P0 (CN1)

- Код: `lib/context-notes.ts` (новый leaf), `lib/session-budget-hooks.ts`, `lib/protocol-guard/runtime.ts`; обновлены комментарии в `lib/session-budget.ts`, `lib/session-budget-options.ts`, `lib/session-budget-compaction.ts`, `lib/protocol-guard.ts`.
- Тесты: `test/session-budget.test.ts` — заметки читаются из tail-system сообщений; witness «notes ride as one tail system message and leave the system prefix untouched» (base `system` deep-equal, один tail-message, повтор в том же band ничего не добавляет), fallback без `messages`; frozen-messages тесты сохраняют pending и повторяют доставку. `test/protocol-guard.test.ts` — harness отдаёт tail system texts; witness неизменности `system`, frozen messages без fallback, pending сохраняется. Итог: **1188 тестов / 40 файлов** (1186 pass, 2 skip, 0 fail).
- Доки: EN/RU `reference.md`, `session-discipline.md`, `context-efficiency.md`; README/README.ru и `test/consistency.test.ts` (`SHIPPED_TEST_COUNT=1188`).
- Проверки: `bun tools/kit-verify.ts` → 6/6 ok (locale-check, release-truth, test, test-count, biome, tsc); proof fix-runner: откат на `system.push` валит witness-тесты; live-проба на OpenCode 2.6.6 с реальным плагином (`promptTokensSoft=1000`, `locale=en`, `mode=light`) — модель ответила `HYGIENE-SEEN`, ошибок запроса нет.
- Следующий шаг: ревью/аудит ветки, при согласии владельца — merge/релиз (push в `main` запускает semantic-release).
