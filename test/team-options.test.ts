/** `options.team` parsing: defaults, validation warnings, full-mode evidence default. */
import { describe, expect, test } from "bun:test"
import { DEFAULT_TEAM_CONFIG, explicitTeamRequireEvidence, readTeamOptions } from "../lib/team/options"

describe("team options", () => {
  test("absent options resolve to the defaults", () => {
    expect(readTeamOptions(undefined, () => {})).toEqual(DEFAULT_TEAM_CONFIG)
    expect(readTeamOptions({}, () => {})).toEqual(DEFAULT_TEAM_CONFIG)
    expect(DEFAULT_TEAM_CONFIG).toMatchObject({
      defaultEnabled: true,
      maxTasks: 256,
      leaseMs: 120_000,
      waitDefaultMs: 10_000,
      waitMaxMs: 60_000,
      requireEvidence: false,
    })
  })

  test("valid values are kept", () => {
    const config = readTeamOptions(
      {
        team: {
          defaultEnabled: false,
          maxTasks: 12,
          leaseMs: 5_000,
          maxMessageBytes: 1_024,
          maxPendingMessagesPerMember: 3,
          maxMessagesKept: 40,
          waitDefaultMs: 0,
          waitMaxMs: 20_000,
          requireEvidence: true,
          writerTtlMs: 2_000,
          maxLogEvents: 150,
        },
      },
      () => {},
    )
    expect(config).toEqual({
      defaultEnabled: false,
      maxTasks: 12,
      leaseMs: 5_000,
      maxMessageBytes: 1_024,
      maxPendingMessagesPerMember: 3,
      maxMessagesKept: 40,
      waitDefaultMs: 0,
      waitMaxMs: 20_000,
      requireEvidence: true,
      writerTtlMs: 2_000,
      maxLogEvents: 150,
    })
  })

  test("invalid values warn with the option path and fall back to the default", () => {
    const warnings: string[] = []
    const config = readTeamOptions(
      {
        team: {
          defaultEnabled: "yes",
          maxTasks: 0,
          leaseMs: 1.5,
          maxMessageBytes: 10,
          waitMaxMs: 999_999,
          requireEvidence: 1,
        },
      },
      (line) => warnings.push(line),
    )
    expect(config.defaultEnabled).toBe(DEFAULT_TEAM_CONFIG.defaultEnabled)
    expect(config.defaultEnabled).toBe(true)
    expect(config.maxTasks).toBe(DEFAULT_TEAM_CONFIG.maxTasks)
    expect(config.leaseMs).toBe(DEFAULT_TEAM_CONFIG.leaseMs)
    expect(config.maxMessageBytes).toBe(DEFAULT_TEAM_CONFIG.maxMessageBytes)
    expect(config.waitMaxMs).toBe(DEFAULT_TEAM_CONFIG.waitMaxMs)
    expect(config.requireEvidence).toBe(DEFAULT_TEAM_CONFIG.requireEvidence)
    for (const path of [
      "options.team.defaultEnabled",
      "options.team.maxTasks",
      "options.team.leaseMs",
      "options.team.maxMessageBytes",
      "options.team.waitMaxMs",
      "options.team.requireEvidence",
    ]) {
      expect(
        warnings.some((line) => line.startsWith(`${path}:`)),
        path,
      ).toBe(true)
    }
  })

  test("a non-object team section warns once and keeps defaults; full-mode evidence default is overridable", () => {
    const warnings: string[] = []
    expect(readTeamOptions({ team: [] }, (line) => warnings.push(line))).toEqual(DEFAULT_TEAM_CONFIG)
    expect(warnings).toEqual(["options.team: expected an object, ignored"])

    expect(readTeamOptions({}, () => {}, true).requireEvidence).toBe(true)
    expect(readTeamOptions({ team: { requireEvidence: false } }, () => {}, true).requireEvidence).toBe(false)
  })

  test("explicitTeamRequireEvidence distinguishes an explicit boolean from the mode-derived default", () => {
    expect(explicitTeamRequireEvidence(undefined)).toBeUndefined()
    expect(explicitTeamRequireEvidence({})).toBeUndefined()
    expect(explicitTeamRequireEvidence({ team: {} })).toBeUndefined()
    expect(explicitTeamRequireEvidence({ team: { requireEvidence: "yes" } })).toBeUndefined()
    expect(explicitTeamRequireEvidence({ team: { requireEvidence: true } })).toBe(true)
    expect(explicitTeamRequireEvidence({ team: { requireEvidence: false } })).toBe(false)
  })

  test("I6: invalid requireEvidence under the dynamic policy warns ignored/mode default, not using false", () => {
    const warnings: string[] = []
    const config = readTeamOptions({ team: { requireEvidence: "yes" } }, (line) => warnings.push(line), false, true)
    expect(config.requireEvidence).toBe(DEFAULT_TEAM_CONFIG.requireEvidence)
    expect(warnings).toEqual([
      'options.team.requireEvidence: expected a boolean, got "yes", ignored; using the mode default (full=true, team=false)',
    ])
    // Static parsing keeps the old static wording.
    const staticWarnings: string[] = []
    readTeamOptions({ team: { requireEvidence: "yes" } }, (line) => staticWarnings.push(line))
    expect(staticWarnings).toEqual(['options.team.requireEvidence: expected a boolean, got "yes", using false'])
  })
})
