# P1 accepted risks and coverage gaps

> Historical register, accepted at `b2c2225eb6cb72935564166aadde72c7f5661996`; current release 0.10.0 (`324de05`), live HEAD smoke outstanding.

- Code revision: `b2c2225eb6cb72935564166aadde72c7f5661996` (tree `f323a2887f2db9a06089f65897d8ca14b638a0d9`)
- Base: `1bbaf55` (v0.8.0)
- Owner instruction: publish current version (2026-12-04)
- Scope: P1a hard budget + P1b costPolicy; P1c audit v2 is not included

## Accepted risks

1. **Hard stop is advisory.** It adds a system note and sticky `budgetStop`; tools are not blocked, history is not cut. The agent can ignore the note.
2. **No `hardCostUsd` / pre-tool block.** These remain a future P1c/API-spike item.
3. **`budgetStop` is sticky.** It remains true after the estimate falls; it is a "threshold was reached" diagnostic.
4. **Hard note can arrive before the soft note** when `hardPromptTokens < promptTokensSoft`; this is allowed and documented.
5. **Pending hard note may be delivered on a below-threshold retry.** It is a one-shot queued fact, not a threshold re-check.
6. **costPolicy is warning-only.** It does not override models; `MAX`/`Max` are normalized only for the warning.
7. **costPolicy sees only kit agents and plugin options.** Host `general`/`explore` and host-applied model config are outside its visibility.
8. **No A/B / live-host validation yet.** Hard stop and costPolicy were tested with the mock harness and unit tests, not a live OpenCode host.
9. **NIT plan `explore` matrix.** Plan still lists `explore` in the kit matrix; reference treats it as host. Accepted for P1.
10. **NIT parity test is key-only.** EN/RU session_stats example parity compares key paths, not values; both-locale key drop/value drift can pass.
11. **R1 NIT:** sparse `maxVariantAgents` (`new Array(2)`) can throw in the parser instead of warning+default; JSON cannot express a sparse array.
12. **R2 NIT:** the default `maxVariantAgents` array is returned by reference; a consumer mutation can pollute `DEFAULT_COST_POLICY`.
13. **R3 NIT:** docs say hard note is queued for the "next request"; code adds it to the current `input.system`; retry uses the next context.
14. **R4 NIT:** plan still lists `explore` in the kit matrix; reference treats it as a host agent.
15. **R5 NIT:** EN/RU reference parity test compares keys only, not values.
16. **R6 NIT:** hard stop is advisory; no tool block (P1a scope, P1c future).

## Coverage gaps

- Live OpenCode host lifecycle and `agent.transform`.
- A/B of hard-stop cost/quality and costPolicy adherence.
- Host `general`/`explore` model configuration (outside kit costPolicy).
- Full eval suite / bare `bun test` fixture failures (`parse-duration`), outside canonical `bun run test`.
- External consumers of new `session_stats`/`budgetStop` fields.

P1c audit v2 (`softPromptTokens`, `softCostUsd`, `duplicateToolCalls`, snapshot dedupe) is not implemented.
