/**
 * plugin-mode — operating modes of the plugin, their per-location storage and
 * the pure helpers shared by `/uni`, the mode RPC and the Desktop GUI part.
 *
 * `options.mode` stays the configured default; an explicit `/uni` (or Desktop
 * UI/RPC) choice is stored per location under one plugin-storage key so two
 * workspaces on the same OpenCode server can run different modes and the eval
 * and live-smoke temporary projects keep their configured mode.
 */
import path from "node:path"
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS } from "./bounded"
import { safeJson } from "./session-budget-options"
import { encodeStorageKeySegment } from "./storage-keys"
import { asRecord, errorMessage } from "./util"

/** Plugin operating mode: `light` = orchestrator kit; `team` = +Team core; `full` = +guards and evidence gate. */
export type PluginMode = "full" | "light" | "team"

/** Every mode in display order (light → team → full). */
export const PLUGIN_MODES = ["light", "team", "full"] as const

/** Default mode: orchestrator kit without Team/guards; `"team"` adds Team, `"full"` adds guards/evidence. */
export const DEFAULT_PLUGIN_MODE: PluginMode = "light"

/** Where the effective mode came from: the plugin options or a persisted explicit choice. */
export type ModeSource = "config" | "stored"

/** Effective mode state returned by `/uni`, the mode RPC and its `changed` event. */
export interface ModeState {
  readonly mode: PluginMode
  readonly source: ModeSource
  readonly configuredMode: PluginMode
}

/** Plugin storage prefix; the normalized location directory is appended as one encoded segment. */
export const MODE_STORAGE_KEY_PREFIX = "orchestrator.uni/plugin-mode/v1/"

/** Stored override record; `version` lets a future shape be rejected instead of misread. */
export interface StoredModeRecord {
  readonly version: 1
  readonly mode: PluginMode
}

/**
 * Minimal storage surface needed to read/write/clear the persisted mode choice.
 * Reads fail open without `get`; `setMode` requires both `set` and `remove`
 * (fail-closed on partial storage) and clearing an existing override
 * (`resetMode`) requires `remove` (fail-closed too); `resetMode` without an
 * override is a no-op even without `remove`.
 */
export interface ModeStorage {
  readonly get?: (key: string) => Promise<unknown> | unknown
  readonly set?: (key: string, value: StoredModeRecord) => Promise<void> | void
  readonly remove?: (key: string) => Promise<void> | void
}

function defaultWarn(message: string): void {
  console.warn(`[orchestrator.uni] ${message}`)
}

/** Parse one mode value strictly (trimmed, lowercased); `undefined` for anything else. */
export function parsePluginMode(value: unknown): PluginMode | undefined {
  if (typeof value !== "string") return undefined
  const normalized = value.trim().toLowerCase()
  return normalized === "full" || normalized === "light" || normalized === "team" ? normalized : undefined
}

/**
 * `options.mode`, case-insensitive and trimmed; absent means `"light"`, and an
 * invalid value is reported and falls back to `"light"`.
 */
export function readModeOptions(options: unknown, warn: (message: string) => void = defaultWarn): PluginMode {
  const raw = asRecord(options)?.mode
  if (raw === undefined) return DEFAULT_PLUGIN_MODE
  const parsed = parsePluginMode(raw)
  if (parsed !== undefined) return parsed
  warn(`options.mode: expected "full"|"team"|"light", got ${safeJson(raw)}, using "${DEFAULT_PLUGIN_MODE}"`)
  return DEFAULT_PLUGIN_MODE
}

/** Normalize a workspace directory for the per-location storage key (Windows paths are case-insensitive). */
export function normalizeModeDirectory(directory: string): string {
  const resolved = path.resolve(directory)
  return process.platform === "win32" ? resolved.toLowerCase() : resolved
}

/** Storage key of the persisted mode override for one location directory. */
export function modeStorageKey(directory: string): string {
  return `${MODE_STORAGE_KEY_PREFIX}${encodeStorageKeySegment(normalizeModeDirectory(directory))}`
}

/** Storage document written by an explicit mode selection. */
export function storedModeRecord(mode: PluginMode): StoredModeRecord {
  return { version: 1, mode }
}

/** Decode a stored record; `undefined` for anything that is not `{version:1, mode}`. */
export function parseStoredModeRecord(raw: unknown): PluginMode | undefined {
  const record = asRecord(raw)
  if (record === undefined || record.version !== 1) return undefined
  return parsePluginMode(record.mode)
}

/**
 * Read the persisted override for one location. Storage failures, timeouts and
 * malformed documents are reported once and treated as "no override" so setup
 * stays fail-open and `options.mode` applies.
 */
export async function readStoredPluginMode(
  storage: ModeStorage | undefined,
  directory: string,
  warn: (message: string) => void = defaultWarn,
  timeoutMs: number = DEFAULT_BOUNDED_WAIT_MS,
): Promise<PluginMode | undefined> {
  if (storage === undefined || typeof storage.get !== "function") return undefined
  const key = modeStorageKey(directory)
  try {
    const raw = await boundedWait(Promise.resolve(storage.get(key)), timeoutMs, "plugin mode read")
    if (raw === undefined || raw === null) return undefined
    const mode = parseStoredModeRecord(raw)
    if (mode === undefined) {
      warn(`plugin mode: stored value for ${JSON.stringify(normalizeModeDirectory(directory))} is invalid, ignored`)
    }
    return mode
  } catch (error) {
    warn(`plugin mode: cannot read the stored mode (${errorMessage(error)}); using options.mode`)
    return undefined
  }
}
