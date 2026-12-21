/**
 * plugin-options — the top-level option keys the kit reads and the unknown-key
 * warning.
 *
 * Every section is parsed by its own module (`locale`/`model`/`agents`/
 * `costPolicy` here, `sessionGuard`/`toolOutputGuard`/`auditBudget`/`costGuard`
 * in `session-budget`, `sessionJournal` in `event-journal`, `protocolGuard` in
 * `protocol-guard`). A misspelled key used to be silent: the section was simply
 * absent and its defaults applied, so `sessionGaurd` looked configured while the
 * guard ran with defaults. Setup now reports every unknown top-level key once;
 * it never fails and never changes the defaults of the known keys.
 */
import { asRecord } from "./util"

/** Top-level keys the kit reads from the plugin entry options. */
export interface PluginOptions {
  readonly mode?: unknown
  readonly locale?: unknown
  readonly model?: unknown
  readonly agents?: unknown
  readonly costPolicy?: unknown
  readonly sessionGuard?: unknown
  readonly toolOutputGuard?: unknown
  readonly auditBudget?: unknown
  readonly costGuard?: unknown
  readonly sessionJournal?: unknown
  readonly protocolGuard?: unknown
  readonly team?: unknown
}

/** Runtime list of the keys in `PluginOptions`, in documentation order. */
export const KNOWN_PLUGIN_OPTIONS = [
  "mode",
  "locale",
  "model",
  "agents",
  "costPolicy",
  "sessionGuard",
  "toolOutputGuard",
  "auditBudget",
  "costGuard",
  "sessionJournal",
  "protocolGuard",
  "team",
] as const satisfies readonly (keyof PluginOptions)[]

const KNOWN: ReadonlySet<string> = new Set(KNOWN_PLUGIN_OPTIONS)

/**
 * Report each unknown top-level key once as
 * `options.<key>: unknown plugin option, ignored`. A non-object (including
 * `null` and an array) is not an options record: it is ignored without a
 * warning, like every parser treats it.
 */
export function warnUnknownPluginOptions(options: unknown, warn: (message: string) => void): void {
  const root = asRecord(options)
  if (root === undefined) return
  for (const key of Object.keys(root)) {
    if (KNOWN.has(key)) continue
    warn(`options.${key}: unknown plugin option, ignored`)
  }
}
