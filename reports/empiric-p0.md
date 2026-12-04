# Empiric P0 report

- Revision: `65046a71ba6d06c84b2e4bc051b3ca3692fa457a`
- Verdict: **ready**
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

- `bun test ./test/`: 564 pass, 1 skip, 0 fail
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
