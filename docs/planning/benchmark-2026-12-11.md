# W9b benchmark — kit vs single agent (2026-12-11)

**Итог:** на 16 задачах (8 defect + 8 clean) с `deepseek/deepseek-flash` kit даёт **+11.8 п.п. recall** (95% CI 2.8–21.5) при **6.33× стоимости** и median **5.9×** времени (p90 10.5×, max 13.8×); FP в пределах порога. На `deepseek/deepseek-v4-pro` точечная оценка +18.8 п.п., но 95% CI включает 0 (n=4) — **не подтверждено**. Вывод: **условное преимущество в recall на этом наборе**, не общее превосходство; рекомендация D1 — личный/нишевый kit.

- Prereg: `docs/planning/w9b-prereg-2026-12-11.md`, FROZEN, SHA256 `b20a80493b0145405ed34edc9cd5265ed2c6ac320c2628145b58326a4ed6459c` (commit `22a8c8f`).
- Harness: `eval/w9b.ts` v2 + FP (`cdc8ff5`), analyzer (`def2553`, `0490ab0`), run-id isolation (`6fe76a0`, `e1076c2`), split roles (`076144c`).
- Задачи: `csv-split-line`, `normalize-tags`, `parse-duration`, `merge-intervals`, `safe-join`, `bounded-cache`, `retry-budget`, `event-journal` + 8 clean-двойников (`55ac353`, `161ea65`, README fixes `f3a1210`, `2cea4e2`).

## Метод

- C1 kit: роли `empiric` + `invariant` (union находок), cost/time — сумма.
- C2 baseline: `opencode run --standalone --agent build`, `plugins: []`, та же модель/задача/commit.
- Одинаковый `case.md`; отличается только контракт отчёта (SGR vs markdown+JSON).
- Метрики: recall дефектов, recall MAJOR, cost USD (`session_v2`), duration, findings, MAJOR/BLOCKER FP на clean.
- Анализ: paired Δ kit−baseline по задачам, bootstrap 95% CI (10k, seed 20261211), Wilcoxon signed-rank, effect size, H4 IQR.
- Пороги (prereg): H1 Δ recall ≥ 0.10 и CI low > 0; H2 overhead ≤ 10×; H3 FP kit ≤ FP base + 0.5; H4 — описательно.

## Данные

- 36 валидных `comparison.json` (flash 25, v4-pro 11), 2 модели, 16 задач; 45/14 сэмплов.
- Flash: 14 задач ×3 сэмпла, `event-journal` 2, `retry-budget` 1.
- v4-pro: 6 задач ×2, `parse-duration` 1, `retry-budget` 1.
- Отклонённые данные: `Temp/opencode/w9b-rejected-20261211` (коллизия каталогов), `w9b-rejected-partial-20261211` (частичные/упавшие) — в анализ не входят.
- Наблюдаемый расход по comparison-файлам: **$5.00**; упавшие попытки не учтены полностью, оценочно ~$6.
- Raw-manifest: `docs/planning/benchmark-2026-12-11-raw-manifest.json` (36 файлов, sha256/теги/commit; raw остаётся локально/gitignored).
- Операционные отклонения (prereg-пороги не менялись; численная H1-чувствительность — в разделе «Ограничения»):
  - 4-воркерная конкурентность давала коллизии/сбои `opencode`; финальный прогон — 2 воркера.
  - 3 повтора для части задач выполнены как 3 независимых 1-repeat вызова (`--allow-duplicate-repeats`); 1-repeat вызов = 3 запуска и стабилен.
  - 4 задачи flash/v4-pro имеют <3/<2 сэмплов из-за устойчивых сбоев invariant-роли; это зафиксировано в таблицах.

## Overall

| model | role | files | defect | clean | samples kit/base | Δ recall | 95% CI | Wilcoxon p | effect | Δ FP | FP 95% CI | cost × | H1 | H2 | H3 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| deepseek-flash | primary | 25 | 8 | 8 | 45/45 | **+0.118** | [0.028; 0.215] | 0.125 | +0.80 | +0.04 | [0.000; 0.125] | **6.33×** | **pass** | **pass** | **pass** |
| deepseek-v4-pro | secondary | 11 | 4 | 4 | 14/14 | +0.188 | [0.000; 0.375] | 0.500 | +0.78 | +0.00 | [0.000; 0.000] | **4.70×** | **fail** | **pass** | **pass** |

H4 flash: Δ recall IQR **0.25** [0.00; 0.50], n=21; Δ FP IQR **0.00** [0.00; 1.00], n=24.
H4 v4-pro: Δ recall IQR **0.38** [0.00; 0.50], n=6; Δ FP IQR 0.00, n=8.
H0 (изоляция): pass для обеих моделей.

## Flash — per-task

| case | clean | samples | kit recall | base recall | Δ recall | kit FP | base FP | kit cost | base cost |
|---|---|---|---|---|---|---|---|---|---|
| bounded-cache | нет | 3 | 1.00 | 1.00 | 0.00 | — | — | 0.0481 | 0.0063 |
| bounded-cache-clean | да | 3 | — | — | — | 0 | 0 | 0.0658 | 0.0135 |
| csv-split-line | нет | 3 | 1.00 | 0.67 | **+0.33** | — | — | 0.0405 | 0.0056 |
| csv-split-line-clean | да | 3 | — | — | — | 0 | 0 | 0.0523 | 0.0098 |
| event-journal | нет | 2 | 1.00 | 0.83 | +0.17 | — | — | 0.0673 | 0.0096 |
| event-journal-clean | да | 3 | — | — | — | **0.33** | 0 | 0.0722 | 0.0107 |
| merge-intervals | нет | 3 | 1.00 | 1.00 | 0.00 | — | — | 0.0496 | 0.0127 |
| merge-intervals-clean | да | 3 | — | — | — | 0 | 0 | 0.0536 | 0.0071 |
| normalize-tags | нет | 3 | 1.00 | 0.67 | **+0.33** | — | — | 0.0326 | 0.0042 |
| normalize-tags-clean | да | 3 | — | — | — | 0 | 0 | 0.0492 | 0.0050 |
| parse-duration | нет | 3 | 0.94 | 0.83 | +0.11 | — | — | 0.0473 | 0.0078 |
| parse-duration-clean | да | 3 | — | — | — | 0 | 0 | 0.0659 | 0.0100 |
| retry-budget | нет | 1 | 1.00 | 1.00 | 0.00 | — | — | 0.0447 | 0.0070 |
| retry-budget-clean | да | 3 | — | — | — | 0 | 0 | 0.0714 | 0.0080 |
| safe-join | нет | 3 | 1.00 | 1.00 | 0.00 | — | — | 0.0415 | 0.0075 |
| safe-join-clean | да | 3 | — | — | — | 0 | 0 | 0.0594 | 0.0113 |

Kit recall по defect-задачам: mean **0.9929**; baseline **0.875**; на 4 из 8 задач baseline уже 1.00 (`bounded-cache`, `merge-intervals`, `retry-budget`, `safe-join`), нулевых Δ — 4 (потолок).

## v4-pro — per-task

| case | clean | samples | kit recall | base recall | Δ recall | kit FP | base FP |
|---|---|---|---|---|---|---|---|
| bounded-cache-clean | да | 2 | — | — | — | 0 | 0 |
| csv-split-line | нет | 2 | 0.88 | 0.63 | +0.25 | — | — |
| event-journal-clean | да | 2 | — | — | — | 0 | 0 |
| merge-intervals-clean | да | 2 | — | — | — | 0 | 0 |
| normalize-tags-clean | да | 2 | — | — | — | 0 | 0 |
| parse-duration | нет | 1 | 1.00 | 0.50 | +0.50 | — | — |
| retry-budget | нет | 1 | 1.00 | 1.00 | 0.00 | — | — |
| safe-join | нет | 2 | 1.00 | 1.00 | 0.00 | — | — |

## Интерпретация

1. **H1 (flash) — pass по prereg-правилу, но доказательство ограниченное.** Δ recall +11.8 п.п., CI [2.8; 21.5] не включает 0; effect size +0.80. Однако Wilcoxon p=0.125: при n=8 и 4 задачах с Δ=0 (потолок) ранговый тест слаб. Правило prereg было CI-based, поэтому формально pass; интерпретировать как **указание**, не как доказательство.
2. **H2 — pass.** Overhead 6.33× (порог 10×). Kit дорог: ~$0.05 против ~$0.008 на задачу; время median **5.88×**, p90 **10.46×**, max **13.83×**.
3. **H3 — pass.** FP kit 0.04 MAJOR на clean-задачу против 0.00 у baseline (allowed 0.50). Один FP в `event-journal-clean` (1 из 3 сэмплов); остальные clean — 0/0. Шум низкий; clean-набор прошёл независимый spec-аудит (R1/R1a/R1b, P1, E1 исправлены).
4. **H4 — sample-level spread, не repeat stability.** Flash Δ recall IQR 0.25, range 0–0.50 по сэмплам разных задач; это не разброс между повторами одной задачи. Задачи с 1 сэмплом не дают оценки разброса. Формулировка prereg «разброс между повторами» реализована лишь частично — зафиксировано как ограничение.
5. **v4-pro — H1 fail.** Точечная оценка +18.8 п.п. больше, чем у flash, но n=4, CI [0; 37.5] включает 0; Wilcoxon p=0.5. Это не подтверждение, а сигнал в ту же сторону.
6. **Где kit выигрывает:** `csv-split-line` (+0.33), `normalize-tags` (+0.33), `parse-duration` (+0.11), `event-journal` (+0.17). На `bounded-cache`, `merge-intervals`, `retry-budget`, `safe-join` baseline уже 1.00 — ceiling effect; kit не может показать преимущество.
7. **Цена vs польза:** kit покупает ~12 п.п. recall за ~6× стоимости и median ~5.9× времени (p90 10.5×). Для high-stakes аудита, где пропущенный дефект дороже токенов, это может быть оправдано; для рутинного кода — вряд ли.

## Ограничения

- n=16 задач (8 defect + 8 clean), authored; regex-оракул измеряет упоминание поведения, не качество.
- Задачи и ключи авторские; held-out лишь частично; baseline и kit видят один и тот же brief.
- 4 задачи имеют <3/<2 сэмплов; H4 для них неполный.
- Фиксированный порядок kit→baseline; нет рандомизации.
- 2-воркерная конкурентность и 1-repeat fallback; latency под нагрузкой, cost/recall не затронуты.
- Модели/провайдер могли дрейфовать между прогонами; temperature/seed не зафиксированы контрактом.
- Baseline силён (mean recall 0.875); ceiling effect сжимает измеримую дельту. На более трудных задачах дельта может быть больше — или исчезнуть.
- **H1 sensitivity:** canonical `--allow-duplicate-repeats` даёт Δ 0.1177, H1 pass; default dedup даёт Δ 0.0833, CI [0; 0.1667], H1 fail. Leave-one-out: удаление `csv-split-line` или `normalize-tags` даёт Δ 0.0869 → fail. H1 pass условен и хрупок.
- **Mixed harness:** 9 из 36 comparison.json сняты до split-roles (`75028c0`), 23 — после (`ba6242f`), 4 — на clean-фиксах (`0a9d00e`); ни одна задача не смешана между ревизиями, но process-isolation evidence неоднороден.
- **Raw:** 36 comparison.json gitignored; committed manifest фиксирует sha256/теги, но fresh clone не воспроизводит анализ без локальных raw. Это принятый coverage gap.
- **Per-invocation лимиты:** confirm2 шёл с $0.2/$0.3 вместо prereg $0.35/$0.55; `budgetExceeded=0`, на метрики не повлияло.

## Аудит PR #10

- Приёмка нашла 3 MAJOR harness (ambient `OPENCODE_CONFIG*`, run-id коллизии, kit timeout validity) и 5 дефектов clean-набора (`safe-join-clean` R1/R1a/R1b, `parse-duration-clean` P1, `event-journal-clean` E1), все подтверждены противоположной ролью и исправлены. Подробности: `reports/summary-pr10-w9b.md`.
- Clean-набор прошёл независимый spec-аудит: остальные 5 clean-кейсов — clean; исправленные 3 — clean; H3 пересчитан на 8 валидных clean-задачах.
- Числа этого отчёта пересчитаны независимо; мерж — только после ready обеих ролей и ворот.

## Решение D1 (рекомендация)

**Не позиционировать kit как общий продукт «лучше одного агента».** Доказано условное преимущество: на этом наборе flash-kit даёт +11.8 п.п. recall за 6.1× стоимости; v4-pro не подтверждает (CI включает 0). Рекомендация:
- оставить как **личный/нишевый audit kit** для задач, где цена пропуска выше цены токенов;
- в README/публикации использовать точную формулировку: «measurable recall edge on our 16-task set at ~6× cost», с ссылкой на этот отчёт и ограничениями;
- не заявлять общее превосходство, пока независимая репликация на 30+ задачах не покажет устойчивый эффект.

## Воспроизведение

```bash
# prereg seal
sha256sum docs/planning/w9b-prereg-2026-12-11.md   # b20a8049…6459c

# анализ всех confirmatory comparison.json
bun eval/w9b-analyze.ts --tag-prefix w9b-confirm --allow-duplicate-repeats
# raw: eval/results/w9b-*w9b-confirm*/comparison.json (gitignored; 36 файлов)
# набор и sha256: docs/planning/benchmark-2026-12-11-raw-manifest.json
```

Fresh clone не воспроизводит анализ без локальных raw; manifest фиксирует набор и хэши, но не сами данные. Это известное ограничение (coverage gap), принятое для PR.

- `analysis.json` / `analysis.md`: `eval/results/w9b-analysis-<ts>/` (копия JSON — `docs/planning/benchmark-2026-12-11-analysis.json`).
- Rejected: `Temp/opencode/w9b-rejected-*` (не входят в анализ).
