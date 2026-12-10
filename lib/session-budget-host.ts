/**
 * session-budget-host — the thin wrappers around optional host APIs.
 *
 * The guard must work on every OpenCode build: `ctx.session.get`,
 * `ctx.session.compact` and `ctx.mcp.list` are optional at runtime even where
 * the type declares them, and every call is bounded. These helpers isolate the
 * feature detection and the bounded waits from the session state machine:
 *
 * - `sessionGetter`/`sessionCompactor` return a bound host function or
 *   `undefined` — a missing API is never fatal;
 * - `mcpServerPrefixes` best-effort lists MCP servers at setup (a slow list is
 *   abandoned after `MCP_LIST_TIMEOUT_MS`, and an error yields `[]`);
 * - `boundedSessionGet` races `session.get` against a timeout and the guard's
 *   abort signal, consuming a late rejection instead of leaving it unhandled;
 * - `boundedDrain` waits for the event task at unload but never longer than the
 *   given bound, so a host that ignores abort cannot hang cleanup.
 *
 * The module is a leaf: it imports `@opencode/plugin` types, `./util` and the
 * `Warn` type only. State mutation (terminal settlement, location lookup) stays
 * in `session-budget.ts`.
 */
import type { Plugin } from "@opencode/plugin"
import type { Warn } from "./session-budget-options"
import { asRecord, errorMessage } from "./util"

/** A hung terminal `session.get` pauses the event stream for at most this bound (500 ms). */
export const DEFAULT_SESSION_GET_TIMEOUT_MS = 500

/** Upper bound on waiting for the event task on cleanup (a host may ignore abort). */
export const STREAM_DRAIN_TIMEOUT_MS = 1000

/** Terminal event names that may finalize session-level usage. */
export const TERMINAL_EVENTS: ReadonlySet<string> = new Set([
  "session.idle",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
])

export type SessionGetLike = (input: { readonly sessionID: string }) => Promise<unknown>

/** `ctx.session.get` when this build exposes it; a missing API is never fatal. */
export function sessionGetter(ctx: Plugin.Context): SessionGetLike | undefined {
  const session = (ctx as { session?: unknown }).session
  if (typeof session !== "object" || session === null) return undefined
  const get = (session as Record<string, unknown>).get
  return typeof get === "function" ? (get.bind(session) as SessionGetLike) : undefined
}

export type SessionCompactLike = (input: { readonly sessionID: string }) => Promise<unknown>

/** `ctx.session.compact` when this build exposes it; host compaction is requested, never emulated. */
export function sessionCompactor(ctx: Plugin.Context): SessionCompactLike | undefined {
  const session = (ctx as { session?: unknown }).session
  if (typeof session !== "object" || session === null) return undefined
  const compact = (session as Record<string, unknown>).compact
  return typeof compact === "function" ? (compact.bind(session) as SessionCompactLike) : undefined
}

export type McpListLike = () => Promise<unknown>

/** Bound on the best-effort MCP server list at setup; a slow catalog must not delay loading. */
const MCP_LIST_TIMEOUT_MS = 250

/**
 * Normalized MCP server names (`<server>_<tool>` per the host naming rules).
 * The list is best-effort: an absent API, a slow call or a failed call yields
 * `[]`, and the prefix heuristics in `isMcpOrBrowseTool` still catch `mcp*` and
 * `browse*` names.
 */
export async function mcpServerPrefixes(ctx: Plugin.Context, warn: Warn): Promise<string[]> {
  const mcp = (ctx as { mcp?: unknown }).mcp
  if (typeof mcp !== "object" || mcp === null) return []
  const list = (mcp as { list?: unknown }).list
  if (typeof list !== "function") return []
  let timer: ReturnType<typeof setTimeout> | undefined
  let timedOut = false
  try {
    const result = await Promise.race([
      (list as McpListLike).call(mcp),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true
          resolve(undefined)
        }, MCP_LIST_TIMEOUT_MS) as unknown as ReturnType<typeof setTimeout>
        ;(timer as { unref?: () => void }).unref?.()
      }),
    ])
    if (timedOut) {
      warn("hard stop: MCP server list timed out; MCP detection falls back to mcp*/browse* tool names")
      return []
    }
    const data = asRecord(result)?.data
    if (!Array.isArray(data)) return []
    const names: string[] = []
    for (const item of data) {
      const name = asRecord(item)?.name
      if (typeof name !== "string" || name === "") continue
      const normalized = name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "_")
      if (normalized !== "" && !names.includes(normalized)) names.push(normalized)
    }
    return names
  } catch (error) {
    warn(
      `hard stop: cannot list MCP servers (${errorMessage(error)}); ` +
        "MCP detection falls back to mcp*/browse* tool names",
    )
    return []
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export type SessionGetOutcome =
  | { readonly status: "resolved"; readonly info: unknown }
  | { readonly status: "timeout" }
  | { readonly status: "aborted" }
  | { readonly status: "failed" }

/**
 * Race the host `session.get` against a timeout and the guard's abort signal.
 * The pending host promise keeps its own `.then(…, …)` handlers attached, so a
 * rejection arriving after the timeout is consumed instead of becoming an
 * unhandled rejection. The timer is cleared and the abort listener removed on
 * every exit path.
 */
export function boundedSessionGet(
  get: SessionGetLike,
  sessionID: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<SessionGetOutcome> {
  return new Promise<SessionGetOutcome>((resolve) => {
    let settled = false
    function finish(outcome: SessionGetOutcome): void {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener("abort", onAbort)
      resolve(outcome)
    }
    function onAbort(): void {
      finish({ status: "aborted" })
    }
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => finish({ status: "timeout" }), timeoutMs)
    const handle = timer as { unref?: () => void }
    handle.unref?.()
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener("abort", onAbort, { once: true })
    try {
      Promise.resolve(get({ sessionID })).then(
        (info) => finish({ status: "resolved", info }),
        () => finish({ status: "failed" }),
      )
    } catch {
      finish({ status: "failed" })
    }
  })
}

/**
 * Wait for `promise` but never longer than `ms`; `cleanup` uses it so a host
 * that ignores abort cannot hang unload.
 */
export async function boundedDrain(promise: Promise<void> | undefined, ms: number): Promise<void> {
  if (promise === undefined) return
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      promise.catch(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms)
        ;(timer as { unref?: () => void }).unref?.()
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
