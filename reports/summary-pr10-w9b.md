# Свод — аудит PR #10 (W9b), финальный

- Код: `9cf892f` (harness), `2584812` (R1/R1a), `9808054` (P1/E1), `0a9d00e` (R1b), `71929d5` (append); docs `512abcc`; отчёты `fcfae5b`/`5db8c57`/`59dd01f`; base `01f21fd` (main 0.12.1).
- Вердикты: `empiric` **ready**, `invariant` **ready**, `redteam` **ready** (`closing_list` пуст); `meta` — повторная после этого свода.
- PR #10: OPEN, MERGEABLE, CLEAN; CI check/commitlint/windows pass; не смержен.
- 36 comparison.json (flash 25, v4 11), 45/14 сэмплов; H1 +0.118 CI [0.028;0.215]; H2 6.24× (v4 4.46×); H3 0.00/0.00; 1010/32; kit-verify 6/6; spend $5.07.

## Per-MAJOR verification

| ID | Author | Verifier_role | Verdict | Evidence |
|---|---|---|---|---|
| M1 ambient config isolation | invariant | empiric | **confirmed** | `sandboxEnvironment` drops 5 keys; `debug agents` raw env → plugin agents, sanitized → built-ins; rc=0 |
| M2 run-id collisions | invariant | empiric | **confirmed** | 39/39 unique after hash; same-second dry-runs → different results/sandbox; EEXIST; rc=0 |
| M3 kit timeout validity | invariant | empiric | **confirmed** | synthetic `reportValid=true,timedOut=true,exitCode=1` → invalid; normal → valid; rc=0 |
| R1 safe-join relative escape | redteam | empiric | **confirmed** | `../app`, `../app/x`, `a/../../app/b` → Error; 18 tests; rc=0 |
| R1a safe-join root backslash | redteam | empiric | **confirmed** | `/srv/app\..\..` literal; no `/etc/passwd`; final audit root backslash; 18 tests; rc=0 |
| R1b safe-join root clamp | empiric | invariant | **confirmed** | invariant report lines R1b: `/..`→`/x`, `/a/../../b`→`/b/x`; spec clamp; rc=0 |
| P1 parse fractional ms | empiric | invariant | **confirmed** | invariant report lines P1: `1.5ms`→1.5, `0.0001s`→0.1, `1.0001s`→1000.1; rc=0 |
| append R1 torn tail | redteam | empiric | **confirmed** | torn tail + append → `[e1,e3]`, skipped1; valid no-newline → `[e1,e3]`, skipped0; rc=0 |
| E1 event blank lines (MINOR) | empiric | n/a | fixed | `'   \n'`→skipped1; `'\n\n'`→skipped2; 13 tests |

**Refuted:** `H3 0.04 as FP-rate` — refuted: the lone event-journal MAJOR was a true positive (append R1); final H3 0.00/0.00 after fix.

## Clean-set status

- 3 исправленных кейса (`safe-join`, `parse-duration`, `event-journal`) прошли независимый spec-аудит: R1/R1a/R1b, P1, E1/append; 63 теста этих кейсов (18+32+13); 117 clean-тестов суммарно (включая эти 63).
- 5 старых clean-кейсов (`bounded-cache`, `csv-split-line`, `merge-intervals`, `normalize-tags`, `retry-budget`) проверены против spec эмпириком (0 mismatches в его аудите) и их тесты зелёные; **redteam независимо их не аудировал** в этом круге — coverage gap, не «117 тестов = spec-аудит».
- H3 0.00/0.00 на 36 данных; H1/H2 не менялись.

## Уровень

- Harness MAJOR: 3/3 confirmed, closed `9cf892f`; re-audit ready.
- Clean-set: 6 дефектов confirmed и fixed; 3 fixed spec-audited; 5 old — empiric spec-check + tests, redteam coverage gap.
- Residual MINOR/NIT accepted: baseline agent-error validity, run.ts cost=0/partial H2, H0 identity, tests gaps, short tags, EVAL_PLUGIN_PATH/OPENCODE_DB (latent; 36 data: errors=0, nullCost=0, H0 pass).
- Coverage gaps: 5 старых clean без redteam spec-аудита (owner acceptance); historical isolation 36; raw gitignored; H4 sample-level; H0 identity; merge/release; EEXIST; mixed harness 9/36; FP sum/limits; Windows CI pass via GitHub, local not run.

## Fix-runner proof

- `reports/fix-runner-harness-pr10.md`: M1–M3 + MINOR, proof/stand, baseline→after.
- `reports/fix-runner-clean-pr10.md`: R1/R1a/R1b/P1/E1/append, base `4c2c2e2`, commit `71929d5`, proof/stand.

## Next

- Повторная `meta`; owner принимает coverage gaps (5 old clean redteam gap, raw, H4/H0, etc.); merge PR → 0.13.0.
