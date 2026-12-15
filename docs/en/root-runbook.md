# Root-runbook: initiating an audit from the primary agent

## Roles

- **Root (the primary agent)** — does not audit: forms the brief, launches subagents, consolidates the reports; for the "unprovable" — the owner's decision: the root frames the question, records the risk and escalates. Maintains the registry of accepted risks, makes fixes as separate commits, decides on "ship".
- **Subagents** (read-only): `factcheck`, `empiric`, `invariant`, `arbiter`, (at the gates) `redteam`, `meta`.

Slice session hygiene — boundaries, context budget (≤150k tokens, ≤1 compaction) and the handoff — in `session-discipline.md`.

## Brief template `case-<id>.md` (common to all steps)

```
# Audit: <task/PR/release>
State: <path to the sandbox/repo, commit or range; the diff base>
Context: <what the change is, its goal, what the author declares>
Materials: <the diff file, base/head paths; for a PR/range — `context-*.md` from `bun tools/diff-context.ts`; what is unavailable (e.g., git history)>
Contract/authority: <source: owner task/spec/standard/named docs; order: owner task > spec/standard > existing tests/code; contradictions are findings; available test commands / absent deps>
Constraints: read-only; experiments in a temporary directory; a targeted build; do not publish
Report format: SGR (a summary + ```json per its own schema)
```

A "Fact-check (pre-pass): …" block is added to the pair's prompts — 5–15 lines from the fact-checker's report.

## Call checklist (order)

1. **Fact-check**: `subagent(agent="factcheck", prompt="<brief> + check the theses against live reality: git/upstream issues/PRs/code; what is stale, what is already done, which promises have diverged")`.
   - If "stale/already done" → **STOP** and revise the task (the cheapest possible saving).
2. **The pair in parallel**: `subagent(agent="empiric", background=true, prompt="<brief> + the fact-check block")` and the same for `invariant`. Both auditors start from `context-*.md`; read files only for `not_verified`/`truncated` gaps, not the whole repo. Do not poll — wait for notifications. Before the pair — one `tools.orch_uni.snapshot`; the revision and the claim matrix go into both prompts; the auditor budget is 150 tool calls, at the limit — an SGR with `not_verified`.
3. **Summary by the root**: parse the JSON blocks; determine the verdicts (ready/not_ready), open MAJORs, intersections and discrepancies (by location+mechanism). Materialize the summary artifact `reports/summary-<id>.md` (definition — `call-mechanics.md` §4): for every MAJOR — {id, verifier_role, verdict, evidence}; the refuted list (explicit, even if empty); accepted risks; the state revision (directory hash/commit).
4. **Verification of MAJORs (cross-verification, fail-closed)**: every MAJOR finding is confirmed independently by **the session of the opposite role** (not by the author of the finding) — `subagent(agent="<sibling>", sessionID=<session of the opposite role>, prompt="A counterpart's finding <id>: <text>. The author's evidence: <command→output>. State revision: <directory hash/commit>. Confirm or refute it by reproducing it yourself; the default is not confirmed. Return: {id, verifier_role, verdict: confirmed|refuted|partial|unavailable, evidence}.")`. `verifier_role` ≠ the author's role; `partial`/`unavailable` = "not confirmed"; `refuted` — into the refuted list for the summary; a verifier failure/timeout — "not confirmed" + noise. Not confirmed → it does not go into fixes (a dispute → step 5, the arbiter); the verification statuses are written to the summary `reports/summary-<id>.md` (step 3). If a MAJOR finding is independently reproduced by both roles in their own runs — the mutual confirmation counts as verification (both sides are recorded in the summary), a separate run is not required. The sessionID in the call is mandatory: without it this is a new session, not a continuation — a step defect.
5. **The arbiter — only on discrepancies**: `subagent(agent="arbiter", prompt="Disputed items: <item → evidence A → evidence B>. For each: confirmed/refuted/undecidable + a command/quote.")`. The summary's verdict (and the verification/arbitration) is recorded BEFORE the fixes and **together with the state revision** (directory hash/commit); any fix after the verdict is recorded → a repeat run (re-audit) or an explicit downgrade of the verdict: do not fix before the verdict.
6. **Fixes**: only `fix-runner` — the root does not edit code/docs/tests; its writes are limited to audit/session-state artifacts. Input — the "to close" list (id, location, mechanism, **class/area** (paths + a search rule for similar places), repro (before), acceptance criterion (after), severity) + boundaries (file set, worktree, branch, base) + **budget/limit**; output — fix-runner/v1 (before/after/`proof`/tests). Separate commits `fix-<round>`; the registry: `closed` / `accepted-risk` (a reason). The root checks the delta (`git diff <round-base>..HEAD --stat`) before the re-audit. The stand (`tools/kit-verify`, if shipped; otherwise your own checks): baseline → fixes → a repeat, both outputs in `stand`; the npm package has no `tools/` → `stand: unavailable`. Regressions: baseline of the existing test suite before fixes → rerun after; a new failure = `not_closed`.
   Statuses: `needs_decision` → the root's decision (a dispute — the arbiter; the owner's call — escalation) with a record in the registry; `not_closed` → another iteration with the same id; `budget_exceeded` → extend the budget by the owner's decision or split the list; `out_of_scope` → the next list or escalation. `no_report` (crashed/timed out): record the worktree/branch/base, do not merge; priority — a resume in the same worktree.
   Parallel `fix-runner` — only in separate worktrees **outside the project tree** (branch `fix/<round>-<n>`), without overlapping **file sets** (paths + the class's search rule); the space's path is checked by prefixes (`git -C <project> rev-parse --show-toplevel` must not be a prefix of the canonical space path, otherwise `needs_decision`); the session — `session_move`, otherwise `cd` + absolute paths, otherwise a parallel launch is forbidden; in a fresh worktree — dependencies (`npm ci` / `bun install`). Afterwards — consolidation per `call-mechanics.md` (Phase 5): the full hex SHA (`^[0-9a-f]{40}$` before git commands, the SHA as a separate argument), checks on the consolidated commit, an empty delta ⇒ `not_consolidated`; do not remove the worktree before the transfer. A repeated launch after an incident — a resume in the same worktree or an explicit removal/rename of the branch; `locked` — `git worktree unlock` or `git worktree remove -f -f`.
7. **Re-audit = resuming the same sessions** (the sessionID from step 2): "Fixes: <range + the actual list of changed files>. Check the closure of your findings and the absence of regressions; return the updated SGR." — historically, that is how it was done (a continuation of the GLM/DS sessions). The sessionID is mandatory: a call without it (a new session instead of a continuation) — a step defect. Re-audit and `closed` happen on the **consolidated** state: the acceptance proof (after/stand) is re-anchored to the consolidated commit SHA; `closed` without a fixer report (`no_report`) is forbidden; no `commit` or `workspace` key in the fixer's report ⇒ `not_closed`.
8. **Repeat steps 3–7 until full ready is reached** (the number of rounds is unlimited; all roles ready, MAJOR=0). From round 3 on, unresolved items — the arbiter one by one; recurring false ones — dismiss and record in the audit noise.
9. **Gates (release; order: red team → meta)**: a frozen commit → `redteam` (the falsification mandate + corpora/test stands) → a loop over its findings (MAJORs — with verification by the session of the opposite role) → `meta` (input: the reports + the summary `reports/summary-<id>.md`; evidence, completeness, the absence of "green tests = checked").
   - **SHIP ⟺ `meta.gate`=pass ∧ `closing_list` is empty/closed ∧ `coverage_gaps` accepted by the owner (a record in `risks-<id>.md`); otherwise ship is forbidden.**
   - `meta` → fail: ship is forbidden; a targeted list of non-conformities → fixes/rebuild of the reports → another meta pass; a repeated fail → escalation to the owner. Ship — only after the meta's pass and once the ship condition above is met.

## Data transfer between nodes

- fact-check → both auditors: a short block in the prompt (5–15 lines);
- the pair → the root: SGR JSON (machine-readable; keep in `reports/`);
- the root → the arbiter: **only disputed items** + evidence from both sides;
- the root → re-audit: the fixes range + a brief "what was closed";
- the root → the red team: the author's submission + the summary of all previous rounds (the object of falsification);
- the root → meta: the reports (paths) + the summary `reports/summary-<id>.md`;
- the root → fix-runner: the "to close" list (with the class/area) + boundaries (including the **file set**, the worktree outside the project tree, the branch `fix/<round>-<n>`, the base SHA) + budget/limit (time, number of fixes); for a parallel launch — a separate space and branch per fixer, and the root checks the file sets for overlap before launching;

## Subtleties

- The `tools.orch_uni.*` tools (if registered by the plugin): the canonical calls and minimal examples — `tools.orch_uni.list_tools`; the state revision — `tools.orch_uni.snapshot` (aggregate), an SGR report check — `tools.orch_uni.validate_report` (text; files — `write`, not a heredoc; invalid → resume the session and demand that the SGR be reissued), the roles' sessionID/model/cost — `tools.orch_uni.sessions`; otherwise — manually, as before.
- The brief and the risk registry — as files; the subagents return the reports to the chat (the `edit deny` rule in `permissions`; `shell` is allowed), the root itself saves what is needed.
- "Blind" runs — a sandbox without git history (without fix commits); re-audit — by contrast, the fixes delta is shown.
- The root's verdict does not substitute for the auditors' verdicts: until both roles are ready, the loop lives (plus the escalation rules from `process-ready-loop.md`).
- Timings are approximate: fact-check ~1–2 min, the pair ~5–10 min, the arbiter ~1–3 min per item, the red team — hours (the gates only).
- Universality: both auditors and the types being added carry no project specifics; all project specifics — in the briefs and reference materials.
- **Environment preflight (Code Mode)**: if `subagent` is unavailable — the loop does not start; the outcome is "done; the regular audit is deferred" (the revision + compensating checks + the run plan), details — `call-mechanics.md` §8.
- **A mandatory configuration snapshot after installing/updating the agents**: the configuration snapshot — `tools/config-guard` (if shipped), otherwise save a copy of the configuration manually (otherwise there will be nothing to restore from). Do not mix the sources: agent definitions — the kit directory (`agents/`), configuration — `tools/config-guard` (if shipped).
- **Snapshot coverage**: the configuration snapshot covers the **configuration** (your harness's global configuration directory: agent definitions, the main config, general instructions, etc.); the kit's docs (`docs/`, `agents/`, `README.md`) are NOT covered by the snapshot — the kit remains the source, and the run reports are kept in `reports/`. The snapshot check returns 0 when there are no divergences and 2 when problems are found.
- The configuration guard (if shipped): the default restore only adds the missing elements and does NOT overwrite existing ones; a full overwrite from the snapshot — only with explicit confirmation (`-Force` or an equivalent).
