# Factcheck — final release candidate X5 (0.19.0)

- Session: `ses_d6856228affeRpUY4HFdOlh7UK`
- Final revision checked: `15e685b48288e28305f03e1938f1728ac4ba1639` (tree `51228955c2f40663548beb4403c71d0fc610f755`), code commit `84c73d62158da2f72a984aa86e246f6e449ee99b` (tree `36db7d463f8ba7df2f406dade89495451dcef2b0`, parent `df121e1`), branch `fix/release-mode-5`, base `b11234b4578f63f5b6bfb40f2344e4daafb61225` (`v0.18.0`, `origin/main`), not pushed (ahead 9).
- Clean git archive HEAD snapshot: `6ba2918356a69635752510aabd6e898cc58be31e3985d7cd50a84ce2f2177117` (503 files; excludes gitignored `eval/results`; earlier working-tree aggregates X4/final had 10 ignored `eval/results/*`, 513 files — R3 disclosure in case/summary/redteam).
- Verdict: **ok** — delta X5 matches claims; R1/R2/R3/R4 closed; gates not blocked by factcheck. NIT: historical plan line 11 retains 1175/1173 (superseded by line 12 with 1184/1182).

```json
{
  "schema": "factcheck/v1",
  "verdict": "ok",
  "claims": [
    {
      "claim": "HEAD = 15e685b48288e28305f03e1938f1728ac4ba1639 (tree 51228955...), ветка fix/release-mode-5, код-коммит 84c73d6 (tree 36db7d46..., родитель df121e1), база b11234b = v0.18.0 = origin/main; не запушено (ahead 9)",
      "status": "actual",
      "evidence": "git rev-parse HEAD=15e685b..., HEAD^{tree}=51228955...; git log 15e685b -> 84c73d6 -> df121e1 -> 6f28159 -> ... -> b11234b; git ls-remote origin refs/heads/main refs/tags/v0.18.0 -> b11234b4...; rev-list --count b11234b..HEAD=9; HEAD меняет только docs/planning; reports/ в коммитах нет (13 untracked audit-файлов)",
      "source": "git"
    },
    {
      "claim": "Delta df121e1..84c73d6 = 8 files (+412/-24)",
      "status": "actual",
      "evidence": "git show --stat 84c73d6: 8 files changed, 412 insertions(+), 24 deletions(-) (CHANGELOG, README x2, gui/init.js, lib/commands.ts, consistency, plugin-mode.test.ts, plugin.test.ts)",
      "source": "git"
    },
    {
      "claim": "Clean git archive HEAD snapshot = 6ba2918356a69635752510aabd6e898cc58be31e3985d7cd50a84ce2f2177117, 503 files",
      "status": "actual",
      "evidence": "git archive HEAD | tar -x temp; snapshotTree(temp) -> 6ba29183.../503 exact; R3 disclosure in case:14/summary:4/risks, earlier working-tree aggregates include 10 gitignored eval/results (513 files)",
      "source": "code"
    },
    {
      "claim": "bun test ./test/ -> 1184 tests / 40 files (1182 pass, 2 skip, 0 fail); kit-verify 6/6; pack-smoke OK; release-truth OK",
      "status": "actual",
      "evidence": "bun test ./test/ -> 1182 pass, 2 skip, 0 fail, 6174 expect(), 1184 tests/40 files; kit-verify 6/6; pack-smoke OK (GUI payload OK); release-truth OK (v0.18.0, head)",
      "source": "code"
    },
    {
      "claim": "R1 closed: Composer.Submitted uses task.wait(0.5) per contract 1.22; tests with contract task",
      "status": "actual",
      "evidence": "gui/init.js:551-552 `await task.wait(0.5)` + fallback setTimeout 500; test/plugin-mode.test.ts:2400 waits=[0.5], delays=[], deferred reload/error; :2460 fallback",
      "source": "code"
    },
    {
      "claim": "R2 closed: bounded session.synthetic and journal.append for all commands; warn/swallow timeout; 7 tests",
      "status": "actual",
      "evidence": "lib/commands.ts:99-152 notifyMode+appendCommandFact boundedWait; :306-425 all 4 commands; test/plugin.test.ts:2227+ 7 tests (hung synthetic, hung storage get/set success/fail-closed, handoff, spec); delta 1175->1184 = +2 R1 +7 R2",
      "source": "code"
    },
    {
      "claim": "R4 closed: CHANGELOG.md:30 truthful scope of live smoke",
      "status": "actual",
      "evidence": "CHANGELOG.md:30: layer counts unit/integration; live tools/live-mode-smoke.ts covers /api/command names, nine kit agent ids, mode states, getTeam states; old false phrase grep empty",
      "source": "docs"
    },
    {
      "claim": "R3 closed: reports disclose gitignored eval/results and clean aggregate 6ba29183.../503",
      "status": "actual",
      "evidence": "reports/case-release-mode.md:14; reports/summary-release-mode.md:4; reports/risks-release-mode.md R3; reports/redteam-release-mode.md; factcheck reproduced 6ba29183.../503 from git archive HEAD",
      "source": "docs"
    },
    {
      "claim": "Docs/README/reference/plan consistent at 1184/1182; docs commit 15e685b updates plan",
      "status": "actual",
      "evidence": "README.md:420, README.ru.md:432 1184/40 (1182 pass, 2 skip); test/consistency.test.ts:335 SHIPPED_TEST_COUNT=1184; docs/planning:12 1184 + round 5 + redteam/meta; historical plan:11 1175 (NIT, superseded)",
      "source": "docs"
    },
    {
      "claim": "Release config breaking pre-1.0 -> minor; release workflow with release-truth; gui/plugin.toml capability/contract unchanged; locales 46/46",
      "status": "actual",
      "evidence": "release.config.cjs:24; .github/workflows/release.yml; gui/plugin.toml contract 1.22/capabilities [server-rpc]/version 1.1.0; locales en/ru 46/46; package.json 0.18.0",
      "source": "code"
    },
    {
      "claim": "Live smoke code unchanged since df121e1; factcheck did not rerun it (opencode not in PATH)",
      "status": "actual",
      "evidence": "git diff df121e1..HEAD -- tools/ empty; opencode --version command not found; green runs recorded by root/redteam on OpenCode 2.6.6 and 2.5.1",
      "source": "code"
    },
    {
      "claim": "Historical plan line 11 retains 1175/1173 (same date), superseded by line 12 (1184/1182)",
      "status": "stale",
      "evidence": "docs/planning/plan-improvements-2026-12-09.md:11 '1175 в 40 файлах (1173 pass, 2 skip)'; line 12 final 1184; NIT only, not a blocker",
      "source": "docs"
    }
  ],
  "promises": [
    {
      "promise": "R1: Composer.Submitted deferred reload uses task.wait(0.5) with 500ms setTimeout fallback; contract task test",
      "origin": "doc",
      "status": "implemented",
      "evidence": "gui/init.js:551-552; test/plugin-mode.test.ts:2400-2478",
      "source": "code"
    },
    {
      "promise": "R2: bounded synthetic and journal append for commands with warn/swallow timeout; 7 tests",
      "origin": "doc",
      "status": "implemented",
      "evidence": "lib/commands.ts:99-152,240-244,306-425; test/plugin.test.ts:2227-2470; redteam probes uni-probe5/uni-probe3 resolved/rejected within bound",
      "source": "code"
    },
    {
      "promise": "R4: CHANGELOG live-smoke scope factual; R3: audit reports clean aggregate/disclosure",
      "origin": "CHANGELOG",
      "status": "implemented",
      "evidence": "CHANGELOG.md:30; reports/case-release-mode.md:14; summary:4; redteam report R5/R6",
      "source": "docs"
    },
    {
      "promise": "Release config breaking pre-1.0 -> minor (0.19.0); release workflow with release-truth",
      "origin": "doc",
      "status": "implemented",
      "evidence": "release.config.cjs:24; .github/workflows/release.yml; release-truth OK (v0.18.0, head)",
      "source": "code"
    }
  ]
}
```
