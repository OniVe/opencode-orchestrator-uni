#!/usr/bin/env bun
/**
 * tools/pack-smoke.ts — `npm pack` + install smoke test (needs the npm registry).
 *
 * Packs the kit into a tarball, installs that tarball into a temporary consumer
 * project, imports the package by its published name and checks `PLUGIN_ID`.
 * The installed tree is the artifact users get, so the smoke also asserts its
 * docs payload: `docs/planning` (root artifacts) must be absent and
 * `docs/<locale>/reference.md` must be present for every shipped locale.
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
  console.log(`pack-smoke: docs payload OK (no docs/planning, docs/{${SHIPPED_LOCALES.join(",")}}/reference.md)`)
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
