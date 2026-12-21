#!/usr/bin/env bun
/**
 * tools/pack-smoke.ts — `npm pack` + install smoke test (needs the npm registry).
 *
 * Packs the kit into a tarball, installs that tarball into a temporary consumer
 * project, imports the package by its published name and checks `PLUGIN_ID`.
 * The installed tree is the artifact users get, so the smoke also asserts its
 * docs payload: `docs/planning` (root artifacts) must be absent and
 * `docs/<locale>/reference.md` must be present for every shipped locale.
 * It also runs the installed `tools/diff-context.ts` with `--help`: the shipped
 * agents and docs tell the reader to invoke it, so a tarball without a working
 * copy breaks every PR/range audit.
 * Temporary files live under the OS temp directory and are removed in `finally`;
 * nothing is written to the repository.
 */
import { existsSync } from "node:fs"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

const KIT_ROOT = fileURLToPath(new URL("..", import.meta.url))
export const EXPECTED_PLUGIN_ID = "orchestrator.uni"

/** Locales whose docs must ship (`package.json` files: `docs/en`, `docs/ru`). */
const SHIPPED_LOCALES = ["en", "ru"] as const
/** Dev-only tools stay out of the tarball except this one (referenced by agents/docs). */
const DIFF_CONTEXT_TOOL = "tools/diff-context.ts"
const PACKAGE_NAME = "opencode-orchestrator-uni"

const NPM = process.platform === "win32" ? "npm.cmd" : "npm"

interface CommandResult {
  readonly rc: number
  readonly output: string
}

/** Windows `.cmd` shims need the command interpreter; everything else spawns directly. */
function spawnArgs(command: readonly string[]): string[] {
  const [program] = command
  if (process.platform !== "win32" || program === undefined || !program.endsWith(".cmd")) return [...command]
  return [process.env.ComSpec ?? "cmd.exe", "/c", ...command]
}

function run(command: readonly string[], cwd: string): CommandResult {
  const result = Bun.spawnSync(spawnArgs(command), { cwd, stdout: "pipe", stderr: "pipe" })
  return { rc: result.exitCode, output: `${result.stdout.toString()}${result.stderr.toString()}`.trim() }
}

/** Run `bun <args>` (the current runtime) in `cwd`; collects both streams. */
async function runBun(args: readonly string[], cwd: string): Promise<CommandResult> {
  const proc = Bun.spawn([process.execPath, ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, rc] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { rc, output: `${stdout}${stderr}`.trim() }
}

function fail(step: string, result: CommandResult): never {
  throw new Error(`${step} failed (rc=${result.rc}):\n${result.output}`)
}

async function pack(destination: string): Promise<string> {
  const result = run([NPM, "pack", "--pack-destination", destination], KIT_ROOT)
  if (result.rc !== 0) fail("npm pack", result)
  const tarball = (await readdir(destination)).find((name) => name.endsWith(".tgz"))
  if (tarball === undefined) throw new Error(`npm pack produced no tarball in ${destination}`)
  return path.join(destination, tarball)
}

async function installAndImport(tarball: string, consumer: string): Promise<void> {
  const manifest = { name: "pack-smoke", private: true, type: "module" }
  await writeFile(path.join(consumer, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`)
  const installed = run([NPM, "install", "--no-audit", "--no-fund", "--ignore-scripts", tarball], consumer)
  if (installed.rc !== 0) fail("npm install", installed)
  const probe = path.join(consumer, "probe.mjs")
  await writeFile(
    probe,
    [
      'import { PLUGIN_ID } from "opencode-orchestrator-uni"',
      `if (PLUGIN_ID !== ${JSON.stringify(EXPECTED_PLUGIN_ID)}) {`,
      '  console.error("unexpected PLUGIN_ID: " + PLUGIN_ID)',
      "  process.exit(1)",
      "}",
      'console.log("pack-smoke: PLUGIN_ID=" + PLUGIN_ID)',
      "",
    ].join("\n"),
  )
  const probeResult = run([process.execPath, probe], consumer)
  if (probeResult.rc !== 0) fail("package import", probeResult)
  console.log(probeResult.output)
}

/**
 * The installed tree must carry the localized docs and no planning artifacts.
 * `docs/planning` is authoring/session state, not shipped content; a tarball
 * that contains it leaks the maintainers' plan into every consumer.
 */
function checkDocsPayload(consumer: string): void {
  const installed = path.join(consumer, "node_modules", PACKAGE_NAME)
  const planning = path.join(installed, "docs", "planning")
  if (existsSync(planning)) throw new Error(`tarball ships docs/planning (${planning})`)
  for (const locale of SHIPPED_LOCALES) {
    const reference = path.join(installed, "docs", locale, "reference.md")
    if (!existsSync(reference)) throw new Error(`tarball is missing docs/${locale}/reference.md`)
  }
  for (const payload of [
    path.join("gui", "plugin.toml"),
    path.join("gui", "init.js"),
    path.join("gui", "locales", "en.json"),
    path.join("gui", "locales", "ru.json"),
  ]) {
    if (!existsSync(path.join(installed, payload))) throw new Error(`tarball is missing ${payload} (Desktop GUI part)`)
  }
  console.log(`pack-smoke: docs payload OK (no docs/planning, docs/{${SHIPPED_LOCALES.join(",")}}/reference.md)`)
  console.log("pack-smoke: Desktop GUI payload OK (gui/plugin.toml, gui/init.js, gui/locales)")
}

/**
 * `agents/{en,ru}/orchestrator.md` and `docs/{en,ru}/call-mechanics.md` instruct
 * the reader to run `bun tools/diff-context.ts`; a tarball without the file
 * breaks every PR/range audit. The installed copy must answer `--help` with
 * rc=0 (the help path touches no repository, so it works in the consumer dir).
 */
async function checkDiffContextPayload(consumer: string): Promise<void> {
  const installed = path.join(consumer, "node_modules", PACKAGE_NAME)
  if (!existsSync(path.join(installed, DIFF_CONTEXT_TOOL))) {
    throw new Error(`tarball is missing ${DIFF_CONTEXT_TOOL} (agents/ and docs/ reference it)`)
  }
  const help = await runBun([DIFF_CONTEXT_TOOL, "--help"], installed)
  if (help.rc !== 0) throw new Error(`bun ${DIFF_CONTEXT_TOOL} --help failed (rc=${help.rc}):\n${help.output}`)
  if (!help.output.includes("usage:")) {
    throw new Error(`bun ${DIFF_CONTEXT_TOOL} --help printed no usage:\n${help.output}`)
  }
  console.log(`pack-smoke: ${DIFF_CONTEXT_TOOL} --help OK (rc=0)`)
}

async function main(): Promise<number> {
  const temp = await mkdtemp(path.join(os.tmpdir(), "orch-pack-smoke-"))
  try {
    const destination = path.join(temp, "pack")
    const consumer = path.join(temp, "consumer")
    await mkdir(destination)
    await mkdir(consumer)
    const tarball = await pack(destination)
    await installAndImport(tarball, consumer)
    checkDocsPayload(consumer)
    await checkDiffContextPayload(consumer)
    console.log(`pack-smoke: OK (${path.basename(tarball)})`)
    return 0
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}

try {
  process.exit(await main())
} catch (error) {
  console.error(`pack-smoke: FAIL — ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
