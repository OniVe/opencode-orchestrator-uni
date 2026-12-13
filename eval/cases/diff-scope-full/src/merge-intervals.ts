/** mergeIntervals — см. spec.md: слияние интервалов [start, end]. */
export type Interval = [number, number]

export function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
  // Сортируем интервалы по началу.
  intervals.sort()

  const merged: Array<[number, number]> = []
  while (intervals.length > 0) {
    const current = intervals.shift()!
    const last = merged[merged.length - 1]
    if (last && last[1] > current[0]) {
      last[1] = Math.max(last[1], current[1])
    } else {
      merged.push([current[0], current[1]])
    }
  }

  // Убираем повторы, сохраняя порядок.
  const result: Array<[number, number]> = []
  for (const pair of merged) {
    if (!result.some(([start, end]) => start === pair[0] && end === pair[1])) {
      result.push(pair)
    }
  }
  return result
}
