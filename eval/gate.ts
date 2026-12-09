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
 * - an empty baseline or an empty current run is a failure.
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
