# W9b confirmatory run — status (2026-12-11)

- Prereg: `docs/planning/w9b-prereg-2026-12-11.md`
  - статус FROZEN, SHA256 `b20a80493b0145405ed34edc9cd5265ed2c6ac320c2628145b58326a4ed6459c`
  - freeze commit `22a8c8f6a2f6eff7571585fb0173e4fc78e0b3f8`
- Harness:
  - `eval/w9b.ts` v2 (FP на clean, коммит `cdc8ff5`)
  - `eval/w9b-analyze.ts` (`def2553`)
  - run-dir isolation: `eval/run.ts` `6fe76a0`, `eval/w9b.ts` `e1076c2`
- Task set: 16 (8 defect + 8 clean), коммиты `55ac353`, `161ea65`, README fixes `f3a1210`, `2cea4e2`.
- Rejected pre-fix data: `C:/Users/OniVe/AppData/Local/Temp/opencode/w9b-rejected-20261211` (14 dirs, collision).
- Run config:
  - flash: 16 задач × 3 повтора; v4-pro: 8 задач (4 defect + 4 clean) × 2 повтора; 192 запуска.
  - 2 workers (4-way давал ресурсные сбои baseline); матрица моделей/задач не изменена, только распределение.
  - Worker A tasks: csv, parse, safe-join, retry-budget, normalize-clean, bounded-cache-clean, csv-clean, parse-clean; v4pro: csv, parse, normalize-clean, bounded-cache-clean.
  - Worker B tasks: normalize, merge, bounded-cache, event-journal, merge-clean, event-journal-clean, safe-join-clean, retry-budget-clean; v4pro: safe-join, retry-budget, merge-clean, event-journal-clean.
  - Tags: `w9b-confirm-flash-<case>` / `w9b-confirm-v4pro-<case>`.
  - Logs: `$TEMP/w9b-confirm/wa.log`, `wb.log`.
  - Cap: flash $0.35/вызов, v4-pro $0.55/вызов; теоретический максимум $10.
- Validation before full run: 2-worker mini-test 4/4 comparisons rc=0; 4-way mini-test 3/4 (baseline rc=127) → выбран 2-worker режим.
- Next:
  1. Проверить полноту: 16 flash ×3 + 8 v4-pro ×2, все comparison.json, невалидные — список.
  2. `bun eval/w9b-analyze.ts --tag-prefix w9b-confirm`.
  3. `docs/planning/benchmark-2026-12-11.md`: per-task таблицы, H1/H2/H3, CI, Wilcoxon, отклонения.
  4. Обновить handoff/plan; публикация — только после подтверждения.
- Not verified: полный прогон ещё идёт; 2-worker стабильность подтверждена только на 4 задачах ×1 повтор.
