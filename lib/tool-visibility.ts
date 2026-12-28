/**
 * Per-request Team tool visibility.
 *
 * The location tool registry always contains the full superset (core + Team),
 * because `tool.transform` is location-scoped. In the `session.context` hook a
 * `light` session hides Team tools from the model request by deleting their
 * keys from the mutable `input.tools` record; the host builds the provider
 * tool list from that record after the hook runs. Hosts in code mode may not
 * list this plugin's `orch_uni.*` tools in that record (models reach them
 * through the code-mode catalog), so the hide pass is a no-op there; the
 * execute-time refusal `TEAM_MODE_UNAVAILABLE` remains the enforced boundary.
 */
import type { PluginMode } from "./plugin-mode"
import { TEAM_TOOL_NAMES } from "./team/tools"

const TEAM_TOOL_SET: ReadonlySet<string> = new Set(TEAM_TOOL_NAMES)

/**
 * Prefixes of this plugin's own tool namespace: the harness registers
 * `orch_uni.<name>`, the flat compatibility form is `orch_uni_<name>`, and
 * prompts/references name the canonical call `tools.orch_uni.<name>`. Only
 * these prefixes plus exact Team tool names match — a foreign tool that merely
 * shares a Team tool's suffix (`vendor.send_message`, `foo_interrupt_agent`) is
 * never hidden.
 */
const OWN_NAMESPACE_PREFIXES = ["orch_uni.", "orch_uni_", "tools.orch_uni.", "tools.orch_uni_"] as const

/** Match a Team tool by exact name or by this plugin's own namespace prefix. */
export function isTeamToolName(name: string): boolean {
  if (TEAM_TOOL_SET.has(name)) return true
  for (const prefix of OWN_NAMESPACE_PREFIXES) {
    if (name.startsWith(prefix) && TEAM_TOOL_SET.has(name.slice(prefix.length))) return true
  }
  return false
}

/**
 * Delete Team tools from a mutable `session.context` tools record when the
 * session is in `light` mode. Returns the number of removed entries; non-light
 * modes and malformed payloads are left untouched.
 */
export function hideTeamToolsForMode(tools: unknown, mode: PluginMode): number {
  if (mode !== "light" || typeof tools !== "object" || tools === null || Array.isArray(tools)) return 0
  const record = tools as Record<string, unknown>
  let removed = 0
  for (const name of Object.keys(record)) {
    if (!isTeamToolName(name)) continue
    delete record[name]
    removed += 1
  }
  return removed
}
