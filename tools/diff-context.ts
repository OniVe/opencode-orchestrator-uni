#!/usr/bin/env bun
/**
 * tools/diff-context.ts — deterministic diff-scoped context for PR/range audits.
 *
 * A PR/range audit does not need the whole repository in the prompt. This tool
 * reads a committed `base..head` range (read-only git) and writes one markdown
 * file with the compact, audit-relevant slice: changed files with status/stats,
 * unified=3 hunks, callers of the changed exports/file stems, related tests, a
 * top-level repo map and the `package.json` scripts. Limits (`--max-files`,
 * `--max-bytes`) are explicit and surfaced as `truncated` / `not_verified`.
 *
 * The output has no timestamp, random id or absolute path: the same repo and
 * range produce byte-identical markdown, so it is safe for prefix caching and
 * diffing between runs. The stable header states that a hunk is a partial
 * post-image, that changed files are the source of truth, and that one hunk is
 * not evidence that the diff is stale.
 *
 * Usage:
 *   bun tools/diff-context.ts --base <sha> [--head <sha>] [options]
 *
 * Options:
 *   --repo <path>       repository root (default: cwd)
 *   --base <sha>        full 40-hex commit SHA (required)
 *   --head <sha>        full 40-hex commit SHA (default: HEAD)
 *   --out <path>        output file (default: reports/context-<base>-<head>.md,
 *                       relative paths resolve from the repository root; `-` = stdout)
 *   --max-files <n>     changed files whose hunks are embedded (default 40)
 *   --max-bytes <n>     byte cap for the embedded hunks (default 120000)
 *   --dry               print the context to stdout, do not write a file
 *   --help, -h          print this help
 *
 * Exit codes: 0 = written/printed, 1 = invalid repo/SHA/range or git failure,
 * 2 = usage error.
 */
import { existsSync } from "node:fs"
import { mkdir, writeFile } from "node:fs/promises"
import path from "node:path"

export const DEFAULT_MAX_FILES = 40
export const DEFAULT_MAX_BYTES = 120_000

const SHA_PATTERN = /^[0-9a-f]{40}$/
const MAX_SYMBOLS = 24
const MAX_SYMBOLS_PER_FILE = 4
const MAX_CALLER_FILES = 8
const MAX_CALLER_HITS = 6
const MAX_TESTS_PER_FILE = 5
const MAX_TOP_DIRS = 20
const MAX_SCRIPTS = 20
const MAX_LINE_TEXT = 160
const MAX_SCRIPT_TEXT = 160

/** Changed-file statuses in display order; unknown statuses go after them. */
const STATUS_ORDER = ["A", "C", "D", "M", "R", "T", "U", "X"] as const

/** Extensions whose file stem is worth grepping for callers. */
const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".cs",
  ".java",
  ".kt",
  ".kts",
  ".rb",
  ".php",
  ".swift",
  ".c",
  ".cc",
  ".cpp",
  ".h",
  ".hpp",
  ".m",
  ".mm",
  ".scala",
  ".sh",
  ".bash",
  ".zsh",
  ".ps1",
  ".lua",
  ".r",
  ".ex",
  ".exs",
  ".erl",
  ".hs",
  ".ml",
  ".fs",
  ".fsx",
  ".dart",
  ".vue",
  ".svelte",
])

/** Extensions whose source is scanned for exported names (JS/TS family). */
const EXPORT_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"])

/** Generic names that produce more noise than signal in a caller search. */
const STOP_SYMBOLS = new Set([
  "index",
  "main",
  "default",
  "test",
  "tests",
  "spec",
  "src",
  "lib",
  "app",
  "utils",
  "util",
  "types",
  "type",
  "mod",
  "value",
  "data",
  "get",
  "set",
  "run",
  "init",
  "read",
  "write",
  "parse",
  "create",
  "update",
  "delete",
  "handler",
  "config",
  "options",
  "props",
  "state",
  "result",
  "error",
  "args",
  "helper",
  "helpers",
  "common",
  "base",
])

export class DiffContextError extends Error {}

export interface BuildOptions {
  /** Repository directory (any path inside it; `git rev-parse` resolves the root). */
  readonly repo: string
  /** Full 40-hex commit SHA; required. */
  readonly base: string
  /** Full 40-hex commit SHA; `HEAD` when omitted. */
  readonly head?: string
  readonly maxFiles?: number
  readonly maxBytes?: number
}

export interface DiffContextResult {
  readonly markdown: string
  /** Absolute repository root. */
  readonly root: string
  /** Resolved commit SHA (40 hex). */
  readonly base: string
  /** Resolved commit SHA (40 hex). */
  readonly head: string
  /** Sorted repo-relative paths of the changed files (new path for renames). */
  readonly changedFiles: readonly string[]
  readonly truncated: boolean
}

interface GitRun {
  readonly rc: number
  readonly stdout: string
  readonly stderr: string
}

function git(repo: string, args: readonly string[]): GitRun {
  let stdout: Uint8Array
  let stderr: Uint8Array
  let rc: number | null
  try {
    const proc = Bun.spawnSync(["git", "-c", "core.quotePath=false", "-C", repo, ...args], {
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        GIT_PAGER: "cat",
        PAGER: "cat",
        LC_ALL: "C",
      },
    })
    stdout = proc.stdout
    stderr = proc.stderr
    rc = proc.exitCode
  } catch (error) {
    throw new DiffContextError(`cannot run git: ${(error as Error).message}`)
  }
  return {
    rc: rc ?? 1,
    stdout: new TextDecoder().decode(stdout),
    stderr: new TextDecoder().decode(stderr),
  }
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/** `:(literal)` keeps pathspec magic characters in file names literal. */
function pathspec(file: string): string {
  return `:(literal)${file}`
}

function sourcePath(rev: string, file: string): string {
  return `${rev}:${file}`
}

function fileExtension(file: string): string {
  return path.extname(file).toLowerCase()
}

function isTestPath(file: string): boolean {
  if (/(^|\/)(__tests__|tests?)\//.test(file)) return true
  return /(^|\/)[^/]+[._-](test|spec)\.[A-Za-z0-9]+$/.test(file)
}

function isCodePath(file: string): boolean {
  return CODE_EXTENSIONS.has(fileExtension(file))
}

function isExportPath(file: string): boolean {
  return EXPORT_EXTENSIONS.has(fileExtension(file))
}

function baseStem(file: string): string {
  return path.posix.basename(file, path.posix.extname(file))
}

function sanitizeInline(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

function truncateText(text: string, max: number): string {
  const clean = sanitizeInline(text)
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`
}

/** Cut a UTF-8 string to at most `limit` bytes, preferring the last newline. */
function truncateUtf8(text: string, limit: number): string {
  if (limit <= 0) return ""
  const bytes = Buffer.from(text, "utf8")
  if (bytes.length <= limit) return text
  let cut = bytes.subarray(0, limit).toString("utf8")
  // A split multi-byte sequence becomes U+FFFD at the tail; drop it.
  if (cut.endsWith("\uFFFD")) cut = cut.slice(0, -1)
  const newline = cut.lastIndexOf("\n")
  return newline > 0 ? cut.slice(0, newline + 1) : cut
}

/** A code fence longer than any backtick run in the body (stable per content). */
function fenceFor(body: string): string {
  let longest = 0
  for (const match of body.matchAll(/`+/g)) longest = Math.max(longest, match[0].length)
  return "`".repeat(Math.max(3, longest + 1))
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8")
}

function splitNul(text: string): string[] {
  return text.split("\0").filter((part) => part !== "")
}

function parseCount(value: number | undefined, fallback: number, name: string): number {
  if (value === undefined) return fallback
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new DiffContextError(`${name} must be a non-negative integer`)
  }
  return value
}

function resolveRepo(repo: string): string {
  if (!existsSync(repo)) throw new DiffContextError(`repository path does not exist: ${repo}`)
  const top = git(repo, ["rev-parse", "--show-toplevel"])
  if (top.rc !== 0) throw new DiffContextError(`not a git repository: ${repo}`)
  const root = top.stdout.trim()
  if (root === "") throw new DiffContextError(`not a git repository: ${repo}`)
  return path.resolve(root)
}

function assertShaSyntax(label: string, value: string): void {
  if (!SHA_PATTERN.test(value)) {
    throw new DiffContextError(
      `${label} must be a full 40-hex commit SHA (got "${value}"); short names and refs are not accepted`,
    )
  }
}

function resolveCommit(root: string, label: string, value: string): string {
  assertShaSyntax(label, value)
  const resolved = git(root, ["rev-parse", "--verify", "--quiet", `${value}^{commit}`])
  if (resolved.rc !== 0) throw new DiffContextError(`${label} is not a commit in this repository: ${value}`)
  const sha = resolved.stdout.trim().toLowerCase()
  if (!SHA_PATTERN.test(sha)) throw new DiffContextError(`${label} did not resolve to a 40-hex commit: ${value}`)
  return sha
}

function resolveHead(root: string, head: string | undefined): string {
  if (head !== undefined) return resolveCommit(root, "--head", head)
  const resolved = git(root, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])
  if (resolved.rc !== 0) throw new DiffContextError("HEAD is not a commit (empty repository?)")
  const sha = resolved.stdout.trim().toLowerCase()
  if (!SHA_PATTERN.test(sha)) throw new DiffContextError("HEAD did not resolve to a 40-hex commit")
  return sha
}

function requireAncestor(root: string, base: string, head: string): void {
  const ancestor = git(root, ["merge-base", "--is-ancestor", base, head])
  if (ancestor.rc === 0) return
  if (ancestor.rc === 1) {
    throw new DiffContextError(`${base} is not an ancestor of ${head}: base..head is not a linear range`)
  }
  throw new DiffContextError(`git merge-base --is-ancestor failed (rc=${ancestor.rc})`)
}

interface ChangedFile {
  readonly status: string
  readonly oldPath: string | null
  /** New path for renames/copies, the only path otherwise. */
  readonly path: string
  readonly additions: number | null
  readonly deletions: number | null
}

interface ParsedDiff {
  readonly files: readonly ChangedFile[]
}

function parseNameStatus(stdout: string): { status: string; oldPath: string | null; path: string }[] {
  const tokens = splitNul(stdout)
  const files: { status: string; oldPath: string | null; path: string }[] = []
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]!
    index += 1
    const status = (token[0] ?? "?").toUpperCase()
    if (status === "R" || status === "C") {
      const oldPath = tokens[index]
      const newPath = tokens[index + 1]
      index += 2
      if (oldPath !== undefined && newPath !== undefined) files.push({ status, oldPath, path: newPath })
      continue
    }
    const file = tokens[index]
    index += 1
    if (file !== undefined) files.push({ status, oldPath: null, path: file })
  }
  return files
}

/** `--numstat -z`: `adds\tdeletes\tpath`; a rename has an empty path then old/new tokens. */
function parseNumstat(stdout: string): Map<string, { additions: number | null; deletions: number | null }> {
  const tokens = splitNul(stdout)
  const stats = new Map<string, { additions: number | null; deletions: number | null }>()
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]!
    index += 1
    const firstTab = token.indexOf("\t")
    const secondTab = firstTab < 0 ? -1 : token.indexOf("\t", firstTab + 1)
    if (firstTab < 0 || secondTab < 0) continue
    const additions = token.slice(0, firstTab) === "-" ? null : Number(token.slice(0, firstTab))
    const deletions = token.slice(firstTab + 1, secondTab) === "-" ? null : Number(token.slice(firstTab + 1, secondTab))
    let file = token.slice(secondTab + 1)
    if (file === "") {
      // Rename/copy: the two pathnames follow as separate NUL-terminated tokens.
      file = tokens[index + 1] ?? ""
      index += 2
    }
    if (file !== "") stats.set(file, { additions, deletions })
  }
  return stats
}

function parseDiff(root: string, base: string, head: string): ParsedDiff {
  const nameStatus = git(root, ["diff", "--name-status", "-z", "--find-renames", `${base}..${head}`])
  if (nameStatus.rc !== 0) {
    throw new DiffContextError(`git diff --name-status failed (rc=${nameStatus.rc})`)
  }
  const numstat = git(root, ["diff", "--numstat", "-z", "--find-renames", `${base}..${head}`])
  const stats = numstat.rc === 0 ? parseNumstat(numstat.stdout) : new Map()
  const files = parseNameStatus(nameStatus.stdout)
    .map((file) => {
      const stat = stats.get(file.path)
      return {
        status: file.status,
        oldPath: file.oldPath,
        path: file.path,
        additions: stat?.additions ?? null,
        deletions: stat?.deletions ?? null,
      }
    })
    .sort((a, b) => compareText(a.path, b.path))
  return { files }
}

interface DiffRead {
  readonly text: string
  /** `null` when git returned a non-zero rc; the caller records it in not_verified. */
  readonly rc: number
}

function readFileDiff(root: string, base: string, head: string, file: ChangedFile): DiffRead {
  const paths = file.oldPath !== null && file.oldPath !== file.path ? [file.oldPath, file.path] : [file.path]
  const diff = git(root, [
    "diff",
    "--unified=3",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--diff-algorithm=myers",
    "--find-renames",
    `${base}..${head}`,
    "--",
    ...paths.map(pathspec),
  ])
  return { text: filterDiff(diff.stdout), rc: diff.rc }
}

/**
 * Drop the per-file diff header (`diff --git`, `index`, `---`, `+++`): the
 * markdown section already names the file and status. Keep hunk headers and
 * mode/rename/binary/submodule lines, which carry audit-relevant facts.
 */
function filterDiff(raw: string): string {
  const kept: string[] = []
  let inHunk = false
  for (const line of raw.split("\n")) {
    if (line.startsWith("@@")) {
      inHunk = true
      kept.push(line)
      continue
    }
    // Header lines only occur before the first hunk. Inside a hunk a removed
    // line may itself start with `--- `, so a global prefix filter would eat
    // real content.
    if (!inHunk) {
      if (line.startsWith("diff --git ")) continue
      if (line.startsWith("index ")) continue
      if (line.startsWith("--- ")) continue
      if (line.startsWith("+++ ")) continue
    }
    kept.push(line)
  }
  return kept.join("\n").trim()
}

interface SourceSymbols {
  readonly symbols: readonly string[]
  /** A limitation worth surfacing in `not_verified` (binary source, unreadable). */
  readonly note: string | null
}

function extractExports(source: string): string[] {
  const names: string[] = []
  const declaration =
    /\bexport\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g
  for (const match of source.matchAll(declaration)) names.push(match[1]!)
  const list = /\bexport\s*\{([^}]*)\}/g
  for (const match of source.matchAll(list)) {
    for (const part of match[1]!.split(",")) {
      // `export { local as public }` is called by its public name.
      const pieces = part.trim().split(/\s+as\s+/)
      const name = (pieces.at(-1) ?? "").trim()
      if (/^[A-Za-z_$][\w$]*$/.test(name)) names.push(name)
    }
  }
  const commonjs = /\b(?:module\.)?exports\.([A-Za-z_$][\w$]*)/g
  for (const match of source.matchAll(commonjs)) names.push(match[1]!)
  return names
}

function symbolsForFile(root: string, base: string, head: string, file: ChangedFile): SourceSymbols {
  if (!isCodePath(file.path) || isTestPath(file.path)) return { symbols: [], note: null }
  const reads: { rev: string; file: string }[] = []
  if (file.status === "A") {
    reads.push({ rev: head, file: file.path })
  } else if (file.status === "D") {
    reads.push({ rev: base, file: file.path })
  } else {
    if (file.oldPath !== null) reads.push({ rev: base, file: file.oldPath })
    if (file.status !== "D") reads.push({ rev: head, file: file.path })
  }

  const symbols: string[] = []
  const stem = baseStem(file.path)
  if (stem.length >= 3 && !STOP_SYMBOLS.has(stem)) symbols.push(stem)
  let binary = false
  for (const read of reads) {
    const result = git(root, ["show", sourcePath(read.rev, read.file)])
    if (result.rc !== 0) continue
    if (result.stdout.includes("\0")) {
      binary = true
      continue
    }
    if (!isExportPath(file.path)) continue
    for (const name of extractExports(result.stdout)) {
      if (name.length < 3 || STOP_SYMBOLS.has(name)) continue
      symbols.push(name)
    }
  }
  const unique: string[] = []
  for (const symbol of symbols) if (!unique.includes(symbol)) unique.push(symbol)
  return {
    symbols: unique.slice(0, MAX_SYMBOLS_PER_FILE),
    note: binary && unique.length === 0 ? "binary source; caller search skipped" : null,
  }
}

interface CallerHit {
  readonly path: string
  readonly line: number
  readonly text: string
}

interface CallerSearch {
  readonly hits: readonly CallerHit[]
  readonly filesCapped: boolean
  readonly hitsCapped: boolean
  readonly rc: number
}

function parseGrepFiles(raw: string, rev: string): string[] {
  const prefix = `${rev}:`
  const files: string[] = []
  for (const token of raw.split("\0")) {
    if (token === "") continue
    files.push(token.startsWith(prefix) ? token.slice(prefix.length) : token)
  }
  return files
}

/** `git grep -n` emits `rev:path:line:text`; the greedy path split keeps `:` in names. */
function parseGrepHits(raw: string, rev: string): CallerHit[] {
  const prefix = `${rev}:`
  const hits: CallerHit[] = []
  for (const rawLine of raw.split("\n")) {
    const line = rawLine.trimEnd()
    if (line === "") continue
    const stripped = line.startsWith(prefix) ? line.slice(prefix.length) : line
    const match = /^(.*?):(\d+):(.*)$/.exec(stripped)
    if (match === null) continue
    const file = match[1]!
    const lineNumber = Number(match[2])
    const text = match[3]!
    if (!Number.isInteger(lineNumber)) continue
    hits.push({ path: file, line: lineNumber, text: sanitizeInline(text) })
  }
  return hits
}

function searchCallers(root: string, head: string, symbol: string, excluded: ReadonlySet<string>): CallerSearch {
  const filesResult = git(root, ["grep", "-l", "-z", "-I", "-F", "-e", symbol, head, "--", "."])
  if (filesResult.rc === 1) return { hits: [], filesCapped: false, hitsCapped: false, rc: 0 }
  if (filesResult.rc !== 0) return { hits: [], filesCapped: false, hitsCapped: false, rc: filesResult.rc }
  const allFiles = parseGrepFiles(filesResult.stdout, head)
    .filter((file) => !excluded.has(file))
    // A code caller lives in code; matches in JSON/Markdown reports are noise.
    .filter((file) => isCodePath(file))
    .sort(compareText)
  const files = allFiles.slice(0, MAX_CALLER_FILES)
  const filesCapped = allFiles.length > files.length
  if (files.length === 0) return { hits: [], filesCapped, hitsCapped: false, rc: 0 }
  const details = git(root, ["grep", "-n", "-I", "-F", "-e", symbol, head, "--", ...files.map(pathspec)])
  if (details.rc !== 0) return { hits: [], filesCapped, hitsCapped: false, rc: details.rc }
  const hits = parseGrepHits(details.stdout, head)
    .filter((hit) => !excluded.has(hit.path))
    .sort((a, b) => compareText(a.path, b.path) || a.line - b.line)
  const capped = hits.slice(0, MAX_CALLER_HITS)
  return { hits: capped, filesCapped, hitsCapped: hits.length > capped.length, rc: 0 }
}

function relatedTests(file: ChangedFile, headFiles: readonly string[]): { tests: string[]; capped: boolean } {
  const stem = baseStem(file.path)
  const directory = path.posix.dirname(file.path)
  const tests = headFiles
    .filter((candidate) => candidate !== file.path && isTestPath(candidate))
    .filter((candidate) => {
      const candidateStem = baseStem(candidate)
      // Directory proximity helps for a source file (`src/a.ts` →
      // `src/a.test.ts`), but for a changed test it would list the whole test
      // directory; there only the basename match is relevant.
      const sameDirectory = !isTestPath(file.path) && path.posix.dirname(candidate) === directory
      return candidateStem.includes(stem) || sameDirectory
    })
    .sort(compareText)
  const own = isTestPath(file.path) ? [file.path] : []
  const all = [...new Set([...own, ...tests])]
  return { tests: all.slice(0, MAX_TESTS_PER_FILE), capped: all.length > MAX_TESTS_PER_FILE }
}

function readTree(root: string, rev: string): string[] {
  const result = git(root, ["ls-tree", "-r", "--name-only", "-z", rev])
  return result.rc === 0 ? splitNul(result.stdout).sort(compareText) : []
}

function statusCounts(files: readonly ChangedFile[]): string {
  const counts = new Map<string, number>()
  for (const file of files) counts.set(file.status, (counts.get(file.status) ?? 0) + 1)
  const order = (status: string): number => {
    const index = STATUS_ORDER.indexOf(status as (typeof STATUS_ORDER)[number])
    return index < 0 ? STATUS_ORDER.length : index
  }
  return [...counts.entries()]
    .sort((a, b) => order(a[0]) - order(b[0]) || compareText(a[0], b[0]))
    .map(([status, count]) => `${status} ${count}`)
    .join(", ")
}

function lineStats(files: readonly ChangedFile[]): { additions: number; deletions: number; binary: number } {
  let additions = 0
  let deletions = 0
  let binary = 0
  for (const file of files) {
    if (file.additions === null || file.deletions === null) {
      binary += 1
    } else {
      additions += file.additions
      deletions += file.deletions
    }
  }
  return { additions, deletions, binary }
}

function fileStat(file: ChangedFile): string {
  if (file.additions === null || file.deletions === null) return "binary"
  return `+${file.additions}/-${file.deletions}`
}

function repoMap(files: readonly string[]): { lines: string[]; truncated: boolean } {
  const counts = new Map<string, number>()
  for (const file of files) {
    const slash = file.indexOf("/")
    const top = slash < 0 ? "(root)" : file.slice(0, slash)
    counts.set(top, (counts.get(top) ?? 0) + 1)
  }
  const entries = [...counts.entries()].sort((a, b) => {
    if (a[0] === "(root)") return 1
    if (b[0] === "(root)") return -1
    return compareText(a[0], b[0])
  })
  const shown = entries.slice(0, MAX_TOP_DIRS)
  return {
    lines: shown.map(([name, count]) => `- \`${name}${name === "(root)" ? "" : "/"}\` — ${count} file(s)`),
    truncated: entries.length > shown.length,
  }
}

function packageScripts(source: string | null): { lines: string[]; invalid: boolean; truncated: boolean } {
  if (source === null) return { lines: ["- (no package.json at head)"], invalid: false, truncated: false }
  let parsed: unknown
  try {
    parsed = JSON.parse(source)
  } catch {
    return { lines: ["- (package.json is not valid JSON)"], invalid: true, truncated: false }
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { lines: ["- (package.json is not an object)"], invalid: true, truncated: false }
  }
  const scripts = (parsed as { scripts?: unknown }).scripts
  if (typeof scripts !== "object" || scripts === null || Array.isArray(scripts)) {
    return { lines: ["- (no scripts object)"], invalid: false, truncated: false }
  }
  const entries = Object.entries(scripts as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string")
    .sort((a, b) => compareText(a[0], b[0]))
  const shown = entries.slice(0, MAX_SCRIPTS)
  return {
    lines:
      shown.length === 0
        ? ["- (no scripts)"]
        : shown.map(([name, command]) => `- \`${name}\`: ${truncateText(command, MAX_SCRIPT_TEXT)}`),
    invalid: false,
    truncated: entries.length > shown.length,
  }
}

function renderDiffSection(body: string): string {
  if (body === "") return "(no textual diff)"
  const fence = fenceFor(body)
  return `${fence}diff\n${body}\n${fence}`
}

/**
 * Build the markdown without writing anything. `repo` may be any path inside a
 * git work tree; `base`/`head` are validated before any diff command.
 */
export async function buildDiffContext(options: BuildOptions): Promise<DiffContextResult> {
  const maxFiles = parseCount(options.maxFiles, DEFAULT_MAX_FILES, "--max-files")
  const maxBytes = parseCount(options.maxBytes, DEFAULT_MAX_BYTES, "--max-bytes")
  // The SHA syntax is checked before any git command that consumes it.
  assertShaSyntax("--base", options.base)
  if (options.head !== undefined) assertShaSyntax("--head", options.head)
  const root = resolveRepo(options.repo)
  const base = resolveCommit(root, "--base", options.base)
  const head = resolveHead(root, options.head)
  requireAncestor(root, base, head)

  const diff = parseDiff(root, base, head)
  const changed = diff.files
  const headFiles = readTree(root, head)
  const baseFiles = readTree(root, base)
  const headFileSet = new Set(headFiles)
  const excluded = new Set<string>()
  for (const file of changed) {
    excluded.add(file.path)
    if (file.oldPath !== null) excluded.add(file.oldPath)
  }

  const notVerified: string[] = []
  const lines: string[] = []
  const stats = lineStats(changed)
  const statusLine = statusCounts(changed)
  let truncated = false

  // Section: callers. Symbols are extracted from both sides of the diff so a
  // removed export still gets its callers checked.
  const perFileSymbols = new Map<string, readonly string[]>()
  const symbolQueue: string[] = []
  let symbolsCapped = false
  for (const file of changed) {
    const extracted = symbolsForFile(root, base, head, file)
    if (extracted.note !== null) notVerified.push(`- \`${file.path}\`: ${extracted.note}`)
    if (extracted.symbols.length === 0) {
      perFileSymbols.set(file.path, [])
      continue
    }
    const selected: string[] = []
    for (const symbol of extracted.symbols) {
      if (!symbolQueue.includes(symbol)) {
        if (symbolQueue.length >= MAX_SYMBOLS) {
          symbolsCapped = true
          break
        }
        symbolQueue.push(symbol)
      }
      selected.push(symbol)
    }
    perFileSymbols.set(file.path, selected)
    if (selected.length === 0 && extracted.symbols.length > 0) symbolsCapped = true
  }

  const callerHits = new Map<string, CallerHit[]>()
  const callerCapped: string[] = []
  for (const symbol of symbolQueue) {
    const search = searchCallers(root, head, symbol, excluded)
    if (search.rc !== 0) {
      notVerified.push(`- caller search failed for \`${symbol}\` (git grep rc=${search.rc})`)
      continue
    }
    callerHits.set(symbol, [...search.hits])
    if (search.filesCapped || search.hitsCapped) callerCapped.push(symbol)
  }
  if (symbolsCapped) {
    truncated = true
    notVerified.push(`- caller search truncated at ${MAX_SYMBOLS} symbols (changed files: ${changed.length})`)
  }
  if (callerCapped.length > 0) {
    truncated = true
    notVerified.push(
      `- caller hits capped for ${callerCapped.length} symbol(s): ${callerCapped.map((s) => `\`${s}\``).join(", ")}`,
    )
  }

  // Section: related tests.
  const related = new Map<string, { tests: string[]; capped: boolean }>()
  for (const file of changed) related.set(file.path, relatedTests(file, headFiles))
  const testsCapped = [...related.entries()].filter(([, value]) => value.capped).map(([file]) => file)
  if (testsCapped.length > 0) {
    truncated = true
    notVerified.push(
      `- related tests capped at ${MAX_TESTS_PER_FILE} for ${testsCapped.length} file(s): ${testsCapped
        .map((file) => `\`${file}\``)
        .join(", ")}`,
    )
  }

  // Section: diff hunks with explicit file/byte budgets.
  const diffSections: string[] = []
  const omittedFiles: string[] = []
  const omittedByBytes: string[] = []
  let embeddedFiles = 0
  let embeddedBytes = 0
  let byteTruncated = false
  for (const file of changed) {
    if (embeddedFiles >= maxFiles) {
      omittedFiles.push(file.path)
      continue
    }
    const read = readFileDiff(root, base, head, file)
    if (read.rc !== 0) {
      truncated = true
      notVerified.push(`- diff unavailable for \`${file.path}\` (git diff rc=${read.rc})`)
      continue
    }
    const remaining = maxBytes - embeddedBytes
    if (remaining <= 0) {
      omittedByBytes.push(file.path)
      continue
    }
    let body = read.text
    let fileTruncated = false
    if (byteLength(body) > remaining) {
      const cut = truncateUtf8(body, remaining)
      const omittedBytes = byteLength(body) - byteLength(cut)
      body = cut
      fileTruncated = true
      truncated = true
      if (omittedBytes > 0) {
        notVerified.push(`- \`${file.path}\`: ${omittedBytes} byte(s) of the diff omitted by --max-bytes (${maxBytes})`)
      }
    }
    embeddedFiles += 1
    embeddedBytes += byteLength(body)
    diffSections.push(
      [
        `### \`${file.path}\` (${file.status}, ${fileStat(file)})${file.oldPath !== null ? ` — from \`${file.oldPath}\`` : ""}`,
        renderDiffSection(body),
        fileTruncated ? "[... diff truncated at --max-bytes ...]" : "",
      ]
        .filter((part) => part !== "")
        .join("\n\n"),
    )
    if (fileTruncated) {
      byteTruncated = true
      // The byte budget is exhausted or nearly so; do not add a token stub
      // for every remaining file, but keep them listed as not embedded.
      for (const rest of changed.slice(changed.indexOf(file) + 1)) omittedByBytes.push(rest.path)
      break
    }
  }
  if (omittedFiles.length > 0) {
    truncated = true
    notVerified.push(
      `- diff not embedded for ${omittedFiles.length} file(s) by --max-files (${maxFiles}): ${omittedFiles
        .map((file) => `\`${file}\``)
        .join(", ")}`,
    )
  }
  if (omittedByBytes.length > 0) {
    truncated = true
    const reason = byteTruncated ? "after the byte cap" : `by --max-bytes (${maxBytes})`
    notVerified.push(
      `- diff not embedded for ${omittedByBytes.length} file(s) ${reason}: ${omittedByBytes
        .map((file) => `\`${file}\``)
        .join(", ")}`,
    )
  }

  // Section: repo map. Truncation is a context-size limit, not a repo fact.
  const map = repoMap(headFiles)
  if (map.truncated) {
    truncated = true
    notVerified.push(`- repo map truncated at ${MAX_TOP_DIRS} top-level entries`)
  }
  // Read the resolved head commit, not the symbolic HEAD: `--head` may differ.
  const scriptsSource = headFileSet.has("package.json") ? git(root, ["show", `${head}:package.json`]) : null
  if (scriptsSource !== null && scriptsSource.rc !== 0) {
    notVerified.push(`- package.json could not be read at head (git show rc=${scriptsSource.rc})`)
  }
  const scripts = packageScripts(scriptsSource !== null && scriptsSource.rc === 0 ? scriptsSource.stdout : null)
  if (scripts.invalid) notVerified.push("- package.json at head is not valid JSON; scripts omitted")
  if (scripts.truncated) {
    truncated = true
    notVerified.push(`- scripts truncated at ${MAX_SCRIPTS} entries`)
  }
  if (baseFiles.length === 0 && headFiles.length === 0) notVerified.push("- head/base trees are empty")

  // Header: the first lines are the stable prefix (no timestamp, no random ID).
  lines.push("# Diff-scoped audit context")
  lines.push("")
  lines.push("Tool: tools/diff-context.ts")
  lines.push("Format: diff-context/v1")
  lines.push(`Repo: ${path.basename(root) || root}`)
  lines.push(`Base: ${base}`)
  lines.push(`Head: ${head}`)
  lines.push(`Range: ${base}..${head}`)
  lines.push(
    `Changed: ${changed.length} file(s) (${statusLine})${
      stats.binary > 0 ? `; binary ${stats.binary}` : ""
    }; lines +${stats.additions}/-${stats.deletions}`,
  )
  lines.push(
    `Diff: ${embeddedFiles} file(s) embedded, ${embeddedBytes} byte(s); limits max-files=${maxFiles}, max-bytes=${maxBytes}`,
  )
  lines.push(`Truncated: ${truncated ? "yes (see not_verified)" : "no"}`)
  lines.push("Scope: committed range only; working tree and untracked files are ignored")
  lines.push("Notice: hunks are a partial post-image with context, not the full file.")
  lines.push("Notice: changed files are the source of truth; open the changed file when in doubt.")
  lines.push('Notice: do not infer "diff stale" from a single hunk.')

  lines.push("", "## Changed files")
  if (changed.length === 0) {
    lines.push("- (none)")
  } else {
    for (const file of changed) {
      const from = file.oldPath !== null ? ` — from \`${file.oldPath}\`` : ""
      lines.push(`- ${file.status} \`${file.path}\` (${fileStat(file)})${from}`)
    }
  }

  lines.push("", "## Repo map (head)")
  lines.push(...(map.lines.length > 0 ? map.lines : ["- (empty tree)"]))
  lines.push("", "## Scripts (package.json at head)")
  lines.push(...scripts.lines)

  lines.push("", "## Related tests")
  lines.push("Match: basename/directory only; a missing match is not proof of absent coverage.")
  if (changed.length === 0) {
    lines.push("- (none)")
  } else {
    for (const file of changed) {
      const value = related.get(file.path)!
      const list = value.tests.length > 0 ? value.tests.map((test) => `\`${test}\``).join(", ") : "none"
      lines.push(`- \`${file.path}\` → ${list}`)
    }
  }

  lines.push("", "## Callers")
  lines.push(
    `Search: exported names + file stem (generic names skipped); code files only; changed files excluded; ≤${MAX_CALLER_HITS} hits/symbol, ≤${MAX_CALLER_FILES} files/symbol.`,
  )
  if (changed.length === 0) {
    lines.push("- (none)")
  } else {
    for (const file of changed) {
      const symbols = perFileSymbols.get(file.path) ?? []
      const heading = `### \`${file.path}\`${file.status === "D" ? " (deleted)" : ""}`
      lines.push(heading)
      if (symbols.length === 0) {
        lines.push(isCodePath(file.path) ? "- (no symbols extracted)" : "- (non-code file)")
        continue
      }
      let emitted = false
      for (const symbol of symbols) {
        for (const hit of callerHits.get(symbol) ?? []) {
          lines.push(`- \`${symbol}\` → \`${hit.path}:${hit.line}\` — ${truncateText(hit.text, MAX_LINE_TEXT)}`)
          emitted = true
        }
      }
      if (!emitted) lines.push("- (no callers found for extracted symbols)")
    }
  }

  lines.push("", "## Diff hunks (unified=3)")
  if (diffSections.length === 0) {
    lines.push("(none)")
  } else {
    for (const section of diffSections) lines.push("", section)
  }

  lines.push("", "## not_verified")
  if (notVerified.length === 0) lines.push("- (none)")
  else lines.push(...notVerified)

  const markdown = `${lines.join("\n")}\n`
  return {
    markdown,
    root,
    base,
    head,
    changedFiles: changed.map((file) => file.path),
    truncated,
  }
}

interface CliOptions {
  readonly repo: string
  readonly base?: string
  readonly head?: string
  readonly out?: string
  readonly maxFiles: number
  readonly maxBytes: number
  readonly dry: boolean
  readonly help: boolean
}

class UsageError extends Error {}

const USAGE = [
  "usage: bun tools/diff-context.ts --base <sha> [options]",
  "",
  "options:",
  "  --repo <path>     repository root (default: cwd)",
  "  --base <sha>      full 40-hex base commit SHA (required)",
  "  --head <sha>      full 40-hex head commit SHA (default: HEAD)",
  "  --out <path>      output file (default: reports/context-<base12>-<head12>.md;",
  "                    relative paths resolve from the repository root; `-` = stdout)",
  `  --max-files <n>   changed files whose hunks are embedded (default ${DEFAULT_MAX_FILES})`,
  `  --max-bytes <n>   byte cap for the embedded hunks (default ${DEFAULT_MAX_BYTES})`,
  "  --dry             print the context to stdout, do not write a file",
  "  --help, -h        print this help",
  "",
  "exit codes: 0 = written/printed, 1 = invalid repo/SHA/range or git failure, 2 = usage error",
].join("\n")

function parseInteger(value: string, flag: string): number {
  if (!/^\d+$/.test(value)) throw new UsageError(`${flag} expects a non-negative integer (got "${value}")`)
  const number = Number(value)
  if (!Number.isSafeInteger(number)) throw new UsageError(`${flag} is too large`)
  return number
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: {
    repo: string
    base?: string
    head?: string
    out?: string
    maxFiles: number
    maxBytes: number
    dry: boolean
    help: boolean
  } = {
    repo: process.cwd(),
    maxFiles: DEFAULT_MAX_FILES,
    maxBytes: DEFAULT_MAX_BYTES,
    dry: false,
    help: false,
  }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!
    const next = (): string => {
      const value = argv[index + 1]
      if (value === undefined) throw new UsageError(`${arg} requires a value`)
      index += 1
      return value
    }
    switch (arg) {
      case "--repo":
        options.repo = next()
        break
      case "--base":
        options.base = next()
        break
      case "--head":
        options.head = next()
        break
      case "--out":
        options.out = next()
        break
      case "--max-files":
        options.maxFiles = parseInteger(next(), "--max-files")
        break
      case "--max-bytes":
        options.maxBytes = parseInteger(next(), "--max-bytes")
        break
      case "--dry":
        options.dry = true
        break
      case "--help":
      case "-h":
        options.help = true
        break
      default:
        throw new UsageError(`unknown argument "${arg}"`)
    }
  }
  return options
}

async function main(argv: readonly string[]): Promise<number> {
  let options: CliOptions
  try {
    options = parseArgs(argv)
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`diff-context: ${error.message}`)
      console.error(USAGE)
      return 2
    }
    throw error
  }
  if (options.help) {
    console.log(USAGE)
    return 0
  }
  if (options.base === undefined) {
    console.error("diff-context: --base is required")
    console.error(USAGE)
    return 2
  }

  try {
    const result = await buildDiffContext({
      repo: options.repo,
      base: options.base,
      head: options.head,
      maxFiles: options.maxFiles,
      maxBytes: options.maxBytes,
    })
    const short = `${result.base.slice(0, 12)}-${result.head.slice(0, 12)}`
    const out = options.out ?? path.join("reports", `context-${short}.md`)
    if (options.dry || out === "-") {
      process.stdout.write(result.markdown)
      return 0
    }
    const target = path.isAbsolute(out) ? out : path.resolve(result.root, out)
    try {
      await mkdir(path.dirname(target), { recursive: true })
      await writeFile(target, result.markdown, "utf8")
    } catch (error) {
      throw new DiffContextError(`cannot write ${target}: ${(error as Error).message}`)
    }
    console.log(
      `diff-context: wrote ${target} (${byteLength(result.markdown)} bytes, ` +
        `${result.changedFiles.length} changed file(s), truncated=${result.truncated ? "yes" : "no"})`,
    )
    return 0
  } catch (error) {
    if (error instanceof DiffContextError) {
      console.error(`diff-context: ${error.message}`)
      return 1
    }
    throw error
  }
}

if (import.meta.main) {
  process.exit(await main(Bun.argv.slice(2)))
}
