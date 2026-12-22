# План: cache-friendly доставка runtime-заметок (2026-12-21)

- Статус: **P0, P1, P2-замер выполнены** (ветка `fix/cache-notes-1`, база `8a7b6a2`; в `main` не смержен, не запушен)
- Коммиты: `e2b522f` (P0 код/тесты/доки), `66a9dba` (P0 план), `741fbc0` (P1 surface contract + reuse rule)
- Цель: снизить стоимость и cold-miss'ы prompt-кэша, не меняя качество аудита: динамические заметки плагина больше не мутируют системный промпт, а доставляются одним временным tail-сообщением; поверхность кэша закреплена контрактом.

## Приоритеты улучшений

1. **P0 — cache-friendly доставка runtime-заметок (выполнено).** `session-budget-hooks` и `protocol-guard/runtime` больше не добавляют заметки в `input.system`: `lib/context-notes.ts` (`appendContextNotes`) добавляет одно временное сообщение `role:"system"` в хвост `input.messages`; `system`, tools, модель и история остаются неизменным префиксом. Fallback на `system.push` — только если у хоста нет массива `messages`; frozen `messages` не откатывается в `system` и сохраняет pending.
2. **P1 — стабильность tools/agent/model поверхности (выполнено).** Witness-тест CS1 в `test/plugin.test.ts` фиксирует снимок всей prompt-cache поверхности: kit-агенты (system/mode/permissions/description/model), `audit-kit` reference, определения/порядок/схемы/опции tools. Проверяется неизменность между запросами (`session.context` ×3), при same-mode `/uni`/RPC `setMode` (слой не пересобирается) и при реальных переключениях `team→light→team→full→light` (kit-агенты/reference/models переживают, tool map детерминирован). Доки EN/RU `reference.md` + `context-efficiency.md` описывают инвариант.
3. **P1 — переиспользование субагентских сессий (выполнено).** `docs/{en,ru}/call-mechanics.md` и `agents/{en,ru}/orchestrator.md` требуют сохранять `sessionID` для любых продолжений (re-audit, верификатор, круг `fix-runner`, `arbiter` follow-up): новая сессия шлёт статический префикс холодным. Правило закреплено тестом SR1 в `test/consistency.test.ts` для обеих локалей.
4. **P2 — статический префикс и большие выводы.** W1a prompt diet и `toolOutputGuard` уже в поставке; RU-бюджеты промптов вплотную к лимитам (orchestrator 2332/2350, call-mechanics 3344/3350, mandatory sum 6670/6670 токенов) — следующий шаг требует отдельного решения о сокращении статического префикса, не в этом срезе.
5. **P2 — измерение cold-miss'ов (выполнено для P0).** Live A/B на OpenCode 2.6.6 / `deepseek/deepseek-flash` (5 ходов, напоминание каждый ход): старая версия `system.push` — cache read 39.98%, $0.005409; новая tail-message — cache read 81.46%, $0.002041 (−62.3%; тёплые ходы 2–5 — 89.07%, −74.5%). Методика, таблица и оговорки — `docs/planning/cache-ab-2026-12-21.md`.

## Проверки

- `bun tools/kit-verify.ts` → 6/6 ok (locale-check, release-truth, test, test-count, biome, tsc); **1193 теста / 40 файлов** (1191 pass, 2 skip, 0 fail).
- `test/prompt-budget.test.ts` проходит после правок EN/RU доков; `locale-check` 17/17.
- Live-проба P0: OpenCode 2.6.6 с реальным плагином (`mode:light`, `locale:en`, `sessionGuard.promptTokensSoft=1000`, `hardPromptTokens=0`, `autoCompact=false`, model `deepseek/deepseek-flash`; temp `opencode.json` + `opencode run --standalone --agent orchestrator --format json --auto --archived --model deepseek/deepseek-flash` с вопросом про `[Session hygiene]`) — модель ответила `HYGIENE-SEEN`. Транскрипт не сохранён (coverage gap); `empiric` независимо воспроизвёл tail-заметку на `promptTokensSoft=1230` (reasoning цитирует `[Session hygiene] ... (level 10×1.23k tokens)`, journal reminder band=10; контроль без заметки — `NONE`).
- Live A/B P2: `docs/planning/cache-ab-2026-12-21.md` (n=1 на вариант, один провайдер/модель; кэш — провайдерский).

## Следующий шаг

- Ревью/аудит ветки `fix/cache-notes-1` (P0–P2), затем по решению владельца merge в `main`/релиз (push в `main` запускает semantic-release). Static-prefix diet — отдельный срез (бюджеты RU на пределе).
