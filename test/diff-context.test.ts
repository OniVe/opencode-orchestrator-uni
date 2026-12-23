/**
 * `tools/diff-context.ts`: the PR/range audit context builder.
 *
 * The fixture is a throwaway git repository with one changed module (a removed
 * export + a new one), an unchanged caller, a related test, a deleted file and
 * an unrelated file. The suite checks the contract the root relies on:
 * changed files/hunks, callers, tests, the repo map, explicit limits, SHA/range
 * validation and byte-identical output on a repeated build.
 *
 * The temp repository exists only under `mkdtemp`; nothing is committed to the
 * kit checkout.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { buildDiffContext } from "../tools/diff-context"

const KIT_ROOT = path.resolve(import.meta.dir, "..")
const TOOL = path.join(KIT_ROOT, "tools", "diff-context.ts")

const HEADER_NOTICES = [
  "Notice: hunks are a partial post-image with context, not the full file.",
  "Notice: changed files are the source of truth; open the changed file when in doubt.",
  'Notice: do not infer "diff stale" from a single hunk.',
] as const

let repo: string
let base: string
let head: string

interface CliResult {
  readonly rc: number
  readonly stdout: string
  readonly stderr: string
}

function decode(bytes: Uint8Array): string {
  return new TextDecoder().decode(bytes)
}

function git(args: readonly string[]): string {
  const proc = Bun.spawnSync(["git", "-C", repo, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  })
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${decode(proc.stderr)}`)
  }
  return decode(proc.stdout).trim()
}

async function write(relative: string, content: string): Promise<void> {
  const file = path.join(repo, relative)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, content, "utf8")
}

function runCli(args: readonly string[]): CliResult {
  const proc = Bun.spawnSync([process.execPath, TOOL, ...args], {
    cwd: repo,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  })
  return { rc: proc.exitCode ?? 1, stdout: decode(proc.stdout), stderr: decode(proc.stderr) }
}

beforeAll(async () => {
  repo = await mkdtemp(path.join(tmpdir(), "diff-context-"))
  git(["init", "-q"])
  git(["config", "user.name", "Diff Context Fixture"])
  git(["config", "user.email", "diff-context@example.com"])
  git(["config", "commit.gpgsign", "false"])
  git(["config", "core.autocrlf", "false"])

  await write(
    "package.json",
    `${JSON.stringify({ name: "fixture", scripts: { test: "bun test", build: "bun build" } }, null, 2)}\n`,
  )
  await write("README.md", "# Fixture\n")
  await write("docs/notes.md", "# Notes\n\nUnrelated file.\n")
  await write(
    "src/calc.ts",
    [
      "export function add(a: number, b: number): number {",
      "  return a + b",
      "}",
      "",
      "export function multiply(a: number, b: number): number {",
      "  return a * b",
      "}",
      "",
    ].join("\n"),
  )
  await write(
    "src/app.ts",
    [
      'import { add, multiply } from "./calc"',
      "",
      "export function total(values: readonly number[]): number {",
      "  return values.reduce((sum, value) => add(sum, multiply(value, 2)), 0)",
      "}",
      "",
    ].join("\n"),
  )
  await write(
    "test/calc.test.ts",
    ['import { add } from "../src/calc"', "", 'test("add", () => {', "  expect(add(1, 2)).toBe(3)", "})", ""].join(
      "\n",
    ),
  )
  await write("src/legacy.ts", 'export function legacy(): string {\n  return "old"\n}\n')
  git(["add", "-A"])
  git([
    "-c",
    "user.name=Diff Context Fixture",
    "-c",
    "user.email=diff-context@example.com",
    "commit",
    "-q",
    "-m",
    "base",
  ])
  base = git(["rev-parse", "HEAD"])
  // A second commit is the audited head; the fixture is intentionally small.
  await write(
    "src/calc.ts",
    [
      "export function add(a: number, b: number): number {",
      "  return a + b",
      "}",
      "",
      "export function subtract(a: number, b: number): number {",
      "  return a - b",
      "}",
      "",
      "export function multiply(a: number, b: number): number {",
      "  return a * b",
      "}",
      "",
    ].join("\n"),
  )
  await write(
    "src/use-subtract.ts",
    [
      'import { subtract } from "./calc"',
      "",
      "export function zero(): number {",
      "  return subtract(1, 1)",
      "}",
      "",
    ].join("\n"),
  )
  await rm(path.join(repo, "src/legacy.ts"))
  git(["mv", "docs/notes.md", "docs/notes-renamed.md"])
  git(["add", "-A"])
  git([
    "-c",
    "user.name=Diff Context Fixture",
    "-c",
    "user.email=diff-context@example.com",
    "commit",
    "-q",
    "-m",
    "head",
  ])
  head = git(["rev-parse", "HEAD"])
}, 30_000)

afterAll(async () => {
  await rm(repo, { recursive: true, force: true })
})

describe("diff-context content", () => {
  test("lists changed files with status, stats and unified hunks", async () => {
    const result = await buildDiffContext({ repo, base, head })
    expect(result.base).toBe(base)
    expect(result.head).toBe(head)
    expect(result.changedFiles).toEqual([
      "docs/notes-renamed.md",
      "src/calc.ts",
      "src/legacy.ts",
      "src/use-subtract.ts",
    ])
    expect(result.truncated).toBe(false)
    expect(result.markdown).toContain("# Diff-scoped audit context")
    expect(result.markdown).toContain(`Base: ${base}`)
    expect(result.markdown).toContain(`Head: ${head}`)
    expect(result.markdown).toContain("- R `docs/notes-renamed.md` (+0/-0) — from `docs/notes.md`")
    expect(result.markdown).toContain("- M `src/calc.ts` (+")
    expect(result.markdown).toContain("- A `src/use-subtract.ts` (+")
    expect(result.markdown).toContain("- D `src/legacy.ts` (+0/-3)")
    expect(result.markdown).toContain("## Diff hunks (unified=3)")
    expect(result.markdown).toContain("export function subtract")
    expect(result.markdown).toContain("export function legacy")
    expect(result.markdown).toContain("@@ -")
    for (const notice of HEADER_NOTICES) expect(result.markdown).toContain(notice)
    const changedSection = result.markdown.indexOf("## Changed files")
    for (const notice of HEADER_NOTICES) expect(result.markdown.indexOf(notice)).toBeLessThan(changedSection)
  })

  test("finds callers of exports and keeps the changed files out", async () => {
    const { markdown } = await buildDiffContext({ repo, base, head })
    expect(markdown).toContain("## Callers")
    expect(markdown).toContain("`add` → `src/app.ts:")
    expect(markdown).toContain("`multiply` → `src/app.ts:")
    expect(markdown).toContain("`add` → `test/calc.test.ts:")
    expect(markdown).not.toContain("`add` → `src/calc.ts:")
    expect(markdown).toContain("`src/use-subtract.ts`\n- (no callers found for extracted symbols)")
  })

  test("matches related tests by basename and directory", async () => {
    const { markdown } = await buildDiffContext({ repo, base, head })
    expect(markdown).toContain("- `src/calc.ts` → `test/calc.test.ts`")
    expect(markdown).toContain("- `src/legacy.ts` → none")
    expect(markdown).toContain("- `src/use-subtract.ts` → none")
  })

  test("renders the head repo map and package.json scripts", async () => {
    const { markdown } = await buildDiffContext({ repo, base, head })
    expect(markdown).toContain("## Repo map (head)")
    expect(markdown).toContain("- `src/` — 3 file(s)")
    expect(markdown).toContain("- `test/` — 1 file(s)")
    expect(markdown).toContain("- `docs/` — 1 file(s)")
    expect(markdown).toContain("## Scripts (package.json at head)")
    expect(markdown).toContain("- `build`: bun build")
    expect(markdown).toContain("- `test`: bun test")
  })

  test("marks the file limit and keeps the omitted files in not_verified", async () => {
    const { markdown, truncated } = await buildDiffContext({ repo, base, head, maxFiles: 2 })
    expect(truncated).toBe(true)
    expect(markdown).toContain("Truncated: yes (see not_verified)")
    expect(markdown).toContain("by --max-files (2)")
    const diff = markdown.split("## Diff hunks (unified=3)")[1]!
    expect(diff).toContain("### `docs/notes-renamed.md`")
    expect(diff).toContain("### `src/calc.ts`")
    expect(diff).not.toContain("### `src/legacy.ts`")
    expect(diff).not.toContain("### `src/use-subtract.ts`")
  })

  test("marks byte-limit truncation and the omitted bytes", async () => {
    const { markdown, truncated } = await buildDiffContext({ repo, base, head, maxBytes: 40 })
    expect(truncated).toBe(true)
    expect(markdown).toContain("Truncated: yes (see not_verified)")
    expect(markdown).toContain("--max-bytes")
    expect(markdown).toContain("diff truncated at --max-bytes")
  })
})

describe("diff-context validation and determinism", () => {
  test("rejects a short/unknown base SHA before a diff is computed", () => {
    const short = runCli(["--base", base.slice(0, 12)])
    expect(short.rc).toBe(1)
    expect(short.stderr).toContain("40-hex")
    const unknown = runCli(["--base", "0".repeat(40)])
    expect(unknown.rc).toBe(1)
    expect(unknown.stderr).toContain("not a commit")
  })

  test("rejects a range whose base is not an ancestor of head", () => {
    const result = runCli(["--base", head, "--head", base])
    expect(result.rc).toBe(1)
    expect(result.stderr).toContain("not an ancestor")
  })

  test("writes byte-identical output on a repeated build", async () => {
    const first = path.join(repo, "out-a.md")
    const second = path.join(repo, "out-b.md")
    const one = runCli(["--base", base, "--out", first])
    const two = runCli(["--base", base, "--out", second])
    expect(one.rc).toBe(0)
    expect(two.rc).toBe(0)
    const content = await readFile(first, "utf8")
    expect(await readFile(second, "utf8")).toBe(content)
    expect(
      content.startsWith("# Diff-scoped audit context\n\nTool: tools/diff-context.ts\nFormat: diff-context/v1\n"),
    ).toBe(true)
    for (const notice of HEADER_NOTICES) expect(content).toContain(notice)
    expect(content.indexOf(HEADER_NOTICES[0])).toBeLessThan(content.indexOf("## Diff hunks (unified=3)"))
  }, 15_000)

  test("defaults --head to HEAD and --out to reports/context-<base>-<head>.md", async () => {
    const result = runCli(["--base", base])
    expect(result.rc).toBe(0)
    const expected = path.join(repo, "reports", `context-${base.slice(0, 12)}-${head.slice(0, 12)}.md`)
    const content = await readFile(expected, "utf8")
    expect(content).toContain(`Head: ${head}`)
  })

  test("prints help without requiring a base", () => {
    const result = runCli(["--help"])
    expect(result.rc).toBe(0)
    expect(result.stdout).toContain("--base <sha>")
    expect(result.stdout).toContain("--max-bytes")
  })
})
