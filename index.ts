/**
 * opencode-orchestrator-uni — native OpenCode V2 package plugin.
 *
 * Registers the orchestrator agent kit — the `orchestrator` root agent with the
 * built-in audit loop, the read-only audit subagents (`factcheck`,
 * `empiric`, `invariant`, `arbiter`, `meta`,
 * `redteam`, `context-lint`), and the `fix-runner` writer subagent — plus the `audit-kit`
 * document reference and the kit's deterministic `tools.orch_uni.*` tools, straight from
 * this TypeScript entry point.
 *
 * The package is loaded natively by OpenCode's Bun runtime: `exports` points at
 * this file, so there is no build step and no `dist/`. The agent definitions and
 * process documents ship as plain files (`agents/`, `docs/`) and are read once
 * during setup — keep them as the single source of truth.
 *
 * Registration rules:
 * - Agents are registered through `ctx.agent.transform` with `editor.update`.
 *   `update` creates the agent when its id is not registered yet (the same
 *   mechanism the built-in agent and config plugins use), so no `add` call is
 *   needed.
 * - An agent whose id is already defined by an earlier registration (another
 *   plugin, an `agents` config entry, or a Markdown file under a config
 *   directory) is left untouched — local configuration wins.
 * - The `audit-kit` reference is registered only if that name is free; it points
 *   at this package's `docs/` directory so sessions can read the process
 *   documents directly.
 * - Slash commands (`/agents-md`, `/spec`, `/handoff`) are registered through
 *   `ctx.command.transform`; their handlers inject a workflow prompt into the
 *   current session and never write files themselves.
 *
 * Models are configuration, not definition: the agent files carry no `model`,
 * and the plugin applies models from its `plugins` entry options —
 * `options.model` (default for every kit agent) and `options.agents.<id>`
 * (per-agent override), each either `"provider/model[#variant]"` or
 * `{ providerID, model, variant }`. Without options every kit agent keeps no
 * model, so subagents inherit the session's model. An `agents` config entry or
 * a Markdown agent file that sets its own model still wins, because config is
 * applied after package plugins.
 *
 * Localization: agent definitions and process documents ship per locale
 * (`agents/<locale>/`, `docs/<locale>/` — currently `ru` and `en`).
 * `options.locale` selects one; otherwise the locale is auto-detected from
 * `LC_ALL`/`LC_MESSAGES`/`LANG` and the runtime's Intl locale, falling back to
 * `DEFAULT_LOCALE` (`en`). A locale that ships no content falls back with a
 * warning — first to `DEFAULT_LOCALE`, then to the flat pre-locale layout.
 *
 * Modes: `options.mode: "light"` (default) registers only the process/hygiene
 * layer — the `audit-kit` reference, the read-only tools, the slash commands,
 * the event journal and the session-budget hooks — plus the locale; kit agent
 * definitions, the team layer, the write guard and the protocol guard are
 * skipped and `options.model`/`options.agents`/`options.costPolicy` are
 * ignored. `"team"` adds the Team core on top of the light layer: the durable
 * shared task board and peer inbox tools in the `orch_uni` namespace, off by
 * default per root (`team_mode`). `"full"` is the audit profile: Team core plus
 * the kit agents, configured models, write guard, protocol guard and the
 * evidence gate on task completion.
 *
 * The only runtime dependency is `gray-matter` (frontmatter parsing). OpenCode
 * installs package plugin dependencies automatically.
 */
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Agent, Model, Plugin, Reference } from "@opencode/plugin"
import matter from "gray-matter"
import { registerKitCommands } from "./lib/commands"
import { EventJournal, readSessionJournalOptions } from "./lib/event-journal"
import { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES } from "./lib/locale"
import { warnUnknownPluginOptions } from "./lib/plugin-options"
import { createProtocolGuard, readProtocolGuardOptions } from "./lib/protocol-guard"
import { createSessionBudget, readSessionBudgetOptions, safeJson } from "./lib/session-budget"
import { readTeamOptions } from "./lib/team/options"
import { createTeamService, type TeamService } from "./lib/team/service"
import { teamToolDefinitions } from "./lib/team/tools"
import { registerAuditTools, SessionIndex } from "./lib/tools"
import { asRecord } from "./lib/util"
import { createWriteGuard } from "./lib/write-guard"

/** Stable plugin id: diagnostics, enable/disable selectors, storage scope. */
export const PLUGIN_ID = "orchestrator.uni"

/** Name of the reference that exposes the kit's process documents. */
export const REFERENCE_NAME = "audit-kit"

/** Absolute path to the shipped agent definitions (`agents/<locale>/*.md`). */
export const AGENTS_DIRECTORY = fileURLToPath(new URL("./agents/", import.meta.url))

/** Absolute path to the shipped process documents (`docs/<locale>/*.md`). */
export const DOCS_DIRECTORY = fileURLToPath(new URL("./docs/", import.meta.url))

/**
 * Locales the kit ships; `DEFAULT_LOCALE` content is the fallback for others.
 * The definitions live in `lib/locale` so library modules (the session guard's
 * text layer) can use the type without importing this entry point; this
 * re-export keeps the public surface unchanged.
 */
export { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES } from "./lib/locale"

/** `<root>/<locale>/` — where one locale's content lives. */
export function localeDirectory(root: string, locale: Locale): string {
  return path.join(root, locale)
}

/** Language subtag of a locale-ish tag: `ru-RU`, `en_US.UTF-8` → `ru`, `en`. */
export function parseLocaleTag(value: unknown): Locale | undefined {
  if (typeof value !== "string") return undefined
  const language = value
    .trim()
    .toLowerCase()
    .split(/[-_.@]/, 1)[0]
  return (SUPPORTED_LOCALES as readonly string[]).includes(language) ? (language as Locale) : undefined
}

/** First supported candidate wins; `DEFAULT_LOCALE` when none is. */
export function pickLocale(candidates: readonly string[]): Locale {
  for (const candidate of candidates) {
    const locale = parseLocaleTag(candidate)
    if (locale) return locale
  }
  return DEFAULT_LOCALE
}

/** Detection candidates: deliberate env overrides first, then the OS locale. */
function localeCandidates(): string[] {
  const candidates: string[] = []
  for (const key of ["LC_ALL", "LC_MESSAGES", "LANG"] as const) {
    const value = process.env[key]
    if (value) candidates.push(value)
  }
  try {
    candidates.push(Intl.DateTimeFormat().resolvedOptions().locale)
  } catch {
    // No Intl data in this runtime — the env values or the default decide.
  }
  return candidates
}

/** Description shown next to the `audit-kit` reference in session context. */
const REFERENCE_DESCRIPTIONS: Record<Locale, string> = {
  ru:
    "Процессные документы комплекта оркестратора (аудиторский цикл): call-mechanics.md, " +
    "process-ready-loop.md, root-runbook.md, instruction-other-session.md, context-efficiency.md, " +
    "session-discipline.md.",
  en:
    "Process documents of the orchestrator agent kit (audit loop): call-mechanics.md, " +
    "process-ready-loop.md, root-runbook.md, instruction-other-session.md, context-efficiency.md, " +
    "session-discipline.md.",
}

/** Frontmatter keys this loader understands; anything else is reported and ignored. */
const SUPPORTED_KEYS: ReadonlySet<string> = new Set(["description", "mode", "model", "permissions"])

const MODES: ReadonlySet<Agent.Info["mode"]> = new Set(["primary", "subagent", "all"])

type PermissionRule = Agent.Info["permissions"][number]

const EFFECTS: ReadonlySet<PermissionRule["effect"]> = new Set(["allow", "ask", "deny"])

/** An agent definition parsed from `agents/*.md`, ready for registration. */
interface KitAgent {
  readonly id: string
  readonly mode: Agent.Info["mode"]
  readonly system: string
  readonly description?: string
  readonly permissions: readonly PermissionRule[]
}

function warn(message: string): void {
  console.warn(`[${PLUGIN_ID}] ${message}`)
}

/**
 * Parse a `provider/model` or `provider/model#variant` reference.
 * Returns `undefined` when the value is malformed.
 */
function parseModelRef(value: string): Model.Ref | undefined {
  const slash = value.indexOf("/")
  if (slash <= 0 || slash === value.length - 1) return undefined
  const providerID = value.slice(0, slash)
  const rest = value.slice(slash + 1)
  const hash = rest.indexOf("#")
  const id = hash === -1 ? rest : rest.slice(0, hash)
  const variant = hash === -1 ? undefined : rest.slice(hash + 1)
  if (!id || variant === "") return undefined
  // Model.Ref uses branded schema types; at runtime these are plain strings.
  const ref = { id, providerID, ...(variant === undefined ? {} : { variant }) }
  return ref as Model.Ref
}

/** Parse one option value: `"provider/model[#variant]"` or `{ providerID, model, variant }`. */
function parseModelSelection(value: unknown, context: string): Model.Ref | undefined {
  if (typeof value === "string") {
    const ref = parseModelRef(value)
    if (!ref) warn(`${context}: "${value}" is not provider/model[#variant], ignored`)
    return ref
  }
  if (typeof value === "object" && value !== null) {
    const { providerID, model, variant } = value as Record<string, unknown>
    if (typeof providerID !== "string" || providerID === "" || typeof model !== "string" || model === "") {
      warn(`${context}: expected {providerID, model, variant?}, ignored`)
      return undefined
    }
    if (variant !== undefined && (typeof variant !== "string" || variant === "")) {
      warn(`${context}: "variant" must be a non-empty string, ignored`)
      return undefined
    }
    // Model.Ref uses branded schema types; at runtime these are plain strings.
    const ref = { id: model, providerID, ...(variant === undefined ? {} : { variant }) }
    return ref as Model.Ref
  }
  warn(`${context}: expected "provider/model[#variant]" or {providerID, model, variant}, ignored`)
  return undefined
}

/** Models from the plugin entry options: a default for all kit agents and per-agent overrides. */
interface ModelOptions {
  readonly defaultModel?: Model.Ref
  readonly perAgent: ReadonlyMap<string, Model.Ref>
}

function readModelOptions(options: unknown): ModelOptions {
  const perAgent = new Map<string, Model.Ref>()
  if (typeof options !== "object" || options === null) return { perAgent }
  const { model, agents } = options as Record<string, unknown>
  const defaultModel = model === undefined ? undefined : parseModelSelection(model, `options.model`)
  if (agents !== undefined) {
    if (typeof agents !== "object" || agents === null || Array.isArray(agents)) {
      warn(`options.agents: expected an object of per-agent model overrides, ignored`)
    } else {
      for (const [id, value] of Object.entries(agents)) {
        const ref = parseModelSelection(value, `options.agents["${id}"]`)
        if (ref) perAgent.set(id, ref)
      }
    }
  }
  return { ...(defaultModel === undefined ? {} : { defaultModel }), perAgent }
}

/** Cost-policy defaults: warn when a mechanical kit agent gets variant "max". */
export const DEFAULT_COST_POLICY = {
  enabled: true,
  maxVariantAgents: ["orchestrator", "arbiter", "redteam"],
} as const

export interface CostPolicyConfig {
  readonly enabled: boolean
  readonly maxVariantAgents: readonly string[]
}

/**
 * Parse `options.costPolicy` by the same rule as the other option sections: an
 * invalid field is reported and replaced by its default; setup never fails.
 * `maxVariantAgents: []` is valid and means no kit agent may use variant `"max"`.
 */
export function readCostPolicyOptions(options: unknown): CostPolicyConfig {
  const root =
    typeof options === "object" && options !== null && !Array.isArray(options)
      ? (options as Record<string, unknown>)
      : undefined
  const raw = root?.costPolicy
  if (raw !== undefined && (typeof raw !== "object" || raw === null || Array.isArray(raw))) {
    warn("options.costPolicy: expected an object, ignored")
  }
  const record =
    typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined

  let enabled: boolean = DEFAULT_COST_POLICY.enabled
  if (record?.enabled !== undefined) {
    if (typeof record.enabled === "boolean") {
      enabled = record.enabled
    } else {
      warn(
        `options.costPolicy.enabled: expected a boolean, got ${safeJson(record.enabled)}, ` +
          `using ${DEFAULT_COST_POLICY.enabled}`,
      )
    }
  }

  let maxVariantAgents: readonly string[] = DEFAULT_COST_POLICY.maxVariantAgents
  if (record?.maxVariantAgents !== undefined) {
    const value = record.maxVariantAgents
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      const normalized: string[] = []
      for (const item of value) {
        const id = item.trim().toLowerCase()
        if (id !== "" && !normalized.includes(id)) normalized.push(id)
      }
      maxVariantAgents = normalized
    } else {
      warn(
        `options.costPolicy.maxVariantAgents: expected an array of strings, got ${safeJson(value)}, ` +
          `using ${DEFAULT_COST_POLICY.maxVariantAgents.join("|")}`,
      )
    }
  }

  return { enabled, maxVariantAgents }
}

/**
 * Warn once per kit agent whose final configured model uses variant `"max"`
 * while the agent is outside `maxVariantAgents`. Configuration is never
 * overridden; an agent without a configured model or with another variant stays
 * silent.
 */
function warnCostPolicy(
  agents: readonly KitAgent[],
  overrides: ReadonlyMap<string, Model.Ref>,
  defaultModel: Model.Ref | undefined,
  policy: CostPolicyConfig,
): void {
  if (!policy.enabled) return
  const allowed = new Set(policy.maxVariantAgents)
  for (const agent of agents) {
    const model = overrides.get(agent.id) ?? defaultModel
    const variant = typeof model?.variant === "string" ? model.variant.trim().toLowerCase() : undefined
    if (variant !== "max" || allowed.has(agent.id)) continue
    warn(
      `options.costPolicy: ${agent.id} uses variant "max"; use "default" for mechanical work ` +
        "or add it to maxVariantAgents",
    )
  }
}

/** Validate one `permissions` list entry; `undefined` when it is not a rule. */
function asPermissionRule(raw: unknown): PermissionRule | undefined {
  if (typeof raw !== "object" || raw === null) return undefined
  const { action, resource, effect } = raw as Record<string, unknown>
  if (typeof action !== "string" || action === "") return undefined
  if (typeof resource !== "string") return undefined
  if (typeof effect !== "string" || !EFFECTS.has(effect as PermissionRule["effect"])) return undefined
  return { action, resource, effect: effect as PermissionRule["effect"] }
}

/**
 * Parse one `agents/<id>.md` file. Returns `undefined` — after a warning — when
 * the file cannot define an agent safely (unparseable frontmatter, missing or
 * invalid `mode`, empty body, invalid permission entry). A malformed agent is
 * skipped as a whole, never registered in a half-configured state.
 */
function parseAgentFile(id: string, source: string): KitAgent | undefined {
  let parsed: matter.GrayMatterFile<string>
  try {
    parsed = matter(source)
  } catch (error) {
    warn(`agents/${id}.md: cannot parse frontmatter: ${error instanceof Error ? error.message : String(error)}`)
    return undefined
  }
  const data = parsed.data as Record<string, unknown>
  for (const key of Object.keys(data)) {
    if (SUPPORTED_KEYS.has(key)) continue
    if (key === "model") {
      warn(
        `agents/${id}.md: "model" in frontmatter is ignored — configure models via the plugin options ` +
          `("model" / "agents") or the "agents" config`,
      )
      continue
    }
    warn(`agents/${id}.md: unsupported frontmatter key "${key}" is ignored`)
  }

  const system = parsed.content.trim()
  if (!system) {
    warn(`agents/${id}.md: empty system prompt, agent skipped`)
    return undefined
  }

  const mode = data.mode
  if (typeof mode !== "string" || !MODES.has(mode as Agent.Info["mode"])) {
    warn(`agents/${id}.md: "mode" must be one of primary|subagent|all, agent skipped`)
    return undefined
  }

  const permissions: PermissionRule[] = []
  if (data.permissions !== undefined) {
    if (!Array.isArray(data.permissions)) {
      warn(`agents/${id}.md: "permissions" must be a list, agent skipped`)
      return undefined
    }
    for (const [index, raw] of data.permissions.entries()) {
      const rule = asPermissionRule(raw)
      if (!rule) {
        warn(`agents/${id}.md: permissions[${index}] is not {action, resource, effect: allow|ask|deny}, agent skipped`)
        return undefined
      }
      permissions.push(rule)
    }
  }

  let description: string | undefined
  if (typeof data.description === "string" && data.description.trim() !== "") {
    description = data.description.trim()
  } else {
    warn(`agents/${id}.md: no description — the model sees less when picking this agent`)
  }

  return {
    id,
    mode: mode as Agent.Info["mode"],
    system,
    ...(description === undefined ? {} : { description }),
    permissions,
  }
}

/** Markdown file names in a directory, sorted; `[]` when the directory is absent. */
async function listMarkdown(directory: string): Promise<string[]> {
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

/**
 * Resolve one content root for a locale: `<root>/<locale>/` first, then
 * `<root>/<DEFAULT_LOCALE>/`, then the flat pre-locale layout. Every fallback
 * is reported — a silently wrong language would be worse than a warning.
 */
async function resolveLocalized(
  root: string,
  what: string,
  locale: Locale,
): Promise<{ directory: string; files: string[] }> {
  const steps: readonly { readonly directory: string; readonly label: string }[] = [
    { directory: localeDirectory(root, locale), label: `"${locale}/"` },
    { directory: localeDirectory(root, DEFAULT_LOCALE), label: `"${DEFAULT_LOCALE}/"` },
    { directory: root, label: "the flat pre-locale layout" },
  ]
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!
    const files = await listMarkdown(step.directory)
    if (files.length === 0) continue
    if (index > 0) {
      warn(`${what}: no content shipped for locale "${locale}" — falling back to ${step.label}`)
    }
    return { directory: step.directory, files }
  }
  return { directory: localeDirectory(root, locale), files: [] }
}

/** Read and parse every shipped `agents/<locale>/*.md` definition (stable file order). */
async function loadKitAgents(locale: Locale): Promise<KitAgent[]> {
  const { directory, files } = await resolveLocalized(AGENTS_DIRECTORY, "agents", locale)
  const agents: KitAgent[] = []
  for (const file of files) {
    const source = await readFile(path.join(directory, file), "utf8")
    const agent = parseAgentFile(file.replace(/\.md$/, ""), source)
    if (agent) agents.push(agent)
  }
  return agents
}

/** Plugin operating mode: `light` keeps process hygiene; `team` adds the Team core; `full` adds the audit kit. */
export type PluginMode = "full" | "light" | "team"

/** Default mode: process/hygiene layer only; `"full"` is explicit opt-in for the audit loop. */
export const DEFAULT_PLUGIN_MODE: PluginMode = "light"

/**
 * `options.mode`, case-insensitive and trimmed; absent means `"light"`, and an
 * invalid value is reported and falls back to `"light"`.
 */
export function readModeOptions(options: unknown): PluginMode {
  const raw = asRecord(options)?.mode
  if (raw === undefined) return DEFAULT_PLUGIN_MODE
  if (typeof raw === "string") {
    const normalized = raw.trim().toLowerCase()
    if (normalized === "full" || normalized === "light" || normalized === "team") return normalized
  }
  warn(`options.mode: expected "full"|"team"|"light", got ${safeJson(raw)}, using "${DEFAULT_PLUGIN_MODE}"`)
  return DEFAULT_PLUGIN_MODE
}

/** `options.locale`, when present and supported; invalid values fall through to detection. */
function readLocaleOptions(options: unknown): Locale | undefined {
  if (typeof options !== "object" || options === null) return undefined
  const raw = (options as Record<string, unknown>).locale
  if (raw === undefined) return undefined
  const locale = parseLocaleTag(raw)
  if (!locale) {
    warn(`options.locale: expected one of ${SUPPORTED_LOCALES.join("|")}, got ${safeJson(raw)}, ignored`)
  }
  return locale
}

/** Registration returned by a `ctx.*.transform` call; disposing it removes the callback. */
interface TransformRegistration {
  readonly dispose: () => Promise<void> | void
}

/**
 * One live plugin instance per `(location.directory, plugin id)`. A host that
 * loads the same package entry twice (both `exports["."]` and `exports["./server"]`,
 * a config reload before unload, two boot passes) must not register a second set
 * of hooks, transforms, tools and subscriptions: the duplicate reminders and
 * double counters in the v0.9 runtime came from exactly that. The first setup
 * owns the registrations; every further setup shares them and increments a
 * refcount. The last cleanup disposes the instance, so a host that unloads only
 * one of two loads leaves the plugin alive for the other.
 */
interface InstanceEntry {
  refs: number
  state: "starting" | "active" | "closing" | "closed"
  readonly promise: Promise<Plugin.Cleanup>
  closing?: Promise<void>
}

const instances = new Map<string, InstanceEntry>()

/** Registry key: the normalized location directory plus the stable plugin id. */
function instanceKey(ctx: Plugin.Context): string {
  const directory = String((ctx as { location?: { directory?: unknown } }).location?.directory ?? "")
  const resolved = path.resolve(directory)
  return `${PLUGIN_ID}::${process.platform === "win32" ? resolved.toLowerCase() : resolved}`
}

/** One caller's cleanup handle; repeated calls are no-ops and only release one ref. */
function instanceCleanup(key: string, entry: InstanceEntry): Plugin.Cleanup {
  let released = false
  return async () => {
    if (released) return
    released = true
    entry.refs -= 1
    if (entry.refs > 0) return
    if (instances.get(key) === entry) instances.delete(key)
    entry.state = "closing"
    const closing = entry.promise.then(async (cleanup) => {
      try {
        await cleanup()
      } finally {
        entry.state = "closed"
      }
    })
    entry.closing = closing
    // A cleanup failure is the owner's to see; the registry entry is gone either
    // way, so the next setup starts from a clean slate.
    await closing
  }
}

/**
 * Acquire (or create) the one instance of this location. A setup racing the
 * first one awaits the same registration promise; a setup racing an unload
 * waits for the closing instance, then starts a fresh one.
 */
async function setup(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
  const key = instanceKey(ctx)
  while (true) {
    const existing = instances.get(key)
    if (existing === undefined) break
    if (existing.state === "closing") {
      await existing.closing?.catch(() => undefined)
      continue
    }
    existing.refs += 1
    if (existing.state === "starting") {
      // The registration promise is also the one the owner awaits; sharing it
      // means a double setup can never run the registration body twice.
      await existing.promise
    }
    return instanceCleanup(key, existing)
  }
  const promise = createInstance(ctx)
  const entry: InstanceEntry = { refs: 1, state: "starting", promise }
  instances.set(key, entry)
  try {
    await promise
  } catch (error) {
    if (instances.get(key) === entry) instances.delete(key)
    throw error
  }
  if (entry.state !== "starting") {
    // An unload released this entry while setup was still in flight; the shared
    // cleanup already disposed the registrations, so this caller gets a no-op.
    return async () => {}
  }
  entry.state = "active"
  return instanceCleanup(key, entry)
}

async function createInstance(ctx: Plugin.Context): Promise<Plugin.Cleanup> {
  warnUnknownPluginOptions(ctx.options, warn)
  const mode = readModeOptions(ctx.options)
  let models: ModelOptions = { perAgent: new Map() }
  let locale: Locale
  let agents: KitAgent[] = []
  let overrides = new Map<string, Model.Ref>()
  let costPolicy: CostPolicyConfig | undefined
  if (mode === "full") {
    models = readModelOptions(ctx.options)
    locale = readLocaleOptions(ctx.options) ?? pickLocale(localeCandidates())
    agents = await loadKitAgents(locale)
    const defined = new Set(agents.map((agent) => agent.id))
    for (const id of models.perAgent.keys()) {
      if (!defined.has(id)) warn(`options.agents["${id}"]: unknown kit agent, override ignored`)
    }
    overrides = new Map([...models.perAgent].filter(([id]) => defined.has(id)))
    costPolicy = readCostPolicyOptions(ctx.options)
    warnCostPolicy(agents, overrides, models.defaultModel, costPolicy)
  } else {
    locale = readLocaleOptions(ctx.options) ?? pickLocale(localeCandidates())
    const root = asRecord(ctx.options)
    if (root?.model !== undefined || root?.agents !== undefined) {
      warn(`options.mode: "${mode}" — kit agents are not registered; options.model/options.agents are ignored`)
    }
  }
  // `agent.transform`/`reference.transform` stay registered for the lifetime of
  // the plugin instance: their disposers must run on cleanup and on a failed
  // setup, or a half-registered plugin leaves the callbacks behind.
  const transformRegistrations: TransformRegistration[] = []
  const disposeTransforms = async (): Promise<void> => {
    // Reverse registration order: the last registered callback is removed first.
    while (transformRegistrations.length > 0) {
      const registration = transformRegistrations.pop()!
      try {
        await registration.dispose()
      } catch (error) {
        // A failing transform disposal must not stop the remaining ones or mask
        // the error being rolled back; it is reported instead.
        warn(`cannot dispose an agent/reference transform: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  try {
    if (mode === "full") {
      if (agents.length === 0) {
        warn(`no agent definitions found for locale "${locale}" under ${AGENTS_DIRECTORY}`)
      } else {
        transformRegistrations.push(
          await ctx.agent.transform((editor) => {
            for (const agent of agents) {
              const exists = editor.get(agent.id) !== undefined
              const model = overrides.get(agent.id) ?? models.defaultModel
              // Definitions provided by another source stay untouched; a configured
              // model still applies, so the kit follows config models even when the
              // agent is defined locally.
              if (exists && model === undefined) continue
              editor.update(agent.id, (target) => {
                if (!exists) {
                  if (agent.description !== undefined) target.description = agent.description
                  target.mode = agent.mode
                  if (agent.system) target.system = agent.system
                  for (const rule of agent.permissions) target.permissions.push(rule)
                }
                if (model !== undefined) target.model = model
              })
            }
          }),
        )
      }
    }

    // `description` is part of the runtime schema (`Reference.LocalSource`) and is
    // rendered for models in session context. The promise editor's parameter type uses
    // the public client shape, which does not declare it, so the source is built as a
    // variable to keep the excess-property check out of the way.
    const docs = await resolveLocalized(DOCS_DIRECTORY, "docs", locale)
    const docsReference = {
      type: "local" as const,
      // AbsolutePath is a branded schema type; the runtime value is a plain path.
      path: docs.directory as Reference.LocalSource["path"],
      description: REFERENCE_DESCRIPTIONS[locale],
    }
    transformRegistrations.push(
      await ctx.reference.transform((editor) => {
        if (editor.get(REFERENCE_NAME)) return
        editor.add(REFERENCE_NAME, docsReference)
      }),
    )
  } catch (error) {
    await disposeTransforms()
    throw error
  }

  // Deterministic, read-only audit tools: five core tools in `orch_uni`, the
  // `list_tools` discovery tool and the one flat `orch_uni_validate_report`
  // compatibility alias (see `lib/tools.ts` and README «Tools»). The session
  // budget registers the protocol hooks (context/compaction/tool output); the
  // tools cleanup stops the background session-index subscription; the commands
  // cleanup disposes the command transform registration. A failure after the
  // tools are registered must abort that subscription too — otherwise a
  // half-registered plugin leaks an event listener for the lifetime of the server.
  // The event journal is one instance shared by the guard (reminder/compaction),
  // the protocol guard (loop/artifact snapshots), the commands (command facts) and
  // the tools (validation facts + stats view).
  const journal = new EventJournal(ctx.storage, readSessionJournalOptions(ctx.options, warn), warn)
  // The protocol guard observes edit evaluations and root terminal events: it
  // keeps the loop metric and queues the missing-cycle / missing-artifact
  // warning for the root's next context. It never throws and stays a no-op on a
  // host without the event stream — a missing API is reported, never fatal.
  // In light mode it stays disabled: no context hook, no event subscription,
  // and `session_stats.protocol` reports null.
  const protocolGuardConfig =
    mode !== "full"
      ? { ...readProtocolGuardOptions(ctx.options, warn), enabled: false }
      : readProtocolGuardOptions(ctx.options, warn)
  const protocolGuard = await createProtocolGuard(ctx, protocolGuardConfig, locale, warn, {
    journal,
  })
  // The path-root write guard enforces the orchestrator's artifact-only edit
  // contract beyond what flat `permissions` can express (see `lib/write-guard.ts`).
  // It registers on the host's permission hook and stays a no-op on a host without
  // that API — a missing hook is reported, never fatal. Its observer feeds the
  // protocol guard's source-write counter for every agent. Light mode registers
  // no permission hook at all and uses a no-op guard.
  const writeGuard =
    mode !== "full"
      ? { available: false, cleanup: async () => {} }
      : await createWriteGuard(ctx, {
          locationDirectory: String(ctx.location.directory),
          warn,
          onEvaluate: protocolGuard.recordWrite,
        })
  // One session index owns the child→parent tree. The guard uses it for slice
  // accounting (`sessionGuard.scope: "slice"`), and the audit tools reuse the
  // same instance, so the event stream has exactly one index subscription and
  // `session_stats` reports the same tree the hard stop enforces. Loading is
  // bounded by the index timeout and starts empty on a dead storage.
  const sessionIndex = new SessionIndex(ctx.storage)
  await sessionIndex.ensureLoaded()
  // Team core (team/full modes): durable shared task board and peer inbox.
  // Team mode itself is opt-in per root session (`team_mode`); the service
  // answers TEAM_DISABLED until the lead enables it. Light mode registers no
  // team tools or subscriptions.
  const teamService: TeamService | undefined =
    mode === "light"
      ? undefined
      : await createTeamService(ctx, {
          sessionIndex,
          config: readTeamOptions(ctx.options, warn, mode === "full"),
          warn,
        })
  const sessionBudget = await createSessionBudget(ctx, readSessionBudgetOptions(ctx.options, warn), locale, warn, {
    journal,
    costPolicy: mode === "light" ? undefined : costPolicy,
    tree: sessionIndex,
  })
  let toolsCleanup: Plugin.Cleanup
  try {
    toolsCleanup = await registerAuditTools(ctx, {
      sessionBudget,
      journal,
      protocolGuard,
      warn,
      sessionIndex,
      ...(teamService === undefined ? {} : { teamTools: teamToolDefinitions(teamService) }),
    })
  } catch (error) {
    try {
      // `registerAuditTools` owns the index only after a successful
      // registration; on a failed transform it aborted the subscription but
      // never returned a cleanup, so the creator flushes it here (bounded).
      await sessionIndex.close()
    } finally {
      try {
        await sessionBudget.cleanup()
        await teamService?.cleanup()
        await writeGuard.cleanup()
        await protocolGuard.cleanup()
      } finally {
        await disposeTransforms()
      }
    }
    throw error
  }
  let commandsCleanup: Plugin.Cleanup
  try {
    commandsCleanup = await registerKitCommands(ctx, locale, journal)
  } catch (error) {
    try {
      await toolsCleanup()
    } finally {
      try {
        await sessionBudget.cleanup()
      } finally {
        try {
          await teamService?.cleanup()
        } finally {
          try {
            await writeGuard.cleanup()
          } finally {
            try {
              await protocolGuard.cleanup()
            } finally {
              await disposeTransforms()
            }
          }
        }
      }
    }
    throw error
  }
  return async () => {
    // Reverse registration order: commands, tools, session guard, write guard,
    // protocol guard, then the transform callbacks registered at the start of
    // setup. Each step runs even when an earlier disposal throws.
    try {
      await commandsCleanup()
    } finally {
      try {
        await toolsCleanup()
      } finally {
        try {
          await teamService?.cleanup()
        } finally {
          try {
            await sessionBudget.cleanup()
          } finally {
            try {
              await writeGuard.cleanup()
            } finally {
              try {
                await protocolGuard.cleanup()
              } finally {
                try {
                  await disposeTransforms()
                } finally {
                  await journal.flush()
                }
              }
            }
          }
        }
      }
    }
  }
}

export default { id: PLUGIN_ID, setup } satisfies Plugin.Plugin
