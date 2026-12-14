# W3 router — resource/performance guardrail (2026-12-14)

- База: `d3960f8` (W3 pilot, cost −23.5%, K3 lost on `csv-split-line`); ветка `feat/token-w3-2026-12-13`.
- Fix commit: `9fe99303021fa3f44bf778d5641d26f62122fb9b` — `fix(router): guard resource and performance classes`.
- Цель: resource/performance/complexity — invariant-класс; csv должен стать both; K3 не должен теряться при routed-наборе.

## 1. Что изменено

- `lib/router.ts`: новый класс `resource` в `RouterRiskClass` и `RISK_PATTERNS`:
  `O(n)`/`O(k²)`/`O(n^2)`/`O(n log n)`, `quadratic`, `complexity`, `performance`, `benchmark`,
  `perf`, `latency`, `memory`, `resource`, `сложност`, `производительн`, `квадратич`,
  `задержк`, `памят*`, `ресурс`.
- Список high-risk классов в root-интеграции обновлён: `state/lifecycle/concurrency/bounds/resource/path/security/multi-file`
  (`agents/{ru,en}/router.md`, `agents/{ru,en}/orchestrator.md`, `docs/{ru,en}/call-mechanics.md`,
  `docs/{ru,en}/root-runbook.md`, `eval/README.md`).
- `agents/{ru,en}/router.md`: правило 1 теперь включает resource; форма JSON не менялась.
- Тесты: resource/perf-карточка → both; `O(1)` pure parsing → empiric; реальные `csv`/`normalize` → both,
  `parse-duration` → both (fallback по confidence, не resource).
- Prompt budgets: потолки не менялись, текущие размеры в пределах (router 502/456, orchestrator 2514/2460,
  call-mechanics 3604/3476, root-runbook 3232/2991; mandatory sum 7098 ≤ 7200). README не требовал правки чисел.
- test-count: 1040/34 без изменений.

## 2. Regenerated router (live)

`bun eval/route-roles.ts --cases all --model deepseek/deepseek-flash --out eval/results/route-w3g-2026-12-14.json`

| case | risk | conf | guardrail | roles / source |
|---|---:|---:|---|---|
| `csv-split-line` / `-clean` | low | 0.82 / 0.85 | resource | both / fallback |
| `normalize-tags` / `-clean` | low | 0.90 / 0.93 | resource | both / fallback |
| `parse-duration` | medium | 0.70 | confidence < 0.8 | both / fallback |
| `parse-duration-clean` | medium | 0.85 | router chose both | both / router |
| `bounded-cache`, `event-journal`, `retry-budget`, `safe-join`, `merge-intervals`, `diff-scope-*` | — | — | state/…/path/security | both / fallback |

Итог: **20/20 both**. `csv` и `normalize` стали both через `resource`; `parse-duration` — через confidence-фолбэк;
`parse-duration-clean` — сам router выбрал both. Empiric-only на W9b-наборе больше нет.

## 3. Targeted A/B (live)

`csv-split-line` + `normalize-tags`, 2 роли × 2 повтора. Router для обоих кейсов выбрал both, поэтому
routed-условие = full по набору ролей; два независимых прогона показывают разброс, не эффект сокращения ролей.

| metric | full | routed | Δ |
|---|---:|---:|---:|
| runs | 8 | 8 | 0 |
| valid reports | 8/8 | 8/8 | 0 |
| cost USD | 0.181925 | 0.158652 | −12.8% (шум, роли одинаковые) |
| input tokens | 104 571 | 101 203 | −3.2% |
| output tokens | 190 302 | 165 468 | −13.0% |
| union recall | 1.00 | 1.00 | 0 |
| recall MAJOR | 1.00 | 1.00 | 0 |
| K3 найден | да (invariant r1/r2; empiric r2 нет) | да (invariant r2; invariant r1 и empiric r1/r2 нет) | union 1.00 |

- `csv`: full union K1–K4 = 1.00; routed union K1–K4 = 1.00. K3 в routed найден invariant-повтором r2;
  пропуск в отдельных прогонах — вариативность модели, а не исключение invariant из набора.
- `normalize`: full все прогоны 1.00; routed union S1–S4,S6 = 1.00. В routed empiric r2 пропустил S6 (NIT),
  invariant r1/r2 его нашли; потери на уровне union нет.
- Cost-дельта −12.8% не является эффектом router: набор ролей в обоих условиях одинаковый (both).

## 4. Вывод

- **Guardrail fix: accept.** `csv`/`normalize` больше не могут уйти в empiric-only; routed-условие включает
  invariant, K3 найден (invariant r2), union recall/MAJOR = 1.00.
- **Автоматический empiric-only skip как cost-оптимизация: reject на текущем наборе.** 20/20 both; экономии
  нет, прошлые −23.5% исчезают. Router остаётся advisory/risk-классификатором; включать skip по умолчанию
  нельзя. Для чистого parsing без resource/contract-сигналов правило всё ещё допускает empiric-only (тест
  `O(1)`), но на W9b таких задач не осталось.
- Дополнительный guardrail «spec/tests contract beyond pure parsing» не добавлялся: `normalize` уже both
  через resource, потерь на union нет; подгонка под ключ не выполнялась.

## 5. not_verified

- Clean-FP в этом раунде не перезамерялся; предыдущий пилот дал FP 0.
- n=2, одна модель; router cost не входит в cost `eval/run.ts`.
- Полный 16/20-задачный A/B не перезапускался; K3 в routed найден в 1 из 2 invariant-повторов (union 2/2).
- Независимая ручная проверка отчётов не выполнялась.

## fix-runner/v1

Проверка: `tools.orch_uni.validate_report({ path: "reports/w3-router-guardrail-2026-12-14.md", schema: "fix-runner/v1" })` → **valid=true**, errors: 0.

```json
{
  "schema": "fix-runner/v1",
  "round": "w3g-2026-12-14",
  "commit": "9fe99303021fa3f44bf778d5641d26f62122fb9b",
  "workspace": {
    "branch": "feat/token-w3-2026-12-13",
    "worktree": "C:\\Users\\OniVe\\.local\\share\\opencode\\worktree\\6d2f9a\\token-w1",
    "base_commit": "d3960f8debcd9153e2dc2815c524f430100dfed9"
  },
  "results": [
    {
      "id": "G1",
      "status": "closed",
      "change": "lib/router.ts — resource/performance/complexity класс; docs/agents/root обновлены; тесты resource -> both, O(1) -> empiric",
      "before": "csv/normalize уходили в empiric-only; pilot csv routed mean 0.875, K3 потерян",
      "after": "resource-карточка и реальные csv/normalize -> both; pure parsing O(1) -> empiric",
      "proof": "bun test test/router.test.ts → 20 pass; live route csv/normalize → both/fallback",
      "stand": "bun tools/kit-verify.ts → 6/6 ok",
      "tests": "bun test ./test/ → 1040 tests/34 files, 0 fail"
    },
    {
      "id": "G2",
      "status": "closed",
      "change": "eval/route-roles.ts --cases all live regeneration",
      "before": "W3 pilot: csv/normalize ожидались empiric-only",
      "after": "20/20 both; csv/normalize — resource/fallback; parse — confidence fallback; parse-clean — router both",
      "proof": "eval/results/route-w3g-2026-12-14.json → 20 cases, roles both",
      "stand": "bun tools/kit-verify.ts → 6/6 ok",
      "tests": "route-roles mapping: 20/20 both, 0 unsafe skip"
    },
    {
      "id": "G3",
      "status": "closed",
      "change": "targeted live A/B csv+normalize, 2 roles × 2 repeats",
      "before": "routed csv был empiric-only и терял K3; normalize — empiric-only",
      "after": "routed = both; union recall 1.00, MAJOR 1.00; K3 найден invariant r2; cost full 0.181925 vs routed 0.158652 (роли одинаковые, дельта — шум)",
      "proof": "eval/results/20261214-074624-w3g-full-2026-12-14/run.json; eval/results/20261214-080256-w3g-routed-2026-12-14/run.json",
      "stand": "8/8 valid в каждом условии",
      "tests": "K3 matched в routed union; normalize union 1.00"
    }
  ],
  "out_of_scope": [
    {
      "note": "Clean-FP (csv/normalize clean) в этом раунде не перезамерялся",
      "why_suspicious": "guardrail меняет только выбор ролей; clean-кейсы теперь also both, но FP-регрессию это не проверяет"
    },
    {
      "note": "Полный 16/20-задачный A/B и router accuracy не перезапускались",
      "why_suspicious": "вывод об отсутствии экономии опирается на 2 кейса и mapping 20/20 both"
    },
    {
      "note": "W3b/W3c (shared evidence, triage, per-role budgets) не трогались",
      "why_suspicious": "вне рамок этого fix"
    },
    {
      "note": "Router cost не включён в cost eval/run.ts",
      "why_suspicious": "16–20 classification-вызовов стоят доли цента, но в таблице A/B их нет"
    }
  ]
}
```
