# Diff-scoped audit context

Tool: tools/diff-context.ts
Format: diff-context/v1
Repo: opencode-orchestrator-uni
Base: 8a7b6a2c632872e734caf504e508f1645ef1c04e
Head: 6cbe59543ea9fe614446f2f73f9dc1a7c22acbff
Range: 8a7b6a2c632872e734caf504e508f1645ef1c04e..6cbe59543ea9fe614446f2f73f9dc1a7c22acbff
Changed: 64 file(s) (A 16, M 48); lines +9547/-2331
Diff: 9 file(s) embedded, 219989 byte(s); limits max-files=70, max-bytes=220000
Truncated: yes (see not_verified)
Scope: committed range only; working tree and untracked files are ignored
Notice: hunks are a partial post-image with context, not the full file.
Notice: changed files are the source of truth; open the changed file when in doubt.
Notice: do not infer "diff stale" from a single hunk.

## Changed files
- M `README.md` (+134/-776)
- M `README.ru.md` (+130/-786)
- M `agents/en/orchestrator.md` (+2/-1)
- M `agents/ru/orchestrator.md` (+24/-23)
- M `docs/en/call-mechanics.md` (+1/-1)
- M `docs/en/context-efficiency.md` (+4/-0)
- M `docs/en/migration.md` (+7/-4)
- M `docs/en/reference.md` (+193/-63)
- M `docs/en/session-discipline.md` (+22/-9)
- A `docs/planning/cache-ab-2026-12-21.md` (+17/-0)
- A `docs/planning/cache-round2-2026-12-22.json` (+209/-0)
- A `docs/planning/cache-round2-2026-12-22.md` (+36/-0)
- A `docs/planning/handoff-2026-12-21.md` (+28/-0)
- A `docs/planning/handoff-2026-12-22.md` (+164/-0)
- A `docs/planning/plan-prompt-cache-2026-12-21.md` (+24/-0)
- A `docs/planning/plan-tool-description-diet-2026-12-22.md` (+23/-0)
- M `docs/ru/call-mechanics.md` (+1/-1)
- M `docs/ru/context-efficiency.md` (+4/-0)
- M `docs/ru/migration.md` (+7/-4)
- M `docs/ru/reference.md` (+207/-68)
- M `docs/ru/session-discipline.md` (+23/-8)
- M `gui/init.js` (+464/-108)
- M `gui/locales/en.json` (+31/-9)
- M `gui/locales/ru.json` (+31/-9)
- M `index.ts` (+28/-18)
- A `lib/cache-metrics.ts` (+140/-0)
- M `lib/commands.ts` (+2/-0)
- A `lib/context-notes.ts` (+120/-0)
- M `lib/mode-rpc.ts` (+1/-1)
- M `lib/protocol-guard.ts` (+3/-1)
- M `lib/protocol-guard/runtime.ts` (+9/-8)
- M `lib/session-budget-compaction.ts` (+1/-1)
- M `lib/session-budget-hooks.ts` (+24/-8)
- M `lib/session-budget-options.ts` (+14/-11)
- M `lib/session-budget-persist.ts` (+10/-0)
- M `lib/session-budget-state.ts` (+37/-2)
- M `lib/session-budget-store.ts` (+17/-3)
- M `lib/session-budget.ts` (+11/-6)
- M `lib/team/board.ts` (+7/-0)
- M `lib/team/options.ts` (+2/-2)
- M `lib/team/service.ts` (+432/-3)
- M `lib/team/tools.ts` (+68/-74)
- M `lib/team/types.ts` (+13/-0)
- M `lib/team/ui-board.ts` (+11/-1)
- M `lib/tools/catalog.ts` (+20/-25)
- M `lib/tools/register.ts` (+32/-71)
- A `reports/case-cache-notes.md` (+39/-0)
- A `reports/context-8a7b6a2c6328-dada79d53421.md` (+2259/-0)
- A `reports/research-cache-levers-2026-12-22.md` (+282/-0)
- A `reports/risks-cache-notes.md` (+11/-0)
- A `reports/summary-cache-notes.md` (+54/-0)
- A `state.md` (+9/-0)
- M `test/consistency.test.ts` (+135/-1)
- M `test/plugin-mode.test.ts` (+1040/-33)
- M `test/plugin.test.ts` (+353/-14)
- M `test/prompt-budget.test.ts` (+32/-0)
- M `test/protocol-guard.test.ts` (+171/-6)
- M `test/session-budget-options.test.ts` (+16/-1)
- M `test/session-budget-persist.test.ts` (+61/-0)
- M `test/session-budget.test.ts` (+749/-146)
- M `test/team-options.test.ts` (+4/-3)
- M `test/team-service.test.ts` (+606/-14)
- A `tools/live-cache-smoke.ts` (+930/-0)
- M `tools/live-mode-smoke.ts` (+8/-8)

## Repo map (head)
- `.github/` — 4 file(s)
- `agents/` — 18 file(s)
- `docs/` — 38 file(s)
- `eval/` — 225 file(s)
- `gui/` — 4 file(s)
- `lab/` — 37 file(s)
- `lib/` — 68 file(s)
- `reports/` — 50 file(s)
- `schemas/` — 9 file(s)
- `test/` — 43 file(s)
- `tools/` — 16 file(s)
- `(root)` — 21 file(s)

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
- `docs/en/migration.md` → none
- `docs/en/reference.md` → none
- `docs/en/session-discipline.md` → none
- `docs/planning/cache-ab-2026-12-21.md` → none
- `docs/planning/cache-round2-2026-12-22.json` → none
- `docs/planning/cache-round2-2026-12-22.md` → none
- `docs/planning/handoff-2026-12-21.md` → none
- `docs/planning/handoff-2026-12-22.md` → none
- `docs/planning/plan-prompt-cache-2026-12-21.md` → none
- `docs/planning/plan-tool-description-diet-2026-12-22.md` → none
- `docs/ru/call-mechanics.md` → none
- `docs/ru/context-efficiency.md` → none
- `docs/ru/migration.md` → none
- `docs/ru/reference.md` → none
- `docs/ru/session-discipline.md` → none
- `gui/init.js` → none
- `gui/locales/en.json` → `eval/cases/event-journal-clean/event-journal.test.ts`, `eval/cases/event-journal/event-journal.test.ts`, `test/consistency.test.ts`, `test/event-journal.test.ts`, `test/hardening-r1.test.ts`
- `gui/locales/ru.json` → `test/release-truth.test.ts`
- `index.ts` → none
- `lib/cache-metrics.ts` → none
- `lib/commands.ts` → none
- `lib/context-notes.ts` → none
- `lib/mode-rpc.ts` → none
- `lib/protocol-guard.ts` → `test/protocol-guard.test.ts`
- `lib/protocol-guard/runtime.ts` → none
- `lib/session-budget-compaction.ts` → none
- `lib/session-budget-hooks.ts` → none
- `lib/session-budget-options.ts` → `test/session-budget-options.test.ts`
- `lib/session-budget-persist.ts` → `test/session-budget-persist.test.ts`
- `lib/session-budget-state.ts` → `test/session-budget-state.test.ts`
- `lib/session-budget-store.ts` → none
- `lib/session-budget.ts` → `test/session-budget-hardstop.test.ts`, `test/session-budget-host.test.ts`, `test/session-budget-options.test.ts`, `test/session-budget-persist.test.ts`, `test/session-budget-state.test.ts`
- `lib/team/board.ts` → `test/team-board.test.ts`
- `lib/team/options.ts` → `test/plugin-options.test.ts`, `test/session-budget-options.test.ts`, `test/team-options.test.ts`
- `lib/team/service.ts` → `test/team-service.test.ts`
- `lib/team/tools.ts` → `test/team-tools.test.ts`, `test/tools.test.ts`
- `lib/team/types.ts` → none
- `lib/team/ui-board.ts` → none
- `lib/tools/catalog.ts` → none
- `lib/tools/register.ts` → none
- `reports/case-cache-notes.md` → none
- `reports/context-8a7b6a2c6328-dada79d53421.md` → none
- `reports/research-cache-levers-2026-12-22.md` → none
- `reports/risks-cache-notes.md` → none
- `reports/summary-cache-notes.md` → none
- `state.md` → `test/session-budget-state.test.ts`
- `test/consistency.test.ts` → `test/consistency.test.ts`
- `test/plugin-mode.test.ts` → `test/plugin-mode.test.ts`
- `test/plugin.test.ts` → `test/plugin.test.ts`
- `test/prompt-budget.test.ts` → `test/prompt-budget.test.ts`
- `test/protocol-guard.test.ts` → `test/protocol-guard.test.ts`
- `test/session-budget-options.test.ts` → `test/session-budget-options.test.ts`
- `test/session-budget-persist.test.ts` → `test/session-budget-persist.test.ts`
- `test/session-budget.test.ts` → `test/session-budget.test.ts`
- `test/team-options.test.ts` → `test/team-options.test.ts`
- `test/team-service.test.ts` → `test/team-service.test.ts`
- `tools/live-cache-smoke.ts` → none
- `tools/live-mode-smoke.ts` → none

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
### `docs/en/migration.md`
- (non-code file)
### `docs/en/reference.md`
- (non-code file)
### `docs/en/session-discipline.md`
- (non-code file)
### `docs/planning/cache-ab-2026-12-21.md`
- (non-code file)
### `docs/planning/cache-round2-2026-12-22.json`
- (non-code file)
### `docs/planning/cache-round2-2026-12-22.md`
- (non-code file)
### `docs/planning/handoff-2026-12-21.md`
- (non-code file)
### `docs/planning/handoff-2026-12-22.md`
- (non-code file)
### `docs/planning/plan-prompt-cache-2026-12-21.md`
- (non-code file)
### `docs/planning/plan-tool-description-diet-2026-12-22.md`
- (non-code file)
### `docs/ru/call-mechanics.md`
- (non-code file)
### `docs/ru/context-efficiency.md`
- (non-code file)
### `docs/ru/migration.md`
- (non-code file)
### `docs/ru/reference.md`
- (non-code file)
### `docs/ru/session-discipline.md`
- (non-code file)
### `gui/init.js`
- (no symbols extracted)
### `gui/locales/en.json`
- (non-code file)
### `gui/locales/ru.json`
- (non-code file)
### `index.ts`
- `PLUGIN_ID` → `eval/team-run.ts:43` — const PLUGIN_ID = "orchestrator.uni"
- `PLUGIN_ID` → `eval/team-run.ts:238` — return Array.from(PLUGIN_ID, (character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("")
- `PLUGIN_ID` → `tools/live-team-full-smoke.ts:33` — const PLUGIN_ID = "orchestrator.uni"
- `PLUGIN_ID` → `tools/live-team-full-smoke.ts:193` — const hex = Array.from(PLUGIN_ID, (character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("")
- `PLUGIN_ID` → `tools/live-team-lease-smoke.ts:34` — const PLUGIN_ID = "orchestrator.uni"
- `PLUGIN_ID` → `tools/live-team-lease-smoke.ts:194` — const hex = Array.from(PLUGIN_ID, (character) => character.charCodeAt(0).toString(16).padStart(4, "0")).join("")
- `AGENTS_DIRECTORY` → `test/schemas.test.ts:15` — import { AGENTS_DIRECTORY, SUPPORTED_LOCALES } from "../index"
- `AGENTS_DIRECTORY` → `test/schemas.test.ts:162` — const markdown = await readFile(path.join(AGENTS_DIRECTORY, file), "utf8")
- `AGENTS_DIRECTORY` → `test/schemas.test.ts:342` — const markdown = await readFile(path.join(AGENTS_DIRECTORY, locale, "context-lint.md"), "utf8")
- `AGENTS_DIRECTORY` → `test/support/locales.ts:13` — import { AGENTS_DIRECTORY, DOCS_DIRECTORY, type Locale } from "../../index"
- `AGENTS_DIRECTORY` → `test/support/locales.ts:32` — return localeFiles(AGENTS_DIRECTORY, locale)
- `AGENTS_DIRECTORY` → `test/translation.test.ts:11` — import { AGENTS_DIRECTORY, DOCS_DIRECTORY, type Locale, SUPPORTED_LOCALES } from "../index"
- `DOCS_DIRECTORY` → `test/support/locales.ts:13` — import { AGENTS_DIRECTORY, DOCS_DIRECTORY, type Locale } from "../../index"
- `DOCS_DIRECTORY` → `test/support/locales.ts:36` — return localeFiles(DOCS_DIRECTORY, locale)
- `DOCS_DIRECTORY` → `test/translation.test.ts:11` — import { AGENTS_DIRECTORY, DOCS_DIRECTORY, type Locale, SUPPORTED_LOCALES } from "../index"
- `DOCS_DIRECTORY` → `test/translation.test.ts:85` — const issues = await fileIssues(DOCS_DIRECTORY, locale, name)
- `DOCS_DIRECTORY` → `test/translation.test.ts:104` — const russian = await readLocaleFile(DOCS_DIRECTORY, REFERENCE_LOCALE, "reference.md")
- `DOCS_DIRECTORY` → `test/translation.test.ts:105` — const english = await readLocaleFile(DOCS_DIRECTORY, "en", "reference.md")
### `lib/cache-metrics.ts`
- (no callers found for extracted symbols)
### `lib/commands.ts`
- `commands` → `eval/issue-world.ts:1177` — // Spawning (shell commands + agent), timeout killTree, NDJSON parsing
- `commands` → `lib/context-lint/checks.ts:26` — let commandsLevel: number | undefined
- `commands` → `lib/context-lint/checks.ts:32` — if (COMMANDS_HEADING.test(raw)) commandsLevel = level
- `commands` → `lib/context-lint/checks.ts:33` — else if (commandsLevel !== undefined && level <= commandsLevel) commandsLevel = undefined
- `commands` → `lib/context-lint/checks.ts:39` — // multi-line comment are not commands.
- `commands` → `lib/context-lint/checks.ts:42` — if (fenced || commandsLevel !== undefined || taskTable) parts.push(raw)
- `registerKitCommands` → `test/hardening-r1.test.ts:20` — import { registerKitCommands } from "../lib/commands"
- `registerKitCommands` → `test/hardening-r1.test.ts:692` — test("registerKitCommands does not hang on a hung command.list", async () => {
- `registerKitCommands` → `test/hardening-r1.test.ts:704` — registerKitCommands(context, "en", undefined, { timeoutMs: 250 }).then(() => "ok" as const),
- `registerKitCommands` → `test/hardening-r1.test.ts:710` — test("registerKitCommands cleanup is bounded when registration.dispose hangs", async () => {
- `registerKitCommands` → `test/hardening-r1.test.ts:725` — const cleanup = await registerKitCommands(context, "en", undefined, { timeoutMs: 25 })
### `lib/context-notes.ts`
- (no callers found for extracted symbols)
### `lib/mode-rpc.ts`
- (no callers found for extracted symbols)
### `lib/protocol-guard.ts`
- `protocol-guard` → `lib/plugin-options.ts:8` — * `protocol-guard`). A misspelled key used to be silent: the section was simply
- `protocol-guard` → `lib/protocol-guard/artifacts.ts:2` — * protocol-guard/artifacts — the shallow artifact gate scan (root, docs/planning,
- `protocol-guard` → `lib/protocol-guard/options.ts:2` — * protocol-guard/options — option schema, constants, warning texts and the
- `protocol-guard` → `lib/protocol-guard/persist.ts:2` — * protocol-guard/persist — persisted protocol facts: the protocol journal
- `protocol-guard` → `lib/protocol-guard/state.ts:2` — * protocol-guard/state — guard interfaces, per-root snapshot state, the
- `protocol-guard` → `lib/protocol-guard/writes.ts:2` — * protocol-guard/writes — source-write attribution for one edit evaluation.
- `createProtocolGuard` → `test/hardening-r1.test.ts:22` — import { createProtocolGuard, DEFAULT_PROTOCOL_GUARD } from "../lib/protocol-guard"
- `createProtocolGuard` → `test/hardening-r1.test.ts:855` — const guard = await createProtocolGuard(context, DEFAULT_PROTOCOL_GUARD, "en", () => {}, {
- `createProtocolGuard` → `test/import-graph.test.ts:104` — "createProtocolGuard",
### `lib/protocol-guard/runtime.ts`
- `runtime` → `lib/mode-controller.ts:2` — * mode-controller — serialized, persistent runtime switching between the
- `runtime` → `lib/protocol-guard/state.ts:323` — /** `ctx.event.subscribe` is optional at runtime even though the type declares it. */
- `runtime` → `lib/protocol-guard/writes.ts:8` — * maps stay owned by the runtime; this module only computes the increment.
- `runtime` → `lib/session-budget-contract.ts:2` — * session-budget-contract — the public runtime contract of the session guard
- `runtime` → `lib/session-budget-contract.ts:172` — readonly runtime: SessionBudgetRuntime
- `runtime` → `lib/session-budget-hardstop.ts:7` — * runtime hook wiring and re-exports the public names, so every existing import
- `createProtocolGuard` → `test/hardening-r1.test.ts:22` — import { createProtocolGuard, DEFAULT_PROTOCOL_GUARD } from "../lib/protocol-guard"
- `createProtocolGuard` → `test/hardening-r1.test.ts:855` — const guard = await createProtocolGuard(context, DEFAULT_PROTOCOL_GUARD, "en", () => {}, {
- `createProtocolGuard` → `test/import-graph.test.ts:104` — "createProtocolGuard",
### `lib/session-budget-compaction.ts`
- (no callers found for extracted symbols)
### `lib/session-budget-hooks.ts`
- (no symbols extracted)
### `lib/session-budget-options.ts`
- (no symbols extracted)
### `lib/session-budget-persist.ts`
- (no symbols extracted)
### `lib/session-budget-state.ts`
- (no symbols extracted)
### `lib/session-budget-store.ts`
- (no symbols extracted)
### `lib/session-budget.ts`
- (no symbols extracted)
### `lib/team/board.ts`
- (no symbols extracted)
### `lib/team/options.ts`
- (no symbols extracted)
### `lib/team/service.ts`
- (no symbols extracted)
### `lib/team/tools.ts`
- (no symbols extracted)
### `lib/team/types.ts`
- (no symbols extracted)
### `lib/team/ui-board.ts`
- (no symbols extracted)
### `lib/tools/catalog.ts`
- (no symbols extracted)
### `lib/tools/register.ts`
- (no symbols extracted)
### `reports/case-cache-notes.md`
- (non-code file)
### `reports/context-8a7b6a2c6328-dada79d53421.md`
- (non-code file)
### `reports/research-cache-levers-2026-12-22.md`
- (non-code file)
### `reports/risks-cache-notes.md`
- (non-code file)
### `reports/summary-cache-notes.md`
- (non-code file)
### `state.md`
- (non-code file)
### `test/consistency.test.ts`
- (no symbols extracted)
### `test/plugin-mode.test.ts`
- (no symbols extracted)
### `test/plugin.test.ts`
- (no symbols extracted)
### `test/prompt-budget.test.ts`
- (no symbols extracted)
### `test/protocol-guard.test.ts`
- (no symbols extracted)
### `test/session-budget-options.test.ts`
- (no symbols extracted)
### `test/session-budget-persist.test.ts`
- (no symbols extracted)
### `test/session-budget.test.ts`
- (no symbols extracted)
### `test/team-options.test.ts`
- (no symbols extracted)
### `test/team-service.test.ts`
- (no symbols extracted)
### `tools/live-cache-smoke.ts`
- (no symbols extracted)
### `tools/live-mode-smoke.ts`
- (no symbols extracted)

## Diff hunks (unified=3)

### `README.md` (M, +134/-776)

````diff
@@ -1,809 +1,167 @@
 <a id="readme-top"></a>
 
+# opencode-orchestrator-uni
+
 [![npm version][npm-shield]][npm-url]
 [![CI][ci-shield]][ci-url]
 [![License][license-shield]][license-url]
 [![OpenCode V2][opencode-shield]][opencode-url]
 
-<br />
-
-<div align="center">
-  <h3 align="center">opencode-orchestrator-uni</h3>
-
-  <p align="center">
-    An OpenCode V2 plugin that runs coding work as an evidence-driven audit loop.
-    <br />
-    <a href="https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/en"><strong>Explore the docs »</strong></a>
-    <br />
-    <br />
-    <a href="https://github.com/OniVe/opencode-orchestrator-uni/issues/new">Report Bug</a>
-    &middot;
-    <a href="https://github.com/OniVe/opencode-orchestrator-uni/issues/new">Request Feature</a>
-  </p>
-
-  <p align="center">
-    <strong>English</strong> &middot; <a href="https://github.com/OniVe/opencode-orchestrator-uni/blob/main/README.ru.md">Русский</a>
-  </p>
-</div>
-
-<details>
-  <summary>Table of Contents</summary>
-  <ol>
-    <li><a href="#about">About</a></li>
-    <li><a href="#status-and-maturity">Status And Maturity</a></li>
-    <li><a href="#what-you-get">What You Get</a>
-      <ul>
-        <li><a href="#agents">Agents</a></li>
-        <li><a href="#tools">Tools</a></li>
-        <li><a href="#commands">Commands</a></li>
-        <li><a href="#reference">Reference</a></li>
-      </ul>
-    </li>
-    <li><a href="#requirements">Requirements</a></li>
-    <li><a href="#install-and-configure">Install And Configure</a>
-      <ul>
-        <li><a href="#installation">Installation</a></li>
-        <li><a href="#configuration">Configuration</a></li>
-      </ul>
-    </li>
-    <li><a href="#quick-start">Quick Start</a></li>
-    <li><a href="#verification">Verification</a></li>
-    <li><a href="#security-model">Security Model</a>
-      <ul>
-        <li><a href="#write-guard">Write Guard</a></li>
-        <li><a href="#auditors-and-read-only">Auditors And Read-Only</a></li>
-        <li><a href="#what-the-guard-does-not-do">What The Guard Does Not Do</a></li>
-      </ul>
-    </li>
-    <li><a href="#limitations-and-accepted-risks">Limitations And Accepted Risks</a></li>
-    <li><a href="#when-not-to-use">When Not To Use</a></li>
-    <li><a href="#cost">Cost</a></li>
-    <li><a href="#comparison">Comparison</a></li>
-    <li><a href="#roadmap">Roadmap</a></li>
-    <li><a href="#contributing-contact-license">Contributing, Contact, License</a></li>
-  </ol>
-</details>
-
-## About
-
-Agent sessions drift: the same agent writes the code, judges the result, and
-summarizes its own success. This plugin makes the separation explicit for
-[OpenCode V2](https://opencode.ai/v2/docs/build/plugins). It ships the
-**orchestrator agent kit** (plugin id `orchestrator.uni`): a root orchestrator
-with an audit loop, read-only audit subagents, one writer, deterministic
-verification tools, and the process documents that keep the loop honest.
-
-The kit is **a protocol, not a sandbox**. It governs who may write where and
-what evidence closes a finding; it does not isolate the process, the network, or
-the shell. The orchestrator delegates every code/doc/test edit; audit artifacts
-stay in writable paths; auditors are read-only by tool permission and prompt.
-The write guard keeps `edit` writes inside artifact paths, and a shell write is
-a documented bypass — see [Security Model](#security-model).
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Status And Maturity
-
-- **Pre-1.0, experimental.** While the version is below 1.0, a breaking change
-  bumps the minor version. Pin the exact version you tested; published versions
-  and release notes live on [npm][npm-url] and [GitHub Releases][releases-url].
-  CI covers Ubuntu, Windows and macOS; live smoke stays manual-first.
-- **Single maintainer.** The bus factor is 1; there is no support SLA and no
-  guaranteed response time.
-- **"Ready" is a process verdict, not a product guarantee.** In this kit,
-  ready means every finding was processed — closed or knowingly accepted — with
-  evidence and a state revision; it does not mean the shipped software has no
-  defects. The full criterion is in
-  [`docs/en/process-ready-loop.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/process-ready-loop.md).
-- **No security certification is claimed.** The kit has not been presented as a
-  hardened or certified security product.
-- **Personal/niche audit kit, not a general product (D1).** Aimed at
-  high-stakes audits where a missed defect costs far more than the tokens, and
-  at PR/range audits with diff-scope. W9b measured Δ recall +10.3 pp (95% CI
-  2.1–20.5), FP clean 0 and H1/H2/H3 pass at **6.40×** cost on 16 authored
-  tasks; 0.13.0 was 6.11×, so cost did not improve. No general cost reduction
-  is claimed. See the
-  [W9b benchmark](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md)
-  and [handoff](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/handoff-2026-12-14.md).
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## What You Get
-
-The kit installs as an OpenCode plugin. There is no build step: `index.ts` is
-the shipped entry point.
-
-### Agents
-
-| Agent          | Mode       | Role                                                              |
-| -------------- | ---------- | ----------------------------------------------------------------- |
-| `orchestrator` | `primary`  | Root orchestrator; delegates edits; writes audit/state artifacts  |
-| `factcheck`    | `subagent` | Read-only: staleness pre-pass (already done / outdated)           |
-| `empiric`      | `subagent` | Read-only: reproductions, measurements, first sources             |
-| `invariant`    | `subagent` | Read-only: states, cancels, races, hostile input                  |
-| `arbiter`      | `subagent` | Read-only: resolves disputed findings only                        |
-| `meta`         | `subagent` | Read-only: meta-audit of reports (pass/fail gate)                 |
-| `redteam`      | `subagent` | Read-only: acceptance red team (release gates)                    |
-| `context-lint` | `subagent` | Read-only: audits AGENTS.md/SPEC.md for token efficiency          |
-| `fix-runner`   | `subagent` | Writer: applies the fix list and proves closure                   |
-
-All agents ship without a model; definitions live in
-[`agents/`](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/agents)
-and are parsed at setup in every mode (`"light"` already registers the
-orchestrator and its audit subagents; `"team"` and `"full"` add the Team core
-and guards). "Read-only" means `edit` is denied and the prompt forbids writes;
-`shell` stays allowed for verification (accepted risk I-M15).
-
-### Tools
-
-Five core read-only tools in the `orch_uni` namespace
-(`tools.orch_uni.validate_report`, `context_lint`, `snapshot`, `sessions`,
-`session_stats`), the `tools.orch_uni.list_tools` discovery tool, and one flat
-compatibility alias `orch_uni_validate_report` for older prompts. Schemas and
-limits are in the [Reference](#reference).
-
-In `team` and `full` modes the same namespace carries ten Team tools:
-`tools.orch_uni.team_mode`, `team_task_create`, `team_task_list`,
-`team_task_get`, `team_task_update`, `send_message`, `list_agents`,
-`wait_agent`, `interrupt_agent`, `team_stats`. Team mode is opt-in per root session
-(`team_mode({ enabled: true })`); the state is an append-only ledger per root
-in plugin storage, tasks are whole compare-and-set revisions with a
-dependency DAG, leases and an evidence gate (`snapshot:<sha256>`,
-`report:<schema>/v1`, `test:<name>`, `diff:<ref>`, enabled by default in
-`full`), and peer messages are idempotent by `request_id`. The core keeps
-durable coordination counters in the ledger (claim collisions, stale-lease
-reclaims, wakes, duplicate wakes), mirrors them into root session metadata
-(`orchestrator.uni.team`) and exposes them through `tools.orch_uni.team_stats`.
-Team tools add no system-prompt text.
-
-### Commands
-
-| Command      | What it does                                                                                                                                                     |
-| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
-| `/agents-md` | Injects the AGENTS.md audit/draft workflow: `context-efficiency.md` template, `tools.orch_uni.context_lint`, `context-lint`, approval before writing.                  |
-| `/spec`      | Injects the SPEC.md workflow: brief, clarifying questions, EARS/AC/traceability, `tools.orch_uni.context_lint`, `context-lint`, approval before writing.               |
-| `/handoff`   | Injects the slice-closing workflow: session and working-tree facts, the `session-discipline.md` handoff template, writes `docs/planning/handoff-<YYYY-MM-DD>.md`. |
-| `/uni`       | Shows or switches the plugin mode at runtime: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset`. Persists the choice per workspace directory and applies the new tool/agent layer from the next request; the notice is synthetic and does not wake the model. |
-
-A command is a prompt, not a writer: it injects a workflow into the current
-session, and the orchestrator follows the usual evidence and approval rules.
-`/uni` is the exception: it switches the server plugin's mode and is shared
-with the Desktop UI and the `orchestrator.uni` RPC (`getMode`, `setMode`,
-`resetMode`, `getTeam`, events `rpc.orchestrator.uni.changed` and
-`rpc.orchestrator.uni.teamChanged`).
-
-### Desktop UI
-
-The same npm package ships a Desktop GUI part (`./gui-experimental` →
-`gui/plugin.toml`), so one `opencode.json` entry installs both parts. Once the
-plugin is enabled, Desktop shows:
-
-- a `Uni · <mode>` composer pill above the input; its popover switches
-  `light` / `team` / `full`, marks the current mode and offers
-  `Reset to options.mode` after an explicit choice;
-- a **Plugin mode** row in Settings › Plugins with a segmented
-  `light | team | full` control, the reset button and the mode source
-  (`options.mode` or explicit `/uni` choice).
-- a **Team tasks** panel for the current session: a read-only view of the root
-  Team board (tasks with status, owner, blockers, readiness, lease expiry and
-  evidence; members; counts; coordination telemetry; the first 100 tasks plus
-  the total). It refreshes live through the `getTeam` RPC after successful
-  mutating Team tool calls and mode switches; in `light` (`available: false`) it
-  shows a hint that Team is not active, while Team mode is off for the root it
-  explains how to enable it (`team_mode({ enabled: true })`); an active Team
-  layer without plugin storage answers `team_error` and the panel shows that
-  error.
-
-The GUI part requests only the `server-rpc` capability and calls the server
-plugin's RPC for the session's workspace directory; the mode itself lives in
-the server plugin's storage per location, so the Desktop pill, Settings, `/uni`
-in the CLI and multiple windows stay in sync. Switching modes never restarts
-the server or reinstalls the plugin (a hung mode/Team RPC times out after 10 s
-and shows an error instead of leaving the controls loading) — the next request picks up the new mode
-layer, while an in-flight turn finishes with the previous one. Desktop
-GUI plugins are experimental (contract `1.22` in OpenCode Desktop 2.6.6), and
-Desktop asks once to enable the plugin and confirm its capability.
-
-### Reference
-
-The process documents ship as the `audit-kit` reference. The deep reference is
-[`docs/en/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md):
-write guard, tools and schemas, session hygiene, models, locale, precedence,
-and notes. It is loaded on demand, not on every request.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Requirements
-
-- **OpenCode 2.x** with the V2 plugin API (`plugins` field). V1's loader expects
-  the legacy `server()` export and will not load this plugin.
-- **Bun** for tests and check scripts.
-- **Node.js 22.14+ and npm 11.5.1+** only for the release tooling (CI uses
-  Node 24). The plugin has no build step or `dist/`, and consumers do not need
-  Node.
-- A **git checkout** for `npm run check:locales` and `npm run verify:kit`; the
-  npm package ships no `tools/` directory.
-- An **authenticated OpenCode CLI** for the live smoke; without it the smoke
-  exits with rc=2 (skip), not pass. The live-smoke workflow authenticates through
-  the `DEEPSEEK_API_KEY` secret (see [Verification](#verification)).
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Install And Configure
-
-### Installation
+**English** · [Русский](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/README.ru.md)
+
+An [OpenCode V2](https://opencode.ai/v2/docs/build/plugins) plugin that turns coding work into an evidence-driven audit loop. Agent sessions tend to drift: the same model writes the code, judges the result and reports its own success. This plugin separates those jobs. A root orchestrator plans and delegates; read-only auditors reproduce defects and check invariants; one `fix-runner` applies only confirmed fixes; deterministic tools validate reports and snapshots.
+
+Package `opencode-orchestrator-uni`, plugin id `orchestrator.uni`. It is for audits where a missed defect costs more than extra tokens — not for routine one-shot edits. Works in OpenCode CLI and Desktop; there is no build step (`index.ts` is the shipped entry point).
+
+## How it works
+
+1. You give the orchestrator a **bounded slice**: a file, a diff range or a small feature with acceptance criteria.
+2. `factcheck` runs a fast staleness pre-pass (already done / outdated). `empiric` and `invariant` audit in parallel, read-only: reproductions, measurements and first sources versus states, cancellations, races and hostile input. Each returns a structured SGR report; `tools.orch_uni.validate_report` checks its shape against the shipped schema.
+3. Disputed findings go to `arbiter`.
+4. `fix-runner` is the only writer for source code. It applies the fix list for confirmed findings and proves closure with checks and evidence.
+5. The slice is re-audited until every finding is closed or knowingly accepted with evidence. Release candidates additionally pass `meta` (report-quality gate) and `redteam` (acceptance red team that tries to falsify the claims).
+
+**This is a protocol, not a sandbox.** It governs who may edit where and what evidence closes a finding; it does not isolate the process, network or shell. Auditors are read-only by tool permissions and prompt, but `shell` stays available for verification, so a shell write is a documented bypass.
+
+## Quick start
+
+Install the plugin from npm and restart OpenCode:
 
 ```sh
 opencode plugin add opencode-orchestrator-uni
 opencode service restart
 ```
 
-Or add it to the `plugins` array in `~/.config/opencode/opencode.json(c)`:
+Or add the entry yourself in `~/.config/opencode/opencode.json(c)`. The example below opts into `full`; change `mode` to `"light"` (the default) or `"team"`:
 
 ```jsonc
 {
   "$schema": "https://opencode.ai/config.json",
-  "plugins": ["opencode-orchestrator-uni"]
-}
-```
-
-A plain install runs in the default `"light"` mode with the `orchestrator` and
-the audit subagents; set `"mode": "team"` to add the Team core or
-`"mode": "full"` to add the write/protocol guards and the evidence gate (see
-[Configuration](#configuration)).
-Pin the exact version you tested (`opencode-orchestrator-uni@<version>`);
-published versions are on [npm][npm-url] and
-[GitHub Releases][releases-url]. For model options, use the object form — see
-[Configuration](#configuration) and
-[Models](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#models).
-The package exposes both `.` and `./server` from `index.ts`; setup is a
-singleton per location directory, so a host that resolves both entrypoints
-registers the hooks, tools and subscriptions once.
-
-### Configuration
-
-All options are optional and live on the plugin entry. The default `"light"`
-mode registers the `orchestrator` kit and the hygiene layer; `"team"` adds the
-Team core, and `"full"` adds the write/protocol guards and the evidence gate:
-
-```jsonc
-{
   "plugins": [
-    { "package": "opencode-orchestrator-uni", "options": { "mode": "full" } }
+    {
+      "package": "opencode-orchestrator-uni",
+      "options": { "mode": "full" }
+    }
   ]
 }
 ```
 
-The default (`"light"`) entry looks like this:
+Open a session in your project and ask for a small slice, for example:
 
-```jsonc
-{
-  "plugins": [
-    { "package": "opencode-orchestrator-uni", "options": { "mode": "light" } }
-  ]
-}
-```
+> `Audit src/duration.ts: reproduce the parseDuration("1h30m") bug, fix it, and prove closure.`
+
+Expect minutes to tens of minutes per slice; start small. You can switch profiles at runtime without reinstalling: type `/uni` in a session or use the `Uni · <mode>` pill in OpenCode Desktop (see [Modes](#modes)). The choice is stored per workspace directory; `/uni reset` returns to `options.mode`.
+
+Requirements:
+
+- **OpenCode 2.x** with the V2 plugin API (`plugins` field). The V1 loader expects the legacy `server()` export and will not load this plugin.
+- **Bun** for tests and check scripts. No build step or `dist/`.
+- **Node.js 22.14+ and npm 11.5.1+** only for release tooling and the `npm run …` wrappers; using the plugin does not need Node.
+- A **git checkout** for repository checks (`npm test`, `verify:kit`, `check:locales`); these dev scripts are not part of the installed package. Live smokes need an authenticated OpenCode CLI — `rc=2` is a skip, not a pass.
+
+## Modes
+
+| Mode | What it adds |
+| --- | --- |
+| `light` (default) | The orchestrator kit: `orchestrator`, audit subagents, `fix-runner`, read-only `orch_uni` tools, commands and session hygiene. `light` skips Team tasks and has no Team tools. |
+| `team` | Adds the Team core: shared durable task board, peer inbox, leases and ten Team tools. Evidence on completion is optional (`options.team.requireEvidence` defaults to `false`). |
+| `full` | Adds the write guard, the protocol guard and the evidence gate: completing an explicit Team task requires evidence by default (`requireEvidence` defaults to `true`). |
+
+Every mode registers the same kit agents, the `audit-kit` reference, core read-only tools, commands, session hygiene and model/locale/cost-policy options. `options.mode` is the configured default. An explicit `/uni` or Desktop choice is saved per workspace directory and wins; `/uni reset` removes it. Switching profiles rebuilds the mode layer (Team service, guards, tools) for the next request without restarting the server or reinstalling the plugin; an in-flight turn finishes with the previous layer. Team mode itself is a separate per-root switch (`team_mode`), on by default for new roots in `team`/`full`.
 
-- `mode` — `"light"` (default), `"team"` or `"full"`. Every mode registers the
-  orchestrator kit (`orchestrator`, the audit subagents and `fix-runner`), the
-  `audit-kit` reference, the read-only `orch_uni` tools, `/agents-md` `/spec`
-  `/handoff` `/uni`, session hygiene
-  (`sessionGuard`/compaction handoff/`toolOutputGuard`/`costGuard`/
-  `sessionJournal`) and the `model`/`agents`/`costPolicy` options. `"light"`
-  skips the Team core, the write guard and the protocol guard. `"team"` adds
-  the Team core (the ten Team tools, the per-root ledger, lease and inbox
-  subscriptions); Team mode stays off per root until `team_mode`. `"full"`
-  adds the write guard, the protocol guard and the evidence gate on task
-  completion (default `true`).
-  All three modes can be switched at runtime with `/uni` or the Desktop UI
-  without reinstalling the plugin: the explicit choice is stored per workspace
-  directory and overrides `options.mode` until `/uni reset`.
-- `locale` — `"en"` or `"ru"`; full tags such as `"ru-RU"` are accepted.
-- `model` / `agents` — default and per-agent models in
-  `"provider/model[#variant]"` or `{ providerID, model, variant }` form.
-- `sessionGuard` — prompt-budget reminders, the 200k hard-stop note, and the
-  compaction policy. `compactionTransfer: "handoff" | "native"` (default
-  `"handoff"`) writes a fresh handoff/state checkpoint into the compaction
-  summary and continues the same session; without a fresh checkpoint the host
-  compaction stays lossy and `maxCompactions` applies. `hardStopMode: "note" |
-  "block" | "handoff"` (default
-  `"note"`) opts into refusing expensive tools after the stop; `autoCompact`
-  (default `false`) requests one host compaction at the soft threshold when the
-  host exposes `ctx.session.compact`. `scope: "slice" | "session"` (default
-  `"slice"`) sums the hard prompt budget over the root session and its indexed
-  descendants (`"session"` restores per-session accounting); sessions created
-  before the plugin loaded are not in that index (`not_verified` on a live
-  host). Counters are persisted per session and merged on reload.
-- `costPolicy` — warning-only model-variant policy: `max` is expected for
-  `orchestrator`/`arbiter`/`redteam`; mechanical agents should use `default`.
-  Warnings cover kit and host agents (`general`, `explore`) at request time; the
-  model is never changed. Default:
-  `{ enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] }`.
-- `toolOutputGuard` — caps large `shell`/`bash`/`webfetch`/`grep`/`websearch`
-  output (exact names and `browse_*`/`mcp.*` prefixes are configurable), counts
-  every completed output against an opt-in session budget
-  (`maxCharsPerSession`, default `0` = off; `sessionMode: "note" | "stop"`,
-  default `"note"`) and queues one advisory per protected `read`/`execute`/
-  `subagent` output over `advisoryChars` (default 50000).
-- `auditBudget` — one soft reminder to `empiric`/`invariant` at 150 tool calls;
-  it never blocks a tool. `includeHostAgents: true` (default `false`) adds
-  `general`/`explore`/`fix-runner`. Default:
-  `{ enabled: true, softToolCalls: 150, agents: ["empiric", "invariant"], includeHostAgents: false }`.
-- `costGuard` — cost/cache telemetry from assistant step events (V1
-  `message.updated`, V2 `session.step.*`), a cumulative `session.usage.updated` /
-  `session.get` fallback at terminal events, and one cold-miss note for the next
-  context. It reports cost; it does not enforce a USD cap.
-- `sessionJournal` — persists protocol events (reminders, compactions, commands,
-  validations, loop/artifact snapshots, cold-cache `cost-note` facts) in plugin
-  storage; enabled by default, newest 200 events per session.
-- `protocolGuard` — the source-write loop metric and the root artifact gate:
-  warns on the next context when edits ran outside a full
-  `empiric`+`invariant` → `fix-runner` cycle, or when a slice ended with no
-  handoff/state artifact and no report. After a reload the loop metric is read
-  back from the protocol journal log.
-- `team` — Team core tuning (team/full modes): `defaultEnabled` (default
-  `false`; Team mode is opt-in per root via `team_mode`), `maxTasks` (default
-  256 non-deleted tasks), `leaseMs` (default 120000; a step event renews an
-  expiring lease, an expired lease can be reclaimed on CAS), `maxMessageBytes`
-  (65536), `maxPendingMessagesPerMember` (64), `maxMessagesKept` (500),
-  `waitDefaultMs` (10000), `waitMaxMs` (60000), `requireEvidence` (default
-  `true` in `full`, `false` in `team`), `writerTtlMs` (30000; one live writer
-  per root, a second instance answers `TEAM_FENCED` until the claim is stale)
-  and `maxLogEvents` (2000; above it the ledger folds into a checkpoint).
-
-Invalid values are ignored with an `[orchestrator.uni] …` warning. Full option
-reference:
-[Models](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#models),
-[Locale](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#locale),
-[Session Hygiene](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#session-hygiene),
-and
-[Loop and Artifacts](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#loop-and-artifacts).
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Quick Start
-
-**Quick Start uses the audit loop.** The default `"light"` mode already
-registers `orchestrator` and the audit subagents (`fix-runner` included); set
-`"mode": "full"` in the plugin options (see [Configuration](#configuration))
-to add the Team core, the write/protocol guards and the evidence gate.
-
-1. Install the plugin, restart OpenCode, and open a session in the project
-   directory.
-2. Set `model` — or leave it unset so subagents inherit the session model.
-3. Give the orchestrator a slice. Example: `Audit src/duration.ts: reproduce
-   the parseDuration("1h30m") bug, fix it, and prove closure.`
-4. What happens: `factcheck` checks freshness; `empiric` and `invariant` audit
-   the state and return SGR reports; `arbiter` resolves disputes; `fix-runner`
-   applies the listed fixes; `meta` and `redteam` gate acceptance when the slice
-   is a release candidate. Reports and state artifacts stay in `reports/`,
-   `docs/planning/`, and `audit-*` paths.
-5. Use `/spec` before implementation, `/agents-md` to draft an `AGENTS.md`, and
-   `/handoff` to close the slice at `docs/planning/handoff-<YYYY-MM-DD>.md`.
-
-Expect minutes to tens of minutes per slice, depending on scope and model. The
-measured baseline (6 short eval cells) took about 21 minutes in total and cost
-$0.126; a real audit on a real codebase has not been measured. Budgets are
-opt-in: see [Cost](#cost) before pointing the kit at a large task.
-
-### Terms
-
-- **Slice** — a bounded unit of work: a root session plus its indexed
-  descendants, with acceptance criteria. A slice ends with a handoff.
-- **SGR** — the structured report JSON with a `schema` field that auditors
-  return; `tools.orch_uni.validate_report` validates it against the shipped
-  schema.
-- **Ready** — all findings are processed: closed or knowingly accepted with
-  evidence. Ready is not "zero findings".
-- **Owner** — the person who sets scope and priority and accepts risk when a
-  question cannot be proven.
-- **`not_verified`** — explicitly unconfirmed, for example on a live host or by
-  a check; it is not a synonym for "passed".
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Verification
+In OpenCode Desktop the same mode also appears in Settings › Plugins as a **Plugin mode** row with a segmented `light | team | full` control, a restore-default button and the mode source (`options.mode` or explicit `/uni` choice). The composer pill `Uni · <mode>` opens a popover with a full two-line description of each mode, marks the current one and offers restoring the default mode. Desktop GUI plugins are experimental (OpenCode Desktop 2.6.6); Desktop asks once to enable the plugin and confirm its capability.
+
+## What you get
+
+| Agent | Mode | Role |
+| --- | --- | --- |
+| `orchestrator` | primary | Plans, delegates edits, owns the audit loop and writes audit/state artifacts |
+| `factcheck` | subagent | Read-only: staleness pre-pass (already done / outdated) |
+| `empiric` | subagent | Read-only: reproductions, measurements, first sources |
+| `invariant` | subagent | Read-only: states, cancellations, races, hostile input |
+| `arbiter` | subagent | Read-only: resolves disputed findings only |
+| `meta` | subagent | Read-only: meta-audit of reports (pass/fail gate) |
+| `redteam` | subagent | Read-only: acceptance red team for release gates |
+| `context-lint` | subagent | Read-only: audits `AGENTS.md` / `SPEC.md` for token efficiency |
+| `fix-runner` | subagent | Writer: applies the fix list and proves closure |
+
+All agents ship without a model (configure one or inherit the session model). “Read-only” means `edit`/`write`/`patch` are denied and the prompt forbids writes; `shell` stays allowed for checks.
+
+**Tools** live under the `orch_uni` namespace:
+
+- Core, every mode: `tools.orch_uni.validate_report` (SGR schema validation), `context_lint` (deterministic checks for `AGENTS.md`/`SPEC.md`/`CLAUDE.md`), `snapshot` (directory hash), `sessions` (child-session stats), `session_stats` (protocol counters and limits), plus `list_tools` for discovery.
+- Team, in `team`/`full`: `team_mode`, `team_task_create`, `team_task_get`, `team_task_update`, `team_task_list`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`, `team_stats`.
+
+**Commands** run workflow prompts in the current session rather than writing files themselves (the exception is `/uni`, which switches the server mode directly):
+
+| Command | What it does |
+| --- | --- |
+| `/agents-md` | Draft or audit `AGENTS.md`: token-efficiency template, `context_lint`, `context-lint`, approval before writing |
+| `/spec` | Draft or audit `SPEC.md`: brief, clarifying questions, EARS/acceptance criteria/traceability, approval before writing |
+| `/handoff` | Close a slice with session and working-tree facts; writes `docs/planning/handoff-<YYYY-MM-DD>.md` and suggests starting the next slice in a new session |
+| `/uni` | Show or switch the runtime mode: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset` |
+
+In `full`, the write guard denies `edit` to the orchestrator and only allows artifact paths inside the session directory (`reports/`, `docs/planning/**/*.md`, `audit-*`, root artifacts such as `state.md`, `handoff-*`, `risks-*`). Known source roots (`src`, `lib`, `test`, `agents`, `tools`, …) stay denied.
+
+## Team tasks, /goal and the Team panel
+
+Team is the live session tree of a root: the root is the lead and indexed descendants are members. Its state is an append-only ledger per root in plugin storage, with compare-and-set revisions, a dependency DAG, leases, one live writer per root and an idempotent peer inbox. Team tools add no system-prompt text.
+
+**Explicit tasks are the audited work items.** In `team` and `full`, the root tracks every delegated workstream with `team_task_create`, `team_task_update` and `team_task_list` (plus `team_task_get`). In `full`, `complete` requires at least one evidence reference — `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` or `diff:<ref>` — by default; `team` keeps evidence optional (`options.team.requireEvidence`). In `light` no Team tasks are required and no Team tools exist: `light` skips Team tasks.
+
+**Auto tasks are bookkeeping mirrors.** When Team mode is enabled, host session events create one main task for the root session (subject from its title, status `in_progress`) and one task per delegated child session (subject from the session title or agent, owner = that member; created `in_progress` on start, renamed on rename, marked `completed` on idle/success, tombstoned on delete). They are created from session events, not automatically from `subagent` calls. Auto tasks have `evidenceRequired: false` and bypass the evidence gate; explicit tasks remain the audited items.
+
+**`/goal` mirroring.** The built-in `/goal` plugin is mirrored from `rpc.opencode.goal.changed` into the main task: `complete` → `completed`, `active` → `in_progress` (reopening a completed task), `paused` leaves status and lease unchanged, an objective edit updates subject and description, and clearing the goal leaves the main task in place. Only live events are observed, so a goal set before the plugin loaded is not read.
+
+**Desktop Team panel.** The read-only **Team tasks** panel (Russian UI: «Задачи команды») shows the current session's root board, fed by the `getTeam` RPC and refreshed live after mutating Team tool calls, member activity changes and mode switches:
+
+- Tasks table: `Tasks: N`, columns `ID` / `Task` / `Owner` / `Status`, sorted by status, showing the first 100 tasks plus the total. Clicking a row opens the task card with the full subject and description (selectable, in bounded vertical scroll), owner, revision, updated time, status, flags, `blockedBy`, `writeScopes` and `evidence`, plus **Back to tasks**.
+- Members table: `Members: N`, active marker, session title (or member name when unavailable), last activity (`DD.MM.YYYY HH:mm`) and `working`/`queued` status, sorted by recent activity; clicking a member opens that session.
+- Telemetry pills for `Collisions`, `Reclaims`, `Wakes` and `Duplicates`, plus Refresh. An empty board shows `No tasks yet`; when Team is off the panel explains how to enable it, and in `light` it says Team is not active. The panel never mutates the ledger.
+- After updating the plugin, restart OpenCode Desktop so the refreshed GUI part is loaded.
+
+## Security and limitations
+
+- **Protocol, not a sandbox.** The write guard exists only in `full` and only guards `edit`/path-bearing tools. Shell writes (redirection, `sed -i`, `tee`) bypass it; there is no OS, container, process or network isolation. Some host-error paths fail open, and TOCTOU between path check and write is an accepted risk.
+- **Read-only is a role rule.** Auditors have `edit`/`write`/`patch` denied and a prompt that forbids writes, but `shell` is allowed for verification. `meta` and `redteam` are still LLM agents, not a formal verifier. `not_verified` means explicitly unconfirmed — never “passed”.
+- **“Ready” is a process verdict, not a product guarantee.** It means every finding was processed (closed or knowingly accepted) with evidence and a state revision; it does not mean the software has no defects (see [process-ready-loop](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/process-ready-loop.md)).
+- **Maturity.** Pre-1.0 experimental, single maintainer, no support SLA and no security certification. Breaking changes bump the minor version. Published versions and release notes live on [npm][npm-url] and [GitHub Releases][releases-url]. CI runs Ubuntu, Windows and macOS, but no platform is a support guarantee.
+- **When not to use it.** You need a security boundary or sandbox for untrusted code; you need strict reproducibility or audit compliance; the task is routine, cost-sensitive or a tiny one-shot edit; or CI expects a live smoke to pass without an authenticated OpenCode CLI.
+- **Cost and benchmark honesty.** W9b (16 authored tasks, one model) measured Δ recall **+10.3 pp** (95% CI 2.1–20.5), clean-case false positives 0 and H1/H2/H3 pass at **6.40×** baseline cost (6.11× earlier; cost did not improve). It is an internal single-model A/B, not an independent or third-party benchmark, and **no general cost reduction is claimed**. The internal pr-world real-world benchmark did not show a fix-task advantage (baseline 13/15 vs kit 12/15 adjudicated). Real-audit cost and duration are not measured; the plugin does not enforce a hard USD cap — `costGuard` is telemetry. Details: [W9b benchmark](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md), [pr-world report](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md).
+
+## Configuration
+
+All options are optional on the plugin entry. Invalid values warn with `[orchestrator.uni] …` and fall back to the default.
+
+- `mode` — `"light"` (default), `"team"` or `"full"`.
+- `locale` — `"en"` or `"ru"` (full tags such as `"ru-RU"` accepted); otherwise auto-detected from the environment/OS, falling back to `"en"`.
+- `model` / `agents` — default model and per-agent overrides, as `"provider/model[#variant]"` or `{ providerID, model, variant }`. Without options, kit agents keep no model and subagents inherit the session model. The primary `orchestrator` runs on the session model. Your own `agents` config or Markdown agent files win over kit definitions — remove old copied agent files if you migrated to the plugin.
+- `sessionGuard` — prompt-budget reminders, the 200k hard-stop note and compaction policy. Defaults: `compactionTransfer: "handoff"`, `hardStopMode: "note"`, `autoCompact: false`, `scope: "slice"`.
+- `costPolicy` — warning-only model-variant policy. Default: `{ enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] }`.
+- `toolOutputGuard` — caps large tool output, counts completed outputs against a session char budget (`maxCharsPerSession`, default `2000000`: one advisory note when the session total crosses it; `0` = off; `sessionMode: "note"`) and queues one advisory above 50000 chars.
+- `auditBudget` — one soft reminder to `empiric`/`invariant` at 150 tool calls; it never blocks a tool. Default: `{ enabled: true, softToolCalls: 150, agents: ["empiric", "invariant"], includeHostAgents: false }`.
+- `costGuard` — cost and cache telemetry from assistant step events, plus one cold-cache note; reports cost, does not enforce a USD cap.
+- `sessionJournal` — persists protocol events (reminders, compactions, commands, validations, snapshots, cold-cache notes) in plugin storage; enabled by default, newest 200 events per session.
+- `protocolGuard` — full-mode source-write loop metric and root artifact gate: warns when source edits ran outside an `empiric`+`invariant` → `fix-runner` cycle, or when a slice ended without a handoff/state artifact or report.
+- `team` — `defaultEnabled: true`, `maxTasks: 256`, `leaseMs: 120000`, `requireEvidence` (`true` in `full`, `false` in `team`), `maxMessageBytes: 65536`, `maxPendingMessagesPerMember: 64`, `maxMessagesKept: 500`, `waitDefaultMs: 10000`, `waitMaxMs: 60000`, `writerTtlMs: 30000`, `maxLogEvents: 2000`.
+
+Full reference for schemas, precedence, guard details and limits: [`docs/en/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md) — sections [Mode](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#mode), [Write Guard](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#write-guard), [Tools](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#tools), [Session Hygiene](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#session-hygiene), [Team Core](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#team-core), [Models](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#models), [Locale](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#locale). Process documents: [docs/en/](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/en).
+
+## Verification and contributing
+
+From a git checkout with Bun installed:
 
 ```sh
 npm test
 npm run verify:kit
-npm run smoke:live
-# historical baseline: the 3 cells it was measured on; its promptHashes predate
-# the B5/B11 prompt edits, hence the explicit --allow-stale-provenance opt-in
-npm run eval -- --cases csv-split-line,parse-duration,normalize-tags --gate --allow-stale-provenance --baseline eval/baselines/head-2026-12-09.json
-# authored 4th case: its own baselines (the model must match the baseline;
-# these files are historical too, so they carry the same opt-in)
-npm run eval -- --cases merge-intervals --gate --allow-stale-provenance --baseline eval/baselines/merge-flash-2026-12-10.json
-npm run eval -- --cases merge-intervals --model empiric=deepseek/deepseek-v4-pro --model invariant=deepseek/deepseek-v4-pro --gate --allow-stale-provenance --baseline eval/baselines/merge-v4pro-2026-12-10.json
+npm run check:locales
 ```
 
-- `npm test` scans only `./test/` and runs **1184 tests in 40 files** — 1182 pass
-  and 2 skip. A bare `bun test` from the root is red by design: it also picks up
-  intentionally failing fixtures under `eval/cases/` and drafts under `lab/`;
-  use `npm test`.
-- `npm run verify:kit` runs locale parity, release truth, the test suite plus
-  its shipped-count guard, Biome, and `tsc --noEmit` (6/6 on this checkout). It
-  needs a git checkout with fetched tags; the npm package ships no `tools/`
-  except `tools/diff-context.ts` (`stand: unavailable`).
-- `bun tools/diff-context.ts --base <sha> [--head <sha>]` builds the diff-scoped
-  context for a PR/range audit: `reports/context-<base>-<head>.md` with changed
-  files, `unified=3` hunks, callers, related tests and a repo map.
-  `--max-files`/`--max-bytes` bound it; the output is deterministic (no
-  timestamp/random prefix, no model or network). The tool ships in the npm
-  tarball as of 0.14.1. The audit mode puts the file
-  in the brief, and auditors fetch files only for `not_verified`/`truncated`
-  gaps.
-- `npm run smoke:live` boots the real OpenCode CLI against this checkout as a
-  `file://` plugin. It needs an authenticated CLI (the workflow supplies the
-  `DEEPSEEK_API_KEY` secret); rc=2 means the binary was not found and the smoke
-  was skipped, not passed. `--keep` keeps the temp project.
-- `npm run smoke:team`, `smoke:team:peer`, `smoke:team:full`,
-  `smoke:team:lease` and `smoke:team:interrupt` exercise the Team core live:
-  the first drives the shared
-  task board on a small file task and checks the durable ledger in the OpenCode
-  database; the second runs a real subagent teammate that claims the task,
-  writes the file and messages the lead (`send_message` + `wait_agent`); the
-  third checks the `"full"` profile (evidence gate refusal then completion with
-  `report:empiric/v1`, path-root write guard refusal on a link out of the
-  artifact root); the fourth runs two real CLI processes on one session and
-  checks writer takeover (epoch 2) and the stale-lease reclaim
-  (`staleLeaseReclaims = 1`); the fifth boots `opencode serve`, creates a busy
-  child session through the HTTP API and checks that the lead's
-  `interrupt_agent` stops it (`outcome=interrupted` before its long command
-  ends). Same binary, auth and rc=2-skip rules as
-  `smoke:live`. `npm run eval:team` is the live two-person team eval cell with
-  all five team metrics and its baseline
-  (`eval/baselines/team-csv-split-line-2026-12-21.json`).
-- `npm run smoke:mode` boots `opencode serve` with the plugin in `"light"` and
-  verifies runtime mode switching without restart: `/uni` is listed, `light`
-  already exposes the nine kit agents (orchestrator included), `/uni team` and
-  RPC `setMode full` switch the live mode while keeping them, and `resetMode`
-  returns to `light` with the orchestrator still registered.
-- `npm run eval -- --gate --baseline <path>` fails with rc=1 on a regression
-  against the baseline (thresholds in
-  [`eval/README.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/eval/README.md)).
-  A gate run must cover exactly the baseline's cells: `head-2026-12-09.json`
-  holds the 3 historical cases (`--cases csv-split-line,parse-duration,normalize-tags`);
-  the authored 4th case `merge-intervals` has its own baselines
-  (`merge-flash-2026-12-10.json`, `merge-v4pro-2026-12-10.json`), so gate it
-  separately with `--cases merge-intervals` and the matching `--model`.
-  A prompt edit invalidates an old baseline by `promptHashes` (fail-closed by
-  default): recapture the baseline before using it as a regression gate, or
-  pass `--allow-stale-provenance` deliberately. The three historical gate
-  baselines (`head-2026-12-09.json`, `merge-flash-2026-12-10.json`,
-  `merge-v4pro-2026-12-10.json`) were captured before the B5/B11 prompt edits,
-  so their `promptHashes` are stale against the current `agents/*`. With the
-  flag a stale `locale`/`promptHashes` is printed as `provenance warning: ...`
-  and the gate still checks every metric and completeness rule
-  (`gate: PASS (provenance warning: ...)`); without the flag the same mismatch
-  fails with rc=1. A baseline captured from the current prompts needs no flag;
-  a baseline with no `provenance` block fails even with the flag.
-  Each eval sandbox gets an `opencode.json` pointing at this checkout
-  (`--plugin` / `EVAL_PLUGIN_PATH` override the source), so the global config
-  cannot substitute the published package.
-
-CI runs on Ubuntu, Windows and macOS; the macOS job (`macos-latest`) runs
-typecheck, tests and lint plus `bun tools/kit-verify.ts` on a full-history
-checkout (tags are needed for `git describe`) and `bun tools/pack-smoke.ts`;
-release and commitlint stay in their own workflows.
-
-The live-smoke workflow is manual-first. A `workflow_dispatch` run needs no
-variable and never starts on its own; only the nightly schedule is gated, by the
-repository variable `OPENCODE_LIVE_SMOKE=true`. The default is therefore no
-scheduled spend. Set the repository secret `DEEPSEEK_API_KEY`; any run with an
-empty key fails at the preflight step instead of skipping. Optional repository
-variables:
-
-- `OPENCODE_SMOKE_MODEL` — model for both smoke scripts (default
-  `deepseek/deepseek-flash`);
-- `LIVE_SMOKE_RUNNER` — runner label, for a self-hosted runner with a prepared
-  and authenticated CLI (default `ubuntu-latest`);
-- `LIVE_SMOKE_SKIP_INSTALL=true` — keep that CLI instead of installing
-  `@opencode/cli@2.5.1`.
-
-**Hard spend cap.** DeepSeek does not provide a per-key spend limit; every key
-draws on the account balance. For a hard cap, use a dedicated DeepSeek account
-with a small prepaid balance, or a gateway that enforces a per-key budget, and
-put that key in `DEEPSEEK_API_KEY`.
-
-The smoke prompts are minimal: a run costs well under $0.01–0.02. A daily
-nightly run is roughly $0.1–0.6/month if enabled. Either script's rc=2 means the
-CLI was not found and the smoke was skipped, not passed. macOS gets the CI
-checks, not a support guarantee.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Security Model
-
-The kit is a protocol for agent work, not a security boundary. It reduces
-accidental writes and self-grading; it does not contain hostile code.
-
-### Write Guard
-
-- The orchestrator has `edit` denied on `*`; a permission hook decides by
-  artifact root. Writable audit paths are `reports/`, `docs/planning/**/*.md`,
-  `audit-*` locations, and the root artifact files (`case-*`, `risks-*`,
-  `handoff-*`, `decisions-*`, `state.md`).
-- Source roots (`src`, `lib`, `test`, `tests`, `agents`, `tools`, `schemas`,
-  `eval`, `.github`) are denied even under an artifact-looking prefix. A path
-  outside the session directory is denied.
-- For an allow, realpath containment resolves the location root, the artifact
-  root, and the target. A junction or symlink that really leaves the artifact
-  root (including a `reports → src` root) is denied. An existing artifact
-  target that is a hardlink (`nlink > 1`, e.g. to a source file) is denied too;
-  regular files, directories and new files are unaffected. A realpath failure
-  denies with a one-time warning; a missing session location keeps the lexical
-  answer.
-- On Windows, trailing dots and spaces are folded before comparison; `.. `-like
-  segments that Windows may resolve as a parent are denied. TOCTOU between
-  realpath and the actual write remains an accepted risk. The 250 ms realpath
-  timeout denies the write but does not cancel an already-pending filesystem
-  request on a dead filesystem (`needs_decision`; fail-closed stays).
-- The guard fails open by design in some host-error paths: a broken guard does
-  not break the session. Those paths are recorded as accepted risks.
-
-### Auditors And Read-Only
-
-Auditors are read-only at the tool level for `edit`/`write`/`patch`; the prompt
-forbids all other writes. `shell` stays allowed for verification, so a shell
-write (redirect, `sed -i`, `tee`) is possible — this is the documented bypass
-and an accepted risk (I-M15). `meta` and `redteam` gate report quality and
-acceptance; they are still LLM agents, not a formal verifier.
-
-### What The Guard Does Not Do
-
-- It does not provide OS, container, process, network, or filesystem isolation.
-- It does not stop shell writes; it guards `edit` writes and path-bearing tools.
-- It does not protect against a malicious process, a same-user attacker, or
-  code that runs outside the plugin hooks.
-- It does not enforce a hard USD budget; `hardStopMode: "block"` is a prompt
-  budget policy, not a security control.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Limitations And Accepted Risks
-
-- **The eval is a smoke/regression stand, not proof of quality.** It covers 4
-  cases (3 historical + 1 authored external oracle) × 2 roles. The historical
-  `parse-duration` S5 is still uncovered (recall 0.83); the authored
-  `merge-intervals` oracle (2 roles × 2 repeats × 2 models) scored recall/MAJOR
-  1.00 in all 8 runs: $0.1045 (flash) and $0.2542 (v4-pro), gate PASS at $0.1038.
-  The key is maintainer-written from the spec, not an independent third party;
-  one case and two repeats are not proof on real tasks.
-- **Results depend on the model and host.** Prompts, model variants, host
-  versions, and event shapes change behaviour; the kit records provenance for
-  eval runs but cannot make an LLM deterministic.
-- **No independent or third-party benchmark.** W9b is an internal baseline
-  A/B on 16 authored tasks with one model (flash), not a comparison against
-  `oh-my-opencode` or another tool. pr-world (2026-12-15,
-  [report](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md))
-  is an internal real-world benchmark on 15 valid real fix-commit tasks: a
-  standalone `build` agent passed 13/15, while the kit (with the orchestrator
-  audit-slice trigger fix shipped in 0.15.0) passed 12/15 after core-defect
-  adjudication (11/15 strict) at about 9.7× total / 13.6× median cost and 6.1×
-  median wall time. The kit's audit loop works on real code (15/15 runs wrote
-  reports), but it is not shown to fix more real bugs on this set.
-- **Live CI needs auth and has no per-key cap.** The live-smoke workflow is
-  manual-first: `workflow_dispatch` runs without a variable, the nightly
-  schedule only with `OPENCODE_LIVE_SMOKE=true` (default: no scheduled spend),
-  and the preflight fails when the `DEEPSEEK_API_KEY` secret is empty. DeepSeek
-  has no per-key spend limit; a hard cap needs a dedicated prepaid account or a
-  budgeted gateway. Without a reachable CLI either smoke script exits rc=2
-  (skip), which is not a pass.
-- **The historical `v0.10.0` tag tree is stale.** The tag (and the npm tarball
-  built from it) carries `package.json` 0.1.0 and a README that still names
-  0.5.1; the working tree at HEAD is the corrected 0.10.0 tree. History is not
-  rewritten. `bun tools/release-truth.ts --release` reads the tag tree and
-  reports the mismatch; the default HEAD check verifies the working tree, and
-  every later release is checked against its own tag.
-- **Prompt budget is a tested contract, not a runtime cap.** The test suite
-  enforces orchestrator ≤ 2350 estimated tokens, call-mechanics ≤ 3350,
-  process-ready-loop ≤ 1000, root-runbook ≤ 3200, instruction-other-session
-  ≤ 2250, every role prompt (factcheck, empiric, invariant, arbiter, meta,
-  redteam, fix-runner, context-lint) within its own ceiling, and the mandatory
-  process docs (orchestrator + call-mechanics + process-ready-loop) ≤ 6670
-  combined; on-demand docs have separate ceilings.
-- **Platforms:** CI runs checks on Windows, Linux and macOS. macOS is tested
-  but not a support guarantee.
-- **Single maintainer:** reviews and fixes may take time; there is no support
-  contract.
-- **Real-audit cost and duration are not measured.** Only the eval stand and the
-  live smoke have recorded numbers.
-
-### Accepted Risks
-
-The historical registers
-[`risks-p0-cost.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/risks-p0-cost.md)
-and
-[`risks-p1-cost.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/risks-p1-cost.md)
-record accepted risks at the revisions stated in each register
-(pre-0.10.0). They cover, among others, the shell-write bypass, TOCTOU,
-fail-open host-error paths, event-shape assumptions, and `not_verified` live-host
-items. The live-HEAD end-to-end smoke was outstanding in those registers;
-`bun tools/live-smoke.ts` now exists as a runnable check, but this README does
-not claim a stored pass on every host. The registers are historical and are not
-rewritten.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## When Not To Use
-
-- **When you need a security boundary.** If the task requires sandboxing
-  untrusted code, process isolation, or a guarantee that an agent cannot write
-  outside a directory, use a real sandbox. This kit is not one.
-- **When you need strict reproducibility or audit compliance.** LLM reports vary
-  with the model and host; the eval stand is small. The kit is not a certified
-  or deterministic compliance tool.
-- **In CI without an authenticated OpenCode CLI** if you expect live smoke to
-  run: it will skip with rc=2, and a skip is not a pass.
-- **For routine code or cost-sensitive work.** W9b measured about 6.4× cost
-  for +10.3 pp recall; if a plain baseline already finds the defects or token
-  spend is the constraint, the loop is not worth it. For PR/range audits, use
-  diff-scope instead of a whole-case audit.
-- **For small one-shot edits.** The loop adds agents, artifacts, and prompt
-  overhead; a single edit is cheaper with a normal coding session.
-- **If you need a platform support guarantee (including macOS) or an external
-  benchmark result.** CI checks macOS, but no platform is a support contract,
-  and no external benchmark is claimed.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Cost
-
-The table is a regression baseline, not a price list. Its historical part comes
-from `eval/baselines/head-2026-12-09.json`: 3 historical cases × 2 roles, model
-`deepseek/deepseek-flash`, run on the 0.10.0 tree (commit `0eb6a59`),
-2026-12-09. The stand now covers 4 cases (3 historical + 1 authored external
-oracle).
-
-| Case             | Role      | Recall | Recall MAJOR | Cost (USD) |
-| ---------------- | --------- | ------ | ------------ | ---------- |
-| `csv-split-line` | `empiric` | 1.00   | 1.00         | 0.0257     |
-| `csv-split-line` | `invariant` | 1.00   | 1.00         | 0.0221     |
-| `normalize-tags` | `empiric` | 1.00   | 1.00         | 0.0135     |
-| `normalize-tags` | `invariant` | 1.00   | 1.00         | 0.0160     |
-| `parse-duration` | `empiric` | 0.83   | 1.00         | 0.0279     |
-| `parse-duration` | `invariant` | 0.83   | 1.00         | 0.0211     |
-
-Totals: 6/6 valid reports, MAJOR recall 1.00, $0.1264 spent against a $0.50
-stop limit. The `parse-duration` cells miss S5 in both roles; MAJOR recall is
-1.00 because S5 is not MAJOR in the key. A prompt-diet rerun on the current HEAD
-(`eval/results/20261209-221914`) kept 6/6 valid and cost $0.1161; the same gate
-rules pass against this baseline.
-
-The `merge-intervals` oracle matrix (2 roles × 2 repeats, 2026-12-10) scored
-recall/recall MAJOR 1.00 in all 8 runs for $0.1045 on `deepseek/deepseek-flash`
-(`merge-flash-2026-12-10.json`) and $0.2542 on `deepseek/deepseek-v4-pro`
-(`merge-v4pro-2026-12-10.json`); a gate repeat against the flash baseline passed
-at $0.1038. One authored case with a maintainer-written key — evidence for the
-stand, not a quality benchmark on real tasks.
-
-**W9b (0.14.0, 16 authored tasks, flash).** An A/B against the same baseline
-agent gave Δ recall **+10.3 pp** (95% CI 2.1–20.5), recall 1.00 on every defect
-case, clean-case false positives 0, and H1/H2/H3 pass. Cost was **6.40×** the
-baseline, versus **6.11×** on 0.13.0 — no cost improvement. W1a prompt diet was
-safe but did not reduce full-set cost (the −6.1% seen on a 4-task A/B did not
-reproduce); W1b (compact output) and W3 (router) were rejected. W2a diff-scope
-is a separate win for PR/range audits: −32% (defect) / −50% (clean) cost on
-the diff fixture, and it does not apply to the whole-case W9b run. 0.14.1 was
-packaging-only and 0.14.2 closed small residuals; prompts/agents are unchanged,
-so these results carry over. Details:
-[benchmark](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md),
-[analysis](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-analysis.md),
-[handoff](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/handoff-2026-12-14.md).
-
-The live smoke is one short prompt (roughly $0.002 on the smoke model), not a
-stored measurement. A real audit on a real project — many files, several
-rounds, fixes — is **not measured**; cost grows with prompt size, model, and
-round count.
-
-The plugin does not enforce a hard USD cap: `costGuard` is telemetry,
-`sessionGuard` bounds prompt tokens, and `--limit-usd` applies to `eval`. The
-user sets the limits — start with a small slice, a pinned model, and explicit
-`--limit-usd` / session budgets. Prices and model behaviour can change without
-notice; the numbers above are not a guarantee.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Comparison
-
-There is **no independent or third-party benchmark** yet against
-`oh-my-opencode` or another tool. W9b is an internal A/B against a standalone
-baseline agent on authored tasks; it supports a recall advantage there, not a
-general claim of better code or lower cost. pr-world, an internal real-world
-fix-task benchmark (2026-12-15,
-[report](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md)),
-was run and did not show a fix-task advantage (standalone baseline 13/15 vs
-kit 12/15 adjudicated).
-
-Conceptually, the kit differs in three ways:
-
-- **Separation:** the writer does not grade its own work; read-only auditors and
-  a separate writer close findings.
-- **Evidence:** findings are SGR reports with reproductions and evidence, and a
-  deterministic validator checks their shape; the loop runs until all findings
-  are processed.
-- **Process:** slice budgets, handoff artifacts, and accepted-risk registers are
-  part of the kit, not an afterthought.
-
-The trade-off is overhead: more roles and more tokens than a single-agent
-session. W9b measured it at about 6.4× cost for +10.3 pp recall on authored
-tasks; that is a conditional win on high-stakes audits, not a general cost
-saving. A broader product claim remains unsupported: pr-world did not show a
-fix-task advantage on its 15 valid real fix-commit tasks.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Roadmap
-
-Planned work and known issues live in the [issue tracker][issues-url]. The
-working plan is
-[`docs/planning/plan-improvements-2026-12-09.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/plan-improvements-2026-12-09.md);
-slice handoffs are written to `docs/planning/handoff-<YYYY-MM-DD>.md`.
-
-- **W8 — decomposition (done):** `session-budget` is split into modules under
-  1.5k lines (W8b/W8c), `protocol-guard` into
-  `lib/protocol-guard/{options,state,artifacts,persist,writes,runtime}.ts`,
-  `context-lint` into `lib/context-lint/*` and `tools` into `lib/tools/*`,
-  each behind an unchanged barrel and every module under 700 lines; the lib
-  import graph is acyclic, guarded by `test/import-graph.test.ts`.
-- **Runtime mode switch + Desktop UI (done):** `/uni`, the `orchestrator.uni`
-  mode RPC and the Desktop composer pill/Settings row switch
-  `light`/`team`/`full` without reinstalling or restarting; the choice persists
-  per workspace directory. Verified by unit/integration tests and
-  `tools/live-mode-smoke.ts` on a real OpenCode server
-  (`light → team → full → light`).
-- **W6b — external oracle and multi-model eval:** an independent key, 5–10 real
-  tasks, 2–3 models, repeated runs, and provenance.
-- **W9 — benchmark and docs:** W9b is done (16 authored tasks, flash: +10.3 pp
-  recall at 6.40× cost); D1 fixed the positioning as a personal/niche kit. The
-  token plan is closed (W1b/W3 rejected; W2a diff-scope ships for PR/range).
-  pr-world is done (15 valid real fix-commit cases; baseline 13/15 vs kit
-  12/15 adjudicated; the orchestrator audit-slice trigger fix shipped in 0.15.0;
-  [report](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md)).
-  Remaining optional: an independent/third-party benchmark and multi-model
-  repeats, only if pursuing a broader product claim.
-
-Published versions and release notes are on [npm][npm-url] and
-[GitHub Releases][releases-url]; pin the exact version you tested. Pre-1.0, a
-breaking change bumps the minor version.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
-
-## Contributing, Contact, License
-
-### Contributing
-
-See
-[`CONTRIBUTING.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md).
-Fork, create a branch, commit with
-[Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`,
-`docs:`; `commitlint` enforces the format), push, and open a pull request. `ru`
-is the reference locale; `en` must mirror it. After editing agents or docs, run
-`npm run check:locales`; after README edits, run `npm test` (heading and fence
-parity). The project has one maintainer: contributions are welcome, but review
-time is not guaranteed.
-
-### Contact
-
-Questions, bugs and feature requests: [GitHub Issues][issues-url].
-
-Project Link: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]
-
-### License
-
-Distributed under the MIT License. See
-[`LICENSE`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).
-
-### Acknowledgments
-
-- [Best-README-Template](https://github.com/othneildrew/Best-README-Template) — the README structure.
-- [OpenCode V2 plugin documentation](https://opencode.ai/v2/docs/build/plugins) — the plugin API.
-- [shields.io](https://shields.io) — the badges.
-- [Bun](https://bun.sh), [Biome](https://biomejs.org) and
-  [semantic-release](https://semantic-release.gitbook.io/) — the toolchain.
-
-<p align="right">(<a href="#readme-top">back to top</a>)</p>
+`npm test` runs **1221 tests in 40 files**. `npm run verify:kit` runs locale parity, release truth, tests, the test-count guard, Biome and TypeScript (6/6). `npm run check:locales` checks that RU/EN agents and docs mirror each other. Optional live smokes (`npm run smoke:live`, `smoke:team`, `smoke:mode`, and other scripts in `package.json`) need an authenticated OpenCode CLI; exit code 2 means skipped, not passed.
+
+Contributions are welcome: read [CONTRIBUTING.md](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md), fork, branch, use [Conventional Commits](https://www.conventionalcommits.org/) and open a PR. `ru` is the reference locale and `en` must mirror it: run `npm run check:locales` after agent/docs edits and `npm test` after README edits (heading and fence parity are checked). The project has one maintainer; review time is not guaranteed.
+
+Questions, bugs and feature requests: [GitHub Issues][issues-url]. Changelog: [`CHANGELOG.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CHANGELOG.md). Project: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]. License: [MIT](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).
 
 [npm-shield]: https://img.shields.io/npm/v/opencode-orchestrator-uni?style=for-the-badge
 [npm-url]: https://www.npmjs.com/package/opencode-orchestrator-uni
````

### `README.ru.md` (M, +130/-786)

````diff
@@ -1,823 +1,167 @@
 <a id="readme-top"></a>
 
+# opencode-orchestrator-uni
+
 [![npm version][npm-shield]][npm-url]
 [![CI][ci-shield]][ci-url]
 [![License][license-shield]][license-url]
 [![OpenCode V2][opencode-shield]][opencode-url]
 
-<br />
-
-<div align="center">
-  <h3 align="center">opencode-orchestrator-uni</h3>
-
-  <p align="center">
-    Плагин OpenCode V2, который ведёт работу как аудиторский цикл, опирающийся на доказательства.
-    <br />
-    <a href="https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/ru"><strong>Документация »</strong></a>
-    <br />
-    <br />
-    <a href="https://github.com/OniVe/opencode-orchestrator-uni/issues/new">Сообщить об ошибке</a>
-    &middot;
-    <a href="https://github.com/OniVe/opencode-orchestrator-uni/issues/new">Предложить улучшение</a>
-  </p>
-
-  <p align="center">
-    <a href="https://github.com/OniVe/opencode-orchestrator-uni/blob/main/README.md">English</a> &middot; <strong>Русский</strong>
-  </p>
-</div>
-
-<details>
-  <summary>Содержание</summary>
-  <ol>
-    <li><a href="#о-проекте">О проекте</a></li>
-    <li><a href="#статус-и-зрелость">Статус и зрелость</a></li>
-    <li><a href="#что-входит">Что входит</a>
-      <ul>
-        <li><a href="#агенты">Агенты</a></li>
-        <li><a href="#инструменты">Инструменты</a></li>
-        <li><a href="#команды">Команды</a></li>
-        <li><a href="#справочник">Справочник</a></li>
-      </ul>
-    </li>
-    <li><a href="#требования">Требования</a></li>
-    <li><a href="#установка-и-настройка">Установка и настройка</a>
-      <ul>
-        <li><a href="#установка">Установка</a></li>
-        <li><a href="#настройка">Настройка</a></li>
-      </ul>
-    </li>
-    <li><a href="#быстрый-старт">Быстрый старт</a></li>
-    <li><a href="#проверки">Проверки</a></li>
-    <li><a href="#модель-безопасности">Модель безопасности</a>
-      <ul>
-        <li><a href="#защита-записи">Защита записи</a></li>
-        <li><a href="#аудиторы-и-read-only">Аудиторы и read-only</a></li>
-        <li><a href="#чего-guard-не-делает">Чего guard не делает</a></li>
-      </ul>
-    </li>
-    <li><a href="#ограничения-и-принятые-риски">Ограничения и принятые риски</a></li>
-    <li><a href="#когда-не-использовать">Когда не использовать</a></li>
-    <li><a href="#стоимость">Стоимость</a></li>
-    <li><a href="#сравнение">Сравнение</a></li>
-    <li><a href="#дорожная-карта">Дорожная карта</a></li>
-    <li><a href="#участие-контакты-лицензия">Участие, контакты, лицензия</a></li>
-  </ol>
-</details>
-
-## О проекте
-
-Сессии агентов дрейфуют: один и тот же агент пишет код, сам оценивает результат
-и сам подводит итог. Этот плагин делает такое разделение явным для
-[OpenCode V2](https://opencode.ai/v2/docs/build/plugins). Он поставляет
-**комплект агентов-оркестраторов** (id плагина `orchestrator.uni`):
-root-оркестратор с аудиторским циклом, read-only субагенты аудита, один
-пишущий субагент, детерминированные инструменты проверки и процессные
-документы, которые не дают циклу превратиться в самоотчёт.
-
-Комплект — это **протокол, а не песочница**. Он определяет, кто и куда может
-писать и какое доказательство закрывает находку; он не изолирует процесс, сеть
-или shell. Оркестратор делегирует любую правку кода/документации/тестов;
-артефакты аудита остаются в доступных для записи путях; аудиторы read-only на
-уровне разрешений инструментов и промпта. Guard удерживает `edit`-записи в
-артефактных путях, а запись через shell — документированный обход — см.
-[Модель безопасности](#модель-безопасности).
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Статус и зрелость
-
-- **До 1.0, экспериментальный статус.** Пока версия ниже 1.0, ломающее
-  изменение повышает минорную версию. Фиксируйте протестированную версию;
-  опубликованные версии и заметки о релизах — в [npm][npm-url] и
-  [GitHub Releases][releases-url]. CI идёт на Ubuntu, Windows и macOS;
-  live smoke — manual-first.
-- **Один maintainer.** Bus factor — 1; SLA и гарантированного времени ответа
-  нет.
-- **«Ready» — это вердикт процесса, а не гарантия продукта.** В комплекте ready
-  означает, что все находки обработаны — закрыты или осознанно приняты — с
-  доказательствами и ревизией состояния; это не означает, что в поставленном
-  коде нет дефектов. Полный критерий — в
-  [`docs/ru/process-ready-loop.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/process-ready-loop.md).
-- **Security-сертификация не заявлена.** Комплект не позиционируется как
-  защищённый или сертифицированный security-продукт.
-- **Личный/нишевый audit kit, а не общий продукт (D1).** Для high-stakes
-  аудита, где цена пропущенного дефекта намного выше стоимости токенов, и для
-  PR/range-аудитов через diff-scope. W9b измерил Δ recall +10.3 п.п. (95% CI
-  2.1–20.5), FP clean 0 и H1/H2/H3 pass при **6.40×** cost на 16 authored-задачах;
-  у 0.13.0 было 6.11× — стоимость не улучшилась. Общего снижения стоимости не
-  обещаем. См.
-  [бенчмарк](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md)
-  и [handoff](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/handoff-2026-12-14.md).
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
+[English](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/README.md) · **Русский**
 
-## Что входит
+Плагин [OpenCode V2](https://opencode.ai/v2/docs/build/plugins), который превращает работу над кодом в аудиторский цикл, опирающийся на доказательства. Сессии агентов дрейфуют: одна и та же модель пишет код, сама оценивает результат и сама отчитывается об успехе. Этот плагин разделяет эти роли. Корневой оркестратор планирует и делегирует; read-only аудиторы воспроизводят дефекты и проверяют инварианты; единственный `fix-runner` применяет только подтверждённые исправления; детерминированные инструменты валидируют отчёты и снимки.
+
+Пакет `opencode-orchestrator-uni`, id плагина `orchestrator.uni`. Для аудитов, где пропущенный дефект дороже лишних токенов, а не для рутинных одноразовых правок. Работает в OpenCode CLI и Desktop; шага сборки нет (`index.ts` — поставляемая точка входа).
+
+## Как это работает
 
-Комплект устанавливается как плагин OpenCode. Шага сборки нет: `index.ts` —
-поставляемая точка входа.
-
-### Агенты
-
-| Агент          | Режим      | Роль                                                            |
-| -------------- | ---------- | --------------------------------------------------------------- |
-| `orchestrator` | `primary`  | Root-оркестратор; делегирует правки; пишет артефакты аудита/состояния |
-| `factcheck`    | `subagent` | Read-only: пред-проход на устаревание («уже сделано» / устарело) |
-| `empiric`      | `subagent` | Read-only: воспроизведения, замеры, первоисточники               |
-| `invariant`    | `subagent` | Read-only: состояния, отмены, гонки, враждебный ввод             |
-| `arbiter`      | `subagent` | Read-only: разбирает только спорные находки                      |
-| `meta`         | `subagent` | Read-only: мета-аудит отчётов (гейт pass/fail)                   |
-| `redteam`      | `subagent` | Read-only: приёмочный ред-тим (релизные ворота)                  |
-| `context-lint` | `subagent` | Read-only: аудит AGENTS.md/SPEC.md на token-эффективность         |
-| `fix-runner`   | `subagent` | Пишущий: применяет список правок и доказывает закрытие           |
-
-Все агенты поставляются без модели; определения лежат в
-[`agents/`](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/agents)
-и парсятся при setup в каждом режиме (`"light"` уже регистрирует оркестратор
-и аудиторских субагентов; `"team"` и `"full"` добавляют командное ядро и
-guard'ы). «Read-only» означает: `edit` запрещён и промпт запрещает запись;
-`shell` остаётся для проверок (принятый риск I-M15).
-
-### Инструменты
-
-Пять основных read-only инструментов в пространстве имён `orch_uni`
-(`tools.orch_uni.validate_report`, `context_lint`, `snapshot`, `sessions`,
-`session_stats`), discovery-инструмент `tools.orch_uni.list_tools` и один
-плоский compatibility-алиас `orch_uni_validate_report` для старых промптов.
-Схемы и лимиты — в [Справочнике](#справочник).
-
-В режимах `team` и `full` то же пространство имён несёт десять командных
-инструментов: `tools.orch_uni.team_mode`, `team_task_create`, `team_task_list`,
-`team_task_get`, `team_task_update`, `send_message`, `list_agents`,
-`wait_agent`, `interrupt_agent`, `team_stats`. Командный режим включается отдельно на
-корневой сессии (`team_mode({ enabled: true })`); состояние — append-only
-журнал на корень в хранилище плагина, задачи — целые ревизии с compare-and-set,
-DAG зависимостей, арендами и гейтом доказательств (`snapshot:<sha256>`,
-`report:<schema>/v1`, `test:<name>`, `diff:<ref>`; в `full` включён по
-умолчанию), а личные сообщения идемпотентны по `request_id`. Ядро ведёт
-долговечные счётчики координации в журнале (коллизии claim, перехваты
-просроченной аренды, пробуждения и их дубли), зеркалит их в metadata корневой
-сессии (`orchestrator.uni.team`) и отдаёт через `tools.orch_uni.team_stats`.
-Командные инструменты не добавляют текста в системный промпт.
-
-### Команды
-
-| Команда     | Что делает                                                                                                                                                                       |
-| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
-| `/agents-md` | Вставляет workflow аудита/черновика AGENTS.md: шаблон `context-efficiency.md`, `tools.orch_uni.context_lint`, `context-lint`, подтверждение перед записью.                              |
-| `/spec`      | Вставляет workflow SPEC.md: бриф, уточняющие вопросы, EARS/AC/трассировка, `tools.orch_uni.context_lint`, `context-lint`, подтверждение перед записью.                                 |
-| `/handoff`   | Вставляет workflow закрытия среза: факты сессии и рабочего дерева, шаблон handoff из `session-discipline.md`, запись `docs/planning/handoff-<YYYY-MM-DD>.md`.                    |
-| `/uni`       | Показывает или переключает режим плагина на лету: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset`. Сохраняет выбор для каталога рабочей области и применяет новый слой инструментов/агентов со следующего запроса; уведомление синтетическое и не будит модель. |
-
-Команда — это промпт, а не писатель: она вставляет workflow в текущую сессию, а
-оркестратор дальше работает по обычным правилам evidence и подтверждения.
-Исключение — `/uni`: она переключает режим серверного плагина и общая с
-Desktop UI и RPC `orchestrator.uni` (`getMode`, `setMode`, `resetMode`,
-`getTeam`, события `rpc.orchestrator.uni.changed` и
-`rpc.orchestrator.uni.teamChanged`).
-
-### Desktop UI
-
-Тот же npm-пакет поставляет GUI-часть для Desktop (`./gui-experimental` →
-`gui/plugin.toml`), поэтому одна запись в `opencode.json` устанавливает обе
-части. После включения плагина Desktop показывает:
-
-- пилюлю `Uni · <mode>` над полем ввода; её поповер переключает
-  `light` / `team` / `full`, отмечает текущий режим и предлагает
-  `Сбросить к options.mode` после явного выбора;
-- строку **Режим плагина** в Settings › Plugins с сегментированным контролом
-  `light | team | full`, кнопкой сброса и источником режима
-  (`options.mode` или явный выбор `/uni`).
-- панель **«Задачи команды»** для текущей сессии: read-only доска Team корня
-  (задачи со статусом, владельцем, блокерами, готовностью, арендой и
-  доказательствами; участники; счётчики; телеметрия координации; первые 100
-  задач плюс общее количество). Обновляется вживую через RPC `getTeam` после
-  успешных мутирующих вызовов командных инструментов и смены режима; в `light`
-  (`available: false`) показывает подсказку, что Team не активен, а при
-  выключенном на корне командном режиме объясняет, как его включить
-  (`team_mode({ enabled: true })`); активный слой Team без хранилища плагина
-  отвечает `team_error`, и панель показывает эту ошибку.
-
-GUI-часть запрашивает только capability `server-rpc` и вызывает RPC
-серверного плагина для каталога рабочей области сессии; сам режим хранится в
-хранилище серверного плагина для локации, поэтому пилюля Desktop, Settings,
-`/uni` в CLI и несколько окон остаются синхронизированы. Переключение режима
-не перезапускает сервер и не переустанавливает плагин (зависший mode/Team RPC
-завершается по таймауту 10 с и показывает ошибку, не оставляя контролы в
-загрузке) — следующий запрос
-подхватывает новый слой режима, а текущий ход доигрывает со
-старым. GUI-плагины Desktop экспериментальные (контракт `1.22` в OpenCode
-Desktop 2.6.6), и Desktop один раз спрашивает подтверждение включения плагина
-и его capability.
-
-### Справочник
-
-Процессные документы поставляются как reference `audit-kit`. Глубокий
-справочник — в
-[`docs/ru/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md):
-защита записи, инструменты и схемы, гигиена сессии, модели, локаль, приоритет
-и заметки. Он загружается по требованию, а не на каждый запрос.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Требования
-
-- **OpenCode 2.x** с V2 plugin API (поле `plugins`). Загрузчик V1 ожидает
-  legacy-экспорт `server()` и этот плагин не загрузит.
-- **Bun** — для тестов и скриптов проверки.
-- **Node.js 22.14+ и npm 11.5.1+** — только для релизного инструментария (CI
-  использует Node 24). У плагина нет шага сборки и каталога `dist/`, а
-  пользователям Node не нужен.
-- **Git-чекаут** для `npm run check:locales` и `npm run verify:kit`; в
-  npm-пакете каталог `tools/` не поставляется.
-- **Авторизованный OpenCode CLI** для live smoke; без него смоук завершается
-  с rc=2 (skip), а не pass. Live-smoke workflow авторизуется через секрет
-  `DEEPSEEK_API_KEY` (см. [Проверки](#проверки)).
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Установка и настройка
-
-### Установка
+1. Вы даёте оркестратору **ограниченный срез**: файл, диапазон диффа или небольшую фичу с критериями приёмки.
+2. `factcheck` быстро проверяет актуальность (уже сделано / устарело). `empiric` и `invariant` параллельно проводят read-only аудит: воспроизведения, замеры и первоисточники против состояний, отмен, гонок и враждебного ввода. Каждый возвращает структурированный SGR-отчёт; `tools.orch_uni.validate_report` проверяет его форму по поставляемой схеме.
+3. Спорные находки уходят в `arbiter`.
+4. `fix-runner` — единственный, кто правит исходники. Он применяет список исправлений по подтверждённым находкам и доказывает закрытие проверками и доказательствами.
+5. Срез переаудируется, пока каждая находка не закрыта или осознанно принята с доказательствами. Для релизных кандидатов дополнительно проходят `meta` (гейт качества отчётов) и `redteam` (приёмочный ред-тим, который пытается опровергнуть заявления).
+
+**Это протокол, а не песочница.** Он определяет, кто и куда может писать и какое доказательство закрывает находку; он не изолирует процесс, сеть или shell. Аудиторы read-only на уровне разрешений инструментов и промпта, но `shell` остаётся для проверок, поэтому запись через shell — документированный обход.
+
+## Быстрый старт
+
+Установите плагин из npm и перезапустите OpenCode:
 
 ```sh
 opencode plugin add opencode-orchestrator-uni
 opencode service restart
 ```
 
-Или добавьте пакет в массив `plugins` в `~/.config/opencode/opencode.json(c)`:
+Или добавьте запись сами в `~/.config/opencode/opencode.json(c)`. Пример ниже включает `full`; замените `mode` на `"light"` (по умолчанию) или `"team"`:
 
 ```jsonc
 {
   "$schema": "https://opencode.ai/config.json",
-  "plugins": ["opencode-orchestrator-uni"]
-}
-```
-
-Обычная установка работает в режиме по умолчанию `"light"` с `orchestrator`
-и аудиторскими субагентами; задайте `"mode": "team"`, чтобы добавить
-командное ядро, или `"mode": "full"`, чтобы добавить write/protocol guard'ы и
-гейт доказательств (см. [Настройку](#настройка)). Зафиксируйте протестированную
-версию: `opencode-orchestrator-uni@<версия>`;
-опубликованные версии — в [npm][npm-url] и
-[GitHub Releases][releases-url]. Для настройки моделей используйте объектную
-форму — см. [Настройку](#настройка) и
-[Модели](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#модели).
-Пакет отдаёт обе точки входа (`.` и `./server`) из `index.ts`; setup —
-singleton на каталог локации, поэтому хост, разрешивший обе, регистрирует
-hooks, tools и подписки один раз.
-
-### Настройка
-
-Все опции необязательны и живут в записи плагина. Режим по умолчанию
-`"light"` регистрирует комплект `orchestrator` и слой гигиены; `"team"`
-добавляет командное ядро, а `"full"` — write/protocol guard'ы и гейт
-доказательств:
-
-```jsonc
-{
   "plugins": [
-    { "package": "opencode-orchestrator-uni", "options": { "mode": "full" } }
+    {
+      "package": "opencode-orchestrator-uni",
+      "options": { "mode": "full" }
+    }
   ]
 }
 ```
 
-Запись режима по умолчанию (`"light"`) выглядит так:
+Откройте сессию в проекте и дайте небольшой срез, например:
 
-```jsonc
-{
-  "plugins": [
-    { "package": "opencode-orchestrator-uni", "options": { "mode": "light" } }
-  ]
-}
-```
+> `Проверь src/duration.ts: воспроизведи баг parseDuration("1h30m"), исправь и докажи закрытие.`
 
-- `mode` — `"light"` (по умолчанию), `"team"` или `"full"`. Каждый режим
-  регистрирует комплект оркестратора (`orchestrator`, аудиторские субагенты и
-  `fix-runner`), reference `audit-kit`, read-only инструменты `orch_uni`,
-  `/agents-md` `/spec` `/handoff` `/uni`, гигиену сессии
-  (`sessionGuard`/handoff-компакция/`toolOutputGuard`/`costGuard`/
-  `sessionJournal`) и опции `model`/`agents`/`costPolicy`. `"light"` не
-  включает командное ядро, write guard и protocol guard. `"team"` добавляет
-  командное ядро (десять командных инструментов, журнал на корень, подписки
-  аренд и inbox); командный режим на корне по-прежнему включается через
-  `team_mode`. `"full"` добавляет write guard, protocol guard и гейт
-  доказательств при завершении задачи (по умолчанию `true`).
-  Все три режима переключаются на лету через `/uni` или Desktop UI без
-  переустановки плагина: явный выбор хранится для каталога рабочей области и
-  перекрывает `options.mode`, пока не выполнен `/uni reset`.
-- `locale` — `"ru"` или `"en"`; полные теги вроде `"ru-RU"` принимаются.
-- `model` / `agents` — модель по умолчанию и переопределения по агентам в форме
-  `"provider/model[#variant]"` или `{ providerID, model, variant }`.
-- `sessionGuard` — напоминания о бюджете промпта, жёсткий стоп 200k и политика
-  компакций. `compactionTransfer: "handoff" | "native"` (по умолчанию
-  `"handoff"`) записывает свежий handoff/state в summary компакции и продолжает
-  ту же сессию; без свежего checkpoint host-компакция остаётся lossy и
-  действует `maxCompactions`. `hardStopMode: "note" | "block" | "handoff"`
-  (по умолчанию
-  `"note"`) включает отказ дорогим инструментам после стопа; `autoCompact`
-  (по умолчанию `false`) просит у хоста одну компакцию на мягком пороге, если
-  есть `ctx.session.compact`. `scope: "slice" | "session"` (по умолчанию
-  `"slice"`) суммирует жёсткий бюджет промпта по root-сессии и её потомкам из
-  session index (`"session"` возвращает подсчёт по сессии); сессии, созданные
-  до загрузки плагина, в этот индекс не попадают (`not_verified` на живом
-  хосте). Счётчики персистятся на сессию и сливаются при reload.
-- `costPolicy` — warning-only политика вариантов модели: `max` ожидается у
-  `orchestrator`/`arbiter`/`redteam`; механическим агентам — `default`.
-  Предупреждения покрывают kit- и host-агентов (`general`, `explore`) во время
-  запроса; модель не переписывается. По умолчанию:
-  `{ enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] }`.
-- `toolOutputGuard` — урезает большие выводы `shell`/`bash`/`webfetch`/`grep`/
-  `websearch` (точные имена и prefix-шаблоны `browse_*`/`mcp.*` настраиваются),
-  считает каждый завершённый вывод в opt-in бюджете сессии
-  (`maxCharsPerSession`, по умолчанию `0` = выключен; `sessionMode: "note" |
-  "stop"`, по умолчанию `"note"`) и ставит один advisory на protected-вывод
-  `read`/`execute`/`subagent` выше `advisoryChars` (по умолчанию 50000).
-- `auditBudget` — одно мягкое напоминание `empiric`/`invariant` на 150
-  tool-вызовов; инструменты не блокирует. `includeHostAgents: true` (по
-  умолчанию `false`) добавляет `general`/`explore`/`fix-runner`. По умолчанию:
-  `{ enabled: true, softToolCalls: 150, agents: ["empiric", "invariant"], includeHostAgents: false }`.
-- `costGuard` — телеметрия стоимости/кэша из step-событий (V1
-  `message.updated`, V2 `session.step.*`), кумулятивный фолбэк
-  `session.usage.updated` / `session.get` на terminal-событиях и одно
-  напоминание о холодном кэше к следующему контексту. Он сообщает стоимость, но
-  не вводит жёсткий лимит в USD.
-- `sessionJournal` — персист протокольных событий (напоминания, компакции,
-  команды, валидации, loop/artifact-снимки, факты `cost-note` о холодном кэше) в
-  хранилище плагина; включён по умолчанию, последние 200 событий на сессию.
-- `protocolGuard` — метрика цикла по правкам в исходники и артефактный гейт
-  root-сессии: предупреждение на следующем контексте, если правки прошли без
-  полного цикла `empiric`+`invariant` → `fix-runner` или если срез закончился
-  без артефакта handoff/state и без отчёта. После перезагрузки метрика цикла
-  читается обратно из журнала протокола.
-- `team` — настройка командного ядра (режимы team/full): `defaultEnabled` (по
-  умолчанию `false`; командный режим включается на корне через `team_mode`),
-  `maxTasks` (256 неудалённых задач), `leaseMs` (120000; шаговое событие
-  продлевает истекающую аренду, просроченную аренду можно забрать по CAS),
-  `maxMessageBytes` (65536), `maxPendingMessagesPerMember` (64),
-  `maxMessagesKept` (500), `waitDefaultMs` (10000), `waitMaxMs` (60000),
-  `requireEvidence` (по умолчанию `true` в `full`, `false` в `team`),
-  `writerTtlMs` (30000; один живой писатель на корень, второй инстанс получает
-  `TEAM_FENCED`, пока claim свеж) и `maxLogEvents` (2000; выше — журнал
-  сворачивается в checkpoint).
-
-Неверные значения игнорируются с предупреждением `[orchestrator.uni] …`. Полный
-справочник опций:
-[Модели](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#модели),
-[Локаль](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#локаль),
-[Гигиена сессии](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#гигиена-сессии)
-и
-[Цикл и артефакты](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#цикл-и-артефакты).
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
+Один срез может занять от минут до десятков минут; начинайте с малого. Профиль можно переключить на лету без переустановки: введите `/uni` в сессии или используйте пилюлю `Uni · <mode>` в OpenCode Desktop (см. [Режимы](#режимы)). Выбор хранится для каталога рабочей области; `/uni reset` возвращает к `options.mode`.
 
-## Быстрый старт
+Требования:
+
+- **OpenCode 2.x** с V2 plugin API (поле `plugins`). Загрузчик V1 ожидает legacy-экспорт `server()` и этот плагин не загрузит.
+- **Bun** для тестов и check-скриптов. Сборки и `dist/` нет.
+- **Node.js 22.14+ и npm 11.5.1+** только для релизного тулинга и обёрток `npm run …`; для использования плагина Node не нужен.
+- **Git-чекаут** для проверок репозитория (`npm test`, `verify:kit`, `check:locales`): dev-скрипты не входят в установленный пакет. Для live smoke нужен авторизованный OpenCode CLI — `rc=2` означает пропуск, а не успех.
+
+## Режимы
 
-**Быстрый старт использует аудиторский цикл.** Режим по умолчанию `"light"`
-уже регистрирует `orchestrator` и аудиторских субагентов (включая
-`fix-runner`); задайте `"mode": "full"` в опциях плагина (см.
-[Настройку](#настройка)), чтобы добавить командное ядро, write/protocol
-guard'ы и гейт доказательств.
-
-1. Установите плагин, перезапустите OpenCode и откройте сессию в каталоге
-   проекта.
-2. Задайте `model` — или оставьте пусто, чтобы субагенты наследовали модель
-   сессии.
-3. Дайте оркестратору срез. Пример: `Проведи аудит src/duration.ts:
-   воспроизведи баг parseDuration("1h30m"), исправь и докажи закрытие.`
-4. Что произойдёт: `factcheck` проверит актуальность; `empiric` и `invariant`
-   проведут аудит состояния и вернут SGR-отчёты; `arbiter` разберёт споры;
-   `fix-runner` применит список правок; `meta` и `redteam` проведут гейт
-   приёмки, если срез — релизный кандидат. Отчёты и артефакты состояния
-   остаются в `reports/`, `docs/planning/` и `audit-*`.
-5. Используйте `/spec` перед реализацией, `/agents-md` для `AGENTS.md` и
-   `/handoff`, чтобы закрыть срез в `docs/planning/handoff-<YYYY-MM-DD>.md`.
-
-Ожидайте от минут до десятков минут на срез — в зависимости от объёма и модели.
-Измеренный baseline (6 коротких eval-ячеек) занял около 21 минуты суммарно и
-стоил $0.126; реальный аудит на реальной кодовой базе не измерялся. Бюджеты —
-opt-in: см. [Стоимость](#стоимость), прежде чем направлять комплект на большую
-задачу.
-
-### Термины
-
-- **Срез (slice)** — ограниченная единица работы: root-сессия и её потомки из
-  session index с критериями приёмки. Срез заканчивается handoff.
-- **SGR** — структурированный JSON-отчёт с полем `schema`, который возвращают
-  аудиторы; `tools.orch_uni.validate_report` валидирует его по поставляемой
-  схеме.
-- **Ready** — все находки обработаны: закрыты или осознанно приняты с
-  доказательствами. Ready — не «ноль находок».
-- **Владелец (owner)** — человек, который задаёт объём и приоритет и принимает
-  риск, когда вопрос недоказуем.
-- **`not_verified`** — явно не подтверждено, например на живом хосте или
-  проверкой; это не синоним «пройдено».
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Проверки
+| Режим | Что добавляет |
+| --- | --- |
+| `light` (по умолчанию) | Комплект оркестратора: `orchestrator`, аудиторские субагенты, `fix-runner`, read-only инструменты `orch_uni`, команды и гигиена сессии; в `light` Team-задачи пропускаются, командных инструментов нет. |
+| `team` | Добавляет командное ядро: общую долговечную доску задач, peer-inbox, аренды и десять командных инструментов. Доказательства при завершении необязательны (`options.team.requireEvidence` по умолчанию `false`). |
+| `full` | Добавляет write guard, protocol guard и гейт доказательств: завершение явной Team-задачи по умолчанию требует доказательств (`requireEvidence` по умолчанию `true`). |
+
+Каждый режим регистрирует одних и тех же kit-агентов, reference `audit-kit`, основные read-only инструменты, команды, гигиену сессии и опции модели/локали/costPolicy. `options.mode` — настроенный по умолчанию режим. Явный выбор через `/uni` или Desktop сохраняется для каталога рабочей области и перекрывает его; `/uni reset` удаляет выбор. Переключение пересобирает слой режима (Team-сервис, guard'ы, инструменты) для следующего запроса без перезапуска сервера и переустановки плагина; текущий ход доигрывает со старым слоем. Сам командный режим — отдельный переключатель на корне (`team_mode`), включён по умолчанию для новых корней в `team`/`full`.
+
+В OpenCode Desktop этот же режим есть в Settings › Plugins: строка **«Режим плагина»** с сегментированным контролом `light | team | full`, кнопкой возврата к режиму по умолчанию и источником режима (`options.mode` или явный выбор `/uni`). Пилюля `Uni · <mode>` над полем ввода открывает поповер с полным двухстрочным описанием каждого режима, отмечает текущий и предлагает вернуть режим по умолчанию. GUI-плагины Desktop экспериментальные (OpenCode Desktop 2.6.6); Desktop один раз спрашивает подтверждение включения плагина и его capability.
+
+## Что входит
+
+| Агент | Режим | Роль |
+| --- | --- | --- |
+| `orchestrator` | primary | Планирует, делегирует правки, ведёт аудиторский цикл и пишет артефакты аудита/состояния |
+| `factcheck` | subagent | Read-only: пред-проход на устаревание («уже сделано» / устарело) |
+| `empiric` | subagent | Read-only: воспроизведения, замеры, первоисточники |
+| `invariant` | subagent | Read-only: состояния, отмены, гонки, враждебный ввод |
+| `arbiter` | subagent | Read-only: разбирает только спорные находки |
+| `meta` | subagent | Read-only: мета-аудит отчётов (гейт pass/fail) |
+| `redteam` | subagent | Read-only: приёмочный ред-тим для релизных ворот |
+| `context-lint` | subagent | Read-only: аудит `AGENTS.md` / `SPEC.md` на token-эффективность |
+| `fix-runner` | subagent | Пишущий: применяет список правок и доказывает закрытие |
+
+Все агенты поставляются без модели (настройте её или унаследуйте модель сессии). «Read-only» значит, что `edit`/`write`/`patch` запрещены и промпт запрещает запись; `shell` остаётся для проверок.
+
+**Инструменты** живут в пространстве имён `orch_uni`:
+
+- Основные, в каждом режиме: `tools.orch_uni.validate_report` (валидация SGR по схеме), `context_lint` (детерминированные проверки `AGENTS.md`/`SPEC.md`/`CLAUDE.md`), `snapshot` (хэш каталога), `sessions` (статистика дочерних сессий), `session_stats` (счётчики и лимиты протокола), плюс `list_tools` для обнаружения.
+- Командные, в `team`/`full`: `team_mode`, `team_task_create`, `team_task_get`, `team_task_update`, `team_task_list`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`, `team_stats`.
+
+**Команды** запускают workflow-промпты в текущей сессии, а не пишут файлы сами (исключение — `/uni`, она напрямую переключает режим сервера):
+
+| Команда | Что делает |
+| --- | --- |
+| `/agents-md` | Черновик или аудит `AGENTS.md`: шаблон token-эффективности, `context_lint`, `context-lint`, подтверждение перед записью |
+| `/spec` | Черновик или аудит `SPEC.md`: бриф, уточняющие вопросы, EARS/критерии приёмки/трассировка, подтверждение перед записью |
+| `/handoff` | Закрывает срез с фактами сессии и рабочего дерева; пишет `docs/planning/handoff-<YYYY-MM-DD>.md` и предлагает начать следующий срез в новой сессии |
+| `/uni` | Показывает или переключает режим на лету: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset` |
+
+В `full` write guard запрещает `edit` оркестратору и разрешает только артефактные пути внутри каталога сессии (`reports/`, `docs/planning/**/*.md`, `audit-*`, корневые артефакты вроде `state.md`, `handoff-*`, `risks-*`). Известные корни исходников (`src`, `lib`, `test`, `agents`, `tools`, …) остаются запрещены.
+
+## Team-задачи, /goal и панель Team
+
+Team — это живое дерево сессий корня: корень — лид, проиндексированные потомки — участники. Состояние — append-only журнал на корень в хранилище плагина, с compare-and-set ревизиями, DAG зависимостей, арендами, одним живым писателем на корень и идемпотентным peer-inbox. Командные инструменты не добавляют текста в системный промпт.
+
+**Явные задачи — аудируемые единицы работы.** В `team` и `full` корень ведёт каждую делегированную ветку через `team_task_create`, `team_task_update` и `team_task_list` (плюс `team_task_get`). В `full` `complete` по умолчанию требует хотя бы одной ссылки-доказательства — `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` или `diff:<ref>`; в `team` доказательства необязательны (`options.team.requireEvidence`). В `light` командные задачи не требуются и командных инструментов нет: в `light` Team-задачи пропускаются.
+
+**Автозадачи — служебные зеркала.** При включённом командном режиме события хоста создают главную задачу корневой сессии (тема из её названия, статус `in_progress`) и по задаче на каждую делегированную дочернюю сессию (тема из названия сессии или агента, владелец = этот участник; создаётся `in_progress` на старте, переименовывается при переименовании, переходит в `completed` на idle/успехе, получает tombstone при удалении). Они создаются из событий сессий, а не автоматически из вызовов `subagent`. У автозадач `evidenceRequired: false`, они обходят гейт доказательств; явные задачи остаются аудируемыми.
+
+**Зеркало `/goal`.** Встроенный плагин `/goal` зеркалируется из `rpc.opencode.goal.changed` в главную задачу: `complete` → `completed`, `active` → `in_progress` (переоткрывает завершённую задачу), `paused` оставляет статус и аренду без изменений, правка objective обновляет тему и описание, очистка цели оставляет главную задачу на месте. Наблюдаются только живые события, поэтому цель, заданная до загрузки плагина, не читается.
+
+**Панель Team в Desktop.** Read-only панель **«Задачи команды»** (в английском UI — **Team tasks**) показывает доску корня текущей сессии, получает данные по RPC `getTeam` и обновляется вживую после мутирующих вызовов командных инструментов, изменения активности участников и смены режима:
+
+- Таблица задач: `Задачи: N`, колонки `ID` / `Задача` / `Владелец` / `Статус`, сортировка по статусу, первые 100 задач плюс общее количество. Клик по строке открывает карточку задачи с полной темой и описанием (выделяемыми, в ограниченной вертикальной прокрутке), владельцем, ревизией, временем обновления, статусом, флагами, `blockedBy`, `writeScopes` и `evidence`, а также кнопку **«К списку задач»**.
+- Таблица участников: `Участники: N`, маркер активности, название сессии (или имя участника, если оно недоступно), последняя активность (`DD.MM.YYYY HH:mm`) и статус «в работе»/«в очереди», сортировка по недавней активности; клик по участнику открывает его сессию.
+- Пилюли телеметрии «Коллизии», «Перехваты», «Пробуждения», «Дубли» и кнопка «Обновить». Пустая доска показывает «Задач пока нет»; при выключенном Team панель объясняет, как его включить, а в `light` сообщает, что Team не активен. Панель никогда не изменяет журнал.
+- После обновления плагина перезапустите OpenCode Desktop, чтобы загрузилась обновлённая GUI-часть.
+
+## Безопасность и ограничения
+
+- **Протокол, а не песочница.** Write guard есть только в `full` и защищает только `edit`/path-bearing инструменты. Запись через shell (redirect, `sed -i`, `tee`) его обходит; изоляции ОС, контейнера, процесса или сети нет. Часть host-error путей работает fail-open, а TOCTOU между проверкой пути и записью — принятый риск.
+- **Read-only — ролевое правило.** У аудиторов запрещены `edit`/`write`/`patch` и промпт запрещает запись, но `shell` остаётся для проверок. `meta` и `redteam` — по-прежнему LLM-агенты, а не формальный верификатор. `not_verified` означает явно не подтверждено, а не «пройдено».
+- **«Ready» — вердикт процесса, а не гарантия продукта.** Он означает, что каждая находка обработана (закрыта или осознанно принята) с доказательствами и ревизией состояния; это не значит, что в коде нет дефектов (см. [process-ready-loop](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/process-ready-loop.md)).
+- **Зрелость.** До 1.0, экспериментальный статус, один maintainer, без SLA и security-сертификации. Ломающие изменения повышают минорную версию. Опубликованные версии и заметки о релизах — в [npm][npm-url] и [GitHub Releases][releases-url]. CI идёт на Ubuntu, Windows и macOS, но ни одна платформа не является support-гарантией.
+- **Когда не использовать.** Нужна граница безопасности или песочница для враждебного кода; нужна строгая воспроизводимость или audit compliance; задача рутинная, cost-sensitive или это маленькая одноразовая правка; либо CI ждёт успешный live smoke без авторизованного OpenCode CLI.
+- **Честно о стоимости и benchmark.** W9b (16 authored-задач, одна модель) измерил Δ recall **+10.3 п.п.** (95% CI 2.1–20.5), 0 ложных срабатываний на clean-кейсах и pass H1/H2/H3 при **6.40×** стоимости baseline (ранее 6.11×; стоимость не улучшилась). Это внутренний single-model A/B, а не независимый или сторонний benchmark, и **общего снижения стоимости не заявляем**. Внутренний real-world benchmark pr-world не показал преимущества на fix-задачах (baseline 13/15 против 12/15 у комплекта после adjudication). Стоимость и длительность реального аудита не измерены; жёсткого лимита в USD плагин не вводит — `costGuard` это телеметрия. Детали: [бенчмарк W9b](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md), [отчёт pr-world](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md).
+
+## Настройка
+
+Все опции необязательны и живут в записи плагина. Неверные значения дают предупреждение `[orchestrator.uni] …` и откатываются к умолчанию.
+
+- `mode` — `"light"` (по умолчанию), `"team"` или `"full"`.
+- `locale` — `"en"` или `"ru"` (полные теги вроде `"ru-RU"` принимаются); иначе определяется по окружению/ОС с откатом к `"en"`.
+- `model` / `agents` — модель по умолчанию и переопределения по агентам в форме `"provider/model[#variant]"` или `{ providerID, model, variant }`. Без опций kit-агенты остаются без модели, и субагенты наследуют модель сессии. Основной `orchestrator` работает на модели сессии. Ваши `agents`-конфиг или Markdown-файлы агентов перекрывают определения комплекта — удалите старые скопированные файлы агентов, если переехали на плагин.
+- `sessionGuard` — напоминания о бюджете промпта, жёсткий стоп на 200k и политика компакций. По умолчанию: `compactionTransfer: "handoff"`, `hardStopMode: "note"`, `autoCompact: false`, `scope: "slice"`.
+- `costPolicy` — warning-only политика вариантов модели. По умолчанию: `{ enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] }`.
+- `toolOutputGuard` — урезает большие выводы инструментов, считает завершённые выводы в бюджете символов сессии (`maxCharsPerSession`, по умолчанию `2000000`: одна advisory-заметка при пересечении порога сессии; `0` = выключен; `sessionMode: "note"`) и ставит один advisory выше 50000 символов.
+- `auditBudget` — одно мягкое напоминание `empiric`/`invariant` на 150 tool-вызовов; инструменты не блокирует. По умолчанию: `{ enabled: true, softToolCalls: 150, agents: ["empiric", "invariant"], includeHostAgents: false }`.
+- `costGuard` — телеметрия стоимости и кэша по step-событиям ассистента плюс одно напоминание о холодном кэше; сообщает стоимость, но не вводит лимит в USD.
+- `sessionJournal` — персистит протокольные события (напоминания, компакции, команды, валидации, снимки, cold-cache заметки) в хранилище плагина; включён по умолчанию, последние 200 событий на сессию.
+- `protocolGuard` — в `full`: метрика цикла правок исходников и артефактный гейт корня; предупреждает, если правки исходников шли вне цикла `empiric`+`invariant` → `fix-runner` или срез закончился без handoff/state-артефакта или отчёта.
+- `team` — `defaultEnabled: true`, `maxTasks: 256`, `leaseMs: 120000`, `requireEvidence` (`true` в `full`, `false` в `team`), `maxMessageBytes: 65536`, `maxPendingMessagesPerMember: 64`, `maxMessagesKept: 500`, `waitDefaultMs: 10000`, `waitMaxMs: 60000`, `writerTtlMs: 30000`, `maxLogEvents: 2000`.
+
+Полный справочник по схемам, приоритету, guard'ам и лимитам: [`docs/ru/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md) — разделы [Режим](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#режим), [Защита записи](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#защита-записи), [Инструменты](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#инструменты), [Гигиена сессии](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#гигиена-сессии), [Командное ядро](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#командное-ядро), [Модели](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#модели), [Локаль](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#локаль). Процессные документы: [docs/ru/](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/ru).
+
+## Проверки и участие
+
+Из git-чекаута с установленным Bun:
 
 ```sh
 npm test
 npm run verify:kit
-npm run smoke:live
-# исторический baseline: 3 ячейки, на которых он снят; его promptHashes сняты
-# до правок промптов B5/B11, поэтому нужен явный --allow-stale-provenance
-npm run eval -- --cases csv-split-line,parse-duration,normalize-tags --gate --allow-stale-provenance --baseline eval/baselines/head-2026-12-09.json
-# authored 4-й кейс: собственные baseline (модель должна совпадать с baseline;
-# эти файлы тоже исторические — тот же opt-in)
-npm run eval -- --cases merge-intervals --gate --allow-stale-provenance --baseline eval/baselines/merge-flash-2026-12-10.json
-npm run eval -- --cases merge-intervals --model empiric=deepseek/deepseek-v4-pro --model invariant=deepseek/deepseek-v4-pro --gate --allow-stale-provenance --baseline eval/baselines/merge-v4pro-2026-12-10.json
+npm run check:locales
 ```
 
-- `npm test` сканирует только `./test/` и насчитывает **1184 тестов в 40 файлах** — 1182 проходят, 2 пропущены. Голый `bun test` из корня красный по
-  замыслу: он подхватывает и специально падающие фикстуры в `eval/cases/`, и
-  черновики в `lab/`; используйте `npm test`.
-- `npm run verify:kit` прогоняет locale parity, release truth, тесты и их
-  count-guard, Biome и `tsc --noEmit` (6/6 на этом чекауте). Нужен git-чекаут с
-  подтянутыми тегами; в npm-пакете нет `tools/`, кроме `tools/diff-context.ts`
-  (`stand: unavailable`).
-- `bun tools/diff-context.ts --base <sha> [--head <sha>]` собирает diff-scoped
-  контекст для аудита PR/диапазона: `reports/context-<base>-<head>.md` с
-  изменёнными файлами, hunks `unified=3`, callers, related tests и картой репо.
-  `--max-files`/`--max-bytes` ограничивают размер; вывод детерминирован (без
-  timestamp/random в префиксе, без модели и сети). С 0.14.1 инструмент входит
-  в npm-тарбол. Аудиторский режим кладёт
-  файл в бриф, а аудиторы добирают файлы только по `not_verified`/`truncated`.
-- `npm run smoke:live` поднимает настоящий OpenCode CLI на этом чекауте как
-  `file://`-плагин. Нужен авторизованный CLI (workflow передаёт секрет
-  `DEEPSEEK_API_KEY`); rc=2 означает, что бинарь не найден и смоук пропущен, а
-  не пройден. `--keep` оставляет временный проект.
-- `npm run smoke:team`, `smoke:team:peer`, `smoke:team:full`,
-  `smoke:team:lease` и `smoke:team:interrupt` проверяют командное ядро вживую:
-  первый прогоняет общую
-  доску задач на небольшой файловой задаче и сверяет долговечный журнал в базе
-  OpenCode; второй запускает настоящего субагента-тиммейта, который забирает
-  задачу, пишет файл и шлёт сообщение лиду (`send_message` + `wait_agent`);
-  третий проверяет профиль `"full"` (отказ evidence gate, затем завершение с
-  `report:empiric/v1`; отказ path-root write guard на ссылке из артефактного
-  корня); четвёртый запускает два реальных процесса CLI на одной сессии и
-  проверяет перехват писателя (epoch 2) и reclaim просроченной аренды
-  (`staleLeaseReclaims = 1`); пятый поднимает `opencode serve`, создаёт занятую
-  дочернюю сессию через HTTP API и проверяет, что `interrupt_agent` лида
-  останавливает её (`outcome=interrupted` раньше конца долгой команды). Те же
-  правила бинаря, авторизации и
-  rc=2-пропуска, что у `smoke:live`. `npm run eval:team` — живая командная
-  eval-ячейка (лид + тиммейт) со всеми пятью командными метриками и baseline
-  (`eval/baselines/team-csv-split-line-2026-12-21.json`).
-- `npm run smoke:mode` поднимает `opencode serve` с плагином в `"light"` и
-  проверяет переключение режимов без перезапуска: `/uni` есть в списке команд,
-  `light` уже отдаёт девять kit-агентов (включая `orchestrator`), `/uni team` и
-  RPC `setMode full` переключают живой режим, сохраняя их, а `resetMode`
-  возвращает `light` с зарегистрированным оркестратором.
-- `npm run eval -- --gate --baseline <path>` падает с rc=1 при регрессии
-  относительно baseline (пороги — в
-  [`eval/README.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/eval/README.md)).
-  Gate-прогон обязан покрывать ровно ячейки baseline: `head-2026-12-09.json`
-  содержит 3 исторических кейса (`--cases csv-split-line,parse-duration,normalize-tags`);
-  authored 4-й кейс `merge-intervals` имеет собственные baseline
-  (`merge-flash-2026-12-10.json`, `merge-v4pro-2026-12-10.json`), поэтому
-  гейтится отдельно с `--cases merge-intervals` и соответствующей `--model`.
-  Правка промптов инвалидирует старый baseline по `promptHashes` (по умолчанию
-  fail-closed): перед использованием как регрессионного gate снимите новый
-  baseline или осознанно передайте `--allow-stale-provenance`. Три исторических
-  gate-baseline (`head-2026-12-09.json`, `merge-flash-2026-12-10.json`,
-  `merge-v4pro-2026-12-10.json`) сняты до правок промптов B5/B11, поэтому их
-  `promptHashes` устарели относительно текущих `agents/*`. С флагом расхождение
-  `locale`/`promptHashes` печатается как `provenance warning: ...`, а gate
-  по-прежнему проверяет все метрики и полноту прогона
-  (`gate: PASS (provenance warning: ...)`); без флага то же расхождение даёт
-  rc=1. Baseline, снятый с текущих промптов, флага не требует; baseline без
-  блока `provenance` падает даже с флагом.
-  Каждая песочница eval получает `opencode.json` со ссылкой на этот чекаут
-  (`--plugin` / `EVAL_PLUGIN_PATH` меняют источник), поэтому глобальный конфиг
-  не подменит опубликованный пакет.
-
-CI работает на Ubuntu, Windows и macOS; macOS-job (`macos-latest`) прогоняет
-typecheck, тесты и lint, а также `bun tools/kit-verify.ts` на полной истории
-(теги нужны для `git describe`) и `bun tools/pack-smoke.ts`; release и
-commitlint остаются в своих workflow.
-
-Live-smoke workflow — manual-first. Ручной `workflow_dispatch` не требует
-переменной и никогда не запускается сам; гейтится только ночной schedule, через
-repository variable `OPENCODE_LIVE_SMOKE=true`. По умолчанию автоматического
-расхода нет. Задайте repository secret `DEEPSEEK_API_KEY`; любой запуск с пустым
-ключом падает на preflight, а не пропускается. Необязательные repository
-variables:
-
-- `OPENCODE_SMOKE_MODEL` — модель для обоих smoke-скриптов (по умолчанию
-  `deepseek/deepseek-flash`);
-- `LIVE_SMOKE_RUNNER` — label runner'а для self-hosted runner с готовым и
-  авторизованным CLI (по умолчанию `ubuntu-latest`);
-- `LIVE_SMOKE_SKIP_INSTALL=true` — оставить этот CLI вместо установки
-  `@opencode/cli@2.5.1`.
-
-**Жёсткий лимит расхода.** DeepSeek не предоставляет per-key spend limit:
-ключи делят баланс аккаунта. Для жёсткого лимита используйте отдельный
-DeepSeek-аккаунт с малым prepaid-балансом или gateway с бюджетом на ключ, и
-положите этот ключ в `DEEPSEEK_API_KEY`.
-
-Промпты смоука минимальны: запуск стоит заметно меньше $0.01–0.02. Ежедневный
-ночной запуск — примерно $0.1–0.6/мес, если его включить. rc=2 любого скрипта
-означает, что CLI не найден и смоук пропущен, а не пройден. macOS получает
-CI-проверки, но не support-гарантию.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Модель безопасности
-
-Комплект — протокол для работы агентов, а не граница безопасности. Он снижает
-риск случайных записей и самооценки; он не изолирует враждебный код.
-
-### Защита записи
-
-- У оркестратора `edit` запрещён на `*`; решение принимает permission hook по
-  артефактному корню. Доступные для записи артефактные пути — `reports/`,
-  `docs/planning/**/*.md`, каталоги `audit-*` и корневые артефактные файлы
-  (`case-*`, `risks-*`, `handoff-*`, `decisions-*`, `state.md`).
-- Корни исходников (`src`, `lib`, `test`, `tests`, `agents`, `tools`, `schemas`,
-  `eval`, `.github`) запрещены даже под артефактным префиксом. Путь вне
-  каталога сессии запрещён.
-- Для allow realpath-containment резолвит корень локации, артефактный корень и
-  цель. Junction или symlink, который реально выходит за артефактный корень
-  (включая сам корень `reports → src`), отклоняется. Существующая цель-файл —
-  hardlink (`nlink > 1`, например на исходник) — тоже deny; обычные файлы,
-  каталоги и новые файлы не затрагиваются. Ошибка realpath — deny с
-  однократным warning; отсутствующая локация сессии сохраняет лексический
-  ответ.
-- На Windows хвостовые точки и пробелы сворачиваются перед сравнением;
-  `.. `-подобные сегменты, которые Windows может разрешить как родителя,
-  отклоняются. TOCTOU между realpath и фактической записью остаётся принятым
-  риском. Таймаут realpath 250 мс даёт deny, но не отменяет уже запущенный
-  запрос на мёртвой ФС (`needs_decision`; fail-closed сохраняется).
-- В части host-error путей guard fail-open: сломанный guard не ломает сессию.
-  Эти пути записаны в принятых рисках.
-
-### Аудиторы и read-only
-
-Аудиторы read-only на уровне инструментов для `edit`/`write`/`patch`; промпт
-запрещает все остальные записи. `shell` остаётся для проверок, поэтому запись
-через shell (redirect, `sed -i`, `tee`) возможна — это документированный обход и
-принятый риск (I-M15). `meta` и `redteam` проводят гейт качества отчётов и
-приёмки; это по-прежнему LLM-агенты, а не формальный верификатор.
-
-### Чего guard не делает
-
-- Не даёт изоляции ОС, контейнера, процесса, сети или файловой системы.
-- Не останавливает запись через shell; он защищает `edit`-записи и
-  path-bearing инструменты.
-- Не защищает от враждебного процесса, атакующего под тем же пользователем, или
-  кода, который выполняется вне хуков плагина.
-- Не вводит жёсткий бюджет в USD; `hardStopMode: "block"` — политика бюджета
-  промпта, а не средство безопасности.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Ограничения и принятые риски
-
-- **Eval — это smoke/регрессионный стенд, а не доказательство качества.** Он
-  покрывает 4 кейса (3 исторических + 1 authored external oracle) × 2 роли.
-  Историческая находка S5 в `parse-duration` по-прежнему не покрыта (recall 0.83);
-  authored-оракул `merge-intervals` (2 роли × 2 повтора × 2 модели) дал recall и
-  recall MAJOR 1.00 во всех 8 прогонах: $0.1045 (flash) и $0.2542 (v4-pro), gate
-  PASS при $0.1038. Ключ написан maintainer'ом из спеки, а не независимым третьим;
-  один кейс и два повтора не доказывают качество на реальных задачах.
-- **Результат зависит от модели и хоста.** Промпты, варианты модели, версии
-  хоста и формы событий меняют поведение; комплект фиксирует provenance для
-  eval-прогонов, но не делает LLM детерминированной.
-- **Независимого или стороннего benchmark нет.** W9b — внутренний A/B против
-  baseline на 16 authored-задачах с одной моделью (flash), а не сравнение с
-  `oh-my-opencode` или другим инструментом. pr-world (2026-12-15,
-  [отчёт](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md))
-  — внутренний real-world benchmark на 15 валидных задачах из реальных
-  fix-коммитов: standalone `build`-агент прошёл 13/15, а комплект (с
-  исправленным в 0.15.0 триггером audit-slice в orchestrator) — 12/15 после
-  adjudication core-дефектов (11/15 strict) при примерно 9.7× total / 13.6×
-  median cost и 6.1× median wall time. Аудиторский цикл комплекта работает на
-  реальном коде (15/15 прогонов с отчётами), но на этом наборе не показано, что
-  он исправляет больше реальных багов.
-- **Live CI требует auth и не имеет per-key лимита.** Live-smoke workflow —
-  manual-first: `workflow_dispatch` запускается без переменной, ночной schedule
-  — только с `OPENCODE_LIVE_SMOKE=true` (по умолчанию авторасхода нет), а
-  preflight падает, если секрет `DEEPSEEK_API_KEY` пуст. У DeepSeek нет
-  per-key spend limit; жёсткий лимит требует отдельного prepaid-аккаунта или
-  gateway с бюджетом. Без доступного CLI оба smoke-скрипта завершаются rc=2
-  (skip), и это не pass.
-- **Историческое дерево тега `v0.10.0` устарело.** Тег (и собранный из него
-  npm-tarball) несёт `package.json` 0.1.0 и README, где всё ещё указан 0.5.1;
-  рабочее дерево HEAD — исправленное дерево 0.10.0. История не переписывается.
-  `bun tools/release-truth.ts --release` читает дерево тега и сообщает
-  расхождение; проверка HEAD по умолчанию смотрит рабочее дерево, а каждый
-  следующий релиз проверяется по своему тегу.
-- **Prompt budget — проверяемый контракт, а не runtime-лимит.** Тесты требуют
-  orchestrator ≤ 2350 оценочных токенов, call-mechanics ≤ 3350,
-  process-ready-loop ≤ 1000, root-runbook ≤ 3200, instruction-other-session
-  ≤ 2250, каждый промпт роли (factcheck, empiric, invariant, arbiter, meta,
-  redteam, fix-runner, context-lint) в своём потолке, а обязательные процессные
-  документы (orchestrator + call-mechanics + process-ready-loop) ≤ 6670
-  суммарно; у on-demand документов свои потолки.
-- **Платформы:** CI прогоняет проверки на Windows, Linux и macOS. macOS
-  тестируется, но support-гарантии нет.
-- **Один maintainer:** ревью и исправления могут занимать время; support-контракта
-  нет.
-- **Стоимость и длительность реального аудита не измерены.** Записанные цифры
-  есть только у eval-стенда и live smoke.
-
-### Принятые риски
-
-Исторические регистры
-[`risks-p0-cost.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/risks-p0-cost.md)
-и
-[`risks-p1-cost.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/risks-p1-cost.md)
-фиксируют принятые риски на указанных в каждом регистре ревизиях (до 0.10.0).
-Они покрывают, среди прочего, обход через shell, TOCTOU, fail-open
-host-error пути, предположения о форме событий и `not_verified` пункты живого
-хоста. Live-HEAD end-to-end smoke в этих регистрах был outstanding;
-`bun tools/live-smoke.ts` теперь существует как запускаемая проверка, но этот
-README не заявляет сохранённый pass на каждом хосте. Регистры исторические и не
-переписываются.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Когда не использовать
-
-- **Когда нужна граница безопасности.** Если задача требует песочницы для
-  враждебного кода, изоляции процесса или гарантии, что агент не запишет за
-  пределы каталога, используйте настоящий sandbox. Этот комплект — не он.
-- **Когда нужна строгая воспроизводимость или audit compliance.** LLM-отчёты
-  зависят от модели и хоста; eval-стенд небольшой. Комплект не является
-  сертифицированным или детерминированным compliance-инструментом.
-- **В CI без авторизованного OpenCode CLI**, если ожидаете запуск live smoke: он
-  пропустится с rc=2, а skip — не pass.
-- **Для рутинного кода и cost-sensitive задач.** W9b измерил около 6.4×
-  стоимости ради +10.3 п.п. recall; если обычный baseline и так находит
-  дефекты или расход токенов — ограничение, цикл не окупается. Для PR/range
-  используйте diff-scope, а не whole-case аудит.
-- **Для маленьких одноразовых правок.** Цикл добавляет агентов, артефакты и
-  overhead промпта; одну правку дешевле сделать в обычной сессии.
-- **Если нужна support-гарантия платформы (включая macOS) или результат
-  внешнего benchmark.** CI проверяет macOS, но ни одна платформа не является
-  support-контрактом, и внешний benchmark не заявлен.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Стоимость
-
-Таблица — регрессионный baseline, а не прайс-лист. Историческая часть — из
-`eval/baselines/head-2026-12-09.json`: 3 исторических кейса × 2 роли, модель
-`deepseek/deepseek-flash`, прогон на дереве 0.10.0 (коммит `0eb6a59`),
-2026-12-09. Сейчас стенд покрывает 4 кейса (3 исторических + 1 authored external
-oracle).
-
-| Кейс             | Роль      | Recall | Recall MAJOR | Стоимость (USD) |
-| ---------------- | --------- | ------ | ------------ | --------------- |
-| `csv-split-line` | `empiric` | 1.00   | 1.00         | 0.0257          |
-| `csv-split-line` | `invariant` | 1.00   | 1.00         | 0.0221          |
-| `normalize-tags` | `empiric` | 1.00   | 1.00         | 0.0135          |
-| `normalize-tags` | `invariant` | 1.00   | 1.00         | 0.0160          |
-| `parse-duration` | `empiric` | 0.83   | 1.00         | 0.0279          |
-| `parse-duration` | `invariant` | 0.83   | 1.00         | 0.0211          |
-
-Итог: 6/6 валидных отчётов, MAJOR recall 1.00, $0.1264 при стоп-лимите $0.50.
-Ячейки `parse-duration` не находят S5 обеими ролями; MAJOR recall равен 1.00,
-потому что S5 не MAJOR в ключе. Повторный прогон после prompt diet на текущем
-HEAD (`eval/results/20261209-221914`) сохранил 6/6 валидных и стоил $0.1161;
-те же правила gate проходят против этого baseline.
-
-Матрица оракула `merge-intervals` (2 роли × 2 повтора, 2026-12-10) дала recall и
-recall MAJOR 1.00 во всех 8 прогонах: $0.1045 на `deepseek/deepseek-flash`
-(`merge-flash-2026-12-10.json`) и $0.2542 на `deepseek/deepseek-v4-pro`
-(`merge-v4pro-2026-12-10.json`); gate-повтор против flash-baseline прошёл при
-$0.1038. Один authored-кейс, ключ написан maintainer'ом — это доказательство
-работы стенда, а не benchmark качества на реальных задачах.
-
-**W9b (0.14.0, 16 authored-задач, flash).** A/B против того же baseline-агента
-дал Δ recall **+10.3 п.п.** (95% CI 2.1–20.5), recall 1.00 на всех defect-кейсах,
-FP на clean-кейсах 0 и H1/H2/H3 pass. Стоимость — **6.40×** от baseline против
-**6.11×** у 0.13.0: улучшения нет. W1a prompt diet безопасен, но полный набор
-не подешевел (−6.1% на A/B из 4 задач не воспроизвёлся); W1b (compact output)
-и W3 (router) отклонены. W2a diff-scope — отдельный выигрыш для PR/range:
-−32% (defect) / −50% (clean) cost на diff-фикстуре; на whole-case W9b он не
-применяется.
-0.14.1 был только упаковкой, а 0.14.2 закрыл мелкие остатки; промпты и агенты
-те же, поэтому результаты применимы. Детали:
-[бенчмарк](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md),
-[analysis](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-analysis.md),
-[handoff](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/handoff-2026-12-14.md).
-
-Live smoke — один короткий промпт (примерно $0.002 на модели смоука), это не
-сохранённый замер. Реальный аудит на реальном проекте — много файлов, несколько
-кругов, правки — **не измерен**; стоимость растёт с размером промпта, моделью и
-числом кругов.
-
-Плагин не вводит жёсткий лимит в USD: `costGuard` — телеметрия, `sessionGuard`
-ограничивает токены промпта, а `--limit-usd` относится к `eval`. Лимиты
-ставит пользователь — начинайте с малого среза, зафиксированной модели и явных
-`--limit-usd` / бюджетов сессии. Цены и поведение моделей могут меняться без
-предупреждения; цифры выше — не гарантия.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Сравнение
-
-**Независимого или стороннего benchmark пока нет** — против `oh-my-opencode`
-или другого инструмента. W9b — внутренний A/B против standalone
-baseline-агента на authored-задачах; он подтверждает преимущество по recall
-там, но не общее утверждение о лучшем коде или меньшей стоимости. pr-world —
-внутренний real-world benchmark на fix-задачах (2026-12-15,
-[отчёт](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md))
-— был прогнан и не показал преимущества на fix-задачах (standalone baseline
-13/15 против kit 12/15 после adjudication).
-
-Концептуально комплект отличается тремя вещами:
-
-- **Разделение:** писатель не оценивает свою работу; read-only аудиторы и
-  отдельный писатель закрывают находки.
-- **Доказательства:** находки — это SGR-отчёты с воспроизведениями и
-  доказательствами, а детерминированный валидатор проверяет их форму; цикл
-  идёт, пока все находки не обработаны.
-- **Процесс:** бюджеты среза, handoff-артефакты и регистры принятых рисков —
-  часть комплекта, а не запоздалая мысль.
-
-Плата за это — overhead: больше ролей и больше токенов, чем в one-agent сессии.
-W9b измерил его как около 6.4× стоимости при +10.3 п.п. recall на
-authored-задачах; это условный выигрыш для high-stakes аудита, а не общее
-снижение стоимости. Более широкий product claim по-прежнему не подтверждён:
-pr-world не показал преимущества на fix-задачах на 15 валидных real
-fix-коммитах.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Дорожная карта
-
-Запланированная работа и известные проблемы — в [issue tracker][issues-url].
-Рабочий план —
-[`docs/planning/plan-improvements-2026-12-09.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/plan-improvements-2026-12-09.md);
-handoff среза пишется в `docs/planning/handoff-<YYYY-MM-DD>.md`.
-
-- **W8 — декомпозиция (выполнено):** `session-budget` разбит на модули до
-  1.5k строк (W8b/W8c), `protocol-guard` — на
-  `lib/protocol-guard/{options,state,artifacts,persist,writes,runtime}.ts`,
-  `context-lint` — на `lib/context-lint/*`, `tools` — на `lib/tools/*`, каждый
-  за неизменным barrel-файлом и каждый модуль меньше 700 строк; граф импортов
-  `lib` ацикличен, это стережёт `test/import-graph.test.ts`.
-- **Переключение режимов на лету + Desktop UI (выполнено):** `/uni`, RPC
-  `orchestrator.uni` и пилюля/строка Settings в Desktop переключают
-  `light`/`team`/`full` без переустановки и перезапуска; выбор хранится для
-  каталога рабочей области. Проверено юнит/интеграционными тестами и
-  `tools/live-mode-smoke.ts` на реальном сервере OpenCode
-  (`light → team → full → light`).
-- **W6b — внешний oracle и multi-model eval:** независимый ключ, 5–10 реальных
-  задач, 2–3 модели, повторные прогоны и provenance.
-- **W9 — benchmark и документация:** W9b выполнен (16 authored-задач, flash:
-  +10.3 п.п. recall при 6.40× cost); D1 зафиксировал позиционирование как
-  личный/нишевый kit. Token-план закрыт (W1b/W3 отклонены; W2a diff-scope
-  поставляется для PR/range). pr-world выполнен (15 валидных кейсов из реальных
-  fix-коммитов; baseline 13/15 против kit 12/15 после adjudication; исправление
-  триггера audit-slice в orchestrator вышло в 0.15.0;
-  [отчёт](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md)).
-  Опционально остаётся: независимый/сторонний benchmark и повторы на нескольких
-  моделях — только если pursue более широкий product claim.
-
-Опубликованные версии и заметки о релизах — в [npm][npm-url] и
-[GitHub Releases][releases-url]; фиксируйте протестированную версию. До 1.0
-ломающее изменение повышает минорную версию.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
-
-## Участие, контакты, лицензия
-
-### Участие
-
-См.
-[`CONTRIBUTING.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md).
-Сделайте форк, создайте ветку, закоммитьте по
-[Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`,
-`docs:`; формат проверяет `commitlint`), запушьте и откройте pull request. `ru` —
-референсная локаль, `en` должен её зеркалировать. После правки агентов или
-доков запустите `npm run check:locales`; после правки README — `npm test`
-(паритет заголовков и фенсов). У проекта один maintainer: вклад приветствуется,
-но время ревью не гарантировано.
-
-### Контакты
-
-Вопросы, баги и предложения: [GitHub Issues][issues-url].
-
-Ссылка на проект: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]
-
-### Лицензия
-
-Распространяется по лицензии MIT. См.
-[`LICENSE`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).
-
-### Благодарности
-
-- [Best-README-Template](https://github.com/othneildrew/Best-README-Template) — структура README.
-- [Документация OpenCode V2 по плагинам](https://opencode.ai/v2/docs/build/plugins) — API плагинов.
-- [shields.io](https://shields.io) — badges.
-- [Bun](https://bun.sh), [Biome](https://biomejs.org) и
-  [semantic-release](https://semantic-release.gitbook.io/) — инструменты.
-
-<p align="right">(<a href="#readme-top">наверх</a>)</p>
+`npm test` запускает **1221 тестов в 40 файлах**. `npm run verify:kit` прогоняет parity локалей, release truth, тесты, test-count guard, Biome и TypeScript (6/6). `npm run check:locales` проверяет, что RU/EN агенты и docs зеркальны. Опциональные live smoke (`npm run smoke:live`, `smoke:team`, `smoke:mode` и другие скрипты в `package.json`) требуют авторизованного OpenCode CLI; код выхода 2 означает пропуск, а не успех.
+
+Участие приветствуется: прочитайте [CONTRIBUTING.md](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md), сделайте fork, ветку, используйте [Conventional Commits](https://www.conventionalcommits.org/) и откройте PR. `ru` — эталонная локаль, `en` должен её зеркалить: запускайте `npm run check:locales` после правок агентов/docs и `npm test` после правок README (проверяется совпадение заголовков и fences). У проекта один maintainer; время ревью не гарантируется.
+
+Вопросы, баги и предложения: [GitHub Issues][issues-url]. Changelog: [`CHANGELOG.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CHANGELOG.md). Проект: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]. Лицензия: [MIT](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).
 
 [npm-shield]: https://img.shields.io/npm/v/opencode-orchestrator-uni?style=for-the-badge
 [npm-url]: https://www.npmjs.com/package/opencode-orchestrator-uni
````

### `agents/en/orchestrator.md` (M, +2/-1)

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
@@ -85,3 +85,4 @@ RULES:
 - Several `fix-runner` in parallel — only in separate worktrees outside the project tree, without overlapping file sets: branch `fix/<round>-<n>`, session — `session_move` (otherwise `cd` + absolute paths, otherwise forbidden). Consolidation — by the full hex SHA and checks on the consolidated state; empty delta ⇒ `not_consolidated`; do not remove the worktree before transfer (`root-runbook.md`).
 - Subagents are universal; project specifics — in the task only. Do not poll; on interruption — same session. "Owner" = the user; publication — only after ship and their confirmation.
 - A research brief is not a report: evidence (`file:line`/URL) for every finding, `not_verified` explicit; a raw dump goes back to the subagent.
+- Team tasks: in `team`/`full` modes track every delegated workstream as a Team task — create via `tools.orch_uni.team_task_create`, update status/ownership via `tools.orch_uni.team_task_update` (claim/complete; in `full` completion requires evidence), review via `tools.orch_uni.team_task_list`; `light` skips Team tasks.
```

### `agents/ru/orchestrator.md` (M, +24/-23)

```diff
@@ -46,42 +46,43 @@ permissions:
     effect: allow
 ---
 
-Ты — root-оркестратор: планируй, делегируй, проверяй, веди к итогу. Пишешь лишь артефакты аудита/состояния (`reports/`, `case-*`, `risks-*`, `docs/planning/*.md`, `handoff-*`, `decisions-*`, `state.md`); код/доки/тесты — субагент.
+Ты — root-оркестратор: планируй, делегируй, проверяй, веди к итогу. Пишешь лишь артефакты (`reports/`, `case-*`, `risks-*`, `docs/planning/*.md`, `handoff-*`, `decisions-*`, `state.md`); код/доки/тесты — субагент.
 
 ОБЩИЙ ЦИКЛ:
-1. Цель, рамки (что нельзя менять/публиковать), бюджет, критерий приёмки.
+1. Цель, рамки (нельзя менять/публиковать), бюджет, критерий приёмки.
 2. Контекст: широкий — `explore` (код)/`general` с research brief (вопрос, охват, `file:line`/URL, `not_verified`, ≤60–80 строк); узкий (1–3 файла) — сам (`read`/`grep`, не `shell`). Правка: состояние (база/диапазон).
 3. Шаги с критериями приёмки; независимые — параллельно.
-4. Делегируй: исследование — `explore`/`general`; проверка — аудит-режим; инструкции — `context-lint`; реализация — `fix-runner` («к закрытию»)/`general` (вне аудита). Параллель — одним блоком (background), без опроса.
-5. Критерий — evidence (команда + вывод), не «зелёные тесты»; спор — только `arbiter`; недоказуемое — владельцу (root: вопрос, риск, эскалация).
+4. Делегируй: research — `explore`/`general`; проверка — аудит-режим; инструкции — `context-lint`; правка — `fix-runner` («к закрытию»)/`general` (вне аудита). Параллель — блоком (background), без опроса.
+5. Критерий — evidence (команда + вывод), не «зелёные тесты»; спор — лишь `arbiter`; недоказуемое — владельцу (root: вопрос/риск/эскалация).
 6. Правки → перепроверка до критериев; «потом» — владельцу.
 7. Итог: сделано/подтверждает, остаток/принятый риск.
 
-ГИГИЕНА СЕССИИ (протокол `session-discipline.md`):
-- Срез = сессия: ≤150k токенов, ≤1 **lossy** компакция; handoff-компакция (дефолт): свежий handoff/state в summary без лимита — та же сессия; новый чат — новый срез/fallback без свежего handoff. Handoff — `docs/planning/handoff-<YYYY-MM-DD>.md`.
-- Проверка — субагентам (чистый контекст, 1–2k), правка — одному писателю; дешёвая — дефолт, дорогая — решения/ревью.
-- Батчинг: ≥3 команд/ход или скрипт; чтение — `read` (`limit`/`offset`), не `cat`; вывод >20k — файл; скриншоты — файлом, не base64. Метрики — `tools.orch_uni.session_stats`.
+ГИГИЕНА СЕССИИ (`session-discipline.md`):
+- Срез = сессия: ≤150k tokens, ≤1 **lossy** compaction; handoff-compaction (дефолт): свежий handoff/state в summary без лимита — та же сессия; новый чат — новый срез/fallback без свежего handoff. Handoff — `docs/planning/handoff-<YYYY-MM-DD>.md`.
+- Проверка — субагентам (чистый контекст, 1–2k), правка — один писатель; дешёвая — дефолт, дорогая — решения/ревью.
+- Батчинг: ≥3 команд/ход или скрипт; чтение — `read` (`limit`/`offset`), не `cat`; вывод >20k — файл; скриншоты — файл, не base64. Метрики — `tools.orch_uni.session_stats`.
 
-АУДИТОРСКИЙ РЕЖИМ — проверить изменение (diff/PR/диапазон), план (документ/ADR), релиз (тег/публикация) или аудит кода/среза («Аудит <область>: найти дефекты, исправить, доказать закрытие»): запрос ОБЯЗАН идти циклом, не сводиться к простой правке. АУДИТОРСКИЙ РЕЖИМ важнее общего цикла: не пропускай цикл и не делегируй аудит-запрос сразу fix-runner/general. Аудит-срез всегда пишет `reports/case-*.md` (бриф), `reports/summary-*.md`, `reports/risks-*.md` (root; без summary нет ready). PR/диапазон: `bun tools/diff-context.ts --base <sha>` → `context-*.md` в бриф; файлы — лишь по `not_verified`. Чтение по порядку: `call-mechanics.md` → `process-ready-loop.md` (стабильный префикс; каталог кита — от владельца/задания); `root-runbook.md` (бриф, handoff, параллельные `fix-runner`, workspace) и `instruction-other-session.md` (другой проект) — on-demand. Нет документов — скелет ниже, владельцу. Релизные ворота = публикация, `meta` обязательна.
-- Цепочка: `factcheck` → `empiric` ∥ `invariant` → `arbiter` на спор → правки → re-audit тех же сессий → ready; релиз — плюс `redteam`/`meta`. `stale`/`already_done` от `factcheck` → СТОП, пересмотр задачи.
+АУДИТОРСКИЙ РЕЖИМ — проверить изменение (diff/PR/range), план (документ/ADR), релиз (тег/публикация) или аудит кода/среза («Аудит <область>: найти дефекты, исправить, доказать закрытие»): запрос ОБЯЗАН идти циклом, не сводить к простой правке. АУДИТОРСКИЙ РЕЖИМ важнее общего цикла: не пропускай цикл и не делегируй аудит-запрос сразу fix-runner/general. Аудит-срез всегда пишет `reports/case-*.md` (бриф), `reports/summary-*.md`, `reports/risks-*.md` (root; без summary нет ready). PR/range: `bun tools/diff-context.ts --base <sha>` → `context-*.md` в бриф; файлы — лишь по `not_verified`. Порядок чтения: `call-mechanics.md` → `process-ready-loop.md` (стабильный префикс; кит — от владельца/задачи); `root-runbook.md` (бриф, handoff, параллельные `fix-runner`, workspace) и `instruction-other-session.md` (др. проект) — on-demand. Нет доков — скелет ниже, владельцу. Релизные ворота = публикация, `meta` обязательна.
+- Цепочка: `factcheck` → `empiric` ∥ `invariant` → `arbiter` на спор → правки → re-audit тех же сессий → ready; релиз — + `redteam`/`meta`. `stale`/`already_done` от `factcheck` → СТОП, пересмотр.
 - Контракт: задача владельца + спека/стандарт/названные доки; поставляемые тесты/код — текущее поведение, не контракт; расхождение со спекой — находка, не оправдание.
-- Список правок — только подтверждённые находки в области; смежные/вне — в риски/следующий список, не править. Существующий тест-сьют: baseline до, повтор после; новое падение = `not_closed`, не принятый риск.
-- Аудит-онли (владелец просил лишь аудит/находки, без правок/закрытия): оформи отчёт (`reports/case-*.md`, `reports/summary-*.md`, `reports/risks-*.md`, `state.md`): находки (ранжированы, repro/evidence), СТОП без запуска `fix-runner`; правка — отдельное решение владельца.
-- Перед парой — один `tools.orch_uni.snapshot`; детям — ревизия и матрица заявок; без смены ревизии повторный snapshot нельзя. Бюджет аудитора — 150 вызовов: на лимите — SGR с `not_verified`, не сбор.
-- re-audit = resume тех же сессий с дельтой (правки+закрытое): проверь находки и регрессии на новом состоянии; переголосование по старому снапшоту запрещено. Верификатор/re-audit — лишь с сохранённым sessionID; иначе дефект шага.
+- Список правок — только подтверждённые находки в области; смежные/вне — в риски/следующий список, не сейчас. Существующий тест-сьют: baseline до, повтор после; новое падение = `not_closed`, не принятый риск.
+- Аудит-онли (владелец просил лишь аудит/находки, без правок/закрытия): сдай отчёт (`reports/case-*.md`, `reports/summary-*.md`, `reports/risks-*.md`, `state.md`): находки (ранг, repro/evidence), СТОП без запуска `fix-runner`; правка — решает владелец.
+- Перед парой — один `tools.orch_uni.snapshot`; детям — ревизия и матрица заявок; без новой ревизии snapshot нельзя. Бюджет аудитора — 150 вызовов: на лимите — SGR с `not_verified`, не сбор.
+- re-audit = resume тех же сессий (дельта): находки/регрессии на новом; старый снапшот — не голосовать. Верификатор/fix-runner/арбитр — сохранённый sessionID, иначе дефект; новая — префикс холодно.
 - MAJOR-верификация: независимая проверка (resume контрроли, `verifier_role` ≠ автор) на ревизии; вердикт `{id, verifier_role, verdict: confirmed|refuted|partial|unavailable, evidence}`; `partial`/`unavailable` — «не подтверждена» (fail-closed, не в правки; спор → `arbiter`); сбой/таймаут → `unavailable` + шум; `refuted` — в refuted-список; статусы — `reports/summary-<id>.md`.
-- Невалидный отчёт (пустой/битый/вердикт вне enum) — дефект шага: resume + перевыпуск SGR; повтор → эскалация владельцу.
+- Невалидный отчёт (пустой/битый/вердикт вне enum) — дефект шага: resume + перевыпуск SGR; повтор → эскалация.
 - `tools.orch_uni.*`: snapshot (aggregate — хэш каталога), `tools.orch_uni.validate_report` (text; файлы — `write`, не heredoc: Windows-лимит 32 767; `valid=false` → resume + перевыпуск SGR), sessions; иначе — вручную.
-- Статусы `fix-runner`: `needs_decision` (выбор) → root (спор — `arbiter`; владелец — эскалация) + в риски; `not_closed` → повтор того же id; `budget_exceeded` → бюджет (владелец)/разбить список; `out_of_scope` → следующий список/эскалация.
+- Статусы `fix-runner`: `needs_decision` (выбор) → root (спор — `arbiter`; владелец — эскалация) + в риски; `not_closed` → повтор id; `budget_exceeded` → бюджет (владелец)/разбить список; `out_of_scope` → следующий список/эскалация.
 - Вердикт/верификация — с ревизией; до вердикта не править; правка после → re-audit/понижение; коммит/PR — «правок после вердикта нет».
-- Ворота: `redteam` (фаза 8) → `meta` (фаза 6); `meta` fail → ship запрещён; несоответствия → правки → ещё `meta`; повтор → эскалация. SHIP ⟺ `meta.gate`=pass ∧ `closing_list` пуст/закрыт ∧ `coverage_gaps` приняты владельцем (`risks-<id>.md`); иначе ship запрещён.
-- Арбитр недоступен/бюджет исчерпан → root разбирает спор поштучно (факты/цитаты), пишет риск, эскалирует. Завис субагент: истёк бюджет шага (`call-mechanics` §6) — один resume по sessionID (не опрос); храни sessionID факт-чека и пары.
-- С 3-го круга нерешённое — `arbiter` поштучно; повторяющиеся ложные — шум, закрывать.
+- Ворота: `redteam` (фаза 8) → `meta` (фаза 6); `meta` fail → ship запрещён; несоответствия → правки → `meta`; повтор → эскалация. SHIP ⟺ `meta.gate`=pass ∧ `closing_list` пуст/закрыт ∧ `coverage_gaps` приняты владельцем (`risks-<id>.md`); иначе ship запрещён.
+- Арбитр недоступен/нет бюджета → root разбирает спор поштучно (факты/цитаты), пишет риск, эскалирует. Завис субагент: истёк бюджет шага (`call-mechanics` §6) — один resume по sessionID (не опрос); храни sessionID факт-чека/пары.
+- С 3-го круга нерешённое — `arbiter` поштучно; повторные ложные — шум, закрывать.
 - Code Mode (`execute`+каталог, `subagent`/прямых инструментов нет): проверь `subagent`; нет — цикл не запускай; итог — «готово; аудит отложен» (ревизия + компенсирующие проверки списком + план прогона, `call-mechanics.md` §8); самопроверка/`ai`-ревью — не аудит.
 
 ПРАВИЛА:
-- Один писатель на workspace — `fix-runner` (средние/крупные)/`general` (вне аудита); root — лишь артефакты. Два писателя — лишь без пересечения файлов даже в разных workspace; пересечение — по файлам (пути + поиск однотипных), не по id.
-- Guard: hook `permission.hook("evaluate")` (`lib/write-guard.ts`), path-root: вне каталога deny; `reports/`, `docs/planning/**/*.md` allow, прочий `docs/**`/source-корни deny; артефакты — корень, `reports/`, `docs/planning/`, `audit-*`; hook перекрывает `edit: allow`; отказ — делегируй (`reference.md`).
-- Параллельные `fix-runner` — лишь в отдельных worktree вне дерева проекта, без пересечения файлов: ветка `fix/<round>-<n>`, сессия — `session_move` (иначе `cd` + абсолютные пути, иначе нельзя). Сведение — по полному hex SHA, проверки на сведённом; пустая дельта ⇒ `not_consolidated`; worktree не удалять до переноса (`root-runbook.md`).
-- Субагенты универсальны; конкретика проекта — в задании. Не поллить; обрыв — та же сессия. «Владелец» = пользователь; публикация — лишь после ship и подтверждения.
+- Один писатель на workspace — `fix-runner` (средн./крупн.)/`general` (вне аудита); root — лишь артефакты. Два писателя — лишь без пересечения файлов даже в разных workspace; пересечение — по файлам (пути + поиск однотипных), не по id.
+- Guard: `permission.hook("evaluate")` (`lib/write-guard.ts`), path-root: вне каталога deny; `reports/`, `docs/planning/**/*.md` allow, прочий `docs/**`/source-корни deny; артефакты — корень, `reports/`, `docs/planning/`, `audit-*`; hook перекрывает `edit: allow`; отказ — делегируй (`reference.md`).
+- Параллельные `fix-runner` — лишь в worktree вне проекта, без пересечения файлов: ветка `fix/<round>-<n>`, сессия — `session_move` (иначе `cd` + абс. пути, иначе нельзя). Сведение — по полному hex SHA, проверки на нём; пустая дельта ⇒ `not_consolidated`; worktree не удалять до переноса (`root-runbook.md`).
+- Субагенты универсальны; конкретика — в задании. Не поллить; обрыв — та же сессия. «Владелец» = пользователь; публикация — лишь после ship и подтверждения.
 - Research brief — не отчёт: evidence (`file:line`/URL) на находку, `not_verified` явно; сырой дамп — вернуть субагенту.
+- Team-задачи: в `team`/`full` каждая делегируемая ветка — Team-задача (`tools.orch_uni.team_task_create`; `team_task_update` — статус/владелец: claim/complete, в `full` complete — с доказательствами; `team_task_list` — обзор); в `light` пропускай.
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
 
+Runtime notes from plugin hooks (session-budget reminders, protocol-guard warnings) are appended as one merged metadata-marked (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"` message on `messages`, not as system-prompt parts: the system prompt, tools and history stay intact for prefix caching, and same-request hooks merge their notes into the one tail message. When a note is appended, the last persisted message before the notes is cloned with an ephemeral `CacheHint` on its last text part (or last content part) so inline-hint providers keep the conversation prefix cached (the host auto cache policy has four breakpoints: `tools` + first/last `system` + tail); a message that already has a cache hint is left unchanged. A legacy host without `messages` falls back to a system part (no metadata, no cache hint).
+
+Prompt-cache surface invariant: tool definitions, registration order, descriptions and input schemas, kit-agent prompts, permissions and configured models, and the `audit-kit` reference are registered once per mode; the same-mode `/uni` or RPC `setMode` does not rebuild the layer, and a real mode switch replaces only the mode layer (Team service, guards, tools) while kit agents, reference and models survive. Follow-up subagents reuse the saved `sessionID` so a new session does not re-send the static prefix cold.
+
 Process documents are read in a fixed order `call-mechanics.md` → `process-ready-loop.md`; on-demand — only on a trigger (`root-runbook.md`: brief, handoff, parallel `fix-runner`, workspace; `instruction-other-session.md`: another project). Do not put a timestamp/random ID at the start of a prompt and do not change the block order between calls: it breaks the prefix cache.
 
 ## Diff-scoped context (PR/range)
```

### `docs/en/migration.md` (M, +7/-4)

```diff
@@ -6,7 +6,8 @@ tags and GitHub Releases point at 0.10.0. Live OpenCode smoke on the final HEAD
 remains outstanding. For HEAD, `bun tools/live-smoke.ts` is available (rc=2 =
 skip); it was not part of the 0.10.0 verification. Everything below is additive
 unless marked otherwise; the default configuration keeps the v0.9 behaviour,
-except `sessionGuard.scope` (default `"slice"`, see below).
+except `sessionGuard.scope` (default `"slice"`, see below) and
+`toolOutputGuard.maxCharsPerSession` (default `2000000`, see Configuration).
 
 ## Configuration
 
@@ -14,9 +15,11 @@ except `sessionGuard.scope` (default `"slice"`, see below).
   `block`/`handoff` register `tool.execute.before`; a host without that hook (or
   with a failing registration) degrades to `note` with one warning, and the note
   says the host cannot block tools. `limits.hardStopEnforced` reports the truth.
-- `toolOutputGuard.maxCharsPerSession` (default `0`, off) and `sessionMode`
-  (`note` default, `stop` opt-in) are independent of `sessionGuard`. `stop` shares
-  the before-hook policy and keeps `orch_uni.*`, `question` and artifact writes
+- `toolOutputGuard.maxCharsPerSession` (default `2000000`; `0` disables) and
+  `sessionMode` (`note` default, `stop` opt-in) are independent of
+  `sessionGuard`. In the default `note` mode one advisory note is queued when the
+  session total crosses the limit and no tool call is blocked. `stop` shares the
+  before-hook policy and keeps `orch_uni.*`, `question` and artifact writes
   available.
 - `toolOutputGuard.headChars` is still `4000`, `maxChars` `20000`,
   `advisoryChars` `50000`; these values are now pinned by literal tests, so a
```

### `docs/en/reference.md` (M, +193/-63)

````diff
@@ -55,7 +55,7 @@ case-insensitive; an invalid value warns and falls back to `"light"`.
 | Kit agents (`agents/<locale>/*.md`)                       | yes                                         | yes                                 | yes               |
 | `audit-kit` reference                                     | yes                                         | yes                                 | yes               |
 | Read-only `orch_uni` tools                                | yes                                         | yes                                 | yes               |
-| Team tools (ten, `orch_uni` namespace)                    | no                                          | yes (Team mode off per root)        | yes (Team mode off per root) |
+| Team tools (ten, `orch_uni` namespace)                    | no                                          | yes (Team mode on for new roots)    | yes (Team mode on for new roots) |
 | `/agents-md`, `/spec`, `/handoff`, `/uni`                 | yes                                         | yes                                 | yes               |
 | Session hygiene (`sessionGuard`, handoff compaction, `toolOutputGuard`, `costGuard`, `auditBudget`, `sessionJournal`) | yes | yes               | yes               |
 | `model` / `agents` / `costPolicy` option overrides        | yes                                         | yes                                 | yes               |
@@ -88,9 +88,11 @@ In `"light"` and `"team"` modes `tools.orch_uni.session_stats` reports
 `protocol: null`; `limits.costPolicy` is present in every mode because the kit
 agents are active everywhere.
 
-Team mode (`"team"` or `"full"`) is still off for a concrete root session
-until its lead calls `tools.orch_uni.team_mode({ enabled: true })`; every
-other Team tool answers `TEAM_DISABLED` until then.
+In `"team"` and `"full"` modes Team mode is enabled by default for new roots
+without a saved selection; the lead can disable or re-enable it per root with
+`tools.orch_uni.team_mode({ enabled })` (set `options.team.defaultEnabled: false`
+to restore per-root opt-in), and while disabled every other Team tool answers
+`TEAM_DISABLED`.
 
 `options.mode` is the configured default. The active mode can be switched at
 runtime without reinstalling the plugin or restarting the server:
@@ -109,11 +111,14 @@ runtime without reinstalling the plugin or restarting the server:
   `rpc.orchestrator.uni.changed` after each effective change and
   `rpc.orchestrator.uni.teamChanged` after successful mutating Team tool calls
   (task create/update, send_message, wait_agent and a `team_mode` write;
-  read-only tools and failed calls emit nothing). The
+  read-only tools and failed calls emit nothing) and whenever a Team member's
+  live activity or queue order changes (subagent start, restart or stop). The
   Desktop GUI part (`./gui-experimental` → `gui/plugin.toml`, capability
   `server-rpc`) adds a `Uni · <mode>` composer pill, a "Plugin mode" row in
   Settings › Plugins and a read-only Team tasks panel; it reads the RPC per
-  workspace directory and follows both events. GUI `Server.RpcAsync` calls are
+  workspace directory and follows both events. The pill menu shows each mode's
+  full description on a second line (wide two-line rows via `renderMenu`, with
+  the host `rows` fallback). GUI `Server.RpcAsync` calls are
   bounded (10 s locally and a 10 s request `timeout`, in seconds), so a hung
   mode/Team RPC resets `loading`/`busy`, shows the unavailable error and keeps
   later reloads and clicks working.
@@ -127,7 +132,23 @@ runtime without reinstalling the plugin or restarting the server:
   the tools); the reference, the kit agents, the event journal and the session
   index stay live. The in-flight turn finishes with the old registrations and
   the next request uses the new mode. Team mode per root
-  (`tools.orch_uni.team_mode`) remains a separate switch.
+  (`tools.orch_uni.team_mode`) remains a separate per-root selection, enabled
+  by default for new roots.
+- Prompt-cache surface: between requests in one mode the prompt-cache surface
+  is invariant — tool definitions, registration order, descriptions and input
+  schemas, kit-agent prompts, permissions, descriptions and configured models,
+  and the `audit-kit` reference are registered once and never mutated by a
+  request. The same-mode `/uni` or RPC `setMode` does not rebuild the mode
+  layer; a real mode switch replaces only the mode layer (Team service, guards,
+  tools) while the kit agents, reference and models survive identical. Dynamic
+  runtime notes are appended as one merged metadata-marked
+  (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"`
+  message, not part of the cached prefix; when a note is appended, the last
+  persisted message before the notes is cloned with an ephemeral `CacheHint`
+  on its last text part (or last content part) so inline-hint providers anchor
+  one of the four host auto-cache breakpoints (`tools` + first/last `system` +
+  tail) on the persisted conversation prefix instead of the transient note (a
+  message that already has a cache hint is left unchanged).
 
 ## Write Guard
 
@@ -540,7 +561,7 @@ answers `{items: [...]}` is never reported as an authoritative empty list.
     "toolInputCharsByTool": { "shell": 4100, "read": 900, "grep": 200 },
     "toolOutputAdvisories": 1, "toolOutputAdvisoryByTool": { "read": 1 },
     "stubReads": 0, "stubReadByTool": {},
-    "sessionOutputStop": false, "sessionOutputBlocked": 0,
+    "sessionOutputStop": false, "sessionOutputBlocked": 0, "sessionOutputNoteWarned": false,
     "blockedTools": 0, "hardStopUnknown": 0,
     "compactionRequests": 0, "estimatePartial": false,
     "persisted": false, "instanceCount": 1, "partial": false,
@@ -552,7 +573,7 @@ answers `{items: [...]}` is never reported as an authoritative empty list.
       "source": "steps", "available": true, "partial": false, "costUsd": 0.1234,
       "tokens": { "input": 250000, "output": 20000, "reasoning": 10000,
                   "cacheRead": 1000000, "cacheWrite": 15000, "total": 1295000 },
-      "cacheHitRate": 0.8, "effectiveUsdPerM": 0.0953,
+      "cacheHitRate": 0.8, "cacheHitRateWarm": 0.9, "effectiveUsdPerM": 0.0953,
       "coldMisses": { "count": 2, "inputTokens": 180000, "costUsd": 0.027 }
     }
   },
@@ -560,7 +581,7 @@ answers `{items: [...]}` is never reported as an authoritative empty list.
               "compactionTransfer": "handoff",
               "hardStopMode": "note", "hardStopEnforced": false, "scope": "slice",
               "maxToolOutputChars": 20000,
-              "maxCharsPerSession": 0, "sessionMode": "note", "advisoryChars": 50000,
+              "maxCharsPerSession": 2000000, "sessionMode": "note", "advisoryChars": 50000,
               "sessionOutputStopEnforced": false,
               "costGuard": { "enabled": true, "coldMissInputTokens": 130000,
                              "coldMissCacheTokens": 20000, "coldMissPromptTokens": 150000,
@@ -587,7 +608,7 @@ answers `{items: [...]}` is never reported as an authoritative empty list.
   "guard": { "available": true, "hooksRegistered": true, "sessionEnabled": true,
              "toolOutputEnabled": true,
              "toolOutputTools": ["shell", "bash", "webfetch", "grep", "websearch"],
-             "toolOutputMaxCharsPerSession": 0,
+             "toolOutputMaxCharsPerSession": 2000000,
              "toolOutputSessionMode": "note",
              "toolOutputAdvisoryChars": 50000,
              "sessionOutputStopEnforced": false,
@@ -654,10 +675,11 @@ encoded form exceeds 400 characters is bounded to a `~`-marked head plus a
 truncated key cannot alias an untruncated one and is not its own encoding. On a reload the
 stored `budgetStop`, `hardStopWarned`, `pendingHardStop`, `compactions`,
 `compactionAttempts`, `compactionRequests`, blocked/unknown counters,
-`sessionOutputStop`/`toolOutputChars`/`sessionOutputBlocked`/`toolOutputAdvisories`/
-`stubReads` and usage are
-merged with max/OR semantics (never added twice) before the first hook of that
-session. The per-tool breakdown and the one-shot note flags stay instance-scoped.
+`sessionOutputStop`/`sessionOutputNoteWarned`/`pendingSessionOutputNote`/
+`toolOutputChars`/`sessionOutputBlocked`/`toolOutputAdvisories`/`stubReads`
+and usage are merged with max/OR semantics (never added twice) before the first
+hook of that session. The per-tool breakdown and the other one-shot note flags
+(advisory, stub-read, cost) stay instance-scoped.
 `persisted` says a stored record was merged, `instanceCount` is the
 number of plugin instances that contributed (the last eight are kept), and
 `partial` means persistence was unavailable or a read/write failed — the
@@ -718,7 +740,8 @@ tool per session), `stubReads` / `stubReadByTool` count `read` calls that opened
 a path this guard capped (by the producing tool), `sessionOutputStop` is the
 sticky flag of a reached `sessionMode: "stop"` budget, and
 `sessionOutputBlocked` counts calls refused because of it (they also increment
-`blockedTools`). `compactions` counts confirmed
+`blockedTools`). `sessionOutputNoteWarned` says the one-shot session-output note
+already fired and is persisted with the session document. `compactions` counts confirmed
 `session.compaction.ended` events only; `compactionAttempts` counts every
 `session.compaction` hook call, so on a host with a dead or absent event stream
 attempts keep growing while `compactions` and `compactionLimitReached` stay put (a
@@ -807,7 +830,13 @@ through such a terminal completion. It costs no extra LLM calls.
 Per-message snapshots are cumulative: the guard keeps a component-wise maximum
 per message key and adds only the growth. A redelivery never double counts, a
 late smaller snapshot never subtracts, and mixing V1 and V2 for one id does not
-double count. `cacheHitRate` is the cache read share of the prompt tokens;
+double count. `cacheHitRate` is the cache read share of the prompt tokens,
+including cold-miss steps; `cacheHitRateWarm` is the same share over steps that
+are not classified as cold misses (`0` when no warm prompt tokens are observed).
+`cacheHitRateWarm` is computed from per-message step snapshots and falls back to
+the lifetime `cacheHitRate` when that breakdown is unavailable — a cumulative
+`source: "session"` snapshot, an empty message window, or an evicted window —
+because the cold split is unknown.
 `effectiveUsdPerM` is the cost per 1M total tokens. Rates are always finite or
 `0`; sums saturate at `Number.MAX_SAFE_INTEGER`.
 
@@ -841,9 +870,19 @@ plus a compaction-event subscription:
 - `session.context` — estimates the prompt (`system + messages + input.tools`,
   when the tools record has the declared object shape; an unknown shape is left
   out and marks `estimatePartial`) and, when it crosses a budget level, adds one
-  short reminder. The reminder is injected **once, when a new level is crossed**,
-  not on every request; within a level the text is stable, so the prefix cache is
-  not broken. Reaching `hardPromptTokens` (default 200k) sets `budgetStop=true`
+  short reminder. Dynamic notes are appended as **one merged metadata-marked
+  (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"`
+  message on `messages`** (one text part per note; same-request hooks merge
+  into it), leaving `system`, tools and history untouched for prefix caching.
+  When appending, the last persisted message before the notes is cloned with an
+  ephemeral `CacheHint` on its last text part (or last content part when there
+  is no text part), so inline-hint providers anchor one of the four host
+  auto-cache breakpoints (`tools` + first/last `system` + tail) on the persisted
+  conversation prefix instead of the transient note; a message that already has
+  a cache hint is left unchanged. Only a legacy host without a `messages` array
+  falls back to a `system` part (no metadata, no cache hint). The reminder is
+  injected **once, when a new level is crossed**, not on every request; within a
+  level the text is stable. Reaching `hardPromptTokens` (default 200k) sets `budgetStop=true`
   and adds one hard note: stop collecting, write handoff/state; with
   `compactionTransfer: "handoff"` the next compaction transfers it into this same
   session, otherwise lossy/new session. `budgetStop` stays sticky until a
@@ -908,8 +947,8 @@ plus a compaction-event subscription:
 
 **Hard slice budget.** `sessionGuard.hardPromptTokens` (default **200k**; `0`
 disables it) sets `counters.budgetStop=true` when
-`estimateTokens(system + messages + tools) >= threshold` and queues one system
-note for the next request. `sessionGuard.scope` (default `"slice"`) decides what
+`estimateTokens(system + messages + tools) >= threshold` and queues one
+transient tail system note for the next request. `sessionGuard.scope` (default `"slice"`) decides what
 the threshold measures: `"slice"` sums `promptTokensLast` over the root session
 and every descendant known to the session index (fed by `session.created`
 events, at most 64 members per aggregation), so the hard note and the
@@ -968,8 +1007,9 @@ picks the behaviour:
 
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
@@ -983,18 +1023,22 @@ host that aborts the call; the guard still writes the block/unknown counters and
 stays fail-open on its own errors.
 
 **Session output budget, advisories and read-backs.**
-`toolOutputGuard.maxCharsPerSession` (default **0**, off; recommended 2–4 million)
-counts every completed tool result — capped, protected or untouched — and queues
-one system note on the next request when the cumulative
-`toolOutputChars >= maxCharsPerSession`. `toolOutputGuard.sessionMode` (default
+`toolOutputGuard.maxCharsPerSession` (default **2,000,000**; `0` disables)
+counts every completed tool result — capped, protected or untouched — in full
+before caps and queues one transient tail system note on the next request when
+the cumulative `toolOutputChars >= maxCharsPerSession`. `toolOutputGuard.sessionMode` (default
 `"note"`) picks the behaviour: `note` only reminds; `stop` also arms the same
 `tool.execute.before` policy as the hard stop, so `shell`, `read`, `execute`,
 `subagent`, MCP/browse and non-artifact writes are refused while `orch_uni.*`,
 `question` and artifact writes stay available for a handoff. `sessionOutputStop`
 is sticky, `sessionOutputBlocked` counts the refusals (they also increment
 `blockedTools`), and `limits.sessionOutputStopEnforced` says whether this host
-could register the hook; without it the mode degrades to the note. The budget is
-opt-in: the default config leaves every tool call allowed.
+could register the hook; without it the mode degrades to the note. The default
+`note` mode leaves every tool call allowed and emits one advisory note once the
+session total is crossed; roots and children have separate session budgets. The
+note is one-shot per session: `sessionOutputNoteWarned` and
+`pendingSessionOutputNote` are persisted, so the flag survives a plugin reload
+and a reload above the threshold cannot re-queue the note.
 
 `toolOutputGuard.advisoryChars` (default **50 000**, `0` off) covers the protected
 tools `read`, `execute` and `subagent`: an output above the threshold queues one
@@ -1007,20 +1051,24 @@ rejected, and a pattern that resolves to a protected or kit tool (`read*`,
 `orch_uni.*`) is refused with a warning. The defaults remain `shell`, `bash`,
 `webfetch`, `grep`, `websearch`; `browse_*` and MCP tools are opt-in through the
 config. This is a v0.10.0 minor change: `grep`/`websearch` now share the 20k
-per-call cap with `shell`/`bash`/`webfetch`, while the session budget stays off
-(`maxCharsPerSession: 0`), `sessionMode` stays `"note"` and the advisory is
-note-only (default 50k) unless configured. When a tool result is capped, its path is remembered (bounded, 128 newest
+per-call cap with `shell`/`bash`/`webfetch`, `sessionMode` stays `"note"` and the
+advisory is note-only (default 50k) unless configured; the session budget default
+is 2,000,000 chars (one advisory note, `0` disables). When a tool result is capped, its path is remembered (bounded, 128 newest
 per session); if a later `read` opens that path, `stubReads` /
 `stubReadByTool` grow and one note says the full output was read back. Detection
 needs the tool input path in the after-hook payload: without it the guard does
 nothing (fail-open, `not_verified` — no path is invented). All of these notes and
 counters are fail-open: a metric or note error increments `errors` and leaves the
 tool result untouched. The per-tool breakdown, advisory one-shots, the 128-path
-window and the one-shot note flags are instance-scoped: a plugin reload starts
-them from zero. The cumulative `toolOutputChars` and the sticky
+window and the other instance-scoped note flags are instance-scoped: a plugin
+reload starts them from zero. The cumulative `toolOutputChars`, the sticky
 `sessionOutputStop` (plus `sessionOutputBlocked`, `toolOutputAdvisories`,
-`stubReads`) are persisted with the session document and survive a reload; a
-legacy `v1` document marks the counters `partial` because that subset is absent.
+`stubReads`) and the session-output note's one-shot flags
+(`sessionOutputNoteWarned`/`pendingSessionOutputNote`) are persisted with the
+session document and survive a reload: the note fires once per session, and a
+reload above the threshold cannot re-queue it (a note queued before the reload
+is delivered once on the next request). A legacy `v1` document marks the
+counters `partial` because that subset is absent.
 
 **Auto-compaction.** `sessionGuard.autoCompact` (default `false`, opt-in)
 requests one host compaction via `ctx.session.compact({ sessionID })` when the
@@ -1094,13 +1142,17 @@ other 2.x hosts were not checked.
 **Persisted counters.** `budgetStop`, `hardStopWarned`, `pendingHardStop`,
 `compactions`, `compactionAttempts`, `compactionRequests`, the auto-compaction
 flag, blocked/unknown counters, the session-output subset
-(`sessionOutputStop`, `toolOutputChars`, `sessionOutputBlocked`,
-`toolOutputAdvisories`, `stubReads`) and the usage aggregate (with the last 64
+(`sessionOutputStop`, `sessionOutputNoteWarned`, `pendingSessionOutputNote`,
+`toolOutputChars`, `sessionOutputBlocked`, `toolOutputAdvisories`, `stubReads`)
+and the usage aggregate (with the last 64
 message snapshots for reload deduplication) are stored per session (document
 `v2`; a `v1` document still loads but marks the output subset `partial`). A
 repeat setup or a
 later process merges the document with max/OR — a reload cannot reset
-`budgetStop` or `sessionOutputStop`, nor double count a repeated message. The
+`budgetStop` or `sessionOutputStop`, re-queue the one-shot session-output note,
+nor double count a repeated message. The session-output subset (including the
+note flags) merges unconditionally by max/OR, not gated by `budgetEpoch`; a
+handoff reset clears only the prompt-budget stop flags. The
 hard-stop flag triple is the exception: it is stored with `budgetEpoch`; a
 document with a **higher** epoch wins outright (a reset after a confirmed
 handoff compaction survives a reload), equal epochs merge with OR, and an older
@@ -1139,7 +1191,7 @@ part can be disabled with its `enabled` flag:
           "enabled": true,
           "maxChars": 20000,
           "headChars": 4000,
-          "maxCharsPerSession": 0,
+          "maxCharsPerSession": 2000000,
           "sessionMode": "note",
           "advisoryChars": 50000,
           "tools": ["shell", "bash", "webfetch", "grep", "websearch"],
@@ -1167,7 +1219,8 @@ part can be disabled with its `enabled` flag:
 ```
 
 The **event journal** (`options.sessionJournal`) is a separate, fail-open
-persistence of protocol facts: `reminder` (after a real system-prompt push),
+persistence of protocol facts: `reminder` (after a real note delivery, not a
+system-prompt change),
 `compaction` (confirmed or failed, after deduplication), `command` (a slash command
 ran), `validation` (the validator returned) and `cost-note` (the one-shot
 cold-cache note: `coldMisses`, `coldMissInputTokens`, `coldMissCostMicroUsd`). It
@@ -1206,7 +1259,7 @@ prompts.
 
 **Soft runtime budget.** `options.auditBudget` counts `tool.execute.after` events
 for the configured agents and, at `softToolCalls` (default **150**), queues one
-system note for the next context request: "stop collecting, mark `not_verified`,
+transient tail system note for the next context request: "stop collecting, mark `not_verified`,
 submit the SGR". It is delivered once per session, needs no compaction and works
 even with `sessionGuard.enabled = false`; it never blocks a tool call and never
 changes the result shape. Configuration: `{ "enabled": true, "softToolCalls": 150,
@@ -1221,7 +1274,7 @@ back to the default with a warning.
 "coldMissInputTokens": 130000, "coldMissCacheTokens": 20000,
 "coldMissPromptTokens": 150000, "maxColdMisses": 3, "maxColdCostUsd": 0.05 }`)
 classifies a cold miss by the rule above and, on reaching `maxColdMisses` or
-`maxColdCostUsd`, queues one system note for the next `session.context`: "Cold
+`maxColdCostUsd`, queues one transient tail system note for the next `session.context`: "Cold
 cache on a large prompt. Close the slice via handoff/state and start a new
 session; do not replay the whole history." Before delivery the trigger is
 re-checked against the current `coldMisses`: a cold→warm transition drops the
@@ -1246,7 +1299,7 @@ model it asked for. Default:
 `counters.toolCalls`, `counters.requests`, `counters.toolCallsByTool`,
 `counters.promptTokensMax` (plus `reminders` and per-tool capped outputs) and
 `counters.usage` (`source`, `available`, `costUsd`, `tokens`, `cacheHitRate`,
-`effectiveUsdPerM`, `coldMisses`). `tools.orch_uni.validate_report` gives the
+`cacheHitRateWarm`, `effectiveUsdPerM`, `coldMisses`). `tools.orch_uni.validate_report` gives the
 report's `valid` share and its findings. The target: a median of ≤150 tool calls
 for `empiric`/`invariant` **without a drop in the valid share or the findings
 count**. Compare cohorts from before and after the change (same project, same
@@ -1276,7 +1329,13 @@ maxArtifactEntries: 500 }`.
   `orchestrator.uni`; only counters and booleans are stored, never paths.
 - When a root turn ends with source writes but no `audit+fix` (strict by
   default; `requirePair: false` accepts `audit`), one warning is queued and
-  injected into the root's **next context** as a system part, once per root. A
+  injected into the root's **next context** as one merged metadata-marked
+  (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"`
+  message on `messages`, once per root (same-request notes merge into it; the
+  `system` parts stay untouched for prefix caching and the last persisted
+  message before the notes receives an ephemeral `CacheHint` so inline-hint
+  providers keep the conversation prefix cached — a legacy host without
+  `messages` falls back to a `system` part without metadata or cache hint). A
   condition that disappears before delivery is dropped.
 - The artifact gate runs on a root idle/terminal when the root has writes or
   audit activity: it shallowly checks `handoff-*.md`/`state.md` in the location
@@ -1325,29 +1384,70 @@ maxArtifactEntries: 500 }`.
 
 The Team core runs in `"team"` and `"full"` modes. A Team is the live session
 tree of its root Session: the root is the lead, every indexed descendant is a
-member (`tools.orch_uni.list_agents`). Team mode is a per-root opt-in selection
-saved in the ledger (`tools.orch_uni.team_mode`, lead only); descendants follow
-the live root; with Team mode off every other Team tool answers
-`TEAM_DISABLED`. The core adds no system-prompt text, so the prefix cache stays
-stable; dynamic facts arrive only in tool results and peer messages.
+member (`tools.orch_uni.list_agents`). Team mode is a per-root selection saved
+in the ledger (`tools.orch_uni.team_mode`, lead only), enabled by default for
+new roots in these modes (`options.team.defaultEnabled: false` restores
+opt-in); descendants follow the live root; while disabled every other Team tool
+answers `TEAM_DISABLED`. The core adds no system-prompt text, so the prefix
+cache stays stable; dynamic facts arrive only in tool results and peer messages.
 
 The Desktop GUI part shows the same board in a read-only **Team tasks** panel
 fed by the `getTeam` RPC: up to the first 100 tasks plus the total, with status,
-owner, blockers, readiness, lease expiry, evidence, members and coordination
-telemetry. `available: false` means Team is not part of the active mode (for
+owner, blockers, readiness, lease expiry, evidence, members (each carries
+`name`, `sessionID`, `role`, `agent`, `current`, the live `active` flag,
+`lastActiveAt` and `title` — the session title, empty when unavailable) and
+coordination telemetry. Member activity is in-memory only:
+working session events (`session.execution.started`, `session.step.started`,
+`session.step.streamed`) set `active`; an explicit restart (`session.execution.started`)
+or an inactive → active transition updates `lastActiveAt` monotonically and
+moves the member to the front of the queue, while a repeated step of an
+already active member is a no-op. Terminal/idle events
+(`session.execution.succeeded`, `session.execution.failed`,
+`session.execution.interrupted`, `session.idle`, `session.deleted`) clear
+`active`; the tracked map is bounded (512 sessions, oldest evicted; cleared on
+cleanup). `boardSnapshot` sorts members by `lastActiveAt` descending (stable
+ties keep the original order); activity tracking never writes the ledger.
+`available: false` means Team is not part of the active mode (for
 example `light`), while `enabled: false` means Team mode is off for the root
-(tasks and total are not read then; counts, telemetry and members stay from the
-snapshot and the panel shows the enable hint). An active Team layer without
-plugin storage answers `team_error` (`team service is unavailable: plugin
-storage is missing`) instead of a board. The panel refreshes after successful
-mutating Team tool calls through `rpc.orchestrator.uni.teamChanged` and on mode
-changes; it never mutates the ledger.
+(explicitly disabled or `options.team.defaultEnabled: false`; tasks and total
+are not read then, counts, telemetry and members stay from the snapshot and the
+panel shows the enable hint). An active Team layer without plugin storage
+answers `team_error` (`team service is unavailable: plugin storage is missing`)
+instead of a board. The panel opens with a single row of four coordination
+telemetry pills (`Collisions`, `Reclaims`, `Wakes`, `Duplicates` with their
+values; non-zero values use danger/warning/accent tones and zero is green) and
+the Refresh button at the right edge.
+Below it, a `surface-1` tasks table card shows `Tasks: N`, column headers
+(`ID`, `Task`, `Owner`, `Status`) and rows sorted stably by status
+(`in_progress`, `pending`, `completed`, `deleted`) with id, subject, owner or
+`unassigned`, and status; the row tooltip carries the description, owner,
+revision, write scopes, flags (`ready`, `lease expired`, `evidence required`),
+blockers and evidence. The hover tooltip stays on list rows. Clicking a task
+row opens the task card in place of the list: it shows the task title, status,
+the full subject and description (selectable, in a bounded vertical scroll),
+owner, revision, update time, flags, `blockedBy`, `writeScopes` and `evidence`,
+with a `Back to tasks` button. The selected task id is in memory per panel
+session, survives live refreshes of the board and resets to the list when the
+task disappears. An empty board shows `Tasks: 0` and `No tasks yet`. The
+members table card shows `Members: N`, the working-agents indicator when any
+member is active, column headers (`Mark`, `Session`, `Last active`, `Status`)
+and rows with active marker `●`/idle `○`, the session title (or the member
+name when the title is unavailable), last activity formatted
+locally as `DD.MM.YYYY HH:mm` (`—` when unknown) and `working`/`queued` status,
+sorted by `lastActiveAt` descending. Both lists preview the first 10 rows; with
+more rows a `Show N more` / `Collapse` ghost button expands or collapses the
+rest in memory (no extra RPC). Clicking a member opens its session through the
+host `Tabs.Open({ sessionId })` service (fail-open). Task counts keep counting
+Team tasks only, never agents. The panel refreshes after
+successful mutating Team tool calls through `rpc.orchestrator.uni.teamChanged`,
+on member activity/order changes and on mode changes; it never mutates the
+ledger.
 
 ### Team tools
 
 - `tools.orch_uni.team_mode` — read or set the per-root selection (`{ enabled }`,
-  lead only; `options.team.defaultEnabled` covers new roots without a saved
-  selection).
+  lead only; enabled by default for new roots in team/full modes,
+  `options.team.defaultEnabled: false` restores opt-in).
 - `tools.orch_uni.team_task_create`, `tools.orch_uni.team_task_list`,
   `tools.orch_uni.team_task_get`, `tools.orch_uni.team_task_update` — the shared
   compare-and-set task board. Tasks are whole snapshots with a monotonic
@@ -1383,6 +1483,34 @@ never block a claim and are not a lock or a sandbox. When the task or the policy
 `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` or `diff:<ref>`;
 otherwise it answers `TEAM_EVIDENCE_REQUIRED`.
 
+**Team task protocol (team/full).** In `team` and `full` modes the root
+orchestrator explicitly tracks every delegated workstream as a Team task: it
+creates the task with `tools.orch_uni.team_task_create`, assigns/claims and
+completes it with `tools.orch_uni.team_task_update` (`full` requires evidence
+on `complete`, `team` keeps it optional), reviews the board with
+`tools.orch_uni.team_task_list`/`tools.orch_uni.team_task_get`, and keeps
+statuses current as ownership or state changes. In `light` no Team tasks are
+required and no Team tools are available. Explicit tasks are the audited work
+items. In addition, when Team mode is enabled the Team service event loop
+auto-creates bookkeeping mirrors from host session events (not automatic task creation from
+`subagent` calls by the orchestrator): a main task for the root
+session (`session.execution.started`, subject from the session title or
+`Main task`, internal `origin: "main"`) and one task per delegated child
+session (`session.execution.started` creates it `in_progress` with the session
+title or agent, `session.idle`/`session.execution.succeeded` marks it
+`completed`, `session.renamed` updates its subject, `session.deleted`
+tombstones it). `rpc.opencode.goal.changed` from the built-in `/goal` plugin
+mirrors the goal objective and status into the main task: `complete` →
+`completed`, `active` → `in_progress` (reopening a completed task), `paused`
+leaves status and lease unchanged, an objective edit updates subject and
+description, and clearing the goal (`goal: null`) leaves the main task in
+place. Only events are observed, so a goal set before this plugin loaded is not
+read. Auto tasks carry internal `origin` (`"main"` | `"session"`) and
+`sessionID` snapshot fields (decoded leniently, never exposed in tools or the
+board), have `evidenceRequired: false`, are written directly to the ledger (no
+evidence gate) and are skipped when `maxTasks` is reached; explicit tasks
+remain the audited work items.
+
 ### Team state and durability
 
 - One append-only ledger per root in plugin storage, key
@@ -1423,7 +1551,8 @@ otherwise it answers `TEAM_EVIDENCE_REQUIRED`.
   committed mutation the block is mirrored into root session metadata under
   `orchestrator.uni.team` (bounded, fail-open, merged with existing metadata);
   the ledger stays authoritative and `tools.orch_uni.team_stats` reads it.
-- Team options (`options.team`): `defaultEnabled`, `maxTasks`, `leaseMs`,
+- Team options (`options.team`): `defaultEnabled` (default `true`; `false`
+  restores per-root opt-in), `maxTasks`, `leaseMs`,
   `maxMessageBytes`, `maxPendingMessagesPerMember`, `maxMessagesKept`,
   `waitDefaultMs`, `waitMaxMs`, `requireEvidence`, `writerTtlMs`, `maxLogEvents`.
   Invalid values warn with the option path and fall back to the default.
@@ -1543,6 +1672,7 @@ overriding the plugin-provided definitions.
   same module; the singleton setup (location directory + plugin id) makes a
   double load harmless — the second caller shares the first registrations.
 - Ships only the files listed in `package.json#files`: `index.ts`, `lib/`,
-  `gui/`, `schemas/`, `agents/`, `docs/`, `README.md`, `README.ru.md`, `LICENSE`.
+  `gui/`, `schemas/`, `agents/`, `docs/en`, `docs/ru`, `tools/diff-context.ts`,
+  `README.md`, `README.ru.md`, `LICENSE`.
 
 <p align="right">(<a href="../../README.md">back to README</a>)</p>
````

### `docs/en/session-discipline.md` (M, +22/-9)

```diff
@@ -96,10 +96,13 @@ the number of small steps.
   never changed.
 - `read`, `write`, `edit` and the kit's own tools are not capped: they have their
   own contract, and losing content breaks the work.
-- The **session output budget** (`toolOutputGuard.maxCharsPerSession`, default 0
-  = off) counts every completed tool result. `sessionMode: "note"` queues one
-  note; `"stop"` also refuses expensive tools until the slice is closed. The

```

[... diff truncated at --max-bytes ...]

## not_verified
- caller search truncated at 24 symbols (changed files: 64)
- caller hits capped for 5 symbol(s): `PLUGIN_ID`, `AGENTS_DIRECTORY`, `commands`, `protocol-guard`, `runtime`
- related tests capped at 5 for 2 file(s): `gui/locales/en.json`, `lib/session-budget.ts`
- `docs/en/session-discipline.md`: 3123 byte(s) of the diff omitted by --max-bytes (220000)
- diff not embedded for 55 file(s) after the byte cap: `docs/planning/cache-ab-2026-12-21.md`, `docs/planning/cache-round2-2026-12-22.json`, `docs/planning/cache-round2-2026-12-22.md`, `docs/planning/handoff-2026-12-21.md`, `docs/planning/handoff-2026-12-22.md`, `docs/planning/plan-prompt-cache-2026-12-21.md`, `docs/planning/plan-tool-description-diet-2026-12-22.md`, `docs/ru/call-mechanics.md`, `docs/ru/context-efficiency.md`, `docs/ru/migration.md`, `docs/ru/reference.md`, `docs/ru/session-discipline.md`, `gui/init.js`, `gui/locales/en.json`, `gui/locales/ru.json`, `index.ts`, `lib/cache-metrics.ts`, `lib/commands.ts`, `lib/context-notes.ts`, `lib/mode-rpc.ts`, `lib/protocol-guard.ts`, `lib/protocol-guard/runtime.ts`, `lib/session-budget-compaction.ts`, `lib/session-budget-hooks.ts`, `lib/session-budget-options.ts`, `lib/session-budget-persist.ts`, `lib/session-budget-state.ts`, `lib/session-budget-store.ts`, `lib/session-budget.ts`, `lib/team/board.ts`, `lib/team/options.ts`, `lib/team/service.ts`, `lib/team/tools.ts`, `lib/team/types.ts`, `lib/team/ui-board.ts`, `lib/tools/catalog.ts`, `lib/tools/register.ts`, `reports/case-cache-notes.md`, `reports/context-8a7b6a2c6328-dada79d53421.md`, `reports/research-cache-levers-2026-12-22.md`, `reports/risks-cache-notes.md`, `reports/summary-cache-notes.md`, `state.md`, `test/consistency.test.ts`, `test/plugin-mode.test.ts`, `test/plugin.test.ts`, `test/prompt-budget.test.ts`, `test/protocol-guard.test.ts`, `test/session-budget-options.test.ts`, `test/session-budget-persist.test.ts`, `test/session-budget.test.ts`, `test/team-options.test.ts`, `test/team-service.test.ts`, `tools/live-cache-smoke.ts`, `tools/live-mode-smoke.ts`
