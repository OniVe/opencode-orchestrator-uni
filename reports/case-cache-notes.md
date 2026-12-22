# Аудит (ревью): prompt-cache slice — tail notes, surface contract, reuse rule (0.19.0+)

## Состояние

- Репозиторий: `E:/projects/ai/opencode-orchestrator-uni`
- Ветка: `fix/cache-notes-1` (не запушена, `main` = `8a7b6a2c632872e734caf504e508f1645ef1c04e`, `origin/main` = `8a7b6a2`)
- Диапазон: `8a7b6a2c632872e734caf504e508f1645ef1c04e..dada79d53421c7fdb64dad3703990e19efe34d14` (HEAD `dada79d`, 26 files changed)
- Коммиты:
  - `e2b522f` fix(prompt-cache): deliver runtime notes as tail system messages (P0: `lib/context-notes.ts`, `session-budget-hooks`, `protocol-guard/runtime`, тесты, EN/RU доки, счётчики)
  - `66a9dba` docs(planning): record P0 prompt-cache tail-note completion
  - `741fbc0` feat(prompt-cache): pin cache-stable surface and session reuse rule (P1: CS1 test `test/plugin.test.ts`, SR1 test `test/consistency.test.ts`, EN/RU agents+docs, счётчики 1190)
  - `dada79d` docs(planning): record P1 surface contract and P2 cache measurement
- Working tree: clean except audit artifacts created for this review (`reports/case-cache-notes.md`, `reports/context-8a7b6a2c6328-dada79d53421.md`); snapshot aggregate at start: `733b057a05a7c1cfef405005bb3fa647e821ae7b63451668b13076eb99a3ebb1` (includes untracked context file; commit/tree authoritative).
- Owner request: «ревью» — проверить изменение (диапазон) на дефекты и регрессии; findings — с repro/evidence; правки — только после вердикта/спора, через fix-runner/general.

## Контекст/заявки

- P0: рантайм-заметки (session guard, protocol guard) перенесены из `input.system.push` в одно транзиентное tail-сообщение `{role:"system", content:[...]}` в `input.messages`; система/tools/история остаются префиксом для prompt cache. Fallback на `system.push` только без массива `messages`; frozen `messages` не откатывается в system, pending сохраняется.
- P1 CS1: witness-тест неизменности снимка agents (system/mode/permissions/description/model), reference `audit-kit`, tools (описания/схемы/опции/порядок) между 3 context-запросами, при same-mode `/uni`/RPC `setMode`, и после round-trip `team→light→team→full→light`; EN/RU reference + context-efficiency описывают инвариант.
- P1 SR1: `docs/{en,ru}/call-mechanics.md` и `agents/{en,ru}/orchestrator.md` требуют saved `sessionID` для любых follow-up (re-audit, verifier, fix-runner continuation, arbiter); consistency-тест проверяет обе локали.
- P2: `docs/planning/cache-ab-2026-12-21.md` — live A/B old (`8a7b6a2`, system.push) vs new (`e2b522f`, tail message): 5 turns, OpenCode 2.6.6, deepseek-flash, reminder every turn; cache read 39.98% → 81.46%, cost $0.005409 → $0.002041 (−62.2%; warm −74.5%).
- Заявленные проверки автора: `bun tools/kit-verify.ts` 6/6 ok; `bun test ./test/` 1190 tests/40 files (1188 pass, 2 skip, 0 fail); locale-check 17/17; P0 live probe на OpenCode 2.6.6 — модель ответила `HYGIENE-SEEN`.

## Материалы

- Дифф-контекст: `reports/context-8a7b6a2c6328-dada79d53421.md` (136 708 B, 26 files, truncated=yes). Полный `git diff 8a7b6a2..dada79d`; файлы — только для `not_verified`/пробелов.
- План/замер/handoff: `docs/planning/plan-prompt-cache-2026-12-21.md`, `docs/planning/cache-ab-2026-12-21.md`, `docs/planning/handoff-2026-12-21.md`.
- Тестовые команды: `bun test ./test/`, `bun tools/kit-verify.ts`, `bun tools/locale-check.ts`, `bun tools/pack-smoke.ts`; live OpenCode CLI 2.6.6 доступен по `C:/Users/OniVe/AppData/Roaming/rune-opencode.stable/cli/2.6.6-x64-f91d737a6ff1/opencode-cli.exe` (сетевые вызовы — только при необходимости).

## Контракт/авторитет

- Задача владельца: следующий приоритет улучшений из плана (`plan-prompt-cache-2026-12-21.md`): P0 cache-friendly tail notes, P1 surface contract + subagent session reuse, P2 measurement.
- Инварианты релиза 0.19.0: режимы аддитивны (light = orchestrator kit, team = +Team, full = +guards/evidence); kit-агенты/reference/models регистрируются один раз и переживают `/uni`; bounded host calls/fail-open; SGR-схемы и тест-счётчики согласованы; docs EN/RU синхронизированы.
- Ревью: искать реальные дефекты/регрессии/ложные утверждения в изменении и документации; не переписывать существующие ожидания без причины; не менять поведение вне области.

## Ограничения

- Read-only аудит; эксперименты — только во временных каталогах; не редактировать репозиторий, не коммитить, не пушить.
- Формат отчёта: SGR (краткое резюме + один ```json по своей схеме; валидировать `tools.orch_uni.validate_report` как text при возможности). Бюджет — 150 tool-вызовов.
