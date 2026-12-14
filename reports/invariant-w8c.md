# W8c audit — session-budget split

- Base: `db5e8f6899082d4923e0ff743ab9623d052b37f2` (0.14.1).
- Head: `c4b26afe439600e804c909f31fdc9c65bd8359f6` (split) + `b8bba45fbc59156ae59982db677b3a5d8914535a` (NIT fix).
- Auditor: `invariant` (read-only), two passes: full diff, then delta re-audit in the same session.
- Verdict: **ready, 0 MAJOR, 0 findings**; N1 fixed; contract gap closed.

## Result

| module | LOC |
|---|---:|
| `lib/session-budget.ts` (facade) | 673 |
| `lib/session-budget-contract.ts` | 204 |
| `lib/session-budget-store.ts` | 718 |
| `lib/session-budget-hooks.ts` | 722 |
| `lib/session-budget-compaction.ts` | 458 |
| `lib/handoff-transfer.ts` (unchanged) | 382 |

- Init order, hook bodies (`context`/`before`/`after`/`compaction`), store core, event consumer, cleanup and fail-open/timeout points are symbolically identical to base after variable substitution.
- Public API: 30 value + 27 type exports, missing/extra none; `.d.ts` AST: SAME 31, DIFF 1 (`createSessionBudget`, expected facade composition).
- Import graph: 0 cycles, one-way `options/state/text/persist → store → contract → hooks/compaction → facade`.
- Independent checks: `bun test ./test/` 1021/33, 1019 pass, 2 skip, 0 fail; `kit-verify` 6/6; live compaction smoke OK (at `c4b26af`, model `deepseek/deepseek-flash`); `tsc --noEmit` rc=0.

## NIT / contract gap

- **N1 fixed:** `HardStopView.mode` -> named `HardStopMode`; `SessionSlice.scope` -> named `SessionGuardScope`; local `SessionBudgetScope` removed.
- **Contract gap closed:** split modules documented **internal**; `lib/session-budget.ts` is the only public entry (barrel); deep-import is outside the contract (`docs/{en,ru}/reference.md`).

## Not verified

- Live smoke was not re-run after the type-only NIT delta (no executable changes).
- External `.d.ts` consumers were not built; only the repository `tsc`.
- Live A/B base-vs-head; equivalence was checked symbolically/AST, not by a second live run.

## Artifacts

- Split commit `c4b26af`; NIT commit `b8bba45`; branch `feat/w8c-2026-12-14`.
- Diff context (local, untracked): `reports/context-w8c.md`.
- Handoff/plan updated on the branch; PR to follow.
