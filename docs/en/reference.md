# Reference

Deep reference for the orchestrator kit: the write guard, the five core tools
plus the `list_tools` discovery tool and the flat compatibility alias, the
session protocol, model and locale configuration, and precedence rules.

[Back to the README](../../README.md)

The kit registers on setup via `ctx.agent.transform` / `ctx.reference.transform`
(in every mode; see [Mode](#mode)).
Both registrations, the tool transform and the event subscriptions are kept for
the instance lifetime and disposed on plugin cleanup in reverse registration
order; a setup that fails after a registration rolls the earlier ones back, so a
half-registered plugin leaves no listeners or callbacks behind. Guard cleanup
aborts its event stream and waits (bounded) for an in-flight handler, and the
journal flush is bounded too: unload cannot hang on a dead storage. Setup
registers one static superset layer per location (per-request tool visibility,
protocol/write guards, Team service, session budget and core+Team tools), the
agent/reference and command transforms, and cleanup disposes them in reverse
order with bounded waits too: a hung host call warns and
setup continues fail-open (the timed-out registration is absent, and a late
settle is disposed bounded) instead of hanging setup or unload; a transform
error that is not a timeout still fails setup and rolls back earlier
registrations, and a failing command dispose is still reported as a cleanup
error.
Setup is a **singleton per location directory and plugin id**: a second setup of
the same `ctx.location.directory` shares the first instance's registrations and
increments a refcount instead of registering a second set of hooks, transforms,
tools and subscriptions; the last cleanup disposes them. This is what makes the
two package entrypoints (`exports["."]` and `exports["./server"]`, both
`./index.ts`) safe: a host that resolves both gets one runtime instance. Because
the key is the location directory, the **first** setup's options are the
effective ones; a config reload that must apply new options has to release
(cleanup) the old instance first.
The `audit-kit` reference points at this package's per-locale `docs/<locale>/`
directory; OpenCode lists it as an additional local directory, so agents read
`<reference path>/call-mechanics.md` directly. The reference ships
`call-mechanics.md`, `process-ready-loop.md`, `root-runbook.md`,
`instruction-other-session.md`, `context-efficiency.md` and
`session-discipline.md` — for example
`<reference path>/process-ready-loop.md`.

## Mode

`options.mode` selects the profile of the kit. Every mode registers the
orchestrator kit (`orchestrator`, the audit subagents and `fix-runner`), the
reference, the read-only tools, the commands, session hygiene and the
`model`/`agents`/`costPolicy` options. `"light"` (default) is the orchestrator
without the Team core or guards; `"team"` adds the Team core (the durable
shared task board and peer inbox); `"full"` adds the write guard, the protocol
guard and the evidence gate on task completion. Values are trimmed and
case-insensitive; an invalid value warns and falls back to `"light"`.

| Surface (one static superset layer per location)          | `"light"` session (default)                 | `"team"` session                    | `"full"` session (opt-in) |
| --------------------------------------------------------- | ------------------------------------------- | ----------------------------------- | ------------------------- |
| Kit agents (`agents/<locale>/*.md`)                       | yes                                         | yes                                 | yes                       |
| `audit-kit` reference                                     | yes                                         | yes                                 | yes                       |
| Read-only `orch_uni` tools                                | yes                                         | yes                                 | yes                       |
| Team tools registered (nine, `orch_uni` namespace)        | yes (static superset)                       | yes                                 | yes                       |
| Team tools visible/executable in the session              | no: hidden from direct tools in `session.context`, execute refuses `TEAM_MODE_UNAVAILABLE`; code-mode hosts may keep them in the `search` catalog | yes (Team mode on for new roots) | yes (Team mode on for new roots) |
| `/agents-md`, `/spec`, `/handoff`, `/uni`                 | yes                                         | yes                                 | yes                       |
| Session hygiene (`sessionGuard`, handoff compaction, `toolOutputGuard`, `costGuard`, `auditBudget`, `sessionJournal`) | yes | yes               | yes                       |
| `model` / `agents` / `costPolicy` option overrides        | yes                                         | yes                                 | yes                       |
| Write guard registered (`permission.hook("evaluate")`)    | yes (no-op for non-full sessions)           | yes (no-op)                         | yes (deny rules apply)    |
| Protocol guard registered (events/context/snapshot)       | yes (gated off: `session_stats.protocol` null) | yes (gated off: null)            | yes (active)              |
| Evidence gate on task completion                          | —                                           | explicit `options.team.requireEvidence` wins; default false | explicit `options.team.requireEvidence` wins; default true |

Default (`"light"`) configuration:

```jsonc
{
  "plugins": [
    { "package": "opencode-orchestrator-uni", "options": { "mode": "light" } }
  ]
}
```

To add the Team core, write guard, protocol guard and the evidence gate, opt in
explicitly (omitting `mode` stays `"light"`):

```jsonc
{
  "plugins": [
    { "package": "opencode-orchestrator-uni", "options": { "mode": "full" } }
  ]
}
```

In `"light"` and `"team"` sessions `tools.orch_uni.session_stats` reports
`protocol: null`; `limits.costPolicy` is present everywhere because the kit
agents are active in every session.

In `"team"` and `"full"` sessions Team mode is enabled by default for new roots
without a saved selection; the lead can disable or re-enable it per root with
`tools.orch_uni.team_mode({ enabled })` (set `options.team.defaultEnabled: false`
to restore per-root opt-in), and while disabled every other Team tool answers
`TEAM_DISABLED`. In `"light"` the Team service stays registered but is inert:
Team tools refuse with `TEAM_MODE_UNAVAILABLE`, `getTeam` answers
`available: false`, and auto tasks, leases, goal mirror and `teamChanged` are
suppressed (no ledger writes).

`options.mode` is the default for every new root session. The effective mode
is per session: an explicit override is stored on the root session and inherited
by its children/subagents, so switching one session never changes another:

- `/uni` shows the effective mode of this session; `/uni light`, `/uni team` and
  `/uni full` persist the override on the session's root (`/uni reset` removes
  it and returns this session to `options.mode`). Child sessions inherit the
  root's mode; a set/reset issued from a child writes/clears the root key. A
  failed switch keeps the previous mode and stored choice; `setMode` fails
  closed before writing or changing state when host storage lacks `set`, and
  resetting an existing override fails closed when storage lacks `remove`;
  `resetMode` with no override is a no-op. The `/uni` notice is a synthetic
  inbox item with `resume: false`, so it does not wake the model.
- The server plugin exposes the same store through the `orchestrator.uni` RPC
  (`getMode`, `setMode`, `resetMode`, `getTeam`). `getMode`/`setMode`/`resetMode`
  require a non-empty `sessionID` input (missing/invalid answers `mode_error`)
  and return `{ mode, source, configuredMode, sessionID, rootID }`, where
  `rootID` is the session that owns the stored override (equal to `sessionID`
  for a root). A valid non-empty `sessionID` the host does not know is treated
  as its own root (no error; `rootID === sessionID`). It emits
  `rpc.orchestrator.uni.changed` with the same state (including `sessionID` and
  `rootID`) after each effective session change (there is no global initial
  event) and
  `rpc.orchestrator.uni.teamChanged` after successful mutating Team tool calls
  (task create/update, send_message and a `team_mode` write;
  read-only tools and failed calls emit nothing) and whenever a Team member's
  live activity or queue order changes (subagent start, restart or stop). The
  Desktop GUI part (`./gui-experimental` → `gui/plugin.toml`, capability
  `server-rpc`) caches mode state per `sessionID`, adds a `Uni · <mode>`
  composer pill, a "Plugin mode" row in Settings › Plugins (with an "Open a
  session…" hint without a routed session) and a read-only Team tasks panel;
  `changed` events update the matching session and its Team board, and also
  every cached session sharing the event's `rootID` (a switch from a child
  updates its root and siblings without extra RPC calls); an event invalidates
  in-flight `getMode`/`setMode` responses for the updated entries (their stale
  answers are ignored; `busy` resets when the active call settles). Already
  loaded Team boards of that root (the root and its siblings) are reloaded too
  (a child switch to `light` turns them unavailable); boards of other roots
  and never-loaded sessions are left alone. The
  pill menu shows each mode's full description on a second line (wide two-line
  rows via `renderMenu`, with the host `rows` fallback). GUI `Server.RpcAsync`
  calls are bounded (10 s locally and a 10 s request `timeout`, in seconds), so
  a hung mode/Team RPC resets `loading`/`busy`, shows the unavailable error and
  keeps later reloads and clicks working.
- A storage write/remove that exceeds its timeout is reconciled once after the
  late host call settles (a persistently slow storage cannot loop: a reconcile
  write that itself exceeds its timeout keeps its raw promise and waits for it
  to settle, then runs a follow-up reconcile, bounded to at most 3 attempts
  total) and stops writing once the store is disposed. The
  reconcile works from a logical override map separate from the read caches
  (`invalidate()` clears `roots`/`overrides`/`loading` but not the logical
  state nor the snapshot captured by a timed-out mutation): with no newer
  mutation it restores the captured previous override (including "no key"),
  and with a newer mutation (the root generation is bumped on every set/reset
  input) it re-asserts the current logical value (the newer successful
  switch), so a late settlement of a timed-out mutation can neither roll back
  a newer switch nor resurrect a failed write while the previous value is
  known. A reconcile write that itself times out is never dropped: after its
  raw promise settles, a bounded follow-up reconcile (at most 3 attempts in
  total; the read cache is dropped between attempts and on give-up) recomputes
  the target from the latest generation/logical state and re-asserts it
  (idempotent when nothing newer happened), so a late reconcile settle cannot
  leave storage stale after a newer successful switch within the retry budget
  (initial attempt + 2 follow-ups, max 3 total). On exhaustion the store logs a
  warning and drops the read cache, stops writing, and the final raw reconcile
  write is no longer tracked: a still-later settle after a newer successful
  switch can then leave storage stale (accepted bound; no writes after
  give-up). Retries are skipped once `dispose()` ran. A previous read that
  errored or returned an
  invalid document is an *unknown previous*, never a confirmed "no key": such
  a reconcile re-reads storage bounded — found → re-asserts that mode, a
  confirmed miss → removes the key, and still error/invalid → leaves storage
  untouched and drops the read cache (so an unreadable existing override is
  never deleted as "absent"; `resetMode` with an unknown previous is a no-op
  and never removes the key; a confirmed miss still removes the key as
  before). If the failed mutation's late raw write did succeed, the fallback
  re-read sees it as `found` and re-asserts it (with an unknown previous that
  late write sticks); with a known previous the captured previous override is
  restored instead. With an unknown previous and a persistently failing read,
  storage is left untouched — the late raw write may remain and the existing
  key/document is never deleted or overwritten blindly (pinned by tests).
  After a successful reconcile write the read cache is synced to the
  written target and the cache epoch is bumped, so an in-flight load started
  before the reconcile write cannot cache the stale late-raw value afterwards;
  a failed reconcile drops the root's read cache instead of keeping a stale
  entry. `ModeState` has no sequence/epoch field: `changed` events are
  authoritative for their session/root and the store reconciles by per-root
  generation internally. An already issued `storage.set` cannot be
  cancelled: after `dispose()` the reconcile never writes (in-memory state
  stays the previous choice), but a late raw write from the timed-out call may
  still land in host storage and become visible after a reload (accepted
  semantics, pinned by a test).
- Precedence: stored override of the session's root under
  `orchestrator.uni/plugin-mode/v2/session/<encoded rootSessionID>`
  (`{ version: 2, mode }`) → `options.mode` → `"light"`. Legacy per-location
  `orchestrator.uni/plugin-mode/v1/<encoded directory>` keys are ignored (new
  sessions start from `options.mode`). The location layer is one static
  superset registered once and never replaced: agents, reference, tools, Team
  service, write/protocol guards and session budget all stay live; every
  request, tool, permission hook and event resolves the effective mode of its
  session/root. The in-flight turn finishes with the tools it already had and
  the session's next request applies the new mode. Team mode per root
  (`tools.orch_uni.team_mode`) remains a separate lead-only selection on top of
  the session mode.
- Root resolution and caching: the parent chain comes from the session index
  plus a bounded `session.get` fallback. Only confirmed facts are cached: a
  root is cached only after a complete chain confirmed no parent (a
  `session.get` error/timeout never caches the node as a root and is retried on
  the next lookup), and a stored override is cached only for `found`/`miss`
  reads (a storage read error, timeout or invalid document is not cached and
  the next lookup retries, so a transient outage cannot pin `options.mode` for
  the rest of the process). A parent cycle has one canonical representative —
  the lexicographically smallest `sessionID` among the cycle nodes — so every
  node of the cycle (and chains leading into it) resolves to the same root and
  the same storage key; `SessionIndex.rootOf` follows the same rule.
  Index-backed chains are jumped through `SessionIndex.rootOf`, so a deep
  index cycle resolves canonically regardless of depth; the `session.get`
  fallback stays bounded (32 levels) — a deeper unindexed chain answers the
  best-known ancestor, is marked unconfirmed and is not cached. A resolve that
  is in flight while `invalidate()` runs discards its stale answer and retries
  against the fresh index (up to 3 attempts; after that the last answer is
  returned without caching) instead of caching a child as its own root.
  `session.created` with a parent link (which can re-root existing sessions)
  clears the cached roots/overrides read caches (`invalidate()`); it keeps the
  last-known modes (both root-scoped and session-scoped). `session.deleted`
  calls `forget(sessionID)`, dropping that session's last-known records (and
  any session-scoped records tied to it as a root) plus its read caches.
  `invalidate(sessionID)` drops the cached root/override read caches of the
  session/root and keeps the last-known modes. A session without `session.get` and without an index parent
  entry is not a confirmed root (absence of index information is not proof: an
  unindexed child looks the same): it resolves to its best-known ancestor as
  unconfirmed, is never cached as a root, and is retried on the next lookup. A
  valid non-empty `sessionID` the host does not know still answers with
  `rootID === sessionID` and no error: with a working `session.get` that
  returns no parent it is a confirmed root; when `session.get` fails it
  answers the same root unconfirmed and is retried next time. Last-known mode
  fallback: a confirmed root resolution plus a confirmed override read
  (`found`/`miss`) — a successful set/reset of this process (`logical`) and a
  cached `overrides` entry are equivalent confirmed facts — records the
  last-known effective mode per session and root. A session-scoped last-known
  record is used only while the session resolves to the same root it was
  recorded for (`knownRootOf`), and is dropped on a confirmed root change
  (`dropStaleSessionKnown`); an unconfirmed candidate that is the session
  itself may still use its own last-known record. The last-known maps are
  bounded (LRU cap 512 entries; oldest entries are evicted first), so the
  fallback is best-effort: once a record is evicted, a failing read falls back
  to `options.mode` like any session without a last-known mode. When a storage
  read errors/times out/returns an invalid document, or the parent chain stays
  unconfirmed, `effectiveModeFor`/`getSessionModeState` answer the last-known
  mode of the session / best-known ancestor / root (fail-closed relative to a
  known `full` or `team`, so write/protocol guards keep seeing it); only a
  session with no last-known mode falls back to `options.mode`. Unknown reads
  are never written into any cache, `invalidate()` drops only the root/override
  read caches, `forget(sessionID)` drops the deleted session's last-known
  records, and `dispose()` clears all mode caches. Whether delivery to an idle
  session resumes it remains host-defined.
- Prompt-cache surface: the registered surface (tool definitions, registration
  order, descriptions and input schemas, kit-agent prompts, permissions,
  descriptions and configured models, and the `audit-kit` reference) is
  identical across sessions and across mode switches and never mutated by a
  request. The per-session visible tool subset is derived at request time in the
  `session.context` hook before the session-budget estimate: `light` sessions
  lose Team tool keys from `input.tools` when the host passes direct tool
  definitions there, while `team`/`full` keep the full superset. Code-mode
  hosts may not list this plugin's `orch_uni.*` tools in `input.tools` (models
  reach them through the code-mode `search` catalog), so the hide pass is a
  no-op there and the execute-time refusal `TEAM_MODE_UNAVAILABLE` is the
  enforced boundary. The matcher hides only exact Team tool names or names under this
  plugin's own namespace (`orch_uni.`, `orch_uni_`, `tools.orch_uni.`,
  `tools.orch_uni_`); a foreign tool that merely shares a Team tool's suffix
  (for example `vendor.send_message` or `foo_interrupt_agent`) is kept. Changing a
  session's mode therefore changes its visible tool
  definitions on its next request (expected prefix change within that session);
  other sessions keep their own prefixes. Dynamic runtime notes
  (session-budget/protocol-guard/costGuard) are appended as one merged
  metadata-marked (`{ "orchestrator.uni": "context-note" }`) transient tail
  `role:"system"` message on `messages`, not part of the cached prefix; when a
  note is appended, the last persisted message before the notes is cloned with
  an ephemeral `CacheHint` on its last text part (or last content part) so
  inline-hint providers anchor one of the four host auto-cache breakpoints
  (`tools` + first/last `system` + tail) on the persisted conversation prefix
  instead of the transient note (a message that already has a cache hint is
  left unchanged). In `team`/`full` sessions (root and children) the same
  `session.context` hook appends the Team protocol note
  (`lib/team/protocol-note.ts`) as the last text part of the request `system`
  array, so it joins the cached tools+system prefix and is paid once per
  session instead of on every request; the note is static per locale/mode, no
  session or task ids, and is skipped in `light`, when Team is disabled for
  the session's root, or when the session's root agent is a confirmed
  non-orchestrator agent (unknown/failing lookups fail open and keep the
  note). A host without an array `system` or with a frozen `system` array
  falls back to the transient tail note. The registered surface stays
  unchanged.

## Write Guard

The orchestrator itself has `edit` denied on `*`. The flat `permissions` are only
a narrow fallback allowlist for audit/state artifacts, and the real guard is the
`permission.hook("evaluate")` hook in `lib/write-guard.ts` with path-root
semantics.

Auditors are read-only at the tool level for `edit`/`write`/`patch` (`edit: deny`);
the prompt forbids all other writes. A shell write (redirect, `sed -i`, `tee`) is
an accepted risk (I-M15), not a sandbox.

- The session directory is read per event (`session.get`), so a moved session is
  evaluated against its new directory. If the lookup fails, the setup directory
  is used and a warning is written — fail-open.
- Path comparison follows the host filesystem: on Windows every segment loses
  trailing dots and spaces before comparison (`lib./x`, `lib /x` and `lib/x` are
  the same source root; `reports./x` is still the artifact root). On macOS
  (`darwin`) the comparison is case-insensitive like the default APFS volume;
  Linux keeps case and trailing characters as part of the name. `.`/`..` still
  collapse as path segments; ordinary names (dots inside a name) are unchanged.
- A resource outside the session directory is denied: the guard is the workspace
  boundary, so `reports/`, `docs/planning/` and `audit-*` are not writable
  outside it. Inside it the first **root** segment decides.
- `reports/` is a reserved artifact root — the whole subtree is writable (even
  `reports/src/x.ts`), so project code must not live there (a
  `packages/reports/**` path counts as an artifact by contract).
  `docs/planning/**/*.md` is allowed (nested Markdown at any depth; a `.ts` file
  is not). `docs` is a separate branch, not a source root — every other
  `docs/**` path is denied.
- The source roots (`src`, `lib`, `test`, `tests`, `agents`, `tools`, `schemas`,
  `eval`, `.github`) are denied even under an artifact-looking prefix
  (`src/reports/x.ts`, `src/docs/planning/x.md`).
- Root artifact files (`case-*`, `risks-*`, `handoff-*`, `decisions-*`,
  `state.md`) are allowed only in the location root, under `reports/`,
  `docs/planning/` or an `audit-*` directory — `app/state.md` is denied.
- The hook runs after the flat rules, so a local `edit: allow` for `orchestrator`
  is closed too. The flat fallback carries only that artifact set as
  location-root rules (`reports/*`, `case-*.md`, `risks-*.md`, `handoff-*.md`,
  `decisions-*.md`, `state.md`, `docs/planning/*.md`) plus `audit-*/…`. The broad
  `*/state.md`-style patterns are gone, so `src/state.md` is denied even without
  the hook, but last-match still cannot express root priority everywhere
  (`audit-x/src/case-y.md`) — a warning is written.
- The fallback is narrower than the hook for nested artifact roots:
  `lab/x/reports/*` and similar paths are written only with the hook (the root
  rules cover `reports/*` at the location root only).
- A failing or timed-out session lookup (250 ms bound) falls back to the setup
  directory and writes the warning once per guard; for a moved session an
  absolute artifact path may then be denied (fail-closed for that class). A
  single `sessionWarned` flag without a counter is accepted: failures after the
  first warning stay silent.
- For an allow, the hook also checks the filesystem (`decideEditOnDisk`): the
  real path of the location directory and of the artifact root (`reports`,
  `docs/planning`, `audit-*`), then the target's real path with the still-missing
  suffix appended. Anything that really leaves the artifact root (a
  junction/symlink, including a `reports → src` root itself) is denied. A
  realpath failure denies and warns once per guard; the exception is a missing
  location, where the lexical answer stands (fake fixtures, a deleted workspace).
- An existing regular-file target with `nlink > 1` (a hardlink to another path,
  such as a source file) is denied for artifact writes and root artifacts:
  writing through the shared inode would modify the other path outside the
  path root. Regular files (`nlink = 1`), directories and new files are
  unaffected.
- The realpath timeout (250 ms) bounds the wait and returns deny, but it does not
  cancel an already-started probe on a dead filesystem: the request stays
  pending until the OS/pool answers. Cancelling it with a worker thread was
  rejected as a Bun/OpenCode runtime risk (`needs_decision`); the guard keeps
  failing closed.
- A `.. `-like segment (`..` plus only dots/spaces, e.g. `...`) that Windows may
  resolve as a parent or drop is denied on win32.
- TOCTOU between realpath and the write stays an accepted risk. `shell` stays
  allowed for git and checks: a shell write is a documented bypass (a protocol,
  not a sandbox). Fail-open (a broken guard never breaks the session) is an
  accepted risk too. A tool denial is a role rule — the edit goes to a subagent.

## Tools

The plugin registers five deterministic, **read-only** core tools in the
`orch_uni` namespace, a sixth discovery tool `list_tools`, and one flat
compatibility alias `orch_uni_validate_report` for older prompts. Canonical
calls use `tools.orch_uni.<name>({...})`; the alias is a separate registration
whose live-host acceptance is `not_verified` (the unit harness covers it), so
prompts and docs always prefer the dot form.

| Canonical call                   | Read-only | What it does                                                                    |
| -------------------------------- | --------- | ------------------------------------------------------------------------------- |
| `tools.orch_uni.validate_report` | yes       | Extract the SGR JSON block of a report, resolve its schema, validate it         |
| `tools.orch_uni.context_lint`    | yes       | Deterministic audit of AGENTS.md/SPEC.md: budget, vague phrases, links, sections |
| `tools.orch_uni.snapshot`        | yes       | Deterministic revision of a directory tree (per-file sha256 + aggregate hash)   |
| `tools.orch_uni.sessions`        | yes       | Child sessions of a session: agent, model, cost, tokens, time                   |
| `tools.orch_uni.session_stats`   | yes       | Session protocol counters plus the persisted journal                           |
| `tools.orch_uni.list_tools`      | yes       | Canonical calls; schema ids and minimal examples for `validate_report`          |

Every tool answers with a JSON text body. Failures are **typed codes** inside the
body (`E_INPUT`, `E_NO_JSON`, …) instead of thrown tool errors, so an agent can
branch on the code without parsing prose. None of the six writes to the
workspace, the session store or the configuration. The flat
`orch_uni_validate_report` alias executes exactly the validator above; it exists
only so older prompts keep working. Its registration is best-effort: if the host
rejects a namespace-less tool, the plugin emits one warning and skips the alias;
the six canonical tools stay registered.

### `tools.orch_uni.validate_report`

```jsonc
{ "text": "<report text>" }              // or
{ "path": "reports/empiric-r1.md",        // relative to the location directory (or absolute inside it)
  "schema": "empiric/v1" }          // optional: expected schema id
{ "path": "..\\outside\\report.md", "allowOutside": true }  // explicit opt-in
{ "path": "reports/big.md", "max_bytes": 500000 }           // default 2000000
```

Provide exactly one of `text` / `path`. A file path is confined to the location
directory: an absolute path or a `..` escape outside it is refused with
`E_OUT_OF_ROOT` **before the file is opened**. The opt-in `allowOutside: true`
lifts the boundary for one call. `max_bytes` (default **2 000 000**) caps both
the file and an inline `text` body: an oversized file is `E_LIMIT_FILE` with
`bytes` and `max`, a file that grows past the limit between `stat` and `read` is
`E_LIMIT_BYTES`, and an inline `text` above the limit is `E_LIMIT_BYTES` with
`bytes` and `max` (no parsing happens). Validation
errors are redacted: the body carries the JSON path, type and (for
strings/containers) the length, never the report value itself; a JSON parse
failure keeps only the numeric offset. An unknown `schema` argument is refused
with `E_UNKNOWN_SCHEMA` **before** the file is read; the body carries `available`
(the shipped ids) and a `hint`. The tool then requires exactly one fenced ```` ```json ```` block carrying a `schema` field; more than one such block is
`E_MULTIPLE_BLOCKS`, none falls back to the last parsable block (or `E_PARSE`).
The schema is resolved by that field and the document is validated.

```jsonc
{ "valid": true, "schema": "empiric/v1", "errors": [], "warnings": [ … ] }
{ "valid": false, "code": "E_INVALID", "schema": "empiric/v1",
  "errors": [ { "path": "$.findings[0].severity", "message": "expected one of …",
                "hint": "Field \"severity\" is not an allowed value; …" } ],
  "hint": "Fix $.findings[0].severity first: …",
  "warnings": [] }
```

Every failure body also carries `hint` (≤300 characters): the fenced-block
skeleton for `E_NO_JSON`, the keep-exactly-one-block hint for `E_MULTIPLE_BLOCKS`,
the usual JSON mistakes for `E_PARSE`, the expected and reported ids plus
`available` for `E_SCHEMA_MISMATCH`, and the first error for `E_INVALID` — where
each `errors[]` entry has its own `hint`. The `errors[]` list is capped at 50:
beyond that the report sets `truncated: true` and `message` carries the total and
"first 50 shown". The validator itself stops collecting after 1000 errors, so a
report-sized array cannot exhaust memory (the message then says "at least
1000"); a validator defect is returned as `E_INTERNAL`, never thrown. A document
nested deeper than 64 levels fails with `maximum nesting depth 64 exceeded`.

| Code                | Meaning                                                          |
| ------------------- | ---------------------------------------------------------------- |
| `E_INPUT`           | Bad call: neither/both of `text`/`path`, wrong types, unreadable file |
| `E_OUT_OF_ROOT`     | `path` is outside the location directory and `allowOutside` is not set |
| `E_LIMIT_FILE`      | The report file is larger than `max_bytes` (default 2 MB)        |
| `E_LIMIT_BYTES`     | The report grew past `max_bytes` while it was read, or inline `text` is above it |
| `E_NO_JSON`         | No fenced ```` ```json ```` block found; `hint` has the skeleton |
| `E_PARSE`           | A block exists but none parses as JSON                           |
| `E_MULTIPLE_BLOCKS` | More than one fenced block carries a `schema` field; a report is exactly one block |
| `E_UNKNOWN_SCHEMA`  | Unknown expected id (preflight) or a report id that is not shipped (see `available`) |
| `E_SCHEMA_MISMATCH` | The report names another schema than the expected one            |
| `E_INVALID`         | The document does not satisfy its schema (see `errors[].hint`)   |
| `E_INTERNAL`        | The validator itself failed; a typed refusal, never an exception |
| `E_SCHEMA_IO`       | `schemas/*.json` unreadable/malformed (see `directory`, `file`)  |
| `E_ABORTED`         | The session was stopped while reading the report                 |

`warnings` carry the prompt rules a *structurally valid* report can still miss — things
JSON Schema cannot express: a missing `rc` on an `empiric` claim whose `method` is
`run|measure|compare_base`, `self_check` items other than 1–19, an `invariant`
invariant that is `violated` without a counterexample, an uncovered mandatory
`lines_checked` line, `meta`'s `verdict` diverging from its `gate` (and a
`gate: "pass"` over a report with `result: "fail"` or non-empty `violations`),
and `redteam`'s `closing_list`/`verdict` invariants plus ids in `closing_list`
that are absent from `findings` or repeated. These are warnings, never schema
errors: older reports stay `valid: true`. In `invariant/v1` every `findings[]`
entry must carry `evidence` (command/quote → result): it is a required schema
field, so a report without it is invalid.

The schemas ship as `schemas/*.json` and are derived **strictly** from the SGR
sections of `agents/*.md`, which stay the source of truth: the test suite parses every
agent's SGR template and fails when a prompt field or enum value is not accepted by its
schema. `context-lint-failure/v1` is the typed failure envelope of
`tools.orch_uni.context_lint` — it has no agent template and is never a report. Schemas set
`additionalProperties` permissively — agents may add fields of their
own (`verdict_label`, `check`, …).

### `tools.orch_uni.list_tools`

```jsonc
{}                              // catalogue only
{ "tool": "validate_report" }   // plus schema ids, required fields and minimal examples
```

Returns `{ok, namespace, canonical, tools, compatibility, schemas?, exampleMaxChars?}`.
`tools` lists every name with its canonical `call` (`tools.orch_uni.<name>({...})`)
and a one-line summary. With `tool: "validate_report"` it adds `schemas`: one entry
per shipped id with `required` and a minimal valid `example` (≤1200 characters),
so a model can repair a report without reading these docs. An unknown `tool` is
`E_INPUT` with the available names.

### `tools.orch_uni.context_lint`

```jsonc
{ "path": "AGENTS.md" }                  // file or directory, relative to the location
{ "path": ".", "max_lines": 150, "max_tokens": 2000 }
{ "path": ".", "max_words": 2000 }       // SPEC word budget; default 1500 (target), ceiling 2000
{ "path": ".", "max_file_bytes": 500000, "max_files": 100, "max_findings": 50, "max_total_findings": 500 }
```

Deterministic, read-only audit of `AGENTS.md`, `SPEC.md` and `CLAUDE.md`. It returns
`{ schema: "context-lint/v1", ok: true, verdict, closing_list, files, summary, truncated? }`;
each finding carries `id`, `severity`, `kind`, `evidence`, `detail` and `fix`. Checks:
line/token/word budget, distinct vague phrases, duplicate lines, broken relative links,
placeholders, dates/versions in the first three lines, required sections and AC test
columns. Links and explicit targets are confined by their **real** path: a symlink or
junction that resolves outside the root is skipped, and such a target is refused
(`E_OUT_OF_ROOT`). Code fences, inline code and HTML comments are masked, so a sample is
never a rule: structural checks (commands, boundaries, verification) read the full mask,
while requirements, AC ids and non-goals read the fence mask. Link targets are
streamed from the line scanner one at a time (no candidate array), so memory does
not grow with the number of links; checks are capped per file at 50 000
candidates, the signal is checked per line and every 100 candidates, and the
link caches keep at most 5 000 entries, so an abort wins; 2001 links are checked
normally, 50 000 valid links still pass, and the 50 001st candidate makes the list
incomplete (`truncated: true` plus a MAJOR `link candidates truncated` marker in
`closing_list`), so a capped run can never pass. Broken
links have no separate per-file cap: the finding caps bound the output and report the
overflow. A line is scanned however long it is: the link scanner and the placeholder regex
are linear, so a 4100-character line is checked like any other and a broken link or
placeholder on it is the real finding, not a marker. Duplicate lines have no inner cap.
UNC/network targets are never probed. Measured (bun 1.4.2, Windows, fresh
process): 50 001 broken links with `max_findings: 2` → ~1.4 s and ~67 MB peak
RSS; 50k plain lines → ~0.14 s / ~65 MB; a 2 MB single line with links →
~3.1 s / ~116 MB (~41 MB without links). Masking reuses a line as-is when it
has no backtick and no `<pre>`/`<code>`/`<!--`, so it never copies a line
character by character, and a 2 MB single line stays capped at 50 000
candidates instead of materializing every link.
Limits: ≤ 2 MB per file, ≤ 500 files per scan. `max_findings` (per file) is N per
severity: up to N MAJOR and N MINOR/INFO are kept, and any excess is replaced by one
marker (MAJOR when a MAJOR was dropped, otherwise INFO); a MAJOR marker stays in
`closing_list`. `max_total_findings` (global, default 1000) keeps MAJOR
findings first; when MAJOR overflow, `max_total` findings plus one MAJOR `truncated`
marker are kept. A capped list sets `truncated: true` instead of hiding findings.
Markers are additional to `max_findings` and do not consume its budget: a capped
link-candidate list and a capped findings list report one marker each in the same run, so
`max_findings: 2` over 20 001 broken links yields 2 kept findings plus 2 markers. Cap
markers point at `file:1` in `evidence`.
Non-goals are counted as top-level items: a wrapped paragraph is one item, inline
`;`/`,`/`and` and their localized equivalents split only at the top level (not inside
`(…)`, `[…]`, backticks of any width or `<code>`), and a bullet at 0–4 spaces under the label is an item — fenced,
`<pre>` and deeper-indented code is not.
Placeholders are `<...>` (three or more dots) and `TODO`/`TBD`/`FIXME`; `<DoD>` and
`<name>` are markup.
`max_lines` is the single 200-line root budget the tool applies: the 60/200/100
per-level figures in [`docs/`](../) are authoring guidance, not separate tool limits.
`max_words` defaults to the 1500-word SPEC target; pass `max_words: 2000` to enforce the
documented ceiling instead.
Typed failures: `E_INPUT`, `E_NOT_FOUND`, `E_NO_FILES`, `E_IO`, `E_ABORTED`,
`E_LIMIT_FILE`, `E_LIMIT_FILES`, `E_OUT_OF_ROOT`.
A failure is a typed payload `{schema:"context-lint-failure/v1", ok:false, code, message, path?, bytes?, files?, max?}`
that validates only against `context-lint-failure/v1`; a report is
`{schema:"context-lint/v1", ok, verdict, closing_list, files, summary, truncated?}` and every file carries `lines`,
`words`, `chars` and `tokens_est` (tokens are estimated as Cyrillic/3 + the rest/4). A directory
target is scanned to depth 3, and `max_files` refuses early: the walk stops at the first file above
the limit. Nothing is dropped silently: a directory below the depth limit, a link or junction that
resolves outside the workspace root, and an unclosed fence, `<pre>` or HTML comment are INFO
findings, so a `pass` never hides an unchecked region. An unclosed `<code>` is a
line-local mask: it hides the rest of its line and is not reported (only fence,
`<pre>` and HTML comments span lines and get an INFO marker). An abort is observed
between files, every 2048 lines of a line-oriented check and at each gate, so the
worst-case latency is one mask pass over a file capped by `max_file_bytes` (tens of
milliseconds per 2 MB), not the whole scan. Commands count only inside code, a Task table
or a Commands section, an HTML comment such as `<!-- npm install -->` is not a command, and `make`
needs a target, so prose such as "Make sure …" is not a command. A scan started at the root also
picks up fixture trees such as `eval/`; pass an explicit path for the canonical files.

### `tools.orch_uni.snapshot`

```jsonc
{ "path": "lab/stack-test", "exclude": ["tmp"], "max_total_bytes": 268435456, "timeout_ms": 30000 }
```

```jsonc
{ "root": "C:\\…\\lab\\stack-test",
  "files": [ { "path": "a.txt", "sha256": "…", "bytes": 1 } ],
  "aggregate": "…" }
```

- `aggregate = sha256` over the sorted lines `"<relpath>\0<sha256>\n"` (`/` separators,
  codepoint order) — stable across runs, machines and traversal order, and it changes
  whenever one file's path or content changes.
- Excluded by default (always): `node_modules`, `.git`, `.ae`; `exclude` adds names,
  whole relative paths or relative prefixes (`lab/tmp`). Symlinks are skipped.
- Path boundary: `path` must stay inside the location directory; an absolute
  path or a `..` escape outside is refused with `E_OUT_OF_ROOT` without scanning.
  `allowOutside: true` opts out for one explicit call.
- Limits: ≤ 5000 files, ≤ 50 MiB per file, ≤ 256 MiB in total (`max_total_bytes`),
  and a 30 s wall-clock bound (`timeout_ms`; `0` disables it). A reached limit or
  timeout fails the whole snapshot — `E_LIMIT_FILES`, `E_LIMIT_BYTES` or
  `E_ABORTED` — because a truncated snapshot would be a wrong aggregate.
  `E_NOT_FOUND` for a missing path or a non-directory, `E_ABORTED` when the
  session is stopped or the timeout expires.

### `tools.orch_uni.sessions`

```jsonc
{}                                        // children of the calling session
{ "sessionID": "ses_…", "recursive": true }  // whole subtree of another session
{ "sessionID": "ses_…", "cursor": "<next[].cursor>" } // resume one truncated page
```

```jsonc
{ "sessionID": "ses_parent", "recursive": false, "source": "session.index",
  "authoritative": false, "indexSize": 1, "count": 1,
  "limitations": [ … ],
  "sessions": [ { "sessionID": "ses_child", "parentID": "ses_parent", "agent": "explore",
                  "model": "deepseek/deepseek-flash", "variant": "default", "title": "…",
                  "cost": 0.0005,
                  "tokens": { "input": 3491, "output": 2, "reasoning": 0,
                              "cacheRead": 0, "cacheWrite": 0, "total": 3493 },
                  "cacheHitRate": 0,
                  "created": "2026-10-15T04:01:06.627Z", "updated": "…" } ] }
```

`tokens` always carries the five components plus `total` (a saturating sum:
capped at `Number.MAX_SAFE_INTEGER`, so `1e308` never becomes `Infinity`);
`cacheHitRate = cacheRead / (input + cacheRead)` (`0` without prompt tokens) is
always finite. `cost` is a finite `>= 0` number or `null` (a negative/NaN cost is
never summed). A build that returns no cache/reasoning tokens reports zeros
instead of failing. With `recursive: true` the answer adds `totals` — the sum
over the returned children (`cost`, `tokens`, `cacheHitRate`) with
`partial: boolean` and `missing: number`; `partial=true` when `session.get`
failed for at least one child (that child carries `unavailable: true` and zero
tokens). Without `recursive` there is no `totals` field.

`source` tells which route produced the answer:

- `session.list` — the current host exposes this API; the answer is
  **authoritative** and complete (`recursive` walks the subtree page by page).
- `session.index` — the fallback for builds where `ctx.session` has no `list`
  (for example OpenCode 2.0.28: `get/create/…` but **no `list`**), so children
  cannot be enumerated from the store. The
  plugin subscribes to `session.created` / `session.deleted` events at setup and keeps
  `child → parent` in its plugin-scoped storage; per-child details are read from
  `ctx.session.get()` at call time. The answer is **not authoritative**; the caveats are
  returned in `limitations` (sessions created before the plugin instance started are
  invisible, and an event gap hides children created while the plugin was unloaded).
  The index is bounded at **5000 entries**: recording a new child drops the oldest
  entry, and the answer then adds `partial: true`, `truncated: true`,
  `limits: { indexMaxEntries, indexEvicted }` and a limitation line. The same
  `sessionIndex` block (`{size, maxEntries, evicted, partial, truncated}`) is
  returned by every `sessions` answer and by `session_stats`. Writes are
  coalesced (one
  storage write per burst, flushed before a listing and on unload), so a long
  child burst does not rewrite the whole map per event.
- `E_NO_API` — neither route exists. The context-scan fallback (looking for the
  `subagent` tool parts in `ctx.session.context`) was evaluated and rejected: in-flight
  children carry no session id in their tool part and compaction drops the history.
  Open question: a plugin-facing session listing (or a `parentID` filter on
  `ctx.session.context`) would remove the fallback entirely.

Pagination cap: a `session.list` walk reads at most 50 pages × 200 sessions per
parent (`recursive` repeats the cap per parent). If the host still advertises a
cursor after the cap, the answer stops claiming completeness: `authoritative`
becomes `false` and the body adds `partial: true`, `truncated: true`,
`next: [{ parentID, cursor }]` and `limits: { pageSize, maxPages, maxSessions }`.
`count`/`sessions` keep the rows read. A non-truncated answer keeps the old shape
(no `partial`/`truncated`/`next`/`limits`). `totals.partial` is also `true` for a
truncated recursive answer.

**Resuming a truncated page.** `next` is actionable, not diagnostic-only: pass
the entry's `parentID` as `sessionID` and its `cursor` as `cursor` to continue
that parent's non-recursive walk from the first unread page. A resumed answer
keeps the ordinary shape and may carry another `next` when the cap is reached
again. `cursor` requires the `session.list` route and is `E_INPUT` with
`recursive: true` or on an index-only build.

The index loads and flushes under a per-key lock and merges the stored children
with the local ones (union, local wins; a `session.deleted` child is a bounded
tombstone), so a second instance or a reload cannot drop entries. A storage read
that does not answer at setup is bounded (1 s by default): the index starts
empty with `partial: true` instead of hanging plugin setup. The same bound
applies to the read that precedes a flush: if it times out or fails, the flush
writes **nothing** (a local-only write would overwrite the other instance's
children), the index stays dirty and reports `partial: true`, and the next flush
retries the union.

`E_INPUT` for malformed arguments, `E_NOT_FOUND` when the parent session does not exist,
`E_ABORTED` when the session is stopped, `E_TIMEOUT` when `session.list` or
`session.get` does not answer within the tool bound (1 s by default), and
`E_INTERNAL` when the listing answer is malformed (no `data` array): a host that
answers `{items: [...]}` is never reported as an authoritative empty list.

### `tools.orch_uni.session_stats`

```jsonc
{}                                  // counters of the calling session
{ "sessionID": "ses_…" }            // any session on this server, not only a child
```

```jsonc
{ "ok": true, "sessionID": "ses_…",
  "counters": {
    "requests": 12, "promptTokensLast": 151204, "promptTokensMax": 161002,
    "promptTokensMedian": 148900, "band": 1, "budgetStop": false, "compactions": 1,
    "handoffCompactions": 0,
    "compactionAttempts": 1, "compactionFailures": 0, "compactionSource": "event",
    "reminders": 2, "toolCalls": 31, "outputsCapped": 1,
    "outputCharsSaved": 18422, "outputCharsSavedEstimate": 18422,
    "toolOutputChars": 412000,
    "toolOutputCharsByTool": { "shell": 210000, "read": 180000, "grep": 22000 },
    "toolInputCharsByTool": { "shell": 4100, "read": 900, "grep": 200 },
    "toolOutputAdvisories": 1, "toolOutputAdvisoryByTool": { "read": 1 },
    "stubReads": 0, "stubReadByTool": {},
    "sessionOutputStop": false, "sessionOutputBlocked": 0, "sessionOutputNoteWarned": false,
    "blockedTools": 0, "hardStopUnknown": 0,
    "compactionRequests": 0, "estimatePartial": false,
    "persisted": false, "instanceCount": 1, "partial": false,
    "evicted": false, "evictedMessages": 0, "messagesTracked": 0,
    "costPolicyWarnings": 0, "errors": 0,
    "toolCallsByTool": { "shell": 18, "bash": 6, "webfetch": 2, "read": 5 },
    "toolOutputsCappedByTool": { "shell": 1, "bash": 0, "webfetch": 0, "read": 0 },
    "usage": {
      "source": "steps", "available": true, "partial": false, "costUsd": 0.1234,
      "tokens": { "input": 250000, "output": 20000, "reasoning": 10000,
                  "cacheRead": 1000000, "cacheWrite": 15000, "total": 1295000 },
      "cacheHitRate": 0.8, "cacheHitRateWarm": 0.9, "effectiveUsdPerM": 0.0953,
      "coldMisses": { "count": 2, "inputTokens": 180000, "costUsd": 0.027 }
    }
  },
  "limits": { "promptTokensSoft": 150000, "hardPromptTokens": 200000, "maxCompactions": 1,
              "compactionTransfer": "handoff",
              "hardStopMode": "note", "hardStopEnforced": false, "scope": "slice",
              "maxToolOutputChars": 20000,
              "maxCharsPerSession": 2000000, "sessionMode": "note", "advisoryChars": 50000,
              "sessionOutputStopEnforced": false,
              "costGuard": { "enabled": true, "coldMissInputTokens": 130000,
                             "coldMissCacheTokens": 20000, "coldMissPromptTokens": 150000,
                             "maxColdMisses": 3, "maxColdCostUsd": 0.05 },
              "auditBudget": { "enabled": true, "softToolCalls": 150,
                               "agents": ["empiric", "invariant"], "includeHostAgents": false },
              "autoCompact": { "enabled": false, "available": true },
              "persistence": { "available": true },
              "memory": { "maxSessions": 2000, "trackedSessions": 3, "evictedSessions": 0,
                          "maxMessagesPerSession": 10000, "maxDeletedSessions": 10000,
                          "deletedSessions": 0, "maxLoadedSessions": 20000, "loadedSessions": 3,
                          "maxSessionDirectories": 2000, "sessionDirectories": 2 },
              "costPolicy": { "enabled": true,
                              "maxVariantAgents": ["orchestrator", "arbiter", "redteam"] } },
  "overBudget": true, "budgetStop": false, "hardStopMode": "note", "blockedTools": 0,
  "sessionOutputStop": false, "sessionOutputBlocked": 0, "toolOutputChars": 412000,
  "compactionLimitReached": true, "toolsPerTurn": 2.58,
  "tracked": true,
  "sessionIndex": { "size": 3, "maxEntries": 5000, "evicted": 0, "partial": false, "truncated": false },
  "slice": { "root": "ses_root", "sessionIDs": ["ses_root", "ses_child"],
             "unknownMembers": [], "partial": false,
             "promptTokensLast": 181000, "promptTokensMax": 195000,
             "budgetStop": false, "scope": "slice" },
  "guard": { "available": true, "hooksRegistered": true, "sessionEnabled": true,
             "toolOutputEnabled": true,
             "toolOutputTools": ["shell", "bash", "webfetch", "grep", "websearch"],
             "toolOutputMaxCharsPerSession": 2000000,
             "toolOutputSessionMode": "note",
             "toolOutputAdvisoryChars": 50000,
             "sessionOutputStopEnforced": false,
             "compactionSource": "event", "eventLive": true,
             "streamFailures": 0, "unkeyedCalls": 0 },
  "journal": { "available": true,
               "counts": { "reminder": 1, "compaction": 1, "command": 1, "validation": 2 },
               "events": [ { "kind": "validation", "at": 1760000000000,
                             "schema": "empiric/v1", "valid": true,
                             "errorCount": 0, "warningCount": 1 } ] } }
```

`journal` is an optional, backward-compatible field: `{available, counts, events}`.
`counts` is an all-time aggregate per kind (`reminder`, `compaction`, `command`,
`validation`, `cost-note`); `events` keeps the newest `options.sessionJournal.maxEvents`
(default 200) entries, so a capped journal still reports every fact in `counts`.
Two more bounds apply to the event list: events older than
`options.sessionJournal.maxAgeMs` (default 30 days) are pruned, and the serialized
document is capped at `maxBytes` (default 256 KiB) per session. The cumulative
`pruned` counter stays in the document, and `events` dropping anything sets
`partial: true` on the read (counts are unaffected). A read applies the current
bounds to the view without writing; the next append persists the pruned document.
Reads are bounded (1 s by default): a storage that does not answer returns
`available: false` with `timeout: true`, and `session_stats` adds `partial: true`
plus `timeouts: ["journal.read"]` instead of hanging. Appends are queued per
session and serialized across the plugin instances of one process by a per-key
lock with a bounded merge-retry; the event consumer never awaits journaling or
counter persistence, so a hung storage call cannot stop events of other sessions
(the unload flush stays bounded). The counter load before a report is bounded as
well: when it does not answer in time, the answer keeps the in-memory view and
adds `partial: true` plus `timeouts: ["session.load"]` — zero counters are never
presented as a complete answer.
The journal lives in plugin storage under
`orchestrator.uni/session-journal/v1/<sessionID>`; it contains only whitelisted
primitives — never prompt text, tool arguments, paths or report bodies — and
`session.deleted` removes it with the counters. If journaling is disabled, a
storage write failed, or the session has no journal yet, `available` is `false`
and the field stays a normal success shape; it is never `E_NOT_FOUND`.

`slice` is the root+descendants budget view of the requested session: `root`,
`sessionIDs` (root plus indexed descendants, at most 64), `unknownMembers` (ids
whose counters could not be proven loaded: no state after the bounded load or a
`partial` state, so their contribution is not a measured zero),
`partial` (the slice was cut at the cap **or** at least one member is unknown),
`promptTokensLast`/`promptTokensMax` (sums over the loaded members), `budgetStop`
(a loaded member's sticky stop or an armed slice total) and `scope`
(`slice`|`session`). While the hard stop is armed, an unknown member makes an
allow a degraded fail-open decision and increments `hardStopUnknown`; it is
never reported as a measured zero. It is `null` with a `limitations` entry when the effective
scope is `"slice"` but the guard has no session tree (the guard then falls back
to per-session counters); under `"session"` it is `null` without a limitation.
`limits.scope` repeats the effective scope.

`sessionID` may name **any session on this server**, not only a child of the caller;
that is deliberate — the orchestrator uses the report to control every slice it runs.
Counters live in one plugin instance and are persisted per session in
`ctx.storage` (`orchestrator.uni/session-state/v1/<sessionID>`): the id is
percent-encoded as one path-safe key segment (an unpaired surrogate code unit
becomes `%uXXXX`, so distinct halves never share a key), so a hostile id
(`../x`, `/`, `\`) cannot address a document outside the plugin namespace; ids
seen from real hosts (`ses_…`, alphanumerics, `_`, `-`) are unchanged. An id whose
encoded form exceeds 400 characters is bounded to a `~`-marked head plus a
16-hex SHA-256 digest; the marker is outside the safe alphabet, so such a
truncated key cannot alias an untruncated one and is not its own encoding. On a reload the
stored `budgetStop`, `hardStopWarned`, `pendingHardStop`, `compactions`,
`compactionAttempts`, `compactionRequests`, blocked/unknown counters,
`sessionOutputStop`/`sessionOutputNoteWarned`/`pendingSessionOutputNote`/
`toolOutputChars`/`sessionOutputBlocked`/`toolOutputAdvisories`/`stubReads`
and usage are merged with max/OR semantics (never added twice) before the first
hook of that session. The per-tool breakdown and the other one-shot note flags
(advisory, stub-read, cost) stay instance-scoped.
`persisted` says a stored record was merged, `instanceCount` is the
number of plugin instances that contributed (the last eight are kept), and
`partial` means persistence was unavailable or a read/write failed — the
counters are then instance-local only. A legacy `v1` document (without the
session-output subset) is still merged, but marks the view `partial: true`
because those counters cannot be reconstructed. A read-merge-write cycle for one key is
serialized across the plugin instances of one process (a per-key lock) and
verified with a bounded merge-retry; a conflict that cannot be repaired marks the
counters `partial`. A second OS process is not covered by that lock: cross-process
writes stay best-effort (the merged document is re-read, but the storage API has
no compare-and-swap), so multi-process counters are diagnostic unless
`partial:false`. `session.deleted` removes the document and bumps a per-session
generation: a load that was already in flight is discarded instead of resurrecting
the state, and a re-created session starts clean.
The document holds numbers and message ids only: no prompt text, tool arguments
or paths.
`tracked` is `true` once any event or hook observed the session (or a stored
record was loaded); a `session.deleted` event forgets it.
**In-memory bounds.** The guard keeps at most 2000 session states
(`limits.memory.maxSessions`), 10 000 assistant message snapshots per session,
10 000 delete tombstones, 20 000 loaded/looked-up session ids
(`maxLoadedSessions`) and 2000 cached session output directories
(`maxSessionDirectories`). Recording a new session evicts the least recently used
idle state — never the session of the current hook — and its next event re-loads
the persisted subset; `counters.evicted` marks such a re-created state and
`partial` becomes `true` because non-persisted counters (requests, band, tool
calls) restarted from zero. Message snapshots are evicted oldest-first;
`evictedMessages`/`messagesTracked` report it, `usage.partial` turns `true`, and a
late redelivery of an evicted message id is ignored rather than counted from zero.
`limits.memory` carries the effective caps plus `trackedSessions`,
`evictedSessions`, `deletedSessions`, `loadedSessions` and `sessionDirectories`.
`band` is the highest
budget level reached (`0` below the soft threshold); `budgetStop` means the hard
budget (`hardPromptTokens`, default 200k) was reached; it stays `true` after the
estimate falls until a confirmed handoff compaction clears
`budgetStop`/`hardStopWarned`/`pendingHardStop`; the note is one-shot per stop
and arms again when the context grows after the reset. `estimatePartial` is `true` when
`session.context.tools` had an unknown shape and was left out of the estimate.
`hardStopMode` and `blockedTools` report the effective hard-stop policy and the
number of refused calls; `hardStopUnknown` counts fail-open decisions made while
the hard stop itself is armed (a write-like call without a determinable
destination, or an absolute artifact path accepted after a failed location
lookup) — never output-stop decisions;
`compactionRequests` counts host compactions requested by the soft-threshold
policy. `promptTokensMedian` is the
median over the last 256 requests; `toolCalls` and the per-tool counters include
nested Code Mode calls; `toolCallsByTool` and `toolOutputsCappedByTool` split calls
and capped outputs by the normalized tool name (namespace stripped, lower-case);
`outputCharsSaved` is a character count, not bytes, and an upper estimate (the
injected stub is subtracted); `outputCharsSavedEstimate` is the same value under
the metric name used by new reports. `toolOutputChars` and
`toolOutputCharsByTool` count **every completed tool result** (capped or not),
while `toolInputCharsByTool` counts the characters of the input arguments when
the after-hook payload carries them (a missing input adds no characters; every
called tool still has a zero entry). `toolOutputAdvisories` /
`toolOutputAdvisoryByTool` count advisory notes for protected tools (one per
tool per session), `stubReads` / `stubReadByTool` count `read` calls that opened
a path this guard capped (by the producing tool), `sessionOutputStop` is the
sticky flag of a reached `sessionMode: "stop"` budget, and
`sessionOutputBlocked` counts calls refused because of it (they also increment
`blockedTools`). `sessionOutputNoteWarned` says the one-shot session-output note
already fired and is persisted with the session document. `compactions` counts confirmed
`session.compaction.ended` events only; `compactionAttempts` counts every
`session.compaction` hook call, so on a host with a dead or absent event stream
attempts keep growing while `compactions` and `compactionLimitReached` stay put (a
failed attempt is never a stop signal). A dead stream is reported once in
`guard.streamFailures`; the per-session `errors` counts hook failures **and**
bounded terminal `session.get` timeouts/failures, so a transport incident is not
attributed to every session. Duplicate compaction events
are counted once only when the host supplies `event.id` or a durable position;
without either identity a re-delivered event may be counted again (fail-open in the
direction of counting). A
session the store does not return and this instance never observed is
`E_NOT_FOUND` (recognized by the typed `_tag`/`name`/`code` — `Session.NotFoundError`,
`SessionNotFoundError`, `NotFoundError`, `ENOENT` — with a narrow message fallback);
`session.get` returning `undefined` for an untracked session is the same not-found
answer; a transient `session.get` failure (a lock, permission, `unknown database`) is
`E_INTERNAL`; a known session with zero requests is a valid report with
`tracked: false`. Without `session.get`,
an untracked session is `E_NO_API`, a tracked one is `ok` with `session: null` and a
`limitations` entry. Codes: `E_INPUT`, `E_NOT_FOUND`, `E_INTERNAL`, `E_NO_API`,
`E_UNAVAILABLE` (the guard is not registered or its hooks failed), `E_ABORTED`.
`limits.auditBudget` mirrors the effective audit policy (including
`includeHostAgents`), `limits.autoCompact` reports whether the soft-threshold
request is enabled and whether this host exposes `ctx.session.compact`,
`limits.persistence` reports whether stored counters are writable, and
`limits.costPolicy` mirrors the warning-only variant policy when the guard was
constructed by the plugin entry. `limits.hardStopEnforced` is `true` only when
`tool.execute.before` is actually registered; on a host without it the mode stays
configured but degrades to `note` with a warning (never silently).
`limits.maxCharsPerSession`, `limits.sessionMode` and `limits.advisoryChars`
mirror the effective tool-output policy; `limits.sessionOutputStopEnforced` is
`true` only when the hook that enforces `sessionMode: "stop"` is registered.
`guard.toolOutputMaxCharsPerSession`, `guard.toolOutputSessionMode` and
`guard.toolOutputAdvisoryChars` repeat the effective values in the live-wiring
view.

`usage` is cost telemetry. Sources (`usage.source`):

- `steps` — per-message events: V1 `message.updated` (assistant `info`, key
  `info.id`) and V2 `session.step.ended` / `session.step.failed` (key
  `assistantMessageID`); a `step.failed` without `cost`/`tokens` is ignored. If a
  snapshot carried cost without tokens (or the reverse), `usage.partial = true`.
  A step stream can start in the middle of a session or miss events, so even a
  complete-looking step sum is reconciled at **every** terminal with the stored
  `session.usage.updated` snapshot and/or `session.get` via component-wise max
  (cost is never added); a complete session snapshot clears `partial` and
  switches the source to `session`. If neither source completes the aggregate
  (no `session.get`, an empty answer or a timeout), it keeps `source: "steps"`
  and is marked `partial: true`: its coverage of the whole session is unproven.
- `session` — a cumulative session aggregate. `session.usage.updated` is stored
  and applied at a terminal event (`session.idle`,
  `session.execution.succeeded/failed/interrupted`), merged with any per-step
  aggregate by component-wise max — never added — so the two cannot double count.
  Once the source is already `session`, a new cumulative snapshot is applied
  immediately, so `session_stats` does not show a stale value until the next
  idle. At a terminal, a clean and complete `session` aggregate returns without a
  store call; otherwise the handler does a fail-open
  `ctx.session.get({sessionID})` bounded by a ~500 ms timeout and the cleanup
  abort signal: the stream pauses for at most that bound per terminal; a
  timeout/failure leaves usage untouched and increments `counters.errors`.
  After `source: "session"` later step events are not added but mark the
  aggregate dirty; the next terminal does a bounded `session.get` (or a fresh
  `session.usage.updated` applies and clears the dirty flag only when it actually
  advanced cost/tokens) and updates via component-wise max. An empty
  `session.usage.updated` (no numeric fields) is ignored and does not touch
  dirty; a stale/equal snapshot and a successful but non-advancing `get` do not
  clear dirty. When applying the stored snapshot leaves the aggregate partial,
  the guard continues to `session.get`. If get is unavailable/times out, values
  stay stale and dirty is kept for the next terminal. Cold-miss detection is
  unavailable for `source: "session"` — no new misses are detected, while misses
  already found on steps are retained (historical diagnostics).
- `none` — no usage observed; `available: false` (an id alone is not usage).

`available = source != "none"` **and** at least one numeric usage field was
seen. `partial = true` while the aggregate may lack cost or token components:
some step/message snapshot arrived without one of them and a complete
session-level snapshot has not filled the gap yet. A step aggregate that could
not be reconciled at a terminal (no `session.get`, an empty answer, or a
timeout) is also `partial`, even when every individual snapshot was complete.
The flag is historical/conservative: a later complete per-message snapshot for
the same message does not clear it — only a complete session-level snapshot
does. A
missing `cache.read` is tracked separately (the cold rule) and is not part of
`partial`. The transition `source: "steps"` → `"session"` can happen exactly
through such a terminal completion. It costs no extra LLM calls.

Per-message snapshots are cumulative: the guard keeps a component-wise maximum
per message key and adds only the growth. A redelivery never double counts, a
late smaller snapshot never subtracts, and mixing V1 and V2 for one id does not
double count. `cacheHitRate` is the cache read share of the prompt tokens,
including cold-miss steps; `cacheHitRateWarm` is the same share over steps that
are not classified as cold misses (`0` when no warm prompt tokens are observed).
`cacheHitRateWarm` is computed from per-message step snapshots and falls back to
the lifetime `cacheHitRate` when that breakdown is unavailable — a cumulative
`source: "session"` snapshot, an empty message window, an evicted window, or a
truncated persisted message window (a reload keeps only the newest 64 message
snapshots and marks the window truncated) — because the cold split is unknown.
Legacy persisted documents without the truncation flag read as untruncated
(exact for ≤64 messages; >64 cannot be detected).
`effectiveUsdPerM` is the cost per 1M total tokens. Rates are always finite or
`0`; sums saturate at `Number.MAX_SAFE_INTEGER`.

`coldMisses` is cold-miss diagnostics: `count`, `inputTokens`, `costUsd`.
`fresh = input + cache.write`, `prompt = input + cache.read + cache.write`.
A cold miss requires a finite `cache.read` (**no** `tokens.cache` → no cold
miss), `fresh >= coldMissInputTokens` (default 130k), `cache.read <=
coldMissCacheTokens` (20k) and `prompt >= coldMissPromptTokens` (150k).
`coldMisses.inputTokens` sums `fresh`. The 130k floor is the effective minimum:
with a ≥150k prompt and ≤20k cache read, lower fresh tokens are unreachable.
The threshold is a heuristic and the metric is diagnostic, not a verdict.
`limits.costGuard` mirrors the effective config.

## Session Hygiene

The plugin implements the [`session-discipline.md`](./session-discipline.md)
protocol: a session is one slice, the soft prompt budget is ≤150k tokens, the
hard stop is 200k, at most one lossy compaction; a handoff compaction continues
the same session, tool output goes to a file, and a
slice ends with a handoff.

The runtime layout is internal: `lib/session-budget.ts` is the only public entry
point (barrel); `session-budget-contract.ts`, `session-budget-store.ts`,
`session-budget-hooks.ts` and `session-budget-compaction.ts` are internal
modules, and deep imports from them are not part of the contract.

The runtime part is four hooks (`session.context`, `session.compaction`,
`tool.execute.after`, and the opt-in `tool.execute.before` for `block`/`handoff`)
plus a compaction-event subscription:

- `session.context` — estimates the prompt (`system + messages + input.tools`,
  when the tools record has the declared object shape; an unknown shape is left
  out and marks `estimatePartial`) and, when it crosses a budget level, adds one
  short reminder. Dynamic notes are appended as **one merged metadata-marked
  (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"`
  message on `messages`** (one text part per note; same-request hooks merge
  into it), leaving `system`, tools and history untouched for prefix caching.
  When appending, the last persisted message before the notes is cloned with an
  ephemeral `CacheHint` on its last text part (or last content part when there
  is no text part), so inline-hint providers anchor one of the four host
  auto-cache breakpoints (`tools` + first/last `system` + tail) on the persisted
  conversation prefix instead of the transient note; a message that already has
  a cache hint is left unchanged. Only a legacy host without a `messages` array
  falls back to a `system` part (no metadata, no cache hint). The reminder is
  injected **once, when a new level is crossed**, not on every request; within a
  level the text is stable. Reaching `hardPromptTokens` (default 200k) sets `budgetStop=true`
  and adds one hard note: stop collecting, write handoff/state; with
  `compactionTransfer: "handoff"` the next compaction transfers it into this same
  session, otherwise lossy/new session. `budgetStop` stays sticky until a
  confirmed handoff compaction clears the prompt-budget stop; a new context
  growth after the reset arms the note again.
  `sessionGuard.hardStopMode` decides whether tools stay usable (see
  below). At the first soft-band crossing the guard also asks the host for one
  compaction when `autoCompact` is on (off by default) and
  `ctx.session.compact` exists; the reminder is still delivered because
  compaction is asynchronous and lossy. A
  missing API leaves the note path only — the plugin never emulates compaction
  and makes no LLM call of its own.
- compaction events — the `session.compaction` hook is registered on **every** host:
  it counts attempts (`compactionAttempts`) and sends a tentative note to the
  nearest request; the note names no compaction number and claims no limit. Only
  `session.compaction.ended` confirms a compaction (deduplicated by `event.id` or
  the durable position) and raises a confirmed note with the number and the limit;
  `session.compaction.failed` increments `compactionFailures`, drops the tentative
  note and keeps a confirmed note that is still waiting for delivery. If the event
  stream ends or throws, `guard.eventLive` turns `false`,
  `guard.compactionSource` becomes `hook` and `guard.streamFailures` becomes `1`
  (the per-session `errors` stays `0` — this is neither a hook nor a terminal
  `session.get`); the hook keeps counting attempts, but no
  confirmed compaction and no false "limit reached" is invented on that path.
- `tool.execute.after` — for `shell`, `bash`, `webfetch`, `grep` and `websearch`
  by default (configurable exact names and trailing-`*` prefixes such as
  `browse_*` or `mcp.*`) it caps output over `maxChars`: the full text goes to a
  private per-instance root
  `os.tmpdir()/opencode-tool-output-<pid>-<random>/` (POSIX 0700 for the root and
  the session directory, 0600 for the file). Windows ignores mode (measured:
  0666), so privacy there rests on the ACL of `os.tmpdir()` and is not checked by
  code; **temp files may contain full tool output, including workspace secrets**,
  and are deleted on unload or by the setup sweep. The model gets a head and the
  path; the root is created with `mkdtemp` at plugin setup, so a pre-created
  `opencode-tool-output` directory or junction is never used; on POSIX the root
  must belong to the current uid with no group/other access, otherwise the guard
  disables itself with a warning (fail-open: results are untouched). The PID in
  the prefix lets setup sweep other `opencode-tool-output-*` roots older than
  `toolOutputGuard.tempRootMaxAgeHours` (default **24**; `0` disables): the
  current root, roots registered by a live plugin instance of the same process
  (independent locations get independent instances, so the PID alone cannot tell
  them apart), roots whose PID belongs to another live process, fresh roots and
  symlinks/junctions (checked with `lstat`, never followed) are kept. Cleanup
  unregisters the root; a root that carries this process's PID but is neither
  current nor registered is a leftover of an earlier instance and follows the
  age rule, so it cannot survive every sweep. A sweep or cleanup failure is
  a warning, never a setup failure; a root left by a failed cleanup is removed by
  the next sweep. Session directories (`s-<uuid>`) and files
  (`c-<uuid>.txt`, written with `wx`) are random, and each `realpath` is proven
  inside the root. The root is removed when the plugin unloads (best effort). A
  lone surrogate is normalized once (U+FFFD), so the file, the head and the
  counters describe the same string. Residual risk accepted: a same-user attacker
  can still swap a session directory between `realpath` and `writeFile` (Node has
  no `openat`). If `TMPDIR` points inside the workspace, the files land there
  instead. `read`, `write`, `edit`, `execute`, `subagent` and the kit's own tools
  are not capped, and a kit tool named without its namespace (`session_stats`) is
  refused in the config with a warning. A protected tool (or a pattern that would
  match one, such as `read*`) is refused by the parser and re-checked at runtime,
  so a hand-built config cannot cap it either. The same hook counts the whole
  completed output of every tool for the session budget and the per-tool metrics,
  and queues the advisory/read-back notes described below.

**Hard slice budget.** `sessionGuard.hardPromptTokens` (default **200k**; `0`
disables it) sets `counters.budgetStop=true` when
`estimateTokens(system + messages + tools) >= threshold` and queues one
transient tail system note for the next request. `sessionGuard.scope` (default `"slice"`) decides what
the threshold measures: `"slice"` sums `promptTokensLast` over the root session
and every descendant known to the session index (fed by `session.created`
events, at most 64 members per aggregation), so the hard note and the
`block`/`handoff` refusal apply to **any** member of that slice; `"session"`
keeps the per-session estimate. Without a wired session tree the guard falls
back to per-session accounting. The index is not a live session listing:
sessions created before this plugin instance loaded, and a host that never
reports `session.created` with `parentID`, are absent, so a slice may equal one
session — this is `not_verified` on a live host. `sessionGuard.hardStopMode`
picks the behaviour:

- `"note"` (default, v0.9 behaviour) — the note says "stop collecting, write
  handoff/state, return the result; do not start new tool cycles". Tools are not
  blocked, history is not cut, no compaction is triggered.
- `"block"` — the same note plus a registered `tool.execute.before`: while
  `budgetStop` is true (or the configured cold-miss limit is reached), expensive
  calls are refused. A confirmed handoff compaction clears only the
  prompt-budget stop; the cold-miss/cost stop is a separate cumulative signal
  and remains, so `block`/`handoff` may keep blocking: `shell`, `bash`, `read`, `execute`, `subagent`, any other
  tool that carries a path-like input (treated as write-like: the path must be an
  artifact), and MCP/browse tools (`mcp*`, `browse*`, and names
  starting with a configured MCP server prefix such as `context7_`). Allowed:
  `orch_uni.*` (including the flat `orch_uni_*` alias), `question`, and writes to
  artifact paths — `reports/**`, `docs/planning/**/*.md`, artifact files inside an
  `audit-*` directory, and root-level `case-*`, `risks-*`, `handoff-*`,
  `decisions-*`, `state.md`. The path decision reuses the write guard's rules, so
  the hard stop and the edit contract cannot disagree; a path-bearing write is
  also checked on disk with the same **bounded realpath** containment, so
  `reports/link -> src` is refused even though its lexical path is an artifact
  (a realpath timeout denies and is counted). `apply_patch` is always
  refused: its destination lives inside the patch text and cannot be inspected;
  the handoff goes through `write`. The location is the
  session's **current** directory, read through a bounded `session.get` for a
  path-bearing write after the stop (a relative or absolute path; the write
  guard's moved-session rule), so a moved session can hand off in its new
  location. A missing or
  timed-out lookup falls back to the setup location with one warning; an absolute
  path inside the fallback location is then decided by the write guard's own
  contract (`reports/**` and a root `state.md` stay writable even when the
  fallback path contains `src`, while `src/reports/x` is refused), and a path
  outside it by artifact **shape**: the first root decides as in `decideEdit`
  (`reports/` allows, `docs/planning/*.md` allows, any source root refuses even
  when `reports` follows), and below no root only a
  `case-*`/`risks-*`/`handoff-*`/`decisions-*`/`state.md` file inside an
  `audit-*` directory is allowed (`audit-notes.md` and `audit-1/x.md` are not
  artifacts). Windows trailing dots/spaces are folded (`src./reports/x` is a
  source path), while `.. ` is not a parent link. Allowed degraded paths are
  counted in `hardStopUnknown` (fail-open); a non-artifact absolute path, a bare
  artifact file outside the fallback root (`src/state.md`) and any exact `..`
  segment stay refused. A write-like
  call whose destination cannot be determined at all is **allowed fail-open** and
  counted in `hardStopUnknown` — never silently blocked.
- `"handoff"` — `block` with a stronger note ("close the slice now: handoff/state,
  pin decisions and risks; do not start new cycles"). The refusal text names the
  mode.

The note is one-shot per stop: without a reset it never repeats; after a
confirmed handoff compaction (prompt-budget reset) a new context growth queues it
again. If the tail-message push fails (a frozen/foreign `messages` array),
pending is kept and retried on the next context, while `budgetStop` is already
`true`. "Until the slice is
closed" for `block`/`handoff` means the prompt-budget stop until a confirmed
handoff reset; the cold-miss stop is not cleared by that reset. `blockedTools` counts
refused calls. With `sessionGuard.enabled: false` the hard note and `budgetStop`
do not fire and no before-hook is registered. `hardPromptTokens <
promptTokensSoft` is allowed: the hard note may arrive before the soft one. A
host without `tool.execute.before` (or whose registration fails) keeps the note
and reports `limits.hardStopEnforced: false` with one warning: the note then says
that this host cannot block tools (never "tools are blocked"), and the mode never
silently pretends to block. The refusal is an ordinary hook error, so it is the
host that aborts the call; the guard still writes the block/unknown counters and
stays fail-open on its own errors.

**Session output budget, advisories and read-backs.**
`toolOutputGuard.maxCharsPerSession` (default **2,000,000**; `0` disables)
counts every completed tool result — capped, protected or untouched — in full
before caps and queues one transient tail system note on the next request when
the cumulative `toolOutputChars >= maxCharsPerSession`. `toolOutputGuard.sessionMode` (default
`"note"`) picks the behaviour: `note` only reminds; `stop` also arms the same
`tool.execute.before` policy as the hard stop, so `shell`, `read`, `execute`,
`subagent`, MCP/browse and non-artifact writes are refused while `orch_uni.*`,
`question` and artifact writes stay available for a handoff. `sessionOutputStop`
is sticky, `sessionOutputBlocked` counts the refusals (they also increment
`blockedTools`), and `limits.sessionOutputStopEnforced` says whether this host
could register the hook; without it the mode degrades to the note. The default
`note` mode leaves every tool call allowed and emits one advisory note once the
session total is crossed; roots and children have separate session budgets. The
note is one-shot per session: `sessionOutputNoteWarned` and
`pendingSessionOutputNote` are persisted, so the flag survives a plugin reload
and a reload above the threshold cannot re-queue the note. A pending note is
delivered only while the session-output budget is configured
(`maxCharsPerSession > 0`); if a reload restores `pendingSessionOutputNote`
with the budget disabled, the pending latch is cleared instead of delivering a
zero-limit note (`sessionOutputStop` stays sticky).

`toolOutputGuard.advisoryChars` (default **50 000**, `0` off) covers the protected
tools `read`, `execute` and `subagent`: an output above the threshold queues one
advisory note per tool per session ("use limit/offset or a narrower target") and
increments `toolOutputAdvisories` / `toolOutputAdvisoryByTool`. Their contract is
never changed and the output is never capped. `toolOutputGuard.tools` accepts
exact names (normalized: namespace stripped, lower-case) and trailing-`*`
prefixes (`browse_*`, `mcp.*`, `server_*`); a `*` anywhere but the end is
rejected, and a pattern that resolves to a protected or kit tool (`read*`,
`orch_uni.*`) is refused with a warning. The defaults remain `shell`, `bash`,
`webfetch`, `grep`, `websearch`; `browse_*` and MCP tools are opt-in through the
config. This is a v0.10.0 minor change: `grep`/`websearch` now share the 20k
per-call cap with `shell`/`bash`/`webfetch`, `sessionMode` stays `"note"` and the
advisory is note-only (default 50k) unless configured; the session budget default
is 2,000,000 chars (one advisory note, `0` disables). When a tool result is capped, its path is remembered (bounded, 128 newest
per session); if a later `read` opens that path, `stubReads` /
`stubReadByTool` grow and one note says the full output was read back. Detection
needs the tool input path in the after-hook payload: without it the guard does
nothing (fail-open, `not_verified` — no path is invented). All of these notes and
counters are fail-open: a metric or note error increments `errors` and leaves the
tool result untouched. The per-tool breakdown, advisory one-shots, the 128-path
window and the other instance-scoped note flags are instance-scoped: a plugin
reload starts them from zero. The cumulative `toolOutputChars`, the sticky
`sessionOutputStop` (plus `sessionOutputBlocked`, `toolOutputAdvisories`,
`stubReads`) and the session-output note's one-shot flags
(`sessionOutputNoteWarned`/`pendingSessionOutputNote`) are persisted with the
session document and survive a reload: the note fires once per session, and a
reload above the threshold cannot re-queue it (a note queued before the reload
is delivered once on the next request). A legacy `v1` document marks the
counters `partial` because that subset is absent.

**Auto-compaction.** `sessionGuard.autoCompact` (default `false`, opt-in)
requests one host compaction via `ctx.session.compact({ sessionID })` when the
first soft band is crossed, unless `maxCompactions` is already reached. The
request is asynchronous: the reminder still goes out, `compactionRequests`
records it, and `limits.autoCompact.available` says whether the host API
existed. The default keeps the v0.9 behaviour: the reminder is the only action.
`true` enables the request; a missing API still leaves the note path. A failing
request increments `errors` and emits a warning; it never fails the context
hook.

**Handoff compaction.** `sessionGuard.compactionTransfer` (default `"handoff"`)
— the `session.compaction` hook looks for fresh `handoff-*.md`/`state.md` in
`docs/planning`, the session root and at most 32 `audit-*` directories (one
search rule for all three places; `state.md` is accepted in `audit-*` too).
The **globally newest** file by `mtime` across all locations wins: there is no
per-location priority. Freshness is
`mtime >= baseline - 5 s`, where the baseline is the last confirmed compaction
(`lastCompactionAt`) or the first touch (`firstSeenAt`). Handoff and state are
selected independently; the handoff is preferred. The scan is bounded (at most
512 `lstat` probes plus up to 128 `lstat` calls when reading candidates, 64 per
slot); hitting the bound keeps the native fallback without guessing. Files are
read bounded (at most 200 KB per file), the summary is capped at 20k chars and
truncated with an explicit marker; the note names the file that was actually cut
(source-level or `state.md`, not always the handoff). `docs/planning` is read
as-is: a junction/symlink follows outside, so read-side containment is not
guaranteed — the workspace is trusted. On a hit the hook writes
`event.result = { summary, metadata: { source: "orch_uni.handoff", handoff, state? } }`;
the host applies the summary and skips the model call.
`session.compaction.ended` confirms the handoff **only with its own pending
result** (this instance wrote the summary) and no `data.tokens`/`data.cost`
(the "model did not run" gate). A top-level
`metadata.source = "orch_uni.handoff"` without a local pending is not proof and
is never injected into the note: such an event stays native/lossy (fail-closed,
the 0.12.0 behaviour). On confirmation `handoffCompactions` and
`lastCompactionAt` grow, `compactions` and the lossy limit do not move, and the
sticky **prompt-budget** stop (`budgetStop`, `hardStopWarned`,
`pendingHardStop`) is cleared — the fresh context continues the same slice in
the same session (including `hardStopMode: "block"|"handoff"`). A cold-miss/cost
stop is a separate cumulative signal: the handoff reset does not clear it, so
`block`/`handoff` may keep refusing tools. The same holds for a re-armed
prompt-budget stop and the session-output stop: when at least one of them really
blocks (the `tool.execute.before` hook is active), the handoff note does not
promise a same-session continuation and advises closing the slice or starting a
new session. In `note` mode (no before-hook) the note never claims that tools
are blocked. If a pending exists but
`data.tokens`/`data.cost` are present, the model did run: the compaction counts
as lossy (`compactions++`, the limit is spent), the pending is dropped, no note
is queued, and the fact is journaled as `handoffMismatch: true`. The next
`session.context` gets one in-memory note per stop with the relative path and
size; after a reset a new context growth arms the note again; a reload loses the
one-shot (the host already applied the compaction). The location comes from a
bounded `session.get`; an unknown location or a failed lookup keeps the native
fallback without guessing. No fresh file means a native compaction and the
current `maxCompactions`; `maxCompactions: 0` disables only the lossy limit.
`"native"` restores the 0.11.1 behaviour. `handoffCompactions` and the baselines
are instance-scoped: a reload resets them, so an old handoff may become stale
and fall back to native (fail-closed); on Windows mtime has a 5 s tolerance.
With several plugin instances on one location, only the instance that owns the
pending credits the handoff; the others see an ended event without their own
pending (a top-level tag is not trusted) and classify it as lossy (fail-closed),
so the persisted lossy count may
be over-counted. The supported mode is one instance per location; cross-process
lossy counters are best-effort. If the model window is
smaller than 150k tokens, set `promptTokensSoft` below the host auto-compaction
threshold; otherwise the first compaction may run before a fresh handoff exists
and fall back to native. The host applying `result` is confirmed by the `@opencode/plugin` 2.0.28 types,
docs and a live smoke on OpenCode 2.5.1 (the summary was applied verbatim);
other 2.x hosts were not checked.

**Persisted counters.** `budgetStop`, `hardStopWarned`, `pendingHardStop`,
`compactions`, `compactionAttempts`, `compactionRequests`, the auto-compaction
flag, blocked/unknown counters, the session-output subset
(`sessionOutputStop`, `sessionOutputNoteWarned`, `pendingSessionOutputNote`,
`toolOutputChars`, `sessionOutputBlocked`, `toolOutputAdvisories`, `stubReads`)
and the usage aggregate (with the last 64
message snapshots for reload deduplication) are stored per session (document
`v2`; a `v1` document still loads but marks the output subset `partial`). A
repeat setup or a
later process merges the document with max/OR — a reload cannot reset
`budgetStop` or `sessionOutputStop`, re-queue the one-shot session-output note,
nor double count a repeated message. The session-output subset (including the
note flags) merges unconditionally by max/OR, not gated by `budgetEpoch`; a
handoff reset clears only the prompt-budget stop flags. The
hard-stop flag triple is the exception: it is stored with `budgetEpoch`; a
document with a **higher** epoch wins outright (a reset after a confirmed
handoff compaction survives a reload), equal epochs merge with OR, and an older
document cannot resurrect a cleared flag. The snapshot window is bounded:
a redelivery older than the last 64 messages can be counted again after a reload
(fail-open in the direction of counting). The same document is removed by
`session.deleted`; a storage error disables persistence with one warning and
marks reports `partial`. This is separate from the event journal and stores no
prompt text.

`maxCompactions: 0` disables the lossy-compaction limit. `guard.toolOutputEnabled` is
`true` only when the private root was created **and** the effective tool list is
non-empty; `guard.toolOutputTools` is that list, and `guard.unkeyedCalls` counts
hook calls without a non-empty `sessionID` (they are dropped, not merged into an
empty bucket). An empty `tools` list disables the cap with a warning. The guard is
fail-open: a hook error neither breaks the request nor corrupts the result. Either
part can be disabled with its `enabled` flag:

```jsonc
{
  "plugins": [
    {
      "package": "opencode-orchestrator-uni",
      "options": {
        "sessionGuard": {
          "enabled": true,
          "promptTokensSoft": 150000,
          "hardPromptTokens": 200000,
          "maxCompactions": 1,
          "compactionTransfer": "handoff",
          "hardStopMode": "note",
          "scope": "slice",
          "autoCompact": false
        },
        "toolOutputGuard": {
          "enabled": true,
          "maxChars": 20000,
          "headChars": 4000,
          "maxCharsPerSession": 2000000,
          "sessionMode": "note",
          "advisoryChars": 50000,
          "tools": ["shell", "bash", "webfetch", "grep", "websearch"],
          "tempRootMaxAgeHours": 24
        },
        "auditBudget": {
          "enabled": true,
          "softToolCalls": 150,
          "agents": ["empiric", "invariant"],
          "includeHostAgents": false
        },
        "costGuard": {
          "enabled": true,
          "coldMissInputTokens": 130000,
          "coldMissCacheTokens": 20000,
          "coldMissPromptTokens": 150000,
          "maxColdMisses": 3,
          "maxColdCostUsd": 0.05
        },
        "sessionJournal": { "enabled": true, "maxEvents": 200, "maxAgeMs": 2592000000, "maxBytes": 262144 }
      }
    }
  ]
}
```

The **event journal** (`options.sessionJournal`) is a separate, fail-open
persistence of protocol facts: `reminder` (after a real note delivery, not a
system-prompt change),
`compaction` (confirmed or failed, after deduplication), `command` (a slash command
ran), `validation` (the validator returned) and `cost-note` (the one-shot
cold-cache note: `coldMisses`, `coldMissInputTokens`, `coldMissCostMicroUsd`). It
stores no prompt text, tool
arguments, paths or report bodies, keeps the newest `maxEvents` per session
(default 200) while `counts` survives eviction, prunes events older than
`maxAgeMs` (default 30 days) and documents above `maxBytes` (default 256 KiB),
and is removed on `session.deleted`. A read whose event list was pruned reports
`partial: true`; `counts` stays the all-time aggregate. The protocol guard clears
the journal on `session.deleted` as well, so the
cleanup does not depend on the session guard being enabled. A storage failure
produces one warning and turns journaling off for the instance; `flush()` on
unload is bounded (~2 s), so a storage whose promise never settles cannot hang
the unload. `session_stats.journal.available` then reads `false`. Set
`"sessionJournal": { "enabled": false }` to switch it off entirely; `maxAgeMs: 0`
or `maxBytes: 0` disables that bound.

Slice metrics — `tools.orch_uni.session_stats`; closing a slice — the `/handoff` command.

## Auditor Efficiency

Auditors are the most expensive part of the loop: a session that re-reads the same
file, re-runs the same command or widens the class beyond the brief spends tool
calls without adding findings. Two layers keep the median in check.

**Budget and stop rules (prompt).** `empiric` and `invariant` carry the same block:
start from the brief's check matrix (claims/invariants → how to check); everything
outside it is `not_verified`; one `tools.orch_uni.snapshot` per audit (the revision
comes from the brief — repeat snapshot only when the revision is missing or the
tree changed); cache results, batch independent commands and send long output to a
file (≤200 lines into context); do not expand the class/files beyond the matrix.
The soft budget is **150 tool calls**: on reaching it the auditor stops collecting,
fills in the SGR and puts uncovered items into `not_verified`. The root does the
same before the pair: one snapshot, the revision and the claim matrix go into both
prompts.

**Soft runtime budget.** `options.auditBudget` counts `tool.execute.after` events
for the configured agents and, at `softToolCalls` (default **150**), queues one
transient tail system note for the next context request: "stop collecting, mark `not_verified`,
submit the SGR". It is delivered once per session, needs no compaction and works
even with `sessionGuard.enabled = false`; it never blocks a tool call and never
changes the result shape. Configuration: `{ "enabled": true, "softToolCalls": 150,
"agents": ["empiric", "invariant"], "includeHostAgents": false }`; agent names accept
the legacy `audit-` prefix and the `-d` suffix. The default stays the audit pair;
`includeHostAgents: true` appends `general`, `explore` and `fix-runner` (or list
them explicitly in `agents`) so host work also gets the soft note — opt-in, never
a block. An empty list disables the budget with a warning; invalid values fall
back to the default with a warning.

**Cost and the cold cache.** `options.costGuard` (defaults: `{ "enabled": true,
"coldMissInputTokens": 130000, "coldMissCacheTokens": 20000,
"coldMissPromptTokens": 150000, "maxColdMisses": 3, "maxColdCostUsd": 0.05 }`)
classifies a cold miss by the rule above and, on reaching `maxColdMisses` or
`maxColdCostUsd`, queues one transient tail system note for the next `session.context`: "Cold
cache on a large prompt. Close the slice via handoff/state and start a new
session; do not replay the whole history." Before delivery the trigger is
re-checked against the current `coldMisses`: a cold→warm transition drops the
pending note without spending the one-shot, while a reached limit delivers the
current values. After delivery the note never repeats; `enabled: false` keeps
the metrics but disables the note; `0` in
`maxColdMisses`/`maxColdCostUsd` disables that trigger. Delivery is journaled as
`cost-note` (counts and cost only, no prompt text or paths). Tools are never
blocked.

**Cost policy (warning-only).** `options.costPolicy` warns at setup for kit agents
whose configured model uses variant `"max"` outside `maxVariantAgents`, and at
request time for **every** agent — including host agents such as `general` and
`explore` — whose final request model (`session.context.model`) uses `"max"` while
the agent is not allowlisted. Each agent is warned once per plugin instance;
`counters.costPolicyWarnings` counts the runtime warnings. The model is never
rewritten: the policy only writes a log line, so host configuration keeps the
model it asked for. Default:
`{ "enabled": true, "maxVariantAgents": ["orchestrator", "arbiter", "redteam"] }`.

**How to measure.** Per session, `tools.orch_uni.session_stats` returns
`counters.toolCalls`, `counters.requests`, `counters.toolCallsByTool`,
`counters.promptTokensMax` (plus `reminders` and per-tool capped outputs) and
`counters.usage` (`source`, `available`, `costUsd`, `tokens`, `cacheHitRate`,
`cacheHitRateWarm`, `effectiveUsdPerM`, `coldMisses`). `tools.orch_uni.validate_report` gives the
report's `valid` share and its findings. The target: a median of ≤150 tool calls
for `empiric`/`invariant` **without a drop in the valid share or the findings
count**. Compare cohorts from before and after the change (same project, same
slice type, at least a few sessions each) and report the median and the spread,
not a single run.

## Loop And Artifacts

`options.protocolGuard` adds a live loop metric and a root artifact gate. It
observes the write guard's edit evaluations (every agent, final effect) and the
event stream (`session.created`, root `session.idle`/`session.execution.*`).
Defaults: `{ enabled: true, requirePair: true, artifactWarnings: true,
maxArtifactEntries: 500 }`.

- Only roots whose agent is `orchestrator` are classified; `build`/`general`/
  `plan` roots are ignored. A root with no known agent, or a terminal event for
  a session with no observed `session.created`, is resolved through a bounded
  `session.get` first; if the agent stays unknown, the root is skipped
  (fail-open).
- The loop is `none` without an `empiric`/`invariant` child, `audit` with at
  least one, and `audit+fix` only when both auditors and a `fix-runner` created
  at or after the first auditor exist. A source write is an allowed edit that
  the write guard classifies as source (`decideEdit` → `deny`); denied edits,
  artifact edits and shell writes are not counted.
- Writes of the root and every descendant (by parent chain) are summed. The
  metric is journaled as `loop` and mirrored into session metadata under
  `orchestrator.uni`; only counters and booleans are stored, never paths.
- When a root turn ends with source writes but no `audit+fix` (strict by
  default; `requirePair: false` accepts `audit`), one warning is queued and
  injected into the root's **next context** as one merged metadata-marked
  (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"`
  message on `messages`, once per root (same-request notes merge into it; the
  `system` parts stay untouched for prefix caching and the last persisted
  message before the notes receives an ephemeral `CacheHint` so inline-hint
  providers keep the conversation prefix cached — a legacy host without
  `messages` falls back to a `system` part without metadata or cache hint). A
  condition that disappears before delivery is dropped.
- The artifact gate runs on a root idle/terminal when the root has writes or
  audit activity: it shallowly checks `handoff-*.md`/`state.md` in the location
  root, `docs/planning/` and the first 20 `audit-*` directories (the write guard
  counts them as artifact locations too), plus top-level `reports/*.md`. If none
  is found and `artifactWarnings` is on, the same next-context warning applies.
  Symlinks are skipped, absent directories count as empty, and a scan that hits
  `maxArtifactEntries` (or more than 20 `audit-*` directories) is marked
  truncated and never fabricates a warning.
- The session location is refreshed once per root terminal through a bounded
  `session.get` (fail-open): a session moved after setup is scanned in its
  current directory. A `session.deleted` event plants a tombstone — late
  terminal events for that id are ignored until a `session.created` for the same
  id — and clears the journal (independently of the session guard). A
  subscription that is not async-iterable is reported and turns the guard
  unavailable instead of leaving a fake live state. Cleanup aborts the stream
  and waits (bounded ~1 s) for a handler already in flight.
- Both scans are incremental. A `parentID → children` index fed by
  `session.created` (and by a later `session.get` that learns a parent) makes
  every loop classification visit only the root's children, not all known
  sessions. The write total of a root is maintained incrementally as well
  (`rootWrites`): a classification is one map lookup, and `diagnostics()` reports
  `writesRootScanEntries` = `0`. The artifact scan is cached per directory for 1 s with a directory
  mtime signature; an edit, a move or `session.deleted` invalidates the entry,
  and an out-of-band write changes the signature, so a cached "no artifacts"
  answer cannot hide a handoff that appeared before delivery. The cache also
  short-circuits the `audit-*` listing when the root already has both
  handoff/state files (three listings instead of 3 + N). `guard.diagnostics()`
  exposes `loopVisits`, `artifactScans`, `artifactCacheHits`, `childLinks`, the
  bounded map sizes and the eviction counters (`sessionsEvicted`,
  `rootsEvicted`, `artifactCacheEvicted`, `writesEntries`, `roots`,
  `rootWriteEntries`) for tests; `session_stats` does not expose paths. The maps
  are bounded (20 000 sessions and write entries, 2 000 root snapshots, 128
  artifact-cache directories), so a long-lived server cannot grow them without
  bound.
- `tools.orch_uni.session_stats` returns the latest snapshot as `protocol` (or
  `null` before the first root idle); the event journal keeps `loop` and
  `artifact` events.
- Limitations: sessions created before this plugin instance started are
  invisible; shell writes are invisible; metadata is best-effort (bounded
  `session.get`/`session.update` failures and timeouts are one warning and the
  journal stays); multiple `context` hooks on one live host are **not_verified**
  (the API returns a separate registration per call).

## Team Core

The Team core runs in `"team"` and `"full"` modes. A Team is the live session
tree of its root Session: the root is the lead, every indexed descendant is a
member (`tools.orch_uni.list_agents`). Team mode is a per-root selection saved
in the ledger (`tools.orch_uni.team_mode`, lead only), enabled by default for
new roots in these modes (`options.team.defaultEnabled: false` restores
opt-in); descendants follow the live root; while disabled every other Team tool
answers `TEAM_DISABLED`. The core adds no text to the kit's static agent
prompts, so the prefix cache stays stable; dynamic facts arrive in tool results
and peer messages, plus a short Team protocol note appended as the last
`system` text part of a `team`/`full` request (root and children) so it joins
the cached tools+system prefix and is paid once per session instead of on every
request. The note is static per locale/mode (no ids); it is skipped in `light`,
when Team is disabled for the root, or when the session's root agent is a
confirmed non-orchestrator agent (unknown/failing lookups fail open); a host
without a mutable `system` array gets the transient tail note instead. Team
tools plus that protocol are the coordination mechanism:
there is no automatic teammate spawning or task assignment — the root decides
whom to spawn and message; `send_message` pushes into the recipient's session
(steer; whether an idle recipient resumes is host-defined), so no
waiting/polling tool is needed; task and mode changes send no messages; member
names come from `list_agents`. Delivered peer messages carry a
`[Team message <id> from <name>]` header and the sender's text, with no
reply-instruction trailer. Live
checks in the repository: `tools/live-team-smoke.ts`,
`tools/live-team-peer-smoke.ts`, `tools/live-team-full-smoke.ts` and the
natural-prompt `tools/live-team-natural-smoke.ts` (`smoke:team:natural`); they
need an authenticated OpenCode CLI (exit code 2 = skipped).

The Desktop GUI part shows the same board in a read-only **Team tasks** panel
fed by the `getTeam` RPC: up to the first 100 tasks plus the total, with status,
owner, blockers, readiness, lease expiry, evidence, members (each carries
`name`, `sessionID`, `role`, `agent`, `current`, the live `active` flag,
`lastActiveAt` and `title` — the session title, empty when unavailable) and
coordination telemetry. Member activity is in-memory only:
working session events (`session.execution.started`, `session.step.started`,
`session.step.streamed`) set `active`; an explicit restart (`session.execution.started`)
or an inactive → active transition updates `lastActiveAt` monotonically and
moves the member to the front of the queue, while a repeated step of an
already active member is a no-op. Terminal/idle events
(`session.execution.succeeded`, `session.execution.failed`,
`session.execution.interrupted`, `session.idle`, `session.deleted`) clear
`active`; the tracked map is bounded (512 sessions, oldest evicted; cleared on
cleanup). `boardSnapshot` sorts members by `lastActiveAt` descending (stable
ties keep the original order); activity tracking never writes the ledger.
`available: false` means Team is not part of the active mode (for
example `light`), while `enabled: false` means Team mode is off for the root
(explicitly disabled or `options.team.defaultEnabled: false`; tasks and total
are not read then, counts, telemetry and members stay from the snapshot and the
panel shows the enable hint). An active Team layer without plugin storage
answers `team_error` (`team service is unavailable: plugin storage is missing`)
instead of a board. The panel opens with a `surface-1` summary card: a large completion percentage
(`completed / total` from the board counts), the Refresh button, a thin
segmented progress bar (completed `status-success`, in progress `accent`,
pending `status-warning`, deleted `surface-4`; one neutral `surface-3` track
when there are no tasks) and a color-dot legend with counts. Below it, two rows
of three pastel stat cards show Tasks, In progress, Pending, Completed, Members
and Working agents with muted labels, large semibold values and
`accent-subtle` / `status-info-bg` / `status-warning-bg` / `status-success-bg`
/ `surface-2` fills; Working uses `surface-2` when no member is active. A
`surface-1` Coordination card holds a 2×2 grid of telemetry tiles for
`Collisions`, `Reclaims`, `Wakes` and `Duplicates`: zero values use `surface-2`
with a green dot, non-zero values use danger/warning/info pastel fills and a
matching dot, and the Wakes tile adds `duplicate rate N%` when
`duplicateWakeRate` is a number. The `surface-1` tasks card shows `Tasks: N`
with an `In progress N` accent pill when tasks are in progress, a divider, and
rows sorted stably by status (`in_progress`, `pending`, `completed`)
with a status dot, id, subject (semibold for `in_progress`), owner or
`unassigned`, and a status pill (`in_progress` accent, `pending` warning,
`completed` success). Deleted tombstones never appear as task rows: `getTeam`
returns non-deleted tasks only (`tasks` and `total` exclude deleted while
`counts.deleted` still counts them), and deleted appears only in the
progress-bar segment and legend; the row tooltip carries the
description, owner, revision, write scopes, flags (`ready`, `lease expired`,
`evidence required`), blockers and evidence. The hover tooltip stays on list
rows. Clicking a task row opens the task card in place of the list: it shows a
Back button, status pill and id, the task title, the full subject and
description (selectable, in a bounded vertical scroll), four meta cards
(owner, revision, update time, flags), chip sections for `blockedBy`,
`writeScopes` and `evidence`, and returns to the list with `Back to tasks`.
The selected task id is in memory per panel session, survives live refreshes
of the board and resets to the list when the task disappears. An empty board
shows a centered `No tasks yet` plate in the tasks card. The members card shows
`Members: N` with a `Working agents: K` accent pill when any member is active
and rows with a round status badge, the session title (or the member name when
the title is unavailable), a muted `role · agent` caption, last activity
formatted locally as `DD.MM.YYYY HH:mm` (`—` when unknown) and an active
`working` accent pill or muted `queued` chip, sorted by `lastActiveAt`
descending. Both lists preview the first 10 rows; with more rows a
`Show N more` / `Collapse` ghost button expands or collapses the rest in
memory (no extra RPC). Clicking a member opens its session through the host
`Tabs.Open({ sessionId })` service (fail-open). Task counts keep counting
Team tasks only, never agents. The panel refreshes after successful mutating
Team tool calls through `rpc.orchestrator.uni.teamChanged`, on member
activity/order changes and on mode changes; it never mutates the ledger.

### Team tools

- `tools.orch_uni.team_mode` — read or set the per-root selection (`{ enabled }`,
  lead only; enabled by default for new roots in team/full modes,
  `options.team.defaultEnabled: false` restores opt-in).
- `tools.orch_uni.team_task_create`, `tools.orch_uni.team_task_list`,
  `tools.orch_uni.team_task_get`, `tools.orch_uni.team_task_update` — the shared
  compare-and-set task board. Tasks are whole snapshots with a monotonic
  `revision` (`task-<n>`), status `pending | in_progress | completed | deleted`,
  `ownerId` + immutable `ownerName`, `blockedBy` (DAG), advisory normalized
  `writeScopes`, `evidenceRequired`, `evidence`, `leaseUntil` and `generation`.
  Update actions: `claim`, `release`, `renew`, `complete`, `reopen`, `edit`,
  `set_dependencies`, `reassign` (lead only), `delete`. Internal bookkeeping
  mirrors (`origin` set / `auto-*` ids) are hidden from list/total, answer
  `TEAM_TASK_NOT_FOUND` on get/update and never appear in stats or the board.
- `tools.orch_uni.send_message`, `tools.orch_uni.list_agents`,
  `tools.orch_uni.interrupt_agent` — the peer inbox and tree control.
  `send_message` delivers push-style (host `session.synthetic`, fallback
  `session.prompt`, `delivery: "steer"`): `queued` → `accepted` means delivered
  (final) or `failed`; there is no wait/polling tool. It is idempotent by
  `request_id` scoped to
  `(fromId, toId, request_id)`: the key lives in a persistent bounded registry
  in the ledger state (`requests`, FIFO cap 2048 of compact tombstones with a
  SHA-256 `textHash` instead of the message text), independent of message
  retention (`maxMessagesKept`), so it survives message eviction and
  checkpoint/restart. Same key and text returns the recorded message
  (`deduplicated: true`); different text answers `TEAM_REQUEST_CONFLICT`. When
  the recorded message is `accepted` or `read`, the retry returns the snapshot
  with `delivered: true` without resending; when it is `failed` (`delivered:
  false` on the first attempt) and still retained, retrying the SAME
  `request_id` and text re-runs delivery for that message — success moves
  `failed → accepted` (`delivered: true`), another failure keeps `failed` with
  the updated error (`delivered: false`). A `queued` message found on retry is
  delivered like `failed`; an orphan queued message older than 30 s without
  finalization is auto-failed on the next send transaction (freeing its
  pending slot) and a sender retry with the same `request_id` re-delivers it while
  its failed snapshot is retained; after retention eviction the same retry
  answers `deduplicated: true`, `delivered: false`, `evicted: true` without
  delivery. If the recorded snapshot
  was evicted from retention, the registry still answers without a new message
  or delivery (`deduplicated: true`, `evicted: true`; the returned message is
  a tombstone with an empty `text`; `delivered` mirrors the recorded state —
  `true` for `accepted`/`read`, `false` for `failed`/`queued`). A delivery timeout (default
  5 s) marks the message `failed` with `maybeDelivered: true` (delivery status
  uncertain); retries of that `request_id` never resend it (at-most-once) and
  only report the recorded failed state (`delivered: false`). Retries of one
  `request_id` are serialized in process, so concurrent or repeated retries
  deliver the message at most once; a successful delivery is remembered in
  process (bounded FIFO cap of 2048 delivered ids, cleared after a successful
  finalization): if finalization then fails (`TEAM_UNCONFIRMED`,
  `TEAM_FENCED`, storage error), the retry only re-runs finalization
  (`failed`/`queued` → `accepted`) and never delivers again. An abort after the
  queue commit or after delivery started still delivers and finalizes the
  message (`accepted`/`failed`), never leaving an orphan `queued` or a
  delivered `failed`; a retry checks the writer fence before any delivery side
  effect (a foreign live writer answers `TEAM_FENCED` with no session
  delivery). If finalization finds the snapshot already evicted, the answer is
  `delivered: false` with `evicted: true` (never `delivered: true` with a
  `failed`/`queued` snapshot). `read` is a legacy state (decode and terminal
  guard only; new deliveries finalize `accepted` and never create `read`); a
  late finalization keeps `read` without bumping its revision. The at-most-once guarantee is in-process
  best-effort: after a restart the in-process delivery memory is empty, and
  both the request registry (2048 request keys) and the delivery memory (FIFO
  2048 ids) are bounded; after registry eviction a request key behaves like a
  new one, and after a restart a `failed`/`queued` message (except a
  `maybeDelivered` one) may be delivered again on retry. Send one final report
  per task (protocol discipline; a repeat with a new `request_id` is delivered
  and counted in `duplicateWakes`); on error, `TEAM_FENCED` or timeout retry
  the SAME `request_id` and text; never resend the same report with a new
  `request_id`. `send_message` answers typed codes `TEAM_DISABLED|TEAM_FENCED|
  TEAM_INVALID_ARGUMENT|TEAM_NOT_FOUND|TEAM_REQUEST_CONFLICT|TEAM_MESSAGE_LIMIT|
  TEAM_UNAVAILABLE|TEAM_TIMEOUT|TEAM_UNCONFIRMED`; `text` is schema-limited to
  `maxLength: 65536` and oversized raw input is rejected before trimming and
  UTF-8 encoding. Delivery is push-only into the recipient session (`accepted`
  is final; an in-flight `queued` message is not delivered yet; the sender's
  retry heals an orphan queued/failed message only while its snapshot is
  retained — after retention eviction the same retry answers `deduplicated:
  true`, `delivered: false`, `evicted: true` without delivery).
  `interrupt_agent` is ancestor-only (self, siblings and unrelated sessions
  answer `TEAM_FORBIDDEN`).
- `tools.orch_uni.team_stats` — read-only coordination telemetry of the
  caller's root derived from the ledger: task counts by status and
  `{ claimCollisions, staleLeaseReclaims, wakes, duplicateWakes,
  duplicateWakeRate }`. Task counts include explicit tasks only (bookkeeping
  mirrors are excluded). Works while Team mode is off.

Task rules: every mutation requires `expected_revision` (a stale value answers
`TEAM_TASK_STALE_REVISION` with `currentRevision`: re-read `team_task_get`; if
the task is already `completed`, do not repeat `complete` or resend the
report). Mechanics: mutations (`release`, `complete`, `reopen`, `edit`,
`set_dependencies`, `delete`) are allowed to the owner or the lead
(`ownerOrLead`); only the lead may reassign a task, and any member may claim a
ready `pending` task or reclaim an `in_progress` task whose lease expired (CAS,
  `generation + 1`). `complete` is owner-only: the tool refuses a lead's
  `complete` on a task claimed by another member with `TEAM_FORBIDDEN` (the
  task and its revision stay unchanged); the owner completes its task and the
  lead completes its own or unowned tasks; the lead reviews with
  `team_task_get`/`list_agents` (if needed, `reassign` or `release`). The lead
  also cannot `reassign` a member-claimed task to itself while the owner's
  lease is live (`TEAM_FORBIDDEN`); after the lease expires (a dead owner's
  lease expires by TTL) or after an explicit `release` to the pool it may
  reassign the task to itself and complete its own task. A blocked claim answers `TEAM_TASK_BLOCKED` with the unfinished
blockers; a cycle answers `TEAM_TASK_DEPENDENCY_CYCLE`; `maxTasks`
exhaustion answers `TEAM_TASK_LIMIT` (deleted tombstones do not count).
Overlapping `writeScopes` only produce advisory `writeScopeWarnings` — they
never block a claim and are not a lock or a sandbox. When the task or the policy
(`options.team.requireEvidence`, default `true` in `"full"`, `false` in
`"team"`) requires evidence, `complete` needs at least one reference matching
`snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` or `diff:<ref>`;
otherwise it answers `TEAM_EVIDENCE_REQUIRED`. The evidence gate is resolved
dynamically per root mode (`full` → true, `team` → false) unless an explicit
boolean `options.team.requireEvidence` wins; an invalid value warns
`options.team.requireEvidence: expected a boolean, got …, ignored; using the
mode default (full=true, team=false)` (not "using false") and is ignored, so
the warning always matches the actual gate. `TeamService.config.requireEvidence`
is only the static/team-mode fallback; runtime `limits.requireEvidence` comes
from the per-root `requireEvidenceFor` policy.

**Team task protocol (team/full).** In `team` and `full` modes the lead (root)
explicitly tracks every delegated workstream as a Team task: it creates the
task with `tools.orch_uni.team_task_create`, passes the returned `task_id` in
the child's `subagent` task and asks the child to claim → do the work →
complete → `send_message` to the lead; then the lead reviews with
`tools.orch_uni.list_agents` and `tools.orch_uni.team_task_list`. A member
(child): `tools.orch_uni.team_task_list`/`tools.orch_uni.team_task_get`,
`tools.orch_uni.team_task_update` action `claim`, do the work, `complete`
(`full` requires evidence on `complete`: `snapshot:<sha256>`,
`report:<schema>/v1`, `test:<name>` or `diff:<ref>`; `team` keeps it
optional), `send_message` to the lead (push delivery into the lead's session;
no waiting/polling). Task and mode changes send no messages. If Team tools
answer `TEAM_DISABLED`, Team mode is off; the lead can enable it with
`team_mode({enabled:true})`. Finish rule: the lead does not reply to a report
with an acknowledgement; a member concludes after `send_message` to the lead
and does not answer acknowledgements; exchange substantive updates only.
One final report per task (protocol discipline, not mechanically enforced; a
repeat with a new `request_id` is delivered and counted in `duplicateWakes`):
no acknowledgement, status, "cycle closed", repeat report or delivery summary —
neither in `send_message` nor in the reply to the user. The user reply states
only the work result and never Team internals
(task/message ids, revisions, `TEAM_FENCED`, `TEAM_TASK_STALE_REVISION`,
delivery, duplicates, cycle closed). Task mechanics enforce the rule: `complete`
is owner-only, and the lead never completes a member-claimed task
(`TEAM_FORBIDDEN`); the lead completes its own or unowned tasks, and cannot
`reassign` a member-claimed task to itself while the owner's lease is live
(`TEAM_FORBIDDEN`; after lease expiry or an explicit release it may). On `TEAM_TASK_STALE_REVISION` re-read
`team_task_get`; if the task is already `completed`, do not repeat `complete`
or resend the report. `send_message` retries reuse the SAME `request_id` and
text (the persistent request registry keyed by `(sender, recipient, id)` keeps
this answer across message eviction and restarts: if the first write landed it
returns `deduplicated: true`; when `delivered: false` and `message.state` is
`failed` and the snapshot is retained, the retry re-delivers it; a
`maybeDelivered` timeout result is never re-sent; an evicted snapshot answers
`deduplicated: true`, `delivered: false`, `evicted: true` without a new message;
accepted/read returns `deduplicated:
true` without resending); never resend the same report with a new `request_id`.
Member names come from `list_agents`. The protocol is also delivered as a
system-part note in `session.context` for root and child sessions (cached
prefix; transient tail fallback on legacy hosts; skipped in `light`, when Team
is disabled, or for non-orchestrator roots) and is stated compactly in the
orchestrator prompt. The lead
reviews the board with `tools.orch_uni.team_task_list`/
`tools.orch_uni.team_task_get` and keeps statuses current as ownership or state
changes. In `light` no Team tasks are required and no Team tools are available.
Explicit tasks are the audited work items; there is no automatic teammate
spawning or task assignment — Team tools plus this protocol only.

In addition, when Team mode is enabled the Team service event loop maintains
internal bookkeeping mirrors from host session events (not automatic task creation from
`subagent` calls by the orchestrator): a main mirror for the root
session only from `rpc.opencode.goal.changed` (the `/goal` plugin; root
`session.execution.started` creates no main task and root `session.renamed`
does not touch it) and one `auto-session-<n>` mirror per delegated child
session (`session.execution.started` creates it `in_progress` with the session
title or agent and renews it, `session.idle`/`session.execution.succeeded`
marks it `completed` unless the event's finite `created` timestamp is older
than the remembered `started.created` of that session — a reordered stale
event is ignored, and without timestamps on either side behavior is unchanged,
`session.renamed` updates its subject, `session.deleted` tombstones it).
`rpc.opencode.goal.changed` from the built-in `/goal` plugin mirrors the goal
objective and status into the main mirror only when the event comes from the
root session (`sessionID === root`; child session goal events are ignored):
`complete` → `completed`, `active` → `in_progress` (reopening a completed
task), `paused` leaves status and lease unchanged (and does not create a main
task when none exists), an objective edit updates subject and description, and
clearing the goal (`goal: null`) leaves the main in place. Once a main mirrors
a goal it is marked goal-linked and the flag is never reset. Only events are
observed, so a goal set before this plugin loaded is not read. Root-only
decisions (`/goal` mirroring) require a positively confirmed root: the session
must resolve through `session.get` and have no non-empty `parentID`; an
unresolvable session is ignored fail-open without writing a ledger. Bookkeeping
mirrors carry internal `origin` (`"main"` | `"session"`), `sessionID` and a
lenient `goalLinked` snapshot flag (decoded leniently, never exposed in tools
or the board), use the separate `auto-main-<n>`/`auto-session-<n>` id
namespace with their own `nextAutoNumber` counter and never consume `task-<n>`
(the first explicit task on a fresh root is `task-1` even after child starts or
a `/goal`); legacy ledgers with auto `task-<n>` ids decode and stay hidden,
and the next explicit task continues from the old number (`task-2`). They are
internal: hidden from `team_task_list` (and `total`), `team_task_get`/
`team_task_update` answer `TEAM_TASK_NOT_FOUND`, and `team_stats`/
`boardSnapshot`/`getTeam` tasks, total and counts exclude them (members stay).
They have `evidenceRequired: false`, are written directly to the ledger (no
evidence gate), never raise `TEAM_EVIDENCE_REQUIRED`, and manual completion is
impossible because they are hidden; explicit tasks remain the audited items
and stay gated in `full`. Activity heartbeats (`session.step.started|ended|failed`,
`session.execution.started`) are not root-only; `session.step.streamed` is
activity-only and never touches the ledger: they still renew a live lease
owned by that `sessionID` in an already existing ledger (a liveness signal by
session id), but never create a ledger and never resurrect an expired lease.

### Team state and durability

- One append-only ledger per root in plugin storage, key
  `orchestrator.uni/team-ledger/v1/<path-safe rootId>`; the document carries
  `seq`, the writer claim (`writerId`, `writerSeenAt`, `epoch`), an optional
  compaction `checkpoint` and the event suffix (`mode`, `task`, `message`
  snapshots). State is a projection rebuilt from the checkpoint and the suffix
  on every read, so a reload loses nothing; the projection includes the bounded
  `requests` registry (2048 compact request_id tombstones with `textHash`,
  independent of message
  retention).
- One writer per root per OS process: a process-scoped writer token
  (`globalThis`, shared by every plugin instance in one process) lets root
  heartbeat/auto-task writes and child mutations on the same root proceed
  without fencing each other. A foreign OS process (different token) seen
  within `writerTtlMs` rejects mutations with `TEAM_FENCED` after a bounded
  wait (`fenceWaitMs`, default 500 ms) for its claim window: the transaction re-reads and
  retries its plan when the window frees, and answers `TEAM_FENCED` while the
  claim stays live; once the claim is stale the next writer takes over and
  bumps `epoch`. A write that is not confirmed persisted answers
  `TEAM_UNCONFIRMED` ("read the board before retrying"); a corrupt or
  unsupported document answers `TEAM_STATE_CORRUPT`; every storage and session
  call is bounded (`TEAM_TIMEOUT`, `TEAM_ABORTED`).
- After a confirmed write the ledger re-reads the document once (bounded) and
  verifies `writerId`/`epoch`/`seq`; if another OS process overwrote it in
  between, the transaction answers `TEAM_FENCED` (`expectedSeq`/`actualSeq`,
  `expectedWriterId`/`actualWriterId`, `expectedEpoch`/`actualEpoch`) instead
  of a silent success, and the caller re-reads the board before retrying. A
  failed verification read is ignored (best-effort: the write itself was
  confirmed by `storage.set`), and a verification read that returns no
  document (`undefined`/`null`) is also treated as best-effort success (not
  `TEAM_FENCED`); there is still no cross-process CAS.
- Leases: `claim`, `reassign` and `renew` grant `leaseMs`; a step event
  (`session.step.started|ended|failed`, `session.execution.started`) renews an
  owned lease when less than half remains — `session.step.streamed` is
  activity-only and never transacts the ledger; only while the lease is still live (a heartbeat never
  resurrects an expired lease) and without incrementing `revision`, so a
  background heartbeat never invalidates the owner's next compare-and-set
  action. After expiry another member may claim the task on CAS.
  On terminal events the liveness check decides: a missing session (`session.get`
  says not found) or an outcome `failed`/`interrupted` releases the owned
  `in_progress` tasks back to `pending` (owner and lease cleared, generation
  kept); `session.deleted` releases directly. Tasks owned by a live, merely
  idle session are not released — the lease TTL is the backstop.
- Messages: `queued` (committed before delivery) → `accepted` (delivered to the
  target session with steer; final delivered state) or `failed` (with the
  error; a timeout also sets `maybeDelivered: true` and retries never resend
  it). `read` is a legacy state (decode and terminal guard only; new deliveries
  finalize `accepted` and never create `read`). Delivery uses the host `session.synthetic` API
  (fallback `session.prompt`) with `delivery: "steer"` and no `resume: false`,
  so whether an idle recipient resumes follows the host default (live resume
  behavior is host-defined and not asserted by unit tests; the durable message
  states are the contract). Per-recipient in-flight (`queued`) messages are
  capped by `maxPendingMessagesPerMember`; delivered `accepted` messages do not
  occupy a pending slot; retained snapshots by `maxMessagesKept`.
  Retention evicts the oldest terminal (`accepted`/`read`/`failed`) snapshots
  first and never drops a live `queued` snapshot silently, so the stored array
  may temporarily exceed `maxMessagesKept` while in-flight messages exist. The
  request_id registry (`requests`, FIFO cap 2048 of compact tombstones with a
  SHA-256 `textHash`, no message text) lives in this state beside the messages
  and is independent of the retention window. An orphan `queued` message older
  than 30 s without finalization is auto-failed on the next send transaction
  (`error` explains; its pending slot is freed), and a sender retry
  with the same `request_id` re-delivers it while its failed snapshot is
  retained, and after retention eviction answers `deduplicated: true`,
  `delivered: false`, `evicted: true` without delivery. Noise discipline
  (protocol): one final report per task, no acknowledgement/status/cycle-closed
  chatter, and no Team internals in the user reply; a repeat with a new
  `request_id` is still delivered and counted in `duplicateWakes`; retries
  reuse the same `request_id` and text.
- Telemetry: the ledger records durable metric events — `claim_collision` (a
  claim rejected on another member's live lease) and `stale_lease_reclaim` (a
  claim that succeeded on an expired lease) — projected into `counters`.
  `wakes` counts delivered messages (`accepted` or `read`); `duplicateWakes`
  counts delivered messages repeating the same sender, recipient and text of
  any earlier delivered message (accepted or legacy read — a repeat that
  slipped past `request_id`). `duplicateWakeRate = duplicateWakes
  / wakes` (null without wakes). After each
  committed mutation the block is mirrored into root session metadata under
  `orchestrator.uni.team` (bounded, fail-open, merged with existing metadata);
  the ledger stays authoritative and `tools.orch_uni.team_stats` reads it.
- Team options (`options.team`): `defaultEnabled` (default `true`; `false`
  restores per-root opt-in), `maxTasks`, `leaseMs`,
  `maxMessageBytes`, `maxPendingMessagesPerMember`, `maxMessagesKept`,
  `requireEvidence`, `writerTtlMs`, `maxLogEvents`.
  Invalid values warn with the option path and fall back to the default; an
  invalid `requireEvidence` under the dynamic policy is reported as ignored
  with the mode default (`full=true, team=false`).
- Task numbering: the projected state keeps `nextTaskNumber` for explicit
  `task-<n>` ids and `nextAutoNumber` for the bookkeeping `auto-main-<n>` /
  `auto-session-<n>` namespace; auto-id events advance only `nextAutoNumber`,
  `task-<n>` events advance only `nextTaskNumber`. Ledger decoding accepts both
  id shapes and checkpoints written before `nextAutoNumber` existed default it
  to 1; old auto tasks with `task-<n>` ids keep decoding and stay hidden by
  origin.

### Team limits

- One live writer per root: a second plugin instance is fenced until its
  `writerTtlMs` claim window expires, with a bounded wait (`fenceWaitMs`, default 500 ms)
  inside a transaction before `TEAM_FENCED`; instances in one OS process share
  the writer token and never fence each other. There is no cross-process lock
  beyond that fencing token; post-write verification catches a detected
  overwrite (`TEAM_FENCED`) but stays best-effort.
- A shared checkout: `writeScopes` are advisory; there is no worktree manager,
  no auto-merge and no filesystem lock.
- Membership is discovered from the shared session index (plus a bounded
  `session.get` parent walk for the caller's root): a descendant created before
  the plugin loaded is not listed by `list_agents` until it is indexed.
- Deleted tasks stay as tombstones; the ledger folds into a checkpoint above
  `maxLogEvents` events. Nothing is purged automatically.
- `maxTasks` caps explicit tasks (bookkeeping mirror creation is skipped once
  the ledger already holds `maxTasks` non-deleted tasks); hidden bookkeeping
  mirrors never appear in list/get/update/stats or the board.

## Models

Agent definitions carry no `model`; models are configured on the plugin entry in
`opencode.json(c)` in every mode (the kit agents are registered in `light`,
`team` and `full`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-orchestrator-uni",
      "options": {
        "mode": "full",
        // Default for every kit agent.
        "model": "deepseek/deepseek-flash",
        // Per-agent overrides (id -> string or expanded form).
        "agents": {
          "meta": "deepseek/deepseek-reasoner",
          "fix-runner": { "providerID": "anthropic", "model": "claude-sonnet-4-5", "variant": "high" }
        }
      }
    }
  ]
}
```

- `model` — default model for every kit agent; `agents.<id>` — per-agent override.
  Both accept `"provider/model[#variant]"` or `{ providerID, model, variant }`.
- Without model options, kit agents keep no model, so subagents inherit the
  session's model.
- Invalid values are ignored with a warning (`[orchestrator.uni] …`).
- Subagents run on their configured model; the primary `orchestrator` runs on the
  session's model, so a model set for `orchestrator` is informational for clients
  (as of OpenCode 2.0.28).
- An `agents` config entry or a local Markdown agent file that defines its own
  model still wins — configuration is applied after package plugins.
- `costPolicy` — warnings only: `{ "enabled": true, "maxVariantAgents":
  ["orchestrator", "arbiter", "redteam"] }`. If a kit agent's final model
  (`agents.<id>` or `model`) uses `variant: "max"` and the agent is not in the
  list, setup warns once per agent; the configuration is never overridden. An
  empty list allows `max` for nobody. Recommended matrix: `max` —
  `orchestrator`/`arbiter`/`redteam`; `default` —
  `empiric`/`invariant`/`meta`/`factcheck`/`fix-runner`/`context-lint`.
  `general`/`explore` are host agents outside the kit `costPolicy`: their model
  is configured on the host and is not checked by the warning.

## Locale

Agent definitions and process documents ship per locale — `agents/<locale>/`
and `docs/<locale>/`; currently `ru` and `en` (the English content is a
translation of the Russian originals). The kit picks one locale in this order:

1. `options.locale` (`"ru"` or `"en"`; full tags such as `"ru-RU"` are accepted);
2. auto-detection: `LC_ALL` / `LC_MESSAGES` / `LANG`, then the runtime's Intl
   locale (the OS setting);
3. the default: `en`.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-orchestrator-uni",
      "options": { "mode": "full", "locale": "ru", "model": "deepseek/deepseek-flash" }
    }
  ]
}
```

A requested locale that ships no content falls back to the default locale and is
reported with a warning in the plugin log. In every mode both locales register
the same agents under the same ids — switching the locale only changes the
language of the prompts, the process documents and the reference description.

## Precedence

Agent **definitions** are only filled in for ids that are not defined elsewhere: an
agent with the same id coming from your configuration — an `agents` config entry, or a
Markdown file under `~/.config/opencode/agents/` (or `.opencode/agents/`) — wins and the
plugin skips its definition. A **configured model** (see [Models](#models)) is still
applied to kit agents; a model defined by your own agent entry or file wins over it,
because configuration is applied after package plugins. The same skip-if-taken rule
applies to the `audit-kit` reference.

If you previously installed the kit by copying agent files into your config directory,
**remove those copies** after enabling the plugin, otherwise the stale copies keep
overriding the plugin-provided definitions.

## Notes

- One runtime dependency: [`gray-matter`](https://www.npmjs.com/package/gray-matter)
  for frontmatter parsing. OpenCode installs package plugin dependencies automatically.
- Plugin id: `orchestrator.uni`.
- The package loads directly from TypeScript: `exports["."]` and
  `exports["./server"]` both point at `index.ts`; `exports["./rpc"]` exposes the
  mode RPC contract and `exports["./gui-experimental"]` points at the Desktop
  GUI manifest `gui/plugin.toml`. There is no build step and no `dist/` (same
  pattern as `@opencode/plugin-figma`). Both server specifiers resolve to the
  same module; the singleton setup (location directory + plugin id) makes a
  double load harmless — the second caller shares the first registrations.
- Ships only the files listed in `package.json#files`: `index.ts`, `lib/`,
  `gui/`, `schemas/`, `agents/`, `docs/en`, `docs/ru`, `tools/diff-context.ts`,
  `README.md`, `README.ru.md`, `LICENSE`.

<p align="right">(<a href="../../README.md">back to README</a>)</p>
