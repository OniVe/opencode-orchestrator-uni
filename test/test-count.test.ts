/**
 * tools/test-count: the READMEs pin the shipped suite size; `kit-verify` checks
 * the pin against the real `bun test` summary. These tests cover the parsers and
 * the issue list without invoking `bun test` (no recursion into the suite).
 */
import { describe, expect, test } from "bun:test"
import { countIssues, parseReadmeCount, parseTestRun } from "../tools/test-count"

describe("test-count", () => {
  test("parses the bun test summary", () => {
    const output = [" 916 pass", " 2 skip", " 0 fail", "Ran 918 tests across 28 files. [26.02s]"].join("\n")
    expect(parseTestRun(output)).toEqual({ tests: 918, files: 28 })
    expect(parseTestRun("Ran 1 test across 1 file.")).toEqual({ tests: 1, files: 1 })
    expect(parseTestRun("no summary here")).toBeUndefined()
  })

  test("parses both README declarations", () => {
    expect(parseReadmeCount("en", "runs **918 tests in 28 files** — 916 pass")).toEqual({ tests: 918, files: 28 })
    expect(parseReadmeCount("ru", "насчитывает **918 тестов в 28 файлах** — 916 проходят")).toEqual({
      tests: 918,
      files: 28,
    })
    expect(parseReadmeCount("ru", "**921 тест в 29 файлах**")).toEqual({ tests: 921, files: 29 })
    expect(parseReadmeCount("ru", "**969 тестов в 31 файле**")).toEqual({ tests: 969, files: 31 })
    expect(parseReadmeCount("en", "no count")).toBeUndefined()
    expect(parseReadmeCount("ru", "no count")).toBeUndefined()
  })

  test("equal counts are clean, a drift or a missing declaration is reported", () => {
    const run = { tests: 918, files: 28 }
    expect(countIssues(run, run, run)).toEqual([])
    expect(countIssues({ tests: 999, files: 28 }, run, run)).toEqual([
      "README.md declares 918 tests, the test step ran 999",
      "README.ru.md declares 918 tests, the test step ran 999",
    ])
    expect(countIssues(run, { tests: 918, files: 27 }, run)).toEqual([
      "README.md declares 27 files, the test step ran 28",
      "README.md (918 tests / 27 files) and README.ru.md (918 tests / 28 files) declare different counts",
    ])
    expect(countIssues(undefined, run, run)).toEqual(["test step declares no `Ran N tests across M files` summary"])
    expect(countIssues(run, undefined, run)).toEqual(["README.md declares no `**N tests in M files**` count"])
    expect(countIssues(run, run, { tests: 917, files: 28 })).toHaveLength(2)
  })
})
