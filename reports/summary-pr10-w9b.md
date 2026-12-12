# Свод — аудит PR #10 (W9b)

- Ревизия кода: `0a9d00e06eea67032a1139cb44d218be3f02da73` (clean-фиксы) + docs; base `01f21fd` (main 0.12.1).
- PR #10: OPEN, MERGEABLE; ветка обновлена; не смержен.
- Круг 2: `empiric` ready после harness-фиксов; `invariant` ready после `9cf892f`.
- Harness MAJOR M1/M2/M3 — confirmed, closed `9cf892f`; re-audit подтвердил.
- Clean-set аудит: 5/7 clean, 2 defect (`parse-duration-clean` P1 MAJOR, `event-journal-clean` E1 MINOR) + `safe-join-clean` R1/R1a/R1b (MAJOR); redteam нашёл ещё append R1 (torn tail) в event-journal-clean. Все подтверждены противоположной ролью и закрыты `2584812`/`9808054`/`0a9d00e`/`71929d5`; финальный spec-аудит — clean.
- H3 пересчитан на исправленных clean-данных: kit **0.00** vs baseline **0.00** (allowed 0.50); все 8 clean — 0/0; H3 pass.
- 36 comparison.json (flash 25, v4-pro 11), 45/14 сэмплов; H1 +0.118 CI [0.028;0.215]; H2 **6.24×**; v4-pro H1 fail; spend $5.07; tests 1010/32, kit-verify 6/6.

## Re-audit

| Роль | Вердикт | Evidence |
|---|---|---|
| empiric | **ready** | M1–M3 closed; clean-set 3 fixed cases clean; event append R1 confirmed; H3 0.00/0.00 |
| invariant | **ready** | I1/I2/I3/I5/I6/I8/I9/I11 held; M1–M3 closure; P1/R1b confirmed |

## Accepted residual risks

- Baseline agent-error validity (latent; 39→36 data errors=0).
- run.ts totals cost=0 / analyzer partial cost (latent; nullCost=0).
- H0 identity fields (model/commit/prompt/limits) not checked.
- Tests gaps: baseline error, partial cost, EEXIST, H0 identity.
- Short mixed tags fail-closed (EEXIST).
- Raw gitignored; manifest 36/36 sha256; fresh clone cannot reproduce.
- Mixed harness 9/36 pre-split, 23 on ba6242f, 4 on clean-fix; no task mixed.
- FP clean sum vs union; per-invocation limits.

## Next

1. Docs commit (36-file report, clean fixes, H3), push PR #10.
2. Redteam re-audit on final head: R1 closure, clean-set/H3, no new MAJOR.
3. Meta; owner accepts coverage gaps; merge (0.13.0).
