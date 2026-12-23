/**
 * Slash commands of the kit: `/agents-md`, `/spec`, `/handoff` and `/uni`.
 *
 * The first three are prompts, not writers: `execute` injects a short workflow
 * prompt into the current session, and the orchestrator runs it with the usual
 * evidence/approval rules. The detailed templates and checklists live in
 * `docs/<locale>/context-efficiency.md` and `docs/<locale>/session-discipline.md`.
 * `/uni` is a runtime switch of the plugin mode (`light`/`team`/`full`/`reset`)
 * backed by the same controller the Desktop UI reaches through the mode RPC.
 */
import type { Plugin } from "@opencode/plugin"
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
import type { EventJournal, JournalEventInput } from "./event-journal"
import { type ModeState, type PluginMode, parsePluginMode } from "./plugin-mode"

type CommandLocale = "ru" | "en"

/** Arguments typed after the slash command, without a duplicated command token. */
function commandArgs(text: string): string {
  return text.replace(/^\s*\/(?:agents-md|spec|handoff|uni)\b/i, "").trim()
}

/** Controller surface `/uni` needs from the plugin mode controller. */
export interface CommandModeController {
  state(sessionID: string): ModeState | Promise<ModeState>
  setMode(sessionID: string, mode: PluginMode): Promise<ModeState>
  resetMode(sessionID: string): Promise<ModeState>
}

const DESCRIPTIONS: Record<
  CommandLocale,
  { readonly agentsMd: string; readonly spec: string; readonly handoff: string; readonly uni: string }
> = {
  ru: {
    agentsMd: "Создать или проверить AGENTS.md по шаблону context-efficiency.md.",
    spec: "Создать или проверить SPEC.md по шаблону context-efficiency.md.",
    handoff: "Сформировать handoff среза по шаблону session-discipline.md.",
    uni: "Показать или переключить режим этой сессии: light | team | full | reset.",
  },
  en: {
    agentsMd: "Create or audit AGENTS.md using the context-efficiency.md template.",
    spec: "Create or audit SPEC.md using the context-efficiency.md template.",
    handoff: "Write the slice handoff using the session-discipline.md template.",
    uni: "Show or switch this session's mode: light | team | full | reset.",
  },
}

function modeSourceLabel(locale: CommandLocale, state: ModeState): string {
  if (state.source === "stored") return locale === "ru" ? "выбрано /uni" : "selected by /uni"
  return locale === "ru" ? `из options.mode` : "from options.mode"
}

function uniStatusText(locale: CommandLocale, state: ModeState): string {
  if (locale === "ru") {
    return (
      `Режим orchestrator.uni этой сессии: ${state.mode} (${modeSourceLabel(locale, state)}; ` +
      `options.mode: ${state.configuredMode}). Доступно: /uni light | team | full | reset.`
    )
  }
  return (
    `orchestrator.uni mode for this session: ${state.mode} (${modeSourceLabel(locale, state)}; ` +
    `options.mode: ${state.configuredMode}). Use /uni light | team | full | reset.`
  )
}

function uniSwitchText(locale: CommandLocale, state: ModeState, previous: PluginMode): string {
  if (state.mode === previous) {
    return locale === "ru"
      ? `Режим orchestrator.uni этой сессии уже "${state.mode}".`
      : `orchestrator.uni mode for this session is already "${state.mode}".`
  }
  return locale === "ru"
    ? `Режим orchestrator.uni этой сессии переключён: ${previous} → ${state.mode}. Он применяется со следующего запроса этой сессии (дочерние сессии наследуют режим корня).`
    : `orchestrator.uni mode for this session switched: ${previous} → ${state.mode}. It applies from this session's next request (child sessions inherit the root mode).`
}

function uniResetText(locale: CommandLocale, state: ModeState, previous: PluginMode): string {
  if (state.mode === previous) {
    return locale === "ru"
      ? `Выбор /uni для этой сессии сброшен; режим остаётся "${state.mode}" (options.mode).`
      : `The /uni choice for this session was cleared; the mode stays "${state.mode}" (options.mode).`
  }
  return locale === "ru"
    ? `Выбор /uni для этой сессии сброшен: ${previous} → ${state.mode} (options.mode).`
    : `The /uni choice for this session was cleared: ${previous} → ${state.mode} (options.mode).`
}

function uniInvalidText(locale: CommandLocale, argument: string): string {
  return locale === "ru"
    ? `Неизвестный режим "${argument}". Доступно: /uni light | team | full | reset.`
    : `Unknown mode "${argument}". Use /uni light | team | full | reset.`
}

/**
 * Best-effort transcript notice for `/uni`: a synthetic inbox item with
 * `resume: false` so switching the mode never wakes the model or consumes a
 * turn. Hosts without `session.synthetic` still switch silently; a hung
 * `session.synthetic` call is bounded and warns instead of holding `/uni`.
 */
async function notifyMode(
  ctx: Plugin.Context,
  sessionID: string,
  text: string,
  mode: PluginMode,
  timeoutMs: number = DEFAULT_BOUNDED_WAIT_MS,
): Promise<void> {
  const session = (ctx as { session?: { synthetic?: unknown } }).session
  if (session === undefined || typeof session.synthetic !== "function") return
  try {
    const pending = Promise.resolve(
      (session.synthetic as (input: unknown) => Promise<unknown>).call(session, {
        sessionID,
        text,
        description: `Ensemble mode: ${mode}`,
        metadata: { source: "orchestrator.uni.mode", mode },
        delivery: "steer",
        resume: false,
      }),
    )
    await boundedWait(pending, timeoutMs, "mode notice")
  } catch (error) {
    if (isTimeoutError(error)) {
      console.warn(`orch-uni: mode notice timed out after ${timeoutMs} ms`)
    }
    // The mode switch already happened; a notice failure must not fail `/uni`.
  }
}

/**
 * Journal one command fact without letting a hung host storage hold the
 * command's answer: a timeout warns and is swallowed, while a non-timeout
 * failure keeps the journal's existing contract.
 */
async function appendCommandFact(
  journal: EventJournal | undefined,
  sessionID: string,
  event: JournalEventInput,
  timeoutMs: number,
): Promise<void> {
  if (journal === undefined) return
  try {
    await boundedWait(
      Promise.resolve().then(() => journal.append(sessionID, event)),
      timeoutMs,
      "command journal append",
    )
  } catch (error) {
    if (isTimeoutError(error)) {
      console.warn(`orch-uni: command journal append timed out after ${timeoutMs} ms`)
      return
    }
    throw error
  }
}

function agentsMdPrompt(locale: CommandLocale, goal: string): string {
  if (locale === "ru") {
    const audit = /(?<![\p{L}\p{N}_])(?:аудит|проверь|проверить)(?![\p{L}\p{N}_])/iu.test(goal)
    return [
      "[Команда /agents-md]",
      `Цель: ${goal}.`,
      "",
      "Работай по документу context-efficiency.md из reference audit-kit.",
      audit
        ? "1. Это аудит: сначала вызови tools.orch_uni.context_lint (если доступен), затем context-lint; покажи SGR и closing_list."
        : "1. Это черновик: собери факты (стек, команды, границы, ловушки, never/ask, указатели); задай не более 8 вопросов.",
      "2. Не выдумывай команды, пути и версии; всё непроверенное помечай.",
      "3. Заполни шаблон AGENTS.md из context-efficiency.md; бюджет 150–200 строк.",
      "4. Прогони context-lint, покажи diff и открытые вопросы.",
      "5. Канонический AGENTS.md не меняй без подтверждения; правки — через fix-runner.",
    ].join("\n")
  }
  const audit = /\b(?:audit|review|check)\b/i.test(goal)
  return [
    "[Command /agents-md]",
    `Goal: ${goal}.`,
    "",
    "Follow context-efficiency.md from the audit-kit reference.",
    audit
      ? "1. This is an audit: run tools.orch_uni.context_lint first (when available), then context-lint; show the SGR and closing_list."
      : "1. This is a draft: collect facts (stack, commands, boundaries, traps, never/ask, pointers); ask at most 8 questions.",
    "2. Do not invent commands, paths or versions; mark everything unverified.",
    "3. Fill the AGENTS.md template from context-efficiency.md; keep the budget at 150–200 lines.",
    "4. Run context-lint and show the diff plus open questions.",
    "5. Do not change the canonical AGENTS.md without approval; apply fixes through fix-runner.",
  ].join("\n")
}

function specPrompt(locale: CommandLocale, brief: string): string {
  if (locale === "ru") {
    return [
      "[Команда /spec]",
      `Фича: ${brief}.`,
      "",
      "Работай по документу context-efficiency.md из reference audit-kit.",
      "1. Задай не более 5 уточняющих вопросов; non-goals, приоритеты и метрики утверждает владелец.",
      "2. Заполни шаблон SPEC.md: контекст, цель, non-goals 3–7, сценарии, R1..Rn (EARS), AC с тестами, инварианты, контракты ссылками, NFR, SC, открытые вопросы, трассировка, DoD.",
      "3. Прогони tools.orch_uni.context_lint (если доступен) и context-lint; покажи diff и открытые вопросы.",
      "4. Канонический SPEC.md не меняй без подтверждения; правки — через fix-runner.",
    ].join("\n")
  }
  return [
    "[Command /spec]",
    `Feature: ${brief}.`,
    "",
    "Follow context-efficiency.md from the audit-kit reference.",
    "1. Ask at most 5 clarifying questions; non-goals, priorities and success metrics are owned by the owner.",
    "2. Fill the SPEC.md template: context, goal, 3–7 non-goals, scenarios, R1..Rn (EARS), AC with tests, invariants, contract links, NFRs, success metrics, open questions, traceability, DoD.",
    "3. Run tools.orch_uni.context_lint (when available) and context-lint; show the diff and open questions.",
    "4. Do not change the canonical SPEC.md without approval; apply fixes through fix-runner.",
  ].join("\n")
}

function handoffPrompt(locale: CommandLocale, goal: string): string {
  if (locale === "ru") {
    return [
      "[Команда /handoff]",
      `Срез: ${goal}.`,
      "",
      "Работай по документу session-discipline.md из reference audit-kit.",
      "1. Собери факты только из текущей сессии и рабочего дерева: что сделано, чем подтверждено (команды, тесты, коммиты), что не сделано и почему.",
      "2. Заполни шаблон handoff из session-discipline.md: цель и DoD, сделано, не сделано, решения и причины, риски/принятые ограничения, следующий шаг.",
      "3. Запиши файл `docs/planning/handoff-<YYYY-MM-DD>.md` (нет каталога — корень проекта) инструментом `write`, не shell-heredoc.",
      "4. Ничего не додумывай: неизвестное помечай «не проверено»; секреты и токены в handoff не переноси.",
      "5. Покажи путь файла, краткий diff и открытые вопросы; канонические документы не меняй без подтверждения.",
      "6. Если дерево грязное — предложи коммит по правилам проекта; не коммить без подтверждения владельца.",
      "7. После записи handoff предложи владельцу начать следующий срез в новой сессии с опорой на handoff/state, не продолжать раздувшуюся сессию.",
    ].join("\n")
  }
  return [
    "[Command /handoff]",
    `Slice: ${goal}.`,
    "",
    "Follow session-discipline.md from the audit-kit reference.",
    "1. Collect facts from the current session and the working tree only: what is done, what proves it (commands, tests, commits), what is not done and why.",
    "2. Fill the handoff template from session-discipline.md: goal and DoD, done, not done, decisions and reasons, risks/accepted limits, next step.",
    "3. Write `docs/planning/handoff-<YYYY-MM-DD>.md` (use the project root when the directory is absent) with the `write` tool, not a shell heredoc.",
    "4. Do not invent facts: mark the unknown as `unverified`; never copy secrets or tokens into the handoff.",
    "5. Show the file path, a short diff and open questions; do not change canonical documents without approval.",
    "6. If the working tree is dirty, propose a commit per the project rules; do not commit without the owner's approval.",
    "7. After writing the handoff, suggest starting the next slice in a new session from the handoff/state; do not continue the bloated session.",
  ].join("\n")
}

/** Registration options; `timeoutMs` is a test seam for the bounded command host calls. */
export interface KitCommandsOptions {
  /**
   * Bound on `command.list()`, command transform/cleanup, the `/uni` notice and
   * command journal appends; defaults to `DEFAULT_BOUNDED_WAIT_MS`.
   */
  readonly timeoutMs?: number
  /** Runtime mode controller used by `/uni`; `/uni` is registered only when present. */
  readonly modeController?: CommandModeController
}

/** Register `/agents-md`, `/spec` and `/handoff`; the cleanup disposes the transform registration. */
export async function registerKitCommands(
  ctx: Plugin.Context,
  locale: CommandLocale,
  journal?: EventJournal,
  options: KitCommandsOptions = {},
): Promise<Plugin.Cleanup> {
  // The command API is optional in a host build. A missing `list` was already
  // tolerated; a missing `transform` used to throw out of `setup` and take every
  // agent and tool with it, so it degrades to a warning plus a no-op cleanup.
  const command = (ctx as Partial<Plugin.Context>).command
  if (command === undefined || typeof command.transform !== "function") {
    console.warn("orch-uni: this host has no command API; /agents-md, /spec and /handoff are not registered")
    return async () => {}
  }
  let existing = new Set<string>()
  const configuredTimeout = options.timeoutMs
  const timeoutMs =
    typeof configuredTimeout === "number" && Number.isFinite(configuredTimeout) && configuredTimeout > 0
      ? Math.floor(configuredTimeout)
      : DEFAULT_BOUNDED_WAIT_MS
  try {
    // A hung command listing must not hang plugin setup: the registration is
    // fail-open and the host resolves a duplicate name on its side.
    const listed = await boundedWait(command.list(), timeoutMs, "command.list")
    existing = new Set(listed.data.map((item) => item.name))
  } catch (error) {
    if (isTimeoutError(error)) {
      console.warn(
        `orch-uni: command.list did not answer within ${timeoutMs} ms; registering without the collision check`,
      )
    }
    // No listing API: register; the host resolves a collision on its side.
  }
  const pending = Promise.resolve().then(() =>
    command.transform((editor) => {
      if (!existing.has("agents-md")) {
        editor.add({
          name: "agents-md",
          description: DESCRIPTIONS[locale].agentsMd,
          execute: async (input) => {
            try {
              await ctx.session.prompt({
                sessionID: input.sessionID,
                text: agentsMdPrompt(
                  locale,
                  commandArgs(input.prompt.text) ||
                    (locale === "ru" ? "текущий репозиторий" : "the current repository"),
                ),
                ...(input.prompt.files === undefined ? {} : { files: input.prompt.files }),
                ...(input.prompt.agents === undefined ? {} : { agents: input.prompt.agents }),
                ...(input.prompt.skills === undefined ? {} : { skills: input.prompt.skills }),
                delivery: input.delivery,
              })
            } catch (error) {
              await appendCommandFact(
                journal,
                input.sessionID,
                { kind: "command", command: "agents-md", skipped: true },
                timeoutMs,
              )
              throw error
            }
            await appendCommandFact(journal, input.sessionID, { kind: "command", command: "agents-md" }, timeoutMs)
          },
        })
      }
      if (!existing.has("spec")) {
        editor.add({
          name: "spec",
          description: DESCRIPTIONS[locale].spec,
          execute: async (input) => {
            try {
              await ctx.session.prompt({
                sessionID: input.sessionID,
                text: specPrompt(
                  locale,
                  commandArgs(input.prompt.text) ||
                    (locale === "ru" ? "описание фичи не задано — спроси" : "no feature brief — ask for one"),
                ),
                ...(input.prompt.files === undefined ? {} : { files: input.prompt.files }),
                ...(input.prompt.agents === undefined ? {} : { agents: input.prompt.agents }),
                ...(input.prompt.skills === undefined ? {} : { skills: input.prompt.skills }),
                delivery: input.delivery,
              })
            } catch (error) {
              await appendCommandFact(
                journal,
                input.sessionID,
                { kind: "command", command: "spec", skipped: true },
                timeoutMs,
              )
              throw error
            }
            await appendCommandFact(journal, input.sessionID, { kind: "command", command: "spec" }, timeoutMs)
          },
        })
      }
      if (!existing.has("handoff")) {
        editor.add({
          name: "handoff",
          description: DESCRIPTIONS[locale].handoff,
          execute: async (input) => {
            try {
              await ctx.session.prompt({
                sessionID: input.sessionID,
                text: handoffPrompt(
                  locale,
                  commandArgs(input.prompt.text) ||
                    (locale === "ru"
                      ? "текущая сессия — опиши срез по фактам"
                      : "the current session — describe the slice from facts"),
                ),
                ...(input.prompt.files === undefined ? {} : { files: input.prompt.files }),
                ...(input.prompt.agents === undefined ? {} : { agents: input.prompt.agents }),
                ...(input.prompt.skills === undefined ? {} : { skills: input.prompt.skills }),
                delivery: input.delivery,
              })
            } catch (error) {
              await appendCommandFact(
                journal,
                input.sessionID,
                { kind: "command", command: "handoff", skipped: true },
                timeoutMs,
              )
              throw error
            }
            await appendCommandFact(journal, input.sessionID, { kind: "command", command: "handoff" }, timeoutMs)
          },
        })
      }
      if (options.modeController !== undefined && !existing.has("uni")) {
        const modeController = options.modeController
        editor.add({
          name: "uni",
          description: DESCRIPTIONS[locale].uni,
          execute: async (input) => {
            try {
              const argument = commandArgs(input.prompt.text).trim().toLowerCase()
              const previous = (await modeController.state(input.sessionID)).mode
              let next: ModeState
              let text: string
              if (argument === "") {
                next = await modeController.state(input.sessionID)
                text = uniStatusText(locale, next)
              } else if (argument === "reset") {
                next = await modeController.resetMode(input.sessionID)
                text = uniResetText(locale, next, previous)
              } else {
                const mode = parsePluginMode(argument)
                if (mode === undefined) throw new Error(uniInvalidText(locale, argument))
                next = await modeController.setMode(input.sessionID, mode)
                text = uniSwitchText(locale, next, previous)
              }
              await notifyMode(ctx, input.sessionID, text, next.mode, timeoutMs)
            } catch (error) {
              await appendCommandFact(
                journal,
                input.sessionID,
                { kind: "command", command: "uni", skipped: true },
                timeoutMs,
              )
              throw error
            }
            await appendCommandFact(journal, input.sessionID, { kind: "command", command: "uni" }, timeoutMs)
          },
        })
      }
    }),
  )
  let registration: { dispose: () => Promise<void> | void }
  try {
    registration = await boundedWait(pending, timeoutMs, "command transform")
  } catch (error) {
    if (!isTimeoutError(error)) throw error
    console.warn(`orch-uni: command transform timed out after ${timeoutMs} ms; commands are not registered`)
    // A late registration must not leak commands; dispose it bounded and a
    // failed late transform is swallowed (no log spam).
    void pending.then(
      (late) => {
        if (late === undefined || late === null || typeof late.dispose !== "function") return
        void boundedWait(
          Promise.resolve().then(() => late.dispose()),
          timeoutMs,
          "late command dispose",
        ).catch(() => undefined)
      },
      () => undefined,
    )
    return async () => {}
  }
  return async () => {
    try {
      await boundedWait(
        Promise.resolve().then(() => registration.dispose()),
        timeoutMs,
        "command cleanup",
      )
    } catch (error) {
      if (isTimeoutError(error)) {
        console.warn(`orch-uni: command dispose timed out after ${timeoutMs} ms`)
        return
      }
      throw error
    }
  }
}
