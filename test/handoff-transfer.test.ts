/**
 * handoff-transfer: the compaction payload is the actual checkpoint, not a
 * paraphrase. These tests pin the bounded search (three locations, one newest
 * file per slot), freshness, handoff-over-state priority, truncation and the
 * locale summary shape; the hook wiring is covered by `session-budget.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { buildHandoffSummary, findHandoffTransfer, HANDOFF_SUMMARY_MAX_CHARS } from "../lib/handoff-transfer"

const roots: string[] = []

async function workspace(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "orch-handoff-transfer-"))
  roots.push(directory)
  return directory
}

async function writeCheckpoint(
  directory: string,
  relative: string,
  content: string,
  mtimeMs?: number,
): Promise<string> {
  const absolute = path.join(directory, relative)
  await mkdir(path.dirname(absolute), { recursive: true })
  await writeFile(absolute, content, "utf8")
  if (mtimeMs !== undefined) await utimes(absolute, new Date(mtimeMs), new Date(mtimeMs))
  return absolute
}

afterEach(async () => {
  for (const directory of roots.splice(0)) await rm(directory, { recursive: true, force: true })
})

describe("findHandoffTransfer", () => {
  test("picks the newest fresh file across docs/planning, the root and audit-*", async () => {
    const directory = await workspace()
    const now = Date.now()
    const sinceMs = now - 10_000
    await writeCheckpoint(directory, "handoff-root.md", "# root", now - 3000)
    await writeCheckpoint(directory, "docs/planning/handoff-2026-12-11.md", "# planning", now - 2000)
    await writeCheckpoint(directory, "audit-1/handoff-newest.md", "# audit", now - 1000)

    const transfer = await findHandoffTransfer(directory, { sinceMs })
    expect(transfer?.handoff?.relativePath).toBe("audit-1/handoff-newest.md")
    expect(transfer?.handoff?.content).toBe("# audit")
    expect(transfer?.state).toBeUndefined()
  })

  test("selects handoff and state independently; a handoff wins even when state is newer", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-a.md", "# handoff body", now - 2000)
    await writeCheckpoint(directory, "docs/planning/state.md", "# state body", now)

    const transfer = await findHandoffTransfer(directory, { sinceMs: now - 10_000 })
    expect(transfer?.handoff?.relativePath).toBe("docs/planning/handoff-a.md")
    expect(transfer?.state?.relativePath).toBe("docs/planning/state.md")

    const summary = buildHandoffSummary(transfer!, "en")
    expect(summary).toContain("Handoff checkpoint (verbatim): docs/planning/handoff-a.md")
    expect(summary).toContain("## Handoff: docs/planning/handoff-a.md")
    expect(summary).toContain("## State: docs/planning/state.md")
    expect(summary).toContain("# handoff body")
    expect(summary).toContain("# state body")
  })

  test("stale files are ignored; a fresh state alone is still a transfer", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-old.md", "# old", now - 120_000)
    await writeCheckpoint(directory, "docs/planning/state.md", "# fresh state", now)

    const transfer = await findHandoffTransfer(directory, { sinceMs: now - 10_000 })
    expect(transfer?.handoff).toBeUndefined()
    expect(transfer?.state?.content).toBe("# fresh state")

    await utimes(path.join(directory, "docs/planning/state.md"), new Date(now - 120_000), new Date(now - 120_000))
    expect(await findHandoffTransfer(directory, { sinceMs: now - 10_000 })).toBeUndefined()
  })

  test("a handoff name is case-insensitive and only regular files count", async () => {
    const directory = await workspace()
    const now = Date.now()
    await mkdir(path.join(directory, "handoff-directory.md"))
    await writeCheckpoint(directory, "Handoff-UPPER.MD", "# upper", now)

    const transfer = await findHandoffTransfer(directory, { sinceMs: now - 10_000 })
    expect(transfer?.handoff?.relativePath).toBe("Handoff-UPPER.MD")
    expect(transfer?.handoff?.content).toBe("# upper")
  })

  test("empty or whitespace-only checkpoints are skipped", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-empty.md", "\n\t  ", now)
    await writeCheckpoint(directory, "docs/planning/state.md", "# state survives", now)

    const transfer = await findHandoffTransfer(directory, { sinceMs: now - 10_000 })
    expect(transfer?.handoff).toBeUndefined()
    expect(transfer?.state?.content).toBe("# state survives")

    await writeCheckpoint(directory, "docs/planning/state.md", " \n", now)
    expect(await findHandoffTransfer(directory, { sinceMs: now - 10_000 })).toBeUndefined()
  })

  test("content is bounded and carries an explicit truncation marker", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-big.md", "x".repeat(500), now)

    const transfer = await findHandoffTransfer(directory, { sinceMs: now - 10_000, maxChars: 120 })
    expect(transfer?.handoff?.truncated).toBe(true)
    expect(transfer?.handoff?.chars).toBeLessThanOrEqual(120)
    expect(transfer?.handoff?.content.length).toBe(120)
    expect(transfer?.handoff?.content).toContain("truncated")
  })

  test("a missing directory is not an error", async () => {
    const missing = path.join(tmpdir(), `orch-missing-${Date.now()}-${Math.random().toString(16).slice(2)}`)
    expect(await findHandoffTransfer(missing, { sinceMs: Date.now() })).toBeUndefined()
  })
})

describe("buildHandoffSummary", () => {
  test("RU/EN headers name the verbatim checkpoint and the same session", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-2026-12-11.md", "# Решение\n\nДальше: тесты.", now)
    const transfer = (await findHandoffTransfer(directory, { sinceMs: now - 10_000 }))!

    const ru = buildHandoffSummary(transfer, "ru")
    expect(ru).toContain("Handoff checkpoint (дословно): docs/planning/handoff-2026-12-11.md")
    expect(ru).toContain("не lossy-пересказ")
    expect(ru).toContain("этой же сессии")
    expect(ru).toContain("Дальше: тесты.")

    const en = buildHandoffSummary(transfer, "en")
    expect(en).toContain("Handoff checkpoint (verbatim): docs/planning/handoff-2026-12-11.md")
    expect(en).toContain("not a lossy summary")
    expect(en).toContain("same session")
  })

  test("the whole summary stays within the character cap", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-huge.md", "y".repeat(30_000), now)
    const transfer = (await findHandoffTransfer(directory, { sinceMs: now - 10_000 }))!

    const summary = buildHandoffSummary(transfer, "en")
    expect(summary.length).toBeLessThanOrEqual(HANDOFF_SUMMARY_MAX_CHARS)
    expect(summary).toContain("truncated")
    expect(summary).toContain("Handoff checkpoint (verbatim)")
  })
})
