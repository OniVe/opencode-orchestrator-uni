# Cache-проверка 2026-12-22: что улучшено и что осталось

- База: ветка `fix/cache-notes-1`; до среза `337d65c`, после среза `e66ec7f`.
- Цель: уменьшить статический префикс prompt-кэша без изменения контрактов инструментов.

## Сделано в этом срезе

- `e66ec7f` `perf(prompt-cache): trim tool descriptions and schemas`: описания 17 инструментов (`lib/tools/register.ts`, `lib/team/tools.ts`) и словесные описания полей схем (`lib/tools/catalog.ts`, `lib/team/tools.ts`) сокращены; имена/типы/required/enum/default не менялись.
- Оффлайн-замер (`estimateTokens`): описания 4089 → **2561** (−1528), схемы 2421 → **2106** (−315), сумма 6510 → **4667** (−1843, −28.3%); max одно описание 1092 (`session_stats`) → **245**. Закреплено тестом в `test/prompt-budget.test.ts` (max ≤260, сумма ≤4800). Тесты: 1194/40 (1192 pass, 2 skip, 0 fail), kit-verify 6/6, locale 17/17.

## Важное измерение (live, OpenCode 2.6.6)

- Одинаковый turn-1 (`mode:light`, `locale:en`, `deepseek/deepseek-flash`, `promptTokensSoft=1000`): до `337d65c` prompt **8630** токенов, после `e66ec7f` — **8634**. То есть **на live-запросе в Code Mode сокращение описаний не уменьшило промпт**.
- Причина (замер через временный `session.context`-лог): в `input.tools` хост отдаёт только 11 встроенных инструментов + `execute` (Code Mode); `orch_uni.*` с `codemode: true` не входят в per-request tools-схему, а их описания не попадают в системный префикс. Системный префикс состоит из 4 частей: orchestrator prompt (7851 char), имя модели (96), Code Mode инструкции + окружение (11404), worktree-подсказка (238).
- Вывод: diet остаётся полезен как гигиена Code Mode catalog/search и для хостов без Code Mode, но **не является** рычагом live cache-префикса на этой сборке; в заявленных результатах это исправлено.

## Что реально влияет на оставшийся префикс/кэш (следующие приоритеты)

1. **P1 — защита breakpoint для inline-hint провайдеров (Anthropic-подобных).** `@opencode/ai` `applyCachePolicy("auto")` тратит 4 breakpoint'а: tools + first/last system + tail message. Наше транзиентное tail `role:"system"` сообщение занимает tail-breakpoint на запросе с заметкой; на следующем запросе его уже нет. Для DeepSeek (неявный prefix-cache) это не мешает (A/B 81.46% cache read), но для inline-hint провайдеров может частично ломать message-prefix. Кандидат: при доставке заметки ставить ручной `CacheHint` на последнем персистентном сообщении (и метить tail-заметку, чтобы не ставить hint на неё), но нужен live-тест на Anthropic-подобном провайдере и проверка бюджета breakpoint'ов; риск — провайдер-специфика.
2. **P1 — реальный статический префикс плагина: orchestrator prompt (7851 char).** Это крупнейшая контролируемая плагином часть live-префикса; сокращение дублей правил (они уже есть в `call-mechanics.md`) может дать реальное уменьшение на каждом запросе, но требует решения владельца (RU-бюджеты на пределе: 6669/6670, 1 токен запаса; EN 6519/6670; 6670/6670 было до `3425532`).
3. **P2 — объединение двух tail-заметок в один message.** В full-режиме session-budget и protocol-guard могут добавить по одному tail-system сообщению; можно помечать их metadata и дописывать части в одно сообщение (минимальный расход токенов/границ).
4. **P2 — session output caps.** `toolOutputGuard` режет `shell/bash/webfetch/grep/websearch` (20k/4k head), но `maxCharsPerSession` по умолчанию 0 (off), `read/execute/subagent` только advisory >50k. Для длинных сессий включение/тюнинг session-бюджета (2–4M) может сдерживать рост истории и cold-miss'ов; поведение по умолчанию менять только решением владельца.
5. **P2 — повторный live A/B после любого из P1** (turn-1 prompt, cache read, стоимость) на DeepSeek и на inline-hint провайдере.
