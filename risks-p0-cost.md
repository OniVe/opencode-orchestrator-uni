# P0 accepted risks and coverage gaps

> Historical register, accepted at `0239e8a5dc5eb5bdd2299113a92c19ead7d000dc`; current release 0.10.0 (`324de05`), live HEAD smoke outstanding.

- Revision: `0239e8a5dc5eb5bdd2299113a92c19ead7d000dc`
- Owner instruction: publish current version (2026-12-04)
- Scope: P0 cost telemetry; P1/P2 are not part of this release

## Accepted risks

1. **Stale lower `session.usage.updated` before the first terminal** (empiric D6 / invariant N8 family). Requires an out-of-order/non-monotonic stream; the normal V2 stream is ordered. Accepted as event-ordering risk.
2. **`partial` is historical/conservative.** A complete per-message snapshot does not clear it; only a complete session-level snapshot does. Documented in reference/plan.
3. **`source: "session"` has no new cold-miss detection.** Historical cold misses found on steps are retained; no new note is produced for the session aggregate.
4. **One cumulative snapshot per `assistantMessageID`.** Multi-step same-id behavior was not observed live; max-only dedup assumes a cumulative per-message snapshot.
5. **Auxiliary usage** (title/compaction/generate) is outside the `session.step.*` aggregate.
6. **`source: "none"` + stored `session.usage.updated`** is valid; a first snapshot arriving after the last terminal waits for the next terminal.
7. **Host `session.get` promise is not cancellable.** The wait is bounded to 500 ms and aborts on cleanup; one pending host promise may remain until the host settles it.
8. **Unbounded per-message dedup map.** Accepted for P0; a bound would break exact no-double-count on redelivery.
9. **Tombstone lift by `session.created`** is by design; late events before `session.created` are ignored.
10. **Live HEAD plugin end-to-end not run.** The running server is 0.7.0; V2 shape was verified by live SSE and synthetic payloads, not by loading final `0239e8a` into the server.
11. **Bare `bun test` fixture failures.** `eval/cases/parse-duration` has 17 deliberately failing fixtures; canonical `bun run test` is green.
12. **Redteam N1:** exotic non-null garbage child/parent (`array`/`Date`) is not marked unavailable/E_NOT_FOUND; no crash, R1 nullish contract met.
13. **Redteam N2:** R7 pins cost/input-output max; reasoning/cache max lines are not pinned by a mutation witness; code is correct.
14. **Redteam N3:** audit reports were stale at 65046a7/564; this release package is updated to 0239e8a/570.
15. **Live `cache.write > 0` / cold classification:** the live sample had `cache.write=0`; the cache-write path is synthetic only.
16. **Live V1 `message.updated` / `session.idle` / `session.execution.failed`:** not observed in the captured cache; those terminal paths are synthetic only.
17. **Live empty/stale/non-monotonic `session.usage.updated`:** 183/183 captured pairs were full and monotonic; variants are synthetic.
18. **Real hung/slow `session.get`:** simulated with a never-resolving promise; actual store latency/hang not measured.
19. **Live P0 `sessions`/`session_stats` fields:** unavailable on the running 0.7.0 server because HEAD is not loaded.
20. **Live `session.index` fallback:** the running host exposes `session.list`; the index route is synthetic.

## Coverage gaps

- Live HEAD plugin V2 usage end-to-end.
- Multi-step same `assistantMessageID`.
- Invoice/provider auxiliary usage.
- Full eval suite with `eval/cases` fixtures.

Owner has instructed publication with these accepted risks/gaps recorded. P1/P2 remain not implemented.
