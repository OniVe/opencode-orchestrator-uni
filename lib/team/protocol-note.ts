/**
 * team/protocol-note — the static Team coordination protocol note.
 *
 * In `team`/`full` the `session.context` hook appends it as the last text part
 * of the host `system` array (cached tools+system prefix, paid once per
 * session); a host without a mutable `system` array falls back to a transient
 * context-note tail message. It is skipped in `light`, when Team is disabled
 * for the session's root, and when the root agent is a confirmed non-orchestrator agent
 * (fail-open otherwise). The text is static per locale/mode: no session ids
 * or task ids, so it never changes the cached prefix within a session.
 * Leaf module: no imports, so the dependency graph stays acyclic.
 */

export type TeamProtocolMode = "light" | "team" | "full"

const EN_NOTE =
  "Team protocol (team/full). Lead (root): team_task_create, pass task_id to child subagent; " +
  "list_agents/team_task_list. API: mutations owner or lead; complete owner only — the lead never completes a " +
  "member-claimed task (TEAM_FORBIDDEN; no self-reassign while live). Member: team_task_list/team_task_get, " +
  "team_task_update claim, work, complete (full evidence: report:<schema>/v1, test:<name>, diff:<ref>, " +
  "snapshot:<sha256>), ONE send_message (result) to lead; no acknowledgement replies. Push-only: send_message " +
  "delivers into recipient's session (steer); no wait/poll tool. One final report " +
  "per task: no ack/status/cycle-closed/repeats/delivery summaries; user reply only the result, never Team " +
  "internals (task/msg ids, rev, FENCED/STALE, delivery, duplicates). send_message idempotent by request_id: on " +
  "error/TEAM_FENCED/timeout or delivered:false/state failed retry the SAME request_id and text (failed " +
  "re-delivers; timeout marks maybeDelivered, never resent; deduplicated:true; accepted/read no resend; " +
  "never new request_id). " +
  "TEAM_TASK_STALE_REVISION: re-read team_task_get; if completed, don't repeat complete/resend. TEAM_DISABLED: " +
  "off; team_mode({enabled:true}). Task/mode changes send no messages; names: list_agents."

const RU_NOTE =
  "Протокол Team (team/full). Lead (root): team_task_create, передай task_id ребёнку (subagent); " +
  "list_agents/team_task_list. API: мутации владельцу или лиду; complete только владельцу — лид никогда не завершает " +
  "задачу участника (TEAM_FORBIDDEN; self-reassign нельзя при аренде). " +
  "Участник: team_task_list/team_task_get, team_task_update claim, выполнить, complete (full evidence: " +
  "report:<schema>/v1, test:<name>, diff:<ref>, snapshot:<sha256>), ОДИН send_message (результат) лиду; " +
  "без подтверждений. Push-only: send_message доставляет в сессию получателя (steer); инструмента " +
  "ожидания/поллинга нет. Один финальный отчёт на задачу: без " +
  "ack/статусов/«цикл закрыт»/повторов/сводок; " +
  "в ответе пользователю — только результат, без служебки (task/msg-id, rev, FENCED/STALE, доставка, " +
  "дубли). send_message идемпотентен по request_id: при ошибке/TEAM_FENCED/таймауте или " +
  "delivered:false/state failed повторяй тот же request_id и текст (failed доставляется повторно; таймаут " +
  "помечает maybeDelivered, не пересылается; deduplicated:true; accepted/read без повтора; не с новым " +
  "request_id). TEAM_TASK_STALE_REVISION: перечитай " +
  "team_task_get; если completed — не повторяй complete/отчёт не пересылай. TEAM_DISABLED: выключен; " +
  "team_mode({enabled:true}). Изменения задач/режима не шлют сообщений; имена — list_agents."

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
