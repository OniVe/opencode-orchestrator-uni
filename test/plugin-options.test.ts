/**
 * Unit tests for `lib/plugin-options.ts`: the known top-level keys and the
 * unknown-key warning. The warning must stay a warning — no throw, no change to
 * the existing parsers — and nested options keep their own diagnostics.
 */
import { describe, expect, test } from "bun:test"
import { KNOWN_PLUGIN_OPTIONS, warnUnknownPluginOptions } from "../lib/plugin-options"
import { readSessionBudgetOptions } from "../lib/session-budget"

function warningsFor(options: unknown): string[] {
  const warnings: string[] = []
  warnUnknownPluginOptions(options, (message) => warnings.push(message))
  return warnings
}

describe("warnUnknownPluginOptions", () => {
  test("every known key produces no warning", () => {
    const options = Object.fromEntries(KNOWN_PLUGIN_OPTIONS.map((key) => [key, {}]))
    expect(warningsFor(options)).toEqual([])
  })

  test("one warning per unknown top-level key, known keys stay silent", () => {
    expect(
      warningsFor({
        locale: "en",
        mystery: 1,
        sessionGuard: {},
        toolOutputGaurd: {},
      }),
    ).toEqual([
      "options.mystery: unknown plugin option, ignored",
      "options.toolOutputGaurd: unknown plugin option, ignored",
    ])
  })

  test("nested unknown keys are not top-level warnings", () => {
    expect(warningsFor({ sessionGuard: { typo: true } })).toEqual([])
  })

  test("a non-object is ignored without a crash", () => {
    for (const value of [undefined, null, 42, "options", true, [], [["locale", "en"]]]) {
      expect(warningsFor(value)).toEqual([])
    }
  })

  test("an invalid nested enum keeps the parser's original warning", () => {
    const warnings: string[] = []
    readSessionBudgetOptions({ sessionGuard: { hardStopMode: "drop" } }, (message) => warnings.push(message))
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("options.sessionGuard.hardStopMode")
  })
})
