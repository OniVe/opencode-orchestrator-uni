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

Цифры пилота **slice-specific**: один пользователь, один проект и период с
преимущественно аудиторскими срезами; на другой кодовой базе доли будут иными.
Точный baseline по полной базе OpenCode: **0.67% вызовов** с холодным кэшем и
**4.92% стоимости** (против ~1.7% / ~33% в пилоте). Расхождение объясняется
составом среза: пилот — длинные аудиторские промпты с дорогим свежим input, а
полная база разбавлена короткими вызовами, где доля cache read выше.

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

- Собирать usage из V1 `message.updated` (assistant info: `cost`, `tokens.input`,
  `output`, `reasoning`, `cache.read`, `cache.write`) и V2 `session.step.ended` /
  `session.step.failed` (ключ `assistantMessageID`, без `cost`/`tokens` —
  игнор). Кумулятивный `session.usage.updated` хранится; terminal
  (`session.idle`, `session.execution.succeeded/failed/interrupted`) применяет его
  лишь если per-step usage не наблюдался. Если source уже `session`, новый
  cumulative snapshot применяется сразу (freshness, component-wise max). Если не
  было ни step-событий, ни `session.usage.updated`, terminal делает fail-open
  `ctx.session.get()`, ограниченный 500 ms и сигналом cleanup (тестовый seam
  `SessionBudgetRuntime.sessionGetTimeoutMs`); таймаут/ошибка не меняют usage и
  увеличивают `counters.errors` (этот счётчик = ошибки хуков + таймауты/сбои
  bounded terminal `session.get`; авария потока — `guard.streamFailures`).
  Источник — `usage.source: "none" | "steps" | "session"`; `available` истинно
  только при source != `none` и хотя бы одном числовом usage-поле (id сам по
  себе — не usage). `usage.partial` отмечает агрегат, где step/message пришёл без
  cost или без tokens-компонентов; на terminal такой `source: "steps"` +
  `partial` не делает early return, а добирается из session-snapshot/get через
  component-wise max (cost не складывается), полный snapshot снимает `partial`.
  `partial` — исторический/консервативный флаг: полный per-message snapshot его
  не сбрасывает, только полный session-level snapshot. Поздний step после
  `source: "session"` не добавляется, но ставит внутренний dirty; следующий
  terminal обновляет через bounded get или свежий `session.usage.updated`,
  который снимает dirty только при реальном приросте cost/tokens. Пустой/равный
  snapshot и успешный, но не продвинувший агрегат get dirty не снимают;
  частичный сохранённый snapshot не блокирует get. **Fallback реализован**; у
  `source: "session"` новые cold-промахи не детектируются, а уже найденные на
  `steps` `coldMisses` сохраняются.
  Числовые поля usage клэмпятся до `Number.MAX_SAFE_INTEGER`, поэтому
  `fresh`/`prompt` остаются finite даже на `1e308`.
- Расширение `session-budget.ts` (отдельный `cost-budget.ts` не понадобился) с
  per-session агрегатами:
  - `costUsd`, `tokens.*`, `cacheHitRate`, `effectiveUsdPerM`;
  - `coldMisses`: количество, суммарный fresh input, суммарная стоимость;
  - `byModel` / `byAgent` — не реализовано в первой итерации (не было запроса).
- Per-message снимки кумулятивны: component-wise max по id сообщения, в агрегат
  идёт только прирост; повторная доставка не двоит, запоздавший меньший снимок
  не вычитает. Суммы saturating до `Number.MAX_SAFE_INTEGER`, rates всегда
  finite или 0.
- Расширить `tools.orch_uni.session_stats` блоком `usage`:
  ```jsonc
  "usage": {
    "source": "steps", "available": true, "partial": false,
    "costUsd": 0.1234,
    "tokens": { "input": 0, "output": 0, "reasoning": 0, "cacheRead": 0, "cacheWrite": 0, "total": 0 },
    "cacheHitRate": 0.97,
    "effectiveUsdPerM": 0.0097,
    "coldMisses": { "count": 2, "inputTokens": 180000, "costUsd": 0.027 }
  }
  ```
- Расширить `tools.orch_uni.sessions`: в `sessionSummary` добавить `reasoning`,
  `cacheRead`, `cacheWrite`, `total`, `cacheHitRate`; при `recursive: true` —
  агрегат `totals` с `partial`/`missing`; `cost` нормализуется (finite `>= 0`,
  иначе `null`), недоступный child помечается `unavailable: true`.
- Не добавлять отдельный `cost_stats` в первой итерации: `sessions` +
  `session_stats` покрывают запрос; отдельный инструмент — только если появится
  реальная потребность в топ-N по стоимости.

**Файлы:** `lib/session-budget.ts`, `lib/tools.ts`, `lib/event-journal.ts`,
`test/session-budget.test.ts`, `test/tools.test.ts`, `test/protocol-guard.test.ts`,
`docs/{ru,en}/reference.md`, `README.md`, `README.ru.md`.

**Приёмка.**

- Синтетические V1/V2 события суммируются в `usage` без потерь и без двойного
  счёта при повторной доставке.
- `usage` не меняет форму ответа при отсутствии событий: `source: "none"`,
  `available: false`/нули, без ошибки.
- `sessions(recursive)` отдаёт `totals`, равный сумме детей, с `partial/missing`.
- Стоимость не запрашивается дополнительными LLM-вызовами.

**Риск.** Форма событий может отличаться между сборками OpenCode: V1
`message.updated`, V2 `session.step.*`/`session.usage.updated` и `session.get`
покрывают наблюдаемые сборки; контракт «нет данных — не ошибка» обязателен.

### P0. Детектор холодных промахов кэша

**Проблема.** 1.7% вызовов дают 33% стоимости: большой свежий input при почти нулевом `cache.read`. Это не TTL (медианный интервал — секунды), а инвалидация/вытеснение на больших промптах и параллельных сессиях.

**Изменение.**

- Классифицировать вызов как cold miss: `cache.read` присутствует конечным
  числом (нет `tokens.cache` → не промах) **и** `fresh = input + cache.write >=
  coldMissInputTokens` (по умолчанию **130k**) **и** `cache.read <=
  coldMissCacheTokens` (20k) **и** `prompt = input + cache.read + cache.write >=
  coldMissPromptTokens` (150k). 130k — эффективный пол: при prompt ≥150k и
  cache.read ≤20k меньший fresh недостижим.
- Считать `coldMisses.count`, `coldMisses.inputTokens` (сумма `fresh`),
  `coldMisses.costUsd` в `usage`.
- При достижении порога (`maxColdMisses`, `maxColdCostUsd`) один раз на сессию
  добавить system-note:
  > «Холодный кэш на большом промпте. Закрой срез по handoff/state и начни новую сессию; не переигрывай всю историю.»
  Перед доставкой триггер перепроверяется по текущим `coldMisses`: cold→warm
  снимает pending без note и не расходует one-shot; достигнутый порог отдаёт
  текущие значения.
- Записывать факт в event journal как `cost-note` (без текста промпта и путей:
  `coldMisses`, `coldMissInputTokens`, `coldMissCostMicroUsd`).
- Конфиг:
  ```jsonc
  "costGuard": {
    "enabled": true,
    "coldMissInputTokens": 130000,
    "coldMissCacheTokens": 20000,
    "coldMissPromptTokens": 150000,
    "maxColdMisses": 3,
    "maxColdCostUsd": 0.05
  }
  ```
- Не блокировать инструменты: первая итерация — диагностика и одна подсказка.

**Файлы:** `lib/session-budget.ts`, `lib/event-journal.ts`,
`test/session-budget.test.ts`, `docs/{ru,en}/reference.md`.

**Приёмка.**

- Холодный вызов классифицируется; обычный вызов с большим `cache.read` и
  вызов без `cache.read` — нет.
- Подсказка доставляется один раз; повторные промахи не ломают префикс-кэш.
- `enabled: false` оставляет метрики и отключает подсказку.
- В `session_stats` видны `coldMisses` и стоимость.

**Риск.** Порог — эвристика. Нельзя обещать «поймать все» промахи; метрика
должна быть диагностической, а не вердиктом.

### P1a. Жёсткий бюджет среза и handoff-note (реализовано)

**Проблема.** Текущий `sessionGuard.promptTokensSoft` — мягкое напоминание. Сессии доходят до 800k и живут днями; при промахе кэша это стоит ~$0.12 за вызов.

**Изменение (P1a — note + handoff, без блокировки инструментов).**

- `sessionGuard.hardPromptTokens` (по умолчанию **200k**, `0` выключает).
- При `estimateTokens(system + messages) >= hardPromptTokens`:
  - один раз добавить system-note «Жёсткий бюджет среза достигнут: останови сбор,
    запиши handoff/state, верни итог; не начинай новые tool-циклы»;
  - выставить `budgetStop: true` в `session_stats`; значение остаётся `true`,
    даже если note не доставлен;
  - инструменты **не блокируются**, история не обрезается, компакция не
    запускается. Опциональный pre-tool hard block и `hardCostUsd` — вне P1a.
- `session_stats.limits` отдаёт `hardPromptTokens`, ответ — `budgetStop`.

**Файлы:** `lib/session-budget.ts`, `lib/tools.ts`, `test/session-budget.test.ts`,
`test/protocol-guard.test.ts`, `docs/{ru,en}/reference.md`,
`docs/{ru,en}/session-discipline.md`.

**Приёмка.**

- Порог срабатывает один раз; note не повторяется каждый запрос; `budgetStop`
  остаётся `true`.
- При `enabled: false`/`hardPromptTokens: 0` поведение прежнее, soft-band
  работает как раньше.
- Неудачный push сохраняет pending и повторяется на следующем контексте.

**Риск.** Жёсткий note — сигнал, а не стоп: аудит может продолжиться с неполным
покрытием, если агент его проигнорирует. `not_verified`/handoff остаются
обязанностью агента; жёсткая блокировка — отдельное решение.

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

### P1b. Политика моделей и вариантов (warning only, реализовано)

**Проблема.** В пилоте 99.9% вызовов — один и тот же `variant=max`, включая механические чтения, правки и shell-циклы. Reasoning — заметная доля стоимости.

**Изменение (P1b — только предупреждения).**

- `options.costPolicy`: `{ enabled?: boolean, maxVariantAgents?: string[] }`.
  Дефолты: `enabled: true`, `maxVariantAgents: ["orchestrator", "arbiter", "redteam"]`.
  Невалидные значения → warning + default; неизвестные ключи игнорируются.
  Пустой массив разрешён — `max` не разрешён никому.
- На setup проверяется финальная модель каждого **kit-агента**
  (`options.agents[id]` или `options.model`). Если `variant === "max"` и агент не
  в allowlist — один warning на агента:
  `options.costPolicy: <agent> uses variant "max"; use "default" for mechanical work or add it to maxVariantAgents`.
- Модель не переопределяется; при variant не `max` или отсутствии модели —
  молчание. `general`/`build`/`plan` — хостовые агенты, не kit; политика их не
  проверяет.
- Рекомендуемая матрица: `max` — `orchestrator`, `arbiter`, `redteam`;
  `default` — `empiric`, `invariant`, `meta`, `factcheck`, `fix-runner`,
  `explore`, `context-lint` (и `general` у хоста).

**Файлы:** `index.ts`, `test/plugin.test.ts`, `docs/{ru,en}/reference.md`,
`README.md`, `README.ru.md`.

**Приёмка.**

- Warning виден в логе, но запуск не меняется.
- `enabled: false` подавляет предупреждения; пустой `maxVariantAgents` даёт
  warning на всех max-агентов.
- Eval A/B: recall не ниже, cost ниже (отдельная фаза, не входит в P1b).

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
| 1 | Cold-miss note + hard budget (**hard default on, 200k, `0` off**) | note/подсказка; tools not blocked | A/B на тех же задачах |
| 2 | Audit v2 (cost/token budget, dedupe) | стоп по бюджету | eval + пилот |
| 3 | Model policy + read/image guard | warning/note | eval + пилот |
| 4 | Eval cost gate | CI/regression | baseline |

На каждой фазе: если `recall`/`recall MAJOR`/`valid` падают — откат, а не «дожим».

## 5. Метрики и приёмка

| Метрика | Цель | Где |
|---|---:|---|
| Стоимость на успешный срез | **−25%** (stretch −40%) | `usage.costUsd`, eval |
| Доля cold-miss в стоимости | **<10%** (было ~33% в пилоте / 4.92% на full DB) | `usage.coldMisses` |
| p95 prompt tokens | **≤200k** | `session_stats.promptTokens*` |
| Медиана tool-вызовов аудита | **≤150** | `counters.toolCalls` |
| `recall` / `recall MAJOR` | **не ниже baseline** | eval |
| Доля валидных SGR | **не ниже baseline** | `validate_report` / eval |
| Cache hit rate на промптах >50k | **≥90%** | `usage.cacheHitRate` |
| Готовность среза | без роста `not_verified` сверх бюджета | SGR |

## 6. Риски и открытые вопросы

1. **Форма событий usage.** V1 `message.updated`, V2 `session.step.ended/failed` и
   `session.usage.updated` плюс terminal-фолбэк `session.get` покрывают
   наблюдаемые сборки; контракт «нет данных — не ошибка» реализован. Новая
   сборка может добавить поле — парсер игнорирует неизвестное.
2. **Pre-tool hook.** Если host не даёт `tool.execute.before`/permission API, жёсткий стоп остаётся промптовым; это слабее. Нужен spike по API перед обещанием блокировки.
3. **Качество handoff.** Жёсткий бюджет — это note, а не блокировка: инструменты
   не блокируются, история не режется. Пока агент его игнорирует, аудит может
   продолжиться с неполным покрытием; `not_verified` и handoff остаются
   обязанностью агента. Дефолт **on, 200k**; `hardPromptTokens: 0` выключает.
4. **Эвристика cold miss.** Порог 130k/20k/150k — отправная точка; калибровать на 2–3 семействах, не на одном прогоне. 130k — эффективный пол при 150k prompt и 20k cache read.
5. **Провайдерский кэш.** Поведение кэша может меняться; метрика относительная, не гарантия.
6. **Приватность.** В event journal и отчёты не писать текст промптов, пути и тела файлов; только счётчики и флаги.
7. **Не overfit.** Пилот — один пользователь; eval-кейсы и другие проекты могут дать другую экономию.
8. **Tombstone lift by design.** `session.created` — единственное событие, снимающее
   tombstone `session.deleted`; позднее событие для удалённого id до
   `session.created` игнорируется. Это осознанное решение, а не баг.
9. **Unbounded per-message map (accepted risk).** Карта последних снимков по
   `info.id`/`assistantMessageID` не ограничена по размеру: bound сломал бы
   гарантию «повторная доставка не двоит счёт». Принято для P0; при росте памяти
   — отдельная задача с lossy-эвикцией и явным предупреждением.
10. **Hung terminal `session.get`.** Фолбэк ограничен 500 ms и сигналом cleanup;
    сам host-promise не отменяется (API без abort), поэтому зависший store
    оставляет один pending-promise на терминал. Поток событий делает bounded
    паузу ≤500 ms на terminal и не зависает навсегда; cleanup прерывает
    ожидание. Тестовый seam — `SessionBudgetRuntime.sessionGetTimeoutMs`.
11. **`source: "session"`: без новых cold-промахов (accepted).** У кумулятивного
    session-агрегата нет разбивки по сообщениям, поэтому новые cold-промахи для
    него не детектируются; `coldMisses`, уже найденные на `source: "steps"`,
    сохраняются как историческая диагностика.

### Принятые допущения (P0)

1. **Один cumulative snapshot на `assistantMessageID`.** Multi-step сценарий
   (несколько usage-снимков на один assistant message) live не подтверждён;
   дедупликация рассчитана на кумулятивный per-message снимок.
2. **Auxiliary-события вне step aggregate.** Title/compaction/generate и другие
   вспомогательные вызовы не входят в `session.step.*` usage; их стоимость не
   приписывается step-агрегату.
3. **`source: "none"` + сохранённый `session.usage.updated`.** Это валидное
   состояние: snapshot хранится до terminal и применяется там (или добирается
   `session.get`).

## 7. Файловая карта

| Файл | Изменение |
|---|---|
| `lib/session-budget.ts` | V1/V2 usage, terminal-фолбэк `session.get`, `costGuard`, `source`/`available`, cold miss, hard budget (`hardPromptTokens`/`budgetStop`), saturating-агрегаты |
| `lib/event-journal.ts` | whitelisted kind `cost-note` (целые счётчики и micro-USD, без текста/путей) |
| `lib/tools.ts` | `session_stats.counters.usage` + `limits.costGuard` + `limits.hardPromptTokens`/`budgetStop`; `sessions` token/cache поля, `totals` с `partial`/`missing`, `unavailable`, нормализация cost |
| `index.ts` | P1b: парсинг `options.costPolicy` и setup-warning; подписка на события и остальные options уже подключены |
| `test/session-budget.test.ts` | V1/V2 порядок, fallback, dedup, cold/warm, note, hard budget, saturating, fail-open |
| `test/tools.test.ts` | `sessions`/`session_stats` контракт, totals partial/unavailable, saturation |
| `test/plugin.test.ts` | costPolicy warnings/override/normalization |
| `test/protocol-guard.test.ts` | фикстура расширенного SessionBudgetReport |
| `docs/{ru,en}/reference.md` | usage/source, cold rule, hard budget, costPolicy, totals, конфиг |
| `README.md`, `README.ru.md` | список journal kinds, `costGuard`, `costPolicy`, hard stop |

## 8. Не делать сейчас

- Автоматически менять модель или вариант без явной политики — риск качества и неожиданных счетов.
- Автоматически сжимать историю/делать lossy-компакцию ради экономии — противоречит цели «без потери качества».
- Блокировать `read` по размеру — ломает контракт инструмента.
- Вводить глобальный дашборд стоимости — сначала телеметрия и гейты.
