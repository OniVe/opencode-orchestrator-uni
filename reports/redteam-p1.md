# Redteam P1 release gate

- Revision: `b2c2225eb6cb72935564166aadde72c7f5661996` (tree `f323a2887f2db9a06089f65897d8ca14b638a0d9`)
- Base: `1bbaf55` (v0.8.0)
- Verdict: **ready**
- Closing list: empty
- NITs accepted: R1–R6

## Verified claims

| Claim | Outcome | Evidence |
|---|---|---|
| P1a hard budget 200k/0-off/one-shot/budgetStop/sticky/no block | confirmed | boundaries 199999/200000, frozen retry, custom 120k, stats |
| P1a gated by sessionGuard.enabled | confirmed | enabled=false at ~212k → no note, budgetStop=false |
| P1a limits.hardPromptTokens | confirmed | custom 120k/150k end-to-end |
| P1b costPolicy defaults/warning-only/case-insensitive/override/disabled/empty/kit-only | confirmed | plugin tests and probes |
| P1b no model override; general/explore host | confirmed | model preserved; unknown kit agent |
| Tests/checks | confirmed | 591 pass/1 skip; typecheck/lint/locales/kit 4/4 |
| P0 not regressed | confirmed | 570/1, 583/1 base; 591/1 head |
| P1c absent | confirmed | no softPromptTokens/softCostUsd/duplicateToolCalls/hardCostUsd/tool.execute.before |
| Docs/plan accurate | partial | main text matches; R3 timing wording, R4 explore matrix |

## NIT findings accepted

- R1: sparse `maxVariantAgents` (`new Array(2)`) can throw in `readCostPolicyOptions` instead of warning+default; JSON cannot express a sparse array.
- R2: default `maxVariantAgents` array is returned by reference; a consumer mutation can pollute `DEFAULT_COST_POLICY`.
- R3: docs say hard note is queued for the "next request"; code adds it to the current `input.system`; retry goes to the next context.
- R4: plan still lists `explore` in the kit matrix; reference treats it as a host agent.
- R5: EN/RU reference parity test compares keys only, not values.
- R6: hard stop is advisory; no tool block (P1a scope, P1c future).

## Coverage gaps

- Live OpenCode host (system note insertion, agent.transform, console.warn visibility).
- A/B of hard-stop cost/quality and costPolicy adherence.
- Host `general`/`explore` model configuration outside kit policy.
- External consumers of new `session_stats` fields.
- Full eval suite / bare `bun test` parse-duration fixtures outside canonical suite.

```json
{
  "schema": "redteam/v1",
  "verdict": "ready",
  "closing_list": [],
  "coverage_gaps": [
    "live OpenCode host lifecycle",
    "A/B hard stop and costPolicy",
    "host general/explore model config outside kit",
    "external consumers of session_stats fields",
    "full eval suite / bare bun test fixtures"
  ],
  "claims_attacked": [
    {"claim": "P1a hard budget behavior", "attack": "boundaries, frozen retry, custom threshold, gating", "outcome": "claim_confirmed", "evidence": "199999/200000; enabled=false; retry; sticky; 120k"},
    {"claim": "P1b costPolicy warning matrix", "attack": "defaults, disabled, empty, override, MAX, host agents", "outcome": "claim_confirmed", "evidence": "6/0/9 warnings; model preserved; general unknown"},
    {"claim": "P0 not regressed; checks green", "attack": "base archives + full suite", "outcome": "claim_confirmed", "evidence": "570/583/591 pass; kit 4/4"},
    {"claim": "P1c absent", "attack": "grep P1c fields and pre-tool hook", "outcome": "claim_confirmed", "evidence": "no softPromptTokens/softCostUsd/duplicateToolCalls/hardCostUsd/tool.execute.before"}
  ],
  "findings": [
    {"id": "R1", "severity": "NIT", "location": "index.ts costPolicy parser", "mechanism": "sparse array can throw in trim()", "evidence": "new Array(2) throws; JSON cannot express sparse", "fix": "accept"},
    {"id": "R2", "severity": "NIT", "location": "index.ts DEFAULT_COST_POLICY", "mechanism": "default array returned by reference", "evidence": "push pollutes default", "fix": "accept"},
    {"id": "R3", "severity": "NIT", "location": "reference docs", "mechanism": "next request vs current input.system wording", "evidence": "first context gets note", "fix": "accept"},
    {"id": "R4", "severity": "NIT", "location": "plan P1b matrix", "mechanism": "explore listed as kit", "evidence": "reference treats host", "fix": "accept"},
    {"id": "R5", "severity": "NIT", "location": "translation parity test", "mechanism": "keys only, not values", "evidence": "value drift passes", "fix": "accept"},
    {"id": "R6", "severity": "NIT", "location": "hard stop", "mechanism": "advisory note, no tool block", "evidence": "no tool.execute.before", "fix": "P1c"}
  ],
  "not_verified": [
    {"item": "live OpenCode host", "why": "mock harness only"},
    {"item": "A/B cost/quality", "why": "not run"},
    {"item": "external consumers", "why": "outside repo"}
  ]
}
```
