# Diff-scoped audit context

Tool: tools/diff-context.ts
Format: diff-context/v1
Repo: opencode-orchestrator-uni
Base: 8a7b6a2c632872e734caf504e508f1645ef1c04e
Head: dada79d53421c7fdb64dad3703990e19efe34d14
Range: 8a7b6a2c632872e734caf504e508f1645ef1c04e..dada79d53421c7fdb64dad3703990e19efe34d14
Changed: 26 file(s) (A 4, M 22); lines +733/-208
Diff: 26 file(s) embedded, 119983 byte(s); limits max-files=40, max-bytes=120000
Truncated: yes (see not_verified)
Scope: committed range only; working tree and untracked files are ignored
Notice: hunks are a partial post-image with context, not the full file.
Notice: changed files are the source of truth; open the changed file when in doubt.
Notice: do not infer "diff stale" from a single hunk.

## Changed files
- M `README.md` (+1/-1)
- M `README.ru.md` (+1/-1)
- M `agents/en/orchestrator.md` (+1/-1)
- M `agents/ru/orchestrator.md` (+1/-1)
- M `docs/en/call-mechanics.md` (+1/-1)
- M `docs/en/context-efficiency.md` (+4/-0)
- M `docs/en/reference.md` (+29/-13)
- M `docs/en/session-discipline.md` (+6/-3)
- A `docs/planning/cache-ab-2026-12-21.md` (+17/-0)
- A `docs/planning/handoff-2026-12-21.md` (+27/-0)
- A `docs/planning/plan-prompt-cache-2026-12-21.md` (+24/-0)
- M `docs/ru/call-mechanics.md` (+1/-1)
- M `docs/ru/context-efficiency.md` (+4/-0)
- M `docs/ru/reference.md` (+31/-13)
- M `docs/ru/session-discipline.md` (+6/-3)
- A `lib/context-notes.ts` (+40/-0)
- M `lib/protocol-guard.ts` (+3/-1)
- M `lib/protocol-guard/runtime.ts` (+9/-8)
- M `lib/session-budget-compaction.ts` (+1/-1)
- M `lib/session-budget-hooks.ts` (+13/-6)
- M `lib/session-budget-options.ts` (+6/-4)
- M `lib/session-budget.ts` (+7/-4)
- M `test/consistency.test.ts` (+57/-1)
- M `test/plugin.test.ts` (+150/-0)
- M `test/protocol-guard.test.ts` (+75/-5)
- M `test/session-budget.test.ts` (+218/-140)

## Repo map (head)
- `.github/` — 4 file(s)
- `agents/` — 18 file(s)
- `docs/` — 34 file(s)
- `eval/` — 225 file(s)
- `gui/` — 4 file(s)
- `lab/` — 37 file(s)
- `lib/` — 67 file(s)
- `reports/` — 45 file(s)
- `schemas/` — 9 file(s)
- `test/` — 43 file(s)
- `tools/` — 15 file(s)
- `(root)` — 20 file(s)

## Scripts (package.json at head)
- `check:locales`: bun tools/locale-check.ts
- `check:release`: bun tools/release-truth.ts
- `eval`: bun eval/run.ts
- `eval:recompute`: bun eval/recompute.ts
- `eval:selfcheck`: bun eval/selfcheck.ts
- `eval:team`: bun eval/team-run.ts
- `lint`: biome check .
- `lint:fix`: biome check --write .
- `smoke:live`: bun tools/live-smoke.ts
- `smoke:mode`: bun tools/live-mode-smoke.ts
- `smoke:team`: bun tools/live-team-smoke.ts
- `smoke:team:full`: bun tools/live-team-full-smoke.ts
- `smoke:team:interrupt`: bun tools/live-team-interrupt-smoke.ts
- `smoke:team:lease`: bun tools/live-team-lease-smoke.ts
- `smoke:team:peer`: bun tools/live-team-peer-smoke.ts
- `test`: bun test ./test/
- `typecheck`: tsc --noEmit
- `verify:kit`: bun tools/kit-verify.ts

## Related tests
Match: basename/directory only; a missing match is not proof of absent coverage.
- `README.md` → none
- `README.ru.md` → none
- `agents/en/orchestrator.md` → none
- `agents/ru/orchestrator.md` → none
- `docs/en/call-mechanics.md` → none
- `docs/en/context-efficiency.md` → none
- `docs/en/reference.md` → none
- `docs/en/session-discipline.md` → none
- `docs/planning/cache-ab-2026-12-21.md` → none
- `docs/planning/handoff-2026-12-21.md` → none
- `docs/planning/plan-prompt-cache-2026-12-21.md` → none
- `docs/ru/call-mechanics.md` → none
- `docs/ru/context-efficiency.md` → none
- `docs/ru/reference.md` → none
- `docs/ru/session-discipline.md` → none
- `lib/context-notes.ts` → none
- `lib/protocol-guard.ts` → `test/protocol-guard.test.ts`
- `lib/protocol-guard/runtime.ts` → none
- `lib/session-budget-compaction.ts` → none
- `lib/session-budget-hooks.ts` → none
- `lib/session-budget-options.ts` → `test/session-budget-options.test.ts`
- `lib/session-budget.ts` → `test/session-budget-hardstop.test.ts`, `test/session-budget-host.test.ts`, `test/session-budget-options.test.ts`, `test/session-budget-persist.test.ts`, `test/session-budget-state.test.ts`
- `test/consistency.test.ts` → `test/consistency.test.ts`
- `test/plugin.test.ts` → `test/plugin.test.ts`
- `test/protocol-guard.test.ts` → `test/protocol-guard.test.ts`
- `test/session-budget.test.ts` → `test/session-budget.test.ts`

## Callers
Search: exported names + file stem (generic names skipped); code files only; changed files excluded; ≤6 hits/symbol, ≤8 files/symbol.
### `README.md`
- (non-code file)
### `README.ru.md`
- (non-code file)
### `agents/en/orchestrator.md`
- (non-code file)
### `agents/ru/orchestrator.md`
- (non-code file)
### `docs/en/call-mechanics.md`
- (non-code file)
### `docs/en/context-efficiency.md`
- (non-code file)
### `docs/en/reference.md`
- (non-code file)
### `docs/en/session-discipline.md`
- (non-code file)
### `docs/planning/cache-ab-2026-12-21.md`
- (non-code file)
### `docs/planning/handoff-2026-12-21.md`
- (non-code file)
### `docs/planning/plan-prompt-cache-2026-12-21.md`
- (non-code file)
### `docs/ru/call-mechanics.md`
- (non-code file)
### `docs/ru/context-efficiency.md`
- (non-code file)
### `docs/ru/reference.md`
- (non-code file)
### `docs/ru/session-discipline.md`
- (non-code file)
### `lib/context-notes.ts`
- (no callers found for extracted symbols)
### `lib/protocol-guard.ts`
- `protocol-guard` → `index.ts:86` — import { createProtocolGuard, type ProtocolGuardConfig, readProtocolGuardOptions } from "./lib/protocol-guard"
- `protocol-guard` → `lib/plugin-options.ts:8` — * `protocol-guard`). A misspelled key used to be silent: the section was simply
- `protocol-guard` → `lib/protocol-guard/artifacts.ts:2` — * protocol-guard/artifacts — the shallow artifact gate scan (root, docs/planning,
- `protocol-guard` → `lib/protocol-guard/options.ts:2` — * protocol-guard/options — option schema, constants, warning texts and the
- `protocol-guard` → `lib/protocol-guard/persist.ts:2` — * protocol-guard/persist — persisted protocol facts: the protocol journal
- `protocol-guard` → `lib/protocol-guard/state.ts:2` — * protocol-guard/state — guard interfaces, per-root snapshot state, the
- `createProtocolGuard` → `index.ts:86` — import { createProtocolGuard, type ProtocolGuardConfig, readProtocolGuardOptions } from "./lib/protocol-guard"
- `createProtocolGuard` → `index.ts:834` — let protocolGuard: Awaited<ReturnType<typeof createProtocolGuard>> | undefined
- `createProtocolGuard` → `index.ts:869` — protocolGuard = await createProtocolGuard(
- `createProtocolGuard` → `test/hardening-r1.test.ts:22` — import { createProtocolGuard, DEFAULT_PROTOCOL_GUARD } from "../lib/protocol-guard"
- `createProtocolGuard` → `test/hardening-r1.test.ts:855` — const guard = await createProtocolGuard(context, DEFAULT_PROTOCOL_GUARD, "en", () => {}, {
- `createProtocolGuard` → `test/import-graph.test.ts:104` — "createProtocolGuard",
### `lib/protocol-guard/runtime.ts`
- `runtime` → `gui/init.js:164` — * a microtask in a plain test runtime.
- `runtime` → `index.ts:11` — * The package is loaded natively by OpenCode's Bun runtime: `exports` points at
- `runtime` → `index.ts:44` — * `LC_ALL`/`LC_MESSAGES`/`LANG` and the runtime's Intl locale, falling back to
- `runtime` → `index.ts:64` — * The only runtime dependency is `gray-matter` (frontmatter parsing). OpenCode
- `runtime` → `index.ts:156` — // No Intl data in this runtime — the env values or the default decide.
- `runtime` → `index.ts:208` — // Model.Ref uses branded schema types; at runtime these are plain strings.
- `createProtocolGuard` → `index.ts:86` — import { createProtocolGuard, type ProtocolGuardConfig, readProtocolGuardOptions } from "./lib/protocol-guard"
- `createProtocolGuard` → `index.ts:834` — let protocolGuard: Awaited<ReturnType<typeof createProtocolGuard>> | undefined
- `createProtocolGuard` → `index.ts:869` — protocolGuard = await createProtocolGuard(
- `createProtocolGuard` → `test/hardening-r1.test.ts:22` — import { createProtocolGuard, DEFAULT_PROTOCOL_GUARD } from "../lib/protocol-guard"
- `createProtocolGuard` → `test/hardening-r1.test.ts:855` — const guard = await createProtocolGuard(context, DEFAULT_PROTOCOL_GUARD, "en", () => {}, {
- `createProtocolGuard` → `test/import-graph.test.ts:104` — "createProtocolGuard",
### `lib/session-budget-compaction.ts`
- `asyncIteratorOf` → `lib/tools/session-index.ts:7` — import { asyncIteratorOf, closeIteratorQuietly } from "../session-budget"
- `asyncIteratorOf` → `lib/tools/session-index.ts:380` — iterator = asyncIteratorOf(subscribe({ signal }))
- `closeIteratorQuietly` → `lib/protocol-guard/state.ts:8` — import { closeIteratorQuietly } from "../session-budget"
- `closeIteratorQuietly` → `lib/protocol-guard/state.ts:369` — closeIteratorQuietly(iterator)
- `closeIteratorQuietly` → `lib/tools/session-index.ts:7` — import { asyncIteratorOf, closeIteratorQuietly } from "../session-budget"
- `closeIteratorQuietly` → `lib/tools/session-index.ts:400` — closeIteratorQuietly(iterator)
### `lib/session-budget-hooks.ts`
- `toolInputChars` → `lib/session-budget-state.ts:101` — readonly toolInputCharsByTool: Readonly<Record<string, number>>
- `toolInputChars` → `lib/session-budget-state.ts:263` — toolInputCharsByTool: Record<string, number>
- `toolInputChars` → `lib/session-budget-state.ts:706` — toolInputCharsByTool: {},
- `toolInputChars` → `lib/session-budget-store.ts:333` — toolInputCharsByTool: Object.create(null) as Record<string, number>,
- `toolInputChars` → `lib/tools/register.ts:143` — "(`toolOutputChars`, `toolOutputCharsByTool`, `toolInputCharsByTool`), advisory notes for protected tools " +
- `toolInputChars` → `test/session-budget-persist.test.ts:48` — toolInputCharsByTool: {},
### `lib/session-budget-options.ts`
- `session-budget-options` → `lib/plugin-mode.ts:12` — import { safeJson } from "./session-budget-options"
- `session-budget-options` → `lib/session-budget-contract.ts:21` — import type { HardStopMode, SessionBudgetConfig, SessionOutputMode } from "./session-budget-options"
- `session-budget-options` → `lib/session-budget-hardstop.ts:10` — * The module depends on `./artifact-path` (artifact shape), `./session-budget-options`
- `session-budget-options` → `lib/session-budget-hardstop.ts:16` — import { normalizeToolName } from "./session-budget-options"
- `session-budget-options` → `lib/session-budget-host.ts:23` — import type { Warn } from "./session-budget-options"
- `session-budget-options` → `lib/session-budget-state.ts:10` — * The module depends only on `./session-budget-options` (cost-guard
- `HardStopMode` → `lib/session-budget-contract.ts:21` — import type { HardStopMode, SessionBudgetConfig, SessionOutputMode } from "./session-budget-options"
- `HardStopMode` → `lib/session-budget-contract.ts:69` — readonly mode: HardStopMode
- `HardStopMode` → `lib/session-budget-text.ts:15` — type HardStopMode,
- `HardStopMode` → `lib/session-budget-text.ts:25` — mode: HardStopMode = "note",
- `HardStopMode` → `lib/session-budget-text.ts:60` — export function hardStopBlockText(locale: Locale, tool: string, mode: HardStopMode, transfer = false): string {
- `SessionGuardScope` → `lib/session-budget-store.ts:17` — import { DEFAULT_CONFIG, type SessionBudgetConfig, type SessionGuardScope } from "./session-budget-options"
- `SessionGuardScope` → `lib/session-budget-store.ts:65` — readonly scope: SessionGuardScope
- `SessionOutputMode` → `lib/session-budget-contract.ts:21` — import type { HardStopMode, SessionBudgetConfig, SessionOutputMode } from "./session-budget-options"
- `SessionOutputMode` → `lib/session-budget-contract.ts:47` — readonly toolOutputSessionMode: SessionOutputMode
- `SessionOutputMode` → `lib/session-budget-contract.ts:200` — readonly sessionOutputMode: SessionOutputMode
- `SessionOutputMode` → `lib/session-budget-text.ts:17` — type SessionOutputMode,
- `SessionOutputMode` → `lib/session-budget-text.ts:87` — mode: SessionOutputMode,
### `lib/session-budget.ts`
- `session-budget` → `index.ts:87` — import { createSessionBudget, readSessionBudgetOptions, type SessionBudgetConfig, safeJson } from "./lib/session-budget"
- `session-budget` → `lib/locale.ts:7` — * entry point (`session-budget` did exactly that for a type and would have
- `session-budget` → `lib/plugin-mode.ts:12` — import { safeJson } from "./session-budget-options"
- `session-budget` → `lib/plugin-options.ts:7` — * in `session-budget`, `sessionJournal` in `event-journal`, `protocolGuard` in
- `session-budget` → `lib/protocol-guard/options.ts:5` — import { safeJson } from "../session-budget"
- `session-budget` → `lib/protocol-guard/state.ts:8` — import { closeIteratorQuietly } from "../session-budget"
- `createSessionBudget` → `index.ts:87` — import { createSessionBudget, readSessionBudgetOptions, type SessionBudgetConfig, safeJson } from "./lib/session-budget"
- `createSessionBudget` → `index.ts:837` — let sessionBudget: Awaited<ReturnType<typeof createSessionBudget>> | undefined
- `createSessionBudget` → `index.ts:894` — const nextSessionBudget = await createSessionBudget(ctx, sessionBudgetConfig(), locale, warn, {
- `createSessionBudget` → `lib/session-budget-contract.ts:144` — * variables of `createSessionBudget`; the extracted hooks/consumer share them
- `createSessionBudget` → `lib/session-budget-contract.ts:160` — * Everything the extracted hook bodies captured from `createSessionBudget`.
- `createSessionBudget` → `lib/session-budget-store.ts:9` — * hooks, the compaction consumer and `createSessionBudget` consume this store;
- `asyncIteratorOf` → `lib/tools/session-index.ts:7` — import { asyncIteratorOf, closeIteratorQuietly } from "../session-budget"
- `asyncIteratorOf` → `lib/tools/session-index.ts:380` — iterator = asyncIteratorOf(subscribe({ signal }))
- `closeIteratorQuietly` → `lib/protocol-guard/state.ts:8` — import { closeIteratorQuietly } from "../session-budget"
- `closeIteratorQuietly` → `lib/protocol-guard/state.ts:369` — closeIteratorQuietly(iterator)
- `closeIteratorQuietly` → `lib/tools/session-index.ts:7` — import { asyncIteratorOf, closeIteratorQuietly } from "../session-budget"
- `closeIteratorQuietly` → `lib/tools/session-index.ts:400` — closeIteratorQuietly(iterator)
### `test/consistency.test.ts`
- (no symbols extracted)
### `test/plugin.test.ts`
- (no symbols extracted)
### `test/protocol-guard.test.ts`
- (no symbols extracted)
### `test/session-budget.test.ts`
- (no symbols extracted)

## Diff hunks (unified=3)

### `README.md` (M, +1/-1)

````diff
@@ -417,7 +417,7 @@ npm run eval -- --cases merge-intervals --gate --allow-stale-provenance --baseli
 npm run eval -- --cases merge-intervals --model empiric=deepseek/deepseek-v4-pro --model invariant=deepseek/deepseek-v4-pro --gate --allow-stale-provenance --baseline eval/baselines/merge-v4pro-2026-12-10.json
 ```
 
-- `npm test` scans only `./test/` and runs **1184 tests in 40 files** — 1182 pass
+- `npm test` scans only `./test/` and runs **1190 tests in 40 files** — 1188 pass
   and 2 skip. A bare `bun test` from the root is red by design: it also picks up
   intentionally failing fixtures under `eval/cases/` and drafts under `lab/`;
   use `npm test`.
````

### `README.ru.md` (M, +1/-1)

````diff
@@ -429,7 +429,7 @@ npm run eval -- --cases merge-intervals --gate --allow-stale-provenance --baseli
 npm run eval -- --cases merge-intervals --model empiric=deepseek/deepseek-v4-pro --model invariant=deepseek/deepseek-v4-pro --gate --allow-stale-provenance --baseline eval/baselines/merge-v4pro-2026-12-10.json
 ```
 
-- `npm test` сканирует только `./test/` и насчитывает **1184 тестов в 40 файлах** — 1182 проходят, 2 пропущены. Голый `bun test` из корня красный по
+- `npm test` сканирует только `./test/` и насчитывает **1190 тестов в 40 файлах** — 1188 проходят, 2 пропущены. Голый `bun test` из корня красный по
   замыслу: он подхватывает и специально падающие фикстуры в `eval/cases/`, и
   черновики в `lab/`; используйте `npm test`.
 - `npm run verify:kit` прогоняет locale parity, release truth, тесты и их
````

### `agents/en/orchestrator.md` (M, +1/-1)

```diff
@@ -68,7 +68,7 @@ AUDIT MODE — to verify a change (diff/PR/range), a plan (document/ADR), a rele
 - Fix list = only confirmed in-scope findings; adjacent/out-of-scope ones go to risks/the next list, not this pass. Existing test suite: baseline before, rerun after; a new failure = `not_closed`, never an accepted risk.
 - Audit-only (owner asked only to audit/find defects, no fix/prove-closure): complete the audit report (`reports/case-*.md`, `reports/summary-*.md`, `reports/risks-*.md`, `state.md`) with ranked findings (repro/evidence) and STOP without launching `fix-runner`; fixing is a separate owner decision.
 - Before the pair — one `tools.orch_uni.snapshot`; pass the revision and the claim matrix to children; no repeated snapshot without a revision change. Auditor budget — 150 calls: at the limit — an SGR with `not_verified`, not more collection.
-- re-audit = resume the same sessions with a delta (fixes+closed): re-check your own findings and regressions on the new state; re-voting on the old snapshot is forbidden. Verifier/re-audit — only with the saved sessionID; otherwise a step defect.
+- re-audit = resume the same sessions with a delta (fixes+closed): re-check your own findings and regressions on the new state; re-voting on the old snapshot is forbidden. Verifier/re-audit/follow-ups (fix-runner round, arbiter) — only with the saved sessionID; otherwise a step defect. A new session re-sends the static prefix cold.
 - MAJOR verification: an independent check (resume the opposite role's session; `verifier_role` ≠ author) on the state revision; verdict `{id, verifier_role, verdict: confirmed|refuted|partial|unavailable, evidence}`; `partial`/`unavailable` = "not confirmed" (fail-closed, not into fixes; a dispute → `arbiter`); failure/timeout → `unavailable` + noise; `refuted` — into the summary's refuted list; statuses — `reports/summary-<id>.md`.
 - Invalid report (empty/broken/verdict outside enum) — step defect: resume + reissue SGR; repeat → escalation to the owner.
 - `tools.orch_uni.*`: snapshot (aggregate — directory hash), `tools.orch_uni.validate_report` (text; files — `write`, not heredoc: Windows limit 32,767; `valid=false` → resume + reissue SGR), sessions; otherwise — manually.
```

### `agents/ru/orchestrator.md` (M, +1/-1)

```diff
@@ -68,7 +68,7 @@ permissions:
 - Список правок — только подтверждённые находки в области; смежные/вне — в риски/следующий список, не править. Существующий тест-сьют: baseline до, повтор после; новое падение = `not_closed`, не принятый риск.
 - Аудит-онли (владелец просил лишь аудит/находки, без правок/закрытия): оформи отчёт (`reports/case-*.md`, `reports/summary-*.md`, `reports/risks-*.md`, `state.md`): находки (ранжированы, repro/evidence), СТОП без запуска `fix-runner`; правка — отдельное решение владельца.
 - Перед парой — один `tools.orch_uni.snapshot`; детям — ревизия и матрица заявок; без смены ревизии повторный snapshot нельзя. Бюджет аудитора — 150 вызовов: на лимите — SGR с `not_verified`, не сбор.
-- re-audit = resume тех же сессий с дельтой (правки+закрытое): проверь находки и регрессии на новом состоянии; переголосование по старому снапшоту запрещено. Верификатор/re-audit — лишь с сохранённым sessionID; иначе дефект шага.
+- re-audit = resume тех же сессий (дельта): находки/регрессии на новом; старый снапшот — не голосовать. Верификатор/re-audit/fix-runner/арбитр — сохранённый sessionID, иначе дефект; новая — префикс холодно.
 - MAJOR-верификация: независимая проверка (resume контрроли, `verifier_role` ≠ автор) на ревизии; вердикт `{id, verifier_role, verdict: confirmed|refuted|partial|unavailable, evidence}`; `partial`/`unavailable` — «не подтверждена» (fail-closed, не в правки; спор → `arbiter`); сбой/таймаут → `unavailable` + шум; `refuted` — в refuted-список; статусы — `reports/summary-<id>.md`.
 - Невалидный отчёт (пустой/битый/вердикт вне enum) — дефект шага: resume + перевыпуск SGR; повтор → эскалация владельцу.
 - `tools.orch_uni.*`: snapshot (aggregate — хэш каталога), `tools.orch_uni.validate_report` (text; файлы — `write`, не heredoc: Windows-лимит 32 767; `valid=false` → resume + перевыпуск SGR), sessions; иначе — вручную.
```

### `docs/en/call-mechanics.md` (M, +1/-1)

```diff
@@ -9,7 +9,7 @@
 `subagent({agent, prompt, background?, sessionID?, model?})`
 
 - **foreground** — short dependent steps (fact-check, arbiter, meta); **background** — long ones (the pair, the red team); two calls in one block = a parallel launch.
-- **sessionID** — only for resume (re-audit, verification); a call without a saved sessionID = a step defect (a new session).
+- **sessionID** — resume ANY existing subagent session: re-audit, verifier, fix-runner continuation round, arbiter follow-up; a new session is only for a new independent role/slice and re-sends the static kit/tool prefix cold (cache cost); a follow-up call without the saved sessionID = a step defect.
 - **model** — only by the owner's decision (heterogeneity is a deliberate choice, not a default).
 
 ## 3. Phases
```

### `docs/en/context-efficiency.md` (M, +4/-0)

```diff
@@ -40,6 +40,10 @@ The block order is fixed; dynamic content goes last:
 4. The dynamic case: brief, revision, diff, evidence, FACT-CHECK.
 5. Dates, IDs, branches and paths — at the end or in the artifact, not in the first lines.
 
+Runtime notes from plugin hooks (session-budget reminders, protocol-guard warnings) are appended as one transient tail `role:"system"` message on `messages`, not as system-prompt parts: the system prompt, tools and history stay intact for prefix caching (a legacy host without `messages` falls back to a system part).
+
+Prompt-cache surface invariant: tool definitions, registration order, descriptions and input schemas, kit-agent prompts, permissions and configured models, and the `audit-kit` reference are registered once per mode; the same-mode `/uni` or RPC `setMode` does not rebuild the layer, and a real mode switch replaces only the mode layer (Team service, guards, tools) while kit agents, reference and models survive. Follow-up subagents reuse the saved `sessionID` so a new session does not re-send the static prefix cold.
+
 Process documents are read in a fixed order `call-mechanics.md` → `process-ready-loop.md`; on-demand — only on a trigger (`root-runbook.md`: brief, handoff, parallel `fix-runner`, workspace; `instruction-other-session.md`: another project). Do not put a timestamp/random ID at the start of a prompt and do not change the block order between calls: it breaks the prefix cache.
 
 ## Diff-scoped context (PR/range)
```

### `docs/en/reference.md` (M, +29/-13)

````diff
@@ -128,6 +128,15 @@ runtime without reinstalling the plugin or restarting the server:
   index stay live. The in-flight turn finishes with the old registrations and
   the next request uses the new mode. Team mode per root
   (`tools.orch_uni.team_mode`) remains a separate switch.
+- Prompt-cache surface: between requests in one mode the prompt-cache surface
+  is invariant — tool definitions, registration order, descriptions and input
+  schemas, kit-agent prompts, permissions, descriptions and configured models,
+  and the `audit-kit` reference are registered once and never mutated by a
+  request. The same-mode `/uni` or RPC `setMode` does not rebuild the mode
+  layer; a real mode switch replaces only the mode layer (Team service, guards,
+  tools) while the kit agents, reference and models survive identical. Dynamic
+  runtime notes are transient tail `role:"system"` messages, not part of the
+  cached prefix.
 
 ## Write Guard
 
@@ -841,9 +850,12 @@ plus a compaction-event subscription:
 - `session.context` — estimates the prompt (`system + messages + input.tools`,
   when the tools record has the declared object shape; an unknown shape is left
   out and marks `estimatePartial`) and, when it crosses a budget level, adds one
-  short reminder. The reminder is injected **once, when a new level is crossed**,
-  not on every request; within a level the text is stable, so the prefix cache is
-  not broken. Reaching `hardPromptTokens` (default 200k) sets `budgetStop=true`
+  short reminder. Dynamic notes are appended as **one transient tail
+  `role:"system"` message on `messages`** (one text part per note), leaving
+  `system`, tools and history untouched for prefix caching; only a legacy host
+  without a `messages` array falls back to a `system` part. The reminder is
+  injected **once, when a new level is crossed**, not on every request; within a
+  level the text is stable. Reaching `hardPromptTokens` (default 200k) sets `budgetStop=true`
   and adds one hard note: stop collecting, write handoff/state; with
   `compactionTransfer: "handoff"` the next compaction transfers it into this same
   session, otherwise lossy/new session. `budgetStop` stays sticky until a
@@ -908,8 +920,8 @@ plus a compaction-event subscription:
 
 **Hard slice budget.** `sessionGuard.hardPromptTokens` (default **200k**; `0`
 disables it) sets `counters.budgetStop=true` when
-`estimateTokens(system + messages + tools) >= threshold` and queues one system
-note for the next request. `sessionGuard.scope` (default `"slice"`) decides what
+`estimateTokens(system + messages + tools) >= threshold` and queues one
+transient tail system note for the next request. `sessionGuard.scope` (default `"slice"`) decides what
 the threshold measures: `"slice"` sums `promptTokensLast` over the root session
 and every descendant known to the session index (fed by `session.created`
 events, at most 64 members per aggregation), so the hard note and the
@@ -968,8 +980,9 @@ picks the behaviour:
 
 The note is one-shot per stop: without a reset it never repeats; after a
 confirmed handoff compaction (prompt-budget reset) a new context growth queues it
-again. If the `system` push fails, pending is kept and retried on
-the next context, while `budgetStop` is already `true`. "Until the slice is
+again. If the tail-message push fails (a frozen/foreign `messages` array),
+pending is kept and retried on the next context, while `budgetStop` is already
+`true`. "Until the slice is
 closed" for `block`/`handoff` means the prompt-budget stop until a confirmed
 handoff reset; the cold-miss stop is not cleared by that reset. `blockedTools` counts
 refused calls. With `sessionGuard.enabled: false` the hard note and `budgetStop`
@@ -985,7 +998,7 @@ stays fail-open on its own errors.
 **Session output budget, advisories and read-backs.**
 `toolOutputGuard.maxCharsPerSession` (default **0**, off; recommended 2–4 million)
 counts every completed tool result — capped, protected or untouched — and queues
-one system note on the next request when the cumulative
+one transient tail system note on the next request when the cumulative
 `toolOutputChars >= maxCharsPerSession`. `toolOutputGuard.sessionMode` (default
 `"note"`) picks the behaviour: `note` only reminds; `stop` also arms the same
 `tool.execute.before` policy as the hard stop, so `shell`, `read`, `execute`,
@@ -1167,7 +1180,8 @@ part can be disabled with its `enabled` flag:
 ```
 
 The **event journal** (`options.sessionJournal`) is a separate, fail-open
-persistence of protocol facts: `reminder` (after a real system-prompt push),
+persistence of protocol facts: `reminder` (after a real note delivery, not a
+system-prompt change),
 `compaction` (confirmed or failed, after deduplication), `command` (a slash command
 ran), `validation` (the validator returned) and `cost-note` (the one-shot
 cold-cache note: `coldMisses`, `coldMissInputTokens`, `coldMissCostMicroUsd`). It
@@ -1206,7 +1220,7 @@ prompts.
 
 **Soft runtime budget.** `options.auditBudget` counts `tool.execute.after` events
 for the configured agents and, at `softToolCalls` (default **150**), queues one
-system note for the next context request: "stop collecting, mark `not_verified`,
+transient tail system note for the next context request: "stop collecting, mark `not_verified`,
 submit the SGR". It is delivered once per session, needs no compaction and works
 even with `sessionGuard.enabled = false`; it never blocks a tool call and never
 changes the result shape. Configuration: `{ "enabled": true, "softToolCalls": 150,
@@ -1221,7 +1235,7 @@ back to the default with a warning.
 "coldMissInputTokens": 130000, "coldMissCacheTokens": 20000,
 "coldMissPromptTokens": 150000, "maxColdMisses": 3, "maxColdCostUsd": 0.05 }`)
 classifies a cold miss by the rule above and, on reaching `maxColdMisses` or
-`maxColdCostUsd`, queues one system note for the next `session.context`: "Cold
+`maxColdCostUsd`, queues one transient tail system note for the next `session.context`: "Cold
 cache on a large prompt. Close the slice via handoff/state and start a new
 session; do not replay the whole history." Before delivery the trigger is
 re-checked against the current `coldMisses`: a cold→warm transition drops the
@@ -1276,8 +1290,10 @@ maxArtifactEntries: 500 }`.
   `orchestrator.uni`; only counters and booleans are stored, never paths.
 - When a root turn ends with source writes but no `audit+fix` (strict by
   default; `requirePair: false` accepts `audit`), one warning is queued and
-  injected into the root's **next context** as a system part, once per root. A
-  condition that disappears before delivery is dropped.
+  injected into the root's **next context** as one transient tail
+  `role:"system"` message on `messages`, once per root (the `system` parts stay
+  untouched for prefix caching; a legacy host without `messages` falls back to a
+  `system` part). A condition that disappears before delivery is dropped.
 - The artifact gate runs on a root idle/terminal when the root has writes or
   audit activity: it shallowly checks `handoff-*.md`/`state.md` in the location
   root, `docs/planning/` and the first 20 `audit-*` directories (the write guard
````

### `docs/en/session-discipline.md` (M, +6/-3)

```diff
@@ -163,9 +163,12 @@ The guard is a set of plugin hooks plus a compaction-event subscription, not a
 set of bans:
 
 - `session.context` — estimates the prompt and adds one short reminder when it
-  crosses a budget level. The reminder is injected once at a level transition,
-  not on every request; within a level the text is stable, so the prefix cache is
-  not broken.
+  crosses a budget level. Notes are appended as one transient tail
+  `role:"system"` message on `messages` (one text part per note), leaving the
+  system prompt, tools and history untouched for prefix caching; only a legacy
+  host without `messages` falls back to a `system` part. The reminder is
+  injected once at a level transition, not on every request; within a level the
+  text is stable.
 - compaction events — the `session.compaction` hook is registered on every host:
   it counts attempts (`compactionAttempts`) and sends a tentative note to the
   nearest request when the terminal event is delayed; the note names no
```

### `docs/planning/cache-ab-2026-12-21.md` (A, +17/-0)

```diff
new file mode 100644
@@ -0,0 +1,17 @@
+# Live A/B cache measurement — old system.push vs tail message (2026-12-21)
+
+- Scope: P2 evidence for P0 (`lib/context-notes.ts`): runtime notes moved from `input.system.push` to a transient tail `role:"system"` message on `input.messages`.
+- Old variant: base `8a7b6a2` (`system.push`). New variant: `e2b522f` (tail message). Both extracted via `git archive` to a temp directory with the repo `node_modules` junction; the working tree was not modified.
+- Host: OpenCode CLI 2.6.6 (`opencode-cli.exe`), `opencode run --standalone --agent orchestrator --model deepseek/deepseek-flash --format json --auto --archived`, one session per variant, 5 turns continued with `--session`.
+- Config: `{ mode: "light", locale: "en", sessionGuard: { promptTokensSoft: 1000, hardPromptTokens: 0, autoCompact: false } }`. Each user turn adds ~1k tokens of padding and asks for a short exact reply (`TURN-N-OK`, no tools), so the prompt crosses a new band every turn and the session-hygiene reminder is delivered on every turn in both variants (observed prompt growth ≈ +1.0–1.1k tokens/turn; total prompt ≈ 9.7k → 14.1k).
+- Data (`result.json` kept in `C:/Users/OniVe/AppData/Local/Temp/opencode/cache-ab/`, temp only):
+
+| Variant | Prompt tokens (5 turns) | Fresh input | Cache read | Cache read share | Cost USD | Warm turns 2–5 cache share | Warm cost USD |
+|---|---:|---:|---:|---:|---:|---:|---:|
+| old `system.push` (`8a7b6a2`) | 58 914 | 35 362 | 23 552 | 39.98% | 0.005408556 | 39.49% | 0.004546068 |
+| new tail message (`e2b522f`) | 59 241 | 10 985 | 48 256 | 81.46% | 0.002040918 | 89.07% | 0.001159980 |
+
+- Per-turn (new): fresh input stays ≈ 1.3k while cache read grows 4096 → 9344 → 10496 → 11520 → 12800. Per-turn (old): cache read stalls at 4864 while fresh input grows 5556 → 5866 → 6923 → 7980 → 9037.
+- Δ over 5 turns: cost −62.2%; warm turns 2–5: cost −74.5%. Output tokens equal (7/turn); reasoning tokens vary (old: 21 total, new: 379 total), so output/reasoning variance does not explain the saving; the saving is fresh-input/cache-read.
+- Caveats: n=1 per variant, single provider/model (DeepSeek prefix caching), one project location; cache retention is provider-side and can change. Absolute costs are small; the measured effect is the cache-read share and fresh-input delta on repeated reminder deliveries.
+- Conclusion: moving dynamic notes to the tail preserves the system/tools/history prefix cache on repeated note deliveries; keep the tail-message path as the default and record this as the P2 baseline for future long-session comparisons.
```

### `docs/planning/handoff-2026-12-21.md` (A, +27/-0)

```diff
new file mode 100644
@@ -0,0 +1,27 @@
+# Handoff 2026-12-21 — prompt-cache P0/P1 done, P2 measured
+
+## State
+
+- Repo: `E:/projects/ai/opencode-orchestrator-uni`
+- Branch: `fix/cache-notes-1` (base `8a7b6a2`, main not touched, nothing pushed)
+- Commits:
+  - `e2b522f` fix(prompt-cache): deliver runtime notes as tail system messages (P0)
+  - `66a9dba` docs(planning): record P0 prompt-cache tail-note completion
+  - `741fbc0` feat(prompt-cache): pin cache-stable surface and session reuse rule (P1)
+  - planning commit: `docs(planning): record P1 surface contract and P2 cache measurement` (plan + cache-ab + handoff)
+- Plan / measurement: `docs/planning/plan-prompt-cache-2026-12-21.md`, `docs/planning/cache-ab-2026-12-21.md`
+- Working tree after planning commit: clean; temp A/B dir `C:/Users/OniVe/AppData/Local/Temp/opencode/cache-ab` removed.
+
+## Done
+
+- **P0 (CN1):** `lib/context-notes.ts` appends one transient tail `{role:"system"}` message to `input.messages`; legacy `system` fallback only without `messages`; frozen messages keeps pending. Session-budget + protocol-guard use it; tests witness prefix invariance; EN/RU docs updated.
+- **P1 (CS1):** `test/plugin.test.ts` witness for unchanged agents/reference/models/tools across 3 context requests, same-mode `/uni`/RPC `setMode`, and `team→light→team→full→light` round-trip. Docs EN/RU reference + context-efficiency state the invariant.
+- **P1 (SR1):** `docs/{en,ru}/call-mechanics.md` and `agents/{en,ru}/orchestrator.md` require saved `sessionID` for any follow-up (re-audit, verifier, fix-runner continuation, arbiter); `test/consistency.test.ts` pins it both locales. RU lines compressed in place to fit prompt budgets (orchestrator 2332/2350, call-mechanics 3344/3350, mandatory sum 6670/6670).
+- **P2 measurement:** live A/B old `8a7b6a2` (`system.push`) vs new `e2b522f` (tail message), OpenCode 2.6.6, `deepseek/deepseek-flash`, 5 turns with a reminder each turn: old cache read 39.98% / $0.005409; new 81.46% / $0.002041 (−62.2%; warm turns 2–5: 89.07% / −74.5%). Details/caveats in `docs/planning/cache-ab-2026-12-21.md`.
+- **Verification:** `bun tools/kit-verify.ts` 6/6 ok; 1190 tests / 40 files (1188 pass, 2 skip, 0 fail); `locale-check` 17/17; P0 live probe `HYGIENE-SEEN`; P1 CS1/SR1/prompt-budget targeted tests pass.
+
+## Residual / next
+
+- Not merged to `main`, not pushed, no release. Branch is ready for owner review/audit and merge.
+- Static-prefix diet not done: RU mandatory prompt sum is at the cap (6670/6670); needs separate owner decision.
+- A/B is n=1 per variant, one provider/model; provider caching may change. This is the P2 baseline for future long-session comparisons.
```

### `docs/planning/plan-prompt-cache-2026-12-21.md` (A, +24/-0)

```diff
new file mode 100644
@@ -0,0 +1,24 @@
+# План: cache-friendly доставка runtime-заметок (2026-12-21)
+
+- Статус: **P0, P1, P2-замер выполнены** (ветка `fix/cache-notes-1`, база `8a7b6a2`; в `main` не смержен, не запушен)
+- Коммиты: `e2b522f` (P0 код/тесты/доки), `66a9dba` (P0 план), `741fbc0` (P1 surface contract + reuse rule)
+- Цель: снизить стоимость и cold-miss'ы prompt-кэша, не меняя качество аудита: динамические заметки плагина больше не мутируют системный промпт, а доставляются одним временным tail-сообщением; поверхность кэша закреплена контрактом.
+
+## Приоритеты улучшений
+
+1. **P0 — cache-friendly доставка runtime-заметок (выполнено).** `session-budget-hooks` и `protocol-guard/runtime` больше не добавляют заметки в `input.system`: `lib/context-notes.ts` (`appendContextNotes`) добавляет одно временное сообщение `role:"system"` в хвост `input.messages`; `system`, tools, модель и история остаются неизменным префиксом. Fallback на `system.push` — только если у хоста нет массива `messages`; frozen `messages` не откатывается в `system` и сохраняет pending.
+2. **P1 — стабильность tools/agent/model поверхности (выполнено).** Witness-тест CS1 в `test/plugin.test.ts` фиксирует снимок всей prompt-cache поверхности: kit-агенты (system/mode/permissions/description/model), `audit-kit` reference, определения/порядок/схемы/опции tools. Проверяется неизменность между запросами (`session.context` ×3), при same-mode `/uni`/RPC `setMode` (слой не пересобирается) и при реальных переключениях `team→light→team→full→light` (kit-агенты/reference/models переживают, tool map детерминирован). Доки EN/RU `reference.md` + `context-efficiency.md` описывают инвариант.
+3. **P1 — переиспользование субагентских сессий (выполнено).** `docs/{en,ru}/call-mechanics.md` и `agents/{en,ru}/orchestrator.md` требуют сохранять `sessionID` для любых продолжений (re-audit, верификатор, круг `fix-runner`, `arbiter` follow-up): новая сессия шлёт статический префикс холодным. Правило закреплено тестом SR1 в `test/consistency.test.ts` для обеих локалей.
+4. **P2 — статический префикс и большие выводы.** W1a prompt diet и `toolOutputGuard` уже в поставке; RU-бюджеты промптов вплотную к лимитам (orchestrator 2332/2350, call-mechanics 3344/3350, mandatory sum 6670/6670 токенов) — следующий шаг требует отдельного решения о сокращении статического префикса, не в этом срезе.
+5. **P2 — измерение cold-miss'ов (выполнено для P0).** Live A/B на OpenCode 2.6.6 / `deepseek/deepseek-flash` (5 ходов, напоминание каждый ход): старая версия `system.push` — cache read 39.98%, $0.005409; новая tail-message — cache read 81.46%, $0.002041 (−62.2%; тёплые ходы 2–5 — 89.07%, −74.5%). Методика, таблица и оговорки — `docs/planning/cache-ab-2026-12-21.md`.
+
+## Проверки
+
+- `bun tools/kit-verify.ts` → 6/6 ok (locale-check, release-truth, test, test-count, biome, tsc); **1190 тестов / 40 файлов** (1188 pass, 2 skip, 0 fail).
+- `test/prompt-budget.test.ts` проходит после правок EN/RU доков; `locale-check` 17/17.
+- Live-проба P0: OpenCode 2.6.6 с реальным плагином (`promptTokensSoft=1000`) — модель ответила `HYGIENE-SEEN`.
+- Live A/B P2: `docs/planning/cache-ab-2026-12-21.md` (n=1 на вариант, один провайдер/модель; кэш — провайдерский).
+
+## Следующий шаг
+
+- Ревью/аудит ветки `fix/cache-notes-1` (P0–P2), затем по решению владельца merge в `main`/релиз (push в `main` запускает semantic-release). Static-prefix diet — отдельный срез (бюджеты RU на пределе).
```

### `docs/ru/call-mechanics.md` (M, +1/-1)

```diff
@@ -9,7 +9,7 @@
 `subagent({agent, prompt, background?, sessionID?, model?})`
 
 - **foreground** — короткие зависимые шаги (факт-чек, арбитр, мета); **background** — долгие (пара, ред-тим); два вызова в блоке = параллель.
-- **sessionID** — только для resume (re-audit, верификация); вызов без сохранённого sessionID = дефект шага (новая сессия).
+- **sessionID** — resume любой сессии (re-audit/верификатор/круг fix-runner/арбитр); новая — под иную роль/срез: статический префикс холодно; без сохранённого — дефект.
 - **model** — только по решению владельца (гетерогенность — осознанный выбор, не дефолт).
 
 ## 3. Фазы
```

### `docs/ru/context-efficiency.md` (M, +4/-0)

```diff
@@ -40,6 +40,10 @@
 4. Динамический кейс: бриф, ревизия, diff, evidence, ФАКТ-ЧЕК.
 5. Даты, ID, ветки и пути — в конце или в артефакте, не в первых строках.
 
+Runtime-заметки плагинных хуков (напоминания session-budget, предупреждения protocol-guard) добавляются как одно транзиентное хвостовое `role:"system"`-сообщение в `messages`, а не в system prompt: system prompt, tools и история остаются нетронутыми для prefix cache (legacy-хост без `messages` откатывается к части в `system`).
+
+Инвариант prompt-cache поверхности: определения инструментов, порядок регистрации, описания и входные схемы, промпты, permissions и настроенные модели kit-агентов и reference `audit-kit` регистрируются один раз на режим; `/uni` или RPC `setMode` в том же режиме не пересобирает слой, а реальное переключение заменяет только слой режима (Team-сервис, guard'ы, инструменты), kit-агенты, reference и модели переживают его. Продолжения субагентов переиспользуют сохранённый `sessionID`, чтобы новая сессия не слала статический префикс холодным.
+
 Процессные документы читаются в фиксированном порядке `call-mechanics.md` → `process-ready-loop.md`; on-demand — только по триггеру (`root-runbook.md`: бриф, handoff, параллельные `fix-runner`, workspace; `instruction-other-session.md`: другой проект). Не вставляйте timestamp/random ID в начало промпта и не меняйте порядок блоков между вызовами: это ломает prefix cache.
 
 ## Diff-scoped контекст (PR/диапазон)
```

### `docs/ru/reference.md` (M, +31/-13)

````diff
@@ -131,6 +131,15 @@ kit-агенты активны везде.
   этом живут. Текущий ход доигрывает со старыми регистрациями, следующий
   запрос использует новый режим. Командный режим на корне
   (`tools.orch_uni.team_mode`) остаётся отдельным переключателем.
+- Prompt-cache поверхность: между запросами в одном режиме поверхность
+  prompt-кэша инвариантна — определения инструментов, порядок регистрации,
+  описания и входные схемы, промпты, permissions, description и настроенные
+  модели kit-агентов, а также reference `audit-kit` регистрируются один раз и
+  не мутируют запросом. `/uni` или RPC `setMode` в том же режиме не
+  пересобирает слой режима; реальное переключение заменяет только слой режима
+  (Team-сервис, guard'ы, инструменты), а kit-агенты, reference и модели
+  остаются живыми и прежними. Динамические runtime-заметки — транзиентные
+  хвостовые `role:"system"`-сообщения, не часть кэшируемого префикса.
 
 ## Защита записи
 
@@ -838,9 +847,12 @@ Runtime-часть — четыре хука (`session.context`, `session.compac
 - `session.context` — оценивает промпт (`system + messages + input.tools`, если
   запись tools имеет объявленную объектную форму; неизвестная форма не входит в
   оценку и помечает `estimatePartial`) и при переходе на новый уровень бюджета
-  добавляет одно короткое напоминание. Напоминание инжектится **один раз при
-  переходе уровня**, а не в каждом запросе; внутри уровня текст стабилен, поэтому
-  префикс-кэш не рвётся. При достижении `hardPromptTokens` (по умолчанию 200k)
+  добавляет одно короткое напоминание. Динамические заметки добавляются как
+  **одно транзиентное хвостовое `role:"system"`-сообщение в `messages`** (одна
+  text-часть на заметку), `system`, tools и история не меняются — prefix cache
+  остаётся целым; только legacy-хост без массива `messages` откатывается к части
+  в `system`. Напоминание инжектится **один раз при переходе уровня**, а не в
+  каждом запросе; внутри уровня текст стабилен. При достижении `hardPromptTokens` (по умолчанию 200k)
   ставится `budgetStop=true` и один раз добавляется жёсткое напоминание:
   остановить сбор, записать handoff/state; при `compactionTransfer: "handoff"`
   следующая компакция перенесёт его в эту же сессию, иначе — lossy/новая
@@ -905,7 +917,8 @@ Runtime-часть — четыре хука (`session.context`, `session.compac
 **Жёсткий бюджет среза.** `sessionGuard.hardPromptTokens` (по умолчанию
 **200k**; `0` выключает) при
 `estimateTokens(system + messages + tools) >= порога` выставляет
-`counters.budgetStop=true` и один раз ставит system-note к следующему запросу.
+`counters.budgetStop=true` и один раз ставит транзиентную хвостовую
+system-заметку к следующему запросу.
 `sessionGuard.scope` (по умолчанию `"slice"`) решает, что измеряет порог:
 `"slice"` суммирует `promptTokensLast` по root-сессии и всем потомкам,
 известным session index (питается событиями `session.created`, не более 64
@@ -963,8 +976,9 @@ Runtime-часть — четыре хука (`session.context`, `session.compac
 
 Note one-shot на каждый stop: без reset не повторяется; после подтверждённой
 handoff-компакции (prompt-budget reset) новый рост контекста снова ставит note.
-Если push в `system` не удался, pending сохраняется и повторяется на следующем
-контексте, а `budgetStop` уже `true`. «До закрытия среза» для `block`/`handoff`
+Если push хвостового сообщения не удался (замороженный/чужой массив
+`messages`), pending сохраняется и повторяется на следующем контексте, а
+`budgetStop` уже `true`. «До закрытия среза» для `block`/`handoff`
 означает prompt-budget stop до подтверждённого handoff reset; cold-miss stop
 этим reset не снимается. `blockedTools`
 считает отклонённые вызовы. При `sessionGuard.enabled: false` жёсткий note и
@@ -982,8 +996,8 @@ blocked»), и режим не делает вид, что блокирует. 
 `toolOutputGuard.maxCharsPerSession` (по умолчанию **0**, выключен;
 рекомендуется 2–4 млн) считает каждый завершённый вывод инструмента — урезанный,
 protected или нет — и при достижении
-`toolOutputChars >= maxCharsPerSession` ставит один system-note к следующему
-запросу. `toolOutputGuard.sessionMode` (по умолчанию `"note"`) задаёт поведение:
+`toolOutputChars >= maxCharsPerSession` ставит одну транзиентную хвостовую
+system-заметку к следующему запросу. `toolOutputGuard.sessionMode` (по умолчанию `"note"`) задаёт поведение:
 `note` только напоминает; `stop` дополнительно включает ту же политику
 `tool.execute.before`, что и жёсткий стоп, поэтому `shell`, `read`, `execute`,
 `subagent`, MCP/browse и не-артефактные записи отклоняются, а `orch_uni.*`,
@@ -1161,7 +1175,8 @@ handoff и уйти в native.
 ```
 
 **Журнал событий** (`options.sessionJournal`) — отдельный fail-open персист
-протокольных фактов: `reminder` (после реального push в системный промпт),
+протокольных фактов: `reminder` (после реальной доставки заметки, а не
+изменения system prompt),
 `compaction` (подтверждённая или неудачная, после дедупликации),
 `command` (слэш-команда отработала), `validation` (валидатор вернул ответ) и
 `cost-note` (однократная подсказка о холодном кэше: `coldMisses`,
@@ -1200,7 +1215,7 @@ snapshot, ревизия и матрица заявок идут в оба пр
 
 **Мягкий runtime-бюджет.** `options.auditBudget` считает события
 `tool.execute.after` для заданных агентов и на `softToolCalls` (по умолчанию
-**150**) ставит одно системное напоминание к следующему запросу контекста:
+**150**) ставит одно транзиентное хвостовое system-напоминание к следующему запросу контекста:
 «останови сбор, зафиксируй `not_verified`, сдай SGR». Оно доставляется один раз
 на сессию, не требует компакции и работает даже при
 `sessionGuard.enabled = false`; инструменты не блокируются, формат результата не
@@ -1216,8 +1231,8 @@ opt-in и никогда не блокировка. Пустой список о
 true, "coldMissInputTokens": 130000, "coldMissCacheTokens": 20000,
 "coldMissPromptTokens": 150000, "maxColdMisses": 3, "maxColdCostUsd": 0.05 }`)
 классифицирует холодный промах по правилу выше и при достижении
-`maxColdMisses` или `maxColdCostUsd` один раз на сессию ставит system-note к
-следующему `session.context`: «Холодный кэш на большом промпте. Закрой срез по
+`maxColdMisses` или `maxColdCostUsd` один раз на сессию ставит транзиентную
+хвостовую system-заметку к следующему `session.context`: «Холодный кэш на большом промпте. Закрой срез по
 handoff/state и начни новую сессию; не переигрывай всю историю». Перед доставкой
 триггер перепроверяется по текущим `coldMisses`: если промах стал тёплым
 (cold→warm), pending снимается без note, и one-shot не расходуется; при
@@ -1273,7 +1288,10 @@ requirePair: true, artifactWarnings: true, maxArtifactEntries: 500 }`.
 - Если ход root'а закончился правками в исходники без `audit+fix` (строго по
   умолчанию; `requirePair: false` принимает `audit`), одно предупреждение
   ставится в очередь и вставляется в **следующий контекст** root'а как
-  system-part, один раз на root. Условие, исчезнувшее до доставки, снимается.
+  одно транзиентное хвостовое `role:"system"`-сообщение в `messages`, один раз
+  на root (`system`-части, tools и история не меняются — prefix cache цел;
+  legacy-хост без `messages` откатывается к части в `system`). Условие,
+  исчезнувшее до доставки, снимается.
 - Артефактный гейт срабатывает на idle/terminal root'а, когда у root'а есть
   правки или аудит-активность: поверхностно проверяются `handoff-*.md`/`state.md`
   в корне location, `docs/planning/` и первых 20 каталогах `audit-*` (write-guard
````

### `docs/ru/session-discipline.md` (M, +6/-3)

```diff
@@ -159,9 +159,12 @@ compare-and-swap), поэтому многопроцессные счётчик
 Guard — это хуки плагина и подписка на события компакции, а не запреты:
 
 - `session.context` — оценивает промпт и добавляет одно короткое напоминание при
-  переходе на новый уровень бюджета. Напоминание инжектится один раз при
-  переходе уровня, а не в каждом запросе; внутри уровня текст стабилен, поэтому
-  префикс-кэш не рвётся.
+  переходе на новый уровень бюджета. Заметки добавляются как одно транзиентное
+  хвостовое `role:"system"`-сообщение в `messages` (одна text-часть на заметку),
+  system prompt, tools и история не меняются — prefix cache цел; только
+  legacy-хост без `messages` откатывается к части в `system`. Напоминание
+  инжектится один раз при переходе уровня, а не в каждом запросе; внутри уровня
+  текст стабилен.
 - события компакции — хук `session.compaction` регистрируется всегда: он считает
   попытки (`compactionAttempts`) и отдаёт tentative-напоминание ближайшему
   запросу при задержке терминального события; напоминание не называет номер
```

### `lib/context-notes.ts` (A, +40/-0)

```diff
new file mode 100644
@@ -0,0 +1,40 @@
+/**
+ * context-notes — cache-friendly delivery of dynamic runtime notes.
+ *
+ * A host `session.context` payload carries a mutable `system: SystemPart[]` and
+ * `messages: Message[]`. Appending a note to `system` changes the provider's
+ * system-prompt prefix on every delivery and can invalidate prompt caching of
+ * tools, system and conversation history. The host accepts a mid-conversation
+ * `role: "system"` message, so notes are appended as one transient tail system
+ * message on `messages` instead: `system`, tools and history stay untouched.
+ * Only a legacy/malformed host without a `messages` array falls back to the
+ * old `system` part push.
+ *
+ * Leaf module: no imports, so the dependency graph stays acyclic.
+ */
+
+/**
+ * Append dynamic notes to the request as one tail `role:"system"` message with
+ * one text part per note (order preserved). Falls back to `system` parts only
+ * when `messages` is not an array; throws `TypeError` when neither exists.
+ */
+export function appendContextNotes(input: unknown, notes: readonly string[]): void {
+  if (notes.length === 0) return
+  const payload = input as { messages?: unknown; system?: unknown } | null | undefined
+  if (payload === null || payload === undefined) {
+    throw new TypeError("context hook input has neither messages nor system array")
+  }
+  if (Array.isArray(payload.messages)) {
+    payload.messages.push({
+      role: "system",
+      content: notes.map((text) => ({ type: "text", text })),
+    })
+    return
+  }
+  if (Array.isArray(payload.system)) {
+    const system = payload.system as { type: "text"; text: string }[]
+    system.push(...notes.map((text) => ({ type: "text" as const, text })))
+    return
+  }
+  throw new TypeError("context hook input has neither messages nor system array")
+}
```

### `lib/protocol-guard.ts` (M, +3/-1)

```diff
@@ -24,7 +24,9 @@
  * (with `requirePair`), or — for a root terminal with writes/audit activity —
  * the artifact gate finds no `handoff-*.md`/`state.md` in the root or
  * `docs/planning/` and no top-level `reports/*.md`, a warning is queued. It is
- * injected **once per root on the next `context` hook**, as one system part; a
+ * injected **once per root on the next `context` hook**, as one transient tail
+ * `role:"system"` message on `messages` (the `system` parts stay untouched for
+ * prefix caching; a host without `messages` falls back to a `system` part); a
  * condition that disappears before delivery is dropped. File names, paths and
  * prompt text never enter the journal, metadata or the warning.
  *
```

### `lib/protocol-guard/runtime.ts` (M, +9/-8)

```diff
@@ -5,6 +5,7 @@
  * ./artifacts, ./persist).
  */
 import type { Plugin } from "@opencode/plugin"
+import { appendContextNotes } from "../context-notes"
 import { asyncIteratorOf } from "../session-budget"
 import { errorMessage } from "../util"
 import { ArtifactScanCache, artifactSignature } from "./artifacts"
@@ -522,10 +523,10 @@ export async function createProtocolGuard(
     await classifyRoot(sessionID)
   }
 
-  /** Inject queued warnings into the root's next context, as one system part. */
+  /** Inject queued warnings into the root's next context as one transient tail system message. */
   const onContext = async (input: unknown): Promise<void> => {
     const payload = input as
-      | { readonly sessionID?: unknown; readonly system?: Array<{ type: "text"; text: string }> }
+      | { readonly sessionID?: unknown; readonly system?: unknown; readonly messages?: unknown }
       | null
       | undefined
     if (payload === null || payload === undefined) return
@@ -546,12 +547,12 @@ export async function createProtocolGuard(
       if (state.pendingLoop) parts.push(loopWarningText(locale, state.writes))
       if (state.pendingArtifacts) parts.push(artifactWarningText(locale))
       if (parts.length === 0) return
-      const system = payload.system
-      if (!Array.isArray(system)) return
-      // All warnings in one part: one text block, one delivery point.
-      system.push({ type: "text", text: parts.join("\n") })
-      // Flags move only after the push succeeded: a rejected push keeps the
-      // warning queued for the next request.
+      // All warnings in one note: one text block, one delivery point, appended
+      // as a transient tail `role:"system"` message so the system prompt prefix
+      // stays cacheable; a legacy host without `messages` falls back to `system`.
+      appendContextNotes(payload, [parts.join("\n")])
+      // Flags move only after the append succeeded: a rejected push (frozen
+      // messages/system) keeps the warning queued for the next request.
       if (state.pendingLoop) {
         state.pendingLoop = false
         state.warnedLoop = true
```

### `lib/session-budget-compaction.ts` (M, +1/-1)

```diff
@@ -293,7 +293,7 @@ export function startCompactionEvents(
                 state.pendingHardStop = false
                 // The note path and size come only from our own pending
                 // result; host-provided metadata is never injected into the
-                // system prompt.
+                // context note.
                 state.pendingHandoffNote = pendingHandoff
                 state.tentative = false
                 store.requestPersist(sessionID)
```

### `lib/session-budget-hooks.ts` (M, +13/-6)

```diff
@@ -10,6 +10,7 @@
  * leaves, so the dependency graph stays acyclic.
  */
 import path from "node:path"
+import { appendContextNotes } from "./context-notes"
 import type { SessionGuardEnv } from "./session-budget-contract"
 import {
   ADVISORY_TOOLS,
@@ -151,9 +152,12 @@ interface ExecuteAfterInput {
 
 /**
  * `session.context`: estimate the prompt, keep the counters, deliver the
- * one-shot notes/reminders and, on the first soft-band crossing, ask the host
- * for one compaction. The body is the pre-extraction hook verbatim; only the
- * captured closure variables are now read from `env`.
+ * one-shot notes/reminders as one transient tail `role:"system"` message on
+ * `messages` (the `system` parts stay untouched for prefix caching; a legacy
+ * host without `messages` falls back to a `system` part) and, on the first
+ * soft-band crossing, ask the host for one compaction. The body is the
+ * pre-extraction hook verbatim; only the captured closure variables are now
+ * read from `env`.
  */
 export function createContextHook(env: SessionGuardEnv): (input: ContextHookInput) => Promise<void> {
   const { config, locale, warn, store, flags, journal } = env
@@ -372,10 +376,13 @@ export function createContextHook(env: SessionGuardEnv): (input: ContextHookInpu
         if (persistNeeded) store.requestPersist(sessionID)
         return
       }
-      input.system.push(...parts.map((text) => ({ type: "text" as const, text })))
+      appendContextNotes(input, parts)
       // Marks move only after the reminder was actually delivered to the
-      // request: a host whose `system` array rejects the push (frozen/foreign
-      // array) must not lose the note for this level forever.
+      // request: a host whose `messages` (or legacy `system`) array rejects the
+      // push (frozen/foreign array) must not lose the note for this level
+      // forever. Notes ride as one transient tail `role:"system"` message on
+      // `messages`, so the system prompt prefix, tools and history stay
+      // cacheable.
       if (config.session.enabled) {
         state.band = level
         if (deliveredCompactions > 0) state.pendingConfirmed = 0
```

### `lib/session-budget-options.ts` (M, +6/-4)

```diff
@@ -10,8 +10,9 @@ import { asRecord } from "./util"
 
 /**
  * How a reached hard slice budget is handled: `note` keeps the v0.9 behaviour
- * (one system note, tools stay usable); `block` also refuses expensive tool
- * calls until the slice is closed; `handoff` is `block` with a stronger note.
+ * (one tail system note on the next context, tools stay usable); `block` also
+ * refuses expensive tool calls until the slice is closed; `handoff` is `block`
+ * with a stronger note.
  * `block`/`handoff` are opt-in and degrade to `note` when the host has no
  * `tool.execute.before` hook.
  */
@@ -26,8 +27,9 @@ export type HardStopMode = "note" | "block" | "handoff"
 export type SessionGuardScope = "session" | "slice"
 
 /**
- * How a reached session output budget is handled: `note` queues one system note
- * and keeps every tool usable; `stop` additionally refuses expensive tools
+ * How a reached session output budget is handled: `note` queues one tail system
+ * note on the next context and keeps every tool usable; `stop` additionally
+ * refuses expensive tools
  * through the same `tool.execute.before` policy as the hard stop (`orch_uni.*`,
  * `question` and artifact writes stay available). `stop` is opt-in.
  */
```

### `lib/session-budget.ts` (M, +7/-4)

```diff
@@ -11,10 +11,13 @@
  * - `session.context`  — estimate the prompt (`system + messages + input.tools`
  *   when the tools record has the declared object shape), keep counters, and,
  *   when the estimate crosses a budget band or a compaction just happened,
- *   append one short reminder to the request's system parts. The reminder text is
- *   constant within a band, so prefix caching is not broken on every turn. At
- *   the first soft-band crossing it may request one host compaction
- *   (`ctx.session.compact`) — the plugin itself makes no LLM call;
+ *   append the short reminder(s) as one transient tail `role:"system"` message
+ *   on `messages` (one text part per note), leaving the `system` parts, tools
+ *   and history untouched for prefix caching; a legacy host without `messages`
+ *   falls back to `system` parts. The reminder text is constant within a band,
+ *   so prefix caching is not broken on every turn. At the first soft-band
+ *   crossing it may request one host compaction (`ctx.session.compact`) — the
+ *   plugin itself makes no LLM call;
  * - `tool.execute.before` — opt-in (`sessionGuard.hardStopMode: "block" |
  *   "handoff"`): after `budgetStop` or the cold-miss limit, refuse expensive
  *   calls (`shell`, `bash`, `read`, `execute`, `subagent`, MCP/browse, writes
```

### `test/consistency.test.ts` (M, +57/-1)

```diff
@@ -329,10 +329,66 @@ describe("agent prompt caps match the tool", () => {
   })
 })
 
+// SR1: follow-up calls resume the existing subagent session; a fresh session
+// re-sends the static kit/tool prefix cold. Wording may change, the reuse and
+// cold-prefix semantics may not disappear from either locale.
+describe("subagent session reuse rule", () => {
+  test("call-mechanics and orchestrator prompts pin sessionID reuse for follow-ups", async () => {
+    const markers = {
+      en: {
+        callMechanicsReuse: /sessionID[^\n]*\b(?:resume|reuse|re-use|continue)\b/i,
+        callMechanicsRoles: /\b(?:fix-runner|arbiter)\b/i,
+        callMechanicsCold:
+          /\b(?:cold|static)\b[^\n]*\b(?:prefix|kit|tool)\b|\b(?:prefix|kit|tool)\b[^\n]*\b(?:cold|static)\b/i,
+        orchestratorReuse: /\bsaved\s+sessionID\b/i,
+        orchestratorFollowUp: /\b(?:follow-?ups?|continuation|fix-runner|arbiter)\b/i,
+        orchestratorCold: /\bcold\b[^\n]*\bprefix\b|\bprefix\b[^\n]*\bcold\b/i,
+      },
+      ru: {
+        callMechanicsReuse: /sessionID[^\n]*(?:resume|переиспольз|продолж)/i,
+        callMechanicsRoles: /(?:fix-runner|арбитр)/i,
+        callMechanicsCold:
+          /(?:холодн|cold|статическ)[^\n]*(?:префикс|кит|инструмент)|(?:префикс|кит|инструмент)[^\n]*(?:холодн|cold|статическ)/i,
+        orchestratorReuse: /сохранённ\S*\s+sessionID/i,
+        orchestratorFollowUp: /(?:продолж|fix-runner|арбитр)/i,
+        orchestratorCold: /холодн[^\n]*префикс|префикс[^\n]*холодн/i,
+      },
+    } as const
+    for (const locale of SUPPORTED_LOCALES) {
+      const expected = markers[locale]
+      const callMechanics = await readFile(path.join(DOCS_DIRECTORY, locale, "call-mechanics.md"), "utf8")
+      const callLine = callMechanics
+        .split(/\r?\n/)
+        .find(
+          (line) =>
+            line.includes("sessionID") &&
+            (expected.callMechanicsReuse.test(line) || /sessionID[^\n]*(?:resume|переиспольз|продолж)/i.test(line)),
+        )
+      expect(callLine, `${locale}/call-mechanics.md has a sessionID reuse bullet`).toBeDefined()
+      expect(callLine ?? "", `${locale}/call-mechanics.md names follow-up roles`).toMatch(expected.callMechanicsRoles)
+      expect(callLine ?? "", `${locale}/call-mechanics.md names the cold static prefix`).toMatch(
+        expected.callMechanicsCold,
+      )
+
+      const orchestrator = await readFile(path.join(AGENTS_DIRECTORY, locale, "orchestrator.md"), "utf8")
+      const orchestratorLine = orchestrator
+        .split(/\r?\n/)
+        .find((line) => line.includes("sessionID") && expected.orchestratorReuse.test(line))
+      expect(orchestratorLine, `${locale}/orchestrator.md reuses the saved sessionID`).toBeDefined()
+      expect(orchestratorLine ?? "", `${locale}/orchestrator.md names follow-up reuse`).toMatch(
+        expected.orchestratorFollowUp,
+      )
+      expect(orchestratorLine ?? "", `${locale}/orchestrator.md names the cold static prefix`).toMatch(
+        expected.orchestratorCold,
+      )
+    }
+  })
+})
+
 // R6-5/R7-7: both READMEs state the same shipped test count and the same file
 // count, and the English count equals the pinned constant, so a round that adds
 // tests cannot leave both locales stale at the same old number.
-const SHIPPED_TEST_COUNT = 1184
+const SHIPPED_TEST_COUNT = 1190
 describe("README test count", () => {
   test("both READMEs agree on the shipped test count and 40 files", async () => {
     const guards = [
```

### `test/plugin.test.ts` (M, +150/-0)

```diff
@@ -1849,6 +1849,156 @@ describe("runtime mode switching (/uni, RPC, persistence, Desktop bridge)", () =
     expect(harness.registrations.sessionHooks).toBe(lightHooks)
   })
 
+  test("CS1: prompt-cache surface stays identical across requests, same-mode mode calls and real switches", async () => {
+    const harness = await runSetup({
+      mode: "team",
+      locale: "en",
+      model: "deepseek/deepseek-flash",
+      agents: { meta: "deepseek/deepseek-reasoner" },
+    })
+    type ToolSnapshot = { readonly description: unknown; readonly input: unknown; readonly options: unknown }
+    type SurfaceSnapshot = {
+      readonly agents: readonly (readonly [string, AgentDraft])[]
+      readonly models: readonly (readonly [string, unknown])[]
+      readonly references: readonly (readonly [string, unknown])[]
+      readonly toolOrder: readonly string[]
+      readonly tools: Readonly<Record<string, ToolSnapshot>>
+    }
+    const snapshot = (target: ReturnType<typeof createHarness>): SurfaceSnapshot => {
+      const agents = [...target.agents.entries()]
+        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
+        .map(([id, draft]) => [id, structuredClone(draft)] as const)
+      const models = agents.map(([id, draft]) => [id, structuredClone(draft.model)] as const)
+      const references = [...target.references.entries()]
+        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
+        .map(([name, source]) => [name, structuredClone(source)] as const)
+      const toolOrder = [...target.tools.keys()]
+      const tools: Record<string, ToolSnapshot> = {}
+      for (const id of toolOrder) {
+        const tool = target.tools.get(id) as ToolSnapshot
+        tools[id] = {
+          description: tool.description,
+          input: structuredClone(tool.input),
+          options: structuredClone(tool.options),
+        }
+      }
+      return { agents, models, references, toolOrder, tools }
+    }
+    const coreToolPart = (surface: SurfaceSnapshot) => {
+      const toolOrder = surface.toolOrder.filter((id) => CORE_TOOL_IDS.includes(id))
+      return {
+        toolOrder,
+        tools: Object.fromEntries(toolOrder.map((id) => [id, surface.tools[id]])),
+      }
+    }
+    const invokeContext = async (target: ReturnType<typeof createHarness>): Promise<void> => {
+      const hooks = target.sessionHooks.get("context") ?? []
+      expect(hooks.length).toBeGreaterThan(0)
+      for (let round = 0; round < 3; round += 1) {
+        const payload = {
+          sessionID: "ses_surface",
+          system: [] as { readonly type: "text"; readonly text: string }[],
+          messages: [] as unknown[],
+          tools: {} as Record<string, unknown>,
+        }
+        for (const hook of hooks) await (hook as (input: unknown) => Promise<void> | void)(payload)
+        expect(payload.system).toEqual([])
+      }
+    }
+
+    const initial = snapshot(harness)
+    const initialRegistrations = { ...harness.registrations }
+    expect(harness.tools.size).toBe(17)
+    expect(harness.tools.size).toBe(CORE_TOOL_IDS.length + TEAM_TOOL_IDS.length)
+    expect([...harness.tools.keys()].sort()).toEqual([...CORE_TOOL_IDS, ...TEAM_TOOL_IDS].sort())
+    expect(initial.toolOrder.filter((id) => CORE_TOOL_IDS.includes(id))).toEqual(
+      initial.toolOrder.slice(0, CORE_TOOL_IDS.length),
+    )
+    expect(harness.references.has(REFERENCE_NAME)).toBe(true)
+    expect(harness.agents.size).toBe(9)
+    expect(harness.agents.get("meta")?.model).toEqual({ providerID: "deepseek", id: "deepseek-reasoner" })
+    expect(harness.agents.get("empiric")?.model).toEqual({ providerID: "deepseek", id: "deepseek-flash" })
+    expect(initialRegistrations.agent).toBe(1)
+    expect(initialRegistrations.reference).toBe(1)
+    expect(initialRegistrations.tool).toBe(1)
+
+    // Repeated requests run the context hooks but must not mutate the cached surface.
+    await invokeContext(harness)
+    expect(snapshot(harness)).toEqual(initial)
+    expect({ ...harness.registrations }).toEqual(initialRegistrations)
+    expect(harness.agentTransformDisposals).toBe(0)
+    expect(harness.referenceTransformDisposals).toBe(0)
+
+    // Same-mode /uni and RPC setMode keep the source/config store in sync without rebuilding the layer.
+    await executeUni(harness, "/uni team")
+    expect(snapshot(harness)).toEqual(initial)
+    expect({ ...harness.registrations }).toEqual(initialRegistrations)
+    expect(harness.toolTransformDisposals).toBe(0)
+    expect(await callRpc(harness, "setMode", { mode: "team" })).toEqual({
+      mode: "team",
+      source: "stored",
+      configuredMode: "team",
+    })
+    expect(snapshot(harness)).toEqual(initial)
+    expect({ ...harness.registrations }).toEqual(initialRegistrations)
+    expect(harness.toolTransformDisposals).toBe(0)
+
+    // A real switch replaces only the mode layer: the light tool map is the core subset of team's.
+    await executeUni(harness, "/uni light")
+    const light = snapshot(harness)
+    expect(harness.tools.size).toBe(CORE_TOOL_IDS.length)
+    expect([...harness.tools.keys()].sort()).toEqual([...CORE_TOOL_IDS].sort())
+    expect(light.agents).toEqual(initial.agents)
+    expect(light.models).toEqual(initial.models)
+    expect(light.references).toEqual(initial.references)
+    expect(light.toolOrder).toEqual(coreToolPart(initial).toolOrder)
+    expect(light.tools).toEqual(coreToolPart(initial).tools)
+    expect(harness.registrations.agent).toBe(1)
+    expect(harness.registrations.reference).toBe(1)
+    expect(harness.agentTransformDisposals).toBe(0)
+    expect(harness.referenceTransformDisposals).toBe(0)
+
+    await executeUni(harness, "/uni team")
+    const teamAgain = snapshot(harness)
+    expect(teamAgain.agents).toEqual(initial.agents)
+    expect(teamAgain.models).toEqual(initial.models)
+    expect(teamAgain.references).toEqual(initial.references)
+    expect(teamAgain.toolOrder).toEqual(initial.toolOrder)
+    expect(teamAgain.tools).toEqual(initial.tools)
+    expect(harness.registrations.agent).toBe(1)
+    expect(harness.registrations.reference).toBe(1)
+    expect(harness.agentTransformDisposals).toBe(0)
+    expect(harness.referenceTransformDisposals).toBe(0)
+
+    // Full adds guards/hooks but keeps the same kit agents, reference, models and tool definitions.
+    await executeUni(harness, "/uni full")
+    const full = snapshot(harness)
+    expect(full.agents).toEqual(initial.agents)
+    expect(full.models).toEqual(initial.models)
+    expect(full.references).toEqual(initial.references)
+    expect(full.toolOrder).toEqual(initial.toolOrder)
+    expect(full.tools).toEqual(initial.tools)
+    expect(harness.registrations.permissionHooks).toBeGreaterThan(0)
+    await invokeContext(harness)
+    expect(snapshot(harness)).toEqual(full)
+    expect(harness.registrations.agent).toBe(1)
+    expect(harness.registrations.reference).toBe(1)
+    expect(harness.agentTransformDisposals).toBe(0)
+    expect(harness.referenceTransformDisposals).toBe(0)
+
+    await executeUni(harness, "/uni light")
+    const lightAgain = snapshot(harness)
+    expect(lightAgain.agents).toEqual(initial.agents)
+    expect(lightAgain.models).toEqual(initial.models)
+    expect(lightAgain.references).toEqual(initial.references)
+    expect(lightAgain.toolOrder).toEqual(light.toolOrder)
+    expect(lightAgain.tools).toEqual(light.tools)
+    expect(harness.registrations.agent).toBe(1)
+    expect(harness.registrations.reference).toBe(1)
+    expect(harness.agentTransformDisposals).toBe(0)
+    expect(harness.referenceTransformDisposals).toBe(0)
+  })
+
   test("/uni with no argument reports status; invalid arguments reject and change nothing", async () => {
     const harness = await runSetup({ mode: "light", locale: "en" })
     await executeUni(harness, "/uni")
```

### `test/protocol-guard.test.ts` (M, +75/-5)

```diff
@@ -118,10 +118,26 @@ interface SessionHarness {
   readonly signals: AbortSignal[]
   readonly disposed: () => number
   push(event: unknown): Promise<void>
-  context(sessionID: string): Promise<string[]>
+  context(sessionID: string, payload?: ContextPayload): Promise<string[]>
   dispose(): Promise<void>
 }
 
+interface ContextPayload {
+  readonly system?: { type: "text"; text: string }[]
+  readonly messages?: unknown[]
+}
+
+/** Text parts of the transient tail `role:"system"` messages appended by the context hook. */
+function tailSystemTexts(messages: readonly unknown[]): string[] {
+  return messages.flatMap((message): string[] => {
+    const entry = message as { readonly role?: unknown; readonly content?: unknown } | null | undefined
+    if (entry?.role !== "system" || !Array.isArray(entry.content)) return []
+    return entry.content
+      .map((part) => (part as { readonly text?: unknown } | null | undefined)?.text)
+      .filter((text): text is string => typeof text === "string")
+  })
+}
+
 function created(
   sessionID: string,
   options: {
@@ -258,11 +274,12 @@ async function setup(options: HarnessOptions = {}): Promise<SessionHarness> {
       stream.push(event)
       await drain()
     },
-    context: async (sessionID) => {
+    context: async (sessionID, payload) => {
       contextInputs.push(sessionID)
-      const system: { type: "text"; text: string }[] = []
-      for (const hook of contextHooks) await hook({ sessionID, system, messages: [] })
-      return system.map((part) => part.text)
+      const system = payload?.system ?? []
+      const messages = payload?.messages ?? []
+      for (const hook of contextHooks) await hook({ sessionID, system, messages })
+      return tailSystemTexts(messages)
     },
     dispose: async () => {
       await guard.cleanup()
@@ -1175,3 +1192,56 @@ describe("protocol guard: incremental scans", () => {
     expect(await harness.guard.snapshot(harness.sessionID)).toBeUndefined()
   })
 })
+
+describe("protocol guard: tail system note delivery", () => {
+  async function withPendingLoopWarning(): Promise<SessionHarness> {
+    const harness = await setup({ config: { artifactWarnings: false } })
+    await harness.push(created(harness.sessionID))
+    harness.guard.recordWrite({
+      sessionID: harness.sessionID,
+      agent: "fix-runner",
+      action: "edit",
+      resources: ["src/x.ts"],
+      effect: "allow",
+    })
+    await harness.push(terminal(harness.sessionID))
+    return harness
+  }
+
+  test("a warning rides as one tail system message and leaves system untouched", async () => {
+    const harness = await withPendingLoopWarning()
+    const system: { type: "text"; text: string }[] = [{ type: "text", text: "BASE-SYSTEM" }]
+    const userMessage = { role: "user", content: [{ type: "text", text: "hello" }] }
+    const messages: unknown[] = [userMessage]
+
+    const delivered = await harness.context(harness.sessionID, { system, messages })
+    expect(delivered).toHaveLength(1)
+    expect(delivered[0]).toContain("Protocol:")
+    expect(system).toEqual([{ type: "text", text: "BASE-SYSTEM" }])
+    expect(messages).toHaveLength(2)
+    expect(messages[0]).toEqual(userMessage)
+    const tail = messages[1] as { role?: unknown; content?: { type?: unknown; text?: unknown }[] }
+    expect(tail.role).toBe("system")
+    expect(tail.content).toHaveLength(1)
+    expect(tail.content?.[0]?.type).toBe("text")
+    expect(tail.content?.[0]?.text).toContain("Protocol:")
+    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(true)
+    expect(await harness.context(harness.sessionID)).toEqual([])
+  })
+
+  test("frozen messages reject delivery, keep the warning pending and deliver it next context", async () => {
+    const harness = await withPendingLoopWarning()
+    const system: { type: "text"; text: string }[] = []
+    const frozen = Object.freeze([]) as unknown as unknown[]
+
+    expect(await harness.context(harness.sessionID, { system, messages: frozen })).toEqual([])
+    // No fallback to system when messages exists but rejects the push.
+    expect(system).toEqual([])
+    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(false)
+
+    const delivered = await harness.context(harness.sessionID)
+    expect(delivered).toHaveLength(1)
+    expect(delivered[0]).toContain("Protocol:")
+    expect((await harness.guard.snapshot(harness.sessionID))?.warnedLoop).toBe(true)
+  })
+})
```

### `test/session-budget.test.ts` (M, +218/-140)

```diff
@@ -304,6 +304,18 @@ function contextInput(sessionID: string, chars: number) {
   }
 }
 
+/** Text parts of the transient tail `role:"system"` messages appended by the context hook. */
+function contextNotes(input: { readonly messages?: unknown }): string[] {
+  if (!Array.isArray(input.messages)) return []
+  return input.messages.flatMap((message): string[] => {
+    const entry = message as { readonly role?: unknown; readonly content?: unknown } | null | undefined
+    if (entry?.role !== "system" || !Array.isArray(entry.content)) return []
+    return entry.content
+      .map((part) => (part as { readonly text?: unknown } | null | undefined)?.text)
+      .filter((text): text is string => typeof text === "string")
+  })
+}
+
 /** The compaction hook payload: `result` is the mutable field the host applies. */
 function compactionInput(sessionID: string) {
   return {
@@ -661,21 +673,21 @@ describe("audit budget", () => {
     await callAuditTools(tool, s, "empiric", 149)
     const before = contextInput(s, 100)
     await context(before)
-    expect(before.system).toHaveLength(0)
+    expect(contextNotes(before)).toHaveLength(0)
 
     await callAuditTools(tool, s, "empiric", 1)
     const at = contextInput(s, 100)
     await context(at)
-    expect(at.system).toHaveLength(1)
-    expect(at.system[0]?.text).toContain("[Бюджет аудита]")
-    expect(at.system[0]?.text).toContain("150")
-    expect(at.system[0]?.text).toContain("not_verified")
-    expect(at.system[0]!.text.length).toBeLessThanOrEqual(300)
+    expect(contextNotes(at)).toHaveLength(1)
+    expect(contextNotes(at)[0]).toContain("[Бюджет аудита]")
+    expect(contextNotes(at)[0]).toContain("150")
+    expect(contextNotes(at)[0]).toContain("not_verified")
+    expect(contextNotes(at)[0]!.length).toBeLessThanOrEqual(300)
 
     await callAuditTools(tool, s, "empiric", 1)
     const after = contextInput(s, 100)
     await context(after)
-    expect(after.system).toHaveLength(0)
+    expect(contextNotes(after)).toHaveLength(0)
     expect(budget.stats(s).toolCalls).toBe(151)
     expect(budget.stats(s).reminders).toBe(1)
   })
@@ -696,22 +708,22 @@ describe("audit budget", () => {
     await callAuditTools(tool, prefixed, "audit-empiric", 150)
     const first = contextInput(prefixed, 100)
     await context(first)
-    expect(first.system).toHaveLength(1)
-    expect(first.system[0]?.text).toContain("[Audit budget]")
-    expect(first.system[0]?.text).toContain("not_verified")
+    expect(contextNotes(first)).toHaveLength(1)
+    expect(contextNotes(first)[0]).toContain("[Audit budget]")
+    expect(contextNotes(first)[0]).toContain("not_verified")
 
     const suffixed = sessionFor("audit_suffixed")
     await callAuditTools(tool, suffixed, "AUDIT-invariant-d", 150)
     const second = contextInput(suffixed, 100)
     await context(second)
-    expect(second.system).toHaveLength(1)
+    expect(contextNotes(second)).toHaveLength(1)
 
     for (const agent of ["fix-runner", "meta", "build"]) {
       const other = sessionFor("audit_other")
       await callAuditTools(tool, other, agent, 160)
       const quiet = contextInput(other, 100)
       await context(quiet)
-      expect(quiet.system, agent).toHaveLength(0)
+      expect(contextNotes(quiet), agent).toHaveLength(0)
     }
     expect(budget.stats(prefixed).reminders).toBe(1)
   })
@@ -726,7 +738,7 @@ describe("audit budget", () => {
     await callAuditTools(tool, s, "empiric", 160)
     const input = contextInput(s, 100)
     await context(input)
-    expect(input.system).toHaveLength(0)
+    expect(contextNotes(input)).toHaveLength(0)
   })
 
   test("the note is delivered even when sessionGuard is disabled", async () => {
@@ -743,8 +755,8 @@ describe("audit budget", () => {
     await callAuditTools(tool, s, "invariant", 150)
     const input = contextInput(s, 600_000)
     await context(input)
-    expect(input.system).toHaveLength(1)
-    expect(input.system[0]?.text).toContain("[Бюджет аудита]")
+    expect(contextNotes(input)).toHaveLength(1)
+    expect(contextNotes(input)[0]).toContain("[Бюджет аудита]")
     expect(budget.stats(s).band).toBe(0)
   })
 })
@@ -951,22 +963,22 @@ describe("cost telemetry", () => {
 
     const first = contextInput(s, 100)
     await context(first)
-    expect(first.system).toHaveLength(1)
-    expect(first.system[0]?.text).toContain("Холодный кэш на большом промпте")
-    expect(first.system[0]?.text).toContain("промахов 1")
-    expect(first.system[0]?.text).toContain("handoff/state")
+    expect(contextNotes(first)).toHaveLength(1)
+    expect(contextNotes(first)[0]).toContain("Холодный кэш на большом промпте")
+    expect(contextNotes(first)[0]).toContain("промахов 1")
+    expect(contextNotes(first)[0]).toContain("handoff/state")
 
     // The note is one-shot: a second context request carries nothing.
     const second = contextInput(s, 100)
     await context(second)
-    expect(second.system).toHaveLength(0)
+    expect(contextNotes(second)).toHaveLength(0)
 
     // Another cold miss raises the counter but never repeats the note.
     harness.events.push(usageEvent(s, "msg_cold_2", { cost: 0.04, input: 160_000, cacheRead: 1000 }))
     await drain(harness)
     const third = contextInput(s, 100)
     await context(third)
-    expect(third.system).toHaveLength(0)
+    expect(contextNotes(third)).toHaveLength(0)
     expect(budget.stats(s).usage.coldMisses).toMatchObject({ count: 2, inputTokens: 320_000 })
 
     await journal.flush()
@@ -1004,7 +1016,7 @@ describe("cost telemetry", () => {
 
     const input = contextInput(s, 100)
     await context(input)
-    expect(input.system).toHaveLength(0)
+    expect(contextNotes(input)).toHaveLength(0)
     await journal.flush()
     expect((await journal.read(s)).counts["cost-note"]).toBeUndefined()
     await budget.cleanup()
@@ -1790,7 +1802,7 @@ describe("cost telemetry", () => {
     expect(budget.stats(s).usage.coldMisses).toMatchObject({ count: 1, inputTokens: 160_000 })
     const quiet = contextInput(s, 100)
     await context(quiet)
-    expect(quiet.system).toHaveLength(0)
+    expect(contextNotes(quiet)).toHaveLength(0)
     await budget.cleanup()
   })
 
@@ -1957,7 +1969,7 @@ describe("cost telemetry", () => {
 
     const revoked = contextInput(s, 100)
     await context(revoked)
-    expect(revoked.system).toHaveLength(0)
+    expect(contextNotes(revoked)).toHaveLength(0)
     expect(budget.stats(s).usage.coldMisses.count).toBe(0)
 
     // A fresh cold miss triggers the note again: the one-shot was not spent.
@@ -1965,12 +1977,12 @@ describe("cost telemetry", () => {
     await drain(harness)
     const retriggered = contextInput(s, 100)
     await context(retriggered)
-    expect(retriggered.system).toHaveLength(1)
-    expect(retriggered.system[0]?.text).toContain("Холодный кэш")
+    expect(contextNotes(retriggered)).toHaveLength(1)
+    expect(contextNotes(retriggered)[0]).toContain("Холодный кэш")
     await budget.cleanup()
   })
 
-  test("a frozen system push keeps the pending cost note for the next context", async () => {
+  test("a frozen messages push keeps the pending cost note for the next context", async () => {
     const harness = createBudgetHarness({ events: true })
     const budget = await createSessionBudget(
       harness.ctx,
@@ -1983,17 +1995,18 @@ describe("cost telemetry", () => {
     harness.events.push(usageEvent(s, "msg_cold", { cost: 0.04, input: 160_000, cacheRead: 0 }))
     await drain(harness)
 
+    const base = contextInput(s, 100)
     const frozen = {
-      ...contextInput(s, 100),
-      system: Object.freeze([]) as unknown as { type: "text"; text: string }[],
+      ...base,
+      messages: Object.freeze([...base.messages]) as unknown as unknown[],
     }
     await context(frozen)
     expect(budget.stats(s)).toMatchObject({ errors: 1, reminders: 0 })
 
     const retry = contextInput(s, 100)
     await context(retry)
-    expect(retry.system).toHaveLength(1)
-    expect(retry.system[0]?.text).toContain("Холодный кэш")
+    expect(contextNotes(retry)).toHaveLength(1)
+    expect(contextNotes(retry)[0]).toContain("Холодный кэш")
     expect(budget.stats(s).reminders).toBe(1)
     await budget.cleanup()
   })
@@ -2011,7 +2024,7 @@ describe("cost telemetry", () => {
     await drain(noTriggers)
     const quiet = contextInput(sNone, 100)
     await contextNone(quiet)
-    expect(quiet.system).toHaveLength(0)
+    expect(contextNotes(quiet)).toHaveLength(0)
     await none.cleanup()
 
     const costOnly = createBudgetHarness({ events: true })
@@ -2026,7 +2039,7 @@ describe("cost telemetry", () => {
     await drain(costOnly)
     const note = contextInput(sCost, 100)
     await contextCost(note)
-    expect(note.system).toHaveLength(1)
+    expect(contextNotes(note)).toHaveLength(1)
     await byCost.cleanup()
   })
 
@@ -2123,22 +2136,22 @@ describe("hooks", () => {
 
     const quiet = contextInput("ses_a", 1000)
     await hook(quiet)
-    expect(quiet.system).toHaveLength(0)
+    expect(contextNotes(quiet)).toHaveLength(0)
 
     const first = contextInput("ses_a", 600_000)
     await hook(first)
-    expect(first.system).toHaveLength(1)
-    expect(first.system[0]?.text).toContain("Гигиена сессии")
-    expect(first.system[0]?.text).toContain("уровень 1×150k")
+    expect(contextNotes(first)).toHaveLength(1)
+    expect(contextNotes(first)[0]).toContain("Гигиена сессии")
+    expect(contextNotes(first)[0]).toContain("уровень 1×150k")
 
     const sameBand = contextInput("ses_a", 620_000)
     await hook(sameBand)
-    expect(sameBand.system).toHaveLength(0)
+    expect(contextNotes(sameBand)).toHaveLength(0)
 
     const secondBand = contextInput("ses_a", 1_100_000)
     await hook(secondBand)
-    expect(secondBand.system).toHaveLength(1)
-    expect(secondBand.system[0]?.text).toContain("уровень 2×150k")
+    expect(contextNotes(secondBand)).toHaveLength(1)
+    expect(contextNotes(secondBand)[0]).toContain("уровень 2×150k")
 
     expect(budget.stats("ses_a").reminders).toBe(2)
     expect(budget.stats("ses_a").band).toBe(2)
@@ -2153,16 +2166,26 @@ describe("hooks", () => {
 
     const first = contextInput(s, 700_000)
     await hook(first)
-    const hardParts = first.system.filter((part) => part.text.includes("Жёсткий бюджет среза"))
+    // The hard note and the soft-band note ride in one tail system message,
+    // one text part per note in delivery order.
+    expect(first.messages).toHaveLength(2)
+    const tail = first.messages[1] as { role?: unknown; content?: { type?: unknown; text?: unknown }[] }
+    expect(tail.role).toBe("system")
+    expect(tail.content).toHaveLength(2)
+    expect(tail.content?.[0]?.type).toBe("text")
+    expect(tail.content?.[0]?.text).toContain("Жёсткий бюджет среза")
+    expect(tail.content?.[1]?.type).toBe("text")
+    expect(tail.content?.[1]?.text).toContain("уровень 1×150k")
+    const hardParts = contextNotes(first).filter((entry) => entry.includes("Жёсткий бюджет среза"))
     expect(hardParts).toHaveLength(1)
     // The soft band is not swallowed by the hard note.
-    expect(first.system.some((part) => part.text.includes("уровень 1×150k"))).toBe(true)
+    expect(contextNotes(first).some((entry) => entry.includes("уровень 1×150k"))).toBe(true)
     expect(budget.stats(s).budgetStop).toBe(true)
     expect(budget.stats(s).reminders).toBe(2)
 
     const second = contextInput(s, 700_000)
     await hook(second)
-    expect(second.system).toHaveLength(0)
+    expect(contextNotes(second)).toHaveLength(0)
     expect(budget.stats(s).budgetStop).toBe(true)
     expect(budget.stats(s).reminders).toBe(2)
     await budget.cleanup()
@@ -2180,8 +2203,8 @@ describe("hooks", () => {
 
     const input = contextInput(s, 700_000)
     await hook(input)
-    expect(input.system.some((part) => part.text.includes("Жёсткий бюджет среза"))).toBe(false)
-    expect(input.system.some((part) => part.text.includes("уровень 1×150k"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
+    expect(contextNotes(input).some((entry) => entry.includes("уровень 1×150k"))).toBe(true)
     expect(budget.stats(s).budgetStop).toBe(false)
     await budget.cleanup()
   })
@@ -2195,8 +2218,8 @@ describe("hooks", () => {
     // ~181k tokens: above the 150k soft band, below the 200k hard stop.
     const input = contextInput(s, 600_000)
     await hook(input)
-    expect(input.system.some((part) => part.text.includes("Жёсткий бюджет среза"))).toBe(false)
-    expect(input.system.some((part) => part.text.includes("уровень 1×150k"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
+    expect(contextNotes(input).some((entry) => entry.includes("уровень 1×150k"))).toBe(true)
     expect(budget.stats(s).budgetStop).toBe(false)
     await budget.cleanup()
   })
@@ -2207,9 +2230,10 @@ describe("hooks", () => {
     const hook = harness.hooks.get("session.context") as HookCallback
     const s = sessionFor("hard_frozen")
 
+    const base = contextInput(s, 700_000)
     const frozen = {
-      ...contextInput(s, 700_000),
-      system: Object.freeze([]) as unknown as { type: "text"; text: string }[],
+      ...base,
+      messages: Object.freeze([...base.messages]) as unknown as unknown[],
     }
     await hook(frozen)
     expect(budget.stats(s)).toMatchObject({ errors: 1, budgetStop: true, reminders: 0 })
@@ -2218,14 +2242,14 @@ describe("hooks", () => {
     // must be delivered even though this context no longer crosses 200k.
     const retry = contextInput(s, 1000)
     await hook(retry)
-    expect(retry.system.some((part) => part.text.includes("Жёсткий бюджет среза"))).toBe(true)
+    expect(contextNotes(retry).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(true)
     expect(budget.stats(s).budgetStop).toBe(true)
     expect(budget.stats(s).reminders).toBeGreaterThan(0)
 
     // One-shot: a third context stays silent.
     const third = contextInput(s, 1000)
     await hook(third)
-    expect(third.system).toHaveLength(0)
+    expect(contextNotes(third)).toHaveLength(0)
     await budget.cleanup()
   })
 
@@ -2241,7 +2265,7 @@ describe("hooks", () => {
 
     const input = contextInput(s, 700_000)
     await hook(input)
-    expect(input.system.some((part) => part.text.includes("Жёсткий бюджет среза"))).toBe(false)
+    expect(contextNotes(input).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
     expect(budget.stats(s)).toMatchObject({ budgetStop: false, band: 0 })
     await budget.cleanup()
   })
@@ -2255,12 +2279,12 @@ describe("hooks", () => {
     // 659990 chars estimate 199999 tokens; 659991 estimate exactly 200000.
     const below = contextInput(s, 659_990)
     await hook(below)
-    expect(below.system.some((part) => part.text.includes("Жёсткий бюджет среза"))).toBe(false)
+    expect(contextNotes(below).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
     expect(budget.stats(s).budgetStop).toBe(false)
 
     const exact = contextInput(s, 659_991)
     await hook(exact)
-    expect(exact.system.some((part) => part.text.includes("Жёсткий бюджет среза"))).toBe(true)
+    expect(contextNotes(exact).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(true)
     expect(budget.stats(s).budgetStop).toBe(true)
     await budget.cleanup()
   })
@@ -2277,7 +2301,7 @@ describe("hooks", () => {
 
     const low = contextInput(s, 1000)
     await hook(low)
-    expect(low.system).toHaveLength(0)
+    expect(contextNotes(low)).toHaveLength(0)
     expect(budget.stats(s).budgetStop).toBe(true)
     await budget.cleanup()
   })
@@ -2295,13 +2319,13 @@ describe("hooks", () => {
     // ~118184 tokens: below 120k.
     const below = contextInput(s, 390_000)
     await hook(below)
-    expect(below.system.some((part) => part.text.includes("Жёсткий бюджет среза"))).toBe(false)
+    expect(contextNotes(below).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(false)
     expect(budget.stats(s).budgetStop).toBe(false)
 
     // ~121215 tokens: above 120k.
     const above = contextInput(s, 400_000)
     await hook(above)
-    expect(above.system.some((part) => part.text.includes("Жёсткий бюджет среза"))).toBe(true)
+    expect(contextNotes(above).some((entry) => entry.includes("Жёсткий бюджет среза"))).toBe(true)
     expect(budget.stats(s).budgetStop).toBe(true)
     await budget.cleanup()
   })
@@ -2320,12 +2344,12 @@ describe("hooks", () => {
     const atSoft = contextInput("ses_band", 1000)
     expect(estimateTokens(atSoft.system) + estimateTokens(atSoft.messages)).toBe(soft)
     await hook(atSoft)
-    expect(atSoft.system).toHaveLength(0)
+    expect(contextNotes(atSoft)).toHaveLength(0)
 
     const above = contextInput("ses_band", 1004)
     expect(estimateTokens(above.system) + estimateTokens(above.messages)).toBeGreaterThan(soft)
     await hook(above)
-    expect(above.system).toHaveLength(1)
+    expect(contextNotes(above)).toHaveLength(1)
     await budget.cleanup()
   })
 
@@ -2335,29 +2359,81 @@ describe("hooks", () => {
     const context = harness.hooks.get("session.context") as HookCallback
     const s = sessionFor("frozen_system")
 
-    // A frozen `system` array rejects the push: the request is unharmed, the error
-    // is counted, but the level must not move — the reminder is still owed.
+    // A frozen `messages` array rejects the push: the request is unharmed, the
+    // error is counted, but the level must not move — the reminder is still owed.
+    const base = contextInput(s, 600_000)
     const frozen = {
-      ...contextInput(s, 600_000),
-      system: Object.freeze([]) as unknown as { type: "text"; text: string }[],
+      ...base,
+      messages: Object.freeze([...base.messages]) as unknown as unknown[],
     }
     await context(frozen)
     expect(budget.stats(s)).toMatchObject({ errors: 1, band: 0, reminders: 0 })
 
     const retry = contextInput(s, 600_000)
     await context(retry)
-    expect(retry.system).toHaveLength(1)
-    expect(retry.system[0]?.text).toContain("уровень 1×150k")
+    expect(contextNotes(retry)).toHaveLength(1)
+    expect(contextNotes(retry)[0]).toContain("уровень 1×150k")
     expect(budget.stats(s)).toMatchObject({ errors: 1, band: 1, reminders: 1 })
 
     // Delivered once per level: the next request in the same band stays silent.
     const sameBand = contextInput(s, 620_000)
     await context(sameBand)
-    expect(sameBand.system).toHaveLength(0)
+    expect(contextNotes(sameBand)).toHaveLength(0)
     expect(budget.stats(s).reminders).toBe(1)
     await budget.cleanup()
   })
 
+  test("notes ride as one tail system message and leave the system prefix untouched", async () => {
+    const harness = createBudgetHarness()
+    const budget = await createSessionBudget(harness.ctx, config(), "ru")
+    const hook = harness.hooks.get("session.context") as HookCallback
+    const s = sessionFor("tail_note")
+    const baseSystem = [{ type: "text" as const, text: "BASE-SYSTEM" }]
+    const userMessage = { role: "user", content: [{ type: "text", text: "x".repeat(600_000) }] }
+
+    const first = { sessionID: s, system: [...baseSystem], messages: [userMessage] }
+    await hook(first)
+    expect(first.system).toEqual(baseSystem)
+    expect(first.messages).toHaveLength(2)
+    expect(first.messages[0]).toEqual(userMessage)
+    const tail = first.messages[1] as { role?: unknown; content?: { type?: unknown; text?: unknown }[] }
+    expect(tail.role).toBe("system")
+    expect(tail.content).toHaveLength(1)
+    expect(tail.content?.[0]?.type).toBe("text")
+    expect(tail.content?.[0]?.text).toContain("уровень 1×150k")
+    expect(contextNotes(first)).toHaveLength(1)
+
+    // Same band: the next request adds nothing and leaves the base prefix alone.
+    const second = { sessionID: s, system: [...baseSystem], messages: [userMessage] }
+    await hook(second)
+    expect(second.system).toEqual(baseSystem)
+    expect(second.messages).toEqual([userMessage])
+    expect(contextNotes(second)).toHaveLength(0)
+    await budget.cleanup()
+  })
+
+  test("a legacy host without messages still gets notes via the system parts fallback", async () => {
+    const harness = createBudgetHarness()
+    const budget = await createSessionBudget(harness.ctx, config(), "ru")
+    const context = harness.hooks.get("session.context") as HookCallback
+    const s = sessionFor("legacy_system_fallback")
+    const base = { type: "text" as const, text: "BASE-SYSTEM" }
+    const legacy: {
+      sessionID: string
+      system: { type: string; text: string }[]
+      messages?: unknown
+    } = {
+      sessionID: s,
+      system: [base, { type: "text", text: "x".repeat(600_000) }],
+    }
+    await context(legacy)
+    expect(legacy.messages).toBeUndefined()
+    expect(legacy.system).toHaveLength(3)
+    expect(legacy.system[0]).toEqual(base)
+    expect(legacy.system[2]?.text).toContain("уровень 1×150k")
+    await budget.cleanup()
+  })
+
   test("hook calls without a session id are dropped instead of sharing an empty bucket", async () => {
     const harness = createBudgetHarness()
     const budget = await createSessionBudget(harness.ctx, config(), "ru")
@@ -2389,7 +2465,7 @@ describe("hooks", () => {
     )
     const input = contextInput("ses_format", 6000)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system[0]?.text).toContain("уровень 1×1.5k")
+    expect(contextNotes(input)[0]).toContain("уровень 1×1.5k")
     await budget.cleanup()
   })
 
@@ -2415,15 +2491,15 @@ describe("hooks", () => {
     // names no compaction number and claims no limit.
     const after = contextInput(s, 100)
     await context(after)
-    expect(after.system).toHaveLength(1)
-    expect(after.system[0]?.text).toContain("подтверждение ожидается")
-    expect(after.system[0]?.text).not.toContain("Лимит исчерпан")
-    expect(after.system[0]?.text).not.toContain("Компакция #")
+    expect(contextNotes(after)).toHaveLength(1)
+    expect(contextNotes(after)[0]).toContain("подтверждение ожидается")
+    expect(contextNotes(after)[0]).not.toContain("Лимит исчерпан")
+    expect(contextNotes(after)[0]).not.toContain("Компакция #")
 
     // One-shot: the next request carries nothing.
     const next = contextInput(s, 100)
     await context(next)
-    expect(next.system).toHaveLength(0)
+    expect(contextNotes(next)).toHaveLength(0)
 
     expect(budget.guard()).toMatchObject({
       available: true,
@@ -2458,14 +2534,14 @@ describe("hooks", () => {
 
     const after = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(after)
-    expect(after.system).toHaveLength(1)
-    expect(after.system[0]?.text).toContain("Компакция #1")
-    expect(after.system[0]?.text).toContain("Лимит исчерпан")
+    expect(contextNotes(after)).toHaveLength(1)
+    expect(contextNotes(after)[0]).toContain("Компакция #1")
+    expect(contextNotes(after)[0]).toContain("Лимит исчерпан")
 
     // The note is one-shot: the next request carries no compaction text.
     const next = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(next)
-    expect(next.system).toHaveLength(0)
+    expect(contextNotes(next)).toHaveLength(0)
 
     await budget.cleanup()
     expect(harness.aborted()).toBe(true)
@@ -2508,10 +2584,10 @@ describe("hooks", () => {
 
     const race = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(race)
-    expect(race.system).toHaveLength(1)
-    expect(race.system[0]?.text).toContain("подтверждение ожидается")
-    expect(race.system[0]?.text).not.toContain("Компакция #")
-    expect(race.system[0]?.text).not.toContain("Лимит исчерпан")
+    expect(contextNotes(race)).toHaveLength(1)
+    expect(contextNotes(race)[0]).toContain("подтверждение ожидается")
+    expect(contextNotes(race)[0]).not.toContain("Компакция #")
+    expect(contextNotes(race)[0]).not.toContain("Лимит исчерпан")
 
     // The event confirms the compaction; the next request carries the real note.
     harness.events.push({ id: "evt_race", type: "session.compaction.ended", data: { sessionID: s } })
@@ -2519,8 +2595,8 @@ describe("hooks", () => {
     expect(budget.stats(s)).toMatchObject({ compactionAttempts: 1, compactions: 1 })
     const confirmed = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(confirmed)
-    expect(confirmed.system).toHaveLength(1)
-    expect(confirmed.system[0]?.text).toContain("Компакция #1")
+    expect(contextNotes(confirmed)).toHaveLength(1)
+    expect(contextNotes(confirmed)[0]).toContain("Компакция #1")
     await budget.cleanup()
   })
 
@@ -2539,7 +2615,7 @@ describe("hooks", () => {
 
     const after = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(after)
-    expect(after.system).toHaveLength(0)
+    expect(contextNotes(after)).toHaveLength(0)
     expect(compactionLimitReached(budget.config, stats.compactions)).toBe(false)
     await budget.cleanup()
   })
@@ -2560,7 +2636,7 @@ describe("hooks", () => {
 
       const input = contextInput(s, 100)
       await (harness.hooks.get("session.context") as HookCallback)(input)
-      const note = input.system[0]?.text ?? ""
+      const note = contextNotes(input)[0] ?? ""
       expect(note).toContain(pending)
       expect(note).not.toContain(limit)
       expect(note).not.toContain(compaction)
@@ -2587,7 +2663,7 @@ describe("hooks", () => {
     expect(budget.stats(s)).toMatchObject({ compactions: 0, compactionFailures: 1 })
     const after = contextInput(s, 100)
     await context(after)
-    expect(after.system).toHaveLength(0)
+    expect(contextNotes(after)).toHaveLength(0)
     await budget.cleanup()
   })
 
@@ -2600,7 +2676,7 @@ describe("hooks", () => {
 
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    const note = input.system[0]?.text ?? ""
+    const note = contextNotes(input)[0] ?? ""
     expect(note).toContain("Компакция #1")
     expect(note).toContain("Лимит исчерпан")
     expect(compactionLimitReached(budget.config, budget.stats(s).compactions)).toBe(true)
@@ -2620,7 +2696,7 @@ describe("hooks", () => {
 
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system[0]?.text).toContain("Компакция #1")
+    expect(contextNotes(input)[0]).toContain("Компакция #1")
     await budget.cleanup()
   })
 
@@ -2634,12 +2710,12 @@ describe("hooks", () => {
 
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system[0]?.text).toContain("Компакция #1")
-    expect(input.system[0]?.text).not.toContain("Компакция #2")
+    expect(contextNotes(input)[0]).toContain("Компакция #1")
+    expect(contextNotes(input)[0]).not.toContain("Компакция #2")
 
     const next = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(next)
-    expect(next.system).toHaveLength(0)
+    expect(contextNotes(next)).toHaveLength(0)
     await budget.cleanup()
   })
 
@@ -2656,7 +2732,7 @@ describe("hooks", () => {
 
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system[0]?.text).toContain("Компакция #1")
+    expect(contextNotes(input)[0]).toContain("Компакция #1")
     expect(budget.stats(s).errors).toBe(0)
     await budget.cleanup()
   })
@@ -2688,9 +2764,9 @@ describe("hooks", () => {
       expect(compactionLimitReached(budget.config, stats.compactions)).toBe(false)
       const input = contextInput(s, 100)
       await (harness.hooks.get("session.context") as HookCallback)(input)
-      expect(input.system).toHaveLength(1)
-      expect(input.system[0]?.text).toContain("подтверждение ожидается")
-      expect(input.system[0]?.text).not.toContain("Лимит исчерпан")
+      expect(contextNotes(input)).toHaveLength(1)
+      expect(contextNotes(input)[0]).toContain("подтверждение ожидается")
+      expect(contextNotes(input)[0]).not.toContain("Лимит исчерпан")
       await budget.cleanup()
     }
   })
@@ -2708,7 +2784,7 @@ describe("hooks", () => {
 
     const input = contextInput("ses_zero", 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    const note = input.system[0]?.text ?? ""
+    const note = contextNotes(input)[0] ?? ""
     expect(note).toContain("лимит отключён")
     expect(note).not.toContain("Лимит исчерпан")
     expect(compactionLimitReached(budget.config, budget.stats("ses_zero").compactions)).toBe(false)
@@ -2761,7 +2837,7 @@ describe("hooks", () => {
       // The note is delivered once and names the verbatim checkpoint.
       const note = contextInput(s, 100)
       await context(note)
-      const text = note.system.find((part) => part.text.includes("Компакция перенесена"))?.text ?? ""
+      const text = contextNotes(note).find((entry) => entry.includes("Компакция перенесена")) ?? ""
       expect(text).toContain("docs/planning/handoff-2026-12-11.md")
       expect(text).toContain("не пересказ")
       expect(text).toContain("этой же сессии")
@@ -2769,7 +2845,7 @@ describe("hooks", () => {
 
       const again = contextInput(s, 100)
       await context(again)
-      expect(again.system).toHaveLength(0)
+      expect(contextNotes(again)).toHaveLength(0)
     } finally {
       await budget.cleanup()
       await rm(directory, { recursive: true, force: true })
@@ -2849,7 +2925,7 @@ describe("hooks", () => {
 
         const note = contextInput(s, 100)
         await context(note)
-        const text = note.system.map((part) => part.text).join("\n")
+        const text = contextNotes(note).join("\n")
         expect(text).toContain("Компакция #1")
         expect(text).toContain("Лимит исчерпан")
       } finally {
@@ -3529,7 +3605,7 @@ describe("hooks", () => {
 
     const input = contextInput(s, 600_000)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system).toHaveLength(0)
+    expect(contextNotes(input)).toHaveLength(0)
 
     const result: Record<string, unknown> = { content: "q".repeat(50_000) }
     await (harness.hooks.get("tool.execute.after") as HookCallback)(toolCall(s, "call_5", "shell", result))
@@ -3685,7 +3761,7 @@ describe("v0.12.1: handoff-ended classification", () => {
 
       const note = contextInput(s, 100)
       await context(note)
-      const text = note.system.map((part) => part.text).join("\n")
+      const text = contextNotes(note).join("\n")
       expect(text).toContain("Компакция #1")
       expect(text).not.toContain("Компакция перенесена")
     } finally {
@@ -3730,7 +3806,7 @@ describe("v0.12.1: handoff-ended classification", () => {
 
       const note = contextInput(s, 100)
       await context(note)
-      const text = note.system.map((part) => part.text).join("\n")
+      const text = contextNotes(note).join("\n")
       expect(text).toContain("Компакция #1")
       expect(text).not.toContain("Компакция перенесена")
 
@@ -3824,7 +3900,7 @@ describe("v0.12.1: handoff-ended classification", () => {
       expect(budget.stats(withPending)).toMatchObject({ handoffCompactions: 1, compactions: 0 })
       const pendingNote = contextInput(withPending, 100)
       await context(pendingNote)
-      const pendingText = pendingNote.system.map((part) => part.text).join("\n")
+      const pendingText = contextNotes(pendingNote).join("\n")
       expect(pendingText).toContain("docs/planning/handoff-safe.md")
       expect(pendingText).not.toContain("LEAK")
       expect(pendingText.length).toBeLessThan(2000)
@@ -3842,7 +3918,7 @@ describe("v0.12.1: handoff-ended classification", () => {
       expect(budget.stats(withoutPending)).toMatchObject({ handoffCompactions: 0, compactions: 1 })
       const lossyNote = contextInput(withoutPending, 100)
       await context(lossyNote)
-      const lossyText = lossyNote.system.map((part) => part.text).join("\n")
+      const lossyText = contextNotes(lossyNote).join("\n")
       expect(lossyText).toContain("Компакция #1")
       expect(lossyText).not.toContain("LEAK")
       expect(lossyText.length).toBeLessThan(2000)
@@ -3874,7 +3950,7 @@ describe("v0.12.1: handoff-ended classification", () => {
       await drain(harness)
       const note = contextInput(s, 100)
       await context(note)
-      const text = note.system.map((part) => part.text).join("\n")
+      const text = contextNotes(note).join("\n")
       expect(text).toContain("summary усечён до 20k")
       expect(text).toContain("полный файл — docs/planning/handoff-cut.md")
     } finally {
@@ -3906,7 +3982,7 @@ describe("v0.12.1: handoff-ended classification", () => {
       await drain(harness)
       const note = contextInput(s, 100)
       await context(note)
-      const text = note.system.map((part) => part.text).join("\n")
+      const text = contextNotes(note).join("\n")
       expect(text).toContain("summary усечён до 20k")
       // The state body was the one cut: the warning must name state.md, not the
       // primary handoff.
@@ -4013,7 +4089,7 @@ describe("v0.12.1: a confirmed handoff compaction resets the hard stop", () => {
         // shell/read/execute/MCP are allowed again in this same session.
         const small = contextInput(s, 100)
         await context(small)
-        const smallText = small.system.map((part) => part.text).join("\n")
+        const smallText = contextNotes(small).join("\n")
         expect(smallText).toContain("Компакция перенесена")
         expect(smallText).toContain("Продолжай этот же срез в этой же сессии")
         for (const tool of ["shell", "read", "execute", "mcp.server.tool"]) {
@@ -4136,7 +4212,7 @@ describe("v0.12.1: a confirmed handoff compaction resets the hard stop", () => {
       expect(harness.hooks.has("tool.execute.before")).toBe(false)
       const note = contextInput(s, 100)
       await context(note)
-      expect(note.system.map((part) => part.text).join("\n")).toContain("Компакция перенесена")
+      expect(contextNotes(note).join("\n")).toContain("Компакция перенесена")
     } finally {
       await budget.cleanup()
       await rm(directory, { recursive: true, force: true })
@@ -4189,7 +4265,7 @@ describe("v0.12.1: a confirmed handoff compaction resets the hard stop", () => {
       expect(budget.stats(s)).toMatchObject({ budgetStop: false, handoffCompactions: 1, compactions: 0 })
       const note = contextInput(s, 100)
       await context(note)
-      const text = note.system.map((part) => part.text).join("\n")
+      const text = contextNotes(note).join("\n")
       expect(text).toContain("another stop (cold-miss/cost")
       expect(text).toContain("start a new session")
       expect(text).not.toContain("Continue this same slice")
@@ -4244,7 +4320,7 @@ describe("v0.12.1: a confirmed handoff compaction resets the hard stop", () => {
       await drain(harness)
       const note = contextInput(s, 100)
       await context(note)
-      const handoffNote = note.system.find((part) => part.text.includes("Компакция перенесена"))?.text ?? ""
+      const handoffNote = contextNotes(note).find((entry) => entry.includes("Компакция перенесена")) ?? ""
       expect(handoffNote).toContain("Продолжай этот же срез")
       expect(handoffNote).not.toContain("заблокированы")
       expect(handoffNote).not.toContain("другой stop")
@@ -4285,10 +4361,10 @@ describe("v0.12.1: a confirmed handoff compaction resets the hard stop", () => {
       const big = contextInput(s, 10_000)
       await context(big)
       expect(budget.stats(s).budgetStop).toBe(true)
-      const handoffNote = big.system.find((part) => part.text.includes("Compaction carried the handoff"))?.text ?? ""
+      const handoffNote = contextNotes(big).find((entry) => entry.includes("Compaction carried the handoff")) ?? ""
       expect(handoffNote).toContain("another stop")
       expect(handoffNote).not.toContain("Continue this same slice")
-      expect(big.system.some((part) => part.text.includes("Hard slice budget reached"))).toBe(true)
+      expect(contextNotes(big).some((entry) => entry.includes("Hard slice budget reached"))).toBe(true)
       await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/blocked/)
     } finally {
       await budget.cleanup()
@@ -4335,10 +4411,10 @@ describe("v0.12.1: a confirmed handoff compaction resets the hard stop", () => {
       // the handoff note must not promise a same-session continuation.
       const note = contextInput(root, 100)
       await context(note)
-      const handoffNote = note.system.find((part) => part.text.includes("Compaction carried the handoff"))?.text ?? ""
+      const handoffNote = contextNotes(note).find((entry) => entry.includes("Compaction carried the handoff")) ?? ""
       expect(handoffNote).toContain("another stop")
       expect(handoffNote).not.toContain("Continue this same slice")
-      expect(note.system.some((part) => part.text.includes("Hard slice budget reached"))).toBe(true)
+      expect(contextNotes(note).some((entry) => entry.includes("Hard slice budget reached"))).toBe(true)
       await expect(before({ sessionID: root, tool: "shell", input: {} })).rejects.toThrow(/blocked/)
     } finally {
       await budget.cleanup()
@@ -4380,7 +4456,7 @@ describe("v0.12.1: a confirmed handoff compaction resets the hard stop", () => {
       await drain(harness)
       const note = contextInput(s, 100)
       await context(note)
-      const handoffNote = note.system.find((part) => part.text.includes("Compaction carried the handoff"))?.text ?? ""
+      const handoffNote = contextNotes(note).find((entry) => entry.includes("Compaction carried the handoff")) ?? ""
       expect(handoffNote).toContain("session-output")
       expect(handoffNote).not.toContain("Continue this same slice")
     } finally {
@@ -5529,7 +5605,7 @@ describe("v0.10 hardening: A1 hard-stop modes", () => {
 
     const input = contextInput(s, 10_000)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system.some((part) => part.text.includes("Hard slice budget reached"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("Hard slice budget reached"))).toBe(true)
     expect(budget.stats(s).budgetStop).toBe(true)
     expect(budget.stats(s).blockedTools).toBe(0)
     expect(budget.hardStop?.()).toEqual({ mode: "note", enforced: false })
@@ -5660,7 +5736,7 @@ describe("v0.10 hardening: A1 hard-stop modes", () => {
     const s = sessionFor("hardstop_handoff")
     const input = contextInput(s, 10_000)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system.some((part) => part.text.includes("Close the slice now"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("Close the slice now"))).toBe(true)
     const before = harness.hooks.get("tool.execute.before") as HookCallback
     await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/\(handoff\)/)
     await budget.cleanup()
@@ -5710,7 +5786,7 @@ describe("v0.10 hardening: A1 hard-stop modes", () => {
     expect(budget.hardStop?.()).toEqual({ mode: "block", enforced: false })
     const input = contextInput(sessionFor("hardstop_nohook"), 10_000)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system.some((part) => part.text.includes("Hard slice budget reached"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("Hard slice budget reached"))).toBe(true)
     expect(harness.hooks.has("tool.execute.before")).toBe(false)
     await budget.cleanup()
   })
@@ -5956,7 +6032,7 @@ describe("v0.10 hardening: A3 auto-compaction", () => {
     await (harness.hooks.get("session.context") as HookCallback)(input)
     await Promise.resolve()
     expect(requested).toEqual([])
-    expect(input.system.some((part) => part.text.includes("level 1×1k"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("level 1×1k"))).toBe(true)
     expect(budget.stats(s).compactionRequests).toBe(0)
     expect(budget.autoCompact?.()).toEqual({ enabled: false, available: true })
     await budget.cleanup()
@@ -5993,7 +6069,7 @@ describe("v0.10 hardening: A3 auto-compaction", () => {
     await hook(first)
     await Promise.resolve()
     expect(requested).toEqual([s])
-    expect(first.system.some((part) => part.text.includes("level 1×1k"))).toBe(true)
+    expect(contextNotes(first).some((entry) => entry.includes("level 1×1k"))).toBe(true)
     expect(budget.stats(s).compactionRequests).toBe(1)
     expect(budget.autoCompact?.()).toEqual({ enabled: true, available: true })
 
@@ -6040,7 +6116,7 @@ describe("v0.10 hardening: A3 auto-compaction", () => {
     expect(requested).toEqual([])
     expect(budget.stats(s).compactionRequests).toBe(0)
     // The close-the-slice reminder is still delivered; only the host request is withheld.
-    expect(input.system.some((part) => part.text.includes("level 1×1k"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("level 1×1k"))).toBe(true)
     await budget.cleanup()
   })
 
@@ -6056,7 +6132,7 @@ describe("v0.10 hardening: A3 auto-compaction", () => {
     )
     const input = contextInput(s, 5000)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system.some((part) => part.text.includes("level 1×1k"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("level 1×1k"))).toBe(true)
     expect(budget.stats(s).compactionRequests).toBe(0)
     expect(budget.autoCompact?.()).toEqual({ enabled: true, available: false })
     await budget.cleanup()
@@ -6282,7 +6358,7 @@ describe("v0.10 hardening: A5 host-agent policies", () => {
     for (let index = 0; index < 20; index += 1) await includedTool(call(includedSession, index))
     const includedContext = contextInput(includedSession, 100)
     await (included.hooks.get("session.context") as HookCallback)(includedContext)
-    expect(includedContext.system.some((part) => part.text.includes("[Audit budget]"))).toBe(true)
+    expect(contextNotes(includedContext).some((entry) => entry.includes("[Audit budget]"))).toBe(true)
     await includedBudget.cleanup()
 
     const excluded = createBudgetHarness()
@@ -6292,7 +6368,7 @@ describe("v0.10 hardening: A5 host-agent policies", () => {
     for (let index = 0; index < 20; index += 1) await excludedTool(call(excludedSession, index))
     const excludedContext = contextInput(excludedSession, 100)
     await (excluded.hooks.get("session.context") as HookCallback)(excludedContext)
-    expect(excludedContext.system.some((part) => part.text.includes("[Audit budget]"))).toBe(false)
+    expect(contextNotes(excludedContext).some((entry) => entry.includes("[Audit budget]"))).toBe(false)
     await excludedBudget.cleanup()
   })
 
@@ -6468,7 +6544,7 @@ describe("v0.10 hardening: C1 session output budget", () => {
 
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system).toHaveLength(0)
+    expect(contextNotes(input)).toHaveLength(0)
     expect(harness.hooks.has("tool.execute.before")).toBe(false)
     await budget.cleanup()
   })
@@ -6489,7 +6565,7 @@ describe("v0.10 hardening: C1 session output budget", () => {
     await hook(toolCall(s, "c1_n2", "shell", { content: "b".repeat(399) }))
     let input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system).toHaveLength(0)
+    expect(contextNotes(input)).toHaveLength(0)
     expect(budget.stats(s).toolOutputChars).toBe(999)
 
     // Exactly the limit fires (inclusive, like the hard prompt budget).
@@ -6497,14 +6573,14 @@ describe("v0.10 hardening: C1 session output budget", () => {
     expect(budget.stats(s).toolOutputChars).toBe(1000)
     input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system).toHaveLength(1)
-    expect(input.system[0]?.text).toContain("Tool output this session reached 1000 chars (limit 1000)")
+    expect(contextNotes(input)).toHaveLength(1)
+    expect(contextNotes(input)[0]).toContain("Tool output this session reached 1000 chars (limit 1000)")
 
     // The one-shot does not repeat, even after more output.
     await hook(toolCall(s, "c1_n4", "shell", { content: "d".repeat(500) }))
     input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system).toHaveLength(0)
+    expect(contextNotes(input)).toHaveLength(0)
     expect(budget.stats(s).sessionOutputStop).toBe(false)
     expect(budget.guard()).toMatchObject({
       toolOutputMaxCharsPerSession: 1000,
@@ -6549,7 +6625,7 @@ describe("v0.10 hardening: C1 session output budget", () => {
 
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system.some((part) => part.text.includes("Expensive tools are blocked"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("Expensive tools are blocked"))).toBe(true)
     // Sticky: the stop is still armed after the note was delivered.
     await expect(before({ sessionID: s, tool: "shell", input: {} })).rejects.toThrow(/Session output budget/)
     expect(budget.stats(s).sessionOutputStop).toBe(true)
@@ -6618,7 +6694,9 @@ describe("v0.10 hardening: C1 session output budget", () => {
     expect(stats.toolOutputCharsByTool).toEqual({ read: 600, execute: 500, open: 100 })
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system.some((part) => part.text.includes("Tool output this session reached 1200 chars"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("Tool output this session reached 1200 chars"))).toBe(
+      true,
+    )
     await budget.cleanup()
   })
 
@@ -6645,7 +6723,7 @@ describe("v0.10 hardening: C1 session output budget", () => {
     )
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system.some((part) => part.text.includes("This host cannot block tools"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("This host cannot block tools"))).toBe(true)
     await budget.cleanup()
   })
 
@@ -6695,7 +6773,7 @@ describe("v0.10 hardening: C2 protected-tool advisory", () => {
 
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    const notes = input.system.map((part) => part.text).filter((text) => text.startsWith("[Tool output]"))
+    const notes = contextNotes(input).filter((text) => text.startsWith("[Tool output]"))
     expect(notes).toHaveLength(3)
     expect(notes.some((text) => text.includes('"read"'))).toBe(true)
     expect(notes.some((text) => text.includes('"execute"'))).toBe(true)
@@ -6703,7 +6781,7 @@ describe("v0.10 hardening: C2 protected-tool advisory", () => {
 
     const input2 = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input2)
-    expect(input2.system).toHaveLength(0)
+    expect(contextNotes(input2)).toHaveLength(0)
 
     const tools = await createHarness({ sessionBudget: budget })
     const body = await runTool(tools, "orch_uni_session_stats", { sessionID: s })
@@ -6726,7 +6804,7 @@ describe("v0.10 hardening: C2 protected-tool advisory", () => {
     expect(budget.stats(s).toolOutputAdvisories).toBe(0)
     const input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system).toHaveLength(0)
+    expect(contextNotes(input)).toHaveLength(0)
     expect(budget.guard().toolOutputAdvisoryChars).toBe(0)
     await budget.cleanup()
   })
@@ -6841,13 +6919,13 @@ describe("v0.10 hardening: C5 stub read-back", () => {
 
     let input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)
-    expect(input.system.some((part) => part.text.includes("read back in full"))).toBe(true)
+    expect(contextNotes(input).some((entry) => entry.includes("read back in full"))).toBe(true)
 
     await hook(toolCall(s, "c5_read_2", "read", { content: "c".repeat(5000) }, "completed", { filePath: file }))
     expect(budget.stats(s).stubReads).toBe(2)
     input = contextInput(s, 100)
     await (harness.hooks.get("session.context") as HookCallback)(input)

```

[... diff truncated at --max-bytes ...]

## not_verified
- caller hits capped for 5 symbol(s): `protocol-guard`, `runtime`, `session-budget-options`, `session-budget`, `createSessionBudget`
- related tests capped at 5 for 1 file(s): `lib/session-budget.ts`
- `test/session-budget.test.ts`: 2128 byte(s) of the diff omitted by --max-bytes (120000)
