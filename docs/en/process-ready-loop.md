# Process: the run loop to full ready

Rule: the audit is complete only when **all roles** have issued `verdict=ready` and all findings are processed. No "stops after N rounds": the loop runs to full ready; when it does not converge — escalation, not repeats on the same state.

Numbering: "[N]" — the steps of this document; "Phase N" — the phases of `call-mechanics.md`.

## Tree

```
[0] FACT-CHECKER (the freshness of premises/issues/PRs)
     ├─ stale/done → STOP (revise the task)
     ▼
[1] EMPIRIC ∥ INVARIANT (on state X0)
     │   conflicts → ARBITER (disputed items only); MAJOR → independent verification (cross-verification, fail-closed)
     ▼
   VERDICT: all ready and no open MAJORs?
     ├─ YES ─► release gates: [4] RED TEAM → [5] META
     │        (input of [5]: the pair's reports + the red-team report + the summary reports/summary-<id>.md)
     │        → check the SHIP condition (below)
     │        for a commit/PR: SHIP if there were no fixes after the verdict (the red team and meta are not mandatory)
     └─ NO ─► [2] FIXES (close the MAJORs; MINOR/NIT — close or explicitly accept with a record in risks-<id>.md)
                ▼
           [2a] CONSOLIDATION (if several fixers: branches by commit SHA → checks on the consolidated state)
                ▼
           [3] NEW STATE X1 → repeat [1] on X1 (both auditors, the same brief) → … until ready …

   [A VERDICT EXISTS, THE STATE CHANGED] → repeat [1] (re-audit) or an explicit downgrade of the verdict
```

At the release gates the loop is the same, plus after the first full ready — the red team; its findings (MAJORs — with verification by the opposite role) go through the same loop until it issues ready.

## The "full ready" criterion
1. All roles (the empiric, the invariant; at the gates — the red team too) — `verdict=ready`.
2. No open MAJORs. MINOR/NIT are closed or **explicitly accepted** with a reason (a record in `risks-<id>.md`; in the summary/PR — "accepted as debt").
3. All discrepancies are resolved by the arbiter; the unprovable → the owner's decision: the root frames the question, records the risk and escalates.
4. The repeat run is **on the state after the fixes**, not on the old diff; no re-votings on the same snapshot. With several fixers, X1 is reached by consolidating their branches by commit SHA and checks on the consolidated state; `closed` — after consolidation.
5. At the release gates — `meta`=pass (`gate`=pass), `closing_list` empty/closed, `coverage_gaps` accepted by the owner (a record in `risks-<id>.md`). **SHIP ⟺ `meta.gate`=pass ∧ `closing_list` is empty/closed ∧ `coverage_gaps` accepted by the owner (a record in `risks-<id>.md`); otherwise ship is forbidden.**
6. MAJOR findings go into fixes only after independent verification; the verifier's default is "not confirmed" (fail-closed).
7. The verdict and verification — with the state revision (hash/commit); a fix after the verdict → re-audit or an explicit downgrade.

## When the loop "does not converge" — escalation
- Round 3+ and still not_ready → the arbiter examines **the remaining items one by one**: confirmed / refuted (false) / undecidable.
  - "refuted" — the finding is dismissed, recorded as a false positive (noise for calibration);
  - "undecidable" — the owner's decision (the root frames the question, records the risk, escalates);
  - "confirmed" — a mandatory fix, the loop continues.
- A sign of a pointless continuation — the same false/undecidable findings repeat without new facts: this is an audit defect, record it and close it.

## Loop data (per round)
- Input: the diff/state Xn + the fact-checker's report + the accepted risks.
- Output: two SGRs (the empiric, the invariant) + the arbiter's resolution (if any).
- The root's summary: `ready` / `not_ready(the list of open ones)`, what was closed/accepted.
- At the gates: the summary `reports/summary-<id>.md` — the meta input; the gate verdicts — the red team (`closing_list`/`coverage_gaps`) and meta (`meta.gate`/`closing_list`/`coverage_gaps`).

## Notes
- "Ready" is not "zero findings" but "all findings processed": closed or knowingly accepted.
