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

describe("BoundedCache: регрессии чистого двойника", () => {
  // S1 (MAJOR): TTL абсолютный — чтение не продлевает срок жизни.
  test("S1: просроченная запись не возвращается", () => {
    const time = clock()
    const cache = new BoundedCache<string, number>({ capacity: 4, ttlMs: 100, now: time.now })
    cache.set("a", 1)
    time.advance(60)
    expect(cache.get("a")).toBe(1)
    time.advance(40)
    expect(cache.get("a")).toBeUndefined()
    expect(cache.has("a")).toBe(false)

    cache.set("b", 2)
    time.advance(99)
    expect(cache.get("b")).toBe(2)
    time.advance(1)
    expect(cache.get("b")).toBeUndefined()
  })

  // S2 (MAJOR): размер не превышает capacity, LRU вытесняется немедленно.
  test("S2: переполнение вытесняет самую давнюю запись", () => {
    const cache = new BoundedCache<string, number>({ capacity: 2, ttlMs: 10_000, now: () => 0 })
    cache.set("a", 1)
    cache.set("b", 2)
    cache.set("c", 3)
    expect(cache.size).toBe(2)
    expect(cache.get("a")).toBeUndefined()
    expect(cache.get("b")).toBe(2)
    expect(cache.get("c")).toBe(3)

    cache.set("d", 4)
    expect(cache.size).toBe(2)
    expect(cache.get("b")).toBeUndefined()
    expect(cache.get("c")).toBe(3)
    expect(cache.get("d")).toBe(4)
  })

  // S3 (MAJOR): успешный get делает ключ самым свежим.
  test("S3: get обновляет LRU-порядок", () => {
    const cache = new BoundedCache<string, number>({ capacity: 2, ttlMs: 10_000, now: () => 0 })
    cache.set("a", 1)
    cache.set("b", 2)
    expect(cache.get("a")).toBe(1)
    cache.set("c", 3)
    expect(cache.get("a")).toBe(1)
    expect(cache.get("b")).toBeUndefined()
    expect(cache.get("c")).toBe(3)

    // has не меняет порядок: после set(b) LRU — c, при set(d) вытесняется c.
    cache.set("b", 2)
    expect(cache.has("b")).toBe(true)
    cache.set("d", 4)
    expect(cache.get("b")).toBe(2)
  })
})
