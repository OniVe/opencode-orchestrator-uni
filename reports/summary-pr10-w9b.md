# Свод — аудит PR #10 (W9b)

- Ревизия кода: `9cf892f702547d272ce95083de4fb22ae593f3fa` (fix), head `0eae4b1` (docs), base `01f21fd` (main 0.12.1).
- PR #10: OPEN, MERGEABLE, CI SUCCESS; не смержен.
- Круг 2: `empiric` not_ready/ready? → **ready**; `invariant` **not_ready** → после fix `9cf892f` re-audit **ready**.
- MAJOR: M1 ambient config isolation, M2 run-id collisions, M3 kit timeout validity — все **confirmed** (empiric), закрыты `9cf892f`, re-audit подтвердил closure.
- Новых MAJOR нет. Резидуальные MINOR/NIT — приняты как латентные/ограничения (см. `risks-pr10-w9b.md`).

## Re-audit (круг 3)

| Роль | Вердикт | Evidence |
|---|---|---|
| empiric | **ready** | M1/M2/M3 закрыты: env keys удалены, `debug agents` только built-in; 39/39 run-id unique, dry same-second разные пути; synthetic timedOut/exit → invalid; 1010/32, kit-verify 6/6, analyzer 39/H1 pass, benchmark numbers unchanged |
| invariant | **ready** | I1/I2/I3/I5/I6/I8/I9/I11 held; I4/I7/I10 violated только латентными MINOR; M1–M3 closure подтверждён; 1010/32, kit-verify 6/6; lib/package не менялись |

## Резидуальные (accepted)

- **Baseline agent-error validity** (MINOR): error-event + валидный текст остаётся valid у baseline, kit — invalid; в 39 данных baseline errors=0. Латентно.
- **run.ts totals cost=0 при недоступной session_v2** (MINOR): cell/union null, но top-level spend/budget может быть 0; в 39 nullCost=0. Латентно.
- **Analyzer partial cost в H2** (MINOR): при смеси null+known sample H2 может считаться по частичной mean; в 39 nullCost=0. Латентно.
- **H0 identity fields** (MINOR): model/commit/prompt/limits не пишутся per-condition; counts/rows/planned проверяются. Документировано.
- **Tests gaps** (MINOR): baseline error, partial cost, EEXIST, H0 identity — follow-up.
- **Short mixed tags** (NIT): `a.b` vs `a-b` → одинаковый safe-tag; EEXIST abort, данные не смешиваются. Fail-closed.
- **EVAL_PLUGIN_PATH / OPENCODE_DB** (NIT): ambient не пиннится; в 39 pluginRef HEAD/costs known. Латентно.
- **Raw gitignored** (coverage gap): manifest 39/39 sha256; fresh clone не воспроизводит анализ. Принято владельцем?
- **Mixed harness** 11/39 pre-split: ни одна задача не смешана; документировано.
- **FP sum vs union**, **per-invocation limits**: документировано, H3 консервативен.

## N1/N2

- N1 (docs line 26): исправлено — «prereg-пороги не менялись; H1 sensitivity в Ограничениях».
- N2 (short tags): принято как fail-closed; EEXIST.

## Next

1. Docs commit (N1 + risks/summary), push PR #10.
2. Ворота: `redteam` (мандат фальсификации) → `meta` (SHIP-условие).
3. Owner: принять coverage gaps; merge PR (semantic-release 0.13.0).
