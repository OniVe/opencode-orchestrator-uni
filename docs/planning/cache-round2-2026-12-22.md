# Cache round 2 — live long-session baseline (2026-12-22)

- Date: 2026-12-22
- HEAD: `110309d082dbc1183390a6164199f2ec33df6aa8` (`fix/cache-notes-1`, before the cache-round2 commit)
- Host: OpenCode `2.6.6` (`opencode-cli.exe` via `OPENCODE_BIN`, host global data dir/auth)
- Model: `deepseek/deepseek-flash`
- Harness: `bun tools/live-cache-smoke.ts --model deepseek/deepseek-flash --out docs/planning/cache-round2-2026-12-22.json`
- Scenario: one new session; a **seed turn** with an 80,073-char deterministic filler prompt (20,976 fresh tokens, asked for `SEED-OK`, no tools), then **4 short turns** asking for `TURN-<n>-OK` only (no padding, no tools). Config in the temp project: plugin `mode: "light"`, `locale: "en"`, `sessionGuard: { promptTokensSoft: 1000, hardPromptTokens: 0, autoCompact: false }` (so the hygiene reminder is delivered on every turn, as in the A/B baseline).
- Usage source: `/api/session/:id/context` assistant messages (`tokens` + `cost`), one assistant step per turn (`usageSource: "assistant-messages"`).
- Raw data: `docs/planning/cache-round2-2026-12-22.json`.

| Turn | Prompt tokens | Fresh input | Cache read | Hit % | Cold miss? | Cost USD |
|---|---:|---:|---:|---:|---|---:|
| seed | 23,280 | 20,976 | 2,304 | 9.90% | no | 0.003258 |
| turn-1 | 23,392 | 224 | 23,168 | 99.04% | no | 0.000107 |
| turn-2 | 23,421 | 253 | 23,168 | 98.92% | no | 0.000112 |
| turn-3 | 23,450 | 154 | 23,296 | 99.34% | no | 0.000097 |
| turn-4 | 23,479 | 183 | 23,296 | 99.22% | no | 0.000102 |
| **all 5** | **117,022** | **21,790** | **95,232** | **81.38%** | **0** | **0.003675** |
| **warm turns 2–5** | 93,742 | 814 | 92,928 | **99.13%** | — | 0.000418 |

- Summary via `lib/cache-metrics.ts` (`CACHE_COLD_MISS_DEFAULTS`: fresh ≥130,000, cache read ≤20,000, prompt ≥150,000): steps 5, lifetime `hitRate` **81.38%**, `warmHitRate` **81.38%**, `coldMisses` **0** (0 input tokens), cost **$0.003675**. The seed step is a first-request cold start (20,976 fresh tokens) but its prompt is below the 150k cold-miss floor, so it is non-cold and remains in `warmHitRate`; the four steady-state turns individually hit 98.92–99.34% and aggregate to **99.13%** (fresh 814 vs cache read 92,928). Summary `output` tokens 33 (5 seed + 7×4).
- Comparison with `docs/planning/cache-ab-2026-12-21.md` (5 turns with ~1k padding each, OpenCode 2.6.6, same model):
  - old `system.push`: 39.98% lifetime hit share, warm turns 2–5 39.49%, cost $0.005409;
  - new tail message (`e2b522f`): 81.46% lifetime hit share, warm turns 2–5 89.07%, cost $0.002041;
  - this long-session baseline (tail notes + P1 inline-hint breakpoint on HEAD): 81.38% lifetime, **99.13% on warm turns 2–5**, $0.003675 total ($0.000418 warm). The lifetime share is dominated by the seed's one-time cold start in both setups; the steady-state warm share rises from 89.07% (≈1k fresh/turn on a ~14k prompt) to 99.13% (≈200 fresh/turn on a ~23k prompt, matching the ~99.4% post-P0 root-session DB observations).
- Caveats: n=1 session, one provider/model (DeepSeek prefix caching), one project location and model version; provider-side cache retention/eviction is external. The absolute costs are small and the 5-turn run is short; the metric that matters for the 99%+ target is the steady-state warm share (99.13% here), while the seed cold start keeps the lifetime share lower. The `cacheHitRateWarm` reported by `session_stats` will similarly include cold starts below the 150k cold-miss threshold; on real long sessions cold misses satisfy that rule and are excluded.

## Lever decisions (2026-12-22)

- **Enabled** `toolOutputGuard.maxCharsPerSession` default `0 → 2_000_000` (kept `sessionMode: "note"`, `maxChars: 20_000`, `headChars: 4_000`, `advisoryChars: 50_000`; `stop` not enabled; `0` still disables). Every completed output counts per session in full before caps; one transient advisory note is queued when the session total crosses 2M, with no tool blocking; roots and children have separate budgets.
- **Enabled** prompt-only `/handoff` new-session hint (EN/RU): close the slice, then suggest starting the next slice in a new session from handoff/state instead of continuing a bloated session.
- **Deferred** static prefix diet: RU mandatory prompt budget is 6669/6670 (1 token headroom; EN 6519/6670; 6670/6670 was the state before `3425532`); estimated cache effect is small (~0.2% lifetime cache read, cold savings negligible).
- **Kept** session-guard defaults (`hardStopMode: "note"`, `autoCompact: false`, `scope: "slice"`, `compactionTransfer: "handoff"`): `autoCompact` risks lossy child compactions without child handoffs; `block`/`handoff` risks blocking slices mid-audit.
- **Accepted** subagent session reuse as prompt-only (no default change): 35/35 new children first-step fresh 143,934 tokens/$0.0302 ≈1% of child cost; the reuse rule is already pinned (SR1).
- **Fixed** output-note persistence: `sessionOutputNoteWarned` and `pendingSessionOutputNote` are stored in the persisted session-output subset and OR-merged across reloads, so the one-shot session-output note fires once per session and a reload above 2M cannot re-queue it (commit `fix(cache): persist one-shot session output note flag`).
