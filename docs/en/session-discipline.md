# Session discipline: how to run development

This document defines the session protocol: where a session starts and ends, its
context budget, when to delegate, how to treat tool output, and what survives the
session. It complements `context-efficiency.md` (the instruction-file budget) and
`root-runbook.md` (the audit loop): those cover artifacts and verdicts, this one
covers keeping context small and decisions pinned.

## Why it matters

- Context is a consumable resource, not the project's memory. As input grows,
  quality degrades even on simple tasks (context rot); "it fits the window" does
  not mean "the model uses it".
- Compaction is a lossy summary. After it the agent remembers a paraphrase of
  decisions, not the decisions; a second compaction paraphrases a paraphrase.
- A measured long session: 13 253 turns, 19 compactions, the median prompt grew
  from 314k to 780k tokens. Almost all of that is re-sending history, not work.
  This is an internal measurement of a consumer project: the artifact is not
  attached to the repository, and the figures are not reproducible from it.

The protocol keeps the working state small and the decisions in files that
outlive the session.

## 1. A session is one slice

A session is one slice with a measurable DoD, not the whole project.

| Rule | Value |
| --- | --- |
| Estimated prompt budget | ≤ 150k tokens |
| Hard stop | 200k tokens (note, no tool block) |
| Compactions per slice | ≤ 1 lossy |
| Stop signal | the first lossy compaction |
| Required output | handoff + commit |

- At the first sign of approaching the budget, do not push on: write/refresh the
  handoff and commit. A fresh checkpoint → the handoff compaction continues this
  same session; a lossy compaction or no fresh handoff → the slice closes with a
  new session.
- At the hard threshold (`sessionGuard.hardPromptTokens`, default 200k) the plugin
  queues one note ("stop collecting, write handoff/state; with
  `compactionTransfer: "handoff"` the next compaction transfers it into this same
  session, otherwise lossy/new session") and
  sets `budgetStop`. With the default `hardStopMode: "note"` tools are not
  blocked and the history is not cut; opt-in `"block"`/`"handoff"` refuse
  expensive tools until the slice is closed or a confirmed handoff reset
  (artifact writes stay allowed). A
  confirmed handoff compaction clears the prompt-budget stop; the cold-miss/cost
  stop is a separate cumulative signal and remains. The note is one-shot per
  stop; after a reset a new context growth arms it again.
- A lossy compaction is a stop signal: the slice always closes afterwards because
  the summary has already lost details. A handoff compaction (the default,
  `compactionTransfer: "handoff"`) transfers a fresh handoff/state into the
  summary verbatim and does not spend the limit — the slice continues in this
  same session.
- Cut work by waves, gates or fix batches; a phase change (plan → implementation →
  acceptance) always starts a new session.

## 2. Role separation

- Investigation and verification ("find", "understand", "reproduce") go to
  subagents: they get a clean context and return 1–2k tokens of findings instead
  of a dump.
- Implementation goes to one writing subagent per workspace (the root does not edit code, docs or tests — only audit/session-state artifacts): related decisions must be made
  in one context (otherwise parallel agents diverge in style and contracts).
- Decisions, consolidation and acceptance belong to the root orchestrator.
- The audit loop is unchanged: re-audit resumes the same sessions; short audit
  sessions do not threaten the budget.

Rule of thumb: delegate **investigation** broadly, **implementation** narrowly,
keep **integration** centralized.

## 3. Tool batching

Every turn re-sends the whole prompt. One tool per turn multiplies the budget by
the number of small steps.

- ≥ 3 independent commands per turn, or one script instead of five to ten calls.
- Move long WSL commands into a wrapper script: a 250-character line in every turn
  costs more than a file read once.
- For file reads use `read` with `limit`/`offset`, not a full `cat`.
- Target metric: ≥ 2 tools per turn.

## 4. Tool output

- Anything over 20k chars goes to a file; context gets the head (4k) and the path.
  The guard does this automatically for `shell`, `bash`, `webfetch`, `grep` and
  `websearch`; `browse_*`/MCP tools are opt-in (`toolOutputGuard.tools` accepts
  trailing-`*` prefixes).
- Screenshots and binary attachments are files plus a path, never base64 in
  context.
- `execute` (Code Mode) is not capped by the guard: limit the result in the script
  itself — return a summary and a path, not hundreds of kilobytes of raw JSON.
  Above `toolOutputGuard.advisoryChars` (default 50k) `read`, `execute` and
  `subagent` get one advisory note per tool and session — the output itself is
  never changed.
- `read`, `write`, `edit` and the kit's own tools are not capped: they have their
  own contract, and losing content breaks the work.
- The **session output budget** (`toolOutputGuard.maxCharsPerSession`, default
  2,000,000 chars; `0` = off) counts every completed tool result in full before
  caps and queues one transient advisory note when the session total crosses the
  limit. The note is one-shot per session and its flag survives a plugin reload,
  so a reload above the threshold does not re-queue it. `sessionMode: "note"`
  (default) does not block; `"stop"` also refuses expensive tools until the
  slice is closed. Root and child sessions have separate budgets.
- Reading a cap file back into context is counted (`stubReads`): prefer
  `limit`/`offset` or the original tool with a filter.

## 5. State in files

- `handoff` — the required output of a slice (template below); default path
  `docs/planning/handoff-<YYYY-MM-DD>.md`, the project root when the directory
  does not exist. `/handoff` closes the slice and suggests starting the next
  slice in a new session from the handoff/state.
- `decisions` — decisions and reasons; one decision per entry; default path
  `docs/planning/decisions-<YYYY-MM-DD>.md`.
- `state` — branch, gates, open risks, the next three steps; refreshed before a
  new session; default path `docs/planning/state.md`.
- A fresh handoff/state is the payload of the next compaction: the guard writes
  its text as the summary instead of a lossy paraphrase. The file must be
  refreshed after the first touch of the session or the last compaction (mtime
  tolerance 5 s); otherwise the host compaction is lossy again and
  `maxCompactions` applies.
- A new session starts from `state` and the target SPEC section, not from a
  retelling of the previous session.

## 6. Models

- Default to the cheap model; the expensive one only for architecture decisions,
  reviews and dispute resolution.
- Document edits, reading and mechanical checks do not need an expensive model.
- Measurement: 223 turns of the expensive model cost $63, 104 turns of the cheap
  one cost $0.09. One model switch saves more than any prompt tweak. This is an
  internal measurement of a consumer project: the artifact is not attached to the
  repository, and the figures are not reproducible from it.

## 7. Metrics

| Metric | Target | Where |
| --- | --- | --- |
| Estimated prompt (median) | ≤ 150k | `tools.orch_uni.session_stats` |
| Compactions per slice | ≤ 1 | `tools.orch_uni.session_stats` |
| Tools per turn (`toolCalls/requests`, reported as `toolsPerTurn`) | ≥ 2 | `tools.orch_uni.session_stats` |
| Share of capped outputs among the tool's calls (`toolOutputsCappedByTool.shell / toolCallsByTool.shell`; likewise `bash`, `webfetch`, `grep`, `websearch`) | < 5% | `tools.orch_uni.session_stats` |
| Handoff at slice end | present | working tree |

`tools.orch_uni.session_stats` reports the current plugin instance's counters merged
with the persisted `session-state` record (`persisted`, `instanceCount`,
`partial`), the hard-stop policy (`hardStopMode`, `blockedTools`) and the
configured limits; historical runs are counted from the session database on the
project side. A read-merge-write cycle of one record is serialized across the
plugin instances of one process and re-merged on a conflict; a second OS process
is best-effort (no compare-and-swap in the storage API), so cross-process
counters are diagnostic unless `partial:false`. Its optional `journal` field keeps the protocol facts
(reminders, compactions, commands, validations) across plugin reloads: `counts`
is all-time, `events` is the newest 200 (pruned by age/size; a pruned list sets
`partial: true`), and a missing or failed journal is `available: false`, not an
error; a journal read that does not answer within 1 s returns `available: false`
with `timeout: true` and the report adds `partial: true` plus a `timeouts` list.
The in-memory maps are bounded (2000 sessions, 10 000 messages per
session, 10 000 tombstones); an eviction marks the session/usage `partial`
instead of pretending the counters are exact.

## 8. Guard

The guard is a set of plugin hooks plus a compaction-event subscription, not a
set of bans:

- `session.context` — estimates the prompt and adds one short reminder when it
  crosses a budget level. Notes are appended as one merged metadata-marked
  (`{ "orchestrator.uni": "context-note" }`) transient tail `role:"system"`
  message on `messages` (one text part per note; same-request hooks merge into
  it), leaving the system prompt, tools and history untouched for prefix
  caching. When appending, the last persisted message before the notes is
  cloned with an ephemeral `CacheHint` on its last text part (or last content
  part) so inline-hint providers keep one of the four host auto-cache
  breakpoints (`tools` + first/last `system` + tail) on the conversation prefix
  instead of the transient note; a message that already has a cache hint is
  left unchanged. Only a legacy host without `messages` falls back to a
  `system` part (no metadata, no cache hint). The one static Team protocol note
  in `team`/`full` is appended as the last `system` text part instead (cached
  tools+system prefix; skipped in `light`, when Team is disabled, or for
  non-orchestrator roots; transient tail fallback on hosts without a mutable
  `system` array; see Reference). The reminder is injected once at
  a level transition, not on every request; within a level the text is stable.
- compaction events — the `session.compaction` hook is registered on every host:
  it counts attempts (`compactionAttempts`) and sends a tentative note to the
  nearest request when the terminal event is delayed; the note names no
  compaction number and claims no limit. Only `session.compaction.ended`
  confirms a compaction (deduplicated by `event.id` or the durable position);
  only it moves `compactions` and the limit. `session.compaction.failed`
  increments `compactionFailures`, drops the tentative note and keeps a
  confirmed note that is still waiting for delivery. When the event stream ends
  or throws, the guard reports `eventLive: false`, `compactionSource: "hook"` and
  `streamFailures: 1` (the per-session `errors` stays `0`); the hook is already
  registered, so attempts keep counting, while no confirmed compaction or stop
  signal is invented — no false "limit reached" on that path. `guard` exposes
  the source, liveness and stream failures.
- handoff compaction (`sessionGuard.compactionTransfer`, default `"handoff"`) —
  `session.compaction` looks for fresh `handoff-*.md`/`state.md` in
  `docs/planning`, the root and `audit-*` (at most 32 directories; `state.md` is
  accepted in `audit-*` too; mtime ≥ baseline − 5 s, baseline is
  `lastCompactionAt` or `firstSeenAt`) and picks the **globally newest** file by
  mtime — there is no per-location priority. The scan is bounded (≤512 `lstat`
  probes on the scan plus up to 128 `lstat` calls when reading candidates, 64
  per slot), otherwise the native fallback applies.
  `docs/planning` is read as-is: a junction/symlink follows outside, read-side
  containment is not guaranteed (the workspace is trusted). It reads bounded
  (≤200 KB per file, summary ≤20k chars) and writes `result.summary` with the
  relative path and the "verbatim" marker; the truncation note names the source
  actually cut. The location comes from a bounded
  `session.get`; an unknown location keeps the native path without guessing. A
  confirmed `session.compaction.ended` is credited only with its own pending
  result and no `data.tokens`/`data.cost`; a top-level `metadata.source` without
  a pending is not trusted (native/lossy, fail-closed). On confirmation
  `handoffCompactions` grows, the sticky **prompt-budget** stop
  (`budgetStop`/`hardStopWarned`/`pendingHardStop` — a fresh context in the same
  session, including `block`/`handoff`) is cleared, while the cold-miss/cost stop
  is a separate cumulative signal and may keep blocking. The same holds for a
  re-armed prompt-budget stop and the session-output stop; when at least one of
  them really blocks, the note does not promise same-session and advises closing
  the slice or starting a new session (in `note` mode it never claims blocking). Pending +
  `tokens`/`cost` → lossy, journaled as `handoffMismatch: true`, no note. The
  note is one in-memory note per stop; after a reset a new context growth arms it
  again; a reload loses the note, while
  `compactions` and the lossy limit do not move. With several instances on one
  location only the instance owning the pending credits the handoff; the others
  see an ended event without their own pending (a top-level tag is not trusted)
  and count it lossy (the persisted
  lossy count may be over-counted; one instance per location is the supported
  mode). No fresh file, a failed
  lookup or `"native"` — the host compaction is lossy and the current limit
  applies. `handoffCompactions` is not persisted: a reload resets the baseline,
  so an old handoff may become stale and fall back to native (fail-closed). The host applying `result` is
  confirmed by the 2.0.28 types, docs and a live smoke on OpenCode 2.5.1 (the
  summary was applied verbatim); other 2.x hosts were not checked; mtime on
  Windows has a 5 s tolerance.
- `tool.execute.after` — caps the output of the configured tools and stores the
  full text in a private per-instance root
  `os.tmpdir()/opencode-tool-output-<pid>-<random>/` (POSIX 0700 for the root and
  the session directory, 0600 for the file). Windows ignores mode (measured: 0666
  for the root, the session directory and the file): privacy there rests on the
  ACL of `os.tmpdir()` and is not checked by code; **temp files may contain full
  tool output, including workspace secrets**, and are deleted on unload or by the
  setup sweep. The root is created with `mkdtemp` at setup, so a pre-created
  directory or junction named `opencode-tool-output` is never used; on POSIX the
  root must belong to the current uid with no group/other access, otherwise the
  guard disables itself with a warning (fail-open: the result is untouched). The
  setup sweep removes other `opencode-tool-output-*` roots older than
  `toolOutputGuard.tempRootMaxAgeHours` (default **24**; `0` disables) while
  keeping the current root, roots of another live PID, fresh roots and
  symlinks/junctions (`lstat`, never followed); a root carrying this process's
  PID but not the current root is a leftover of an earlier instance and follows
  the age rule. Sweep/cleanup errors are warnings. Session
  directories (`s-<uuid>`) and files (`c-<uuid>.txt`, written with `wx`) are
  random, and each `realpath` is proven inside the root; the root is removed when
  the plugin unloads (best effort). A string with a lone surrogate is normalized
  once (U+FFFD), so the file, the head and the counters describe the same string.
  Residual risk accepted: a same-user attacker can still swap a session
  directory between `realpath` and `writeFile` (Node has no `openat`). If `TMPDIR`
  points inside the workspace, the files land there.

Configuration (defaults):

```jsonc
{
  "sessionGuard": {
    "enabled": true,
    "promptTokensSoft": 150000,
    "hardPromptTokens": 200000,
    "maxCompactions": 1,
    "compactionTransfer": "handoff"
  },
  "toolOutputGuard": {
    "enabled": true,
    "maxChars": 20000,
    "headChars": 4000,
    "maxCharsPerSession": 2000000,
    "sessionMode": "note",
    "advisoryChars": 50000,
    "tools": ["shell", "bash", "webfetch", "grep", "websearch"]
  }
}
```

`maxCompactions: 0` disables the lossy-compaction limit. `guard.toolOutputEnabled` is
`true` only when the private root exists **and** the effective tool list is not
empty; `guard.toolOutputTools` is that list (normalized, protected and kit names
removed, trailing-`*` prefixes kept) and `guard.unkeyedCalls` counts hook calls
without a non-empty `sessionID` (such input is dropped, not bucketed under `""`).
An empty `tools` list — explicit or after every entry was rejected — disables
capping with a warning. Accepted limits: a session directory `s-<uuid>` lives
until the plugin unloads — it is removed neither on `session.deleted` nor after a
refused cap (a readonly result, for example) and is released with the root;
lone-surrogate normalization relies on ES2024
`String.prototype.isWellFormed`/`toWellFormed` (the minimum runtime version is not
pinned in `engines`, so on an old runtime the cap degrades fail-open: `errors` +1,
the result is untouched).
In the counters, `toolCalls`
and the per-tool counters include nested Code Mode calls, and `outputCharsSaved`
is an upper estimate in characters (the injected stub is subtracted);
`outputCharsSavedEstimate` is the same value. `toolOutputChars` /
`toolOutputCharsByTool` count every completed result, `toolInputCharsByTool`
counts argument characters when the payload carries them,
`toolOutputAdvisories` / `toolOutputAdvisoryByTool` count protected-tool notes and
`stubReads` / `stubReadByTool` count reads of a capped path (by the producing
tool). `toolCallsByTool` and `toolOutputsCappedByTool` split calls and capped
outputs by the normalized tool name (namespace stripped, lower-case). Duplicate
compaction events are counted once only when the host supplies `event.id` or a
durable position; without either identity a re-delivered event may be counted
again (fail-open in the direction of counting).

The guard is fail-open: a hook error neither breaks the request nor corrupts the
tool result. It writes nothing to the working tree (except when `TMPDIR` points
inside the workspace — see above). By default it only reminds and caps output;
only an explicit `sessionGuard.hardStopMode: "block"|"handoff"` or
`toolOutputGuard.sessionMode: "stop"` refuses tool calls. Either part can be
disabled with its `enabled` flag.

## Handoff template

```md
# Handoff: <slice> — <YYYY-MM-DD>

<!-- File: docs/planning/handoff-<YYYY-MM-DD>.md; use the project root when the directory is absent. -->

## Goal and DoD
One sentence of the goal and a verifiable definition of done.

## Done
- What changed; what proves it (command, test, commit).

## Not done
- What remains and why (blocker, owner decision, next wave).

## Decisions
- Decision — reason; link to the document or commit.

## Risks and limits
- Accepted risk — by whom and until when.

## Next step
One concrete action for the next session.
```

## Slice checklist

- [ ] The slice is closed by DoD, not by "ran out of time".
- [ ] The handoff is written and references evidence.
- [ ] Decisions and risks are in files, not only in chat.
- [ ] The working tree is clean or explicitly described in the handoff.
- [ ] The next session starts from `state` and SPEC, not from a retelling.
