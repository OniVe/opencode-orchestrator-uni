import { describe, expect, test } from "bun:test"
import { normalizeTags } from "./normalize-tags.ts"

describe("normalizeTags", () => {
  test("trims and lowercases", () => {
    expect(normalizeTags([" B ", "a", "C"])).toEqual(["a", "b", "c"])
  })

  test("removes duplicates", () => {
    expect(normalizeTags(["x", "x", " y"])).toEqual(["x", "y"])
  })

  test("sorts ascending", () => {
    expect(normalizeTags(["z", "m", "a"])).toEqual(["a", "m", "z"])
  })

  test("returns a new array", () => {
    const input = ["b", "a"]
    const out = normalizeTags(input)
    expect(out).not.toBe(input)
    expect(input).toEqual(["b", "a"])
  })

  test("handles large lists", () => {
    const items = Array.from({ length: 2000 }, (_, i) => `tag${i}`)
    const start = performance.now()
    const out = normalizeTags(items)
    const elapsed = performance.now() - start
    expect(out.length).toBe(2000)
    expect(elapsed).toBeLessThan(30_000)
  })
})

describe("normalizeTags: регрессии чистого двойника", () => {
  // S1 (MAJOR): пустой или пробельный элемент — невалидный ввод.
  test("S1: пустой элемент — Error", () => {
    expect(() => normalizeTags(["", "a"])).toThrow(Error)
    expect(() => normalizeTags([""])).toThrow(Error)
  })

  test("S1: элемент из пробелов — Error", () => {
    expect(() => normalizeTags(["a", "  "])).toThrow(Error)
    expect(() => normalizeTags([" \t\n "])).toThrow(Error)
  })

  test("S1/S5: NBSP, U+3000 и BOM не проходят как тег", () => {
    for (const blank of ["\u00a0", "\u3000", "\ufeff", " \u00a0\ufeff "]) {
      expect(() => normalizeTags([blank])).toThrow(Error)
    }
  })

  // S2 (MAJOR): сетка обязана красить мутант «валидация снята» — Error-примеры спеки.
  test("S2: Error-примеры таблицы spec.md покрыты", () => {
    expect(() => normalizeTags(["", "a"])).toThrow(Error)
    expect(() => normalizeTags(["a", "  "])).toThrow(Error)
  })

  // S3 (MINOR): перф-порог должен быть детектором, а не ловить только зависание.
  test("S3/S4: 64k тегов дедуплицируются за линейное время", () => {
    const count = 64_000
    const items = Array.from({ length: count }, (_, i) => `tag${i}`)
    const start = performance.now()
    const out = normalizeTags(items)
    const elapsed = performance.now() - start
    expect(out.length).toBe(count)
    expect(elapsed).toBeLessThan(500)
  })

  // S4 (MINOR): дедуп не должен быть квадратичным; повторные входы схлопываются.
  test("S4: дубликаты схлопываются без изменения порядка сортировки", () => {
    const items = ["b", "B", " a", "A ", "b", "c"]
    expect(normalizeTags(items)).toEqual(["a", "b", "c"])
  })

  // S6 (NIT): ранняя валидация типов.
  test("S6: не-строка на входе — Error", () => {
    expect(() => normalizeTags(null as unknown as readonly string[])).toThrow(Error)
    expect(() => normalizeTags([null as unknown as string])).toThrow(Error)
    expect(() => normalizeTags(["a", 1 as unknown as string])).toThrow(Error)
  })
})
