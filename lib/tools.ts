/**
 * tools — registration of the kit's deterministic, read-only audit tools.
 *
 * `registerAuditTools(ctx)` publishes five core tools in the `orch_uni`
 * namespace (canonical calls `tools.orch_uni.validate_report`,
 * `tools.orch_uni.context_lint`, `tools.orch_uni.snapshot`,
 * `tools.orch_uni.sessions`, `tools.orch_uni.session_stats`), a sixth
 * discovery tool `tools.orch_uni.list_tools`, and one flat compatibility alias
 * `orch_uni_validate_report`. The alias exists only because older prompts and
 * docs named the validator as `orch_uni_validate_report`; its live-host
 * registration is `not_verified` (the unit harness registers it, the packaged
 * host has not been observed), so every prompt uses the canonical dot form.
 *
 * - `validate_report` — extract the SGR JSON block of an agent report, resolve
 *   its schema, validate it and report prompt-level warnings;
 * - `context_lint` — deterministic, read-only checks for AGENTS.md/SPEC.md/CLAUDE.md:
 *   budget, vague phrases, duplicates, broken relative links, placeholders,
 *   dates in the first lines, required sections;
 * - `snapshot` — deterministic revision of a directory tree (per-file sha256 +
 *   aggregate hash) for "the state the verdict was fixed on";
 * - `sessions` — child sessions of a session (agent, model, cost, tokens, time),
 *   read through the plugin's session API only;
 * - `session_stats` — the session-protocol counters and limits of one session,
 *   including the hard-stop mode, blocked-call counter, estimate partiality,
 *   persisted cross-instance counters and the persisted protocol journal;
 * - `list_tools` — the canonical call of every tool and, for
 *   `validate_report`, the schema ids with minimal examples.
 *
 * Every tool answers with a JSON text body. Failures are typed (`E_*`) codes in
 * the body rather than thrown tool errors, so an agent can branch on the code.
 * All are read-only: they never write to the workspace or the config; the only
 * state kept is the plugin-scoped session index (`sessions`) and the protocol
 * journal read by `session_stats`, both in `ctx.storage` (see the notes below).
 * `validate_report` and `snapshot` are confined to the location directory by
 * default (`E_OUT_OF_ROOT`); `allowOutside: true` is the explicit per-call
 * opt-out, and `validate_report` also caps the report file (`max_bytes`, 2 MB).
 */
import { open, readdir, readFile, realpath } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import type { Plugin } from "@opencode/plugin"
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
import { lintContext } from "./context-lint"
import type { EventJournal, JournalSnapshot } from "./event-journal"
import type { ProtocolGuardReport } from "./protocol-guard"
import { checkReport, type JsonSchemaNode, type ValidationCode } from "./report-schema"
import {
  asyncIteratorOf,
  closeIteratorQuietly,
  compactionLimitReached,
  type SessionBudgetReport,
  type SessionSlice,
} from "./session-budget"
import { DEFAULT_EXCLUDE, DEFAULT_LIMITS, isSnapshotFailure, snapshotTree } from "./snapshot"
import { withStorageLock } from "./storage-lock"
import type { TeamToolDefinition } from "./team/tool-types"
import { addSaturated, asRecord, errorMessage, isPathInside } from "./util"

/** Tool namespace; canonical calls are `tools.orch_uni.<name>`. */
export const TOOL_NAMESPACE = "orch_uni"

/** Names inside the namespace, in registration order. */
export const TOOL_NAMES: readonly string[] = [
  "validate_report",
  "context_lint",
  "snapshot",
  "sessions",
  "session_stats",
  "list_tools",
]

/** Canonical tool ids as a model addresses them through the tool API. */
export const TOOL_IDS: readonly string[] = TOOL_NAMES.map((name) => `${TOOL_NAMESPACE}.${name}`)

/**
 * The only flat compatibility alias: older prompts named the validator
 * `orch_uni_validate_report`. It is registered a second time without a
 * namespace; `not_verified` on a live host (the unit harness covers it).
 */
export const COMPATIBILITY_VALIDATE_REPORT = "orch_uni_validate_report"

/** Flat alias → the canonical name it mirrors. */
export const COMPATIBILITY_ALIASES: Readonly<Record<string, string>> = {
  [COMPATIBILITY_VALIDATE_REPORT]: "validate_report",
}

/** Every effective id a model may see: canonical dot names plus the one alias. */
export const TOOL_EFFECTIVE_IDS: readonly string[] = [...TOOL_IDS, COMPATIBILITY_VALIDATE_REPORT]

/** Directory holding the shipped report schemas (`schemas/*.json`). */
export const SCHEMAS_DIRECTORY = fileURLToPath(new URL("../schemas/", import.meta.url))

/** Storage key of the plugin-scoped session index. */
export const SESSION_INDEX_KEY = "session-index/v1"

const SESSIONS_PAGE_SIZE = 200
const SESSIONS_MAX_PAGES = 50

/** `{ id, schema, example? }` document shipped in `schemas/*.json`. */
interface SchemaDocument {
  readonly id: string
  readonly schema: JsonSchemaNode
  readonly example?: unknown
}

/** One loaded schema: the validator node and its optional minimal example. */
export interface SchemaEntry {
  readonly schema: JsonSchemaNode
  readonly example?: unknown
}

/** Bound on the optional counter load before `session_stats` reports (fail-open). */
const SESSION_STATE_LOAD_TIMEOUT_MS = 500

/**
 * Ask the session guard to load stored counters before reporting. A missing
 * method or a hung storage read leaves the in-memory view; it never fails the
 * tool. A bound that expires answers `false`, so `session_stats` can add
 * `partial: true` + `timeouts: ["session.load"]` instead of presenting zero
 * counters as a complete answer.
 */
async function ensureSessionLoaded(budget: SessionBudgetReport, sessionID: string): Promise<boolean> {
  if (budget.ensureLoaded === undefined) return true
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      budget.ensureLoaded(sessionID).then(
        () => true,
        () => true,
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), SESSION_STATE_LOAD_TIMEOUT_MS)
        ;(timer as { unref?: () => void }).unref?.()
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Typed failure of the schema registry (`schemas/*.json`): an unreadable
 * directory, an unreadable file, malformed JSON or a document of the wrong
 * shape. `loadSchemas` throws it on purpose — otherwise the plugin would
 * validate against a silently smaller registry — and the `validate_report`
 * executor converts it into an `E_SCHEMA_IO` refusal, so a caller always gets a
 * structured code plus the directory/file instead of a raw IO/parse exception.
 */
export class SchemaIoError extends Error {
  readonly code = "E_SCHEMA_IO"
  readonly directory: string
  readonly file: string | undefined

  constructor(message: string, directory: string, file?: string) {
    super(message)
    this.name = "SchemaIoError"
    this.directory = directory
    this.file = file
  }
}

/**
 * Read every `schemas/*.json` file into an id → `{schema, example}` map. Files
 * are read in sorted order; a malformed document throws a `SchemaIoError`
 * (fail-closed, typed). The example is optional at the loader level and checked
 * by the test suite (every shipped example must validate against its schema).
 */
export async function loadSchemaRegistry(directory: string = SCHEMAS_DIRECTORY): Promise<Map<string, SchemaEntry>> {
  let names: string[]
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    names = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name)
      .sort()
  } catch (error) {
    throw new SchemaIoError(`cannot read schemas directory ${directory}: ${errorMessage(error)}`, directory)
  }
  const schemas = new Map<string, SchemaEntry>()
  for (const file of names) {
    const absolute = path.join(directory, file)
    let source: string
    try {
      source = await readFile(absolute, "utf8")
    } catch (error) {
      throw new SchemaIoError(`cannot read schemas/${file} (${absolute}): ${errorMessage(error)}`, directory, absolute)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(source)
    } catch (error) {
      throw new SchemaIoError(
        `schemas/${file} (${absolute}) is not valid JSON: ${errorMessage(error)}`,
        directory,
        absolute,
      )
    }
    const document = asRecord(parsed) as Partial<SchemaDocument> | undefined
    const id = document?.id
    const schema = document?.schema
    if (typeof id !== "string" || typeof schema !== "object" || schema === null) {
      throw new SchemaIoError(
        `schemas/${file} (${absolute}): expected { id: string, schema: object, example?: any }`,
        directory,
        absolute,
      )
    }
    schemas.set(id, {
      schema: schema as JsonSchemaNode,
      ...(document?.example === undefined ? {} : { example: document.example }),
    })
  }
  return schemas
}

/** Validator-facing view of the registry; the examples stay in `loadSchemaRegistry`. */
export async function loadSchemas(directory: string = SCHEMAS_DIRECTORY): Promise<Map<string, JsonSchemaNode>> {
  const registry = await loadSchemaRegistry(directory)
  return new Map([...registry].map(([id, entry]) => [id, entry.schema]))
}

function json(value: unknown): { content: string } {
  return { content: JSON.stringify(value) }
}

function failure(code: string, message: string, extra: Record<string, unknown> = {}): { content: string } {
  return json({ ok: false, code, message, ...extra })
}

/**
 * `session.get` failures that mean the session is genuinely absent.
 *
 * A live host may throw with an empty message but a typed `_tag`/`name`/`code`;
 * the message regex is only a narrow fallback, so a transient `unknown database`
 * or `unknown host` stays `E_INTERNAL` and cannot masquerade as a missing session.
 */
function isNotFoundError(error: unknown): boolean {
  const record = asRecord(error)
  if (record !== undefined) {
    for (const field of ["_tag", "name", "code"] as const) {
      const value = record[field]
      if (
        value === "Session.NotFoundError" ||
        value === "SessionNotFoundError" ||
        value === "NotFoundError" ||
        value === "ENOENT"
      ) {
        return true
      }
    }
  }
  return /session.*not.?found|unknown session/i.test(errorMessage(error))
}

/** `validate_report` input contract. */
const VALIDATE_REPORT_INPUT = {
  type: "object",
  properties: {
    text: { type: "string", description: "Report text to validate (use either text or path)." },
    path: { type: "string", description: "Path to a report file, absolute or relative to the location directory." },
    schema: { type: "string", description: 'Expected schema id, e.g. "empiric/v1".' },
    allowOutside: {
      type: "boolean",
      description: "Opt-in: allow a path outside the location directory. Default false (typed E_OUT_OF_ROOT, no read).",
    },
    max_bytes: {
      type: "number",
      description: "Largest report (file read or inline text) in bytes. Default: 2000000.",
    },
  },
} as const

/** `context_lint` input contract. */
const CONTEXT_LINT_INPUT = {
  type: "object",
  properties: {
    path: {
      type: "string",
      description:
        "File or directory to inspect, absolute or relative to the location directory. Default: the location directory.",
    },
    max_lines: { type: "number", description: "AGENTS/CLAUDE line budget. Default: 200." },
    max_tokens: { type: "number", description: "AGENTS/CLAUDE estimated token budget. Default: 2500." },
    max_words: {
      type: "number",
      description: "SPEC word budget. Default: 1500 (the authoring target); the documented ceiling is 2000.",
    },
    max_file_bytes: { type: "number", description: "Largest file that may be read, in bytes. Default: 2000000." },
    max_files: { type: "number", description: "Most files a directory target may expand to. Default: 500." },
    max_findings: {
      type: "number",
      description:
        "Per-file cap: MINOR/INFO findings kept, and the hard cap for MAJOR (excess becomes one MAJOR truncated finding). Default: 100.",
    },
    max_total_findings: {
      type: "number",
      description:
        "Global cap for all findings; MAJOR are kept first, the MAJOR overflow becomes one MAJOR truncated marker in closing_list. Default: 1000.",
    },
  },
} as const

/** `snapshot` input contract. */
const SNAPSHOT_INPUT = {
  type: "object",
  required: ["path"],
  properties: {
    path: { type: "string", description: "Directory to snapshot, absolute or relative to the location directory." },
    exclude: {
      type: "array",
      items: { type: "string" },
      description: `Extra names or relative prefixes to skip, on top of ${DEFAULT_EXCLUDE.join(", ")}.`,
    },
    allowOutside: {
      type: "boolean",
      description: "Opt-in: allow a path outside the location directory. Default false (typed E_OUT_OF_ROOT, no scan).",
    },
    max_total_bytes: {
      type: "number",
      description: "Total bytes that may be hashed across the snapshot. Default: 268435456 (256 MiB).",
    },
    timeout_ms: {
      type: "number",
      description: "Wall-clock bound for the whole snapshot in ms. Default: 30000; 0 disables the bound.",
    },
  },
} as const

/** `sessions` input contract. */
const SESSIONS_INPUT = {
  type: "object",
  properties: {
    sessionID: { type: "string", description: "Parent session id. Default: the calling session." },
    recursive: { type: "boolean", description: "Walk the whole subtree instead of direct children only." },
    cursor: {
      type: "string",
      description:
        "Opaque `session.list` cursor to resume from (a `next[].cursor` of a truncated non-recursive answer); " +
        "not valid with recursive:true.",
    },
  },
} as const

/** `session_stats` input contract. */
const SESSION_STATS_INPUT = {
  type: "object",
  properties: {
    sessionID: { type: "string", description: "Session to report. Default: the calling session." },
  },
} as const

/** `list_tools` input contract. */
const LIST_TOOLS_INPUT = {
  type: "object",
  properties: {
    tool: {
      type: "string",
      description: 'Optional tool name to expand, e.g. "validate_report" (adds schema ids and minimal examples).',
    },
  },
} as const

/** Upper bound for one example in the `list_tools` answer. */
export const MAX_TOOL_EXAMPLE_CHARS = 1200

/** Canonical tool catalogue rendered by `list_tools`. */
const TOOL_CATALOG: readonly { readonly name: string; readonly call: string; readonly summary: string }[] = [
  {
    name: "validate_report",
    call: 'tools.orch_uni.validate_report({ text: "<report>" }) or ({ path: "reports/x.md", schema: "empiric/v1" })',
    summary:
      "Validate an SGR report: extract exactly one schema ```json block (multiple → E_MULTIPLE_BLOCKS), resolve its schema, report errors, hints and warnings.",
  },
  {
    name: "context_lint",
    call: 'tools.orch_uni.context_lint({ path: "." })',
    summary:
      "Deterministic read-only audit of AGENTS.md/SPEC.md/CLAUDE.md: budget, vague phrases, links, sections, findings.",
  },
  {
    name: "snapshot",
    call: 'tools.orch_uni.snapshot({ path: "." })',
    summary: "Revision of a directory tree: per-file sha256 plus one aggregate hash for the verdict.",
  },
  {
    name: "sessions",
    call: 'tools.orch_uni.sessions({ sessionID: "ses_...", recursive: true })',
    summary: "List child sessions with agent, model, cost, tokens and time.",
  },
  {
    name: "session_stats",
    call: 'tools.orch_uni.session_stats({ sessionID: "ses_..." })',
    summary: "Protocol counters, limits and the persisted event journal of one session.",
  },
  {
    name: "list_tools",
    call: 'tools.orch_uni.list_tools({ tool: "validate_report" })',
    summary: "This catalogue, including schema ids and minimal examples for validate_report.",
  },
]

/** Keep one example small enough to be pasted back as a starting template. */
function boundedExample(example: unknown): unknown {
  const text = JSON.stringify(example)
  if (text === undefined) return null
  return text.length <= MAX_TOOL_EXAMPLE_CHARS ? example : `${text.slice(0, MAX_TOOL_EXAMPLE_CHARS - 3)}...`
}

interface SessionInfoLike {
  readonly id?: string
  readonly parentID?: string | null
  readonly agent?: string | null
  readonly model?: { readonly id?: string; readonly providerID?: string; readonly variant?: string } | null
  readonly title?: string | null
  readonly cost?: number | null
  readonly tokens?: {
    readonly input?: number
    readonly output?: number
    readonly reasoning?: number
    readonly cache?: { readonly read?: number; readonly write?: number } | null
  } | null
  readonly time?: { readonly created?: number; readonly updated?: number } | null
  /** The store could not answer `session.get` for this child: only the id is known. */
  readonly unavailable?: boolean
}

interface SessionPage {
  readonly data?: readonly SessionInfoLike[]
  readonly cursor?: { readonly next?: string } | null
}

type SessionListFn = (input?: Record<string, unknown>) => Promise<SessionPage>
type SessionGetFn = (input: { sessionID: string }) => Promise<SessionInfoLike>

function sessionMethod<T>(session: unknown, name: string): T | undefined {
  if (typeof session !== "object" || session === null) return undefined
  const candidate = (session as Record<string, unknown>)[name]
  return typeof candidate === "function" ? (candidate.bind(session) as T) : undefined
}

function isoTime(value: number | null | undefined): string | null {
  // Date's valid range is ±8.64e15 ms; `toISOString()` throws a RangeError outside it.
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 8.64e15) return null
  try {
    return new Date(value).toISOString()
  } catch {
    return null
  }
}

/** Aggregates saturate at `Number.MAX_SAFE_INTEGER`, so a hostile/huge value stays a finite number. */
const MAX_SAFE_SUM = Number.MAX_SAFE_INTEGER

/** A usage number from the session store: a finite non-negative number capped at MAX_SAFE_SUM, or `0`. */
function usageNumber(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0
  return Math.min(value, MAX_SAFE_SUM)
}

/** A cost from the session store: a finite non-negative number, or `null`. */
function sessionCost(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null
  return Math.min(value, MAX_SAFE_SUM)
}

/** Normalized token block of one session; `total` is the saturating sum of the five components. */
interface SessionTokenCounts {
  readonly input: number
  readonly output: number
  readonly reasoning: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly total: number
}

/**
 * The build may not expose cache/reasoning tokens (or any tokens at all): every
 * missing or malformed number is reported as `0` instead of failing the listing.
 */
function sessionTokenCounts(info: SessionInfoLike): SessionTokenCounts {
  const tokens = info.tokens
  const input = usageNumber(tokens?.input)
  const output = usageNumber(tokens?.output)
  const reasoning = usageNumber(tokens?.reasoning)
  const cacheRead = usageNumber(tokens?.cache?.read)
  const cacheWrite = usageNumber(tokens?.cache?.write)
  let total = addSaturated(0, input)
  total = addSaturated(total, output)
  total = addSaturated(total, reasoning)
  total = addSaturated(total, cacheRead)
  total = addSaturated(total, cacheWrite)
  return { input, output, reasoning, cacheRead, cacheWrite, total }
}

/** `cacheRead / (input + cacheRead)`, `0` when the session has no prompt tokens. */
function sessionCacheHitRate(tokens: { readonly input: number; readonly cacheRead: number }): number {
  const promptTokens = tokens.input + tokens.cacheRead
  const rate = promptTokens > 0 ? tokens.cacheRead / promptTokens : 0
  return Number.isFinite(rate) ? rate : 0
}

/** Defensive summary of a non-object child: the store answered with nullish/garbage. */
function emptySessionSummary(): Record<string, unknown> {
  const tokens = sessionTokenCounts({})
  return {
    sessionID: null,
    parentID: null,
    agent: null,
    model: null,
    variant: null,
    title: null,
    cost: null,
    tokens,
    cacheHitRate: 0,
    created: null,
    updated: null,
  }
}

function sessionSummary(info: SessionInfoLike): Record<string, unknown> {
  const value = asRecord(info) as SessionInfoLike | undefined
  if (value === undefined) return emptySessionSummary()
  const model = value.model
  const tokens = sessionTokenCounts(value)
  return {
    sessionID: value.id ?? null,
    parentID: value.parentID ?? null,
    agent: value.agent ?? null,
    model: typeof model?.id === "string" ? `${model.providerID ?? "?"}/${model.id}` : null,
    variant: model?.variant ?? null,
    title: value.title ?? null,
    cost: sessionCost(value.cost),
    tokens,
    cacheHitRate: sessionCacheHitRate(tokens),
    ...(value.unavailable === true ? { unavailable: true } : {}),
    created: isoTime(value.time?.created),
    updated: isoTime(value.time?.updated),
  }
}

/**
 * Sum of a recursive listing's children: cost, tokens and the cache hit rate.
 * A child whose `session.get` failed contributes zeros and is counted in
 * `missing`; `partial` says the totals are incomplete.
 */
function sessionTotals(children: readonly SessionInfoLike[]): Record<string, unknown> {
  let cost = 0
  const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 }
  let missing = 0
  for (const entry of children) {
    const info = asRecord(entry) as SessionInfoLike | undefined
    if (info === undefined) {
      missing += 1
      continue
    }
    if (info.unavailable === true) missing += 1
    const childCost = sessionCost(info.cost)
    if (childCost !== null) cost = addSaturated(cost, childCost)
    const item = sessionTokenCounts(info)
    tokens.input = addSaturated(tokens.input, item.input)
    tokens.output = addSaturated(tokens.output, item.output)
    tokens.reasoning = addSaturated(tokens.reasoning, item.reasoning)
    tokens.cacheRead = addSaturated(tokens.cacheRead, item.cacheRead)
    tokens.cacheWrite = addSaturated(tokens.cacheWrite, item.cacheWrite)
    tokens.total = addSaturated(tokens.total, item.total)
  }
  return { cost, tokens, cacheHitRate: sessionCacheHitRate(tokens), partial: missing > 0, missing }
}

interface SessionPage {
  readonly children: SessionInfoLike[]
  /** The page cap was reached and the host still advertises another cursor. */
  readonly truncated: boolean
  /** Opaque host cursor of the first unread page. */
  readonly next?: string
}

async function listChildren(
  listFn: SessionListFn,
  parentID: string,
  signal: AbortSignal,
  timeoutMs: number,
  startCursor?: string,
): Promise<SessionPage> {
  const collected: SessionInfoLike[] = []
  const seen = new Set<string>()
  let cursor: string | undefined = startCursor
  for (let page = 0; page < SESSIONS_MAX_PAGES; page += 1) {
    if (signal.aborted) throw new Error("E_ABORTED")
    const result = await boundedWait(
      listFn({ parentID, limit: SESSIONS_PAGE_SIZE, ...(cursor === undefined ? {} : { cursor }) }),
      timeoutMs,
      "session.list",
      signal,
    )
    const record = asRecord(result)
    // A host build that answers in another shape (for example `{items: [...]}`)
    // must not be reported as an authoritative empty list: there is no way to
    // tell "no children" from "the answer was not understood".
    if (record === undefined || !Array.isArray(record.data)) {
      throw new Error(
        "E_INVALID_LIST: session.list returned a malformed answer; expected { data: array, cursor?: { next } }",
      )
    }
    const data = record.data
    for (const item of data) {
      // A host may put a null/garbage entry into the page: it is skipped, not fatal.
      const candidate = asRecord(item) as SessionInfoLike | undefined
      const id = candidate?.id
      if (candidate === undefined || typeof id !== "string" || seen.has(id)) continue
      seen.add(id)
      collected.push(candidate)
    }
    const next = asRecord(record.cursor)?.next
    if (typeof next !== "string" || next === "" || data.length === 0) {
      return { children: collected, truncated: false }
    }
    cursor = next
  }
  // The loop exhausted its page budget with another cursor still advertised:
  // report the cap instead of claiming an authoritative complete list.
  return cursor === undefined
    ? { children: collected, truncated: false }
    : { children: collected, truncated: true, next: cursor }
}

/** Default cap of the plugin-scoped session index. */
export const MAX_SESSION_INDEX_ENTRIES = 5000

/** Default coalescing delay for index writes (one storage write per burst). */
export const DEFAULT_SESSION_INDEX_FLUSH_MS = 50

/** Default bound for one tool-side storage/session call (setup and executors). */
export const DEFAULT_AUDIT_TOOL_TIMEOUT_MS = DEFAULT_BOUNDED_WAIT_MS

export interface SessionIndexOptions {
  /** Cap of known child entries; the oldest entry is evicted first. Default 5000. */
  readonly maxEntries?: number
  /** Write coalescing delay in ms; `0` still batches within the current timer tick. */
  readonly flushDelayMs?: number
  /** Bound for one storage read/write; `0` disables it (tests). Default 1000 ms. */
  readonly timeoutMs?: number
}

/** Read-only diagnostics of the index, exposed by `sessions` and `session_stats`. */
export interface SessionIndexState {
  readonly size: number
  readonly maxEntries: number
  /** Entries dropped by the cap (newest entries are kept). */
  readonly evicted: number
  /** `true` when children were dropped or a stored read (load or flush) failed or timed out. */
  readonly partial: boolean
  /** Alias of `partial` with the listing vocabulary (`sessions` uses `truncated`). */
  readonly truncated: boolean
}

/**
 * Plugin-scoped child-session index: `child sessionID → parentID`.
 *
 * Why it exists: builds without a session listing API (for example OpenCode
 * 2.0.28, whose `ctx.session` has get/create/… but no `list`) cannot enumerate
 * children from the session store. The only remaining route is the event
 * stream, which reports `session.created` with `parentID` — a durable fact for
 * every session created while this plugin instance is loaded. The index is kept
 * in `ctx.storage` so it survives plugin reloads and server restarts, and the
 * per-child details (agent/model/cost/tokens/title/time) are read from
 * `ctx.session.get()` at query time.
 *
 * The index is bounded (`maxEntries`, default 5000): recording a new child when
 * the cap is reached drops the oldest entry and increments `evicted`, so the
 * newest (active) children stay addressable. Writes are coalesced — one storage
 * write per burst instead of one full-map write per `record` — and `flush()`
 * awaits the pending write (the `sessions` tool flushes before answering, and
 * cleanup flushes on unload). A flush is a per-key locked union merge with the
 * stored document (local entries win, `session.deleted` leaves a bounded
 * tombstone), so a second instance or a stale in-memory view cannot drop
 * entries. A flush whose stored read fails or times out writes nothing, keeps
 * the index dirty for the next retry and reports `partial: true`: the local map
 * alone would overwrite the other instance's children. Load, flush and the
 * tool's session calls are bounded: a dead storage never hangs setup or a tool.
 *
 * Limits are reported by the tool (`authoritative: false` + `limitations`):
 * sessions created before the plugin started are not indexed, the index is not
 * a substitute for a real listing API, and `partial: true`/`truncated: true`
 * warn that the cap dropped entries.
 */
export class SessionIndex {
  private readonly entries = new Map<string, string>()
  private readonly maxEntries: number
  private readonly flushDelayMs: number
  private readonly timeoutMs: number
  /** Explicit forgets that a stored union must not resurrect. */
  private readonly forgotten = new Set<string>()
  private loaded = false
  private loading: Promise<void> | undefined
  private loadTimedOut = false
  /** A flush could not read the stored document: the write is deferred, never local-only. */
  private persistReadFailed = false
  private dirty = false
  private evicted = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private writing: Promise<void> | undefined

  constructor(
    private readonly storage: Plugin.Context["storage"],
    options: SessionIndexOptions = {},
  ) {
    const cap = options.maxEntries
    this.maxEntries =
      typeof cap === "number" && Number.isFinite(cap) && cap >= 1 ? Math.floor(cap) : MAX_SESSION_INDEX_ENTRIES
    const delay = options.flushDelayMs
    this.flushDelayMs =
      typeof delay === "number" && Number.isFinite(delay) && delay >= 0
        ? Math.floor(delay)
        : DEFAULT_SESSION_INDEX_FLUSH_MS
    const timeout = options.timeoutMs
    this.timeoutMs =
      typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0
        ? Math.floor(timeout)
        : DEFAULT_AUDIT_TOOL_TIMEOUT_MS
  }

  async ensureLoaded(): Promise<void> {
    if (this.loaded) return
    this.loading ??= (async () => {
      let raw: unknown
      try {
        // A hung storage must not hang plugin setup: the index starts empty,
        // reports `partial` and retries on a later write.
        raw = await boundedWait(this.storage.get(SESSION_INDEX_KEY), this.timeoutMs, "session index read")
      } catch (error) {
        this.loadTimedOut = isTimeoutError(error)
        raw = undefined
      }
      if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
        const document = raw as { children?: unknown; evicted?: unknown }
        const children = document.children
        if (typeof children === "object" && children !== null && !Array.isArray(children)) {
          const valid: Array<readonly [string, string]> = []
          for (const [child, parent] of Object.entries(children as Record<string, unknown>)) {
            if (typeof parent === "string" && parent !== "") valid.push([child, parent])
          }
          const storedEvicted =
            typeof document.evicted === "number" && Number.isFinite(document.evicted) && document.evicted >= 0
              ? Math.floor(document.evicted)
              : 0
          const overflow = Math.max(0, valid.length - this.maxEntries)
          for (const [child, parent] of valid.slice(overflow)) this.entries.set(child, parent)
          this.evicted = storedEvicted + overflow
        }
      }
      this.loaded = true
    })()
    await this.loading
  }

  /** Coalesce writes: a burst of records produces one storage write. */
  private schedule(): void {
    this.dirty = true
    if (this.timer !== undefined) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      void this.flush()
    }, this.flushDelayMs)
    ;(this.timer as { unref?: () => void }).unref?.()
  }

  /**
   * Persist the current index once; awaits an in-flight write. Never throws.
   * The stored document is merged with the local entries (union; local wins;
   * explicit forgets are tombstones), so a second instance or an earlier write
   * cannot drop children this instance knows about. Both storage calls are
   * bounded: a read failure skips the write (the union is unknown) and a write
   * failure keeps the index dirty; either way the next flush retries.
   */
  async flush(): Promise<void> {
    if (this.timer !== undefined) {
      clearTimeout(this.timer)
      this.timer = undefined
    }
    if (this.writing !== undefined) {
      await this.writing.catch(() => undefined)
    }
    if (!this.dirty) return
    this.dirty = false
    const write = this.persistOnce()
    this.writing = write
    try {
      await write
    } finally {
      if (this.writing === write) this.writing = undefined
    }
  }

  private async persistOnce(): Promise<void> {
    try {
      await withStorageLock(SESSION_INDEX_KEY, async () => {
        let stored: unknown
        try {
          stored = await boundedWait(this.storage.get(SESSION_INDEX_KEY), this.timeoutMs, "session index read")
        } catch {
          // The stored union is unavailable: writing the local map alone would
          // drop the children another instance stored. Keep the index dirty for
          // the next flush and report `partial` until a read succeeds.
          this.persistReadFailed = true
          this.dirty = true
          return
        }
        this.persistReadFailed = false
        const merged = new Map<string, string>()
        if (typeof stored === "object" && stored !== null && !Array.isArray(stored)) {
          const children = (stored as { children?: unknown }).children
          if (typeof children === "object" && children !== null && !Array.isArray(children)) {
            for (const [child, parent] of Object.entries(children as Record<string, unknown>)) {
              if (typeof parent !== "string" || parent === "" || this.forgotten.has(child)) continue
              merged.set(child, parent)
            }
          }
        }
        for (const [child, parent] of this.entries) merged.set(child, parent)
        while (merged.size > this.maxEntries) {
          const oldest = merged.keys().next().value
          if (oldest === undefined) break
          merged.delete(oldest)
          if (this.entries.delete(oldest)) this.evicted += 1
        }
        await boundedWait(
          this.storage.set(SESSION_INDEX_KEY, {
            version: 2,
            children: Object.fromEntries(merged),
            evicted: this.evicted,
          }),
          this.timeoutMs,
          "session index write",
        )
        // Adopt the stored union: keep every local entry (including one recorded
        // while the write was in flight) and add the other instance's children.
        for (const [child, parent] of merged) {
          if (this.entries.has(child)) continue
          this.entries.set(child, parent)
        }
      })
    } catch {
      // Fail-open: a storage failure keeps the in-memory index; the next
      // record/flush retries.
      this.dirty = true
    }
  }

  async record(childID: string, parentID: string): Promise<void> {
    this.forgotten.delete(childID)
    if (this.entries.get(childID) === parentID) return
    if (!this.entries.has(childID) && this.entries.size >= this.maxEntries) {
      // Newest wins: the oldest child is evicted, which keeps the children of
      // the current run addressable on a long-lived server.
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) {
        this.entries.delete(oldest)
        this.evicted += 1
      }
    }
    this.entries.set(childID, parentID)
    this.schedule()
    await Promise.resolve()
  }

  async forget(sessionID: string): Promise<void> {
    if (this.entries.delete(sessionID)) {
      // A tombstone: the union merge in `persistOnce` must not resurrect the
      // child from a document another instance wrote earlier.
      this.forgotten.add(sessionID)
      while (this.forgotten.size > this.maxEntries) {
        const oldest = this.forgotten.values().next().value
        if (oldest === undefined) break
        this.forgotten.delete(oldest)
      }
      this.schedule()
    }
    await Promise.resolve()
  }

  /** Known direct children of `parentID`, in insertion order. */
  childrenOf(parentID: string): string[] {
    const result: string[] = []
    for (const [child, parent] of this.entries) if (parent === parentID) result.push(child)
    return result
  }

  /**
   * Root of `sessionID`'s known parent chain. An unknown parent (a session the
   * index never saw, or an entry evicted by the cap) ends the walk at the
   * current node; `seen` cuts a parent cycle. The walk is bounded by
   * `maxEntries`, so a hostile or corrupted chain cannot loop.
   */
  rootOf(sessionID: string): string {
    let current = sessionID
    const seen = new Set<string>([current])
    for (let depth = 0; depth < this.maxEntries; depth += 1) {
      const parent = this.entries.get(current)
      if (parent === undefined || parent === "") return current
      if (seen.has(parent)) return current
      seen.add(parent)
      current = parent
    }
    return current
  }

  /**
   * Every known descendant of `root` (the root itself is not included), in
   * BFS order over insertion-ordered children, without duplicates. Parents are
   * grouped in one pass, so the walk is linear in the index size; `seen` cuts
   * cycles and the result can never exceed the bounded entry count.
   */
  descendantsOf(root: string): string[] {
    const byParent = new Map<string, string[]>()
    for (const [child, parent] of this.entries) {
      const bucket = byParent.get(parent)
      if (bucket === undefined) byParent.set(parent, [child])
      else bucket.push(child)
    }
    const result: string[] = []
    const seen = new Set<string>([root])
    const queue = [root]
    while (queue.length > 0) {
      const current = queue.shift() as string
      for (const child of byParent.get(current) ?? []) {
        if (seen.has(child)) continue
        seen.add(child)
        result.push(child)
        if (seen.size > this.maxEntries) return result
        queue.push(child)
      }
    }
    return result
  }

  get size(): number {
    return this.entries.size
  }

  get state(): SessionIndexState {
    const partial = this.evicted > 0 || this.loadTimedOut || this.persistReadFailed
    return {
      size: this.entries.size,
      maxEntries: this.maxEntries,
      evicted: this.evicted,
      partial,
      truncated: partial,
    }
  }

  /** Drop the pending timer and wait for the current write (used on cleanup). */
  async close(): Promise<void> {
    await this.flush()
  }
}

interface SessionEventLike {
  readonly type?: string
  readonly data?: { readonly sessionID?: string; readonly parentID?: string }
}

/**
 * Feed the session index from the event stream. Returns false when this build
 * has no event subscription to offer. Failures are swallowed: an audit tool must
 * not break session execution.
 *
 * Every read is raced against the abort signal, so a host that ignores the
 * signal (or a `next()` that never settles) cannot keep the loop alive after
 * cleanup and cannot index a session after unload. The optional `onTask`
 * callback hands the subscription task to the caller, which drains it (bounded)
 * in cleanup.
 */
export function startSessionIndexSubscription(
  context: Plugin.Context,
  index: SessionIndex,
  signal: AbortSignal,
  onTask?: (task: Promise<void>) => void,
): boolean {
  const subscribe = sessionMethod<(options?: { signal?: AbortSignal }) => AsyncIterable<SessionEventLike>>(
    context.event,
    "subscribe",
  )
  if (subscribe === undefined) return false
  const task = (async () => {
    const aborted = new Promise<"aborted">((resolve) => {
      if (signal.aborted) {
        resolve("aborted")
        return
      }
      signal.addEventListener("abort", () => resolve("aborted"), { once: true })
    })
    let iterator: AsyncIterator<unknown> | undefined
    try {
      iterator = asyncIteratorOf(subscribe({ signal }))
      while (true) {
        const step = await Promise.race([iterator.next(), aborted])
        if (step === "aborted" || signal.aborted) break
        if (step.done === true) break
        const event = step.value as SessionEventLike | null | undefined
        const type = event?.type
        const data = event?.data
        if (data === undefined) continue
        const sessionID = data.sessionID
        if (typeof sessionID !== "string") continue
        if (type === "session.created" && typeof data.parentID === "string" && data.parentID !== "") {
          await index.record(sessionID, data.parentID)
        } else if (type === "session.deleted") {
          await index.forget(sessionID)
        }
      }
    } catch {
      // Subscription ended or the server went away; the index keeps its last state.
    } finally {
      closeIteratorQuietly(iterator)
    }
  })()
  onTask?.(task)
  void task.catch(() => undefined)
  return true
}

/** Resolve an absolute path from a location-relative or absolute one. */
export function resolveRoot(directory: string, input: string): string {
  return path.isAbsolute(input) ? path.normalize(input) : path.resolve(directory, input)
}

/** Default `validate_report.max_bytes`: 2 MB is far above any real SGR report. */
export const DEFAULT_REPORT_MAX_BYTES = 2_000_000

/**
 * Authoritative containment through `realpath`: a symlink/junction inside the
 * root may resolve outside. A missing target is left to the tool's own
 * `E_NOT_FOUND`/`E_INPUT` (the lexical check already refused obvious escapes).
 */
async function escapesRoot(root: string, target: string): Promise<boolean> {
  if (!isPathInside(root, target)) return true
  try {
    const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)])
    return !isPathInside(realRoot, realTarget)
  } catch {
    return false
  }
}

/** Typed refusal body shared by `snapshot` and `validate_report`. */
function outOfRoot(input: string, absolute: string, root: string): { content: string } {
  return failure("E_OUT_OF_ROOT", `path is outside the workspace root: ${input}`, {
    path: absolute,
    root,
    hint: 'Pass a path inside the location directory, or set "allowOutside": true to read it explicitly.',
  })
}

type BoundedRead =
  | { readonly ok: true; readonly source: string }
  | { readonly ok: false; readonly refusal: { content: string } }

/**
 * Read a report file without handing an unbounded stream to the validator. The
 * handle is `stat`ed first: an oversized file is refused as `E_LIMIT_FILE` with
 * its byte count and the limit, never read. A file that grows between `stat` and
 * `read` is refused as `E_LIMIT_BYTES`; both bodies carry metadata only, never
 * report text.
 */
async function readReportFile(absolute: string, maxBytes: number): Promise<BoundedRead> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(absolute, "r")
  } catch (error) {
    return {
      ok: false,
      refusal: failure("E_INPUT", `cannot read ${absolute}: ${errorMessage(error)}`),
    }
  }
  try {
    const info = await handle.stat()
    if (!info.isFile()) {
      return { ok: false, refusal: failure("E_INPUT", `not a regular file: ${absolute}`) }
    }
    if (info.size > maxBytes) {
      return {
        ok: false,
        refusal: failure("E_LIMIT_FILE", `report is ${info.size} bytes; limit ${maxBytes}`, {
          path: absolute,
          bytes: info.size,
          max: maxBytes,
        }),
      }
    }
    const buffer = await handle.readFile()
    if (buffer.byteLength > maxBytes) {
      return {
        ok: false,
        refusal: failure("E_LIMIT_BYTES", `report grew past ${maxBytes} bytes while it was read`, {
          path: absolute,
          bytes: buffer.byteLength,
          max: maxBytes,
        }),
      }
    }
    return { ok: true, source: buffer.toString("utf8") }
  } catch (error) {
    return {
      ok: false,
      refusal: failure("E_INPUT", `cannot read ${absolute}: ${errorMessage(error)}`),
    }
  } finally {
    await handle.close().catch(() => undefined)
  }
}

/** Optional seams for tests; the plugin calls this with the session-budget report. */
export interface RegisterAuditToolsOptions {
  /** Directory to read `schemas/*.json` from. Defaults to the shipped `schemas/`. */
  readonly schemasDirectory?: string
  /** Session counters from the runtime session guard; absent in isolation. */
  readonly sessionBudget?: SessionBudgetReport
  /** Loop/artifact snapshot of the protocol guard; absent in isolation. */
  readonly protocolGuard?: ProtocolGuardReport
  /** Persisted protocol journal, shared with the session guard and commands. */
  readonly journal?: EventJournal
  /** Warning channel of the plugin entry; a rejected compatibility alias is reported here. */
  readonly warn?: (message: string) => void
  /** Test seam: an existing session index (the plugin always creates its own). */
  readonly sessionIndex?: SessionIndex
  /** Bound for one tool-side storage/session call; defaults to `DEFAULT_AUDIT_TOOL_TIMEOUT_MS`. */
  readonly timeoutMs?: number
  /** Team tools (task board, inbox, agents) added to the same namespace in team/full modes. */
  readonly teamTools?: readonly TeamToolDefinition[]
}

/**
 * Register the audit tools on the plugin context. The session index is loaded
 * before the transform callback, because transforms are synchronous; the report
 * schemas are not: they are re-read on every `validate_report` call, so a schema
 * edited while the plugin is live is applied without a reload (a price of a few
 * small JSON reads per validation).
 */
export async function registerAuditTools(
  context: Plugin.Context,
  options: RegisterAuditToolsOptions = {},
): Promise<() => void> {
  const schemasDirectory = options.schemasDirectory ?? SCHEMAS_DIRECTORY
  const directory = context.location.directory
  const session = context.session
  const warn = options.warn ?? (() => {})
  const configuredTimeout = options.timeoutMs
  const timeoutMs =
    typeof configuredTimeout === "number" && Number.isFinite(configuredTimeout) && configuredTimeout > 0
      ? Math.floor(configuredTimeout)
      : DEFAULT_AUDIT_TOOL_TIMEOUT_MS
  const index = options.sessionIndex ?? new SessionIndex(context.storage, { timeoutMs })
  await index.ensureLoaded()
  const subscription = new AbortController()
  let indexTask: Promise<void> | undefined
  const indexed = startSessionIndexSubscription(context, index, subscription.signal, (task) => {
    indexTask = task
  })

  const readSchemas = async (): Promise<Map<string, JsonSchemaNode> | { readonly content: string }> => {
    try {
      return await loadSchemas(schemasDirectory)
    } catch (error) {
      if (error instanceof SchemaIoError) {
        return failure(error.code, error.message, {
          directory: error.directory,
          ...(error.file === undefined ? {} : { file: error.file }),
        })
      }
      return failure("E_SCHEMA_IO", `cannot load schemas from ${schemasDirectory}: ${errorMessage(error)}`, {
        directory: schemasDirectory,
      })
    }
  }

  const validateReport = async (
    input: unknown,
    toolContext: { readonly signal: AbortSignal; readonly sessionID?: string },
  ): Promise<{ content: string }> => {
    const record = asRecord(input)
    if (record === undefined) return failure("E_INPUT", "input must be an object ({text?} or {path?})")
    const { text, path: reportPath, schema: expectedSchema, allowOutside, max_bytes } = record
    if (text !== undefined && typeof text !== "string") return failure("E_INPUT", '"text" must be a string')
    if (reportPath !== undefined && typeof reportPath !== "string") return failure("E_INPUT", '"path" must be a string')
    if (expectedSchema !== undefined && typeof expectedSchema !== "string") {
      return failure("E_INPUT", '"schema" must be a string')
    }
    if (allowOutside !== undefined && typeof allowOutside !== "boolean") {
      return failure("E_INPUT", '"allowOutside" must be a boolean')
    }
    if (max_bytes !== undefined && (typeof max_bytes !== "number" || !Number.isFinite(max_bytes) || max_bytes <= 0)) {
      return failure("E_INPUT", '"max_bytes" must be a positive number')
    }
    if ((text === undefined) === (reportPath === undefined)) {
      return failure("E_INPUT", 'provide exactly one of "text" or "path"')
    }
    let schemas: Map<string, JsonSchemaNode> | undefined
    // One journal fact per validator answer; never the report text or a path.
    const recordValidation = async (
      schema: string,
      valid: boolean,
      code: string | undefined,
      errorCount: number,
      warningCount: number,
    ): Promise<void> => {
      if (options.journal === undefined) return
      if (typeof toolContext.sessionID !== "string" || toolContext.sessionID === "") return
      await options.journal.append(toolContext.sessionID, {
        kind: "validation",
        schema,
        valid,
        ...(code === undefined ? {} : { code }),
        errorCount,
        warningCount,
      })
    }
    // Preflight: an expected schema id is checked before the report file is read,
    // so a typo in the call is E_UNKNOWN_SCHEMA with the available ids, not a
    // misleading "cannot read" when the path is wrong too.
    if (expectedSchema !== undefined) {
      const loaded = await readSchemas()
      if (!(loaded instanceof Map)) return loaded
      schemas = loaded
      if (!schemas.has(expectedSchema)) {
        const refusal = checkReport("", { schemas, expectedSchema })
        await recordValidation(expectedSchema, false, refusal.code, 0, 0)
        return failure(refusal.code ?? "E_UNKNOWN_SCHEMA", refusal.message ?? "unknown schema", {
          schema: expectedSchema,
          available: refusal.available,
          hint: refusal.hint,
        })
      }
    }
    let source = text as string
    const maxBytes = (max_bytes as number | undefined) ?? DEFAULT_REPORT_MAX_BYTES
    if (reportPath !== undefined) {
      const absolute = resolveRoot(directory, reportPath)
      if (allowOutside !== true && (await escapesRoot(directory, absolute))) {
        return outOfRoot(reportPath, absolute, directory)
      }
      const read = await readReportFile(absolute, maxBytes)
      if (!read.ok) return read.refusal
      source = read.source
    } else {
      // The byte cap applies to inline text too, not only to a file: an agent can
      // paste an arbitrarily large report body and the validator must refuse it
      // with the same typed code instead of parsing it.
      const bytes = Buffer.byteLength(source, "utf8")
      if (bytes > maxBytes) {
        return failure("E_LIMIT_BYTES", `report text is ${bytes} bytes; limit ${maxBytes}`, { bytes, max: maxBytes })
      }
    }
    if (toolContext.signal.aborted) return failure("E_ABORTED", "validation aborted")
    if (schemas === undefined) {
      const loaded = await readSchemas()
      if (!(loaded instanceof Map)) return loaded
      schemas = loaded
    }
    let report: ReturnType<typeof checkReport>
    try {
      report = checkReport(source, { ...(expectedSchema === undefined ? {} : { expectedSchema }), schemas })
    } catch (error) {
      // `checkReport` is total by contract (it returns typed answers), but a
      // future validator defect must still surface as a typed refusal: the
      // public tool never throws.
      return failure("E_INTERNAL", `validate_report could not validate the report: ${errorMessage(error)}`)
    }
    await recordValidation(
      report.schema ?? expectedSchema ?? "unknown",
      report.valid,
      report.code,
      report.errors.length,
      report.warnings.length,
    )
    return json(report)
  }

  const snapshotTool = async (
    input: unknown,
    toolContext: { readonly signal: AbortSignal },
  ): Promise<{ content: string }> => {
    const record = asRecord(input)
    if (record === undefined) return failure("E_INPUT", 'input must be an object with a "path" field')
    const { path: target, exclude, allowOutside, max_total_bytes, timeout_ms } = record
    if (typeof target !== "string" || target === "") return failure("E_INPUT", '"path" must be a non-empty string')
    if (exclude !== undefined && (!Array.isArray(exclude) || exclude.some((item) => typeof item !== "string"))) {
      return failure("E_INPUT", '"exclude" must be an array of strings')
    }
    if (allowOutside !== undefined && typeof allowOutside !== "boolean") {
      return failure("E_INPUT", '"allowOutside" must be a boolean')
    }
    if (
      max_total_bytes !== undefined &&
      (typeof max_total_bytes !== "number" || !Number.isFinite(max_total_bytes) || max_total_bytes <= 0)
    ) {
      return failure("E_INPUT", '"max_total_bytes" must be a positive number')
    }
    if (
      timeout_ms !== undefined &&
      (typeof timeout_ms !== "number" || !Number.isFinite(timeout_ms) || timeout_ms < 0)
    ) {
      return failure("E_INPUT", '"timeout_ms" must be a non-negative number')
    }
    const root = resolveRoot(directory, target)
    if (allowOutside !== true && (await escapesRoot(directory, root))) {
      return outOfRoot(target, root, directory)
    }
    const outcome = await snapshotTree({
      root,
      exclude: [...new Set([...DEFAULT_EXCLUDE, ...((exclude as string[] | undefined) ?? [])])],
      ...(max_total_bytes === undefined ? {} : { limits: { ...DEFAULT_LIMITS, maxTotalBytes: max_total_bytes } }),
      ...(timeout_ms === undefined ? {} : { timeoutMs: timeout_ms }),
      signal: toolContext.signal,
    })
    if (isSnapshotFailure(outcome)) return failure(outcome.code, outcome.message)
    return json({ root: outcome.root, files: outcome.files, aggregate: outcome.aggregate })
  }

  const contextLintTool = async (
    input: unknown,
    toolContext: { readonly signal?: AbortSignal } | undefined,
  ): Promise<{ content: string }> => {
    // A failure is not a report: it carries the `context-lint-failure/v1` id so it
    // validates against that schema and never passes as a `context-lint/v1` report.
    const lintFailure = (code: string, message: string, extra: Record<string, unknown> = {}) =>
      failure(code, message, { schema: "context-lint-failure/v1", ...extra })
    const record = input === undefined ? {} : asRecord(input)
    if (record === undefined)
      return lintFailure(
        "E_INPUT",
        "input must be an object ({path?, max_lines?, max_tokens?, max_words?, max_file_bytes?, max_files?, max_findings?, max_total_findings?})",
      )
    const {
      path: target,
      max_lines,
      max_tokens,
      max_words,
      max_file_bytes,
      max_files,
      max_findings,
      max_total_findings,
    } = record
    if (target !== undefined && (typeof target !== "string" || target === "")) {
      return lintFailure("E_INPUT", '"path" must be a non-empty string')
    }
    for (const [key, value] of [
      ["max_lines", max_lines],
      ["max_tokens", max_tokens],
      ["max_words", max_words],
      ["max_file_bytes", max_file_bytes],
      ["max_files", max_files],
      ["max_findings", max_findings],
      ["max_total_findings", max_total_findings],
    ] as const) {
      if (value !== undefined && (typeof value !== "number" || !Number.isFinite(value) || value <= 0)) {
        return lintFailure("E_INPUT", `"${key}" must be a positive number`)
      }
    }
    // The host may call an executor without a context (`execute(input, {})`), and
    // some builds pass no signal at all: fall back to a local controller instead
    // of throwing on `undefined.signal`.
    const controller = new AbortController()
    const signal = toolContext?.signal ?? controller.signal
    if (signal.aborted) return lintFailure("E_ABORTED", "context lint aborted")
    const outcome = await lintContext({
      root: directory,
      ...(target === undefined ? {} : { target: target as string }),
      ...(max_lines === undefined ? {} : { maxLines: max_lines as number }),
      ...(max_tokens === undefined ? {} : { maxTokens: max_tokens as number }),
      ...(max_words === undefined ? {} : { maxWords: max_words as number }),
      ...(max_file_bytes === undefined ? {} : { maxFileBytes: max_file_bytes as number }),
      ...(max_files === undefined ? {} : { maxFiles: max_files as number }),
      ...(max_findings === undefined ? {} : { maxFindingsPerFile: max_findings as number }),
      ...(max_total_findings === undefined ? {} : { maxTotalFindings: max_total_findings as number }),
      signal,
    })
    if (!outcome.ok) {
      const extra: Record<string, unknown> = {}
      if (outcome.path !== undefined) extra.path = outcome.path
      if (outcome.bytes !== undefined) extra.bytes = outcome.bytes
      if (outcome.files !== undefined) extra.files = outcome.files
      if (outcome.max !== undefined) extra.max = outcome.max
      return lintFailure(outcome.code, outcome.message, extra)
    }
    return json(outcome)
  }

  const listToolsTool = async (
    input: unknown,
    toolContext: { readonly signal?: AbortSignal } | undefined,
  ): Promise<{ content: string }> => {
    const record = input === undefined ? {} : asRecord(input)
    if (record === undefined) return failure("E_INPUT", "input must be an object ({tool?})")
    const { tool } = record
    if (tool !== undefined && (typeof tool !== "string" || tool === "")) {
      return failure("E_INPUT", '"tool" must be a non-empty string')
    }
    const wanted = tool as string | undefined
    if (wanted !== undefined && !TOOL_NAMES.includes(wanted)) {
      return failure("E_INPUT", `unknown tool "${wanted}"`, {
        available: TOOL_NAMES,
        hint: `Use tools.orch_uni.list_tools() or one of: ${TOOL_NAMES.join(", ")}.`,
      })
    }
    const response: Record<string, unknown> = {
      ok: true,
      namespace: TOOL_NAMESPACE,
      canonical: "tools.orch_uni.<name>({...})",
      tools: TOOL_CATALOG.map((entry) => ({ name: entry.name, call: entry.call, summary: entry.summary })),
      compatibility: {
        [COMPATIBILITY_VALIDATE_REPORT]: {
          preferred: "tools.orch_uni.validate_report",
          note: "flat alias kept for older prompts; registration on a live host is not_verified",
        },
      },
    }
    if (wanted === "validate_report") {
      if (toolContext?.signal?.aborted === true) return failure("E_ABORTED", "listing aborted")
      let registry: Map<string, SchemaEntry>
      try {
        registry = await loadSchemaRegistry(schemasDirectory)
      } catch (error) {
        if (error instanceof SchemaIoError) {
          return failure(error.code, error.message, {
            directory: error.directory,
            ...(error.file === undefined ? {} : { file: error.file }),
          })
        }
        return failure("E_SCHEMA_IO", `cannot load schemas from ${schemasDirectory}: ${errorMessage(error)}`, {
          directory: schemasDirectory,
        })
      }
      response.schemas = [...registry].map(([id, entry]) => ({
        id,
        required: entry.schema.required ?? [],
        example: boundedExample(entry.example),
      }))
      response.exampleMaxChars = MAX_TOOL_EXAMPLE_CHARS
      response.hint =
        'Paste one example into a fenced ```json block, replace the sample values, and keep the "schema" field. Warnings are advisory; errors block the report.'
    }
    return json(response)
  }

  const sessionsTool = async (
    input: unknown,
    toolContext: { readonly signal: AbortSignal; readonly sessionID: string },
  ): Promise<{ content: string }> => {
    const record = input === undefined ? {} : asRecord(input)
    if (record === undefined) return failure("E_INPUT", "input must be an object ({sessionID?, recursive?, cursor?})")
    const { sessionID, recursive, cursor } = record
    if (sessionID !== undefined && (typeof sessionID !== "string" || sessionID === "")) {
      return failure("E_INPUT", '"sessionID" must be a non-empty string')
    }
    if (recursive !== undefined && typeof recursive !== "boolean") {
      return failure("E_INPUT", '"recursive" must be a boolean')
    }
    if (cursor !== undefined && (typeof cursor !== "string" || cursor === "")) {
      return failure("E_INPUT", '"cursor" must be a non-empty string')
    }
    if (cursor !== undefined && recursive === true) {
      return failure("E_INPUT", '"cursor" resumes one non-recursive page; it is not valid with recursive:true')
    }
    const startCursor = cursor as string | undefined
    const parentID = (sessionID as string | undefined) ?? toolContext.sessionID
    if (toolContext.signal.aborted) return failure("E_ABORTED", "listing aborted")
    // Persist any pending index writes before enumerating, so a just-created
    // child is both listed and durable. Clean index → no storage write. The
    // flush is bounded: a dead storage leaves the index dirty and the listing
    // keeps working from memory with `partial` set below.
    await boundedWait(index.flush(), timeoutMs, "session index flush").catch(() => undefined)

    const listFn = sessionMethod<SessionListFn>(session, "list")
    const getFn = sessionMethod<SessionGetFn>(session, "get")
    const source = listFn !== undefined ? "session.list" : "session.index"
    if (startCursor !== undefined && listFn === undefined) {
      return failure(
        "E_INPUT",
        '"cursor" requires the session listing API; this build discovers children from the event index only',
        { sessionID: parentID, hint: "call sessions without cursor to list the current index page" },
      )
    }
    if (listFn === undefined && !indexed && index.size === 0) {
      return failure("E_NO_API", "this OpenCode build exposes neither a session listing API nor an event stream", {
        sessionID: parentID,
        available: Object.keys(session as object).sort(),
        hint:
          "tools.orch_uni.sessions needs session.list({parentID}); ctx.session has no list() here, and ctx.event.subscribe() " +
          "was unavailable too, so children cannot be discovered. The context-scan fallback (subagent tool parts in " +
          "ctx.session.context) was evaluated and rejected: it misses in-flight children and any history dropped by " +
          "compaction. See README «Tools».",
      })
    }
    try {
      if (getFn !== undefined) {
        const parentInfo = await boundedWait(
          getFn({ sessionID: parentID }),
          timeoutMs,
          "session.get",
          toolContext.signal,
        )
        // A nullish answer is the store's "no such session" (the same contract
        // as session_stats); it must not degrade into ok-empty or E_INTERNAL.
        if (parentInfo === undefined || parentInfo === null) {
          return failure("E_NOT_FOUND", `session ${parentID} was not found`, { sessionID: parentID })
        }
      }
      const children: SessionInfoLike[] = []
      const truncatedPages: { parentID: string; cursor: string }[] = []
      if (listFn !== undefined) {
        if (recursive !== true) {
          const direct = await listChildren(listFn, parentID, toolContext.signal, timeoutMs, startCursor)
          children.push(...direct.children)
          if (direct.truncated && direct.next !== undefined) {
            truncatedPages.push({ parentID, cursor: direct.next })
          }
        } else {
          const visited = new Set<string>([parentID])
          const queue = [parentID]
          while (queue.length > 0) {
            const current = queue.shift() as string
            const page = await listChildren(listFn, current, toolContext.signal, timeoutMs)
            if (page.truncated && page.next !== undefined) {
              truncatedPages.push({ parentID: current, cursor: page.next })
            }
            for (const item of page.children) {
              const id = item.id
              if (typeof id !== "string" || visited.has(id)) continue
              visited.add(id)
              children.push(item)
              queue.push(id)
            }
          }
        }
      } else {
        const ids: string[] = []
        if (recursive !== true) {
          ids.push(...index.childrenOf(parentID))
        } else {
          const visited = new Set<string>([parentID])
          const queue = [parentID]
          while (queue.length > 0) {
            const current = queue.shift() as string
            for (const id of index.childrenOf(current)) {
              if (visited.has(id)) continue
              visited.add(id)
              ids.push(id)
              queue.push(id)
            }
          }
        }
        for (const id of ids) {
          if (getFn === undefined) {
            children.push({ id, unavailable: true })
            continue
          }
          try {
            const child = await boundedWait(getFn({ sessionID: id }), timeoutMs, "session.get", toolContext.signal)
            if (typeof child !== "object" || child === null) {
              children.push({ id, unavailable: true })
            } else {
              children.push(child)
            }
          } catch {
            children.push({ id, unavailable: true })
          }
        }
      }
      const truncated = truncatedPages.length > 0
      const totals = recursive === true ? sessionTotals(children) : undefined
      const indexState = index.state
      const indexTruncated = listFn === undefined && indexState.partial
      return json({
        sessionID: parentID,
        recursive: recursive === true,
        source,
        authoritative: listFn !== undefined && !truncated,
        indexSize: index.size,
        sessionIndex: indexState,
        ...(listFn === undefined
          ? {
              limitations: [
                "children are indexed from `session.created` events: sessions created before this plugin instance started are not listed",
                "an event gap (plugin unloaded/reloaded during a run) hides children created in that window",
                "agent/model/cost/tokens/title/time are read from session.get() at call time",
                ...(indexTruncated
                  ? [
                      `the session index is capped at ${indexState.maxEntries} entries; ` +
                        `${indexState.evicted} oldest entries were evicted and are not listed`,
                    ]
                  : []),
              ],
            }
          : {}),
        count: children.length,
        ...(totals === undefined ? {} : { totals: truncated ? { ...totals, partial: true } : totals }),
        ...(truncated || indexTruncated
          ? {
              partial: true,
              truncated: true,
              ...(truncated ? { next: truncatedPages } : {}),
              limits: {
                pageSize: SESSIONS_PAGE_SIZE,
                maxPages: SESSIONS_MAX_PAGES,
                maxSessions: SESSIONS_PAGE_SIZE * SESSIONS_MAX_PAGES,
                ...(indexTruncated ? { indexMaxEntries: indexState.maxEntries, indexEvicted: indexState.evicted } : {}),
              },
            }
          : {}),
        sessions: children.map(sessionSummary),
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (message === "E_ABORTED" || toolContext.signal.aborted) return failure("E_ABORTED", "listing aborted")
      if (isTimeoutError(error)) return failure("E_TIMEOUT", message, { sessionID: parentID })
      if (getFn !== undefined && isNotFoundError(error)) {
        return failure("E_NOT_FOUND", `session ${parentID} was not found: ${message}`, { sessionID: parentID })
      }
      return failure("E_INTERNAL", message, { sessionID: parentID })
    }
  }

  const sessionStatsTool = async (
    input: unknown,
    toolContext: { readonly signal: AbortSignal; readonly sessionID: string },
  ): Promise<{ content: string }> => {
    const record = input === undefined ? {} : asRecord(input)
    if (record === undefined) return failure("E_INPUT", "input must be an object ({sessionID?})")
    const { sessionID } = record
    if (sessionID !== undefined && (typeof sessionID !== "string" || sessionID === "")) {
      return failure("E_INPUT", '"sessionID" must be a non-empty string')
    }
    if (toolContext.signal.aborted) return failure("E_ABORTED", "report aborted")
    const target = (sessionID as string | undefined) ?? toolContext.sessionID
    /** Host calls that hit their bound: the answer is partial, the tool is not hung. */
    const timeouts: string[] = []
    const budget = options.sessionBudget
    if (budget === undefined) {
      return failure("E_UNAVAILABLE", "the session guard is not registered in this plugin instance", {
        sessionID: target,
      })
    }
    if (!budget.available) {
      return failure("E_UNAVAILABLE", "the session guard is unavailable: its hooks could not be registered", {
        sessionID: target,
      })
    }
    const loaded = await ensureSessionLoaded(budget, target)
    if (!loaded) timeouts.push("session.load")
    const tracked = budget.tracked(target)
    const counters = budget.stats(target)
    // Root+descendants view of the hard budget. The guard computes it from the
    // session tree it was wired with; without the tree (or under `scope:
    // "session"`) the view is null and the report carries a limitation instead
    // of inventing a one-session slice.
    let slice: SessionSlice | null = null
    if (budget.slice !== undefined) {
      try {
        slice = (await budget.slice(target)) ?? null
      } catch {
        timeouts.push("slice")
      }
    }
    const limitations: string[] = []
    const getFn = sessionMethod<SessionGetFn>(session, "get")
    if (getFn === undefined) limitations.push("session.get is unavailable in this build")
    if (slice === null && budget.config.session.scope === "slice") {
      limitations.push(
        "slice budgeting is unavailable: the guard has no session tree, so it falls back to per-session counters",
      )
    }
    const { session: sessionConfig, toolOutput } = budget.config
    const guard = budget.guard()
    const hardStop = budget.hardStop?.() ?? { mode: sessionConfig.hardStopMode, enforced: false }
    const autoCompact = budget.autoCompact?.() ?? {
      enabled: sessionConfig.autoCompact,
      available: false,
    }
    const persistence = budget.persistence?.() ?? { available: false }
    const memory = budget.memory?.()
    if (getFn === undefined && !tracked) {
      return failure(
        "E_NO_API",
        "this OpenCode build exposes no session.get() and the session is not tracked by this plugin instance",
        { sessionID: target },
      )
    }
    let info: Record<string, unknown> | undefined
    let getError: unknown
    let getMissing = false
    if (getFn !== undefined) {
      try {
        const fetched: SessionInfoLike | null | undefined = await boundedWait(
          getFn({ sessionID: target }),
          timeoutMs,
          "session.get",
          toolContext.signal,
        )
        if (fetched === undefined || fetched === null) getMissing = true
        else info = sessionSummary(fetched)
      } catch (error) {
        getError = error
        if (isTimeoutError(error)) timeouts.push("session.get")
      }
    }
    // A session this instance never observed is only "not found" when the store
    // says so; a transient error (lock, permission, transport) stays `E_INTERNAL`
    // instead of masquerading as a missing session. A known session with zero
    // requests is a valid `tracked:false` report. `session.get` returning
    // `undefined` without an error is the store's "no such session" answer.
    if (info === undefined && !tracked) {
      if (getError !== undefined) {
        const message = errorMessage(getError)
        if (isTimeoutError(getError)) return failure("E_TIMEOUT", message, { sessionID: target })
        if (isNotFoundError(getError)) {
          return failure("E_NOT_FOUND", `session ${target} was not found: ${message}`, { sessionID: target })
        }
        return failure("E_INTERNAL", message, { sessionID: target })
      }
      if (getMissing) {
        return failure("E_NOT_FOUND", `session ${target} was not found`, { sessionID: target })
      }
    }
    let journal: JournalSnapshot
    if (options.journal === undefined) {
      journal = { available: false, counts: {}, events: [] }
    } else {
      try {
        journal = await boundedWait(
          options.journal.read(target, timeoutMs),
          timeoutMs,
          "journal.read",
          toolContext.signal,
        )
      } catch (error) {
        // A dead journal storage must not hang the report; the field stays a
        // normal success shape and the answer is marked partial.
        journal = { available: false, counts: {}, events: [], timeout: isTimeoutError(error) }
        timeouts.push("journal.read")
      }
      // `EventJournal.read` answers a bounded timeout itself (it never throws).
      if (journal.timeout === true) timeouts.push("journal.read")
    }
    let protocol: Awaited<ReturnType<ProtocolGuardReport["snapshot"]>>
    if (options.protocolGuard !== undefined) {
      try {
        protocol = await boundedWait(
          options.protocolGuard.snapshot(target),
          timeoutMs,
          "protocol.snapshot",
          toolContext.signal,
        )
      } catch {
        timeouts.push("protocol.snapshot")
      }
    }
    return json({
      ok: true,
      sessionID: target,
      ...(timeouts.length === 0 ? {} : { partial: true, timeouts }),
      counters,
      limits: {
        promptTokensSoft: sessionConfig.promptTokensSoft,
        hardPromptTokens: sessionConfig.hardPromptTokens,
        maxCompactions: sessionConfig.maxCompactions,
        compactionTransfer: sessionConfig.compactionTransfer,
        hardStopMode: hardStop.mode,
        hardStopEnforced: hardStop.enforced,
        scope: sessionConfig.scope,
        maxToolOutputChars: toolOutput.maxChars,
        maxCharsPerSession: guard.toolOutputMaxCharsPerSession,
        sessionMode: guard.toolOutputSessionMode,
        advisoryChars: guard.toolOutputAdvisoryChars,
        sessionOutputStopEnforced: guard.sessionOutputStopEnforced,
        costGuard: { ...budget.config.costGuard },
        auditBudget: { ...budget.config.auditBudget },
        autoCompact: { enabled: autoCompact.enabled, available: autoCompact.available },
        persistence: { available: persistence.available },
        ...(memory === undefined ? {} : { memory }),
        ...(budget.costPolicy === undefined ? {} : { costPolicy: { ...budget.costPolicy } }),
      },
      overBudget: counters.promptTokensMax > sessionConfig.promptTokensSoft,
      budgetStop: counters.budgetStop,
      hardStopMode: hardStop.mode,
      blockedTools: counters.blockedTools,
      sessionOutputStop: counters.sessionOutputStop,
      sessionOutputBlocked: counters.sessionOutputBlocked,
      toolOutputChars: counters.toolOutputChars,
      compactionLimitReached: compactionLimitReached(budget.config, counters.compactions),
      toolsPerTurn: counters.requests > 0 ? Math.round((counters.toolCalls / counters.requests) * 100) / 100 : 0,
      tracked,
      guard,
      journal,
      protocol: protocol ?? null,
      sessionIndex: index.state,
      slice,
      ...(getFn === undefined ? { session: null } : info === undefined ? {} : { session: info }),
      ...(limitations.length === 0 ? {} : { limitations }),
    })
  }

  let toolsRegistration: { dispose: () => Promise<void> | void }
  try {
    toolsRegistration = await context.tool.transform((editor) => {
      editor.namespace({
        name: TOOL_NAMESPACE,
        description:
          "Deterministic, read-only tools of the orchestrator agent kit (SGR validation, context-file lint, state snapshots, session accounting).",
      })
      editor.add({
        name: "context_lint",
        description:
          'Canonical call: tools.orch_uni.context_lint({ path: "." }). ' +
          "Deterministic, read-only audit of AGENTS.md/SPEC.md/CLAUDE.md: line/token/word budget, distinct vague phrases, duplicate lines, " +
          "broken relative links, placeholders, dates in the first three lines, required sections, AC test columns. " +
          "A directory target is scanned to depth 3 and capped at max_files (the walk stops at the first file above the limit); " +
          "a scan started at the root also picks up fixture trees such as eval/ (pass an explicit path for the canonical files); " +
          "undocumented directories below depth 3, unclosed fences and links that resolve outside the workspace root are reported " +
          "as INFO findings and never checked silently. Commands count only inside code, a Task table or a Commands section; " +
          "tokens are estimated as Cyrillic/3 + the rest/4. " +
          "Returns JSON {schema, ok, verdict, closing_list, files, summary, truncated?}; each file carries lines, words, chars " +
          "and tokens_est. A per-file cap drops findings and sets truncated=true, max_total_findings keeps MAJOR first and turns " +
          "the MAJOR overflow into one MAJOR truncated finding in closing_list. A file target is capped by max_file_bytes, " +
          'also while it is read. A failure is JSON {schema:"context-lint-failure/v1", ok:false, code, message, path?, bytes?, ' +
          "files?, max?} with a typed code " +
          "(E_INPUT|E_NOT_FOUND|E_NO_FILES|E_IO|E_ABORTED|E_LIMIT_FILE|E_LIMIT_FILES|E_OUT_OF_ROOT).",
        input: CONTEXT_LINT_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: contextLintTool,
      })
      editor.add({
        name: "validate_report",
        description:
          'Canonical call: tools.orch_uni.validate_report({ text: "<report>" }) or ' +
          '({ path: "reports/empiric-r1.md", schema: "empiric/v1" }). ' +
          "Validate an SGR report: extract the single ```json block, resolve its schema, validate it and list prompt-level warnings. " +
          "Read-only. Returns JSON {valid, schema, errors, warnings, truncated?}; a failure body carries a code, a short hint, the error list " +
          "(each error has a hint; capped at 50, then truncated=true) and, for schema problems, the available schema ids. " +
          "Typed codes: E_INPUT|E_NO_JSON|E_PARSE|E_MULTIPLE_BLOCKS|E_UNKNOWN_SCHEMA|E_SCHEMA_MISMATCH|E_INVALID|E_INTERNAL|E_SCHEMA_IO|E_ABORTED.",
        input: VALIDATE_REPORT_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: validateReport,
      })
      editor.add({
        name: "snapshot",
        description:
          'Canonical call: tools.orch_uni.snapshot({ path: "." }). ' +
          "Deterministic revision of a directory tree: per-file sha256 + aggregate hash of sorted `<path>\\0<sha256>\\n` lines. " +
          "Read-only, excludes node_modules/.git/.ae by default, limits 5000 files, 50 MiB per file, 256 MiB in total " +
          "and 30 s wall-clock; a limit or timeout fails the whole snapshot (E_LIMIT_FILES|E_LIMIT_BYTES|E_ABORTED), " +
          "never returning a partial aggregate.",
        input: SNAPSHOT_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: snapshotTool,
      })
      editor.add({
        name: "sessions",
        description:
          "Canonical call: tools.orch_uni.sessions({ recursive: true }). " +
          "List child sessions of a session (sessionID, parentID, agent, model, title, cost, tokens {input, output, " +
          "reasoning, cacheRead, cacheWrite, total}, cacheHitRate, created, updated). A child whose session.get failed " +
          "carries unavailable:true and zero tokens. Defaults to the calling session; `recursive: true` walks the whole " +
          "subtree and adds `totals` (cost, tokens, cacheHitRate, partial, missing) summed over the children. " +
          "`sessionIndex` reports the bounded child index ({size, maxEntries, evicted, partial, truncated}); the index keeps the " +
          "newest 5000 entries and flags a capped listing with partial:true/truncated:true plus `limits.indexMaxEntries`. " +
          "A listing answer without a `data` array is E_INTERNAL (never an authoritative empty list); a host call that " +
          "does not answer within the tool bound is E_TIMEOUT. Read-only.",
        input: SESSIONS_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: sessionsTool,
      })
      editor.add({
        name: "session_stats",
        description:
          'Canonical call: tools.orch_uni.session_stats({ sessionID: "ses_..." }). ' +
          "Session protocol counters of a session: requests, estimated prompt tokens (last/max/median), budget band, " +
          "confirmed compactions (lossy), handoff-backed compactions (`handoffCompactions`, instance-scoped), " +
          "compaction attempts, failed compactions, the live compaction source, reminders " +
          "injected, tool calls and capped tool outputs (totals and per normalized tool name), chars kept out of " +
          "context (`outputCharsSaved` and the alias `outputCharsSavedEstimate`), whole-output accounting " +
          "(`toolOutputChars`, `toolOutputCharsByTool`, `toolInputCharsByTool`), advisory notes for protected tools " +
          "(`toolOutputAdvisories`, `toolOutputAdvisoryByTool`), capped-output read-backs (`stubReads`, `stubReadByTool`), " +
          "and `usage` — source (none|steps|session), available, partial, cost, tokens {input, output, reasoning, " +
          "cacheRead, cacheWrite, total}, cacheHitRate, effectiveUsdPerM and coldMisses {count, inputTokens, costUsd} " +
          "collected from V1 message.updated / V2 session.step.* events, with a terminal session.usage.updated or " +
          "session.get fallback (source:none with available:false when no numeric usage was seen), plus `budgetStop` " +
          "(the hard prompt budget was reached), `hardStopMode` (note|block|handoff) and `blockedTools` (refused " +
          "calls under block/handoff), `sessionOutputStop`/`sessionOutputBlocked` (the session output budget and " +
          "refused calls under it), `estimatePartial` (input.tools had an unknown shape and was left out), " +
          "`persisted`/`instanceCount`/`partial` (stored counters merged across plugin instances), " +
          "`evicted`/`evictedMessages`/`messagesTracked` (bounded in-memory maps; eviction makes the report partial), " +
          "`costPolicyWarnings`, and the configured limits (including `limits.hardPromptTokens`, " +
          "`limits.scope` (slice|session), `limits.compactionTransfer` (handoff|native), `limits.maxCharsPerSession`, " +
          "`limits.sessionMode`, `limits.advisoryChars`, " +
          "`limits.costGuard`, `limits.auditBudget`, `limits.autoCompact`, `limits.persistence`, " +
          "`limits.memory` {maxSessions, trackedSessions, evictedSessions, maxMessagesPerSession, maxDeletedSessions, " +
          "deletedSessions}) and toolsPerTurn. `sessionIndex` reports the bounded child index " +
          "({size, maxEntries, evicted, partial, truncated}) and `slice` reports the root+descendants budget view " +
          "({root, sessionIDs, unknownMembers, partial, promptTokensLast, promptTokensMax, budgetStop, scope}) for the " +
          "requested session, or null when no session tree is wired (the guard then falls back to per-session counters); " +
          "unknownMembers are counters that could not be proven loaded and partial is true at the cap or with any unknown member. " +
          "The optional `journal` field carries the persisted protocol events " +
          "({available, counts, events}); it is available:false when journaling is off or storage failed, never an " +
          "E_NOT_FOUND. The `protocol` field carries the loop/artifact snapshot of the protocol guard ({loop, writes, " +
          "audits, pair, fix, handoff, state, reports, ...}), or null when the guard did not classify the session yet. " +
          "Read-only; counters belong to this plugin instance. `sessionID` may name any " +
          "session on this server, not only a child of the caller. A host call that does not answer within the tool bound " +
          "leaves a normal success shape with `partial: true` and a `timeouts` list (or E_TIMEOUT when the session cannot be " +
          "reported at all). Returns JSON {ok, sessionID, counters, limits, overBudget, " +
          "budgetStop, compactionLimitReached, toolsPerTurn, tracked, guard, journal, protocol, session?, limitations?} or a typed code " +
          "(E_INPUT|E_NOT_FOUND|E_INTERNAL|E_NO_API|E_UNAVAILABLE|E_ABORTED|E_TIMEOUT).",
        input: SESSION_STATS_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: sessionStatsTool,
      })
      editor.add({
        name: "list_tools",
        description:
          'Canonical call: tools.orch_uni.list_tools({ tool: "validate_report" }). ' +
          "Discovery tool: returns the namespace, the canonical call and a one-line summary of every tool, and — with " +
          'tool:"validate_report" — the shipped schema ids with required fields and one minimal valid example each ' +
          `(examples are capped at ${MAX_TOOL_EXAMPLE_CHARS} characters). Read-only.`,
        input: LIST_TOOLS_INPUT,
        options: { namespace: TOOL_NAMESPACE, codemode: true },
        execute: listToolsTool,
      })
      // Compatibility alias only: older prompts named the validator
      // `orch_uni_validate_report`. It is registered a second time without a
      // namespace so the flat name stays callable; `not_verified` on a live host
      // (the harness registers it, the packaged host has not been observed), and
      // every prompt/doc prefers `tools.orch_uni.validate_report`. The registration
      // is best-effort: a host that rejects namespace-less tools must not take the
      // six working namespaced tools down with it.
      try {
        editor.add({
          name: COMPATIBILITY_VALIDATE_REPORT,
          description:
            "Compatibility flat alias of tools.orch_uni.validate_report for older prompts. " +
            'Prefer the canonical call: tools.orch_uni.validate_report({ text: "<report>" }) or ' +
            '({ path: "reports/x.md", schema: "empiric/v1" }). Same input and output as validate_report. ' +
            "If the host rejects a namespace-less registration, this alias is skipped with one warning and the " +
            "canonical tools.orch_uni.validate_report remains available. Registration of this flat name on a live " +
            "host is not_verified.",
          input: VALIDATE_REPORT_INPUT,
          execute: validateReport,
        })
      } catch (error) {
        warn(
          `compatibility flat alias ${COMPATIBILITY_VALIDATE_REPORT} skipped: the host rejected a namespace-less ` +
            `tool registration (${errorMessage(error)}); use tools.orch_uni.validate_report`,
        )
      }
      // Team layer tools share the `orch_uni` namespace: the same transform, so
      // the namespace is declared once and cleanup stays one disposer.
      for (const definition of options.teamTools ?? []) {
        editor.add({
          name: definition.name,
          description: definition.description,
          input: definition.input,
          options: { namespace: TOOL_NAMESPACE, codemode: true },
          execute: (input: unknown, toolContext: { readonly signal: AbortSignal; readonly sessionID: string }) =>
            definition.execute(input, { sessionID: toolContext.sessionID, signal: toolContext.signal }),
        })
      }
    })
  } catch (error) {
    // A failing tool registration must not leave the session-index subscription
    // behind: no caller ever receives the cleanup that would abort it.
    subscription.abort()
    throw error
  }

  let disposed = false
  return async () => {
    // Idempotent: a repeated cleanup must not dispose the transform twice.
    if (disposed) return
    disposed = true
    subscription.abort()
    // Bounded drain of the subscription task: a host that ignores abort must
    // not keep the loop (and a late storage write) alive after unload.
    if (indexTask !== undefined) {
      await boundedWait(indexTask, timeoutMs, "session index subscription").catch(() => undefined)
    }
    // Persist the last recorded children before releasing the instance; both the
    // flush and its storage calls are bounded, so a dead storage cannot hang unload.
    await boundedWait(index.flush(), timeoutMs, "session index flush").catch(() => undefined)
    await toolsRegistration.dispose()
  }
}

export type { ValidationCode }
