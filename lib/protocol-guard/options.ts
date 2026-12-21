/**
 * protocol-guard/options — option schema, constants, warning texts and the
 * agent-id normalizer of the protocol guard.
 */
import { safeJson } from "../session-budget"
import { asRecord } from "../util"

export type ProtocolLocale = "ru" | "en"

/** Loop classes of one root session. */
export type LoopKind = "none" | "audit" | "audit+fix"

/** `options.protocolGuard`; every field has a documented default. */
export interface ProtocolGuardConfig {
  readonly enabled: boolean
  readonly requirePair: boolean
  readonly artifactWarnings: boolean
  readonly maxArtifactEntries: number
}

export const DEFAULT_PROTOCOL_GUARD: ProtocolGuardConfig = {
  enabled: true,
  requirePair: true,
  artifactWarnings: true,
  maxArtifactEntries: 500,
}

/** Hard ceiling for `options.protocolGuard.maxArtifactEntries`. */
export const MAX_ARTIFACT_ENTRIES = 10_000

/**
 * In-memory bounds of the guard's maps. A long-lived server sees every session
 * it ever met; without a cap the maps (`sessions`, `writes`, `roots`, the
 * artifact cache) would grow with the server's lifetime. The counters below are
 * generous compared with a real audit run and are reported by `diagnostics()`.
 */
export const MAX_TRACKED_SESSIONS = 20_000
export const MAX_WRITE_SESSIONS = 20_000
export const MAX_ROOT_STATES = 2_000
export const MAX_ARTIFACT_CACHE_ENTRIES = 128

/** Metadata key the snapshot is stored under. */
export const PROTOCOL_METADATA_KEY = "orchestrator.uni"

/** Warning sink of the guard (`[orchestrator.uni] …` in the plugin entry). */
export type Warn = (message: string) => void

/** Short TTL of the artifact scan cache (one root terminal → its next context reuse). */
export const DEFAULT_ARTIFACT_CACHE_TTL_MS = 1000

/**
 * Normalize an agent id: the kit's legacy `audit-` prefix and the historical
 * `-d` suffix are stripped before comparison (the old auditor ids map back to
 * `empiric`/`invariant`).
 */
export function normalizeAgent(value: unknown): string | undefined {
  if (typeof value !== "string" || value === "") return undefined
  return value.replace(/^audit-/, "").replace(/-d$/, "")
}

function booleanOption(value: unknown, fallback: boolean, where: string, warn: Warn): boolean {
  if (value === undefined) return fallback
  if (typeof value !== "boolean") {
    warn(`${where}: expected a boolean, got ${safeJson(value)}, using ${fallback}`)
    return fallback
  }
  return value
}

function entriesOption(value: unknown, warn: Warn): number {
  if (value === undefined) return DEFAULT_PROTOCOL_GUARD.maxArtifactEntries
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) {
    warn(
      `options.protocolGuard.maxArtifactEntries: expected a number >= 1, using ${DEFAULT_PROTOCOL_GUARD.maxArtifactEntries}`,
    )
    return DEFAULT_PROTOCOL_GUARD.maxArtifactEntries
  }
  return Math.min(MAX_ARTIFACT_ENTRIES, Math.floor(value))
}

/**
 * Parse `options.protocolGuard` by the same rule as `readSessionJournalOptions`:
 * a bad field is reported and replaced by its default, setup never fails.
 */
export function readProtocolGuardOptions(options: unknown, warn: Warn): ProtocolGuardConfig {
  const root = asRecord(options)
  const raw = root?.protocolGuard
  const guard = asRecord(raw)
  if (raw !== undefined && guard === undefined) {
    warn("options.protocolGuard: expected an object, ignored")
  }
  return {
    enabled: booleanOption(guard?.enabled, DEFAULT_PROTOCOL_GUARD.enabled, "options.protocolGuard.enabled", warn),
    requirePair: booleanOption(
      guard?.requirePair,
      DEFAULT_PROTOCOL_GUARD.requirePair,
      "options.protocolGuard.requirePair",
      warn,
    ),
    artifactWarnings: booleanOption(
      guard?.artifactWarnings,
      DEFAULT_PROTOCOL_GUARD.artifactWarnings,
      "options.protocolGuard.artifactWarnings",
      warn,
    ),
    maxArtifactEntries: entriesOption(guard?.maxArtifactEntries, warn),
  }
}

/** One short warning per condition; no paths, file names or user text. */
export function loopWarningText(locale: ProtocolLocale, writes: number): string {
  return locale === "ru"
    ? `Протокол: ${writes} правк(и) вне аудит/артефактных путей без полного цикла (empiric+invariant, затем fix-runner). Проведите обоих аудиторов и закройте находки через fix-runner.`
    : `Protocol: ${writes} edit(s) ran outside audit/artifact paths without the full loop (empiric+invariant, then fix-runner). Run both auditors and close findings with fix-runner.`
}

export function artifactWarningText(locale: ProtocolLocale): string {
  return locale === "ru"
    ? "Протокол: для среза нет артефакта handoff/state и нет отчёта. Закройте срез handoff-артефактом и отчётом."
    : "Protocol: no handoff/state artifact and no report found for this slice. Close it with a handoff and a report."
}
