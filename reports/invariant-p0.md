# Invariant P0 report

- Invariant audit revision: `65046a71ba6d06c84b2e4bc051b3ca3692fa457a`; final HEAD after redteam fixes: `0239e8a5dc5eb5bdd2299113a92c19ead7d000dc`
- Verdict: **ready**; final delta `65046a7..0239e8a` verified by redteam (`reports/redteam-p0.md`)
- Closing list: empty
- Accepted: N8 NIT and contract gaps

## Invariants held

| ID | Statement | Evidence |
|---|---|---|
| I1 | N5 empty/stale/non-advancing refresh keeps dirty; next advancing refresh recovers | tests `N5: stale/empty/non-advancing`; mutation unconditional clear fails |
| I2 | N5 advancing snapshot clears dirty; partial stored snapshot falls through to get | tests `N5: advancing`, `N5: partial stored`; mutation early-return fails |
| I3 | N5/D1 completion is component-wise max, never add | probes P6/P7/P8; D1/N5 tests |
| I4 | N5 bounded get/cleanup unchanged | delta probes A–D; timeout/abort/late reject/late resolve |
| I5 | N6 historical cold retained; no new cold/note for source session | `N6` test; late cold step ignored; docs/plan aligned |
| I6 | D5 partial historical; complete per-message does not clear, session snapshot does | `D5` test; docs/plan; mutation fails |
| I7 | N4 errors contract = hooks + bounded get timeouts/failures | docs :377/:379, code comment, test `errors=1` |
| I8 | N1–N3 not regressed | timeout/clamp/freshness witnesses; mutations fail |
| I9 | M1–M11 closed/accepted; six old mutations fail | full suite; Math.max/cold/one-shot/pending/missing-cache/cache.write |
| I10 | P1/P2 untouched | `git diff --name-status` only P0 files |
| I11 | Docs/plan consistent with dirty/partial/cold-retention behavior | docs/plan checks; accepted assumptions block |
| I12 | N5/N6/D5 mutation witnesses fail under mutations | temp-copy mutations recorded in audit transcript |
| I13 | Only NIT/contract gaps remain | N8 accepted; N7/source-scope gaps accepted |

## Accepted NIT / contract gaps

- **N8 NIT**: a cache-only advance can clear dirty while cost/tokens lag; a zero/duplicate late step can keep dirty and trigger a bounded get on every terminal. Accepted for P0.
- **N7**: partial token-component completeness is a schema-variant contract gap; pinned schema requires all token fields.
- `source: "none"` with a stored `session.usage.updated` is valid; the first snapshot after the last terminal may wait for the next terminal.
- `steps` scope is this plugin instance; `session` scope is the store lifetime; the docs define each source but not the lifetime boundary.
- One cumulative snapshot per `assistantMessageID`; auxiliary title/compaction/generate outside step aggregate.

## Evidence

- `bun test ./test/`: 570 pass, 1 skip, 0 fail (final HEAD; 564 at invariant audit revision)
- `bun run typecheck`: rc 0
- `bun run lint`: rc 0 (2 pre-existing warnings)
- `bun run check:locales`: 16/16
- `bun tools/kit-verify.ts`: 4/4
- Mutation witnesses: N5 advanced/partial, N6 cold retention, D5 complete-message, timeout, clamp; all fail under mutation.

```json
{
  "schema": "invariant/v1",
  "verdict": "ready",
  "invariants": [
    {"id": "N1", "statement": "hung terminal session.get is bounded; stream continues; cleanup aborts", "verdict": "held", "counterexample": null},
    {"id": "N2", "statement": "source=session fresh usage.updated applies immediately", "verdict": "held", "counterexample": null},
    {"id": "N3", "statement": "huge usage saturates MAX_SAFE; rates finite", "verdict": "held", "counterexample": null},
    {"id": "N5", "statement": "stale/empty/non-advancing refresh keeps dirty; advancing clears; partial snapshot falls through to get", "verdict": "held", "counterexample": null},
    {"id": "N6", "statement": "historical cold retained; no new cold for source=session", "verdict": "held", "counterexample": null},
    {"id": "D5", "statement": "partial historical; complete per-message does not clear, session snapshot does", "verdict": "held", "counterexample": null},
    {"id": "R1", "statement": "nullish sessions child/parent handling and partial/missing totals", "verdict": "held", "counterexample": null},
    {"id": "R2", "statement": "huge timestamps return null, no Invalid Date", "verdict": "held", "counterexample": null},
    {"id": "R7", "statement": "component-wise max cost/tokens pinned by witness", "verdict": "held", "counterexample": null}
  ],
  "lines_checked": [
    {"line": "ОТМЕНА/ТАЙМАУТЫ", "status": "checked", "note": "bounded get, cleanup abort, late resolve/reject"},
    {"line": "СОГЛАСОВАННОСТЬ ПРОИЗВОДНЫХ ДАННЫХ", "status": "checked", "note": "dirty/partial/cold retention"},
    {"line": "МОНОТОННОСТЬ МЕТОК", "status": "checked", "note": "component-wise max; dirty only on advance"},
    {"line": "ВРАЖДЕБНЫЙ ВВОД", "status": "checked", "note": "nullish, huge, negative, missing fields"},
    {"line": "ПОЛНОТА КЛАССА", "status": "checked", "note": "all apply/dirty/partial sites"},
    {"line": "КОНТРАКТЫ «НЕИЗВЕСТНО»", "status": "checked", "note": "source/partial/errors documented"},
    {"line": "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА", "status": "checked", "note": "session.deleted/tombstone by design"},
    {"line": "ТОЧНОСТЬ ДЕТЕКТОРОВ", "status": "checked", "note": "cold boundaries and cache.write"},
    {"line": "«ИЗВЕСТНЫЕ ФАКТЫ / УЖЕ УЧТЕНО»", "status": "checked", "note": "M/N/R findings closed or accepted"}
  ],
  "findings": [
    {
      "id": "N8",
      "severity": "NIT",
      "location": "lib/session-budget.ts sessionDirty",
      "scenario": "cache-only advance can clear dirty; zero/duplicate late step keeps dirty and may get every terminal",
      "consequence": "conservative edge; no wrong totals with a consistent store",
      "fix": "Accepted for P0; bounded get per terminal"
    }
  ],
  "contract_gaps": [
    {"item": "partial token component", "where": "reference", "why": "schema requires all token fields; variant shape undefined"},
    {"item": "source:none first usage.updated after terminal", "where": "plan assumption", "why": "waits for next terminal"},
    {"item": "steps vs session scope", "where": "reference", "why": "instance vs store lifetime"}
  ],
  "not_verified": [
    {"item": "live HEAD e2e", "why": "server 0.7.0"},
    {"item": "multi-step same id", "why": "not observed live"},
    {"item": "provider cache.write accounting", "why": "synthetic only"},
    {"item": "long-session memory", "why": "accepted risk"}
  ]
}
```
