<a id="readme-top"></a>

# opencode-orchestrator-uni

[![npm version][npm-shield]][npm-url]
[![CI][ci-shield]][ci-url]
[![License][license-shield]][license-url]
[![OpenCode V2][opencode-shield]][opencode-url]

**English** · [Русский](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/README.ru.md)

An [OpenCode V2](https://opencode.ai/v2/docs/build/plugins) plugin that turns coding work into an evidence-driven audit loop. Agent sessions tend to drift: the same model writes the code, judges the result and reports its own success. This plugin separates those jobs. A root orchestrator plans and delegates; read-only auditors reproduce defects and check invariants; one `fix-runner` applies only confirmed fixes; deterministic tools validate reports and snapshots.

Package `opencode-orchestrator-uni`, plugin id `orchestrator.uni`. It is for audits where a missed defect costs more than extra tokens — not for routine one-shot edits. Works in OpenCode CLI and Desktop; there is no build step (`index.ts` is the shipped entry point).

## How it works

1. You give the orchestrator a **bounded slice**: a file, a diff range or a small feature with acceptance criteria.
2. `factcheck` runs a fast staleness pre-pass (already done / outdated). `empiric` and `invariant` audit in parallel, read-only: reproductions, measurements and first sources versus states, cancellations, races and hostile input. Each returns a structured SGR report; `tools.orch_uni.validate_report` checks its shape against the shipped schema.
3. Disputed findings go to `arbiter`.
4. `fix-runner` is the only writer for source code. It applies the fix list for confirmed findings and proves closure with checks and evidence.
5. The slice is re-audited until every finding is closed or knowingly accepted with evidence. Release candidates additionally pass `meta` (report-quality gate) and `redteam` (acceptance red team that tries to falsify the claims).

**This is a protocol, not a sandbox.** It governs who may edit where and what evidence closes a finding; it does not isolate the process, network or shell. Auditors are read-only by tool permissions and prompt, but `shell` stays available for verification, so a shell write is a documented bypass.

## Quick start

Install the plugin from npm and restart OpenCode:

```sh
opencode plugin add opencode-orchestrator-uni
opencode service restart
```

Or add the entry yourself in `~/.config/opencode/opencode.json(c)`. The example below opts into `full`; change `mode` to `"light"` (the default) or `"team"`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-orchestrator-uni",
      "options": { "mode": "full" }
    }
  ]
}
```

Open a session in your project and ask for a small slice, for example:

> `Audit src/duration.ts: reproduce the parseDuration("1h30m") bug, fix it, and prove closure.`

Expect minutes to tens of minutes per slice; start small. You can switch profiles at runtime without reinstalling: type `/uni` in a session or use the `Uni · <mode>` pill in OpenCode Desktop (see [Modes](#modes)). The mode is per session: switching one session does not affect others, a new root session starts from `options.mode`, and child sessions inherit their root; `/uni reset` returns this session to `options.mode`.

Requirements:

- **OpenCode 2.x** with the V2 plugin API (`plugins` field). The V1 loader expects the legacy `server()` export and will not load this plugin.
- **Bun** for tests and check scripts. No build step or `dist/`.
- **Node.js 22.14+ and npm 11.5.1+** only for release tooling and the `npm run …` wrappers; using the plugin does not need Node.
- A **git checkout** for repository checks (`npm test`, `verify:kit`, `check:locales`); these dev scripts are not part of the installed package. Live smokes need an authenticated OpenCode CLI — `rc=2` is a skip, not a pass.

## Modes

| Mode | What it adds |
| --- | --- |
| `light` (default) | The orchestrator kit: `orchestrator`, audit subagents, `fix-runner`, read-only `orch_uni` tools, commands and session hygiene. `light` skips Team tasks; Team tools are hidden from the direct-tool request (`session.context` tools record) and refuse any call (`TEAM_MODE_UNAVAILABLE`); code-mode hosts may still list them in the `search` catalog. |
| `team` | Adds the Team core: shared durable task board, peer inbox, leases and nine Team tools. Evidence on completion is optional (`options.team.requireEvidence` defaults to `false`). |
| `full` | Adds the write guard, the protocol guard and the evidence gate: completing an explicit Team task requires evidence by default (`requireEvidence` defaults to `true`). |

Every location registers one static superset layer: the same kit agents, the `audit-kit` reference, core read-only tools, Team tools, commands, session hygiene, guards and model/locale/cost-policy options. `options.mode` is the default for each new root session. An explicit `/uni` or Desktop choice is stored on the root session (`orchestrator.uni/plugin-mode/v2/session/<rootSessionID>`) and inherited by its children; `/uni reset` removes it and returns the session to `options.mode`. Switching one session never rebuilds the layer or changes another session: tools, Team service, write/protocol guards and the evidence gate resolve the effective mode of the session/root per request, tool call and permission event. Legacy per-workspace `v1` keys are ignored. Team mode itself is a separate per-root switch (`team_mode`), on by default for new roots in `team`/`full`.

In OpenCode Desktop the same per-session mode also appears in Settings › Plugins as a **Plugin mode** row with a segmented `light | team | full` control, a restore-default button and the mode source (`options.mode` or explicit `/uni` choice); without an open session it shows an "Open a session…" hint. The composer pill `Uni · <mode>` opens a popover with a full two-line description of each mode, marks the current one and offers restoring the default mode; the GUI caches state per session and follows `changed` events by `sessionID`. Desktop GUI plugins are experimental (OpenCode Desktop 2.6.6); Desktop asks once to enable the plugin and confirm its capability.

## What you get

| Agent | Mode | Role |
| --- | --- | --- |
| `orchestrator` | primary | Plans, delegates edits, owns the audit loop and writes audit/state artifacts |
| `factcheck` | subagent | Read-only: staleness pre-pass (already done / outdated) |
| `empiric` | subagent | Read-only: reproductions, measurements, first sources |
| `invariant` | subagent | Read-only: states, cancellations, races, hostile input |
| `arbiter` | subagent | Read-only: resolves disputed findings only |
| `meta` | subagent | Read-only: meta-audit of reports (pass/fail gate) |
| `redteam` | subagent | Read-only: acceptance red team for release gates |
| `context-lint` | subagent | Read-only: audits `AGENTS.md` / `SPEC.md` for token efficiency |
| `fix-runner` | subagent | Writer: applies the fix list and proves closure |

All agents ship without a model (configure one or inherit the session model). “Read-only” means `edit`/`write`/`patch` are denied and the prompt forbids writes; `shell` stays allowed for checks.

**Tools** live under the `orch_uni` namespace:

- Core, every mode: `tools.orch_uni.validate_report` (SGR schema validation), `context_lint` (deterministic checks for `AGENTS.md`/`SPEC.md`/`CLAUDE.md`), `snapshot` (directory hash), `sessions` (child-session stats), `session_stats` (protocol counters and limits), plus `list_tools` for discovery.
- Team, in `team`/`full` (registered always; in `light` hidden from the direct-tool request and refused `TEAM_MODE_UNAVAILABLE`, though code-mode hosts may still list them in `search`): `team_mode`, `team_task_create`, `team_task_get`, `team_task_update`, `team_task_list`, `send_message`, `list_agents`, `interrupt_agent`, `team_stats`.

**Commands** run workflow prompts in the current session rather than writing files themselves (the exception is `/uni`, which switches the server mode directly):

| Command | What it does |
| --- | --- |
| `/agents-md` | Draft or audit `AGENTS.md`: token-efficiency template, `context_lint`, `context-lint`, approval before writing |
| `/spec` | Draft or audit `SPEC.md`: brief, clarifying questions, EARS/acceptance criteria/traceability, approval before writing |
| `/handoff` | Close a slice with session and working-tree facts; writes `docs/planning/handoff-<YYYY-MM-DD>.md` and suggests starting the next slice in a new session |
| `/uni` | Show or switch this session's mode: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset` |

In `full`, the write guard denies `edit` to the orchestrator and only allows artifact paths inside the session directory (`reports/`, `docs/planning/**/*.md`, `audit-*`, root artifacts such as `state.md`, `handoff-*`, `risks-*`). Known source roots (`src`, `lib`, `test`, `agents`, `tools`, …) stay denied.

## Team tasks, /goal and the Team panel

Team is the live session tree of a root: the root is the lead and indexed descendants are members. Its state is an append-only ledger per root in plugin storage, with compare-and-set revisions, a dependency DAG, leases, one live writer per root and an idempotent peer inbox. Team tools add no text to the kit's static agent prompts; in `team`/`full` the request `system` array gets the short static Team protocol note as its last text part (locale/mode only, no ids), so it joins the cached tools+system prefix and is paid once per session instead of on every request. The note is skipped in `light`, when Team is disabled for the root, and for non-orchestrator roots (unknown/failing lookups fail open); a host without a mutable `system` array gets a transient tail `role:"system"` context note instead.

**Explicit tasks are the audited work items.** In `team` and `full`, the root tracks every delegated workstream with `team_task_create`, `team_task_update` and `team_task_list` (plus `team_task_get`). In `full`, `complete` requires at least one evidence reference — `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` or `diff:<ref>` — by default; `team` keeps evidence optional. An explicit `options.team.requireEvidence` wins over both defaults.

**Protocol.** The lead creates the task with `team_task_create`, passes its `task_id` in the child's `subagent` task and asks the child to `claim` → do the work → `complete` (with `evidence` in `full`) → `send_message` to the lead; then the lead reviews with `list_agents` and `team_task_list`. A member reads `team_task_list`/`team_task_get`, claims with `team_task_update`, completes (with evidence in `full`) and sends a message to the lead (push delivery into the lead's session with steer; whether an idle recipient resumes is host-defined). Delivery is push-only: `send_message` finalizes `queued → accepted` (delivered, final) or `failed`; there is no wait/polling tool; task and mode changes send no messages. If Team tools answer `TEAM_DISABLED`, Team mode is off; the lead can enable it with `team_mode({enabled:true})`. Finish rule: the lead does not reply to a report with an acknowledgement; a member concludes after `send_message` to the lead and does not answer acknowledgements; exchange substantive updates only. Anti-noise rules (protocol discipline, not mechanically enforced; a repeat with a new `request_id` is delivered and counted as a duplicate wake): one final report per task; no acknowledgement/status/cycle-closed chatter or delivery summaries in `send_message` or the user reply; the user reply states only the work result, never Team internals (task/message ids, revisions, `TEAM_FENCED`, `TEAM_TASK_STALE_REVISION`, delivery, duplicates, cycle closed). Task mutations are allowed to the owner or the lead (`ownerOrLead`); `complete` is owner-only: the lead never completes a member-claimed task (`TEAM_FORBIDDEN`; the owner completes its task and the lead completes its own or unowned tasks; the lead reviews with `team_task_get`/`list_agents`, and if needed `reassign`/`release`; the lead also cannot reassign a member-claimed task to itself while the owner's lease is live — `TEAM_FORBIDDEN` until lease expiry or release). On `TEAM_TASK_STALE_REVISION` re-read `team_task_get` (if `completed`, do not repeat `complete` or resend the report); retry `send_message` with the SAME `request_id` and text — the request key is `(sender, recipient, request_id)` in a persistent bounded registry (2048 compact tombstones with a SHA-256 `textHash` in the ledger state/checkpoint, independent of message retention `maxMessagesKept`), so idempotency survives message eviction and restarts: if the first write landed it returns `deduplicated: true`, when `delivered: false` and `message.state` is `failed` (retained snapshot) the retry re-delivers it, a delivery timeout marks `failed` with `maybeDelivered: true` and is never re-sent, an evicted snapshot returns `evicted: true` without a new message (tombstone with empty text; `delivered` mirrors the recorded state), accepted/read is deduplicated without resending; retries of one `request_id` are serialized in process (concurrent/repeated retries deliver at most once; a successful delivery is remembered in process so a finalization failure only re-runs finalization and never delivers again) and an abort after the queue commit or after delivery started still delivers and finalizes the message (at-most-once is in-process best-effort: bounded FIFO memory of 2048 delivered ids; eviction or restart may allow a repeat for a `failed`/`queued` message except `maybeDelivered`; `read` is a legacy state — decode and the terminal guard preserve it, new deliveries finalize `accepted` and never create `read`; a late finalization keeps `read` without a revision bump; a retry checks the writer fence before delivery and a foreign live writer answers `TEAM_FENCED` with no delivery). Per-recipient pending cap counts only in-flight `queued` messages (delivered `accepted` messages do not occupy a slot); retention evicts the oldest terminal (`accepted`/`read`/`failed`) snapshots first and never drops a live `queued` message; an orphan queued message older than 30 s auto-fails on the next send transaction, freeing its slot, and a sender retry with the same `request_id` re-delivers it while its failed snapshot is retained — after retention eviction the same retry returns `deduplicated: true`, `delivered: false`, `evicted: true` without delivery — never with a new `request_id`. Member names come from `list_agents`. The same protocol is delivered as a cached `system` part in `session.context` (last `system` text part) for root and child sessions of an orchestrator root; the transient tail note is only the fallback for legacy hosts. Delivered peer messages are `[Team message <id> from <name>]` plus the sender's text, with no reply trailer. This is Team tools plus protocol only: there is no automatic teammate spawning or task assignment; the root decides whom to spawn and message. In `light` no Team tasks are required and no Team tools are visible or executable: `light` skips Team tasks.

**Auto tasks are internal bookkeeping mirrors.** When Team mode is enabled in a `team`/`full` root, host session events maintain hidden mirror tasks: one `auto-main-<n>` for the root only from the `/goal` mirror (root `session.execution.started` creates no main task; `/goal` `active`/`complete` creates or updates the main, `paused` never creates one) and one `auto-session-<n>` per delegated child session (created/renewed on `session.execution.started`, renamed on rename, marked `completed` on idle/success, tombstoned on delete). They use their own `auto-*` id namespace and counter and never consume `task-<n>`: a fresh root's first explicit `team_task_create` is `task-1` even after child starts or a `/goal`. Bookkeeping mirrors are internal — hidden from `team_task_list` (and `total`), `team_task_get`/`team_task_update` (`TEAM_TASK_NOT_FOUND`), `team_stats` task counts and the board/GUI tasks, total and counts (members stay); legacy ledgers whose auto tasks used `task-<n>` still decode and hide them, and the next explicit task continues from the old number (`task-2`). They have `evidenceRequired: false`, are written directly to the ledger (no evidence gate, manual completion is impossible) and bypass `TEAM_EVIDENCE_REQUIRED`; explicit tasks remain the audited items. A `light` root writes no ledger, no auto tasks and no goal mirror, and emits no `teamChanged`. They are created from session events, not automatically from `subagent` calls.

**`/goal` mirroring.** The built-in `/goal` plugin is mirrored from `rpc.opencode.goal.changed` into the main task: `complete` → `completed`, `active` → `in_progress` (reopening a completed task), `paused` leaves status and lease unchanged, an objective edit updates subject and description, and clearing the goal leaves the main task in place. Only live events are observed, so a goal set before the plugin loaded is not read.

**Desktop Team panel.** The read-only **Team tasks** panel (Russian UI: «Задачи команды») shows the current session's root board, fed by the `getTeam` RPC and refreshed live after mutating Team tool calls, member activity changes and mode switches:

- Usage-style summary and cards: a completion percentage (`completed / total`) with a segmented progress bar and legend, two rows of pastel stat cards (`Tasks`, `In progress`, `Pending`, `Completed`, `Members`, `Working`), and a `Coordination` 2×2 grid of telemetry tiles for `Collisions`, `Reclaims`, `Wakes` (with duplicate rate) and `Duplicates` — calm `surface-2` with a green dot at zero, pastel danger/warning/info fills when non-zero.
- Tasks card: `Tasks: N`, an `In progress N` accent pill, rows with status dots and pills sorted by status (non-deleted tasks only: `getTeam` returns non-deleted `tasks`/`total`; deleted tombstones appear only in counts, the progress-bar segment and the legend); loads up to the first 100 non-deleted tasks plus the total (RPC limit 100) and previews the first 10 rows with a `Show N more` / `Collapse` button (expanded in memory, no extra RPC). Clicking a row opens the task card with a status pill, the full subject and description (selectable, in bounded vertical scroll), meta cards for owner, revision, updated time and flags, chip sections for `blockedBy`, `writeScopes` and `evidence`, plus **Back to tasks**.
- Members card: `Members: N`, a `Working agents: K` accent pill, round status badges, session title (or member name when unavailable), a muted `role · agent` caption, last activity (`DD.MM.YYYY HH:mm`) and `working` pill / `queued` chip, sorted by recent activity; clicking a member opens that session.
- The Refresh button sits in the summary card. An empty board shows a centered `No tasks yet` plate; when Team is off the panel explains how to enable it, and in `light` it says Team is not active. The panel never mutates the ledger.
- After updating the plugin, restart OpenCode Desktop so the refreshed GUI part is loaded.

## Security and limitations

- **Protocol, not a sandbox.** The write guard exists only in `full` and only guards `edit`/path-bearing tools. Shell writes (redirection, `sed -i`, `tee`) bypass it; there is no OS, container, process or network isolation. Some host-error paths fail open, and TOCTOU between path check and write is an accepted risk.
- **Read-only is a role rule.** Auditors have `edit`/`write`/`patch` denied and a prompt that forbids writes, but `shell` is allowed for verification. `meta` and `redteam` are still LLM agents, not a formal verifier. `not_verified` means explicitly unconfirmed — never “passed”.
- **“Ready” is a process verdict, not a product guarantee.** It means every finding was processed (closed or knowingly accepted) with evidence and a state revision; it does not mean the software has no defects (see [process-ready-loop](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/process-ready-loop.md)).
- **Maturity.** Pre-1.0 experimental, single maintainer, no support SLA and no security certification. Breaking changes bump the minor version. Published versions and release notes live on [npm][npm-url] and [GitHub Releases][releases-url]. CI runs Ubuntu, Windows and macOS, but no platform is a support guarantee.
- **When not to use it.** You need a security boundary or sandbox for untrusted code; you need strict reproducibility or audit compliance; the task is routine, cost-sensitive or a tiny one-shot edit; or CI expects a live smoke to pass without an authenticated OpenCode CLI.
- **Cost and benchmark honesty.** W9b (16 authored tasks, one model) measured Δ recall **+10.3 pp** (95% CI 2.1–20.5), clean-case false positives 0 and H1/H2/H3 pass at **6.40×** baseline cost (6.11× earlier; cost did not improve). It is an internal single-model A/B, not an independent or third-party benchmark, and **no general cost reduction is claimed**. The internal pr-world real-world benchmark did not show a fix-task advantage (baseline 13/15 vs kit 12/15 adjudicated). Real-audit cost and duration are not measured; the plugin does not enforce a hard USD cap — `costGuard` is telemetry. Details: [W9b benchmark](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md), [pr-world report](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md).

## Configuration

All options are optional on the plugin entry. Invalid values warn with `[orchestrator.uni] …` and fall back to the default.

- `mode` — `"light"` (default), `"team"` or `"full"`.
- `locale` — `"en"` or `"ru"` (full tags such as `"ru-RU"` accepted); otherwise auto-detected from the environment/OS, falling back to `"en"`.
- `model` / `agents` — default model and per-agent overrides, as `"provider/model[#variant]"` or `{ providerID, model, variant }`. Without options, kit agents keep no model and subagents inherit the session model. The primary `orchestrator` runs on the session model. Your own `agents` config or Markdown agent files win over kit definitions — remove old copied agent files if you migrated to the plugin.
- `sessionGuard` — prompt-budget reminders, the 200k hard-stop note and compaction policy. Defaults: `compactionTransfer: "handoff"`, `hardStopMode: "note"`, `autoCompact: false`, `scope: "slice"`.
- `costPolicy` — warning-only model-variant policy. Default: `{ enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] }`.
- `toolOutputGuard` — caps large tool output, counts completed outputs against a session char budget (`maxCharsPerSession`, default `2000000`: one advisory note when the session total crosses it; `0` = off; `sessionMode: "note"`) and queues one advisory above 50000 chars.
- `auditBudget` — one soft reminder to `empiric`/`invariant` at 150 tool calls; it never blocks a tool. Default: `{ enabled: true, softToolCalls: 150, agents: ["empiric", "invariant"], includeHostAgents: false }`.
- `costGuard` — cost and cache telemetry from assistant step events, plus one cold-cache note; reports cost, does not enforce a USD cap.
- `sessionJournal` — persists protocol events (reminders, compactions, commands, validations, snapshots, cold-cache notes) in plugin storage; enabled by default, newest 200 events per session.
- `protocolGuard` — full-mode source-write loop metric and root artifact gate: warns when source edits ran outside an `empiric`+`invariant` → `fix-runner` cycle, or when a slice ended without a handoff/state artifact or report.
- `team` — `defaultEnabled: true`, `maxTasks: 256`, `leaseMs: 120000`, `requireEvidence` (`true` in `full`, `false` in `team`), `maxMessageBytes: 65536`, `maxPendingMessagesPerMember: 64`, `maxMessagesKept: 500`, `writerTtlMs: 30000`, `maxLogEvents: 2000`.

Full reference for schemas, precedence, guard details and limits: [`docs/en/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md) — sections [Mode](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#mode), [Write Guard](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#write-guard), [Tools](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#tools), [Session Hygiene](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#session-hygiene), [Team Core](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#team-core), [Models](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#models), [Locale](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#locale). Process documents: [docs/en/](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/en).

## Verification and contributing

From a git checkout with Bun installed:

```sh
npm test
npm run verify:kit
npm run check:locales
```

`npm test` runs **1350 tests in 40 files**. `npm run verify:kit` runs locale parity, release truth, tests, the test-count guard, Biome and TypeScript (6/6). `npm run check:locales` checks that RU/EN agents and docs mirror each other. Optional live smokes (`npm run smoke:live`, `smoke:team`, `smoke:team:peer`, `smoke:team:full`, `smoke:team:natural`, `smoke:mode`, and other scripts in `package.json`) need an authenticated OpenCode CLI; exit code 2 means skipped, not passed. `smoke:team:natural` uses a natural prompt (no tool names or protocol steps) to verify that the protocol note makes a live lead delegate, complete a Team task and get a peer message back.

Contributions are welcome: read [CONTRIBUTING.md](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md), fork, branch, use [Conventional Commits](https://www.conventionalcommits.org/) and open a PR. `ru` is the reference locale and `en` must mirror it: run `npm run check:locales` after agent/docs edits and `npm test` after README edits (heading and fence parity are checked). The project has one maintainer; review time is not guaranteed.

Questions, bugs and feature requests: [GitHub Issues][issues-url]. Changelog: [`CHANGELOG.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CHANGELOG.md). Project: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]. License: [MIT](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).

[npm-shield]: https://img.shields.io/npm/v/opencode-orchestrator-uni?style=for-the-badge
[npm-url]: https://www.npmjs.com/package/opencode-orchestrator-uni
[ci-shield]: https://img.shields.io/github/actions/workflow/status/OniVe/opencode-orchestrator-uni/ci.yml?branch=main&style=for-the-badge
[ci-url]: https://github.com/OniVe/opencode-orchestrator-uni/actions/workflows/ci.yml
[license-shield]: https://img.shields.io/github/license/OniVe/opencode-orchestrator-uni?style=for-the-badge
[license-url]: https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE
[opencode-shield]: https://img.shields.io/badge/OpenCode-V2-000000?style=for-the-badge
[opencode-url]: https://opencode.ai/v2/docs/build/plugins
[repo-url]: https://github.com/OniVe/opencode-orchestrator-uni
[issues-url]: https://github.com/OniVe/opencode-orchestrator-uni/issues
[releases-url]: https://github.com/OniVe/opencode-orchestrator-uni/releases
