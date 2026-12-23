/**
 * Per-request Team tool visibility.
 *
 * The location tool registry always contains the full superset (core + Team),
 * because `tool.transform` is location-scoped. In the `session.context` hook a
 * `light` session hides Team tools from the model request by deleting their
 * keys from the mutable `input.tools` record; the host builds the provider
 * tool list from that record after the hook runs.
 */
import type { PluginMode } from "./plugin-mode"
import { TEAM_TOOL_NAMES } from "./team/tools"

const TEAM_TOOL_SET: ReadonlySet<string> = new Set(TEAM_TOOL_NAMES)

/**
 * Match a Team tool by exact name or by a namespace suffix (`.name` or
 * `_name`), covering both the harness's `orch_uni.team_mode` and hosts that
 * flatten the namespace with an underscore / another prefix.
 */
export function isTeamToolName(name: string): boolean {
  if (TEAM_TOOL_SET.has(name)) return true
  const dot = name.lastIndexOf(".")
  if (dot >= 0 && TEAM_TOOL_SET.has(name.slice(dot + 1))) return true
  for (const tool of TEAM_TOOL_NAMES) {
    if (name.endsWith(`_${tool}`)) return true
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
