/**
 * eval sandbox config: the eval stand must point `opencode run` at the checkout
 * under test (`file://` URL) instead of letting the global config load the
 * published package. These tests cover the pure config helpers and the sandbox
 * writer without spawning models.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  generationProvenance,
  resolvePluginRef,
  resolvePluginSource,
  SANDBOX_AMBIENT_CONFIG_KEYS,
  SANDBOX_CONFIG_FILE,
  SANDBOX_CONFIG_SCHEMA,
  SANDBOX_LOCALE_VALUES,
  sandboxConfig,
  sandboxEnvironment,
  writeSandboxConfig,
} from "../eval/sandbox"

const KIT_ROOT = path.resolve(import.meta.dir, "..")
const tempRoots: string[] = []

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "eval-sandbox-"))
  tempRoots.push(dir)
  return dir
}

afterAll(async () => {
  await Promise.all(tempRoots.map((dir) => rm(dir, { recursive: true, force: true })))
})

describe("eval sandbox config: plugin reference", () => {
  test("an existing path becomes a file:// URL (Windows drive letters included)", async () => {
    const dir = await tempDir()
    const config = sandboxConfig(dir)
    const expected = pathToFileURL(path.resolve(dir)).href
    expect(config.plugins).toEqual([{ package: expected, options: { mode: "full" } }])
    expect(config.plugins[0]!.package.startsWith("file://")).toBe(true)
    expect(config.plugins[0]!.package).not.toContain("\\")
  })

  test("a package spec is preserved verbatim", () => {
    const spec = "opencode-orchestrator-uni@0.10.0"
    expect(resolvePluginRef(spec)).toBe(spec)
    expect(sandboxConfig(spec).plugins).toEqual([{ package: spec, options: { mode: "full" } }])
  })

  test("an explicit pluginRef wins over the path lookup", () => {
    const ref = "file:///opt/kit"
    expect(sandboxConfig("no-such-directory-anywhere", ref).plugins).toEqual([
      { package: ref, options: { mode: "full" } },
    ])
  })

  test("the JSON body carries $schema and plugins", async () => {
    const config = sandboxConfig(await tempDir())
    const parsed = JSON.parse(JSON.stringify(config)) as Record<string, unknown>
    expect(parsed.$schema).toBe(SANDBOX_CONFIG_SCHEMA)
    expect(Array.isArray(parsed.plugins)).toBe(true)
    expect((parsed.plugins as unknown[]).length).toBe(1)
  })

  test("plugin source resolves to ref + absolute path, package spec to ref only", async () => {
    const dir = await tempDir()
    const local = resolvePluginSource(dir)
    expect(local.ref).toBe(pathToFileURL(path.resolve(dir)).href)
    expect(local.path).toBe(path.resolve(dir))
    expect(resolvePluginSource("opencode-orchestrator-uni@0.10.0")).toEqual({
      ref: "opencode-orchestrator-uni@0.10.0",
      path: null,
    })
  })

  test("temperature/seed become per-role request.body overlays and provenance fields", async () => {
    const dir = await tempDir()
    const options = { roles: ["empiric", "invariant"], temperature: 0, seed: 42 }
    const configured = sandboxConfig(dir, undefined, options)
    expect(configured.agents).toEqual({
      empiric: { request: { body: { temperature: 0, seed: 42 } } },
      invariant: { request: { body: { temperature: 0, seed: 42 } } },
    })
    expect(configured.plugins).toEqual([{ package: pathToFileURL(path.resolve(dir)).href, options: { mode: "full" } }])
    // No flags: the historical config contract stays byte-identical (no agents key).
    const plain = sandboxConfig(dir, undefined, { roles: ["empiric"] })
    expect("agents" in plain).toBe(false)
    expect(plain).toEqual(sandboxConfig(dir))
    expect(generationProvenance()).toEqual({ temperature: null, seed: null })
    expect(generationProvenance(0.2, 42)).toEqual({ temperature: 0.2, seed: 42 })
  })
})

describe("eval sandbox config: environment", () => {
  test("pins PWD, config dir and the locale triple for each locale", () => {
    const dir = path.resolve("tmp", "sandbox")
    for (const locale of ["ru", "en"] as const) {
      const env = sandboxEnvironment(dir, locale, { PATH: "keep-me" })
      expect(env).toMatchObject({
        PATH: "keep-me",
        PWD: dir,
        OPENCODE_CONFIG_DIR: dir,
        LANG: SANDBOX_LOCALE_VALUES[locale],
        LC_ALL: SANDBOX_LOCALE_VALUES[locale],
        LC_MESSAGES: SANDBOX_LOCALE_VALUES[locale],
      })
    }
    expect(SANDBOX_LOCALE_VALUES.ru).toBe("ru_RU.UTF-8")
    expect(SANDBOX_LOCALE_VALUES.en).toBe("en_US.UTF-8")
  })

  test("drops ambient config overrides without mutating the base env", () => {
    const dir = path.resolve("tmp", "sandbox")
    const base: NodeJS.ProcessEnv = {
      PATH: "keep-me",
      OPENCODE_CONFIG: "C:/ambient.jsonc",
      OPENCODE_CONFIG_CONTENT: '{"plugins":["opencode-orchestrator-uni"]}',
      OPENCODE_CLI_CONFIG_CONTENT: '{"plugins":["published"]}',
      OPENCODE_CONFIG_PROJECT_DISABLE: "1",
      DISABLE_PROJECT_CONFIG: "1",
    }
    const env = sandboxEnvironment(dir, "ru", base)
    for (const key of SANDBOX_AMBIENT_CONFIG_KEYS) expect(env[key]).toBeUndefined()
    expect(env.OPENCODE_CONFIG_DIR).toBe(dir)
    expect(env.PATH).toBe("keep-me")
    // base не мутируется: process.env вызывающего не должен терять ключи.
    expect(base.OPENCODE_CONFIG).toBe("C:/ambient.jsonc")
    expect(base.OPENCODE_CONFIG_CONTENT).toContain("orchestrator")

    const clean = sandboxEnvironment(dir, "en", { PATH: "keep-me" })
    expect(clean).toEqual({
      PATH: "keep-me",
      PWD: dir,
      OPENCODE_CONFIG_DIR: dir,
      LANG: "en_US.UTF-8",
      LC_ALL: "en_US.UTF-8",
      LC_MESSAGES: "en_US.UTF-8",
    })
  })
})

describe("eval sandbox config: writer", () => {
  test("writes opencode.json into a fresh sandbox", async () => {
    const dir = await tempDir()
    const written = await writeSandboxConfig(dir, dir)
    expect(written.status).toBe("written")
    expect(path.basename(written.path)).toBe(SANDBOX_CONFIG_FILE)
    const body = JSON.parse(await readFile(written.path, "utf8")) as Record<string, unknown>
    expect(body).toEqual(sandboxConfig(dir) as unknown as Record<string, unknown>)
    const lightDir = await tempDir()
    const light = await writeSandboxConfig(lightDir, lightDir, undefined, { pluginMode: "light" })
    const lightBody = JSON.parse(await readFile(light.path, "utf8")) as Record<string, unknown>
    expect(lightBody.plugins).toEqual([
      { package: pathToFileURL(path.resolve(lightDir)).href, options: { mode: "light" } },
    ])
  })

  test("a manifest-provided opencode.json is kept byte-for-byte", async () => {
    const dir = await tempDir()
    const file = path.join(dir, SANDBOX_CONFIG_FILE)
    const manifestConfig = `${JSON.stringify({ plugins: ["file:///manifest-plugin"] }, null, 2)}\n`
    await writeFile(file, manifestConfig, "utf8")
    const written = await writeSandboxConfig(dir, dir)
    expect(written.status).toBe("kept")
    expect(await readFile(file, "utf8")).toBe(manifestConfig)
  })

  test("the writer carries temperature/seed into the sandbox config", async () => {
    const dir = await tempDir()
    const options = { roles: ["empiric"], temperature: 0.1, seed: 7 }
    const written = await writeSandboxConfig(dir, dir, undefined, options)
    expect(written.status).toBe("written")
    const body = JSON.parse(await readFile(written.path, "utf8")) as Record<string, unknown>
    expect(body).toEqual(sandboxConfig(dir, undefined, options) as unknown as Record<string, unknown>)
    expect(body.agents).toEqual({ empiric: { request: { body: { temperature: 0.1, seed: 7 } } } })
  })
})

describe("eval run CLI: temperature/seed flags", () => {
  const runCli = (...args: string[]) =>
    Bun.spawnSync([process.execPath, path.join(KIT_ROOT, "eval", "run.ts"), ...args], {
      cwd: KIT_ROOT,
      stdout: "pipe",
      stderr: "pipe",
    })

  test("--dry accepts --temperature/--seed and prints them; invalid values fail", () => {
    const ok = runCli("--dry", "--cases", "csv-split-line", "--temperature", "0", "--seed", "42")
    expect(ok.exitCode).toBe(0)
    expect(ok.stdout.toString()).toMatch(/temperature:\s+0/)
    expect(ok.stdout.toString()).toMatch(/seed:\s+42/)
    const badTemperature = runCli("--dry", "--temperature", "-1")
    expect(badTemperature.exitCode).toBe(1)
    expect(badTemperature.stderr.toString()).toContain("--temperature")
    const badSeed = runCli("--dry", "--seed", "1.5")
    expect(badSeed.exitCode).toBe(1)
    expect(badSeed.stderr.toString()).toContain("--seed")
  })
})
