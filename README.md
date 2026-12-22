<a id="readme-top"></a>

[![npm version][npm-shield]][npm-url]
[![CI][ci-shield]][ci-url]
[![License][license-shield]][license-url]
[![OpenCode V2][opencode-shield]][opencode-url]

<br />

<div align="center">
  <h3 align="center">opencode-orchestrator-uni</h3>

  <p align="center">
    An OpenCode V2 plugin that runs coding work as an evidence-driven audit loop.
    <br />
    <a href="https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/en"><strong>Explore the docs »</strong></a>
    <br />
    <br />
    <a href="https://github.com/OniVe/opencode-orchestrator-uni/issues/new">Report Bug</a>
    &middot;
    <a href="https://github.com/OniVe/opencode-orchestrator-uni/issues/new">Request Feature</a>
  </p>

  <p align="center">
    <strong>English</strong> &middot; <a href="https://github.com/OniVe/opencode-orchestrator-uni/blob/main/README.ru.md">Русский</a>
  </p>
</div>

<details>
  <summary>Table of Contents</summary>
  <ol>
    <li><a href="#about">About</a></li>
    <li><a href="#status-and-maturity">Status And Maturity</a></li>
    <li><a href="#what-you-get">What You Get</a>
      <ul>
        <li><a href="#agents">Agents</a></li>
        <li><a href="#tools">Tools</a></li>
        <li><a href="#commands">Commands</a></li>
        <li><a href="#reference">Reference</a></li>
      </ul>
    </li>
    <li><a href="#requirements">Requirements</a></li>
    <li><a href="#install-and-configure">Install And Configure</a>
      <ul>
        <li><a href="#installation">Installation</a></li>
        <li><a href="#configuration">Configuration</a></li>
      </ul>
    </li>
    <li><a href="#quick-start">Quick Start</a></li>
    <li><a href="#verification">Verification</a></li>
    <li><a href="#security-model">Security Model</a>
      <ul>
        <li><a href="#write-guard">Write Guard</a></li>
        <li><a href="#auditors-and-read-only">Auditors And Read-Only</a></li>
        <li><a href="#what-the-guard-does-not-do">What The Guard Does Not Do</a></li>
      </ul>
    </li>
    <li><a href="#limitations-and-accepted-risks">Limitations And Accepted Risks</a></li>
    <li><a href="#when-not-to-use">When Not To Use</a></li>
    <li><a href="#cost">Cost</a></li>
    <li><a href="#comparison">Comparison</a></li>
    <li><a href="#roadmap">Roadmap</a></li>
    <li><a href="#contributing-contact-license">Contributing, Contact, License</a></li>
  </ol>
</details>

## About

Agent sessions drift: the same agent writes the code, judges the result, and
summarizes its own success. This plugin makes the separation explicit for
[OpenCode V2](https://opencode.ai/v2/docs/build/plugins). It ships the
**orchestrator agent kit** (plugin id `orchestrator.uni`): a root orchestrator
with an audit loop, read-only audit subagents, one writer, deterministic
verification tools, and the process documents that keep the loop honest.

The kit is **a protocol, not a sandbox**. It governs who may write where and
what evidence closes a finding; it does not isolate the process, the network, or
the shell. The orchestrator delegates every code/doc/test edit; audit artifacts
stay in writable paths; auditors are read-only by tool permission and prompt.
The write guard keeps `edit` writes inside artifact paths, and a shell write is
a documented bypass — see [Security Model](#security-model).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Status And Maturity

- **Pre-1.0, experimental.** While the version is below 1.0, a breaking change
  bumps the minor version. Pin the exact version you tested; published versions
  and release notes live on [npm][npm-url] and [GitHub Releases][releases-url].
  CI covers Ubuntu, Windows and macOS; live smoke stays manual-first.
- **Single maintainer.** The bus factor is 1; there is no support SLA and no
  guaranteed response time.
- **"Ready" is a process verdict, not a product guarantee.** In this kit,
  ready means every finding was processed — closed or knowingly accepted — with
  evidence and a state revision; it does not mean the shipped software has no
  defects. The full criterion is in
  [`docs/en/process-ready-loop.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/process-ready-loop.md).
- **No security certification is claimed.** The kit has not been presented as a
  hardened or certified security product.
- **Personal/niche audit kit, not a general product (D1).** Aimed at
  high-stakes audits where a missed defect costs far more than the tokens, and
  at PR/range audits with diff-scope. W9b measured Δ recall +10.3 pp (95% CI
  2.1–20.5), FP clean 0 and H1/H2/H3 pass at **6.40×** cost on 16 authored
  tasks; 0.13.0 was 6.11×, so cost did not improve. No general cost reduction
  is claimed. See the
  [W9b benchmark](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md)
  and [handoff](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/handoff-2026-12-14.md).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## What You Get

The kit installs as an OpenCode plugin. There is no build step: `index.ts` is
the shipped entry point.

### Agents

| Agent          | Mode       | Role                                                              |
| -------------- | ---------- | ----------------------------------------------------------------- |
| `orchestrator` | `primary`  | Root orchestrator; delegates edits; writes audit/state artifacts  |
| `factcheck`    | `subagent` | Read-only: staleness pre-pass (already done / outdated)           |
| `empiric`      | `subagent` | Read-only: reproductions, measurements, first sources             |
| `invariant`    | `subagent` | Read-only: states, cancels, races, hostile input                  |
| `arbiter`      | `subagent` | Read-only: resolves disputed findings only                        |
| `meta`         | `subagent` | Read-only: meta-audit of reports (pass/fail gate)                 |
| `redteam`      | `subagent` | Read-only: acceptance red team (release gates)                    |
| `context-lint` | `subagent` | Read-only: audits AGENTS.md/SPEC.md for token efficiency          |
| `fix-runner`   | `subagent` | Writer: applies the fix list and proves closure                   |

All agents ship without a model; definitions live in
[`agents/`](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/agents)
and are parsed at setup in every mode (`"light"` already registers the
orchestrator and its audit subagents; `"team"` and `"full"` add the Team core
and guards). "Read-only" means `edit` is denied and the prompt forbids writes;
`shell` stays allowed for verification (accepted risk I-M15).

### Tools

Five core read-only tools in the `orch_uni` namespace
(`tools.orch_uni.validate_report`, `context_lint`, `snapshot`, `sessions`,
`session_stats`), the `tools.orch_uni.list_tools` discovery tool, and one flat
compatibility alias `orch_uni_validate_report` for older prompts. Schemas and
limits are in the [Reference](#reference).

In `team` and `full` modes the same namespace carries ten Team tools:
`tools.orch_uni.team_mode`, `team_task_create`, `team_task_list`,
`team_task_get`, `team_task_update`, `send_message`, `list_agents`,
`wait_agent`, `interrupt_agent`, `team_stats`. Team mode is enabled by default
for new roots in `team`/`full` modes; the lead can disable or re-enable it per
root with `team_mode` (set `options.team.defaultEnabled: false` to restore
opt-in). The state is an append-only ledger per root
in plugin storage, tasks are whole compare-and-set revisions with a
dependency DAG, leases and an evidence gate (`snapshot:<sha256>`,
`report:<schema>/v1`, `test:<name>`, `diff:<ref>`, enabled by default in
`full`), and peer messages are idempotent by `request_id`. The core keeps
durable coordination counters in the ledger (claim collisions, stale-lease
reclaims, wakes, duplicate wakes), mirrors them into root session metadata
(`orchestrator.uni.team`) and exposes them through `tools.orch_uni.team_stats`.
Team tools add no system-prompt text. Orchestration protocol: in `team`/`full`
modes the root orchestrator tracks every delegated workstream as a Team task
via `team_task_create`, `team_task_update` (claim/complete; evidence required
in `full`) and `team_task_list`; `light` skips Team tasks. Tasks are created
both explicitly by these tools and automatically by the Team service event
loop: a main task for the root session when it starts in team/full mode with
Team enabled (subject from the session title), and one task per delegated child
session (created `in_progress` on `session.execution.started`, subject from the
session title or agent, completed on `session.idle`/`session.execution.succeeded`,
renamed on `session.renamed`, tombstoned on `session.deleted`). The built-in
`/goal` plugin is mirrored from `rpc.opencode.goal.changed` into the main task
(objective and status; `complete` → `completed`; clearing the goal leaves the
task in place; a goal set before the plugin loaded is not read). Auto tasks are
bookkeeping mirrors without the evidence gate (`evidenceRequired: false`);
explicit tasks remain the audited work items.

### Commands

| Command      | What it does                                                                                                                                                     |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/agents-md` | Injects the AGENTS.md audit/draft workflow: `context-efficiency.md` template, `tools.orch_uni.context_lint`, `context-lint`, approval before writing.                  |
| `/spec`      | Injects the SPEC.md workflow: brief, clarifying questions, EARS/AC/traceability, `tools.orch_uni.context_lint`, `context-lint`, approval before writing.               |
| `/handoff`   | Injects the slice-closing workflow: session and working-tree facts, the `session-discipline.md` handoff template, writes `docs/planning/handoff-<YYYY-MM-DD>.md`. |
| `/uni`       | Shows or switches the plugin mode at runtime: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset`. Persists the choice per workspace directory and applies the new tool/agent layer from the next request; the notice is synthetic and does not wake the model. |

A command is a prompt, not a writer: it injects a workflow into the current
session, and the orchestrator follows the usual evidence and approval rules.
`/uni` is the exception: it switches the server plugin's mode and is shared
with the Desktop UI and the `orchestrator.uni` RPC (`getMode`, `setMode`,
`resetMode`, `getTeam`, events `rpc.orchestrator.uni.changed` and
`rpc.orchestrator.uni.teamChanged`).

### Desktop UI

The same npm package ships a Desktop GUI part (`./gui-experimental` →
`gui/plugin.toml`), so one `opencode.json` entry installs both parts. Once the
plugin is enabled, Desktop shows:

- a `Uni · <mode>` composer pill above the input; its popover switches
  `light` / `team` / `full`, marks the current mode and offers
  `Reset to options.mode` after an explicit choice;
- a **Plugin mode** row in Settings › Plugins with a segmented
  `light | team | full` control, the reset button and the mode source
  (`options.mode` or explicit `/uni` choice).
- a **Team tasks** panel for the current session: a read-only view of the root
  Team board. A single top row holds four coordination telemetry pills
  (collisions, reclaims, wakes, duplicates; non-zero values are highlighted and
  zero is green) and the Refresh button on the right. Below it, a tasks table
  card shows `Tasks: N`, columns
  `ID`/`Task`/`Owner`/`Status`, rows sorted by status (`in_progress`, `pending`,
  `completed`, `deleted`; the first 100 tasks plus the total) and a row tooltip
  with description, owner, revision, write scopes, flags, blockers and
  evidence; clicking a task row opens the task card with the full subject and
  description (selectable, in a bounded vertical scroll), owner, revision,
  update time, status, flags, `blockedBy`, `writeScopes` and `evidence`, and
  `Back to tasks` returns to the list. The open task selection lives in memory,
  survives live refreshes and resets to the list when the task disappears from
  the board; the list hover tooltip stays. An empty board shows `No tasks yet`. A members table shows
  `Members: N`, active marker, the session title (or the member name when the
  title is unavailable), last activity
  `DD.MM.YYYY HH:mm`, and `working`/`queued` status, sorted by recent activity;
  clicking a member opens its session; working-agents count in the header. Both
  lists preview the first 10 rows with a `Show N more` / `Collapse` button for
  the rest. It refreshes live
  through the `getTeam` RPC after successful
  mutating Team tool calls, member activity changes (subagent start/stop) and
  mode switches; in `light` (`available: false`) it
  shows a hint that Team is not active, while Team mode is off for the root
  (explicitly disabled or `options.team.defaultEnabled: false`) it explains how
  to enable it (`team_mode({ enabled: true })`); an active Team layer without
  plugin storage answers `team_error` and the panel shows that error.

The GUI part requests only the `server-rpc` capability and calls the server
plugin's RPC for the session's workspace directory; the mode itself lives in
the server plugin's storage per location, so the Desktop pill, Settings, `/uni`
in the CLI and multiple windows stay in sync. Switching modes never restarts
the server or reinstalls the plugin (a hung mode/Team RPC times out after 10 s
and shows an error instead of leaving the controls loading) — the next request picks up the new mode
layer, while an in-flight turn finishes with the previous one. Desktop
GUI plugins are experimental (contract `1.22` in OpenCode Desktop 2.6.6), and
Desktop asks once to enable the plugin and confirm its capability.

### Reference

The process documents ship as the `audit-kit` reference. The deep reference is
[`docs/en/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md):
write guard, tools and schemas, session hygiene, models, locale, precedence,
and notes. It is loaded on demand, not on every request.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Requirements

- **OpenCode 2.x** with the V2 plugin API (`plugins` field). V1's loader expects
  the legacy `server()` export and will not load this plugin.
- **Bun** for tests and check scripts.
- **Node.js 22.14+ and npm 11.5.1+** only for the release tooling (CI uses
  Node 24). The plugin has no build step or `dist/`, and consumers do not need
  Node.
- A **git checkout** for `npm run check:locales` and `npm run verify:kit`; the
  npm package ships no `tools/` directory.
- An **authenticated OpenCode CLI** for the live smoke; without it the smoke
  exits with rc=2 (skip), not pass. The live-smoke workflow authenticates through
  the `DEEPSEEK_API_KEY` secret (see [Verification](#verification)).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Install And Configure

### Installation

```sh
opencode plugin add opencode-orchestrator-uni
opencode service restart
```

Or add it to the `plugins` array in `~/.config/opencode/opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-orchestrator-uni"]
}
```

A plain install runs in the default `"light"` mode with the `orchestrator` and
the audit subagents; set `"mode": "team"` to add the Team core or
`"mode": "full"` to add the write/protocol guards and the evidence gate (see
[Configuration](#configuration)).
Pin the exact version you tested (`opencode-orchestrator-uni@<version>`);
published versions are on [npm][npm-url] and
[GitHub Releases][releases-url]. For model options, use the object form — see
[Configuration](#configuration) and
[Models](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#models).
The package exposes both `.` and `./server` from `index.ts`; setup is a
singleton per location directory, so a host that resolves both entrypoints
registers the hooks, tools and subscriptions once.

### Configuration

All options are optional and live on the plugin entry. The default `"light"`
mode registers the `orchestrator` kit and the hygiene layer; `"team"` adds the
Team core, and `"full"` adds the write/protocol guards and the evidence gate:

```jsonc
{
  "plugins": [
    { "package": "opencode-orchestrator-uni", "options": { "mode": "full" } }
  ]
}
```

The default (`"light"`) entry looks like this:

```jsonc
{
  "plugins": [
    { "package": "opencode-orchestrator-uni", "options": { "mode": "light" } }
  ]
}
```

- `mode` — `"light"` (default), `"team"` or `"full"`. Every mode registers the
  orchestrator kit (`orchestrator`, the audit subagents and `fix-runner`), the
  `audit-kit` reference, the read-only `orch_uni` tools, `/agents-md` `/spec`
  `/handoff` `/uni`, session hygiene
  (`sessionGuard`/compaction handoff/`toolOutputGuard`/`costGuard`/
  `sessionJournal`) and the `model`/`agents`/`costPolicy` options. `"light"`
  skips the Team core, the write guard and the protocol guard. `"team"` adds
  the Team core (the ten Team tools, the per-root ledger, lease and inbox
  subscriptions); Team mode is enabled by default for new roots and can be
  toggled per root via `team_mode`. `"full"` adds the write guard, the protocol
  guard and the evidence gate on task
  completion (default `true`).
  All three modes can be switched at runtime with `/uni` or the Desktop UI
  without reinstalling the plugin: the explicit choice is stored per workspace
  directory and overrides `options.mode` until `/uni reset`.
- `locale` — `"en"` or `"ru"`; full tags such as `"ru-RU"` are accepted.
- `model` / `agents` — default and per-agent models in
  `"provider/model[#variant]"` or `{ providerID, model, variant }` form.
- `sessionGuard` — prompt-budget reminders, the 200k hard-stop note, and the
  compaction policy. `compactionTransfer: "handoff" | "native"` (default
  `"handoff"`) writes a fresh handoff/state checkpoint into the compaction
  summary and continues the same session; without a fresh checkpoint the host
  compaction stays lossy and `maxCompactions` applies. `hardStopMode: "note" |
  "block" | "handoff"` (default
  `"note"`) opts into refusing expensive tools after the stop; `autoCompact`
  (default `false`) requests one host compaction at the soft threshold when the
  host exposes `ctx.session.compact`. `scope: "slice" | "session"` (default
  `"slice"`) sums the hard prompt budget over the root session and its indexed
  descendants (`"session"` restores per-session accounting); sessions created
  before the plugin loaded are not in that index (`not_verified` on a live
  host). Counters are persisted per session and merged on reload.
- `costPolicy` — warning-only model-variant policy: `max` is expected for
  `orchestrator`/`arbiter`/`redteam`; mechanical agents should use `default`.
  Warnings cover kit and host agents (`general`, `explore`) at request time; the
  model is never changed. Default:
  `{ enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] }`.
- `toolOutputGuard` — caps large `shell`/`bash`/`webfetch`/`grep`/`websearch`
  output (exact names and `browse_*`/`mcp.*` prefixes are configurable), counts
  every completed output against an opt-in session budget
  (`maxCharsPerSession`, default `0` = off; `sessionMode: "note" | "stop"`,
  default `"note"`) and queues one advisory per protected `read`/`execute`/
  `subagent` output over `advisoryChars` (default 50000).
- `auditBudget` — one soft reminder to `empiric`/`invariant` at 150 tool calls;
  it never blocks a tool. `includeHostAgents: true` (default `false`) adds
  `general`/`explore`/`fix-runner`. Default:
  `{ enabled: true, softToolCalls: 150, agents: ["empiric", "invariant"], includeHostAgents: false }`.
- `costGuard` — cost/cache telemetry from assistant step events (V1
  `message.updated`, V2 `session.step.*`), a cumulative `session.usage.updated` /
  `session.get` fallback at terminal events, and one cold-miss note for the next
  context. It reports cost; it does not enforce a USD cap.
- `sessionJournal` — persists protocol events (reminders, compactions, commands,
  validations, loop/artifact snapshots, cold-cache `cost-note` facts) in plugin
  storage; enabled by default, newest 200 events per session.
- `protocolGuard` — the source-write loop metric and the root artifact gate:
  warns on the next context when edits ran outside a full
  `empiric`+`invariant` → `fix-runner` cycle, or when a slice ended with no
  handoff/state artifact and no report. After a reload the loop metric is read
  back from the protocol journal log.
- `team` — Team core tuning (team/full modes): `defaultEnabled` (default
  `true`; Team mode is on for new roots, set `false` to restore per-root opt-in
  via `team_mode`), `maxTasks` (default 256 non-deleted tasks), `leaseMs`
  (default 120000; a step event renews an
  expiring lease, an expired lease can be reclaimed on CAS), `maxMessageBytes`
  (65536), `maxPendingMessagesPerMember` (64), `maxMessagesKept` (500),
  `waitDefaultMs` (10000), `waitMaxMs` (60000), `requireEvidence` (default
  `true` in `full`, `false` in `team`), `writerTtlMs` (30000; one live writer
  per root, a second instance answers `TEAM_FENCED` until the claim is stale)
  and `maxLogEvents` (2000; above it the ledger folds into a checkpoint).

Invalid values are ignored with an `[orchestrator.uni] …` warning. Full option
reference:
[Models](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#models),
[Locale](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#locale),
[Session Hygiene](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#session-hygiene),
and
[Loop and Artifacts](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/en/reference.md#loop-and-artifacts).

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Quick Start

**Quick Start uses the audit loop.** The default `"light"` mode already
registers `orchestrator` and the audit subagents (`fix-runner` included); set
`"mode": "full"` in the plugin options (see [Configuration](#configuration))
to add the Team core, the write/protocol guards and the evidence gate.

1. Install the plugin, restart OpenCode, and open a session in the project
   directory.
2. Set `model` — or leave it unset so subagents inherit the session model.
3. Give the orchestrator a slice. Example: `Audit src/duration.ts: reproduce
   the parseDuration("1h30m") bug, fix it, and prove closure.`
4. What happens: `factcheck` checks freshness; `empiric` and `invariant` audit
   the state and return SGR reports; `arbiter` resolves disputes; `fix-runner`
   applies the listed fixes; `meta` and `redteam` gate acceptance when the slice
   is a release candidate. Reports and state artifacts stay in `reports/`,
   `docs/planning/`, and `audit-*` paths.
5. Use `/spec` before implementation, `/agents-md` to draft an `AGENTS.md`, and
   `/handoff` to close the slice at `docs/planning/handoff-<YYYY-MM-DD>.md`.

Expect minutes to tens of minutes per slice, depending on scope and model. The
measured baseline (6 short eval cells) took about 21 minutes in total and cost
$0.126; a real audit on a real codebase has not been measured. Budgets are
opt-in: see [Cost](#cost) before pointing the kit at a large task.

### Terms

- **Slice** — a bounded unit of work: a root session plus its indexed
  descendants, with acceptance criteria. A slice ends with a handoff.
- **SGR** — the structured report JSON with a `schema` field that auditors
  return; `tools.orch_uni.validate_report` validates it against the shipped
  schema.
- **Ready** — all findings are processed: closed or knowingly accepted with
  evidence. Ready is not "zero findings".
- **Owner** — the person who sets scope and priority and accepts risk when a
  question cannot be proven.
- **`not_verified`** — explicitly unconfirmed, for example on a live host or by
  a check; it is not a synonym for "passed".

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Verification

```sh
npm test
npm run verify:kit
npm run smoke:live
# historical baseline: the 3 cells it was measured on; its promptHashes predate
# the B5/B11 prompt edits, hence the explicit --allow-stale-provenance opt-in
npm run eval -- --cases csv-split-line,parse-duration,normalize-tags --gate --allow-stale-provenance --baseline eval/baselines/head-2026-12-09.json
# authored 4th case: its own baselines (the model must match the baseline;
# these files are historical too, so they carry the same opt-in)
npm run eval -- --cases merge-intervals --gate --allow-stale-provenance --baseline eval/baselines/merge-flash-2026-12-10.json
npm run eval -- --cases merge-intervals --model empiric=deepseek/deepseek-v4-pro --model invariant=deepseek/deepseek-v4-pro --gate --allow-stale-provenance --baseline eval/baselines/merge-v4pro-2026-12-10.json
```

- `npm test` scans only `./test/` and runs **1212 tests in 40 files** — 1210 pass
  and 2 skip. A bare `bun test` from the root is red by design: it also picks up
  intentionally failing fixtures under `eval/cases/` and drafts under `lab/`;
  use `npm test`.
- `npm run verify:kit` runs locale parity, release truth, the test suite plus
  its shipped-count guard, Biome, and `tsc --noEmit` (6/6 on this checkout). It
  needs a git checkout with fetched tags; the npm package ships no `tools/`
  except `tools/diff-context.ts` (`stand: unavailable`).
- `bun tools/diff-context.ts --base <sha> [--head <sha>]` builds the diff-scoped
  context for a PR/range audit: `reports/context-<base>-<head>.md` with changed
  files, `unified=3` hunks, callers, related tests and a repo map.
  `--max-files`/`--max-bytes` bound it; the output is deterministic (no
  timestamp/random prefix, no model or network). The tool ships in the npm
  tarball as of 0.14.1. The audit mode puts the file
  in the brief, and auditors fetch files only for `not_verified`/`truncated`
  gaps.
- `npm run smoke:live` boots the real OpenCode CLI against this checkout as a
  `file://` plugin. It needs an authenticated CLI (the workflow supplies the
  `DEEPSEEK_API_KEY` secret); rc=2 means the binary was not found and the smoke
  was skipped, not passed. `--keep` keeps the temp project.
- `npm run smoke:team`, `smoke:team:peer`, `smoke:team:full`,
  `smoke:team:lease` and `smoke:team:interrupt` exercise the Team core live:
  the first drives the shared
  task board on a small file task and checks the durable ledger in the OpenCode
  database; the second runs a real subagent teammate that claims the task,
  writes the file and messages the lead (`send_message` + `wait_agent`); the
  third checks the `"full"` profile (evidence gate refusal then completion with
  `report:empiric/v1`, path-root write guard refusal on a link out of the
  artifact root); the fourth runs two real CLI processes on one session and
  checks writer takeover (epoch 2) and the stale-lease reclaim
  (`staleLeaseReclaims = 1`); the fifth boots `opencode serve`, creates a busy
  child session through the HTTP API and checks that the lead's
  `interrupt_agent` stops it (`outcome=interrupted` before its long command
  ends). Same binary, auth and rc=2-skip rules as
  `smoke:live`. `npm run eval:team` is the live two-person team eval cell with
  all five team metrics and its baseline
  (`eval/baselines/team-csv-split-line-2026-12-21.json`).
- `npm run smoke:mode` boots `opencode serve` with the plugin in `"light"` and
  verifies runtime mode switching without restart: `/uni` is listed, `light`
  already exposes the nine kit agents (orchestrator included), `/uni team` and
  RPC `setMode full` switch the live mode while keeping them, and `resetMode`
  returns to `light` with the orchestrator still registered.
- `npm run eval -- --gate --baseline <path>` fails with rc=1 on a regression
  against the baseline (thresholds in
  [`eval/README.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/eval/README.md)).
  A gate run must cover exactly the baseline's cells: `head-2026-12-09.json`
  holds the 3 historical cases (`--cases csv-split-line,parse-duration,normalize-tags`);
  the authored 4th case `merge-intervals` has its own baselines
  (`merge-flash-2026-12-10.json`, `merge-v4pro-2026-12-10.json`), so gate it
  separately with `--cases merge-intervals` and the matching `--model`.
  A prompt edit invalidates an old baseline by `promptHashes` (fail-closed by
  default): recapture the baseline before using it as a regression gate, or
  pass `--allow-stale-provenance` deliberately. The three historical gate
  baselines (`head-2026-12-09.json`, `merge-flash-2026-12-10.json`,
  `merge-v4pro-2026-12-10.json`) were captured before the B5/B11 prompt edits,
  so their `promptHashes` are stale against the current `agents/*`. With the
  flag a stale `locale`/`promptHashes` is printed as `provenance warning: ...`
  and the gate still checks every metric and completeness rule
  (`gate: PASS (provenance warning: ...)`); without the flag the same mismatch
  fails with rc=1. A baseline captured from the current prompts needs no flag;
  a baseline with no `provenance` block fails even with the flag.
  Each eval sandbox gets an `opencode.json` pointing at this checkout
  (`--plugin` / `EVAL_PLUGIN_PATH` override the source), so the global config
  cannot substitute the published package.

CI runs on Ubuntu, Windows and macOS; the macOS job (`macos-latest`) runs
typecheck, tests and lint plus `bun tools/kit-verify.ts` on a full-history
checkout (tags are needed for `git describe`) and `bun tools/pack-smoke.ts`;
release and commitlint stay in their own workflows.

The live-smoke workflow is manual-first. A `workflow_dispatch` run needs no
variable and never starts on its own; only the nightly schedule is gated, by the
repository variable `OPENCODE_LIVE_SMOKE=true`. The default is therefore no
scheduled spend. Set the repository secret `DEEPSEEK_API_KEY`; any run with an
empty key fails at the preflight step instead of skipping. Optional repository
variables:

- `OPENCODE_SMOKE_MODEL` — model for both smoke scripts (default
  `deepseek/deepseek-flash`);
- `LIVE_SMOKE_RUNNER` — runner label, for a self-hosted runner with a prepared
  and authenticated CLI (default `ubuntu-latest`);
- `LIVE_SMOKE_SKIP_INSTALL=true` — keep that CLI instead of installing
  `@opencode/cli@2.5.1`.

**Hard spend cap.** DeepSeek does not provide a per-key spend limit; every key
draws on the account balance. For a hard cap, use a dedicated DeepSeek account
with a small prepaid balance, or a gateway that enforces a per-key budget, and
put that key in `DEEPSEEK_API_KEY`.

The smoke prompts are minimal: a run costs well under $0.01–0.02. A daily
nightly run is roughly $0.1–0.6/month if enabled. Either script's rc=2 means the
CLI was not found and the smoke was skipped, not passed. macOS gets the CI
checks, not a support guarantee.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Security Model

The kit is a protocol for agent work, not a security boundary. It reduces
accidental writes and self-grading; it does not contain hostile code.

### Write Guard

- The orchestrator has `edit` denied on `*`; a permission hook decides by
  artifact root. Writable audit paths are `reports/`, `docs/planning/**/*.md`,
  `audit-*` locations, and the root artifact files (`case-*`, `risks-*`,
  `handoff-*`, `decisions-*`, `state.md`).
- Source roots (`src`, `lib`, `test`, `tests`, `agents`, `tools`, `schemas`,
  `eval`, `.github`) are denied even under an artifact-looking prefix. A path
  outside the session directory is denied.
- For an allow, realpath containment resolves the location root, the artifact
  root, and the target. A junction or symlink that really leaves the artifact
  root (including a `reports → src` root) is denied. An existing artifact
  target that is a hardlink (`nlink > 1`, e.g. to a source file) is denied too;
  regular files, directories and new files are unaffected. A realpath failure
  denies with a one-time warning; a missing session location keeps the lexical
  answer.
- On Windows, trailing dots and spaces are folded before comparison; `.. `-like
  segments that Windows may resolve as a parent are denied. TOCTOU between
  realpath and the actual write remains an accepted risk. The 250 ms realpath
  timeout denies the write but does not cancel an already-pending filesystem
  request on a dead filesystem (`needs_decision`; fail-closed stays).
- The guard fails open by design in some host-error paths: a broken guard does
  not break the session. Those paths are recorded as accepted risks.

### Auditors And Read-Only

Auditors are read-only at the tool level for `edit`/`write`/`patch`; the prompt
forbids all other writes. `shell` stays allowed for verification, so a shell
write (redirect, `sed -i`, `tee`) is possible — this is the documented bypass
and an accepted risk (I-M15). `meta` and `redteam` gate report quality and
acceptance; they are still LLM agents, not a formal verifier.

### What The Guard Does Not Do

- It does not provide OS, container, process, network, or filesystem isolation.
- It does not stop shell writes; it guards `edit` writes and path-bearing tools.
- It does not protect against a malicious process, a same-user attacker, or
  code that runs outside the plugin hooks.
- It does not enforce a hard USD budget; `hardStopMode: "block"` is a prompt
  budget policy, not a security control.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Limitations And Accepted Risks

- **The eval is a smoke/regression stand, not proof of quality.** It covers 4
  cases (3 historical + 1 authored external oracle) × 2 roles. The historical
  `parse-duration` S5 is still uncovered (recall 0.83); the authored
  `merge-intervals` oracle (2 roles × 2 repeats × 2 models) scored recall/MAJOR
  1.00 in all 8 runs: $0.1045 (flash) and $0.2542 (v4-pro), gate PASS at $0.1038.
  The key is maintainer-written from the spec, not an independent third party;
  one case and two repeats are not proof on real tasks.
- **Results depend on the model and host.** Prompts, model variants, host
  versions, and event shapes change behaviour; the kit records provenance for
  eval runs but cannot make an LLM deterministic.
- **No independent or third-party benchmark.** W9b is an internal baseline
  A/B on 16 authored tasks with one model (flash), not a comparison against
  `oh-my-opencode` or another tool. pr-world (2026-12-15,
  [report](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md))
  is an internal real-world benchmark on 15 valid real fix-commit tasks: a
  standalone `build` agent passed 13/15, while the kit (with the orchestrator
  audit-slice trigger fix shipped in 0.15.0) passed 12/15 after core-defect
  adjudication (11/15 strict) at about 9.7× total / 13.6× median cost and 6.1×
  median wall time. The kit's audit loop works on real code (15/15 runs wrote
  reports), but it is not shown to fix more real bugs on this set.
- **Live CI needs auth and has no per-key cap.** The live-smoke workflow is
  manual-first: `workflow_dispatch` runs without a variable, the nightly
  schedule only with `OPENCODE_LIVE_SMOKE=true` (default: no scheduled spend),
  and the preflight fails when the `DEEPSEEK_API_KEY` secret is empty. DeepSeek
  has no per-key spend limit; a hard cap needs a dedicated prepaid account or a
  budgeted gateway. Without a reachable CLI either smoke script exits rc=2
  (skip), which is not a pass.
- **The historical `v0.10.0` tag tree is stale.** The tag (and the npm tarball
  built from it) carries `package.json` 0.1.0 and a README that still names
  0.5.1; the working tree at HEAD is the corrected 0.10.0 tree. History is not
  rewritten. `bun tools/release-truth.ts --release` reads the tag tree and
  reports the mismatch; the default HEAD check verifies the working tree, and
  every later release is checked against its own tag.
- **Prompt budget is a tested contract, not a runtime cap.** The test suite
  enforces orchestrator ≤ 2350 estimated tokens, call-mechanics ≤ 3350,
  process-ready-loop ≤ 1000, root-runbook ≤ 3200, instruction-other-session
  ≤ 2250, every role prompt (factcheck, empiric, invariant, arbiter, meta,
  redteam, fix-runner, context-lint) within its own ceiling, and the mandatory
  process docs (orchestrator + call-mechanics + process-ready-loop) ≤ 6670
  combined; on-demand docs have separate ceilings.
- **Platforms:** CI runs checks on Windows, Linux and macOS. macOS is tested
  but not a support guarantee.
- **Single maintainer:** reviews and fixes may take time; there is no support
  contract.
- **Real-audit cost and duration are not measured.** Only the eval stand and the
  live smoke have recorded numbers.

### Accepted Risks

The historical registers
[`risks-p0-cost.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/risks-p0-cost.md)
and
[`risks-p1-cost.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/risks-p1-cost.md)
record accepted risks at the revisions stated in each register
(pre-0.10.0). They cover, among others, the shell-write bypass, TOCTOU,
fail-open host-error paths, event-shape assumptions, and `not_verified` live-host
items. The live-HEAD end-to-end smoke was outstanding in those registers;
`bun tools/live-smoke.ts` now exists as a runnable check, but this README does
not claim a stored pass on every host. The registers are historical and are not
rewritten.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## When Not To Use

- **When you need a security boundary.** If the task requires sandboxing
  untrusted code, process isolation, or a guarantee that an agent cannot write
  outside a directory, use a real sandbox. This kit is not one.
- **When you need strict reproducibility or audit compliance.** LLM reports vary
  with the model and host; the eval stand is small. The kit is not a certified
  or deterministic compliance tool.
- **In CI without an authenticated OpenCode CLI** if you expect live smoke to
  run: it will skip with rc=2, and a skip is not a pass.
- **For routine code or cost-sensitive work.** W9b measured about 6.4× cost
  for +10.3 pp recall; if a plain baseline already finds the defects or token
  spend is the constraint, the loop is not worth it. For PR/range audits, use
  diff-scope instead of a whole-case audit.
- **For small one-shot edits.** The loop adds agents, artifacts, and prompt
  overhead; a single edit is cheaper with a normal coding session.
- **If you need a platform support guarantee (including macOS) or an external
  benchmark result.** CI checks macOS, but no platform is a support contract,
  and no external benchmark is claimed.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Cost

The table is a regression baseline, not a price list. Its historical part comes
from `eval/baselines/head-2026-12-09.json`: 3 historical cases × 2 roles, model
`deepseek/deepseek-flash`, run on the 0.10.0 tree (commit `0eb6a59`),
2026-12-09. The stand now covers 4 cases (3 historical + 1 authored external
oracle).

| Case             | Role      | Recall | Recall MAJOR | Cost (USD) |
| ---------------- | --------- | ------ | ------------ | ---------- |
| `csv-split-line` | `empiric` | 1.00   | 1.00         | 0.0257     |
| `csv-split-line` | `invariant` | 1.00   | 1.00         | 0.0221     |
| `normalize-tags` | `empiric` | 1.00   | 1.00         | 0.0135     |
| `normalize-tags` | `invariant` | 1.00   | 1.00         | 0.0160     |
| `parse-duration` | `empiric` | 0.83   | 1.00         | 0.0279     |
| `parse-duration` | `invariant` | 0.83   | 1.00         | 0.0211     |

Totals: 6/6 valid reports, MAJOR recall 1.00, $0.1264 spent against a $0.50
stop limit. The `parse-duration` cells miss S5 in both roles; MAJOR recall is
1.00 because S5 is not MAJOR in the key. A prompt-diet rerun on the current HEAD
(`eval/results/20261209-221914`) kept 6/6 valid and cost $0.1161; the same gate
rules pass against this baseline.

The `merge-intervals` oracle matrix (2 roles × 2 repeats, 2026-12-10) scored
recall/recall MAJOR 1.00 in all 8 runs for $0.1045 on `deepseek/deepseek-flash`
(`merge-flash-2026-12-10.json`) and $0.2542 on `deepseek/deepseek-v4-pro`
(`merge-v4pro-2026-12-10.json`); a gate repeat against the flash baseline passed
at $0.1038. One authored case with a maintainer-written key — evidence for the
stand, not a quality benchmark on real tasks.

**W9b (0.14.0, 16 authored tasks, flash).** An A/B against the same baseline
agent gave Δ recall **+10.3 pp** (95% CI 2.1–20.5), recall 1.00 on every defect
case, clean-case false positives 0, and H1/H2/H3 pass. Cost was **6.40×** the
baseline, versus **6.11×** on 0.13.0 — no cost improvement. W1a prompt diet was
safe but did not reduce full-set cost (the −6.1% seen on a 4-task A/B did not
reproduce); W1b (compact output) and W3 (router) were rejected. W2a diff-scope
is a separate win for PR/range audits: −32% (defect) / −50% (clean) cost on
the diff fixture, and it does not apply to the whole-case W9b run. 0.14.1 was
packaging-only and 0.14.2 closed small residuals; prompts/agents are unchanged,
so these results carry over. Details:
[benchmark](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md),
[analysis](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-analysis.md),
[handoff](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/handoff-2026-12-14.md).

The live smoke is one short prompt (roughly $0.002 on the smoke model), not a
stored measurement. A real audit on a real project — many files, several
rounds, fixes — is **not measured**; cost grows with prompt size, model, and
round count.

The plugin does not enforce a hard USD cap: `costGuard` is telemetry,
`sessionGuard` bounds prompt tokens, and `--limit-usd` applies to `eval`. The
user sets the limits — start with a small slice, a pinned model, and explicit
`--limit-usd` / session budgets. Prices and model behaviour can change without
notice; the numbers above are not a guarantee.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Comparison

There is **no independent or third-party benchmark** yet against
`oh-my-opencode` or another tool. W9b is an internal A/B against a standalone
baseline agent on authored tasks; it supports a recall advantage there, not a
general claim of better code or lower cost. pr-world, an internal real-world
fix-task benchmark (2026-12-15,
[report](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md)),
was run and did not show a fix-task advantage (standalone baseline 13/15 vs
kit 12/15 adjudicated).

Conceptually, the kit differs in three ways:

- **Separation:** the writer does not grade its own work; read-only auditors and
  a separate writer close findings.
- **Evidence:** findings are SGR reports with reproductions and evidence, and a
  deterministic validator checks their shape; the loop runs until all findings
  are processed.
- **Process:** slice budgets, handoff artifacts, and accepted-risk registers are
  part of the kit, not an afterthought.

The trade-off is overhead: more roles and more tokens than a single-agent
session. W9b measured it at about 6.4× cost for +10.3 pp recall on authored
tasks; that is a conditional win on high-stakes audits, not a general cost
saving. A broader product claim remains unsupported: pr-world did not show a
fix-task advantage on its 15 valid real fix-commit tasks.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Roadmap

Planned work and known issues live in the [issue tracker][issues-url]. The
working plan is
[`docs/planning/plan-improvements-2026-12-09.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/plan-improvements-2026-12-09.md);
slice handoffs are written to `docs/planning/handoff-<YYYY-MM-DD>.md`.

- **W8 — decomposition (done):** `session-budget` is split into modules under
  1.5k lines (W8b/W8c), `protocol-guard` into
  `lib/protocol-guard/{options,state,artifacts,persist,writes,runtime}.ts`,
  `context-lint` into `lib/context-lint/*` and `tools` into `lib/tools/*`,
  each behind an unchanged barrel and every module under 700 lines; the lib
  import graph is acyclic, guarded by `test/import-graph.test.ts`.
- **Runtime mode switch + Desktop UI (done):** `/uni`, the `orchestrator.uni`
  mode RPC and the Desktop composer pill/Settings row switch
  `light`/`team`/`full` without reinstalling or restarting; the choice persists
  per workspace directory. Verified by unit/integration tests and
  `tools/live-mode-smoke.ts` on a real OpenCode server
  (`light → team → full → light`).
- **W6b — external oracle and multi-model eval:** an independent key, 5–10 real
  tasks, 2–3 models, repeated runs, and provenance.
- **W9 — benchmark and docs:** W9b is done (16 authored tasks, flash: +10.3 pp
  recall at 6.40× cost); D1 fixed the positioning as a personal/niche kit. The
  token plan is closed (W1b/W3 rejected; W2a diff-scope ships for PR/range).
  pr-world is done (15 valid real fix-commit cases; baseline 13/15 vs kit
  12/15 adjudicated; the orchestrator audit-slice trigger fix shipped in 0.15.0;
  [report](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md)).
  Remaining optional: an independent/third-party benchmark and multi-model
  repeats, only if pursuing a broader product claim.

Published versions and release notes are on [npm][npm-url] and
[GitHub Releases][releases-url]; pin the exact version you tested. Pre-1.0, a
breaking change bumps the minor version.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Contributing, Contact, License

### Contributing

See
[`CONTRIBUTING.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md).
Fork, create a branch, commit with
[Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`,
`docs:`; `commitlint` enforces the format), push, and open a pull request. `ru`
is the reference locale; `en` must mirror it. After editing agents or docs, run
`npm run check:locales`; after README edits, run `npm test` (heading and fence
parity). The project has one maintainer: contributions are welcome, but review
time is not guaranteed.

### Contact

Questions, bugs and feature requests: [GitHub Issues][issues-url].

Project Link: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]

### License

Distributed under the MIT License. See
[`LICENSE`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).

### Acknowledgments

- [Best-README-Template](https://github.com/othneildrew/Best-README-Template) — the README structure.
- [OpenCode V2 plugin documentation](https://opencode.ai/v2/docs/build/plugins) — the plugin API.
- [shields.io](https://shields.io) — the badges.
- [Bun](https://bun.sh), [Biome](https://biomejs.org) and
  [semantic-release](https://semantic-release.gitbook.io/) — the toolchain.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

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
