# Fact-check P1a/P1b

- Revision: `b2c2225eb6cb72935564166aadde72c7f5661996` (tree `f323a2887f2db9a06089f65897d8ca14b638a0d9`)
- Base: `1bbaf55` (v0.8.0); commits `03817b5`, `6faeea0`, `b2c2225`; worktree clean, ahead 3
- Verdict: **ok**

| Claim | Status | Evidence |
|---|---|---|
| P1a hard budget exists | actual | `DEFAULT_SESSION_GUARD.hardPromptTokens=200000`; `budgetStop`; `limits.hardPromptTokens`; tests |
| One-shot note + handoff, no tool block | actual | `hardStopText`; no `tool.execute.before`; no tool stop |
| Gated by `sessionGuard.enabled` | actual | `if (config.session.enabled)` around hard block; docs 6faeea0 |
| P1b `costPolicy` warning-only | actual | `readCostPolicyOptions`, `warnCostPolicy`; no model writes; case-insensitive max |
| P1c absent | actual | grep `softPromptTokens|softCostUsd|duplicateToolCalls` → none |
| Tests 591 pass / 1 skip | actual | `bun test ./test/` rc=0 |
| typecheck/lint/locales/kit | actual | rc=0; 16/16; 4/4 |
| Docs/plan accurate | actual | plan default on/200k; EN/RU reference and session-discipline snippets match |

```json
{
  "schema": "factcheck/v1",
  "verdict": "ok",
  "claims": [
    {"claim": "P1a hardPromptTokens default 200k, 0 off", "status": "actual", "evidence": "lib/session-budget.ts DEFAULT_SESSION_GUARD; tests", "source": "code"},
    {"claim": "P1a one-shot hard note, budgetStop, no tool block", "status": "actual", "evidence": "lib/session-budget.ts hardStopText/context; tests", "source": "code"},
    {"claim": "P1b costPolicy warning-only, default allowlist, no override", "status": "actual", "evidence": "index.ts readCostPolicyOptions/warnCostPolicy; tests", "source": "code"},
    {"claim": "P1c absent", "status": "actual", "evidence": "grep softPromptTokens/softCostUsd/duplicateToolCalls -> none", "source": "code"},
    {"claim": "591 pass / 1 skip; typecheck/lint/locales/kit 4/4", "status": "actual", "evidence": "bun run test; typecheck; lint; check:locales; kit-verify", "source": "code"},
    {"claim": "Docs/plan accurate for P1a/P1b", "status": "actual", "evidence": "docs/en|ru/reference.md; session-discipline; plan phase/risk/file map", "source": "docs"}
  ],
  "promises": [
    {"promise": "P1a/P1b implemented; P1c remains future", "origin": "doc", "status": "implemented", "evidence": "git diff 1bbaf55..HEAD; plan P1c not marked implemented"}
  ]
}
```
