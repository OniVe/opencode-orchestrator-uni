# Риски — аудит PR #10 (W9b)

| ID | Риск | Статус | Примечание |
|---|---|---|---|
| R1 | Сырые `comparison.json` gitignored; внешний ревьюер не воспроизведёт 36 файлов из репозитория | **accepted risk** | Manifest 36/36 sha256; raw локально; coverage gap для владельца |
| R2 | Задачи авторские (16), n=16; ceiling effect (4/8 baseline=1.0) | открыт | Ограничение записано в отчёте; не блокер, если принято владельцем |
| R3 | Часть ячеек имеет 1–2 сэмпла вместо 3/2 (invariant-роль падала) | открыт | H4 для них неполный; отчёт фиксирует |
| R4 | H1 flash pass по CI-правилу, но Wilcoxon p=0.125; v4-pro H1 fail | открыт | Интерпретация «условное преимущество» уже в отчёте |
| R5 | Мерж PR запускает 0.13.0 (minor), хотя `eval/` не в npm | **accepted by owner** | Owner принял coverage gaps 2026-12-12; мерж одобрен |
| R6 | Baseline получает markdown-контракт, kit — SGR; это часть treatment | открыт | Проверить, не даёт ли контракт несправедливого преимущества |
| R7 | Стоимость/токены из `session_v2`; возможны неточности провайдера | открыт | Проверить формулу и лимиты |
| R8 | Merge-коммит `fa206d9`; тесты 963/31 | **fixed** | Финальный head `512abcc`, main 0.12.1, 1010/32; docs/reports закоммичены |
| R9 | 3 MAJOR harness: ambient config isolation (M1), run-id collisions (M2), kit timeout validity (M3) | **fixed** | Все confirmed empiric, closed `9cf892f`; re-audit ready |
| R10 | H1 pass только с `--allow-duplicate-repeats`; default dedup → Δ 0.0833 fail; leave-one-out csv/normalize → 0.0869 fail | open | Документировано как sensitivity; H1 pass условен |
| R11 | 9/36 comparison.json сняты до split-roles (`75028c0`), 23 после (`ba6242f`), 4 на clean-фиксах (`0a9d00e`) | open | Ни одна задача не смешана; process-isolation evidence неоднороден |
| R12 | Raw 36 comparison.json gitignored; fresh clone не воспроизводит анализ | **accepted risk** | Manifest 36/36 sha256; raw локально. Coverage gap для владельца |
| R13 | H4 считает sample-level spread, не repeat stability | open | Документировано; MINOR |
| R14 | FP clean: sum MAJOR по ролям vs union recall; H3 консервативен | open | Документировано; MINOR |
| R15 | Per-invocation лимиты confirm2 0.2/0.3 vs prereg 0.35/0.55 | open | budgetExceeded=0; операционное отклонение |
| R16 | Merge PR запускает 0.13.0 (minor), eval/ вне npm | **accepted by owner** | Мерж одобрен 2026-12-12; релиз ожидаем |
| R26 | Coverage gaps: 5 old clean redteam gap, historical isolation, raw, H4/H0/EEXIST/mixed/FP limits, live rerun, R1b/P1 sessionID, untracked plan file | **accepted by owner** | Owner принял 2026-12-12; ship condition met |
| R17 | Baseline agent-error + валидный текст остаётся valid (kit — invalid) | **accepted (latent)** | В 36 данных baseline errors=0; follow-up тест/фикс |
| R18 | run.ts totals.costUsd=0 при недоступной session_v2; top-level spend/budget может быть 0 | **accepted (latent)** | В 36 nullCost=0; follow-up |
| R19 | Analyzer H2 может использовать частичную mean при null+known cost sample | **accepted (latent)** | В 36 nullCost=0; follow-up |
| R20 | H0 не проверяет model/commit/prompt/limits per-condition | **accepted** | Counts/rows/planned проверяются; identity — follow-up |
| R21 | Тесты не покрывают baseline error, partial cost, EEXIST, H0 identity | **accepted** | Follow-up; 1010/32 зелёные |
| R22 | Short mixed tags (`a.b`/`a-b`) дают один safe-tag; EEXIST abort | **accepted** | Fail-closed; данные не смешиваются |
| R23 | EVAL_PLUGIN_PATH/OPENCODE_DB не пиннятся/не пишутся | **accepted (latent)** | В 36 pluginRef HEAD/costs known |
| R24 | Clean-set defects: safe-join R1/R1a/R1b, parse P1, event E1 + append R1 | **fixed** | `2584812`/`9808054`/`0a9d00e`/`71929d5`; финальный spec-аудит clean; H3 0.00/0.00 |
| R25 | Meta gate/report artifacts: SGR JSON, per-MAJOR verifier_role, fix-runner proof | **fixed** | Финальные SGR-отчёты и свод закоммичены; повторная meta pending |
