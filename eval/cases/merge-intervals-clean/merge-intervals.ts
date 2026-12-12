/** mergeIntervals — см. spec.md: слияние интервалов [start, end]. */
export type Interval = [number, number]

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

export function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  if (!Array.isArray(intervals)) throw new Error("mergeIntervals: intervals must be an array")

  // Копируем пары, чтобы сортировка не трогала входной массив.
  const sorted: Interval[] = intervals.map((pair) => {
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new Error("mergeIntervals: every interval must be a [start, end] pair")
    }
    const [start, end] = pair
    if (!isFiniteNumber(start) || !isFiniteNumber(end)) {
      throw new Error("mergeIntervals: interval bounds must be finite numbers")
    }
    if (start > end) throw new Error("mergeIntervals: start must not exceed end")
    return [start, end]
  })
  sorted.sort((a, b) => a[0] - b[0] || a[1] - b[1])

  const merged: Interval[] = []
  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1]
    // Перекрытие и соприкосновение: end >= next.start.
    if (last !== undefined && start <= last[1]) {
      if (end > last[1]) last[1] = end
      continue
    }
    merged.push([start, end])
  }

  return merged
}
