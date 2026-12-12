import { describe, expect, test } from "bun:test"
import { retryWithBudget } from "./retry-budget"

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
