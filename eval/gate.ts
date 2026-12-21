/**
 * eval/gate.ts — pure regression gate for eval runs (no filesystem, no live models).
 *
 * `gateFailures(current, baseline)` compares one run against a stored baseline and
 * returns human-readable reasons; an empty list means PASS. The rules are
 * deliberately conservative (a regression is cheaper to investigate than a silent
 * quality drop):
 *
 * - every cell (`case::role`) in the current run must have a baseline pair;
 * - the current report must be schema-valid;
 * - `recallMajor` may not drop at all;
 * - `recall` may drop by at most `recallDrop` (default 0.10) in absolute terms;
 * - `costUsd` may exceed `baseline.costUsd * costFactor + costSlackUsd`
 *   (defaults 1.25 and $0.05) only when both numbers are known;
 * - team metrics (`team` block, see `eval/team-metrics.ts`) may not exceed the
 *   baseline plus their slack (`leadCostShare` +0.10, `cacheRewriteRatio` +0.05,
 *   `duplicateWakeRate` +0.05, `claimCollisions`/`staleLeaseReclaims` +0): a
 *   baseline that recorded a metric requires the current run to record it too,
 *   while a historical baseline without the block keeps gating as before;
 * - an empty baseline or an empty current run is a failure;
 * - an incomplete run (a budget stop, fewer records than planned cells) is a
 *   failure on its own (`gateCompleteness`);
 * - every cell the baseline measured must be executed again
 *   (`gateBaselineCoverage`): a shorter current run is a failure by default
 *   because the missing cells were not re-measured; `allowSubset`
 *   (CLI `--allow-subset`) turns the missing cells into a warning and lets the
 *   metric rules decide;
 * - the run provenance must match the baseline when both sides record it
 *   (`locale`, `promptHashes`): a different locale or prompt hash is a failure
 *   (`gateProvenanceFailures`). `allowStale` (CLI `--allow-stale-provenance`)
 *   moves such a mismatch to a warning for historical baselines captured before
 *   a prompt edit, while a missing provenance block stays a failure.
 *
 * Repeated runs of one cell (`--repeats`, `RunRecord.repeat`) are aggregated by
 * `aggregateRuns` before the comparison: mean recall/cost, valid only when every
 * repeat is valid (policy in `eval/README.md`). A one-run baseline aggregates to
 * itself, so the historical baseline format keeps working unchanged.
 *
 * The caller owns IO (reading the baseline file, mapping run records); keeping
 * this module pure lets `test/eval-gate.test.ts` cover every rule without models.
 */
import { TEAM_METRIC_KEYS, type TeamMetricKey, type TeamMetrics } from "./team-metrics"

export interface GateRun {
  readonly case: string
  readonly role: string
  readonly reportValid: boolean
  readonly recall: number
  readonly recallMajor: number
  readonly costUsd?: number | null
  /** Optional team telemetry (`eval/team-metrics.ts`); absent on historical records. */
  readonly team?: TeamMetrics | null
}

export interface GateOptions {
  /** Allowed absolute `recall` drop versus the baseline (default 0.10). */
  readonly recallDrop?: number
  /** Multiplier applied to the baseline cost (default 1.25). */
  readonly costFactor?: number
  /** Fixed USD slack added to the scaled baseline cost (default 0.05). */
  readonly costSlackUsd?: number
  /** Allowed absolute increase of `leadCostShare` (default 0.10). */
  readonly leadCostShareSlack?: number
  /** Allowed absolute increase of `cacheRewriteRatio` (default 0.05). */
  readonly cacheRewriteRatioSlack?: number
  /** Allowed absolute increase of `duplicateWakeRate` (default 0.05). */
  readonly duplicateWakeRateSlack?: number
  /** Allowed increase of `claimCollisions` (default 0: no new collisions). */
  readonly claimCollisionsSlack?: number
  /** Allowed increase of `staleLeaseReclaims` (default 0: no new stale reclaims). */
  readonly staleLeaseReclaimsSlack?: number
}

const cellKey = (run: GateRun): string => `${run.case}::${run.role}`

/**
 * Completeness rules: a gate over a partial run cannot prove that the metrics
 * did not regress, because the missing cells were never measured. `planned` is
 * `cases × roles × repeats`; a budget stop is a failure even if the row count
 * happens to equal `planned` (the guard stopped before measuring a cell).
 */
export function gateCompleteness(planned: number, executed: number, budgetExceeded: boolean): string[] {
  const failures: string[] = []
  if (budgetExceeded) {
    failures.push("прогон остановлен по бюджету (budget exceeded): gate требует полного прогона")
  }
  if (executed !== planned) {
    failures.push(`исполнено ${executed} из ${planned} ячеек: gate требует полного прогона`)
  }
  return failures
}

/** Baseline-coverage result split into gate failures and `--allow-subset` warnings. */
export interface BaselineCoverage {
  /** Missing baseline cells: a failure unless `allowSubset` was requested. */
  readonly failures: string[]
  /** Missing baseline cells tolerated by `allowSubset`; never fail the gate. */
  readonly warnings: string[]
}

/**
 * Baseline coverage: every cell (`case::role`) the baseline measured must be
 * executed in the current run. `planned` in `gateCompleteness` is derived from
 * the arguments of **this** run, so a subset invocation (`--cases one`) makes
 * `planned === executed` and cannot notice that baseline cells were skipped.
 * Comparing the baseline key set closes that hole: by default a missing cell
 * fails (`baseline cell <id> was not executed`), because an unmeasured cell
 * cannot prove the absence of a regression. `allowSubset` (CLI
 * `--allow-subset`) is the explicit opt-in: the missing cells become one
 * warning (`baseline cells not executed: ...`) and the metric rules still run.
 * An extra current cell is not a coverage problem here; `gateFailures` already
 * fails it as having no baseline pair.
 */
export function gateBaselineCoverage(
  baselineCells: readonly string[],
  executedCells: readonly string[],
  allowSubset = false,
): BaselineCoverage {
  const executed = new Set(executedCells)
  const missing = [...new Set(baselineCells)].filter((cell) => !executed.has(cell)).sort()
  if (missing.length === 0) return { failures: [], warnings: [] }
  if (allowSubset) return { failures: [], warnings: [`baseline cells not executed: ${missing.join(", ")}`] }
  return { failures: missing.map((cell) => `baseline cell ${cell} was not executed`), warnings: [] }
}

/**
 * Scope checks of one `--gate` run: the run must cover its own plan
 * (`gateCompleteness`) and every cell of the baseline (`gateBaselineCoverage`).
 * `run.ts` feeds this helper, so the wiring of both rules is covered by the
 * tests: dropping the coverage half is a test failure, not just a missing line.
 */
export function gateRunScopeFailures(
  planned: number,
  executed: number,
  budgetExceeded: boolean,
  baselineCells: readonly string[],
  currentCells: readonly string[],
  allowSubset = false,
): BaselineCoverage {
  const coverage = gateBaselineCoverage(baselineCells, currentCells, allowSubset)
  return {
    failures: [...gateCompleteness(planned, executed, budgetExceeded), ...coverage.failures],
    warnings: coverage.warnings,
  }
}

/** Plain-object view of an unknown provenance block (arrays and primitives are rejected). */
function provenanceRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

/** Every non-empty string value of a `promptHashes`-like record. */
function stringRecord(value: unknown): Record<string, string> | undefined {
  const record = provenanceRecord(value)
  if (record === undefined) return undefined
  const out: Record<string, string> = {}
  for (const [key, item] of Object.entries(record)) if (typeof item === "string") out[key] = item
  return out
}

/** Provenance comparison split into gate failures and tolerated stale-provenance warnings. */
export interface ProvenanceCheck {
  /** Violations that must fail the gate (strict mode, or a missing provenance block). */
  readonly failures: string[]
  /** Stale-provenance mismatches tolerated by `allowStale`; never fail the gate. */
  readonly warnings: string[]
}

/**
 * Provenance rules: a gate run must measure the same prompts as the baseline.
 * Both sides are compared only when the field is present, so historical
 * baselines without `locale`/`promptHashes` keep gating. A different locale or
 * a prompt hash that differs (including a prompt present on one side only) is a
 * failure: the metric comparison would silently mix two different prompt sets.
 *
 * `allowStale` (CLI `--allow-stale-provenance`) is the explicit opt-in for a
 * historical baseline captured before a prompt edit: a `locale`/`promptHashes`
 * mismatch is returned as a warning instead of a failure. A missing provenance
 * block on either side is always a failure — the flag tolerates a stale
 * comparison, not an unverifiable one.
 */
export function gateProvenanceFailures(current: unknown, baseline: unknown, allowStale = false): ProvenanceCheck {
  const cur = provenanceRecord(current)
  const old = provenanceRecord(baseline)
  if (cur === undefined || old === undefined) {
    const missing: string[] = []
    if (cur === undefined) missing.push("текущий прогон не содержит provenance: сравнение промптов невозможно")
    if (old === undefined) missing.push("baseline не содержит provenance: сравнение промптов невозможно")
    return { failures: missing, warnings: [] }
  }

  const problems: string[] = []
  const curLocale = typeof cur.locale === "string" && cur.locale !== "" ? cur.locale : undefined
  const oldLocale = typeof old.locale === "string" && old.locale !== "" ? old.locale : undefined
  if (curLocale !== undefined && oldLocale !== undefined && curLocale !== oldLocale) {
    problems.push(`locale: текущий ${curLocale} ≠ baseline ${oldLocale}`)
  }

  const curHashes = stringRecord(cur.promptHashes)
  const oldHashes = stringRecord(old.promptHashes)
  if (curHashes !== undefined && oldHashes !== undefined) {
    const keys = [...new Set([...Object.keys(curHashes), ...Object.keys(oldHashes)])].sort()
    for (const key of keys) {
      const a = curHashes[key]
      const b = oldHashes[key]
      if (a === undefined || b === undefined) {
        problems.push(`promptHashes: ${key} отсутствует ${a === undefined ? "в текущем прогоне" : "в baseline"}`)
      } else if (a !== b) {
        problems.push(`promptHashes: ${key} различается с baseline`)
      }
    }
  }
  return allowStale ? { failures: [], warnings: problems } : { failures: problems, warnings: [] }
}

const isNumber = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value)

function teamSlack(key: TeamMetricKey, opts: GateOptions): number {
  switch (key) {
    case "leadCostShare":
      return opts.leadCostShareSlack ?? 0.1
    case "cacheRewriteRatio":
      return opts.cacheRewriteRatioSlack ?? 0.05
    case "duplicateWakeRate":
      return opts.duplicateWakeRateSlack ?? 0.05
    case "claimCollisions":
      return opts.claimCollisionsSlack ?? 0
    case "staleLeaseReclaims":
      return opts.staleLeaseReclaimsSlack ?? 0
  }
}

/** Every gate violation; `[]` means the current run does not regress the baseline. */
export function gateFailures(
  current: readonly GateRun[],
  baseline: readonly GateRun[],
  opts: GateOptions = {},
): string[] {
  const recallDrop = opts.recallDrop ?? 0.1
  const costFactor = opts.costFactor ?? 1.25
  const costSlackUsd = opts.costSlackUsd ?? 0.05

  const failures: string[] = []
  if (baseline.length === 0) failures.push("baseline пуст: сравнивать не с чем")
  if (current.length === 0) failures.push("текущий прогон пуст: нет ни одной ячейки")
  // Пустая сторона уже провалила gate: не дублируем «нет пары» по каждой ячейке.
  if (failures.length > 0) return failures

  const index = new Map(baseline.map((run) => [cellKey(run), run]))
  for (const run of current) {
    const id = cellKey(run)
    const old = index.get(id)
    if (!old) {
      failures.push(`${id}: нет пары в baseline`)
      continue
    }
    if (!run.reportValid) failures.push(`${id}: отчёт невалиден`)
    if (run.recallMajor < old.recallMajor) {
      failures.push(`${id}: recall MAJOR ${run.recallMajor} < baseline ${old.recallMajor}`)
    }
    if (run.recall < old.recall - recallDrop) {
      failures.push(`${id}: recall ${run.recall} < baseline ${old.recall} - ${recallDrop}`)
    }
    if (isNumber(run.costUsd) && isNumber(old.costUsd)) {
      const threshold = old.costUsd * costFactor + costSlackUsd
      if (run.costUsd > threshold) {
        failures.push(
          `${id}: стоимость $${run.costUsd.toFixed(4)} > baseline $${old.costUsd.toFixed(4)} × ${costFactor} + $${costSlackUsd}`,
        )
      }
    }
    for (const key of TEAM_METRIC_KEYS) {
      const oldValue = old.team?.[key]
      if (!isNumber(oldValue)) continue
      const curValue = run.team?.[key]
      if (!isNumber(curValue)) {
        failures.push(`${id}: ${key} отсутствует в текущем прогоне (baseline ${oldValue})`)
        continue
      }
      const slack = teamSlack(key, opts)
      if (curValue > oldValue + slack) {
        failures.push(`${id}: ${key} ${curValue} > baseline ${oldValue} + ${slack}`)
      }
    }
  }
  return failures
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length

/**
 * Aggregate repeated runs of one cell (`case::role`) before gate comparison.
 *
 * Policy (documented in `eval/README.md`):
 * - `recall` / `recallMajor` — arithmetic mean over the repeats;
 * - `costUsd` — mean over the repeats, but only when every repeat reports a
 *   finite cost; one unknown cost makes the aggregate unknown and the cost rule
 *   is skipped instead of guessing (mean tracks the expected per-run budget;
 *   the gate's 1.25× + $0.05 slack already covers single-run noise);
 * - `reportValid` — true only when every repeat is valid.
 *
 * A cell with a single run (historical baseline) aggregates to itself.
 */
export function aggregateRuns(runs: readonly GateRun[]): GateRun[] {
  const groups = new Map<string, GateRun[]>()
  for (const run of runs) {
    const key = cellKey(run)
    const group = groups.get(key)
    if (group === undefined) groups.set(key, [run])
    else group.push(run)
  }

  const aggregated: GateRun[] = []
  for (const group of groups.values()) {
    const first = group[0]!
    let costUsd: number | undefined
    if (group.every((run) => isNumber(run.costUsd))) {
      costUsd = mean(group.map((run) => run.costUsd as number))
    }
    // A team metric aggregates to its mean only when every repeat measured it.
    const team: { -readonly [K in TeamMetricKey]?: number } = {}
    for (const key of TEAM_METRIC_KEYS) {
      if (group.every((run) => isNumber(run.team?.[key]))) {
        team[key] = mean(group.map((run) => run.team?.[key] as number))
      }
    }
    aggregated.push({
      case: first.case,
      role: first.role,
      reportValid: group.every((run) => run.reportValid),
      recall: mean(group.map((run) => run.recall)),
      recallMajor: mean(group.map((run) => run.recallMajor)),
      costUsd,
      ...(Object.keys(team).length === 0 ? {} : { team }),
    })
  }
  return aggregated
}

/** Aggregate repeats on both sides, then apply the usual gate rules. */
export function aggregateGateRuns(
  current: readonly GateRun[],
  baseline: readonly GateRun[],
  opts: GateOptions = {},
): string[] {
  return gateFailures(aggregateRuns(current), aggregateRuns(baseline), opts)
}
