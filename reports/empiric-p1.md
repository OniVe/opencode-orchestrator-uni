# Empiric P1 report

- Revision: `b2c2225eb6cb72935564166aadde72c7f5661996`
- Verdict: **ready**
- Finding: N1 NIT (EN/RU parity test checks keys only)

## Evidence

- `bun test ./test/`: 591 pass, 1 skip, 0 fail
- Base `6faeea0`: 583 pass / 1 skip; +8 tests
- hard budget: 199999 no stop, 200000 stop; enabled=false no stop; frozen retry below threshold; sticky; custom 120k
- costPolicy: default 6 warnings, disabled 0, override wins, empty 9, `MAX`/`Max` warn, model preserved
- P1c absent

```json
{
  "schema": "empiric/v1",
  "verdict": "ready",
  "claims_checked": [
    {"claim": "HEAD/tree clean and tests green", "method": "run", "command": "git rev-parse HEAD; bun test ./test/", "rc": 0, "result": "b2c2225; 591 pass/1 skip/0 fail", "verdict": "confirmed"},
    {"claim": "hard budget boundaries and gating", "method": "run", "command": "bun test test/session-budget.test.ts -t hard", "rc": 0, "result": "199999/200000; enabled=false; frozen retry; sticky; custom 120k", "verdict": "confirmed"},
    {"claim": "costPolicy warning matrix", "method": "run", "command": "bun test test/plugin.test.ts -t costPolicy", "rc": 0, "result": "6/0/1/9 warnings; MAX/Max/max; model preserved", "verdict": "confirmed"},
    {"claim": "P1c absent", "method": "source", "command": "grep softPromptTokens/softCostUsd/duplicateToolCalls", "rc": 1, "result": "no matches", "verdict": "confirmed"}
  ],
  "modes_measured": [
    {"operation": "hard budget behavior", "regimes": ["below", "exact 200k", "disabled", "frozen retry", "sticky", "custom 120k"], "best": "0 notes below; 1 note at 200k; retry works", "worst": "advisory note can be ignored", "budget_claim": "default 200k, 0 off", "measured": "tests and probes"}
  ],
  "self_check": [
    {"item": 1, "title": "reproduce", "status": "applied", "note": "full suite + targeted"},
    {"item": 2, "title": "measure", "status": "applied", "note": "591 pass, +8"},
    {"item": 3, "title": "recalculate", "status": "applied", "note": "base 583 +8"},
    {"item": 4, "title": "compare base", "status": "applied", "note": "git archive 6faeea0"},
    {"item": 5, "title": "environment", "status": "applied", "note": "bun 1.4.5"},
    {"item": 6, "title": "primary sources", "status": "applied", "note": "code/tests/docs"},
    {"item": 7, "title": "performance", "status": "applied", "note": "no perf claim"},
    {"item": 8, "title": "extreme options", "status": "applied", "note": "0/custom/MAX"},
    {"item": 9, "title": "unmeasured", "status": "applied", "note": "live host/A-B not run"},
    {"item": 10, "title": "known facts", "status": "applied", "note": "P1a/P1b verified"},
    {"item": 11, "title": "reference", "status": "applied", "note": "P1 code vs docs"},
    {"item": 12, "title": "determinism", "status": "applied", "note": "repeatable"},
    {"item": 13, "title": "input parity", "status": "applied", "note": "config/setup/stats"},
    {"item": 14, "title": "end-to-end", "status": "applied", "note": "context note -> stats"},
    {"item": 15, "title": "unverifiable", "status": "applied", "note": "live host/A-B"},
    {"item": 16, "title": "rc", "status": "applied", "note": "rc=0 checks"},
    {"item": 17, "title": "fuzz", "status": "not_applicable", "note": "no binary oracle"},
    {"item": 18, "title": "tests as object", "status": "applied", "note": "9 mutations; 2 docs-parity survive"},
    {"item": 19, "title": "db without git", "status": "not_applicable", "note": "git available"}
  ],
  "findings": [
    {"id": "N1", "severity": "NIT", "location": "test/translation.test.ts", "mechanism": "parity test compares keys only; both-locale key drop/value drift passes", "evidence": "mut8/mut9 rc=0", "fix": "pin expected keys/values; accepted for P1"}
  ],
  "contract_gaps": [],
  "not_verified": [
    {"item": "live OpenCode host", "why": "mock harness only"},
    {"item": "P1c A/B", "why": "not implemented"},
    {"item": "external consumers", "why": "outside repo"}
  ]
}
```
