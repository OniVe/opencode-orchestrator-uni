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
  "Team protocol (team/full). Lead (root): team_task_create, pass the task_id in the child's subagent task, " +
  "ask the child to claim, do the work, complete and send_message to the lead; then list_agents and wait_agent. " +
  "Member (child): team_task_list/team_task_get, team_task_update claim, do the work, complete, " +
  "send_message to the lead, wait_agent. In full, complete needs evidence: report:<schema>/v1, test:<name>, " +
  "diff:<ref> or snapshot:<sha256>. Tasks and mode changes do not wake; only send_message wakes. " +
  "Member names come from list_agents."

const RU_NOTE =
  "Протокол Team (team/full). Lead (root): team_task_create, передай task_id в задании ребёнку (subagent), " +
  "попроси ребёнка claim → выполнить → complete и send_message лиду; затем list_agents и wait_agent. " +
  "Участник (ребёнок): team_task_list/team_task_get, team_task_update claim, выполнить, complete, " +
  "send_message лиду, wait_agent. В full для complete нужно evidence: report:<schema>/v1, test:<name>, " +
  "diff:<ref> или snapshot:<sha256>. Задачи и смена режима не будят — будит только send_message. " +
  "Имена участников — в list_agents."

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
