# Fact-check P0

- Audited revision: `65046a71ba6d06c84b2e4bc051b3ca3692fa457a`; final HEAD after redteam fixes: `0239e8a5dc5eb5bdd2299113a92c19ead7d000dc` (tree `a8825ea68e91c655f3a56a6437ae41accddb7661`)
- Base: `43278e1` (`v0.7.0-2-g43278e1`)
- Verdict: **ok / ready**

| Claim | Status | Evidence |
|---|---|---|
| `af5baaa` is a descendant of `43278e1`; 7 P0 commits on `main` | actual | `git log --oneline 43278e1..HEAD` → `af5baaa, 4154394, 1e0f893, f88eb38, 7f02312, 65046a7, 0239e8a` |
| Tracked code worktree clean; audit reports modified/untracked pending commit; no push | actual | `git status -sb` → `## main...origin/main [ahead 7]` plus `M reports/*`, `?? reports/redteam-p0.md`; `git rev-parse origin/main` → `43278e1` |
| P0 V2 usage exists: `session.step.ended/failed`, `session.usage.updated`, terminal bounded `session.get`, V1 `message.updated` | actual | `lib/session-budget.ts` event branches; tests `session.step.ended`, `session.usage.updated`, `boundedSessionGet` |
| cold-miss: cache.read presence, cache.write in fresh/prompt, 130k/20k/150k, one-shot note + journal | actual | `DEFAULT_COST_GUARD` = 130000/20000/150000; `isColdMiss`; `cost-note` in `lib/event-journal.ts` |
| `sessions`/`session_stats` contract includes usage/source/partial/totals | actual | `lib/tools.ts` `sessionSummary`, `sessionTotals`; `session_stats` `counters.usage`, `limits.costGuard` |
| P1/P2 not implemented | actual | grep `hardPromptTokens`, `costPolicy`, `largeReads`, `cost_stats` → only plan/docs |
| Canonical checks green | actual | `bun run test` 570 pass / 1 skip / 0 fail; `typecheck` 0; `lint` 0 (2 pre-existing warnings); `check:locales` 16/16; `kit-verify` 4/4 |
| No real LLM calls from cost code | actual | `grep "session.prompt|session.generate" lib/session-budget.ts` → none |

## Fact-check block

- Live V2 SSE was checked by the empiric role: `session.step.ended` / `session.usage.updated`, no `message.updated`; HEAD plugin itself was not loaded into the running 0.7.0 server (coverage gap, not hidden).
- Bare `bun test` still discovers deliberately failing `eval/cases/parse-duration` fixtures (17 fail); canonical `bun run test` is the repo suite.

```json
{
  "schema": "factcheck/v1",
  "verdict": "ok",
  "claims": [
    {
      "claim": "P0 code at 0239e8a implements V2 usage, cold-miss, sessions/session_stats",
      "status": "actual",
      "evidence": "bun run test: 570 pass/1 skip/0 fail; grep session.step.ended/session.usage.updated/boundedSessionGet; lib/tools.ts sessions",
      "source": "code"
    },
    {
      "claim": "No push was made; origin/main is base 43278e1",
      "status": "actual",
      "evidence": "git rev-parse origin/main -> 43278e1; git status -sb -> ahead 7",
      "source": "git"
    },
    {
      "claim": "P1/P2 are not implemented or claimed",
      "status": "actual",
      "evidence": "grep hardPromptTokens/costPolicy/budgetStop/cost_stats -> only plan/docs",
      "source": "code"
    },
    {
      "claim": "Canonical checks are green",
      "status": "actual",
      "evidence": "bun run test 570 pass; typecheck 0; lint 0; check:locales 16/16; kit-verify 4/4",
      "source": "code"
    }
  ],
  "promises": [
    {
      "promise": "P0 only; P1/P2 remain future work",
      "origin": "doc",
      "status": "implemented",
      "evidence": "docs/planning/plan-cost-optimization-2026-12-03.md P1/P2 sections; no P1/P2 code"
    }
  ]
}
```
