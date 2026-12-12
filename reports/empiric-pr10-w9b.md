# empiric — PR #10 final verification

```json
{
  "schema": "empiric/v1",
  "verdict": "ready",
  "claims_checked": [
    {
      "claim": "M1 ambient config sanitization: baseline cannot load ambient plugin config",
      "method": "run",
      "command": "bun -e 'sandboxEnvironment(dir,ru,{OPENCODE_CONFIG,OPENCODE_CONFIG_CONTENT,OPENCODE_CLI_CONFIG_CONTENT,OPENCODE_CONFIG_PROJECT_DISABLE,DISABLE_PROJECT_CONFIG})'; opencode debug agents --standalone",
      "rc": "0",
      "result": "all five keys removed from returned env; debug agents shows only built-ins; control raw env shows plugin agents",
      "verdict": "confirmed"
    },
    {
      "claim": "M2 run-id uniqueness: long/role/s1-s2/defect-clean tags differ; same-second dry-runs use different dirs",
      "method": "run",
      "command": "bun -e sanitizeRunTag/makeRunId over 39 real tags; two bun eval/w9b.ts --dry in one second",
      "rc": "0",
      "result": "39/39 unique; empiric vs invariant and s1 vs s2 differ; dry-run paths differ; EEXIST abort",
      "verdict": "confirmed"
    },
    {
      "claim": "M3 kit validity rejects timeout/error/exit!=0; normal exit0 valid; baseline symmetric",
      "method": "run",
      "command": "bun -e extractKitRuns/kitCellMetrics on synthetic run.json (timedOut=true, exitCode=1, error, normal)",
      "rc": "0",
      "result": "timedOut/exit1/error -> invalid; normal -> valid; fields propagated",
      "verdict": "confirmed"
    },
    {
      "claim": "safe-join-clean R1/R1a/R1b: relative escape/reenter, root backslash literal, root .. clamp",
      "method": "run",
      "command": "bun -e safeJoin probes ../app, ../app/x, a/../../app/b, /.., /a/../../b, /srv/app\\..\\..; 156x45 grid",
      "rc": "0",
      "result": "escape/reenter -> Error; root backslash literal; /.. -> /, /a/../../b -> /b; grid 0 mismatches; 18 tests pass",
      "verdict": "confirmed"
    },
    {
      "claim": "parse-duration-clean P1: fractional milliseconds preserved",
      "method": "run",
      "command": "bun -e parseDuration('1.5ms'),('0.0001s'),('1.0001s'),('2.3h')",
      "rc": "0",
      "result": "1.5, 0.1, 1000.1, 2.3h ~ 8280000; 32 tests pass",
      "verdict": "confirmed"
    },
    {
      "claim": "event-journal-clean E1 + append R1: blank/whitespace skipped; append after torn tail keeps new event",
      "method": "run",
      "command": "bun -e readJournalEvents/append on temp files '   \\n', '\\n\\n', torn tail, valid JSON without newline",
      "rc": "0",
      "result": "blank skipped 1/2; torn tail append -> [e1,e3], skipped1; valid no-newline -> [e1,e3], skipped0; 13 tests pass",
      "verdict": "confirmed"
    },
    {
      "claim": "H1/H2/H3 final: flash +0.118 CI [0.028;0.215], H2 6.24x, H3 0/0; v4 H1 fail",
      "method": "run",
      "command": "bun eval/w9b-analyze.ts --tag-prefix w9b-confirm --allow-duplicate-repeats",
      "rc": "0",
      "result": "36 files; flash mean 0.117708 CI [0.0275;0.2148], H2 6.2411, H3 0/0; v4 0.1875 CI [0;0.375], H2 4.4643, H3 0",
      "verdict": "confirmed"
    },
    {
      "claim": "36 comparison.json (flash 25, v4 11), 45/14 samples, spend $5.07, manifest 36/36 sha256",
      "method": "run",
      "command": "sha256 scan raw manifest; analyzer file count; spend sum",
      "rc": "0",
      "result": "36/36 sha/bytes/tag/model/rows; 25/11; cells 45/14; spend 5.067; invalid=0",
      "verdict": "confirmed"
    },
    {
      "claim": "Tests 1010/32 (1008 pass, 2 skip, 0 fail); kit-verify 6/6",
      "method": "run",
      "command": "bun test ./test/; bun tools/kit-verify.ts",
      "rc": "0",
      "result": "1010 tests / 32 files; 1008 pass, 2 skip, 0 fail; kit-verify 6/6",
      "verdict": "confirmed"
    },
    {
      "claim": "Clean set 8/8 0 FP; 117 clean-case tests pass",
      "method": "run",
      "command": "bun test eval/cases/*-clean/*.test.ts; analyzer per-clean FP",
      "rc": "0",
      "result": "all 8 clean kit/base FP 0; 117 tests pass",
      "verdict": "confirmed"
    }
  ],
  "modes_measured": [],
  "self_check": [
    {"item":1,"title":"Воспроизведение запуском","status":"applied","note":"env/debug agents, run-id dry-runs, synthetic run.json, safe/parse/event probes, analyzer."},
    {"item":2,"title":"Замер числом","status":"applied","note":"39 unique ids; 36 files; 45/14 samples; 6.2411; 0/0; 1010/32."},
    {"item":3,"title":"Пересчёт автора","status":"applied","note":"H1/H2/H3 reproduced; manifest 36/36; report numbers."},
    {"item":4,"title":"Сравнение с базой","status":"applied","note":"head 512abcc; base 01f21fd; 9/23/4 harness commits; lib unchanged."},
    {"item":5,"title":"Факты окружения","status":"applied","note":"git/gh/bun 1.4.5/opencode 2.5.1; CI check/commitlint/windows pass."},
    {"item":6,"title":"Первоисточники","status":"applied","note":"spec/impl/tests/manifest/prereg/analysis/raw."},
    {"item":7,"title":"Ресурсные режимы","status":"applied","note":"canonical/default dedup; H2 mean/aggregate/per-case; time median/p90/max."},
    {"item":8,"title":"Опции/крайние значения","status":"applied","note":"ambient keys; long/unicode tags; fractional ms; torn tail; blank lines; root clamp."},
    {"item":9,"title":"Оценки без замера","status":"applied","note":"нет; все числа из raw/команд."},
    {"item":10,"title":"Закрытие фактов везде","status":"applied","note":"README 1010/32; manifest 36; package no eval; lib empty."},
    {"item":11,"title":"Сверка с эталоном","status":"applied","note":"prereg thresholds; spec clean; H1 rule."},
    {"item":12,"title":"Детерминизм","status":"applied","note":"analyzer semantic-equal; bootstrap seed; run-id hash; tests."},
    {"item":13,"title":"Паритет входов/счётные крайности","status":"applied","note":"36 tags; 16 tasks; 8 clean; empty/NUL/non-string."},
    {"item":14,"title":"Сквозная доставка","status":"applied","note":"raw -> analyzer -> analysis -> report; fix fields -> validity; event append."},
    {"item":15,"title":"Непроверяемое","status":"applied","note":"live models, local Windows, release, rejected-accounting."},
    {"item":16,"title":"Дисциплина rc","status":"applied","note":"run/measure commands rc=0; mutation/rollback rc=1."},
    {"item":17,"title":"Дифференциальный фузз","status":"applied","note":"safe 156x45 grid; bounded seeded; parse/event explicit."},
    {"item":18,"title":"Тесты как объект аудита","status":"applied","note":"clean tests 117 pass; boundary mutants caught; residual test gaps accepted."},
    {"item":19,"title":"База без git","status":"not_applicable","note":"git available."}
  ],
  "findings": [],
  "contract_gaps": [
    {"item": "H1 duplicate-mode semantics", "where": "eval/w9b-analyze.ts --allow-duplicate-repeats; prereg §8", "why": "H1 pass depends on the flag; default dedup gives 0.0833 fail; documented."},
    {"item": "Mixed harness", "where": "raw manifest commits 75028c0/ba6242f/0a9d00e/71929d5", "why": "9/36 pre-split, 23/36 ba6242f, 4/36 clean-fix; no task mixed; H1 pooled."},
    {"item": "H4 semantics", "where": "eval/w9b-analyze.ts h4FromCases", "why": "Sample-level spread, not repeat stability."},
    {"item": "Raw data", "where": "eval/results gitignored; raw manifest", "why": "36 comparison.json local only; manifest fixes sha256/tags."}
  ],
  "not_verified": [
    {"item": "Live model reruns/model drift", "why": "No paid model runs in audit."},
    {"item": "Local Windows CI", "why": "GitHub check-run success, local run not performed."},
    {"item": "Actual merge/release 0.13.0", "why": "Not executed yet."},
    {"item": "Full rejected-accounting", "why": "Rejected dirs local only."}
  ]
}
```
