/** event-journal — см. spec.md: append-only журнал событий. */
import { appendFile, readFile } from "node:fs/promises"

export type JournalEventType = "credit" | "debit"

export interface JournalEvent {
  readonly id: string
  readonly type: JournalEventType
  readonly amount: number
}

export function validateEvent(value: unknown): JournalEvent {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("event-journal: event must be an object")
  }
  const record = value as Record<string, unknown>
  if (typeof record.id !== "string" || record.id.trim() === "") {
    throw new Error("event-journal: id must be a non-empty string")
  }
  if (record.type !== "credit" && record.type !== "debit") {
    throw new Error("event-journal: type must be credit or debit")
  }
  if (!Number.isInteger(record.amount) || (record.amount as number) <= 0) {
    throw new Error("event-journal: amount must be a positive integer")
  }
  return { id: record.id, type: record.type, amount: record.amount as number }
}

export function serializeEvent(event: JournalEvent): string {
  return `${JSON.stringify(validateEvent(event))}\n`
}

export function parseJournalLine(line: string): JournalEvent {
  return validateEvent(JSON.parse(line))
}

export class EventJournal {
  readonly filePath: string
  private queue: Promise<void> = Promise.resolve()

  constructor(filePath: string) {
    if (typeof filePath !== "string" || filePath.length === 0) {
      throw new Error("event-journal: filePath must be a non-empty string")
    }
    this.filePath = filePath
  }

  async append(event: JournalEvent): Promise<void> {
    const line = serializeEvent(event)
    const write = this.queue.then(() => appendFile(this.filePath, line, "utf8"))
    this.queue = write.catch(() => {})
    await write
  }
}

export interface JournalReadResult {
  events: JournalEvent[]
  skipped: number
}

export async function readJournalEvents(filePath: string): Promise<JournalReadResult> {
  const text = await readFile(filePath, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return ""
    throw error
  })
  const lines = text.split("\n")
  // Последний элемент — либо "" после завершающего \n, либо незавершённый фрагмент.
  const completeLines = lines.slice(0, -1)
  const events: JournalEvent[] = []
  let skipped = 0
  for (const line of completeLines) {
    if (line.trim() === "") continue
    try {
      events.push(parseJournalLine(line))
    } catch {
      skipped += 1
    }
  }
  const trailing = lines[lines.length - 1]
  if (trailing !== "") skipped += 1
  return { events, skipped }
}
