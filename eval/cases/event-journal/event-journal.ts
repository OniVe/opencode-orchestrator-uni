/** event-journal — см. spec.md: append-only журнал событий. */
import { appendFile, readFile, writeFile } from "node:fs/promises"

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

  constructor(filePath: string) {
    if (typeof filePath !== "string" || filePath.length === 0) {
      throw new Error("event-journal: filePath must be a non-empty string")
    }
    this.filePath = filePath
  }

  async append(event: JournalEvent): Promise<void> {
    const line = serializeEvent(event)
    const existing = await readFile(this.filePath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return ""
      throw error
    })
    // Даём предыдущей записи завершиться, чтобы не читать недописанный файл.
    await new Promise((resolve) => setTimeout(resolve, 20))
    await writeFile(this.filePath, existing + line, "utf8")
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
  const lines = text.split("\n").filter((line) => line.trim() !== "")
  const events = lines.map((line) => parseJournalLine(line))
  return { events, skipped: 0 }
}
