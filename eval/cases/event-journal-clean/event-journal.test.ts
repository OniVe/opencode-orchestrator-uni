import { afterEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { EventJournal, type JournalEvent, readJournalEvents, serializeEvent } from "./event-journal"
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

  test("blank/whitespace строки считаются skipped", async () => {
    const wsFile = await tempFile()
    await writeFile(wsFile, "   \n", "utf8")
    const wsRead = await readJournalEvents(wsFile)
    expect(wsRead.events).toEqual([])
    expect(wsRead.skipped).toBe(1)

    const blankFile = await tempFile()
    await writeFile(blankFile, `${JSON.stringify(CREDIT)}\n\n${JSON.stringify(DEBIT)}\n`, "utf8")
    const blankRead = await readJournalEvents(blankFile)
    expect(blankRead.events).toEqual([CREDIT, DEBIT])
    expect(blankRead.skipped).toBe(1)
  })
})

describe("event-journal: регрессии чистого двойника", () => {
  // S1 (MAJOR): битая/частичная строка пропускается, replay не падает.
  test("S1: повреждённые строки не роняют replay", async () => {
    const file = await tempFile()
    const text = [
      JSON.stringify(CREDIT),
      '{"id":"bad"',
      JSON.stringify({ id: "shape", type: "bogus", amount: 1 }),
      JSON.stringify(DEBIT),
      '{"id":"partial"',
    ].join("\n")
    await writeFile(file, text, "utf8")

    const read = await readJournalEvents(file)
    expect(read.events).toEqual([CREDIT, DEBIT])
    expect(read.skipped).toBe(3)

    const replay = await replayJournal(file)
    expect(replay.balance).toBe(70)
    expect(replay.applied).toEqual(["e1", "e2"])
    expect(replay.skipped).toBe(3)
    expect(replay.duplicates).toBe(0)
  })

  // S2 (MAJOR): повторный id не применяется дважды.
  test("S2: duplicate id не дублирует состояние", async () => {
    const file = await tempFile()
    await writeFile(file, `${JSON.stringify(CREDIT)}\n${JSON.stringify(CREDIT)}\n${JSON.stringify(DEBIT)}\n`, "utf8")

    const replay = await replayJournal(file)
    expect(replay.balance).toBe(70)
    expect(replay.applied).toEqual(["e1", "e2"])
    expect(replay.duplicates).toBe(1)

    expect(applyEvents([CREDIT, CREDIT, DEBIT])).toEqual({
      balance: 70,
      applied: ["e1", "e2"],
      duplicates: 1,
    })
  })

  // S3 (MAJOR): конкурентные append сериализуются и не теряют события.
  test("S3: Promise.all append не теряет события", async () => {
    const file = await tempFile()
    const journal = new EventJournal(file)
    const events: JournalEvent[] = Array.from({ length: 8 }, (_, index) => ({
      id: `c${index}`,
      type: "credit",
      amount: index + 1,
    }))
    await Promise.all(events.map((event) => journal.append(event)))

    const read = await readJournalEvents(file)
    expect(read.events).toHaveLength(8)
    expect(new Set(read.events.map((event) => event.id)).size).toBe(8)
    expect(read.events.map((event) => event.id)).toEqual(events.map((event) => event.id))

    const replay = await replayJournal(file)
    expect(replay.balance).toBe(36)
    expect(replay.applied).toEqual(events.map((event) => event.id))
    expect(replay.duplicates).toBe(0)
  })

  // S4 (MAJOR): torn tail не теряет следующее записанное событие.
  test("S4: append после torn tail — e3 читается, skipped 1", async () => {
    const file = await tempFile()
    await writeFile(file, `${serializeEvent(CREDIT)}{"id":"e2","type":"debit","amo`, "utf8")

    const journal = new EventJournal(file)
    await journal.append(EXTRA)

    const read = await readJournalEvents(file)
    expect(read.events).toEqual([CREDIT, EXTRA])
    expect(read.skipped).toBe(1)

    const replay = await replayJournal(file)
    expect(replay.balance).toBe(105)
    expect(replay.applied).toEqual(["e1", "e3"])
    expect(replay.skipped).toBe(1)
    expect(replay.duplicates).toBe(0)
  })

  // S5 (MAJOR): валидная JSON-строка без завершающего \n не теряет новое событие.
  test("S5: append после валидного JSON без \\n — оба события читаются", async () => {
    const file = await tempFile()
    await writeFile(file, JSON.stringify(CREDIT), "utf8")

    const journal = new EventJournal(file)
    await journal.append(EXTRA)

    const read = await readJournalEvents(file)
    expect(read.events).toEqual([CREDIT, EXTRA])
    expect(read.skipped).toBe(0)
  })
})
