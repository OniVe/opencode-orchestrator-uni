#!/usr/bin/env bun
/**
 * tools/test-count.ts — the shipped test-count contract as pure functions.
 *
 * The READMEs pin the suite size (`**<N> tests in <M> files**` /
 * `**<N> тестов в <M> файлах**`) so a round that adds or removes tests cannot
 * leave the docs stale. The pin alone is a second copy maintained by hand; this
 * module closes the loop by parsing the actual `bun test` summary
 * (`Ran N tests across M files`) and returning machine-readable issues when the
 * declared count drifts. `tools/kit-verify.ts` runs it right after the test step
 * and turns a drift into `FAIL test-count`.
 *
 * The module is IO-free: `kit-verify` reads the files and passes the text in, so
 * `test/test-count.test.ts` tests the parsers without invoking `bun test`.
 */

export interface TestCount {
  readonly tests: number
  readonly files: number
}

/** Locale of a README that declares the shipped count. */
export type TestCountLocale = "en" | "ru"

/** `Ran N tests across M files` — the `bun test` summary line. */
const RUN_SUMMARY = /\bRan (\d+) tests? across (\d+) files?\b/

/** The README phrases, one per locale. */
const README_PATTERNS: Readonly<Record<TestCountLocale, RegExp>> = {
  en: /\*\*(\d+) tests? in (\d+) files?\*\*/,
  ru: /\*\*(\d+) тест(?:ов|а)? в (\d+) файл(?:ах|е|ов|а)?\*\*/,
}

function toCount(match: RegExpExecArray | null): TestCount | undefined {
  if (match === null) return undefined
  return { tests: Number(match[1]), files: Number(match[2]) }
}

/** Parse the actual suite size from `bun test` output; `undefined` when absent. */
export function parseTestRun(output: string): TestCount | undefined {
  return toCount(RUN_SUMMARY.exec(output))
}

/** Parse the declared suite size from one README; `undefined` when absent. */
export function parseReadmeCount(locale: TestCountLocale, text: string): TestCount | undefined {
  return toCount(README_PATTERNS[locale].exec(text))
}

function declaredVersusRun(name: string, declared: TestCount, run: TestCount): string[] {
  const issues: string[] = []
  if (declared.tests !== run.tests) {
    issues.push(`${name} declares ${declared.tests} tests, the test step ran ${run.tests}`)
  }
  if (declared.files !== run.files) {
    issues.push(`${name} declares ${declared.files} files, the test step ran ${run.files}`)
  }
  return issues
}

/**
 * Compare the measured suite size with both README declarations. An absent
 * summary or declaration is an issue too: the pin must stay verifiable, not be
 * skipped silently. Returns an empty array only when all three agree.
 */
export function countIssues(
  run: TestCount | undefined,
  english: TestCount | undefined,
  russian: TestCount | undefined,
): string[] {
  const issues: string[] = []
  if (run === undefined) issues.push("test step declares no `Ran N tests across M files` summary")
  if (english === undefined) issues.push("README.md declares no `**N tests in M files**` count")
  if (russian === undefined) issues.push("README.ru.md declares no `**N тестов в M файлах**` count")
  if (run !== undefined && english !== undefined) issues.push(...declaredVersusRun("README.md", english, run))
  if (run !== undefined && russian !== undefined) issues.push(...declaredVersusRun("README.ru.md", russian, run))
  if (
    english !== undefined &&
    russian !== undefined &&
    (english.tests !== russian.tests || english.files !== russian.files)
  ) {
    issues.push(
      `README.md (${english.tests} tests / ${english.files} files) and ` +
        `README.ru.md (${russian.tests} tests / ${russian.files} files) declare different counts`,
    )
  }
  return issues
}
