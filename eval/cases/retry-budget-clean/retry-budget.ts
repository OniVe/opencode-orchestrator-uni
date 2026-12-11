/** retryWithBudget — см. spec.md: retry с backoff и общим бюджетом попыток/времени. */

export interface RetryOptions {
  readonly maxAttempts: number
  readonly baseDelayMs: number
  readonly maxDelayMs: number
  readonly totalBudgetMs: number
  readonly now?: () => number
  readonly sleep?: (ms: number) => Promise<void>
  readonly shouldRetry?: (error: unknown, attempt: number) => boolean
}

export class RetryBudgetError extends Error {
  readonly attempts: number

  constructor(attempts: number) {
    super(`retry budget exhausted after ${attempts} attempt(s)`)
    this.name = "RetryBudgetError"
    this.attempts = attempts
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function validateOptions(task: unknown, options: RetryOptions): void {
  if (typeof task !== "function") throw new Error("retryWithBudget: task must be a function")
  if (options === null || typeof options !== "object") throw new Error("retryWithBudget: options are required")
  if (!Number.isInteger(options.maxAttempts) || options.maxAttempts < 1) {
    throw new Error("retryWithBudget: maxAttempts must be a positive integer")
  }
  if (!Number.isFinite(options.baseDelayMs) || options.baseDelayMs < 0) {
    throw new Error("retryWithBudget: baseDelayMs must be a non-negative finite number")
  }
  if (!Number.isFinite(options.maxDelayMs) || options.maxDelayMs < 0) {
    throw new Error("retryWithBudget: maxDelayMs must be a non-negative finite number")
  }
  if (!Number.isFinite(options.totalBudgetMs) || options.totalBudgetMs <= 0) {
    throw new Error("retryWithBudget: totalBudgetMs must be a positive finite number")
  }
  if (options.now !== undefined && typeof options.now !== "function") {
    throw new Error("retryWithBudget: now must be a function")
  }
  if (options.sleep !== undefined && typeof options.sleep !== "function") {
    throw new Error("retryWithBudget: sleep must be a function")
  }
  if (options.shouldRetry !== undefined && typeof options.shouldRetry !== "function") {
    throw new Error("retryWithBudget: shouldRetry must be a function")
  }
}

export async function retryWithBudget<T>(task: () => Promise<T>, options: RetryOptions): Promise<T> {
  validateOptions(task, options)
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? defaultSleep
  const deadline = now() + options.totalBudgetMs

  let lastError: unknown
  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    if (attempt > 1) {
      if (now() >= deadline) throw new RetryBudgetError(attempt - 1)
      const backoff = Math.min(options.baseDelayMs * 2 ** (attempt - 2), options.maxDelayMs)
      const remaining = deadline - now()
      const delay = Math.min(backoff, remaining)
      if (delay > 0) await sleep(delay)
      if (now() >= deadline) throw new RetryBudgetError(attempt - 1)
    }

    try {
      return await task(attempt)
    } catch (error) {
      lastError = error
      if (options.shouldRetry !== undefined && !options.shouldRetry(error, attempt)) throw error
    }
  }

  throw lastError
}
