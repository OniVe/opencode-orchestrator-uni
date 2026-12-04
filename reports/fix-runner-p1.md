# Fix-runner P1 report

- Final commit: `b2c2225eb6cb72935564166aadde72c7f5661996` (`test: pin P1 hard budget and cost policy`)
- Feature: `03817b5`; docs gating: `6faeea0`; base `1bbaf55` (v0.8.0)
- Scope: P1a/P1b only; P1c untouched; no push

```json
{
  "schema": "fix-runner/v1",
  "round": "p1a-p1b",
  "commit": "b2c2225eb6cb72935564166aadde72c7f5661996",
  "workspace": {"branch": "main", "worktree": "E:\\projects\\ai\\opencode-orchestrator-uni", "base_commit": "1bbaf55"},
  "results": [
    {
      "id": "P1a-hard-budget",
      "status": "closed",
      "change": "hardPromptTokens default 200k, 0 off, one-shot hard note, budgetStop sticky, limits.hardPromptTokens, gated by sessionGuard.enabled, no tool block/history cut",
      "before": "no hard budget",
      "after": "note and budgetStop implemented",
      "proof": "tests: enabled=false, exact 200k, frozen retry below threshold, sticky, custom 120k; mutations fail",
      "stand": "base 1bbaf55, after b2c2225; rc=0; kit 4/4",
      "tests": "591 pass/1 skip"
    },
    {
      "id": "P1b-cost-policy",
      "status": "closed",
      "change": "options.costPolicy warning-only; default allowlist orchestrator/arbiter/redteam; case-insensitive max; no override; kit agents only",
      "before": "no cost policy",
      "after": "warnings at setup; disabled/empty/override tested",
      "proof": "plugin tests; mutation warning gate fails",
      "stand": "base 1bbaf55, after b2c2225; rc=0",
      "tests": "6 costPolicy tests pass"
    },
    {
      "id": "P1-test-grid-docs",
      "status": "closed",
      "change": "pin F1-F6/M1-M3: gating, boundary, retry, sticky, custom, no-override, EN parity; plan/docs updated",
      "before": "test gaps and stale plan",
      "after": "witnesses and docs aligned",
      "proof": "9 mutations; 2 docs-parity NIT remain",
      "stand": "base 6faeea0, after b2c2225; rc=0",
      "tests": "591 pass/1 skip; kit 4/4"
    }
  ],
  "out_of_scope": [
    {"note": "P1c audit v2 not implemented", "why_suspicious": "separate phase"},
    {"note": "hard note is advisory; no tool block", "why_suspicious": "P1a scope"},
    {"note": "costPolicy cannot see host agent config", "why_suspicious": "plugin sees only own options"},
    {"note": "eval parse-duration fixtures fail under bare bun test", "why_suspicious": "canonical suite is bun run test"}
  ]
}
```
