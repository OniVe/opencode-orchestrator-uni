# Risks / accepted coverage gaps — accept-2026-12-22 (ветка `fix/cache-notes-1`, Xn `e0c6491`)

- Ревизия кандидата Xn: HEAD `e0c64918c436cbe72ef0c40d23868f852313fb33` (tree `6c98ff033c8855727c798350e1a600de91cb6208`), ветка `fix/cache-notes-1`, база `8a7b6a2c632872e734caf504e508f1645ef1c04e`, prior ready `337d65c`; не запушена.
- Бриф: `reports/case-accept-2026-12-22.md`; свод: `reports/summary-accept-2026-12-22.md`.
- История вердиктов: круг 1 `6cbe595` ready (C1–C7 → `2777124`); круг 2 ready (E4/I5 → `dd3eb91`); круг 3 ready; redteam `dd3eb91` not_ready [R1] → `c418a38`; круг 4 ready (I6/R5 → `68ba3b5`); круг 5 ready (redteam closing_list [], meta pass на `68ba3b5`); «Делай 6,7,8» → `4e1cff4` + артефакты `82245f1`; круг 6 ready (E7/I7/R6/R7 → `e0c6491`); круг 7 ready: empiric ready, invariant ready, redteam ready `closing_list: []` (`findings: []`), Xn `e0c6491`.
- Findings: закрыты C1–C7, E4, I5, R1–R5, I6, E6, E7/R7, I7, R6; MAJOR не было; refuted пуст. Открытых blocking findings нет.

## Owner-level coverage gaps (принятие владельцем для SHIP)

1. **Живой Desktop-рендер GUI** (поповер: renderMenu/wrap/marker/status-success; карточка задачи; таблица участников; wording сброса) — только unit/mock-тесты и исходники; живого Desktop-прогона после фиксов нет; нужен перезапуск OpenCode/Rune и проверка/скриншот владельца.
2. **Провенанс live-cache baseline:** `docs/planning/cache-round2-2026-12-22.json` (head `110309d`) снят на незакоммиченном дереве (harness/cache-metrics добавлены в `553fb29`); steady 99.1317% пересчитан из `turns[]`; n=1, один провайдер/модель (DeepSeek, OpenCode 2.6.6); полный live-прогон `tools/live-cache-smoke.ts` и фактический exit code `--min-warm-hit 99` не выполнялись.
3. **Живые host-события и live-наблюдения:** `task-4/5/7/8`, `rpc.opencode.goal.changed`, `session.created/renamed/idle` с top-level `created`, `session.step.streamed`, activity `teamChanged` — mock/service-harness и пробы; живой OpenCode serve/Desktop не поднимался; форма `record.created` на реальном хосте не подтверждена live (без неё #8c деградирует к старому поведению по документации).
4. **Провайдеры кроме DeepSeek** (inline-hint/Anthropic-подобные; tail `role:"system"`, ephemeral `CacheHint`, warm-метрика live не проверялись) и **кросс-процессные гонки ledger** (post-write verify — best-effort, CAS в storage API нет; verify-read undefined/null = успех по контракту; +1 `storage.get` на запись под нагрузкой не замерялся).
5. **P0–P2 и mutation-покрытие:** полный suite (1241/40) зелёный; мутации кругов 1–7 выборочные (включая watermark, writerId/epoch, R6-guard, C1/C2/C3, R1–R4, I6); независимый полный mutation-прогон P0–P2 в этом срезе не повторялся (был на прошлом ревью `337d65c`).
6. **Отложенные решения по рычагам кэша** (decision log `docs/planning/cache-round2-2026-12-22.md`): static prefix diet отложен (RU-бюджет почти без запаса, эффект ~0.16–0.26% lifetime cache read); session-guard defaults (`hardStopMode: note`, `autoCompact: false`, `maxCompactions: 1`) сохранены; subagent reuse — prompt-only; note-persist исправлен.
7. **RU prompt budget:** 6669/6670 (1 токен запаса; EN 6519/6670); tool desc budget 4734/4800 (max 250/260); лимиты `test/prompt-budget.test.ts` не менялись.
8. **Прочие доковые ниты вне цели:** `docs/ru/root-runbook.md:32`, `docs/ru/call-mechanics.md:52` всё ещё «в npm-пакете tools/ нет» (пакет включает `tools/diff-context.ts`); исторические `0.000417`/`6670/6670` в датированных `handoff-2026-12-21`/`plan-prompt-cache-2026-12-21` (вне ревизии).

## Engineering notes (root-accepted, не требуют решения владельца)

- **I8 (NIT, invariant круг 7):** удаление `|| verified.seq !== seq` из post-write verify выживает suite (original overwrite меняет все три поля; new same-seq тесты — writerId-only/epoch-only). Код корректен (сверяет все три поля); риск низкий: writerId+epoch уникальны для writer'а, in-process lock сериализует записи, seq-конъюнкт — defense-in-depth. Принят root как test-gap NIT; кандидат в бэклог (третий кейс same-seq теста с seq+1).
- **Контрактные уточнения (задокументированы в EN/RU reference):** `goalLinked` не сбрасывается после первого goal-зеркалирования (root rename не обновляет subject даже после complete/reopen/`goal: null`); verify-read `undefined/null` = best-effort успех; root rename/auto-started renewal требуют confirmed root; activity heartbeat renew по `sessionID` в существующем ledger (не root-only, без создания ledger/воскрешения истёкшей аренды); root-started renew только root-owned main.
- **#6/#8 инженерные (закрыты `4e1cff4`, подтверждены кругом 7):** ledger post-write verify → `TEAM_FENCED` при overwrite (best-effort без CAS); `goalLinked` internal, не течёт в view/board/tools; stale `idle` guard по `event.created` (монотонный watermark); pending session-output note drop при лимите 0; `sessionInfo` вне transact (короткий lock); #7 verified (lib/cache-metrics.ts == HEAD blob).
- **Транзиентная помеха окружения (круг 4):** temp-мутация на мгновение изменила рабочий `lib/cache-metrics.ts`; восстановлено `git checkout --`, проверено hash == HEAD, код в дереве чист; первый прогон дал транзиентный fail, чистые прогоны зелёные; инцидент не влияет на Xn.
- **Рабочее дерево:** modified `state.md`, `docs/planning/handoff-2026-12-22.md` (root-артефакты) на момент фиксации Xn; авторитет — commit/tree. Артефакты приёмки закоммичены в `82245f1` (до `e0c6491` свод/риски требовали обновления — обновлены этим файлом/сводом; коммит артефактов — по решению владельца).

## SHIP-условие

SHIP ⟺ новый `meta.gate=pass` на Xn `e0c6491` ∧ `closing_list` пуст/закрыт ∧ **owner-level** coverage_gaps (#1–8 выше) приняты владельцем + решение владельца о merge/publish. Ветка не запушена; push/merge не выполнялись.

## Принятие владельцем (2026-12-22)

- Владелец: «1, 2 - принимаю, да» — **owner-level coverage_gaps #1–8 приняты**; разрешены **push ветки `fix/cache-notes-1` и создание PR** (base `main`). Артефактный коммит после meta (этот файл/PR-описание) не меняет код Xn `e0c6491` (tree `6c98ff03…`); `meta.gate=pass` относится к коду Xn.
- SHIP-условия выполнены: `meta.gate=pass` ∧ `closing_list` пуст ∧ coverage_gaps приняты. PR создаётся; merge/release — отдельное решение владельца (не выполнялись этим шагом).
