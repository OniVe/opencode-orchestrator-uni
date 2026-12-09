import { describe, expect, test } from "bun:test"
import { type ReleaseTruthInput, releaseTruthIssues } from "../tools/release-truth"

const CHANGELOG = "# Changelog\n\n## [0.10.0] - 2026-12-09\n\n### Added\n\n- A thing.\n"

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

  test("CHANGELOG must carry the released version section", () => {
    const issues = releaseTruthIssues(consistentInput({ changelog: "# Changelog\n\n## [Unreleased]\n" }))
    expect(issues).toEqual(['CHANGELOG.md has no "## [0.10.0]" section for tag v0.10.0'])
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
})
