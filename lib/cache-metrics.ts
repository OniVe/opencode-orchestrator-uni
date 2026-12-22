/**
 * cache-metrics — pure per-step prompt-cache accounting shared by diagnostics
 * and live harnesses.
 *
 * Leaf module: no runtime imports, no host types. The cold-miss rule mirrors
 * `DEFAULT_COST_GUARD` / `isColdMiss` in `session-budget-state`: a step is cold
 * when its `cacheRead` is known and small, its fresh prompt (`input +
 * cacheWrite`) is large, and its total prompt crosses the floor. Absence of
 * `cacheRead` is never a cold miss.
 */

/** Cold-miss thresholds; the defaults match `DEFAULT_COST_GUARD`. */
export interface CacheColdMissThresholds {
  readonly coldMissInputTokens: number
  readonly coldMissCacheTokens: number
  readonly coldMissPromptTokens: number
}

/** Default thresholds: 130k fresh, at most 20k cache read, at least 150k prompt. */
export const CACHE_COLD_MISS_DEFAULTS: CacheColdMissThresholds = {
  coldMissInputTokens: 130_000,
  coldMissCacheTokens: 20_000,
  coldMissPromptTokens: 150_000,
}

/** One assistant step's usage input (host shape or cumulative delta). */
export interface CacheStepUsage {
  readonly input: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
  readonly output?: number
  readonly costUsd?: number
}

/** One step with derived token buckets and its cold classification. */
export interface CacheStepMetrics {
  readonly input: number
  /** Absent when the event carried no finite cache read (never cold). */
  readonly cacheRead?: number
  readonly cacheWrite: number
  readonly output: number
  readonly costUsd: number
  /** `input + cacheWrite`. */
  readonly fresh: number
  /** `input + cacheRead + cacheWrite`. */
  readonly prompt: number
  readonly cold: boolean
}

/** Aggregate cache/cost summary; rates are finite and `0` without data. */
export interface CacheSummary {
  readonly steps: number
  readonly promptTokens: number
  readonly freshInput: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly output: number
  readonly costUsd: number
  /** `cacheRead / (freshInput + cacheRead)`, lifetime including cold steps. */
  readonly hitRate: number
  /** Same ratio over non-cold steps only; `0` without warm prompt tokens. */
  readonly warmHitRate: number
  readonly coldMisses: number
  readonly coldMissInputTokens: number
}

function nonNegative(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined
}

/** Classify one step: sanitize hostile values, derive fresh/prompt, apply the cold rule. */
export function stepCacheMetrics(
  usage: CacheStepUsage,
  thresholds: CacheColdMissThresholds = CACHE_COLD_MISS_DEFAULTS,
): CacheStepMetrics {
  const input = nonNegative(usage.input) ?? 0
  const cacheRead = nonNegative(usage.cacheRead)
  const cacheWrite = nonNegative(usage.cacheWrite) ?? 0
  const output = nonNegative(usage.output) ?? 0
  const costUsd = nonNegative(usage.costUsd) ?? 0
  const fresh = input + cacheWrite
  const prompt = fresh + (cacheRead ?? 0)
  const cold =
    cacheRead !== undefined &&
    fresh >= thresholds.coldMissInputTokens &&
    cacheRead <= thresholds.coldMissCacheTokens &&
    prompt >= thresholds.coldMissPromptTokens
  return { input, cacheRead, cacheWrite, output, costUsd, fresh, prompt, cold }
}

/** Summarize steps: lifetime hit rate includes cold steps, warm hit rate excludes them. */
export function summarizeCacheSteps(
  steps: readonly CacheStepUsage[],
  thresholds: CacheColdMissThresholds = CACHE_COLD_MISS_DEFAULTS,
): CacheSummary {
  let promptTokens = 0
  let freshInput = 0
  let cacheRead = 0
  let cacheWrite = 0
  let output = 0
  let costUsd = 0
  let warmFresh = 0
  let warmCacheRead = 0
  let coldMisses = 0
  let coldMissInputTokens = 0
  for (const step of steps) {
    const metrics = stepCacheMetrics(step, thresholds)
    const read = metrics.cacheRead ?? 0
    promptTokens += metrics.prompt
    freshInput += metrics.fresh
    cacheRead += read
    cacheWrite += metrics.cacheWrite
    output += metrics.output
    costUsd += metrics.costUsd
    if (metrics.cold) {
      coldMisses += 1
      coldMissInputTokens += metrics.fresh
    } else {
      warmFresh += metrics.fresh
      warmCacheRead += read
    }
  }
  const prompt = freshInput + cacheRead
  const hitRate = prompt > 0 ? cacheRead / prompt : 0
  const warmPrompt = warmFresh + warmCacheRead
  const warmHitRate = warmPrompt > 0 ? warmCacheRead / warmPrompt : 0
  return {
    steps: steps.length,
    promptTokens,
    freshInput,
    cacheRead,
    cacheWrite,
    output,
    costUsd,
    hitRate: Number.isFinite(hitRate) ? hitRate : 0,
    warmHitRate: Number.isFinite(warmHitRate) ? warmHitRate : 0,
    coldMisses,
    coldMissInputTokens,
  }
}

/**
 * Steady-state summary over turns after the first (seed) turn: turn 1 is
 * excluded so a one-time seed/cold start does not dilute the warm share.
 * Fewer than two turns produce the empty summary (all rates 0).
 */
export function summarizeSteadyTurns(
  turns: ReadonlyArray<ReadonlyArray<CacheStepUsage>>,
  thresholds: CacheColdMissThresholds = CACHE_COLD_MISS_DEFAULTS,
): CacheSummary {
  return summarizeCacheSteps(
    turns.slice(1).flatMap((steps) => steps),
    thresholds,
  )
}

/** Input of the `--min-warm-hit` gate decision. */
export interface MinWarmHitGateInput {
  /** Steady-state warm percent (turns 2..N): the only value the gate compares. */
  readonly steadyWarmPercent: number
  /** Summary warm percent including the seed by the cold rule: diagnostics only. */
  readonly summaryWarmPercent: number
  readonly minWarmHit?: number
}

export interface MinWarmHitGateResult {
  readonly pass: boolean
  readonly message?: string
}

/** Decide the `--min-warm-hit` gate: compare only steady-state warm percent with the threshold. */
export function evaluateMinWarmHitGate(input: MinWarmHitGateInput): MinWarmHitGateResult {
  const { steadyWarmPercent, summaryWarmPercent, minWarmHit } = input
  if (minWarmHit === undefined || steadyWarmPercent >= minWarmHit) return { pass: true }
  return {
    pass: false,
    message:
      `live-cache-smoke: FAIL steady-state warm hit ${steadyWarmPercent.toFixed(2)}% (turns 2..N) is below ` +
      `--min-warm-hit ${minWarmHit}% (summary warm incl. seed: ${summaryWarmPercent.toFixed(2)}%)`,
  }
}
