# Invariant audit (final X5) — release candidate 0.19.0

- Session: `ses_d6844ba6affeiLrCnETHwvrFNv` (rounds X1–X5; final X5 HEAD `15e685b48288e28305f03e1938f1728ac4ba1639`, code `84c73d62158da2f72a984aa86e246f6e449ee99b`, tree `51228955c2f40663548beb4403c71d0fc610f755`)
- Verdict: **ready** — X4 ready preserved in X5; no new violations; only M18 NIT trade-off remains + contract gaps/not_verified.
- Verified: `kit-verify 6/6`; `pack-smoke OK`; `SHIPPED_TEST_COUNT=1184`, README 1184/40 (1182 pass, 2 skip); `git diff 84c73d6..15e685b` only docs/planning; R1/R2 fixes bounded/contract-safe; all X4 closures intact (mode/team/index/mode-rpc untouched); R1 `task.wait(0.5)` + fallback; R2 bounded synthetic/journal for all 4 commands.

```json
{
  "schema": "invariant/v1",
  "revision": "15e685b48288e28305f03e1938f1728ac4ba1639",
  "code_revision": "84c73d62158da2f72a984aa86e246f6e449ee99b",
  "tree": "51228955c2f40663548beb4403c71d0fc610f755",
  "sessionID": "ses_d6844ba6affeiLrCnETHwvrFNv",
  "verdict": "ready",
  "invariants": [
    { "id": "I1", "statement": "9 kit-агентов и reference audit-kit регистрируются один раз вне слоя режима и переживают любое переключение; слой режима пересоздаётся целиком", "verdict": "held", "counterexample": null },
    { "id": "I2", "statement": "Переходы режима сериализованы; неудачное переключение/reset восстанавливает предыдущий слой и state; changed не эмитится при неудаче или дубле", "verdict": "held", "counterexample": null },
    { "id": "I3", "statement": "Сохранённый выбор режима соответствует последнему успешному переключению; неудачное переключение/reset не меняет persisted override", "verdict": "violated", "counterexample": "Все основные и partial-storage пути закрыты (X4: slow set/remove компенсированы; partial {get,set} setMode/reset падают закрыто до записи). Остаток M18 (NIT, намеренный trade-off, тест plugin-mode.test.ts:618-657, не менялся в X5): поздний settle после dispose не компенсируется, поэтому на persistently slow storage + unload до settle failed-переключение может сохраниться и примениться после reload." },
    { "id": "I4", "statement": "Startup fail-open: ошибка/таймаут/битая запись storage → options.mode; отсутствие/поломка RPC/трансформов не валит setup (кроме не-timeout ошибок)", "verdict": "held", "counterexample": null },
    { "id": "I5", "statement": "RPC orchestrator.uni: строгие схемы входа/выхода (sessionID 1..512), типизированные mode_error/team_error, начальный changed эмитится один раз, методы согласованы", "verdict": "held", "counterexample": null },
    { "id": "I6", "statement": "getTeam read-only: не мутирует ledger/режим; следует жизненному циклу activeTeamService (light → unavailable, rollback возвращает сервис)", "verdict": "held", "counterexample": null },
    { "id": "I7", "statement": "getTeam различает причины unavailable/disabled/enabled (Team вне режима vs Team mode выключен на корне vs сервис Team недоступен)", "verdict": "held", "counterexample": null },
    { "id": "I8", "statement": "Доска getTeam — согласованный снимок одного состояния ledger (counts/total/tasks/members/telemetry не противоречат друг другу)", "verdict": "held", "counterexample": null },
    { "id": "I9", "statement": "teamChanged эмитится после успешных мутирующих Team-инструментов (create/update/send_message/wait_agent/team_mode write); read-only и failed не эмитят; ошибка/зависание эмита ограничены", "verdict": "held", "counterexample": null },
    { "id": "I10", "statement": "GUI: флаги busy/loading сбрасываются в finally; forced reload во время in-flight не теряется; зависший RPC завершается по таймауту (10 c локально и в запросе) и не залипает", "verdict": "held", "counterexample": null },
    { "id": "I11", "statement": "GUI: ошибка refresh/load видима пользователю даже при наличии кэшированной доски/состояния", "verdict": "held", "counterexample": null },
    { "id": "I12", "statement": "Отмена/таймауты: зависший host-call (storage/emit/listener/apply/cleanup/registration/transform/RPC/synthetic/journal) не залипает настройку, очередь режима, команды, RPC и выгрузку навсегда", "verdict": "held", "counterexample": null },
    { "id": "I13", "statement": "Teardown: обратный порядок регистраций, идемпотентность, отсутствие утечек подписок/слоёв/инстансов; контракт ошибок cleanup сохранён", "verdict": "held", "counterexample": null },
    { "id": "I14", "statement": "Враждебный sessionID/ввод: нет path traversal/краша, строгий парсинг, maxLength 512, depth cap и санитизация GUI", "verdict": "held", "counterexample": null },
    { "id": "I15", "statement": "Поставляемая тестовая сетка покрывает инварианты и изобличители изменений", "verdict": "held", "counterexample": null }
  ],
  "lines_checked": [
    { "line": "ОТМЕНА/ТАЙМАУТЫ", "status": "checked", "note": "X4-границы сохранены (mode/team/index/mode-rpc в X5 не менялись). R1: Composer.Submitted ждёт task.wait(0.5) (Promise, contract 1.22), fallback setTimeout 500ms; фоновый spawn не держит loading/busy, pending-логика не тронута. R2: notifyMode и appendCommandFact ограничены boundedWait(timeoutMs, default 1000): timeout warn+swallow, non-timeout rethrow, skipped сохраняет исходную ошибку; тесты +7." },
    { "line": "СОГЛАСОВАННОСТЬ ПРОИЗВОДНЫХ ДАННЫХ", "status": "checked", "note": "boardSnapshot/GUI-кэш/partial setMode не менялись; R2 не меняет содержимое журнала: success-факт после успеха, skipped при исходной ошибке; timeout journal-append даёт warn, не ломая ответ команды." },
    { "line": "МОНОТОННОСТЬ МЕТОК", "status": "checked", "note": "serialize/one-shot reconcile/request-guard не менялись; ModeState без seq/epoch — contract_gap; R1-таймер лишь откладывает getMode, актуальность через request-guard + pending." },
    { "line": "ВРАЖДЕБНЫЙ ВВОД", "status": "checked", "note": "Новых входов нет; R1: task.wait(0.5) только при наличии task.wait; если таймер не резолвится — фоновый reload не происходит, флаги не выставлены; R2: whitelist command/skipped как раньше, timeoutMs конечный." },
    { "line": "ПОЛНОТА КЛАССА", "status": "checked", "note": "Все 4 команды переведены на appendCommandFact в success/skipped; notifyMode только /uni; других прямых journal.append/session.synthetic в commands.ts нет; не-timeout ошибки пробрасываются." },
    { "line": "КОНТРАКТЫ «НЕИЗВЕСТНО»", "status": "checked", "note": "Partial storage/light-vs-team_error/timing без изменений; R1 опирается на task.wait(seconds)→Promise (контракт 1.22 + redteam probe5, реальное окно не запускалось); R5 header comment live-mode-smoke — принятый NIT; R4 CHANGELOG исправлен." },
    { "line": "ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА", "status": "checked", "note": "Teardown/cleanup не менялись; R2 таймаут journal.append оставляет hung promise в chains EventJournal (pre-existing), ответ команды/cleanup ограничены; R1 spawn-задача при никогда не резолвящемся task.wait остаётся фоновой, флаги не держит." },
    { "line": "ТОЧНОСТЬ ДЕТЕКТОРОВ", "status": "checked", "note": "R1: wait(0.5) в секундах, тесты waits=[0.5]/delays=[]; fallback setTimeout 500 с восстановлением; R2: warn-тексты и сохранение исходной ошибки; слабых порогов нет." },
    { "line": "ИЗВЕСТНЫЕ ФАКТЫ", "status": "checked", "note": "kit-verify 6/6 ok; SHIPPED_TEST_COUNT=1184, README 1184/40 (1182 pass, 2 skip); pack-smoke OK; git diff 84c73d6..15e685b только docs/planning; не запушено; reports/ untracked; redteam X5 ready; factcheck ok; live smoke rc=0 2.6.6/2.5.1 по redteam, мной не перезапускался." }
  ],
  "findings": [
    { "id": "M18", "severity": "NIT", "location": "lib/mode-controller.ts:137-147; test/plugin-mode.test.ts:618-657", "scenario": "Без изменений в X5: T1 storage.set медленнее timeoutMs; T2 setMode('team') реджектится по таймауту; T3 dispose() до завершения raw set; T4 raw set резолвится и пишет {mode:'team'}, scheduleReconcile видит disposed и не компенсирует; T5 reload читает team при неудачном переключении. Намеренный trade-off против post-dispose записей.", "consequence": "На persistently slow storage + unload до settle failed-переключение может сохраниться после reload. Принятый trade-off (NIT); задокументирован в risks-release-mode.md.", "evidence": "Цитата mode-controller.ts:138 `if (disposed) return`; тест plugin-mode.test.ts:618-657; diff df121e1..84c73d6 mode-controller не затрагивает.", "fix": "Принять как задокументированный trade-off; опционально — поколение/epoch в stored-записи." }
  ],
  "closed_findings": [
    { "id": "M1-M17", "severity": "MINOR/NIT", "closure": "closed in X2-X4; без регрессий в X5", "evidence": "mode/team/index/mode-rpc/team в X5 не менялись; X4 kit-verify 6/6 сохранён." },
    { "id": "empiric-M8", "severity": "MINOR", "closure": "closed in X4; без регрессий в X5", "evidence": "gui/init.js timeout RPC_TIMEOUT_MS/1000=10s; tests expect {directory, timeout: 10}; kit-verify PASS." },
    { "id": "R1", "severity": "MINOR (redteam)", "closure": "closed in X5 (redteam closing_list [])", "evidence": "gui/init.js:551-552 await task.wait(0.5) else setTimeout 500ms; тесты plugin-mode 2400/2460 waits=[0.5], delays=[], deferred getMode, error-over-cache, fallback; redteam probe5." },
    { "id": "R2", "severity": "MINOR (redteam)", "closure": "closed in X5", "evidence": "lib/commands.ts:99-153 notifyMode/appendCommandFact boundedWait(timeoutMs default 1000); все 4 команды; тесты plugin.test +7; journals 2/2." },
    { "id": "R4", "severity": "NIT (redteam)", "closure": "closed in X5", "evidence": "CHANGELOG.md:30 layer counts unit/integration; live smoke commands/9 agents/mode states/getTeam." }
  ],
  "contract_gaps": [
    { "item": "Desktop host API contract 1.22 не подтверждён локальной схемой/типами: Server.RpcAsync/OnEvent/Connected/IsLive, Sessions.Routed/RoutedChanged, Composer.Directory/Submitted, AddPanel/AddComposerPill/AddSetting props, task.spawn/task.wait(seconds); options.timeout=10 секунд; gui/plugin.toml #:schema path отсутствует в node_modules.", "where": "gui/plugin.toml:1; gui/init.js:195-199,548-556; node_modules/@opencode/schema/dist/rpc.d.ts, location.d.ts", "why": "Без реального Desktop-окна нельзя подтвердить приём options, форму событий, props панели и семантику task.wait." },
    { "item": "ModeState (getMode/ответ и changed event) не имеет монотонной версии/seq/epoch; порядок доставки события changed и RPC-ответа setMode не определён.", "where": "lib/plugin-mode.ts:28-33; lib/mode-rpc.ts:24-33", "why": "GUI не может отбросить устаревший ответ/событие при перекрытии двух переключений." },
    { "item": "registerModeRpc вызывает rpc.register отсоединённо (`const registerRpc = rpc.register; registerRpc(...)`) — опора на то, что реализация хоста не использует this.", "where": "lib/mode-rpc.ts:147-153", "why": "Тип RpcDomain.register — function-property; реальный host не проверен, live smoke 2.6.6/2.5.1 RPC работает." },
    { "item": "Принятые риски: (a) context.tool.transform транзитивно ограничен layerTimeoutMs 5s (fail-closed setup с откатом); (b) M18 late-settle-after-dispose trade-off; (c) R5 header comment live-mode-smoke про events (repo-only, не в tarball).", "where": "lib/tools/register.ts:66; lib/mode-controller.ts:137-147; tools/live-mode-smoke.ts:18", "why": "Зафиксированы в risks-release-mode.md как принятые." }
  ],
  "not_verified": [
    { "item": "Реальное Desktop-окно/контракт 1.22 (RPC-конверты, события, props панели, options.timeout=10с, task.wait(0.5)→Promise, реальные таймауты RPC)", "why": "Окно не запускалось; GUI покрыт моками и manifest-проверкой; redteam проверял task.wait стабом через probe5." },
    { "item": "Live smoke tools/live-mode-smoke.ts на реальном OpenCode", "why": "opencode не в PATH этой сессии; redteam сообщает rc=0 на 2.6.6 и 2.5.1, мной не перезапускался; код smoke в X5 не менялся." },
    { "item": "Реальная реализация host rpc.register (this-зависимость), host transform latency, host storage latency > timeout (M18)", "why": "Проверено на мок-ctx/симулированной storage в temp-каталоге; реальный host не наблюдался." },
    { "item": "Поведение hung task.wait на реальном Desktop (таймер не резолвится → фоновый reload не выполняется)", "why": "Контракт хоста таймеров не наблюдался; вреда для флагов/очередей нет." },
    { "item": "Production failure injection и live >100 tasks / two-location isolation", "why": "Не выполнялись (coverage gaps redteam); вне X5-дельты." }
  ]
}
```
