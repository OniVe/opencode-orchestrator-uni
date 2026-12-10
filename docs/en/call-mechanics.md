# Complete call mechanics (root → subagents)

## 1. Agent inventory

| Agent | Role | Input → output |
|---|---|---|
| `factcheck` | freshness/fidelity | brief → SGR + the "FACT-CHECK" block (≤15 lines) |
| `empiric` | real runs, measurements, differentials | brief + fact-check → SGR |
| `invariant` | invariants/contracts/lifecycle | brief + fact-check → SGR |
| `arbiter` | resolving disputed items | contradictions + evidence → SGR: confirmed/refuted/undecidable + prism |
| `meta` | meta-audit of reports | reports + the summary `summary-<id>.md` → SGR: gate / closing_list / coverage_gaps |
| `redteam` | acceptance run (the gates) | brief + submission + summary → SGR |
| `fix-runner` | fixes per the "to close" list (the only writing subagent) | list + criteria → SGR |
| `orchestrator` | the root (`mode: primary`), the audit is a built-in mode | goal → a finished result |

All agents except `orchestrator` are `mode: subagent`, with `shell` allowed and universal. The auditors are read-only (`edit deny`); `fix-runner` is the only writer (`edit allow`). `general` is a built-in OpenCode agent outside the kit: outside the audit mode the root may delegate large tasks to it; in the audit mode the only writer is `fix-runner`. K6: a second vendor for `arbiter`/`redteam` is recommended; until chosen — deepseek (a per-call `model` or a frontmatter edit as a separate task); until connected — a risk in `risks-<id>.md`.

## 2. Call forms

`subagent({agent, prompt, background?, sessionID?, model?})`

- **foreground** — short dependent steps (fact-check, arbiter, meta); **background** — long ones (the pair, the red team); two calls in one block = a parallel launch.
- **sessionID** — only for resume (re-audit, verification); a call without a saved sessionID = a step defect (a new session).
- **model** — only by the owner's decision (heterogeneity is a deliberate choice, not a default).

## 3. Phases

Numbering: "Phase N" — the phases of this document; "[N]" — the steps of `process-ready-loop.md`.

### Phase 0. Preparation (root, no calls)
Creates state X0 (a blind sandbox; with the delta — for a repeat audit), writes `case-<id>.md`, opens `risks-<id>.md`. The brief template — in `root-runbook.md` (on-demand); the short form:
```
# Audit <id>: <name>
State: <path, commit/range; the comparison baseline>
Context: <the goal of the change, what the author claims>
Materials: <diff/paths; what is ABSENT: e.g., git history unavailable>
Data and budget: <corpora/test stands (paths); whether a build is allowed (an isolated target); a time limit; what is forbidden>
Constraints: read-only; experiments in a temporary directory; do not publish
Report contract: SGR (a summary + ```json per the role's schema)
```

### Phase 1. Fact-check (foreground)
```
subagent({agent:"factcheck", prompt:"Brief <case>. Check the theses and premises against live reality (git, upstream issues/PRs, the code): what is stale/done, where promises have diverged. Return the SGR + the "FACT-CHECK" block (≤15 lines)."})
```
`stale`/`already_done` → STOP, revise the task.

### Phase 2. The pair (background, one block)
```
subagent({agent:"empiric", background:true, prompt:"Brief <case>. FACT-CHECK:\n<block>. Carry out your role; return the SGR."})
subagent({agent:"invariant", background:true, prompt:"… same …"})
```
Save both sessionIDs and wait for notifications (do not poll).

### Phase 3. Summary (root)
- Parses the JSON: verdicts, open MAJORs, the completeness of self_check/lines; a conflict = a contradiction on one place/class or a mismatch of verdicts.
- An invalid report (empty/broken/outside the enum) — a step defect: resume and demand that the SGR be reissued; a repeated failure → escalation.
- The summary artifact `reports/summary-<id>.md` (§4): for every MAJOR — `{id, verifier_role, verdict, evidence}`; an explicit refuted list; accepted risks; the state revision.
- Branching: all ready and MAJOR=0 → the gates: Phase 8 → Phase 6; a commit/PR — Phase 7; otherwise — Phase 3.5 → Phases 4/5.

### Phase 3.5. Verification of MAJOR findings (cross-verification)
Every MAJOR finding — an independent check by the opposite role's session (not the author; the standard pair is `empiric` ↔ `invariant`), by resuming:
```
subagent({agent:"<sibling>", sessionID:<session>, prompt:"A counterpart's finding <id>: <text>. The author's evidence: <command→output>. Revision: <hash/commit>. Confirm or refute it by reproducing it yourself; the default is not confirmed. Return verdict + evidence."})
```
The response schema:
```
{"id": "<id>", "verifier_role": "<role>", "verdict": "confirmed|refuted|partial|unavailable", "evidence": "<command → result>"}
```
Rules: `verifier_role` ≠ the author; `partial`/`unavailable` = "not confirmed" (fail-closed, does not go into fixes; a dispute → Phase 4); a failure/timeout → `unavailable` + noise; `refuted` — into the refuted list; the revision is recorded with the verdict (the verification is valid only for it); statuses — in `summary-<id>.md`. Independent reproduction by both roles in their own runs counts as verification (both sides in the summary).

### Phase 4. Arbiter (only on conflicts)
```
subagent({agent:"arbiter", prompt:"Disputed items: 1) <item> — evidence A: <command→output>; evidence B: <…>. For each: confirmed/refuted/undecidable + the method of checking + the prism (reproducibility|contract|falsification|not_applicable; for several — an array). Check nothing beyond this."})
```
confirmed → a fix; refuted → dismiss + noise; undecidable → the owner's decision (the root frames the question, records the risk in `risks-<id>.md`, escalates).

### Phase 5. Fixes and repeat
- Fixes — only after the summary's verdict is recorded (and verification/arbitration has been done); do not fix before the verdict.
- Only `fix-runner` makes the fixes; the root does not edit code/docs/tests — its writes are limited to artifacts (`reports/`, `case-*`, `risks-*`, `docs/planning/*.md`, `handoff-*`, `decisions-*`, `state.md`). The runtime — the `permission.hook("evaluate")` hook (`lib/write-guard.ts`), path-root semantics: the session directory by `sessionID` per event (a failure → the setup directory + a warning, fail-open); outside the directory — deny (the guard is the workspace boundary); inside, the first root segment: `reports/` (the whole subtree) and `docs/planning/**/*.md` — allow, the rest of `docs/**` and the source roots (`src`, `lib`, `test`, `tests`, `agents`, `tools`, `schemas`, `eval`, `.github`) — deny; artifacts `case-*`, `risks-*`, `handoff-*`, `decisions-*`, `state.md` — only in the root, `reports/`, `docs/planning/` or `audit-*`. The flat `permissions` are a narrow fallback (root rules + `audit-*/…`), the plugin writes a warning on divergence. Accepted risks: shell writes are not intercepted; realpath containment denies a junction/symlink whose real target leaves the artifact root (TOCTOU between the probe and the write is accepted); host-error paths fail open, so a broken guard never breaks the session. A tool denial is a role rule: delegate.
- Parallel `fix-runner` — only in separate workspaces and without overlapping file sets (overlap — by files: paths + the class's search rule, not by ids). A workspace is a git worktree outside the project tree with its own branch: `git worktree add -b fix/<round>-<n> <path> <base>`; `worktree_create` — only with an immediate `git switch -c`. Placing: `session_move({sessionID, directory})`, otherwise `cd <absolute path>` + absolute paths; neither — a parallel launch is forbidden.
- Consolidation — strictly by the full hex SHA from the report: `^[0-9a-f]{40}$` before any git command (do not use branch names; the SHA — as a separate quoted argument); `git cat-file -t` = commit, `merge-base --is-ancestor <base> <sha>`, `git diff --quiet` false, `<sha> != <base>`; an empty delta ⇒ `not_consolidated`, not `closed`; no `commit`/`workspace` in the report ⇒ `not_closed`; checks — on the consolidated commit SHA; do not remove the worktree before the confirmed transfer. `no_report` (the fixer crashed/timed out): record the worktree/branch/base and `no_report`, do not merge; priority — a resume in the same worktree.
- Calling the fixer:
```
subagent({agent:"fix-runner", prompt:"To close:\n1) <id | location | mechanism | class/area (paths + a search rule for similar places) | repro (before) | acceptance criterion (after) | severity>\nBoundaries: file set: <paths>; workspace: <absolute path of a worktree outside the project tree>; branch: fix/<round>-<n>; base: <sha>; budget/limit: <time, number of fixes>; commit: <yes/no, fix-<round>>. Return fix-runner/v1."})
```
- Before the re-audit — the delta (`git diff <round-base>..HEAD --stat` + a key run) and a registry update. The round's stand (`tools/kit-verify` of the kit directory, if shipped; in other projects — only if the stand is in the call boundaries): baseline → fixes → a repeat run, both outputs in the `stand` field; the npm package has no `tools/` → `stand: unavailable` + your own checks.
- **re-audit = resuming the same sessions**:
```
subagent({agent:"empiric", sessionID:<emp>, background:true, prompt:"Fixes: <range + the actual file list>; closed: <…>. Check the closure of your findings and regressions on the new state; return the SGR."})
subagent({agent:"invariant", sessionID:<inv>, background:true, prompt:"… same …"})
```
→ Phase 3. From round 3 on, unresolved — the arbiter one by one; recurring false ones — close as noise.

### Phase 6. Meta-audit (mandatory at the release gates)
```
subagent({agent:"meta", prompt:"Reports: <paths>; summary: <summary-<id>.md>. Check the MAJOR verification statuses (verdict + verifier_role), the evidence of every finding, the completeness of self-checks, the absence of "green tests = checked". Return pass/fail per report and the list of non-conformities."})
```
`meta` → fail: ship is forbidden; targeted non-conformities → fixes/rebuild of the reports → a repeat meta pass; a repeated fail → escalation. The verdict carries `gate` (pass|fail; `verdict` is a synonym), `closing_list` (red-team findings to close) and `coverage_gaps` (what could not be checked). `gate`=pass requires "`closing_list` empty/closed"; acceptance of `coverage_gaps` — only by the owner, with a record in `risks-<id>.md`.

### Phase 7. Light exit (commit/PR)
Condition: all roles ready, MAJOR=0, risks accepted, no fixes after the verdict (otherwise — a repeat run or an explicit downgrade of the verdict). The PR carries the line "audit loop: N rounds; verdicts ready; accepted risks: …".

### Phase 8. Gates (release)
- Freeze candidate Xn.
```
subagent({agent:"redteam", background:true, prompt:"Brief <case>. The author's submission: <…>. The summary of previous rounds: <…>. Falsification mandate: reproduce every claim with your own instruments; data: <corpora/test stands>; generate crafted inputs. Return the SGR."})
```
- not_ready → a repeat of Phases 3.5–5 (MAJORs — with verification; the red team resumed), then Phase 6. The gate verdict carries `closing_list` and `coverage_gaps`.
- The red team's MAJOR findings go through the same verification (Phase 3.5); a dispute → the arbiter (Phase 4).
- **Ship condition (single):** SHIP ⟺ `meta.gate`=pass ∧ `closing_list` is empty/closed ∧ `coverage_gaps` accepted by the owner (a record in `risks-<id>.md`); otherwise ship is forbidden.

## 4. Data transfer

| From → To | What |
|---|---|
| root → everyone | the brief `case-<id>.md` (one for all) |
| factcheck → the pair | "FACT-CHECK" ≤15 lines |
| the pair → root | full SGRs (JSON blocks) |
| root → the arbiter | only disputed items + evidence from both sides |
| root → the verifier | a MAJOR (id, text, the author's evidence, the revision) |
| root → fix-runner | the "to close" list (id, location, class/area, repro (before), acceptance criterion (after), severity) + boundaries and budget |
| root → re-audit | the fixes delta + the changed-files list + what was closed |
| root → redteam | the submission + the summary of all rounds |
| redteam → root | SGR |
| root → meta | reports (paths) + the summary `summary-<id>.md` |
| meta → root | SGR (meta/v1) |

### The summary artifact `summary-<id>.md`
The materialized summary of a round — the meta input and the anchor of the verdict to the state: for every MAJOR — `{id, verifier_role, verdict, evidence}`; the refuted list explicitly (even if empty); accepted risks (a reference to `risks-<id>.md`); the state revision. Writers: Phase 3 — creates/updates; 3.5 — appends verification; 5 — closed/accepted. The SGR reports of all roles, including `fix-runner`, and the summary are kept in `reports/` (next to `case-<id>.md`, `risks-<id>.md`) — the machine-readable input of the following phases.

### The `tools.orch_uni.*` tools
- canonical calls and examples → `tools.orch_uni.list_tools`;
- revision → `tools.orch_uni.snapshot` (aggregate = the directory hash), recorded with the verdict;
- a role's report → `tools.orch_uni.validate_report` (text; files — `write`, not a heredoc: the Windows limit is 32,767; `valid=false` → resume and reissue the SGR; do not skip `warnings`);
- sessionID/model/cost → `tools.orch_uni.sessions`;
- unavailable — manually.

## 5. Failures and recovery
- A subagent crashed/was interrupted → resume "continue from where you stopped"; `Agent not found` — check the agent files. Sources: definitions — the kit's `agents/`, copies — the harness directories, the snapshot — `tools/config-guard`.
- A repeated fixer launch after an incident — a resume in the same worktree or an explicit removal/rename of the branch; `locked` — `git worktree unlock` or `git worktree remove -f -f`.
- The model/provider is unavailable → wait/switch by the owner's decision, keep the sessions.
- Code Mode (`subagent` unavailable) → the audit does not start; the outcome "done; the regular audit is deferred" (§8).
- `arbiter` unavailable/budget exhausted → the root examines the dispute one by one on facts/quotes, records the risk, escalates.
- The MAJOR verifier failed/timeout → "not confirmed" (`unavailable`), does not go into fixes, the fact — into the noise.
- A server restart → resume by sessionID. No polling.

## 6. Budgets (a guideline)
| Step | Time |
|---|---|
| fact-check | 1–2 min |
| the pair (in parallel) | 5–10 min each |
| the arbiter | 1–3 min per item |
| MAJOR verification | 1–3 min per finding |
| meta | 1–3 min per report |
| fix-runner | per the call budget |
| a loop round (summary+fixes+repeat) | 10–20 min |
| the red team (the gates) | hours |

- The auditor budget is **150 tool calls** (soft, `options.auditBudget`): at the limit — an SGR with `not_verified`, not more collection. The revision and the claim matrix — to the children from one `tools.orch_uni.snapshot`.

## 7. Process invariants
- The root does not audit and does not substitute for the verdicts; one writer per workspace — `fix-runner` or `general` (outside the audit mode); the root writes only artifacts; several `fix-runner` instances — only in separate worktrees with consolidation by the root.
- Do not run two writers with overlapping file sets — unconditionally, even in different workspaces; non-overlapping lists do not replace the set check (paths + the class's search rule).
- Fixes — only after the recorded verdict (and verification/arbitration).
- MAJOR findings go into fixes only after independent verification (Phase 3.5); the default is "not confirmed" (fail-closed).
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
