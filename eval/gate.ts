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
 * - an empty baseline or an empty current run is a failure;
 * - an incomplete run (a budget stop, fewer records than planned cells) is a
 *   failure on its own (`gateCompleteness`).
 *
 * Repeated runs of one cell (`--repeats`, `RunRecord.repeat`) are aggregated by
 * `aggregateRuns` before the comparison: mean recall/cost, valid only when every
 * repeat is valid (policy in `eval/README.md`). A one-run baseline aggregates to
 * itself, so the historical baseline format keeps working unchanged.
 *
 * The caller owns IO (reading the baseline file, mapping run records); keeping
 * this module pure lets `test/eval-gate.test.ts` cover every rule without models.
 */

export interface GateRun {
  readonly case: string
  readonly role: string
  readonly reportValid: boolean
  readonly recall: number
  readonly recallMajor: number
  readonly costUsd?: number | null
}

export interface GateOptions {
  /** Allowed absolute `recall` drop versus the baseline (default 0.10). */
  readonly recallDrop?: number
  /** Multiplier applied to the baseline cost (default 1.25). */
  readonly costFactor?: number
  /** Fixed USD slack added to the scaled baseline cost (default 0.05). */
  readonly costSlackUsd?: number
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

const isNumber = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isFinite(value)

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
    aggregated.push({
      case: first.case,
      role: first.role,
      reportValid: group.every((run) => run.reportValid),
      recall: mean(group.map((run) => run.recall)),
      recallMajor: mean(group.map((run) => run.recallMajor)),
      costUsd,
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
