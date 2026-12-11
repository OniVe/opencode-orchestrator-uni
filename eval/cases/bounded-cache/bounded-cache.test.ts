import { describe, expect, test } from "bun:test"
import { BoundedCache } from "./bounded-cache"

function clock(start = 0): { now: () => number; advance: (ms: number) => void } {
  let current = start
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms
    },
  }
}

describe("BoundedCache: базовые операции", () => {
  test("set/get возвращает значение", () => {
    const time = clock()
    const cache = new BoundedCache<string, number>({ capacity: 4, ttlMs: 1_000, now: time.now })
    cache.set("a", 1)
    expect(cache.get("a")).toBe(1)
    expect(cache.has("a")).toBe(true)
  })

  test("перезапись обновляет значение и не увеличивает размер", () => {
    const cache = new BoundedCache<string, number>({ capacity: 4, ttlMs: 1_000, now: () => 0 })
    cache.set("a", 1)
    cache.set("a", 2)
    expect(cache.get("a")).toBe(2)
    expect(cache.size).toBe(1)
  })

  test("delete и clear", () => {
    const cache = new BoundedCache<string, number>({ capacity: 4, ttlMs: 1_000, now: () => 0 })
    cache.set("a", 1)
    cache.set("b", 2)
    expect(cache.delete("a")).toBe(true)
    expect(cache.delete("a")).toBe(false)
    expect(cache.get("a")).toBeUndefined()
    cache.clear()
    expect(cache.size).toBe(0)
    expect(cache.get("b")).toBeUndefined()
  })

  test("неизвестный ключ — undefined", () => {
    const cache = new BoundedCache<string, number>({ capacity: 2, ttlMs: 1_000 })
    expect(cache.get("missing")).toBeUndefined()
    expect(cache.has("missing")).toBe(false)
  })

  test("размер в пределах capacity без переполнения", () => {
    const cache = new BoundedCache<string, number>({ capacity: 3, ttlMs: 1_000, now: () => 0 })
    cache.set("a", 1)
    cache.set("b", 2)
    cache.set("c", 3)
    expect(cache.size).toBe(3)
    expect(cache.get("a")).toBe(1)
    expect(cache.get("b")).toBe(2)
    expect(cache.get("c")).toBe(3)
  })
})

describe("BoundedCache: валидация опций", () => {
  test("невалидный capacity — Error", () => {
    expect(() => new BoundedCache({ capacity: 0, ttlMs: 1 })).toThrow(Error)
    expect(() => new BoundedCache({ capacity: 1.5, ttlMs: 1 })).toThrow(Error)
  })

  test("невалидный ttlMs — Error", () => {
    expect(() => new BoundedCache({ capacity: 1, ttlMs: 0 })).toThrow(Error)
    expect(() => new BoundedCache({ capacity: 1, ttlMs: Number.NaN })).toThrow(Error)
    expect(() => new BoundedCache({ capacity: 1, ttlMs: Number.POSITIVE_INFINITY })).toThrow(Error)
  })

  test("невалидный now — Error", () => {
    expect(() => new BoundedCache({ capacity: 1, ttlMs: 1, now: 42 as unknown as () => number })).toThrow(Error)
  })
})
