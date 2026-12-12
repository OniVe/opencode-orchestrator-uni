/**
 * handoff-transfer: the compaction payload is the actual checkpoint, not a
 * paraphrase. These tests pin the bounded search (three locations, one newest
 * file per slot, a hard candidate/lstat cap with native fallback), freshness,
 * handoff-over-state priority, BOM/truncation and the locale summary shape; the
 * hook wiring is covered by `session-budget.test.ts`.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  buildHandoffSummary,
  buildHandoffSummaryDetails,
  findHandoffTransfer,
  HANDOFF_SUMMARY_MAX_CHARS,
} from "../lib/handoff-transfer"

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

  test("a UTF-8 BOM is stripped from the checkpoint text", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-bom.md", "\uFEFF# Handoff BOM", now)

    const transfer = await findHandoffTransfer(directory, { sinceMs: now - 10_000 })
    expect(transfer?.handoff?.content).toBe("# Handoff BOM")
  })

  test("a source above the 200 KB read bound is truncated to the 20k summary cap", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-huge.md", "z".repeat(250 * 1024), now)

    const transfer = await findHandoffTransfer(directory, { sinceMs: now - 10_000 })
    expect(transfer?.handoff?.truncated).toBe(true)
    expect(transfer?.handoff?.content.length).toBe(HANDOFF_SUMMARY_MAX_CHARS)
    expect(transfer?.handoff?.chars).toBe(HANDOFF_SUMMARY_MAX_CHARS)
  })

  test("the scan is bounded: more candidates than the cap falls back to native", async () => {
    const directory = await workspace()
    const now = Date.now()
    const planning = path.join(directory, "docs", "planning")
    await mkdir(planning, { recursive: true })
    // 1000 fresh names, all whitespace except one readable body: a scan cap must
    // stop before opening them and must not pick a "newest" from a truncated list.
    await Promise.all(
      Array.from({ length: 1000 }, (_, index) =>
        writeFile(
          path.join(planning, `handoff-${String(index).padStart(4, "0")}.md`),
          index === 999 ? "# late" : " ",
          "utf8",
        ),
      ),
    )
    expect(await findHandoffTransfer(directory, { sinceMs: now - 10_000 })).toBeUndefined()

    // A cap small enough for a unit test behaves the same once exceeded.
    const five = await workspace()
    for (let index = 0; index < 5; index += 1) {
      await writeCheckpoint(five, `handoff-${index}.md`, `# ${index}`, now)
    }
    expect(await findHandoffTransfer(five, { sinceMs: now - 10_000, maxCandidates: 4 })).toBeUndefined()
    const three = await workspace()
    for (let index = 0; index < 3; index += 1) {
      await writeCheckpoint(three, `handoff-${index}.md`, `# ${index}`, now)
    }
    expect((await findHandoffTransfer(three, { sinceMs: now - 10_000, maxCandidates: 4 }))?.handoff).toBeDefined()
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

  test("details name the source actually cut (state, not the handoff)", async () => {
    const directory = await workspace()
    const now = Date.now()
    await writeCheckpoint(directory, "docs/planning/handoff-15k.md", "h".repeat(15_000), now)
    await writeCheckpoint(directory, "docs/planning/state.md", "s".repeat(15_000), now)
    const transfer = (await findHandoffTransfer(directory, { sinceMs: now - 10_000 }))!

    const details = buildHandoffSummaryDetails(transfer, "en")
    expect(details.summary.length).toBeLessThanOrEqual(HANDOFF_SUMMARY_MAX_CHARS)
    expect(details.truncated).toBe(true)
    expect(details.truncatedPath).toBe("docs/planning/state.md")

    const big = await workspace()
    await writeCheckpoint(big, "docs/planning/handoff-big.md", "h".repeat(30_000), now)
    const single = (await findHandoffTransfer(big, { sinceMs: now - 10_000 }))!
    const singleDetails = buildHandoffSummaryDetails(single, "en")
    expect(singleDetails.truncated).toBe(true)
    expect(singleDetails.truncatedPath).toBe("docs/planning/handoff-big.md")

    const small = await workspace()
    await writeCheckpoint(small, "docs/planning/handoff-small.md", "# small", now)
    const smallDetails = buildHandoffSummaryDetails(
      (await findHandoffTransfer(small, { sinceMs: now - 10_000 }))!,
      "en",
    )
    expect(smallDetails.truncated).toBe(false)
    expect(smallDetails.truncatedPath).toBeUndefined()
  })
})
