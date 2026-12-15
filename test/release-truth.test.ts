import { describe, expect, test } from "bun:test"
import path from "node:path"
import { parseReleaseTruthArgs, type ReleaseTruthInput, releaseTruthIssues } from "../tools/release-truth"

const KIT_ROOT = path.resolve(import.meta.dir, "..")

/** Run the CLI; the real-tag test needs the release tags in this checkout (`fetch-depth: 0`). */
function runReleaseTruth(args: readonly string[]) {
  return Bun.spawnSync([process.execPath, "tools/release-truth.ts", ...args], {
    cwd: KIT_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  })
}

function hasTag(tag: string): boolean {
  return (
    Bun.spawnSync(["git", "rev-parse", "--verify", "--quiet", `refs/tags/${tag}`], {
      cwd: KIT_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    }).exitCode === 0
  )
}

const RELEASE_TAGS_PRESENT = hasTag("v0.11.0") && hasTag("v0.10.0")

const CHANGELOG = "# Changelog\n\n## [0.10.0] - 2026-12-09\n\n### Added\n\n- A thing.\n"

/** What `@semantic-release/changelog` writes: the release section is H1 with a compare link. */
const CHANGELOG_H1 =
  "# [0.10.0](https://github.com/x/y/compare/v0.9.0...v0.10.0) (2026-12-09)\n\n### Added\n\n- A thing.\n"

/** A release story that agrees with tag `v0.10.0`. */
function consistentInput(overrides: Partial<ReleaseTruthInput> = {}): ReleaseTruthInput {
  return {
    tag: "v0.10.0",
    packageVersion: "0.10.0",
    changelog: CHANGELOG,
    readmes: [
      { name: "README.md", text: "Published versions: [npm](https://www.npmjs.com/package/x).\n" },
      { name: "README.ru.md", text: "Опубликованные версии: [npm](https://www.npmjs.com/package/x).\n" },
    ],
    releaseNotes: [
      { name: "CHANGELOG.md", text: CHANGELOG },
      { name: "docs/en/migration.md", text: "The series is published as 0.10.0.\n" },
      { name: "docs/ru/migration.md", text: "Серия опубликована как 0.10.0.\n" },
    ],
    ...overrides,
  }
}

describe("release truth", () => {
  test("a consistent release story has no issues", () => {
    expect(releaseTruthIssues(consistentInput())).toEqual([])
  })

  test("package.json version must equal the tag without the leading v", () => {
    const issues = releaseTruthIssues(consistentInput({ packageVersion: "0.1.0" }))
    expect(issues).toEqual(["package.json version 0.1.0 does not match tag v0.10.0 (expected 0.10.0)"])
  })

  test("CHANGELOG accepts H1 and H2 release sections and rejects missing or wrong ones", () => {
    // Hand-written section (H2) and semantic-release section (H1) both count.
    expect(releaseTruthIssues(consistentInput())).toEqual([])
    expect(releaseTruthIssues(consistentInput({ changelog: CHANGELOG_H1 }))).toEqual([])

    const expected = 'CHANGELOG.md has no "# [0.10.0]" or "## [0.10.0]" section for tag v0.10.0'
    // Unreleased-only changelog: no section for the tag.
    expect(releaseTruthIssues(consistentInput({ changelog: "# Changelog\n\n## [Unreleased]\n" }))).toEqual([expected])
    // Section for another version, in either heading shape.
    expect(releaseTruthIssues(consistentInput({ changelog: "# Changelog\n\n## [0.9.0]\n" }))).toEqual([expected])
    expect(releaseTruthIssues(consistentInput({ changelog: "# [0.9.0](https://x/compare)\n" }))).toEqual([expected])
    // A deeper heading is a subsection, not the release section.
    expect(releaseTruthIssues(consistentInput({ changelog: "# Changelog\n\n### [0.10.0]\n" }))).toEqual([expected])
  })

  test("READMEs must not claim a different published release in either locale", () => {
    const issues = releaseTruthIssues(
      consistentInput({
        readmes: [
          { name: "README.md", text: "The current published release is **0.5.1**.\n" },
          { name: "README.ru.md", text: "Текущий опубликованный релиз — **0.5.1**.\n" },
        ],
      }),
    )
    expect(issues).toEqual([
      "README.md claims the published release is 0.5.1, but the tag is v0.10.0",
      "README.ru.md claims the published release is 0.5.1, but the tag is v0.10.0",
    ])

    // Stale exact "Current release" pointer in both locales.
    const staleExact = releaseTruthIssues(
      consistentInput({
        readmes: [
          { name: "README.md", text: "- **Current release: 0.9.0 (pre-1.0).**\n" },
          { name: "README.ru.md", text: "- **Текущий релиз — 0.9.0 (до 1.0).**\n" },
        ],
      }),
    )
    expect(staleExact).toEqual([
      "README.md claims the current release is 0.9.0, but the tag is v0.10.0",
      "README.ru.md claims the current release is 0.9.0, but the tag is v0.10.0",
    ])

    // Stale series wildcard "Current release" pointer in both locales.
    const staleSeries = releaseTruthIssues(
      consistentInput({
        readmes: [
          { name: "README.md", text: "- **Current release: latest 0.9.x (pre-1.0).**\n" },
          { name: "README.ru.md", text: "- **Текущий релиз — latest 0.9.x (до 1.0).**\n" },
        ],
      }),
    )
    expect(staleSeries).toEqual([
      "README.md claims the current release series is 0.9.x, but the tag is v0.10.0",
      "README.ru.md claims the current release series is 0.9.x, but the tag is v0.10.0",
    ])

    // Matching series wildcard produces no issue.
    expect(
      releaseTruthIssues(
        consistentInput({
          readmes: [
            { name: "README.md", text: "- **Current release: latest 0.10.x (pre-1.0).**\n" },
            { name: "README.ru.md", text: "- **Текущий релиз — latest 0.10.x (до 1.0).**\n" },
          ],
        }),
      ),
    ).toEqual([])

    // The version-agnostic README wording produces no issue.
    expect(
      releaseTruthIssues(
        consistentInput({
          readmes: [
            {
              name: "README.md",
              text: "- **Current release: the latest published version (pre-1.0, experimental).**\n",
            },
            {
              name: "README.ru.md",
              text: "- **Текущий релиз — последняя опубликованная версия (до 1.0, экспериментальный статус).**\n",
            },
          ],
        }),
      ),
    ).toEqual([])
  })

  test("CHANGELOG and migration notes must not claim 'not published' while a tag exists", () => {
    const issues = releaseTruthIssues(
      consistentInput({
        releaseNotes: [
          { name: "CHANGELOG.md", text: "The series has not been published.\n" },
          { name: "docs/en/migration.md", text: "The series is not published yet.\n" },
          { name: "docs/ru/migration.md", text: "Серия не опубликована.\n" },
        ],
      }),
    )
    expect(issues).toHaveLength(3)
    expect(issues.every((issue) => issue.includes("not published") || issue.includes("не опубликован"))).toBe(true)
  })

  test("a checkout without a tag reports the missing tag only", () => {
    expect(releaseTruthIssues(consistentInput({ tag: null }))).toEqual([
      "no release tag found: `git describe --tags --abbrev=0` failed in this checkout",
    ])
  })

  test("tag-tree mode accepts a consistent tag tree", () => {
    expect(releaseTruthIssues(consistentInput({ mode: "release" }))).toEqual([])
  })

  test("tag-tree mode fails a historical inconsistent tag tree", () => {
    // The v0.10.0 shape: package.json 0.1.0, CHANGELOG without 0.10.0, README
    // pinned to 0.5.1, migration notes "not published".
    const issues = releaseTruthIssues(
      consistentInput({
        mode: "release",
        packageVersion: "0.1.0",
        changelog: "# Changelog\n\n## [Unreleased]\n",
        readmes: [
          {
            name: "README.md",
            text: "Pin a version with `opencode-orchestrator-uni@0.5.1`.\nThe current published release is **0.5.1**.\n",
          },
          { name: "README.ru.md", text: "Текущий опубликованный релиз — **0.5.1**.\nСерия не опубликована.\n" },
        ],
      }),
    )
    expect(issues.some((line) => line.includes("package.json version 0.1.0"))).toBe(true)
    expect(issues.some((line) => line.includes('no "# [0.10.0]" or "## [0.10.0]" section'))).toBe(true)
    expect(issues.some((line) => line.includes("README.md still pins 0.5.1"))).toBe(true)
    expect(issues.some((line) => line.includes("README.md claims the published release is 0.5.1"))).toBe(true)
    expect(issues.some((line) => line.includes("README.ru.md claims the published release is 0.5.1"))).toBe(true)
    expect(issues.some((line) => line.includes("README.ru.md claims the series is not published"))).toBe(true)
  })

  test("tag-tree mode reports files missing from the tag", () => {
    const issues = releaseTruthIssues(consistentInput({ mode: "release", unreadable: ["docs/en/migration.md"] }))
    expect(issues).toEqual(["docs/en/migration.md cannot be read from tag v0.10.0"])
  })
})

describe("release truth CLI flags", () => {
  test("--release and --tag select tag-tree mode; no flags keeps HEAD mode; help exits 0", () => {
    expect(parseReleaseTruthArgs([])).toEqual({ mode: "head", tag: null, help: false })
    expect(parseReleaseTruthArgs(["--release"])).toEqual({ mode: "release", tag: null, help: false })
    expect(parseReleaseTruthArgs(["--tag", "v0.11.0"])).toEqual({ mode: "release", tag: "v0.11.0", help: false })
    expect(parseReleaseTruthArgs(["--release", "--tag", "v0.11.0"])).toEqual({
      mode: "release",
      tag: "v0.11.0",
      help: false,
    })
    expect(parseReleaseTruthArgs(["--help"])).toMatchObject({ help: true })
    expect(() => parseReleaseTruthArgs(["--tag"])).toThrow("--tag")
    expect(() => parseReleaseTruthArgs(["--nope"])).toThrow("unknown argument")

    const result = runReleaseTruth(["--help"])
    expect(result.exitCode).toBe(0)
    const output = result.stdout.toString()
    expect(output).toContain("--release")
    expect(output).toContain("--tag")
  })

  test.skipIf(!RELEASE_TAGS_PRESENT)(
    "the CLI proves the real tag trees: v0.11.0 passes, historical v0.10.0 fails",
    () => {
      const released = runReleaseTruth(["--release", "--tag", "v0.11.0"])
      expect(released.exitCode).toBe(0)
      expect(released.stdout.toString()).toContain("release-truth: OK (v0.11.0, release)")

      const historical = runReleaseTruth(["--release", "--tag", "v0.10.0"])
      expect(historical.exitCode).toBe(1)
      const stderr = historical.stderr.toString()
      expect(stderr).toContain('CHANGELOG.md has no "# [0.10.0]" or "## [0.10.0]" section for tag v0.10.0')
      expect(stderr).toContain("package.json version 0.1.0")
    },
    20_000,
  )
})
