/**
 * Unit tests for `lib/util.ts`: the three primitives every guard module shares.
 * The functions were extracted from identical copies in `event-journal`,
 * `protocol-guard`, `session-budget` and `tools`; the boundary cases below pin
 * the contract the extraction must preserve.
 */
import { describe, expect, test } from "bun:test"
import { addSaturated, asRecord, errorMessage } from "../lib/util"

describe("asRecord", () => {
  test("returns the same plain object", () => {
    const value = { a: 1, nested: { b: 2 } }
    expect(asRecord(value)).toBe(value)
  })

  test("rejects arrays, null and primitives", () => {
    expect(asRecord([])).toBeUndefined()
    expect(asRecord([1, 2])).toBeUndefined()
    expect(asRecord(null)).toBeUndefined()
    expect(asRecord(undefined)).toBeUndefined()
    expect(asRecord(42)).toBeUndefined()
    expect(asRecord("text")).toBeUndefined()
    expect(asRecord(true)).toBeUndefined()
  })
})

describe("errorMessage", () => {
  test("uses the message of an Error", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom")
    expect(errorMessage(new TypeError("bad type"))).toBe("bad type")
    expect(errorMessage(new Error(""))).toBe("")
  })

  test("stringifies any other thrown value", () => {
    expect(errorMessage("plain")).toBe("plain")
    expect(errorMessage(42)).toBe("42")
    expect(errorMessage(undefined)).toBe("undefined")
    expect(errorMessage({ toString: () => "shape" })).toBe("shape")
  })
})

describe("addSaturated", () => {
  test("adds finite values without integer rounding", () => {
    expect(addSaturated(0, 0)).toBe(0)
    expect(addSaturated(1, 2)).toBe(3)
    expect(addSaturated(0.5, 0.25)).toBe(0.75)
  })

  test("saturates at Number.MAX_SAFE_INTEGER", () => {
    const max = Number.MAX_SAFE_INTEGER
    expect(addSaturated(max - 1, 1)).toBe(max)
    expect(addSaturated(max, 0)).toBe(max)
    expect(addSaturated(max, 1)).toBe(max)
    expect(addSaturated(max, max)).toBe(max)
  })

  test("saturates a non-finite current and keeps it for a non-finite delta", () => {
    const max = Number.MAX_SAFE_INTEGER
    expect(addSaturated(Number.POSITIVE_INFINITY, 5)).toBe(max)
    expect(addSaturated(Number.NEGATIVE_INFINITY, 5)).toBe(max)
    expect(addSaturated(Number.NaN, 5)).toBe(max)
    expect(addSaturated(7, Number.POSITIVE_INFINITY)).toBe(7)
    expect(addSaturated(7, Number.NaN)).toBe(7)
  })

  test("never goes below zero", () => {
    expect(addSaturated(-1, 5)).toBe(4)
    expect(addSaturated(5, -10)).toBe(0)
    expect(addSaturated(0, -1)).toBe(0)
  })
})
