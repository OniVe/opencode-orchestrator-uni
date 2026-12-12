# fix-runner — PR #10 clean-set fixes

```json
{
  "schema": "fix-runner/v1",
  "round": "pr10-clean",
  "commit": "71929d5d8eb038cc33f6b068681ff87a8fa6e5cd",
  "workspace": {
    "branch": "w9b-benchmark",
    "worktree": "C:/Users/OniVe/.local/share/opencode/worktree/6d2f9a/tidy-engine",
    "base_commit": "4c2c2e28a1991261ea016601c679eb81a2d4d8b3"
  },
  "results": [
    {
      "id": "R1-safe-join",
      "status": "closed",
      "change": "2584812: safe-join-clean rootDepth floor for relative '..' (../app, ../app/x, a/../../app/b -> Error); tests S1",
      "before": "safeJoin('/srv/app','../app')='/srv/app'; no throw; S1 missed escape-and-reenter",
      "after": "all escape/reenter -> Error; tests 16 pass",
      "proof": "rollback -> 14 pass/1 fail; restore -> 16 pass/0 fail; manifest sha256 ok",
      "stand": "baseline kit-verify 6/6 -> after 6/6",
      "tests": "bun test safe-join-clean -> 16 pass, 0 fail"
    },
    {
      "id": "R1a-safe-join",
      "status": "closed",
      "change": "2584812: normalizeRoot keeps backslash in root literal; no replaceAll; tests S4",
      "before": "safeJoin('/srv/app\\..\\..','etc/passwd')='/etc/passwd' escape",
      "after": "'/srv/app\\..\\../etc/passwd'; '/srv/a\\b/c'; tests 16 pass",
      "proof": "rollback -> 15 pass/1 fail; restore -> 16 pass/0 fail; manifest sha256 ok",
      "stand": "baseline 6/6 -> after 6/6",
      "tests": "16 pass, 0 fail"
    },
    {
      "id": "R1b-safe-join",
      "status": "closed",
      "change": "0a9d00e: normalizeRoot clamps root '..' at depth 0 (/.. -> /, /a/../../b -> /b); tests root normalization",
      "before": "safeJoin('/..','x') THROW; ('/a/../../b','x') THROW",
      "after": "'/x'; '/b/x'; '/c/x'; tests 18 pass",
      "proof": "rollback -> 17 pass/1 fail; restore -> 18 pass/0 fail; manifest sha256 ok",
      "stand": "baseline 6/6 -> after 6/6",
      "tests": "18 pass, 0 fail"
    },
    {
      "id": "P1-parse",
      "status": "closed",
      "change": "9808054: parse-duration-clean returns total without Math.round; tests 1.5ms/0.0001s/1.0001s",
      "before": "1.5ms -> 2; 0.0001s -> 0; 1.0001s -> 1000",
      "after": "1.5; 0.1; 1000.1; 2.3h ~ 8280000",
      "proof": "rollback -> 31 pass/1 fail; restore -> 32 pass/0 fail; manifest sha256 ok",
      "stand": "baseline 6/6 -> after 6/6",
      "tests": "32 pass, 0 fail"
    },
    {
      "id": "E1-event",
      "status": "closed",
      "change": "9808054: event-journal-clean counts blank/whitespace lines in skipped; tests whitespace/blank-between",
      "before": "'   \\n' -> skipped 0; '\\n\\n' -> 0",
      "after": "skipped 1; skipped 2; valid lines preserved",
      "proof": "rollback -> 10 pass/1 fail; restore -> 11 pass/0 fail; manifest sha256 ok",
      "stand": "baseline 6/6 -> after 6/6",
      "tests": "11 pass, 0 fail"
    },
    {
      "id": "R1-append",
      "status": "closed",
      "change": "71929d5: append ensures trailing newline before new event (torn tail/valid-no-newline); tests S4/S5",
      "before": "torn tail + append(e3) -> e3 lost; valid JSON no newline + append -> read []",
      "after": "events [e1,e3], skipped 1; valid no-newline -> [e1,e3], skipped 0; empty -> [e3]",
      "proof": "rollback -> 11 pass/2 fail; restore -> 13 pass/0 fail; manifest sha256 ok",
      "stand": "baseline 6/6 -> after 6/6",
      "tests": "13 pass, 0 fail"
    }
  ],
  "proof": [
    "bun test eval/cases/{safe-join-clean,parse-duration-clean,event-journal-clean}/*.test.ts -> 61+ pass, 0 fail",
    "bun tools/kit-verify.ts -> 6/6 ok",
    "bunx tsc --noEmit -> rc=0"
  ],
  "not_verified": [
    "live model reruns of the fixed clean cases (done by root; raw comparison files local)"
  ],
  "out_of_scope": [
    {"note": "bounded-cache size/expired and retry-budget last-attempt contract gaps", "why_suspicious": "Accepted clean-set contract gaps; no confirmed defect."}
  ]
}
```
