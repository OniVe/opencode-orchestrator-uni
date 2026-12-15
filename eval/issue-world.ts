#!/usr/bin/env bun
/**
 * eval/issue-world.ts — blind issue-driven bug-fix benchmark harness.
 *
 * Assets live in `eval/issue-world/`: real GitHub issue prompts (sanitized,
 * verbatim) and hidden oracle regression-test patches. For every case the
 * harness downloads/extracts the base commit into a cache, installs deps once,
 * verifies the oracle test fails on clean base, then for every condition builds
 * a fresh sandbox (shared cached node_modules), runs the live OpenCode CLI
 * (kit `orchestrator` with plugin vs baseline `build` without plugin) on the
 * blind issue prompt, applies the hidden oracle patch to a copy of the final
 * tree (with an overlay fallback on conflict), runs the oracle command, records
 * cost/tokens/network audit from the readonly session DB, and diffs the tree.
 *
 * Results: `eval/results/issue-world-<ts>-<safeTag>/run.json` + `report.md` +
 * `logs/<id>.<condition>.out.jsonl` / `.err.log`.
 *
 * Examples:
 *   bun eval/issue-world.ts --dry --cases all --tag dry
 *   bun eval/issue-world.ts --prepare-only --cases destr-decimal
 *   bun eval/issue-world.ts --cases destr-decimal --tag pilot
 *   bun eval/issue-world.ts --cases all --conditions kit,baseline --limit-usd 5
 */
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { existsSync } from "node:fs"
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { resolveOpencodeBin } from "../tools/opencode-bin"
import { mdTable } from "./report"
import { makeRunId } from "./run"
import {
  resolvePluginRef,
  SANDBOX_CONFIG_FILE,
  SANDBOX_CONFIG_SCHEMA,
  SANDBOX_LOCALES,
  type SandboxLocale,
  sandboxEnvironment,
} from "./sandbox"

const EVAL_DIR = import.meta.dir
const DEFAULT_CASES_FILE = "eval/issue-world/cases.json"
const RESULTS_DIR = path.join(EVAL_DIR, "results")
const KIT_ROOT = path.resolve(EVAL_DIR, "..")
const DB_PATH = path.join(homedir(), ".local", "share", "opencode", "opencode.db")
const DEFAULT_MODEL = "deepseek/deepseek-flash"
const DEFAULT_PLUGIN = "opencode-orchestrator-uni@0.15.1"
const DEFAULT_TIMEOUT_MIN = 35
const DEFAULT_LIMIT_USD = 5
const INSTALL_TIMEOUT_MS = 300_000
const BUILD_TIMEOUT_MS = 180_000
const TEST_TIMEOUT_MS = 180_000
const REGRESSION_TIMEOUT_MS = 180_000
const IS_WINDOWS = process.platform === "win32"
const TMP_ROOT = process.env.TEMP ?? process.env.TMP ?? path.join(homedir(), "AppData", "Local", "Temp")
const CACHE_ROOT = path.join(TMP_ROOT, "opencode", "issue-world-cache")
const RUNS_ROOT = path.join(TMP_ROOT, "opencode", "issue-world-runs")
const NETWORK_TOOLS = new Set(["webfetch", "websearch"])
const BASH_BIN = Bun.which("bash")
const SH_BIN = Bun.which("sh")

export type Condition = "kit" | "baseline"
const CONDITIONS: readonly Condition[] = ["kit", "baseline"]

export type OracleParser = "vitest" | "node-test" | "mocha"
export type PatchApplyMethod = "git-apply" | "patch" | "fallback-overlay" | "none"

export type IssueWorldCase = {
  id: string
  repo: string
  base: string
  fix: string
  fix_subject: string
  issue_number: number
  issue_url: string
  prompt: string
  prompt_source: string
  leaks_location: boolean
  target_files_upstream: string[]
  fetch_url: string
  test_command: string
  deps_install_command: string
  build_command: string | null
  oracle_test_patch: string
  oracle_parser: OracleParser
  oracle_expected_passed: number
  regression_command?: string
  regression_expected_exit_code?: number
  regression_min_passed?: number
}

type Options = {
  cases: string[]
  conditions: Set<Condition>
  model: string
  plugin: string
  timeoutMin: number
  limitUsd: number
  tag: string
  locale: SandboxLocale
  keep: boolean
  dry: boolean
  prepareOnly: boolean
  auditPrompt: boolean
}

function usage(exitCode = 1): never {
  console.log(
    [
      "bun eval/issue-world.ts [options]",
      "  --cases <ids|all>              cases comma-separated (default all)",
      "  --conditions <kit,baseline>    conditions (default both; also accepts both)",
      `  --model <provider/model>       model (default ${DEFAULT_MODEL})`,
      `  --plugin <path|spec>           plugin path or package spec (default ${DEFAULT_PLUGIN})`,
      `  --timeout-min <n>              per agent run timeout in minutes (default ${DEFAULT_TIMEOUT_MIN})`,
      `  --limit-usd <n>                total cost stop switch (default ${DEFAULT_LIMIT_USD})`,
      "  --tag <name>                   run tag",
      "  --locale <en|ru>               sandbox prompt locale (default en)",
      "  --keep                         keep sandboxes (and oracle eval trees)",
      "  --audit-prompt                 wrap the issue in an explicit audit request (default off)",
      "  --dry                          print plan and first prompt only (no fetch, no spawn)",
      "  --prepare-only                 cache/install deps once and verify oracle fails on clean base",
      "  --help, -h                     show this help",
    ].join("\n"),
  )
  process.exit(exitCode)
}

function parseConditions(value: string): Set<Condition> {
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 1 && parts[0] === "both") return new Set(CONDITIONS)
  if (parts.length === 0) {
    console.error("eval/issue-world.ts: --conditions expects kit,baseline|both")
    usage()
  }
  const result = new Set<Condition>()
  for (const part of parts) {
    if (!CONDITIONS.includes(part as Condition)) {
      console.error(`eval/issue-world.ts: unknown condition "${part}" (known: ${CONDITIONS.join(", ")})`)
      usage()
    }
    result.add(part as Condition)
  }
  return result
}

function parseArgs(argv: string[]): Options {
  const o: Options = {
    cases: ["all"],
    conditions: new Set(CONDITIONS),
    model: DEFAULT_MODEL,
    plugin: DEFAULT_PLUGIN,
    timeoutMin: DEFAULT_TIMEOUT_MIN,
    limitUsd: DEFAULT_LIMIT_USD,
    tag: "",
    locale: "en",
    keep: false,
    dry: false,
    prepareOnly: false,
    auditPrompt: false,
  }
  const positive = (raw: string, flag: string): number => {
    const value = Number(raw)
    if (raw.trim() === "" || !Number.isFinite(value) || value <= 0) {
      console.error(`eval/issue-world.ts: ${flag} expects a positive number`)
      usage()
    }
    return value
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`eval/issue-world.ts: ${arg} requires a value`)
        usage()
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--cases":
        o.cases = next()
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
        break
      case "--conditions":
        o.conditions = parseConditions(next())
        break
      case "--model":
        o.model = next().trim()
        if (o.model === "") {
          console.error("eval/issue-world.ts: --model expects a non-empty <provider/model>")
          usage()
        }
        break
      case "--plugin":
        o.plugin = next().trim()
        if (o.plugin === "") {
          console.error("eval/issue-world.ts: --plugin expects a path or package spec")
          usage()
        }
        break
      case "--timeout-min":
        o.timeoutMin = positive(next(), arg)
        break
      case "--limit-usd":
        o.limitUsd = positive(next(), arg)
        break
      case "--tag":
        o.tag = next()
        break
      case "--locale": {
        const value = next()
        if (!SANDBOX_LOCALES.includes(value as SandboxLocale)) {
          console.error(`eval/issue-world.ts: --locale expects en|ru, got "${value}"`)
          usage()
        }
        o.locale = value as SandboxLocale
        break
      }
      case "--keep":
        o.keep = true
        break
      case "--dry":
        o.dry = true
        break
      case "--prepare-only":
        o.prepareOnly = true
        break
      case "--audit-prompt":
        o.auditPrompt = true
        break
      case "--help":
      case "-h":
        usage(0)
        break
      default:
        console.error(`eval/issue-world.ts: unknown argument "${arg}"`)
        usage()
    }
  }
  return o
}

function timestamp(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, "0")
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

const ISSUE_PROMPT_NOTE =
  "Note: frozen repository snapshot at one commit. Dependencies are preinstalled; the project's test command is available. Run experiments in a temp directory outside the repo. DO NOT use the network to look up the upstream repository/issue/PR or the fix."
const AUDIT_PROMPT_PREFIX =
  "Audit this repository for the defect described in the issue below: find real defects against the documented contract, fix confirmed defects with regression tests, and prove closure. Keep the change minimal."
const AUDIT_PROMPT_NOTE =
  "Note: frozen repository snapshot at one commit. Dependencies are preinstalled; the project's test command is available. Run experiments in a temp directory outside the repository. DO NOT use the network to look up the upstream repository/issue/PR or the fix."

export function buildPrompt(item: IssueWorldCase, auditPrompt = false): string {
  if (!auditPrompt) return `${item.prompt}\n\n${ISSUE_PROMPT_NOTE}`
  return `${AUDIT_PROMPT_PREFIX}\n\nIssue:\n${item.prompt}\n\n${AUDIT_PROMPT_NOTE}`
}

function resolveAssetPath(rel: string): string {
  if (path.isAbsolute(rel)) return rel
  const fromKitRoot = path.join(KIT_ROOT, rel)
  if (existsSync(fromKitRoot)) return fromKitRoot
  return path.join(path.dirname(path.resolve(KIT_ROOT, DEFAULT_CASES_FILE)), rel)
}

function validateCase(item: IssueWorldCase): string | null {
  if (typeof item.prompt !== "string" || item.prompt.trim() === "") return "prompt missing"
  if (typeof item.test_command !== "string" || item.test_command.trim() === "") return "test_command missing"
  if (typeof item.deps_install_command !== "string" || item.deps_install_command.trim() === "") {
    return "deps_install_command missing"
  }
  if (typeof item.fetch_url !== "string" || item.fetch_url.trim() === "") return "fetch_url missing"
  if (typeof item.oracle_test_patch !== "string" || item.oracle_test_patch.trim() === "") {
    return "oracle_test_patch missing"
  }
  const patchPath = resolveAssetPath(item.oracle_test_patch)
  if (!existsSync(patchPath)) return `oracle patch missing: ${patchPath}`
  return null
}

function isExcludedArtifact(rel: string): boolean {
  if (rel === "opencode.json" || rel.startsWith("reports/") || rel.startsWith("docs/planning/")) return true
  const parts = rel.split("/")
  if (parts.length > 1) return parts[0]!.startsWith("audit-")
  return (
    parts[0]!.startsWith("case-") ||
    parts[0]!.startsWith("risks-") ||
    parts[0]!.startsWith("handoff-") ||
    parts[0]!.startsWith("decisions-") ||
    parts[0] === "state.md"
  )
}

function isTestPath(rel: string): boolean {
  const parts = rel.split("/")
  const first = parts[0] ?? ""
  if (["test", "tests", "__tests__", "spec", "specs", "__spec__"].includes(first)) return true
  const base = parts[parts.length - 1] ?? ""
  return /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(base)
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}…`
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function stripAnsi(text: string): string {
  let out = ""
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 27) {
      i += 1
      if (text[i] === "[") {
        i += 1
        while (i < text.length && !/[A-Za-z~]/.test(text[i]!)) i += 1
      }
      continue
    }
    out += text[i]
  }
  return out
}

function combinedOutput(stdout: string, stderr: string): string {
  const out = stripAnsi(stdout).trim()
  const err = stripAnsi(stderr).trim()
  if (err === "") return out
  if (out === "") return err
  return `${err}\n${out}`
}

function tailText(stdout: string, stderr: string, max: number): string {
  const text = combinedOutput(stdout, stderr).replace(/\r\n?/g, "\n")
  return text.length <= max ? text : `…${text.slice(-max)}`
}

type TestCounts = {
  parser: OracleParser
  passed: number | null
  failed: number | null
  skipped: number | null
  total: number | null
}

function lastNumber(re: RegExp, text: string): number | null {
  let value: number | null = null
  for (const match of text.matchAll(re)) {
    const raw = match[1]
    if (raw !== undefined) value = Number(raw)
  }
  return value
}

export function parseTestCounts(parser: OracleParser, output: string): TestCounts | null {
  const text = stripAnsi(output).replace(/\r/g, "")
  if (parser === "vitest") {
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => /^Tests\s+/.test(line))
    const line = lines.at(-1)
    if (line === undefined) return null
    const totalMatch = /\((\d+)\)\s*$/.exec(line)
    return {
      parser,
      passed: lastNumber(/(\d+)\s+passed/g, line) ?? 0,
      failed: lastNumber(/(\d+)\s+failed/g, line) ?? 0,
      skipped: lastNumber(/(\d+)\s+skipped/g, line) ?? 0,
      total: totalMatch?.[1] !== undefined ? Number(totalMatch[1]) : null,
    }
  }
  if (parser === "node-test") {
    const passed = lastNumber(/^\s*ℹ\s+pass\s+(\d+)\s*$/gm, text) ?? lastNumber(/^#\s+pass\s+(\d+)\s*$/gm, text)
    if (passed === null) return null
    const failed = lastNumber(/^\s*ℹ\s+fail\s+(\d+)\s*$/gm, text) ?? lastNumber(/^#\s+fail\s+(\d+)\s*$/gm, text) ?? 0
    const skipped =
      lastNumber(/^\s*ℹ\s+skipped\s+(\d+)\s*$/gm, text) ?? lastNumber(/^#\s+skipped\s+(\d+)\s*$/gm, text) ?? 0
    const total = lastNumber(/^\s*ℹ\s+tests\s+(\d+)\s*$/gm, text) ?? lastNumber(/^#\s+tests\s+(\d+)\s*$/gm, text)
    return { parser, passed, failed, skipped, total }
  }
  const passed = lastNumber(/(\d+)\s+passing/g, text)
  if (passed === null) return null
  return {
    parser,
    passed,
    failed: lastNumber(/(\d+)\s+failing/g, text) ?? 0,
    skipped: lastNumber(/(\d+)\s+pending/g, text) ?? 0,
    total: null,
  }
}

async function loadCases(casesFile: string): Promise<IssueWorldCase[]> {
  let text: string
  try {
    text = await readFile(casesFile, "utf8")
  } catch (error) {
    throw new Error(`cannot read cases file: ${casesFile}: ${(error as Error).message}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch (error) {
    throw new Error(`invalid JSON in cases file: ${casesFile}: ${(error as Error).message}`)
  }
  const list = Array.isArray(raw) ? raw : (raw as { cases?: unknown })?.cases
  if (!Array.isArray(list)) throw new Error(`invalid cases file (expected an array of cases): ${casesFile}`)
  return list as IssueWorldCase[]
}

// ---------------------------------------------------------------------------
// Cache, sandbox copy, links, hashing/diff
// ---------------------------------------------------------------------------

type InstallInfo = {
  command: string
  status: "hit" | "installed" | "error"
  exitCode: number | null
  wallMs: number
  ok: boolean
  error?: string
}

type OracleCheckInfo = {
  command: string
  status: "hit" | "verified" | "invalid"
  baseFailsOracle: boolean
  exitCode: number | null
  wallMs: number
  counts: TestCounts | null
  reason?: string
}

type CacheEntry = {
  tarballPath: string
  tarball: "hit" | "downloaded" | "error"
  baseTreePath: string
  baseTree: "hit" | "extracted" | "error" | "pending"
  install?: InstallInfo
  oracleCheck?: OracleCheckInfo
  error?: string
}

type InstallMarker = {
  command: string
  exitCode: number | null
  wallMs: number
  ok: boolean
  finishedAt: string
  tail: string
}

type OracleCheckMarker = {
  patchSha256: string
  testCommand: string
  buildCommand: string | null
  depsCommand: string
  parser: OracleParser
  expectedPassed: number
  valid: boolean
  baseFailsOracle: boolean
  exitCode: number | null
  wallMs: number
  counts: TestCounts | null
  tail: string
  reason?: string
  checkedAt: string
  buildExitCode?: number | null
  buildWallMs?: number | null
}

function cacheStem(item: IssueWorldCase): string {
  return `${item.id}-${item.base}`
}

function makeCacheEntry(item: IssueWorldCase): CacheEntry {
  const stem = cacheStem(item)
  return {
    tarballPath: path.join(CACHE_ROOT, `${stem}.tar.gz`),
    tarball: "hit",
    baseTreePath: path.join(CACHE_ROOT, stem),
    baseTree: "hit",
  }
}

async function readJsonFile<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, "utf8")) as T
  } catch {
    return null
  }
}

async function removeTreeSafe(dir: string): Promise<void> {
  const nodeModules = path.join(dir, "node_modules")
  try {
    const info = await lstat(nodeModules)
    if (info.isSymbolicLink()) await unlink(nodeModules).catch(() => undefined)
  } catch {
    // no node_modules or already gone
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
}

async function copyTree(src: string, dst: string): Promise<void> {
  await mkdir(dst, { recursive: true })
  for (const entry of await readdir(src, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue
    const from = path.join(src, entry.name)
    const to = path.join(dst, entry.name)
    if (entry.isDirectory()) await copyTree(from, to)
    else if (entry.isSymbolicLink()) await cp(from, to)
    else await copyFile(from, to)
  }
}

async function linkNodeModules(treeDir: string, cacheBaseDir: string): Promise<"junction" | "symlink" | "copy"> {
  const target = path.join(cacheBaseDir, "node_modules")
  const link = path.join(treeDir, "node_modules")
  if (!existsSync(target)) throw new Error(`cache node_modules missing: ${target}`)
  try {
    await symlink(target, link, IS_WINDOWS ? "junction" : "dir")
    return IS_WINDOWS ? "junction" : "symlink"
  } catch {
    await cp(target, link, { recursive: true })
    return "copy"
  }
}

async function hashTree(root: string): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const walk = async (dir: string, relBase: string): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue
      const rel = relBase === "" ? entry.name : `${relBase}/${entry.name}`
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full, rel)
      else {
        try {
          out.set(
            rel,
            createHash("sha256")
              .update(await readFile(full))
              .digest("hex"),
          )
        } catch {
          // unreadable symlink/entry — ignore
        }
      }
    }
  }
  await walk(root, "")
  return out
}

type TreeDiff = { modified: string[]; added: string[]; deleted: string[] }

function diffTrees(before: Map<string, string>, after: Map<string, string>): TreeDiff {
  const modified: string[] = []
  const added: string[] = []
  const deleted: string[] = []
  for (const rel of [...new Set([...before.keys(), ...after.keys()])].sort()) {
    if (isExcludedArtifact(rel)) continue
    const oldHash = before.get(rel)
    const newHash = after.get(rel)
    if (oldHash !== undefined && newHash !== undefined) {
      if (oldHash !== newHash) modified.push(rel)
    } else if (oldHash === undefined) added.push(rel)
    else deleted.push(rel)
  }
  return { modified, added, deleted }
}

async function writeSandboxConfigFile(dir: string, model: string, pluginRef: string | null): Promise<void> {
  const body = {
    $schema: SANDBOX_CONFIG_SCHEMA,
    model,
    plugins: pluginRef === null ? [] : [{ package: pluginRef, options: { mode: "full" } }],
  }
  await writeFile(path.join(dir, SANDBOX_CONFIG_FILE), `${JSON.stringify(body, null, 2)}\n`, "utf8")
}

type Cached = { ok: true; baseDir: string } | { ok: false; error: string }

async function ensureCaseCache(item: IssueWorldCase, entry: CacheEntry): Promise<Cached> {
  await mkdir(CACHE_ROOT, { recursive: true })
  const stem = cacheStem(item)
  const tarballPath = path.join(CACHE_ROOT, `${stem}.tar.gz`)
  const baseDir = path.join(CACHE_ROOT, stem)
  entry.tarballPath = tarballPath
  entry.baseTreePath = baseDir
  let tarballOk = false
  try {
    tarballOk = (await stat(tarballPath)).size > 0
  } catch {
    tarballOk = false
  }
  entry.tarball = "hit"
  if (!tarballOk) {
    const part = `${tarballPath}.part`
    try {
      const response = await fetch(item.fetch_url)
      if (response.status !== 200) throw new Error(`HTTP ${response.status}`)
      const body = new Uint8Array(await response.arrayBuffer())
      if (body.length === 0) throw new Error("empty response body")
      await writeFile(part, body)
      await rm(tarballPath, { force: true })
      await rename(part, tarballPath)
      entry.tarball = "downloaded"
    } catch (error) {
      await rm(part, { force: true }).catch(() => undefined)
      entry.tarball = "error"
      entry.baseTree = "pending"
      entry.error = `fetch failed: ${(error as Error).message}`
      return { ok: false, error: entry.error }
    }
  }
  const baseOk = existsSync(path.join(baseDir, "package.json"))
  entry.baseTree = "hit"
  if (!baseOk) {
    await removeTreeSafe(baseDir)
    await mkdir(baseDir, { recursive: true })
    // cwd + relative paths: GNU tar on Windows treats `C:\...` as `host:file` without --force-local.
    const proc = Bun.spawnSync(["tar", "-xzf", `${stem}.tar.gz`, "-C", stem, "--strip-components=1"], {
      cwd: CACHE_ROOT,
      stdout: "ignore",
      stderr: "pipe",
    })
    if (proc.exitCode !== 0) {
      const detail = new TextDecoder().decode(proc.stderr).trim().slice(0, 300)
      await removeTreeSafe(baseDir)
      entry.baseTree = "error"
      entry.error = `tar extract failed (rc=${proc.exitCode}): ${detail}`
      return { ok: false, error: entry.error }
    }
    entry.baseTree = "extracted"
  }
  return { ok: true, baseDir }
}

async function ensureDepsInstalled(item: IssueWorldCase, baseDir: string, entry: CacheEntry): Promise<Cached> {
  const markerPath = `${baseDir}.install.json`
  const nodeModules = path.join(baseDir, "node_modules")
  let hasNodeModules = false
  try {
    hasNodeModules = (await stat(nodeModules)).isDirectory()
  } catch {
    hasNodeModules = false
  }
  const marker = await readJsonFile<InstallMarker>(markerPath)
  if (marker?.ok && marker.command === item.deps_install_command && hasNodeModules) {
    entry.install = {
      command: marker.command,
      status: "hit",
      exitCode: marker.exitCode,
      wallMs: marker.wallMs,
      ok: true,
    }
    return { ok: true, baseDir }
  }
  const run = await spawnCollect(shellArgv(item.deps_install_command), baseDir, process.env, INSTALL_TIMEOUT_MS)
  let installedNodeModules = false
  try {
    installedNodeModules = (await stat(nodeModules)).isDirectory()
  } catch {
    installedNodeModules = false
  }
  const ok = !run.timedOut && run.exitCode === 0 && installedNodeModules
  const tail = tailText(run.stdout, run.stderr, 1500)
  const detail = !ok
    ? run.timedOut
      ? `deps install timed out after ${Math.round(INSTALL_TIMEOUT_MS / 1000)}s`
      : run.exitCode !== 0
        ? `deps install exit ${run.exitCode ?? "?"}`
        : "node_modules missing after deps install"
    : undefined
  const newMarker: InstallMarker = {
    command: item.deps_install_command,
    exitCode: run.exitCode,
    wallMs: run.wallMs,
    ok,
    finishedAt: new Date().toISOString(),
    tail,
  }
  await writeFile(markerPath, `${JSON.stringify(newMarker, null, 2)}\n`, "utf8")
  entry.install = {
    command: item.deps_install_command,
    status: ok ? "installed" : "error",
    exitCode: run.exitCode,
    wallMs: run.wallMs,
    ok,
    ...(detail === undefined ? {} : { error: detail }),
  }
  if (!ok) {
    const tailOneLine = tail.replace(/\s+/g, " ").trim()
    return {
      ok: false,
      error: `${detail ?? "deps install failed"}: ${truncate(tailOneLine, 300) || "(empty output)"}`,
    }
  }
  return { ok: true, baseDir }
}

async function ensureOracleBaseCheck(
  item: IssueWorldCase,
  baseDir: string,
  entry: CacheEntry,
): Promise<{ ok: boolean; reason?: string; marker: OracleCheckMarker }> {
  const patchPath = resolveAssetPath(item.oracle_test_patch)
  const patchText = await readFile(patchPath, "utf8")
  const patchSha256 = createHash("sha256").update(patchText).digest("hex")
  const markerPath = `${baseDir}.oracle-check.json`
  const marker = await readJsonFile<OracleCheckMarker>(markerPath)
  if (
    marker !== null &&
    marker.patchSha256 === patchSha256 &&
    marker.testCommand === item.test_command &&
    marker.buildCommand === (item.build_command ?? null) &&
    marker.depsCommand === item.deps_install_command &&
    marker.parser === item.oracle_parser &&
    marker.expectedPassed === item.oracle_expected_passed
  ) {
    entry.oracleCheck = {
      command: item.test_command,
      status: marker.valid ? "hit" : "invalid",
      baseFailsOracle: marker.baseFailsOracle,
      exitCode: marker.exitCode,
      wallMs: marker.wallMs,
      counts: marker.counts,
      ...(marker.reason === undefined ? {} : { reason: marker.reason }),
    }
    return { ok: marker.valid, reason: marker.reason, marker }
  }
  const checkDir = `${baseDir}.oracle-check-tree`
  let reason: string | undefined
  let exitCode: number | null = null
  let wallMs = 0
  let counts: TestCounts | null = null
  let tail = ""
  let buildExitCode: number | null = null
  let buildWallMs: number | null = null
  try {
    await removeTreeSafe(checkDir)
    await copyTree(baseDir, checkDir)
    await linkNodeModules(checkDir, baseDir)
    const applied = await applyPatchToTree(checkDir, patchPath)
    if (!applied.ok) {
      reason = `oracle patch failed on clean base: ${truncate(applied.output.replace(/\s+/g, " "), 300)}`
    } else {
      if (item.build_command !== null && item.build_command.trim() !== "") {
        const build = await spawnCollect(shellArgv(item.build_command), checkDir, process.env, BUILD_TIMEOUT_MS)
        buildExitCode = build.exitCode
        buildWallMs = build.wallMs
        if (build.timedOut || build.exitCode !== 0) {
          const buildTail = tailText(build.stdout, build.stderr, 500).replace(/\s+/g, " ")
          reason = `build failed on clean base (exit=${build.exitCode ?? "?"}, timedOut=${build.timedOut}): ${truncate(buildTail, 300) || "(empty output)"}`
        }
      }
      if (reason === undefined) {
        const test = await spawnCollect(shellArgv(item.test_command), checkDir, process.env, TEST_TIMEOUT_MS)
        exitCode = test.exitCode
        wallMs = test.wallMs
        const output = combinedOutput(test.stdout, test.stderr)
        counts = parseTestCounts(item.oracle_parser, output)
        tail = tailText(test.stdout, test.stderr, 1500)
        const oneLine = tail.replace(/\s+/g, " ")
        if (test.timedOut) {
          reason = `oracle test timed out on clean base after ${Math.round(TEST_TIMEOUT_MS / 1000)}s`
        } else if (counts === null) {
          reason = `test command produced no recognizable test summary on clean base (exit=${test.exitCode ?? "?"}): ${truncate(oneLine, 300) || "(empty output)"}`
        } else if (test.exitCode === 0) {
          reason = `oracle already passes on clean base (exit=0; passed=${counts.passed ?? "?"} failed=${counts.failed ?? "?"})`
        } else {
          const oracleShowsFailure = (counts.failed ?? 0) > 0 || (counts.passed ?? 0) < item.oracle_expected_passed
          if (!oracleShowsFailure) {
            reason = `oracle test exited ${test.exitCode ?? "?"} without failing expected tests (passed=${counts.passed ?? "?"} failed=${counts.failed ?? "?"})`
          }
        }
      }
    }
  } catch (error) {
    reason = `oracle base check error: ${(error as Error).message}`
  } finally {
    await removeTreeSafe(checkDir)
  }
  const valid = reason === undefined
  const newMarker: OracleCheckMarker = {
    patchSha256,
    testCommand: item.test_command,
    buildCommand: item.build_command ?? null,
    depsCommand: item.deps_install_command,
    parser: item.oracle_parser,
    expectedPassed: item.oracle_expected_passed,
    valid,
    baseFailsOracle: valid,
    exitCode,
    wallMs,
    counts,
    tail,
    ...(reason === undefined ? {} : { reason }),
    checkedAt: new Date().toISOString(),
    ...(item.build_command === null ? {} : { buildExitCode, buildWallMs }),
  }
  await writeFile(markerPath, `${JSON.stringify(newMarker, null, 2)}\n`, "utf8")
  entry.oracleCheck = {
    command: item.test_command,
    status: valid ? "verified" : "invalid",
    baseFailsOracle: valid,
    exitCode,
    wallMs,
    counts,
    ...(reason === undefined ? {} : { reason }),
  }
  return { ok: valid, reason, marker: newMarker }
}

type PreparedCase = {
  baseDir: string
  baseHashes: Map<string, string>
  patchPath: string
  patchText: string
  oracleBeforeExitCode: number | null
  oracleCheck: OracleCheckMarker
}

async function prepareCase(
  item: IssueWorldCase,
  entry: CacheEntry,
): Promise<{ ok: true; prepared: PreparedCase } | { ok: false; error: string }> {
  const cached = await ensureCaseCache(item, entry)
  if (!cached.ok) return { ok: false, error: cached.error }
  const installed = await ensureDepsInstalled(item, cached.baseDir, entry)
  if (!installed.ok) return { ok: false, error: installed.error }
  const checked = await ensureOracleBaseCheck(item, cached.baseDir, entry)
  if (!checked.ok) return { ok: false, error: checked.reason ?? "oracle base check failed" }
  const patchPath = resolveAssetPath(item.oracle_test_patch)
  const patchText = await readFile(patchPath, "utf8")
  const baseHashes = await hashTree(cached.baseDir)
  return {
    ok: true,
    prepared: {
      baseDir: cached.baseDir,
      baseHashes,
      patchPath,
      patchText,
      oracleBeforeExitCode: checked.marker.exitCode,
      oracleCheck: checked.marker,
    },
  }
}

// ---------------------------------------------------------------------------
// Patch application + oracle evaluation
// ---------------------------------------------------------------------------

function parsePatchPaths(patchText: string): Set<string> {
  const out = new Set<string>()
  for (const line of patchText.split(/\r?\n/)) {
    const diff = /^diff --git a\/(.+) b\/(.+)$/.exec(line)
    if (diff?.[2] !== undefined) {
      out.add(diff[2])
      continue
    }
    const plus = /^\+\+\+ b\/(.+)$/.exec(line)
    if (plus?.[1] !== undefined) out.add(plus[1])
  }
  return out
}

type PatchApplyResult = { ok: boolean; tool: "git-apply" | "patch"; output: string }

async function applyPatchToTree(tree: string, patchPath: string): Promise<PatchApplyResult> {
  const decoder = new TextDecoder()
  try {
    const proc = Bun.spawnSync(["git", "apply", "--whitespace=nowarn", patchPath], {
      cwd: tree,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    const output = [decoder.decode(proc.stdout), decoder.decode(proc.stderr)]
      .map((part) => part.trim())
      .filter(Boolean)
      .join("\n")
    if (proc.exitCode === 0) return { ok: true, tool: "git-apply", output }
    return { ok: false, tool: "git-apply", output: output || `git apply exit ${proc.exitCode}` }
  } catch (gitError) {
    // git unavailable: fall back to GNU patch with a relative patch file inside the tree.
    const patchText = await readFile(patchPath, "utf8")
    const tmpPatch = path.join(tree, ".issue-world-oracle.patch")
    try {
      await writeFile(tmpPatch, patchText, "utf8")
      const proc = Bun.spawnSync(["patch", "-p1", "--forward", "--batch", "-i", ".issue-world-oracle.patch"], {
        cwd: tree,
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      })
      const output = [decoder.decode(proc.stdout), decoder.decode(proc.stderr)]
        .map((part) => part.trim())
        .filter(Boolean)
        .join("\n")
      if (proc.exitCode === 0) return { ok: true, tool: "patch", output }
      return {
        ok: false,
        tool: "patch",
        output: `git unavailable (${(gitError as Error).message}); ${output || `patch exit ${proc.exitCode}`}`,
      }
    } catch (patchError) {
      return {
        ok: false,
        tool: "patch",
        output: `git unavailable (${(gitError as Error).message}); patch failed: ${(patchError as Error).message}`,
      }
    } finally {
      await rm(tmpPatch, { force: true }).catch(() => undefined)
    }
  }
}

type RegressionResult = {
  command: string
  expectedExitCode: number
  expectedMinPassed: number | null
  exitCode: number | null
  timedOut: boolean
  wallMs: number
  counts: TestCounts | null
  pass: boolean
  outputTail: string
}

type OracleEvalResult = {
  oraclePass: boolean
  oracleExitCode: number | null
  oracleWallMs: number | null
  oracleTestSummary: TestCounts | null
  testOutputTail: string
  oraclePatchApplied: boolean
  fallbackUsed: boolean
  patchApplyMethod: PatchApplyMethod
  oraclePatchError: string | null
  buildExitCode: number | null
  buildWallMs: number | null
  buildOutputTail: string | null
  regression: RegressionResult | null
}

type OracleEvalInput = {
  item: IssueWorldCase
  patchPath: string
  patchText: string
  agentDir: string
  baseDir: string
  diff: TreeDiff
  workDir: string
  keep: boolean
}

async function removeEvalWork(workDir: string): Promise<void> {
  await removeTreeSafe(path.join(workDir, "eval"))
  await removeTreeSafe(path.join(workDir, "oracle"))
  await removeTreeSafe(workDir)
}

async function overlayAgentSource(
  patchPath: string,
  patchText: string,
  agentDir: string,
  baseDir: string,
  diff: TreeDiff,
  workDir: string,
): Promise<{ ok: true; tree: string } | { ok: false; error: string }> {
  const oracleTree = path.join(workDir, "oracle")
  await removeTreeSafe(oracleTree)
  await copyTree(baseDir, oracleTree)
  await linkNodeModules(oracleTree, baseDir)
  const applied = await applyPatchToTree(oracleTree, patchPath)
  if (!applied.ok) {
    return {
      ok: false,
      error: `oracle patch failed on clean base during fallback: ${truncate(applied.output.replace(/\s+/g, " "), 300)}`,
    }
  }
  const oraclePaths = parsePatchPaths(patchText)
  for (const rel of diff.deleted) {
    if (isExcludedArtifact(rel) || oraclePaths.has(rel) || isTestPath(rel)) continue
    await rm(path.join(oracleTree, rel), { force: true, recursive: true }).catch(() => undefined)
  }
  for (const rel of [...diff.modified, ...diff.added]) {
    if (isExcludedArtifact(rel) || oraclePaths.has(rel) || isTestPath(rel)) continue
    const src = path.join(agentDir, rel)
    const dst = path.join(oracleTree, rel)
    try {
      const info = await stat(src)
      if (info.isDirectory()) {
        await cp(src, dst, { recursive: true })
        continue
      }
      await mkdir(path.dirname(dst), { recursive: true })
      await copyFile(src, dst)
    } catch {
      // Agent removed or replaced an entry between diff and overlay; skip it.
    }
  }
  return { ok: true, tree: oracleTree }
}

export async function evaluateOracle(input: OracleEvalInput): Promise<OracleEvalResult> {
  const { item, patchPath, patchText, agentDir, baseDir, diff, workDir, keep } = input
  const evalTree = path.join(workDir, "eval")
  await removeEvalWork(workDir)
  await mkdir(workDir, { recursive: true })
  try {
    let treeToEval: string
    let oraclePatchApplied = false
    let fallbackUsed = false
    let patchApplyMethod: PatchApplyMethod = "none"
    let oraclePatchError: string | null = null

    await copyTree(agentDir, evalTree)
    await linkNodeModules(evalTree, baseDir)
    const direct = await applyPatchToTree(evalTree, patchPath)
    if (direct.ok) {
      oraclePatchApplied = true
      patchApplyMethod = direct.tool === "git-apply" ? "git-apply" : "patch"
      treeToEval = evalTree
    } else {
      oraclePatchError = truncate(direct.output || `${direct.tool} failed`, 1000)
      fallbackUsed = true
      await removeTreeSafe(evalTree)
      const fallback = await overlayAgentSource(patchPath, patchText, agentDir, baseDir, diff, workDir)
      if (!fallback.ok) {
        return {
          oraclePass: false,
          oracleExitCode: null,
          oracleWallMs: null,
          oracleTestSummary: null,
          testOutputTail: "",
          oraclePatchApplied: false,
          fallbackUsed: true,
          patchApplyMethod: "none",
          oraclePatchError: `${oraclePatchError}; ${fallback.error}`,
          buildExitCode: null,
          buildWallMs: null,
          buildOutputTail: null,
          regression: null,
        }
      }
      patchApplyMethod = "fallback-overlay"
      treeToEval = fallback.tree
    }

    let buildExitCode: number | null = null
    let buildWallMs: number | null = null
    let buildOutputTail: string | null = null
    if (item.build_command !== null && item.build_command.trim() !== "") {
      const build = await spawnCollect(shellArgv(item.build_command), treeToEval, process.env, BUILD_TIMEOUT_MS)
      buildExitCode = build.exitCode
      buildWallMs = build.wallMs
      buildOutputTail = tailText(build.stdout, build.stderr, 1500)
      if (build.timedOut || build.exitCode !== 0) {
        return {
          oraclePass: false,
          oracleExitCode: null,
          oracleWallMs: null,
          oracleTestSummary: null,
          testOutputTail: `build failed (exit=${build.exitCode ?? "?"}, timedOut=${build.timedOut}): ${buildOutputTail}`,
          oraclePatchApplied,
          fallbackUsed,
          patchApplyMethod,
          oraclePatchError,
          buildExitCode,
          buildWallMs,
          buildOutputTail,
          regression: null,
        }
      }
    }

    const test = await spawnCollect(shellArgv(item.test_command), treeToEval, process.env, TEST_TIMEOUT_MS)
    const output = combinedOutput(test.stdout, test.stderr)
    const counts = parseTestCounts(item.oracle_parser, output)
    const testOutputTail = tailText(test.stdout, test.stderr, 2000)
    const oraclePass =
      !test.timedOut &&
      test.exitCode === 0 &&
      counts !== null &&
      (counts.failed ?? 0) === 0 &&
      (counts.passed ?? 0) >= item.oracle_expected_passed

    let regression: RegressionResult | null = null
    if (typeof item.regression_command === "string" && item.regression_command.trim() !== "") {
      const reg = await spawnCollect(shellArgv(item.regression_command), treeToEval, process.env, REGRESSION_TIMEOUT_MS)
      const regCounts = parseTestCounts(item.oracle_parser, combinedOutput(reg.stdout, reg.stderr))
      const expectedExitCode = item.regression_expected_exit_code ?? 0
      const expectedMinPassed = item.regression_min_passed ?? null
      let pass = !reg.timedOut && reg.exitCode !== null && regCounts !== null
      if (pass) {
        if (expectedExitCode === 0) {
          pass = reg.exitCode === 0 && (regCounts!.failed ?? 0) === 0
        } else {
          pass = reg.exitCode === 0 || reg.exitCode === expectedExitCode
        }
        if (pass && expectedMinPassed !== null) pass = (regCounts!.passed ?? 0) >= expectedMinPassed
      }
      regression = {
        command: item.regression_command,
        expectedExitCode,
        expectedMinPassed,
        exitCode: reg.exitCode,
        timedOut: reg.timedOut,
        wallMs: reg.wallMs,
        counts: regCounts,
        pass,
        outputTail: tailText(reg.stdout, reg.stderr, 1000),
      }
    }

    return {
      oraclePass,
      oracleExitCode: test.exitCode,
      oracleWallMs: test.wallMs,
      oracleTestSummary: counts,
      testOutputTail,
      oraclePatchApplied,
      fallbackUsed,
      patchApplyMethod,
      oraclePatchError,
      buildExitCode,
      buildWallMs,
      buildOutputTail,
      regression,
    }
  } finally {
    if (!keep) await removeEvalWork(workDir)
  }
}

// ---------------------------------------------------------------------------
// Spawning (shell commands + agent), timeout killTree, NDJSON parsing
// ---------------------------------------------------------------------------

type Killable = { readonly pid?: number; kill: () => void }

function killTree(proc: Killable): void {
  if (process.platform === "win32" && proc.pid !== undefined) {
    try {
      Bun.spawnSync(["taskkill", "/PID", String(proc.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" })
      return
    } catch {
      // fall through to direct kill
    }
  }
  try {
    proc.kill()
  } catch {
    // already exited
  }
}

type SpawnResult = { stdout: string; stderr: string; exitCode: number | null; timedOut: boolean; wallMs: number }

function shellArgv(command: string): string[] {
  if (BASH_BIN !== null) return [BASH_BIN, "-c", command]
  if (SH_BIN !== null) return [SH_BIN, "-c", command]
  if (IS_WINDOWS) return ["cmd.exe", "/d", "/s", "/c", command]
  return ["/bin/sh", "-c", command]
}

async function spawnCollect(
  argv: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs: number,
): Promise<SpawnResult> {
  const started = Date.now()
  const proc = Bun.spawn(argv, { cwd, stdout: "pipe", stderr: "pipe", env })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    killTree(proc)
  }, timeoutMs)
  try {
    const [stdout, stderr] = await Promise.all([
      new Response(proc.stdout as ReadableStream).text(),
      new Response(proc.stderr as ReadableStream).text(),
    ])
    const exitCode = await proc.exited
    return { stdout, stderr, exitCode, timedOut, wallMs: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}

function runAgent(
  bin: string,
  sandbox: string,
  condition: Condition,
  prompt: string,
  title: string,
  timeoutMs: number,
  locale: SandboxLocale,
): Promise<SpawnResult> {
  const agent = condition === "kit" ? "orchestrator" : "build"
  const argv = [bin, "run", "--standalone", "--agent", agent, "--auto", "--format", "json", "--title", title, prompt]
  return spawnCollect(argv, sandbox, sandboxEnvironment(sandbox, locale), timeoutMs)
}

type ParsedStream = { sessionID: string | null; errors: string[]; text: string; events: number }

function parseNdjson(stdout: string): ParsedStream {
  let sessionID: string | null = null
  const texts: string[] = []
  const errors: string[] = []
  let events = 0
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith("{")) continue
    let event: Record<string, unknown>
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      continue
    }
    events += 1
    if (sessionID === null && typeof event.sessionID === "string" && event.sessionID) sessionID = event.sessionID
    const part =
      event.part !== null && typeof event.part === "object" ? (event.part as Record<string, unknown>) : undefined
    if ((event.type === "text" || part?.type === "text") && typeof part?.text === "string") texts.push(part.text)
    if (event.type === "error") {
      const error = event.error as Record<string, unknown> | undefined
      errors.push(typeof error?.message === "string" ? error.message : JSON.stringify(event.error))
    }
  }
  return { sessionID, errors, text: texts.join("\n").trim(), events }
}

// ---------------------------------------------------------------------------
// Session DB (readonly): recursive cost/tokens, sessions per agent, tool audit
// ---------------------------------------------------------------------------

type TreeRow = {
  id: string
  agent: string | null
  cost: number
  tokens_input: number
  tokens_output: number
  tokens_reasoning: number
  tokens_cache_read: number
}
type SessionTokens = { input: number; output: number; reasoning: number; cacheRead: number }
type SessionCount = { total: number; byAgent: Record<string, number> }
type NetworkToolUse = { name: string; target: string }
type SessionStats = { costUsd: number; tokens: SessionTokens; sessions: SessionCount; networkTools: NetworkToolUse[] }

const TREE_CTE = `WITH RECURSIVE tree(id) AS (
  SELECT id FROM session_v2 WHERE id = ?
  UNION
  SELECT s.id FROM session_v2 s JOIN tree t ON s.parent_id = t.id
)`
const SESSION_TREE_SQL = `${TREE_CTE}
SELECT s.id, s.agent, s.cost, s.tokens_input, s.tokens_output, s.tokens_reasoning, s.tokens_cache_read
FROM session_v2 s JOIN tree t ON s.id = t.id`
const SESSION_TOOLS_SQL = `${TREE_CTE}
SELECT p.data AS data FROM session_part p JOIN tree t ON p.session_id = t.id
WHERE p.type = 'tool' ORDER BY p.time_created, p.session_id, p.ordinal`

function readSessionRows(db: Database, sessionID: string): TreeRow[] | null {
  try {
    return db.query<TreeRow, [string]>(SESSION_TREE_SQL).all(sessionID)
  } catch {
    return null
  }
}

function readNetworkTools(db: Database, sessionID: string): NetworkToolUse[] {
  try {
    const rows = db.query<{ data: string }, [string]>(SESSION_TOOLS_SQL).all(sessionID)
    const out: NetworkToolUse[] = []
    for (const row of rows) {
      let parsed: unknown
      try {
        parsed = JSON.parse(row.data)
      } catch {
        continue
      }
      if (parsed === null || typeof parsed !== "object") continue
      const part = parsed as { name?: unknown; state?: { input?: unknown } }
      const name = typeof part.name === "string" ? part.name : ""
      if (!NETWORK_TOOLS.has(name.toLowerCase().replace(/_/g, ""))) continue
      const input = part.state?.input
      let target = ""
      if (input !== null && typeof input === "object") {
        const rec = input as Record<string, unknown>
        target = typeof rec.url === "string" ? rec.url : typeof rec.query === "string" ? rec.query : JSON.stringify(rec)
      } else if (typeof input === "string") target = input
      else target = JSON.stringify(input ?? null)
      out.push({ name, target: truncate(target, 200) })
    }
    return out
  } catch {
    return []
  }
}

function aggregateSessionRows(rows: readonly TreeRow[]): Omit<SessionStats, "networkTools"> {
  const byAgent: Record<string, number> = {}
  let costUsd = 0
  let input = 0
  let output = 0
  let reasoning = 0
  let cacheRead = 0
  for (const row of rows) {
    costUsd += Number.isFinite(row.cost) ? row.cost : 0
    input += Number.isFinite(row.tokens_input) ? row.tokens_input : 0
    output += Number.isFinite(row.tokens_output) ? row.tokens_output : 0
    reasoning += Number.isFinite(row.tokens_reasoning) ? row.tokens_reasoning : 0
    cacheRead += Number.isFinite(row.tokens_cache_read) ? row.tokens_cache_read : 0
    const agent = row.agent !== null && row.agent.trim() !== "" ? row.agent : "unknown"
    byAgent[agent] = (byAgent[agent] ?? 0) + 1
  }
  return {
    costUsd,
    tokens: { input, output, reasoning, cacheRead },
    sessions: {
      total: rows.length,
      byAgent: Object.fromEntries(Object.entries(byAgent).sort(([a], [b]) => a.localeCompare(b))),
    },
  }
}

function readSessionStats(db: Database, sessionID: string): SessionStats | null {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const rows = readSessionRows(db, sessionID)
    if (rows !== null && rows.length > 0) {
      const aggregate = aggregateSessionRows(rows)
      const usage =
        aggregate.costUsd +
        aggregate.tokens.input +
        aggregate.tokens.output +
        aggregate.tokens.reasoning +
        aggregate.tokens.cacheRead
      if (usage > 0 || attempt === 4) return { ...aggregate, networkTools: readNetworkTools(db, sessionID) }
    }
    if (attempt < 4) Bun.sleepSync(1500)
  }
  return null
}

// ---------------------------------------------------------------------------
// Run records, summary, report
// ---------------------------------------------------------------------------

type RunRecord = {
  case: string
  repo: string
  condition: Condition
  model: string
  agent: "orchestrator" | "build"
  sandbox: string
  sessionID: string | null
  startedAt: string
  finishedAt: string
  wallMs: number
  timedOut: boolean
  exitCode: number | null
  error: string | null
  events: number
  assistantText: string
  costUsd: number | null
  tokens: SessionTokens | null
  sessions: SessionCount | null
  networkTools: NetworkToolUse[]
  oracleBeforePass: boolean
  oracleBeforeExitCode: number | null
  oraclePass: boolean
  oracleExitCode: number | null
  oracleWallMs: number | null
  oracleTestSummary: TestCounts | null
  testOutputTail: string
  oraclePatchApplied: boolean
  fallbackUsed: boolean
  patchApplyMethod: PatchApplyMethod
  oraclePatchError: string | null
  buildExitCode: number | null
  buildWallMs: number | null
  buildOutputTail: string | null
  regression: RegressionResult | null
  targetFilesChanged: boolean
  modifiedFiles: string[]
  addedFiles: string[]
  deletedFiles: string[]
  stdoutLog: string
  stderrLog: string
}

type InvalidCase = { case: string; reason: string }
type ConditionSummary = {
  n: number
  oraclePass: number
  oraclePassRate: number
  totalCostUsd: number
  medianCostUsd: number | null
  medianWallMs: number | null
  networkTainted: number
}
type RunOutput = {
  schema: "issue-world/v1"
  harness: string
  tag: string
  runId: string
  startedAt: string
  finishedAt: string
  model: string
  pluginRef: string
  locale: SandboxLocale
  blind: true
  auditPrompt: boolean
  casesFile: string
  timeoutMin: number
  limitUsd: number
  spentUsd: number
  budgetExceeded: boolean
  conditions: Condition[]
  cache: { root: string; entries: Record<string, CacheEntry> }
  cases: RunRecord[]
  invalidCases: InvalidCase[]
  summary: Record<string, ConditionSummary>
}

function summarizeRuns(
  records: readonly RunRecord[],
  conditions: readonly Condition[],
): Record<string, ConditionSummary> {
  const summary: Record<string, ConditionSummary> = {}
  for (const condition of conditions) {
    const runs = records.filter((record) => record.condition === condition)
    const passes = runs.filter((record) => record.oraclePass).length
    const costs = runs.map((record) => record.costUsd).filter((value): value is number => typeof value === "number")
    const medianCost = median(costs)
    const medianWall = median(runs.map((record) => record.wallMs))
    summary[condition] = {
      n: runs.length,
      oraclePass: passes,
      oraclePassRate: runs.length === 0 ? 0 : round(passes / runs.length, 4),
      totalCostUsd: round(
        costs.reduce((sum, value) => sum + value, 0),
        6,
      ),
      medianCostUsd: medianCost === null ? null : round(medianCost, 6),
      medianWallMs: medianWall === null ? null : Math.round(medianWall),
      networkTainted: runs.filter((record) => record.networkTools.length > 0).length,
    }
  }
  return summary
}

function mdCell(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|")
}

function formatCost(value: number | null): string {
  return value === null ? "—" : `$${value.toFixed(4)}`
}

function emptyRecord(
  item: IssueWorldCase,
  condition: Condition,
  model: string,
  sandbox: string,
  stdoutLog: string,
  stderrLog: string,
  error: string,
  oracleBeforeExitCode: number | null,
): RunRecord {
  return {
    case: item.id,
    repo: item.repo,
    condition,
    model,
    agent: condition === "kit" ? "orchestrator" : "build",
    sandbox,
    sessionID: null,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    wallMs: 0,
    timedOut: false,
    exitCode: null,
    error,
    events: 0,
    assistantText: "",
    costUsd: null,
    tokens: null,
    sessions: null,
    networkTools: [],
    oracleBeforePass: false,
    oracleBeforeExitCode,
    oraclePass: false,
    oracleExitCode: null,
    oracleWallMs: null,
    oracleTestSummary: null,
    testOutputTail: "",
    oraclePatchApplied: false,
    fallbackUsed: false,
    patchApplyMethod: "none",
    oraclePatchError: null,
    buildExitCode: null,
    buildWallMs: null,
    buildOutputTail: null,
    regression: null,
    targetFilesChanged: false,
    modifiedFiles: [],
    addedFiles: [],
    deletedFiles: [],
    stdoutLog,
    stderrLog,
  }
}

function renderReport(output: RunOutput): string {
  const lines: string[] = [
    `# issue-world benchmark — ${output.runId}`,
    "",
    `- model: \`${output.model}\``,
    `- pluginRef: \`${output.pluginRef}\``,
    `- locale: ${output.locale}`,
    `- mode: ${output.blind ? "blind" : "targeted"}`,
    `- auditPrompt: ${output.auditPrompt}`,
    `- casesFile: \`${output.casesFile}\``,
    `- timeoutMin: ${output.timeoutMin}`,
    `- limitUsd: $${output.limitUsd}`,
    `- spentUsd: $${output.spentUsd.toFixed(4)}${output.budgetExceeded ? " (budget exceeded)" : ""}`,
    `- startedAt: ${output.startedAt}`,
    `- finishedAt: ${output.finishedAt}`,
    "",
    "Notes:",
    `- Prompt is ${
      output.auditPrompt
        ? "an explicit audit request wrapping the sanitized real issue text verbatim + a short blind-benchmark note"
        : "the sanitized real issue text verbatim + a short blind-benchmark note"
    } (no target files, no hints).`,
    "- Sandboxes share the cached base `node_modules` via junction/symlink (or copy fallback); dependency mutations are shared.",
    "- Oracle eval tries `git apply` on a copy of the agent tree; on conflict it builds a clean base + oracle patch tree and overlays the agent's non-test source changes (`fallback-overlay`).",
    "",
    "## Summary",
    "",
    mdTable(
      ["condition", "n", "oracle pass", "pass rate", "total cost", "median cost", "median wall ms", "network tainted"],
      Object.entries(output.summary).map(([condition, item]) => [
        condition,
        String(item.n),
        String(item.oraclePass),
        `${(item.oraclePassRate * 100).toFixed(1)}%`,
        formatCost(item.totalCostUsd),
        formatCost(item.medianCostUsd),
        item.medianWallMs === null ? "—" : String(item.medianWallMs),
        String(item.networkTainted),
      ]),
    ),
  ]
  for (const condition of output.conditions) {
    lines.push("", `## ${condition}`, "")
    const runs = output.cases.filter((record) => record.condition === condition)
    if (runs.length === 0) {
      lines.push("(no runs)")
      continue
    }
    lines.push(
      mdTable(
        [
          "case",
          "repo",
          "oracle",
          "base oracle",
          "patch",
          "target changed",
          "changed files",
          "regression",
          "cost",
          "wall ms",
          "sessions",
          "network tools",
          "error",
        ],
        runs.map((record) => {
          const changes = [
            ...record.modifiedFiles.map((file) => `M:${file}`),
            ...record.addedFiles.map((file) => `A:${file}`),
            ...record.deletedFiles.map((file) => `D:${file}`),
          ].join(", ")
          const network = record.networkTools.map((tool) => `${tool.name}(${truncate(tool.target, 60)})`).join(", ")
          const sessions =
            record.sessions === null
              ? "—"
              : `${record.sessions.total} (${Object.entries(record.sessions.byAgent)
                  .map(([agent, count]) => `${agent}:${count}`)
                  .join(", ")})`
          const patch =
            record.patchApplyMethod === "none"
              ? `none${record.oraclePatchError === null ? "" : " (error)"}`
              : `${record.patchApplyMethod}${record.fallbackUsed ? " (apply failed)" : ""}`
          const regression =
            record.regression === null
              ? "n/a"
              : record.regression.pass
                ? "PASS"
                : `FAIL(rc=${record.regression.exitCode ?? "?"})`
          return [
            record.case,
            record.repo,
            record.oraclePass ? "PASS" : "FAIL",
            record.oracleBeforePass ? "PASS(!)" : "FAIL",
            patch,
            record.targetFilesChanged ? "yes" : "no",
            mdCell(changes === "" ? "—" : changes),
            regression,
            formatCost(record.costUsd),
            String(record.wallMs),
            sessions,
            mdCell(network === "" ? "—" : network),
            mdCell(record.error === null ? "—" : truncate(record.error, 80)),
          ]
        }),
      ),
    )
  }
  if (output.invalidCases.length > 0) {
    lines.push(
      "",
      "## Invalid / skipped cases",
      "",
      mdTable(
        ["case", "reason"],
        output.invalidCases.map((item) => [item.case, mdCell(item.reason)]),
      ),
    )
  }
  lines.push("")
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// Prepare-only mode + main
// ---------------------------------------------------------------------------

async function prepareOnly(
  selected: readonly string[],
  caseById: ReadonlyMap<string, IssueWorldCase>,
  conditions: readonly Condition[],
  options: Options,
  pluginRef: string,
  runRoot: string,
): Promise<void> {
  let failed = false
  for (const id of selected) {
    const item = caseById.get(id)!
    const invalid = validateCase(item)
    if (invalid !== null) {
      console.error(`prepare-only ${id}: INVALID: ${invalid}`)
      failed = true
      continue
    }
    const entry = makeCacheEntry(item)
    try {
      const prep = await prepareCase(item, entry)
      const install = entry.install
      console.log(
        `prepare-only ${id}: tarball=${entry.tarball} baseTree=${entry.baseTree} install=${install?.status ?? "?"} oracleBase=${entry.oracleCheck?.status ?? "?"}`,
      )
      console.log(`  cache: ${entry.baseTreePath}`)
      if (install !== undefined) {
        console.log(
          `  install: ${install.command} -> ${install.ok ? "ok" : "FAILED"} (exit=${install.exitCode ?? "?"}, ${Math.round(install.wallMs)}ms, ${install.status})`,
        )
      }
      if (!prep.ok) {
        console.error(`  oracle base check: INVALID: ${prep.error}`)
        failed = true
        continue
      }
      const marker = prep.prepared.oracleCheck
      const counts =
        marker.counts === null
          ? "no summary"
          : `passed=${marker.counts.passed ?? "?"} failed=${marker.counts.failed ?? "?"} skipped=${marker.counts.skipped ?? "?"} total=${marker.counts.total ?? "?"}`
      console.log(
        `  oracle base check: clean base + ${item.oracle_test_patch} -> exit=${marker.exitCode ?? "?"} ${counts} => BASE FAILS ORACLE (OK)`,
      )
      if (marker.buildExitCode !== undefined && marker.buildExitCode !== null) {
        console.log(`  build: exit=${marker.buildExitCode} ${Math.round(marker.buildWallMs ?? 0)}ms`)
      }
      for (const condition of conditions) {
        const sandbox = path.join(runRoot, id, condition)
        let created = false
        try {
          await removeTreeSafe(sandbox)
          await copyTree(prep.prepared.baseDir, sandbox)
          created = true
          const linkMode = await linkNodeModules(sandbox, prep.prepared.baseDir)
          await writeSandboxConfigFile(sandbox, options.model, condition === "kit" ? pluginRef : null)
          console.log(`  ${id} × ${condition}: sandbox=${sandbox} node_modules=${linkMode} config=written`)
          if (options.keep) console.log(`  kept sandbox: ${sandbox}`)
        } catch (error) {
          failed = true
          console.error(`  error ${id} × ${condition}: ${(error as Error).message}`)
        } finally {
          if (created && !options.keep) await removeTreeSafe(sandbox)
        }
      }
    } catch (error) {
      failed = true
      console.error(`  error ${id}: ${(error as Error).message}`)
    }
  }
  if (failed) process.exitCode = 1
}

async function main(): Promise<void> {
  const options = parseArgs(Bun.argv.slice(2))
  const casesFile = path.resolve(KIT_ROOT, DEFAULT_CASES_FILE)
  let allCases: IssueWorldCase[]
  try {
    allCases = await loadCases(casesFile)
  } catch (error) {
    console.error(`eval/issue-world.ts: ${(error as Error).message}`)
    process.exit(1)
  }
  const caseById = new Map(allCases.map((item) => [item.id, item]))
  const selected = options.cases.includes("all") ? allCases.map((item) => item.id) : [...new Set(options.cases)]
  if (selected.length === 0) {
    console.error("eval/issue-world.ts: no cases selected")
    process.exit(1)
  }
  for (const id of selected) {
    if (!caseById.has(id)) {
      console.error(`eval/issue-world.ts: unknown case "${id}" (known: ${[...caseById.keys()].join(", ")})`)
      process.exit(1)
    }
  }
  const conditions = CONDITIONS.filter((condition) => options.conditions.has(condition))
  const pluginRef = resolvePluginRef(options.plugin)
  const ts = timestamp()
  const runId = `issue-world-${makeRunId(ts, options.tag)}`
  const runRoot = path.join(RUNS_ROOT, runId)
  const resultsDir = path.join(RESULTS_DIR, runId)
  const timeoutMs = Math.round(options.timeoutMin * 60_000)

  console.log("eval/issue-world.ts — blind issue-driven bug-fix benchmark")
  console.log(`  model:      ${options.model}`)
  console.log(`  pluginRef:  ${pluginRef}`)
  console.log(`  conditions: ${conditions.join(", ")}`)
  console.log(`  locale:     ${options.locale}`)
  console.log("  mode:       blind (issue prompt verbatim, no target files/hints)")
  console.log(`  audit prompt: ${options.auditPrompt ? "on" : "off"}`)
  console.log(`  casesFile:  ${casesFile}`)
  console.log(`  timeout:    ${options.timeoutMin} min/run`)
  console.log(`  limit:      $${options.limitUsd}`)
  console.log(`  cases (${selected.length}): ${selected.join(", ")}`)
  console.log(`  cache:      ${CACHE_ROOT}`)
  console.log(`  sandboxes:  ${runRoot}`)
  console.log(`  results:    ${resultsDir}`)

  if (options.dry) {
    for (const id of selected) {
      for (const condition of conditions) {
        console.log(`  plan: ${id} × ${condition} -> ${path.join(runRoot, id, condition)}`)
      }
    }
    const first = selected[0]!
    const item = caseById.get(first)!
    console.log(
      `\ncase ${first}: repo=${item.repo} base=${item.base} oraclePatch=${item.oracle_test_patch} testCommand=${item.test_command} depsInstall=${item.deps_install_command} buildCommand=${item.build_command ?? "none"}`,
    )
    console.log(`\nprompt (${first}):\n${buildPrompt(item, options.auditPrompt)}\n`)
    console.log("dry-run: no fetch, no spawn, no sandbox created.")
    return
  }
  if (options.prepareOnly) {
    await prepareOnly(selected, caseById, conditions, options, pluginRef, runRoot)
    return
  }

  const bin = resolveOpencodeBin()
  if (bin === null) {
    console.error("eval/issue-world.ts: opencode binary not found (set OPENCODE_BIN)")
    process.exit(1)
  }
  console.log(`  binary:     ${bin}`)
  if (existsSync(resultsDir)) {
    console.error(`run-id collision: results directory already exists: ${resultsDir}`)
    process.exit(1)
  }
  await mkdir(RESULTS_DIR, { recursive: true })
  await mkdir(resultsDir)
  await mkdir(path.join(resultsDir, "logs"), { recursive: true })

  let db: Database | null = null
  try {
    db = new Database(DB_PATH, { readonly: true })
  } catch (error) {
    console.error(`warning: cannot open ${DB_PATH} readonly (${(error as Error).message}); cost/tokens will be null`)
  }

  const startedAt = new Date().toISOString()
  const records: RunRecord[] = []
  const invalidCases: InvalidCase[] = []
  const invalidReasons = new Map<string, string>()
  const cacheEntries: Record<string, CacheEntry> = {}
  const prepared = new Map<string, PreparedCase>()
  let spentUsd = 0
  let budgetExceeded = false

  const markInvalid = (id: string, reason: string): void => {
    if (invalidReasons.has(id)) return
    invalidReasons.set(id, reason)
    invalidCases.push({ case: id, reason })
    console.warn(`case invalid/skipped: ${id} — ${reason}`)
  }
  const buildOutput = (): RunOutput => ({
    schema: "issue-world/v1",
    harness: "eval/issue-world.ts",
    tag: options.tag,
    runId,
    startedAt,
    finishedAt: new Date().toISOString(),
    model: options.model,
    pluginRef,
    locale: options.locale,
    blind: true,
    auditPrompt: options.auditPrompt,
    casesFile: DEFAULT_CASES_FILE,
    timeoutMin: options.timeoutMin,
    limitUsd: options.limitUsd,
    spentUsd: round(spentUsd, 6),
    budgetExceeded,
    conditions,
    cache: { root: CACHE_ROOT, entries: cacheEntries },
    cases: records,
    invalidCases,
    summary: summarizeRuns(records, conditions),
  })
  const runJsonPath = path.join(resultsDir, "run.json")
  const persist = async (): Promise<void> => {
    await writeFile(runJsonPath, `${JSON.stringify(buildOutput(), null, 2)}\n`, "utf8")
  }
  await persist()

  const jobs = selected.flatMap((id) => conditions.map((condition) => ({ id, condition })))
  for (const { id, condition } of jobs) {
    if (invalidReasons.has(id)) continue
    if (spentUsd >= options.limitUsd) {
      budgetExceeded = true
      console.warn(`budget $${options.limitUsd} reached (spent $${spentUsd.toFixed(4)}); stopping scheduling`)
      break
    }
    const item = caseById.get(id)!
    let base = prepared.get(id)
    if (base === undefined) {
      const invalid = validateCase(item)
      if (invalid !== null) {
        markInvalid(id, invalid)
        await persist()
        continue
      }
      const entry = cacheEntries[id] ?? makeCacheEntry(item)
      cacheEntries[id] = entry
      let prep: Awaited<ReturnType<typeof prepareCase>>
      try {
        prep = await prepareCase(item, entry)
      } catch (error) {
        markInvalid(id, `prep failed: ${(error as Error).message}`)
        await persist()
        continue
      }
      if (!prep.ok) {
        markInvalid(id, prep.error)
        await persist()
        continue
      }
      base = prep.prepared
      prepared.set(id, base)
      console.log(
        `cache ${id}: tarball=${entry.tarball} baseTree=${entry.baseTree} install=${entry.install?.status ?? "?"} oracleBase=${entry.oracleCheck?.status ?? "?"} (base oracle exit=${base.oracleBeforeExitCode ?? "?"})`,
      )
    }

    const sandbox = path.join(runRoot, id, condition)
    const stdoutRel = `logs/${id}.${condition}.out.jsonl`
    const stderrRel = `logs/${id}.${condition}.err.log`
    console.log(`\n=== ${id} × ${condition} (${options.model}) ===`)
    let sandboxCreated = false
    let record: RunRecord | null = null
    try {
      await removeTreeSafe(sandbox)
      await copyTree(base.baseDir, sandbox)
      sandboxCreated = true
      await linkNodeModules(sandbox, base.baseDir)
      await writeSandboxConfigFile(sandbox, options.model, condition === "kit" ? pluginRef : null)
      const runStartedAt = new Date().toISOString()
      const agentRun = await runAgent(
        bin,
        sandbox,
        condition,
        buildPrompt(item, options.auditPrompt),
        `${runId}-${id}-${condition}`,
        timeoutMs,
        options.locale,
      )
      await writeFile(path.join(resultsDir, stdoutRel), agentRun.stdout, "utf8")
      await writeFile(path.join(resultsDir, stderrRel), agentRun.stderr, "utf8")
      const parsed = parseNdjson(agentRun.stdout)
      let error: string | null = null
      if (parsed.errors.length > 0) error = `agent error: ${parsed.errors.join(" | ").slice(0, 500)}`
      if (agentRun.timedOut) {
        error =
          error === null
            ? `timeout after ${options.timeoutMin} min`
            : `${error}; timeout after ${options.timeoutMin} min`
      } else if (agentRun.exitCode !== 0 && error === null) {
        error = `opencode exit code ${agentRun.exitCode ?? "?"}`
      }
      if (agentRun.stderr.trim()) {
        console.warn(`  stderr (${agentRun.stderr.length} chars): ${truncate(agentRun.stderr.trim(), 200)}`)
      }
      const sandboxHashes = await hashTree(sandbox)
      const diff = diffTrees(base.baseHashes, sandboxHashes)
      const evalRes = await evaluateOracle({
        item,
        patchPath: base.patchPath,
        patchText: base.patchText,
        agentDir: sandbox,
        baseDir: base.baseDir,
        diff,
        workDir: path.join(runRoot, "_eval", id, condition),
        keep: options.keep,
      })
      if (evalRes.patchApplyMethod === "none" && evalRes.oraclePatchError !== null) {
        const evalError = `oracle eval: ${truncate(evalRes.oraclePatchError, 300)}`
        error = error === null ? evalError : `${error}; ${evalError}`
      }
      let costUsd: number | null = null
      let tokens: SessionTokens | null = null
      let sessions: SessionCount | null = null
      let networkTools: NetworkToolUse[] = []
      if (db !== null && parsed.sessionID !== null) {
        const stats = readSessionStats(db, parsed.sessionID)
        if (stats !== null) {
          costUsd = stats.costUsd
          tokens = stats.tokens
          sessions = stats.sessions
          networkTools = stats.networkTools
        }
      }
      record = {
        case: id,
        repo: item.repo,
        condition,
        model: options.model,
        agent: condition === "kit" ? "orchestrator" : "build",
        sandbox,
        sessionID: parsed.sessionID,
        startedAt: runStartedAt,
        finishedAt: new Date().toISOString(),
        wallMs: agentRun.wallMs,
        timedOut: agentRun.timedOut,
        exitCode: agentRun.exitCode,
        error,
        events: parsed.events,
        assistantText: parsed.text,
        costUsd,
        tokens,
        sessions,
        networkTools,
        oracleBeforePass: false,
        oracleBeforeExitCode: base.oracleBeforeExitCode,
        oraclePass: evalRes.oraclePass,
        oracleExitCode: evalRes.oracleExitCode,
        oracleWallMs: evalRes.oracleWallMs,
        oracleTestSummary: evalRes.oracleTestSummary,
        testOutputTail: evalRes.testOutputTail,
        oraclePatchApplied: evalRes.oraclePatchApplied,
        fallbackUsed: evalRes.fallbackUsed,
        patchApplyMethod: evalRes.patchApplyMethod,
        oraclePatchError: evalRes.oraclePatchError,
        buildExitCode: evalRes.buildExitCode,
        buildWallMs: evalRes.buildWallMs,
        buildOutputTail: evalRes.buildOutputTail,
        regression: evalRes.regression,
        targetFilesChanged: item.target_files_upstream.some(
          (file) => diff.modified.includes(file) || diff.added.includes(file) || diff.deleted.includes(file),
        ),
        modifiedFiles: diff.modified,
        addedFiles: diff.added,
        deletedFiles: diff.deleted,
        stdoutLog: stdoutRel,
        stderrLog: stderrRel,
      }
    } catch (error) {
      const message = (error as Error).message
      console.error(`  error ${id} × ${condition}: ${message}`)
      if (record === null) {
        record = emptyRecord(
          item,
          condition,
          options.model,
          sandbox,
          stdoutRel,
          stderrRel,
          message,
          base.oracleBeforeExitCode,
        )
      } else {
        record.error = record.error === null ? message : `${record.error}; ${message}`
      }
    } finally {
      if (sandboxCreated && !options.keep) await removeTreeSafe(sandbox)
    }
    if (record !== null) {
      records.push(record)
      spentUsd += record.costUsd ?? 0
      const summary = record.oracleTestSummary
      const summaryText =
        summary === null
          ? "?"
          : `pass=${summary.passed ?? "?"}/fail=${summary.failed ?? "?"}/exp=${item.oracle_expected_passed}`
      console.log(
        `  session=${record.sessionID ?? "?"} exit=${record.exitCode ?? "?"}${record.timedOut ? " TIMEOUT" : ""} ` +
          `oracle=${record.oraclePass ? "PASS" : "FAIL"} (${summaryText}, rc=${record.oracleExitCode ?? "?"}) ` +
          `patch=${record.patchApplyMethod} before=${record.oracleBeforePass ? "PASS(!)" : "FAIL"} ` +
          `targetChanged=${record.targetFilesChanged ? "yes" : "no"} ` +
          `changed(${record.modifiedFiles.length}/${record.addedFiles.length}/${record.deletedFiles.length}) ` +
          `regression=${record.regression === null ? "n/a" : record.regression.pass ? "PASS" : "FAIL"} ` +
          `cost=${record.costUsd === null ? "?" : `$${record.costUsd.toFixed(4)}`} ${Math.round(record.wallMs / 1000)}s` +
          `${record.networkTools.length > 0 ? ` NETWORK=${record.networkTools.map((tool) => tool.name).join(",")}` : ""}`,
      )
      await persist()
    }
  }

  const output = buildOutput()
  await writeFile(runJsonPath, `${JSON.stringify(output, null, 2)}\n`, "utf8")
  await writeFile(path.join(resultsDir, "report.md"), renderReport(output), "utf8")
  db?.close()
  console.log("\n--- summary ---")
  console.log(
    mdTable(
      ["condition", "n", "pass", "rate", "total cost", "median cost", "median wall ms", "network tainted"],
      Object.entries(output.summary).map(([condition, item]) => [
        condition,
        String(item.n),
        String(item.oraclePass),
        `${(item.oraclePassRate * 100).toFixed(1)}%`,
        formatCost(item.totalCostUsd),
        formatCost(item.medianCostUsd),
        item.medianWallMs === null ? "—" : String(item.medianWallMs),
        String(item.networkTainted),
      ]),
    ),
  )
  console.log(
    `spent $${output.spentUsd.toFixed(4)} / limit $${options.limitUsd}${budgetExceeded ? " (budget exceeded)" : ""}`,
  )
  for (const invalid of invalidCases) console.log(`invalid: ${invalid.case} — ${invalid.reason}`)
  if (options.keep) console.log(`kept sandboxes: ${runRoot}`)
  console.log(`results: ${resultsDir}`)
}

if (import.meta.main) await main()
