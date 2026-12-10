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
