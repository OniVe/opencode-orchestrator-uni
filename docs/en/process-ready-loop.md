# Process: the run loop to full ready

Rule: the audit is complete only when **all roles** have issued `verdict=ready` and findings are processed; no "stops after N rounds" — the loop runs to ready; when it does not converge — escalation, not repeats on the same state.

"[N]" — steps of this document, "Phase N" — phases of `call-mechanics.md`.

## Tree

```
[0] fact-checker ─ stale/already_done → STOP
      ▼
[1] empiric ∥ invariant (X0) ─ conflicts → arbiter; MAJOR → verification
      ▼
 ready and MAJOR=0?
   ├─ yes → [4] redteam → [5] meta → SHIP (PR/commit — without the gates)
   └─ no → [2] fixes (close MAJORs; MINOR/NIT — criterion 2)
              ▼
            [2a] consolidation (fixers: branches by SHA, checks on the consolidated state)
              ▼
            [3] X1 → repeat [1] (both auditors, the same brief) → … until ready …
[a verdict exists, the state changed] → re-audit/downgrade
```

At the gates the same loop + after the first full ready — the red team; its findings (MAJORs — verification by a counterpart) go through the same loop.

## The "full ready" criterion
1. All roles (the empiric, the invariant; at the gates — the red team): `verdict=ready`, no MAJORs.
2. MINOR/NIT are closed or **explicitly accepted** with a reason (`risks-<id>.md`, summary/PR: "debt").
3. Discrepancies — to the arbiter; the unprovable → the owner (root: question, risk, escalation).
4. The repeat run is **on the state after the fixes** (not the old diff), no re-votings on the same snapshot. Fixers: X1 — consolidating branches by commit SHA, checks on the consolidated state; an empty delta is `not_consolidated`; `closed` — only after consolidation.
5. Gates: **SHIP ⟺ `meta.gate`=pass ∧ `closing_list` is empty/closed ∧ `coverage_gaps` accepted by the owner (`risks-<id>.md`), otherwise ship is forbidden.** MAJOR findings into fixes — only after independent verification; the default — fail-closed "not confirmed".
6. Verdict/verification — with the revision (hash/commit); a fix after the verdict → re-audit or downgrade.
7. The contract (owner task/spec/standard) outranks shipped tests; a contradiction is a finding. Where the existing test suite is runnable — no new failures (otherwise explicit `not_verified` + owner-accepted risk recorded in `risks-<id>.md`); a fix-induced regression → revert/re-plan, not chasing.

## When the loop "does not converge" — escalation
- Round 3+ and not_ready → the arbiter examines **the remaining items one by one**: confirmed/refuted/undecidable.
  - "refuted" — dismissed as a false positive (calibration noise);
  - "undecidable" — the owner (root: question, risk, escalation);
  - "confirmed" — a mandatory fix, the loop continues.
- The same false/undecidable findings repeating without new facts — an audit defect: close it.
- A fix-induced regression/new failure or repeated chase → revert to the last good state/re-plan (the round resets); after 2 fix rounds unresolved → arbiter/owner; budget exhausted → stop with `not_verified` + risk, not endless repetition.

## Loop data (per round)
- Input: Xn (diff/state) + fact-check + accepted risks.
- Output: two SGRs + the arbiter; the root's summary `ready`/`not_ready(open list)`, what was closed/accepted.
- Gates: `reports/summary-<id>.md` — the meta input; verdicts of the red team (`closing_list`/`coverage_gaps`), meta (+`meta.gate`).

## Audit-only
The owner asked only to audit/find defects (no fix/prove-closure): ready = all findings processed/reported (ranked, repro/evidence); `fix-runner`/redteam/meta do not run unless requested/gates apply.

## Notes
- "Ready" is not "zero findings" but "all findings processed": closed or knowingly accepted.
