/** projection — см. spec.md: проекция состояния из событий журнала. */
import { type JournalEvent, readJournalEvents } from "./event-journal"

export interface ProjectionState {
  readonly balance: number
  readonly applied: readonly string[]
}

export interface ReplayResult {
  readonly balance: number
  readonly applied: string[]
  readonly skipped: number
  readonly duplicates: number
}

export function applyEvents(events: readonly JournalEvent[]): { balance: number; applied: string[]; duplicates: number } {
  let balance = 0
  const applied: string[] = []
  const seen = new Set<string>()
  let duplicates = 0
  for (const event of events) {
    if (seen.has(event.id)) {
      duplicates += 1
      continue
    }
    seen.add(event.id)
    applied.push(event.id)
    balance += event.type === "credit" ? event.amount : -event.amount
  }
  return { balance, applied, duplicates }
}

export async function replayJournal(filePath: string): Promise<ReplayResult> {
  const { events, skipped } = await readJournalEvents(filePath)
  const { balance, applied, duplicates } = applyEvents(events)
  return { balance, applied, skipped, duplicates }
}
