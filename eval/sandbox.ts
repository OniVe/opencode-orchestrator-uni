/**
 * eval/sandbox.ts — the sandbox `opencode.json` of the eval stand.
 *
 * `opencode run` resolves its plugin from the project config, so a sandbox that
 * has no `opencode.json` silently falls back to the global config and the
 * published package. The config written here points OpenCode at the checkout
 * under test (`file://` URL) — the only thing that makes the eval measure HEAD.
 *
 * Pure helpers (no spawning, no writes outside the given directory) so the
 * contract is testable without live models.
 */
import { existsSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"

/** Config file name OpenCode reads from the project directory. */
export const SANDBOX_CONFIG_FILE = "opencode.json"
/** Schema advertised by the config body (same as the live smoke and the docs). */
export const SANDBOX_CONFIG_SCHEMA = "https://opencode.ai/config.json"

/** Locales with shipped prompts and the POSIX locale each maps to. */
export type SandboxLocale = "ru" | "en"
export const SANDBOX_LOCALES: readonly SandboxLocale[] = ["ru", "en"]
export const SANDBOX_LOCALE_VALUES: Record<SandboxLocale, string> = {
  ru: "ru_RU.UTF-8",
  en: "en_US.UTF-8",
}

/**
 * Ambient config keys that make OpenCode read a config other than the sandbox
 * `opencode.json`: a file (`OPENCODE_CONFIG`), an inline body
 * (`OPENCODE_CONFIG_CONTENT`/`OPENCODE_CLI_CONFIG_CONTENT`) or a project-config
 * opt-out. They are removed from the inherited environment so the sandbox
 * config stays the only source; `OPENCODE_CONFIG_DIR` is then pinned below.
 */
export const SANDBOX_AMBIENT_CONFIG_KEYS = [
  "OPENCODE_CONFIG",
  "OPENCODE_CONFIG_CONTENT",
  "OPENCODE_CLI_CONFIG_CONTENT",
  "OPENCODE_CONFIG_PROJECT_DISABLE",
  "DISABLE_PROJECT_CONFIG",
] as const

/**
 * Environment of one `opencode run` sandbox: `cwd` sets the process directory,
 * `PWD` pins the session location, `OPENCODE_CONFIG_DIR` makes the sandbox
 * `opencode.json` the only config source, and `LANG`/`LC_ALL`/`LC_MESSAGES`
 * select the prompt locale. Ambient config overrides are dropped, and the
 * caller's `process.env` is never mutated. Extracted so the exact keys stay
 * testable without spawning a model.
 */
export function sandboxEnvironment(
  directory: string,
  locale: SandboxLocale,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const value = SANDBOX_LOCALE_VALUES[locale]
  const env: NodeJS.ProcessEnv = { ...base }
  for (const key of SANDBOX_AMBIENT_CONFIG_KEYS) delete env[key]
  env.PWD = directory
  env.OPENCODE_CONFIG_DIR = directory
  env.LANG = value
  env.LC_ALL = value
  env.LC_MESSAGES = value
  return env
}

/** Generation request fields the eval stand can overlay per agent. */
export interface SandboxGeneration {
  readonly temperature?: number
  readonly seed?: number
}

/** Plugin mode written into the sandbox plugin entry; `"full"` registers the kit agents. */
export type SandboxPluginMode = "full" | "light"

/** OpenCode V2 `plugins` config entry: package reference plus plugin options. */
export interface SandboxPluginEntry {
  readonly package: string
  readonly options: { readonly mode: SandboxPluginMode }
}

/** Optional sandbox agent request overlays; `roles` names the agents that receive them. */
export interface SandboxConfigOptions extends SandboxGeneration {
  readonly roles?: readonly string[]
  /** Plugin mode for the sandbox config entry; defaults to `"full"`. */
  readonly pluginMode?: SandboxPluginMode
}

export interface SandboxConfig {
  readonly $schema: string
  readonly plugins: SandboxPluginEntry[]
  readonly agents?: Record<string, { readonly request: { readonly body: Record<string, number> } }>
}

/** Plugin under test: the config reference and the local path behind it (null for a package spec). */
export interface PluginSource {
  readonly ref: string
  readonly path: string | null
}

export interface SandboxConfigWrite {
  readonly path: string
  readonly status: "written" | "kept"
}

/**
 * Provenance fields for the generation overlay. `null` means the flag was not
 * requested (historical baselines lack these fields and keep gating unchanged).
 */
export function generationProvenance(
  temperature?: number,
  seed?: number,
): { readonly temperature: number | null; readonly seed: number | null } {
  return {
    temperature: temperature ?? null,
    seed: seed ?? null,
  }
}

/** Request-body overlay for one sandbox config; `undefined` when no generation flag is set. */
function generationBody(options: SandboxGeneration): Record<string, number> | undefined {
  const body: Record<string, number> = {}
  if (options.temperature !== undefined) body.temperature = options.temperature
  if (options.seed !== undefined) body.seed = options.seed
  return Object.keys(body).length === 0 ? undefined : body
}

/**
 * `--plugin` value → config reference. An existing path becomes a `file://` URL
 * (`pathToFileURL` keeps Windows drive letters valid: `file:///C:/...`); anything
 * else passes through as a package spec.
 */
export function resolvePluginRef(pluginPathOrSpec: string): string {
  if (!existsSync(pluginPathOrSpec)) return pluginPathOrSpec
  return pathToFileURL(path.resolve(pluginPathOrSpec)).href
}

/**
 * Pure `opencode.json` body for a sandbox. `pluginRef` is accepted as a second
 * argument so a caller that already resolved the reference does not check the
 * filesystem twice.
 *
 * `temperature`/`seed` have no `opencode run` CLI flags on the host; they are
 * carried as an OpenCode V2 agent request-body overlay
 * (`agents.<role>.request.body`), which the host merges into the outbound JSON
 * request body (provider-specific; a provider may ignore or reject a field).
 * Without generation flags the body is exactly `{$schema, plugins}`, with one
 * plugin entry `{package, options: {mode}}`.
 */
export function sandboxConfig(
  kitRootOrSpec: string,
  pluginRef: string = resolvePluginRef(kitRootOrSpec),
  options: SandboxConfigOptions = {},
): SandboxConfig {
  const pluginMode = options.pluginMode ?? "full"
  const base: SandboxConfig = {
    $schema: SANDBOX_CONFIG_SCHEMA,
    plugins: [{ package: pluginRef, options: { mode: pluginMode } }],
  }
  const body = generationBody(options)
  const roles = options.roles ?? []
  if (body === undefined || roles.length === 0) return base
  const agents: Record<string, { readonly request: { readonly body: Record<string, number> } }> = {}
  for (const role of roles) agents[role] = { request: { body: { ...body } } }
  return { ...base, agents }
}

/** Resolve `--plugin`/`EVAL_PLUGIN_PATH`/default into the config ref and provenance path. */
export function resolvePluginSource(source: string): PluginSource {
  if (!existsSync(source)) return { ref: source, path: null }
  const absolute = path.resolve(source)
  return { ref: pathToFileURL(absolute).href, path: absolute }
}

/**
 * Write `opencode.json` into a sandbox. A config already copied from the case
 * manifest wins: it is kept byte-for-byte (`status: "kept"`) and the caller
 * warns, so the stand never silently overwrites a case-provided config.
 */
export async function writeSandboxConfig(
  directory: string,
  kitRootOrSpec: string,
  pluginRef: string = resolvePluginRef(kitRootOrSpec),
  options: SandboxConfigOptions = {},
): Promise<SandboxConfigWrite> {
  const file = path.join(directory, SANDBOX_CONFIG_FILE)
  if (existsSync(file)) return { path: file, status: "kept" }
  await writeFile(file, `${JSON.stringify(sandboxConfig(kitRootOrSpec, pluginRef, options), null, 2)}\n`, "utf8")
  return { path: file, status: "written" }
}
