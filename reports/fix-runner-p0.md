# Fix-runner P0 report

- Scope: P0 cost telemetry only; P1/P2 untouched
- Final commit: `65046a71ba6d06c84b2e4bc051b3ca3692fa457a` (`fix: keep dirty usage until advancing refresh`)
- Previous commits: `af5baaa`, `1e0f893`, `f88eb38`, `7f02312`
- No push

## Closed work

| Round | Commit | Closure | Proof |
|---|---|---|---|
| P0 usage/cold | `af5baaa` | V1 usage, cold-miss note, journal, sessions/stat fields | 534 pass at that revision; mutation dedup/one-shot |
| V2/hardening | `1e0f893` | V2 step/usage events, terminal fallback, missing cache, cache.write, totals partial, saturation | 550 pass; V2 payload probes; mutation out-of-order/one-shot |
| Bounded fallback | `f88eb38` | `session.get` timeout/abort, immediate session freshness, huge clamp | 553 pass; hang/late-reject/freshness/huge witnesses |
| Partial/dirty | `7f02312` | partial cost/tokens fallback, dirty late-step refresh, N4 errors contract | 557 pass; partial/dirty mutations |
| Advancing refresh | `65046a7` | stale/empty/non-advancing refresh keeps dirty; partial stored snapshot falls through to get; cold retention contract | 564 pass; N5/N6/D5 mutations |

## Final verification

- `bun run test`: 564 pass, 1 skip, 0 fail
- `bun run typecheck`: rc 0
- `bun run lint`: rc 0 (2 pre-existing warnings, 4 infos)
- `bun run check:locales`: 16/16
- `bun tools/kit-verify.ts`: 4/4

## Out of scope

- `eval/cases/parse-duration` fixture failures (17) under bare `bun test`; canonical suite is `bun run test`.
- P1/P2 code untouched.
