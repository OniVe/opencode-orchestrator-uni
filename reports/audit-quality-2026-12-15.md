# Audit-quality follow-up — 2026-12-15

Base: branch `fix/audit-quality-2026-12-15` (from `edc13e6` = release 0.15.0).
Source findings: `docs/planning/benchmark-pr-world-2026-12-15.md` (real-world 15-case benchmark: baseline 13/15 vs kit 12/15 adjudicated, prompt trigger gap, ent_xml_c1 miss, nu_localhost regression, y_unicode_escape scope change, j_keyword timeout).

## Changes

1. **Contract authority** — owner task + spec/standard/named docs define the contract; shipped tests/code show current behavior, not the contract; a contradiction with the spec is a finding.
   Files: `agents/{en,ru}/orchestrator.md`, `agents/{en,ru}/factcheck.md` (FACT-CHECK block now names contract source + contradictions), `agents/{en,ru}/empiric.md`, `agents/{en,ru}/invariant.md`, `docs/{en,ru}/root-runbook.md` (brief template field `Contract/authority`), `docs/{en,ru}/process-ready-loop.md` (criterion 7).
2. **Regression safety** — `fix-runner` captures baseline existing test-suite result BEFORE edits and reruns the existing suite AFTER; any new failure = `not_closed`/`needs_decision`, never self-accepted; runner/deps unavailable → explicit `not_verified`; a fix-induced regression is reverted/re-planned, not chased.
   Files: `agents/{en,ru}/fix-runner.md` (rules 13–14), `agents/{en,ru}/orchestrator.md`, `docs/{en,ru}/process-ready-loop.md`.
3. **Scope & convergence** — fix list = only confirmed in-scope findings; adjacent/out-of-scope findings are recorded, not fixed; no observable behavior change outside the listed finding; no rewriting existing tests to make a fix pass unless the finding explicitly says the old test encodes the defect; **control cases** (adjacent valid inputs of the same class/contract) must be run before/after and reported — a control-case change is a regression, not an accepted risk; fix-induced regression → revert/re-plan; after 2 fix rounds unresolved → arbiter/owner; budget exhausted → stop with `not_verified` + risk.
   Files: `agents/{en,ru}/orchestrator.md`, `agents/{en,ru}/fix-runner.md` (rules 1, 3, 13, 14), `docs/{en,ru}/process-ready-loop.md`.
4. **Audit-only mode** — when the owner asks only to audit/find defects (no fix/prove-closure), the root completes `reports/case-*.md`, `reports/summary-*.md`, `reports/risks-*.md`, `state.md` with ranked findings + repro/evidence and stops WITHOUT launching `fix-runner`; fixing is a separate owner decision.
   Files: `agents/{en,ru}/orchestrator.md`, `docs/{en,ru}/process-ready-loop.md`.
5. **AUDIT MODE precedence** (found during live validation: a run skipped the loop and went straight to `fix-runner`) — `AUDIT MODE overrides the general cycle: never skip the loop or delegate an audit request straight to fix-runner/general` (RU mirror).
6. **README release-pointer removal** — no `Current release`/`Текущий релиз` line at all in `README.md`/`README.ru.md`; only `Pre-1.0, experimental` + semver note + npm/GitHub Releases links + CI/live-smoke; stale 0.14.1/0.14.2/"prompts unchanged from 0.14.0" narrative dropped.
7. **release-truth** — `tools/release-truth.ts` now also validates `Current release:` / `Текущий релиз` pointers (exact versions and `X.Y.x` series vs the tag); existing test extended (`test/release-truth.test.ts`), no new test count.

Tests (`test/consistency.test.ts`) extended in existing bodies (no new `test(` blocks; pinned count 1026 tests / 33 files unchanged) to assert all new markers in both locales.

## Prompt budgets (tokens_est, caps unchanged)

| file | before | after | cap |
|---|---:|---:|---:|
| agents/ru/orchestrator.md | 2344 | 2341 | 2350 |
| agents/en/orchestrator.md | 2289 | 2229 | 2350 |
| agents/ru/factcheck.md | 642 | 671 | 700 |
| agents/en/factcheck.md | 578 | 607 | 700 |
| agents/ru/empiric.md | 3048 | 3100 | 3100 |
| agents/en/empiric.md | 2701 | 2744 | 3100 |
| agents/ru/invariant.md | 2782 | 2839 | 2850 |
| agents/en/invariant.md | 2442 | 2484 | 2850 |
| agents/ru/fix-runner.md | 2095 | 2138 | 2150 |
| agents/en/fix-runner.md | 1855 | 2133 | 2150 |
| docs/ru/root-runbook.md | 3093 | 3194 | 3200 |
| docs/en/root-runbook.md | 2859 | 2933 | 3200 |
| docs/ru/process-ready-loop.md | 993 | 994 | 1000 |
| docs/en/process-ready-loop.md | 918 | 920 | 1000 |
| mandatory sum RU | 6657 | 6665 | 6670 |
| mandatory sum EN | 6435 | 6372 | 6670 |

## Verification (static)

- `bun tools/kit-verify.ts` → 6/6 ok.
- `bun tools/locale-check.ts` → 17/17 ok.
- `bun test ./test/` → 1026 tests / 33 files: 1024 pass, 2 skip, 0 fail.
- `bun tools/release-truth.ts` → OK (v0.15.0, head); the immutable v0.15.0 tag tree still fails on its stale `latest 0.14.x` line (expected; history not rewritten).

## Live validation (pr-world harness, `--plugin .`, deepseek/deepseek-flash, one run)

| run | result | cost / time | what happened |
|---|---|---:|---|
| `ent_xml_c1` before (0.15.0 prompts) | FAIL | $0.4665 / 1242 s | audit loop missed XML C1, fixed unrelated EntityDecoder lifecycle bug, claimed C1 "pinned by tests" |
| `ent_xml_c1` after contract-authority rule | **PASS** | $0.3294 / 801 s | full loop, real XML C1 defect found/fixed (`decodeXML("&#x80;")` → U+0080), both roles ready, 0 network |
| `nu_localhost` after first prompt round | FAIL | $0.3503 / 819 s | full loop; fixed localhost:port but reclassified `tel:12345`/`sms:911` → `http://tel`/`http://sms`, recorded as accepted risk despite brief "preserve other URL forms" |
| `nu_localhost` after control-case rule | FAIL | $0.0508 / 191 s | orchestrator skipped the audit loop, delegated straight to `fix-runner`, no reports; same `tel:`/`sms:` regression |
| `nu_localhost` after AUDIT MODE precedence | FAIL | $0.4966 / 1192 s | full loop + re-audit (`empiric`/`invariant` ready, 46/46 via temp AVA shim) but still normalizes valid-port numeric custom schemes (`tel:911`/`callto:12345`) as host:port and records it as "inherent ambiguity"; oracle expects pass-through |

## Honest outcome

- **Confirmed working:** contract-authority rule fixed the exact miss it targeted (`ent_xml_c1` PASS); audit-loop trigger now has an explicit precedence rule (the run that skipped it before was a full loop again after the rule).
- **Not fixed by prompts:** `nu_localhost`. The flash model treats `scheme:digits` as "inherent ambiguity" and self-accepts the regression even with the control-case rule; the repo's shipped test suite in the frozen snapshot does not cover `tel:`/`sms:` and real `ava`/deps are absent. Prompt rules cannot force a model to treat an ambiguous-looking contract as binding — this needs either an owner clarification in the brief (explicit expected behavior/control examples) or a stronger model for `orchestrator`/`fix-runner`.
- **Not verified live:** audit-only mode (only prompt/consistency tests); regression gate against a real project test suite (sandboxes have no `node_modules`; fix-runner used temp shims); single model, single run per case.

## Recommendation

- Ship these as a **patch** (`fix(...)` commits → 0.15.1): README/release-truth truthfulness + audit-rule hardening + AUDIT MODE precedence.
- For real bug-finding work: keep the audit-only flow and explicit contract/control examples in the owner brief; when a task hinges on a domain contract, give concrete expected inputs/outputs rather than relying on the model inferring intent.
