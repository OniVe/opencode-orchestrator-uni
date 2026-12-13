# W1b compact output — A/B (2026-12-13)

- Commit: `0abd8a5` `feat(reports): cap minor/nit verbosity while keeping major evidence` (experiment branch `experiment/w1b-compact`).
- Policy: MAJOR/BLOCKER full; MINOR full до 5; NIT до 3; excess -> `MINOR-AGG`/`NIT-AGG` (`aggregate:true`, `omitted:N`); validator warnings, not schema errors.
- A/B: baseline W1a `43e721d` (`w1-ab-diet`) vs W1b `0abd8a5` (`w1b-ab-compact-b`); 4 задачи × 2 сэмпла; model flash; W9b harness v2.

## Overall (kit)

| metric | W1a baseline | W1b compact | Δ |
|---|---:|---:|---:|
| kit cost USD | 0.3980 | 0.3976 | **−0.1%** |
| kit recall | 1.00 | 1.00 | 0 |
| kit MAJOR | 1.00 | 1.00 | 0 |
| kit FP clean | 0 | 0 | 0 |
| kit findings | 72 | 65 | −10% |
| kit findings MAJOR | 28 | 25 | −11% |
| kit duration | 2264 s | 2409 s | +6.4% |
| valid cells | 8/8 | 8/8 | — |

Per-case kit cost: no consistent saving; the increases from the larger prompt offset the few aggregated rows.

## Compliance

- `MINOR-AGG`/`NIT-AGG`/`"aggregate": true` найден **ровно в 1 отчёте** (`safe-join-clean.invariant.r2.md`).
- Модель в основном **не применила** политику: агрегатов почти нет, findings упали лишь на 7 (72→65), из них MAJOR −3 (стохастика/формулировка).
- Prompt вырос: mandatory sum 6589→6774 RU (+2.8%), 6354→6519 EN (+2.6%); auditor prompts +5–6%. При отсутствии агрегации это чистый рост входа.

## Вывод

- **Non-inferior** по recall/MAJOR/FP, но **нулевая экономия**: −0.1% cost, duration +6.4%.
- Причина: policy требует дополнительных prompt-токенов, а модель не выполняет cap; output сокращается незначительно.
- **W1b отклонён** как token-optimization. W1a (prompt diet, −6.1%) остаётся; W1b-код сохранён в `experiment/w1b-compact` для истории, но не в W1-ветке.
- Следующий шаг — не output-политика, а **context-level** рычаги: W1c deterministic preflight или W2 diff-scoped (20–50% input).
- Если возвращаться к compact output: нужен жёсткий few-shot/пример и, вероятно, только NIT-cap; но сначала измерить context-рычаги.
