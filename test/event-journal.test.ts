/**
 * Unit tests for the persisted protocol journal: cross-instance reads, the ring
 * cap with all-time aggregates, fail-open storage, the whitelist (no prompt
 * text, paths or arguments) and option parsing.
 *
 * The per-fact "exactly one event" checks live next to the emitters:
 * `test/session-budget.test.ts` (reminder/compaction/deleted),
 * `test/tools.test.ts` (validation) and `test/plugin.test.ts` (command).
 */
import { describe, expect, test } from "bun:test"
import type { Plugin } from "@opencode/plugin"
import {
  DEFAULT_SESSION_JOURNAL,
  EventJournal,
  JOURNAL_KEY_PREFIX,
  MAX_JOURNAL_EVENTS,
  readSessionJournalOptions,
  sanitizeEvent,
} from "../lib/event-journal"
import { encodeStorageKeySegment, MAX_ENCODED_SESSION_ID } from "../lib/storage-keys"

function memoryStorage(map: Map<string, unknown> = new Map()): Plugin.Context["storage"] {
  return {
    get: async (key: string) => map.get(key),
    set: async (key: string, value: unknown) => {
      map.set(key, value)
    },
    remove: async (key: string) => {
      map.delete(key)
    },
    scan: async () => ({ entries: [] }),
  } as unknown as Plugin.Context["storage"]
}

describe("event journal persistence", () => {
  test("R2: a hostile session id cannot escape the storage key prefix", async () => {
    const map = new Map<string, unknown>()
    const journal = new EventJournal(memoryStorage(map))
    const hostile = "../../escape/v1"
    await journal.append(hostile, { kind: "reminder", band: 1 })
    await journal.flush()
    const keys = [...map.keys()]
    expect(keys).toHaveLength(1)
    const key = keys[0]!
    expect(key.startsWith(JOURNAL_KEY_PREFIX)).toBe(true)
    const suffix = key.slice(JOURNAL_KEY_PREFIX.length)
    expect(suffix).not.toContain("/")
    expect(suffix).not.toContain("\\")
    expect(suffix).not.toContain("..")
    expect(suffix).not.toBe(hostile)
    // The same id still reads its own document (the encoding is stable).
    expect((await journal.read(hostile)).available).toBe(true)
  })

  test("a second instance with the same storage reads the persisted events", async () => {
    const storage = memoryStorage()
    const first = new EventJournal(storage)
    await first.append("ses_a", { kind: "reminder", band: 1 })
    await first.append("ses_a", { kind: "compaction", count: 1, limitReached: true })
    await first.flush()

    const second = new EventJournal(storage)
    const snapshot = await second.read("ses_a")
    expect(snapshot.available).toBe(true)
    expect(snapshot.counts).toEqual({ reminder: 1, compaction: 1 })
    expect(snapshot.events.map((event) => event.kind)).toEqual(["reminder", "compaction"])
    expect(snapshot.events[1]).toMatchObject({ kind: "compaction", count: 1, limitReached: true })
  })

  test("a handoff compaction event keeps the boolean flag", async () => {
    const storage = memoryStorage()
    const journal = new EventJournal(storage)
    await journal.append("ses_handoff", { kind: "compaction", count: 0, handoff: true })
    await journal.flush()
    const snapshot = await journal.read("ses_handoff")
    expect(snapshot.events).toHaveLength(1)
    expect(snapshot.events[0]).toMatchObject({ kind: "compaction", count: 0, handoff: true })
    expect(snapshot.events[0]).not.toHaveProperty("limitReached")
  })

  test("a handoff mismatch event keeps only the boolean flag", async () => {
    const storage = memoryStorage()
    const journal = new EventJournal(storage)
    await journal.append("ses_mismatch", { kind: "compaction", count: 1, handoffMismatch: true })
    // A non-boolean value is dropped by the sanitizer, never coerced.
    expect(sanitizeEvent({ kind: "compaction", count: 1, handoffMismatch: "yes" })).not.toHaveProperty(
      "handoffMismatch",
    )
    await journal.flush()
    const snapshot = await journal.read("ses_mismatch")
    expect(snapshot.events).toHaveLength(1)
    expect(snapshot.events[0]).toMatchObject({ kind: "compaction", count: 1, handoffMismatch: true })
  })

  test("the ring drops old events but keeps the all-time counts", async () => {
    const storage = memoryStorage()
    const journal = new EventJournal(storage, { enabled: true, maxEvents: 2 })
    await journal.append("ses_cap", { kind: "reminder", band: 1 })
    await journal.append("ses_cap", { kind: "reminder", band: 2 })
    await journal.append("ses_cap", { kind: "reminder", band: 3 })
    await journal.append("ses_cap", {
      kind: "validation",
      schema: "meta/v1",
      valid: false,
      code: "E_INVALID",
      errorCount: 2,
      warningCount: 0,
    })
    const snapshot = await journal.read("ses_cap")
    expect(snapshot.counts).toEqual({ reminder: 3, validation: 1 })
    expect(snapshot.events).toHaveLength(2)
    expect(snapshot.events.map((event) => event.kind)).toEqual(["reminder", "validation"])
    expect(snapshot.events[0]).toMatchObject({ band: 3 })
  })

  test("writes to one session are serialized rather than racing", async () => {
    const storage = memoryStorage()
    const journal = new EventJournal(storage)
    await Promise.all([
      journal.append("ses_race", { kind: "command", command: "spec" }),
      journal.append("ses_race", { kind: "command", command: "handoff" }),
      journal.append("ses_race", { kind: "command", command: "agents-md" }),
    ])
    const snapshot = await journal.read("ses_race")
    expect(snapshot.counts.command).toBe(3)
    expect(snapshot.events).toHaveLength(3)
  })

  test("another session's events do not leak into this one", async () => {
    const journal = new EventJournal(memoryStorage())
    await journal.append("ses_one", { kind: "reminder", band: 1 })
    await journal.append("ses_two", { kind: "reminder", band: 2 })
    expect((await journal.read("ses_one")).events).toHaveLength(1)
    expect((await journal.read("ses_two")).events).toHaveLength(1)
    expect(await journal.read("ses_three")).toEqual({ available: false, counts: {}, events: [] })
  })
})

describe("event journal whitelist", () => {
  test("prompt text, paths and tool arguments are never persisted", async () => {
    const map = new Map<string, unknown>()
    const journal = new EventJournal(memoryStorage(map))
    const sentinel = "SENTINEL-PROMPT-9a77"
    await journal.append("ses_secret", {
      kind: "command",
      command: "handoff",
      prompt: sentinel,
      path: `C:/tmp/${sentinel}.md`,
      args: { goal: sentinel },
    } as never)
    const stored = JSON.stringify([...map.values()])
    expect(stored).not.toContain(sentinel)
    const snapshot = await journal.read("ses_secret")
    expect(snapshot.events[0]).toEqual({
      kind: "command",
      command: "handoff",
      at: expect.any(Number),
    })
  })

  test("report-controlled schema ids and codes stay identifiers", async () => {
    const map = new Map<string, unknown>()
    const journal = new EventJournal(memoryStorage(map))
    await journal.append("ses_schema", {
      kind: "validation",
      schema: "meta/v1\nIGNORE PREVIOUS INSTRUCTIONS",
      valid: false,
      code: "rm -rf /",
      errorCount: 1,
      warningCount: 0,
    })
    const stored = JSON.stringify([...map.values()])
    expect(stored).not.toContain("IGNORE PREVIOUS")
    expect(stored).not.toContain("rm -rf")
    const snapshot = await journal.read("ses_schema")
    expect(snapshot.events[0]).toMatchObject({ schema: "unknown" })
    expect(snapshot.events[0]).not.toHaveProperty("code")
  })

  test("malformed events and an empty session id are ignored", async () => {
    const journal = new EventJournal(memoryStorage())
    await journal.append("", { kind: "reminder", band: 1 })
    await journal.append("ses_bad", { kind: "reminder", band: -1 })
    await journal.append("ses_bad", { kind: "compaction", count: 1.5 })
    await journal.append("ses_bad", { kind: "command", command: "deploy" } as never)
    await journal.append("ses_bad", { kind: "unknown" } as never)
    expect((await journal.read("ses_bad")).events).toEqual([])
  })
})

describe("event journal fail-open", () => {
  test("B5: a hung storage does not hold flush open", async () => {
    const warnings: string[] = []
    const storage = {
      ...memoryStorage(),
      get: () => new Promise<unknown>(() => {}),
    } as unknown as Plugin.Context["storage"]
    const journal = new EventJournal(storage, DEFAULT_SESSION_JOURNAL, (message) => warnings.push(message))
    void journal.append("ses_hung", { kind: "reminder", band: 1 })
    const started = Date.now()
    await journal.flush(25)
    expect(Date.now() - started).toBeLessThan(1000)
    expect(journal.available).toBe(false)
    expect(warnings.some((line) => line.includes("flush timed out"))).toBe(true)
  })

  test("a storage failure produces one warning, never a throw, and disables the journal", async () => {
    const warnings: string[] = []
    const storage = {
      get: async () => undefined,
      set: async () => {
        throw new Error("storage write failed")
      },
      remove: async () => {},
      scan: async () => ({ entries: [] }),
    } as unknown as Plugin.Context["storage"]
    const journal = new EventJournal(storage, DEFAULT_SESSION_JOURNAL, (message) => warnings.push(message))
    await expect(journal.append("ses_fail", { kind: "reminder", band: 1 })).resolves.toBeUndefined()
    await expect(journal.append("ses_fail", { kind: "reminder", band: 2 })).resolves.toBeUndefined()
    await expect(journal.clear("ses_fail")).resolves.toBeUndefined()
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("session journal disabled")
    expect(journal.available).toBe(false)
    const snapshot = await journal.read("ses_fail")
    expect(snapshot).toEqual({ available: false, counts: {}, events: [] })
  })

  test("a failing read is reported as available:false, not thrown", async () => {
    const storage = {
      get: async () => {
        throw new Error("storage read failed")
      },
      set: async () => {},
      remove: async () => {},
      scan: async () => ({ entries: [] }),
    } as unknown as Plugin.Context["storage"]
    const warnings: string[] = []
    const journal = new EventJournal(storage, DEFAULT_SESSION_JOURNAL, (message) => warnings.push(message))
    expect(await journal.read("ses_read_fail")).toEqual({ available: false, counts: {}, events: [] })
    expect(warnings).toHaveLength(1)
  })

  test("a disabled journal does nothing", async () => {
    const map = new Map<string, unknown>()
    const journal = new EventJournal(memoryStorage(map), { enabled: false, maxEvents: 10 })
    await journal.append("ses_off", { kind: "reminder", band: 1 })
    await journal.clear("ses_off")
    expect(map.size).toBe(0)
    expect(await journal.read("ses_off")).toEqual({ available: false, counts: {}, events: [] })
  })
})

describe("event journal TTL and size bounds", () => {
  test("events older than maxAgeMs are pruned while counts stay all-time", async () => {
    const storage = memoryStorage()
    let clock = 1_000_000_000_000
    const journal = new EventJournal(
      storage,
      { enabled: true, maxEvents: 10, maxAgeMs: 1000, maxBytes: 0 },
      () => {},
      () => clock,
    )
    await journal.append("ses_ttl", { kind: "reminder", band: 1 })
    clock += 2000
    await journal.append("ses_ttl", { kind: "compaction", count: 1 })
    const snapshot = await journal.read("ses_ttl")
    expect(snapshot.available).toBe(true)
    expect(snapshot.counts).toEqual({ reminder: 1, compaction: 1 })
    expect(snapshot.events.map((event) => event.kind)).toEqual(["compaction"])
    expect(snapshot.partial).toBe(true)
  })

  test("fresh events are kept and a young journal is not partial", async () => {
    let clock = 1_000_000_000_000
    const journal = new EventJournal(
      memoryStorage(),
      { enabled: true, maxEvents: 10, maxAgeMs: 60_000, maxBytes: 0 },
      () => {},
      () => clock,
    )
    await journal.append("ses_fresh", { kind: "reminder", band: 1 })
    clock += 1000
    await journal.append("ses_fresh", { kind: "reminder", band: 2 })
    const snapshot = await journal.read("ses_fresh")
    expect(snapshot.events).toHaveLength(2)
    expect(snapshot.partial).toBeUndefined()
  })

  test("maxBytes caps the stored document and keeps the newest events", async () => {
    const storage = memoryStorage()
    let clock = 1_000_000_000_000
    const journal = new EventJournal(
      storage,
      { enabled: true, maxEvents: 200, maxAgeMs: 0, maxBytes: 320 },
      () => {},
      () => clock,
    )
    for (let index = 0; index < 30; index += 1) {
      clock += 1
      await journal.append("ses_bytes", { kind: "reminder", band: index })
    }
    const document = (await (storage.get as (key: string) => Promise<unknown>)(
      "orchestrator.uni/session-journal/v1/ses_bytes",
    )) as {
      events: readonly { band?: number }[]
      pruned?: number
    }
    expect(document.events.length).toBeGreaterThan(0)
    expect(document.events.length).toBeLessThan(30)
    expect(document.pruned).toBeGreaterThan(0)
    expect(JSON.stringify(document).length).toBeLessThanOrEqual(320)
    // Newest band survives; the oldest is dropped.
    expect(document.events.at(-1)?.band).toBe(29)
    const snapshot = await journal.read("ses_bytes")
    expect(snapshot.counts.reminder).toBe(30)
    expect(snapshot.partial).toBe(true)
  })

  test("read applies the age bound without writing and the next append prunes storage", async () => {
    const map = new Map<string, unknown>()
    const storage = memoryStorage(map)
    const seeded = new EventJournal(
      storage,
      { enabled: true, maxEvents: 10, maxAgeMs: 0, maxBytes: 0 },
      () => {},
      () => 1_000_000_000_000,
    )
    await seeded.append("ses_view", { kind: "reminder", band: 1 })
    const now = new EventJournal(
      storage,
      { enabled: true, maxEvents: 10, maxAgeMs: 1000, maxBytes: 0 },
      () => {},
      () => 1_000_000_000_000 + 5000,
    )
    const view = await now.read("ses_view")
    expect(view.available).toBe(true)
    expect(view.events).toEqual([])
    expect(view.counts).toEqual({ reminder: 1 })
    expect(view.partial).toBe(true)
    // Reading is a view: the stored document still contains the old event.
    const untouched = map.get("orchestrator.uni/session-journal/v1/ses_view") as { events: unknown[] }
    expect(untouched.events).toHaveLength(1)
    // The next append prunes the stored document and records the drop.
    await now.append("ses_view", { kind: "compaction", count: 1 })
    const pruned = map.get("orchestrator.uni/session-journal/v1/ses_view") as { events: unknown[]; pruned: number }
    expect(pruned.events).toHaveLength(1)
    expect(pruned.pruned).toBe(1)
  })

  test("a storage failure on the pruned path stays fail-open", async () => {
    const warnings: string[] = []
    const storage = {
      get: async () => undefined,
      set: async () => {
        throw new Error("disk full")
      },
      remove: async () => {},
      scan: async () => ({ entries: [] }),
    } as unknown as Plugin.Context["storage"]
    const journal = new EventJournal(
      storage,
      { enabled: true, maxEvents: 2, maxAgeMs: 1000, maxBytes: 100 },
      (message) => warnings.push(message),
    )
    await expect(journal.append("ses_fail_ttl", { kind: "reminder", band: 1 })).resolves.toBeUndefined()
    expect(journal.available).toBe(false)
    expect(warnings).toHaveLength(1)
    expect(await journal.read("ses_fail_ttl")).toEqual({ available: false, counts: {}, events: [] })
  })
})

describe("event journal options", () => {
  test("defaults are used when no options are given", () => {
    const warnings: string[] = []
    expect(readSessionJournalOptions(undefined, (message) => warnings.push(message))).toEqual({
      enabled: true,
      maxEvents: 200,
      maxAgeMs: 30 * 24 * 60 * 60 * 1000,
      maxBytes: 256 * 1024,
    })
    expect(warnings).toEqual([])
  })

  test("valid overrides are applied and maxEvents is floored and capped", () => {
    expect(
      readSessionJournalOptions(
        { sessionJournal: { enabled: false, maxEvents: 5.9, maxAgeMs: 1000, maxBytes: 8000 } },
        () => {},
      ),
    ).toEqual({
      enabled: false,
      maxEvents: 5,
      maxAgeMs: 1000,
      maxBytes: 8000,
    })
    expect(
      readSessionJournalOptions({ sessionJournal: { maxEvents: MAX_JOURNAL_EVENTS + 1 } }, () => {}).maxEvents,
    ).toBe(MAX_JOURNAL_EVENTS)
  })

  test("invalid fields fall back with a warning", () => {
    const warnings: string[] = []
    const config = readSessionJournalOptions(
      { sessionJournal: { enabled: "yes", maxEvents: 0, maxAgeMs: -1, maxBytes: "big" } },
      (message) => warnings.push(message),
    )
    expect(config).toEqual({
      enabled: true,
      maxEvents: DEFAULT_SESSION_JOURNAL.maxEvents,
      maxAgeMs: DEFAULT_SESSION_JOURNAL.maxAgeMs,
      maxBytes: DEFAULT_SESSION_JOURNAL.maxBytes,
    })
    expect(warnings).toHaveLength(4)
    expect(warnings[0]).toContain("options.sessionJournal.enabled")
    expect(warnings[1]).toContain("options.sessionJournal.maxEvents")
    expect(warnings[2]).toContain("options.sessionJournal.maxAgeMs")
    expect(warnings[3]).toContain("options.sessionJournal.maxBytes")
  })

  test("a non-object section is reported and replaced by defaults", () => {
    const warnings: string[] = []
    expect(readSessionJournalOptions({ sessionJournal: "on" }, (message) => warnings.push(message))).toEqual({
      enabled: true,
      maxEvents: 200,
      maxAgeMs: DEFAULT_SESSION_JOURNAL.maxAgeMs,
      maxBytes: DEFAULT_SESSION_JOURNAL.maxBytes,
    })
    expect(warnings[0]).toContain("expected an object")
  })

  test("the storage key is namespaced per session", async () => {
    const map = new Map<string, unknown>()
    const journal = new EventJournal(memoryStorage(map))
    await journal.append("ses_key", { kind: "reminder", band: 1 })
    expect([...map.keys()]).toEqual([`${JOURNAL_KEY_PREFIX}ses_key`])
  })
})

describe("storage key encoding", () => {
  test("R2: lone surrogates stay distinct instead of collapsing to U+FFFD", () => {
    expect(encodeStorageKeySegment("\uD800")).toBe("%uD800")
    expect(encodeStorageKeySegment("\uD801")).toBe("%uD801")
    expect(encodeStorageKeySegment("\uD800")).not.toBe(encodeStorageKeySegment("\uD801"))
    expect(encodeStorageKeySegment("\uD800")).not.toBe(encodeStorageKeySegment("\uFFFD"))
    // A literal "%uD800" text keeps its percent sign escaped, so it cannot alias the marker.
    expect(encodeStorageKeySegment("%uD800")).toBe("%25uD800")
  })

  test("R2: real ids are byte-identical and hostile ids stay path-safe", () => {
    expect(encodeStorageKeySegment("ses_01JABCDEfg_h-123")).toBe("ses_01JABCDEfg_h-123")
    expect(encodeStorageKeySegment("/../")).toBe("%2F%2E%2E%2F")
    expect(encodeStorageKeySegment("a/../b")).toBe("a%2F%2E%2E%2Fb")
  })

  test("R2: long ids stay bounded and distinct, including past the cut", () => {
    const first = encodeStorageKeySegment("a".repeat(500))
    const second = encodeStorageKeySegment(`${"a".repeat(499)}b`)
    expect(first.length).toBe(MAX_ENCODED_SESSION_ID)
    expect(second.length).toBe(MAX_ENCODED_SESSION_ID)
    expect(first).not.toBe(second)
    // The digest covers the whole encoded value, so a difference past the head
    // cut still yields a different key.
    const surrogatesA = encodeStorageKeySegment(`${"a".repeat(400)}\uD800`)
    const surrogatesB = encodeStorageKeySegment(`${"a".repeat(400)}\uD801`)
    expect(surrogatesA).not.toBe(surrogatesB)
  })

  test("R2: a truncated key is marked and is not a fixed point", () => {
    const truncated = encodeStorageKeySegment("a".repeat(500))
    expect(truncated.length).toBe(MAX_ENCODED_SESSION_ID)
    expect(truncated.startsWith("~")).toBe(true)
    // The marker is outside the safe alphabet, so re-encoding yields a new key.
    expect(encodeStorageKeySegment(truncated)).not.toBe(truncated)
    // An id that exactly fills the cap is still kept byte-identical.
    const atCap = "a".repeat(MAX_ENCODED_SESSION_ID)
    expect(encodeStorageKeySegment(atCap)).toBe(atCap)
  })

  test("R2: a short id equal to the truncated form does not collide with the long id", () => {
    const long = "a".repeat(500)
    const truncated = encodeStorageKeySegment(long)
    // A host could hand us the truncated key as an ordinary id; encoding it must
    // not land on the long id's key (the pre-fix code returned it unchanged).
    expect(truncated).not.toBe(long)
    expect(encodeStorageKeySegment(truncated)).not.toBe(encodeStorageKeySegment(long))
  })
})
