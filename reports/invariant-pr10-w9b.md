# Invariant — PR #10 (W9b), круг 2

- Вердикт: **not_ready**
- Ревизия: head `3c1531f`, snapshot `4096086d…`
- Числа W9b воспроизводятся 1:1 (39/39, invalid=0; flash Δ +0.1177 CI [0.0275;0.2148], H2 6.108×, H3 0.25/0.625; v4-pro H1 fail); сборка 1000/32, kit-verify 6/6; main 0.12.1 сохранён; `lib/` не менялся.

## MAJOR

### M1 — ambient config ломает изоляцию baseline

- Location: `eval/sandbox.ts:37-51`; `eval/w9b.ts:585`; `eval/run.ts:507`; `eval/w9b.ts:553-560,1529-1533`.
- Сценарий: shell экспортирует `OPENCODE_CONFIG=~/.config/opencode/opencode.jsonc` или `OPENCODE_CONFIG_CONTENT='{"plugins":["opencode-orchestrator-uni"]}'`; `sandboxEnvironment()` спредит `process.env` и сохраняет ключ; baseline пишет `opencode.json {plugins: []}`, но opencode грузит и ambient-конфиг; `debug agents --standalone` показывает plugin-агентов (empiric/invariant/orchestrator).
- Следствие: baseline перестаёт быть «без плагина», kit может грузить опубликованный плагин вместо HEAD; H0 подтверждает изоляцию фиктивно. В 39 файлах env не записан — ретроспективно недоказуемо.
- Fix: удалять `OPENCODE_CONFIG`, `OPENCODE_CONFIG_CONTENT`, `OPENCODE_CLI_CONFIG_CONTENT`, `OPENCODE_CONFIG_PROJECT_DISABLE`/`DISABLE_PROJECT_CONFIG` (учесть `OPENCODE_DB`); whitelist env; unit-тест с base env; в H0 проверять `debug agents` и писать env-digest/agent-list в comparison.

### M2 — run-id коллизии после 40-char slice

- Location: `eval/run.ts:226-245`; `eval/w9b.ts:203-206,807-825`.
- Сценарий: теги `w9b-confirm2-flash-normalize-tags-clean-s1` и `...-clean-s2` (или defect/clean, empiric/invariant) в одну секунду; `sanitizeRunTag` + `slice(0,40)` отрезает суффикс/роль; `makeRunId` даёт одинаковый `<ts>-<tag>`; общие `resultsDir`/`sandbox`.
- Следствие: потеря/подмена сэмплов, torn run.json, удаление чужого sandbox. В 39 файлах 11 групп разных полных тегов имеют одинаковый 40-символьный id, но разошлись по секундам.
- Fix: после 40-символьного префикса добавлять короткий хэш полного raw-тега (role включать в хэш); `mkdir` без `recursive` и падать на существующем; тесты на длинные/не-ASCII теги и одинаковую секунду.

### M3 — kit validity игнорирует timeout/exitCode

- Location: `eval/run.ts:800-818`; `eval/w9b.ts:748,1022-1037,1065-1072`.
- Сценарий: kit-роль печатает валидный SGR и зависает; per-cell таймер убивает opencode (`timedOut=true`, exitCode — сигнал); `deriveMetrics` ставит `reportValid=true` по схеме; `extractKitRuns` теряет `timedOut/exitCode`; `kitCellMetrics` считает valid. Baseline в той же ситуации невалиден (`exitCode===0 && !timedOut`).
- Следствие: убитый/упавший kit-прогон может войти в confirmatory-анализ; valid асимметричен. В 39 файлах timeout=0 — дефект латентный.
- Fix: перенести `timedOut/exitCode/error/validationCode/sessionID` в KitRecord и требовать `exitCode===0 && !timedOut`; либо `reportValid=false` в run.ts при timeout/не-нулевом rc; тест с synthetic run.json.

## MINOR

| ID | Суть |
|---|---|
| M4 | outer timeout роли не учитывает число кейсов (`--cases all` неработоспособен) |
| M5 | `--limit-usd` передаётся каждой роли отдельно — потолок до 2× |
| M6 | unknown cost превращается в 0; H2 может пройти |
| M7 | invalid-клетки входят в comparison.totals/report, но исключаются анализатором |
| M8 | H0 с 0 baseline runs проходит; model/commit/prompt/limits не проверяются |
| M9 | тесты не покрывают M1/M2/M3/M8; sanitize-тест проверяет только длину 40 |
| M10 | unknown severity baseline → 0 FP вместо null (NIT) |
| M11 | `eval/recompute.ts` ломается W9b-каталогами (берёт w9b-analysis) |

## Contract gaps

- Raw gitignored, нет hash-манифеста; `--tag-prefix` молча добавляет новые каталоги.
- 11/39 файлов сняты до split-roles (`75028c0`), 28 после (`ba6242f`).
- FP clean: sum MAJOR по ролям vs union recall.
- Per-invocation лимиты confirm2 (0.2/0.3) отличаются от prereg (0.35/0.55).
- H0-поля не сохраняются в comparison.json.

## Not verified

- Windows CI (был pending), живые модели/эффективная изоляция 39 прогонов, dirty-state на момент прогонов, убийство дерева opencode, cost дочерних сессий, `--cases all` вживую, semantic-release 0.13.0.
