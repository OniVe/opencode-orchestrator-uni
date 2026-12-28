# Token-efficient AGENTS.md and SPEC.md

An instruction file is a budget of attention, not documentation. Every line is paid for: it participates in every session's context and competes with the task. The goal is the minimum set of testable rules that cannot be inferred from the code and are needed in most sessions.

## Budget

| File | Target | Ceiling |
|---|---:|---:|
| Global `AGENTS.md` | 25–40 lines / <500 tokens | 60 lines |
| Root `AGENTS.md` | 100–200 lines / 1–2k tokens | 200 lines |
| Nested `AGENTS.md` | 20–60 lines / <700 tokens | 100 lines |
| `SPEC.md` | 80–150 lines / ≤1.5k words | 2k words |
| `ADR` | 30–60 lines / <700 tokens | 100 lines |

`tools.orch_uni.context_lint` applies one root budget (`max_lines`, 200 lines by default) and one SPEC word budget (`max_words`, 1500 by default — the target from the table; pass `max_words: 2000` for the ceiling). The per-level figures above are authoring guidance, not separate tool limits. The tool reports what it did not check (links outside the root, directories below depth 3, an unclosed fence) as INFO findings; a `pass` therefore never means "unverified".

Selection rule: if a line is not testable, is inferable from code/linters, or is needed in fewer than half of sessions — delete it or move it to a link.

## AGENTS.md: 12 rules

1. Commands first: install, build, test, one test, lint, run; with flags and a working directory.
2. Only the non-inferable: flags, traps, layer order, prohibitions, versions.
3. One instruction per line, imperative, testable.
4. Style belongs to the linter; do not restate the README or the language standard.
5. Explicit "Never" and "Ask first": secrets, `dist/`, prod, migrations, dependencies.
6. Precedence in the text: what overrides what; on a conflict, stop and ask.
7. One source of truth: `AGENTS.md` plus a symlink/import for `CLAUDE.md`.
8. Links instead of inline copies; inline only what is needed every time.
9. Add a rule after a repeated agent mistake, not "for the future".
10. Delete dead rules: they tax every request.
11. Stable content on top, dates/branches/tasks at the bottom (prefix cache).
12. Review the file as code; update it when tooling/CI changes.

## Prompt order (prefix cache)

The block order is fixed; dynamic content goes last:
1. Role and mandate — `agents/<locale>/<role>.md` (the stable system prompt).
2. Immutable rules, boundaries and stop rules.
3. The SGR schema and the report contract.
4. The dynamic case: brief, revision, diff, evidence, FACT-CHECK.
5. Dates, IDs, branches and paths — at the end or in the artifact, not in the first lines.

Dynamic runtime notes from plugin hooks (session-budget reminders, protocol-guard warnings, costGuard) are appended as one merged metadata-marked (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"` message on `messages`, not as system-prompt parts: the system prompt, tools and history stay intact for prefix caching, and same-request hooks merge their notes into the one tail message. When a note is appended, the last persisted message before the notes is cloned with an ephemeral `CacheHint` on its last text part (or last content part) so inline-hint providers keep the conversation prefix cached (the host auto cache policy has four breakpoints: `tools` + first/last `system` + tail); a message that already has a cache hint is left unchanged. A legacy host without `messages` falls back to a system part (no metadata, no cache hint). The one static note — the Team protocol note (`lib/team/protocol-note.ts`) — is different: in `team`/`full` it is appended as the last `system` text part, joining the cached tools+system prefix (paid once per session, not per request); it is skipped in `light`, when Team is disabled for the root, or when the root agent is a confirmed non-orchestrator (unknown/failing lookups fail open), and a host without a mutable `system` array falls back to the transient tail.

Prompt-cache surface invariant: tool definitions, registration order, descriptions and input schemas, kit-agent prompts, permissions and configured models, and the `audit-kit` reference are registered once per location in one static superset layer; `/uni` and RPC `setMode`/`resetMode` change only the effective mode of the root session tree and never rebuild the layer, so kit agents, reference, models and registrations survive. The per-session visible tool subset is derived at request time in `session.context`: a `light` session hides Team tools, while `team`/`full` keep the superset, so switching this session's mode changes its visible tool definitions on the next request without touching other sessions. Follow-up subagents reuse the saved `sessionID` so a new session does not re-send the static prefix cold.

Process documents are read in a fixed order `call-mechanics.md` → `process-ready-loop.md`; on-demand — only on a trigger (`root-runbook.md`: brief, handoff, parallel `fix-runner`, workspace; `instruction-other-session.md`: another project). Do not put a timestamp/random ID at the start of a prompt and do not change the block order between calls: it breaks the prefix cache.

## Diff-scoped context (PR/range)

Do not feed the whole repository: `tools/diff-context.ts` builds a deterministic `context-*.md` (changed files, `unified=3` hunks, callers, related tests, a map of top-level directories and scripts) with `--max-files`/`--max-bytes` limits. The brief carries the path; auditors read the context first and fetch files only for `not_verified`/`truncated` gaps. There is no timestamp/random ID in the prefix, so the file is cache-friendly and repeatable.

## AGENTS.md template

```md
# AGENTS.md

## Precedence
1. The user's explicit instruction in the task.
2. `SPEC.md` of the active feature.
3. The nearest `AGENTS.md`.
4. This file.
5. The global `AGENTS.md`.
On a conflict, stop and ask.

## Commands
| Task | Command | Note |
|---|---|---|
| Install | `<...>` | `<version>` |
| Build | `<...>` | `<flag>` |
| Tests | `<...>` | `<limit>` |
| One test | `<...>` | `<name>` |
| Lint/types | `<...>` | |
| Run | `<...>` | `<port>` |

## Boundaries
- `<path>/` is generated; do not edit.
- `<path>/` is vendored; do not edit.
- New files go to `<path>`.

## Conventions
- <One testable rule per line.>

## Verification
`<analyze>` → `<lint>` → `<test>`.
Done = all commands green + `<DoD>`.

## Never / ask first
- Never: secrets, `dist/`, prod, applied migrations.
- Ask first: DB schema, public API, new dependencies, CI.

## Pointers
- `SPEC.md` — the feature contract.
- `docs/adr/` — decisions.
- `docs/pitfalls.md` — traps.
```

## SPEC.md: 12 rules

1. One feature per file, 1–3 pages; larger — split via a roadmap.
2. Stable IDs (`R1`, `AC1.1`); never renumber.
3. One requirement — one observable behavior.
4. EARS or Given/When/Then — consistently; MUST/SHOULD/MAY — sparingly.
5. No HOW: stack, files, classes belong in plan/design/ADR.
6. Contracts as links, not copies.
7. Non-goals: 3–7 items.
8. Invariants separate from acceptance criteria.
9. Tables for AC and traceability; prose for context only.
10. Frontmatter: `status`, `owner`, `version`, `supersedes`; no changelog in the body.
11. At most three open questions, each with an owner and a date; `TBD` elsewhere is forbidden.
12. DoD and metrics are measurable; "faster" without a number does not count.

## SPEC.md template

```md
---
id: SPEC-000
title: <name>
status: draft
owner: "@team"
version: 1.0.0
supersedes: —
---

# SPEC-000: <name>

## 1. Context and problem
<3–5 lines: who suffers, what hurts, why now.>

## 2. Goal and non-goals
**Goal:** <one sentence>.
**Non-goals:** <3–7 items we deliberately do not do>.
<!-- one item per line with `-` at 0–4 spaces; a wrapped paragraph is one item;
     fenced, `<pre>` and bullets indented 5+ are code, not items. -->

## 3. Scenarios
| ID | Role | Goal | Value | Independent test |
|---|---|---|---|---|
| S1 | <...> | <...> | <...> | <...> |

## 4. Requirements (EARS)
- **R1** — WHEN <trigger>, THE SYSTEM SHALL <result>.
- **R2** — IF <condition>, THEN THE SYSTEM SHALL <...>.

## 5. Acceptance criteria
| AC | R | Given | When | Then | Test |
|---|---|---|---|---|---|
| AC1.1 | R1 | <...> | <...> | <...> | `test_...` |

## 6. Invariants and edge cases
- Invariant: <always true>.
- Empty/limit/concurrency/error: <...>.

## 7. Contracts
Links: `<openapi.yaml>`, `<schema.sql>`, `<types.ts>`.

## 8. Non-functional requirements
| Metric | Target | How we check |
|---|---|---|
| Latency p95 | <...> | <...> |

## 9. Success metrics
- **SC-1** — <number and how to check>.

## 10. Open questions
- **Q1** — <...>; owner: <...>; due <date>.

## 11. Traceability
| R | AC | Task | Test |
|---|---|---|---|
| R1 | AC1.1 | T1 | `test_...` |

## 12. Definition of Done
- [ ] AC closed.
- [ ] Tests green.
- [ ] Contracts and docs/ADR updated.
```

## Research brief: delegated investigation

The root does not read code "for context" without need: `explore` (code) or `general` (topics, data, external sources) does broad investigation and returns a short brief; a narrow question is read by the root itself, targeted. This saves the root's context and leaves the decisions to it.

### Routing

- Broad question — several modules/files (>3), synthesis across many sources, or external sources: delegate to `explore`/`general` and require the brief.
- Narrow question — 1–3 known files with a targeted answer: the root reads them itself (`read` with `limit`/`offset`, `grep`/`glob`), no subagent.
- Reading — `read`/`grep`/`glob` only; do not use `shell` for reading (raw dumps and extra context).

### Contract

```md
## Research brief: <topic>
Question: <one line>
Scope: <what was checked and what was not>
Sources:
- `path:line` — <what it confirms>
Findings:
1. <claim> — evidence: `path:line` / URL
Open questions: <...>
Confidence: high | medium | low
not_verified: <...>
```

- ≤60–80 lines and ≤10 findings; no raw dumps, file inserts, or quotes longer than 5 lines.
- Every finding carries evidence (`file:line` or URL); anything unchecked goes to `not_verified`, not into confident conclusions.
- If the brief does not fit the limit — cut the scope, not the limit.
- The root reads the brief and spot-checks ≤5 files without which a decision cannot be made.

### Measurement

Before/after the same task in separate sessions:

1. `tools.orch_uni.session_stats`: `promptTokensLast/Max/Median`, `toolCallsByTool.read/grep/shell`, `toolCalls`, `toolsPerTurn`, `toolOutputChars`/`toolOutputCharsByTool`, `toolOutputAdvisories` and `stubReads` (output volume and read-backs, not just call counts).
2. Root and subagent session tokens (`tools.orch_uni.sessions`): the brief must not shift the whole volume onto the children.
3. Goal: fewer `read/grep/shell` calls by the root and fewer root prompt tokens at the same brief quality.
4. Routing: a narrow task — no child sessions; a broad task — one child with a brief ≤80 lines.

## Command /agents-md

1. Decide the mode: audit an existing file or draft from scratch.
2. For an audit: `tools.orch_uni.context_lint` → `context-lint`; show the SGR and `closing_list`.
3. For a draft: collect facts and ask at most 8 questions; do not invent commands or paths.
4. Fill the template; stay within 150–200 lines.
5. Run the linter; show the diff and open questions.
6. Change the canonical file only after approval; apply fixes through `fix-runner`.

## Command /spec

1. Capture the brief and ask at most 5 clarifying questions.
2. Non-goals, priorities and metrics are owned by the owner; do not invent them.
3. Fill the template: EARS, AC with tests, invariants, traceability, DoD.
4. Run `tools.orch_uni.context_lint` and `context-lint`; show the diff and questions.
5. Change the canonical file only after approval.

## Review

- [ ] `AGENTS.md` ≤200 lines, `SPEC.md` ≤1.5k words.
- [ ] Every line is testable.
- [ ] No duplicates with README/linter/CI.
- [ ] Precedence and boundaries are explicit.
- [ ] Every relative link exists.
- [ ] Every R has an AC, every AC has a test.
- [ ] Non-goals and DoD are present.
- [ ] A baseline on 10–20 tasks exists.

## Anti-patterns

| Anti-pattern | Why it is bad | What to do |
|---|---|---|
| Auto-generation "just in case" | −0.5…−2% success, +20–23% cost | Write manually, high-signal only |
| Restating README/architecture | Duplication, zero effect | Link to docs |
| Duplicating the linter | Tokens on what is already checked | Linter/CI |
| Generic phrases ("write clean code") | Not testable | Imperative + example |
| Conflicts between layers | The model chooses arbitrarily | Explicit precedence |
