#!/usr/bin/env bun
/**
 * tools/kit-verify.ts — the kit's verification stand.
 *
 * Usage:
 *   bun tools/kit-verify.ts                # the kit: locales, tests, lint, types
 *   bun tools/kit-verify.ts --proj <dir>   # a project copy: agents/docs ru↔en parity
 *
 * Default mode runs the kit's standard check set (locale parity, release truth,
 * `bun test`, the shipped test-count guard, `biome check`, `tsc --noEmit`),
 * prints one `PASS/FAIL <step> (rc=N)` line per step and `kit-verify: N/M ok`;
 * the exit code is 1 when any step fails.
 * The output carries no timings, so two runs on the same state are
 * byte-identical.
 * Project mode compares every `agents|docs/{ru,en}/*.md` pair under `<dir>` with
 * the same contract as `tools/locale-check.ts` (the `pairIssues` helper), flags
 * a translated file with no reference sibling as `orphan translation`, does not
 * run the kit's tests, and exits 2 when `<dir>` has neither pairs nor orphans.
 *
 * Local binaries only (`node_modules/.bin`), no network. Release truth needs a
 * git checkout whose tags are fetched (`fetch-depth: 0` in CI).
 */
import { existsSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { pairIssues } from "../test/support/locales"
import { countIssues, parseReadmeCount, parseTestRun } from "./test-count"

const KIT_ROOT = fileURLToPath(new URL("..", import.meta.url))

const USAGE = [
  "usage: bun tools/kit-verify.ts              # the kit's standard checks",
  "       bun tools/kit-verify.ts --proj <dir> # agents/docs locale parity of a project copy",
].join("\n")

interface StepOutcome {
  readonly name: string
  readonly rc: number
  readonly output: string
}

const WINDOWS = process.platform === "win32"

/**
 * Path of a local CLI shim under `node_modules/.bin` (relative to the kit root,
 * never a network install). `npm install` writes `.cmd` shims on Windows while
 * `bun install` writes `.exe` ones, so both are tried before the bare name.
 */
function localBinary(name: string): string {
  const directory = path.join("node_modules", ".bin")
  if (!WINDOWS) return path.join(directory, name)
  for (const candidate of [`${name}.cmd`, `${name}.exe`, name]) {
    if (existsSync(path.join(KIT_ROOT, directory, candidate))) return path.join(directory, candidate)
  }
  return path.join(directory, name)
}

/**
 * On Windows a `.cmd` shim has to go through the command interpreter
 * (`ComSpec /c`); every other program is spawned directly.
 */
function spawnCommand(command: readonly string[]): readonly string[] {
  const [program] = command
  if (!WINDOWS || program === undefined || !program.endsWith(".cmd")) return command
  return [process.env.ComSpec ?? "cmd.exe", "/c", ...command]
}

async function runStep(name: string, command: readonly string[]): Promise<StepOutcome> {
  const child = Bun.spawn([...spawnCommand(command)], {
    cwd: KIT_ROOT,
    env: process.env,
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()])
  const rc = await child.exited
  return { name, rc, output: `${stdout}${stderr}` }
}

function printStep(outcome: StepOutcome): void {
  const status = outcome.rc === 0 ? "PASS" : "FAIL"
  console.log(`${status} ${outcome.name} (rc=${outcome.rc})`)
  const output = outcome.output.trimEnd()
  if (outcome.rc !== 0 && output !== "") {
    for (const line of output.split(/\r?\n/)) console.log(`  ${line}`)
  }
}

/** Standard kit check set, in a fixed order. */
function kitSteps(): { readonly name: string; readonly command: readonly string[] }[] {
  return [
    { name: "locale-check", command: [process.execPath, "tools/locale-check.ts"] },
    { name: "release-truth", command: [process.execPath, "tools/release-truth.ts"] },
    { name: "test", command: [process.execPath, "test", "./test/"] },
    { name: "biome", command: [localBinary("biome"), "check", "."] },
    { name: "tsc", command: [localBinary("tsc"), "--noEmit"] },
  ]
}

/**
 * The shipped test-count guard: the READMEs pin the suite size and the test step
 * reports the real one. A drift, a missing declaration or a missing summary is a
 * `FAIL test-count` — the pin is a contract, not documentation.
 */
async function testCountOutcome(testOutcome: StepOutcome | undefined): Promise<StepOutcome> {
  const run = testOutcome === undefined ? undefined : parseTestRun(testOutcome.output)
  const english = parseReadmeCount("en", await readFile(path.join(KIT_ROOT, "README.md"), "utf8").catch(() => ""))
  const russian = parseReadmeCount("ru", await readFile(path.join(KIT_ROOT, "README.ru.md"), "utf8").catch(() => ""))
  const issues = countIssues(run, english, russian)
  return {
    name: "test-count",
    rc: issues.length === 0 ? 0 : 1,
    output: issues.join("\n"),
  }
}

async function runKitStand(): Promise<number> {
  const outcomes: StepOutcome[] = []
  for (const step of kitSteps()) {
    const outcome = await runStep(step.name, step.command)
    printStep(outcome)
    outcomes.push(outcome)
    // The count guard reads the real test-step output, so it runs right after it.
    if (step.name === "test") {
      const count = await testCountOutcome(outcome)
      printStep(count)
      outcomes.push(count)
    }
  }
  const failed = outcomes.filter((outcome) => outcome.rc !== 0).length
  console.log(`\nkit-verify: ${outcomes.length - failed}/${outcomes.length} ok`)
  return failed === 0 ? 0 : 1
}

/** Markdown file names (sorted) in a locale directory; `[]` when it is absent. */
async function markdownFiles(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

interface ProjectPair {
  readonly reference: string
  readonly translated: string
  readonly label: string
}

/** `agents/{ru,en}/*.md` and `docs/{ru,en}/*.md` under a project copy. */
async function projectPairs(directory: string): Promise<ProjectPair[]> {
  const pairs: ProjectPair[] = []
  for (const root of ["agents", "docs"]) {
    const localeRoot = path.join(directory, root)
    for (const name of await markdownFiles(path.join(localeRoot, "ru"))) {
      pairs.push({
        reference: path.join(localeRoot, "ru", name),
        translated: path.join(localeRoot, "en", name),
        label: `${root}/en/${name}`,
      })
    }
  }
  return pairs
}

/**
 * Translated files with no reference sibling (`<root>/en/<name>` without
 * `<root>/ru/<name>`). Missing translations show up as pair issues; this is the
 * other direction, the one a pair loop over the reference locale cannot see —
 * the same rule as "every locale ships the same file sets" in the kit's suite.
 */
async function orphanTranslations(directory: string): Promise<string[]> {
  const orphans: string[] = []
  for (const root of ["agents", "docs"]) {
    const localeRoot = path.join(directory, root)
    const reference = new Set(await markdownFiles(path.join(localeRoot, "ru")))
    for (const name of await markdownFiles(path.join(localeRoot, "en"))) {
      if (!reference.has(name)) orphans.push(`${root}/en/${name}`)
    }
  }
  return orphans.sort()
}

async function pairIssueList(pair: ProjectPair): Promise<string[]> {
  const source = await readFile(pair.reference, "utf8").catch(() => undefined)
  if (source === undefined) return [`missing source file: ${pair.reference}`]
  const translated = await readFile(pair.translated, "utf8").catch(() => undefined)
  if (translated === undefined) return ["missing translation file"]
  return pairIssues(source, translated)
}

async function runProjectStand(directory: string): Promise<number> {
  const pairs = await projectPairs(directory)
  const orphans = await orphanTranslations(directory)
  if (pairs.length === 0 && orphans.length === 0) {
    console.log(`kit-verify: no agents/** or docs/** locale pairs under ${directory}`)
    return 2
  }
  let failed = 0
  for (const pair of pairs) {
    const issues = await pairIssueList(pair)
    if (issues.length === 0) {
      console.log(`PASS  ${pair.label}`)
      continue
    }
    failed += 1
    console.log(`FAIL  ${pair.label}`)
    for (const issue of issues) console.log(`      - ${issue}`)
  }
  for (const orphan of orphans) {
    failed += 1
    console.log(`FAIL  ${orphan}`)
    console.log(`      - orphan translation: no ${orphan.replace("/en/", "/ru/")}`)
  }
  const total = pairs.length + orphans.length
  console.log(`\nkit-verify --proj: ${total - failed}/${total} pairs ok`)
  return failed === 0 ? 0 : 1
}

async function main(args: readonly string[]): Promise<number> {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) {
    console.log(USAGE)
    return 0
  }
  if (args.length === 0) return runKitStand()
  if (args.length === 2 && args[0] === "--proj" && args[1] !== "") return runProjectStand(path.resolve(args[1]))
  console.error(USAGE)
  return 2
}

process.exit(await main(process.argv.slice(2)))
