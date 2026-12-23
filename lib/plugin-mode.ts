/**
 * plugin-mode — operating modes of the plugin, their per-session-root storage
 * and the pure helpers shared by `/uni`, the mode RPC and the Desktop GUI part.
 *
 * `options.mode` stays the configured default for every new root session; an
 * explicit `/uni` (or Desktop UI/RPC) choice is stored under the root session
 * id and inherited by its descendants. Legacy per-location v1 keys are ignored
 * on purpose (the mode is no longer a workspace setting).
 */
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
  /** Session the state was requested for (its root owns the stored override). */
  readonly sessionID: string
  /** Root session that owns the stored override (`sessionID` itself for a root). */
  readonly rootID: string
}

/** Plugin storage prefix; the root session id is appended as one encoded segment. */
export const MODE_STORAGE_KEY_PREFIX = "orchestrator.uni/plugin-mode/v2/session/"

/** Legacy per-directory prefix; read nowhere and kept only for diagnostics/tests. */
export const LEGACY_MODE_STORAGE_KEY_PREFIX = "orchestrator.uni/plugin-mode/v1/"

/** Stored override record; `version` lets a future shape be rejected instead of misread. */
export interface StoredModeRecord {
  readonly version: 2
  readonly mode: PluginMode
}

/**
 * Minimal storage surface needed to read/write/clear the persisted mode choice.
 * Reads fail open without `get`; setting an override requires `set` and
 * clearing an existing override requires `remove` (both fail closed on partial
 * storage); `resetMode` without an override is a no-op even without `remove`.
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

/** Longest accepted session id for a per-session mode key. */
export const MODE_SESSION_ID_MAX_LENGTH = 512

/** Validation message for a session-mode id, or `undefined` when valid. */
export function modeSessionIDError(sessionID: unknown): string | undefined {
  if (typeof sessionID !== "string" || sessionID.trim() === "") return "sessionID must be a non-empty string"
  if (sessionID.length > MODE_SESSION_ID_MAX_LENGTH) {
    return `sessionID must be at most ${MODE_SESSION_ID_MAX_LENGTH} characters`
  }
  return undefined
}

/** Storage key of the persisted mode override for one root session. */
export function sessionModeStorageKey(sessionID: string): string {
  return `${MODE_STORAGE_KEY_PREFIX}${encodeStorageKeySegment(sessionID)}`
}

/** Storage document written by an explicit mode selection. */
export function storedModeRecord(mode: PluginMode): StoredModeRecord {
  return { version: 2, mode }
}

/** Decode a stored record; `undefined` for anything that is not `{version:2, mode}`. */
export function parseStoredModeRecord(raw: unknown): PluginMode | undefined {
  const record = asRecord(raw)
  if (record === undefined || record.version !== 2) return undefined
  return parsePluginMode(record.mode)
}

/** Outcome of reading the persisted override of one root session. */
export type StoredModeReadResult =
  | { readonly status: "found"; readonly mode: PluginMode }
  | { readonly status: "miss" }
  | { readonly status: "invalid" }
  | { readonly status: "error"; readonly message: string }

/**
 * Read the persisted override for one root session as a tagged result so
 * callers can tell a confirmed miss from an invalid document or a failed read.
 * Only `found`/`miss` are safe to cache; `error` (and `invalid`) must not be
 * cached forever — a later read retries. Legacy v1 keys are never consulted.
 */
export async function readStoredSessionModeResult(
  storage: ModeStorage | undefined,
  sessionID: string,
  warn: (message: string) => void = defaultWarn,
  timeoutMs: number = DEFAULT_BOUNDED_WAIT_MS,
): Promise<StoredModeReadResult> {
  if (storage === undefined || typeof storage.get !== "function") return { status: "miss" }
  const key = sessionModeStorageKey(sessionID)
  try {
    const raw = await boundedWait(Promise.resolve(storage.get(key)), timeoutMs, "plugin mode read")
    if (raw === undefined || raw === null) return { status: "miss" }
    const mode = parseStoredModeRecord(raw)
    if (mode === undefined) {
      warn(`plugin mode: stored value for session ${JSON.stringify(sessionID)} is invalid, ignored`)
      return { status: "invalid" }
    }
    return { status: "found", mode }
  } catch (error) {
    return { status: "error", message: errorMessage(error) }
  }
}

/**
 * Read the persisted override for one root session. Storage failures, timeouts
 * and malformed documents are treated as "no override" so reads stay fail-open
 * and `options.mode` applies. Legacy v1 per-directory keys are never consulted.
 */
export async function readStoredSessionMode(
  storage: ModeStorage | undefined,
  sessionID: string,
  warn: (message: string) => void = defaultWarn,
  timeoutMs: number = DEFAULT_BOUNDED_WAIT_MS,
): Promise<PluginMode | undefined> {
  const result = await readStoredSessionModeResult(storage, sessionID, warn, timeoutMs)
  if (result.status === "error") {
    warn(`plugin mode: cannot read the stored mode (${result.message}); using options.mode`)
  }
  return result.status === "found" ? result.mode : undefined
}
