# P0 cost telemetry — audit summary

- Revision: `65046a71ba6d06c84b2e4bc051b3ca3692fa457a` (tree `76f396e860b6fc46f2702c276f96339ace7ef308`)
- Scope: P0 only — V1/V2 usage telemetry, cold-miss detector, `sessions`/`session_stats` contract, docs/tests
- Base: `43278e1` (`v0.7.0-2-g43278e1`)
- Commits: `af5baaa`, `4154394`, `1e0f893`, `f88eb38`, `7f02312`, `65046a7`
- Reports: `reports/factcheck-p0.md`, `reports/empiric-p0.md`, `reports/invariant-p0.md`, `reports/fix-runner-p0.md`, `risks-p0-cost.md`

## Verdicts

| Role | Verdict | Notes |
|---|---|---|
| factcheck | ready | claims reproduced; P1/P2 absent; no push |
| empiric | ready | MAJOR M1 (V2 events) closed; D1/D2/D4 closed; D6 NIT accepted |
| invariant | ready | M1–M11 closed/accepted; N1–N7 closed, N8 NIT accepted; closing_list empty |

## MAJOR verification

| Finding | Verdict | Verifier role | Evidence |
|---|---|---|---|
| M1: live V2 host emits `session.step.ended` / `session.usage.updated`, not `message.updated` | confirmed | invariant | V2 event branches and terminal fallback; invariant I7/I9 held; live SSE shape confirmed by empiric; re-audit `65046a7` ready |

Refuted list: empty.

## Evidence

- `bun run test`: 564 pass, 1 skip, 0 fail
- `bun run typecheck`: rc 0
- `bun run lint`: rc 0 (2 pre-existing warnings, 4 infos)
- `bun run check:locales`: 16/16
- `bun tools/kit-verify.ts`: 4/4
- Live OpenCode V2 stream checked by empiric: `session.step.ended` / `session.usage.updated`; no `message.updated`
- Mutation witnesses: dedup max, cold decrement, one-shot note, stale pending, missing cache, cache.write, timeout, clamp, partial fallback, dirty refresh — all fail under mutation and pass after restore

## Closed findings

- M1: live V2 usage events connected (`session.step.ended/failed`, `session.usage.updated`, terminal `session.get`).
- M2: fallback added and bounded.
- M4: missing cache is not a cold miss; huge values saturate; residual fixed.
- M5: `sessions.totals` partial/missing/unavailable.
- M6: witness tests added.
- M7: bounded terminal fallback plus event sources.
- M8: cache.write in fresh/prompt.
- M9: plan file map aligned.
- M10: accepted risk (unbounded map).
- M11: component-wise max documented.
- N1: hung `session.get` bounded by timeout + abort; late resolve/reject consumed.
- N2: source=session freshness.
- N3: huge cold clamp.
- N4: `errors` contract aligned.
- N5: stale/empty/non-advancing refresh keeps dirty; partial snapshot does not block get.
- N6: historical cold misses retained; no new cold for source=session.
- N7: contract gap accepted (partial token component shape).
- N8: NIT accepted (cache-only advance / perpetual dirty retry).

## Accepted risks

- Stale lower `session.usage.updated` before the first terminal can lower the stored snapshot — accepted as event-ordering risk; normal V2 stream is ordered/monotonic.
- One cumulative snapshot per `assistantMessageID`; multi-step same id not observed live.
- Auxiliary title/compaction/generate usage is outside the step aggregate.
- `source: "none"` + stored `session.usage.updated` is valid; applied at a terminal or completed by `session.get`.
- `source: "session"` has no new cold detection; historical cold counts are retained.
- `partial` is historical/conservative.
- Host `session.get` promise is not cancellable; only the wait is bounded.
- Unbounded per-message dedup map; tombstone lift by `session.created` is by design.
- Live HEAD plugin was not loaded into the running 0.7.0 server; V2 behavior checked by synthetic payloads and live SSE shape.
- Bare `bun test` still discovers deliberately failing `eval/cases/parse-duration` fixtures; canonical `bun run test` is green.

## Gate

No open MAJOR/MINOR. `closing_list` empty (invariant), NIT/contract gaps accepted. P0 ready for publication.
