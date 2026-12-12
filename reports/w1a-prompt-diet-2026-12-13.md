# W1a prompt diet — A/B (2026-12-13)

- Commit: `43e721d` (`feat/token-w1-2026-12-13`, base `80a8a4b` = PR #10 head, merged into 0.13.0).
- Diet: mandatory prompt sum RU 7686→6589 tok (−14.3%), EN 7549→6354 (−15.8%); caps/README updated.
- A/B: baseline `80a8a4b` (без diet) vs variant `43e721d`; 4 задачи × 2 сэмпла; model `deepseek/deepseek-flash`; W9b harness v2.
- Tasks: `csv-split-line`, `safe-join` (defect); `csv-split-line-clean`, `safe-join-clean` (clean).

## Overall (kit side; baseline agent excluded from treatment)

| metric | baseline 80a8a4b | diet 43e721d | Δ |
|---|---:|---:|---:|
| kit cost USD | 0.4240 | 0.3980 | **−6.1%** |
| kit recall | 1.00 | 1.00 | 0 |
| kit recall MAJOR | 1.00 | 1.00 | 0 |
| kit FP (clean) | 0 | 0 | 0 |
| kit findings | 69 | 72 | +4% |
| kit findings MAJOR | 25 | 28 | +12% |
| kit duration | 2448 s | 2264 s | −7.5% |
| valid cells | 8/8 | 8/8 | — |

Single-agent baseline recall 0.875 vs 0.9375 — стохастика, treatment её не затрагивает (baseline-агент без плагина).

## Per case (kit cost, recall/FP)

| case | baseline cost | diet cost | Δ cost | recall/FP |
|---|---:|---:|---:|---|
| csv-split-line | 0.0468 | 0.0480 | +2.5% | 1.00 / 1.00 |
| safe-join | 0.0384 | 0.0437 | +13.8% | 1.00 / 1.00 |
| csv-split-line-clean | 0.0614 | 0.0471 | **−23.4%** | FP 0 / 0 |
| safe-join-clean | 0.0653 | 0.0602 | −7.8% | FP 0 / 0 |

## Вывод

- **Non-inferior:** recall и MAJOR не упали, FP не выросли; все 8 cells valid.
- **Cost:** −6.1% суммарно; цель W1 (−10–30%) не достигнута. На defect-задачах экономии нет (в пределах шума, +2.5%/+13.8%); на clean-задачах −23%/−8%. Причина: prompt — небольшая доля входа, доминируют кейс-файлы/tool-output/отчёты; 2 сэмпла дают высокий разброс.
- **Findings:** diet-вариант выдал чуть больше находок (72 vs 69; MAJOR 28 vs 25) — стохастика, не деградация; FP на clean = 0.
- W1a можно оставить как безопасный low-risk шаг, но одного prompt diet недостаточно для целевого снижения cost.

## Следующий шаг

1. W1b: compact SGR + cap/агрегация MINOR/NIT + deterministic preflight (output/context — больший рычаг).
2. Либо W2: diff-scoped контекст (20–50% input).
3. Full 16-task A/B — только если нужен точный эффект W1a; pilot уже показывает, что он мал.
4. Перед PR: merge `origin/main` (0.13.0) в `feat/token-w1-2026-12-13`, тесты/kit-verify.
