# Empiric P0 report

- Empirical audit revision: `65046a71ba6d06c84b2e4bc051b3ca3692fa457a`; final HEAD after redteam fixes: `0239e8a5dc5eb5bdd2299113a92c19ead7d000dc`
- Verdict: **ready** (empirical core); final delta `65046a7..0239e8a` verified by redteam (`reports/redteam-p0.md`)
- Author of MAJOR M1 (live V2 event mismatch); independent verifier: invariant (see `invariant-p0.md`)

## Findings

| ID | Severity | Status | Evidence |
|---|---|---|---|
| M1 | MAJOR | closed | live SSE: 4 `session.step.ended`, 4 `session.usage.updated`, 0 `message.updated`; code now handles V2 and terminal `session.get`; re-audit ready |
| M2 | MINOR | closed | bounded `session.get`; probes A–D: timeout 10 ms/abort/late resolve/late reject; `errors=1`, no unhandled |
| M4 | MINOR | closed | missing cache no cold; huge `1e308` saturates `MAX_SAFE_INTEGER`; rates finite |
| M5 | MINOR | closed | negative cost null; totals partial/missing/unavailable; 1e308 totals MAX_SAFE |
| M6 | MINOR | closed | witness mutations: Math.max, cold decrement, one-shot, stale pending, missing cache, cache.write |
| M7 | MINOR | closed | terminal fallback source session; late step ignored; timeout/cleanup |
| M8 | MINOR | closed | `cache.write` in fresh/prompt; exact 130k/20k/150k boundaries |
| M9 | MINOR | closed | plan file map matches actual diff |
| M10 | MINOR | closed | plan risk #9 accepted |
| M11 | MINOR | closed | docs component-wise max; V1+V2 same id no double count |
| D1/D2/D4 | MINOR | closed | partial cost-only/tokens-only fallback; dirty refresh; V1+V2, hung get, partial witnesses |
| D5 | NIT | accepted | `partial` historical/conservative; docs/plan/witness |
| D6 | NIT | accepted | stale lower `session.usage.updated` before terminal requires out-of-order stream; ordered/monotonic V2 assumption documented |

## Evidence commands

- `bun test ./test/`: 570 pass, 1 skip, 0 fail (final HEAD; 564 at empirical audit revision)
- `bun run typecheck`: rc 0
- `bun run lint`: rc 0
- `bun run check:locales`: 16/16
- `bun tools/kit-verify.ts`: 4/4
- Probes: `probe-final.ts`, `probe650.ts`, `probe-bounded.ts` (temp; results in audit transcript)
- Live V2 SSE shape checked against `@opencode/client` types; HEAD plugin not loaded into the 0.7.0 server (coverage gap).

## Accepted coverage gaps

- live HEAD plugin end-to-end not run; V2 verified by SSE shape and synthetic payloads
- multi-step same `assistantMessageID` not observed live
- invoice/auxiliary usage not measured
- full eval suite has unrelated `parse-duration` fixture failures

```json
{
  "schema": "empiric/v1",
  "verdict": "ready",
  "claims_checked": [
    {
      "claim": "Canonical checks green at final HEAD",
      "method": "run",
      "command": "bun run test; bun run typecheck; bun run lint; bun run check:locales; bun tools/kit-verify.ts",
      "rc": 0,
      "result": "570 pass, 1 skip, 0 fail; typecheck 0; lint 0; locales 16/16; kit 4/4",
      "verdict": "confirmed"
    },
    {
      "claim": "V2 usage events feed the aggregate; V1+V2 same id does not double count",
      "method": "run",
      "command": "probe-final.ts / replay.ts",
      "rc": 0,
      "result": "live 48-step replay cost 0.044384394 and tokens 68763/11259/31866/2731648 exact; V1+V2 same id max, not sum",
      "verdict": "confirmed"
    },
    {
      "claim": "cold-miss/cache.write/one-shot/journal contract",
      "method": "run",
      "command": "probe-cold.ts / probe2.ts",
      "rc": 0,
      "result": "130k/20k/150k boundaries; missing cache not cold; cache.write counted; one note, cost-note only",
      "verdict": "confirmed"
    },
    {
      "claim": "sessions nullish/huge timestamp fixes; totals partial/missing",
      "method": "run",
      "command": "probe3.ts / probe8.ts / probe9.ts",
      "rc": 0,
      "result": "nullish child unavailable; nullish parent E_NOT_FOUND; huge timestamps null; totals partial/missing",
      "verdict": "confirmed"
    }
  ],
  "modes_measured": [
    {
      "operation": "cold-miss baseline on local OpenCode DB",
      "regimes": ["130k fresh / 20k cache.read / 150k prompt"],
      "best": "1065/159152 calls = 0.67%; $63.81/$1297.70 = 4.92%",
      "worst": "45.1% cold calls >= $0.05; max $0.6139",
      "budget_claim": "plan baseline 0.67% calls / 4.92% cost",
      "measured": "prior measurement; current delta does not change cold rows with cache.write=0"
    }
  ],
  "self_check": [
    {"item": 1, "title": "reproduce", "status": "applied", "note": "probes and live SSE"},
    {"item": 2, "title": "measure", "status": "applied", "note": "570 tests; replay exact"},
    {"item": 3, "title": "rc discipline", "status": "applied", "note": "rc=0 for checks; mutation rc=1 expected"}
  ],
  "findings": [
    {
      "id": "D6",
      "severity": "NIT",
      "location": "lib/session-budget.ts mergeSnapshot",
      "mechanism": "A stale lower session.usage.updated before terminal can lower the stored snapshot; requires out-of-order/non-monotonic stream",
      "evidence": "probe650.ts: .06 then stale .05 -> .05 after idle",
      "fix": "Accepted as ordered/monotonic V2 event risk; merge max if ordering is not guaranteed"
    }
  ],
  "contract_gaps": [
    {"item": "one snapshot per assistantMessageID", "where": "plan accepted assumptions", "why": "multi-step same id not observed live"},
    {"item": "auxiliary usage outside step aggregate", "where": "plan accepted assumptions", "why": "not separable in live cache"},
    {"item": "source:none + stored usage.updated", "where": "plan accepted assumptions", "why": "valid; applied at terminal"}
  ],
  "not_verified": [
    {"item": "live HEAD plugin e2e", "why": "running server loads 0.7.0; HEAD hooks not executed"},
    {"item": "multi-step same assistantMessageID", "why": "no live occurrence"},
    {"item": "invoice/auxiliary usage", "why": "not separable"},
    {"item": "full eval suite", "why": "17 parse-duration fixture failures outside canonical suite"}
  ]
}
```
