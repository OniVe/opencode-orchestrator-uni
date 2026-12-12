# fix-runner — PR #10 harness fixes

```json
{
  "schema": "fix-runner/v1",
  "round": "pr10-harness",
  "commit": "9cf892f702547d272ce95083de4fb22ae593f3fa",
  "workspace": {
    "branch": "w9b-benchmark",
    "worktree": "C:/Users/OniVe/.local/share/opencode/worktree/6d2f9a/tidy-engine",
    "base_commit": "3c1531f5d1022f53634efbf23c5e50021b7e666b"
  },
  "results": [
    {
      "id": "M1",
      "status": "closed",
      "change": "eval/sandbox.ts: sandboxEnvironment drops OPENCODE_CONFIG, OPENCODE_CONFIG_CONTENT, OPENCODE_CLI_CONFIG_CONTENT, OPENCODE_CONFIG_PROJECT_DISABLE, DISABLE_PROJECT_CONFIG; OPENCODE_CONFIG_DIR stays sandbox",
      "before": "sandboxEnvironment with base env kept ambient config keys; baseline {plugins:[]} loaded plugin agents",
      "after": "five keys removed; debug agents with sanitized env shows only built-ins; test 'drops ambient config' passes",
      "proof": "bun test ./test/eval-sandbox.test.ts -t 'drops ambient config' -> 1 pass; rollback delete-loop -> 1 fail; restore -> 1 pass",
      "stand": "baseline kit-verify 6/6 -> after 6/6",
      "tests": "bun test ./test/ -> 1010/32, 1008 pass, 2 skip, 0 fail"
    },
    {
      "id": "M2",
      "status": "closed",
      "change": "eval/run.ts and eval/w9b.ts: run-id = 40-char prefix + 8-hex sha256(raw tag); mkdir without recursive, EEXIST abort",
      "before": "long empiric/invariant, s1/s2, defect/clean tags collided in one second",
      "after": "39/39 unique run-ids; two dry-runs same second -> different results/sandbox; EEXIST abort",
      "proof": "bun test ./test/w9b.test.ts -t 'long and non-ASCII' -> pass; rollback hash -> fail; parallel dry-runs -> different paths rc=0",
      "stand": "baseline 6/6 -> after 6/6",
      "tests": "bun test ./test/ -> 0 fail"
    },
    {
      "id": "M3",
      "status": "closed",
      "change": "eval/run.ts reportValid=false on timeout/exit!=0; eval/w9b.ts KitRecord carries timedOut/exitCode/error/validationCode/sessionID; kitCellMetrics strict",
      "before": "synthetic run.json reportValid=true,timedOut=true,exitCode=1 -> kitCellMetrics valid=true; fields lost",
      "after": "synthetic timedOut/exit/error -> invalid; normal exit0 -> valid; baseline symmetric",
      "proof": "bun test ./test/w9b.test.ts -t 'kit cell validity' -> pass; rollback -> Expected false/Received true; restore -> pass",
      "stand": "baseline 6/6 -> after 6/6",
      "tests": "bun test ./test/ -> 0 fail"
    },
    {
      "id": "MINOR",
      "status": "closed",
      "change": "outer timeout x cases; per-role remaining budget; null cost preserved; invalid cells excluded from totals; H0 baseline>0/planned; unknown severity null; recompute latest filter; boundary tests H1/H2/H3",
      "before": "cases-all timeout too short; 2x budget; null cost->0; invalid totals; H0 pass with 0 runs; unknown severity FP=0; recompute W9b dir; thresholds untested",
      "after": "formula x cases; role budget remaining; null costKnown; valid-only totals; H0 fail zero/partial; severity null; recompute run.json filter; mutants caught",
      "proof": "targeted tests in test/w9b.test.ts pass; rollbacks fail; full suite 1010/32 0 fail; kit-verify 6/6",
      "stand": "baseline 6/6 -> after 6/6",
      "tests": "1010 tests / 32 files, 1008 pass, 2 skip, 0 fail"
    }
  ],
  "proof": [
    "bun test ./test/ -> 1010/32, 0 fail",
    "bunx tsc --noEmit -> rc=0",
    "bun run lint -> rc=0 (3 pre-existing warnings)",
    "bun tools/kit-verify.ts -> 6/6 ok"
  ],
  "not_verified": [
    "live model runs and real timeout/EEXIST end-to-end",
    "Windows CI on the fix commit locally"
  ],
  "out_of_scope": [
    {"note": "eval/run.ts ambient EVAL_PLUGIN_PATH pinning", "why_suspicious": "Accepted NIT; not in the fix list."},
    {"note": "short mixed-tag fail-closed", "why_suspicious": "Accepted NIT; EEXIST prevents mixing."}
  ]
}
```
