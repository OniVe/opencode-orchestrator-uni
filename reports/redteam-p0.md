# Redteam P0 release gate

- Final revision: `0239e8a5dc5eb5bdd2299113a92c19ead7d000dc` (tree `a8825ea68e91c655f3a56a6437ae41accddb7661`)
- Base: `43278e1` (`v0.7.0-2-g43278e1`)
- Verdict: **ready**
- Closing list: empty
- Final delta audited: `65046a7..0239e8a`

## Verified claims

| Claim | Outcome | Evidence |
|---|---|---|
| R1: nullish child `session.get` → `unavailable:true` + totals partial/missing; null/garbage list entries skipped; nullish parent → `E_NOT_FOUND` on both routes | confirmed | probes T1–T3/T8; new `tools` tests |
| R2: huge timestamps → null in `sessions`/`session_stats`, no `Invalid Date` | confirmed | probes T4/T5/T9; new tests |
| R7: component-wise max cost 0.09 vs get 0.02 and token 5000 vs 2000; Math.max→replace fails | confirmed | R7 witness + temp mutation |
| R3: cost-note-only no journal `reminder` | confirmed | journal counts `{cost-note:1}`; mutation fails |
| R4: terminal `session.get` bounded pause ≤500 ms, no event loss | confirmed | probe6: next event at 501 ms |
| R5: docs `session.list` authoritative on current host; index fallback | confirmed | live `source:session.list`, authoritative:true, count 6 |
| R6: reports/risks committed; worktree clean | confirmed | report package commit `3a47808`; final report-record commit follows; no code changes |
| Core V2/cold/dirty/partial/saturation/no double count | confirmed | 48-step live replay exact: cost `0.044384394`, tokens `68763/11259/31866/2731648` |
| Canonical checks | confirmed | 570 pass / 1 skip; typecheck/lint/locales/kit 4/4 |
| P1/P2 untouched | confirmed | diff has no hardPromptTokens/costPolicy/budgetStop/cost_stats |

## NITs accepted

- N1: exotic non-null garbage child/parent (array/Date) is not marked unavailable/E_NOT_FOUND; no crash, R1 nullish contract met.
- N2: R7 pins cost/input-output max; reasoning/cache max lines are not pinned by a mutation witness; code is correct.
- N3: audit reports were stale at 65046a7/564; this release package is now updated to 0239e8a/570.

## Coverage gaps

- HEAD plugin not loaded into the running 0.7.0 server; live SSE shape and store values cross-checked, hooks not executed live.
- Multi-step same `assistantMessageID` not observed live.
- Live `cache.write >0` and cold classification are synthetic.
- Live V1 `message.updated`, `session.idle`, `session.execution.failed` not observed; synthetic.
- Live stale/empty/non-monotonic `session.usage.updated` not observed; synthetic.
- Real hung/slow `session.get` not measured; never-resolving promise simulated.
- Auxiliary title/compaction/generate usage not separable; accepted risk.
- Live P0 `sessions`/`session_stats` fields not available on 0.7.0 server.
- Live `session.index` fallback not exercised; host exposes list.
- Full eval suite / bare `bun test` fixture failures not run; canonical suite green.

```json
{
  "schema": "redteam/v1",
  "verdict": "ready",
  "closing_list": [],
  "coverage_gaps": [
    "live HEAD plugin e2e not run (server 0.7.0)",
    "multi-step same assistantMessageID not observed live",
    "live cache.write/cold classification synthetic",
    "live V1/idle/failed terminal paths synthetic",
    "live stale/empty usage.updated synthetic",
    "real hung/slow session.get not measured",
    "auxiliary usage not separable",
    "live P0 sessions/session_stats fields unavailable on 0.7.0",
    "live session.index fallback not exercised",
    "full eval suite not run"
  ],
  "claims_attacked": [
    {
      "claim": "V2 usage and no double count",
      "attack": "live 48-step replay + duplicate/late/V1+V2 events",
      "outcome": "claim_confirmed",
      "evidence": "replay cost 0.044384394 and tokens exact; probes S1-S3"
    },
    {
      "claim": "cold miss/cache.write/one-shot/journal",
      "attack": "boundary, missing cache, revocation, journal read",
      "outcome": "claim_confirmed",
      "evidence": "probe1 S7, probe2 N8/N9, J1"
    },
    {
      "claim": "sessions nullish/huge/totals",
      "attack": "nullish child/parent, null list entry, 1e20 timestamps, 1e308",
      "outcome": "claim_confirmed",
      "evidence": "probe3 T1-T6, probe8, probe9; unit tests"
    },
    {
      "claim": "checks green",
      "attack": "rerun canonical commands",
      "outcome": "claim_confirmed",
      "evidence": "570 pass; typecheck/lint/locales/kit 0"
    }
  ],
  "findings": [
    {"id": "N1", "severity": "NIT", "location": "sessions non-null garbage child/parent", "mechanism": "array/Date not unavailable/E_NOT_FOUND", "evidence": "probe10", "fix": "accepted; no crash, nullish contract met"},
    {"id": "N2", "severity": "NIT", "location": "R7 test", "mechanism": "reasoning/cache max not mutation-pinned", "evidence": "temp mutation nextReasoning replace passes", "fix": "accepted test gap; code correct"},
    {"id": "N3", "severity": "NIT", "location": "reports", "mechanism": "reports were stale at 65046a7/564", "evidence": "grep 564 reports", "fix": "updated in final package to 0239e8a/570"}
  ],
  "not_verified": [
    {"item": "live HEAD plugin e2e", "why": "server 0.7.0"},
    {"item": "multi-step same id", "why": "not observed live"},
    {"item": "invoice/auxiliary usage", "why": "not separable"},
    {"item": "full eval suite", "why": "fixture failures outside canonical suite"}
  ]
}
```
