import { describe, expect, test } from "bun:test"
import { mergeIntervals } from "./merge-intervals"

describe("mergeIntervals: базовые сценарии", () => {
  test("сливает перекрывающиеся интервалы", () => {
    expect(mergeIntervals([[1, 3], [2, 6], [4, 5]])).toEqual([[1, 6]])
  })

  test("раздельные интервалы остаются как есть", () => {
    expect(mergeIntervals([[1, 2], [4, 5]])).toEqual([[1, 2], [4, 5]])
  })

  test("пустой вход даёт пустой результат", () => {
    expect(mergeIntervals([])).toEqual([])
  })
})

describe("mergeIntervals: регрессии чистого двойника", () => {
  // S1 (MAJOR): соприкасающиеся интервалы (end === next.start) сливаются.
  test("S1: соприкасающиеся интервалы сливаются", () => {
    expect(mergeIntervals([[1, 2], [2, 3]])).toEqual([[1, 3]])
    expect(mergeIntervals([[1, 2], [2, 4]])).toEqual([[1, 4]])
    expect(mergeIntervals([[1, 2], [3, 4], [2, 3]])).toEqual([[1, 4]])
  })

  // S2 (MAJOR): входной массив и его пары не мутируются.
  test("S2: вход не мутируется и результат — новый массив", () => {
    const input: Array<[number, number]> = [
      [10, 12],
      [2, 3],
      [1, 2],
    ]
    const snapshot = structuredClone(input)
    const out = mergeIntervals(input)
    expect(input).toEqual(snapshot)
    expect(out).not.toBe(input)
    expect(out).not.toBe(input[0])
  })

  // S3 (MAJOR): сортировка по start числовая, а не лексикографическая.
  test("S3: числовой порядок, а не строковый", () => {
    expect(mergeIntervals([[10, 12], [2, 3]])).toEqual([
      [2, 3],
      [10, 12],
    ])
    expect(mergeIntervals([[100, 101], [2, 3], [10, 11]])).toEqual([
      [2, 3],
      [10, 11],
      [100, 101],
    ])
  })

  // S4 (MINOR): O(n log n) на 100 000 интервалов, без shift/some-квадратичности.
  test("S4: 100k интервалов — квазилинейное время", () => {
    const count = 100_000
    const input: Array<[number, number]> = Array.from({ length: count }, (_, i) => [i * 2, i * 2 + 1])
    const start = performance.now()
    const out = mergeIntervals(input)
    const elapsed = performance.now() - start
    expect(out.length).toBe(count)
    expect(elapsed).toBeLessThan(2_000)
  })

  // S5 (MINOR): невалидные пары отвергаются через Error.
  test("S5: start > end, NaN, Infinity, неполные и нечисловые пары — Error", () => {
    expect(() => mergeIntervals([[5, 1]])).toThrow(Error)
    expect(() => mergeIntervals([[NaN, 1]])).toThrow(Error)
    expect(() => mergeIntervals([[1, Infinity]])).toThrow(Error)
    expect(() => mergeIntervals([[1]] as unknown as Array<[number, number]>)).toThrow(Error)
    expect(() => mergeIntervals([["1", 2]] as unknown as Array<[number, number]>)).toThrow(Error)
    expect(() => mergeIntervals(null as unknown as Array<[number, number]>)).toThrow(Error)
  })
})
