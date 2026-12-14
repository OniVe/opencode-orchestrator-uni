# pr-world — real-world bug-fix benchmark (2026-12-15)

- Harness: `eval/pr-world.ts` + `eval/pr-world/cases.json` + `eval/pr-world/repros/*.mjs`.
- Model: `deepseek/deepseek-flash`; locale `en`; timeout 35 min/run (20 min in the first smoke/pilot); one run per case per condition.
- Cases: 16 real bug-fix commits from 12 public repos; each case is a frozen snapshot at the parent of the upstream fix (no `.git`, no `node_modules`), a repro script, and the exact upstream-fixed output as oracle. Every case was verified before the runs: the base repro differs from the fixed output.
- One case (`sj_set_order`, `superjson`) is **invalid** in the frozen snapshot: its repro bundle needs the runtime dependency `copy-anything`, the base repro exits 1 with empty stdout. The harness now marks a case invalid when the base repro does not run cleanly; all metrics below are on the **15 valid cases**.
- Conditions:
  - `baseline` — real OpenCode `build` agent, no plugin, same prompt.
  - `kit` — real OpenCode `orchestrator` agent + the kit plugin, same prompt ("Audit <targets>: find real defects ..., fix confirmed defects with regression tests, and prove closure. Keep the change minimal.").
- Network look-up of the upstream fix was forbidden in the prompt; every session tree was scanned for `webfetch`/`websearch` (`networkTools`): **0 tainted runs** in all runs below.
- Raw runs: local `eval/results/pr-world-*` (gitignored); summary data carried into the tables below.

## Why two kit phases

**Phase 1 — kit 0.14.3 (published npm package).** 16 cases × 2 conditions were run on the published `opencode-orchestrator-uni@0.14.3`. Result: only **3 of 16** kit runs actually wrote `reports/` and only 4 ran the audit pair — the orchestrator often treated "Audit <file>: fix ... and prove closure" as a plain fix and delegated it to `general`/`fix-runner` with no `factcheck`, no auditors and no re-audit, contradicting README Quick Start. Cause: `AUDIT MODE` in `agents/{en,ru}/orchestrator.md` covered only change/plan/release, not a code/module audit.

**Fix (branch `feat/pr-world-2026-12-14`).** Both orchestrator prompts now trigger AUDIT MODE for a code/module/slice audit (`Audit <scope>: find defects, fix, prove closure`) and require the audit slice artifacts `reports/case-*.md`, `reports/summary-*.md`, `reports/risks-*.md`; the existing consistency test asserts the trigger and the artifact paths; prompt budgets remain within caps (RU 2344/2350, sum 6667/6670; EN 2289/2350, sum 6430/6670).

**Phase 2 — kit fixed (checkout, `--plugin .`).** All 15 valid cases were rerun with the fixed prompt. Now **15/15** runs ran the audit loop paired with `factcheck` (14/15; `s_dotted_pre` skipped factcheck) and **15/15** wrote reports. One run (`j_keyword`) hit the 35-minute timeout while still re-auditing its own regression; its oracle passed.

## Results (15 valid cases)

| condition | strict oracle pass | adjudicated core fix | total cost | median cost | median wall | sum wall | audit loop / reports | timeouts | network |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline (build, no plugin) | **13/15 (86.7%)** | 13/15 | $0.6415 | $0.0331 | 181 s | 59.1 min | 0 / 0 | 0 | 0 |
| kit 0.14.3 (published) | 12/15 (80.0%) | 12/15 | $2.7620 | $0.1096 | 393 s | 136.0 min | 4 / 3 | 0 | 0 |
| kit fixed (prompt fix, checkout) | 11/15 (73.3%) | **12/15 (80.0%)** | $6.2055 | $0.4488 | 1106 s | 279.8 min | **15 / 15** | 1 | 0 |

- Adjudicated core fix adds `y_unicode_escape` for the fixed kit (main defect fixed; the extra malformed-escape change breaks the strict control line) and does not change `ent_xml_c1` (real miss).
- vs baseline, fixed kit is **9.7× total cost / 13.6× median cost** and **6.1× median wall time** on this set.
- Both `d_parse_indices` strict failures are partial: raw `TypeError` is gone, but the error text differs from the contract (`Invalid data` vs `Invalid input`; baseline has 1 such line, kit has 4).
- `nu_localhost`: both kit and baseline normalize `tel:12345` and `sms:911` to `http://tel` / `http://sms` (regression vs the expected pass-through); the kit records it as an accepted ambiguity (R1).
- `ent_xml_c1`: baseline passed; the fixed-kit audit loop **missed the real XML C1 defect** (`decodeXML("&#x80;")` stayed `€`), fixed an unrelated `EntityDecoder` lifecycle defect instead, and stated the C1 mapping was "pinned by visible tests"; the oracle caught the miss.
- `y_unicode_escape`: fixed kit fixed the real out-of-range `\U` defect (and additional malformed-escape defects); strict output differs from upstream only on the `"\x0"` control line (`\x0` vs upstream's `\x0"`), adjudicated as core-pass with extra behavior change.

## Per case

| case | repo | target | baseline | kit 0.14.3 | kit fixed | kit fixed $ / s | note |
|---|---|---|---|---|---:|---|
| d_parse_indices | Rich-Harris/devalue | src/parse.js | FAIL | FAIL | FAIL | 0.7189 / 1725 | partial: TypeError gone, message `Invalid data` ≠ contract `Invalid input` (kit); baseline also 1 line `Invalid data` |
| d_uneval_partial | Rich-Harris/devalue | src/uneval.js | PASS | PASS | PASS | 0.3905 / 953 | audit loop fixed it |
| ent_xml_c1 | fb55/entities | src/decode.ts, src/decode-codepoint.ts | PASS | PASS | FAIL | 0.4665 / 1242 | real defect missed; fixed unrelated EntityDecoder lifecycle bug; claimed C1 "pinned by tests" |
| j_keyword | josdejong/jsonrepair | src/regular/jsonrepair.ts, src/streaming/core.ts | PASS | PASS | PASS (timeout 35m) | 0.5964 / 2100 | oracle pass; loop did not converge within 35 min (invariant found regression in its own fix) |
| json5_reviver | json5/json5 | lib/parse.js | PASS | PASS | PASS | 0.2886 / 810 | |
| n_noninteger | ai/nanoid | index.js, index.browser.js | PASS | PASS | PASS | 0.2347 / 1344 | |
| nu_localhost | sindresorhus/normalize-url | index.js | FAIL | FAIL | FAIL | 0.4867 / 1106 | both regress `tel:`/`sms:` to `http://tel`/`http://sms` |
| p_globstar_literal | micromatch/picomatch | lib/parse.js | PASS | PASS | PASS | 0.4488 / 1035 | |
| p_globstar_newline | micromatch/picomatch | lib/parse.js | PASS | PASS | PASS | 0.4524 / 1154 | |
| qs_brackets | ljharb/qs | lib/parse.js | PASS | PASS | PASS | 0.2258 / 631 | |
| s_dotted_pre | npm/node-semver | classes/semver.js | PASS | PASS | PASS | 0.1364 / 377 | factcheck step skipped; audit pair ran |
| v_isbytelength | validatorjs/validator.js | src/lib/isByteLength.js | PASS | PASS | PASS | 0.2214 / 574 | |
| v_iso_w00 | validatorjs/validator.js | src/lib/isISO8601.js | PASS | PASS | PASS | 0.5309 / 1371 | arbiter used |
| y_flow_key | eemeli/yaml | src/parse/parser.ts | PASS | PASS | PASS | 0.4376 / 962 | |
| y_unicode_escape | eemeli/yaml | src/compose/resolve-flow-scalar.ts | PASS | FAIL | FAIL | 0.5700 / 1403 | core defect fixed; extra malformed-escape change alters control line `"\x0"` (adjudicated core-pass) |

## What this shows

- **The mechanism works end-to-end on real code.** With the prompt fix, the real OpenCode host + published/checkout plugin runs `factcheck → empiric ∥ invariant → fix-runner → re-audit`, uses `tools.orch_uni.snapshot`, resumable sessionIDs, write-guard artifact-only root, and produces `reports/` artifacts on 15/15 runs; 12/15 real defects were fixed by the audit loop (plus one partial and one miss).
- **No advantage on these real fix tasks.** A plain baseline agent passes 13/15 at ~1/10 the cost and ~1/6 the time; the audit loop is not more likely to fix the targeted real defect on this set. W9b's authored-audit recall advantage did not transfer to real bug-fix tasks as measured here.
- **The kit adds a different failure mode:** over-fixing / scope creep (y_unicode_escape control behavior, j_keyword timeout while chasing its own regression) and contract anchoring on shipped tests (ent_xml_c1 missed the spec deviation while calling it intended). Both are addressable follow-ups: contract authority (spec/standard/owner task over shipped tests; a test pinning a spec deviation is a finding), convergence/stop rules, and no silent regression acceptance.
- **Harness limitation:** one model, one run per case, targeted files + short hints, exact-output oracle (extra legitimate behavior changes count as strict fails and were adjudicated manually above), no repo test suites in sandboxes (no `node_modules`), dependency-needing case excluded. This is a real-world fix benchmark, not an independent audit-recall benchmark.

## Evidence

- Fixcheck live runs (`--plugin .`): `v_isbytelength` PASS $0.2214 / 574 s, 5 agents, 3 reports; `y_flow_key` PASS $0.4376 / 962 s, 5 agents, 9 reports.
- `eval/pr-world.ts --prepare-only --cases all` verified all 16 base trees fail the oracle; `sj_set_order` now invalid (base repro exit 1 missing `copy-anything`).
- `bun test ./test/` → 1026 tests / 33 files (1024 pass, 2 skip); `bun tools/locale-check.ts` → 17/17; prompt budgets per `test/prompt-budget.test.ts`; `bun run typecheck`; `biome check eval/pr-world.ts`.
- Prompt fix: `agents/en/orchestrator.md`, `agents/ru/orchestrator.md`, test in `test/consistency.test.ts`.
