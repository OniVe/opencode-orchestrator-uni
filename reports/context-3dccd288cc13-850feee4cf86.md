# Diff-scoped audit context

Tool: tools/diff-context.ts
Format: diff-context/v1
Repo: opencode-orchestrator-uni
Base: 3dccd288cc138312a919f69b2c0ad1fe9a599e87
Head: 850feee4cf868b9eaa8de924bb260d573c71b021
Range: 3dccd288cc138312a919f69b2c0ad1fe9a599e87..850feee4cf868b9eaa8de924bb260d573c71b021
Changed: 34 file(s) (A 2, M 32); lines +2665/-1783
Diff: 27 file(s) embedded, 219977 byte(s); limits max-files=80, max-bytes=220000
Truncated: yes (see not_verified)
Scope: committed range only; working tree and untracked files are ignored
Notice: hunks are a partial post-image with context, not the full file.
Notice: changed files are the source of truth; open the changed file when in doubt.
Notice: do not infer "diff stale" from a single hunk.

## Changed files
- M `README.md` (+9/-9)
- M `README.ru.md` (+9/-9)
- M `docs/en/context-efficiency.md` (+1/-1)
- M `docs/en/reference.md` (+77/-61)
- M `docs/ru/context-efficiency.md` (+1/-1)
- M `docs/ru/reference.md` (+82/-64)
- M `gui/init.js` (+129/-72)
- M `gui/locales/en.json` (+7/-7)
- M `gui/locales/ru.json` (+7/-7)
- M `index.ts` (+120/-103)
- M `lib/commands.ts` (+19/-19)
- M `lib/mode-controller.ts` (+27/-316)
- M `lib/mode-rpc.ts` (+59/-13)
- M `lib/plugin-mode.ts` (+40/-31)
- M `lib/protocol-guard/runtime.ts` (+18/-31)
- M `lib/protocol-guard/state.ts` (+31/-1)
- M `lib/protocol-guard/writes.ts` (+45/-0)
- A `lib/session-mode.ts` (+313/-0)
- M `lib/team/options.ts` (+11/-0)
- M `lib/team/service.ts` (+62/-2)
- M `lib/team/types.ts` (+1/-0)
- M `lib/team/ui-board.ts` (+11/-0)
- A `lib/tool-visibility.ts` (+45/-0)
- M `lib/tools/session-index.ts` (+6/-0)
- M `lib/write-guard.ts` (+25/-6)
- M `test/consistency.test.ts` (+1/-1)
- M `test/plugin-mode.test.ts` (+556/-684)
- M `test/plugin.test.ts` (+540/-253)
- M `test/protocol-guard.test.ts` (+60/-0)
- M `test/team-options.test.ts` (+10/-1)
- M `test/team-service.test.ts` (+79/-0)
- M `test/team-tools.test.ts` (+13/-0)
- M `test/write-guard.test.ts` (+43/-0)
- M `tools/live-mode-smoke.ts` (+208/-91)

## Repo map (head)
- `.github/` — 4 file(s)
- `agents/` — 18 file(s)
- `docs/` — 38 file(s)
- `eval/` — 225 file(s)
- `gui/` — 4 file(s)
- `lab/` — 37 file(s)
- `lib/` — 70 file(s)
- `reports/` — 56 file(s)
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
- `docs/en/context-efficiency.md` → none
- `docs/en/reference.md` → none
- `docs/ru/context-efficiency.md` → none
- `docs/ru/reference.md` → none
- `gui/init.js` → none
- `gui/locales/en.json` → `eval/cases/event-journal-clean/event-journal.test.ts`, `eval/cases/event-journal/event-journal.test.ts`, `test/consistency.test.ts`, `test/event-journal.test.ts`, `test/hardening-r1.test.ts`
- `gui/locales/ru.json` → `test/release-truth.test.ts`
- `index.ts` → none
- `lib/commands.ts` → none
- `lib/mode-controller.ts` → none
- `lib/mode-rpc.ts` → none
- `lib/plugin-mode.ts` → `test/plugin-mode.test.ts`
- `lib/protocol-guard/runtime.ts` → none
- `lib/protocol-guard/state.ts` → `test/session-budget-state.test.ts`
- `lib/protocol-guard/writes.ts` → none
- `lib/session-mode.ts` → none
- `lib/team/options.ts` → `test/plugin-options.test.ts`, `test/session-budget-options.test.ts`, `test/team-options.test.ts`
- `lib/team/service.ts` → `test/team-service.test.ts`
- `lib/team/types.ts` → none
- `lib/team/ui-board.ts` → none
- `lib/tool-visibility.ts` → none
- `lib/tools/session-index.ts` → none
- `lib/write-guard.ts` → `test/write-guard.test.ts`
- `test/consistency.test.ts` → `test/consistency.test.ts`
- `test/plugin-mode.test.ts` → `test/plugin-mode.test.ts`
- `test/plugin.test.ts` → `test/plugin.test.ts`
- `test/protocol-guard.test.ts` → `test/protocol-guard.test.ts`
- `test/team-options.test.ts` → `test/team-options.test.ts`
- `test/team-service.test.ts` → `test/team-service.test.ts`
- `test/team-tools.test.ts` → `test/team-tools.test.ts`
- `test/write-guard.test.ts` → `test/write-guard.test.ts`
- `tools/live-mode-smoke.ts` → none

## Callers
Search: exported names + file stem (generic names skipped); code files only; changed files excluded; ≤6 hits/symbol, ≤8 files/symbol.
### `README.md`
- (non-code file)
### `README.ru.md`
- (non-code file)
### `docs/en/context-efficiency.md`
- (non-code file)
### `docs/en/reference.md`
- (non-code file)
### `docs/ru/context-efficiency.md`
- (non-code file)
### `docs/ru/reference.md`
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
- `AGENTS_DIRECTORY` → `test/prompt-budget.test.ts:12` — import { AGENTS_DIRECTORY } from "../index"
- `AGENTS_DIRECTORY` → `test/prompt-budget.test.ts:19` — const KIT_ROOT = path.resolve(AGENTS_DIRECTORY, "..")
- `AGENTS_DIRECTORY` → `test/schemas.test.ts:15` — import { AGENTS_DIRECTORY, SUPPORTED_LOCALES } from "../index"
- `AGENTS_DIRECTORY` → `test/schemas.test.ts:162` — const markdown = await readFile(path.join(AGENTS_DIRECTORY, file), "utf8")
- `AGENTS_DIRECTORY` → `test/schemas.test.ts:342` — const markdown = await readFile(path.join(AGENTS_DIRECTORY, locale, "context-lint.md"), "utf8")
- `AGENTS_DIRECTORY` → `test/support/locales.ts:13` — import { AGENTS_DIRECTORY, DOCS_DIRECTORY, type Locale } from "../../index"
- `DOCS_DIRECTORY` → `test/support/locales.ts:13` — import { AGENTS_DIRECTORY, DOCS_DIRECTORY, type Locale } from "../../index"
- `DOCS_DIRECTORY` → `test/support/locales.ts:36` — return localeFiles(DOCS_DIRECTORY, locale)
- `DOCS_DIRECTORY` → `test/translation.test.ts:11` — import { AGENTS_DIRECTORY, DOCS_DIRECTORY, type Locale, SUPPORTED_LOCALES } from "../index"
- `DOCS_DIRECTORY` → `test/translation.test.ts:85` — const issues = await fileIssues(DOCS_DIRECTORY, locale, name)
- `DOCS_DIRECTORY` → `test/translation.test.ts:104` — const russian = await readLocaleFile(DOCS_DIRECTORY, REFERENCE_LOCALE, "reference.md")
- `DOCS_DIRECTORY` → `test/translation.test.ts:105` — const english = await readLocaleFile(DOCS_DIRECTORY, "en", "reference.md")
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
### `lib/mode-controller.ts`
- (no callers found for extracted symbols)
### `lib/mode-rpc.ts`
- (no callers found for extracted symbols)
### `lib/plugin-mode.ts`
- `PluginMode` → `eval/sandbox.ts:76` — export type SandboxPluginMode = "full" | "light"
- `PluginMode` → `eval/sandbox.ts:81` — readonly options: { readonly mode: SandboxPluginMode }
- `PluginMode` → `eval/sandbox.ts:88` — readonly pluginMode?: SandboxPluginMode
### `lib/protocol-guard/runtime.ts`
- `runtime` → `lib/cache-metrics.ts:5` — * Leaf module: no runtime imports, no host types. The cold-miss rule mirrors
- `runtime` → `lib/context-notes.ts:2` — * context-notes — cache-friendly delivery of dynamic runtime notes.
- `runtime` → `lib/protocol-guard.ts:46` — export { createProtocolGuard } from "./protocol-guard/runtime"
- `runtime` → `lib/session-budget-compaction.ts:127` — /** `ctx.event.subscribe` is optional at runtime even though the type declares it. */
- `runtime` → `lib/session-budget-contract.ts:2` — * session-budget-contract — the public runtime contract of the session guard
- `runtime` → `lib/session-budget-contract.ts:172` — readonly runtime: SessionBudgetRuntime
- `createProtocolGuard` → `lib/protocol-guard.ts:46` — export { createProtocolGuard } from "./protocol-guard/runtime"
- `createProtocolGuard` → `test/hardening-r1.test.ts:22` — import { createProtocolGuard, DEFAULT_PROTOCOL_GUARD } from "../lib/protocol-guard"
- `createProtocolGuard` → `test/hardening-r1.test.ts:855` — const guard = await createProtocolGuard(context, DEFAULT_PROTOCOL_GUARD, "en", () => {}, {
- `createProtocolGuard` → `test/import-graph.test.ts:104` — "createProtocolGuard",
### `lib/protocol-guard/state.ts`
- `ProtocolGuardRuntime` → `test/import-graph.test.ts:110` — "ProtocolGuardRuntime",
- `ProtocolSnapshot` → `lib/protocol-guard/persist.ts:9` — import { bounded, metadataSignature, type ProtocolSnapshot, type RootState } from "./state"
- `ProtocolSnapshot` → `lib/protocol-guard/persist.ts:52` — ): Promise<ProtocolSnapshot | undefined> {
### `lib/protocol-guard/writes.ts`
- (no symbols extracted)
### `lib/session-mode.ts`
- (no symbols extracted)
### `lib/team/options.ts`
- (no symbols extracted)
### `lib/team/service.ts`
- (no symbols extracted)
### `lib/team/types.ts`
- (no symbols extracted)
### `lib/team/ui-board.ts`
- (no symbols extracted)
### `lib/tool-visibility.ts`
- (no symbols extracted)
### `lib/tools/session-index.ts`
- (no symbols extracted)
### `lib/write-guard.ts`
- (no symbols extracted)
### `test/consistency.test.ts`
- (no symbols extracted)
### `test/plugin-mode.test.ts`
- (no symbols extracted)
### `test/plugin.test.ts`
- (no symbols extracted)
### `test/protocol-guard.test.ts`
- (no symbols extracted)
### `test/team-options.test.ts`
- (no symbols extracted)
### `test/team-service.test.ts`
- (no symbols extracted)
### `test/team-tools.test.ts`
- (no symbols extracted)
### `test/write-guard.test.ts`
- (no symbols extracted)
### `tools/live-mode-smoke.ts`
- (no symbols extracted)

## Diff hunks (unified=3)

### `README.md` (M, +9/-9)

````diff
@@ -50,7 +50,7 @@ Open a session in your project and ask for a small slice, for example:
 
 > `Audit src/duration.ts: reproduce the parseDuration("1h30m") bug, fix it, and prove closure.`
 
-Expect minutes to tens of minutes per slice; start small. You can switch profiles at runtime without reinstalling: type `/uni` in a session or use the `Uni · <mode>` pill in OpenCode Desktop (see [Modes](#modes)). The choice is stored per workspace directory; `/uni reset` returns to `options.mode`.
+Expect minutes to tens of minutes per slice; start small. You can switch profiles at runtime without reinstalling: type `/uni` in a session or use the `Uni · <mode>` pill in OpenCode Desktop (see [Modes](#modes)). The mode is per session: switching one session does not affect others, a new root session starts from `options.mode`, and child sessions inherit their root; `/uni reset` returns this session to `options.mode`.
 
 Requirements:
 
@@ -63,13 +63,13 @@ Requirements:
 
 | Mode | What it adds |
 | --- | --- |
-| `light` (default) | The orchestrator kit: `orchestrator`, audit subagents, `fix-runner`, read-only `orch_uni` tools, commands and session hygiene. `light` skips Team tasks and has no Team tools. |
+| `light` (default) | The orchestrator kit: `orchestrator`, audit subagents, `fix-runner`, read-only `orch_uni` tools, commands and session hygiene. `light` skips Team tasks; Team tools are hidden from the model and refuse direct calls. |
 | `team` | Adds the Team core: shared durable task board, peer inbox, leases and ten Team tools. Evidence on completion is optional (`options.team.requireEvidence` defaults to `false`). |
 | `full` | Adds the write guard, the protocol guard and the evidence gate: completing an explicit Team task requires evidence by default (`requireEvidence` defaults to `true`). |
 
-Every mode registers the same kit agents, the `audit-kit` reference, core read-only tools, commands, session hygiene and model/locale/cost-policy options. `options.mode` is the configured default. An explicit `/uni` or Desktop choice is saved per workspace directory and wins; `/uni reset` removes it. Switching profiles rebuilds the mode layer (Team service, guards, tools) for the next request without restarting the server or reinstalling the plugin; an in-flight turn finishes with the previous layer. Team mode itself is a separate per-root switch (`team_mode`), on by default for new roots in `team`/`full`.
+Every location registers one static superset layer: the same kit agents, the `audit-kit` reference, core read-only tools, Team tools, commands, session hygiene, guards and model/locale/cost-policy options. `options.mode` is the default for each new root session. An explicit `/uni` or Desktop choice is stored on the root session (`orchestrator.uni/plugin-mode/v2/session/<rootSessionID>`) and inherited by its children; `/uni reset` removes it and returns the session to `options.mode`. Switching one session never rebuilds the layer or changes another session: tools, Team service, write/protocol guards and the evidence gate resolve the effective mode of the session/root per request, tool call and permission event. Legacy per-workspace `v1` keys are ignored. Team mode itself is a separate per-root switch (`team_mode`), on by default for new roots in `team`/`full`.
 
-In OpenCode Desktop the same mode also appears in Settings › Plugins as a **Plugin mode** row with a segmented `light | team | full` control, a restore-default button and the mode source (`options.mode` or explicit `/uni` choice). The composer pill `Uni · <mode>` opens a popover with a full two-line description of each mode, marks the current one and offers restoring the default mode. Desktop GUI plugins are experimental (OpenCode Desktop 2.6.6); Desktop asks once to enable the plugin and confirm its capability.
+In OpenCode Desktop the same per-session mode also appears in Settings › Plugins as a **Plugin mode** row with a segmented `light | team | full` control, a restore-default button and the mode source (`options.mode` or explicit `/uni` choice); without an open session it shows an "Open a session…" hint. The composer pill `Uni · <mode>` opens a popover with a full two-line description of each mode, marks the current one and offers restoring the default mode; the GUI caches state per session and follows `changed` events by `sessionID`. Desktop GUI plugins are experimental (OpenCode Desktop 2.6.6); Desktop asks once to enable the plugin and confirm its capability.
 
 ## What you get
 
@@ -90,7 +90,7 @@ All agents ship without a model (configure one or inherit the session model). 
 **Tools** live under the `orch_uni` namespace:
 
 - Core, every mode: `tools.orch_uni.validate_report` (SGR schema validation), `context_lint` (deterministic checks for `AGENTS.md`/`SPEC.md`/`CLAUDE.md`), `snapshot` (directory hash), `sessions` (child-session stats), `session_stats` (protocol counters and limits), plus `list_tools` for discovery.
-- Team, in `team`/`full`: `team_mode`, `team_task_create`, `team_task_get`, `team_task_update`, `team_task_list`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`, `team_stats`.
+- Team, in `team`/`full` (registered always, hidden and refused in `light`): `team_mode`, `team_task_create`, `team_task_get`, `team_task_update`, `team_task_list`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`, `team_stats`.
 
 **Commands** run workflow prompts in the current session rather than writing files themselves (the exception is `/uni`, which switches the server mode directly):
 
@@ -99,7 +99,7 @@ All agents ship without a model (configure one or inherit the session model). 
 | `/agents-md` | Draft or audit `AGENTS.md`: token-efficiency template, `context_lint`, `context-lint`, approval before writing |
 | `/spec` | Draft or audit `SPEC.md`: brief, clarifying questions, EARS/acceptance criteria/traceability, approval before writing |
 | `/handoff` | Close a slice with session and working-tree facts; writes `docs/planning/handoff-<YYYY-MM-DD>.md` and suggests starting the next slice in a new session |
-| `/uni` | Show or switch the runtime mode: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset` |
+| `/uni` | Show or switch this session's mode: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset` |
 
 In `full`, the write guard denies `edit` to the orchestrator and only allows artifact paths inside the session directory (`reports/`, `docs/planning/**/*.md`, `audit-*`, root artifacts such as `state.md`, `handoff-*`, `risks-*`). Known source roots (`src`, `lib`, `test`, `agents`, `tools`, …) stay denied.
 
@@ -107,9 +107,9 @@ In `full`, the write guard denies `edit` to the orchestrator and only allows art
 
 Team is the live session tree of a root: the root is the lead and indexed descendants are members. Its state is an append-only ledger per root in plugin storage, with compare-and-set revisions, a dependency DAG, leases, one live writer per root and an idempotent peer inbox. Team tools add no system-prompt text.
 
-**Explicit tasks are the audited work items.** In `team` and `full`, the root tracks every delegated workstream with `team_task_create`, `team_task_update` and `team_task_list` (plus `team_task_get`). In `full`, `complete` requires at least one evidence reference — `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` or `diff:<ref>` — by default; `team` keeps evidence optional (`options.team.requireEvidence`). In `light` no Team tasks are required and no Team tools exist: `light` skips Team tasks.
+**Explicit tasks are the audited work items.** In `team` and `full`, the root tracks every delegated workstream with `team_task_create`, `team_task_update` and `team_task_list` (plus `team_task_get`). In `full`, `complete` requires at least one evidence reference — `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` or `diff:<ref>` — by default; `team` keeps evidence optional. An explicit `options.team.requireEvidence` wins over both defaults. In `light` no Team tasks are required and no Team tools are visible or executable: `light` skips Team tasks.
 
-**Auto tasks are bookkeeping mirrors.** When Team mode is enabled, host session events create one main task for the root session (subject from its title, status `in_progress`) and one task per delegated child session (subject from the session title or agent, owner = that member; created `in_progress` on start, renamed on rename, marked `completed` on idle/success, tombstoned on delete). They are created from session events, not automatically from `subagent` calls. Auto tasks have `evidenceRequired: false` and bypass the evidence gate; explicit tasks remain the audited items.
+**Auto tasks are bookkeeping mirrors.** When Team mode is enabled in a `team`/`full` root, host session events create one main task for the root session (subject from its title, status `in_progress`) and one task per delegated child session (subject from the session title or agent, owner = that member; created `in_progress` on start, renamed on rename, marked `completed` on idle/success, tombstoned on delete). A `light` root writes no ledger, no auto tasks and no goal mirror, and emits no `teamChanged`. They are created from session events, not automatically from `subagent` calls. Auto tasks have `evidenceRequired: false` and bypass the evidence gate; explicit tasks remain the audited items.
 
 **`/goal` mirroring.** The built-in `/goal` plugin is mirrored from `rpc.opencode.goal.changed` into the main task: `complete` → `completed`, `active` → `in_progress` (reopening a completed task), `paused` leaves status and lease unchanged, an objective edit updates subject and description, and clearing the goal leaves the main task in place. Only live events are observed, so a goal set before the plugin loaded is not read.
 
@@ -157,7 +157,7 @@ npm run verify:kit
 npm run check:locales
 ```
 
-`npm test` runs **1241 tests in 40 files**. `npm run verify:kit` runs locale parity, release truth, tests, the test-count guard, Biome and TypeScript (6/6). `npm run check:locales` checks that RU/EN agents and docs mirror each other. Optional live smokes (`npm run smoke:live`, `smoke:team`, `smoke:mode`, and other scripts in `package.json`) need an authenticated OpenCode CLI; exit code 2 means skipped, not passed.
+`npm test` runs **1244 tests in 40 files**. `npm run verify:kit` runs locale parity, release truth, tests, the test-count guard, Biome and TypeScript (6/6). `npm run check:locales` checks that RU/EN agents and docs mirror each other. Optional live smokes (`npm run smoke:live`, `smoke:team`, `smoke:mode`, and other scripts in `package.json`) need an authenticated OpenCode CLI; exit code 2 means skipped, not passed.
 
 Contributions are welcome: read [CONTRIBUTING.md](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md), fork, branch, use [Conventional Commits](https://www.conventionalcommits.org/) and open a PR. `ru` is the reference locale and `en` must mirror it: run `npm run check:locales` after agent/docs edits and `npm test` after README edits (heading and fence parity are checked). The project has one maintainer; review time is not guaranteed.
````

### `README.ru.md` (M, +9/-9)

````diff
@@ -50,7 +50,7 @@ opencode service restart
 
 > `Проверь src/duration.ts: воспроизведи баг parseDuration("1h30m"), исправь и докажи закрытие.`
 
-Один срез может занять от минут до десятков минут; начинайте с малого. Профиль можно переключить на лету без переустановки: введите `/uni` в сессии или используйте пилюлю `Uni · <mode>` в OpenCode Desktop (см. [Режимы](#режимы)). Выбор хранится для каталога рабочей области; `/uni reset` возвращает к `options.mode`.
+Один срез может занять от минут до десятков минут; начинайте с малого. Профиль можно переключить на лету без переустановки: введите `/uni` в сессии или используйте пилюлю `Uni · <mode>` в OpenCode Desktop (см. [Режимы](#режимы)). Режим действует на сессию: переключение одной сессии не влияет на другие, новая корневая сессия стартует с `options.mode`, дочерние наследуют режим корня; `/uni reset` возвращает эту сессию к `options.mode`.
 
 Требования:
 
@@ -63,13 +63,13 @@ opencode service restart
 
 | Режим | Что добавляет |
 | --- | --- |
-| `light` (по умолчанию) | Комплект оркестратора: `orchestrator`, аудиторские субагенты, `fix-runner`, read-only инструменты `orch_uni`, команды и гигиена сессии; в `light` Team-задачи пропускаются, командных инструментов нет. |
+| `light` (по умолчанию) | Комплект оркестратора: `orchestrator`, аудиторские субагенты, `fix-runner`, read-only инструменты `orch_uni`, команды и гигиена сессии; в `light` Team-задачи пропускаются, командные инструменты скрыты от модели и отказывают при прямом вызове. |
 | `team` | Добавляет командное ядро: общую долговечную доску задач, peer-inbox, аренды и десять командных инструментов. Доказательства при завершении необязательны (`options.team.requireEvidence` по умолчанию `false`). |
 | `full` | Добавляет write guard, protocol guard и гейт доказательств: завершение явной Team-задачи по умолчанию требует доказательств (`requireEvidence` по умолчанию `true`). |
 
-Каждый режим регистрирует одних и тех же kit-агентов, reference `audit-kit`, основные read-only инструменты, команды, гигиену сессии и опции модели/локали/costPolicy. `options.mode` — настроенный по умолчанию режим. Явный выбор через `/uni` или Desktop сохраняется для каталога рабочей области и перекрывает его; `/uni reset` удаляет выбор. Переключение пересобирает слой режима (Team-сервис, guard'ы, инструменты) для следующего запроса без перезапуска сервера и переустановки плагина; текущий ход доигрывает со старым слоем. Сам командный режим — отдельный переключатель на корне (`team_mode`), включён по умолчанию для новых корней в `team`/`full`.
+Каждая локация регистрирует одно статическое надмножество: одних и тех же kit-агентов, reference `audit-kit`, основные read-only инструменты, командные инструменты, команды, гигиену сессии, guard'ы и опции модели/локали/costPolicy. `options.mode` — режим по умолчанию для каждой новой корневой сессии. Явный выбор через `/uni` или Desktop хранится на корневой сессии (`orchestrator.uni/plugin-mode/v2/session/<rootSessionID>`) и наследуется её детьми; `/uni reset` удаляет его и возвращает сессию к `options.mode`. Переключение одной сессии никогда не пересобирает слой и не меняет другую: инструменты, командный сервис, write/protocol guard'ы и гейт доказательств определяют эффективный режим сессии/корня на каждый запрос, вызов инструмента и permission-событие. Старые per-workspace ключи `v1` игнорируются. Сам командный режим — отдельный переключатель на корне (`team_mode`), включён по умолчанию для новых корней в `team`/`full`.
 
-В OpenCode Desktop этот же режим есть в Settings › Plugins: строка **«Режим плагина»** с сегментированным контролом `light | team | full`, кнопкой возврата к режиму по умолчанию и источником режима (`options.mode` или явный выбор `/uni`). Пилюля `Uni · <mode>` над полем ввода открывает поповер с полным двухстрочным описанием каждого режима, отмечает текущий и предлагает вернуть режим по умолчанию. GUI-плагины Desktop экспериментальные (OpenCode Desktop 2.6.6); Desktop один раз спрашивает подтверждение включения плагина и его capability.
+В OpenCode Desktop этот же режим сессии есть в Settings › Plugins: строка **«Режим плагина»** с сегментированным контролом `light | team | full`, кнопкой возврата к режиму по умолчанию и источником режима (`options.mode` или явный выбор `/uni`); без открытой сессии показывается подсказка «Откройте сессию…». Пилюля `Uni · <mode>` над полем ввода открывает поповер с полным двухстрочным описанием каждого режима, отмечает текущий и предлагает вернуть режим по умолчанию; GUI кэширует состояние по сессии и следит за событиями `changed` по `sessionID`. GUI-плагины Desktop экспериментальные (OpenCode Desktop 2.6.6); Desktop один раз спрашивает подтверждение включения плагина и его capability.
 
 ## Что входит
 
@@ -90,7 +90,7 @@ opencode service restart
 **Инструменты** живут в пространстве имён `orch_uni`:
 
 - Основные, в каждом режиме: `tools.orch_uni.validate_report` (валидация SGR по схеме), `context_lint` (детерминированные проверки `AGENTS.md`/`SPEC.md`/`CLAUDE.md`), `snapshot` (хэш каталога), `sessions` (статистика дочерних сессий), `session_stats` (счётчики и лимиты протокола), плюс `list_tools` для обнаружения.
-- Командные, в `team`/`full`: `team_mode`, `team_task_create`, `team_task_get`, `team_task_update`, `team_task_list`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`, `team_stats`.
+- Командные, в `team`/`full` (зарегистрированы всегда, в `light` скрыты и отказывают): `team_mode`, `team_task_create`, `team_task_get`, `team_task_update`, `team_task_list`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`, `team_stats`.
 
 **Команды** запускают workflow-промпты в текущей сессии, а не пишут файлы сами (исключение — `/uni`, она напрямую переключает режим сервера):
 
@@ -99,7 +99,7 @@ opencode service restart
 | `/agents-md` | Черновик или аудит `AGENTS.md`: шаблон token-эффективности, `context_lint`, `context-lint`, подтверждение перед записью |
 | `/spec` | Черновик или аудит `SPEC.md`: бриф, уточняющие вопросы, EARS/критерии приёмки/трассировка, подтверждение перед записью |
 | `/handoff` | Закрывает срез с фактами сессии и рабочего дерева; пишет `docs/planning/handoff-<YYYY-MM-DD>.md` и предлагает начать следующий срез в новой сессии |
-| `/uni` | Показывает или переключает режим на лету: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset` |
+| `/uni` | Показывает или переключает режим этой сессии: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset` |
 
 В `full` write guard запрещает `edit` оркестратору и разрешает только артефактные пути внутри каталога сессии (`reports/`, `docs/planning/**/*.md`, `audit-*`, корневые артефакты вроде `state.md`, `handoff-*`, `risks-*`). Известные корни исходников (`src`, `lib`, `test`, `agents`, `tools`, …) остаются запрещены.
 
@@ -107,9 +107,9 @@ opencode service restart
 
 Team — это живое дерево сессий корня: корень — лид, проиндексированные потомки — участники. Состояние — append-only журнал на корень в хранилище плагина, с compare-and-set ревизиями, DAG зависимостей, арендами, одним живым писателем на корень и идемпотентным peer-inbox. Командные инструменты не добавляют текста в системный промпт.
 
-**Явные задачи — аудируемые единицы работы.** В `team` и `full` корень ведёт каждую делегированную ветку через `team_task_create`, `team_task_update` и `team_task_list` (плюс `team_task_get`). В `full` `complete` по умолчанию требует хотя бы одной ссылки-доказательства — `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` или `diff:<ref>`; в `team` доказательства необязательны (`options.team.requireEvidence`). В `light` командные задачи не требуются и командных инструментов нет: в `light` Team-задачи пропускаются.
+**Явные задачи — аудируемые единицы работы.** В `team` и `full` корень ведёт каждую делегированную ветку через `team_task_create`, `team_task_update` и `team_task_list` (плюс `team_task_get`). В `full` `complete` по умолчанию требует хотя бы одной ссылки-доказательства — `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` или `diff:<ref>`; в `team` доказательства необязательны. Явный `options.team.requireEvidence` побеждает оба дефолта. В `light` командные задачи не требуются, а командные инструменты не видны и не исполняются: в `light` Team-задачи пропускаются.
 
-**Автозадачи — служебные зеркала.** При включённом командном режиме события хоста создают главную задачу корневой сессии (тема из её названия, статус `in_progress`) и по задаче на каждую делегированную дочернюю сессию (тема из названия сессии или агента, владелец = этот участник; создаётся `in_progress` на старте, переименовывается при переименовании, переходит в `completed` на idle/успехе, получает tombstone при удалении). Они создаются из событий сессий, а не автоматически из вызовов `subagent`. У автозадач `evidenceRequired: false`, они обходят гейт доказательств; явные задачи остаются аудируемыми.
+**Автозадачи — служебные зеркала.** При включённом командном режиме в корне `team`/`full` события хоста создают главную задачу корневой сессии (тема из её названия, статус `in_progress`) и по задаче на каждую делегированную дочернюю сессию (тема из названия сессии или агента, владелец = этот участник; создаётся `in_progress` на старте, переименовывается при переименовании, переходит в `completed` на idle/успехе, получает tombstone при удалении). Корень `light` не пишет журнал, автозадачи и зеркало цели и не публикует `teamChanged`. Они создаются из событий сессий, а не автоматически из вызовов `subagent`. У автозадач `evidenceRequired: false`, они обходят гейт доказательств; явные задачи остаются аудируемыми.
 
 **Зеркало `/goal`.** Встроенный плагин `/goal` зеркалируется из `rpc.opencode.goal.changed` в главную задачу: `complete` → `completed`, `active` → `in_progress` (переоткрывает завершённую задачу), `paused` оставляет статус и аренду без изменений, правка objective обновляет тему и описание, очистка цели оставляет главную задачу на месте. Наблюдаются только живые события, поэтому цель, заданная до загрузки плагина, не читается.
 
@@ -157,7 +157,7 @@ npm run verify:kit
 npm run check:locales
 ```
 
-`npm test` запускает **1241 тестов в 40 файлах**. `npm run verify:kit` прогоняет parity локалей, release truth, тесты, test-count guard, Biome и TypeScript (6/6). `npm run check:locales` проверяет, что RU/EN агенты и docs зеркальны. Опциональные live smoke (`npm run smoke:live`, `smoke:team`, `smoke:mode` и другие скрипты в `package.json`) требуют авторизованного OpenCode CLI; код выхода 2 означает пропуск, а не успех.
+`npm test` запускает **1244 тестов в 40 файлах**. `npm run verify:kit` прогоняет parity локалей, release truth, тесты, test-count guard, Biome и TypeScript (6/6). `npm run check:locales` проверяет, что RU/EN агенты и docs зеркальны. Опциональные live smoke (`npm run smoke:live`, `smoke:team`, `smoke:mode` и другие скрипты в `package.json`) требуют авторизованного OpenCode CLI; код выхода 2 означает пропуск, а не успех.
 
 Участие приветствуется: прочитайте [CONTRIBUTING.md](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md), сделайте fork, ветку, используйте [Conventional Commits](https://www.conventionalcommits.org/) и откройте PR. `ru` — эталонная локаль, `en` должен её зеркалить: запускайте `npm run check:locales` после правок агентов/docs и `npm test` после правок README (проверяется совпадение заголовков и fences). У проекта один maintainer; время ревью не гарантируется.
````

### `docs/en/context-efficiency.md` (M, +1/-1)

```diff
@@ -42,7 +42,7 @@ The block order is fixed; dynamic content goes last:
 
 Runtime notes from plugin hooks (session-budget reminders, protocol-guard warnings) are appended as one merged metadata-marked (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"` message on `messages`, not as system-prompt parts: the system prompt, tools and history stay intact for prefix caching, and same-request hooks merge their notes into the one tail message. When a note is appended, the last persisted message before the notes is cloned with an ephemeral `CacheHint` on its last text part (or last content part) so inline-hint providers keep the conversation prefix cached (the host auto cache policy has four breakpoints: `tools` + first/last `system` + tail); a message that already has a cache hint is left unchanged. A legacy host without `messages` falls back to a system part (no metadata, no cache hint).
 
-Prompt-cache surface invariant: tool definitions, registration order, descriptions and input schemas, kit-agent prompts, permissions and configured models, and the `audit-kit` reference are registered once per mode; the same-mode `/uni` or RPC `setMode` does not rebuild the layer, and a real mode switch replaces only the mode layer (Team service, guards, tools) while kit agents, reference and models survive. Follow-up subagents reuse the saved `sessionID` so a new session does not re-send the static prefix cold.
+Prompt-cache surface invariant: tool definitions, registration order, descriptions and input schemas, kit-agent prompts, permissions and configured models, and the `audit-kit` reference are registered once per location in one static superset layer; `/uni` and RPC `setMode`/`resetMode` change only the effective mode of the root session tree and never rebuild the layer, so kit agents, reference, models and registrations survive. The per-session visible tool subset is derived at request time in `session.context`: a `light` session hides Team tools, while `team`/`full` keep the superset, so switching this session's mode changes its visible tool definitions on the next request without touching other sessions. Follow-up subagents reuse the saved `sessionID` so a new session does not re-send the static prefix cold.
 
 Process documents are read in a fixed order `call-mechanics.md` → `process-ready-loop.md`; on-demand — only on a trigger (`root-runbook.md`: brief, handoff, parallel `fix-runner`, workspace; `instruction-other-session.md`: another project). Do not put a timestamp/random ID at the start of a prompt and do not change the block order between calls: it breaks the prefix cache.
```

### `docs/en/reference.md` (M, +77/-61)

````diff
@@ -14,9 +14,10 @@ order; a setup that fails after a registration rolls the earlier ones back, so a
 half-registered plugin leaves no listeners or callbacks behind. Guard cleanup
 aborts its event stream and waits (bounded) for an in-flight handler, and the
 journal flush is bounded too: unload cannot hang on a dead storage. Setup
-announces the initial mode event, registers the agent/reference and command
-transforms, and cleanup disposes the commands, the mode RPC and the
-agent/reference transforms with bounded waits too: a hung host call warns and
+registers one static superset layer per location (per-request tool visibility,
+protocol/write guards, Team service, session budget and core+Team tools), the
+agent/reference and command transforms, and cleanup disposes them in reverse
+order with bounded waits too: a hung host call warns and
 setup continues fail-open (the timed-out registration is absent, and a late
 settle is disposed bounded) instead of hanging setup or unload; a transform
 error that is not a timeout still fails setup and rolls back earlier
@@ -50,18 +51,19 @@ shared task board and peer inbox); `"full"` adds the write guard, the protocol
 guard and the evidence gate on task completion. Values are trimmed and
 case-insensitive; an invalid value warns and falls back to `"light"`.
 
-| Registration                                              | `"light"` (default)                         | `"team"`                            | `"full"` (opt-in) |
-| --------------------------------------------------------- | ------------------------------------------- | ----------------------------------- | ----------------- |
-| Kit agents (`agents/<locale>/*.md`)                       | yes                                         | yes                                 | yes               |
-| `audit-kit` reference                                     | yes                                         | yes                                 | yes               |
-| Read-only `orch_uni` tools                                | yes                                         | yes                                 | yes               |
-| Team tools (ten, `orch_uni` namespace)                    | no                                          | yes (Team mode on for new roots)    | yes (Team mode on for new roots) |
-| `/agents-md`, `/spec`, `/handoff`, `/uni`                 | yes                                         | yes                                 | yes               |
-| Session hygiene (`sessionGuard`, handoff compaction, `toolOutputGuard`, `costGuard`, `auditBudget`, `sessionJournal`) | yes | yes               | yes               |
-| `model` / `agents` / `costPolicy` option overrides        | yes                                         | yes                                 | yes               |
-| Write guard (`permission.hook("evaluate")`)               | no                                          | no                                  | yes               |
-| Protocol guard (loop metric, artifact gate, events)       | no (`session_stats.protocol` null)          | no (`session_stats.protocol` null)  | yes               |
-| Evidence gate on task completion                          | —                                           | `options.team.requireEvidence` (default false) | `options.team.requireEvidence` (default true) |
+| Surface (one static superset layer per location)          | `"light"` session (default)                 | `"team"` session                    | `"full"` session (opt-in) |
+| --------------------------------------------------------- | ------------------------------------------- | ----------------------------------- | ------------------------- |
+| Kit agents (`agents/<locale>/*.md`)                       | yes                                         | yes                                 | yes                       |
+| `audit-kit` reference                                     | yes                                         | yes                                 | yes                       |
+| Read-only `orch_uni` tools                                | yes                                         | yes                                 | yes                       |
+| Team tools registered (ten, `orch_uni` namespace)         | yes (static superset)                       | yes                                 | yes                       |
+| Team tools visible/executable in the session              | no: hidden from `session.context`, execute refuses `TEAM_MODE_UNAVAILABLE` | yes (Team mode on for new roots) | yes (Team mode on for new roots) |
+| `/agents-md`, `/spec`, `/handoff`, `/uni`                 | yes                                         | yes                                 | yes                       |
+| Session hygiene (`sessionGuard`, handoff compaction, `toolOutputGuard`, `costGuard`, `auditBudget`, `sessionJournal`) | yes | yes               | yes                       |
+| `model` / `agents` / `costPolicy` option overrides        | yes                                         | yes                                 | yes                       |
+| Write guard registered (`permission.hook("evaluate")`)    | yes (no-op for non-full sessions)           | yes (no-op)                         | yes (deny rules apply)    |
+| Protocol guard registered (events/context/snapshot)       | yes (gated off: `session_stats.protocol` null) | yes (gated off: null)            | yes (active)              |
+| Evidence gate on task completion                          | —                                           | explicit `options.team.requireEvidence` wins; default false | explicit `options.team.requireEvidence` wins; default true |
 
 Default (`"light"`) configuration:
 
@@ -84,64 +86,78 @@ explicitly (omitting `mode` stays `"light"`):
 }
 ```
 
-In `"light"` and `"team"` modes `tools.orch_uni.session_stats` reports
-`protocol: null`; `limits.costPolicy` is present in every mode because the kit
-agents are active everywhere.
+In `"light"` and `"team"` sessions `tools.orch_uni.session_stats` reports
+`protocol: null`; `limits.costPolicy` is present everywhere because the kit
+agents are active in every session.
 
-In `"team"` and `"full"` modes Team mode is enabled by default for new roots
+In `"team"` and `"full"` sessions Team mode is enabled by default for new roots
 without a saved selection; the lead can disable or re-enable it per root with
 `tools.orch_uni.team_mode({ enabled })` (set `options.team.defaultEnabled: false`
 to restore per-root opt-in), and while disabled every other Team tool answers
-`TEAM_DISABLED`.
-
-`options.mode` is the configured default. The active mode can be switched at
-runtime without reinstalling the plugin or restarting the server:
-
-- `/uni` shows the current mode; `/uni light`, `/uni team` and `/uni full` persist
-  an explicit choice for the current workspace directory and replace the mode
-  layer, while `/uni reset` removes the choice and returns to `options.mode`. A
+`TEAM_DISABLED`. In `"light"` the Team service stays registered but is inert:
+Team tools refuse with `TEAM_MODE_UNAVAILABLE`, `getTeam` answers
+`available: false`, and auto tasks, leases, goal mirror and `teamChanged` are
+suppressed (no ledger writes).
+
+`options.mode` is the default for every new root session. The effective mode
+is per session: an explicit override is stored on the root session and inherited
+by its children/subagents, so switching one session never changes another:
+
+- `/uni` shows the effective mode of this session; `/uni light`, `/uni team` and
+  `/uni full` persist the override on the session's root (`/uni reset` removes
+  it and returns this session to `options.mode`). Child sessions inherit the
+  root's mode; a set/reset issued from a child writes/clears the root key. A
   failed switch keeps the previous mode and stored choice; `setMode` fails
-  closed before writing, changing the layer or state when host storage lacks
-  `set` or `remove`, and resetting an existing override fails closed the same
-  way when storage lacks `remove`; `resetMode` with no override is a no-op. The
-  `/uni` notice is a synthetic inbox item with `resume: false`, so it does not
-  wake the model.
-- The server plugin exposes the same controller through the `orchestrator.uni`
-  RPC (`getMode`, `setMode`, `resetMode`, `getTeam`) and emits
-  `rpc.orchestrator.uni.changed` after each effective change and
+  closed before writing or changing state when host storage lacks `set`, and
+  resetting an existing override fails closed when storage lacks `remove`;
+  `resetMode` with no override is a no-op. The `/uni` notice is a synthetic
+  inbox item with `resume: false`, so it does not wake the model.
+- The server plugin exposes the same store through the `orchestrator.uni` RPC
+  (`getMode`, `setMode`, `resetMode`, `getTeam`). `getMode`/`setMode`/`resetMode`
+  require a non-empty `sessionID` input (missing/invalid answers `mode_error`)
+  and return `{ mode, source, configuredMode, sessionID }`. It emits
+  `rpc.orchestrator.uni.changed` with the same state (including `sessionID`)
+  after each effective session change (there is no global initial event) and
   `rpc.orchestrator.uni.teamChanged` after successful mutating Team tool calls
   (task create/update, send_message, wait_agent and a `team_mode` write;
   read-only tools and failed calls emit nothing) and whenever a Team member's
   live activity or queue order changes (subagent start, restart or stop). The
   Desktop GUI part (`./gui-experimental` → `gui/plugin.toml`, capability
-  `server-rpc`) adds a `Uni · <mode>` composer pill, a "Plugin mode" row in
-  Settings › Plugins and a read-only Team tasks panel; it reads the RPC per
-  workspace directory and follows both events. The pill menu shows each mode's
-  full description on a second line (wide two-line rows via `renderMenu`, with
-  the host `rows` fallback). GUI `Server.RpcAsync` calls are
-  bounded (10 s locally and a 10 s request `timeout`, in seconds), so a hung
-  mode/Team RPC resets `loading`/`busy`, shows the unavailable error and keeps
-  later reloads and clicks working.
+  `server-rpc`) caches mode state per `sessionID`, adds a `Uni · <mode>`
+  composer pill, a "Plugin mode" row in Settings › Plugins (with an "Open a
+  session…" hint without a routed session) and a read-only Team tasks panel;
+  `changed` events update only the matching session and its Team board. The
+  pill menu shows each mode's full description on a second line (wide two-line
+  rows via `renderMenu`, with the host `rows` fallback). GUI `Server.RpcAsync`
+  calls are bounded (10 s locally and a 10 s request `timeout`, in seconds), so
+  a hung mode/Team RPC resets `loading`/`busy`, shows the unavailable error and
+  keeps later reloads and clicks working.
 - A storage write/remove that exceeds its timeout is reconciled once after the
   late host call settles; the reconcile is one-shot (a persistently slow
-  storage cannot loop) and stops writing once the controller is disposed.
-- Precedence: stored `/uni`/RPC choice (per normalized location directory, under
-  `orchestrator.uni/plugin-mode/v1/<encoded directory>`) → `options.mode` →
-  `"light"`. Switching any mode disposes and recreates the mode layer (Team
-  service, write and protocol guards, session budget with its cost policy and
-  the tools); the reference, the kit agents, the event journal and the session
-  index stay live. The in-flight turn finishes with the old registrations and
-  the next request uses the new mode. Team mode per root
-  (`tools.orch_uni.team_mode`) remains a separate per-root selection, enabled
-  by default for new roots.
-- Prompt-cache surface: between requests in one mode the prompt-cache surface
-  is invariant — tool definitions, registration order, descriptions and input
-  schemas, kit-agent prompts, permissions, descriptions and configured models,
-  and the `audit-kit` reference are registered once and never mutated by a
-  request. The same-mode `/uni` or RPC `setMode` does not rebuild the mode
-  layer; a real mode switch replaces only the mode layer (Team service, guards,
-  tools) while the kit agents, reference and models survive identical. Dynamic
-  runtime notes are appended as one merged metadata-marked
+  storage cannot loop) and stops writing once the store is disposed.
+- Precedence: stored override of the session's root under
+  `orchestrator.uni/plugin-mode/v2/session/<encoded rootSessionID>`
+  (`{ version: 2, mode }`) → `options.mode` → `"light"`. Legacy per-location
+  `orchestrator.uni/plugin-mode/v1/<encoded directory>` keys are ignored (new
+  sessions start from `options.mode`). The location layer is one static
+  superset registered once and never replaced: agents, reference, tools, Team
+  service, write/protocol guards and session budget all stay live; every
+  request, tool, permission hook and event resolves the effective mode of its
+  session/root. The in-flight turn finishes with the tools it already had and
+  the session's next request applies the new mode. Team mode per root
+  (`tools.orch_uni.team_mode`) remains a separate lead-only selection on top of
+  the session mode.
+- Prompt-cache surface: the registered surface (tool definitions, registration
+  order, descriptions and input schemas, kit-agent prompts, permissions,
+  descriptions and configured models, and the `audit-kit` reference) is
+  identical across sessions and across mode switches and never mutated by a
+  request. The per-session visible tool subset is derived at request time in the
+  `session.context` hook before the session-budget estimate: `light` sessions
+  lose Team tool keys from `input.tools`, while `team`/`full` keep the full
+  superset. Changing a session's mode therefore changes its visible tool
+  definitions on its next request (expected prefix change within that session);
+  other sessions keep their own prefixes. Dynamic runtime notes are appended as
+  one merged metadata-marked
   (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"`
   message, not part of the cached prefix; when a note is appended, the last
   persisted message before the notes is cloned with an ephemeral `CacheHint`
````

### `docs/ru/context-efficiency.md` (M, +1/-1)

```diff
@@ -42,7 +42,7 @@
 
 Runtime-заметки плагинных хуков (напоминания session-budget, предупреждения protocol-guard) добавляются как одно объединённое помеченное метаданными (`{ "orchestrator.uni": "context-note" }`) транзиентное хвостовое `role:"system"`-сообщение в `messages`, а не в system prompt: system prompt, tools и история остаются нетронутыми для prefix cache, а хуки одного запроса дописывают заметки в это одно хвостовое сообщение. При добавлении заметки последнее персистентное сообщение перед ними клонируется с эфемерным `CacheHint` на последней text-части (или последней content-части), чтобы inline-hint провайдеры сохраняли префикс диалога в кэше (у auto cache policy хоста четыре breakpoint'а: `tools` + первый/последний `system` + хвост); сообщение с уже существующим cache hint не меняется. Legacy-хост без `messages` откатывается к части в `system` (без metadata и cache hint).
 
-Инвариант prompt-cache поверхности: определения инструментов, порядок регистрации, описания и входные схемы, промпты, permissions и настроенные модели kit-агентов и reference `audit-kit` регистрируются один раз на режим; `/uni` или RPC `setMode` в том же режиме не пересобирает слой, а реальное переключение заменяет только слой режима (Team-сервис, guard'ы, инструменты), kit-агенты, reference и модели переживают его. Продолжения субагентов переиспользуют сохранённый `sessionID`, чтобы новая сессия не слала статический префикс холодным.
+Инвариант prompt-cache поверхности: определения инструментов, порядок регистрации, описания и входные схемы, промпты, permissions и настроенные модели kit-агентов и reference `audit-kit` регистрируются один раз на локацию в одном статическом слое-надмножестве; `/uni` и RPC `setMode`/`resetMode` меняют только эффективный режим дерева корневой сессии и никогда не пересобирают слой, поэтому kit-агенты, reference, модели и регистрации переживают переключение. Видимое сессии подмножество инструментов вычисляется в момент запроса в `session.context`: сессия `light` скрывает командные инструменты, а `team`/`full` сохраняют надмножество, поэтому смена режима этой сессии меняет её видимые определения инструментов со следующего запроса, не затрагивая другие сессии. Продолжения субагентов переиспользуют сохранённый `sessionID`, чтобы новая сессия не слала статический префикс холодным.
 
 Процессные документы читаются в фиксированном порядке `call-mechanics.md` → `process-ready-loop.md`; on-demand — только по триггеру (`root-runbook.md`: бриф, handoff, параллельные `fix-runner`, workspace; `instruction-other-session.md`: другой проект). Не вставляйте timestamp/random ID в начало промпта и не меняйте порядок блоков между вызовами: это ломает prefix cache.
```

### `docs/ru/reference.md` (M, +82/-64)

````diff
@@ -13,10 +13,12 @@
 setup, упавший после регистрации, откатывает более ранние, так что
 полу-зарегистрированный плагин не оставляет слушателей и callback'ов. Cleanup
 guard'ов отменяет поток событий и ждёт (bounded) in-flight обработчик, а flush
-журнала тоже bounded: unload не зависает на мёртвом хранилище. Объявление
-начального события режима, регистрация agent/reference- и
-command-трансформов при setup, а также cleanup команд, mode RPC и
-agent/reference-трансформов ограничены по времени: зависший вызов хоста даёт
+журнала тоже bounded: unload не зависает на мёртвом хранилище. Setup
+регистрирует один статический слой-надмножество на локацию (per-request
+видимость инструментов, protocol/write guard'ы, командный сервис, session
+budget и основные+командные инструменты), agent/reference- и
+command-трансформы; cleanup депозит их в обратном порядке, а все вызовы
+ограничены по времени: зависший вызов хоста даёт
 warning, а setup продолжается fail-open (не успевшая регистрация
 отсутствует, поздний settle депозится bounded), а не вешает setup или
 unload; ошибка трансформа не по таймауту по-прежнему валит setup и
@@ -50,18 +52,19 @@ guard и гейт доказательств при завершении зад
 пробелам и регистронезависимы; неверное значение даёт warning и откатывается
 к `"light"`.
 
-| Регистрация                                               | `"light"` (по умолчанию)                    | `"team"`                            | `"full"` (opt-in) |
-| --------------------------------------------------------- | ------------------------------------------- | ----------------------------------- | ----------------- |
+| Поверхность (один статический слой-надмножество на локацию) | сессия `"light"` (по умолчанию)           | сессия `"team"`                     | сессия `"full"` (opt-in) |
+| --------------------------------------------------------- | ------------------------------------------- | ----------------------------------- | ------------------------- |
 | Kit-агенты (`agents/<locale>/*.md`)                       | да                                          | да                                  | да                |
 | Reference `audit-kit`                                     | да                                          | да                                  | да                |
 | Read-only инструменты `orch_uni`                          | да                                          | да                                  | да                |
-| Командные инструменты (десять, пространство `orch_uni`)   | нет                                         | да (командный режим включён для новых корней) | да (командный режим включён для новых корней) |
+| Командные инструменты зарегистрированы (десять, `orch_uni`) | да (статическое надмножество)             | да                                  | да                |
+| Командные инструменты видимы/исполнимы в сессии           | нет: скрыты в `session.context`, execute отвечает `TEAM_MODE_UNAVAILABLE` | да (командный режим включён для новых корней) | да (командный режим включён для новых корней) |
 | `/agents-md`, `/spec`, `/handoff`, `/uni`                 | да                                          | да                                  | да                |
 | Гигиена сессии (`sessionGuard`, handoff-компакция, `toolOutputGuard`, `costGuard`, `auditBudget`, `sessionJournal`) | да | да             | да                |
 | Переопределения `model` / `agents` / `costPolicy`         | да                                          | да                                  | да                |
-| Write guard (`permission.hook("evaluate")`)               | нет                                         | нет                                 | да                |
-| Protocol guard (метрика цикла, артефактный гейт, события) | нет (`session_stats.protocol` — null)       | нет (`session_stats.protocol` — null) | да              |
-| Гейт доказательств при завершении задачи                  | —                                           | `options.team.requireEvidence` (по умолчанию false) | `options.team.requireEvidence` (по умолчанию true) |
+| Write guard зарегистрирован (`permission.hook("evaluate")`) | да (no-op для не-full сессий)             | да (no-op)                          | да (правила deny работают) |
+| Protocol guard зарегистрирован (события/контекст/снимок)  | да (выключен: `session_stats.protocol` null) | да (выключен: null)                | да (активен)              |
+| Гейт доказательств при завершении задачи                  | —                                           | явный `options.team.requireEvidence` побеждает; по умолчанию false | явный `options.team.requireEvidence` побеждает; по умолчанию true |
 
 Конфигурация по умолчанию (`"light"`):
 
@@ -84,67 +87,82 @@ guard и гейт доказательств при завершении зад
 }
 ```
 
-В режимах `"light"` и `"team"` `tools.orch_uni.session_stats` возвращает
-`protocol: null`; `limits.costPolicy` присутствует в каждом режиме, потому что
-kit-агенты активны везде.
+В сессиях `"light"` и `"team"` `tools.orch_uni.session_stats` возвращает
+`protocol: null`; `limits.costPolicy` присутствует везде, потому что
+kit-агенты активны в каждой сессии.
 
-В режимах `"team"` и `"full"` командный режим включён по умолчанию для новых
+В сессиях `"team"` и `"full"` командный режим включён по умолчанию для новых
 корней без сохранённого выбора; лид может выключить или включить его на корне
 через `tools.orch_uni.team_mode({ enabled })` (`options.team.defaultEnabled:
 false` возвращает opt-in на корне), пока режим выключен, остальные командные
-инструменты отвечают `TEAM_DISABLED`.
-
-`options.mode` — настроенный режим по умолчанию. Активный режим можно
-переключать на лету без переустановки плагина и перезапуска сервера:
-
-- `/uni` показывает текущий режим; `/uni light`, `/uni team` и `/uni full`
-  сохраняют явный выбор для каталога рабочей области и заменяют слой режима, а
-  `/uni reset` удаляет выбор и возвращает `options.mode`. Неудачное
+инструменты отвечают `TEAM_DISABLED`. В `"light"` командный сервис
+зарегистрирован, но инертен: командные инструменты отвечают
+`TEAM_MODE_UNAVAILABLE`, `getTeam` возвращает `available: false`, а
+автозадачи, аренды, зеркало `/goal` и `teamChanged` подавлены (записей в
+журнал нет).
+
+`options.mode` — режим по умолчанию для каждой новой корневой сессии. Режим
+действует на сессию: явный override хранится на корневой сессии и
+наследуется её дочерними/субагентскими сессиями, поэтому переключение одной
+сессии не меняет другую:
+
+- `/uni` показывает эффективный режим этой сессии; `/uni light`, `/uni team` и
+  `/uni full` сохраняют override на корне сессии (`/uni reset` удаляет его и
+  возвращает эту сессию к `options.mode`). Дочерние сессии наследуют режим
+  корня; set/reset из дочерней сессии пишет/удаляет ключ корня. Неудачное
   переключение оставляет прежний режим и сохранённый выбор; `setMode` падает
-  закрыто (fail-closed) до записи, смены слоя и состояния, если в хранилище
-  хоста нет `set` или `remove`, а сброс существующего override так же падает
-  закрыто, если в хранилище нет `remove`; `resetMode` без override — no-op.
-  Уведомление `/uni` — синтетический элемент inbox с `resume: false`,
-  поэтому модель не будится.
-- Серверный плагин отдаёт тот же контроллер через RPC `orchestrator.uni`
-  (`getMode`, `setMode`, `resetMode`, `getTeam`) и после каждого фактического
-  изменения публикует `rpc.orchestrator.uni.changed`, а после успешных вызовов
-  мутирующих командных инструментов (создание/обновление задачи, send_message,
-  wait_agent и запись `team_mode`; read-only инструменты и неудачные вызовы
-  ничего не публикуют), а также при изменении активности или порядка
-  участников команды (старт, повторный запуск или остановка субагента) —
-  `rpc.orchestrator.uni.teamChanged`. GUI-часть
-  Desktop (`./gui-experimental` → `gui/plugin.toml`, capability `server-rpc`)
-  добавляет пилюлю `Uni · <mode>` над composer'ом, строку «Режим плагина» в
-  Settings › Plugins и read-only панель «Задачи команды»; она читает RPC для
-  каталога рабочей области и следит за обоими событиями. Меню пилюли показывает
-  полное описание режима второй строкой (двухстрочные строки через `renderMenu`,
-  с запасным вариантом `rows`). Вызовы
-  `Server.RpcAsync` в GUI ограничены (10 с локально и 10 с в `timeout` запроса —
-  в секундах), поэтому зависший mode/Team RPC сбрасывает `loading`/`busy`,
-  показывает ошибку недоступности и не ломает последующие перезагрузки и
-  клики.
+  закрыто (fail-closed) до записи и смены состояния, если в хранилище хоста
+  нет `set`, а сброс существующего override так же падает закрыто, если в
+  хранилище нет `remove`; `resetMode` без override — no-op. Уведомление `/uni` —
+  синтетический элемент inbox с `resume: false`, поэтому модель не будится.
+- Серверный плагин отдаёт то же хранилище через RPC `orchestrator.uni`
+  (`getMode`, `setMode`, `resetMode`, `getTeam`). Методы
+  `getMode`/`setMode`/`resetMode` требуют непустой `sessionID` (без него или с
+  невалидным — `mode_error`) и возвращают
+  `{ mode, source, configuredMode, sessionID }`. После каждого фактического
+  изменения сессии публикуется `rpc.orchestrator.uni.changed` с тем же
+  состоянием (включая `sessionID`; глобального стартового события нет), а после
+  успешных вызовов мутирующих командных инструментов (создание/обновление
+  задачи, send_message, wait_agent и запись `team_mode`; read-only инструменты и
+  неудачные вызовы ничего не публикуют), а также при изменении активности или
+  порядка участников команды (старт, повторный запуск или остановка субагента) —
+  `rpc.orchestrator.uni.teamChanged`. GUI-часть Desktop
+  (`./gui-experimental` → `gui/plugin.toml`, capability `server-rpc`) кэширует
+  режим по `sessionID`, добавляет пилюлю `Uni · <mode>` над composer'ом, строку
+  «Режим плагина» в Settings › Plugins (без активной сессии — подсказку
+  «Откройте сессию…») и read-only панель «Задачи команды»; события `changed`
+  обновляют только соответствующую сессию и её доску Team. Меню пилюли
+  показывает полное описание режима второй строкой (двухстрочные строки через
+  `renderMenu`, с запасным вариантом `rows`). Вызовы `Server.RpcAsync` в GUI
+  ограничены (10 с локально и 10 с в `timeout` запроса — в секундах), поэтому
+  зависший mode/Team RPC сбрасывает `loading`/`busy`, показывает ошибку
+  недоступности и не ломает последующие перезагрузки и клики.
 - Запись/удаление в хранилище, не успевшее за таймаут, сверяется один раз после
   позднего завершения вызова хоста; сверка одноразовая (постоянно медленное
-  хранилище не зацикливается) и прекращается после `dispose()` контроллера.
-- Приоритет: сохранённый выбор `/uni`/RPC (для нормализованного каталога
-  локации, под ключом
-  `orchestrator.uni/plugin-mode/v1/<encoded directory>`) → `options.mode` →
-  `"light"`. Переключение любого режима снимает и создаёт заново слой режима
-  (командный сервис, write/protocol guard'ы, session budget с его cost policy
-  и инструменты); reference, kit-агенты, журнал событий и session index при
-  этом живут. Текущий ход доигрывает со старыми регистрациями, следующий
-  запрос использует новый режим. Командный режим на корне
-  (`tools.orch_uni.team_mode`) остаётся отдельным выбором, включённым по
-  умолчанию для новых корней.
-- Prompt-cache поверхность: между запросами в одном режиме поверхность
-  prompt-кэша инвариантна — определения инструментов, порядок регистрации,
-  описания и входные схемы, промпты, permissions, description и настроенные
-  модели kit-агентов, а также reference `audit-kit` регистрируются один раз и
-  не мутируют запросом. `/uni` или RPC `setMode` в том же режиме не
-  пересобирает слой режима; реальное переключение заменяет только слой режима
-  (Team-сервис, guard'ы, инструменты), а kit-агенты, reference и модели
-  остаются живыми и прежними. Динамические runtime-заметки добавляются как
+  хранилище не зацикливается) и прекращается после `dispose()` хранилища.
+- Приоритет: сохранённый override корня сессии под ключом
+  `orchestrator.uni/plugin-mode/v2/session/<encoded rootSessionID>`
+  (`{ version: 2, mode }`) → `options.mode` → `"light"`. Старые per-location
+  ключи `orchestrator.uni/plugin-mode/v1/<encoded directory>` игнорируются
+  (новые сессии стартуют с `options.mode`). Слой локации — одно статическое
+  надмножество, зарегистрированное один раз и никогда не заменяемое: агенты,
+  reference, инструменты, командный сервис, write/protocol guard'ы и session
+  budget живут постоянно; каждый запрос, инструмент, permission hook и событие
+  определяют эффективный режим своей сессии/корня. Текущий ход доигрывает с уже
+  выданными инструментами, следующий запрос сессии применяет новый режим.
+  Командный режим на корне (`tools.orch_uni.team_mode`) остаётся отдельным
+  выбором лида поверх режима сессии.
+- Prompt-cache поверхность: зарегистрированная поверхность (определения
+  инструментов, порядок регистрации, описания и входные схемы, промпты,
+  permissions, description и настроенные модели kit-агентов, а также reference
+  `audit-kit`) одинакова во всех сессиях и при переключениях режима и не
+  мутирует запросом. Видимое сессии подмножество инструментов вычисляется в
+  момент запроса в хуке `session.context` до оценки session-budget: сессия
+  `light` теряет ключи командных инструментов из `input.tools`, а `team`/`full`
+  сохраняют полное надмножество. Поэтому смена режима сессии меняет её видимые
+  определения инструментов со следующего запроса (ожидаемая смена префикса
+  внутри этой сессии); другие сессии сохраняют свои префиксы. Динамические
+  runtime-заметки добавляются как
   одно объединённое помеченное метаданными
   (`{ "orchestrator.uni": "context-note" }`) транзиентное хвостовое
   `role:"system"`-сообщение, не часть кэшируемого префикса; при добавлении
````

### `gui/init.js` (M, +129/-72)

```diff
@@ -6,8 +6,8 @@
  * `resetMode`) and follow `rpc.orchestrator.uni.changed` events, plus a
  * read-only Team tasks panel that reads `orchestrator.uni.getTeam` and follows
  * `rpc.orchestrator.uni.teamChanged`. The mode is persisted by the server
- * plugin per workspace directory; this window keeps only a read-through cache
- * and never stores a second copy of the state.
+ * plugin per session root; this window keeps only a per-session read-through
+ * cache and never stores a second copy of the state.
  */
 const plugin = require("@opencode/plugin")
 const ui = require("@opencode/ui")
@@ -271,6 +271,7 @@ module.exports = plugin.defineWindow((ctx) => {
 
   /**
    * @typedef {{
+   *   directory: string;
    *   state: { mode: "light" | "team" | "full"; source: "config" | "stored"; configuredMode: "light" | "team" | "full" } | null;
    *   error: string | null;
    *   loaded: boolean;
@@ -278,10 +279,10 @@ module.exports = plugin.defineWindow((ctx) => {
    *   busy: boolean;
    *   pending: boolean;
    *   request: number;
-   * }} DirectoryEntry
+   * }} SessionModeEntry
    */
-  /** @type {Map<string, DirectoryEntry>} */
-  const directories = new Map()
+  /** @type {Map<string, SessionModeEntry>} */
+  const sessions = new Map()
 
   /**
    * @typedef {{
@@ -305,12 +306,23 @@ module.exports = plugin.defineWindow((ctx) => {
     return key
   }
 
-  /** @param {string} directory @returns {DirectoryEntry} */
-  function entryFor(directory) {
-    let entry = directories.get(directory)
+  /** @param {string} sessionId @param {string} directory @returns {SessionModeEntry} */
+  function entryFor(sessionId, directory) {
+    let entry = sessions.get(sessionId)
     if (!entry) {
-      entry = { state: null, error: null, loaded: false, loading: false, busy: false, pending: false, request: 0 }
-      directories.set(directory, entry)
+      entry = {
+        directory: directory || "",
+        state: null,
+        error: null,
+        loaded: false,
+        loading: false,
+        busy: false,
+        pending: false,
+        request: 0,
+      }
+      sessions.set(sessionId, entry)
+    } else if (directory) {
+      entry.directory = directory
     }
     return entry
   }
@@ -335,25 +347,43 @@ module.exports = plugin.defineWindow((ctx) => {
     return t("settings.sourceConfig", { mode: state.configuredMode })
   }
 
-  /** @param {string} directory */
-  function activeDirectory(directory) {
+  /** @param {string} [sessionId] */
+  function activeSessionId(sessionId) {
+    if (typeof sessionId === "string" && sessionId !== "") {
+      return sessionId
+    }
+    const routed = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : undefined
+    if (routed && typeof routed.id === "string" && routed.id !== "") {
+      return routed.id
+    }
+    return undefined
+  }
+
+  /** @param {string | undefined} directory @param {string | undefined} [sessionId] */
+  function activeDirectory(directory, sessionId) {
     if (typeof directory === "string" && directory !== "") {
       return directory
     }
     const routed = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : undefined
     if (routed && typeof routed.directory === "string" && routed.directory !== "") {
-      return routed.directory
+      if (!sessionId || routed.id === sessionId) {
+        return routed.directory
+      }
     }
     const composerDirectory = Composer && typeof Composer.Directory === "function" ? Composer.Directory() : undefined
     return typeof composerDirectory === "string" && composerDirectory !== "" ? composerDirectory : undefined
   }
 
   /**
+   * @param {string} sessionId
    * @param {string} directory
    * @param {boolean} [force]
    */
-  function loadMode(directory, force) {
-    const entry = entryFor(directory)
+  function loadMode(sessionId, directory, force) {
+    if (!sessionId || !directory) {
+      return
+    }
+    const entry = entryFor(sessionId, directory)
     if (!force && entry.loaded) {
       return
     }
@@ -373,7 +403,7 @@ module.exports = plugin.defineWindow((ctx) => {
     const attempt = ++entry.request
     spawn(async () => {
       try {
-        const res = await rpcCall("getMode", {}, directory)
+        const res = await rpcCall("getMode", { sessionID: sessionId }, directory)
         if (attempt !== entry.request) {
           return
         }
@@ -395,7 +425,7 @@ module.exports = plugin.defineWindow((ctx) => {
           changed.Fire()
           if (entry.pending) {
             entry.pending = false
-            loadMode(directory, true)
+            loadMode(sessionId, entry.directory, true)
           }
         }
       }
@@ -471,12 +501,16 @@ module.exports = plugin.defineWindow((ctx) => {
   }
 
   /**
+   * @param {string} sessionId
    * @param {string} directory
    * @param {"setMode" | "resetMode"} method
    * @param {Record<string, unknown>} input
    */
-  function applyMode(directory, method, input) {
-    const entry = entryFor(directory)
+  function applyMode(sessionId, directory, method, input) {
+    if (!sessionId || !directory) {
+      return
+    }
+    const entry = entryFor(sessionId, directory)
     if (entry.busy) {
       return
     }
@@ -493,13 +527,16 @@ module.exports = plugin.defineWindow((ctx) => {
     changed.Fire()
     spawn(async () => {
       try {
-        const res = await rpcCall(method, input, directory)
+        const res = await rpcCall(method, { ...input, sessionID: sessionId }, directory)
         const next = res?.ok ? parseModeState(res.json) : undefined
         if (attempt === entry.request) {
           if (next) {
             entry.state = next
             entry.error = null
             entry.loaded = true
+            if (teamBoards.has(sessionId)) {
+              loadTeam(sessionId, entry.directory || directory, true)
+            }
           } else {
             const failure = res && !res.ok && res.error ? res.error : t("error.unavailable")
             entry.error = failure
@@ -524,14 +561,14 @@ module.exports = plugin.defineWindow((ctx) => {
         changed.Fire()
         if (entry.pending && !entry.loading) {
           entry.pending = false
-          loadMode(directory, true)
+          loadMode(sessionId, entry.directory || directory, true)
         }
       }
     })
   }
 
   // Server-pushed switches (another window, /uni in the CLI, an RPC client)
-  // update the cache for the event's workspace directory.
+  // update only the cache entry of the event's session.
   const modeEvents = Server.OnEvent("rpc.orchestrator.uni.changed")
   if (modeEvents && typeof modeEvents.Connect === "function") {
     modeEvents.Connect((event) => {
@@ -540,26 +577,23 @@ module.exports = plugin.defineWindow((ctx) => {
       }
       const directory = eventDirectory(event)
       const next = parseModeState(event.data)
+      const sessionId =
+        event.data && typeof event.data.sessionID === "string" && event.data.sessionID !== ""
+          ? event.data.sessionID
+          : undefined
+      if (!sessionId) {
+        return
+      }
+      const entry = entryFor(sessionId, directory || "")
       if (next) {
-        if (directory) {
-          const entry = entryFor(directory)
-          entry.state = next
-          entry.error = null
-          entry.loaded = true
-          changed.Fire()
-        } else if (directories.size === 1) {
-          const entry = directories.values().next().value
-          if (entry) {
-            entry.state = next
-            entry.error = null
-            entry.loaded = true
-            changed.Fire()
-          }
-        }
+        entry.state = next
+        entry.error = null
+        entry.loaded = true
+        changed.Fire()
       }
-      // Team availability follows the mode layer (light ↔ team/full).
-      if (teamBoards.size > 0) {
-        reloadTeamBoards(directory)
+      // Team availability follows this session's mode (light ↔ team/full).
+      if (teamBoards.has(sessionId)) {
+        loadTeam(sessionId, entry.directory || directory || "", true)
         changed.Fire()
       }
     })
@@ -579,30 +613,40 @@ module.exports = plugin.defineWindow((ctx) => {
 
   if (Sessions?.RoutedChanged && typeof Sessions.RoutedChanged.Connect === "function") {
     Sessions.RoutedChanged.Connect((session) => {
-      if (session && typeof session.directory === "string" && session.directory !== "") {
-        loadMode(session.directory)
+      const sessionId = activeSessionId(session && session.id)
+      const directory =
+        session && typeof session.directory === "string" && session.directory !== ""
+          ? session.directory
+          : activeDirectory(undefined, sessionId)
+      if (sessionId && directory) {
+        loadMode(sessionId, directory)
       }
       changed.Fire()
     })
   }
   const initialRouted = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : undefined
-  if (initialRouted && typeof initialRouted.directory === "string" && initialRouted.directory !== "") {
-    loadMode(initialRouted.directory)
+  const initialSessionId = activeSessionId(initialRouted && initialRouted.id)
+  if (
+    initialSessionId &&
+    initialRouted &&
+    typeof initialRouted.directory === "string" &&
+    initialRouted.directory !== ""
+  ) {
+    loadMode(initialSessionId, initialRouted.directory)
   }
   if (Server.Connected && typeof Server.Connected.Connect === "function") {
     Server.Connected.Connect((connected) => {
       if (connected === false) {
         return
       }
-      for (const directory of directories.keys()) {
-        loadMode(directory, true)
+      for (const [sessionId, entry] of sessions) {
+        loadMode(sessionId, entry.directory, true)
       }
       changed.Fire()
     })
   }
   // The server plugin is loaded lazily on the first prompt of a location;
-  // after a prompt, re-read the cached directories once (the plugin also
-  // emits `rpc.orchestrator.uni.changed` as soon as its RPC is registered).
+  // after a prompt, re-read the cached sessions once.
   if (Composer?.Submitted && typeof Composer.Submitted.Connect === "function") {
     Composer.Submitted.Connect(() => {
       spawn(async () => {
@@ -611,8 +655,8 @@ module.exports = plugin.defineWindow((ctx) => {
         } else {
           await new Promise((resolve) => setTimeout(resolve, 500))
         }
-        for (const directory of directories.keys()) {
-          loadMode(directory, true)
+        for (const [sessionId, entry] of sessions) {
+          loadMode(sessionId, entry.directory, true)
         }
       })
     })
@@ -621,19 +665,20 @@ module.exports = plugin.defineWindow((ctx) => {
   /**
    * Mode menu entries shared by the pill's `rows` fallback and `renderMenu`
    * content so both views never diverge.
+   * @param {string} sessionId
    * @param {string} directory
    * @param {{ mode: string; source: string; configuredMode: string }} state
    */
-  function menuEntries(directory, state) {
+  function menuEntries(sessionId, directory, state) {
     const entries = MODES.map((mode) => ({
       id: mode,
       label: t(`mode.${mode}`),
       detail: t(`mode.${mode}.detail`),
       selected: mode === state.mode,
       run: () => {
-        const entry = entryFor(directory)
+        const entry = entryFor(sessionId, directory)
         if (entry.state && entry.state.mode !== mode) {
-          applyMode(directory, "setMode", { mode })
+          applyMode(sessionId, directory, "setMode", { mode })
         }
       },
     }))
@@ -644,7 +689,7 @@ module.exports = plugin.defineWindow((ctx) => {
         detail: t("menu.resetDetail"),
         selected: false,
         run: () => {
-          applyMode(directory, "resetMode", {})
+          applyMode(sessionId, directory, "resetMode", {})
         },
       })
     }
@@ -655,19 +700,23 @@ module.exports = plugin.defineWindow((ctx) => {
     id: "uni",
     order: 10,
     show: (props) => {
-      const directory = activeDirectory(props.directory)
+      const sessionId = activeSessionId(props && props.sessionId)
+      if (!sessionId) {
+        return null
+      }
+      const directory = activeDirectory(props && props.directory, sessionId) || sessions.get(sessionId)?.directory
       if (!directory) {
         return null
       }
-      const entry = entryFor(directory)
+      const entry = entryFor(sessionId, directory)
       if (!entry.loaded && !entry.loading && !entry.state) {
-        loadMode(directory)
+        loadMode(sessionId, directory)
       }
       if (!entry.state) {
         return null
       }
       const state = entry.state
-      const rows = menuEntries(directory, state).map((item) => ({
+      const rows = menuEntries(sessionId, directory, state).map((item) => ({
         id: item.id,
         label: item.label,
         detail: item.detail,
@@ -686,24 +735,28 @@ module.exports = plugin.defineWindow((ctx) => {
       }
     },
     renderMenu: (view, props) => {
-      const directory = activeDirectory(props?.directory)
+      const sessionId = activeSessionId(props && props.sessionId)
+      if (!sessionId) {
+        return null
+      }
+      const directory = activeDirectory(props && props.directory, sessionId) || sessions.get(sessionId)?.directory
       if (!directory) {
         return null
       }
-      const entry = entryFor(directory)
+      const entry = entryFor(sessionId, directory)
       if (!entry.loaded && !entry.loading && !entry.state) {
-        loadMode(directory)
+        loadMode(sessionId, directory)
       }
       if (!entry.state) {
         return null
       }
       const state = entry.state
       return view.Memo(
-        `uni-menu-${directory}`,
+        `uni-menu-${sessionId}`,
         `${changed.Version()}:${state.mode}:${state.source}:${state.configuredMode}`,
         () => {
           const rows = []
-          for (const item of menuEntries(directory, state)) {
+          for (const item of menuEntries(sessionId, directory, state)) {
             if (item.id === "reset") {
               rows.push(ui.divider({ w: "full" }))
             }
@@ -755,14 +808,15 @@ module.exports = plugin.defineWindow((ctx) => {
     description: t("settings.description"),
     keywords: "mode light team full ensemble uni orchestrator",
     render: (view) => {
-      const directory = activeDirectory()
-      return view.Memo("uni-settings", `${directory || ""}:${changed.Version()}`, () => {
-        if (!directory) {
+      const sessionId = activeSessionId()
+      const directory = activeDirectory(undefined, sessionId)
+      return view.Memo("uni-settings", `${sessionId || ""}:${changed.Version()}`, () => {
+        if (!sessionId || !directory) {
           return ui.text(t("settings.noWorkspace"), { color: "text-weak", size: 12 })
         }
-        const entry = entryFor(directory)
+        const entry = entryFor(sessionId, directory)
         if (!entry.loaded && !entry.loading && !entry.state) {
-          loadMode(directory)
+          loadMode(sessionId, directory)
         }
         if (!entry.state) {
           const message = entry.error || t("settings.loading")
@@ -777,7 +831,7 @@ module.exports = plugin.defineWindow((ctx) => {
             onChange: view.Handler((event) => {
               const next = event?.value
               if (isMode(next) && next !== state.mode) {
-                applyMode(directory, "setMode", { mode: next })
+                applyMode(sessionId, directory, "setMode", { mode: next })
               }
             }),
           }),
@@ -790,7 +844,7 @@ module.exports = plugin.defineWindow((ctx) => {
               size: "small",
               disabled: entry.busy,
               onPress: view.Handler(() => {
-                applyMode(directory, "resetMode", {})
+                applyMode(sessionId, directory, "resetMode", {})
               }),
             }),
           )
@@ -812,8 +866,11 @@ module.exports = plugin.defineWindow((ctx) => {
     order: 20,
     width: 420,
     render: (view, props) => {
-      const sessionId = props && typeof props.sessionId === "string" ? props.sessionId : ""
-      const directory = props && typeof props.directory === "string" ? props.directory : ""
+      const sessionId = activeSessionId(props && props.sessionId) || ""
+      const directory =
+        (props && typeof props.directory === "string" && props.directory !== "" ? props.directory : "") ||
+        activeDirectory(undefined, sessionId) ||
+        ""
       const shell = (children) => ui.col({ w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 }, children)
       return view.Memo("uni-team", `${sessionId}:${changed.Version()}`, () => {
         if (!sessionId || !directory) {
```

### `gui/locales/en.json` (M, +7/-7)

```diff
@@ -6,23 +6,23 @@
   "mode.full": "full",
   "mode.full.detail": "orchestrator + Team + guards",
   "pill.label": "Uni · {{mode}}",
-  "pill.title": "orchestrator.uni mode: {{mode}} ({{source}}). Click to switch.",
+  "pill.title": "orchestrator.uni mode for this session: {{mode}} ({{source}}). Click to switch.",
   "source.config": "from options.mode",
-  "source.stored": "selected by /uni",
+  "source.stored": "selected for this session (/uni)",
   "menu.reset": "Restore default mode ({{mode}})",
-  "menu.resetDetail": "clear the /uni choice; the plugin default applies again",
+  "menu.resetDetail": "clear this session's /uni choice; options.mode applies again",
   "settings.title": "Plugin mode",
-  "settings.description": "Switch orchestrator.uni between light (orchestrator), team (+Team) and full (+guards & evidence) without reinstalling. The new tools apply from the next request.",
+  "settings.description": "Switch this session's orchestrator.uni mode between light (orchestrator), team (+Team) and full (+guards & evidence). Other sessions keep their own mode; the change applies from this session's next request.",
   "settings.sourceConfig": "Using options.mode ({{mode}})",
-  "settings.sourceStored": "Selected manually; default is {{mode}}",
+  "settings.sourceStored": "Selected for this session; default is {{mode}}",
   "settings.reset": "Use default",
   "settings.loading": "Loading plugin mode…",
-  "settings.noWorkspace": "Open a session to switch the orchestrator.uni mode.",
+  "settings.noWorkspace": "Open a session to switch its orchestrator.uni mode.",
   "team.title": "Team tasks",
   "team.description": "Read-only Team task board of the current session, refreshed live from Team tool activity, member activity and mode changes.",
   "team.loading": "Loading Team tasks…",
   "team.refresh": "Refresh",
-  "team.unavailable": "Team is not active in this server mode (switch to /uni team or /uni full).",
+  "team.unavailable": "Team is not active in this session's mode (switch this session with /uni team or /uni full).",
   "team.disabled": "Team mode is off for this root session. Call team_mode({ enabled: true }) from the root to enable it.",
   "team.tasksTitle": "Tasks: {{count}}",
   "team.tasksEmpty": "No tasks yet",
```

### `gui/locales/ru.json` (M, +7/-7)

```diff
@@ -6,23 +6,23 @@
   "mode.full": "full",
   "mode.full.detail": "оркестратор + Team + guard'ы",
   "pill.label": "Uni · {{mode}}",
-  "pill.title": "Режим orchestrator.uni: {{mode}} ({{source}}). Нажмите, чтобы переключить.",
+  "pill.title": "Режим orchestrator.uni этой сессии: {{mode}} ({{source}}). Нажмите, чтобы переключить.",
   "source.config": "из options.mode",
-  "source.stored": "выбрано через /uni",
+  "source.stored": "выбрано для этой сессии (/uni)",
   "menu.reset": "Вернуть режим по умолчанию ({{mode}})",
-  "menu.resetDetail": "убрать выбор из /uni; снова действует настройка плагина",
+  "menu.resetDetail": "убрать выбор /uni этой сессии; снова действует options.mode",
   "settings.title": "Режим плагина",
-  "settings.description": "Переключает orchestrator.uni между light (оркестратор), team (+Team) и full (+guard'ы и evidence) без переустановки. Новые инструменты применяются со следующего запроса.",
+  "settings.description": "Переключает режим этой сессии orchestrator.uni между light (оркестратор), team (+Team) и full (+guard'ы и evidence). Другие сессии сохраняют свой режим; изменение применяется со следующего запроса этой сессии.",
   "settings.sourceConfig": "Используется options.mode ({{mode}})",
-  "settings.sourceStored": "Выбрано вручную; по умолчанию — {{mode}}",
+  "settings.sourceStored": "Выбрано для этой сессии; по умолчанию — {{mode}}",
   "settings.reset": "Вернуть по умолчанию",
   "settings.loading": "Загрузка режима плагина…",
-  "settings.noWorkspace": "Откройте сессию, чтобы переключить режим orchestrator.uni.",
+  "settings.noWorkspace": "Откройте сессию, чтобы переключить её режим orchestrator.uni.",
   "team.title": "Задачи команды",
   "team.description": "Read-only доска задач Team текущей сессии; обновляется вживую по активности Team-инструментов, активности участников и смене режима.",
   "team.loading": "Загрузка задач Team…",
   "team.refresh": "Обновить",
-  "team.unavailable": "Team не активен в этом режиме сервера (переключите /uni team или /uni full).",
+  "team.unavailable": "Team не активен в режиме этой сессии (переключите её через /uni team или /uni full).",
   "team.disabled": "Командный режим выключен для корневой сессии. Вызовите team_mode({ enabled: true }) из корня, чтобы включить его.",
   "team.tasksTitle": "Задачи: {{count}}",
   "team.tasksEmpty": "Задач пока нет",
```

### `index.ts` (M, +120/-103)

```diff
@@ -55,12 +55,13 @@
  * `"full"` adds the write guard, the protocol guard and the evidence gate on
  * task completion.
  *
- * Runtime switching: `options.mode` is the configured default; `/uni`, the
- * `orchestrator.uni` RPC (`getMode`/`setMode`/`resetMode`) and the Desktop UI
- * persist an explicit per-location choice in plugin storage and replace the
- * active mode layer without restarting the server. `/uni reset` clears the
- * choice and returns to `options.mode`. The event journal and session index
- * stay alive across switches; the next request uses the new tool/agent set.
+ * Runtime switching: `options.mode` is the default for every new root session;
+ * `/uni`, the `orchestrator.uni` RPC (`getMode`/`setMode`/`resetMode`) and the
+ * Desktop UI persist an explicit per-root-session choice in plugin storage.
+ * Child/subagent sessions inherit their root's mode; switching one session
+ * never changes another. The location layer is a static superset and every
+ * request/tool/permission resolves the effective mode of its session. Legacy
+ * per-location v1 mode keys are ignored.
  *
  * The only runtime dependency is `gray-matter` (frontmatter parsing). OpenCode
  * installs package plugin dependencies automatically.
@@ -76,20 +77,15 @@ import { EventJournal, readSessionJournalOptions } from "./lib/event-journal"
 import { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES } from "./lib/locale"
 import { createModeController } from "./lib/mode-controller"
 import { type ModeRpcHandle, registerModeRpc } from "./lib/mode-rpc"
-import {
-  type ModeState,
-  type ModeStorage,
-  type PluginMode,
-  readModeOptions,
-  readStoredPluginMode,
-} from "./lib/plugin-mode"
+import { type ModeStorage, type PluginMode, readModeOptions } from "./lib/plugin-mode"
 import { warnUnknownPluginOptions } from "./lib/plugin-options"
 import { createProtocolGuard, type ProtocolGuardConfig, readProtocolGuardOptions } from "./lib/protocol-guard"
 import { createSessionBudget, readSessionBudgetOptions, type SessionBudgetConfig, safeJson } from "./lib/session-budget"
-import { readTeamOptions, type TeamConfig } from "./lib/team/options"
+import { explicitTeamRequireEvidence, readTeamOptions } from "./lib/team/options"
 import { createTeamService, type TeamService } from "./lib/team/service"
 import { teamToolDefinitions } from "./lib/team/tools"
 import { buildTeamBoard } from "./lib/team/ui-board"
+import { hideTeamToolsForMode } from "./lib/tool-visibility"
 import { registerAuditTools, SessionIndex } from "./lib/tools"
 import { createWriteGuard } from "./lib/write-guard"
 
@@ -589,12 +585,8 @@ async function setup(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
 async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
   warnUnknownPluginOptions(ctx.options, warn)
   const configuredMode = readModeOptions(ctx.options, warn)
-  const locationDirectory = String(ctx.location.directory)
   const locale = readLocaleOptions(ctx.options) ?? pickLocale(localeCandidates())
   const modeStorage = ctx.storage as unknown as ModeStorage
-  const storedMode = await readStoredPluginMode(modeStorage, locationDirectory, warn)
-  const initialMode = storedMode ?? configuredMode
-  const initialSource: "config" | "stored" = storedMode === undefined ? "config" : "stored"
 
   // The kit agents (orchestrator + audit subagents) are part of every mode:
   // `light` is the orchestrator without Team/guards, not a plugin without an
@@ -624,22 +616,35 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
     sessionBudgetBase ??= readSessionBudgetOptions(ctx.options, warn)
     return sessionBudgetBase
   }
-  const teamConfigs = new Map<boolean, TeamConfig>()
-  const teamOptions = (requireEvidenceDefault: boolean): TeamConfig => {
-    let config = teamConfigs.get(requireEvidenceDefault)
-    if (config === undefined) {
-      config = readTeamOptions(ctx.options, warn, requireEvidenceDefault)
-      teamConfigs.set(requireEvidenceDefault, config)
-    }
-    return config
-  }
+  // Team options are parsed once per plugin instance; the evidence default is
+  // resolved dynamically per root mode unless options.team.requireEvidence is
+  // explicitly set by the owner.
+  const teamConfig = readTeamOptions(ctx.options, warn, false)
+  const explicitRequireEvidence = explicitTeamRequireEvidence(ctx.options)
 
-  // The event journal and the session index are instance-scoped: they survive
-  // mode switches so protocol history and the session tree are not lost.
+  // The event journal and the session index are instance-scoped.
   const journal = new EventJournal(ctx.storage, readSessionJournalOptions(ctx.options, warn), warn)
   const sessionIndex = new SessionIndex(ctx.storage)
   await sessionIndex.ensureLoaded()
 
+  const sessionApi = (ctx as { session?: { get?: (input: { sessionID: string }) => Promise<unknown> } }).session
+  const sessionGet =
+    sessionApi !== undefined && typeof sessionApi.get === "function" ? sessionApi.get.bind(sessionApi) : undefined
+  const sessionMode = createModeController({
+    storage: modeStorage,
+    configuredMode,
+    sessionIndex,
+    ...(sessionGet === undefined ? {} : { sessionGet }),
+    warn,
+  })
+  const modeOf = async (sessionID: string): Promise<PluginMode> => {
+    try {
+      return await sessionMode.effectiveModeFor(sessionID)
+    } catch {
+      return configuredMode
+    }
+  }
+
   /**
    * The reference and the kit agents are mode-independent and registered once;
    * switching `light`/`team`/`full` keeps the same orchestrator and subagents
@@ -803,8 +808,9 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
   }
 
   /**
-   * Wrap the Team tools so every successful mutating call announces a board
-   * change to the Desktop Team panel (`teamChanged`): task create/update,
+   * Wrap the Team tools so a `light` session gets a typed refusal even on a
+   * direct call, and every successful mutating call announces a board change
+   * to the Desktop Team panel (`teamChanged`): task create/update,
    * send_message, wait_agent and an explicit team_mode write. Read-only tools
    * and failed calls emit nothing. Results, descriptions and input schemas stay
    * unchanged; a failing or hung event emit is bounded, logged and never breaks
@@ -817,6 +823,15 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
         input: unknown,
         context: { readonly sessionID: string; readonly signal?: AbortSignal },
       ): Promise<{ content: string }> => {
+        if ((await modeOf(context.sessionID)) === "light") {
+          return {
+            content: JSON.stringify({
+              ok: false,
+              code: "TEAM_MODE_UNAVAILABLE",
+              message: "Team is unavailable in light mode for this session; switch this session to team or full first",
+            }),
+          }
+        }
         const result = await definition.execute(input, context)
         try {
           const parsed = JSON.parse(result.content) as { readonly ok?: unknown }
@@ -831,16 +846,18 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
     }))
 
   /**
-   * Register the behavior of one mode. The returned cleanup disposes the layer
-   * in reverse registration order; every step runs even when an earlier one
-   * fails, so a failed mode switch or unload cannot leak hooks/subscriptions.
+   * Register the one static superset layer of this location: per-request tool
+   * visibility, protocol/write guards, the always-on Team service, the session
+   * budget and all core+Team tools. Nothing is replaced on a mode switch; the
+   * cleanup disposes every registration in reverse order.
    */
-  async function activateMode(mode: PluginMode): Promise<Plugin.Cleanup> {
+  async function startLayer(): Promise<Plugin.Cleanup> {
     let protocolGuard: Awaited<ReturnType<typeof createProtocolGuard>> | undefined
     let writeGuard: Awaited<ReturnType<typeof createWriteGuard>> | undefined
     let teamService: TeamService | undefined
     let sessionBudget: Awaited<ReturnType<typeof createSessionBudget>> | undefined
     let toolsCleanup: Plugin.Cleanup | undefined
+    let visibilityHook: { dispose: () => Promise<void> | void } | undefined
     let cleaned = false
 
     const cleanup = async (): Promise<void> => {
@@ -867,40 +884,62 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
       await step("session guard", sessionBudget === undefined ? undefined : () => sessionBudget?.cleanup())
       await step("write guard", writeGuard === undefined ? undefined : () => writeGuard?.cleanup())
       await step("protocol guard", protocolGuard === undefined ? undefined : () => protocolGuard?.cleanup())
+      await step("tool visibility hook", visibilityHook === undefined ? undefined : () => visibilityHook?.dispose())
     }
 
     try {
+      // Register tool filtering BEFORE session-budget's context hook so token
+      // estimates and notes see the tools the model will actually receive.
+      const sessionHooks = (ctx as { session?: { hook?: unknown } }).session
+      if (sessionHooks !== undefined && typeof sessionHooks.hook === "function") {
+        try {
+          const hook = sessionHooks.hook as (
+            name: string,
+            callback: (input: unknown) => Promise<void> | void,
+          ) => Promise<{ dispose: () => Promise<void> | void }>
+          visibilityHook = await hook.call(sessionHooks, "context", async (input: unknown) => {
+            try {
+              const payload = input as { readonly sessionID?: unknown; tools?: unknown } | null | undefined
+              if (payload === null || payload === undefined) return
+              if (typeof payload.sessionID !== "string" || payload.sessionID === "") return
+              const mode = await modeOf(payload.sessionID)
+              hideTeamToolsForMode(payload.tools, mode)
+            } catch {
+              // Fail-open: a visibility failure must not break the request.
+            }
+          })
+        } catch (error) {
+          warn(
+            `tool visibility: cannot register the session context hook (${error instanceof Error ? error.message : String(error)}); Team tools are hidden only by execute-time refusal`,
+          )
+        }
+      } else {
+        warn(
+          "tool visibility: this host exposes no session context hook; Team tools are hidden only by execute-time refusal",
+        )
+      }
       const baseProtocol = protocolGuardConfig()
-      protocolGuard = await createProtocolGuard(
-        ctx,
-        mode === "full" ? baseProtocol : { ...baseProtocol, enabled: false },
-        locale,
+      protocolGuard = await createProtocolGuard(ctx, baseProtocol, locale, warn, { journal, modeOf })
+      writeGuard = await createWriteGuard(ctx, {
+        locationDirectory: String(ctx.location.directory),
         warn,
-        { journal },
-      )
-      writeGuard =
-        mode === "full"
-          ? await createWriteGuard(ctx, {
-              locationDirectory: String(ctx.location.directory),
-              warn,
-              onEvaluate: protocolGuard.recordWrite,
-            })
-          : { available: false, cleanup: async () => {} }
-      const nextTeamService: TeamService | undefined =
-        mode === "light"
-          ? undefined
-          : await createTeamService(ctx, {
-              sessionIndex,
-              config: teamOptions(mode === "full"),
-              warn,
-              onActivityChange: (sessionID) => {
-                // Fire-and-forget: activity events must never block or fail
-                // session execution; emitTeamChanged bounds and logs failures.
-                void emitTeamChanged(sessionID)
-              },
-            })
+        modeOf,
+        onEvaluate: protocolGuard.recordWrite,
+      })
+      const nextTeamService = await createTeamService(ctx, {
+        sessionIndex,
+        config: teamConfig,
+        warn,
+        modeOf,
+        requireEvidenceFor: async (rootID) => explicitRequireEvidence ?? (await modeOf(rootID)) === "full",
+        onActivityChange: (sessionID) => {
+          // Fire-and-forget: activity events must never block or fail
+          // session execution; emitTeamChanged bounds and logs failures.
+          void emitTeamChanged(sessionID)
+        },
+      })
       teamService = nextTeamService
-      if (nextTeamService !== undefined) activeTeamService = nextTeamService
+      activeTeamService = nextTeamService
       const nextSessionBudget = await createSessionBudget(ctx, sessionBudgetConfig(), locale, warn, {
         journal,
         costPolicy,
@@ -913,7 +952,7 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
         protocolGuard,
         warn,
         sessionIndex,
-        ...(nextTeamService === undefined ? {} : { teamTools: withTeamChangeEvents(nextTeamService) }),
+        teamTools: withTeamChangeEvents(nextTeamService),
       })
       return cleanup
     } catch (error) {
@@ -922,23 +961,15 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
     }
   }
 
-  const controller = createModeController({
-    directory: locationDirectory,
-    storage: modeStorage,
-    configuredMode,
-    initialMode,
-    initialSource,
-    apply: activateMode,
-    warn,
-  })
   let commandsCleanup: Plugin.Cleanup | undefined
+  let layerCleanup: Plugin.Cleanup | undefined
 
   try {
-    await controller.start()
-    rpcHandle = await registerModeRpc(ctx, controller, warn, {
-      getTeamBoard: (sessionID, signal) => buildTeamBoard(activeTeamService, sessionID, signal),
+    layerCleanup = await startLayer()
+    rpcHandle = await registerModeRpc(ctx, sessionMode, warn, {
+      getTeamBoard: (sessionID, signal) => buildTeamBoard(activeTeamService, sessionID, signal, modeOf),
     })
-    controller.setOnChange(async (state: ModeState) => {
+    sessionMode.setOnChange(async (state) => {
       if (rpcHandle === undefined) return
       try {
         await rpcHandle.emitChanged(state)
@@ -946,27 +977,7 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
         warn(`plugin mode: cannot emit the changed event (${error instanceof Error ? error.message : String(error)})`)
       }
     })
-    const initialRpc = rpcHandle
-    if (initialRpc !== undefined) {
-      // Announce the initial state once the plugin instance is loaded (the
-      // Desktop window may already be open with the composer pill waiting).
-      try {
-        await boundedWait(
-          Promise.resolve().then(() => initialRpc.emitChanged(controller.state())),
-          DEFAULT_BOUNDED_WAIT_MS,
-          "initial mode event",
-        )
-      } catch (error) {
-        if (isTimeoutError(error)) {
-          warn(`plugin mode: initial mode event timed out after ${DEFAULT_BOUNDED_WAIT_MS} ms`)
-        } else {
-          warn(
-            `plugin mode: cannot emit the initial mode event (${error instanceof Error ? error.message : String(error)})`,
-          )
-        }
-      }
-    }
-    commandsCleanup = await registerKitCommands(ctx, locale, journal, { modeController: controller })
+    commandsCleanup = await registerKitCommands(ctx, locale, journal, { modeController: sessionMode })
   } catch (error) {
     if (commandsCleanup !== undefined) {
       await cleanupWithWarn("commands cleanup", commandsCleanup)
@@ -975,10 +986,13 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
       await cleanupWithWarn("mode RPC cleanup", rpcHandle.cleanup)
     }
     try {
-      await controller.dispose()
+      await sessionMode.dispose()
     } catch {
       // controller cleanup reports its own failures
     }
+    if (layerCleanup !== undefined) {
+      await cleanupWithWarn("mode layer cleanup", layerCleanup)
+    }
     await disposeStaticTransforms()
     await journal.flush().catch(() => undefined)
     throw error
@@ -996,9 +1010,9 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
         if (firstError === undefined) firstError = error
       }
     }
-    // Reverse registration order: commands, mode RPC, mode layer (tools, team,
-    // session guard, write/protocol guards), static transforms (agent, reference),
-    // then the journal.
+    // Reverse registration order: commands, mode RPC, mode store, static layer
+    // (tools, team, session guard, write/protocol guards, visibility), static
+    // transforms (agent, reference), then the journal.
     await attempt(async () => {
       if (commandsCleanup !== undefined) await boundedCleanup("commands cleanup", commandsCleanup)
     })
@@ -1006,7 +1020,10 @@ async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
       if (rpcHandle !== undefined) await cleanupWithWarn("mode RPC cleanup", rpcHandle.cleanup)
     })
     await attempt(async () => {
-      await controller.dispose()
+      await sessionMode.dispose()
+    })
+    await attempt(async () => {
+      if (layerCleanup !== undefined) await boundedCleanup("mode layer cleanup", layerCleanup)
     })
     await attempt(disposeStaticTransforms)
     await attempt(async () => {
```

### `lib/commands.ts` (M, +19/-19)

```diff
@@ -22,9 +22,9 @@ function commandArgs(text: string): string {
 
 /** Controller surface `/uni` needs from the plugin mode controller. */
 export interface CommandModeController {
-  state(): ModeState
-  setMode(mode: PluginMode): Promise<ModeState>
-  resetMode(): Promise<ModeState>
+  state(sessionID: string): ModeState | Promise<ModeState>
+  setMode(sessionID: string, mode: PluginMode): Promise<ModeState>
+  resetMode(sessionID: string): Promise<ModeState>
 }
 
 const DESCRIPTIONS: Record<
@@ -35,13 +35,13 @@ const DESCRIPTIONS: Record<
     agentsMd: "Создать или проверить AGENTS.md по шаблону context-efficiency.md.",
     spec: "Создать или проверить SPEC.md по шаблону context-efficiency.md.",
     handoff: "Сформировать handoff среза по шаблону session-discipline.md.",
-    uni: "Показать или переключить режим плагина: light | team | full | reset.",
+    uni: "Показать или переключить режим этой сессии: light | team | full | reset.",
   },
   en: {
     agentsMd: "Create or audit AGENTS.md using the context-efficiency.md template.",
     spec: "Create or audit SPEC.md using the context-efficiency.md template.",
     handoff: "Write the slice handoff using the session-discipline.md template.",
-    uni: "Show or switch the plugin mode: light | team | full | reset.",
+    uni: "Show or switch this session's mode: light | team | full | reset.",
   },
 }
 
@@ -53,12 +53,12 @@ function modeSourceLabel(locale: CommandLocale, state: ModeState): string {
 function uniStatusText(locale: CommandLocale, state: ModeState): string {
   if (locale === "ru") {
     return (
-      `Режим orchestrator.uni: ${state.mode} (${modeSourceLabel(locale, state)}; ` +
+      `Режим orchestrator.uni этой сессии: ${state.mode} (${modeSourceLabel(locale, state)}; ` +
       `options.mode: ${state.configuredMode}). Доступно: /uni light | team | full | reset.`
     )
   }
   return (
-    `orchestrator.uni mode: ${state.mode} (${modeSourceLabel(locale, state)}; ` +
+    `orchestrator.uni mode for this session: ${state.mode} (${modeSourceLabel(locale, state)}; ` +
     `options.mode: ${state.configuredMode}). Use /uni light | team | full | reset.`
   )
 }
@@ -66,23 +66,23 @@ function uniStatusText(locale: CommandLocale, state: ModeState): string {
 function uniSwitchText(locale: CommandLocale, state: ModeState, previous: PluginMode): string {
   if (state.mode === previous) {
     return locale === "ru"
-      ? `Режим orchestrator.uni уже "${state.mode}".`
-      : `orchestrator.uni mode is already "${state.mode}".`
+      ? `Режим orchestrator.uni этой сессии уже "${state.mode}".`
+      : `orchestrator.uni mode for this session is already "${state.mode}".`
   }
   return locale === "ru"
-    ? `Режим orchestrator.uni переключён: ${previous} → ${state.mode}. Новый слой режима (инструменты, Team, guard'ы) применяется со следующего запроса.`
-    : `orchestrator.uni mode switched: ${previous} → ${state.mode}. The new mode layer (tools, Team, guards) applies from the next request.`
+    ? `Режим orchestrator.uni этой сессии переключён: ${previous} → ${state.mode}. Он применяется со следующего запроса этой сессии (дочерние сессии наследуют режим корня).`
+    : `orchestrator.uni mode for this session switched: ${previous} → ${state.mode}. It applies from this session's next request (child sessions inherit the root mode).`
 }
 
 function uniResetText(locale: CommandLocale, state: ModeState, previous: PluginMode): string {
   if (state.mode === previous) {
     return locale === "ru"
-      ? `Выбор /uni сброшен; режим остаётся "${state.mode}" (options.mode).`
-      : `The /uni choice was cleared; the mode stays "${state.mode}" (options.mode).`
+      ? `Выбор /uni для этой сессии сброшен; режим остаётся "${state.mode}" (options.mode).`
+      : `The /uni choice for this session was cleared; the mode stays "${state.mode}" (options.mode).`
   }
   return locale === "ru"
-    ? `Выбор /uni сброшен: ${previous} → ${state.mode} (options.mode).`
-    : `The /uni choice was cleared: ${previous} → ${state.mode} (options.mode).`
+    ? `Выбор /uni для этой сессии сброшен: ${previous} → ${state.mode} (options.mode).`
+    : `The /uni choice for this session was cleared: ${previous} → ${state.mode} (options.mode).`
 }
 
 function uniInvalidText(locale: CommandLocale, argument: string): string {
@@ -392,19 +392,19 @@ export async function registerKitCommands(
           execute: async (input) => {
             try {
               const argument = commandArgs(input.prompt.text).trim().toLowerCase()
-              const previous = modeController.state().mode
+              const previous = (await modeController.state(input.sessionID)).mode
               let next: ModeState
               let text: string
               if (argument === "") {
-                next = modeController.state()
+                next = await modeController.state(input.sessionID)
                 text = uniStatusText(locale, next)
               } else if (argument === "reset") {
-                next = await modeController.resetMode()
+                next = await modeController.resetMode(input.sessionID)
                 text = uniResetText(locale, next, previous)
               } else {
                 const mode = parsePluginMode(argument)
                 if (mode === undefined) throw new Error(uniInvalidText(locale, argument))
-                next = await modeController.setMode(mode)
+                next = await modeController.setMode(input.sessionID, mode)
                 text = uniSwitchText(locale, next, previous)
               }
               await notifyMode(ctx, input.sessionID, text, next.mode, timeoutMs)
```

### `lib/mode-controller.ts` (M, +27/-316)

```diff
@@ -1,325 +1,36 @@
 /**
- * mode-controller — serialized, persistent runtime switching between the
- * plugin's `light`, `team` and `full` layers.
+ * mode-controller — compatibility facade over the per-root-session mode store.
  *
- * The controller owns:
- * - the initial mode (`stored` override, else `options.mode`);
- * - the active mode layer through an async `apply(mode)` factory returning a
- *   cleanup; a switch disposes the previous layer and activates the next one;
- * - persistence of explicit choices per location (`setMode` stores, `resetMode`
- *   removes the key and returns to `options.mode`);
- * - serialization of concurrent switches and a fail-safe rollback to the
- *   previous mode + stored value when a new layer cannot be activated.
+ * There is no layer replacement anymore: the plugin registers one static
+ * superset layer per location and every hook/tool/guard resolves the effective
+ * mode of its session through this controller. The controller keeps the old
+ * method names (`state`, `resolve`, `setMode`, `resetMode`) plus the explicit
+ * per-session API (`resolveSessionRoot`, `effectiveModeFor`,
+ * `getSessionModeState`, `setSessionMode`, `resetSessionMode`, `invalidate`).
  */
-
-import type { Plugin } from "@opencode/plugin"
-import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
-import {
-  type ModeSource,
-  type ModeState,
-  type ModeStorage,
-  modeStorageKey,
-  type PluginMode,
-  parsePluginMode,
-  storedModeRecord,
-} from "./plugin-mode"
-import { errorMessage } from "./util"
-
-export interface ModeControllerOptions {
-  /** Workspace directory whose persisted choice this instance owns. */
-  readonly directory: string
-  /**
-   * Plugin storage (`ctx.storage`); missing/partial storage keeps reads fail-open.
-   * `setMode` requires both `set` and `remove`, and resetting an existing
-   * override requires `remove`; both fail closed on partial storage. Resetting
-   * without an override is a no-op.
-   */
-  readonly storage?: ModeStorage | undefined
-  /** `options.mode` resolved at setup time. */
-  readonly configuredMode: PluginMode
-  /** Initial effective mode (stored override or configured mode). */
-  readonly initialMode: PluginMode
-  /** Where `initialMode` came from. */
-  readonly initialSource: ModeSource
-  /** Build and register one mode layer; the returned cleanup removes it. */
-  readonly apply: (mode: PluginMode) => Promise<Plugin.Cleanup>
-  /** Warning sink for cleanup/listener failures. */
-  readonly warn?: (message: string) => void
-  /** Bound for one storage call. */
-  readonly timeoutMs?: number
-  /** Bound for one layer apply or cleanup call, ms. Default `max(timeoutMs, 5000)`. */
-  readonly layerTimeoutMs?: number
-}
-
-export interface ModeController {
-  /** Current effective state plus the configured mode. */
-  state(): ModeState
-  /** Activate the initial layer during setup. */
-  start(): Promise<void>
-  /** Persist and activate an explicit mode choice. */
-  setMode(mode: string): Promise<ModeState>
-  /** Remove the stored choice and return to `options.mode`. */
-  resetMode(): Promise<ModeState>
-  /** Observe state changes (RPC event emitter, tests). */
-  setOnChange(listener: ((state: ModeState) => Promise<void> | void) | undefined): void
-  /** Dispose the active layer; idempotent; queued behind an in-flight switch. */
-  dispose(): Promise<void>
+import type { ModeState, PluginMode } from "./plugin-mode"
+import { createSessionModeService, type SessionModeService, type SessionModeServiceOptions } from "./session-mode"
+
+export interface ModeControllerOptions extends SessionModeServiceOptions {}
+
+export interface ModeController extends SessionModeService {
+  /** Alias of `getSessionModeState`. */
+  state(sessionID: string): Promise<ModeState>
+  /** Alias of `effectiveModeFor`. */
+  resolve(sessionID: string): Promise<PluginMode>
+  /** Alias of `setSessionMode`. */
+  setMode(sessionID: string, mode: string): Promise<ModeState>
+  /** Alias of `resetSessionMode`. */
+  resetMode(sessionID: string): Promise<ModeState>
 }
 
 export function createModeController(options: ModeControllerOptions): ModeController {
-  const warn = options.warn ?? (() => {})
-  const timeoutMs = options.timeoutMs ?? DEFAULT_BOUNDED_WAIT_MS
-  const layerTimeoutMs = options.layerTimeoutMs ?? Math.max(timeoutMs, 5_000)
-  const storage = options.storage
-  const key = modeStorageKey(options.directory)
-  const configuredMode = options.configuredMode
-  let state: ModeState = {
-    mode: options.initialMode,
-    source: options.initialSource,
-    configuredMode,
-  }
-  let persistedMode: PluginMode | undefined = options.initialSource === "stored" ? options.initialMode : undefined
-  let layer: Plugin.Cleanup | undefined
-  let disposed = false
-  let started = false
-  let listener: ((state: ModeState) => Promise<void> | void) | undefined
-
-  // Every state transition runs on one promise chain so two concurrent
-  // `/uni`/RPC requests cannot interleave their dispose/apply sequences.
-  let tail: Promise<void> = Promise.resolve()
-  function serialize<T>(task: () => Promise<T>): Promise<T> {
-    const result = tail.then(task, task)
-    tail = result.then(
-      () => undefined,
-      () => undefined,
-    )
-    return result
-  }
-
-  async function notify(next: ModeState): Promise<void> {
-    const current = listener
-    if (current === undefined) return
-    try {
-      await boundedWait(
-        Promise.resolve().then(() => current(next)),
-        timeoutMs,
-        "plugin mode change listener",
-      )
-    } catch (error) {
-      if (isTimeoutError(error)) {
-        warn(`plugin mode: change listener timed out after ${timeoutMs} ms`)
-      } else {
-        warn(`plugin mode: change listener failed (${errorMessage(error)})`)
-      }
-    }
-  }
-
-  /** Run one storage mutation exactly as requested; `undefined` removes the key. */
-  function persistTarget(target: PluginMode | undefined): Promise<void> {
-    if (target === undefined) {
-      if (storage === undefined || typeof storage.remove !== "function") return Promise.resolve()
-      return Promise.resolve(storage.remove(key))
-    }
-    if (storage === undefined || typeof storage.set !== "function") {
-      return Promise.reject(new Error("plugin storage is unavailable"))
-    }
-    return Promise.resolve(storage.set(key, storedModeRecord(target)))
-  }
-
-  /**
-   * A timed-out storage call may still settle and mutate the key after the
-   * caller has seen the error. Once it settles, re-apply the logical persisted
-   * choice through the serialized queue so a late write cannot win.
-   *
-   * The reconcile is one-shot: its own timed write never schedules another
-   * reconcile (a persistently slow storage would loop forever), and nothing is
-   * written once the controller is disposed.
-   */
-  function scheduleReconcile(): void {
-    if (disposed) return
-    void serialize(async () => {
-      if (disposed) return
-      try {
-        await boundedPersist("plugin mode reconcile", persistedMode, false)
-      } catch (error) {
-        warn(`plugin mode: cannot restore the stored mode (${errorMessage(error)})`)
-      }
-    })
-  }
-
-  async function boundedPersist(
-    what: string,
-    target: PluginMode | undefined,
-    reconcileOnTimeout = true,
-  ): Promise<void> {
-    const raw = persistTarget(target)
-    try {
-      await boundedWait(raw, timeoutMs, what)
-    } catch (error) {
-      if (reconcileOnTimeout && isTimeoutError(error)) {
-        const reconcile = (): void => scheduleReconcile()
-        raw.then(reconcile, reconcile)
-      }
-      throw error
-    }
-  }
-
-  async function storageWrite(mode: PluginMode): Promise<void> {
-    if (storage === undefined || typeof storage.set !== "function") throw new Error("plugin storage is unavailable")
-    await boundedPersist("plugin mode write", mode)
-  }
-
-  async function storageRemove(): Promise<void> {
-    if (storage === undefined || typeof storage.remove !== "function") return
-    await boundedPersist("plugin mode clear", undefined)
-  }
-
-  async function runCleanup(cleanup: Plugin.Cleanup, what: string): Promise<void> {
-    try {
-      await boundedWait(
-        Promise.resolve().then(() => cleanup()),
-        layerTimeoutMs,
-        `plugin mode ${what}`,
-      )
-    } catch (error) {
-      if (isTimeoutError(error)) {
-        warn(`plugin mode: ${what} timed out after ${layerTimeoutMs} ms`)
-      } else {
-        warn(`plugin mode: ${what} failed (${errorMessage(error)})`)
-      }
-    }
-  }
-
-  async function replaceLayer(mode: PluginMode): Promise<void> {
-    const previous = layer
-    layer = undefined
-    if (previous !== undefined) {
-      await runCleanup(previous, "previous layer cleanup")
-    }
-    const applying = Promise.resolve().then(() => options.apply(mode))
-    try {
-      layer = await boundedWait(applying, layerTimeoutMs, "plugin mode layer apply")
-    } catch (error) {
-      if (isTimeoutError(error)) {
-        warn(`plugin mode: layer apply timed out after ${layerTimeoutMs} ms`)
-        // The late apply may still resolve with a cleanup; run it so a timed-out
-        // switch does not leak the layer it eventually created.
-        void applying.then(
-          (cleanup) => {
-            if (typeof cleanup === "function") void runCleanup(cleanup, "late layer cleanup")
-          },
-          (lateError) => {
-            warn(`plugin mode: late layer apply failed (${errorMessage(lateError)})`)
-          },
-        )
-      }
-      throw error
-    }
-  }
-
-  async function start(): Promise<void> {
-    if (started) return
-    started = true
-    await replaceLayer(state.mode)
-  }
-
-  async function setMode(rawMode: string): Promise<ModeState> {
-    return serialize(async () => {
-      if (disposed) throw new Error("plugin mode controller is disposed")
-      const nextMode = parsePluginMode(rawMode)
-      if (nextMode === undefined) throw new Error(`unknown plugin mode: ${JSON.stringify(rawMode)}`)
-      if (storage === undefined || typeof storage.set !== "function" || typeof storage.remove !== "function") {
-        throw new Error("plugin storage is unavailable; the mode cannot be persisted")
-      }
-      const previousState = state
-      const previousPersisted = persistedMode
-      await storageWrite(nextMode)
-      if (nextMode !== state.mode) {
-        try {
-          await replaceLayer(nextMode)
-        } catch (error) {
-          // The new layer did not activate: restore the stored choice and the
-          // previous layer so a failed switch does not leave the instance dead.
-          try {
-            if (previousPersisted === undefined) await storageRemove()
-            else await storageWrite(previousPersisted)
-          } catch (restoreError) {
-            warn(`plugin mode: cannot restore the stored mode (${errorMessage(restoreError)})`)
-          }
-          try {
-            await replaceLayer(previousState.mode)
-          } catch (restoreError) {
-            warn(`plugin mode: cannot restore the previous layer (${errorMessage(restoreError)})`)
-          }
-          throw error
-        }
-      }
-      persistedMode = nextMode
-      const nextState: ModeState = { mode: nextMode, source: "stored", configuredMode }
-      const changed = nextState.mode !== state.mode || nextState.source !== state.source
-      state = nextState
-      if (changed) await notify(nextState)
-      return nextState
-    })
-  }
-
-  async function resetMode(): Promise<ModeState> {
-    return serialize(async () => {
-      if (disposed) throw new Error("plugin mode controller is disposed")
-      if (persistedMode === undefined && state.source === "config") return state
-      const previousState = state
-      const previousPersisted = persistedMode
-      if (previousPersisted === undefined) return state
-      if (storage === undefined || typeof storage.remove !== "function") {
-        throw new Error("plugin storage is unavailable; the mode cannot be reset")
-      }
-      await storageRemove()
-      if (configuredMode !== state.mode) {
-        try {
-          await replaceLayer(configuredMode)
-        } catch (error) {
-          try {
-            await storageWrite(previousPersisted)
-          } catch (restoreError) {
-            warn(`plugin mode: cannot restore the stored mode (${errorMessage(restoreError)})`)
-          }
-          try {
-            await replaceLayer(previousState.mode)
-          } catch (restoreError) {
-            warn(`plugin mode: cannot restore the previous layer (${errorMessage(restoreError)})`)
-          }
-          throw error
-        }
-      }
-      persistedMode = undefined
-      const nextState: ModeState = { mode: configuredMode, source: "config", configuredMode }
-      const changed = nextState.mode !== state.mode || nextState.source !== state.source
-      state = nextState
-      if (changed) await notify(nextState)
-      return nextState
-    })
-  }
-
-  async function dispose(): Promise<void> {
-    await serialize(async () => {
-      if (disposed) return
-      disposed = true
-      const previous = layer
-      layer = undefined
-      if (previous !== undefined) {
-        await runCleanup(previous, "layer cleanup")
-      }
-    })
-  }
-
+  const service = createSessionModeService(options)
   return {
-    state: () => state,
-    start,
-    setMode,
-    resetMode,
-    setOnChange: (nextListener) => {
-      listener = nextListener
-    },
-    dispose,
+    ...service,
+    state: (sessionID) => service.getSessionModeState(sessionID),
+    resolve: (sessionID) => service.effectiveModeFor(sessionID),
+    setMode: (sessionID, mode) => service.setSessionMode(sessionID, mode),
+    resetMode: (sessionID) => service.resetSessionMode(sessionID),
   }
 }
```

### `lib/mode-rpc.ts` (M, +59/-13)

```diff
@@ -10,7 +10,13 @@
 import type { Plugin, Rpc } from "@opencode/plugin"
 import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
 import type { ModeController } from "./mode-controller"
-import { type ModeState, PLUGIN_MODES, parsePluginMode } from "./plugin-mode"
+import {
+  MODE_SESSION_ID_MAX_LENGTH,
+  type ModeState,
+  modeSessionIDError,
+  PLUGIN_MODES,
+  parsePluginMode,
+} from "./plugin-mode"
 import {
   emptyTeamBoard,
   TEAM_BOARD_JSON_SCHEMA,
@@ -25,9 +31,12 @@ export const MODE_RPC_ID = "orchestrator.uni"
 
 const MODE_JSON_SCHEMA = { type: "string", enum: [...PLUGIN_MODES] } as const
 
-const EMPTY_INPUT_JSON_SCHEMA = {
+const SESSION_INPUT_JSON_SCHEMA = {
   type: "object",
-  properties: {},
+  properties: {
+    sessionID: { type: "string", minLength: 1, maxLength: MODE_SESSION_ID_MAX_LENGTH },
+  },
+  required: ["sessionID"],
   additionalProperties: false,
 } as const
 
@@ -37,8 +46,9 @@ const MODE_STATE_JSON_SCHEMA = {
     mode: MODE_JSON_SCHEMA,
     source: { type: "string", enum: ["config", "stored"] },
     configuredMode: MODE_JSON_SCHEMA,
+    sessionID: { type: "string" },
   },
-  required: ["mode", "source", "configuredMode"],
+  required: ["mode", "source", "configuredMode", "sessionID"],
   additionalProperties: false,
 } as const
 
@@ -72,12 +82,26 @@ export interface ModeRpcDeps {
 export const PluginModeRpc = {
   id: MODE_RPC_ID,
   methods: {
-    getMode: { input: EMPTY_INPUT_JSON_SCHEMA, output: MODE_STATE_JSON_SCHEMA },
+    getMode: {
+      input: SESSION_INPUT_JSON_SCHEMA,
+      output: MODE_STATE_JSON_SCHEMA,
+      errors: {
+        mode_error: {
+          type: "object",
+          properties: { message: { type: "string" } },
+          required: ["message"],
+          additionalProperties: false,
+        },
+      },
+    },
     setMode: {
       input: {
         type: "object",
-        properties: { mode: MODE_JSON_SCHEMA },
-        required: ["mode"],
+        properties: {
+          sessionID: { type: "string", minLength: 1, maxLength: MODE_SESSION_ID_MAX_LENGTH },
+          mode: MODE_JSON_SCHEMA,
+        },
+        required: ["sessionID", "mode"],
         additionalProperties: false,
       },
       output: MODE_STATE_JSON_SCHEMA,
@@ -91,7 +115,7 @@ export const PluginModeRpc = {
       },
     },
     resetMode: {
-      input: EMPTY_INPUT_JSON_SCHEMA,
+      input: SESSION_INPUT_JSON_SCHEMA,
       output: MODE_STATE_JSON_SCHEMA,
       errors: {
         mode_error: {
@@ -157,21 +181,43 @@ export async function registerModeRpc(
     const pending = Promise.resolve().then(
       () =>
         registerRpc(PluginModeRpc, {
-          getMode: async () => controller.state(),
+          getMode: async (input, context) => {
+            const sessionID = (input as { readonly sessionID?: unknown } | undefined)?.sessionID
+            const invalid = modeSessionIDError(sessionID)
+            if (invalid !== undefined || typeof sessionID !== "string") {
+              return fail(context, new Error(invalid ?? "sessionID must be a non-empty string")) as never
+            }
+            try {
+              return await controller.state(sessionID)
+            } catch (error) {
+              return fail(context, error) as never
+            }
+          },
           setMode: async (input, context) => {
-            const mode = parsePluginMode((input as { readonly mode?: unknown }).mode)
+            const record = input as { readonly sessionID?: unknown; readonly mode?: unknown } | undefined
+            const sessionID = record?.sessionID
+            const invalid = modeSessionIDError(sessionID)
+            if (invalid !== undefined || typeof sessionID !== "string") {
+              return fail(context, new Error(invalid ?? "sessionID must be a non-empty string")) as never
+            }
+            const mode = parsePluginMode(record?.mode)
             if (mode === undefined) {
               return fail(context, new Error("mode must be one of light, team, full")) as never
             }
             try {
-              return await controller.setMode(mode)
+              return await controller.setMode(sessionID, mode)
             } catch (error) {
               return fail(context, error) as never
             }
           },
-          resetMode: async (_input, context) => {
+          resetMode: async (input, context) => {
+            const sessionID = (input as { readonly sessionID?: unknown } | undefined)?.sessionID
+            const invalid = modeSessionIDError(sessionID)
+            if (invalid !== undefined || typeof sessionID !== "string") {
+              return fail(context, new Error(invalid ?? "sessionID must be a non-empty string")) as never
+            }
             try {
-              return await controller.resetMode()
+              return await controller.resetMode(sessionID)
             } catch (error) {
               return fail(context, error) as never
             }
```

### `lib/plugin-mode.ts` (M, +40/-31)

```diff
@@ -1,13 +1,12 @@
 /**
- * plugin-mode — operating modes of the plugin, their per-location storage and
- * the pure helpers shared by `/uni`, the mode RPC and the Desktop GUI part.
+ * plugin-mode — operating modes of the plugin, their per-session-root storage
+ * and the pure helpers shared by `/uni`, the mode RPC and the Desktop GUI part.
  *
- * `options.mode` stays the configured default; an explicit `/uni` (or Desktop
- * UI/RPC) choice is stored per location under one plugin-storage key so two
- * workspaces on the same OpenCode server can run different modes and the eval
- * and live-smoke temporary projects keep their configured mode.
+ * `options.mode` stays the configured default for every new root session; an
+ * explicit `/uni` (or Desktop UI/RPC) choice is stored under the root session
+ * id and inherited by its descendants. Legacy per-location v1 keys are ignored
+ * on purpose (the mode is no longer a workspace setting).
  */
-import path from "node:path"
 import { boundedWait, DEFAULT_BOUNDED_WAIT_MS } from "./bounded"
 import { safeJson } from "./session-budget-options"
 import { encodeStorageKeySegment } from "./storage-keys"
@@ -30,23 +29,27 @@ export interface ModeState {
   readonly mode: PluginMode
   readonly source: ModeSource
   readonly configuredMode: PluginMode
+  /** Session the state was requested for (its root owns the stored override). */
+  readonly sessionID: string
 }
 
-/** Plugin storage prefix; the normalized location directory is appended as one encoded segment. */
-export const MODE_STORAGE_KEY_PREFIX = "orchestrator.uni/plugin-mode/v1/"
+/** Plugin storage prefix; the root session id is appended as one encoded segment. */
+export const MODE_STORAGE_KEY_PREFIX = "orchestrator.uni/plugin-mode/v2/session/"
+
+/** Legacy per-directory prefix; read nowhere and kept only for diagnostics/tests. */
+export const LEGACY_MODE_STORAGE_KEY_PREFIX = "orchestrator.uni/plugin-mode/v1/"
 
 /** Stored override record; `version` lets a future shape be rejected instead of misread. */
 export interface StoredModeRecord {
-  readonly version: 1
+  readonly version: 2
   readonly mode: PluginMode
 }
 
 /**
  * Minimal storage surface needed to read/write/clear the persisted mode choice.
- * Reads fail open without `get`; `setMode` requires both `set` and `remove`
- * (fail-closed on partial storage) and clearing an existing override
- * (`resetMode`) requires `remove` (fail-closed too); `resetMode` without an
- * override is a no-op even without `remove`.
+ * Reads fail open without `get`; setting an override requires `set` and
+ * clearing an existing override requires `remove` (both fail closed on partial
+ * storage); `resetMode` without an override is a no-op even without `remove`.
  */
 export interface ModeStorage {
   readonly get?: (key: string) => Promise<unknown> | unknown
@@ -78,48 +81,54 @@ export function readModeOptions(options: unknown, warn: (message: string) => voi
   return DEFAULT_PLUGIN_MODE
 }
 
-/** Normalize a workspace directory for the per-location storage key (Windows paths are case-insensitive). */
-export function normalizeModeDirectory(directory: string): string {
-  const resolved = path.resolve(directory)
-  return process.platform === "win32" ? resolved.toLowerCase() : resolved
+/** Longest accepted session id for a per-session mode key. */
+export const MODE_SESSION_ID_MAX_LENGTH = 512
+
+/** Validation message for a session-mode id, or `undefined` when valid. */
+export function modeSessionIDError(sessionID: unknown): string | undefined {
+  if (typeof sessionID !== "string" || sessionID.trim() === "") return "sessionID must be a non-empty string"
+  if (sessionID.length > MODE_SESSION_ID_MAX_LENGTH) {
+    return `sessionID must be at most ${MODE_SESSION_ID_MAX_LENGTH} characters`
+  }
+  return undefined
 }
 
-/** Storage key of the persisted mode override for one location directory. */
-export function modeStorageKey(directory: string): string {
-  return `${MODE_STORAGE_KEY_PREFIX}${encodeStorageKeySegment(normalizeModeDirectory(directory))}`
+/** Storage key of the persisted mode override for one root session. */
+export function sessionModeStorageKey(sessionID: string): string {
+  return `${MODE_STORAGE_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`
 }
 
 /** Storage document written by an explicit mode selection. */
 export function storedModeRecord(mode: PluginMode): StoredModeRecord {
-  return { version: 1, mode }
+  return { version: 2, mode }
 }
 
-/** Decode a stored record; `undefined` for anything that is not `{version:1, mode}`. */
+/** Decode a stored record; `undefined` for anything that is not `{version:2, mode}`. */
 export function parseStoredModeRecord(raw: unknown): PluginMode | undefined {
   const record = asRecord(raw)
-  if (record === undefined || record.version !== 1) return undefined
+  if (record === undefined || record.version !== 2) return undefined
   return parsePluginMode(record.mode)
 }
 
 /**
- * Read the persisted override for one location. Storage failures, timeouts and
- * malformed documents are reported once and treated as "no override" so setup
- * stays fail-open and `options.mode` applies.
+ * Read the persisted override for one root session. Storage failures, timeouts
+ * and malformed documents are treated as "no override" so reads stay fail-open
+ * and `options.mode` applies. Legacy v1 per-directory keys are never consulted.
  */
-export async function readStoredPluginMode(
+export async function readStoredSessionMode(
   storage: ModeStorage | undefined,
-  directory: string,
+  sessionID: string,
   warn: (message: string) => void = defaultWarn,
   timeoutMs: number = DEFAULT_BOUNDED_WAIT_MS,
 ): Promise<PluginMode | undefined> {
   if (storage === undefined || typeof storage.get !== "function") return undefined
-  const key = modeStorageKey(directory)
+  const key = sessionModeStorageKey(sessionID)
   try {
     const raw = await boundedWait(Promise.resolve(storage.get(key)), timeoutMs, "plugin mode read")
     if (raw === undefined || raw === null) return undefined
     const mode = parseStoredModeRecord(raw)
     if (mode === undefined) {
-      warn(`plugin mode: stored value for ${JSON.stringify(normalizeModeDirectory(directory))} is invalid, ignored`)
+      warn(`plugin mode: stored value for session ${JSON.stringify(sessionID)} is invalid, ignored`)
     }
     return mode
   } catch (error) {
```

### `lib/protocol-guard/runtime.ts` (M, +18/-31)

```diff
@@ -30,10 +30,12 @@ import {
   emptyState,
   eventSubscriber,
   loopSignature,
+  modeIsFull,
   type ProtocolGuard,
   type ProtocolGuardRuntime,
   type ProtocolSnapshot,
   type RootState,
+  rootOfSession,
   SEEN_TERMINAL_EVENTS,
   type SessionEventLike,
   type SessionRecord,
@@ -43,7 +45,7 @@ import {
   TerminalDedupe,
   unavailableGuard,
 } from "./state"
-import { attributeSourceWrites } from "./writes"
+import { createWriteRecorder } from "./writes"
 
 /**
  * Register the protocol guard. Never throws: a host without the event stream or
@@ -102,6 +104,8 @@ export async function createProtocolGuard(
   let disposed = false
   let registration: { dispose: () => Promise<void> | void } | undefined
 
+  const isFullMode = (sessionID: string): Promise<boolean> => modeIsFull(runtime, sessionID)
+
   const stateFor = (rootID: string): RootState => {
     let state = roots.get(rootID)
     if (state === undefined) {
@@ -128,20 +132,7 @@ export async function createProtocolGuard(
   }
 
   /** Every known parent link above `sessionID`; the topmost id is the root. */
-  const rootOf = (sessionID: string): string => {
-    let current = sessionID
-    const seen = new Set<string>()
-    while (!seen.has(current)) {
-      seen.add(current)
-      const parentID = sessions.get(current)?.parentID
-      if (parentID === undefined || parentID === "") return current
-      // A parent that is not a known session (deleted, or not seen yet) ends the
-      // chain at the current session: the orphan is its own root.
-      if (!sessions.has(parentID)) return current
-      current = parentID
-    }
-    return current
-  }
+  const rootOf = (sessionID: string): string => rootOfSession(sessions, sessionID)
 
   /** Add `delta` to one root's incremental write total, dropping zeros. */
   const addRootWrites = (rootID: string, delta: number): void => {
@@ -513,6 +504,7 @@ export async function createProtocolGuard(
     // P1 is the orchestrator's metric only: build/general/plan roots must not
     // emit warnings or journal/metadata snapshots.
     if (normalizeAgent(record?.agent) !== "orchestrator") return
+    if (!(await isFullMode(sessionID))) return
     if (!terminalDedupe.remember(event)) return
     // The session may have been moved (the host resolves a relative artifact
     // path against the current directory): refresh once per terminal, bounded
@@ -536,6 +528,7 @@ export async function createProtocolGuard(
     // not steal it from the root.
     const rootID = rootOf(sessionID)
     if (rootID !== sessionID) return
+    if (!(await isFullMode(rootID))) return
     const state = roots.get(rootID)
     if (state === undefined) return
     try {
@@ -611,22 +604,15 @@ export async function createProtocolGuard(
   // Last barrier: no path may surface as an unhandled rejection.
   void streamTask.catch(() => {})
 
-  const recordWrite: ProtocolGuard["recordWrite"] = (event) => {
-    try {
-      if (event.action !== "edit" || event.effect === "deny") return
-      const sessionID = event.sessionID
-      if (typeof sessionID !== "string" || sessionID === "") return
-      attributeSourceWrites(event, sessionID, directoryOf(sessionID), {
-        writes,
-        invalidateArtifacts,
-        addRootWrites,
-        rootOf,
-        boundWrites,
-      })
-    } catch {
-      // Fail-open: observation must never affect the guarded edit.
-    }
-  }
+  const recordWrite: ProtocolGuard["recordWrite"] = createWriteRecorder({
+    ...(runtime.modeOf === undefined ? {} : { modeOf: runtime.modeOf }),
+    directoryOf,
+    writes,
+    invalidateArtifacts,
+    addRootWrites,
+    rootOf,
+    boundWrites,
+  })
 
   return {
     available: true,
@@ -634,6 +620,7 @@ export async function createProtocolGuard(
     recordWrite,
     snapshot: async (sessionID: string): Promise<ProtocolSnapshot | undefined> => {
       if (disposed) return undefined
+      if (!(await isFullMode(sessionID))) return undefined
       const rootID = rootOf(sessionID)
       const state = roots.get(rootID)
       if (state !== undefined) return snapshotOf(state)
```

### `lib/protocol-guard/state.ts` (M, +31/-1)

```diff
@@ -5,6 +5,7 @@
 
 import type { Plugin } from "@opencode/plugin"
 import type { EventJournal } from "../event-journal"
+import type { PluginMode } from "../plugin-mode"
 import { closeIteratorQuietly } from "../session-budget"
 import { type LoopKind, normalizeAgent, type ProtocolGuardConfig } from "./options"
 
@@ -18,6 +19,11 @@ export interface ProtocolGuardRuntime {
   readonly artifactCacheTtlMs?: number
   /** Test seam for the cache clock; production uses `Date.now`. */
   readonly now?: () => number
+  /**
+   * Effective plugin mode of a session: the guard observes, warns, journals and
+   * reports snapshots only while the session's root is in `full` mode.
+   */
+  readonly modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>
 }
 
 /** One root's latest snapshot, as exposed to `session_stats` and metadata. */
@@ -59,7 +65,7 @@ export interface ProtocolGuard extends ProtocolGuardReport {
     readonly action: string
     readonly resources: readonly string[]
     readonly effect: "allow" | "deny" | "ask"
-  }) => void
+  }) => void | Promise<void>
   /** Internal counters of the incremental scan (tests and diagnostics; no paths). */
   readonly diagnostics: () => ProtocolGuardDiagnostics
 }
@@ -132,6 +138,30 @@ export interface SessionEventLike {
   }
 }
 
+/** Root of `sessionID`'s known parent chain; unknown parents end the walk, `seen` cuts cycles. */
+export function rootOfSession(sessions: ReadonlyMap<string, SessionRecord>, sessionID: string): string {
+  let current = sessionID
+  const seen = new Set<string>()
+  while (!seen.has(current)) {
+    seen.add(current)
+    const parentID = sessions.get(current)?.parentID
+    if (parentID === undefined || parentID === "") return current
+    if (!sessions.has(parentID)) return current
+    current = parentID
+  }
+  return current
+}
+
+/** The guard observes/classifies/reports only while the session's root is in `full` mode. */
+export async function modeIsFull(runtime: ProtocolGuardRuntime, sessionID: string): Promise<boolean> {
+  if (runtime.modeOf === undefined) return true
+  try {
+    return (await runtime.modeOf(sessionID)) === "full"
+  } catch {
+    return false
+  }
+}
+
 export const TERMINAL_EVENTS: ReadonlySet<string> = new Set([
   "session.idle",
   "session.execution.succeeded",
```

### `lib/protocol-guard/writes.ts` (M, +45/-0)

```diff
@@ -7,6 +7,7 @@
  * artifact writes, denied edits and shell writes are not counted. The guard's
  * maps stay owned by the runtime; this module only computes the increment.
  */
+import type { PluginMode } from "../plugin-mode"
 import { decideEdit } from "../write-guard"
 
 /** Subset of a write-guard evaluation the attribution reads. */
@@ -56,3 +57,47 @@ export function attributeSourceWrites(
     return 0
   }
 }
+
+export interface WriteRecorderDeps {
+  readonly modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>
+  readonly directoryOf: (sessionID: string) => string
+  readonly writes: Map<string, number>
+  readonly invalidateArtifacts: (directory: string | undefined) => void
+  readonly addRootWrites: (rootID: string, delta: number) => void
+  readonly rootOf: (sessionID: string) => string
+  readonly boundWrites: () => void
+}
+
+/**
+ * Build the write-guard observer: attribute source writes only while the
+ * session's root is in `full` mode; other modes (and lookup failures) are
+ * ignored fail-open. Async `modeOf` results are awaited by the write guard.
+ */
+export function createWriteRecorder(deps: WriteRecorderDeps): (event: WriteEvaluation) => void | Promise<void> {
+  return (event) => {
+    try {
+      if (event.action !== "edit" || event.effect === "deny") return
+      const sessionID = event.sessionID
+      if (typeof sessionID !== "string" || sessionID === "") return
+      const attribute = (): void => {
+        attributeSourceWrites(event, sessionID, deps.directoryOf(sessionID), deps)
+      }
+      if (deps.modeOf === undefined) {
+        attribute()
+        return
+      }
+      const mode = deps.modeOf(sessionID)
+      if (typeof (mode as Promise<unknown>)?.then === "function") {
+        return Promise.resolve(mode).then(
+          (resolved) => {
+            if (resolved === "full") attribute()
+          },
+          () => undefined,
+        )
+      }
+      if (mode === "full") attribute()
+    } catch {
+      // Fail-open: observation must never affect the guarded edit.
+    }
+  }
+}
```

### `lib/session-mode.ts` (A, +313/-0)

```diff
new file mode 100644
@@ -0,0 +1,313 @@
+/**
+ * session-mode — per-root-session mode storage, root-tree inheritance and
+ * serialized persistence.
+ *
+ * The effective mode of a session is the stored override of its root session
+ * (children and subagents inherit it), else `options.mode`. Storage reads fail
+ * open to the configured mode with one bounded warning; writes fail closed and
+ * reconcile once after a timed-out call.
+ */
+import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
+import {
+  type ModeState,
+  type ModeStorage,
+  modeSessionIDError,
+  type PluginMode,
+  parsePluginMode,
+  readStoredSessionMode,
+  sessionModeStorageKey,
+  storedModeRecord,
+} from "./plugin-mode"
+import type { SessionIndex } from "./tools/session-index"
+import { asRecord, errorMessage } from "./util"
+
+const MAX_ROOT_DEPTH = 32
+
+export interface SessionModeServiceOptions {
+  /** Plugin storage (`ctx.storage`); missing storage keeps reads fail-open. */
+  readonly storage?: ModeStorage | undefined
+  /** `options.mode`, the default for every new root session. */
+  readonly configuredMode: PluginMode
+  /** Session index used for synchronous parent chains. */
+  readonly sessionIndex?: Pick<SessionIndex, "rootOf">
+  /** Bounded `ctx.session.get` fallback for parents unknown to the index. */
+  readonly sessionGet?: (input: { readonly sessionID: string }) => Promise<unknown>
+  /** Warning sink (defaults to a silent sink; the plugin passes its warn). */
+  readonly warn?: (message: string) => void
+  /** Bound for one storage/session call, ms. */
+  readonly timeoutMs?: number
+}
+
+export interface SessionModeService {
+  /** Root session id of `sessionID` (cycle-safe, bounded). */
+  resolveSessionRoot(sessionID: string): Promise<string>
+  /** Effective mode of the session (inherited from its root). */
+  effectiveModeFor(sessionID: string): Promise<PluginMode>
+  /** Effective state for `sessionID` (stored override of its root or config). */
+  getSessionModeState(sessionID: string): Promise<ModeState>
+  /** Persist an explicit mode override on the session's root. */
+  setSessionMode(sessionID: string, mode: string): Promise<ModeState>
+  /** Remove the root's override and return to `options.mode`. */
+  resetSessionMode(sessionID: string): Promise<ModeState>
+  /** Drop cached root/override lookups (all, or one session). */
+  invalidate(sessionID?: string): void
+  /** Observe effective state changes (RPC event emitter, tests). */
+  setOnChange(listener: ((state: ModeState) => Promise<void> | void) | undefined): void
+  /** Stop accepting writes; queued behind an in-flight mutation. */
+  dispose(): Promise<void>
+}
+
+export function createSessionModeService(options: SessionModeServiceOptions): SessionModeService {
+  const warn = options.warn ?? (() => {})
+  const timeoutMs = options.timeoutMs ?? DEFAULT_BOUNDED_WAIT_MS
+  const storage = options.storage
+  const configuredMode = options.configuredMode
+  const index = options.sessionIndex
+  const sessionGet = options.sessionGet
+
+  const roots = new Map<string, string>()
+  /** rootID → stored override; `null` caches "no override". */
+  const overrides = new Map<string, PluginMode | null>()
+  const loading = new Map<string, Promise<PluginMode | null>>()
+  const warned = new Set<string>()
+  let listener: ((state: ModeState) => Promise<void> | void) | undefined
+  let disposed = false
+
+  let tail: Promise<void> = Promise.resolve()
+  function serialize<T>(task: () => Promise<T>): Promise<T> {
+    const result = tail.then(task, task)
+    tail = result.then(
+      () => undefined,
+      () => undefined,
+    )
+    return result
+  }
+
+  const warnOnce = (key: string, message: string): void => {
+    if (warned.has(key)) return
+    warned.add(key)
+    warn(message)
+  }
+
+  const validateSession = (sessionID: string): void => {
+    const invalid = modeSessionIDError(sessionID)
+    if (invalid !== undefined) throw new Error(invalid)
+  }
+
+  async function resolveSessionRoot(sessionID: string): Promise<string> {
+    if (typeof sessionID !== "string" || sessionID === "") return sessionID
+    const cached = roots.get(sessionID)
+    if (cached !== undefined) return cached
+    let current = index?.rootOf(sessionID) ?? sessionID
+    const seen = new Set<string>([current])
+    for (let depth = 0; depth < MAX_ROOT_DEPTH; depth += 1) {
+      if (sessionGet === undefined) break
+      let parentID: string | undefined
+      try {
+        const info = await boundedWait(
+          Promise.resolve(sessionGet({ sessionID: current })),
+          timeoutMs,
+          "session mode root lookup",
+        )
+        const record = asRecord(info)
+        if (typeof record?.parentID === "string" && record.parentID !== "") parentID = record.parentID
+      } catch (error) {
+        warnOnce(
+          `root-read:${current}`,
+          `plugin mode: cannot resolve the session parent (${errorMessage(error)}); using ${
+            current === sessionID ? "the session as its root" : "the last known ancestor"
+          }`,
+        )
+        break
+      }
+      if (parentID === undefined) break
+      const next = index?.rootOf(parentID) ?? parentID
+      if (next === current || seen.has(next)) break
+      seen.add(next)
+      current = next
+    }
+    roots.set(sessionID, current)
+    return current
+  }
+
+  async function loadOverride(rootID: string): Promise<PluginMode | null> {
+    if (overrides.has(rootID)) return overrides.get(rootID) ?? null
+    const pending = loading.get(rootID)
+    if (pending !== undefined) return pending
+    const load = (async () => {
+      const mode = await readStoredSessionMode(
+        storage,
+        rootID,
+        (message) => warnOnce(`read:${rootID}`, message),
+        timeoutMs,
+      )
+      const value = mode ?? null
+      overrides.set(rootID, value)
+      return value
+    })()
+    loading.set(rootID, load)
+    try {
+      return await load
+    } finally {
+      loading.delete(rootID)
+    }
+  }
+
+  const stateOf = (sessionID: string, override: PluginMode | null): ModeState =>
+    override === null
+      ? { mode: configuredMode, source: "config", configuredMode, sessionID }
+      : { mode: override, source: "stored", configuredMode, sessionID }
+
+  async function getSessionModeState(sessionID: string): Promise<ModeState> {
+    validateSession(sessionID)
+    const rootID = await resolveSessionRoot(sessionID)
+    const override = await loadOverride(rootID)
+    return stateOf(sessionID, override)
+  }
+
+  async function effectiveModeFor(sessionID: string): Promise<PluginMode> {
+    validateSession(sessionID)
+    const rootID = await resolveSessionRoot(sessionID)
+    const override = await loadOverride(rootID)
+    return override ?? configuredMode
+  }
+
+  async function notify(next: ModeState): Promise<void> {
+    const current = listener
+    if (current === undefined) return
+    try {
+      await boundedWait(
+        Promise.resolve().then(() => current(next)),
+        timeoutMs,
+        "plugin mode change listener",
+      )
+    } catch (error) {
+      if (isTimeoutError(error)) {
+        warn(`plugin mode: change listener timed out after ${timeoutMs} ms`)
+      } else {
+        warn(`plugin mode: change listener failed (${errorMessage(error)})`)
+      }
+    }
+  }
+
+  const persistTarget = (rootID: string, target: PluginMode | undefined): Promise<void> => {
+    const key = sessionModeStorageKey(rootID)
+    if (target === undefined) {
+      if (storage === undefined || typeof storage.remove !== "function") return Promise.resolve()
+      return Promise.resolve(storage.remove(key))
+    }
+    if (storage === undefined || typeof storage.set !== "function") {
+      return Promise.reject(new Error("plugin storage is unavailable; the mode cannot be persisted"))
+    }
+    return Promise.resolve(storage.set(key, storedModeRecord(target)))
+  }
+
+  function scheduleReconcile(rootID: string, target: PluginMode | undefined): void {
+    if (disposed) return
+    void serialize(async () => {
+      if (disposed) return
+      try {
+        await boundedPersist(rootID, target, target, "plugin mode reconcile", false)
+      } catch (error) {
+        warn(`plugin mode: cannot restore the stored mode (${errorMessage(error)})`)
+      }
+    })
+  }
+
+  async function boundedPersist(
+    rootID: string,
+    target: PluginMode | undefined,
+    reconcileTarget: PluginMode | undefined,
+    what: string,
+    reconcileOnTimeout = true,
+  ): Promise<void> {
+    const raw = persistTarget(rootID, target)
+    try {
+      await boundedWait(raw, timeoutMs, what)
+    } catch (error) {
+      if (reconcileOnTimeout && isTimeoutError(error)) {
+        const reconcile = (): void => scheduleReconcile(rootID, reconcileTarget)
+        raw.then(reconcile, reconcile)
+      }
+      throw error
+    }
+  }
+
+  async function setSessionMode(sessionID: string, rawMode: string): Promise<ModeState> {
+    validateSession(sessionID)
+    return serialize(async () => {
+      if (disposed) throw new Error("plugin mode controller is disposed")
+      const nextMode = parsePluginMode(rawMode)
+      if (nextMode === undefined) throw new Error(`unknown plugin mode: ${JSON.stringify(rawMode)}`)
+      if (storage === undefined || typeof storage.set !== "function") {
+        throw new Error("plugin storage is unavailable; the mode cannot be persisted")
+      }
+      const rootID = await resolveSessionRoot(sessionID)
+      const previousOverride = await loadOverride(rootID)
+      const previousState = stateOf(sessionID, previousOverride)
+      await boundedPersist(rootID, nextMode, previousOverride ?? undefined, "plugin mode write")
+      overrides.set(rootID, nextMode)
+      const nextState: ModeState = { mode: nextMode, source: "stored", configuredMode, sessionID }
+      if (nextState.mode !== previousState.mode || nextState.source !== previousState.source) {
+        await notify(nextState)
+      }
+      return nextState
+    })
+  }
+
+  async function resetSessionMode(sessionID: string): Promise<ModeState> {
+    validateSession(sessionID)
+    return serialize(async () => {
+      if (disposed) throw new Error("plugin mode controller is disposed")
+      const rootID = await resolveSessionRoot(sessionID)
+      const previousOverride = await loadOverride(rootID)
+      const previousState = stateOf(sessionID, previousOverride)
+      if (previousOverride === null) return previousState
+      if (storage === undefined || typeof storage.remove !== "function") {
+        throw new Error("plugin storage is unavailable; the mode cannot be reset")
+      }
+      await boundedPersist(rootID, undefined, previousOverride, "plugin mode clear")
+      overrides.set(rootID, null)
+      const nextState: ModeState = { mode: configuredMode, source: "config", configuredMode, sessionID }
+      if (nextState.mode !== previousState.mode || nextState.source !== previousState.source) {
+        await notify(nextState)
+      }
+      return nextState
+    })
+  }
+
+  function invalidate(sessionID?: string): void {
+    if (sessionID === undefined) {
+      roots.clear()
+      overrides.clear()
+      warned.clear()
+      return
+    }
+    const rootID = roots.get(sessionID)
+    roots.delete(sessionID)
+    if (rootID !== undefined) {
+      overrides.delete(rootID)
+      warned.delete(`read:${rootID}`)
+    }
+  }
+
+  async function dispose(): Promise<void> {
+    await serialize(async () => {
+      disposed = true
+      listener = undefined
+    })
+  }
+
+  return {
+    resolveSessionRoot,
+    effectiveModeFor,
+    getSessionModeState,
+    setSessionMode,
+    resetSessionMode,
+    invalidate,
+    setOnChange: (nextListener) => {
+      listener = nextListener
+    },
+    dispose,
+  }
+}
```

### `lib/team/options.ts` (M, +11/-0)

```diff
@@ -53,6 +53,17 @@ export const DEFAULT_TEAM_CONFIG: TeamConfig = {
   maxLogEvents: 2000,
 }
 
+/**
+ * Explicit `options.team.requireEvidence` boolean, or `undefined` when absent
+ * (or invalid, in which case `readTeamOptions` already warned). Lets the
+ * runtime apply the per-root mode policy (full → true, team → false) only when
+ * the owner did not pin the evidence gate.
+ */
+export function explicitTeamRequireEvidence(options: unknown): boolean | undefined {
+  const raw = asRecord(asRecord(options)?.team)?.requireEvidence
+  return typeof raw === "boolean" ? raw : undefined
+}
+
 function readBoolean(raw: unknown, fallback: boolean, where: string, warn: Warn): boolean {
   if (raw === undefined) return fallback
   if (typeof raw === "boolean") return raw
```

### `lib/team/service.ts` (M, +62/-2)

```diff
@@ -17,6 +17,7 @@
  */
 import type { Plugin } from "@opencode/plugin"
 import { boundedWait, isTimeoutError } from "../bounded"
+import type { PluginMode } from "../plugin-mode"
 import type { SessionIndex } from "../tools"
 import { asRecord, errorMessage } from "../util"
 import {
@@ -171,6 +172,10 @@ export interface TeamServiceOptions {
   readonly onActivityChange?: (sessionID: string) => void
   /** Disable the event subscription (tests drive `handleEvent` directly). */
   readonly events?: boolean
+  /** Effective plugin mode of a session; `light` disables every Team operation/event. */
+  readonly modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>
+  /** Dynamic evidence policy per root; explicit options.team.requireEvidence wins in index.ts. */
+  readonly requireEvidenceFor?: (rootID: string) => boolean | Promise<boolean>
 }
 
 export interface TeamService {
@@ -296,6 +301,29 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
     maxMessagesKept: config.maxMessagesKept,
     requireEvidence: config.requireEvidence,
   }
+  const rawModeOf = options.modeOf
+  const modeOf = async (sessionID: string): Promise<PluginMode> => {
+    if (rawModeOf === undefined) return "team"
+    try {
+      return await rawModeOf(sessionID)
+    } catch {
+      // Fail-open: a mode lookup failure must not turn Team off for a team/full root.
+      return "team"
+    }
+  }
+  const requireTeamMode = async (rootId: string): Promise<void> => {
+    if ((await modeOf(rootId)) === "light") {
+      throw new TeamError(
+        "TEAM_MODE_UNAVAILABLE",
+        "Team is unavailable in light mode for this session; switch this session to team or full first",
+      )
+    }
+  }
+  const teamModeAllowed = async (sessionID: string): Promise<boolean> => (await modeOf(sessionID)) !== "light"
+  const limitsFor = async (rootId: string): Promise<TeamLimits> => {
+    if (options.requireEvidenceFor === undefined) return limits
+    return { ...limits, requireEvidence: await options.requireEvidenceFor(rootId) }
+  }
   const now = options.now ?? Date.now
   const timeoutMs = options.timeoutMs ?? 1000
   const pollMs = options.pollMs ?? WAIT_POLL_MS
@@ -594,6 +622,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
     const record = inputRecord(args)
     const enabled = optionalBoolean(record.enabled, "enabled")
     const { rootId, caller } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
     if (enabled === undefined) {
       const state = await ledger.read(rootId, signal)
       return modeReport(rootId, state)
@@ -618,6 +647,8 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
   const createTask = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskView> => {
     const record = inputRecord(args)
     const { rootId } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
+    const rootLimits = await limitsFor(rootId)
     let committed: TeamState | undefined
     const view = await ledger.transact(
       rootId,
@@ -633,7 +664,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
             evidenceRequired: record.evidence_required,
           },
           tx.now,
-          limits,
+          rootLimits,
         )
         const event = taskEvent(snapshot)
         tx.append(event)
@@ -650,6 +681,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
     if (typeof taskId !== "string" || taskId.trim() === "") throw invalid('"task_id" must be a non-empty string')
     const id = taskId.trim()
     const { rootId } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
     const state = await ledger.read(rootId, signal)
     requireEnabled(state)
     const task = state.tasks.find((candidate) => candidate.id === id)
@@ -677,6 +709,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
       throw invalid('"owner" and "unowned" filters cannot be combined')
     }
     const { rootId, members } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
     let ownerId: string | undefined
     if (typeof record.owner === "string" && record.owner !== "") {
       const target = findMember(members, record.owner)
@@ -707,6 +740,8 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
   const updateTask = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamTaskView> => {
     const record = inputRecord(args)
     const { rootId, caller, members } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
+    const rootLimits = await limitsFor(rootId)
     let reassignTo: { id: string; name: string } | null | undefined
     if (record.action === "reassign") {
       if (record.owner === undefined || record.owner === null || record.owner === "") {
@@ -743,7 +778,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
               ...(reassignTo === undefined ? {} : { reassignTo }),
             },
             tx.now,
-            limits,
+            rootLimits,
             (evidence) => evidenceCheck(caller, evidence),
           )
           const event = taskEvent(snapshot)
@@ -848,6 +883,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
       throw invalid('"to" must be a member name, "lead" or a session id')
     const toQuery = record.to.trim()
     const { rootId, caller, members } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
     const recipient = findMember(members, toQuery)
     if (recipient === undefined) {
       throw new TeamError("TEAM_NOT_FOUND", `team member "${toQuery}" was not found`, { to: toQuery })
@@ -906,6 +942,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
 
   const listAgents = async (sessionID: string, _signal?: AbortSignal): Promise<TeamAgentsReport> => {
     const rootId = await rootOf(sessionID)
+    await requireTeamMode(rootId)
     const members = await listMembers(rootId)
     return {
       teamRoot: rootId,
@@ -918,6 +955,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
     const requested = optionalInteger(record.timeout_ms, "timeout_ms", 0, config.waitMaxMs)
     const timeout = Math.min(requested ?? config.waitDefaultMs, config.waitMaxMs)
     const { rootId } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
     const deadline = now() + timeout
     while (true) {
       if (signal?.aborted === true) throw new TeamError("TEAM_ABORTED", "wait_agent aborted")
@@ -983,6 +1021,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
       throw invalid('"agent" must be a member name or session id')
     const query = record.agent.trim()
     const rootId = await rootOf(sessionID)
+    await requireTeamMode(rootId)
     const members = await listMembers(rootId)
     const target = findMember(members, query)
     if (target === undefined)
@@ -1020,6 +1059,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
   const teamStats = async (sessionID: string, args: unknown, signal?: AbortSignal): Promise<TeamStatsReport> => {
     inputRecord(args)
     const { rootId } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
     const state = await ledger.read(rootId, signal)
     const tasks: Record<string, number> = { pending: 0, in_progress: 0, completed: 0, deleted: 0 }
     for (const task of state.tasks) tasks[task.status] = (tasks[task.status] ?? 0) + 1
@@ -1034,6 +1074,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
    */
   const boardSnapshot = async (sessionID: string, limit: number, signal?: AbortSignal): Promise<TeamBoardSnapshot> => {
     const { rootId, members } = await callerOf(sessionID)
+    await requireTeamMode(rootId)
     const state = await ledger.read(rootId, signal)
     const enabled = isEnabled(state)
     const counts: Record<string, number> = { pending: 0, in_progress: 0, completed: 0, deleted: 0 }
@@ -1070,6 +1111,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
   /** Renew leases of in-progress tasks owned by `sessionID` when less than half the lease remains. */
   const handleActivity = async (sessionID: string): Promise<void> => {
     const rootId = await rootOf(sessionID)
+    if (!(await teamModeAllowed(rootId))) return
     const state = await ledger.read(rootId)
     if (!isEnabled(state)) return
     const at = now()
@@ -1109,6 +1151,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
   /** Release owned in-progress tasks when the owner is dead or ended in a terminal failure. */
   const handleTerminal = async (sessionID: string, deleted: boolean): Promise<void> => {
     const rootId = await rootOf(sessionID)
+    if (!(await teamModeAllowed(rootId))) return
     const state = await ledger.read(rootId)
     if (!isEnabled(state)) return
     const owned = state.tasks.filter((task) => task.status === "in_progress" && task.ownerId === sessionID)
@@ -1162,6 +1205,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
    */
   const handleAutoStarted = async (sessionID: string): Promise<void> => {
     const rootId = await rootOf(sessionID)
+    if (!(await teamModeAllowed(rootId))) return
     if (rootId === sessionID) {
       // Resolve the root and its title outside the ledger lock: the transaction
       // below must not await session.get while it holds the storage lock.
@@ -1290,6 +1334,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
       if (startedCreated !== undefined && startedCreated > eventCreated) return
     }
     const rootId = await rootOf(sessionID)
+    if (!(await teamModeAllowed(rootId))) return
     const state = await ledger.read(rootId)
     if (!isEnabled(state)) return
     const existing = state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
@@ -1320,6 +1365,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
     if (trimmed === "") return
     const subject = clampText(trimmed, MAX_SUBJECT)
     const rootId = await rootOf(sessionID)
+    if (!(await teamModeAllowed(rootId))) return
     if (rootId === sessionID) {
       // Root-only decision: require a positively confirmed root and resolve it
       // outside the ledger lock; an unresolvable session never mutates a ledger.
@@ -1372,6 +1418,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
   /** Tombstone the deleted session's auto task (after terminal release handling). */
   const handleAutoDeleted = async (sessionID: string): Promise<void> => {
     const rootId = await rootOf(sessionID)
+    if (!(await teamModeAllowed(rootId))) return
     const state = await ledger.read(rootId)
     if (!isEnabled(state)) return
     const existing = state.tasks.find((task) => task.origin === "session" && task.sessionID === sessionID)
@@ -1409,6 +1456,7 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
     const status = goal.status
     if (status !== "active" && status !== "paused" && status !== "complete") return
     const rootId = await rootOf(sessionID)
+    if (!(await teamModeAllowed(rootId))) return
     // Only a positively confirmed root session's goal mirrors into the main task;
     // child goals and unresolvable sessions are ignored.
     if (rootId !== sessionID || !(await isConfirmedRoot(sessionID))) return
@@ -1508,6 +1556,18 @@ export async function createTeamService(ctx: Plugin.Context, options: TeamServic
     const data = asRecord(record.data) ?? asRecord(record.properties)
     const sessionID = data?.sessionID
     if (typeof sessionID !== "string" || sessionID === "") return
+    try {
+      if (!(await teamModeAllowed(sessionID))) {
+        if (type === "session.deleted") {
+          // In-memory cleanup only: no ledger write and no teamChanged event.
+          activeSessions.delete(sessionID)
+          lastStartedCreated.delete(sessionID)
+        }
+        return
+      }
+    } catch {
+      // Fail-open: a mode lookup failure must not break the event stream.
+    }
     try {
       if (TEAM_WORKING_EVENTS.has(type)) markActive(sessionID, type === "session.execution.started")
       else if (TEAM_WORKING_CLEAR_EVENTS.has(type)) clearActive(sessionID)
```

### `lib/team/types.ts` (M, +1/-0)

```diff
@@ -59,6 +59,7 @@ export type TeamMessageState = "queued" | "accepted" | "failed" | "read"
 /** Typed Team failure codes. A tool answer carries the code in its JSON body. */
 export type TeamErrorCode =
   | "TEAM_DISABLED"
+  | "TEAM_MODE_UNAVAILABLE"
   | "TEAM_INVALID_ARGUMENT"
   | "TEAM_TASK_NOT_FOUND"
   | "TEAM_TASK_BLOCKED"
```

### `lib/team/ui-board.ts` (M, +11/-0)

```diff
@@ -10,6 +10,7 @@
  * Nothing here mutates the ledger; the RPC output shape is pinned by
  * `TEAM_BOARD_JSON_SCHEMA`.
  */
+import type { PluginMode } from "../plugin-mode"
 import type { TeamService } from "./service"
 import type { TeamTaskStatus } from "./types"
 
@@ -211,10 +212,20 @@ export async function buildTeamBoard(
   service: TeamService | undefined,
   sessionID: string,
   signal?: AbortSignal,
+  modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>,
 ): Promise<TeamBoard> {
   const invalid = teamSessionIDError(sessionID)
   if (invalid !== undefined) throw new Error(invalid)
   if (service === undefined) return emptyTeamBoard()
+  if (modeOf !== undefined) {
+    let mode: PluginMode | undefined
+    try {
+      mode = await modeOf(sessionID)
+    } catch {
+      mode = undefined
+    }
+    if (mode === "light") return emptyTeamBoard()
+  }
   if (!service.available) throw new Error("team service is unavailable: plugin storage is missing")
   const snapshot = await service.boardSnapshot(sessionID, 100, signal)
   const tasks: TeamBoardTask[] = snapshot.tasks.map((task) => ({
```

### `lib/tool-visibility.ts` (A, +45/-0)

```diff
new file mode 100644
@@ -0,0 +1,45 @@
+/**
+ * Per-request Team tool visibility.
+ *
+ * The location tool registry always contains the full superset (core + Team),
+ * because `tool.transform` is location-scoped. In the `session.context` hook a
+ * `light` session hides Team tools from the model request by deleting their
+ * keys from the mutable `input.tools` record; the host builds the provider
+ * tool list from that record after the hook runs.
+ */
+import type { PluginMode } from "./plugin-mode"
+import { TEAM_TOOL_NAMES } from "./team/tools"
+
+const TEAM_TOOL_SET: ReadonlySet<string> = new Set(TEAM_TOOL_NAMES)
+
+/**
+ * Match a Team tool by exact name or by a namespace suffix (`.name` or
+ * `_name`), covering both the harness's `orch_uni.team_mode` and hosts that
+ * flatten the namespace with an underscore / another prefix.
+ */
+export function isTeamToolName(name: string): boolean {
+  if (TEAM_TOOL_SET.has(name)) return true
+  const dot = name.lastIndexOf(".")
+  if (dot >= 0 && TEAM_TOOL_SET.has(name.slice(dot + 1))) return true
+  for (const tool of TEAM_TOOL_NAMES) {
+    if (name.endsWith(`_${tool}`)) return true
+  }
+  return false
+}
+
+/**
+ * Delete Team tools from a mutable `session.context` tools record when the
+ * session is in `light` mode. Returns the number of removed entries; non-light
+ * modes and malformed payloads are left untouched.
+ */
+export function hideTeamToolsForMode(tools: unknown, mode: PluginMode): number {
+  if (mode !== "light" || typeof tools !== "object" || tools === null || Array.isArray(tools)) return 0
+  const record = tools as Record<string, unknown>
+  let removed = 0
+  for (const name of Object.keys(record)) {
+    if (!isTeamToolName(name)) continue
+    delete record[name]
+    removed += 1
+  }
+  return removed
+}
```

### `lib/tools/session-index.ts` (M, +6/-0)

```diff
@@ -271,6 +271,12 @@ export class SessionIndex {
     return result
   }
 
+  /** Known direct parent of `sessionID`, or `undefined` when unknown/root. */
+  parentOf(sessionID: string): string | undefined {
+    const parent = this.entries.get(sessionID)
+    return parent === undefined || parent === "" ? undefined : parent
+  }
+
   /**
    * Root of `sessionID`'s known parent chain. An unknown parent (a session the
    * index never saw, or an entry evicted by the cap) ends the walk at the
```

### `lib/write-guard.ts` (M, +25/-6)

```diff
@@ -58,6 +58,7 @@ import {
   isAbsoluteArtifactPath,
   relativeSegments,
 } from "./artifact-path"
+import type { PluginMode } from "./plugin-mode"
 
 export type { EditDecision } from "./artifact-path"
 export { ARTIFACT_FILE, SOURCE_ROOTS } from "./artifact-path"
@@ -317,6 +318,11 @@ export async function decideEditOnDisk(
 export interface WriteGuardOptions {
   /** Directory the session belongs to; relative resources resolve against it. */
   readonly locationDirectory: string
+  /**
+   * Effective plugin mode of a session; when present the guard acts only for
+   * `full` and leaves every other mode's permission event untouched.
+   */
+  readonly modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>
   /** Reports a missing host API or a registration failure (the guard stays no-op). */
   readonly warn: (message: string) => void
   /**
@@ -325,7 +331,7 @@ export interface WriteGuardOptions {
    * source writes; it never changes the guard's own decision, and a throwing
    * observer is reported once and ignored.
    */
-  readonly onEvaluate?: (event: WriteGuardEvaluation) => void
+  readonly onEvaluate?: (event: WriteGuardEvaluation) => void | Promise<void>
 }
 
 /** One edit evaluation as seen by the observer (final effect included). */
@@ -419,11 +425,11 @@ export async function createWriteGuard(ctx: Plugin.Context, options: WriteGuardO
     // A throwing observer must not influence the guard: it is reported once and
     // ignored, exactly like a host API failure.
     let observerWarned = false
-    const notify = (event: EvaluateEvent): void => {
+    const notify = async (event: EvaluateEvent): Promise<void> => {
       const observer = options.onEvaluate
       if (observer === undefined) return
       try {
-        observer({
+        await observer({
           ...(event.sessionID === undefined ? {} : { sessionID: event.sessionID }),
           ...(event.agent === undefined ? {} : { agent: event.agent }),
           action: event.action,
@@ -444,8 +450,21 @@ export async function createWriteGuard(ctx: Plugin.Context, options: WriteGuardO
       options.warn(message)
     }
     const registration = await permission.hook("evaluate", async (event: EvaluateEvent) => {
+      if (event.action !== "edit") return
+      if (options.modeOf !== undefined) {
+        if (typeof event.sessionID !== "string" || event.sessionID === "") return
+        let mode: PluginMode
+        try {
+          mode = await options.modeOf(event.sessionID)
+        } catch (error) {
+          warnSessionOnce(
+            `write guard: cannot resolve the session mode: ${error instanceof Error ? error.message : String(error)}`,
+          )
+          return
+        }
+        if (mode !== "full") return
+      }
       try {
-        if (event.action !== "edit") return
         if (event.agent === "orchestrator" && event.effect !== "deny") {
           // The session may have been moved since setup: the host resolves the
           // resource against the session's current directory, so the guard must too.
@@ -468,12 +487,12 @@ export async function createWriteGuard(ctx: Plugin.Context, options: WriteGuardO
         }
         // Every edit of every agent, after the decision: the protocol guard counts
         // source writes made by fix-runner/build/general too.
-        notify(event)
+        await notify(event)
       } catch (error) {
         // Fail-open: a broken guard must never break the session it protects.
         options.warn(`write guard: evaluation failed: ${error instanceof Error ? error.message : String(error)}`)
         // The observer still sees the final (unchanged) effect of this edit.
-        if (event.action === "edit") notify(event)
+        await notify(event)
       }
     })
     let disposed = false
```

### `test/consistency.test.ts` (M, +1/-1)

```diff
@@ -466,7 +466,7 @@ describe("team task protocol", () => {
 // R6-5/R7-7: both READMEs state the same shipped test count and the same file
 // count, and the English count equals the pinned constant, so a round that adds
 // tests cannot leave both locales stale at the same old number.
-const SHIPPED_TEST_COUNT = 1241
+const SHIPPED_TEST_COUNT = 1244
 describe("README test count", () => {
   test("both READMEs agree on the shipped test count and 40 files", async () => {
     const guards = [
```

### `test/plugin-mode.test.ts` (M, +556/-684)

```diff
@@ -1,7 +1,7 @@
 /**
- * Unit tests for runtime plugin modes: option/storage helpers, the serialized
- * mode controller (persist/reset/rollback/concurrency), the mode RPC contract
- * and the Desktop GUI part executed against a mocked host.
+ * Unit tests for per-session plugin modes: option/storage helpers, root-tree
+ * inheritance, the serialized mode store, the session-aware RPC contract and
+ * the Desktop GUI part executed against a mocked host.
  */
 import { describe, expect, test } from "bun:test"
 import { readFileSync } from "node:fs"
@@ -12,14 +12,17 @@ import { createModeController, type ModeController } from "../lib/mode-controlle
 import { MODE_RPC_ID, PluginModeRpc, registerModeRpc } from "../lib/mode-rpc"
 import {
   DEFAULT_PLUGIN_MODE,
+  LEGACY_MODE_STORAGE_KEY_PREFIX,
+  MODE_SESSION_ID_MAX_LENGTH,
   MODE_STORAGE_KEY_PREFIX,
+  type ModeState,
   type ModeStorage,
-  modeStorageKey,
-  normalizeModeDirectory,
+  modeSessionIDError,
   parsePluginMode,
   parseStoredModeRecord,
   readModeOptions,
-  readStoredPluginMode,
+  readStoredSessionMode,
+  sessionModeStorageKey,
   storedModeRecord,
 } from "../lib/plugin-mode"
 import { safeJson } from "../lib/session-budget"
@@ -53,54 +56,44 @@ function memoryStorage(): ModeStorage & { readonly map: Map<string, unknown> } {
   }
 }
 
-function recorder(options: { readonly failOn?: (mode: string) => boolean; readonly delayMs?: number } = {}) {
-  const applied: string[] = []
-  const disposed: string[] = []
-  const active = new Set<string>()
-  const apply = async (mode: string): Promise<(() => Promise<void>) | void> => {
-    if (options.delayMs !== undefined) await new Promise((resolve) => setTimeout(resolve, options.delayMs))
-    if (options.failOn?.(mode) === true) throw new Error(`cannot activate ${mode}`)
-    applied.push(mode)
-    active.add(mode)
-    let cleaned = false
-    return async () => {
-      if (cleaned) return
-      cleaned = true
-      active.delete(mode)
-      disposed.push(mode)
-    }
+function fakeIndex(entries: Record<string, string> = {}): { rootOf: (sessionID: string) => string } {
+  const map = new Map(Object.entries(entries))
+  return {
+    rootOf: (sessionID: string) => {
+      let current = sessionID
+      const seen = new Set<string>([current])
+      for (let depth = 0; depth < 64; depth += 1) {
+        const parent = map.get(current)
+        if (parent === undefined || parent === "" || seen.has(parent)) return current
+        seen.add(parent)
+        current = parent
+      }
+      return current
+    },
   }
-  return { apply, applied, disposed, active }
 }
 
 function controllerWith(
   store: ModeStorage,
-  rec: ReturnType<typeof recorder>,
   options: {
     readonly configuredMode?: "light" | "team" | "full"
-    readonly initialMode?: "light" | "team" | "full"
-    readonly initialSource?: "config" | "stored"
     readonly timeoutMs?: number
-    readonly layerTimeoutMs?: number
-    readonly directory?: string
+    readonly index?: Record<string, string>
+    readonly sessionGet?: (input: { readonly sessionID: string }) => Promise<unknown>
   } = {},
 ) {
   const warnings: string[] = []
-  const events: { mode: string; source: string; configuredMode: string }[] = []
-  const configuredMode = options.configuredMode ?? "light"
+  const events: ModeState[] = []
   const controller = createModeController({
-    directory: options.directory ?? path.join(ROOT, "test-workdir"),
     storage: store,
-    configuredMode,
-    initialMode: options.initialMode ?? configuredMode,
-    initialSource: options.initialSource ?? "config",
-    apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
+    configuredMode: options.configuredMode ?? "light",
+    ...(options.index === undefined ? {} : { sessionIndex: fakeIndex(options.index) }),
+    ...(options.sessionGet === undefined ? {} : { sessionGet: options.sessionGet }),
     warn: (message) => warnings.push(message),
     ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
-    ...(options.layerTimeoutMs === undefined ? {} : { layerTimeoutMs: options.layerTimeoutMs }),
   })
   controller.setOnChange((state) => {
-    events.push({ mode: state.mode, source: state.source, configuredMode: state.configuredMode })
+    events.push(state)
   })
   return { controller, warnings, events }
 }
@@ -133,55 +126,65 @@ describe("plugin mode helpers", () => {
     expect(captured[0]).toContain(safeJson({ weird: true }))
   })
 
-  test("mode storage keys are per location, path-safe and case-normalized on Windows", () => {
-    const left = path.join(ROOT, "work", "a")
-    const right = path.join(ROOT, "work", "b")
-    const keyLeft = modeStorageKey(left)
+  test("mode storage keys are per root session, path-safe and use the v2/session prefix", () => {
+    const left = "ses_left/with:odd\\chars"
+    const right = "ses_right"
+    const keyLeft = sessionModeStorageKey(left)
+    expect(MODE_STORAGE_KEY_PREFIX).toBe("orchestrator.uni/plugin-mode/v2/session/")
+    expect(LEGACY_MODE_STORAGE_KEY_PREFIX).toBe("orchestrator.uni/plugin-mode/v1/")
     expect(keyLeft.startsWith(MODE_STORAGE_KEY_PREFIX)).toBe(true)
-    expect(keyLeft).not.toBe(modeStorageKey(right))
-    expect(keyLeft).toBe(modeStorageKey(path.join(left, ".")))
-    if (process.platform === "win32") {
-      expect(modeStorageKey(left.toUpperCase())).toBe(modeStorageKey(left.toLowerCase()))
-    }
-    expect(normalizeModeDirectory(left)).toContain(path.basename(left))
+    expect(keyLeft).not.toBe(sessionModeStorageKey(right))
+    expect(keyLeft).toBe(sessionModeStorageKey("ses_left/with:odd\\chars"))
+    expect(keyLeft).toBe(`${MODE_STORAGE_KEY_PREFIX}${encodeURIComponent(left).replace(/%2F/gi, "%2F")}`)
     const segment = keyLeft.slice(MODE_STORAGE_KEY_PREFIX.length)
     expect(segment).not.toContain("/")
     expect(segment).not.toContain(":")
     expect(segment).not.toContain("\\")
+    expect(MODE_SESSION_ID_MAX_LENGTH).toBe(512)
+    expect(modeSessionIDError("ses_ok")).toBeUndefined()
+    expect(modeSessionIDError("")).toContain("non-empty")
+    expect(modeSessionIDError("x".repeat(513))).toContain("at most 512")
   })
 
-  test("stored records are validated strictly", () => {
-    expect(storedModeRecord("team")).toEqual({ version: 1, mode: "team" })
-    expect(parseStoredModeRecord({ version: 1, mode: "team" })).toBe("team")
-    expect(parseStoredModeRecord({ version: 1, mode: " TEAM " })).toBe("team")
+  test("stored records are validated strictly as version 2", () => {
+    expect(storedModeRecord("team")).toEqual({ version: 2, mode: "team" })
+    expect(parseStoredModeRecord({ version: 2, mode: "team" })).toBe("team")
+    expect(parseStoredModeRecord({ version: 2, mode: " TEAM " })).toBe("team")
     for (const raw of [
       undefined,
       null,
       "team",
       { mode: "team" },
-      { version: 2, mode: "team" },
-      { version: 1, mode: "turbo" },
-      { version: 1 },
+      { version: 1, mode: "team" },
+      { version: 2, mode: "turbo" },
+      { version: 2 },
     ]) {
       expect(parseStoredModeRecord(raw)).toBeUndefined()
     }
   })
 
-  test("readStoredPluginMode reads, warns on corrupt/storage failures and never hangs setup", async () => {
+  test("readStoredSessionMode reads v2 session keys, ignores legacy v1 location keys and fails open", async () => {
     const store = memoryStorage()
-    const directory = path.join(ROOT, "work", "read")
-    expect(await readStoredPluginMode(undefined, directory)).toBeUndefined()
-    expect(await readStoredPluginMode(store, directory)).toBeUndefined()
+    const sessionID = "ses_read"
+    expect(await readStoredSessionMode(undefined, sessionID)).toBeUndefined()
+    expect(await readStoredSessionMode(store, sessionID)).toBeUndefined()
+
+    // Legacy per-directory v1 keys are ignored on purpose.
+    await (store.set as (key: string, value: unknown) => Promise<void>)(
+      `${LEGACY_MODE_STORAGE_KEY_PREFIX}${encodeURIComponent(path.join(ROOT, "work"))}`,
+      { version: 1, mode: "full" },
+    )
+    expect(await readStoredSessionMode(store, sessionID)).toBeUndefined()
 
-    await store.set?.(modeStorageKey(directory), storedModeRecord("full"))
-    expect(await readStoredPluginMode(store, directory)).toBe("full")
+    await store.set?.(sessionModeStorageKey(sessionID), storedModeRecord("full"))
+    expect(await readStoredSessionMode(store, sessionID)).toBe("full")
 
     const warnings: string[] = []
-    await (store.set as (key: string, value: unknown) => Promise<void>)(modeStorageKey(directory), {
+    await (store.set as (key: string, value: unknown) => Promise<void>)(sessionModeStorageKey(sessionID), {
       version: 9,
       mode: "full",
     })
-    expect(await readStoredPluginMode(store, directory, (message) => warnings.push(message))).toBeUndefined()
+    expect(await readStoredSessionMode(store, sessionID, (message: string) => warnings.push(message))).toBeUndefined()
     expect(warnings.some((line) => line.includes("stored value") && line.includes("invalid"))).toBe(true)
 
     const failing: ModeStorage = {
@@ -190,7 +193,7 @@ describe("plugin mode helpers", () => {
       },
     }
     warnings.length = 0
-    expect(await readStoredPluginMode(failing, directory, (message) => warnings.push(message))).toBeUndefined()
+    expect(await readStoredSessionMode(failing, sessionID, (message: string) => warnings.push(message))).toBeUndefined()
     expect(
       warnings.some((line) => line.includes("cannot read the stored mode") && line.includes("storage offline")),
     ).toBe(true)
@@ -198,667 +201,408 @@ describe("plugin mode helpers", () => {
     const hanging: ModeStorage = { get: () => new Promise<never>(() => {}) }
     warnings.length = 0
     const started = Date.now()
-    expect(await readStoredPluginMode(hanging, directory, (message) => warnings.push(message), 30)).toBeUndefined()
+    expect(
+      await readStoredSessionMode(hanging, sessionID, (message: string) => warnings.push(message), 30),
+    ).toBeUndefined()
     expect(Date.now() - started).toBeLessThan(1000)
     expect(warnings.some((line) => line.includes("cannot read the stored mode"))).toBe(true)
   })
 })
 
-describe("mode controller", () => {
-  test("start applies the initial layer once; dispose is idempotent and blocks later switches", async () => {
+describe("per-session mode controller and root inheritance", () => {
+  test("defaults come from options.mode for every session and expose the full service API", async () => {
     const store = memoryStorage()
-    const rec = recorder()
-    const { controller } = controllerWith(store, rec, { configuredMode: "light" })
-    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-    await controller.start()
-    await controller.start()
-    expect(rec.applied).toEqual(["light"])
-    expect([...rec.active]).toEqual(["light"])
+    const { controller } = controllerWith(store, { configuredMode: "team" })
+    expect(await controller.state("ses_a")).toEqual({
+      mode: "team",
+      source: "config",
+      configuredMode: "team",
+      sessionID: "ses_a",
+    })
+    expect(await controller.getSessionModeState("ses_a")).toEqual(await controller.state("ses_a"))
+    expect(await controller.effectiveModeFor("ses_a")).toBe("team")
+    expect(await controller.resolve("ses_a")).toBe("team")
+    expect(await controller.resolveSessionRoot("ses_a")).toBe("ses_a")
+    await controller.invalidate("ses_a")
     await controller.dispose()
     await controller.dispose()
-    expect(rec.disposed).toEqual(["light"])
-    expect(rec.active.size).toBe(0)
-    await expect(controller.setMode("team")).rejects.toThrow("disposed")
   })
 
-  test("start propagates an activation failure and leaves no layer behind", async () => {
+  test("setMode stores a v2 override on one root session and never changes another session", async () => {
     const store = memoryStorage()
-    const rec = recorder({ failOn: (mode) => mode === "full" })
-    const { controller } = controllerWith(store, rec, {
+    const { controller, events } = controllerWith(store, { configuredMode: "light" })
+    const next = await controller.setMode("ses_a", "team")
+    expect(next).toEqual({ mode: "team", source: "stored", configuredMode: "light", sessionID: "ses_a" })
+    expect(store.map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
+    expect(await controller.state("ses_b")).toEqual({
+      mode: "light",
+      source: "config",
       configuredMode: "light",
-      initialMode: "full",
-      initialSource: "stored",
+      sessionID: "ses_b",
     })
-    await expect(controller.start()).rejects.toThrow("cannot activate full")
-    expect(rec.active.size).toBe(0)
-    await controller.dispose()
-    expect(rec.disposed).toEqual([])
-  })
+    expect(events).toEqual([next])
 
-  test("setMode persists, replaces the layer, emits changed only on real changes; resetMode clears the key", async () => {
-    const store = memoryStorage()
-    const rec = recorder()
-    const directory = path.join(ROOT, "work", "set")
-    const { controller, events } = controllerWith(store, rec, { directory })
-    await controller.start()
-
-    expect(await controller.setMode("team")).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
-    expect(store.map.get(modeStorageKey(directory))).toEqual({ version: 1, mode: "team" })
-    expect(rec.applied).toEqual(["light", "team"])
-    expect(rec.disposed).toEqual(["light"])
-    expect(events).toEqual([{ mode: "team", source: "stored", configuredMode: "light" }])
-
-    expect(await controller.setMode("team")).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
-    expect(rec.applied).toEqual(["light", "team"])
+    // Repeated same choice keeps the stored source without a duplicate event.
+    expect(await controller.setMode("ses_a", "team")).toEqual(next)
     expect(events).toHaveLength(1)
 
-    expect(await controller.setMode("full")).toEqual({ mode: "full", source: "stored", configuredMode: "light" })
-    expect(rec.applied).toEqual(["light", "team", "full"])
+    expect(await controller.setMode("ses_b", "full")).toMatchObject({ mode: "full", source: "stored" })
+    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
     expect(events).toHaveLength(2)
 
-    expect(await controller.resetMode()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-    expect(store.map.has(modeStorageKey(directory))).toBe(false)
-    expect(rec.applied).toEqual(["light", "team", "full", "light"])
-    expect(rec.active).toEqual(new Set(["light"]))
-    expect(events.at(-1)).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-
-    // Resetting again is a no-op and does not emit.
-    expect(await controller.resetMode()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
+    expect(await controller.resetMode("ses_a")).toEqual({
+      mode: "light",
+      source: "config",
+      configuredMode: "light",
+      sessionID: "ses_a",
+    })
+    expect(store.map.has(sessionModeStorageKey("ses_a"))).toBe(false)
+    expect(await controller.state("ses_b")).toMatchObject({ mode: "full", source: "stored" })
     expect(events).toHaveLength(3)
-    await controller.dispose()
   })
 
-  test("setMode stores an explicit choice without a layer swap when it equals the current mode", async () => {
+  test("setting the configured mode still persists source=stored and emits a source change", async () => {
     const store = memoryStorage()
-    const rec = recorder()
-    const directory = path.join(ROOT, "work", "same")
-    const { controller, events } = controllerWith(store, rec, { directory })
-    await controller.start()
-    expect(await controller.setMode("light")).toEqual({ mode: "light", source: "stored", configuredMode: "light" })
-    expect(rec.applied).toEqual(["light"])
-    expect(store.map.get(modeStorageKey(directory))).toEqual({ version: 1, mode: "light" })
-    expect(events).toEqual([{ mode: "light", source: "stored", configuredMode: "light" }])
-    await controller.dispose()
-  })
-
-  test("a failing storage write fails the switch without touching the layer", async () => {
-    const rec = recorder()
-    const controller = createModeController({
-      directory: path.join(ROOT, "work", "write-fail"),
-      storage: {
-        set: async () => {
-          throw new Error("storage offline")
-        },
-        remove: async () => {},
-        get: async () => undefined,
-      },
+    const { controller, events } = controllerWith(store, { configuredMode: "light" })
+    expect(await controller.setMode("ses_a", "light")).toEqual({
+      mode: "light",
+      source: "stored",
       configuredMode: "light",
-      initialMode: "light",
-      initialSource: "config",
-      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
-    })
-    await controller.start()
-    await expect(controller.setMode("team")).rejects.toThrow("storage offline")
-    expect(rec.applied).toEqual(["light"])
-    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-    await controller.dispose()
-  })
-
-  test("missing storage makes explicit switches fail closed but leaves reset/status usable", async () => {
-    const rec = recorder()
-    const controller = createModeController({
-      directory: path.join(ROOT, "work", "no-storage"),
+      sessionID: "ses_a",
+    })
+    expect(store.map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "light" })
+    expect(events).toHaveLength(1)
+    // Reset without override is a no-op and works even without remove.
+    const noRemove: ModeStorage = {
+      get: async (key) => store.map.get(key),
+      set: async (key, value) => {
+        store.map.set(key, value)
+      },
+    }
+    const { controller: resetOnly } = controllerWith(noRemove, { configuredMode: "light" })
+    expect(await resetOnly.resetMode("ses_never_stored")).toEqual({
+      mode: "light",
+      source: "config",
       configuredMode: "light",
-      initialMode: "light",
-      initialSource: "config",
-      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
+      sessionID: "ses_never_stored",
     })
-    await controller.start()
-    await expect(controller.setMode("team")).rejects.toThrow(
-      "plugin storage is unavailable; the mode cannot be persisted",
-    )
-    expect(rec.applied).toEqual(["light"])
-    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-    expect(await controller.resetMode()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-    await controller.dispose()
   })
 
-  test("a failing apply rolls back both the layer and the stored choice", async () => {
+  test("root-tree inheritance: child set writes the root key and siblings/descendants inherit", async () => {
     const store = memoryStorage()
-    const rec = recorder({ failOn: (mode) => mode === "full" })
-    const directory = path.join(ROOT, "work", "rollback")
-    const { controller, events } = controllerWith(store, rec, { directory })
-    await controller.start()
-    await controller.setMode("team")
-    events.length = 0
-    rec.applied.length = 0
-    rec.disposed.length = 0
-
-    await expect(controller.setMode("full")).rejects.toThrow("cannot activate full")
-    // The failed full never became active; the previous team layer is active again.
-    expect(controller.state()).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
-    expect(store.map.get(modeStorageKey(directory))).toEqual({ version: 1, mode: "team" })
-    expect(rec.active).toEqual(new Set(["team"]))
-    expect(rec.applied).toEqual(["team"])
-    expect(events).toEqual([])
-    await controller.dispose()
-  })
-
-  test("a failing apply with no previous override removes the written override", async () => {
-    const store = memoryStorage()
-    const rec = recorder({ failOn: (mode) => mode === "full" })
-    const directory = path.join(ROOT, "work", "rollback-remove")
-    const key = modeStorageKey(directory)
-    const { controller, events } = controllerWith(store, rec, { directory })
-    await controller.start()
-    await expect(controller.setMode("full")).rejects.toThrow("cannot activate full")
-    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-    expect(store.map.has(key)).toBe(false)
-    expect(rec.active).toEqual(new Set(["light"]))
-    expect(events).toEqual([])
-    await controller.dispose()
-  })
-
-  test("a failing reset restores the stored choice and the previous layer", async () => {
-    const store = memoryStorage()
-    const directory = path.join(ROOT, "work", "reset-fail")
-    await store.set?.(modeStorageKey(directory), storedModeRecord("full"))
-    const rec = recorder({ failOn: (mode) => mode === "light" })
-    const { controller, events } = controllerWith(store, rec, {
-      directory,
+    const { controller } = controllerWith(store, {
       configuredMode: "light",
-      initialMode: "full",
-      initialSource: "stored",
-    })
-    await controller.start()
-    await expect(controller.resetMode()).rejects.toThrow("cannot activate light")
-    expect(controller.state()).toEqual({ mode: "full", source: "stored", configuredMode: "light" })
-    expect(store.map.get(modeStorageKey(directory))).toEqual({ version: 1, mode: "full" })
-    expect(rec.active).toEqual(new Set(["full"]))
-    expect(events).toEqual([])
-    await controller.dispose()
-  })
-
-  test("concurrent switches are serialized and emitted in order", async () => {
-    const store = memoryStorage()
-    const rec = recorder({ delayMs: 5 })
-    const directory = path.join(ROOT, "work", "concurrent")
-    const { controller, events } = controllerWith(store, rec, { directory })
-    await controller.start()
-    const first = controller.setMode("team")
-    const second = controller.setMode("full")
-    const third = controller.resetMode()
-    expect(await Promise.all([first, second, third])).toEqual([
-      { mode: "team", source: "stored", configuredMode: "light" },
-      { mode: "full", source: "stored", configuredMode: "light" },
-      { mode: "light", source: "config", configuredMode: "light" },
-    ])
-    expect(rec.applied).toEqual(["light", "team", "full", "light"])
-    expect(rec.disposed).toEqual(["light", "team", "full"])
-    expect(rec.active).toEqual(new Set(["light"]))
-    expect(events.map((event) => `${event.mode}:${event.source}`)).toEqual([
-      "team:stored",
-      "full:stored",
-      "light:config",
-    ])
-    expect(store.map.has(modeStorageKey(directory))).toBe(false)
-    await controller.dispose()
+      index: { ses_child: "ses_root", ses_grand: "ses_child", ses_sibling: "ses_root" },
+    })
+    expect(await controller.resolveSessionRoot("ses_grand")).toBe("ses_root")
+    expect(await controller.setMode("ses_child", "team")).toEqual({
+      mode: "team",
+      source: "stored",
+      configuredMode: "light",
+      sessionID: "ses_child",
+    })
+    expect(store.map.has(sessionModeStorageKey("ses_root"))).toBe(true)
+    expect(store.map.has(sessionModeStorageKey("ses_child"))).toBe(false)
+    for (const sessionID of ["ses_root", "ses_child", "ses_grand", "ses_sibling"]) {
+      expect(await controller.state(sessionID)).toEqual({
+        mode: "team",
+        source: "stored",
+        configuredMode: "light",
+        sessionID,
+      })
+      expect(await controller.effectiveModeFor(sessionID)).toBe("team")
+    }
+    // A new root session still starts from options.mode.
+    expect(await controller.state("ses_new")).toMatchObject({ mode: "light", source: "config" })
+    expect(await controller.resetMode("ses_grand")).toEqual({
+      mode: "light",
+      source: "config",
+      configuredMode: "light",
+      sessionID: "ses_grand",
+    })
+    expect(store.map.has(sessionModeStorageKey("ses_root"))).toBe(false)
+    expect(await controller.state("ses_root")).toMatchObject({ mode: "light", source: "config" })
   })
 
-  test("invalid mode values reject without storage writes; a throwing listener is reported but does not fail the switch", async () => {
+  test("bounded session.get fallback resolves parents missing from the index, cuts cycles and fails open", async () => {
     const store = memoryStorage()
-    const rec = recorder()
-    const warnings: string[] = []
-    const directory = path.join(ROOT, "work", "listener")
-    const controller = createModeController({
-      directory,
-      storage: store,
+    const parents: Record<string, string | undefined> = {
+      ses_unknown: "ses_parent",
+      ses_parent: "ses_top",
+      ses_top: undefined,
+      ses_cycle_a: "ses_cycle_b",
+      ses_cycle_b: "ses_cycle_a",
+    }
+    const { controller, warnings } = controllerWith(store, {
       configuredMode: "light",
-      initialMode: "light",
-      initialSource: "config",
-      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
-      warn: (message) => warnings.push(message),
+      sessionGet: async ({ sessionID }) => {
+        const parentID = parents[sessionID]
+        return parentID === undefined ? { id: sessionID } : { id: sessionID, parentID }
+      },
     })
-    controller.setOnChange(() => {
-      throw new Error("listener broke")
+    expect(await controller.resolveSessionRoot("ses_unknown")).toBe("ses_top")
+    await controller.setMode("ses_unknown", "full")
+    expect(store.map.has(sessionModeStorageKey("ses_top"))).toBe(true)
+    expect(await controller.effectiveModeFor("ses_unknown")).toBe("full")
+    const cycleRoot = await controller.resolveSessionRoot("ses_cycle_a")
+    expect(["ses_cycle_a", "ses_cycle_b"]).toContain(cycleRoot)
+
+    const failing = controllerWith(store, {
+      configuredMode: "light",
+      sessionGet: async () => {
+        throw new Error("session store offline")
+      },
     })
-    await controller.start()
-    await expect(controller.setMode("turbo")).rejects.toThrow('unknown plugin mode: "turbo"')
-    expect(store.map.has(modeStorageKey(directory))).toBe(false)
-    expect(await controller.setMode("team")).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
-    expect(warnings.some((line) => line.includes("change listener failed") && line.includes("listener broke"))).toBe(
-      true,
-    )
-    await controller.dispose()
+    expect(await failing.controller.resolveSessionRoot("ses_orphan")).toBe("ses_orphan")
+    expect(await failing.controller.effectiveModeFor("ses_orphan")).toBe("light")
+    expect(failing.warnings.length).toBeGreaterThan(0)
+    expect(warnings).toEqual([])
   })
 
-  test("a hung storage write is bounded by timeoutMs", async () => {
-    const rec = recorder()
-    const controller = createModeController({
-      directory: path.join(ROOT, "work", "hang-write"),
-      storage: {
-        get: async () => undefined,
-        set: () => new Promise<never>(() => {}),
-        remove: async () => {},
-      },
+  test("missing storage makes set fail closed but leaves reads/config and no-op reset usable", async () => {
+    const { controller } = controllerWith(undefined as unknown as ModeStorage)
+    expect(await controller.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
+    await expect(controller.setMode("ses_a", "team")).rejects.toThrow("plugin storage is unavailable")
+    expect(await controller.resetMode("ses_a")).toEqual({
+      mode: "light",
+      source: "config",
       configuredMode: "light",
-      initialMode: "light",
-      initialSource: "config",
-      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
-      timeoutMs: 30,
+      sessionID: "ses_a",
     })
-    await controller.start()
-    const started = Date.now()
-    await expect(controller.setMode("team")).rejects.toThrow("timed out")
-    expect(Date.now() - started).toBeLessThan(1000)
-    expect(controller.state().mode).toBe("light")
-    await controller.dispose()
   })
 
-  test("a timed-out storage set that settles late restores the previous persisted choice", async () => {
+  test("setMode needs only set; resetting a stored override fails closed without remove", async () => {
     const map = new Map<string, unknown>()
-    const directory = path.join(ROOT, "work", "late-set")
-    const key = modeStorageKey(directory)
-    let settle: (() => void) | undefined
-    const storage: ModeStorage = {
-      get: async (storageKey) => map.get(storageKey),
-      set: (storageKey, value) =>
-        new Promise<void>((resolve) => {
-          settle = () => {
-            map.set(storageKey, value)
-            resolve()
-          }
-        }),
-      remove: async (storageKey) => {
-        map.delete(storageKey)
+    const partial: ModeStorage = {
+      get: async (key) => map.get(key),
+      set: async (key, value) => {
+        map.set(key, value)
       },
     }
-    const rec = recorder()
-    const controller = createModeController({
-      directory,
-      storage,
-      configuredMode: "light",
-      initialMode: "light",
-      initialSource: "config",
-      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
-      timeoutMs: 20,
-    })
-    await controller.start()
-    await expect(controller.setMode("team")).rejects.toThrow("timed out")
-    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-    expect(map.has(key)).toBe(false)
-    settle?.()
-    await sleep(20)
-    expect(map.has(key)).toBe(false)
-    expect(controller.state()).toEqual({ mode: "light", source: "config", configuredMode: "light" })
-    await controller.dispose()
+    const { controller } = controllerWith(partial, { configuredMode: "light" })
+    expect(await controller.setMode("ses_a", "team")).toMatchObject({ mode: "team", source: "stored" })
+    await expect(controller.resetMode("ses_a")).rejects.toThrow("cannot be reset")
+    expect(map.get(sessionModeStorageKey("ses_a"))).toEqual({ version: 2, mode: "team" })
+    expect(await controller.state("ses_a")).toMatchObject({ mode: "team", source: "stored" })
   })
 
-  test("a timed-out storage remove that settles late restores the previous persisted choice", async () => {
+  test("a failing storage write keeps the previous mode and emits nothing", async () => {
     const store = memoryStorage()
-    const directory = path.join(ROOT, "work", "late-remove")
-    const key = modeStorageKey(directory)
-    await store.set?.(key, storedModeRecord("team"))
-    let settle: (() => void) | undefined
-    const delayedRemove: ModeStorage = {
+    const { controller, events } = controllerWith(store, { configuredMode: "light" })
+    const failing: ModeStorage = {
       get: store.get,
-      set: store.set,
-      remove: (storageKey) =>
-        new Promise<void>((resolve) => {
-          settle = () => {
-            store.map.delete(storageKey)
-            resolve()
-          }
-        }),
+      set: async () => {
+        throw new Error("storage offline")
+      },
+      remove: store.remove,
     }
-    const rec = recorder()
-    const controller = createModeController({
-      directory,
-      storage: delayedRemove,
+    const { controller: failingController, events: failingEvents } = controllerWith(failing, {
       configuredMode: "light",
-      initialMode: "team",
-      initialSource: "stored",
-      apply: rec.apply as (mode: "light" | "team" | "full") => Promise<() => Promise<void> | void>,
-      timeoutMs: 20,
-    })
-    await controller.start()
-    await expect(controller.resetMode()).rejects.toThrow("timed out")
-    expect(controller.state()).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
-    expect(store.map.get(key)).toEqual({ version: 1, mode: "team" })
-    settle?.()
-    await sleep(20)
-    expect(store.map.get(key)).toEqual({ version: 1, mode: "team" })
-    expect(controller.state()).toEqual({ mode: "team", source: "stored", configuredMode: "light" })
-    await controller.dispose()
+    })
+    await expect(failingController.setMode("ses_a", "team")).rejects.toThrow("storage offline")
+    expect(await failingController.state("ses_a")).toMatchObject({ mode: "light", source: "config" })
+    expect(failingEvents).toEqual([])
+    expect(events).toEqual([])
   })
 
-  test("a late write from a timed-out switch cannot overwrite a later successful choice", async () => {
+  test("concurrent switches are serialized, invalid modes reject and listener failures are warned", async () => {
+    const store = memoryStorage()
+    const map = store.map
+    const releases: (() => void)[] = []
+    const slow: ModeStorage = {
+      get: async (key) => map.get(key),
+      set: async (key, value) => {
+        await new Promise<void>((resolve) => {
+          releases.push(() => {
+            map.set(key, value)
+            resolve()
+          })
+        })
+      },
+      remove: async (key) => {
+        map.delete(key)
+      },
+    }
+    const warnings: string[] = []
+    const events: ModeState[] = []
+    const controller = createModeController({
+      storage: slow,
+      configuredMode: "light",
+      warn: (message) => warnings.push(message),
+    })
+    controller.setOnChange((state) => {
+      events.push(state)
+      throw new Error("listener exploded")
+    })
+    const first = controller.setMode("ses_a", "team")
+    const second = controller.setMode("ses_a", "full")
+    await sleep(10)
+    expect(releases).toHaveLength(1)
+    releases.shift()?.()
+    await sleep(10)
+    expect(releases).toHaveLength(1)
+    releases.shift()?.()
+    expect((await first).mode).toBe("team")
+    expect((await second).mode).toBe("full")
+    expect(events.map((event) => event.mode)).toEqual(["team", "full"])
+    expect(warnings.some((line) => line.includes("listener failed"))).toBe(true)
+
+    await expect(controller.setMode("ses_a", "turbo")).rejects.toThrow('unknown plugin mode: "turbo"')
+    // Controller is usable after the listener failure; invalid mode changed nothing.
+    expect((await controller.state("ses_a")).mode).toBe("full")
+  })
+
+  test("a hung storage write is bounded and a late timed-out write is reconciled to the previous choice", async () => {
     const map = new Map<string, unknown>()
-    const directory = path.join(ROOT, "work", "late-then-next")
-    const key = modeStorageKey(directory)
-    let settleFirst: (() => void) | undefined
+    let release: (() => void) | undefined
     let first = true
-    const storage: ModeStorage = {
-      get: async (storageKey) => map.get(storageKey),
-      set: (storageKey, value) => {
+    const lateStore: ModeStorage = {
+      get: async (key) => map.get(key),
+      set: async (key, value) => {
         if (first) {
           first = false
-          return new Promise<void>((resolve) => {
-            settleFirst = () => {
-              map.set(storageKey, value)
+          await new Promise<void>((resolve) => {
+            release = () => {
+              map.set(key, value)
               resolve()
             }
           })
+          return
         }
-        map.set(storageKey, value)
-        return Promise.resolve()
+        map.set(key, value)
       },
-      remove: async (storageKey) => {
-        map.delete(storageKey)
+      remove: async (key) => {
+        map.delete(key)
       },
     }
-    const rec = recorder()
-    const controller = createModeController({
-      directory,
-      storage,
-      configuredMode: "light",
-      initialMode: "light",

```

[... diff truncated at --max-bytes ...]

## not_verified
- caller search truncated at 24 symbols (changed files: 34)
- caller hits capped for 4 symbol(s): `PLUGIN_ID`, `AGENTS_DIRECTORY`, `commands`, `runtime`
- related tests capped at 5 for 1 file(s): `gui/locales/en.json`
- `test/plugin-mode.test.ts`: 38632 byte(s) of the diff omitted by --max-bytes (220000)
- diff not embedded for 7 file(s) after the byte cap: `test/plugin.test.ts`, `test/protocol-guard.test.ts`, `test/team-options.test.ts`, `test/team-service.test.ts`, `test/team-tools.test.ts`, `test/write-guard.test.ts`, `tools/live-mode-smoke.ts`
