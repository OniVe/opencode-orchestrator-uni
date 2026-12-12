# Аудит PR #10: W9b benchmark harness and results

- Состояние: `C:\Users\OniVe\.local\share\opencode\worktree\6d2f9a\tidy-engine`
- Ветка: `w9b-benchmark`, head `512abcce3971235b5a841c93e5ba250d24648528` (+ reports commit), база `origin/main` = `01f21fd2173565dc7e83cea86b715d2152c312af` (0.12.1)
- Дифф: `origin/main..HEAD` = 94 файла, +9355/−77 (W9b); merge-коммит `3c1531f` (parents `fa206d9` + `01f21fd`)
- PR: https://github.com/OniVe/opencode-orchestrator-uni/pull/10 — OPEN, head `3c1531f`, `MERGEABLE`; checks `check` pass, `commitlint` pass, `windows` pending; мерж не выполнялся
- Контекст: W9b — сравнение kit (empiric+invariant) с single agent (`build`, `plugins: []`) на 16 авторских audit-задачах (8 defect + 8 clean). Заявки:
  - 36 валидных `comparison.json` (flash 25, v4-pro 11); flash Δ recall **+11.8 п.п.**, 95% CI [2.8; 21.5], H1/H2/H3 pass; H2 overhead **6.24×**; H3 FP kit 0.00 vs allowed 0.50 (все 8 clean 0/0); v4-pro Δ +18.8 п.п., CI [0; 37.5], H1 **fail**; H0 pass.
  - После мержа main 0.12.1 и fix `9cf892f`: **1010 тестов / 32 файла, 1008 pass, 2 skip, 0 fail**; kit-verify 6/6; tsc/lint pass.
  - Изменения только `eval/`, `test/w9b.test.ts`, docs/planning, README test-count; runtime `lib/` не менялся (кроме main-мержа).
  - Мерж PR запустит semantic-release **0.13.0** (minor); `eval/` не входит в npm `files`.
- Материалы: репозиторий; `docs/planning/benchmark-2026-12-11.md`, `benchmark-2026-12-11-analysis.json`, `w9b-prereg-2026-12-11.md`; `eval/w9b.ts`, `eval/w9b-analyze.ts`, `eval/run.ts`, `eval/sandbox.ts`, `eval/cases/*`; сырые `comparison.json` — локально в `eval/results/w9b-*w9b-confirm*` (gitignored, 39 файлов); rejected — `Temp/opencode/w9b-rejected-*`; git-история доступна; PR #10.
- Данные и бюджет: read-only; эксперименты — во временном каталоге; **живые модели не запускать** (проверять по существующим сырым данным и локальным командам); бюджет аудитора — 150 tool-вызовов; не публиковать.
- Границы: не менять файлы репозитория; не запускать платные модели; не публиковать; недоказуемое — `not_verified`.
- Формат отчёта: SGR (краткое резюме + один ```json блок по схеме роли).

## История ревизий

- 2026-12-12, круг 1: `factcheck` → **stale**. Live main = `01f21fd` (0.12.1, PR #12), PR #10 записан на `e119e10` (0.12.0), behind 15, `CONFLICTING/DIRTY`; тесты main 978/31 vs ветка 963/31. Бенчмарк-числа подтверждены независимым пересчётом: flash Δ +0.1177, CI [0.0275;0.2148], H2 6.108×, H3 0.25/0.625, H1/H2/H3 pass; v4-pro +0.1875, CI [0;0.375], H1 fail; 39 comparison.json; prereg SHA совпадает; `eval/` вне npm. Задача пересмотрена: обновить PR на main 0.12.1, затем приёмка заново на новом head.
- 2026-12-12, круг 2: PR обновлён merge-коммитом `3c1531f` (parents `fa206d9` + `01f21fd`), запушен; PR `MERGEABLE`, `check`/`commitlint` pass, `windows` pending; тесты **1000/32**, kit-verify 6/6. Ревизия snapshot (без eval/results): `4096086d3872a8252ed9b797780fc1cc7164b0c94f29e8a9c5e9a3e597598b51` (318 файлов). Бенчмарк-числа не менялись.
- 2026-12-12, круг 2, fix: `9cf892f` закрыл 11 пунктов (M1 ambient env, M2 run-id hash, M3 kit validity + timeout/budget/null cost/invalid totals/H0/severity/recompute/boundary tests); tests **1010/32**, kit-verify 6/6; harness re-audit ready.
- 2026-12-12, круг 3: redteam R1 — `safe-join-clean` не чистый; clean-set аудит нашёл P1 (parse-duration-clean) и E1 (event-journal-clean), R1b (root clamp); redteam — append R1 (torn tail). Все confirmed и fixed: `2584812`, `9808054`, `0a9d00e`, `71929d5`; финальный spec-аудит — clean. H3 пересчитан: 0.00/0.00, 36 comparison.json, 45/14 сэмплов.
- 2026-12-12, круг 3 final: redteam **ready**, `closing_list` пуст; meta — повторная после свода; owner acceptance coverage gaps pending. Head `512abcc` + reports commit.
