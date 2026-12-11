import { describe, expect, test } from "bun:test"
import { RetryBudgetError, retryWithBudget } from "./retry-budget"

const baseOptions = {
  maxAttempts: 3,
  baseDelayMs: 10,
  maxDelayMs: 100,
  totalBudgetMs: 10_000,
  now: () => 0,
  sleep: async () => {},
}

describe("retryWithBudget: успешные сценарии", () => {
  test("возвращает результат с первой попытки", async () => {
    const attempts: number[] = []
    const result = await retryWithBudget(
      async (attempt) => {
        attempts.push(attempt)
        return 42
      },
      baseOptions,
    )
    expect(result).toBe(42)
    expect(attempts).toEqual([1])
  })

  test("повторяет до успеха и передаёт номер попытки", async () => {
    const attempts: number[] = []
    const result = await retryWithBudget(
      async (attempt) => {
        attempts.push(attempt)
        if (attempt < 3) throw new Error(`fail ${attempt}`)
        return "ok"
      },
      baseOptions,
    )
    expect(result).toBe("ok")
    expect(attempts).toEqual([1, 2, 3])
  })

  test("shouldRetry=false пробрасывает исходную ошибку сразу", async () => {
    const boom = new Error("boom")
    let calls = 0
    await expect(
      retryWithBudget(
        async () => {
          calls += 1
          throw boom
        },
        { ...baseOptions, shouldRetry: () => false },
      ),
    ).rejects.toBe(boom)
    expect(calls).toBe(1)
  })
})

describe("retryWithBudget: валидация опций", () => {
  test("невалидный maxAttempts — Error", async () => {
    await expect(retryWithBudget(async () => 1, { ...baseOptions, maxAttempts: 0 })).rejects.toThrow(Error)
    await expect(retryWithBudget(async () => 1, { ...baseOptions, maxAttempts: 1.5 })).rejects.toThrow(Error)
  })

  test("невалидные задержки и бюджет — Error", async () => {
    await expect(retryWithBudget(async () => 1, { ...baseOptions, baseDelayMs: -1 })).rejects.toThrow(Error)
    await expect(retryWithBudget(async () => 1, { ...baseOptions, maxDelayMs: Number.NaN })).rejects.toThrow(Error)
    await expect(retryWithBudget(async () => 1, { ...baseOptions, totalBudgetMs: 0 })).rejects.toThrow(Error)
    await expect(retryWithBudget(async () => 1, { ...baseOptions, totalBudgetMs: Number.POSITIVE_INFINITY })).rejects.toThrow(
      Error,
    )
  })

  test("не-функции — Error", async () => {
    await expect(retryWithBudget(null as unknown as () => Promise<number>, baseOptions)).rejects.toThrow(Error)
    await expect(
      retryWithBudget(async () => 1, { ...baseOptions, now: 42 as unknown as () => number }),
    ).rejects.toThrow(Error)
    await expect(
      retryWithBudget(async () => 1, { ...baseOptions, sleep: 42 as unknown as (ms: number) => Promise<void> }),
    ).rejects.toThrow(Error)
  })
})

describe("retryWithBudget: регрессии чистого двойника", () => {
  // S1 (MAJOR): постоянная ошибка ограничена maxAttempts, а не бесконечным циклом.
  test("S1: maxAttempts ограничивает число попыток", async () => {
    const clock = { t: 0 }
    let calls = 0
    const boom = new Error("boom")
    await expect(
      retryWithBudget(
        async () => {
          calls += 1
          throw boom
        },
        {
          maxAttempts: 3,
          baseDelayMs: 1,
          maxDelayMs: 1,
          totalBudgetMs: 1_000_000,
          now: () => clock.t,
          sleep: async (ms) => {
            clock.t += ms
          },
        },
      ),
    ).rejects.toBe(boom)
    expect(calls).toBe(3)
  })

  // S2 (MAJOR): общий бюджет времени проверяется и включает задержки/время задачи.
  test("S2: исчерпанный бюджет — RetryBudgetError", async () => {
    const clock = { t: 0 }
    let calls = 0
    await expect(
      retryWithBudget(
        async () => {
          calls += 1
          clock.t += 30
          throw new Error("boom")
        },
        {
          maxAttempts: 10,
          baseDelayMs: 20,
          maxDelayMs: 20,
          totalBudgetMs: 100,
          now: () => clock.t,
          sleep: async (ms) => {
            clock.t += ms
          },
        },
      ),
    ).rejects.toBeInstanceOf(RetryBudgetError)
    expect(calls).toBe(2)
  })

  // S3 (MAJOR): после успеха нет дополнительного sleep — ни на первой, ни на третьей попытке.
  test("S3: при успехе лишней задержки нет", async () => {
    const waits: number[] = []
    const clock = { t: 0 }
    const result = await retryWithBudget(async () => 42, {
      maxAttempts: 3,
      baseDelayMs: 10,
      maxDelayMs: 100,
      totalBudgetMs: 1_000,
      now: () => clock.t,
      sleep: async (ms) => {
        waits.push(ms)
        clock.t += ms
      },
    })
    expect(result).toBe(42)
    expect(waits).toEqual([])

    const retryWaits: number[] = []
    let attempt = 0
    clock.t = 0
    const value = await retryWithBudget(
      async () => {
        attempt += 1
        if (attempt === 1) throw new Error("once")
        return "ok"
      },
      {
        maxAttempts: 3,
        baseDelayMs: 10,
        maxDelayMs: 100,
        totalBudgetMs: 1_000,
        now: () => clock.t,
        sleep: async (ms) => {
          retryWaits.push(ms)
          clock.t += ms
        },
      },
    )
    expect(value).toBe("ok")
    expect(retryWaits).toEqual([10])
  })
})
