# W2a diff-scoped context — implementation (2026-12-13)

- Status: **implemented**; live A/B on a diff/PR task is deferred to root (not run here).
- Commit: `02dd3f8cffb891649df62553917765b5ebf428d5`
  (`feat(context): build diff-scoped audit context for PR ranges`), branch
  `feat/token-w2-2026-12-13`, base `269fd8b`.
- Scope: deterministic diff-context builder, root/auditor integration, tests,
  prompt-budget/README sync. No models, network or writes to source files.

## Files

- `tools/diff-context.ts` — CLI/builder: `git diff --name-status` + per-file
  `git diff --unified=3`, callers via `git grep`, related tests, repo map,
  `package.json` scripts, explicit limits.
- `test/diff-context.test.ts` — 11 tests on a temp git repo (base/head commits,
  modified/added/deleted/renamed files, caller, related test, unrelated file,
  limits, invalid SHA/range, deterministic output, default out/head, help).
- `test/consistency.test.ts`, `README.md`, `README.ru.md` — shipped count
  `1021 tests / 33 files`; tool documentation.
- `agents/{ru,en}/orchestrator.md`, `docs/{ru,en}/call-mechanics.md`,
  `docs/{ru,en}/root-runbook.md` — PR/range contract: build `context-*.md`
  first, put it in the brief, read it before the repo, fetch files only for
  `not_verified`/`truncated` gaps.
- `docs/{ru,en}/context-efficiency.md` — the diff-scoped pattern and its
  prefix-cache properties.

## CLI / format

```sh
bun tools/diff-context.ts --base <40-hex> [--head <40-hex>|HEAD] \
  [--repo <path>] [--out <path>] [--max-files 40] [--max-bytes 120000] [--dry]
```

- Full 40-hex SHA is checked before use; `git rev-parse --verify <sha>^{commit}`
  and `git merge-base --is-ancestor base head` are required. Invalid repo/SHA/
  range → rc=1 with a message; usage → rc=2.
- Default output: `reports/context-<base12>-<head12>.md` (relative `--out`
  resolves from the repository root; `--out -`/`--dry` print to stdout).
- Sections: stable header (tool/format/repo/base/head/range/changed/diff/
  truncated/scope), changed files, repo map, scripts, related tests, callers,
  `unified=3` hunks, `not_verified`.
- Deterministic order and prefix: no timestamp, random id or absolute path in
  the header. A repeated build is byte-identical (asserted in the test).
- Limits: `--max-files` bounds embedded hunks, `--max-bytes` bounds hunk bytes;
  caller/test/map/script caps are surfaced in `not_verified`. `Truncated`
  reflects any cap.

## Proof

| check | result |
|---|---|
| `bun test ./test/` | 1019 pass, 2 skip, 0 fail; **1021 tests / 33 files** |
| `bunx tsc --noEmit` | rc=0 |
| `bun run lint` | rc=0 (3 pre-existing warnings, 4 infos) |
| `bun tools/kit-verify.ts` | **6/6 ok** (locale, release truth, test, test-count, biome, tsc) |
| `bun tools/diff-context.ts --help` | rc=0, options/exit codes printed |
| `bun eval/w9b.ts --dry --cases merge-intervals` | dry plan printed; no model run |
| self-range `269fd8b..02dd3f8` | 13 files, 75,972 diff bytes, limits 20/200000, `Truncated: no`, `not_verified: none` |
| code range `2584812..9808054` | 8 files, 6,858 diff bytes, callers + related tests present; `Truncated: yes` only because caller hits hit the per-symbol cap |

Prompt budget: caps unchanged and still green. Mandatory sum RU
`2334 + 3330 + 980 = 6644 ≤ 6650`; EN `2294 + 3223 + 907 = 6424`. Per-file caps:
orchestrator ≤2350, call-mechanics ≤3350, process-ready-loop ≤1000.

## not_verified

- Live A/B on a diff-task (cost, recall/FP, input-token delta) was **not run**;
  root builds the fixture and measures it separately.
- Input reduction on a large real repository is not measured; the limits are
  safety bounds, not a benchmark claim.
- Callers are heuristic: exported names + file stem, code files only, generic
  names skipped, 24 symbols max, 6 hits / 8 files per symbol; this is not a
  complete reference graph.
- Submodules, LFS and very large binary diffs are not specifically exercised;
  the tool keeps whatever `git diff` emits for them.
- The temp fixture uses simple paths; argv-safe handling of paths with spaces is
  covered by the CLI design, not by a dedicated test.

## out_of_scope

- W2b model routing and W2c targeted re-audit/stable IDs.
- PR creation, push and merging `origin/main`.
- W1a/W1b reports, PR #10, the `tidy-engine` worktree and `eval/results`.
