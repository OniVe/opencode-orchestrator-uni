# Research brief: 4 prompt-cache levers (live evidence, recommendations)

- Date: 2026-12-22 (snapshot around 02:55Z; root session is live and grew ~1% during analysis).
- Repo: `E:/projects/ai/opencode-orchestrator-uni`, branch `fix/cache-notes-1`, HEAD `553fb29`.
- Scope: read-only research; no source/tests/docs edits, no commits. Host SQLite opened read-only (`new Database(path, { readonly: true })`). Only this report was written.
- Live data: `C:\Users\OniVe\.local\share\opencode\opencode.db`; root session `ses_d698b2866ffdbWMx2Ak8tVfOjR`; 35 direct child sessions, 0 grandchildren.
- Estimator convention: `chars / 3.3` tokens is the kit's own `estimateTokens` (`lib/session-budget-options.ts:606-609`); all token figures derived this way are marked **estimate**.

## Executive summary

Current code already meets the warm target on DeepSeek: root warm hit **99.52%** lifetime, **99.43%** since 2026-12-22T00:00Z with **0 cold misses** in 248 steps; controlled baseline warm turns **99.13%**. Root lifetime **96.62%** is dragged by 30 cold misses on Dec 21 08:02–14:49Z, mostly before P0 tail-notes landed (`e2b522f`, 14:09Z). None of the 4 levers is a warm-hit lever; they reduce cold-start/lifetime drag, cold-miss blast radius, and long-session exposure.

| Lever | Key live number | Recommendation |
| --- | --- | --- |
| 1. Output budget defaults | 17.47M original tool-output chars in root+children (≈5.29M tokens est; ≈60% of non-cold fresh input est); root alone 4.92M; only root crosses 2M | **CHANGE** `maxCharsPerSession: 0 → 2_000_000`, keep `sessionMode: "note"`, keep `maxChars: 20_000`, `advisoryChars: 50_000`; **do not** enable `stop` |
| 2. Static prefix diet | Plugin-controlled live prefix = `orchestrator.md` body: EN 8,174 chars / 2,332 tokens est (27% of 8,634-token turn-1 prompt); RU mandatory budget 6,669/6,670 | **DEFER** (low ROI for hit %, zero RU headroom, quality risk) |
| 3. Session length guards | 1,056/1,211 root steps ≥150k, 998 ≥200k ($4.98/5.32 = 93.7% of root cost), peak 890,943; handoff compaction #3 at 02:00 worked live (890k→25k) | **KEEP** `hardStopMode:"note"`, `autoCompact:false`, `scope:"slice"`, `compactionTransfer:"handoff"`; **prompt-only** `/handoff` + new-session wording; do not flip block/handoff/autoCompact |
| 4. Subagent session reuse | 54 subagent calls: 19 reused `sessionID` (35.2%), 35 new; fix-runner 0/7 reuse; all 35 children first-step fresh = 143,934 tokens / $0.0302 (1.0% of child cost) | **ACCEPT / prompt-only** (rule already pinned SR1); no default change; cache savings from reuse are tiny because shared static prefix is already warm |

## Live baseline (snapshot)

Root assistant rows (`session_message` type `assistant`), root `session_v2` / `session_message`:

| Scope | Steps | Fresh (`input+cache.write`) | Cache read | Hit | Cost USD | Cold misses (fresh / $) |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| Root lifetime | 1,211 | 19,100,312 | 546,852,480 | 96.62% | 5.3160 | 30 / 16,465,826 / 2.4863 |
| Root warm (non-cold) | 1,181 | 2,634,486 | 546,852,480 | **99.52%** | — | — |
| Root since 2026-12-22T00:00Z | 248 | 572,038 | ~99.43% total | **99.43%** | — | **0** |
| Root after handoff compaction #3 (seq >12513) | 130 | — | — | warm | 0.1861 | 0 (max prompt 295,337; 43 steps ≥200k) |
| 35 children (sum) | 1,457 | 7,738,074 | 186,354,176 | 96.0% (warm ~96.8%) | 2.9773* | 7 / 1,629,360 / 0.2549 |
| Root + children | 2,668 | 26,838,386 | 733,206,656 | 96.47% | ~8.29* | 37 / 18,095,186 / 2.7412 |

\* Child cost is `session_v2.cost` at snapshot; root cost is sum of assistant step costs (`5.3160`) / `session_v2.cost` `5.3374` live. Treat combined dollar totals as approximate snapshot values.

Root facts: title `orchestrator-team`; started `2026-12-21T02:36:09Z`, last row `2026-12-22T02:54:37Z`; model always `deepseek/deepseek-flash#max`; assistant agent labels `build` 804 / `orchestrator` 407 (5 `agent-switched` rows); last prompt 295,337, max prompt **890,943** (`seq 9601`, 2026-12-21T10:09:47Z); prompt ≥150k: 1,056 steps / $5.0758; ≥200k: 998 / $4.9803; ≥500k: 545 / $3.0057. Dec 22 peak was **890,427** (warm: 4,155 fresh, 886,272 cache read at 01:59:57Z), then compaction #3 dropped it to 25,170.

Plugin persisted state at 2026-12-22T02:54:41Z (`kv` key `...orchestrator.uni/session-state/v1/ses_d698...`):
`v:2`, `instances: 8`, `budgetEpoch:1`, `budgetStop:true`, `hardStopWarned:true`, `pendingHardStop:false`, `compactions:2`, `compactionAttempts:2`, `compactionRequests:0`, `autoCompactionRequested:false`, `blockedTools:0`, `output.toolOutputChars:3,584,800`, `output.toolOutputAdvisories:2`, `output.sessionOutputStop:false`, `usage.source:"session"`, `usage.coldMissCount:25`, `usage.coldMissInputTokens:13,562,994`, `usage.coldMissCostUsd:2.046826668`.

### Counter discrepancies (explain before using plugin numbers)

1. **`toolOutputChars` 3,521,470/3,584,800 but `toolOutputCharsByTool` sums ~81k.** Intentional: the cumulative total (`toolOutputChars`) is persisted and merged max/OR across plugin instances (`lib/session-budget-persist.ts:72-79, 193-199, 358-364, 469-475`), while the per-tool breakdown (`toolOutputCharsByTool`, `toolOutputsCappedByTool`, advisory one-shot maps) is **instance-scoped** and starts from zero on each reload (`lib/session-budget-persist.ts:72`; `lib/session-budget-state.ts:265-287`; `lib/session-budget.ts:628-674`). After a reload the current instance has seen only ~81k, while the total carries all 8 instances' merged maximum.
2. **Plugin total 3.58M vs DB 4.92M root tool chars.** DB root tool parts sum 4,918,589 original chars (4,585,497 visible after 13 caps). 2,041,208 chars occurred before the first persisted state key was created at `2026-12-21T08:02:32.083Z`; DB after that is 2,877,381, while the plugin total is 3,584,800 (+707k). The delta is not fully reconciled from DB; likely nested Code Mode tool calls counted by the hook (docs note nested calls are counted, `docs/en/session-discipline.md:291-293`) plus instance merge/coverage. Observed breakdown is exact; exact plugin-vs-DB delta is **not_verified**.
3. **Plugin cold misses 25 / $2.0468 vs DB 30 / $2.4863.** Once a terminal applies a cumulative `session.usage.updated` snapshot, `usage.source` becomes `"session"` and later per-message cold detection stops (`lib/session-budget-state.ts:551-555, 677-714`; `lib/session-budget.ts:628-674`). Only cold misses detected during the earlier `steps` phase remain. DB `session_message` assistant rows are authoritative for the 30.
4. **`compactions:2`, `handoffCompactions:0` vs DB 3 compactions.** The persisted lossy counter `compactions` counts only confirmed **lossy** compactions (`2` native). The third compaction was handoff-backed and does not increment `compactions` (live DB proof below). `handoffCompactions` is instance-scoped and only the instance that armed `handoffCompactionPending` credits it (`lib/session-budget-state.ts:84-91`; `lib/session-budget-compaction.ts:276-306`); a snapshot before the event or after an instance reload reads 0. `budgetEpoch:1` in the state document proves the handoff reset ran; `budgetStop:true` again proves the stop re-armed afterwards.

## DB queries used (all read-only)

```sql
-- Root assistant usage (cold check: fresh=input+cache.write >=130k, cache.read<=20k, prompt=input+read+write>=150k)
SELECT seq, time_created, data FROM session_message
WHERE session_id = 'ses_d698b2866ffdbWMx2Ak8tVfOjR' AND type = 'assistant' ORDER BY seq;

-- Session tree
SELECT id, parent_id, title, agent, model, cost, tokens_input, tokens_output, tokens_reasoning,
       tokens_cache_read, tokens_cache_write, time_created, time_updated, time_compacting
FROM session_v2 WHERE parent_id = 'ses_d698b2866ffdbWMx2Ak8tVfOjR' ORDER BY time_created;
-- recursive CTE confirmed 35 direct children, 0 grandchildren.

-- Tool parts: parse JSON data.state.content[].text and data.state.metadata.toolOutputGuard.chars
SELECT sp.data, sm.time_created FROM session_part sp
JOIN session_message sm ON sm.id = sp.message_id
WHERE sp.session_id = ? AND sp.type = 'tool' ORDER BY sm.seq, sp.ordinal;

-- Subagent calls: filter name='subagent', parse data.state.input.{agent,description,sessionID}
SELECT sp.data, sm.time_created FROM session_part sp
JOIN session_message sm ON sm.id = sp.message_id
WHERE sp.session_id = 'ses_d698b2866ffdbWMx2Ak8tVfOjR' AND sp.type = 'tool' ORDER BY sm.seq;

-- Compaction messages
SELECT seq, time_created, data FROM session_message
WHERE session_id = 'ses_d698b2866ffdbWMx2Ak8tVfOjR' AND type = 'compaction' ORDER BY seq;

-- Persisted plugin state/journal
SELECT key, value, time_updated FROM kv WHERE key LIKE '%orchestrator.uni/session-state/v1/ses_d698b2866ffdbWMx2Ak8tVfOjR';
SELECT key, value, time_updated FROM kv WHERE key LIKE '%orchestrator.uni/session-journal/v1/ses_d698b2866ffdbWMx2Ak8tVfOjR';
```

---

## Lever 1 — Output budget defaults

### Current behavior/defaults

- Actual option names (`lib/session-budget-options.ts:66-80`): `toolOutputGuard.enabled: true`, `maxChars: 20_000`, `headChars: 4_000`, `maxCharsPerSession: 0` (off), `sessionMode: "note"`, `advisoryChars: 50_000`, `tools: ["shell","bash","webfetch","grep","websearch"]`, `tempRootMaxAgeHours: 24`. There is no `maxToolOutputChars` option; the per-call cap is `maxChars`.
- Protected tools are never capped: `read`, `write`, `edit`, `patch`, `execute`, `subagent`, `question`, and `orch_uni*`/kit tools (`lib/session-budget-options.ts:219-244, 257-259, 435-442`; `lib/session-budget-hooks.ts:655-664`).
- What the session budget counts: **every completed tool result** of that `sessionID` (`status === "completed"`), full `text.length` in UTF-16 code units after `wellFormed` normalization, **before** per-call capping (`lib/session-budget-hooks.ts:598-618`). Per-session, not slice: child sessions have separate pools; `sessionGuard.scope:"slice"` is only used by `slicePromptTokens` for the prompt hard stop (`lib/session-budget-store.ts:444-523`; `lib/session-budget.ts:361-392`). Counters persist across reloads max/OR (`lib/session-budget-persist.ts:72-79, 193-199, 245-323`).
- Enabling: `sessionOutputConfigured = toolHooksAvailable && toolOutput.enabled && maxCharsPerSession > 0` (`lib/session-budget.ts:374-388`). When crossed (`state.toolOutputChars >= maxCharsPerSession`), `note` queues one transient tail system note (`pendingSessionOutputNote`); `stop` additionally sets sticky `sessionOutputStop` (`lib/session-budget-hooks.ts:635-643`). Note flags are instance-scoped (not in persisted `output` subset); a reload above threshold can re-queue the note.
- `maxChars` cap: for configured tools above 20k, full text is written with mode `0600` into `os.tmpdir()/opencode-tool-output-<pid>-<random>/s-<uuid>/c-<uuid>.txt`; the model gets `headChars` (4,000) + `[... N chars total; showing first 4000; full output: <path>]`; metadata gets `toolOutputGuard:{chars,path}`; `outputsCapped++`, `outputCharsSaved += full - stub` (`lib/session-budget-tool-output.ts:37-54, 241-251, 269-271, 346-357`; `lib/session-budget-hooks.ts:664-724`).
- `advisoryChars` 50k: applies only to protected `read`/`execute`/`subagent`, and only when a **single** result's text length > 50k; one advisory per tool per session (`toolOutputAdvisoryByTool`), output untouched (`lib/session-budget-hooks.ts:645-653`; `lib/session-budget-hardstop.ts:20-21`). It is not cumulative.
- `sessionMode:"stop"` shares the `tool.execute.before` classifier: blocks `shell`, `bash`, `read`, `execute`, `subagent`, MCP/browse, `apply_patch`, and non-artifact writes forever (sticky; **not** cleared by handoff compaction); allows `orch_uni.*`, `question`, and artifact writes (`lib/session-budget-hooks.ts:438-550`; `lib/session-budget-compaction.ts:284-292`; docs `docs/en/reference.md:1023-1035`).
- User-visible: transient tail note on next context (`lib/session-budget-text.ts:82-134`); `session_stats` fields `toolOutputChars`, `toolOutputCharsByTool`, `outputsCapped`, `toolOutputAdvisories`, `sessionOutputStop`, `sessionOutputBlocked`, `limits.maxCharsPerSession/sessionMode/advisoryChars` (`lib/session-budget.ts:628-674`; `lib/tools/session-stats-tool.ts:170-200`).

### Live impact

Root tool output by tool (snapshot; `orig` uses `metadata.toolOutputGuard.chars` for capped calls):

| Tool | Calls | Original chars | Visible chars | Capped | Max single |
| --- | ---: | ---: | ---: | ---: | ---: |
| shell | 1,046 | 4,327,491 | 3,994,399 | 13 | 47,855 |
| execute | 46 | 254,845 | 254,845 | 0 | 51,340 |
| read | 23 (+1 error) | 282,492 | 282,492 | 0 | 41,626 |
| subagent | 54 | 27,108 | 27,108 | 0 | 502 |
| apply_patch | 213 | 21,837 | 21,837 | 0 | 424 |
| write/edit/question | 84 | 4,816 | 4,816 | 0 | 97 |
| **Root total** | **1,467** | **4,918,589** | **4,585,497** | **13** | 51,340 |

Children (35 sessions) tool output:

| Tool | Calls | Original chars | Capped | Notes |
| --- | ---: | ---: | ---: | --- |
| shell | 1,708 | 6,280,121 | 26 | dominant |
| read | 555 | 5,559,826 | 0 | 6 single outputs >50k (advisory) |
| execute | 91 | 333,879 | 0 | 1 single output >50k (advisory) |
| grep | 70 | 311,687 | 1 | |
| apply_patch | 200 | 29,024 | 0 | |
| websearch | 1 | 22,795 | 1 | |
| glob/write/edit | 73 | 10,979 | 0 | |
| **Children total** | **2,700** | **12,548,311** | **28** | 7 advisories |

Combined slice: **4,167 tool calls, 17,466,900 original output chars, 16,293,092 visible chars** (41 caps saved **1,173,808** visible chars: root 13 caps 387,822→54,730 saved 333,092; children 28 caps 958,596→117,880 saved 840,716). All individual outputs <100k; max single output in root 51,340; max child read 58,229.

- Estimated tokens: root 4.92M / 3.3 ≈ **1.49M tokens**; children 12.55M / 3.3 ≈ **3.80M**; combined ≈ **5.29M tokens** (**estimate**). Non-cold fresh input is 2.63M root / 6.11M children (8.74M combined), so tool output ≈ **56.6% root / 62.2% children / 60.5% combined of non-cold fresh tokens (estimate)**. It is the dominant source of fresh growth, especially in child sessions.
- Current per-call cap 20k works for shell/grep/websearch: 41 capped calls; root has 13 shell capped (3 additional root shell calls >20k occurred uncapped, likely before the guard loaded); 1 websearch and 1 grep capped in children. `read`/`execute` are uncapped and contributed 5.84M + 0.59M chars combined.
- Hypothetical per-call `maxChars` lowering (calculated by applying head=4k stub to configured tools; approximate, excludes existing capped calls): 16k → 34 newly affected calls, ~0.47M visible chars saved (estimate); 12k → 146 calls, ~1.54M saved (estimate); 8k → 371 calls, ~2.78M saved (estimate). Risk: more evidence truncated to 4k head; full file remains only in temp until unload; audits may miss lines >4k. Default 20k is a reasonable balance; no evidence it should be lowered for cache.

Hypothetical `maxCharsPerSession` thresholds (simulated over root + 35 children; per-session cumulative original chars):

| Threshold | Sessions crossed | Root crossing (UTC, call #) | Root prompt next step | Root cold misses after crossing | Session cost after crossing |
| ---: | ---: | --- | ---: | --- | --- |
| 100k | 33 (root + 32 children) | 2026-12-21 02:36:36 (#13) | 42,451 | 30 / $2.4863 | root $5.3089; children $2.7432 |
| 200k | 27 (root + 26 children) | 2026-12-21 02:36:58 (#24) | 74,799 | 30 / $2.4863 | root $5.3015; children $2.3427 |
| 500k | 10 (root + 9 children) | 2026-12-21 03:13:32 (#76) | 193,845 | 30 / $2.4863 | root $5.2493; children $0.8541 |
| 1M | **1 (root only)** | 2026-12-21 06:07:56 (#324) | 569,338 | 29 / $2.4526 | root $4.7603 |
| **2M** | **1 (root only)** | **2026-12-21 07:54:37 (#767)** | 357,835 | 29 / $2.4526 | root $3.8581 |
| 4M | 1 (root only) | 2026-12-22 00:33:40 (#1,233) | 691,300 | 0 | root $0.4064 |

- 2M was crossed 8 minutes before the first large root cold miss (08:02:32Z); all 29 later root cold misses ($2.4526) and all 5 child cold misses >250k occur after 2M/500k in root. 2M crosses **only root** in this dataset (child max 956,345 chars); a 2M `note` would have fired once in the entire root+children history. 4M crosses only root near the end (Dec 22 00:33), after the historical cold streak and with 0 cold misses after.
- Under `sessionMode:"stop"`, 10 sessions cross 500k; root would freeze expensive tools at 03:13 Dec 21 (prompt 194k), children fix-runner/redteam/empiric/invariant would freeze mid-work. `stop` is sticky forever and blocks source edits as non-artifact writes. Not safe as a default.

### Risk

- Enabling `note` at 2M: low. One extra transient tail note (~200 chars) per long session; note does not block. Caveat: `sessionOutputNoteWarned`/`pendingSessionOutputNote` are not persisted, so a reloaded plugin above threshold may emit the note again; if annoying, persist the one-shot flag.
- `stop`: high — interrupts root/children mid-audit, blocks all source edits, irreversible in-session; **do not** default.
- Lower `maxChars`: medium quality/audit risk; evidence beyond 4k head only in temp file, deleted on unload; not justified for cache hit.

### Recommendation

**CHANGE** `toolOutputGuard.maxCharsPerSession` default **0 → 2_000_000**, keep `sessionMode: "note"`, `maxChars: 20_000`, `headChars: 4_000`, `advisoryChars: 50_000`, `tools` unchanged. This is a low-risk early-warning guardrail, not a proven hit-rate improvement; exact behavioral compliance is **not_verified** (no A/B with note enabled).

Files/tests/docs a follow-up touches:
- Code default/comment: `lib/session-budget-options.ts:66-80, 132-136`.
- Tests with pinned defaults / C1 expectations: `test/session-budget.test.ts:5610-5623` (`limits` default), `6928-6934` ("off by default"), `7796-7832` (literal defaults), `test/session-budget-options.test.ts:30-38` (`.toBe(0)`), plus any C1 scenarios that assume off (`test/session-budget.test.ts:6932-7197`); `test/protocol-guard.test.ts:1060-1078` if its config fixture is meant to mirror defaults.
- Docs (EN+RU): `docs/en/session-discipline.md:97-102, 255-275`; `docs/ru/session-discipline.md` same sections; `docs/en/reference.md:584, 1024-1050, 1180` and `docs/ru/reference.md:585, 1024-1050, 1182`; `docs/en/migration.md:17-23`, `docs/ru/migration.md:18-24`; `README.md:141`, `README.ru.md:141`; tool `session_stats` text does not hardcode 0 (`lib/tools/register.ts:132`).
- If fixing repeated note after reload (optional): `lib/session-budget-state.ts`, `lib/session-budget-persist.ts`, `test/session-budget-persist.test.ts`, `test/session-budget.test.ts`.
- Update README test count / `test/consistency.test.ts:469` if tests are added.

---

## Lever 2 — Static prefix diet

### Current behavior and exact prefix composition

- Live probe on OpenCode 2.6.6 / deepseek-flash (`docs/planning/handoff-2026-12-22.md:13-14`): turn-1 prompt **8,630 tokens before** tool-description diet (`337d65c`) and **8,634 after** (`e66ec7f`) — unchanged in Code Mode. System parts: **orchestrator prompt 7,851 chars**, model info 96, Code Mode/env 11,404, worktree note 238. `input.tools` contains only 11 host tools + `execute`; plugin `orch_uni.*` tools are Code Mode (`codemode:true`) and their descriptions are not in the live per-request prompt.
- 7,851 chars = body of `agents/en/orchestrator.md` at commit `337d65c`/`e66ec7f` (verified `git show 337d65c:agents/en/orchestrator.md` body = 7,851 chars). Commit `3425532` added the Team-task sentence; current HEAD body is **8,174 chars** (EN), `agents/ru/orchestrator.md` body 7,045 chars. Tools-description diet is already done (descriptions 4,089→2,561 tokens, schemas 2,421→2,106; `test/prompt-budget.test.ts:73-95` pins max 260/desc, sum ≤4,800). Do not repeat it.
- Which repo files feed the prompt: `agents/en|ru/orchestrator.md` frontmatter parses `system = parsed.content.trim()` (`index.ts:365-428`, loaded `index.ts:471-479`, registered as agent `system` `index.ts:745-765`); `audit-kit` reference description (`index.ts:162-172, 730-741`) is registered as a local reference; the probe's four system parts did not separately identify it, so whether its description is inside the env part is **not_verified**. `agents/{en,ru}/orchestrator.md` is the only plugin-controlled part confirmed in live system part 1. Role prompts (`agents/*.md`) feed child prefixes but live child prefix composition was not separately probed.
- Prompt-budget limits (`test/prompt-budget.test.ts:28-47`): per-locale mandatory budgets — orchestrator **2,350**, call-mechanics **3,350**, process-ready-loop **1,000**; mandatory sum **6,670**; on-demand root-runbook 3,200, instruction-other-session 2,250; role ceilings factcheck 700, empiric 3,100, invariant 2,850, arbiter 650, meta 1,050, redteam 1,050, fix-runner 2,150, context-lint 1,800. Measured now (`lintContext`, same estimator as test): EN 2,332 + 3,267 + 920 = **6,519/6,670** (151 headroom); RU 2,331 + 3,344 + 994 = **6,669/6,670** (handoff's 6,670/6,670 rounded; exact lint is 1 token headroom). RU call-mechanics 3,344/3,350 and RU process-ready-loop 994/1,000 are effectively full.

### Measured / estimated impact

- Plugin-controlled share of live prefix: 2,332 tokens est EN / 8,634 turn-1 = **27.0%** (RU 2,331 tokens). Host-controlled Code Mode/env 11,404 chars (~3.5k tokens) + host tools dominate and are not ours.
- Trimming 30–50% of orchestrator body: saves ~700–1,170 tokens per root request (EN; **estimate**), turn-1 prompt 8,634 → ~7,470–7,930 tokens (`−8–13.5%` est); every root request's cache-read denominator drops by the same ~700–1,170 tokens. Root has 1,211 steps: ~0.85–1.42M fewer cache-read tokens lifetime (0.16–0.26% of 546.85M cache read) and ~700–1,170 fewer fresh tokens per cold first request. For 35 children + 1 root cold starts, maximum first-request fresh saving if applied to role prompts too is on the order of tens of thousands of tokens (tiny).
- **Hit-rate direction:** if the static prefix is cached, shrinking it lowers the denominator while the fresh-per-step unchanged; e.g. controlled baseline warm hit 99.13% (92,928 read / 814 fresh) would fall to ~99.09% if 4×1k cached tokens were removed with fresh unchanged (estimate). Static diet reduces absolute tokens/cost, **not** warm hit %. Cold-start cost impact is negligible versus $5.32 root cost.
- Quality/feasibility risk: orchestrator prompt is already compressed and covers audit loop, hygiene, Team tasks, reuse, guards; cutting 30–50% risks degrading protocol adherence. RU zero headroom means either compress both locales or explicitly relax `test/prompt-budget.test.ts` limits/`MANDATORY_SUM_MAX`, a separate owner decision.

### Recommendation

**DEFER** the static-prefix diet for this 99%+ cache slice. Do not relax prompt budgets just to trim text. Revisit only if absolute token/cost reduction (not hit rate) becomes an explicit goal, with an owner-approved rewrite of EN+RU orchestrator and mandatory docs and updated budget tests.

Files/tests/docs if pursued later:
- `agents/en/orchestrator.md`, `agents/ru/orchestrator.md` (compress both; keep SR1/Team/hygiene wording pinned by `test/consistency.test.ts`; RU budget 2,331/2,350).
- `docs/en/call-mechanics.md`, `docs/ru/call-mechanics.md`, `docs/en/process-ready-loop.md`, `docs/ru/process-ready-loop.md` if mandatory sum/text is touched.
- `test/prompt-budget.test.ts:28-47` (ceilings/sum; mandatory 6,670), `:59-70` (tests); locale parity `check:locales`; SR1 test `test/consistency.test.ts:332-404` if wording changes; docs `docs/en|ru/reference.md`/README only if documented claims change.

---

## Lever 3 — Session length guards

### Current behavior/defaults

`DEFAULT_SESSION_GUARD` (`lib/session-budget-options.ts:46-57`): `enabled:true`, `promptTokensSoft:150_000`, `hardPromptTokens:200_000`, `maxCompactions:1`, `compactionTransfer:"handoff"`, `hardStopMode:"note"`, `scope:"slice"`, `autoCompact:false`.

- Soft band: `band = floor((tokens-1)/promptTokensSoft)`; on band increase emits reminder (constant text within band) as transient tail note; does not cut history (`lib/session-budget-hooks.ts:276-306`; `lib/session-budget-text.ts:179-202`).
- Hard stop: when `budgetTokens >= hardPromptTokens` sets sticky `budgetStop`, queues one hard note (`pendingHardStop` → one-shot `hardStopWarned`); **note mode does not block tools and does not compact** (`lib/session-budget-hooks.ts:255-275`; `lib/session-budget-options.ts:11-19`; `docs/en/reference.md:946-1021`).
- `"block"`: registers `tool.execute.before`; while `budgetStop` **or** cold-miss/cost limit **or** slice prompt total ≥ hard threshold, refuses `shell`, `bash`, `read`, `execute`, `subagent`, MCP/browse, `apply_patch` always, and non-artifact writes; allows `orch_uni.*`, `question`, artifact-path writes (`lib/session-budget-hooks.ts:438-550`; `lib/session-budget-hardstop.ts:20-142`). Missing/failing before-hook degrades to note with warning (`lib/session-budget.ts:513-537`).
- `"handoff"`: `block` + stronger note; **does not itself trigger a compaction or new session**; it only blocks until the host compacts and a confirmed handoff compaction clears the prompt stop (`lib/session-budget-options.ts:11-19`; `lib/session-budget-compaction.ts:278-306`; `lib/session-budget-text.ts:21-80`).
- `scope:"slice"`: hard threshold sums `promptTokensLast` over root + indexed descendants (up to 64 members), including idle/completed children; before-hook computes this for any member, so an over-budget slice blocks every member (`lib/session-budget-store.ts:444-523`; `lib/session-budget-hooks.ts:255-256, 458-475`; tests `test/session-budget.test.ts:7983+`). On this root at snapshot, root last 295,337 + children last sum 5,650,278 = **5,945,615** slice tokens (35 descendants; 17 children individually reached ≥150k, 11 ≥200k, 7 ≥250k, 3 ≥300k).
- `compactionTransfer:"handoff"` default: `session.compaction` hook searches fresh `handoff-*.md`/`state.md` (mtime ≥ baseline−5s; globally newest across `docs/planning`, root, `audit-*`; ≤200KB file read, ≤20k char summary), writes it verbatim into `result.summary` with metadata `source:"orch_uni.handoff"`; confirmed event with no tokens/cost credits `handoffCompactions`, does **not** spend lossy `maxCompactions`, clears prompt-budget stop (`budgetEpoch++`), does not clear cold/cost or session-output stop. No fresh file → native lossy compaction (`lib/session-budget-compaction.ts:390-457`, `:263-336`; `lib/handoff-transfer.ts:21-46, 80-95`; `lib/session-budget-text.ts:221-280`).
- `autoCompact`: default false. On first soft-band crossing, if true, `ctx.session.compact` exists (`lib/session-budget-host.ts:50-58`), not already requested, and lossy limit not reached, calls `ctx.session.compact({ sessionID })` once; `autoCompactionRequested` is persisted; reminder still emitted; missing API/error leaves note-only / counts error (`lib/session-budget-hooks.ts:283-302`; `lib/session-budget.ts:359, 623`; `lib/tools/session-stats-tool.ts:87-90, 190`). `session` SDK type includes `compact` and adapter maps `host.session.compact` (`node_modules/@opencode/plugin/dist/promise/session.d.ts:143`; `.../adapter.js:435`), but live availability on OpenCode 2.6.6 is **not_verified** (no live probe; only 2.5.1 compaction smoke in `docs/planning/plan-handoff-compaction-2026-12-11.md:121`).
- `/handoff` command: injects workflow prompt `lib/commands.ts:214-241` (EN/RU) and writes `docs/planning/handoff-<YYYY-MM-DD>.md`; it does not itself start a new session or require new-session closure in its prompt (step 5 only shows path/diff/questions). Session-discipline docs already state new session/phase rule (`docs/en/session-discipline.md:24-57, 106-121`; `agents/en/orchestrator.md:60-63`).

### Live evidence: why prompt reached 281k / 295k / 890k despite notes

- 1,056/1,211 root steps ≥150k; 998 steps ≥200k with cost **$4.9803** (93.7% of root $5.3160); 545 steps ≥500k cost $3.0057. `hardStopWarned:true`, `budgetStop:true`, `blockedTools:0`, `hardStopMode` default `note`; 45 journal reminders and 32 cost-notes show the model kept working despite notes; the notes are one-shot per band/stop and non-blocking, and plugin reloads reset instance-scoped band/pending flags (root had 8 instances). Root also switched agent `build`↔`orchestrator` 5 times; agent switches change system prompt prefix but did not show up as cold misses during Dec 22 (warm hit 99.43%).
- Compactions in DB (3 rows):
  1. `seq 5790`, 2026-12-21T07:40:37Z, `reason:"auto"`, native/lossy summary prose, prompt 889,685 → 45,602 (cold? next step fresh 41,250, prompt 45,602; below cold-miss floor).
  2. `seq 9611`, 2026-12-21T10:09:58Z, `reason:"auto"`, native/lossy, prompt 890,943 → 65,005.
  3. `seq 12511`, 2026-12-22T02:00:20Z, `reason:"auto"`, `metadata: {"source":"orch_uni.handoff","handoff":"docs/planning/handoff-2026-12-22.md"}`, summary starts `"Handoff checkpoint (дословно): docs/planning/handoff-2026-12-22.md"`, prompt 890,427 → 25,170 (next step fresh 21,330, cache read 3,840, $0.00353; below 150k cold floor, then warm steps 99%+).
- So the live evidence shows: (a) default note guards do not stop a determined long session; (b) handoff compaction **works live** on OpenCode 2.6.6 and preserves the actual handoff, resetting prompt cheaply; (c) after the reset, prompt regrew to 295,337 within 54 min (43 steps ≥200k, $0.1861) with no cold misses, proving giant prompt size alone does not break warm hit rate, but inflates every cached request and any miss/compaction cost.
- Child length: 17/35 children reached ≥150k prompt (max child 408,548); 7 child mid-session cold misses at prompts 155,421–278,833, cost $0.2549 / 1.63M fresh; they are cache losses on long-lived child sessions, not first-step cold starts.

### What changing modes would do / risk

- `autoCompact:true`: would request host compaction at first 150k crossing in **every** session, including 17/35 children. Child compactions have no child-specific fresh handoff (handoff search is workspace-global), so they would fall back to native/lossy summaries, losing audit continuity; runs once per session, cannot re-trigger after handoff reset; live availability/behavior on 2.6.6 not verified. **Do not enable by default.**
- `hardStopMode:"block"|"handoff"` with default `scope:"slice"`: slice sum on this root is 5.95M tokens with 35 descendants; once root+any children exceed 200k sum, every member's tools are blocked, including fresh subagents; a blocked fix-runner cannot edit source (non-artifact writes refused); only handoff/artifacts/orch_uni/question remain. Confirmed handoff compaction clears prompt stop, but if no fresh handoff/compaction occurs, session is stuck. Live `tool.execute.before` enforcement on 2.6.6 is **not_verified** (only unit tests; root `blockedTools=0` because note mode). **Do not flip default**; if enforcement is ever desired, first change `scope` default to `"session"`/exclude idle descendants, and add a live hook smoke test.
- Stronger prompt-only rule is safe: at soft/hard threshold or phase boundary, run `/handoff`, commit, and start a **new session** from handoff/state. New session first request is cheap relative to a giant cold miss: children created after 14:00 typically had 8,448–10,752 cache-read tokens and only 665–3,835 fresh (fresh baseline cold start ~9–12k prompt, <$0.003).

### Estimate if prompt never exceeded 250k

- Root cold misses with prompt >250k: **29/30**, fresh 16,241,577, cost **$2.4526** (prompts 400,214–890,943; first/only below 250k was 231,417 at 03:28Z, fresh 224,249, $0.0338). Plugins' $2.0468 is undercount (see above).
- Children cold misses with prompt >250k: **5/7**, fresh 1,330,590, cost **$0.2054** (4Z73 272k/$0.0410; U2 269k/$0.0392; NVQ 273k/$0.0405; THw 273k/$0.0447; kIa 272k/$0.0401). Remaining 2 at 155k/159k ($0.0494).
- Combined upper bound avoided/bounded at ≤250k: **34/37 cold misses**, 17,572,167 fresh, **$2.6580**; at ≤200k: **37/37**, 18,095,186 fresh, **$2.7412** (upper bound; assumes no new misses occur below cap, and does not account for cache eviction that can still happen at ≤250k).
- Caveat: 29 root cold misses happened at 08:02–10:09Z Dec 21 **before P0** tail-notes (commit 14:09Z) and 2 at 14:20/14:49 near reload; with P0 active on Dec 22 there were 0 cold misses in 248 steps up to 890k warm prompt. So this is an exposure-risk estimate, not a promise of future $2.66 savings; bounding prompt mainly bounds worst-case cost and context rot.

### Recommendation

**KEEP defaults unchanged**: `hardStopMode:"note"`, `autoCompact:false`, `scope:"slice"`, `promptTokensSoft:150_000`, `hardPromptTokens:200_000`, `maxCompactions:1`, `compactionTransfer:"handoff"`. **CHANGE prompt-only**: update `/handoff` prompt (EN/RU in `lib/commands.ts:214-241`) to explicitly say the slice ends here and the next slice starts in a new session from handoff/state (do not continue collecting in this session); combine with existing `session-discipline.md` rule. Do not change prompt-budgeted orchestrator text unless owner accepts compression/RU budget work.

Files/tests/docs if prompt-only rule accepted:
- `lib/commands.ts:214-241` (`handoffPrompt` EN/RU).
- `test/plugin.test.ts:1321-1333` (`/handoff` prompt assertions; add new-session/closing wording assertion); `test/consistency.test.ts:496+` if handoff path canonical test touches prompt; no prompt-budget change (command prompt is user message, not system prefix).
- Docs if clarifying: `docs/en/session-discipline.md:36-57, 106-121` & RU mirror; `docs/en/reference.md:1227` & RU mirror; README command list if needed.

If enforcement is revisited later (not now): `lib/session-budget-options.ts` defaults/scope semantics, `lib/session-budget-store.ts` slice membership (exclude idle/completed?), `lib/session-budget-hooks.ts` block policy, tests pinned at `test/session-budget.test.ts:5610-5623, 6000-6380, 7796-7832, 7983-8140`, docs `docs/en|ru/reference.md:946-1021, 1063-1130`, `docs/en|ru/session-discipline.md:40-55`, `docs/en|ru/migration.md:13-34`, README config lines 139; plus a live `tool.execute.before`/`autoCompact` smoke on 2.6.6.

---

## Lever 4 — Subagent session reuse adherence

### Rule / enforcement surface

- SR1 requires reusing saved `sessionID` for re-audit, verifier, fix-runner continuation rounds, arbiter follow-ups; new session only for a new independent role/slice because a new session re-sends static prefix cold (`docs/en/call-mechanics.md:12`; `docs/ru/call-mechanics.md:12`; `docs/en/root-runbook.md:30, 35`; `agents/en|ru/orchestrator.md:71`; `docs/en|ru/context-efficiency.md:45`). `test/consistency.test.ts:332-404` pins the wording in both locales (not runtime behavior).
- The host `subagent` tool is not owned by this plugin; its description/schema cannot be changed here. `agents/*` and docs are ours; plugin hooks see tool inputs/outputs and `session.created` events but cannot reliably distinguish a legitimate new workstream from a continuation, and cannot alter the host `subagent` tool. No code-level enforcement currently exists.

### Live adherence (root `subagent` tool calls, 54 total, 35 children)

| Agent | Calls | With `sessionID` (reuse) | Without (new) | Result |
| --- | ---: | ---: | ---: | --- |
| factcheck | 5 | 3 | 2 | 2 audits (new each), 3 follow-ups reused correctly |
| empiric | 7 | 5 | 2 | 2 audits, 5 re-audits reused |
| invariant | 7 | 5 | 2 | 2 audits, 5 re-audits reused |
| redteam | 2 | 1 | 1 | new gate, 1 re-audit reused |
| meta | 2 | 1 | 1 | new meta, 1 re-run reused |
| general | 24 | 4 | 20 | 4 follow-ups reused (3 sessions); 20 distinct tasks/slices |
| **fix-runner** | **7** | **0** | **7** | **no reuse at all** |
| **Total** | **54** | **19 (35.2%)** | **35 (64.8%)** | 35 new child sessions |

- All 19 reuse calls targeted an existing child of matching agent (no mismatched target).
- Clear repeated-workstream violations: release-audit fixer rounds `Fix audit findings round 2` (08:41Z), `Fix round 3 audit remnants` (09:04Z), `Fix round 4 audit leftovers` (09:18Z), `Fix redteam gate findings` (09:45Z) each spawned a new session; the first fixer `Add Team tasks Desktop panel` (08:19Z) was a separate feature task. The two cache-notes fix-runner sessions (14:01, 14:13) were separate task slices and more defensible as new sessions. Auditor/factcheck/meta/redteam re-audits adhered; general partial reuse was mostly follow-ups on the same UI workstream (e.g. `4pvDpj6U`→queue lists, `mkMgRnGl`→header fix, `NN36DyWY`→top-10/refresh).
- Child cost: 35 children, 1,457 assistant steps, 7,738,074 total fresh, 186,354,176 cache read; first assistant step per child sums **143,934 fresh** and **$0.030186** (~1.0% of children total cost $2.977, ~0.36% of root+children ~$8.29). First prompts 8,729–15,739 tokens; most children created after 14:00Z already had 8,448–10,752 cache-read tokens on their first request (shared static prefix cache warm), median first-step fresh ≈1,981. Early children (08:13–09:56Z) had first cacheRead 0 and fresh 8.9k–15.7k (cold prefix).
- 4 fix-runner continuation rounds (new sessions): first-step fresh **8,439 tokens** (3,377 + 1,729 + 1,715 + 1,618), first-step cost **$0.00238**; their child sessions cost $0.535 total and included one 286k-prompt step and a $0.039 cold miss. Reusing prior fixer history would send a large existing context (the first fixer reached 278,989 prompt and itself had a $0.041 cold miss), so net cache/cost savings are not guaranteed; cache argument is weak on DeepSeek because static prefix is already cached across sessions; continuity/avoiding duplicate reads is the real (unmeasured) benefit.

### Recommendation

**ACCEPT current prompt-only rule; no default/code change for this slice.** The rule is already present in EN/RU prompts/docs and pinned by SR1; live violations are fix-runner continuation rounds, but measured cache cost of new-session first steps is tiny ($0.0024 for the 4 rounds; $0.0302 for all 35 children) and reuse may increase context/cold-miss exposure. Do not add RU prompt text without budget compression (RU orchestrator 2,331/2,350; mandatory sum 1 token headroom).

If owner wants a prompt tweak or metric later:
- Prompt/docs: `agents/en|ru/orchestrator.md:71`, `docs/en|ru/call-mechanics.md:12`, `docs/en|ru/root-runbook.md:30,35`; must preserve regex expectations in `test/consistency.test.ts:332-404`; any prompt size edit must satisfy `test/prompt-budget.test.ts:28-47` (RU needs compression/owner decision). `test/plugin.test.ts` unaffected.
- Code-level enforcement is not feasible without owning/changing the host `subagent` tool; optional low-risk observability would be a `tools/cache-report.ts`/DB metric for subagent reuse (outside current source; no existing file to change).

---

## `not_verified`

- Live `ctx.session.compact` availability and `autoCompact:true` behavior on OpenCode 2.6.6 (SDK types include `compact`, adapter maps it; only a 2.5.1 live compaction smoke exists; no live autoCompact probe; `limits.autoCompact.available` not captured in current DB snapshot).
- Live `tool.execute.before` blocking enforcement (`hardStopMode:"block"|"handoff"`, `toolOutputGuard.sessionMode:"stop"`) on OpenCode 2.6.6; unit tests only; root `blockedTools=0` because default note mode.
- Current HEAD turn-1 prompt after `3425532`: live probe was 8,634 tokens at `e66ec7f`; current EN orchestrator body grew 7,851→8,174 chars (~+98 tokens **estimate**), not re-probed live.
- Provider cache TTL/eviction mechanism behind child mid-session cold misses (155k–278k prompts) and whether reuse would avoid them; DeepSeek only, n=1 root lineage.
- Behavioral compliance with a 2M output note or `/handoff` new-session prompt rule (no A/B; model previously ignored 45 reminders/32 cost-notes).
- Exact plugin `toolOutputChars` 3.58M vs DB 4.92M root delta (per-tool sum explanation is code-backed; total delta only partially explained by pre-key coverage/nested Code Mode instrumentation).
- Exact placement of the `audit-kit` reference description in the live 4-part system prompt (probe identified orchestrator prompt, model info, Code Mode/env, worktree note; reference description not separately identified).
- Whether a `/handoff` prompt change requires README/reference updates; only command test and docs wording checks were inspected.
