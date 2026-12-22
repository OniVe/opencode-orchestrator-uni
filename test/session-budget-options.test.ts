/**
 * session-budget-options: the extracted configuration surface keeps the same
 * defaults, parser warnings, token estimator, and public barrel identities.
 *
 * The module is consumed through `lib/session-budget` by the plugin; these
 * checks pin both the new module and the compatibility re-export.
 */
import { describe, expect, test } from "bun:test"
import { warnUnknownPluginOptions } from "../lib/plugin-options"
import {
  DEFAULT_SESSION_GUARD as BARREL_SESSION_GUARD,
  readSessionBudgetOptions as barrelReadSessionBudgetOptions,
  safeJson,
} from "../lib/session-budget"
import {
  DEFAULT_CONFIG,
  DEFAULT_SESSION_GUARD,
  DEFAULT_TOOL_OUTPUT_GUARD,
  estimateTokens,
  estimateToolsTokens,
  readSessionBudgetOptions,
} from "../lib/session-budget-options"

function parse(options: unknown): { config: ReturnType<typeof readSessionBudgetOptions>; warnings: string[] } {
  const warnings: string[] = []
  const config = readSessionBudgetOptions(options, (message) => warnings.push(message))
  return { config, warnings }
}

describe("session-budget-options", () => {
  test("defaults: DEFAULT_CONFIG is built from the documented section defaults", () => {
    expect(DEFAULT_CONFIG.session).toEqual(DEFAULT_SESSION_GUARD)
    expect(DEFAULT_CONFIG.toolOutput).toEqual(DEFAULT_TOOL_OUTPUT_GUARD)
    expect(DEFAULT_CONFIG.session.scope).toBe("slice")
    expect(DEFAULT_CONFIG.toolOutput.maxCharsPerSession).toBe(2_000_000)
    expect(parse(undefined).config).toEqual(DEFAULT_CONFIG)
  })

  test("session output budget defaults to 2M in note mode; negative falls back and 0 disables", () => {
    expect(parse(undefined).config.toolOutput).toMatchObject({
      maxCharsPerSession: 2_000_000,
      sessionMode: "note",
    })
    const negative = parse({ toolOutputGuard: { maxCharsPerSession: -1 } })
    expect(negative.config.toolOutput.maxCharsPerSession).toBe(2_000_000)
    expect(negative.warnings).toEqual([
      "options.toolOutputGuard.maxCharsPerSession: expected a number >= 0, got -1, using 2000000",
    ])
    const off = parse({ toolOutputGuard: { maxCharsPerSession: 0 } })
    expect(off.config.toolOutput.maxCharsPerSession).toBe(0)
    expect(off.warnings).toEqual([])
  })

  test("compactionTransfer: valid values pass, an invalid one warns and falls back to handoff", () => {
    expect(DEFAULT_SESSION_GUARD.compactionTransfer).toBe("handoff")
    for (const value of ["handoff", "native"] as const) {
      const { config, warnings } = parse({ sessionGuard: { compactionTransfer: value } })
      expect(config.session.compactionTransfer).toBe(value)
      expect(warnings).toEqual([])
    }
    const invalid = parse({ sessionGuard: { compactionTransfer: "lossy" } })
    expect(invalid.config.session.compactionTransfer).toBe("handoff")
    expect(invalid.warnings).toHaveLength(1)
    expect(invalid.warnings[0]).toContain("options.sessionGuard.compactionTransfer: expected handoff|native")
    expect(invalid.warnings[0]).toContain('got "lossy", using handoff')
  })

  test("scope: a valid value passes and the default stays slice", () => {
    const { config, warnings } = parse({ sessionGuard: { scope: "session", hardPromptTokens: 0 } })
    expect(config.session.scope).toBe("session")
    expect(config.session.hardPromptTokens).toBe(0)
    expect(warnings).toEqual([])
  })

  test("invalid enum warns and falls back to the default", () => {
    const { config, warnings } = parse({
      sessionGuard: { scope: "slice-of-life", hardStopMode: "halt" },
      toolOutputGuard: { sessionMode: "block" },
    })
    expect(config.session.scope).toBe("slice")
    expect(config.session.hardStopMode).toBe("note")
    expect(config.toolOutput.sessionMode).toBe("note")
    expect(warnings).toHaveLength(3)
    const text = warnings.join("\n")
    expect(text).toContain("options.sessionGuard.hardStopMode: expected note|block|handoff")
    expect(text).toContain("options.sessionGuard.scope: expected slice|session")
    expect(text).toContain("options.toolOutputGuard.sessionMode: expected note|stop")
  })

  test("unknown top-level option is reported by the W8a warning and leaves defaults intact", () => {
    const warnings: string[] = []
    warnUnknownPluginOptions({ sessionGaurd: { hardPromptTokens: 1 } }, (message) => warnings.push(message))
    expect(warnings).toEqual(["options.sessionGaurd: unknown plugin option, ignored"])
    expect(parse({ sessionGaurd: { hardPromptTokens: 1 } }).config).toEqual(DEFAULT_CONFIG)
  })

  test("estimateTokens: text characters / 3.3, rounded; unknown tools shape is reported", () => {
    expect(estimateTokens("12345")).toBe(2)
    expect(estimateTokens("x".repeat(33))).toBe(10)
    expect(estimateToolsTokens(undefined)).toEqual({ tokens: 0, known: true })
    expect(estimateToolsTokens([])).toEqual({ tokens: 0, known: false })
  })

  test("the session-budget barrel re-exports the same bindings", () => {
    expect(barrelReadSessionBudgetOptions).toBe(readSessionBudgetOptions)
    expect(BARREL_SESSION_GUARD).toBe(DEFAULT_SESSION_GUARD)
    expect(safeJson({ a: 1 })).toBe('{"a":1}')
  })
})
