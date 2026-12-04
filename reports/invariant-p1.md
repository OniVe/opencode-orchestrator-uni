# Invariant P1 report

- Revision: `b2c2225eb6cb72935564166aadde72c7f5661996`
- Verdict: **ready**
- Closing list: empty; N1 NIT accepted (`explore` in plan kit matrix)

```json
{
  "schema": "invariant/v1",
  "verdict": "ready",
  "invariants": [
    {"id": "F1", "statement": "hard note/budgetStop gated by sessionGuard.enabled", "verdict": "held", "counterexample": null},
    {"id": "F2", "statement": "failed push keeps pending; retry below threshold delivers once", "verdict": "held", "counterexample": null},
    {"id": "F3", "statement": "inclusive 200000 boundary; 199999 does not stop", "verdict": "held", "counterexample": null},
    {"id": "F4", "statement": "costPolicy warning-only, case-insensitive max, no model override, host agents excluded", "verdict": "held", "counterexample": null},
    {"id": "F5", "statement": "EN/RU session_stats JSON key parity", "verdict": "held", "counterexample": null},
    {"id": "F6", "statement": "plan/docs hard default on/200k, no stale index.ts claim", "verdict": "held", "counterexample": null},
    {"id": "P0", "statement": "P0 invariants not regressed", "verdict": "held", "counterexample": null},
    {"id": "P1c", "statement": "P1c/pre-tool block/hardCostUsd absent", "verdict": "held", "counterexample": null}
  ],
  "lines_checked": [
    {"line": "ОТМЕНА/ТАЙМАУТЫ", "status": "checked", "note": "P1 adds no await/timer/lock; cleanup untouched"},
    {"line": "СОГЛАСОВАННОСТЬ ПРОИЗВОДНЫХ ДАННЫХ", "status": "checked", "note": "marks after push; retry uses pending"},
    {"line": "МОНОТОННОСТЬ МЕТОК", "status": "checked", "note": "budgetStop sticky; one-shot"},
    {"line": "ВРАЖДЕБНЫЙ ВВОД", "status": "checked", "note": "config parsers; boundaries"},
    {"line": "ПОЛНОТА КЛАССА", "status": "checked", "note": "F1-F6 checked"},
    {"line": "КОНТРАКТЫ «НЕИЗВЕСТНО»", "status": "checked", "note": "host agents excluded; stats defaults"},
    {"line": "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА", "status": "checked", "note": "no resources; cleanup untouched"},
    {"line": "ТОЧНОСТЬ ДЕТЕКТОРОВ", "status": "checked", "note": "199999/200000; MAX/Max"},
    {"line": "«ИЗВЕСТНЫЕ ФАКТЫ / УЖЕ УЧТЕНО»", "status": "checked", "note": "mutations; P0 591 pass"},
    {"line": "ДОКУМЕНТАЦИЯ/ПЛАН/ЛОКАЛЬ", "status": "checked", "note": "F5/F6; N1 explore NIT"}
  ],
  "findings": [
    {"id": "N1", "severity": "NIT", "location": "docs/planning/plan-cost-optimization-2026-12-03.md", "scenario": "plan still lists explore in kit matrix while reference treats it as host", "consequence": "reader may expect costPolicy warning for explore", "fix": "remove explore from kit matrix or mark host; accepted for P1"}
  ],
  "contract_gaps": [
    {"item": "P1c undefined", "where": "plan", "why": "not implemented; only absence checked"},
    {"item": "budgetStop/not_verified", "where": "plan", "why": "handoff/not_verified remains agent responsibility"},
    {"item": "hard-note timing", "where": "reference", "why": "note added to current input.system; 'next request' wording"}
  ],
  "not_verified": [
    {"item": "live OpenCode host", "why": "mock harness only"},
    {"item": "A/B cost/quality", "why": "not run"},
    {"item": "hostile non-JSON options", "why": "not tested"}
  ]
}
```
