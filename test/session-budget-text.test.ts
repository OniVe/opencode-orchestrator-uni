/**
 * session-budget-text: the extracted locale texts keep their markers and the
 * enforcement wording; the runtime passes the same config, so a changed marker
 * or a swapped locale is a visible behaviour change.
 */
import { describe, expect, test } from "bun:test"
import { DEFAULT_CONFIG } from "../lib/session-budget-options"
import {
  compactionText,
  handoffCompactionText,
  hardStopBlockText,
  hardStopText,
  reminderText,
  sessionOutputText,
} from "../lib/session-budget-text"

describe("session-budget-text", () => {
  test("hard stop: ru/en markers and the enforcement clause", () => {
    const ru = hardStopText("ru", 200_000, "handoff", true)
    expect(ru).toContain("[Гигиена сессии]")
    expect(ru).toContain("Жёсткий бюджет среза достигнут (200k токенов)")
    expect(ru).toContain("Дорогие инструменты заблокированы")
    expect(ru).toContain("handoff/state")

    const en = hardStopText("en", 200_000, "block", false)
    expect(en).toContain("[Session hygiene] Hard slice budget reached (200k tokens)")
    expect(en).toContain("This host cannot block tools")

    expect(hardStopBlockText("ru", "shell", "block")).toContain('вызов "shell" заблокирован')
    expect(hardStopBlockText("en", "shell", "handoff")).toContain('"shell" is blocked')
  })

  test("reminder: band, handoff document and batching thresholds", () => {
    const ru = reminderText("ru", 2, DEFAULT_CONFIG)
    expect(ru).toContain("уровень 2×150k токенов")
    expect(ru).toContain("session-discipline.md")
    expect(ru).toContain("вывод больше 20000 символов")

    const en = reminderText("en", 1, DEFAULT_CONFIG)
    expect(en).toContain("level 1×150k tokens")
    expect(en).toContain("output over 20000 chars")
  })

  test("compaction: count, limit and the lossy warning", () => {
    const en = compactionText("en", 2, DEFAULT_CONFIG)
    expect(en).toContain("Compaction #2 (limit 1)")
    expect(en).toContain("Compaction is lossy")
    expect(en).toContain("Limit reached — start a new session.")

    const noLimit = {
      ...DEFAULT_CONFIG,
      session: { ...DEFAULT_CONFIG.session, maxCompactions: 0 },
    }
    const ru = compactionText("ru", 1, noLimit)
    expect(ru).toContain("Компакция #1 (лимит отключён)")
    expect(ru).not.toContain("Лимит исчерпан")
  })

  test("session output: note and stop wording follow the mode and enforcement", () => {
    const en = sessionOutputText("en", 100, 50, "stop", true)
    expect(en).toContain("Session output budget reached (100/50 chars)")
    expect(en).toContain("Expensive tools are blocked")

    const ru = sessionOutputText("ru", 100, 50, "note", false)
    expect(ru).toContain("Вывод инструментов за сессию достиг 100 символов")
    expect(ru).toContain("лимит 50")
  })

  test("handoff compaction note: path, verbatim summary, same session and separate counters", () => {
    const ru = handoffCompactionText("ru", "docs/planning/handoff-2026-12-11.md", 12_345, 1, 0, 1)
    expect(ru).toContain("docs/planning/handoff-2026-12-11.md")
    expect(ru).toContain("12345 символов")
    expect(ru).toContain("сам handoff, не пересказ")
    expect(ru).toContain("этой же сессии")
    expect(ru).toContain("Handoff-компакций: 1; lossy: 0/1.")
    expect(ru).not.toContain("Lossy-компакций: 1/1")
    expect(ru.length).toBeLessThan(600)

    const en = handoffCompactionText("en", "handoff-2026-12-11.md", 700, 2, 3, 0)
    expect(en).toContain("handoff-2026-12-11.md")
    expect(en).toContain("the summary is the handoff itself, not a paraphrase")
    expect(en).toContain("Handoff compactions: 2; lossy: 3 (limit disabled).")
    expect(en.length).toBeLessThan(600)
  })

  test("handoff compaction note: a truncated summary warns about the 20k cap and names the full file", () => {
    const ru = handoffCompactionText("ru", "docs/planning/handoff-big.md", 20_000, 1, 0, 1, true)
    expect(ru).toContain("summary усечён до 20k")
    expect(ru).toContain("полный файл — docs/planning/handoff-big.md")

    const en = handoffCompactionText("en", "handoff-big.md", 20_000, 1, 0, 1, true)
    expect(en).toContain("truncated to 20k chars")
    expect(en).toContain("the full file is at handoff-big.md")

    expect(handoffCompactionText("en", "handoff-ok.md", 100, 1, 0, 1)).not.toContain("truncated to 20k")
    // A state cut must be named, not the primary handoff.
    const stateCut = handoffCompactionText("en", "handoff-big.md", 15_000, 1, 0, 1, true, "state.md")
    expect(stateCut).toContain("full file is at state.md")
    expect(stateCut).not.toContain("full file is at handoff-big.md")
    // A tagged event without a pending slot has no size to report: never print "0 chars".
    expect(handoffCompactionText("ru", "handoff-x.md", 0, 0, 0, 1)).not.toContain("0 символов")
  })

  test("handoff compaction note: another active stop drops the same-session promise", () => {
    const ru = handoffCompactionText("ru", "handoff.md", 100, 1, 0, 1, false, undefined, true)
    expect(ru).toContain("Handoff-reset применён, но другой stop")
    expect(ru).toContain("начни новую сессию")
    expect(ru).not.toContain("Продолжай этот же срез")
    expect(ru).not.toContain("Prompt-budget stop снят")

    const en = handoffCompactionText("en", "handoff.md", 100, 1, 0, 1, false, undefined, true)
    expect(en).toContain("A handoff reset was applied, but another stop")
    expect(en).toContain("start a new session")
    expect(en).not.toContain("Continue this same slice")
    expect(en).not.toContain("The prompt-budget stop is cleared")

    // Without an active refusal hook the same-session wording is unchanged.
    expect(handoffCompactionText("ru", "handoff.md", 100, 1, 0, 1)).toContain("Продолжай этот же срез")
    expect(handoffCompactionText("en", "handoff.md", 100, 1, 0, 1)).toContain("Continue this same slice")
  })

  test("transfer wording: reminder and hard stop keep the native variants intact", () => {
    const nativeReminder = reminderText("en", 1, DEFAULT_CONFIG)
    expect(nativeReminder).toContain("Close the slice now")
    expect(nativeReminder).not.toContain("transfer")

    const transferReminder = reminderText("en", 1, DEFAULT_CONFIG, true)
    expect(transferReminder).toContain("transfer it into this same session")
    expect(transferReminder).toContain("without a fresh handoff")

    const ruTransfer = reminderText("ru", 1, DEFAULT_CONFIG, true)
    expect(ruTransfer).toContain("перенесёт его в эту же сессию")

    const transferHardStop = hardStopText("en", 200_000, "handoff", false, true)
    expect(transferHardStop).toContain("Close the slice now")
    expect(transferHardStop).toContain("this same session")

    const transferBlock = hardStopBlockText("en", "shell", "block", true)
    expect(transferBlock).toContain("this same session")
    expect(hardStopBlockText("en", "shell", "block")).toContain("then a new session")
  })
})
