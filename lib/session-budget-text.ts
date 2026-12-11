/**
 * session-budget-text — the locale texts of the session protocol.
 *
 * Every note the guard appends to `session.context` and every refusal text the
 * `tool.execute.before` hook returns is built here, as pure functions of
 * `(locale, counters, config)`. The runtime keeps the decision logic and only
 * calls a text function when it has already decided to emit a note, so the
 * strings must stay byte-identical: prefix caching depends on a constant text
 * within a band. `lib/locale` is imported directly (the entry point is not) —
 * this module must stay a leaf of the dependency graph.
 */
import type { Locale } from "./locale"
import {
  formatThreshold,
  type HardStopMode,
  type SessionBudgetConfig,
  type SessionOutputMode,
} from "./session-budget-options"
import type { SessionColdMisses } from "./session-budget-state"

/** One hard-stop note per session; text depends on the configured mode and on real enforcement. */
export function hardStopText(
  locale: Locale,
  hardPromptTokens: number,
  mode: HardStopMode = "note",
  enforced = false,
  transfer = false,
): string {
  const threshold = formatThreshold(hardPromptTokens)
  const closing = transfer
    ? locale === "ru"
      ? `${mode === "handoff" ? "Закрой срез сейчас" : "Останови сбор"}: запиши handoff/state; ` +
        "следующая компакция перенесёт свежий файл в эту же сессию; не начинай новые циклы сбора."
      : `${mode === "handoff" ? "Close the slice now" : "Stop collecting"}: write handoff/state; ` +
        "the next compaction will transfer the fresh checkpoint into this same session; do not start new collection cycles."
    : mode === "handoff"
      ? locale === "ru"
        ? "Закрой срез сейчас: handoff/state, фиксация решений и рисков; не начинай новые циклы."
        : "Close the slice now: write handoff/state, pin decisions and risks; do not start new cycles."
      : locale === "ru"
        ? "Останови сбор, запиши handoff/state, верни итог; не начинай новые tool-циклы."
        : "Stop collecting, write handoff/state, return the result; do not start new tool cycles."
  const blocked =
    mode === "note"
      ? ""
      : enforced
        ? locale === "ru"
          ? " Дорогие инструменты заблокированы; разрешены orch_uni.*, question и запись artifact-путей."
          : " Expensive tools are blocked; orch_uni.*, question and artifact-path writes remain available."
        : locale === "ru"
          ? " Этот хост не умеет блокировать инструменты; стоп зафиксирован, закрой срез."
          : " This host cannot block tools; the stop is recorded, close the slice."
  if (locale === "ru") {
    return `[Гигиена сессии] Жёсткий бюджет среза достигнут (${threshold} токенов): ${closing}${blocked}`
  }
  return `[Session hygiene] Hard slice budget reached (${threshold} tokens): ${closing}${blocked}`
}

/** Refusal text for a hard-stop `block`/`handoff` decision (the tool call is aborted). */
export function hardStopBlockText(locale: Locale, tool: string, mode: HardStopMode, transfer = false): string {
  const closing = transfer
    ? locale === "ru"
      ? "Закрой срез: handoff/state, отчёт/заметки; следующая компакция перенесёт его в эту же сессию. "
      : "Close the slice: handoff/state, reports/notes; the next compaction will transfer it into this same session. "
    : locale === "ru"
      ? "Закрой срез: handoff/state, отчёт/заметки, затем новая сессия. "
      : "Close the slice: handoff/state, reports/notes, then a new session. "
  if (locale === "ru") {
    return (
      `[Гигиена сессии] Жёсткий бюджет среза достигнут (${mode}): вызов "${tool}" заблокирован. ` +
      `${closing}Разрешены orch_uni.*, question и запись artifact-путей (reports/, docs/planning/**, ` +
      "artifact-файлы внутри audit-*/, case-*, risks-*, handoff-*, decisions-*, state.md)."
    )
  }
  return (
    `[Session hygiene] Hard slice budget reached (${mode}): "${tool}" is blocked. ` +
    `${closing}orch_uni.*, question and artifact-path writes remain available (reports/, docs/planning/**, ` +
    "artifact files inside audit-*/, case-*, risks-*, handoff-*, decisions-*, state.md)."
  )
}

/** One session-output note: `note` is informational, `stop` says what is blocked. */
export function sessionOutputText(
  locale: Locale,
  chars: number,
  limit: number,
  mode: SessionOutputMode,
  enforced: boolean,
): string {
  if (locale === "ru") {
    if (mode === "stop") {
      const blocked = enforced
        ? "Дорогие инструменты заблокированы; разрешены orch_uni.*, question и запись artifact-путей."
        : "Этот хост не умеет блокировать инструменты; стоп зафиксирован, закрой срез."
      return (
        `[Гигиена сессии] Бюджет вывода инструментов достигнут (${chars}/${limit} символов). ${blocked} ` +
        "Закрой срез: handoff/state, отчёт/заметки, затем новая сессия."
      )
    }
    return (
      `[Гигиена сессии] Вывод инструментов за сессию достиг ${chars} символов (лимит ${limit}). ` +
      "Батчинг, длинный вывод — в файл, используй limit/offset; для широкого сбора начни новую сессию."
    )
  }
  if (mode === "stop") {
    const blocked = enforced
      ? "Expensive tools are blocked; orch_uni.*, question and artifact-path writes remain available."
      : "This host cannot block tools; the stop is recorded, close the slice."
    return (
      `[Session hygiene] Session output budget reached (${chars}/${limit} chars). ${blocked} ` +
      "Close the slice: handoff/state, reports/notes, then a new session."
    )
  }
  return (
    `[Session hygiene] Tool output this session reached ${chars} chars (limit ${limit}). ` +
    "Batch, redirect long output to files, use limit/offset; start a new session for broad collection."
  )
}

/** Refusal text for a session-output `stop` decision (the tool call is aborted). */
export function sessionOutputBlockText(locale: Locale, tool: string): string {
  if (locale === "ru") {
    return (
      `[Гигиена сессии] Бюджет вывода инструментов достигнут (stop): вызов "${tool}" заблокирован. ` +
      "Закрой срез: handoff/state, отчёт/заметки, затем новая сессия. " +
      "Разрешены orch_uni.*, question и запись artifact-путей."
    )
  }
  return (
    `[Session hygiene] Session output budget reached (stop): "${tool}" is blocked. ` +
    "Close the slice: handoff/state, reports/notes, then a new session. " +
    "orch_uni.*, question and artifact-path writes remain available."
  )
}

/** Advisory text for a protected tool; the output is measured, never capped. */
export function advisoryText(locale: Locale, tool: string, chars: number, limit: number): string {
  if (locale === "ru") {
    return (
      `[Вывод инструмента] "${tool}": суммарно ${chars} символов (advisory ${limit}). ` +
      "Используй limit/offset или более узкую цель; вывод не урезан, но остаётся в контексте и тарифицируется."
    )
  }
  return (
    `[Tool output] "${tool}" totals ${chars} chars (advisory ${limit}). ` +
    "Use limit/offset or a narrower target; the output is not capped, but it stays in context and is billed."
  )
}

/** One-shot note: a capped full output was opened back through `read`. */
export function stubReadText(locale: Locale, reads: number, byTool: string): string {
  if (locale === "ru") {
    return (
      `[Вывод инструмента] Полный вывод, урезанный в контексте, прочитан обратно (${reads}; источник: ${byTool}). ` +
      "Не перечитывай cap-файл целиком: используй limit/offset или исходный инструмент с фильтром."
    )
  }
  return (
    `[Tool output] A capped output was read back in full (${reads}; source: ${byTool}). ` +
    "Do not re-read the whole cap file: use limit/offset or the original tool with a filter."
  )
}

/** One cost note per session; count and spend only, no prompt text or paths. */
export function costNoteText(locale: Locale, coldMisses: SessionColdMisses): string {
  const usd = coldMisses.costUsd.toFixed(4)
  if (locale === "ru") {
    return (
      `[Стоимость] Холодный кэш на большом промпте: промахов ${coldMisses.count}, $${usd}. ` +
      "Закрой срез по handoff/state и начни новую сессию; не переигрывай всю историю."
    )
  }
  return (
    `[Cost] Cold cache on a large prompt: ${coldMisses.count} misses, $${usd}. ` +
    "Close the slice via handoff/state and start a new session; do not replay the whole history."
  )
}

export function reminderText(locale: Locale, band: number, config: SessionBudgetConfig, transfer = false): string {
  const threshold = formatThreshold(config.session.promptTokensSoft)
  const max = config.toolOutput.maxChars
  if (locale === "ru") {
    const closing = transfer
      ? "Запиши/обнови handoff по session-discipline.md: следующая компакция перенесёт его в эту же сессию; " +
        "без свежего handoff — lossy-компакция и лимит. "
      : "Закрой срез сейчас: handoff по session-discipline.md → коммит → новая сессия. "
    return (
      `[Гигиена сессии] Оценка контекста выше бюджета (уровень ${band}×${threshold} токенов). ` +
      closing +
      `Батчинг: ≥3 независимых команд за ход; вывод больше ${max} символов — в файл.`
    )
  }
  const closing = transfer
    ? "Write/refresh the handoff per session-discipline.md: the next compaction will transfer it into this same " +
      "session; without a fresh handoff — a lossy compaction and the limit. "
    : "Close the slice now: handoff per session-discipline.md → commit → new session. "
  return (
    `[Session hygiene] Estimated context is above the budget (level ${band}×${threshold} tokens). ` +
    closing +
    `Batch: ≥3 independent commands per turn; output over ${max} chars → file.`
  )
}

export function compactionText(locale: Locale, count: number, config: SessionBudgetConfig): string {
  const max = config.session.maxCompactions
  const over = max > 0 && count >= max
  if (locale === "ru") {
    return (
      `[Гигиена сессии] Компакция #${count} (${max > 0 ? `лимит ${max}` : "лимит отключён"}). Компакция lossy: ` +
      `зафиксируй решения, риски и следующий шаг в handoff; ` +
      `не полагайся на пересказ.${over ? " Лимит исчерпан — новая сессия обязательна." : ""}`
    )
  }
  return (
    `[Session hygiene] Compaction #${count} (${max > 0 ? `limit ${max}` : "limit disabled"}). Compaction is lossy: ` +
    `pin decisions, risks and the next step ` +
    `to the handoff; do not trust the summary.${over ? " Limit reached — start a new session." : ""}`
  )
}

/**
 * Note after a confirmed handoff-backed compaction: the summary is the handoff
 * itself, the slice continues in this session, and the limit counts only lossy
 * compactions. `handoffCompactions` and `lossyCompactions` are reported
 * separately: a handoff compaction never spends the lossy limit. When the
 * summary hit the 20k cap, `truncated` adds a warning naming the full file;
 * `truncatedPath` names the source actually cut (a state cut must not point
 * at the handoff). When `toolsBlocked` is true another prompt-blocking stop is
 * active and the note does not promise a same-session continuation: the
 * handoff reset was applied, but a cold-miss/cost, re-armed budget or
 * session-output stop still refuses expensive tools. `toolsBlocked` is false
 * whenever the host has no active refusal hook, so note-mode sessions never
 * claim that tools are blocked.
 */
export function handoffCompactionText(
  locale: Locale,
  path: string,
  chars: number,
  handoffCompactions: number,
  lossyCompactions: number,
  maxCompactions: number,
  truncated = false,
  truncatedPath?: string,
  toolsBlocked = false,
): string {
  const size = chars > 0 ? (locale === "ru" ? ` (${chars} символов)` : ` (${chars} chars)`) : ""
  // The warning names the source actually cut (a state cut must not point at
  // the handoff); fall back to the primary path when no detail is available.
  const full = truncatedPath ?? path
  if (locale === "ru") {
    const counts =
      maxCompactions > 0
        ? `Handoff-компакций: ${handoffCompactions}; lossy: ${lossyCompactions}/${maxCompactions}.`
        : `Handoff-компакций: ${handoffCompactions}; lossy: ${lossyCompactions} (лимит отключён).`
    const cut = truncated ? ` Внимание: summary усечён до 20k символов; полный файл — ${full}.` : ""
    const guidance = toolsBlocked
      ? "Handoff-reset применён, но другой stop (cold-miss/cost, повторно взведённый budget или " +
        "session-output) активен и всё ещё блокирует дорогие инструменты; закрой срез или начни новую сессию. " +
        "Перед следующей компакцией обнови handoff/state."
      : "Продолжай этот же срез в этой же сессии; перед следующей компакцией обнови handoff/state."
    return (
      `[Гигиена сессии] Компакция перенесена из handoff ${path}${size}: ` +
      `summary — сам handoff, не пересказ. ${guidance} ${counts}${cut}`
    )
  }
  const counts =
    maxCompactions > 0
      ? `Handoff compactions: ${handoffCompactions}; lossy: ${lossyCompactions}/${maxCompactions}.`
      : `Handoff compactions: ${handoffCompactions}; lossy: ${lossyCompactions} (limit disabled).`
  const cut = truncated ? ` Warning: the summary was truncated to 20k chars; the full file is at ${full}.` : ""
  const guidance = toolsBlocked
    ? "A handoff reset was applied, but another stop (cold-miss/cost, a re-armed budget, or the " +
      "session-output stop) is active and still blocks expensive tools; close the slice or start a new session. " +
      "Refresh handoff/state before the next compaction."
    : "Continue this same slice in this same session; refresh handoff/state before the next compaction."
  return (
    `[Session hygiene] Compaction carried the handoff ${path}${size}: ` +
    `the summary is the handoff itself, not a paraphrase. ${guidance} ${counts}${cut}`
  )
}

/**
 * A compaction attempt was observed through the always-registered hook, but no
 * terminal event has confirmed or failed it yet. The text deliberately names no
 * compaction number and no limit: only a confirmed compaction may do that.
 */
export function tentativeCompactionText(locale: Locale): string {
  if (locale === "ru") {
    return (
      "[Гигиена сессии] Попытка компакции, подтверждение ожидается. " +
      "Зафиксируй решения, риски и следующий шаг в handoff — не полагайся на пересказ."
    )
  }
  return (
    "[Session hygiene] Compaction attempt in progress, confirmation pending. " +
    "Pin decisions, risks and the next step to the handoff; do not trust the summary."
  )
}

/** One soft-budget note per auditor session; the text stays under 300 characters. */
export function auditBudgetText(locale: Locale, toolCalls: number, softToolCalls: number): string {
  if (locale === "ru") {
    return (
      `[Бюджет аудита] ${toolCalls} tool-вызовов (мягкий лимит ${softToolCalls}). ` +
      "Останови сбор, зафиксируй not_verified по непокрытым пунктам и сдай SGR."
    )
  }
  return (
    `[Audit budget] ${toolCalls} tool calls (soft limit ${softToolCalls}). ` +
    "Stop collecting, mark uncovered items as not_verified and submit the SGR."
  )
}
