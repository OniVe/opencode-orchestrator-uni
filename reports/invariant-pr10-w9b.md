# invariant — PR #10 final

```json
{
  "schema": "invariant/v1",
  "verdict": "ready",
  "invariants": [
    {"id":"I1","statement":"baseline cannot load ambient/global plugin config; sandboxEnvironment strips config-injection keys","verdict":"held","counterexample":null},
    {"id":"I2","statement":"run-id/dirs unique for parallel runs; long/role/s1-s2 tags differ; existing run-id aborts EEXIST","verdict":"held","counterexample":null},
    {"id":"I3","statement":"kit roles split; merge runs/totals without duplicates; one role failure invalidates kit and preserves the other","verdict":"held","counterexample":null},
    {"id":"I4","statement":"session_v2 readonly; unknown cost null; --limit-usd stops; no double counting","verdict":"violated","counterexample":"run.ts totals.costUsd=0 when session_v2 unavailable; mergeKitRunJson trusts totals number -> spentUsd=0/costKnown=true; analyzer partial sample H2 can pass. Latent: nullCost=0 in 36 data."},
    {"id":"I5","statement":"clean defects=[] -> recall null; invalid report -> findingsMajor null; clean excluded from recall aggregates","verdict":"held","counterexample":null},
    {"id":"I6","statement":"analyzer duplicate/missing/CI/Wilcoxon/H4; no NaN; invalid excluded; n tasks vs samples","verdict":"held","counterexample":null},
    {"id":"I7","statement":"failure modes (timeout/kill/signal/agent error/partial) are not valid; baseline and kit symmetric","verdict":"violated","counterexample":"baseline with error event + valid text stays reportValid=true (kit rejects error). Latent: baseline errors=0 in 36 data."},
    {"id":"I8","statement":"main 0.12.1 preserved; lib/handoff-transfer, session-budget, live-smoke; W9b not overwritten; test-count 1010/32","verdict":"held","counterexample":null},
    {"id":"I9","statement":"changes only eval/test/docs/README/reports; lib unchanged; package files exclude eval","verdict":"held","counterexample":null},
    {"id":"I10","statement":"tests cover invariants 1-7 including critical failure branches","verdict":"violated","counterexample":"1010/32 green but no baseline-error, partial-cost, direct EEXIST, H0 identity tests; env test iterates its own key list."},
    {"id":"I11","statement":"recompute latest selects a run.json and is not broken by W9b dirs","verdict":"held","counterexample":"selects a W9b kit-role run.json (NIT); no crash."}
  ],
  "lines_checked": [
    {"line":"timeouts/cancel","status":"checked","note":"run.ts reportValid false on timeout/nonzero; kit strict; outer timeout x cases; baseline error residual MINOR."},
    {"line":"derived data","status":"checked","note":"KitRecord carries timedOut/exit/error/validationCode/sessionID; invalid cells excluded from totals; cost null residual."},
    {"line":"labels/ids","status":"checked","note":"run-id digest after 40-char prefix; EEXIST; comparison v2; duplicate repeat first-wins/allow."},
    {"line":"hostile input","status":"checked","note":"env config keys stripped; long/unicode tags; JSONL/JSON try/catch; SQL bind; recompute filter."},
    {"line":"class completeness","status":"checked","note":"all run-id sites, eval/results readers, role merge/cost, 16 manifests; residual cost null/short tags."},
    {"line":"unknown contracts","status":"checked","note":"cell/union/summarize cost null; run.ts totals 0 residual; baseline agent error residual; unknown severity null."},
    {"line":"process lifecycle","status":"checked","note":"DB readonly/close; partial run.json; per-cell/outer timeout; EEXIST; no SIGINT handlers; opencode tree not tested."},
    {"line":"detectors","status":"checked","note":"H0 baseline>0/rows/planned; model/commit/prompt identity still absent (M4); boundaries H1/H2/H3 tested."},
    {"line":"МОНОТОННОСТЬ МЕТОК","status":"checked","note":"run-id digest/EEXIST; comparison v2; duplicate repeat first-wins/allow; no stale labels."},
    {"line":"КОНТРАКТЫ «НЕИЗВЕСТНО»","status":"checked","note":"cost null/unknown residual; severity null; H0 counts fixed; M1-M3."},
    {"line":"R1b safe-join root clamp verification","status":"checked","note":"verifier_role=invariant; bun -e safeJoin('/..','x') -> '/x'; ('/a/../../b','x') -> '/b/x'; ('/./..','x') -> '/x'; ('/a/b/../../../c','x') -> '/c/x'; spec.md:10-12 clamp; rc=0; verdict confirmed."},
    {"line":"P1 parse-duration fractional ms verification","status":"checked","note":"verifier_role=invariant; bun -e parseDuration('1.5ms')=1.5, ('0.0001s')=0.1, ('1.0001s')=1000.1; spec 'sum'; rc=0; verdict confirmed."},
    {"line":"known facts","status":"checked","note":"head 512abcc; tests 1010/32; kit-verify 6/6; analysis semantic-equal; manifest 36/36; lib/package unchanged."}
  ],
  "findings": [
    {"id":"M1","severity":"MINOR","location":"eval/w9b.ts:819-826,1223-1235","scenario":"baseline agent-error + valid text remains valid; kit rejects error","consequence":"latent asymmetry; baseline errors=0 in 36 data","evidence":"fake opencode error event -> baseline reportValid=true; kit invalid; test w9b.test.ts:331","fix":"add record.error===null to baseline validity; test"},
    {"id":"M2","severity":"MINOR","location":"eval/run.ts:735-745; eval/w9b.ts:956-963,1565-1574","scenario":"run.ts totals.costUsd=0 when session_v2 unavailable; merge trusts totals","consequence":"spentUsd/budget can be wrong; latent nullCost=0","evidence":"mergeKitRunJson totals {costUsd:0,costKnown:true}; extractKitRuns records null","fix":"carry costKnown/unknownCosts; test"},
    {"id":"M3","severity":"MINOR","location":"eval/w9b-analyze.ts:728-742,1063-1072","scenario":"partial sample cost mean used in H2","consequence":"H2 can use partial mean; latent nullCost=0","evidence":"synthetic null+known -> H2 pass n=1","fix":"propagate costKnown; H2 null if any unknown"},
    {"id":"M4","severity":"MINOR","location":"eval/w9b-analyze.ts:878-925; eval/w9b.ts:1699-1709","scenario":"H0 does not check model/commit/prompt/limits per condition","consequence":"H0 pass wider than prereg; counts/rows checked","evidence":"h0Audit code; comparison lacks identity fields","fix":"record identity/effective agents; compare"},
    {"id":"M5","severity":"MINOR","location":"test/w9b.test.ts; test/eval-sandbox.test.ts","scenario":"no tests for baseline error, partial cost, EEXIST, H0 identity; env test iterates own key list","consequence":"residual MINOR can regress silently","evidence":"1010/32 green; grep lacks tests","fix":"add tests/fixes; follow-up"}
  ],
  "contract_gaps": [
    {"item": "Raw data", "where": "eval/results gitignored; manifest", "why": "36 comparison.json local only; 36/36 sha256; fresh clone cannot reproduce."},
    {"item": "Mixed harness", "where": "raw manifest commits", "why": "9/36 pre-split, 23/36 ba6242f, 4/36 clean-fix; no task mixed."},
    {"item": "FP clean definition", "where": "eval/w9b.ts FP sum; prereg H3", "why": "Sum by roles vs union recall; H3 conservative."},
    {"item": "Per-invocation limits", "where": "raw manifest limitUsd", "why": "0.2/0.3 vs prereg 0.35/0.55; budgetExceeded=0."},
    {"item": "H0 identity", "where": "eval/w9b-analyze.ts h0Audit", "why": "Model/commit/prompt/limits per condition absent; EVAL_PLUGIN_PATH/OPENCODE_DB not pinned."}
  ],
  "not_verified": [
    {"item": "Live models/effective isolation", "why": "No paid model runs; ambient env not recorded."},
    {"item": "Local Windows CI", "why": "GitHub check-run success only."},
    {"item": "Dirty state during runs", "why": "comparison.commit does not record uncommitted changes."},
    {"item": "Opencode process tree kill", "why": "Only Bun child checked."},
    {"item": "Child-session cost aggregation", "why": "Not audited systematically."},
    {"item": "Actual release 0.13.0", "why": "PR not merged."}
  ]
}
```
