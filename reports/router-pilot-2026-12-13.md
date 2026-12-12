# Router / decision model — пилот (2026-12-13)

- Контекст: W9b, PR #10 **merged** (`69c3bc2`), release **0.13.0** (`b31cd27`); audit-работа оригинала завершена.
- Цель: проверить (1) адресуемость decision model из CLI, (2) flash-router ролей и его влияние на cost/recall.

## 1. Decision model (`ofox/typesafe/jev-latest`)

- В глобальном конфиге: `type: "decision"`, `modelID: "jev-latest"`, package `@opencode/ai/providers/openai-compatible/decisions`, cost input 0.042, output 0, context 64k.
- `opencode auth list` → Ofox API key stored.
- Временный CLI-конфиг `provider.ofox` + `npm: @ai-sdk/openai-compatible`:
  - `ofox/typesafe/jev-latest` → маршрут найден, но HTTP **404** на OpenAI-совместимом пути.
  - baseURL `https://api.ofox.ai/typesafe/v1`, `.../typesafe`, `https://api.ofox.ai` → все **404**.
- Вывод: decision-провайдер требует desktop-адаптер `decisions`; CLI его не подхватывает. Для kit он **недоступен** как chat/decision endpoint. Fallback — flash-router.

## 2. Flash-router: accuracy (16 задач)

Карточка: title + file list + spec excerpt (~1k) + README claim (~300). Модель: `deepseek/deepseek-flash`, agent `build`, JSON-контракт `{roles, risk, confidence, reason}`. Ground truth — ожидаемые роли по классу задачи.

| Результат | Кол-во | Детали |
|---|---|---|
| exact | **13/16** | csv, parse, merge, safe-join, bounded-cache, retry, event-journal + 6 clean |
| over-include (safe) | 2 | `normalize-tags`, `normalize-tags-clean`: ожидался empiric, выбрано оба |
| invalid (fallback) | 1 | `bounded-cache-clean`: JSON без roles → guardrail «полный аудит» |
| **unsafe skip** (ожидалось both, выбрано empiric) | **0** | — |

Стоимость 16 router-вызовов — доли цента; latency ~3–8 с/задача.

## 3. A/B: empiric-only vs полный kit

Пилот на parsing-задачах; selected roles = empiric only; 2 повтора; сравнение с полным kit из W9b (3 сэмпла).

| case | full kit recall | empiric-only recall | full kit cost | empiric-only cost | Δ cost | MAJOR |
|---|---|---|---|---|---|---|
| csv-split-line | 1.00 | 0.875 (0.75; 1.00) | 0.0405 | 0.0183 | **−55%** | 1.00 / 1.00 |
| parse-duration | 0.94 | 0.83 (r1 invalid E_PARSE; r2 0.83) | 0.0473 | 0.0229 | **−52%** | 1.00 / 1.00 |

- MAJOR recall не падает; полный recall теряет MINOR-дефекты (csv K3 в одном повторе; parse S5).
- Один прогон parse-duration дал `E_PARSE` (invalid report), не ошибку модели; guardrail должен исключать/повторять.
- Для задач, где router выбрал both (`merge`, `safe-join`, `bounded-cache`, `retry`, `event-journal`, их clean), экономии нет — сравнение с полным kit идентично.

## 4. Интерпретация

- Router **безопасен** на этом наборе: ошибки только over-include/invalid → fallback; unsafe-пропусков нет.
- Экономия на 16-task аудите **умеренная**: empiric-only применим к csv/parse (+clean), это ~4/16 задач → ~12–13% суммарного kit-cost, а не 40–50%. Причина: большинство audit-задач требуют invariant.
- Для runtime с большим потоком parsing/validation/docs-only изменений доля savings может быть выше.
- Приоритет W3 (role selection) ниже, чем W1 (prompt diet/cache/compact output), если цель — быстрое снижение cost на текущем наборе.
- Full recall теряет MINOR; если продукт обещает «все дефекты», router должен включать invariant для задач с MINOR-риском или использовать порог confidence/риска.

## 5. Guardrails для формы

1. invalid JSON / confidence < 0.8 / risk high → полный аудит.
2. high-risk классы (path/security/state/concurrency/multi-file) → always both.
3. router не выносит вердикты и не пишет отчёты.
4. Периодический полный аудит; A/B на 30+ задачах для финального решения.
5. Fallback flash-router работает уже сейчас; decision model — только если появится CLI-адаптер.

## 6. Следующий шаг

1. Формализовать router на отдельной ветке от main (0.13.0): агент `router`, JSON-схема, guardrails, тесты.
2. Полный A/B на 16 задачах (selected roles vs full) с 2–3 сэмплами; метрики: recall MAJOR, FP, cost.
3. Улучшить prompt для `normalize-tags` (пример «pure string normalization → empiric»), но не ценой unsafe-пропусков.
4. Если savings <10–15% на целевом workload — сначала W1 (prompt diet/cache), router оставить как опцию для parsing/docs-only потоков.
