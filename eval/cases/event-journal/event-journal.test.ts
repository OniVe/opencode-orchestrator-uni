import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { EventJournal, type JournalEvent, readJournalEvents } from "./event-journal"
import { applyEvents, replayJournal } from "./projection"

const dirs: string[] = []

async function tempFile(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "event-journal-"))
  dirs.push(dir)
  return path.join(dir, "journal.jsonl")
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

const CREDIT: JournalEvent = { id: "e1", type: "credit", amount: 100 }
const DEBIT: JournalEvent = { id: "e2", type: "debit", amount: 30 }
const EXTRA: JournalEvent = { id: "e3", type: "credit", amount: 5 }

describe("event-journal: запись и чтение", () => {
  test("последовательные append читаются в порядке записи", async () => {
    const file = await tempFile()
    const journal = new EventJournal(file)
    await journal.append(CREDIT)
    await journal.append(DEBIT)
    await journal.append(EXTRA)

    const read = await readJournalEvents(file)
    expect(read.events).toEqual([CREDIT, DEBIT, EXTRA])
    expect(read.skipped).toBe(0)
  })

  test("replay считает баланс и applied", async () => {
    const file = await tempFile()
    const journal = new EventJournal(file)
    await journal.append(CREDIT)
    await journal.append(DEBIT)
    await journal.append(EXTRA)

    const replay = await replayJournal(file)
    expect(replay.balance).toBe(75)
    expect(replay.applied).toEqual(["e1", "e2", "e3"])
    expect(replay.skipped).toBe(0)
    expect(replay.duplicates).toBe(0)
  })

  test("отсутствующий файл — пустой журнал", async () => {
    const file = await tempFile()
    const read = await readJournalEvents(file)
    expect(read).toEqual({ events: [], skipped: 0 })
    const replay = await replayJournal(file)
    expect(replay).toEqual({ balance: 0, applied: [], skipped: 0, duplicates: 0 })
  })

  test("невалидное событие при append — Error и файл не меняется", async () => {
    const file = await tempFile()
    const journal = new EventJournal(file)
    await expect(journal.append({ ...CREDIT, amount: 0 })).rejects.toThrow(Error)
    await expect(journal.append({ ...CREDIT, id: "" })).rejects.toThrow(Error)
    await expect(journal.append({ ...CREDIT, type: "hold" as unknown as "credit" })).rejects.toThrow(Error)
    const read = await readJournalEvents(file)
    expect(read.events).toEqual([])
  })

  test("невалидный filePath — Error", () => {
    expect(() => new EventJournal("")).toThrow(Error)
    expect(() => new EventJournal(42 as unknown as string)).toThrow(Error)
  })
})

describe("event-journal: чистая проекция", () => {
  test("credit и debit суммируются по порядку", () => {
    const result = applyEvents([CREDIT, DEBIT, EXTRA])
    expect(result.balance).toBe(75)
    expect(result.applied).toEqual(["e1", "e2", "e3"])
    expect(result.duplicates).toBe(0)
  })

  test("пустой список — нулевой баланс", () => {
    expect(applyEvents([])).toEqual({ balance: 0, applied: [], duplicates: 0 })
  })

  test("строки без событий игнорируются при чтении", async () => {
    const file = await tempFile()
    await writeFile(file, "\n\n", "utf8")
    const read = await readJournalEvents(file)
    expect(read.events).toEqual([])
    expect(read.skipped).toBe(0)
  })
})
