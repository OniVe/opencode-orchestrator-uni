## [0.23.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.23.0...v0.23.1) (2026-12-28)


### Bug Fixes

* **cache:** bound Team note scope checks, fail-open malformed parentID, cover tests (F1-F5) ([5f0e533](https://github.com/OniVe/opencode-orchestrator-uni/commit/5f0e53393ecb88359207f5a57bfb5d820f4b8233))


### Performance Improvements

* **cache:** cache Team protocol note in system prefix; scope note and drop reply trailer ([9b9ab8c](https://github.com/OniVe/opencode-orchestrator-uni/commit/9b9ab8c91e09c8801e75a50b29d0d672bd0240d2))

# [0.23.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.22.2...v0.23.0) (2026-12-28)


* feat(team)!: drop wait_agent — push-only delivery ([3a429ea](https://github.com/OniVe/opencode-orchestrator-uni/commit/3a429ea238865d73740bef2b56412aa7cbb848da))


### Bug Fixes

* **team:** close re-audit round 2 findings S1-S6 ([33375ad](https://github.com/OniVe/opencode-orchestrator-uni/commit/33375ad63c6934de88b9beb1f7181f2eb254d141))
* **team:** close recent-changes audit findings R1-R14 ([0b63739](https://github.com/OniVe/opencode-orchestrator-uni/commit/0b637394cc1c7e61b463407ab5c48fc523bc2d60))
* **team:** document orphan retry eviction caveat (NIT-1) ([e5a095a](https://github.com/OniVe/opencode-orchestrator-uni/commit/e5a095af2723dd7a50340d66f4ac780d87b46adc))
* **team:** sync tool counters and queued-limit message (NW1, NW2) ([590d0ad](https://github.com/OniVe/opencode-orchestrator-uni/commit/590d0ad944320874ca24e420ee93b5a8f938e81e))


### BREAKING CHANGES

* wait_agent tool and options.team.waitDefaultMs/waitMaxMs
are removed; send_message push delivery finalizes accepted (delivered).
read is legacy (decode/terminal guard only); pending cap counts queued
only; retention evicts accepted/read/failed oldest terminal first and
keeps live queued; orphan sweep runs on the next send transaction;
docs/README/agents/smokes/tests updated to push-only.

## [0.22.2](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.22.1...v0.22.2) (2026-12-24)


### Bug Fixes

* **team:** align complete contract and retry failed message delivery ([b7341f3](https://github.com/OniVe/opencode-orchestrator-uni/commit/b7341f364ab02a2f2899fbefa4da23e76f31fa69))
* **team:** keep read terminal when delivery finalizes ([f491173](https://github.com/OniVe/opencode-orchestrator-uni/commit/f491173e37742144033e5352c23832d2343b32e5))
* **team:** persist delivery across finalize failures and post-commit abort ([6f48f17](https://github.com/OniVe/opencode-orchestrator-uni/commit/6f48f17551ae76d1e5643471b3a15856e9d7971d))
* **team:** reduce protocol noise and duplicate reports ([5243042](https://github.com/OniVe/opencode-orchestrator-uni/commit/5243042f8ff4ee4b00a9e6d16633cdcb20bf6b25))
* **team:** serialize message retries and persist delivery on abort ([18d618a](https://github.com/OniVe/opencode-orchestrator-uni/commit/18d618aea711ef649f09abf9e0c67c1ac482b899))

## [0.22.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.22.0...v0.22.1) (2026-12-23)


### Bug Fixes

* **gui:** use boolean shrink props in Team panel ([368b4a3](https://github.com/OniVe/opencode-orchestrator-uni/commit/368b4a3268c4390a7d85b250663afee12b2593b8))

# [0.22.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.21.1...v0.22.0) (2026-12-23)


### Features

* **gui:** redesign Team tasks panel ([969b521](https://github.com/OniVe/opencode-orchestrator-uni/commit/969b5218ef43a9168e10923cc57be4e7327e7840))

## [0.21.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.21.0...v0.21.1) (2026-12-23)


### Bug Fixes

* **team:** close round-1 teamwork findings ([f2f40fc](https://github.com/OniVe/opencode-orchestrator-uni/commit/f2f40fc2cd7c534833aa8cd4699132ead57d65eb))
* **team:** close round-2 teamwork findings ([b9c10a3](https://github.com/OniVe/opencode-orchestrator-uni/commit/b9c10a375dc269ec7d28b520d5467781095e5322))
* **team:** harden natural smoke trace attribution ([d42b580](https://github.com/OniVe/opencode-orchestrator-uni/commit/d42b580b2b323c7677d0ad7c8cbbe07305045c41))
* **team:** teamwork protocol, hidden bookkeeping tasks, mode fallback and smokes ([ecce8d9](https://github.com/OniVe/opencode-orchestrator-uni/commit/ecce8d9c95d129d4d4c4bd2d9ee27f9d6617b4dc))

# [0.21.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.20.0...v0.21.0) (2026-12-23)


### Bug Fixes

* **session-mode:** bounded reconcile retry on late settle, test timeout, docs ([970e1bf](https://github.com/OniVe/opencode-orchestrator-uni/commit/970e1bf5d4efb608db07f5e9bb911fe2e506b918))
* **session-mode:** close round-1 findings (reconcile, cache, GUI, matcher) ([f218861](https://github.com/OniVe/opencode-orchestrator-uni/commit/f21886179eb95a6b889c199a17ad3c4714fe9400))
* **session-mode:** close round-2 findings (logical state, cache epoch, GUI boards) ([c4a3a43](https://github.com/OniVe/opencode-orchestrator-uni/commit/c4a3a435dbda404137610fb7181676b46de683ef))
* **session-mode:** handle sync storage throws in reconcile, exhaustion docs ([8f4a144](https://github.com/OniVe/opencode-orchestrator-uni/commit/8f4a144a75ea0399898ff59b6f6ebb7d0fdcee1e))
* **session-mode:** isolate logical override from read cache and E4 RPC test ([7457360](https://github.com/OniVe/opencode-orchestrator-uni/commit/7457360997f2e387f08d7bbea8f76ced6b796eb2))
* **session-mode:** sync read cache after reconcile, unknown previous semantics ([1b5fc29](https://github.com/OniVe/opencode-orchestrator-uni/commit/1b5fc29897855caa666b0fe0212276f607d293bc))


### Features

* switch plugin modes per session root ([850feee](https://github.com/OniVe/opencode-orchestrator-uni/commit/850feee4cf868b9eaa8de924bb260d573c71b021))

# [0.20.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.19.0...v0.20.0) (2026-12-22)


### Bug Fixes

* **cache:** close redteam findings R1-R4 ([c418a38](https://github.com/OniVe/opencode-orchestrator-uni/commit/c418a38102e6d6a76d8e7ea4c8f73f6ffa0c7195))
* **cache:** persist one-shot session output note flag ([2dcfdd1](https://github.com/OniVe/opencode-orchestrator-uni/commit/2dcfdd1bb9dbdc7e3f590d6b9c0572fc88fd41a8))
* **gui:** add vertical scroll and panel padding ([4ce4117](https://github.com/OniVe/opencode-orchestrator-uni/commit/4ce4117fc1607cd91c6c45633318b5261202cd10))
* **gui:** clarify reset-to-default mode wording ([110309d](https://github.com/OniVe/opencode-orchestrator-uni/commit/110309d082dbc1183390a6164199f2ec33df6aa8))
* **gui:** render selected mode marker with a valid status color ([86ca2df](https://github.com/OniVe/opencode-orchestrator-uni/commit/86ca2dfec9e64834ede37ad334c1c91a7014b897))
* **gui:** show full mode descriptions in the pill menu ([6242fc2](https://github.com/OniVe/opencode-orchestrator-uni/commit/6242fc220b118dbbc5d5f17f6ecc62e96b03c736))
* **gui:** wrap mode popover descriptions inside the row width ([38d24ed](https://github.com/OniVe/opencode-orchestrator-uni/commit/38d24ed4ca94ba929495d5e08a1cd448f9f7555f))
* **prompt-cache:** deliver runtime notes as tail system messages ([e2b522f](https://github.com/OniVe/opencode-orchestrator-uni/commit/e2b522ff47fcfd1403fbeba16aa7ea4c22c9748e))
* **prompt-cache:** strengthen notes and surface review witnesses ([bb83275](https://github.com/OniVe/opencode-orchestrator-uni/commit/bb8327574379e377e0fa9853a187830b428f2cf2))
* **team:** close acceptance findings C1-C7 ([2777124](https://github.com/OniVe/opencode-orchestrator-uni/commit/277712482da1dd72068b024401f063d047ad2f12))
* **team:** close acceptance NITs E4-I5 ([dd3eb91](https://github.com/OniVe/opencode-orchestrator-uni/commit/dd3eb91edf8d234aa3a8d9d7ee313c5222d185af))
* **team:** close engineering items 6-8 (auto tasks, timeout lock, ledger verify) ([4e1cff4](https://github.com/OniVe/opencode-orchestrator-uni/commit/4e1cff40fc8d992653379acfb4b9919206ff7bfe))
* **team:** close final acceptance NITs R5-I6 ([68ba3b5](https://github.com/OniVe/opencode-orchestrator-uni/commit/68ba3b5ac4060c266a8b50c8a9da7398403d2b54))
* **team:** close round-6 findings E6/E7/I7/R6/R7 ([e0c6491](https://github.com/OniVe/opencode-orchestrator-uni/commit/e0c64918c436cbe72ef0c40d23868f852313fb33))
* **team:** enable Team mode by default in team/full modes ([10bbf92](https://github.com/OniVe/opencode-orchestrator-uni/commit/10bbf92271303dce8d44dbb5aee8ca5b659442a8))


### Features

* **cache:** enable 2M output budget default and /handoff new-session hint ([2430feb](https://github.com/OniVe/opencode-orchestrator-uni/commit/2430febcce957b58059a44df3c7d510c843faa2c))
* **cache:** live cache smoke, warm hit rate and baseline ([553fb29](https://github.com/OniVe/opencode-orchestrator-uni/commit/553fb2934ab0ccbb2cf86f24043e2e8c8794cc5e))
* **gui:** align Team panel with status/coordination header and member table ([89337c3](https://github.com/OniVe/opencode-orchestrator-uni/commit/89337c37f9dbd0c2ad5510590b49dc10988e874f))
* **gui:** open Team task details from the task list ([7a66e14](https://github.com/OniVe/opencode-orchestrator-uni/commit/7a66e1444f4f000dc7768c42fd3cf007a4aa7309))
* **gui:** redesign Team tasks panel ([46ffe27](https://github.com/OniVe/opencode-orchestrator-uni/commit/46ffe27beb800d7613a388f1a1227c503bed053a))
* **gui:** render tasks as a table and telemetry as pills ([e4cf954](https://github.com/OniVe/opencode-orchestrator-uni/commit/e4cf9547ec3611a31ba9f0799cf89325bae58e00))
* **prompt-cache:** anchor cache breakpoint on persisted messages ([9b3f0c5](https://github.com/OniVe/opencode-orchestrator-uni/commit/9b3f0c52d780188e1154006e482b8cafc3dbe035))
* **prompt-cache:** pin cache-stable surface and session reuse rule ([741fbc0](https://github.com/OniVe/opencode-orchestrator-uni/commit/741fbc0a48fa2e73889c9ae75623a672eefb045d))
* **team:** auto-create Team tasks for root, delegates and /goal ([03b2f47](https://github.com/OniVe/opencode-orchestrator-uni/commit/03b2f473931de40b14a5e8d5c4c0e797b9a6bb42))
* **team:** show active subagents in the Team panel ([b015f33](https://github.com/OniVe/opencode-orchestrator-uni/commit/b015f33c3f923288b6a9fca3e1f14027de42efaf))
* **team:** show session titles in Team panel members ([a4e9712](https://github.com/OniVe/opencode-orchestrator-uni/commit/a4e9712f2403f30b513ba5ce21af2c85ff1fa480))


### Performance Improvements

* **prompt-cache:** trim tool descriptions and schemas ([e66ec7f](https://github.com/OniVe/opencode-orchestrator-uni/commit/e66ec7f79a251b9457428264ff15fd607453e29f))

# [0.19.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.18.0...v0.19.0) (2026-12-21)


### Bug Fixes

* **release-mode-2:** close round-2 audit findings ([60dc475](https://github.com/OniVe/opencode-orchestrator-uni/commit/60dc475811eeb54d23d7c26ba6721f14fe59f624))
* **release-mode-3:** close round-3 audit findings ([46e5b07](https://github.com/OniVe/opencode-orchestrator-uni/commit/46e5b07c2d7e60b59a6a04fc059f3abafc012b92))
* **release-mode-4:** close round-4 audit remnants ([6f28159](https://github.com/OniVe/opencode-orchestrator-uni/commit/6f28159ff294b3d5132606a60f36d44abbacd06a))
* **release-mode-5:** close round-5 redteam findings R1, R2, R4 ([84c73d6](https://github.com/OniVe/opencode-orchestrator-uni/commit/84c73d62158da2f72a984aa86e246f6e449ee99b))


### Features

* **desktop:** add Team tasks panel and getTeam RPC ([a098066](https://github.com/OniVe/opencode-orchestrator-uni/commit/a0980662b6a1e5cf3cfc0a003df4f744e86e3131))
* **mode:** switch light/team/full at runtime via /uni, RPC and Desktop UI ([9656157](https://github.com/OniVe/opencode-orchestrator-uni/commit/96561578f46266eba9530fca2763768576cf21b0))

# [0.18.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.17.0...v0.18.0) (2026-12-21)


### Bug Fixes

* **team:** keep the CAS revision on lease heartbeats; add full-mode and lease live smokes ([1e08624](https://github.com/OniVe/opencode-orchestrator-uni/commit/1e08624c292ea24527d391a7d802e748cea55c7a))


### Features

* **eval:** add the live team eval cell with all five team metrics and its baseline ([e644289](https://github.com/OniVe/opencode-orchestrator-uni/commit/e64428940e055ea0922fc9fece986cba15a02c01))
* **team:** add durable coordination telemetry, team_stats tool and metadata publication ([95499cf](https://github.com/OniVe/opencode-orchestrator-uni/commit/95499cf469e7cf97738db6f314e85a1e62768a0c))
* **team:** add opt-in Team core with durable task board and peer inbox ([6cd8aee](https://github.com/OniVe/opencode-orchestrator-uni/commit/6cd8aee51eaed9860f1fac267d1649b6eb3013ad))

# Unreleased

### Bug Fixes

* **mode:** a timed-out storage write/remove no longer lets a late-settling host call change the persisted choice; change listeners, layer apply/cleanup and the Desktop `teamChanged` emit are bounded so a hung host call cannot wedge switches, `/uni` or dispose
* **mode:** a persistently slow storage write/remove reconciles at most once (no unbounded retry loop or warning spam) and reconciliation stops after `controller.dispose()`; `setMode` requires both storage `set` and `remove` and fails closed before writing, changing the layer or state on partial storage (so an orphan override cannot be left behind by a failed apply), and resetting a stored choice without `remove` fails closed instead of reporting success while the override remains; setup transform registration (agent/reference and commands), the initial mode event, command/RPC registration and disposal are bounded so a hung host call warns and setup continues fail-open (a late registration is disposed bounded; a non-timeout transform error still fails setup and rolls back)
* **team:** `getTeam` builds the board from one consistent `boardSnapshot` read (one caller/member resolution and one ledger read; limit + total preserved); `available: false` now means Team is not in the active mode, while an active Team layer without plugin storage answers `team_error` instead of an empty board
* **desktop:** `teamChanged` is emitted only after successful mutating Team tools (`team_task_create`, `team_task_update`, `send_message`, `wait_agent`, a `team_mode` write); Team panel and Settings show refresh errors over cached data; forced mode/board reloads during in-flight requests are no longer lost and a forced mode reload no longer wedges `busy`; events accept `event.directory` and `event.location.directory`; deep envelopes and malformed task entries no longer break rendering
* **desktop,i18n:** Team RPC failures without a message use the Team-specific locale key, and the Team-unavailable hint now says Team is not active in the current mode
* **desktop:** `Server.RpcAsync` mode/Team calls are bounded (10 s local timeout plus a 10 s request `timeout` in seconds) so a hung RPC resets `loading`/`busy`, shows the unavailable error and keeps later reloads and clicks working


### Features

* **mode:** BREAKING: register the orchestrator kit (`orchestrator`, the audit subagents and `fix-runner`), the `audit-kit` reference and the `model`/`agents`/`costPolicy` options in every mode — `light` is now the orchestrator without Team/guards instead of a plugin without an orchestrator; profiles are additive (`light` → `team` adds the Team core → `full` adds the write/protocol guards and the evidence gate). The kit agents/reference are registered once and stay live across `/uni`/RPC/Desktop mode switches; only the mode layer (Team service, guards, session budget and tools) is recreated. Updates Desktop UI details, `/uni` docs and the live mode smoke.
* **mode,desktop:** switch `light`/`team`/`full` at runtime without reinstalling or restarting — `/uni [light|team|full|reset]`, a per-location persisted override (`orchestrator.uni/plugin-mode/v1/…`, reset returns to `options.mode`), the `orchestrator.uni` RPC (`getMode`/`setMode`/`resetMode`, event `rpc.orchestrator.uni.changed`), and a Desktop GUI part (`./gui-experimental` → `gui/plugin.toml`, capability `server-rpc`) with a `Uni · <mode>` composer pill and a Plugin mode row in Settings › Plugins; the mode layer is disposed/recreated live (layer tool/agent/hook/subscription counts are verified in unit and integration tests; the live `tools/live-mode-smoke.ts` smoke covers the `/api/command` names, the nine kit agent ids across switches, the mode states and the `getTeam` availability states)
* **desktop:** add the read-only **Team tasks** panel and `getTeam` RPC — Desktop reads the current session's Team board through `orchestrator.uni.getTeam` (tasks with status, owner, blockers, readiness, lease expiry and evidence; members; counts and coordination telemetry; the first 100 tasks plus the total) with a Refresh button, live refresh on the new `rpc.orchestrator.uni.teamChanged` event (emitted after successful mutating Team tool calls) and reloads on mode changes; in `light` it shows a Team-not-active hint and with Team mode off it shows the enable hint; the RPC never mutates the ledger
* **refactor(context-lint,tools):** finish W8 decomposition without behaviour changes — `lib/context-lint.ts` split into `lib/context-lint/{types,text,collect,mask,findings,links,sections,checks,lint}.ts` and `lib/tools.ts` into `lib/tools/{catalog,schema-registry,session-format,session-index,files,types,read-schemas,validate-report-tool,small-tools,sessions-tool,session-stats-tool,register}.ts`, both behind unchanged barrels; every module under 700 lines, the lib import graph stays acyclic (`test/import-graph.test.ts` extended with the context-lint/tools budgets)
* **refactor(protocol-guard):** W8 decomposition — `lib/protocol-guard.ts` split into `lib/protocol-guard/{options,state,artifacts,persist,writes,runtime}.ts` behind the unchanged barrel (every module under 700 lines, no behaviour change); the lib import graph is acyclic again (`lib/team/tool-types.ts` leaf breaks the team/tools cycle) and guarded by `test/import-graph.test.ts`
* **smoke:** add `tools/live-team-interrupt-smoke.ts` (`smoke:team:interrupt`): boots `opencode serve`, creates a busy child session through the HTTP API and verifies the lead's `interrupt_agent` stops it (`outcome=interrupted` before the long command ends); wired into the live-smoke workflow
* **team:** add the opt-in Team core (`team_mode`, `team_task_create`/`list`/`get`/`update`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`) with a durable append-only ledger per root session, compare-and-set task revisions with a dependency DAG, leases with step-event heartbeats and liveness-checked terminal release, an evidence gate on completion, request-id idempotent peer messages and single-writer fencing; with additive profiles the `"team"` mode adds the Team core on top of the orchestrator kit and `"full"` adds the write/protocol guards and the evidence gate (the audit-kit agents and reference are registered in every mode)
* **protocol-guard:** read the loop metric back from the protocol journal log when the in-memory snapshot is gone after a reload
* **eval:** add team gate metrics — lead cost share, cache-rewrite ratio, duplicate-wake rate, claim collisions, stale-lease reclaims
* **team:** record durable coordination counters (claim collisions, stale-lease reclaims) as ledger metric events, derive wakes and duplicate wakes from the message log, publish the telemetry block into root session metadata (`orchestrator.uni.team`) and expose `tools.orch_uni.team_stats`; `eval/run.ts` fills all five `team` gate metrics from session stats and metadata
* **smoke:** add live Team smokes (`tools/live-team-smoke.ts`, `tools/live-team-peer-smoke.ts`; scripts `smoke:team` / `smoke:team:peer`) that drive the task board and a real subagent peer message flow on the OpenCode CLI and verify the durable ledger in the OpenCode database
* **eval:** add the live team eval cell `eval/team-run.ts` (`npm run eval:team`): a real lead + teammate run on a stand case that verifies the report file, session tree, ledger and metadata telemetry, derives all five `team` gate metrics, writes `run.json` and captures/compares the baseline `eval/baselines/team-csv-split-line-2026-12-21.json`
* **smoke:** add `tools/live-team-full-smoke.ts` (`smoke:team:full`: full profile, evidence gate refusal and completion with `report:empiric/v1`, write guard refusal on a link out of the artifact root) and `tools/live-team-lease-smoke.ts` (`smoke:team:lease`: two real CLI processes on one session, writer takeover epoch 2, stale-lease reclaim generation 2 with `staleLeaseReclaims = 1`); both wired into the manual-first live-smoke workflow
* **team:** lease heartbeats keep the task CAS revision and never renew an expired lease, so background renewals cannot invalidate the owner's next compare-and-set action (found by live lease testing); `claim_collision`/`stale_lease_reclaim` counters stay durable

# [0.17.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.16.0...v0.17.0) (2026-12-15)


### Features

* **plugin:** add light default mode with opt-in full audit mode ([b6923c9](https://github.com/OniVe/opencode-orchestrator-uni/commit/b6923c93bc55f1f22c9b666507974fabc736c55d))

# [0.16.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.15.1...v0.16.0) (2026-12-15)


### Features

* **eval:** add blind pr-world mode and issue-world real-issue benchmark ([8e08a56](https://github.com/OniVe/opencode-orchestrator-uni/commit/8e08a565fa34166851d572e699871b368d67e09a))

## [0.15.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.15.0...v0.15.1) (2026-12-15)


### Bug Fixes

* **docs:** make README release pointer fully version-agnostic ([c83b2c9](https://github.com/OniVe/opencode-orchestrator-uni/commit/c83b2c9cb1f28067164bc6f787ab801ca5417e75))
* **docs:** remove README release pointer entirely ([9e56b67](https://github.com/OniVe/opencode-orchestrator-uni/commit/9e56b67966758f8d9598ea7a8d9c9048fbf1874e))
* **kit:** enforce contract authority, regression, scope and audit-only rules ([757cee8](https://github.com/OniVe/opencode-orchestrator-uni/commit/757cee8e67cd95f58bea69d9f556d9b8eb498022))
* **release-truth:** catch stale README current-release series claims ([c475bfd](https://github.com/OniVe/opencode-orchestrator-uni/commit/c475bfddf9fbf9628ce222d3c9a03b1d2c6773b5))

# [0.15.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.14.3...v0.15.0) (2026-12-14)


### Bug Fixes

* **orchestrator:** route code/module audits into the audit loop ([e423c1f](https://github.com/OniVe/opencode-orchestrator-uni/commit/e423c1f7dd0684d026fc8ff7a398174d6a1f234e))


### Features

* **eval:** add real-world pr-world benchmark harness ([aa23b18](https://github.com/OniVe/opencode-orchestrator-uni/commit/aa23b186733bec4abb8b6758d422400fb1d64882))

## [0.14.3](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.14.2...v0.14.3) (2026-12-14)


### Bug Fixes

* **docs:** make README release pointer version-agnostic ([f8c0fc5](https://github.com/OniVe/opencode-orchestrator-uni/commit/f8c0fc5173f3cb7c6118d147bbc174be20e63396))

## [0.14.2](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.14.1...v0.14.2) (2026-12-14)


### Bug Fixes

* **eval:** wire temperature/seed via sandbox agent request body ([2f2ab4a](https://github.com/OniVe/opencode-orchestrator-uni/commit/2f2ab4a685f24a7194b2b9c327935cf8d44add4f))
* **guard:** deny hardlink artifact targets and record realpath residual ([3548e8d](https://github.com/OniVe/opencode-orchestrator-uni/commit/3548e8d4bc6ddc14582fa0a18fff446e62fd763f))

## [0.14.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.14.0...v0.14.1) (2026-12-14)


### Bug Fixes

* **package:** ship diff-context with the npm tarball ([ae70a18](https://github.com/OniVe/opencode-orchestrator-uni/commit/ae70a185a1a3a7df4c13dc12c5e133917d567359))

# [0.14.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.13.0...v0.14.0) (2026-12-13)


### Bug Fixes

* **context:** mark hunks as partial post-image ([4784df2](https://github.com/OniVe/opencode-orchestrator-uni/commit/4784df2f1bcf937ee2b4700489a35153ec514fdb))


### Features

* **context:** build diff-scoped audit context for PR ranges ([02dd3f8](https://github.com/OniVe/opencode-orchestrator-uni/commit/02dd3f8cffb891649df62553917765b5ebf428d5))
* **eval:** add diff-scope A/B cases and results ([9e226a1](https://github.com/OniVe/opencode-orchestrator-uni/commit/9e226a1b673e90002873c963f70b51f7f83f2ec4))
* **eval:** strengthen diff-scope A/B and record results ([10b530f](https://github.com/OniVe/opencode-orchestrator-uni/commit/10b530f7765900632a9861301f30aae627604176))
* **prompts:** diet auditor context and make prompt prefixes cache-friendly ([43e721d](https://github.com/OniVe/opencode-orchestrator-uni/commit/43e721d21834862869567a0623ee7f702ccbe752))

# [0.13.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.12.1...v0.13.0) (2026-12-12)


### Bug Fixes

* **eval:** align parse-duration and event-journal clean twins with specs ([9808054](https://github.com/OniVe/opencode-orchestrator-uni/commit/9808054da0b8e9325016c513715cececa200e60d))
* **eval:** clamp root parent segments in safe-join-clean ([0a9d00e](https://github.com/OniVe/opencode-orchestrator-uni/commit/0a9d00e06eea67032a1139cb44d218be3f02da73))
* **eval:** drop defect-key references from new clean case READMEs ([2cea4e2](https://github.com/OniVe/opencode-orchestrator-uni/commit/2cea4e20ab65490d449884133b529fc9d59ee418))
* **eval:** harden W9b isolation, run identity and validity ([9cf892f](https://github.com/OniVe/opencode-orchestrator-uni/commit/9cf892f702547d272ce95083de4fb22ae593f3fa))
* **eval:** isolate run directories per tag ([6fe76a0](https://github.com/OniVe/opencode-orchestrator-uni/commit/6fe76a09fbdf746e9329ee510016ac637154d8cc))
* **eval:** isolate W9b wrapper directories per tag ([e1076c2](https://github.com/OniVe/opencode-orchestrator-uni/commit/e1076c22c8755ff46aafdd8aa934c2307b8d2c03))
* **eval:** keep backslashes in safe-join-clean root literal ([2584812](https://github.com/OniVe/opencode-orchestrator-uni/commit/2584812f5852f1575287c45afe8a372489af426e))
* **eval:** keep event-journal append line-safe after torn tails ([71929d5](https://github.com/OniVe/opencode-orchestrator-uni/commit/71929d5d8eb038cc33f6b068681ff87a8fa6e5cd))
* **eval:** make safe-join-clean reject leading parent traversal ([b7c488c](https://github.com/OniVe/opencode-orchestrator-uni/commit/b7c488c4b34cdc534e41f062423464c4a8024185))
* **eval:** match analyzer tag prefix inside run directories ([bb4c6f5](https://github.com/OniVe/opencode-orchestrator-uni/commit/bb4c6f5d171b2df04c289a3c52435104f3dae879))
* **eval:** measure false positives on clean W9b cases ([cdc8ff5](https://github.com/OniVe/opencode-orchestrator-uni/commit/cdc8ff5f8a606cb0d7c376c9876a203010a95eae))
* **eval:** remove defect-key references from clean case READMEs ([f3a1210](https://github.com/OniVe/opencode-orchestrator-uni/commit/f3a1210d1f08689a25faa0ebb1313f9be339ec3c))
* **eval:** run W9b kit roles in separate processes ([076144c](https://github.com/OniVe/opencode-orchestrator-uni/commit/076144c488050bd1809fb2b5e5f31f910f6c56d2))


### Features

* **eval:** add clean twins for W9b false-positive checks ([55ac353](https://github.com/OniVe/opencode-orchestrator-uni/commit/55ac353c1dc564bd1cfab588d2e4dd3059c40851))
* **eval:** add W9b baseline benchmark runner ([e8a03ea](https://github.com/OniVe/opencode-orchestrator-uni/commit/e8a03eac88b9081251fdc59d7a865506fb8008cb))
* **eval:** add W9b paired analysis ([def2553](https://github.com/OniVe/opencode-orchestrator-uni/commit/def25532dadb982f6cfd984e475d5f48dcf7329d))
* **eval:** add W9b path/state/concurrency/journal cases ([161ea65](https://github.com/OniVe/opencode-orchestrator-uni/commit/161ea650edc55833a188e826d77cfdb3ec98be45))
* **eval:** allow duplicate repeat samples in W9b analysis ([0490ab0](https://github.com/OniVe/opencode-orchestrator-uni/commit/0490ab0c6f8404ffc6f4fe2f72d037cf45f9bfba))

## [0.12.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.12.0...v0.12.1) (2026-12-12)


### Bug Fixes

* **round-10:** parse banner password last-wins, exact env auth ([64edbcc](https://github.com/OniVe/opencode-orchestrator-uni/commit/64edbcc2e467000b6f6164071e229056d9d26ec6))
* **round-11:** keep generic redaction with exact and prefer digit banner ([e2f0254](https://github.com/OniVe/opencode-orchestrator-uni/commit/e2f025467d925f9e2fa0c09777aa600a310fe8dc))
* **round-12:** treat signal-terminated processes as exited ([8dacb12](https://github.com/OniVe/opencode-orchestrator-uni/commit/8dacb12191164b878adcbfe73385695ee512a208))
* **round-1:** reset hard stop on confirmed handoff compaction; classify ended events ([f733d83](https://github.com/OniVe/opencode-orchestrator-uni/commit/f733d83519f7f06362697d3b8595de20a3ec3563))
* **round-2:** trust only a self-armed handoff pending; bound notes, document limits ([7868564](https://github.com/OniVe/opencode-orchestrator-uni/commit/7868564f7ef3028b2f37e8b5311cb4bea35bbb18))
* **round-3:** cold-stop note wording, docs cross-refs, live compaction smoke ([cc6085a](https://github.com/OniVe/opencode-orchestrator-uni/commit/cc6085a27f0e7caab1cc54cf53fdef8b2bf896f3))
* **round-4:** scope handoff note to real blocking; harden live smoke ([1390fc2](https://github.com/OniVe/opencode-orchestrator-uni/commit/1390fc2c0200cb259a47417e54479c9786c2d7f2))
* **round-5:** neutral blocked-note clause, redaction/cleanup hardening, RU count regex ([dee130c](https://github.com/OniVe/opencode-orchestrator-uni/commit/dee130cf8f81f957057dd356bb71c3e6afdd4658))
* **round-6:** skip kill for exited processes, narrow secret redaction ([ebbe3e7](https://github.com/OniVe/opencode-orchestrator-uni/commit/ebbe3e7b15e245793f72fb6a1bb079580dccfd26))
* **round-7:** treat an exited root as stopped, tighten redaction and PID polling ([3a2bc53](https://github.com/OniVe/opencode-orchestrator-uni/commit/3a2bc53e2ca47d88795de87d0346a89ce0963113))
* **round-8:** redact short base64 and preserve safe prose ([507db14](https://github.com/OniVe/opencode-orchestrator-uni/commit/507db145a6fc338c5c45493f8383aa526ccf2da0))
* **round-9:** exact banner password and targeted base64 redaction ([04306b0](https://github.com/OniVe/opencode-orchestrator-uni/commit/04306b09f625bdc3737a9cf0642148d37b96a71a))

# [0.12.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.11.1...v0.12.0) (2026-12-11)


### Features

* **session:** carry a fresh handoff into compaction ([f0fba00](https://github.com/OniVe/opencode-orchestrator-uni/commit/f0fba00dbd98a96458f3990a0b75032f9c16a7de))

## [0.11.1](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.11.0...v0.11.1) (2026-12-10)


### Bug Fixes

* **package:** exclude planning docs from the npm tarball ([275b97b](https://github.com/OniVe/opencode-orchestrator-uni/commit/275b97bb401c2aef98d570db451ac483b97bc086))
* **release:** accept semantic-release H1 changelog sections ([c988525](https://github.com/OniVe/opencode-orchestrator-uni/commit/c988525fa50fa063653aa34ff455988b3db5a463))

# [0.11.0](https://github.com/OniVe/opencode-orchestrator-uni/compare/v0.10.0...v0.11.0) (2026-12-10)


### Bug Fixes

* close M2/M12/N1/N2 (gate coverage, prompt margin, hard-stop location, invariant keyword) ([162348b](https://github.com/OniVe/opencode-orchestrator-uni/commit/162348bb22a1a1795d4053de67180d7b7b889540))
* **eval:** isolate the sandbox from the global plugin ([5a5b2e3](https://github.com/OniVe/opencode-orchestrator-uni/commit/5a5b2e35f29da37cab44ad8789841111ecae398b))
* **gate:** test the --gate completeness+coverage scope used by run.ts ([34ac1a9](https://github.com/OniVe/opencode-orchestrator-uni/commit/34ac1a95e81c538325eff0b610a221a5e6e08a24))
* **guard:** harden the realpath write guard and report validator ([4fc8c6c](https://github.com/OniVe/opencode-orchestrator-uni/commit/4fc8c6ca1f59622c2ec0d00df27def558854207d))
* **p0-trust-r1:** bound validator errors, gate completeness, release truth and realpath guards ([f0b584d](https://github.com/OniVe/opencode-orchestrator-uni/commit/f0b584d8d92b2d55b7ad2d93eef99ab5e761f355))
* **p0-trust-r2:** align docs and eval provenance with prompt/path guards ([5968ce9](https://github.com/OniVe/opencode-orchestrator-uni/commit/5968ce9688cfbdb8570528d79bba58b1b75d77dc))
* **p0-trust-r3:** add stale provenance opt-in for historical eval baselines ([6bfc719](https://github.com/OniVe/opencode-orchestrator-uni/commit/6bfc719aab0b45eaccc00ec5821a743377899d25))
* **p0-trust-r5:** close N3/N4/N5, add test-count guard and tighten prompt margin ([776111f](https://github.com/OniVe/opencode-orchestrator-uni/commit/776111fbef85cf764b63d953f9dabf27edff3e40))
* **p0-trust-r6:** accept 8.3 short output roots and sync docs ([7d544e2](https://github.com/OniVe/opencode-orchestrator-uni/commit/7d544e2e7a5ff1543ea07c8c07c9a1c4744978ee))
* **release:** sync 0.10.0 truth and gate releases deterministically ([3107650](https://github.com/OniVe/opencode-orchestrator-uni/commit/31076506c1b95d8d1ce467674ab4ae951672ac67))
* **w6a:** live smoke, eval gate and provenance ([1ae57aa](https://github.com/OniVe/opencode-orchestrator-uni/commit/1ae57aa604b0b87c5a6925edd8d34e635d2b8c75))
* **w7:** diet prompt budgets and add the budget test ([e94b847](https://github.com/OniVe/opencode-orchestrator-uni/commit/e94b84795ad4f7477153199b147142d001d46a6e))
* **w8a:** shared artifact-path contract, util helpers and typed plugin options ([5151706](https://github.com/OniVe/opencode-orchestrator-uni/commit/5151706c92c271f34beb78dca8542327a182177c))


### Features

* **eval:** add merge-intervals oracle case and --repeats aggregation ([09565a0](https://github.com/OniVe/opencode-orchestrator-uni/commit/09565a00ba1975fe4d22ba11e94ed692ccfcea90))
* **session-budget:** aggregate the hard stop over the root+descendants slice ([de3036f](https://github.com/OniVe/opencode-orchestrator-uni/commit/de3036f38299ec8b839c02cc663d9d88988f58f0))

# Changelog

All notable changes to this kit are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow the
repository's pre-1.0 rule (a breaking change bumps the minor version).

## [0.10.0] - 2026-12-09

The plugin-hardening series ships as `0.10.0` (npm, tags and GitHub Releases).
Live OpenCode smoke against the final HEAD is outstanding and is **not** part of
the 0.10.0 verification (see `risks-p0-cost.md`); the released tree is verified
by the deterministic stand (`bun tools/kit-verify.ts`) and the test suite.
Rounds 1–5 of the plugin-hardening review are included; R3–R5 cover
session-index, scan and degraded-artifact hardening plus the acceptance
cleanups.

### Added

- `sessionGuard.hardStopMode: "note" | "block" | "handoff"` with a
  `tool.execute.before` policy that keeps `orch_uni.*`, `question` and
  artifact-path writes available for a handoff.
- Artifact allowlist shared with the write guard (`reports/**`,
  `docs/planning/**/*.md`, `audit-*` locations, root `case-*`/`risks-*`/
  `handoff-*`/`decisions-*`/`state.md`).
- `toolOutputGuard.maxCharsPerSession` / `sessionMode: "note" | "stop"`, session
  output notes, per-tool output/input counters, protected-tool advisories and
  capped-output read-back detection.
- `sessionGuard.autoCompact` (opt-in host compaction request) and
  `costGuard` cold-miss telemetry; `auditBudget` soft tool-call warning.
- `tools.orch_uni.sessions` pagination fields (`partial`, `truncated`, `next`,
  `limits`) and an additive `cursor` input to resume a truncated page.
- Bounded map accounting in `session_stats.limits.memory`
  (`loadedSessions`/`maxLoadedSessions`, `sessionDirectories`/
  `maxSessionDirectories`).
- `CHANGELOG.md`, `docs/en/migration.md`, `docs/ru/migration.md`.

### Changed

- Session counters persist a `v2` document; `sessionOutputStop`,
  `toolOutputChars`, `sessionOutputBlocked`, `toolOutputAdvisories` and
  `stubReads` now survive a reload. A legacy `v1` document still loads and is
  reported `partial: true` (its output subset is not recoverable).
- A hard-stop note no longer claims "tools are blocked" when the host has no
  `tool.execute.before`: it says the host cannot block and the stop is recorded
  (`limits.hardStopEnforced: false`).
- Path-bearing tools that are not in the known allowlist (for example
  `multiedit`) are treated as write-like under the stop: the path must be an
  artifact path. `apply_patch` is always refused (its destination is inside the
  patch text); use `write` for the handoff.
- `hardStopUnknown` counts only decisions made while the hard stop is armed; an
  output stop no longer inflates it.
- An unreachable/moved-session location lookup falls back to the setup directory;
  an absolute artifact path is then accepted by shape and counted in
  `hardStopUnknown` (fail-open), while a non-artifact absolute path stays denied.
- `validate_report.max_bytes` caps inline `text` as well as a file read
  (`E_LIMIT_BYTES`); `snapshot.timeout_ms` is clamped to `2^31-1` instead of
  aborting instantly on huge values.
- Session ids are percent-encoded into storage keys (session state and event
  journal), so `../` and path separators cannot leave the plugin namespace.
- Mandatory `lines_checked` coverage in `invariant/v1` reports matches exact
  labels or keyword prefixes at a word boundary, not arbitrary substrings.
- Stable timer bounds for host calls: setup/tool waits answer a typed
  `E_TIMEOUT`/partial instead of hanging; the event consumer never awaits
  storage.

### Fixed

- A hung `storage.get/set/remove` no longer stops the event stream of other
  sessions; cleanup flushes stay bounded.
- Concurrent persisted writes merge with max/OR under a per-key lock; a stale
  second instance cannot reset `budgetStop`, and an unrepaired cross-process
  conflict is marked `partial`.
- A `session.deleted` racing an in-flight load no longer resurrects counters; a
  re-created session starts clean.
- A late index event after cleanup is not written; a malformed `session.list`
  answer is a typed `E_INTERNAL`, never `authoritative: true, count: 0`.
- `loadedSessions` and the session-directory cache are bounded; incremental
  per-root write counters replace the O(N) scan.
- Stale same-PID temp roots are removed by the setup sweep; the write guard
  handles Windows trailing-dot names and macOS case folding.
- A session id with an unpaired surrogate code unit is encoded as `%uXXXX`
  instead of the shared U+FFFD replacement byte, so such ids no longer address
  the same persisted state/journal key.

### Known release-tree drift

- The historical `v0.10.0` tag tree (and the npm tarball built from it)
  predates the release commit: its `package.json` is 0.1.0 and its README still
  names 0.5.1. The working tree at HEAD is the corrected 0.10.0 tree; history is
  not rewritten. `bun tools/release-truth.ts --release` now reads the tag tree
  with `git show` and reports the mismatch, while the default HEAD check
  verifies the working tree. Later tags are checked against their own tree.

### Not verified

- Live OpenCode smoke: `tool.execute.before` refusal, `ctx.session.compact`,
  `ctx.mcp.list()`, moved-session `session.get`, long-lived 2990-session runs.
- macOS/APFS behaviour, Windows reserved names/ADS/8.3.
- Cross-process counter writes remain best-effort (no compare-and-swap in the
  storage API); treat multi-process counters as diagnostic unless
  `partial: false`.
- Output metrics/advisories/stub-reads per-tool breakdown are instance-scoped;
  only the scalars listed above persist.
