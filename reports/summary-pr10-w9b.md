# Свод — аудит PR #10 (W9b), круг 2

- Ревизия: head `3c1531f5d1022f53634efbf23c5e50021b7e666b` (merge main 0.12.1), snapshot `4096086d3872a8252ed9b797780fc1cc7164b0c94f29e8a9c5e9a3e597598b51` (318 файлов; текущий aggregate отличается из-за untracked audit-файлов).
- PR #10: OPEN, MERGEABLE, CI check/commitlint pass, windows (на момент брифа) pending; не смержен.
- Вердикты: `empiric` — **ready** (6 MINOR, 2 NIT); `invariant` — **not_ready** (3 MAJOR, 8 MINOR/NIT). Конфликтов между ролями по одним и тем же пунктам нет.

## MAJOR — верификация (fail-closed)

| ID | Автор | Verifier | Verdict | Evidence |
|---|---|---|---|---|
| M1 ambient config ломает изоляцию baseline | invariant | empiric | **confirmed** | `OPENCODE_CONFIG`/`OPENCODE_CONFIG_CONTENT` сохраняются в `sandboxEnvironment`; `debug agents --standalone` с env грузит plugin-агентов, без env — только built-in; `baselineConfigIsolated` читает только sandbox-файл → true |
| M2 run-id коллизии после slice(0,40) | invariant | empiric | **confirmed** | `sanitizeRunTag('...-empiric') === sanitizeRunTag('...-invariant')`; 11 коллизий на 39 тегах; два dry-run в одну секунду дали одинаковые results/sandbox |
| M3 kit validity игнорирует timeout/exit | invariant | empiric | **confirmed** | synthetic run.json (`reportValid=true,timedOut=true,exitCode=1`) → `kitCellMetrics valid:true`; `timedOut/exitCode` теряются; baseline строгий |

Refuted: нет.

## Disposition

**Fix (MAJOR):** M1 env sanitization + test; M2 run-id hash + mkdir collision; M3 kit validity + propagate fields.

**Fix (MINOR, code/tests):** outer timeout `--cases all`; per-role budget remaining; null cost preserved; invalid cells excluded from totals; H0 baseline runs>0/planned; unknown severity → null; recompute latest filter; boundary tests for H1 0.10/CI low 0/H2 10×/H3 0.5.

**Fix (docs):** arithmetic (kit mean 0.9929; baseline 1.0 у 4 задач; нулевых Δ 4); time median 5.88×/p90 10.46×/max 13.83×; H1 sensitivity (default dedup Δ 0.0833 fail); 11/39 файлов до split-roles; H4 = sample-level, не repeat spread; фактические лимиты confirm2 0.2/0.3.

**Accepted risks / coverage gaps (owner):**
- Raw 39 comparison.json gitignored; fresh clone не воспроизводит анализ. Компенсация: manifest с sha256/тегами и команда; raw остаётся локально.
- H1 pass хрупкий: default dedup fail; leave-one-out удаление csv/normalize → 0.0869 fail; n=8, Wilcoxon p=0.125.
- 11/39 файлов сняты до split-roles; ни одна задача не смешана между ревизиями, но process-isolation evidence неоднороден.
- H4 semantics: sample-level spread, не repeat stability.
- FP clean: sum MAJOR по ролям vs union recall; H3 консервативен.
- Per-invocation лимиты confirm2 отличаются от prereg; budgetExceeded=0.

## Next

1. `fix-runner` — правки MAJOR + выбранные MINOR (код/тесты), commit на `w9b-benchmark`.
2. Root — правки benchmark-док + raw manifest + risks.
3. Re-audit — resume `empiric`/`invariant` на новом head: закрытие M1–M3, регрессии.
4. Если оба ready → `redteam` → `meta` → merge PR (release 0.13.0).
