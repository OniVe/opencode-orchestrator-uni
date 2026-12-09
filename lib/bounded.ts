/**
 * Bounded waits for host APIs.
 *
 * `ctx.storage` and `ctx.session` are host-provided: a promise that never
 * settles must not hang plugin setup, a tool call or unload. Every call is
 * raced against a timer (and, when given, an abort signal); a timeout is a
 * typed `TimeoutError` with `code: "E_TIMEOUT"`, so a caller can answer with a
 * typed code or a partial body instead of waiting forever.
 *
 * `ms <= 0` (or a non-finite value) disables the bound: a test seam and the
 * documented "no bound" case, not a production default.
 */

/** Default bound for one host call (storage read/write, session list/get). */
export const DEFAULT_BOUNDED_WAIT_MS = 1000

/** Typed timeout of one bounded host call. */
export class TimeoutError extends Error {
  readonly code = "E_TIMEOUT"

  constructor(message = "operation timed out") {
    super(message)
    this.name = "TimeoutError"
  }
}

/** `true` for a `TimeoutError` or any error that carries `code: "E_TIMEOUT"`. */
export function isTimeoutError(error: unknown): error is Error {
  if (error instanceof TimeoutError) return true
  return typeof error === "object" && error !== null && (error as { readonly code?: unknown }).code === "E_TIMEOUT"
}

/**
 * Await `promise` for at most `ms`. The returned promise settles exactly like
 * `promise` or rejects with `TimeoutError`/`E_ABORTED`; the losing promise is
 * left attached (its rejection is handled by the race), so a late failure is
 * never an unhandled rejection.
 */
export async function boundedWait<T>(
  promise: Promise<T>,
  ms: number = DEFAULT_BOUNDED_WAIT_MS,
  what = "operation",
  signal?: AbortSignal,
): Promise<T> {
  if (!Number.isFinite(ms) || ms <= 0) return await promise
  if (signal?.aborted === true) throw new Error("E_ABORTED")
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(`${what} timed out after ${ms} ms`)), ms)
      ;(timer as { unref?: () => void }).unref?.()
    })
    const aborted =
      signal === undefined
        ? undefined
        : new Promise<never>((_, reject) => {
            onAbort = () => reject(new Error("E_ABORTED"))
            signal.addEventListener("abort", onAbort, { once: true })
          })
    return await Promise.race(aborted === undefined ? [promise, timeout] : [promise, timeout, aborted])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    if (onAbort !== undefined) signal?.removeEventListener("abort", onAbort)
  }
}
