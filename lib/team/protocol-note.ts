/**
 * team/protocol-note — the dynamic Team coordination protocol note.
 *
 * Delivered as a transient context-note tail message on every `session.context`
 * request of a `team` or `full` session (root and children), so the static
 * system prompt and the provider prefix cache stay unchanged. The text is
 * static per locale/mode (no session ids or task ids) for the same reason.
 * Leaf module: no imports, so the dependency graph stays acyclic.
 */

export type TeamProtocolMode = "light" | "team" | "full"

const EN_NOTE =
  "Team protocol (team/full). Lead (root): team_task_create, pass task_id in child's subagent task; then " +
  "list_agents/wait_agent. Only the executor-owner completes; lead never completes a member-claimed task (only its " +
  "own). Member: team_task_list/team_task_get, team_task_update claim, work, complete (full evidence: " +
  "report:<schema>/v1, test:<name>, diff:<ref> or snapshot:<sha256>), ONE send_message with the result to lead, " +
  "then wait_agent; done, no acknowledgement replies. One final report per task: no ack, status, cycle-closed, " +
  "repeats, delivery summaries in send_message; user reply only the work result, never Team internals (task/msg " +
  "ids, rev, FENCED/STALE, delivery, duplicates). send_message idempotent by request_id: on " +
  "error/TEAM_FENCED/timeout retry the SAME request_id and text (deduplicated:true if landed); never resend the " +
  "same report with a new request_id. On TEAM_TASK_STALE_REVISION re-read team_task_get; if completed, don't " +
  "repeat complete or resend. TEAM_DISABLED: Team off; lead enables with team_mode({enabled:true}). Task/mode " +
  "changes do not wake wait_agent; messages arrive via send_message; read with wait_agent. Member names: list_agents."

const RU_NOTE =
  "Протокол Team (team/full). Lead (root): team_task_create, передай task_id в задании ребёнку (subagent); " +
  "затем list_agents/wait_agent. Complete — только исполнитель-владелец; лид не завершает задачу участника " +
  "(только свою). Участник: team_task_list/team_task_get, team_task_update claim, выполнить, complete (в full " +
  "evidence: report:<schema>/v1, test:<name>, diff:<ref> или snapshot:<sha256>), ОДИН send_message лиду с " +
  "результатом, затем wait_agent; после отчёта подтверждения игнорируй. Один финальный отчёт на задачу: без " +
  "ack, статусов, «цикл закрыт», повторов, сводок доставки в send_message; в ответе пользователю — только " +
  "результат работы, без служебки (task/msg-id, rev, FENCED/STALE, доставка, дубли). send_message идемпотентен " +
  "по request_id: при ошибке/TEAM_FENCED/таймауте повторяй тот же request_id и текст (deduplicated:true, если " +
  "запись прошла); никогда не пересылай тот же отчёт с новым request_id. При TEAM_TASK_STALE_REVISION перечитай " +
  "team_task_get; если completed — не повторяй complete и отчёт не пересылай. TEAM_DISABLED: Team выключен; " +
  "лид включает team_mode({enabled:true}). Изменения задач/режима не будят wait_agent; сообщения идут через " +
  "send_message; читай wait_agent. Имена участников — list_agents."

/**
 * Short coordination protocol note for `team`/`full` sessions; `undefined` in
 * `light` (no Team tools/note there). Locale: `ru` (any `ru*` tag) → Russian,
 * everything else → English.
 */
export function teamProtocolNote(locale: string, mode: TeamProtocolMode | string): string | undefined {
  if (mode !== "team" && mode !== "full") return undefined
  const language = typeof locale === "string" ? locale.trim().toLowerCase() : ""
  return language === "ru" || language.startsWith("ru-") || language.startsWith("ru_") ? RU_NOTE : EN_NOTE
}
