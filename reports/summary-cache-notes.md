# Свод аудита (ревью) — ветка `fix/cache-notes-1` (P0/P1/P2 prompt-cache)

- Ревизия: HEAD `dada79d53421c7fdb64dad3703990e19efe34d14` (tree `4fb7fb979d5dafa4f951871048f21c864cce0e38`), база `8a7b6a2c632872e734caf504e508f1645ef1c04e` (`main` = `origin/main`), ветка не запушена; диапазон 26 файлов (+733/−208). Снимок на старте: `733b057a05a7c1cfef405005bb3fa647e821ae7b63451668b13076eb99a3ebb1` (рабочее дерево + untracked context/report; коммит/дерево — авторитетная ревизия).
- Бриф: `reports/case-cache-notes.md`; контекст: `reports/context-8a7b6a2c6328-dada79d53421.md`.
- Режим: аудит-ревью диапазона; правки только после фиксации свода; повторный аудит — resume тех же сессий.

## Вердикты ролей

| Роль | Сессия | Вердикт | Ключевое |
|---|---|---|---|
| factcheck | `ses_d66fb62bdffeJbuB833Nq4qLwv` | ok | все заявки подтверждены; stale: `cache-ab:7` заявляет сохранённый `result.json`, каталог удалён; live-проба `HYGIENE-SEEN` без артефакта |
| empiric | `ses_d66f86ebcffe71DpBIfIds1xls` | ready | 1190/40 (1188 pass, 2 skip, 0 fail), kit-verify 6/6, locale 17/17, pack OK; база 1184/40 без регрессий; 57/57 своих проб P0; live OpenCode 2.6.6 подтвердил tail-заметку (reasoning цитирует `[Session hygiene] ... level 10×1.23k tokens`); findings M1 MINOR + N1/N2 NIT (доки) |
| invariant | `ses_d66f86ebaffeoQ5CLYjjTlRYQF` | ready | код-инварианты P0/P1 удержаны, блокирующих MAJOR нет; 4 MINOR + 2 NIT (тесты/доки/бюджет) |

## MAJOR-верификация и refuted

- **MAJOR-находок нет** ни у одной роли; перекрёстная верификация MAJOR не применима. **Refuted list: пуст** (находок с вердиктом refuted нет; у empiric refuted-claim `cache-ab: result.json kept` — это подтверждение расхождения, а не refuted-находка).
- Пересечения: `M4` invariant и `M1` empiric — одно и то же расхождение в `docs/planning/cache-ab-2026-12-21.md` (ложное «result.json kept»).

## Консолидированные находки

| ID | Severity | Источник | Локация | Суть | Решение |
|---|---|---|---|---|---|
| C1 | MINOR | invariant M1 | `test/consistency.test.ts:332-385` | SR1 пропускает ослабление правила (удаление «без saved sessionID = дефект» и ограничения новой сессии); достаточно оставить ключевые слова | исправить: негативные маркеры/ассерты на обязательность и ограничение |
| C2 | MINOR | invariant M2 | `test/protocol-guard.test.ts`, `test/session-budget.test.ts` | нет witness для отказа legacy `system.push` (frozen system без messages): мутация swallow проходит 401 тест; pending/ошибка не страхуются | исправить: witness-тесты на оба хука для frozen legacy system |
| C3 | MINOR | invariant M3 | те же тесты | ассерты «history/system untouched» сравнивают те же ссылки (shallow copy), `payload.tools` не проверяется; мутация перезаписи history/tools проходит | исправить: `structuredClone` до/после + проверка `tools` |
| C4 | MINOR | invariant M4 + empiric M1 | `docs/planning/cache-ab-2026-12-21.md:7` | ложное утверждение «result.json kept» при удалённом temp-каталоге; сырые per-turn данные недоступны | исправить docs: честно «raw removed after measurement; таблица — сводка»; raw A/B — coverage gap |
| C5 | NIT | empiric N1 | `docs/planning/cache-ab-2026-12-21.md:15` + plan/handoff | −62.2% вместо корректного округления −62.3% (62.265%) | исправить docs |
| C6 | NIT | empiric N2 | `docs/planning/plan-prompt-cache-2026-12-21.md:19`, handoff | у live-пробы `HYGIENE-SEEN` нет сохранённой команды/артефакта; empiric независимо воспроизвёл поведение (promptTokensSoft=1230) | исправить docs: записать команду/конфиг/наблюдение; оригинальный транскрипт — coverage gap |
| C7 | NIT | invariant M5 | `lib/context-notes.ts:19-27` | JSDoc обещает TypeError при отсутствии массивов, но при пустом `notes` возвращается no-op; нет прямого unit-теста helper | исправить: уточнить JSDoc + unit-тест на пустой/malformed/frozen |
| C8 | NIT | invariant M6 | `agents/ru/orchestrator.md:71`, `docs/ru/call-mechanics.md:12` | RU mandatory prompt sum 6670/6670 (запас 0); следующая правка уронит prompt-budget | принять риск (зафиксировать в risks; не менять лимиты без владельца) |

## Доказательства (кратко)

- Empiric: HEAD `bun test ./test/` → 1188 pass, 2 skip, 0 fail, 1190 tests/40 files; `kit-verify` 6/6; `locale-check` 17/17; `pack-smoke` OK (docs/planning/reports не в tarball); база `8a7b6a2` → 1184/40, 0 fail.
- P0 пробы (57 assert): tail `role:"system"` в `messages`, порядок частей, system/tools/history не мутируют; frozen messages → errors+1, без fallback, pending доставлен; legacy fallback; protocol-guard tail/frozen/legacy; оба хука — 2 tail-сообщения.
- Live OpenCode 2.6.6/deepseek-flash: тест `promptTokensSoft=1230` — reasoning цитирует `[Session hygiene] Estimated context is above the budget (level 10×1.23k tokens)`, journal reminder band=10; контроль `promptTokensSoft=1000000` — без заметки (`NONE`).
- Invariant: мутации — откат P0 на `system.push` валит 71 тест, frozen→system fallback 4, пересборка слоя на same-mode setMode валит CS1, удаление SR1-строки ловится; `index.ts`/gui/team/release/package без diff.
- Арифметика A/B: 58914=35362+23552 (39.9769%), 59241=10985+48256 (81.4571%), warm 39.4949%/89.07%; экономия 62.265% (−62.3%), warm 74.484%; raw per-turn отсутствует — не перепроверялся.

## Coverage gaps / not_verified (приняты/к фиксации в risks)

- Сырые per-turn A/B данные и независимый повтор A/B отсутствуют (temp удалён); таблица пересчитана, live-доставка заметки подтверждена отдельным прогоном, экономия кэша — n=1, один провайдер/модель.
- Оригинальный транскрипт `HYGIENE-SEEN` не сохранён; поведение независимо воспроизведено empiric.
- Mid-conversation `role:"system"` проверен live только на DeepSeek; типы `@opencode/ai` допускают, адаптеры других провайдеров не проверялись; транзиентность/неперсистентность tail-сообщения не зафиксирована в типах хоста.
- Live CS1 surface contract и совместная доставка двух context hooks в full-режиме — только unit/harness; полный `kit-verify` на базе не прогонялся (только `bun test`).
- RU prompt budget 6670/6670 без запаса.

## Статус (после re-audit)

- Свод первого круга зафиксирован на ревизии `dada79d` до правок. Правки C1–C3, C7 — коммит `bb83275` (6 файлов, +154/−23; 1193 тестов/40 файлов); C4–C6 — docs-коммит `337d65c` (3 planning-файла); C8 — принятый риск.
- Re-audit дельты `dada79d..337d65c` в тех же сессиях: `empiric` **ready** (новых находок нет; M1/N1/N2 и C1–C7 закрыты, C8 принят; 1193/40, kit-verify 6/6, locale 17/17, pack OK); `invariant` **ready** (регрессий нет, M1–M5 закрыты мутациями, M6/C8 принят; targeted 321 pass/1 skip, kit-verify 6/6).
- Итог ревью: **ready**, открытых findings нет; MAJOR не было; refuted list пуст. Принятые coverage gaps/not_verified — в `reports/risks-cache-notes.md` (сырой A/B удалён, n=1; оригинальный транскрипт live-пробы не сохранён; провайдеры кроме DeepSeek; live CS1/combined hooks; RU budget 6670/6670).
- Ветка `fix/cache-notes-1`, HEAD `337d65cc29f840ede114c400b3bfb42ed1314924` (tree `37b8aee66054f32d61ec587c52b1f5f6e55e7ce6`), не запушена, `main` = `8a7b6a2`. Правок кода/тестов/доков поставки после вердикта нет; `reports/` остаются untracked.
