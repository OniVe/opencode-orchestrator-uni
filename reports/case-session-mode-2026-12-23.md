# Аудит (приёмка) `session-mode-2026-12-23` — per-session режим плагина

## Состояние

- Репозиторий: `E:/projects/ai/opencode-orchestrator-uni`
- Ветка: `fix/session-mode-1` (не запушена), HEAD `850feee4cf868b9eaa8de924bb260d573c71b021` (tree `d11bae5cb37882b0d3ec40bf3e61176691b16db9`), база `main` = `3dccd288cc138312a919f69b2c0ad1fe9a599e87` (PR #25 merged, 0.20.0).
- Диапазон: `3dccd28..850feee` — 34 файла (+2665/−1783): `lib/plugin-mode.ts`, `lib/session-mode.ts` (новый), `lib/mode-controller.ts`, `lib/mode-rpc.ts`, `lib/commands.ts`, `lib/tool-visibility.ts` (новый), `index.ts`, `lib/team/{service,types,options,ui-board,tools}.ts`, `lib/write-guard.ts`, `lib/protocol-guard/*`, `gui/init.js`, `gui/locales/{en,ru}.json`, `tools/live-mode-smoke.ts`, тесты, README EN/RU, docs EN/RU reference/context-efficiency.
- Snapshot на старте (включает audit-артефакты): aggregate `9da3b6640748bad4be9a8e9148a80735ae9aac8be6652b4c39483b1045d3eae6`. Авторитет — commit/tree.
- Рабочее дерево: modified `state.md`, `docs/planning/handoff-2026-12-22.md` (root-артефакты) + untracked `reports/research-session-mode-2026-12-23.md`, `reports/context-3dccd288cc13-850feee4cf86.md`, этот бриф/риски (вне HEAD).

## Контракт/задача владельца (2026-12-23)

«Переключатель режимов (light|full|team) должен быть на сессию (а то сейчас переключаешь в одной и ломает режим работы в других). В новой сессии режим устанавливается по умолчанию из глобальной настройки плагина.»
- Режим per-session: переключение в одной сессии не меняет поведение других; новая (корневая) сессия берёт `options.mode`; явный выбор `/uni`/RPC/GUI хранится для сессии; `reset` возвращает `options.mode`.
- Принятое решение (research `reports/research-session-mode-2026-12-23.md`): override на КОРНЕВОЙ сессии, дочерние/субагентские наследуют режим корня; старые per-location `v1/<dir>` ключи игнорируются; один статический слой на локацию без пересборки; per-session гейтинг tools/guards/Team/evidence.
- Инварианты предыдущих релизов: kit-агенты/reference mode-independent; Team ledger backward-compatible; light не имеет Team tools/ledger-записей/teamChanged; write guard только full; protocol guard только full; evidence: full требует, team — нет (явный `options.team.requireEvidence` побеждает); session budget/hygiene/costGuard во всех режимах; prompt budgets (RU 6669/6670) не ослаблять; consistency/test-count/locale/release-truth.

## Матрица заявок fix-runner (`850feee`) для проверки

1. **Хранение** `lib/plugin-mode.ts`/`lib/session-mode.ts`/`lib/mode-controller.ts`: ключ `orchestrator.uni/plugin-mode/v2/session/<encoded rootSessionID>`, `{version:2, mode}`; v1 игнорируются; root resolution через SessionIndex + bounded `session.get` fallback, защита от циклов; наследование child→root; чтение fail-open → `options.mode`, запись fail-closed, one-shot reconcile после таймаута; `getSessionModeState/setSessionMode/resetSessionMode/invalidate`.
2. **Статический слой** `index.ts` + `lib/tool-visibility.ts`: agents/reference/tools (core + 10 Team)/TeamService/writeGuard/protocolGuard/sessionBudget регистрируются один раз; нет dispose/apply при смене режима; `session.context` хук скрывает Team-tools для light ДО session-budget context hook; матчинг имён точно/суффиксы `.`/`_`; Team tools в light отказывают `TEAM_MODE_UNAVAILABLE`.
3. **TeamService**: создаётся всегда; light-корень → операции/события/auto tasks/`/goal`/lease/`teamChanged` подавлены, ledger не пишется, `getTeam` → `emptyTeamBoard()`; `team_mode` per-root; evidence динамический: full→true, team→false, явный `options.team.requireEvidence` побеждает; ledger format не менялся.
4. **Write guard**: всегда зарегистрирован; `permission.hook("evaluate")` вмешивается и вызывает observer только для full-сессии; team/light не блокирует (как раньше для этих режимов).
5. **Protocol guard**: всегда зарегистрирован (если enabled опциями), но события/запись/контекстные заметки/snapshot только для full; при full→light→full состояние/журнал сохраняются; non-full snapshot = null/undefined.
6. **`/uni`** (`lib/commands.ts`): использует `input.sessionID`; status/set/reset для этой сессии (override корня); тексты обновлены; reset → `options.mode`; journal/events.
7. **RPC/event** (`lib/mode-rpc.ts`): `getMode/setMode/resetMode` требуют `sessionID` (без него `mode_error`), output `{mode, source, configuredMode, sessionID}`; `changed` с `sessionID`; глобального стартового event нет; `teamChanged` без изменений.
8. **GUI** (`gui/init.js`, локали EN/RU): кэш по `sessionId`; pill/Settings по активной/routed сессии; RPC с `{sessionID}`; `changed` фильтруется по `sessionID`; Settings без сессии — подсказка; Team panel per-session; EN/RU parity.
9. **Live smoke** (`tools/live-mode-smoke.ts`): две сессии A/B в одной локации: `/uni team/full` в A не меняет B (B = default/config), reset A → config, RPC setMode B, `getTeam` по A/B, kit-агенты, `/api/command`, SSE `changed` с sessionID; exit codes 0/1/2.
10. **Тесты/доки**: 1244 теста/40 файлов (1242 pass, 2 skip, 0 fail); `verify:kit` 6/6; `check:locales` 17/17; `typecheck`; `node --check gui/init.js`; live smoke OK (OpenCode 2.6.7, deepseek/deepseek-flash); 7/7 мутаций в temp; README/reference/context-efficiency EN+RU; CHANGELOG не трогали.
11. **Not_verified/риски автора**: живое удаление Team-tools из `input.tools` не проверено отдельным live-payload замером (код хоста 2.6.7 + mocked-тесты); code-mode catalog в `system` может упоминать скрытые Team-tools (хост отклоняет вызов, execute отказывает); порядок context-хуков на живом хосте предполагается регистрационным; `getMode` без sessionID → `mode_error` (осознанно); v1 per-location выбор не мигрируется; глобальное стартовое `changed` удалено; GUI live не проверялся отдельно.

## Материалы

- Diff-context: `reports/context-3dccd288cc13-850feee4cf86.md` (234 448 B, 34 файла, truncated=yes; файлы — источник истины).
- Research: `reports/research-session-mode-2026-12-23.md`.
- Команды: `bun test ./test/`, `bun run verify:kit`, `bun run check:locales`, `bun run typecheck`, `node --check gui/init.js`, `bun tools/live-mode-smoke.ts --model deepseek/deepseek-flash` (OpenCode CLI 2.6.7 доступен; live smoke не обязателен, если дорого — `not_verified`).

## Ограничения

- Read-only аудит; эксперименты только во временных каталогах (temp), репозиторий не редактировать, не коммитить, не пушить. Убирать temp за собой (не запускать мутации, пишущие в рабочее дерево; только копии `git archive HEAD` + junction node_modules).
- Бюджет 150 tool-вызовов на роль; на лимите — SGR с `not_verified`.
- SGR: краткое резюме RU + один ```json по своей схеме (empiric/v1 или invariant/v1; валидировать `tools.orch_uni.validate_report` как text/по пути). Findings: `{id, severity: MAJOR|MINOR|NIT, title, location, description, evidence, recommendation, fix}`; ID: `E1..` / `I1..`; вердикт `ready|not_ready`; ревизия HEAD/tree; `not_verified`.
