# Empiric — PR #10 (W9b), круг 2

- Вердикт: **ready**
- Ревизия: head `3c1531f` (merge main 0.12.1), snapshot `4096086d…` (на момент брифа; текущий aggregate отличается из-за untracked audit-файлов)
- Пересчёт 39 comparison.json воспроизводит committed analysis.json (кроме generatedAt): flash Δ +0.1177 CI [0.0275;0.2148], H2 6.108×, H3 0.25/0.625, H1/H2/H3 pass; v4-pro +0.1875 CI [0;0.375], H1 fail.
- Тесты 1000/32 (998 pass, 2 skip, 0 fail), kit-verify 6/6, npm pack без eval.

## MINOR/NIT

| ID | Severity | Суть |
|---|---|---|
| M1 | MINOR | H1 pass только с не-дефолтным `--allow-duplicate-repeats`; default dedup → Δ 0.0833, H1 fail; режим не зафиксирован в prereg |
| M2 | MINOR | 11 файлов на harness `75028c0`, 28 на `ba6242f`; старый subset Δ 0.1667, новый 0.0688; H1 смешивает ревизии |
| M3 | MINOR | Арифметика отчёта: kit mean 0.9929 (не 0.9925), baseline 1.00 у 4 задач (не 5), нулевых Δ 4 (не 5) |
| M4 | MINOR | H4 считает sample-level Δ по задачам, не repeat spread |
| M5 | MINOR | Тесты не фиксируют точные пороги/CI-low: 4 мутанта выжили (H1 0.10→0.15, H2 10→8, H3 0.5→1.0, удаление ci.low>0) |
| M6 | MINOR | Raw comparison.json gitignored; fresh clone/архив не воспроизводит анализ (rc=1); нет manifest/checksums |
| M7 | NIT | «~4× времени» занижено: sum 4.83×, mean-case 5.30×, median 5.88×, p90 10.46×, max 13.83× |
| M8 | NIT | Leave-one-out: удаление csv или normalize → Δ 0.0869 < 0.10, H1 fail; CI low 0.0275 |

## Contract gaps

- Режим duplicate repeats и H1-verdict зависят от флага (0.1177 pass vs 0.0833 fail).
- H0 не проверяет commit/model/prompt/limits.
- H4 не соответствует prereg (repeat spread).
- Raw-данные не опубликованы; absolute paths в analysis.json.
- Tokens есть в raw, но не доезжают до analysis/report.

## Not verified

- Живые модели/повторные прогоны; rejected-каталоги.
- Snapshot `4096086d…` (текущий aggregate иной из-за untracked audit-файлов; tracked tree чист).
- Фактический merge/release 0.13.0.
- H0 prompt/limits/model equality по артефактам.
- Полный расход ~$6 (rejected вне repo).
