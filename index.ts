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
 *   current session and never write files themselves. `/uni` shares the mode
 *   controller with the `orchestrator.uni` RPC and the Desktop GUI part.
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
 * Modes: every mode registers the orchestrator kit (`orchestrator`, the audit
 * subagents and `fix-runner`), the `audit-kit` reference, the read-only tools,
 * the slash commands, the process/hygiene layer and the locale, and applies
 * `options.model`/`options.agents`/`options.costPolicy`. `"light"` (default)
 * is the orchestrator without the Team core or guards. `"team"` adds the Team
 * core: the durable shared task board and peer inbox tools in the `orch_uni`
 * namespace, enabled by default for new roots (toggle per root via `team_mode`).
 * `"full"` adds the write guard, the protocol guard and the evidence gate on
 * task completion.
 *
 * Runtime switching: `options.mode` is the default for every new root session;
 * `/uni`, the `orchestrator.uni` RPC (`getMode`/`setMode`/`resetMode`) and the
 * Desktop UI persist an explicit per-root-session choice in plugin storage.
 * Child/subagent sessions inherit their root's mode; switching one session
 * never changes another. The location layer is a static superset and every
 * request/tool/permission resolves the effective mode of its session. Legacy
 * per-location v1 mode keys are ignored.
 *
 * The only runtime dependency is `gray-matter` (frontmatter parsing). OpenCode
 * installs package plugin dependencies automatically.
 */
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Agent, Model, Plugin, Reference } from "@opencode/plugin"
import matter from "gray-matter"
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./lib/bounded"
import { registerKitCommands } from "./lib/commands"
import { appendSystemNote } from "./lib/context-notes"
import { EventJournal, readSessionJournalOptions } from "./lib/event-journal"
import { DEFAULT_LOCALE, type Locale, SUPPORTED_LOCALES } from "./lib/locale"
import { createModeController } from "./lib/mode-controller"
import { type ModeRpcHandle, registerModeRpc } from "./lib/mode-rpc"
import { type ModeStorage, type PluginMode, readModeOptions } from "./lib/plugin-mode"
import { warnUnknownPluginOptions } from "./lib/plugin-options"
import { createProtocolGuard, type ProtocolGuardConfig, readProtocolGuardOptions } from "./lib/protocol-guard"
import { normalizeAgent } from "./lib/protocol-guard/options"
import { createSessionBudget, readSessionBudgetOptions, type SessionBudgetConfig, safeJson } from "./lib/session-budget"
import { explicitTeamRequireEvidence, readTeamOptions } from "./lib/team/options"
import { teamProtocolNote } from "./lib/team/protocol-note"
import { createTeamService, type TeamService } from "./lib/team/service"
import { teamToolDefinitions } from "./lib/team/tools"
import { buildTeamBoard } from "./lib/team/ui-board"
import { hideTeamToolsForMode } from "./lib/tool-visibility"
import { registerAuditTools, SessionIndex } from "./lib/tools"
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

/**
 * Runtime mode surface: `options.mode`, `readModeOptions` and the mode type
 * live in `lib/plugin-mode` so `/uni`, the mode RPC and the Desktop GUI can
 * share them without importing this entry point. Re-exported unchanged.
 */
export { DEFAULT_PLUGIN_MODE, type PluginMode, readModeOptions } from "./lib/plugin-mode"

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
  const configuredMode = readModeOptions(ctx.options, warn)
  const locale = readLocaleOptions(ctx.options) ?? pickLocale(localeCandidates())
  const modeStorage = ctx.storage as unknown as ModeStorage

  // The kit agents (orchestrator + audit subagents) are part of every mode:
  // `light` is the orchestrator without Team/guards, not a plugin without an
  // orchestrator. Model/agent/cost-policy options therefore apply everywhere.
  const models = readModelOptions(ctx.options)
  const agents = await loadKitAgents(locale)
  const defined = new Set(agents.map((agent) => agent.id))
  for (const id of models.perAgent.keys()) {
    if (!defined.has(id)) warn(`options.agents["${id}"]: unknown kit agent, override ignored`)
  }
  const overrides = new Map([...models.perAgent].filter(([id]) => defined.has(id)))
  const costPolicy = readCostPolicyOptions(ctx.options)
  warnCostPolicy(agents, overrides, models.defaultModel, costPolicy)
  if (agents.length === 0) {
    warn(`no agent definitions found for locale "${locale}" under ${AGENTS_DIRECTORY}`)
  }

  // Static option sections are parsed once per plugin instance; the mode layer
  // only re-registers behavior and never re-emits the same option warnings.
  let protocolGuardBase: ProtocolGuardConfig | undefined
  const protocolGuardConfig = (): ProtocolGuardConfig => {
    protocolGuardBase ??= readProtocolGuardOptions(ctx.options, warn)
    return protocolGuardBase
  }
  let sessionBudgetBase: SessionBudgetConfig | undefined
  const sessionBudgetConfig = (): SessionBudgetConfig => {
    sessionBudgetBase ??= readSessionBudgetOptions(ctx.options, warn)
    return sessionBudgetBase
  }
  // Team options are parsed once per plugin instance; the evidence default is
  // resolved dynamically per root mode unless options.team.requireEvidence is
  // explicitly set by the owner.
  const teamConfig = readTeamOptions(ctx.options, warn, false, true)
  const explicitRequireEvidence = explicitTeamRequireEvidence(ctx.options)

  // The event journal and the session index are instance-scoped.
  const journal = new EventJournal(ctx.storage, readSessionJournalOptions(ctx.options, warn), warn)
  const sessionIndex = new SessionIndex(ctx.storage)
  await sessionIndex.ensureLoaded()

  const sessionApi = (ctx as { session?: { get?: (input: { sessionID: string }) => Promise<unknown> } }).session
  const sessionGet =
    sessionApi !== undefined && typeof sessionApi.get === "function" ? sessionApi.get.bind(sessionApi) : undefined
  const sessionMode = createModeController({
    storage: modeStorage,
    configuredMode,
    sessionIndex,
    ...(sessionGet === undefined ? {} : { sessionGet }),
    warn,
  })
  const modeOf = async (sessionID: string): Promise<PluginMode> => {
    try {
      return await sessionMode.effectiveModeFor(sessionID)
    } catch {
      return configuredMode
    }
  }

  /** Bound for the Team-note root-agent lookup (`sessionIndex` + bounded `session.get` walk). */
  const NOTE_ROOT_WALK_LIMIT = 16
  /** Bounded, fail-open `session.get` for the Team-note scope check (`timeoutMs` bounds one step). */
  const noteSessionInfo = async (
    sessionID: string,
    timeoutMs: number = DEFAULT_BOUNDED_WAIT_MS,
  ): Promise<Record<string, unknown> | undefined> => {
    if (sessionGet === undefined) return undefined
    try {
      const info = await boundedWait(Promise.resolve(sessionGet({ sessionID })), timeoutMs, "Team note session.get")
      return typeof info === "object" && info !== null ? (info as Record<string, unknown>) : undefined
    } catch {
      return undefined
    }
  }
  /**
   * Parent link of one `session.get` result: `null`/`undefined`/`""` mean "no
   * parent", a present non-string value is malformed host data and fails open.
   */
  const noteParentID = (
    info: Record<string, unknown>,
  ): { readonly kind: "none" } | { readonly kind: "malformed" } | { readonly kind: "parent"; readonly id: string } => {
    const value = info.parentID
    if (value === undefined || value === null || value === "") return { kind: "none" }
    if (typeof value !== "string") return { kind: "malformed" }
    return { kind: "parent", id: value }
  }
  /**
   * `false` only when the session's root agent is confirmed and normalizes to
   * a non-orchestrator agent (`build`/`plan` chats get no Team note; children
   * inherit their root's answer). Unknown/missing agent, a failed/timeout
   * `session.get`, malformed `parentID` data, a missing API or an unresolved
   * root fails open to `true`. The whole walk shares one bounded wait deadline.
   */
  const rootAgentAllowsTeamNote = async (sessionID: string): Promise<boolean> => {
    try {
      if (sessionGet === undefined) return true
      const deadline = Date.now() + DEFAULT_BOUNDED_WAIT_MS
      let current = sessionIndex.rootOf(sessionID)
      const seen = new Set<string>()
      let info: Record<string, unknown> | undefined
      for (let depth = 0; depth < NOTE_ROOT_WALK_LIMIT; depth += 1) {
        if (seen.has(current)) return true
        seen.add(current)
        const remaining = deadline - Date.now()
        if (remaining <= 0) return true
        info = await noteSessionInfo(current, remaining)
        if (info === undefined) return true
        const parent = noteParentID(info)
        if (parent.kind === "malformed") return true
        if (parent.kind === "none") break
        const next = sessionIndex.rootOf(parent.id)
        if (next === current || seen.has(next)) return true
        current = next
      }
      if (info === undefined) return true
      if (noteParentID(info).kind !== "none") return true
      if (typeof info.agent !== "string" || info.agent === "") return true
      const agent = normalizeAgent(info.agent)
      if (agent === undefined) return true
      return agent === "orchestrator"
    } catch {
      return true
    }
  }

  /**
   * The reference and the kit agents are mode-independent and registered once;
   * switching `light`/`team`/`full` keeps the same orchestrator and subagents
   * live and only replaces the Team/guard/tool layer.
   */
  let referenceRegistration: TransformRegistration | undefined
  let agentRegistration: TransformRegistration | undefined
  const disposeTransform = async (
    name: "agent" | "reference",
    transform: TransformRegistration | undefined,
  ): Promise<void> => {
    if (transform === undefined) return
    try {
      await boundedWait(
        Promise.resolve().then(() => transform.dispose()),
        DEFAULT_BOUNDED_WAIT_MS,
        `${name} transform dispose`,
      )
    } catch (error) {
      if (isTimeoutError(error)) {
        warn(`cannot dispose the ${name} transform: timed out after ${DEFAULT_BOUNDED_WAIT_MS} ms`)
      } else {
        warn(`cannot dispose the ${name} transform: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }
  const disposeStaticTransforms = async (): Promise<void> => {
    const agent = agentRegistration
    agentRegistration = undefined
    await disposeTransform("agent", agent)
    const reference = referenceRegistration
    referenceRegistration = undefined
    await disposeTransform("reference", reference)
  }
  const boundedCleanup = async (what: string, run: () => Promise<void> | void): Promise<void> => {
    try {
      await boundedWait(Promise.resolve().then(run), DEFAULT_BOUNDED_WAIT_MS, what)
    } catch (error) {
      if (isTimeoutError(error)) {
        warn(`${what} timed out after ${DEFAULT_BOUNDED_WAIT_MS} ms`)
        return
      }
      throw error
    }
  }
  const cleanupWithWarn = async (what: string, run: () => Promise<void> | void): Promise<void> => {
    try {
      await boundedCleanup(what, run)
    } catch (error) {
      warn(`cannot dispose ${what}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  /**
   * Register one static transform with a bounded wait: a hung host transform
   * must not hang setup. On timeout setup stays up fail-open without the
   * registration (a late registration is disposed bounded and silently); any
   * other error still fails setup and rolls back the earlier registrations.
   */
  const registerTransform = async (
    name: "agent" | "reference",
    run: () => Promise<TransformRegistration>,
  ): Promise<TransformRegistration | undefined> => {
    const pending = Promise.resolve().then(run)
    try {
      return await boundedWait(pending, DEFAULT_BOUNDED_WAIT_MS, `${name} transform registration`)
    } catch (error) {
      if (!isTimeoutError(error)) throw error
      warn(`${name} transform registration timed out after ${DEFAULT_BOUNDED_WAIT_MS} ms; ${name} is not registered`)
      void pending.then(
        (late) => {
          if (late === undefined || late === null || typeof late.dispose !== "function") return
          void boundedWait(
            Promise.resolve().then(() => late.dispose()),
            DEFAULT_BOUNDED_WAIT_MS,
            `late ${name} transform dispose`,
          ).catch(() => undefined)
        },
        () => undefined,
      )
      return undefined
    }
  }
  try {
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
    referenceRegistration = await registerTransform("reference", () =>
      ctx.reference.transform((editor) => {
        if (editor.get(REFERENCE_NAME)) return
        editor.add(REFERENCE_NAME, docsReference)
      }),
    )
    if (agents.length > 0) {
      const defaultModel = models.defaultModel
      agentRegistration = await registerTransform("agent", () =>
        ctx.agent.transform((editor) => {
          for (const agent of agents) {
            const exists = editor.get(agent.id) !== undefined
            const model = overrides.get(agent.id) ?? defaultModel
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
  } catch (error) {
    await disposeStaticTransforms()
    await journal.flush().catch(() => undefined)
    throw error
  }

  let rpcHandle: ModeRpcHandle | undefined
  let activeTeamService: TeamService | undefined

  /** Team tools whose successful call mutates the ledger and changes the board. */
  const MUTATING_TEAM_TOOLS = new Set(["team_task_create", "team_task_update", "send_message"])

  /** `true` when this Team tool call changes the ledger (reads and failure ignored). */
  function mutatesTeamBoard(name: string, input: unknown): boolean {
    if (MUTATING_TEAM_TOOLS.has(name)) return true
    if (name !== "team_mode") return false
    if (typeof input !== "object" || input === null || Array.isArray(input)) return false
    return "enabled" in input && (input as { readonly enabled?: unknown }).enabled !== undefined
  }

  /**
   * Emit one bounded `teamChanged` event through the current RPC handle.
   * No-op before the RPC is registered; a failing or hung emit is logged and
   * never breaks the caller.
   */
  const emitTeamChanged = async (sessionID: string): Promise<void> => {
    if (rpcHandle === undefined) return
    try {
      await boundedWait(rpcHandle.emitTeamChanged(sessionID), DEFAULT_BOUNDED_WAIT_MS, "teamChanged event")
    } catch (error) {
      if (isTimeoutError(error)) {
        warn(`team: teamChanged event timed out after ${DEFAULT_BOUNDED_WAIT_MS} ms`)
      } else {
        warn(`team: cannot emit the teamChanged event (${error instanceof Error ? error.message : String(error)})`)
      }
    }
  }

  /**
   * Wrap the Team tools so a `light` session gets a typed refusal even on a
   * direct call, and every successful mutating call announces a board change
   * to the Desktop Team panel (`teamChanged`): task create/update,
   * send_message and an explicit team_mode write. Read-only tools
   * and failed calls emit nothing. Results, descriptions and input schemas stay
   * unchanged; a failing or hung event emit is bounded, logged and never breaks
   * the tool.
   */
  const withTeamChangeEvents = (service: TeamService) =>
    teamToolDefinitions(service).map((definition) => ({
      ...definition,
      execute: async (
        input: unknown,
        context: { readonly sessionID: string; readonly signal?: AbortSignal },
      ): Promise<{ content: string }> => {
        if ((await modeOf(context.sessionID)) === "light") {
          return {
            content: JSON.stringify({
              ok: false,
              code: "TEAM_MODE_UNAVAILABLE",
              message: "Team is unavailable in light mode for this session; switch this session to team or full first",
            }),
          }
        }
        const result = await definition.execute(input, context)
        try {
          const parsed = JSON.parse(result.content) as { readonly ok?: unknown }
          if (parsed?.ok === true && mutatesTeamBoard(definition.name, input)) {
            await emitTeamChanged(context.sessionID)
          }
        } catch {
          // A non-JSON tool result is not a board change; return it unchanged.
        }
        return result
      },
    }))

  /**
   * Register the one static superset layer of this location: per-request tool
   * visibility, protocol/write guards, the always-on Team service, the session
   * budget and all core+Team tools. Nothing is replaced on a mode switch; the
   * cleanup disposes every registration in reverse order.
   */
  async function startLayer(): Promise<Plugin.Cleanup> {
    let protocolGuard: Awaited<ReturnType<typeof createProtocolGuard>> | undefined
    let writeGuard: Awaited<ReturnType<typeof createWriteGuard>> | undefined
    let teamService: TeamService | undefined
    let sessionBudget: Awaited<ReturnType<typeof createSessionBudget>> | undefined
    let toolsCleanup: Plugin.Cleanup | undefined
    let visibilityHook: { dispose: () => Promise<void> | void } | undefined
    let cleaned = false

    /**
     * Team stays enabled unless the service is explicitly unavailable
     * (`available === false` -> no Team tools -> no note) or the root ledger
     * says disabled. A missing/failing/timed-out service or read fails open to
     * `true` so the note is still delivered.
     */
    const teamNoteEnabled = async (sessionID: string): Promise<boolean> => {
      const service = teamService
      if (service === undefined) return true
      if (!service.available) return false
      try {
        return await boundedWait(service.isEnabledFor(sessionID), DEFAULT_BOUNDED_WAIT_MS, "Team note enabled check")
      } catch {
        return true
      }
    }

    const cleanup = async (): Promise<void> => {
      if (cleaned) return
      cleaned = true
      const step = async (what: string, run: (() => Promise<void> | void) | undefined): Promise<void> => {
        if (run === undefined) return
        try {
          await run()
        } catch (error) {
          warn(`cannot dispose ${what}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      await step("tool transform", toolsCleanup)
      await step(
        "team service",
        teamService === undefined
          ? undefined
          : async () => {
              if (activeTeamService === teamService) activeTeamService = undefined
              await teamService?.cleanup()
            },
      )
      await step("session guard", sessionBudget === undefined ? undefined : () => sessionBudget?.cleanup())
      await step("write guard", writeGuard === undefined ? undefined : () => writeGuard?.cleanup())
      await step("protocol guard", protocolGuard === undefined ? undefined : () => protocolGuard?.cleanup())
      await step("tool visibility hook", visibilityHook === undefined ? undefined : () => visibilityHook?.dispose())
    }

    try {
      // Register tool filtering BEFORE session-budget's context hook so token
      // estimates and notes see the tools the model will actually receive.
      const sessionHooks = (ctx as { session?: { hook?: unknown } }).session
      if (sessionHooks !== undefined && typeof sessionHooks.hook === "function") {
        try {
          const hook = sessionHooks.hook as (
            name: string,
            callback: (input: unknown) => Promise<void> | void,
          ) => Promise<{ dispose: () => Promise<void> | void }>
          visibilityHook = await hook.call(sessionHooks, "context", async (input: unknown) => {
            try {
              const payload = input as { readonly sessionID?: unknown; tools?: unknown } | null | undefined
              if (payload === null || payload === undefined) return
              if (typeof payload.sessionID !== "string" || payload.sessionID === "") return
              const mode = await modeOf(payload.sessionID)
              hideTeamToolsForMode(payload.tools, mode)
              if (mode !== "light") {
                // Cached system part on the normal path (fail-open transient
                // tail on legacy/frozen hosts); skipped when Team is disabled
                // or the root agent is a confirmed non-orchestrator agent.
                const [enabled, rootAllows] = await Promise.all([
                  teamNoteEnabled(payload.sessionID),
                  rootAgentAllowsTeamNote(payload.sessionID),
                ])
                if (!enabled || !rootAllows) return
                const note = teamProtocolNote(locale, mode)
                if (note !== undefined) appendSystemNote(payload, note)
              }
            } catch {
              // Fail-open: a visibility failure must not break the request.
            }
          })
        } catch (error) {
          warn(
            `tool visibility: cannot register the session context hook (${error instanceof Error ? error.message : String(error)}); Team tools are hidden only by execute-time refusal`,
          )
        }
      } else {
        warn(
          "tool visibility: this host exposes no session context hook; Team tools are hidden only by execute-time refusal",
        )
      }
      const baseProtocol = protocolGuardConfig()
      protocolGuard = await createProtocolGuard(ctx, baseProtocol, locale, warn, { journal, modeOf })
      writeGuard = await createWriteGuard(ctx, {
        locationDirectory: String(ctx.location.directory),
        warn,
        modeOf,
        onEvaluate: protocolGuard.recordWrite,
      })
      const nextTeamService = await createTeamService(ctx, {
        sessionIndex,
        config: teamConfig,
        warn,
        modeOf,
        requireEvidenceFor: async (rootID) => explicitRequireEvidence ?? (await modeOf(rootID)) === "full",
        onActivityChange: (sessionID) => {
          // Fire-and-forget: activity events must never block or fail
          // session execution; emitTeamChanged bounds and logs failures.
          void emitTeamChanged(sessionID)
        },
      })
      teamService = nextTeamService
      activeTeamService = nextTeamService
      const nextSessionBudget = await createSessionBudget(ctx, sessionBudgetConfig(), locale, warn, {
        journal,
        costPolicy,
        tree: sessionIndex,
      })
      sessionBudget = nextSessionBudget
      toolsCleanup = await registerAuditTools(ctx, {
        sessionBudget: nextSessionBudget,
        journal,
        protocolGuard,
        warn,
        sessionIndex,
        teamTools: withTeamChangeEvents(nextTeamService),
        onSessionEvent: (event) => {
          // A new parent link can re-root existing sessions (cached roots of
          // the child and its descendants may be stale), so clear all cached
          // roots/overrides; a deleted session drops only its own caches.
          if (event.type === "session.created" && event.parentID !== undefined) sessionMode.invalidate()
          else if (event.type === "session.deleted") sessionMode.forget(event.sessionID)
          else sessionMode.invalidate(event.sessionID)
        },
      })
      return cleanup
    } catch (error) {
      await cleanup()
      throw error
    }
  }

  let commandsCleanup: Plugin.Cleanup | undefined
  let layerCleanup: Plugin.Cleanup | undefined

  try {
    layerCleanup = await startLayer()
    rpcHandle = await registerModeRpc(ctx, sessionMode, warn, {
      getTeamBoard: (sessionID, signal) => buildTeamBoard(activeTeamService, sessionID, signal, modeOf),
    })
    sessionMode.setOnChange(async (state) => {
      if (rpcHandle === undefined) return
      try {
        await rpcHandle.emitChanged(state)
      } catch (error) {
        warn(`plugin mode: cannot emit the changed event (${error instanceof Error ? error.message : String(error)})`)
      }
    })
    commandsCleanup = await registerKitCommands(ctx, locale, journal, { modeController: sessionMode })
  } catch (error) {
    if (commandsCleanup !== undefined) {
      await cleanupWithWarn("commands cleanup", commandsCleanup)
    }
    if (rpcHandle !== undefined) {
      await cleanupWithWarn("mode RPC cleanup", rpcHandle.cleanup)
    }
    try {
      await sessionMode.dispose()
    } catch {
      // controller cleanup reports its own failures
    }
    if (layerCleanup !== undefined) {
      await cleanupWithWarn("mode layer cleanup", layerCleanup)
    }
    await disposeStaticTransforms()
    await journal.flush().catch(() => undefined)
    throw error
  }

  let disposed = false
  return async () => {
    if (disposed) return
    disposed = true
    let firstError: unknown
    const attempt = async (run: () => Promise<void> | void): Promise<void> => {
      try {
        await run()
      } catch (error) {
        if (firstError === undefined) firstError = error
      }
    }
    // Reverse registration order: commands, mode RPC, mode store, static layer
    // (tools, team, session guard, write/protocol guards, visibility), static
    // transforms (agent, reference), then the journal.
    await attempt(async () => {
      if (commandsCleanup !== undefined) await boundedCleanup("commands cleanup", commandsCleanup)
    })
    await attempt(async () => {
      if (rpcHandle !== undefined) await cleanupWithWarn("mode RPC cleanup", rpcHandle.cleanup)
    })
    await attempt(async () => {
      await sessionMode.dispose()
    })
    await attempt(async () => {
      if (layerCleanup !== undefined) await boundedCleanup("mode layer cleanup", layerCleanup)
    })
    await attempt(disposeStaticTransforms)
    await attempt(async () => {
      await journal.flush()
    })
    if (firstError !== undefined) throw firstError
  }
}

export default { id: PLUGIN_ID, setup } satisfies Plugin.Plugin
