# W9b на 0.14.0 — post-release rerun (2026-12-14)

- База: **0.14.0** (`e8e0d8b`), flash. 0.14.1 — только упаковка (`diff-context`), промпты/агенты те же.
- Это post-release validation, не новый prereg: те же 16 задач, тот же ключ/модель; пороги H1/H2/H3 взяты из `w9b-prereg-2026-12-11.md` для сравнимости.
- Полный прогон 16 кейсов одним процессом снова дал `rc=127` (известный лимит `run.ts`); данные собраны **по одному кейсу**, 2 повтора; 5 кейсов добраны 1-repeat ×2. Итого 20 comparison, 1 invalid cell (`csv-clean r2`), сэмплов 1–3.
- Analyzer: `--tag-prefix w9b-014 --allow-duplicate-repeats`; `analysis.json`/`.md` в `docs/planning/benchmark-0.14.0-analysis.*`.

## Overall (flash)

| metric | 0.13.0 | 0.14.0 |
|---|---:|---:|
| Δ recall | +0.118 | **+0.103** |
| 95% CI | [0.028; 0.215] | [0.021; 0.205] |
| Wilcoxon p | 0.125 | 0.250 |
| effect | +0.80 | +0.66 |
| cost overhead | 6.11× | **6.40×** |
| FP clean | 0.25 | **0.00** |
| H1 / H2 / H3 | pass/pass/pass | **pass/pass/pass** |

H4: Δ recall IQR 0.18 [0.00; 0.60], n=15; Δ FP IQR 0.00, n=16. H0 pass.
Sample counts: 13 кейсов ×2, `csv-clean` 3 valid (4 samples), `retry-budget` 1, `bounded-cache-clean` 1.

## Per case (kit cost / recall; clean FP)

| case | kit cost | base cost | kit recall | base recall | FP |
|---|---:|---:|---:|---:|---:|
| bounded-cache | 0.0429 | 0.0057 | 1.00 | 1.00 | — |
| bounded-cache-clean | 0.0864 | 0.0128 | — | — | 0 |
| csv-split-line | 0.0375 | 0.0076 | 1.00 | 0.75 | — |
| csv-split-line-clean | 0.0594 | 0.0092 | — | — | 0 |
| event-journal | 0.0649 | 0.0073 | 1.00 | 1.00 | — |
| event-journal-clean | 0.0805 | 0.0142 | — | — | 0 |
| merge-intervals | 0.0517 | 0.0096 | 1.00 | 1.00 | — |
| merge-intervals-clean | 0.0625 | 0.0086 | — | — | 0 |
| normalize-tags | 0.0362 | 0.0040 | 1.00 | 0.60 | — |
| normalize-tags-clean | 0.0481 | 0.0066 | — | — | 0 |
| parse-duration | 0.0558 | 0.0089 | 1.00 | 0.83 | — |
| parse-duration-clean | 0.0556 | 0.0089 | — | — | 0 |
| retry-budget | 0.0467 | 0.0078 | 1.00 | 1.00 | — |
| retry-budget-clean | 0.0811 | 0.0134 | — | — | 0 |
| safe-join | 0.0433 | 0.0058 | 1.00 | 1.00 | — |
| safe-join-clean | 0.0621 | 0.0126 | — | — | 0 |

## Вывод

- **Recall/MAJOR/FP non-inferior:** kit recall 1.00 на всех defect-кейсах; FP clean 0; H1/H3 pass.
- **Cost не улучшился:** 6.40× vs 6.11× (0.13.0) — в пределах шума/чуть хуже. W1a prompt diet (−6.1% на 4-задачном A/B) **не воспроизвёлся** на 16 задачах; prompt — малая доля входа, доминируют кейс-файлы/tool-output/отчёты.
- **W2a diff-scope** — отдельный workload (PR/range): −32%/−50% на diff-фикстуре; в W9b не применяется; инструмент теперь в npm 0.14.1.
- **W1b/W3 отклонены:** compact output 0%; router auto-skip после guardrail 20/20 both, savings 0.
- **Рекомендация:** остановить token-план. У kit остаётся условное преимущество в recall (+10.3 п.п. на этом наборе) при ~6.4× cost; для PR-аудитов использовать diff-scope; для whole-case аудита доказанного cost-рычага нет. Позиционирование — личный/нишевый audit kit; не обещать общее снижение стоимости.

## Ограничения

- 2 повтора (0.13.0 — 3), mixed 1-repeat samples; n=16 authored-задач, одна модель flash, без v4-pro.
- Per-case fallback из-за `rc=127`; invalid `csv-clean r2` исключён.
- 0.14.0 vs 0.14.1: packaging only; результаты применимы к 0.14.1.
