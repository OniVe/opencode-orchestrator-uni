# W9b confirmatory analysis

- Сгенерировано: 2026-12-14T07:21:00.242Z
- Файлов comparison.json: 20
- Bootstrap: 10000 resamples, seed 20261211
- Дубликаты repeat: независимые сэмплы (r<repeat>#<sample>)
- Пороги: H1 Δrecall ≥ 0.1; H2 overhead ≤ 10×; H3 FP kit ≤ FP base + 0.5

## Overall

| model | role | files | defect tasks | clean tasks | samples kit/base (cells) | Δ recall | 95% CI | Wilcoxon p | effect | Δ FP | FP 95% CI | FP p | H4 recall IQR | H4 FP IQR | cost × | H1 | H2 | H3 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| deepseek/deepseek-flash | primary | 20 | 8 | 8 | 31/32 (32) | +0.103 | [0.021; 0.205] | 0.2500 | +0.66 | +0.00 | [0.000; 0.000] | 1.0000 | 0.18 | 0.00 | 6.40 | pass | pass | pass |

## deepseek/deepseek-flash (primary)

- H1: **pass** — Δ recall 0.103 ≥ 0.1 и CI low 0.021 > 0; n=8, CI [0.021; 0.205], Wilcoxon p=0.2500, effect +0.66
- H2: **pass** — overhead 6.40× (порог ≤ 10×); n=16
- H3: **pass** — FP kit 0.00 vs allowed 0.50 (base 0.00 + 0.5); n=8, Δ +0.00, CI [0.000; 0.000], Wilcoxon p=1.0000, effect —
- H4: defect Δ recall IQR 0.18 [0.00; 0.60], n=15; clean Δ FP IQR 0.00 [0.00; 0.00], n=16
- H0: **pass** — изоляция подтверждена

| case | clean | samples | valid kit/base | kit recall | base recall | Δ recall | kit FP | base FP | Δ FP | kit cost | base cost | Δ cost | kit MAJOR | base MAJOR | kit findings | base findings |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bounded-cache | нет | r1#1, r2#2 | 2/2 | 1.00 | 1.00 | +0.00 | — | — | — | 0.0429 | 0.0057 | +$0.0372 | 1.00 | 1.00 | 13 | 5 |
| bounded-cache-clean | да | r1#1 | 1/1 | — | — | — | 0 | 0 | +0 | 0.0864 | 0.0128 | +$0.0736 | — | — | 9 | 0 |
| csv-split-line | нет | r1#1, r2#2 | 2/2 | 1.00 | 0.75 | +0.25 | — | — | — | 0.0375 | 0.0076 | +$0.0299 | 1.00 | 1.00 | 11 | 7 |
| csv-split-line-clean | да | r1#1, r2#2, r1#3, r1#4 | 3/4 | — | — | — | 0 | 0 | +0 | 0.0594 | 0.0092 | +$0.0501 | — | — | 6 | 1 |
| event-journal | нет | r1#1, r2#2 | 2/2 | 1.00 | 1.00 | +0.00 | — | — | — | 0.0649 | 0.0073 | +$0.0577 | 1.00 | 1.00 | 17 | 10 |
| event-journal-clean | да | r1#1, r2#2 | 2/2 | — | — | — | 0 | 0 | +0 | 0.0805 | 0.0142 | +$0.0663 | — | — | 10 | 0 |
| merge-intervals | нет | r1#1, r2#2 | 2/2 | 1.00 | 1.00 | +0.00 | — | — | — | 0.0517 | 0.0096 | +$0.0421 | 1.00 | 1.00 | 15 | 8 |
| merge-intervals-clean | да | r1#1, r2#2 | 2/2 | — | — | — | 0 | 0 | +0 | 0.0625 | 0.0086 | +$0.0540 | — | — | 9 | 0 |
| normalize-tags | нет | r1#1, r2#2 | 2/2 | 1.00 | 0.60 | +0.40 | — | — | — | 0.0362 | 0.0040 | +$0.0323 | 1.00 | 1.00 | 9 | 3 |
| normalize-tags-clean | да | r1#1, r2#2 | 2/2 | — | — | — | 0 | 0 | +0 | 0.0481 | 0.0066 | +$0.0415 | — | — | 9 | 2 |
| parse-duration | нет | r1#1, r1#2 | 2/2 | 1.00 | 0.83 | +0.17 | — | — | — | 0.0558 | 0.0089 | +$0.0468 | 1.00 | 1.00 | 15 | 8 |
| parse-duration-clean | да | r1#1, r2#2 | 2/2 | — | — | — | 0 | 0 | +0 | 0.0556 | 0.0089 | +$0.0467 | — | — | 9 | 0 |
| retry-budget | нет | r1#1 | 1/1 | 1.00 | 1.00 | +0.00 | — | — | — | 0.0467 | 0.0078 | +$0.0390 | 1.00 | 1.00 | 10 | 3 |
| retry-budget-clean | да | r1#1, r1#2 | 2/2 | — | — | — | 0 | 0 | +0 | 0.0811 | 0.0134 | +$0.0677 | — | — | 12 | 2 |
| safe-join | нет | r1#1, r2#2 | 2/2 | 1.00 | 1.00 | +0.00 | — | — | — | 0.0433 | 0.0058 | +$0.0375 | 1.00 | 1.00 | 12 | 5 |
| safe-join-clean | да | r1#1, r2#2 | 2/2 | — | — | — | 0 | 0 | +0 | 0.0621 | 0.0126 | +$0.0494 | — | — | 6 | 0 |

## Исключённые записи

- deepseek/deepseek-flash / csv-split-line-clean / r2 / kit: reportValid=false

Метрики: defect — recall/recallMajor, paired Δ по case; clean — falsePositives (MAJOR/BLOCKER), recall N/A.
H1 — Δ recall ≥ 0.10 и bootstrap CI low > 0; H2 — mean kit cost / mean baseline cost ≤ 10×;
H3 — mean FP kit ≤ mean FP baseline + 0.5; H4 — IQR/min/max по sample-level Δ. v4-pro — secondary.
Повторы с одинаковым repeat из разных comparison.json — независимые сэмплы (r1#1, r1#2, …); n задач не растёт.
