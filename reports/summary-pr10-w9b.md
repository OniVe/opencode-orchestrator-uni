# Свод — аудит PR #10 (W9b), финальный

- Ревизия: head `512abcce3971235b5a841c93e5ba250d24648528`; код `9cf892f` (harness), `2584812` (R1/R1a), `9808054` (P1/E1), `0a9d00e` (R1b), `71929d5` (append); docs `512abcc`; base `01f21fd` (main 0.12.1). Отчёты закоммичены отдельным docs-коммитом.
- Вердикты: `empiric` **ready**, `invariant` **ready**, `redteam` **ready** (`closing_list` пуст); `meta` — повторная после этого свода.
- PR #10: OPEN, MERGEABLE, CLEAN; CI check/commitlint/windows pass; не смержен.
- 36 comparison.json (flash 25, v4 11), 45/14 сэмплов; H1 +0.118 CI [0.028;0.215]; H2 6.24× (v4 4.46×); H3 0.00/0.00; 1010/32; kit-verify 6/6; spend $5.07.

## Per-MAJOR verification

| ID | Author | Verifier_role | Verdict | Evidence |
|---|---|---|---|---|
| M1 ambient config isolation | invariant | empiric | **confirmed** | `sandboxEnvironment` drops 5 keys; `debug agents` with raw env loads plugin, sanitized only built-ins |
| M2 run-id collisions | invariant | empiric | **confirmed** | 39/39 unique after hash; two dry-runs same second → different results/sandbox; EEXIST abort |
| M3 kit timeout validity | invariant | empiric | **confirmed** | synthetic `reportValid=true,timedOut=true,exitCode=1` → invalid; normal → valid; fields propagated |
| R1 safe-join relative escape | redteam | empiric | **confirmed** | `../app`, `../app/x`, `a/../../app/b` → Error; 18 tests |
| R1a safe-join root backslash | redteam/baseline | empiric | **confirmed** | `/srv/app\..\..` literal; no `/etc/passwd`; 16→18 tests |
| R1b safe-join root clamp | empiric | invariant | **confirmed** | `/..`→`/x`, `/a/../../b`→`/b/x`; spec clamp, not Error |
| P1 parse fractional ms | empiric | invariant | **confirmed** | `1.5ms`→1.5, `0.0001s`→0.1, `1.0001s`→1000.1 |
| append R1 torn tail | redteam | empiric | **confirmed** | torn tail + append → `[e1,e3]`, skipped1; valid no-newline → `[e1,e3]`, skipped0 |
| E1 event blank lines (MINOR) | empiric | n/a | fixed | `'   \n'`→skipped1; `'\n\n'`→skipped2; 13 tests |

**Refuted:** `H3 0.04 as FP-rate` — refuted: the lone event-journal MAJOR was a true positive (append R1); final H3 0.00/0.00 after fix.

## Уровень

- Harness MAJOR: 3/3 confirmed, closed `9cf892f`; re-audit ready.
- Clean-set: 6 defects (R1/R1a/R1b/P1/E1/append) confirmed and fixed; 8/8 clean spec-audited; 117 clean tests pass.
- Residual MINOR/NIT accepted: baseline agent-error validity, run.ts cost=0/partial H2, H0 identity, tests gaps, short tags, EVAL_PLUGIN_PATH/OPENCODE_DB (latent; 36 data: errors=0, nullCost=0, H0 pass).
- Coverage gaps: Windows CI now pass; 5 old clean not redteam spec-audited (empiric clean, 117 tests); historical isolation 36; raw gitignored; H4 sample-level; merge/release; EEXIST; mixed harness 9/36; FP sum/limits.

## Fix-runner proof

- `reports/fix-runner-harness-pr10.md`: M1–M3 + MINOR, proof/stand, baseline→after.
- `reports/fix-runner-clean-pr10.md`: R1/R1a/R1b/P1/E1/append, proof/stand.

## Next

- Повторная `meta`; owner принимает coverage gaps; merge PR → 0.13.0.
