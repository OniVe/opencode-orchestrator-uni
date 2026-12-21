# Complete call mechanics (root → subagents)

## 1. Agent inventory

`orchestrator` — the root (`mode: primary`), the audit is a built-in mode. Subagents (`mode: subagent`, `shell` allowed): `factcheck` — freshness of theses/promises → SGR + the "FACT-CHECK" block (≤15 lines); `empiric` — runs/measurements → SGR; `invariant` — invariants/lifecycle → SGR; `arbiter` — disputed items only → verdict + prism; `meta` — reports + summary → `gate`/`closing_list`/`coverage_gaps`; `redteam` — gates, falsification → SGR; `fix-runner` — fixes per the "to close" list, the only writer. Auditors are read-only (`edit deny`). `general` is a built-in OpenCode agent outside the kit: outside the audit the root may delegate work to it; in the audit the only writer is `fix-runner`. K6: a second vendor for `arbiter`/`redteam` is recommended; until chosen — deepseek (a per-call `model` or a frontmatter edit as a separate task); the risk — in `risks-<id>.md`.

## 2. Call forms

`subagent({agent, prompt, background?, sessionID?, model?})`

- **foreground** — short dependent steps (fact-check, arbiter, meta); **background** — long ones (the pair, the red team); two calls in one block = a parallel launch.
- **sessionID** — resume ANY existing subagent session: re-audit, verifier, fix-runner continuation round, arbiter follow-up; a new session is only for a new independent role/slice and re-sends the static kit/tool prefix cold (cache cost); a follow-up call without the saved sessionID = a step defect.
- **model** — only by the owner's decision (heterogeneity is a deliberate choice, not a default).

## 3. Phases

Numbering: "Phase N" — the phases of this document; "[N]" — the steps of `process-ready-loop.md`.

### Phase 0. Preparation (root, no calls)
Creates state X0 (a blind sandbox; with the delta — for a repeat audit), writes `case-<id>.md`, opens `risks-<id>.md`. Brief fields: state (path, commit/range, baseline), context, materials and what is absent (for a PR/range — `context-*.md` from `bun tools/diff-context.ts`), data/budget, constraints, the SGR contract; the full template — in `root-runbook.md` (on-demand).

### Phase 1. Fact-check (foreground)
`factcheck` receives the brief and checks the theses/premises against live reality (git, upstream issues/PRs, the code): what is stale/done, where promises have diverged. Returns the SGR + the "FACT-CHECK" block (≤15 lines). `stale`/`already_done` → STOP, revise the task.

### Phase 2. The pair (background, one block)
`empiric` ∥ `invariant` receive the brief + the FACT-CHECK and carry out their roles; both calls — in one block. Save both sessionIDs; wait for notifications (do not poll).

### Phase 3. Summary (root)
- Parses the JSON: verdicts, open MAJORs, the completeness of self_check/lines; a conflict = a contradiction on one place/class or a mismatch of verdicts.
- An invalid report (empty/broken/outside the enum) — a step defect: resume and demand that the SGR be reissued; a repeated failure → escalation.
- The summary `reports/summary-<id>.md` (§4): for every MAJOR — `{id, verifier_role, verdict, evidence}`; an explicit refuted list; accepted risks; the state revision.
- Branching: all ready and MAJOR=0 → the gates: Phase 8 → Phase 6; a commit/PR — Phase 7; otherwise — Phase 3.5 → Phases 4/5.

### Phase 3.5. Verification of MAJOR findings (cross-verification)
The verifier is the opposite role's session (resume), not the author: pass the id, the finding text, the author's evidence and the revision; ask to confirm or refute it by reproducing it yourself. The answer:
```
{"id": "<id>", "verifier_role": "<role>", "verdict": "confirmed|refuted|partial|unavailable", "evidence": "<command → result>"}
```
Rules: `verifier_role` ≠ the author; `partial`/`unavailable` = "not confirmed" (fail-closed, does not go into fixes; a dispute → Phase 4); a failure/timeout → `unavailable` + noise; `refuted` — into the refuted list; the revision is recorded with the verdict; statuses — in `summary-<id>.md`. Independent reproduction by both roles in their own runs counts as verification.

### Phase 4. Arbiter (only on conflicts)
`arbiter` receives only the disputed items and evidence from both sides; for each: confirmed/refuted/undecidable + the method of checking + the prism (reproducibility|contract|falsification|not_applicable; for several — an array). confirmed → a fix; refuted → dismiss + noise; undecidable → the owner's decision (the root frames the question, records the risk in `risks-<id>.md`, escalates).

### Phase 5. Fixes and repeat
- Fixes — only after the summary's verdict is recorded (and verification/arbitration has been done). Only `fix-runner` makes the fixes; the root does not edit code/docs/tests — its writes are limited to artifacts (`reports/`, `case-*`, `risks-*`, `docs/planning/*.md`, `handoff-*`, `decisions-*`, `state.md`). The runtime guard — path-root (`lib/write-guard.ts`): outside the directory — deny, `reports/` and `docs/planning/**/*.md` — allow, the rest of `docs/**` and the source roots (`src`, `lib`, `test`, `tests`, `agents`, `tools`, `schemas`, `eval`, `.github`) — deny; artifacts — only in the root, `reports/`, `docs/planning/` or `audit-*`; the hook overrides `edit: allow`; a tool denial → delegate. Details and accepted risks — `reference.md`.
- Parallel `fix-runner` — only in separate worktrees outside the project tree, with a branch `fix/<round>-<n>` and without overlapping file sets (paths + the class's rule, not ids); placing — `session_move`, otherwise `cd` + absolute paths, otherwise a parallel launch is forbidden. Details — `root-runbook.md` (on-demand).
- Consolidation — strictly by the full hex SHA from the report: `^[0-9a-f]{40}$` before git commands; `cat-file -t`=commit, `merge-base --is-ancestor`, a non-empty delta, `<sha> != <base>`; an empty delta ⇒ `not_consolidated`, not `closed`; checks — on the consolidated state; do not remove the worktree before the transfer. `no_report` — record the worktree/branch/base and resume.
- Calling the fixer:
```
subagent({agent:"fix-runner", prompt:"To close: <id | location | mechanism | class/area | repro (before) | acceptance criterion (after) | severity>. Boundaries: files, workspace, branch fix/<round>-<n>, base SHA, budget, commit. Return fix-runner/v1."})
```
- Before the re-audit — the delta (`git diff <round-base>..HEAD --stat` + a key run) and a registry update. The stand (`tools/kit-verify` of the kit directory; in other projects — only if the stand is in the call boundaries): baseline → fixes → a repeat run, both outputs in the `stand` field; the npm package has no `tools/` → `stand: unavailable` + your own checks.
- **re-audit = resuming the same sessions** with the delta and the closed list; check the closure of findings and regressions on the new state. → Phase 3. From round 3 on, unresolved — the arbiter one by one; recurring false ones — noise.

### Phase 6. Meta-audit (mandatory at the release gates)
`meta` receives the reports (paths) and the summary `summary-<id>.md`; checks the MAJOR verification (`verdict` + `verifier_role`), the evidence of every finding, the completeness of self-checks, the absence of "green tests = checked". Returns `pass`/`fail` per report and the list of non-conformities. `meta` fail: ship is forbidden; targeted non-conformities → fixes/rebuild of the reports → a repeat meta pass; a repeated fail → escalation. The verdict carries `gate` (`verdict` is a synonym), `closing_list` and `coverage_gaps`; `gate`=pass requires "`closing_list` empty/closed"; acceptance of `coverage_gaps` — only by the owner, with a record in `risks-<id>.md`.

### Phase 7. Light exit (commit/PR)
Condition: all roles ready, MAJOR=0, risks accepted, no fixes after the verdict (otherwise — a repeat run or an explicit downgrade of the verdict). The PR carries the line "audit loop: N rounds; verdicts ready; accepted risks: …".

### Phase 8. Gates (release)
- Freeze candidate Xn; `redteam` receives the brief, the author's submission and the summary of previous rounds, reproduces every claim with its own instruments and crafted inputs.
- not_ready → a repeat of Phases 3.5–5 (MAJORs — with verification; the red team resumed), then Phase 6. The gate verdict carries `closing_list` and `coverage_gaps`.
- The red team's MAJOR findings go through the same verification (Phase 3.5); a dispute → the arbiter (Phase 4).
- **Ship condition (single):** SHIP ⟺ `meta.gate`=pass ∧ `closing_list` is empty/closed ∧ `coverage_gaps` accepted by the owner (a record in `risks-<id>.md`); otherwise ship is forbidden.

## 4. Data transfer

The brief `case-<id>.md` — one for all. `factcheck` → the pair: "FACT-CHECK" ≤15 lines. The pair → root: full SGRs (JSON blocks). root → the arbiter: only disputed items + evidence from both sides. root → the verifier: a MAJOR (id, text, the author's evidence, the revision). root → fix-runner: the "to close" list (id, location, class/area, repro (before), acceptance criterion (after), severity) + boundaries and budget. root → re-audit: the delta + the changed files + what was closed. root → redteam: the submission + the summary of all rounds. root → meta: reports (paths) + the summary `summary-<id>.md`. Answers — SGR.

### The summary artifact `summary-<id>.md`
The round's summary — the meta input and the anchor of the verdict to the state: for every MAJOR — `{id, verifier_role, verdict, evidence}`; the refuted list explicitly (even if empty); accepted risks (a reference to `risks-<id>.md`); the state revision. Writers: Phase 3 — creates/updates; 3.5 — appends verification; 5 — closed/accepted. The SGR reports of all roles, including `fix-runner`, and the summary are kept in `reports/` (next to `case-<id>.md`, `risks-<id>.md`).

### The `tools.orch_uni.*` tools
- canonical calls and examples → `tools.orch_uni.list_tools`;
- revision → `tools.orch_uni.snapshot` (aggregate = the directory hash), recorded with the verdict;
- a role's report → `tools.orch_uni.validate_report` (text; files — `write`, not a heredoc: the Windows limit is 32,767; `valid=false` → resume and reissue the SGR; do not skip `warnings`);
- sessionID/model/cost → `tools.orch_uni.sessions`;
- unavailable — manually.

## 5. Failures and recovery
- A subagent crashed/was interrupted → resume "continue from where you stopped"; `Agent not found` — check the agent files (the source is the kit's `agents/`).
- A repeated fixer launch after an incident — a resume in the same worktree or an explicit removal/rename of the branch; `locked` — `git worktree unlock` or `git worktree remove -f -f`.
- The model/provider is unavailable → wait/switch by the owner's decision, keep the sessions.
- Code Mode (`subagent` unavailable) → the audit does not start; the outcome "done; the regular audit is deferred" (§8).
- `arbiter` unavailable/budget exhausted → the root examines the dispute one by one on facts/quotes, records the risk, escalates; a MAJOR verifier failure → `unavailable`, does not go into fixes.
- A server restart → resume by sessionID. No polling.

## 6. Budgets (a guideline)
A guideline: fact-check 1–2 min; the pair 5–10 min each; the arbiter 1–3 min per item; verification 1–3 min per finding; meta 1–3 min per report; a round 10–20 min; the red team — hours. The auditor budget is **150 tool calls** (soft, `options.auditBudget`): at the limit — an SGR with `not_verified`, not more collection. The revision and the claim matrix — to the children from one `tools.orch_uni.snapshot`.

## 7. Process invariants
- The root does not audit and does not substitute for the verdicts; one writer per workspace — `fix-runner` or `general` (outside the audit mode); the root writes only artifacts.
- Two writers — only without overlapping file sets, even in different workspaces; the check is by paths and the class's rule, not by ids.
- Fixes — only after the recorded verdict (and verification/arbitration); MAJORs — only after independent verification, the default "not confirmed" (fail-closed).
- A dispute — `arbiter`; the unprovable → the owner's decision (the root frames the question, records the risk, escalates); a recurring false one — noise.
- The verdict and verification — with the state revision; a fix after the verdict → re-audit or an explicit downgrade.
- "Ready" = all findings closed or explicitly accepted; the loop runs until full ready.

## 8. Restricted environments (Code Mode)
The environment may change: direct tools are replaced by `execute`+directory, `subagent` disappears — the audit is impossible.
- Preflight: check `subagent`; if absent — do not start the loop.
- Outcome: "done; the regular audit is deferred" + the state revision, compensating checks as a list, a run plan in a normal session.
- Forbidden: passing a self-check/`ai` review off as an independent audit, writing "ready".
- Handoff: the audit on the recorded revision in a normal session; or the roles as separate processes `opencode run --agent <role> "<brief>"` (if a shell is available); keep the sessionIDs.
- The environment recovered — run the deferred audit and update the verdict.
