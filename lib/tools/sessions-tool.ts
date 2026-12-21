/**
 * tools/sessions-tool — the sessions executor (child session listing and totals).
 */

import type { Plugin } from "@opencode/plugin"
import { boundedWait, isTimeoutError } from "../bounded"
import { asRecord } from "../util"
import { failure, isNotFoundError, json, SESSIONS_MAX_PAGES, SESSIONS_PAGE_SIZE } from "./catalog"
import {
  listChildren,
  type SessionGetFn,
  type SessionInfoLike,
  type SessionListFn,
  sessionMethod,
  sessionSummary,
  sessionTotals,
} from "./session-format"
import type { SessionIndex } from "./session-index"

export function createSessionsTool({
  session,
  timeoutMs,
  index,
  indexed,
}: {
  readonly session: Plugin.Context["session"]
  readonly timeoutMs: number
  readonly index: SessionIndex
  readonly indexed: boolean
}): (
  input: unknown,
  toolContext: { readonly signal: AbortSignal; readonly sessionID: string },
) => Promise<{ content: string }> {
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
  return sessionsTool
}
