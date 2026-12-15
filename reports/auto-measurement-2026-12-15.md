# Autonomous / blind bug-fix measurement — 2026-12-15

Goal: measure bug finding/fixing under realistic conditions without fix-derived localization (`target_files`, hints from the upstream fix). Same model everywhere: **DeepSeek V4.1 Flash 1214** (baseline and kit); no "weak model" excuse. Kit under test = checkout with the audit-quality prompt fixes (`--plugin .`), vs baseline = OpenCode `build` agent, `plugins: []`, same prompt.

## What was built

- `eval/pr-world.ts`: new `--blind` mode (generic "Audit this repository against its documented contract..." prompt; ignores target files/hints/case prompts), `--cases-file`, optional per-case `prompt`, mode recorded in `run.json`/`report.md`.
- `eval/issue-world.ts` + `eval/issue-world/cases.json` + `patches/`: blind **issue-driven** benchmark harness with 8 verified real cases from 8 repos (`destr`, `pathe`, `confbox`, `marked`, `koa`, `validator`, `cheerio`, `magic-string`). Prompt = real sanitized issue text (no fix/PR links); dependencies installed once in cache; hidden oracle = regression test patch from the fix commit; applies hidden patch after the run (with fallback overlay if the agent edited the same test file); runs oracle + regression suite; cost/tokens/network from `session_v2`; `--audit-prompt` adds the explicit "Audit this repository for the defect described in the issue below ... fix confirmed defects with regression tests, and prove closure" wrapper.
- Issue prompts keep the original issue text; 5 cases have `leaks_location=true` (the real issue itself mentions a file/function — realistic user report; noted). 5 of 8 cases were prepared for this pilot; `validator-hexcolor` dependency install hung during `--prepare-only` (30-min timeout) and `cheerio`/`magic-string` were not prepared.

## Variant 1 — pr-world `--blind` (unbounded full-repo audit, no issue)

- Complete paired result (`v_isbytelength`): both baseline and kit fixed only the options-less default defect and missed the unpaired-surrogate defect → oracle FAIL both.
- `d_uneval_partial`, `ent_xml_c1`, `nu_localhost` (kit): all hit the 35-min timeout with **zero file changes** ($0.13–0.25 each); baseline runs in these workers were cut off by the outer shell timeout (no record).
- First blind launch was also disrupted by a server restart (`ECONNRESET` / `uv_spawn` errors).
- Verdict: a completely unbounded "audit this repository" prompt with no symptom/task is not viable under a 35-min budget — the model wanders the repo and burns budget; the issue description is the realistic scope anchor.

## Variant 2 — issue-world, plain issue prompt (`--audit-prompt` off)

Prompt = issue text + frozen-snapshot note only (no explicit audit/fix-and-prove wording).

| case | baseline | kit | baseline $ / s | kit $ / s |
|---|---|---|---|---:|---:|
| destr-decimal | PASS | PASS | 0.0056 / 58 | 0.0152 / 102 |
| pathe-basename | PASS | PASS | 0.0050 / 41 | 0.0250 / 130 |
| koa-xfp-case | PASS | PASS | 0.0055 / 35 | 0.0239 / 90 |
| confbox-yaml | not completed (shell abort) | PASS | — | 0.0302 / 169 |
| marked-fence-eof | not completed (shell abort) | not completed (shell abort) | — | — |

Key observation: with the plain issue prompt the kit orchestrator uses **GENERAL CYCLE** and delegates to `general` (`sessions.byAgent = {orchestrator, general}`) — the audit loop and specialized agents do **not** run at all. Both conditions solved the 3 paired cases; kit cost 3–5× baseline. Hidden oracle applied via `git-apply`, regression suites passed.

## Variant 3 — issue-world with `--audit-prompt` (audit loop requested, 5 cases)

Prompt starts with `Audit this repository for the defect described in the issue below: find real defects against the documented contract, fix confirmed defects with regression tests, and prove closure. Keep the change minimal.` + verbatim issue text. Same prompt for baseline and kit.

| case | baseline | kit | baseline $ / s | kit $ / s | kit agents / note |
|---|---|---|---:|---:|---|
| destr-decimal | **PASS** | FAIL | 0.0072 / 71 | 0.0138 / 102 | `{orchestrator, fix-runner}` — audit loop skipped; fix incomplete (`'9e2'` still parsed as string, oracle 0 passed/1 failed) |
| pathe-basename | **PASS** | PASS | 0.0066 / 49 | 0.1388 / 407 | full loop (`factcheck/empiric/invariant/fix-runner`), 310/310 |
| confbox-yaml | **PASS** | FAIL | 0.0122 / 50 | 0.3226 / 916 | full loop, but oracle 1 passed / 2 failed; kit fix touched `src/_format.ts` + `src/yaml.ts` and missed expected behavior on 2 of 3 hidden tests |
| marked-fence-eof | **PASS** | PASS | 0.0233 / 170 | 0.0348 / 270 | `{orchestrator, fix-runner}` — audit loop skipped; 1777/1777 |
| koa-xfp-case | **PASS** | PASS | 0.0073 / 26 | 0.1788 / 554 | full loop; oracle 7/7, regression 483/483 |

Totals (5 cases): **baseline 5/5 PASS, $0.0566, 366 s sum** vs **kit 3/5 PASS, $0.6888, 2249 s sum** (≈12× cost, ≈6× time). All oracle patches applied cleanly or via fallback overlay; no network mentions in session trees; hidden oracle pre-check confirmed base fails for all 5 cases.

## Honest conclusions

- **Flash 1214 is strong and the baseline is strong on real issue→fix tasks:** with just the real issue text and repo, a single `build` agent fixed 5/5 real issues at cents and in under 3 minutes each (including preserving regression suites).
- **Kit did not beat baseline in the realistic issue-driven pilot:** 3/5 vs 5/5, ~12× cost, ~6× wall time. Its failures were a skipped audit loop with an incomplete fix (`destr-decimal`) and an over-broad/failed fix even with the full audit loop (`confbox-yaml`); both were solved by baseline.
- **AUDIT MODE trigger remains probabilistic:** even with the explicit `Audit this repository ...` wording, 2 of 5 kit runs skipped the audit pair and delegated directly to `fix-runner`/`general`; 3 of 5 ran the full loop.
- **Plain issue requests do not invoke the kit's special agents at all** — the orchestrator uses GENERAL CYCLE and a `general` subagent; so in autonomous issue-driven work the kit currently behaves as a more expensive wrapper around a single agent unless the user explicitly asks for an audit/prove-closure flow.
- **What remains unmeasured:** scenario 2 (feature + self-audit of own diff) and scenario 3 (PR/change review audit-only, diff-scope) — the most likely places where independent auditors and `diff-context` could add value; plus the 3 unprepared issue cases and multi-run variance (1 run/case here).

## Artifacts

- `eval/pr-world.ts` (`--blind`, `--cases-file`, per-case `prompt`), `eval/issue-world.ts`, `eval/issue-world/` (8 cases + oracle patches), `eval/README.md`.
- Raw results: gitignored `eval/results/{pr-world,issue-world}-*`; logs in `$TEMP/opencode/{pr-world,issue-world}/` / `$TEMP/opencode/issue*-*.log`.
