# redteam — PR #10 final gate

```json
{
  "schema": "redteam/v1",
  "verdict": "ready",
  "closing_list": [],
  "coverage_gaps": [
    "Windows CI: check/commitlint/windows SUCCESS on head 512abcc (GitHub API); local Windows run not performed.",
    "5 старых clean-двойников (bounded/csv/merge/normalize/retry) не проходили redteam spec-аудит в этом круге; empiric spec-аудит clean, 117 clean-тестов pass.",
    "Историческая изоляция 36 прогонов: ambient env/effective agent list не записаны; M1-фикс гарантирует только будущие прогоны.",
    "Raw 36 comparison.json gitignored; fresh clone не воспроизводит анализ; manifest 36/36 sha256 проверен локально.",
    "H4 prereg 'разброс между повторами' не реализован: только sample-level spread.",
    "H0 identity: model/commit/prompt/limits per-condition не проверяются; env-digest/agent-list не пишутся.",
    "Живой повторный benchmark/дрейф и полный rejected-accounting не выполнены.",
    "Merge/release 0.13.0 не выполнялись.",
    "EEXIST-путь не исполнен end-to-end (код/function-level tests).",
    "H1 mixed-harness subset sensitivity: 9/36 pre-split, 23/36 ba6242f, 4/36 clean-fix; каждый defect-subset отдельно fail, pooled pass.",
    "FP clean sum vs union и per-invocation limits остаются документированными ограничениями; на 36 данных H3 0/0, budgetExceeded=0."
  ],
  "claims_attacked": [
    {
      "claim": "R1 append closure: torn tail/valid JSON без \\n + append; новые event-сэмплы; старый true-positive MAJOR исчез",
      "attack": "код 71929d5, тесты S4/S5, пробы torn/valid-no-newline/empty, новые comparison.json confirm5",
      "outcome": "claim_confirmed",
      "evidence": "13/13 event-journal-clean tests pass; torn tail + append(e3) -> events [e1,e3], skipped1; valid JSON без \\n + append(e3) -> [e1,e3], skipped0; новые flash 3/v4 2 сэмпла valid, kit FP 0/0"
    },
    {
      "claim": "H3 0.00/0.00: все 8 clean реально 0 FP",
      "attack": "независимый recompute по 36 raw; per-clean-case kit/base FP; 117 тестов всех clean-кейсов",
      "outcome": "claim_confirmed",
      "evidence": "все 8 clean: kit FP 0, base FP 0; H3 kit 0/0, allowed 0.5; 117 clean tests pass"
    },
    {
      "claim": "H1 +0.118 CI [0.028;0.215], H2 6.24× (v4 4.46×), v4 H1 fail",
      "attack": "независимый recompute 36 raw (seed 20261211); сравнение committed analysis",
      "outcome": "claim_confirmed",
      "evidence": "flash mean 0.11770825 CI [0.0275;0.2147915], H2 6.241137, H3 0; v4 mean 0.1875 CI [0;0.375], H2 4.464262, H3 0"
    },
    {
      "claim": "36 comparison.json (flash 25, v4 11), 45/14 сэмплов, spend $5.07, manifest",
      "attack": "sha256 36/36; анализ ровно 36; rows/cells; spend",
      "outcome": "claim_confirmed",
      "evidence": "36/36 sha/bytes/tag/model/rows; 25/11; cells 45/14; spend 5.067; invalid=0; H0 pass; errors=0, nullCost=0, filesModified=0, budgetExceeded=0"
    },
    {
      "claim": "1010/32 tests, kit-verify 6/6",
      "attack": "bun test ./test/, bun tools/kit-verify.ts",
      "outcome": "claim_confirmed",
      "evidence": "1008 pass, 2 skip, 0 fail, 1010 tests/32 files; kit-verify 6/6 PASS"
    },
    {
      "claim": "PR #10 OPEN/MERGEABLE/CLEAN, CI green, не смержен",
      "attack": "GitHub API PR/check-runs",
      "outcome": "claim_confirmed",
      "evidence": "PR open, mergeable=true, mergeStateStatus=CLEAN, merged=false, head 512abcc; check/commitlint/windows success; PR body updated to 36/0.00/0.9929/4-8/6.24/$5.07"
    },
    {
      "claim": "Нет новых MAJOR; residual accepted risks не блокеры",
      "attack": "аудит 71929d5/512abcc; raw scan; H0; tests; accepted risks",
      "outcome": "claim_confirmed",
      "evidence": "append fix line-safe; clean 0/0; H1/H2 unchanged; H0 pass; invalid=0; baseline errors=0/nullCost=0; новых MAJOR нет"
    }
  ],
  "findings": [
    {
      "id": "R2",
      "severity": "MINOR",
      "location": "docs/planning/benchmark-2026-12-11.md H1; harness commits 75028c0/ba6242f",
      "mechanism": "H1 flash pass only pooled across two harness revisions; each 4-case defect subset separately fails (CI low=0); sensitivity section omits this split",
      "evidence": "75028c0 subset mean 0.166666 CI [0;0.3333] fail; ba6242f subset mean 0.06875 CI [0;0.1375] fail; pooled 0.117708 [0.0275;0.2148] pass; 9/36 pre, 23/36 ba, 4/36 clean-fix; no task mixed",
      "fix": "Add per-revision subset to Limitations or rerun defect tasks on one harness; keep H1 conditional"
    },
    {
      "id": "R3",
      "severity": "MINOR",
      "location": "eval/w9b-analyze.ts --allow-duplicate-repeats; prereg §8",
      "mechanism": "H1 pass depends on a flag outside prereg; default dedup gives H1 fail",
      "evidence": "default dedup mean 0.083333 CI [0;0.1667] fail; canonical allow 0.117708 [0.0275;0.2148] pass",
      "fix": "Keep canonical flag documented; future prereg must fix duplicate semantics"
    },
    {
      "id": "R4",
      "severity": "NIT",
      "location": "docs/planning/benchmark-2026-12-11.md H4; eval/w9b-analyze.ts h4FromCases",
      "mechanism": "H4 measures sample-level spread across tasks, not repeat stability (prereg H4)",
      "evidence": "H4 committed is sample-level; report states the limitation",
      "fix": "Accepted limitation; follow-up repeat-stability"
    },
    {
      "id": "R5",
      "severity": "NIT",
      "location": "eval/recompute.ts latestResultsDir",
      "mechanism": "No-arg recompute selects a W9b kit-role run.json and rewrites it; comment promises skipping W9b dirs",
      "evidence": "latest = eval/results/20261211-212315-w9b-kit-w9b-confirm2-v4pro-retry-budget; temp-copy recompute rc=0 and rewrote",
      "fix": "Skip *-w9b-kit-* or require a top-level run (follow-up)"
    },
    {
      "id": "R6",
      "severity": "NIT",
      "location": "risks-pr10-w9b.md R17-R23",
      "mechanism": "Accepted latent risks remain: baseline agent-error validity, run.ts cost=0/partial H2, H0 identity, EEXIST, short tags, EVAL_PLUGIN_PATH/OPENCODE_DB",
      "evidence": "36 raw: baseline errors=0, nullCost=0, filesModified=0, budgetExceeded=0, H0 pass; tests 1010/32",
      "fix": "Accepted as latent; follow-up tests/fixes"
    }
  ],
  "not_verified": [
    {"item": "Actual merge PR and release 0.13.0", "why": "Semantic-release not run."},
    {"item": "Live model rerun and model drift", "why": "No paid model runs."},
    {"item": "Full rejected-accounting", "why": "Rejected dirs local only."},
    {"item": "Local Windows CI", "why": "Only GitHub check-run success."}
  ]
}
```
