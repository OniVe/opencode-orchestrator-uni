# Research: per-session plugin mode (light|team|full)

Date: 2026-12-23. Repo: `E:/projects/ai/opencode-orchestrator-uni`, branch `fix/session-mode-1`, HEAD `3dccd28`.
Read-only research; no source/tests/docs/state/handoff changed. Host inspected: `@opencode/plugin` types (2.6.6 package tree) and installed Desktop CLI binary `C:/Users/OniVe/AppData/Local/Programs/ai.opencode.desktop/opencode-cli.exe` (`opencode-cli.version` = **2.6.7**).

Owner requirement: mode switch is per session; switching in one session must not change other sessions; a new session starts from the plugin default `options.mode`.

---

## 1. Host capabilities (confirmed vs not_verified)

### 1.1 `session.context` hook and mutating `input.tools` — CONFIRMED (host code), live behavior not_verified

Types (`node_modules/@opencode/plugin/dist/promise/session.d.ts:22-36,131`):

```ts
export interface SessionRequest {
  readonly sessionID: Session.ID
  readonly model: Model.Ref
  system: Array<SystemPart>
  messages: Array<Message>
  options: SessionRequestOptions
}
export interface SessionContext extends SessionRequest {
  readonly agent: Agent.ID
  tools: Record<string, { description: string; input: JsonSchema.JsonSchema }>
}
...
readonly context: SessionContext
```

`tools` is deliberately **not readonly** (unlike `sessionID`/`model`), and `SessionHooks.context` is fired for primary requests (`Hooks<SessionHooks>` callback may be async).

Host runtime proof in `opencode-cli.exe` (embedded JS at latin1 offset ~188977k, `SessionModelRequest.prepare`):

```js
rH = yield* H.has("session", P==="primary" ? "context" : P, z.ref.providerID)
MH = yield* W(
  { sessionID:B.id, model:z.ref, system:T.system, messages: ... },
  Object.fromEntries(Array.from(oH, ([GH,s$]) => [s$.name, GH]))
)
...
X = new Map(Object.entries(MH.tools ?? {}).flatMap(([GH,s$]) => {
  let n$ = oH.get(s$) ?? k.get(GH)
  return n$ ? [[GH, { ...n$, description: s$.description, inputSchema: s$.input }]] : []
}))
...
tools: Array.from(X, ([GH,s$]) => ({ ...s$, name: GH }))
```

Hook wrapper (same region):

```js
l = (P,T) => (W,B) => H.trigger("session", P, { ...W, agent:T, tools:B })
```

Consequences:
- The hook gets the **same** tools record `B`; after all hooks, the host iterates `MH.tools` entries and builds the provider tool list. **Deleting a key (`delete input.tools[name]`) removes that tool from the model request.** Confirmed by host code, not only by the type.
- `MH.tools` is also what `executeTool` receives as `definitions: X`. The host refuses a tool absent from `definitions` when it is in the registry: `if (!et && W.definitions && (H.has(Fe.tool) || J?.tool.name === Fe.tool)) return ... "Tool is not available for this request: ${Fe.tool}"`.
- Rewriting `description`/`input` of an existing entry works (mapped via `oH.get(s$)` or fallback `k.get(byName)`). Adding a brand-new unknown tool name does not (filtered out).
- The hook only fires when at least one plugin registered it (`H.has("session","context", providerID)`); we always register one.
- **Caveat — code-mode catalog:** `SessionContext.select` renders `instructions:M$H([YP(PA.codeModeCatalog), ...])` into `system` **before** the request hook runs. Deleting Team tools from `input.tools` removes definitions from the provider tool list, but the code-mode catalog text in `system` may still advertise them. Host rejects calls to hidden tools, and Team tool `execute` will also refuse (defense in depth); full prompt hiding from the catalog text needs a live check / optional `system` filtering. Mark **not_verified**.
- **Tool key naming:** host keys tools by effective tool name (`s$.name`); repo harness uses `orch_uni.team_mode`, `orch_uni.team_task_create` etc. (`test/plugin.test.ts:1660-1669`, `test/support/harness.ts:135-137`). In the real host, namespace flattening must be checked in live smoke; match both dot and flat separator defensively (suffix match against `TEAM_TOOL_NAMES`).

### 1.2 Other tool mechanisms

- `ctx.tool.transform` is **global per location/plugin instance** (`tool.d.ts:16-33,54`; host `Tool.snapshot` runs the transform editor over the location tool registry, cached per registry state/session mode flags, not per session). It cannot vary tools per session. Keep one transform registering the superset; filter per request in `session.context`.
- `ctx.tool.hook("execute.before")` gets `{ tool, sessionID, agent, messageID, id, input }` (`tool.d.ts:30-37`). Adapter (`opencode-cli.exe` embedded plugin adapter, ~183031k):
  ```js
  se = { "execute.before": (l) => (r) => {
    let s = { ...r, info: r.info && { ...r.info, execute: h(r.info.execute) } }
    return EH({ try: () => Promise.resolve(l(s)).then(() => { r.tool = s.tool; r.input = s.input }), catch: te })
  }, ... }
  ```
  Only `tool`/`input` mutations propagate; thrown errors are caught/swallowed by the adapter, so it is **not** a blocking hook. Use it at most for audit/input repair, not for mode refusal.
- `ctx.agent.transform` / `ctx.reference.transform` are location-global (`agent.d.ts`, `reference` transform). Kit agents and `audit-kit` reference are already mode-independent and registered once (`index.ts:599-613, 643-647, 730-766`); no per-mode agent/reference changes are needed. System prompt adaptation per request is possible via `session.context` `system`/`messages` (existing pattern: `lib/context-notes.ts`, protocol guard appends a transient tail system message, `protocol-guard/runtime.ts:538-545`).

### 1.3 `permission.hook("evaluate")` — CONFIRMED per-session gating

`node_modules/@opencode/plugin/dist/promise/permission.d.ts:6-20`:

```ts
export interface PermissionEvaluation {
  readonly sessionID: Session.ID
  readonly agent?: Agent.ID
  readonly action: string
  readonly resources: ReadonlyArray<string>
  readonly metadata?: Record<string, unknown>
  readonly source?: Permission.Source
  effect: Permission.Effect
  message?: string
}
```

Host `Permission.evaluate` (~187809k in binary):

```js
Ce = yield* b.trigger("permission", "evaluate", {
  sessionID: z.sessionID, agent: z.agent, action: z.action,
  resources: z.resources, metadata: z.metadata, source: Ve(z.source), effect: Je
})
...
return { effect: Ce.effect, message: Ce.message, policy: ye, save: dn }
```

`sessionID` is present and `effect`/`message` mutations are honored. Write guard can therefore be registered once and gate on effective mode of the session: act only when mode === `"full"`; otherwise leave the event untouched.

### 1.4 `/uni` command context and RPC

- `CommandInvocation` has `sessionID` (`command.d.ts:6-12`); `/uni` handler already receives `input.sessionID` and uses it for `ctx.session.prompt`/`notifyMode`/journal (`lib/commands.ts:392-421`). Pass it to mode controller.
- RPC (`lib/mode-rpc.ts`): `PluginModeRpc` methods `getMode` (empty input), `setMode` (`{mode}`), `resetMode` (empty input), `getTeam` (`{sessionID}`), events `changed` (ModeState), `teamChanged` (`{sessionID}`). RPC handler context has `{signal, error}` only — no implicit session; `sessionID` must be added to inputs and events.
- `ctx.session.get({sessionID})` returns `Session.Info` with optional `parentID` (`node_modules/@opencode/schema/dist/session.d.ts:38`) and `location.directory` (~153). `session.created` event data carries `sessionID` + `parentID`; `SessionIndex` already records child→parent from `session.created`/`session.deleted` (`lib/tools/session-index.ts:343-392`) and has `record`, `childrenOf`, `forget`. It lacks `parentOf`/`rootOf`; add them (sync from map + bounded async `session.get` fallback like `protocol-guard/runtime.ts:130-148`).

---

## 2. Current mode-dependent code map

### 2.1 `index.ts`

- Setup singleton per location (`setup`, `instances`, `instanceKey`, `createInstance`): `index.ts:499-589`.
- Mode read at setup (`index.ts:591-597`): `configuredMode = readModeOptions(ctx.options)`, `storedMode = readStoredPluginMode(storage, locationDirectory)`, `initialMode = storedMode ?? configuredMode`.
- Static registrations (all modes, once): kit agents + `audit-kit` reference `index.ts:599-613, 730-766`; journal + sessionIndex `637-641`. Comment at `643-647` says mode layer is replaced on switch.
- `teamOptions(requireEvidenceDefault)` caches `readTeamOptions` per boolean `index.ts:627-635` — fixed per layer.
- `activateMode(mode)` `index.ts:838-923` creates and disposes on every switch:
  - protocol guard: `createProtocolGuard(ctx, mode === "full" ? baseProtocol : { ...baseProtocol, enabled: false }, ...)` `873-880`;
  - write guard: only `mode === "full"`, else `{ available:false, cleanup }` `881-888`;
  - TeamService: `undefined` when `mode === "light"`, else `createTeamService(ctx, { sessionIndex, config: teamOptions(mode === "full"), onActivityChange: emitTeamChanged ... })` `889-902`;
  - session budget: always `createSessionBudget(ctx, sessionBudgetConfig(), locale, warn, { journal, costPolicy, tree: sessionIndex })` `904-909`;
  - `registerAuditTools(ctx, { sessionBudget, journal, protocolGuard, warn, sessionIndex, ...(teamTools ? { teamTools: withTeamChangeEvents(teamService) } : {}) })` `910-917`.
- Team tool wrapper `withTeamChangeEvents` adds `teamChanged` emissions for `MUTATING_TEAM_TOOLS` (`team_task_create`, `team_task_update`, `send_message`, `wait_agent`, and `team_mode` writes) `index.ts:776-831`.
- Mode controller wiring `925-968`: `apply: activateMode`, RPC `getTeamBoard: (sessionID, signal) => buildTeamBoard(activeTeamService, sessionID, signal)` `938-940`, `setOnChange` emits `changed`, initial `emitChanged(controller.state())` `949-968`; commands get `{ modeController: controller }` `969`.

### 2.2 `lib/plugin-mode.ts` / `lib/mode-controller.ts` / `lib/mode-rpc.ts`

- `lib/plugin-mode.ts`: `ModeState {mode, source, configuredMode}` `29-33`; key prefix `"orchestrator.uni/plugin-mode/v1/"` `36`; `StoredModeRecord {version:1, mode}` `39-42`; `modeStorageKey(directory)` = prefix + encoded normalized directory `88-90`; `readStoredPluginMode(storage, directory, ...)` `109-129`; `parsePluginMode`, `readModeOptions` `62-79`.
- `lib/mode-controller.ts`: single state/layer per instance, key from `modeStorageKey(options.directory)` `74`; serialized `tail` `89-97`; `replaceLayer` disposes previous and `apply(mode)` `193-218`; `setMode` writes storage, replaces layer, rolls back storage+layer on failure `226-264`; `resetMode` removes key, restores configured mode, rollback `266-301`; listener `99-115`; bounded storage/reconcile `138-175`.
- `lib/mode-rpc.ts`: schemas `MODE_STATE_JSON_SCHEMA` `34-43`, `EMPTY_INPUT_JSON_SCHEMA` `28-32`; `PluginModeRpc` `72-117`; handlers `160-193`; `emitChanged` `241-243`.

### 2.3 Commands / notices

- `lib/commands.ts`: `CommandModeController { state(); setMode(mode); resetMode() }` `24-28` (no sessionID); `uniStatusText` `53-64`; `uniSwitchText` says layer applies next request `66-75`; reset text `77-86`; `/uni` handler `387-423` ignores `input.sessionID` for mode operations; `notifyMode` sends synthetic inbox `{sessionID, resume:false, metadata:{source:"orchestrator.uni.mode", mode}}` `100-127`.

### 2.4 Team layer

- `lib/team/tools.ts`: `TEAM_TOOL_NAMES` (10) `20-31`: `team_mode`, `team_task_create`, `team_task_list`, `team_task_get`, `team_task_update`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`, `team_stats`; definitions `206+`; every result compact JSON `{ok:true,...}` or `{ok:false, code, message}` (`run`, `34-52`).
- `lib/team/options.ts`: `DEFAULT_TEAM_CONFIG.requireEvidence = false` `51`; `readTeamOptions(options, warn, requireEvidenceDefault)` `75`; `requireEvidence: readBoolean(..., requireEvidenceDefault ? true : DEFAULT, ...)` `131-135`. Explicit `options.team.requireEvidence` wins. No option named `requireEvidenceDefault`.
- `lib/team/service.ts`: config fixed at creation `286-298`; `limits: TeamLimits` fixed at `291-299` with `requireEvidence: config.requireEvidence`; `rootOf` (async, SessionIndex + session.get) `481`; `callerOf` `560`; `isEnabled`/`requireEnabled` (`TEAM_DISABLED`) `576-586`; `createTaskSnapshot(..., limits)` `626-636`; `applyTaskAction(..., limits, evidenceCheck)` `730-746`; auto main/child task creation `handleAutoStarted` `1163-1285` gated only by `isEnabled(state)`; finish `handleAutoFinished` `1286-1316`; rename mirror `handleAutoRenamed` `1317-1398`; `/goal` mirror `handleGoalChanged` `1403+`; `handleEvent` dispatch `1503-1548` (session.execution.started → auto started; idle/succeeded → auto finished; renamed; deleted; `rpc.opencode.goal.changed`).
- `lib/team/ui-board.ts`: `buildTeamBoard(service, sessionID, signal)` `210-217` returns `emptyTeamBoard()` only when `service === undefined`; with always-on service it must check session mode and return `available:false` for light sessions.
- `index.ts` `getTeam` RPC calls `buildTeamBoard(activeTeamService, ...)`.

### 2.5 Guards / budget / tools

- `lib/write-guard.ts`: `locationFor(sessionID)` reads session directory bounded 250 ms `383-417`; permission hook `446-478`: `if (event.action !== "edit") return; if (event.agent === "orchestrator" && event.effect !== "deny") { ... } notify(event)`. Needs mode gate before edit logic/notify.
- `lib/protocol-guard/runtime.ts`: `createProtocolGuard` returns unavailable when `config.enabled` false `57-58`; registers `session.hook("context", onContext)` `575`; `onContext` `527-570` only root session (`rootOf(sessionID) === sessionID`), recomputes loop/artifacts, appends note via `appendContextNotes`; subscribes events `578+`; `recordWrite` `614-635` attributes source writes; state/journal per root. Needs `modeOf` predicate gating `onContext`, `recordWrite`, event handling, `snapshot` (non-full → `protocol:null`).
- `lib/session-budget-hooks.ts`: core `session.context` hook estimates tokens including `input.tools` (`createContextHook`, `154+`); register mode-filter hook before it so hidden Team tools do not inflate estimates (hook order verification noted in risks).
- `lib/tools/register.ts`: core tools always `66-188`; Team tools appended from `options.teamTools` into same `orch_uni` namespace `176-187`; cleanup aborts session index subscription and flushes index `196-211`.
- `lib/session-budget*`: created once per layer, per-session counters already keyed by sessionID; no mode logic.

### 2.6 GUI (`gui/init.js`, `gui/locales/{en,ru}.json`)

- Header states mode persisted per workspace directory, window keeps cache keyed directory `gui/init.js:1-12`.
- `DirectoryEntry` cache keyed directory `308-317`; `loadMode(directory)` calls RPC `getMode` with `{}` `355-398`; `applyMode(directory, method, input)` calls set/reset with `{mode}` / `{}` `478-532`; `changed` event updates cache by `eventDirectory(event)` then reloads all Team boards of directory `535-566`; `teamChanged` reloads directory boards `568-578`; `Sessions.RoutedChanged` loads mode by `session.directory` (no session id) `581-586`; initial/Connected/Composer reload per directory `589-620`.
- Composer pill (`ui.pill`) uses `props.directory` `658-715`; Settings uses `activeDirectory()` `753-800`; Team panel already per-session `props.sessionId` `814-830`.
- Locales: `mode.*`, `pill.*`, `menu.reset`, `settings.*`, `team.unavailable`, `error.*`, `toast.*` in `gui/locales/en.json` / `ru.json` (e.g. `settings.noWorkspace` "Open a session...", `team.unavailable` "switch to /uni team or /uni full").

### 2.7 Tests / smoke / docs

- `test/plugin.test.ts`: mode surface tests `786-900`; `runtime mode switching` `1838+`: layer swap expectations `1885-1932` (tool keys, session hook counts, permission hook registrations/disposals, subscriptions); CS1 prompt-cache surface witness `1934-2125` (expects same surface across requests/same-mode calls; real switch replaces layer and tool map `2028+`); RPC protocol `2127-2190` (`{mode,source,configuredMode}`, no sessionID); `/uni` notices/errors/reset `2086+`; hung synthetic/journal tests use stub controller `2563-2700` (`setMode(mode)`, `resetMode()`).
- `test/plugin-mode.test.ts`: helper key per-location tests `136-168`; stored read `170-205`; controller layer replace/rollback/timeout/reconcile/partial storage tests `207-800+`; RPC contract and GUI mocked host tests later in file.
- `test/team-service.test.ts`, `test/team-tools.test.ts`, `test/team-options.test.ts`, `test/write-guard.test.ts`, `test/protocol-guard.test.ts`, `test/session-budget*.test.ts`, `test/plugin-options.test.ts`; cross-cutting `test/consistency.test.ts`, `test/translation.test.ts`, `test/release-truth.test.ts`, `test/import-graph.test.ts`, `test/test-count.test.ts`.
- `tools/live-mode-smoke.ts`: doc `1-20` and flow `223+` assume a global layer switch: `getMode` light/config, `/uni team`/RPC switches layer, `getTeam` unavailable in light then available after `/uni team`, unavailable after `resetMode`; one session created `255-260`.
- Docs: `README.md:53,70-72,95,102`, `README.ru.md` same lines; `docs/en/reference.md:44-145` (mode table, runtime switching, precedence v1 per directory, layer rebuild, prompt-cache invariant), `docs/ru/reference.md:43-145`; `docs/en/context-efficiency.md:45`, `docs/ru/context-efficiency.md:45`; `agents/en/orchestrator.md:88` mentions Team tasks in `team`/`full` (still valid; agents do not mention `/uni`).

---

## 3. Recommended architecture

### 3.1 Mode storage and effective mode (per session root)

New/changed module `lib/plugin-mode.ts` (+ small `lib/session-mode.ts` / refactored controller):

- Key: `orchestrator.uni/plugin-mode/v2/session/<encodeStorageKeySegment(sessionID)>`. Validate sessionID non-empty (reuse `teamSessionIDError` / length bound like `TEAM_SESSION_ID_MAX_LENGTH`). Record `{ version: 2, mode }` (reject other versions).
- **Ignore old `v1/<dir>` keys** (no migration), per requirement new session = `options.mode`. Document in reference/CHANGELOG.
- Root inheritance (recommended): effective mode is stored at the **root** session; child/subagent sessions inherit the root's effective mode (walk `parentID` chain via `SessionIndex` map + bounded `ctx.session.get` fallback; add `parentOf` / `rootOf` to `SessionIndex`). Rationale: Team tools/service are root-tree based (`TeamService.rootOf`, protocol guard `rootOf`), and full-mode guards/evidence must cover audit subagents/fix-runner of a full root. Orphan/unknown parent = own root. `setMode(sessionID)` and `resetMode(sessionID)` resolve root and write/remove root key; `/uni` and RPC return state for requested session (optionally include `rootID` in internal state, not necessarily schema). `getMode(sessionID)`:
  - stored override for root → `{mode, source:"stored", configuredMode}`;
  - otherwise `{mode: configuredMode, source:"config", configuredMode}`.
- Cache overrides in memory by rootID; lazy load once (bounded `get`), update on set/reset, fail-open to `configuredMode` with one warning on storage failure/timeout/corrupt. Serialize writes per session key; keep one-shot reconcile after timeout; `setMode` fails closed without `set`+`remove`? For per-session write only `set` needed (reset needs `remove`), keep existing storage contract adjusted.
- `ModeController` no longer owns an `apply(mode)` layer; becomes `SessionModeStore`/controller with `state(sessionID)`, `setMode(sessionID, mode)`, `resetMode(sessionID)`, `resolve(sessionID)` (async effective mode for hooks/guards), `setOnChange(listener(sessionID, state))`, `dispose()`. No layer replacement/disposal on switch.

### 3.2 Single superset layer per location (`index.ts`)

Replace `activateMode(mode)` with one `startLayer()` registered once during setup (alongside static agents/reference), regardless of `options.mode`:

1. **Mode resolution service** `modeOf(sessionID): Promise<PluginMode>` (wraps session store; root-inherited).
2. **TeamService always created** (unless host storage missing → its typed `unavailable` service): one config from `readTeamOptions(ctx.options, warn, false)` parsed once (warnings once). Add dynamic evidence policy:
   - `TeamServiceOptions.requireEvidenceFor?: (rootID: string) => boolean | Promise<boolean>` (or `modeOfRoot`); explicit `options.team.requireEvidence` wins; else `mode === "full"` (team=false, light refused).
   - Replace fixed `limits` with `limitsFor(rootID)` at `createTaskSnapshot`/`applyTaskAction`/other limits uses; `config.requireEvidence` kept for compatibility in `TeamService.config` (explicit value or false).
   - Gate all Team operations/tools: if effective mode of caller's root is `light` → refuse with new typed code `TEAM_MODE_UNAVAILABLE` (or clearly distinguished `TEAM_DISABLED` message; prefer new code) before touching ledger. Applies to `team_mode` too.
   - Event handlers: in `handleEvent` (or each `handleAuto*`/`handleGoalChanged`/lease handlers), early-return when root effective mode is `light` (no auto main/child tasks, no rename mirror, no goal mirror, no lease/transcript writes; `teamChanged` not emitted), while still allowing cleanup bookkeeping for deleted sessions. Effective condition: root mode ∈ {team, full} AND existing `isEnabled(state)` (per-root `team_mode` selection/default).
   - `withTeamChangeEvents` wrapper: check mode before execute; only emit on success.
   - `getTeam` RPC: `buildTeamBoard(service, sessionID, modePredicate)`; light → `emptyTeamBoard()` (`available:false`).
3. **Write guard always registered** (when permission API present): hook checks effective mode of `event.sessionID`; if not `full` → return without changing `effect`/`message` and without `onEvaluate` notify; if `full` → existing decision + notify. Mode lookup cached; bounded (≤250 ms) and fail-open to configured mode on failure (document).
4. **Protocol guard always created** with base config (if `options.protocolGuard.enabled !== false`), subscribed once; inject `modeOf`/`isFull`:
   - `onContext`: return early unless root effective mode === `full` (no notes, no state flags);
   - event processing/classification/lease? (protocol guard only): skip root/session processing for non-full roots, still clean up deleted sessions/parent maps;
   - `recordWrite`: ignore unless full;
   - `snapshot(sessionID)`: return undefined (so `session_stats.protocol` = null) for non-full sessions; docs already say null in light/team.
   - Re-enabling full on an existing root recomputes conditions before warning delivery (existing `onContext` already recomputes); switching full→light stops notes; journal/history retained.
5. **Session budget/hygiene/costGuard** unchanged, created once, all modes (per-session counters already).
6. **Tools** one `registerAuditTools` call with core tools + all 10 Team tools (`teamTools: withTeamChangeEvents(teamService)`), single tool transform, never disposed on mode switch.
7. **Per-request tool visibility hook** (register before session-budget context hook, and before/after protocol guard context hook is irrelevant):
   ```ts
   ctx.session.hook("context", async (input) => {
     const sid = typeof input.sessionID === "string" ? input.sessionID : ""
     if (!sid) return
     const mode = await modeOf(sid)
     if (mode !== "light" || typeof input.tools !== "object" || input.tools === null) return
     for (const name of Object.keys(input.tools)) {
       if (isTeamToolName(name)) delete input.tools[name]
     }
   })
   ```
   `isTeamToolName` matches `TEAM_TOOL_NAMES` as exact or suffix after `.`/`_` (handles real host flattening). Team tool `execute` also refuses when mode is light (`TEAM_MODE_UNAVAILABLE`), since hidden tool calls are rejected by host anyway (`Tool is not available for this request`) and wrapped refusal covers direct/harness calls. Note code-mode catalog caveat (§1.1): verify/extend hook (filter catalog text in `system` if needed) in live smoke.
8. **Commands**: `CommandModeController` gets `state(sessionID)`, `setMode(sessionID, mode)`, `resetMode(sessionID)`; `/uni` passes `input.sessionID`; update texts: switch applies to **this session** from next request; reset returns this session to `options.mode`; status notes session/root semantics.
9. **RPC**: extend schemas: `SESSION_INPUT_JSON_SCHEMA = { sessionID: string min 1 max ... }` for `getMode`/`setMode` (`{sessionID, mode}`)/`resetMode`; `MODE_STATE_JSON_SCHEMA` add `sessionID` (or keep state fields + event envelope sessionID). `changed` event payload = `{ sessionID, mode, source, configuredMode }`; emit on effective change for that session/root; initial event cannot name a session — either drop initial global `changed` or emit `{ sessionID: null, mode: configuredMode, source:"config", configuredMode }` (GUI must not treat it as session state); prefer GUI loads `getMode({sessionID})` on session selection. Backward compatibility: `getMode` without sessionID returns configured default read-only (`source:"config"`) or `mode_error`; `setMode`/`resetMode` without sessionID → `mode_error "sessionID is required"` (update Desktop together; no legacy v1 fallback). Validate sessionID like `getTeam`.
10. **GUI** (`gui/init.js`): replace directory-keyed mode cache with session-keyed cache (`Map<sessionId, {directory, state, error, loaded, loading, busy, request, pending}>`); pill reads `props.sessionId` (verify host passes it; Team panel already does) + `props.directory` for RPC routing; Settings uses active routed session id (`Sessions.Routed()?.id`) and shows "Open a session…" without one; all RPC calls pass `{sessionID}`; `changed` event reads `event.data.sessionID` and updates only matching session + reloads that session's Team board; `teamChanged` unchanged; `Sessions.RoutedChanged` loads `getMode` for routed session; `Composer.Submitted` reloads cached sessions; locale EN/RU updated (per-session wording, reset default, no-session). Team panel already per-session.
11. **Live smoke** `tools/live-mode-smoke.ts`: rewrite to two sessions A/B in same location, config `mode: light`: both `light/config`; `/uni team` in A (or RPC `setMode({sessionID:A, mode:"team"})`) → A `team/stored`, B stays `light/config`; `getTeam(A)` available/enabled, `getTeam(B)` available:false; switch B full → A stays team, B full; reset A → A light/config, B stays full; verify events carry sessionID; optionally inspect session context API `/api/session/:id/context` to verify hidden tools if feasible (else mark live-verified or not).

### 3.3 Failure/edge behavior

- Mid-turn switch: applies to the next request/step where `session.context` and guards run; in-flight request completes with tools it already had. Docs update wording (mode is per session, next request).
- Prompt cache: within a session, changing mode changes visible tool definitions on the next request → expected prefix change; across sessions different modes have independent prefixes. Static registrations (agents/reference/tool definitions) stay identical; CS1 invariant changes to "registered surface invariant; per-session visible tool subset derived at request time". Code-mode catalog caveat above.
- Concurrent sessions: shared TeamService/guards/budget; every request/tool/permission resolves effective mode by sessionID/root; per-session serialized storage writes; no layer dispose race. GUI request sequence guards stale responses per session.
- Child/subagent sessions: inherit root mode; if parent unknown/missed event, bounded `session.get` fallback; orphan child treated as own root (default `options.mode`). Root mode change affects whole tree consistently.
- Light root with always-on TeamService: no ledger writes from auto tasks/goal mirror/leases; `teamChanged` silent; `getTeam` empty; existing ledger preserved hidden; team_mode selection preserved for later team/full.
- Evidence gate: per root mode on completion (`team` default false, `full` default true) with explicit `options.team.requireEvidence` override; parsed once (warnings not duplicated).
- Storage failures: reads fail-open to `options.mode` with one warning; writes/sets fail closed with `mode_error`; timed-out writes reconcile once; v1 keys ignored; corrupt record treated as no override.
- GUI without sessionId: no mutation, Settings shows open-a-session hint; RPC rejects set/reset.
- `execute.before` not usable as blocker; hidden-tool calls refused by host definitions + Team execute refusal.

### 3.4 Files/tests/docs to change

Source: `index.ts` (remove activateMode/controller apply; start superset layer), `lib/plugin-mode.ts` (v2 per-session keys/read/write/root), `lib/mode-controller.ts` (rewrite to per-session store, no layers), `lib/mode-rpc.ts`, `lib/commands.ts`, new tool-visibility hook module (or `lib/tools/register.ts`/`lib/session-mode.ts`), `lib/team/service.ts` (mode gate, dynamic evidence per root, event gating), `lib/team/options.ts` (explicit-vs-default metadata if needed), `lib/team/ui-board.ts` (mode-aware board), `lib/team/tools.ts` (mode error code/messages), `lib/write-guard.ts`, `lib/protocol-guard/runtime.ts` (+ options/state if needed), `lib/tools/session-index.ts` (parentOf/rootOf), `gui/init.js`, `gui/locales/en.json`, `gui/locales/ru.json`, `tools/live-mode-smoke.ts`.

Tests: `test/plugin-mode.test.ts` (rewrite helper/controller/RPC/GUI per-session), `test/plugin.test.ts` (replace layer-swap/CS1 tests with superset + per-session visibility + guards/evidence/team events + RPC/commands + hung tests), `test/team-service.test.ts`, `test/team-tools.test.ts`, `test/team-options.test.ts`, `test/write-guard.test.ts`, `test/protocol-guard.test.ts`, `test/session-budget*.test.ts` (hook order/tools estimate), cross-cutting `consistency/translation/release-truth/import-graph/test-count`.

Docs: `docs/en/reference.md`, `docs/ru/reference.md`, `docs/en/context-efficiency.md`, `docs/ru/context-efficiency.md`, `README.md`, `README.ru.md`, `CHANGELOG.md` (breaking storage v2/per-session semantics), possibly `agents/*/orchestrator.md` if wording needs per-session note.

---

## 4. Risks / not_verified

- **not_verified (live):** deleting `input.tools` keys proven by reading embedded host 2.6.7 code, not run against a live server. Verify with live smoke/two sessions.
- **not_verified:** code-mode catalog/system text (`PA.codeModeCatalog` rendered into instructions before context hook) may still list Team tools in light sessions; host tool execution refuses absent definitions, Team execute refuses, but if prompt-level hiding is required, filter `input.system` catalog or disable catalog listing; verify empirically.
- **not_verified:** exact effective tool key names in real host payload (dot `orch_uni.team_mode` per harness vs flat namespace encoding); defensive suffix matching recommended.
- **not_verified:** host hook execution order (likely registration order); ensure tool visibility hook runs before session-budget context hook so token estimate excludes hidden tools; if order differs, estimate may include hidden tools or filter could affect estimates.
- `execute.before` cannot block tools (adapter catches/swallows errors, only tool/input mutation propagated). Do not rely on it for mode refusal.
- Root resolution latency in `permission.hook("evaluate")` / `session.context`: cache mode per root; bounded storage/session reads; fail-open to configured mode (document behavior if options.mode=full and stored read fails).
- Protocol guard state when switching full→light→full: flags/journal retained; stale pending warnings revalidated by `onContext` recalculation; decide whether to clear state on leaving full; `session_stats.protocol` must become null for non-full sessions (tests/docs).
- TeamService always-on consumes an event subscription in light mode; must avoid writes/goal mirror/auto tasks/teamChanged for light roots to satisfy isolation; check `handleEvent` fail-open catches.
- RPC breaking change: old Desktop GUI (without sessionID) cannot set/reset mode; ship GUI + server together, return clear `mode_error`; initial `changed` event semantics need GUI adjustment.
- Old v1 per-location overrides ignored (by design): existing users reset to `options.mode` on new sessions; document migration/breaking note.
- GUI props: verify composer pill receives `props.sessionId` on host 2.6.7 (Team panel does); if not, fallback to active routed session id or hide switch.
