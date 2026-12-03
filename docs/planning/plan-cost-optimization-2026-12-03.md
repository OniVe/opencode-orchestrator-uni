# План доработок: оптимизация стоимости без потери качества

- Статус: draft
- Дата: 2026-12-03
- Область: `opencode-orchestrator-uni`, runtime-guard, инструменты, аудиторский протокол, eval
- Цель: снизить стоимость аудиторского контура на **25–40%** при неухудшении `recall`, `recall MAJOR`, доли валидных SGR и готовности среза
- Не входит: автоматическая смена модели без согласия, lossy-сжатие истории, скрытые лимиты, блокировка инструментов по умолчанию

## 1. Что показал пилот

Замер на реальной базе OpenCode (агрегаты, без публикации приватных данных):

| Метрика | Значение |
|---|---:|
| Доля cache read в токенах | ~96.6% |
| Доля свежего input в стоимости | ~46% |
| Доля cache read в стоимости | ~30% |
| Доля output + reasoning в стоимости | ~25% |
| Вызовы с холодным кэшем | ~1.7% вызовов |
| Их доля в стоимости | ~33% |
| Вызовы с промптом >150k | ~54% |
| Медиана / p90 / p99 кэш-контекста | ~159k / ~556k / ~846k |

Главный вывод: **оптимизировать «сырой объём токенов» бессмысленно**. Кэш уже даёт 96.6% токенов за 30% денег. Деньги уходят в:

1. свежий input при холодных промахах кэша на огромных промптах;
2. повторную пересылку контекста в длинных сессиях;
3. reasoning/output на всех вызовах без маршрутизации;
4. дублирующую работу аудиторов и повторные чтения.

## 2. Принципы

1. **Сначала телеметрия, потом лимиты.** Нельзя управлять стоимостью, которую плагин не измеряет.
2. **Качество — жёсткий гейт.** Любая экономия принимается только при неухудшении `recall`, `recall MAJOR`, `valid` и ready-вердикта.
3. **Fail-open.** Метрики и подсказки не ломают запрос; жёсткие стопы — только явная конфигурация.
4. **Cache-aware.** Стабильный префикс, изменчивый текст — в конец; одно напоминание на уровень, без повторов в каждом запросе.
5. **Стоп — не потеря, а фиксация.** Бюджетный стоп заполняет `not_verified` и handoff, а не молча обрезает проверку.
6. **Никаких скрытых переключений модели.** Плагин предупреждает о дорогой политике, но не переопределяет конфиг пользователя.

## 3. Работы

### P0. Телеметрия стоимости и кэша

**Проблема.** `session_stats` знает запросы и оценку промпта, но не знает фактических `cost`, `cache.read/write`, `reasoning` и холодных промахов. Нельзя доказать экономию или поймать регрессию.

**Изменение.**

- Добавить сбор usage из события `message.updated` (assistant info: `cost`, `tokens.input`, `output`, `reasoning`, `cache.read`, `cache.write`, `model`, `variant`, `agent`). Если событие не несёт usage — fallback на `session.get()` на `session.idle`/терминальных событиях.
- Новый модуль `lib/cost-budget.ts` (или расширение `session-budget.ts`) с per-session агрегатами:
  - `requests`, `costUsd`, `tokens.*`, `cacheHitRate`, `effectiveUsdPerM`;
  - `coldMisses`: количество, суммарный input, суммарная стоимость;
  - `byModel` / `byAgent` — опционально, с ограничением размера.
- Расширить `tools.orch_uni.session_stats` блоком `usage`:
  ```jsonc
  "usage": {
    "costUsd": 0.1234,
    "tokens": { "input": 0, "output": 0, "reasoning": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0 },
    "cacheHitRate": 0.97,
    "effectiveUsdPerM": 0.0097,
    "coldMisses": { "count": 2, "inputTokens": 180000, "costUsd": 0.027 }
  }
  ```
- Расширить `tools.orch_uni.sessions`: в `sessionSummary` добавить `reasoning`, `cacheRead`, `cacheWrite`, `total`, `cacheHitRate`; при `recursive: true` — агрегат `totals` по поддереву.
- Не добавлять отдельный `cost_stats` в первой итерации: `sessions` + `session_stats` покрывают запрос; отдельный инструмент — только если появится реальная потребность в топ-N по стоимости.

**Файлы:** `lib/session-budget.ts`, `lib/tools.ts`, `index.ts`, `test/session-budget.test.ts`, `test/tools.test.ts`, `docs/{ru,en}/reference.md`.

**Приёмка.**

- Синтетические `message.updated` суммируются в `usage` без потерь.
- `usage` не меняет форму ответа при отсутствии событий: `available: false`/нули, без ошибки.
- `sessions(recursive)` отдаёт `totals`, равный сумме детей.
- Стоимость не запрашивается дополнительными LLM-вызовами.

**Риск.** Форма `message.updated` может отличаться между сборками OpenCode. Fallback и контракт «нет данных — не ошибка» обязательны.

### P0. Детектор холодных промахов кэша

**Проблема.** 1.7% вызовов дают 33% стоимости: большой свежий input при почти нулевом `cache.read`. Это не TTL (медианный интервал — секунды), а инвалидация/вытеснение на больших промптах и параллельных сессиях.

**Изменение.**

- Классифицировать вызов как cold miss: `input >= coldMissInputTokens` (по умолчанию 100k) **и** `cache.read <= coldMissCacheTokens` (по умолчанию 20k) **и** `input + cache.read >= coldMissPromptTokens` (по умолчанию 150k).
- Считать `coldMisses.count`, `coldMisses.inputTokens`, `coldMisses.costUsd` в `usage`.
- При превышении порога (`maxColdMisses`, `maxColdCostUsd`) один раз на сессию добавить system-note:
  > «Холодный кэш на большом промпте. Закрой срез по handoff/state и начни новую сессию; не переигрывай всю историю.»
- Записывать факт в event journal как `cost-note` (без текста промпта и путей).
- Конфиг:
  ```jsonc
  "costGuard": {
    "enabled": true,
    "coldMissInputTokens": 100000,
    "coldMissCacheTokens": 20000,
    "coldMissPromptTokens": 150000,
    "maxColdMisses": 3,
    "maxColdCostUsd": 0.05
  }
  ```
- Не блокировать инструменты: первая итерация — диагностика и одна подсказка.

**Файлы:** `lib/cost-budget.ts`/`lib/session-budget.ts`, `index.ts`, `test/session-budget.test.ts`, docs.

**Приёмка.**

- Холодный вызов классифицируется; обычный вызов с большим `cache.read` — нет.
- Подсказка доставляется один раз; повторные промахи не ломают префикс-кэш.
- При `enabled: false` поведение не меняется.
- В `session_stats` видны `coldMisses` и стоимость.

**Риск.** Порог — эвристика. Нельзя обещать «поймать все» промахи; метрика должна быть диагностической, а не вердиктом.

### P1. Жёсткий бюджет среза и авто-handoff

**Проблема.** Текущий `sessionGuard.promptTokensSoft` — мягкое напоминание. Сессии доходят до 800k и живут днями; при промахе кэша это стоит ~$0.12 за вызов.

**Изменение.**

- Добавить `hardPromptTokens` (по умолчанию 200k) и опционально `hardCostUsd`.
- При переходе жёсткого порога:
  - один раз добавить system-note «останови сбор, запиши handoff/state, верни итог»;
  - выставить `budgetStop: true` в `session_stats`;
  - если хост предоставляет pre-tool hook (`tool.execute.before`) или permission API — опционально запретить `read/grep/shell/edit` после стопа, разрешив только запись handoff/state и `session_stats`. Если API нет — только note.
- Не обрезать историю и не делать автоматическую компакцию: это lossy.
- В `session_stats` добавить `budgetStop`, `hardPromptTokens`, `hardCostUsd`.

**Файлы:** `lib/session-budget.ts`, `index.ts`, `test/session-budget.test.ts`, docs.

**Приёмка.**

- Порог срабатывает один раз; note не повторяется каждый запрос.
- На хосте без pre-tool hook поведение остаётся рабочим.
- При `enabled: false`/`hardPromptTokens: 0` поведение прежнее.
- Тест: сессия 150k → 210k получает stop; следующая сессия после handoff — чистый бюджет.

**Риск.** Жёсткий стоп может оборвать аудит с неполным покрытием. Поэтому стоп обязан заполнять `not_verified` и handoff; включать по умолчанию только после A/B.

### P1. Аудит v2: бюджет по стоимости и дедупликация evidence

**Проблема.** v0.7.0 уже даёт мягкий бюджет 150 tool-вызовов, один snapshot и матрицу проверок. Но аудиторы всё ещё могут:
- перечитывать один и тот же файл/команду;
- делать повторный snapshot без изменения ревизии;
- раздувать input на трёх независимых проходах.

**Изменение.**

- Добавить в `auditBudget` второй счётчик: `softPromptTokens` (например, 150k) и/или `softCostUsd` (например, $0.10) на аудиторскую сессию. При достижении — тот же стоп: SGR + `not_verified`.
- Считать сигнатуры tool-вызовов `(tool, normalized input)` в рамках root-поддерева. При повторе одной и той же команды/чтения >N раз (например, 3) — предупреждение root'у, не блокировка.
- Считать `snapshot` по ревизии: если аудитор делает snapshot без смены ревизии — warning; root должен передать ревизию в брифе (это уже описано в v0.7.0, но не измеряется).
- Добавить в отчёт/`session_stats` поля `duplicateToolCalls`, `snapshots`, `budgetStop`.
- В `call-mechanics.md`/`process-ready-loop.md` закрепить: re-audit только по новым изменениям; если новых writes/commits нет — не перезапускать пару.

**Файлы:** `lib/session-budget.ts`, `lib/protocol-guard.ts` (учёт writes уже есть), `lib/tools.ts`, `agents/{ru,en}/empiric.md`, `agents/{ru,en}/invariant.md`, docs.

**Приёмка.**

- Дублирующиеся вызовы видны в счётчиках и не ломают отчёт.
- `budgetStop` заполняет `not_verified` по непокрытым пунктам.
- Eval: recall/recall MAJOR не ниже baseline; tool calls и cost не выше baseline +10%.

**Риск.** Дедупликация может скрыть полезное повторное чтение после изменения файла. Сигнатура должна включать ревизию/хэш файла или mtime.

### P1. Политика моделей и вариантов

**Проблема.** В пилоте 99.9% вызовов — один и тот же `variant=max`, включая механические чтения, правки и shell-циклы. Reasoning — заметная доля стоимости.

**Изменение.**

- Добавить `options.costPolicy`:
  ```jsonc
  {
    "enabled": true,
    "maxVariantAgents": ["orchestrator", "arbiter", "redteam"],
    "warnOnMaxFor": ["explore", "general", "fix-runner", "context-lint"],
    "warnOnNoVariant": false
  }
  ```
- На setup проверять `options.model`/`options.agents` и предупреждать, если агент вне allowlist получает `variant=max` (или дорогую модель, если появится таблица цен).
- Не переопределять конфиг; только warning + рекомендация в docs.
- Рекомендуемая матрица:
  - `max` — `orchestrator`, `arbiter`, `redteam`, финальные вердикты;
  - `default` — `empiric`, `invariant`, `meta`, `factcheck`, `general`, `fix-runner`;
  - `low` — механические `explore`/`context-lint` (после A/B).

**Файлы:** `index.ts`, `lib/session-budget.ts` (read options), docs, tests.

**Приёмка.**

- Warning виден в логе, но запуск не меняется.
- `maxVariantAgents: []` отключает предупреждения.
- Eval A/B: recall не ниже, cost ниже.

### P2. Наблюдение за большими `read` и повторными изображениями

**Проблема.** `read` не урезается guard'ом (это правильно), но полные файлы и повторные скриншоты раздувают input и историю. В пилоте один и тот же скриншот читался до 11 раз.

**Изменение.**

- В `tool.execute.after` для `read` считать размер результата и хэш пути/содержимого; не менять результат.
- Счётчики: `largeReads`, `duplicateReads`, `readChars`.
- При первом большом/повторном чтении — один system-note: «используй `limit/offset`, кэшируй описание, читай изображение один раз на ревизию».
- Не добавлять `read` в `toolOutputGuard` по умолчанию: это ломает контракт.

**Файлы:** `lib/session-budget.ts`, `lib/tools.ts`, `test/session-budget.test.ts`, docs.

**Приёмка.**

- Результат `read` не меняется.
- Счётчики видны в `session_stats`.
- Note не повторяется.

### P2. Eval-гейт по стоимости

**Проблема.** Eval уже считает `costUsd` и `tokensInput/Output/CacheRead`, но не сравнивает стоимость как гейт.

**Изменение.**

- В `eval/run.ts`/`eval/report.ts` добавить сравнение с baseline:
  - `costRatio = cost / baseline.cost`;
  - `cacheReadRatio`;
  - `coldMissProxy` (если появится);
  - флаг `--max-cost-ratio` (по умолчанию 1.0) и `--max-cost-ratio-major` для MAJOR-кейсов.
- Гейт: если recall/valid не выросли, а cost вырос >10% — fail.
- В отчёт добавить строку «стоимость на кейс/роль» и «стоимость на найденную MAJOR-находку».

**Файлы:** `eval/run.ts`, `eval/report.ts`, `eval/README.md`, baseline JSON.

**Приёмка.**

- Старые baseline читаются.
- Гейт не ломает `recompute`.
- В отчёте видно cost delta.

### P2. Документация и промпты

**Изменение.**

- `session-discipline.md`: холодный кэш, запрет на переигрывание 800k, handoff перед новой сессией, 150–200k жёсткий бюджет.
- `context-efficiency.md`: prefix-cache правила (стабильное вверх, изменчивое вниз), read с limit/offset, image once per revision.
- `call-mechanics.md`: audit evidence pack, повторный snapshot только при смене ревизии, re-audit только по новым изменениям.
- `agents/{ru,en}/orchestrator.md`: бюджет среза и cold-miss note.
- `agents/{ru,en}/empiric.md`, `invariant.md`: `softPromptTokens`, `not_verified` при стопе.
- `docs/{ru,en}/reference.md`: новые опции `costGuard`, `costPolicy`, поля `usage`.
- Прогнать `bun run check:locales` и `bun test`.

## 4. Порядок внедрения

| Фаза | Что | Поведение | Замер |
|---|---|---|---|
| 0 | Телеметрия `usage`/`coldMisses` | без изменений | 1 неделя, 2–3 семейства задач |
| 1 | Cold-miss note + hard budget (по умолчанию soft/hard=off) | подсказка/стоп по конфигу | A/B на тех же задачах |
| 2 | Audit v2 (cost/token budget, dedupe) | стоп по бюджету | eval + пилот |
| 3 | Model policy + read/image guard | warning/note | eval + пилот |
| 4 | Eval cost gate | CI/regression | baseline |

На каждой фазе: если `recall`/`recall MAJOR`/`valid` падают — откат, а не «дожим».

## 5. Метрики и приёмка

| Метрика | Цель | Где |
|---|---:|---|
| Стоимость на успешный срез | **−25%** (stretch −40%) | `usage.costUsd`, eval |
| Доля cold-miss в стоимости | **<10%** (было ~33%) | `usage.coldMisses` |
| p95 prompt tokens | **≤200k** | `session_stats.promptTokens*` |
| Медиана tool-вызовов аудита | **≤150** | `counters.toolCalls` |
| `recall` / `recall MAJOR` | **не ниже baseline** | eval |
| Доля валидных SGR | **не ниже baseline** | `validate_report` / eval |
| Cache hit rate на промптах >50k | **≥90%** | `usage.cacheHitRate` |
| Готовность среза | без роста `not_verified` сверх бюджета | SGR |

## 6. Риски и открытые вопросы

1. **Форма `message.updated`.** В разных сборках OpenCode событие может не нести usage. Нужен fallback `session.get` и контракт «нет данных — не ошибка».
2. **Pre-tool hook.** Если host не даёт `tool.execute.before`/permission API, жёсткий стоп остаётся промптовым; это слабее. Нужен spike по API перед обещанием блокировки.
3. **Качество handoff.** Жёсткий стоп может оборвать аудит. Смягчение: шаблон handoff, `not_verified`, A/B, по умолчанию не включать hard stop.
4. **Эвристика cold miss.** Порог 100k/20k — отправная точка; калибровать на 2–3 семействах, не на одном прогоне.
5. **Провайдерский кэш.** Поведение кэша может меняться; метрика относительная, не гарантия.
6. **Приватность.** В event journal и отчёты не писать текст промптов, пути и тела файлов; только счётчики и флаги.
7. **Не overfit.** Пилот — один пользователь; eval-кейсы и другие проекты могут дать другую экономию.

## 7. Файловая карта

| Файл | Изменение |
|---|---|
| `lib/cost-budget.ts` (новый) | сбор usage, cold miss, агрегаты |
| `lib/session-budget.ts` | опции `costGuard`, `costPolicy`, hard budget, счётчики |
| `lib/tools.ts` | `session_stats.usage`, `sessions.totals`, поля usage |
| `index.ts` | парсинг опций, подписка на `message.updated`, wiring |
| `lib/protocol-guard.ts` | использование `budgetStop`/revision для re-audit (если нужно) |
| `agents/{ru,en}/*.md` | бюджеты, evidence pack, модель-политика |
| `docs/{ru,en}/*.md` | контракты, конфиг, протокол |
| `test/cost-budget.test.ts` (новый) | синтетические события, cold miss, fail-open |
| `test/session-budget.test.ts` | hard budget, notes, счётчики |
| `test/tools.test.ts` | `session_stats`/`sessions` контракт |
| `eval/run.ts`, `eval/report.ts` | cost gate и cost per finding |

## 8. Не делать сейчас

- Автоматически менять модель или вариант без явной политики — риск качества и неожиданных счетов.
- Автоматически сжимать историю/делать lossy-компакцию ради экономии — противоречит цели «без потери качества».
- Блокировать `read` по размеру — ломает контракт инструмента.
- Вводить глобальный дашборд стоимости — сначала телеметрия и гейты.
