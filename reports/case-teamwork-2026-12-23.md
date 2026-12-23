# Проверка `teamwork-2026-12-23` — работа режимов `team` и `full` (реальная командная работа)

## Повод/жалоба владельца (2026-12-23)

«Проверь работу режима `teams` и `full`. По моим ощущениям реальной командной работы нет.»

## Состояние на входе

- Репозиторий `E:/projects/ai/opencode-orchestrator-uni`, `main` HEAD `4eba23c` (после merge PR #26 и release 0.21.0 `f61b3e5`).
- **Запущенный Desktop-хост** (лог `~/.local/share/opencode/log/opencode.log`, run `53a54107`, 2026-12-23T02:45:40Z) загрузил плагин из npm-кэша: `~/.cache/opencode/npm/opencode-orchestrator-uni@latest/1797916911799/node_modules/opencode-orchestrator-uni/index.ts`, **`package.json` version `0.20.0`** (старая версия, до per-session режима/0.21.0). Кэш не обновлён на 0.21.0.
- `~/.config/opencode/opencode.jsonc`: `"plugins": ["opencode-websearch-deepseek", "E:/projects/ai/opencode-apply-patch/src", "opencode-orchestrator-uni"]` — **без `options`**, значит `options.mode` по умолчанию = `"light"`. Текущая сессия оркестратора — light (Team tools отсутствуют в моём наборе инструментов).
- npm: `opencode-orchestrator-uni@0.21.0` — `latest` (после релиза; проверить повторно).
- Известное по коду/докам: Team core в `team`/`full` — пер-root доска задач (ledger), peer inbox (`send_message`/`wait_agent`), `list_agents`/`interrupt_agent`, `team_mode` (в team/full включён по умолчанию для новых корней), auto-задачи-зеркала из session-событий, evidence gate (full=true/team=false), write/protocol guards только full. «The core adds no system-prompt text»; Team tasks протокол описан в `agents/*/orchestrator.md` одной строкой; дочерние агенты (`empiric`, `invariant`, `fix-runner`, …) в своих промптах Team-инструменты не упоминают.

## Вопросы проверки

1. **Активация:** работает ли переключение `team`/`full` в реальном хосте (0.21.0 из repo HEAD и/или npm), видят ли Team tools корневая сессия и дочерние (subagent) сессии; наследуют ли дети режим и Team mode; действуют ли гварды/evidence gate в full.
2. **Механика Team:** проходят ли реальные live-сценарии — lead создаёт задачу, дочерний субагент-тиммейт (`subagent` → general) видит Team tools, клеймит/завершает задачу, пишет `send_message` → lead читает `wait_agent`; full: evidence-гейт и write-guard; auto-задачи появляются в ledger.
3. **«Реальная командная работа»:** есть ли автоматическая/протокольная координация (набор тиммейтов, назначение/клейм задач, обмен сообщениями, пробуждение) или Team — пассивные инструменты + бухгалтерские зеркала, и всё зависит от того, что модель сама решит их вызвать; покрыты ли дочерние агенты инструкциями; достаточно ли одной строки в промпте оркестратора.
4. **Дефекты:** есть ли баги в team/full-гейтинге 0.21.0 (видимость инструментов детям, наследование режима, авто-задачи, team_mode, evidence/write/protocol guard, GUI-панель).

## Материалы

- docs EN/RU `reference.md` (Mode, Team Core, Team tools, Auto tasks, Team state), README EN/RU, `agents/{ru,en}/*.md`.
- `lib/session-mode.ts`, `lib/tool-visibility.ts`, `lib/team/*`, `index.ts`, `gui/init.js`.
- Смоуки: `tools/live-mode-smoke.ts`, `tools/live-team-smoke.ts`, `tools/live-team-peer-smoke.ts`, `tools/live-team-full-smoke.ts`, `tools/live-team-lease-smoke.ts`, `tools/live-team-interrupt-smoke.ts`.
- `~/.cache/opencode/npm/...` (0.20.0), лог хоста, `~/.config/opencode/opencode.jsonc`.

## Ограничения

- Живые прогоны — через `OPENCODE_BIN` (OpenCode 2.6.7) и temp-проекты; рабочее дерево не менять (кроме root-артефактов `reports/`, `state.md`, `docs/planning/`).
- Root-артефакты: `reports/case-teamwork-2026-12-23.md`, `reports/summary-teamwork-2026-12-23.md`, `reports/risks-teamwork-2026-12-23.md` (+ при необходимости краткий отчёт ролей).
