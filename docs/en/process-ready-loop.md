# Process: the run loop to full ready

Rule: the audit is complete only when **all roles** have issued `verdict=ready` and all findings are processed. No "stops after N rounds": the loop runs to full ready; when it does not converge — escalation, not repeats on the same state.

Numbering: "[N]" — the steps of this document; "Phase N" — the phases of `call-mechanics.md`.

## Tree

```
[0] fact-checker (the freshness of premises/issues/PRs) ─ stale/already_done → STOP
      ▼
[1] empiric ∥ invariant (X0) ─ conflicts → arbiter; MAJOR → verification (cross-verification, fail-closed)
      ▼
 all ready and MAJOR=0?
   ├─ yes → [4] redteam → [5] meta → check the SHIP condition; for a commit/PR — without the gates
   └─ no → [2] fixes (close the MAJORs; MINOR/NIT — close or accept with a record in risks-<id>.md)
              ▼
            [2a] consolidation (several fixers: branches by commit SHA → checks on the consolidated state)
              ▼
            [3] X1 → repeat [1] on X1 (both auditors, the same brief) → … until ready …
[a verdict exists, the state changed] → re-audit or an explicit downgrade of the verdict
```

At the release gates the loop is the same, plus after the first full ready — the red team; its findings (MAJORs — with verification by the opposite role) go through the same loop until ready.

## The "full ready" criterion
1. All roles (the empiric, the invariant; at the gates — the red team too) — `verdict=ready`; no open MAJORs.
2. MINOR/NIT are closed or **explicitly accepted** with a reason (a record in `risks-<id>.md`; in the summary/PR — "accepted as debt").
3. All discrepancies are resolved by the arbiter; the unprovable → the owner's decision: the root frames the question, records the risk and escalates.
4. The repeat run is **on the state after the fixes**, not on the old diff; no re-votings on the same snapshot. With several fixers, X1 is reached by consolidating their branches by commit SHA and checks on the consolidated state; an empty delta is `not_consolidated`; `closed` — only after consolidation.
5. At the release gates — **SHIP ⟺ `meta.gate`=pass ∧ `closing_list` is empty/closed ∧ `coverage_gaps` accepted by the owner (a record in `risks-<id>.md`); otherwise ship is forbidden.** MAJOR findings go into fixes only after independent verification; the verifier's default is "not confirmed" (fail-closed).
6. The verdict and verification — with the state revision (hash/commit); a fix after the verdict → re-audit or an explicit downgrade.

## When the loop "does not converge" — escalation
- Round 3+ and still not_ready → the arbiter examines **the remaining items one by one**: confirmed / refuted (false) / undecidable.
  - "refuted" — the finding is dismissed, recorded as a false positive (noise for calibration);
  - "undecidable" — the owner's decision (the root frames the question, records the risk, escalates);
  - "confirmed" — a mandatory fix, the loop continues.
- A sign of a pointless continuation — the same false/undecidable findings repeat without new facts: this is an audit defect, record it and close it.

## Loop data (per round)
- Input: the diff/state Xn + the fact-checker's report + the accepted risks.
- Output: two SGRs (the empiric, the invariant) + the arbiter's resolution (if any); the root's summary: `ready` / `not_ready(the list of open ones)`, what was closed/accepted.
- At the gates: the summary `reports/summary-<id>.md` — the meta input; the gate verdicts — the red team (`closing_list`/`coverage_gaps`) and meta (`meta.gate`/`closing_list`/`coverage_gaps`).

## Notes
- "Ready" is not "zero findings" but "all findings processed": closed or knowingly accepted.
