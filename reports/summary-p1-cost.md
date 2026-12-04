# P1a/P1b audit summary

- Code revision: `b2c2225eb6cb72935564166aadde72c7f5661996` (tree `f323a2887f2db9a06089f65897d8ca14b638a0d9`)
- Base: `1bbaf55` (v0.8.0); commits `03817b5`, `6faeea0`, `b2c2225`
- Scope: P1a hard budget + P1b costPolicy; P1c not included
- Reports: `reports/factcheck-p1.md`, `reports/empiric-p1.md`, `reports/invariant-p1.md`, `reports/fix-runner-p1.md`, `reports/redteam-p1.md`, `risks-p1-cost.md`

## Verdicts

| Role | Verdict | Notes |
|---|---|---|
| factcheck | ok | P1a/P1b actual; docs/plan stale fixed; P1c absent |
| empiric | ready | 591 pass; boundaries/gating/costPolicy verified; N1 NIT accepted |
| invariant | ready | F1–F6 closed; runtime held; N1 NIT (plan explore) |
| redteam | ready | R1–R6 NIT accepted; closing_list empty |

## MAJOR verification

No MAJOR finding in P1; refuted list empty.

## Evidence

- `bun run test`: 591 pass, 1 skip, 0 fail
- `bun run typecheck`: rc 0
- `bun run lint`: rc 0 (2 pre-existing warnings, 4 infos)
- `bun run check:locales`: 16/16
- `bun tools/kit-verify.ts`: 4/4
- Hard budget: exact 200000/199999; `enabled=false`; frozen retry below threshold; sticky; custom 120k
- costPolicy: default 6 warnings, disabled 0, empty 9, override wins, `MAX`/`Max`/`max`, model preserved
- P1c absent; P0 not regressed

## Closed findings

- F1 gating `sessionGuard.enabled=false`.
- F2 pending note survives failed push and retry below threshold.
- F3 exact `>=` boundary.
- F4 costPolicy warning-only, case-insensitive max, no override, kit-only.
- F5 EN/RU `session_stats` JSON key parity.
- F6 plan/docs default on/200k and file map.
- M1/M2/M3 docs/test-grid gaps.

## Accepted NIT / risks

- R1: sparse `maxVariantAgents` can throw in parser (JSON cannot express sparse).
- R2: default `maxVariantAgents` returned by reference; consumer mutation can pollute default.
- R3: docs "next request" vs current `input.system` wording.
- R4: plan lists `explore` in kit matrix; reference treats it as host.
- R5: parity test compares keys only, not values.
- R6: hard note is advisory; no tool block (P1c future).
- No `hardCostUsd`/pre-tool block; no A/B/live-host validation.
- P1c audit v2 not implemented.

## Gate

Redteam ready, closing_list empty; NIT R1–R6 accepted in `risks-p1-cost.md`. Pending meta.
