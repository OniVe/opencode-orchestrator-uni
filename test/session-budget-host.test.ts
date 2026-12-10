/**
 * session-budget-host: the bounded host call settles on exactly one outcome and
 * never leaves a late rejection unhandled.
 */
import { describe, expect, test } from "bun:test"
import { boundedSessionGet, type SessionGetLike } from "../lib/session-budget-host"

describe("boundedSessionGet", () => {
  test("resolved: the host answer passes through", async () => {
    const get: SessionGetLike = async ({ sessionID }) => ({ id: sessionID, location: { directory: "D:/x" } })
    const outcome = await boundedSessionGet(get, "s1", 100, new AbortController().signal)
    expect(outcome).toEqual({ status: "resolved", info: { id: "s1", location: { directory: "D:/x" } } })
  })

  test("timeout: a hung host is abandoned and its late rejection is consumed", async () => {
    let rejectLate: ((error: Error) => void) | undefined
    const get: SessionGetLike = () =>
      new Promise((_, reject) => {
        rejectLate = reject
      })
    const outcome = await boundedSessionGet(get, "s1", 5, new AbortController().signal)
    expect(outcome).toEqual({ status: "timeout" })
    rejectLate?.(new Error("late"))
    // Let the attached rejection handler run: an unhandled rejection would fail
    // the bun test process before this point.
    await Promise.resolve()
  })

  test("abort and failure: the abort signal wins, a throwing host is failed", async () => {
    const controller = new AbortController()
    const hanging: SessionGetLike = () => new Promise(() => {})
    const aborted = boundedSessionGet(hanging, "s1", 1000, controller.signal)
    controller.abort()
    expect(await aborted).toEqual({ status: "aborted" })

    const throwing: SessionGetLike = () => {
      throw new Error("boom")
    }
    expect(await boundedSessionGet(throwing, "s1", 100, new AbortController().signal)).toEqual({ status: "failed" })
    const rejecting: SessionGetLike = () => Promise.reject(new Error("boom"))
    expect(await boundedSessionGet(rejecting, "s1", 100, new AbortController().signal)).toEqual({ status: "failed" })
  })
})
