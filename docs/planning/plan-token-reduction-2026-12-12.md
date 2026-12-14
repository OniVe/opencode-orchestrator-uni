# План снижения расхода токенов без потери качества

- Дата: 2026-12-12; закрыт 2026-12-14.
- Статус: **closed**. W1a/W2a shipped in 0.14.0; W1b/W3 rejected; full W9b 0.14.0 (6.40×) shows no cost improvement; token plan stopped. Docs/reports in main; D1 — личный/нишевый kit.
- Контекст: W9b 0.13.0 — +11.8 п.п. при 6.11×; W9b 0.14.0 — +10.3 п.п. при **6.40×**; cost-цель не достигнута. PR #10/#13/#14/#15/#16 merged; 0.14.1; macOS/live smoke.
- Цель: снизить стоимость/токены kit на **≥25–30%** — **не достигнуто**; non-inferior recall/FP — да.
- Итог: W1a prompt diet (safe, full-set no cost), W2a diff-scope (PR/range −32/−50%), W1b/W3 rejected; W2c/W4 не pursued.

## 1. Принципы

1. **Сначала измерить, потом резать.** Без per-role breakdown неизвестно, где реально уходят токены.
2. **Non-inferiority, а не «дешевле любой ценой».** Критерий: recall MAJOR не падает ниже −5 п.п. (нижняя граница 95% CI), FP на clean не растёт больше чем на +0.5 MAJOR/задачу.
3. **Не резать доказательность.** Evidence, независимая проверка MAJOR, arbiter и ре-аудит остаются.
4. **Один вариант — один A/B.** Комбинировать только после измерения вклада каждого.
5. **Учитывать ceiling effect.** На задачах, где baseline уже 1.0, потеря recall не видна; нужны трудные задачи.

## 2. Базовая линия и инструментация

- Источник: `session_v2` (`cost`, `tokens_input`, `tokens_output`, `tokens_cache_read`), `session_stats`, W9b `comparison.json`.
- W0: на 2–3 задачах (один defect, один clean, один длинный) снять:
  - input/output/cache по ролям (root, empiric, invariant, fix-runner, baseline);
  - долю системного промпта, файлов, tool-output, отчёта;
  - число вызовов и повторов.
- Выход: `reports/token-baseline-<date>.md` с топ-3 потребителями.
- Без этого шага оптимизации — гадание.

## 3. Варианты

| # | Вариант | Оценка экономии | Риск качества | Усилие | Волна |
|---|---|---|---|---|---|
| 1 | Prompt diet по ролям (core + on-demand docs) | 10–30% input | низкий | S | W1 |
| 2 | Cache-friendly порядок + prompt caching | 20–40% $ (cache read) | низкий | S | W1 |
| 3 | Компактный SGR + cap/агрегация MINOR/NIT | 10–20% output | низкий | S | W1 |
| 4 | Deterministic preflight (tests/grep/tsc/diff) | 10–30% контекста | низкий | M | W1 |
| 5 | Diff-scoped контекст | 20–50% input | средний | M | W2 |
| 6 | Model routing: flash — извлечение, pro — MAJOR/arbiter | 20–40% $ | средний | S/M | W2 |
| 7 | Targeted re-audit по дельте + stable finding IDs | 10–20% | низкий | S | W2 |
| 8 | Risk-based role selection (не всегда 2 аудитора) | до 40–50% kit $ | средне-высокий | M | W3 |
| 9 | Shared evidence blackboard (факты, не выводы) | 10–20% input | средний | M | W3 |
| 10 | Two-stage triage (дешёвый скан → сильная проверка) | 30–50% $ | средний | L | W3 |
| 11 | Per-role token budgets + stop rules | 10–20% | средний | M | W3 |
| 12 | Adaptive depth по риску/размеру изменения | 30–60% $ | высокий | L | W4 |

### 3.1. Prompt diet (W1)

- Аудитору нужны: мандат роли, SGR-схема, evidence-правила, границы. Полные `call-mechanics`/`process-ready-loop` — on-demand.
- Проверить, какие процессные документы реально попадают в промпт каждой роли; вынести лишнее в `docs/*/on-demand/` и читать только при споре/арбитраже.
- Ограничение: `test/prompt-budget.test.ts` пинит потолки (RU orchestrator 2450, call-mechanics 4250, process 1127, sum 7900). Любая правка — с обновлением потолков/README и A/B на валидность SGR.

### 3.2. Cache-friendly (W1)

- Стабильный префикс: роль + схема + правила; динамика (кейс, файлы) — в конце. Не вставлять timestamp/random ID в начало, не менять порядок блоков.
- Смотреть `tokens_cache_read` до/после; цель — рост cache hit rate.
- Это экономия денег, не токенов; для одноразового аудита эффект меньше, для повторов/ре-аудита — больше.

### 3.3. Компактный отчёт (W1)

- Полный формат — только MAJOR/BLOCKER; MINOR/NIT — агрегированная строка/top-N.
- Не резать evidence у MAJOR. Схема/валидатор/матчер — обновить тесты; версия схемы, если нужно.

### 3.4. Deterministic preflight (W1)

- До модели: `git diff`, `tsc`, тесты, grep по горячим точкам, статический анализ; модели — только локализованные файлы/фейлы.
- Новый шаг в eval/runner; качество не должно зависеть от модели.

### 3.5. Diff-scoped контекст (W2)

- Для PR/ревью: изменённые файлы + callers/тесты. Для больших изменений — impact-карта.
- Boundary-чеклист: вызовы, сериализация, ошибки, тесты на границе.

### 3.6. Model routing (W2)

- Flash — извлечение фактов/скан; v4-pro — MAJOR-верификация/arbiter.
- W9b: v4-pro не подтвердил преимущество; использовать его точечно, не для всего.

### 3.7. Risk-based role selection (W3)

- Классификатор по diff: parsing/validation → empiric; state/race/path/security → +invariant; docs-only → минимальный набор.
- Guardrail: сомнение/высокий риск → полный набор; периодический полный аудит.
- Отдельно измерять recall инвариантных дефектов; это главный риск варианта.

### 3.8. Shared evidence (W3)

- Первая роль пишет сырые факты (file:line, вывод тестов); вторая читает, но вердикты выносит независимо.
- Не шарить оценки/гипотезы, только проверяемые факты.

### 3.9. Two-stage triage (W3)

- Дешёвый скан → shortlist → дорогая проверка. Triage recall-oriented; «не отбрасывать без причины»; полный проход для high-risk.

### 3.10. Adaptive depth (W4)

- Docs-only/малые изменения — короткий цикл; runtime/security — полный. Только после W1–W3 и данных, иначе риск тихой потери качества.

### 3.11. Decision model (W3)

- В глобальном конфиге есть `ofox/typesafe/jev-latest`: `type: "decision"`, `modelID: "jev-latest"`, package `.../openai-compatible/decisions`, cost input 0.042, output 0, context 64k. `opencode auth list` показывает Ofox API key stored.
- **Но CLI её не видит:** `opencode run -m ofox/typesafe/jev-latest` и `-m ofox/jev-latest` → `provider.no-route`. Модель зарегистрирована в desktop-секции `providers` (plural), а CLI читает `provider` (singular). Нужна отдельная регистрация в CLI-конфиге или отдельный агент с этой моделью; без этого — fallback на `deepseek/deepseek-flash`.
- **Для чего использовать:** только bounded decisions — router ролей (W3.7), triage ranking (W3.9), кластеризация/дедуп находок перед arbiter, совет по stop/continue. Не использовать для аудита кода, SGR-отчётов, MAJOR-вердиктов, правок и финального арбитража.
- **Форма:** отдельный subagent `router`/`decision` с `mode: subagent`, `model: <decision>`, permissions deny edit/shell, строгий JSON-контракт `{roles, risk, confidence, reason}`; root вызывает его до выбора ролей.
- **Guardrails:** invalid JSON / confidence ниже порога / high-risk (state, path, security, concurrency) → полный аудит; периодический полный аудит; решение модели — совет, не приговор.
- **Проверка:** (1) smoke-тест адресуемости модели в CLI; (2) accuracy router'а на 16 задачах против полного набора; (3) end-to-end A/B recall/FP/cost на W9b; (4) fallback на flash, если decision model недоступна.
- **Ожидаемый эффект:** если router корректно отсекает invariant на parsing/docs, экономия до 40–50% kit-cost; стоимость decision-вызовов при 0.042/M input — доли цента на задачу.

## 4. A/B-протокол (non-inferiority)

- Стенд: `eval/w9b.ts` + `eval/w9b-analyze.ts` (merged в 0.13.0), 16 задач, 2–3 сэмпла.
- Baseline: текущий kit. Variant: одна оптимизация.
- Метрики: recall MAJOR, recall, FP clean, cost USD, input/output/cache по ролям, duration.
- Критерий приёмки:
  - Δ recall MAJOR: нижняя граница 95% CI ≥ **−5 п.п.**;
  - FP clean: ≤ baseline + **0.5** MAJOR/задачу;
  - cost: целевое снижение (≥10–25% для волны; итог ≥25–30%);
  - 0 fail в тестах/kit-verify; SGR validity не хуже.
- Порядок: pilot 4 задачи → полные 16; для финального вывода — 30+ задач или независимая репликация.
- Ceiling effect: добавить 4–8 трудных задач, где baseline <1.0; иначе потеря recall не видна.
- Отчёт: `docs/planning/token-ab-<date>.md` с таблицами и командами.

## 5. Волны работ

### W0 — Baseline (S)
- Инструментация per-role, 2–3 задачи, отчёт.
- Приёмка: топ-3 потребителя; оценка достижимой экономии.
- Без изменений поведения.

### W1 — Low-risk wins (S/M)
- Prompt diet, cache-friendly, compact SGR, deterministic preflight.
- Приёмка: cost −10–30% при non-inferior; SGR valid; prompt-budget обновлён. **W1a: non-inferior, но −6.1%; W1b отклонён (0%); цель не достигнута — нужен W1c/W2.**
- Риск: низкий; откат по A/B.
- **W1a status (2026-12-13):** commit `43e721d` в `feat/token-w1-2026-12-13` (база `80a8a4b`). Mandatory prompt sum: RU 7686→6589 (−14.3%), EN 7549→6354 (−15.8%); caps обновлены; тесты 1010/32; kit-verify 6/6. Удалённые детали проверены: бриф/параллельные fix-runner — в `root-runbook.md`, write-guard — в `reference.md`. A/B (4 задачи × 2 сэмпла): kit cost $0.4240→$0.3980 (−6.1%), recall 1.0→1.0, MAJOR 1.0, FP 0; non-inferior pass, цель −10–30% не достигнута (доминируют кейс-токены/шум). Отчёт: `reports/w1a-prompt-diet-2026-12-13.md`.
- **W1b status (2026-12-13): REJECTED.** `0abd8a5` (`experiment/w1b-compact`) — A/B cost $0.3980→$0.3976 (−0.1%), recall/MAJOR/FP same; только 1 отчёт реально агрегировал MINOR/NIT; prompt +2.8%, duration +6.4%. Экономии нет; W1-ветка возвращена на `0ab034c` (W1a). Отчёт: `reports/w1b-compact-output-2026-12-13.md`.

### W2 — Context and routing (M)
- Diff-scoped, model routing, targeted re-audit/IDs.
- Приёмка: cost −15–30%; recall/FB non-inferior; boundary-тесты.
- Риск: средний; coverage-гарды.
- **W2a status (2026-12-13):** `02dd3f8` — `tools/diff-context.ts` (changed files/hunks/callers/tests/map, SHA/range guards, caps, deterministic), root/auditor integration, tests. 1021/33, kit-verify 6/6. Отчёт `reports/w2a-diff-context-2026-12-13.md`.
- **W2b status (2026-12-13):** `9e226a1` кейсы + `2b8131f` отчёт. Live A/B (empiric, 2 повтора): recall 1.0/1.0, MAJOR 1.0, boundary-потерь нет; input −13.7%, cache −26.3%, duration −22.5%; raw cost +4.9% (output-вариация; n=2; full не прочитал весь шум), cost/finding −9.1%. Cost-цель не доказана; нужен больший/принудительный full-контекст.
- **W2b-v2 status (2026-12-13):** `10b530f` cases + `cca7432` report; 20 noise files / 242 KB; 4 cases (defect/clean × full/scoped), 2 roles × 3 repeats. Defect cost $0.0801→$0.0544 (**−32.0%**), clean $0.1305→$0.0652 (**−50.1%**); input −80.9%/−90.8%, cache −57.7%/−62.5%; recall/MAJOR 1.0/1.0, все S1–S5; FP clean 0→0.333 (в пороге 0.5). Baseline 1/12 (cap $1); defect cost CI включает 0 при n=3; full-read мягкий. **W2a принят условно**; исправить header `context.md` (hunks — частичный post-image), чтобы убрать один clean-FP.
- **W2c:** model routing + targeted re-audit — **not pursued**; token plan closed.

### W3 — Role selection and triage (M/L)
- Risk-based roles, shared evidence, two-stage triage, per-role budgets.
- Decision router на decision model (или flash fallback): выбор ролей/triage; guardrails: high-risk → полный аудит.
- Приёмка: cost −30–50%; отдельный контроль recall инвариантных дефектов; FP non-inferior.
- Риск: средне-высокий; guardrails + периодический полный аудит.
- **W3 status (2026-12-14): REJECTED as cost optimization.** W3a `548145c`; router live 14/16; пилот −23.5%, но потерян MINOR K3 (resource, invariant ловил); refine `9fe9930` → router 20/20 both, savings 0. Router остаётся advisory/risk-классификатором. Отчёты `reports/w3-router-ab-2026-12-13.md`, `reports/w3-router-guardrail-2026-12-14.md`.

### W4 — Adaptive depth (L)
- Только после W1–W3; A/B на классах изменений.
- Приёмка: cost −50%+ на low-risk без потери MAJOR; high-risk — без изменений.
- **W4:** not pursued; token plan closed.
- Риск: высокий; не включать по умолчанию без данных.

## 6. Что нельзя резать

- Evidence и независимую проверку MAJOR.
- Arbiter при расхождениях; ре-аудит после правок.
- Security/path/state-проверки для соответствующих изменений.
- Полный набор ролей для high-risk изменений.
- Валидность SGR и gate-проверки.

## 7. Риски и смягчение

| Риск | Смягчение |
|---|---|
| Prompt diet ломает SGR | A/B на валидность; compact checklist; тесты схемы |
| Role selection пропускает invariant-дефект | классификатор + guardrail «сомневаешься — включай»; периодический полный аудит |
| Cache-эффект не воспроизводится | измерять cache_read; не закладывать в целевой бюджет без данных |
| Ceiling effect скрывает потерю | трудные задачи, где baseline <1.0 |
| Малая выборка | 30+ задач или независимая репликация для финального вывода |
| Дрейф провайдера | фиксировать модель/версию; повторы; provenance |
| Оптимизация меняет поведение | отдельные A/B, откат, тесты/kit-verify |

## 8. Definition of Done

- W0-отчёт с per-role breakdown.
- Каждая волна: A/B-отчёт, non-inferior recall/FP, cost target.
- Итог: cost ≤4× (target) или ≥25–30% снижение при non-inferior; иначе — честный вывод «не удалось без потери качества».
- Тесты: `bun test ./test/`, `tsc`, `lint`, `kit-verify` 6/6.
- Документация: README/agent docs/prompt budgets синхронизированы; benchmark-отчёт обновлён.
- PR #10 merged; W1 — отдельная ветка `feat/token-w1-2026-12-13` от `80a8a4b`; перед PR — merge `origin/main` (0.13.0).

## 9. Следующий шаг

1. PR #10 merged, audit завершён; W1-ветка уже создана. Перед PR влить `origin/main` (`b31cd27`, 0.13.0) и прогнать тесты.
2. W1a уже в `feat/token-w1-2026-12-13`; W0-замер per-role — следующий шаг после A/B W1a.
3. Снять per-role breakdown на 3 задачах; выбрать 2–3 варианта W1 по фактическим цифрам.
4. Запустить A/B pilot 4 задачи; решение о полной волне — по non-inferiority.

## Ссылки

- `docs/planning/benchmark-2026-12-11.md` — результат W9b (6.11× cost, +11.8 п.п. flash).
- `docs/planning/w9b-prereg-2026-12-11.md` — протокол/пороги.
- PR #10 — harness/analyzer/кейсы (merged в 0.13.0).
- `test/prompt-budget.test.ts` — потолки промптов.
- `lib/session-budget*` / `session_v2` — учёт токенов/стоимости.
