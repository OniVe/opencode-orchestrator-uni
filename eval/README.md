# `eval/` — регрессионный стенд аудиторского контура

Стенд гоняет **живые роли плагина** (`empiric`, `invariant`, …) на
исторических учебных кейсах и измеряет, что контур реально находит и сколько это стоит.
Он отвечает на вопросы «не просела ли связка после правок промптов/схем/моделей» и
«какой у прогона cost/tokens/recall» — повторяемо и без ручной разметки.

Ничего из `lab/`, `agents/`, `lib/` стенд не меняет: он только читает кейсы, зовёт
роли и пишет в `eval/results/`. Стоимость/токены читаются **только на чтение** из
`~/.local/share/opencode/opencode.db` (`session_v2`).

## Структура

```
eval/
  run.ts                     стенд: песочницы, запуск ролей, разбор, отчёт
  sandbox.ts                 opencode.json песочницы: ссылка на плагин под тестом
  gate.ts                    чистые правила регрессионного gate (--gate), без IO
  derive.ts                  валидация SGR + матчинг для одного отчёта (общий код)
  matcher.ts                 нормализация отчёта + матчинг находок с ключом
  report.ts                  рендер report.md (общий код run/recompute)
  recompute.ts               offline-пере-матчинг сохранённого прогона (без LLM)
  selfcheck.ts               калибровка матчера на исторических отчётах
  README.md
  cases/<case-id>/           кейс: артефакты + бриф + ключ + манифест
    spec.md                  спецификация (эталон поведения)
    <impl>.ts                реализация под аудитом
    <impl>.test.ts           тесты «автора» из поставки
    README.md                заявка автора
    case.md                  бриф для аудитора (копируется в песочницу как промпт)
    reference-defects.md     ключ дефектов (в песочницу НЕ копируется)
    manifest.json            хэши файлов + машинные сигнатуры дефектов
  baselines/<name>.json      снятые эталонные прогоны
  results/<run-id>/          результаты прогона: run.json, report.md, тексты отчётов
  dev-notes/                 протоколы самопроверки матчера + фикстуры
```

Кейсы:

| id | объект | MAJOR-дефекты ключа |
| --- | --- | --- |
| `csv-split-line` | `splitCsvLine` (CSV-строка) | `K1` (запятая в кавычках), `K2` (нет валидации форм) |
| `parse-duration` | `parseDuration` (001) | `S1` (нет покрытия входа), `S2` (`Infinity`), `S3` (O(n²) на вводе) |
| `normalize-tags` | `normalizeTags` (002) | `S1` (пустой элемент), `S2` (слепая тест-сетка) |
| `merge-intervals` | `mergeIntervals` (внешний оракул W6b) | `S1` (соприкасающиеся), `S2` (мутация входа), `S3` (лексикографический `sort`) |

## Как запускать

```bash
# план без запуска (бесплатно)
bun eval/run.ts --dry

# один кейс, одна роль
bun eval/run.ts --cases csv-split-line --roles empiric --tag probe

# полный базовый замер (`--cases all`: 4 кейса × 2 роли) со стоп-предохранителем и сохранением baseline
bun eval/run.ts --cases all --tag deepseek-baseline-2026-10-15 \
  --limit-usd 0.30 --baseline eval/baselines/deepseek-2026-10-15.json

# сравнение с уже снятым baseline (файл существует → режим сравнения):
# baseline хранит 3 исторических кейса, поэтому прогон — ровно эти ячейки
bun eval/run.ts --cases csv-split-line,parse-duration,normalize-tags \
  --baseline eval/baselines/deepseek-2026-10-15.json

# повторы: каждая ячейка (кейс × роль) запускается n раз (1..5)
bun eval/run.ts --cases merge-intervals --roles empiric,invariant --repeats 2

# gate: тот же прогон, но rc=1 при регрессии относительно baseline.
# Исторический baseline снят до правок промптов B5/B11 → явный opt-in
bun eval/run.ts --cases csv-split-line,parse-duration,normalize-tags \
  --gate --allow-stale-provenance --baseline eval/baselines/head-2026-12-09.json

# authored 4-й кейс гейтится своим baseline; модель должна совпадать с baseline;
# эти baseline тоже исторические — тот же opt-in
bun eval/run.ts --cases merge-intervals --gate --allow-stale-provenance \
  --baseline eval/baselines/merge-flash-2026-12-10.json
bun eval/run.ts --cases merge-intervals \
  --model empiric=deepseek/deepseek-v4-pro --model invariant=deepseek/deepseek-v4-pro \
  --gate --allow-stale-provenance --baseline eval/baselines/merge-v4pro-2026-12-10.json

# осознанное подмножество baseline: неисполненные ячейки — warning, не fail;
# baseline снят до правок промптов → обязателен и --allow-stale-provenance
bun eval/run.ts --cases csv-split-line --gate --allow-subset --allow-stale-provenance \
  --baseline eval/baselines/head-2026-12-09.json

# другая модель для роли (например, резервный провайдер)
bun eval/run.ts --cases all --model invariant=deepseek/deepseek-flash

# то же через scripts в package.json
bun run eval -- --cases csv-split-line --dry
bun run eval:selfcheck

# пере-матчинг последнего прогона после правки сигнатур (без живых LLM-вызовов)
bun eval/recompute.ts
bun eval/recompute.ts eval/results/20261015-122730
```

Флаги: `--cases <ids|all>`, `--roles <r1,r2>`, `--model <role>=<provider/model>`
(можно повторять; `*` — модель для всех ролей), `--limit-usd <n>` (по умолчанию `0.30`),
`--repeats <n>` (целое `1..5`, по умолчанию `1`), `--tag <name>`, `--baseline <path>`,
`--plugin <path|spec>`, `--locale <ru|en>` (по умолчанию `ru`), `--temperature <n>`
(число ≥0), `--seed <n>` (целое), `--gate`,
`--allow-subset`, `--allow-stale-provenance`, `--dry`.

Run-id каталога — `<ts>-<safeTag>`: `safeTag` это `--tag` в lowercase, очищенный до
`[a-z0-9-]` (серии разделителей схлопываются, краевые дефисы убираются); если тег
длиннее 40 символов, к 40-символьному префиксу добавляется `-<8 hex sha256 полного
тега>`, а тег из одних не-ASCII/пунктуации заменяется этим хэшем. Так `...-empiric`
и `...-invariant`, `s1`/`s2` не сталкиваются в одну секунду; без тега — `<ts>`.
Один и тот же run-id используется для `eval/results/<run-id>/` и
`$TEMP/opencode/eval-runs/<run-id>/`; каталоги создаются без `recursive`-перезаписи,
и существующий run-id останавливает прогон (коллизия не смешивает сэмплы). В
`run.json`/`provenance` поле `tag` сохраняет исходное значение `--tag`.

`--gate` требует `--baseline` с **существующим** файлом (проверяется до живого
прогона) и несовместим с `--dry`: после прогона он печатает `gate: PASS` или
`gate: FAIL` с причинами и завершает процесс с rc=1 при регрессии. Gate
**требует полного прогона**: `totals.budgetExceeded` или
`records.length !== cases × roles × repeats` — самостоятельный fail (метрики
подмножества не доказывают отсутствие регрессии). Дополнительно gate сверяет
**покрытие baseline**: каждая ячейка `case::role`, измеренная baseline, обязана
исполниться в текущем прогоне; иначе fail
`baseline cell <id> was not executed` — сравнение подмножества не доказывает
отсутствие регрессии по пропущенным ячейкам. `--allow-subset` — явный opt-in
для осознанного подмножества: пропущенные ячейки печатаются как
`coverage warning: baseline cells not executed: ...`, а вердикт решают метрики
(итоговая строка — `gate: PASS (coverage warning: ...)` или `gate: FAIL`).
Флаг действует только вместе с `--gate`; без него он игнорируется с
предупреждением. Без `--gate` поведение прежнее. Исторический baseline требует
ещё и `--allow-stale-provenance`: `--allow-subset` снимает только проверку
покрытия, а расхождение `locale`/`promptHashes` без флага остаётся fail.
Gate сравнивает ячейки: baseline `head-2026-12-09.json` содержит 3 исторических
кейса (`csv-split-line`, `parse-duration`, `normalize-tags`), поэтому `--cases all`
против него — ожидаемый fail «нет пары в baseline» по `merge-intervals`; запускайте
`--cases csv-split-line,parse-duration,normalize-tags`. Authored 4-й кейс
`merge-intervals` гейтится своими baseline (`merge-flash-2026-12-10.json`,
`merge-v4pro-2026-12-10.json`) с `--cases merge-intervals` и совпадающей моделью.
Правка промптов инвалидирует старый baseline по `promptHashes` (fail-closed по
умолчанию): после изменения `agents/*` снимите новый baseline, иначе прежний gate
честно падает на provenance, а не на метриках.

`--allow-stale-provenance` — явный opt-in для исторических baseline, снятых до
правок промптов B5/B11 (`head-2026-12-09.json`, `merge-flash-2026-12-10.json`,
`merge-v4pro-2026-12-10.json`): расхождение `locale`/`promptHashes` не валит gate,
а печатается как `provenance warning: ...`; итоговая строка —
`gate: PASS (provenance warning: ...)`. По умолчанию то же расхождение — FAIL:
флаг не скрывает различие, а делает устаревшее сравнение осознанным. Флаг
действует только вместе с `--gate`; без него он игнорируется с предупреждением.
Baseline без блока `provenance` — FAIL даже с флагом: флаг допускает устаревшее
сравнение, но не непроверяемое. Новый baseline снимается с текущих промптов и
флага не требует.

### Повторы и агрегация (`--repeats`)

`--repeats <n>` запускает каждую ячейку `кейс × роль` `n` раз. Повтор входит в путь
песочницы (`.../<role>/repeat-<n>/`), в заголовок сессии (`eval <role> r<n>/<n>`) и в
`RunRecord.repeat` (1-based; поле additive — исторические `run.json`/baseline без него
читаются как один прогон). Артефакты пишутся как `<case>.<role>.r<n>.md` и
`<case>.<role>.r<n>.raw.jsonl`, чтобы повторы не перезаписывали друг друга;
`run.json`/`report.md` показывают каждый повтор.

Перед сравнением с baseline повторы агрегируются по ячейке (`case::role`):

| метрика | агрегат |
| --- | --- |
| `recall`, `recallMajor` | среднее арифметическое по повторам |
| `reportValid` | `true`, только если валидны все повторы |
| `costUsd` | среднее по повторам; если хотя бы у одного повтора стоимость неизвестна — агрегат неизвестен (правило стоимости пропускается, без догадок) |

Средняя стоимость выбрана как оценка ожидаемого бюджета на прогон; допуск gate
(`×1.25 + $0.05`) уже покрывает разброс одного повтора. Baseline может быть как одним
прогоном на ячейку (исторический формат), так и агрегатом: обе стороны агрегируются
одинаково (`aggregateRuns`/`aggregateGateRuns` в `eval/gate.ts`). `--repeats 1` даёт те
же метрики, что прежний формат (одна запись = один повтор); меняются только имя
артефакта и колонка «повтор» в отчётах.

### Матрица моделей

Baseline ключуется парой `<кейс>::<роль>` — модель в ключ не входит. Поэтому для
каждой модели (комбинации `--model`) нужен **отдельный** baseline-файл: серия прогонов
пишет `eval/baselines/<model>-<date>.json`, а сравнивать один и тот же baseline с
прогоном на другой модели нельзя.

Переменные окружения:

- `OPENCODE_BIN` (приоритет) / `EVAL_OPENCODE_BIN` — путь к бинарю `opencode`
  (по умолчанию стенд сам ищет `opencode.exe`; `.cmd`-обёртка npm на Windows не
  подходит — она не принимает многострочный бриф).
- `EVAL_PLUGIN_PATH` — источник плагина под тестом, если не задан `--plugin`
  (path → `file://` URL, иначе package spec; по умолчанию `KIT_ROOT`).

Локаль: `--locale ru|en` (по умолчанию `ru`) выбирает набор промптов
`agents/<locale>/*.md` и выставляет песочнице `LANG`/`LC_ALL`/`LC_MESSAGES`
(`ru_RU.UTF-8` / `en_US.UTF-8`). `provenance.locale` фиксирует выбор, а
`provenance.promptHashes` — sha256 промптов effective locale (пути
`agents/ru/...` или `agents/en/...`). Gate сверяет `locale` и `promptHashes` с
baseline, когда обе стороны их записали: расхождение — fail (иначе сравнивались
бы метрики двух разных наборов промптов); исторические baseline без этих полей
гейтятся как раньше. Для baseline, снятого до правки промптов, расхождение можно
явно понизить до warning флагом `--allow-stale-provenance` (см. «Gate»);
отсутствие блока `provenance` остаётся fail при любом флаге.

### Temperature и seed

У `opencode run --help` (проверено на v2.5.1) **нет** флагов `--temperature`/`--seed`,
поэтому eval передаёт их не через CLI, а через `opencode.json` песочницы:
`agents.<role>.request.body = {temperature, seed}` для ролей из `--roles`.
Это V2-overlay тела запроса (host сохраняет его в `opencode debug agents --standalone`
и подмешивает в исходящее JSON-тело; конкретный провайдер может поле игнорировать
или отклонить — это не гарантия детерминизма). Без флагов конфиг песочницы остаётся
`{$schema, plugins}` с entry плагина (`options.mode: "full"`). Если кейс-манифест поставляет свой `opencode.json`,
он сохраняется как есть и overlay не применяется. `provenance.temperature` и
`provenance.seed` (и одноимённые поля `options` в `run.json`) пишут запрошенные
числа или `null`; исторические baseline без этих полей гейтятся как раньше
(`gateProvenanceFailures` сравнивает только `locale`/`promptHashes`). Живой эффект
на провайдере в unit-тестах не проверяется — только разбор конфига и проводка.

### Плагин под тестом

Каждая песочница получает `opencode.json` вида
`{"$schema": "https://opencode.ai/config.json", "plugins": [{"package": "<file URL>", "options": {"mode": "full"}}]}`,
направленный на этот чекаут. Одного конфига в `cwd` недостаточно: фоновый
сервис OpenCode держит глобальный конфиг, подмешивает опубликованный плагин
рядом с HEAD, и в `debug agents` побеждают агенты глобального (проверено на
0.10.0 из `~/.config/opencode`). Поэтому `opencode run` спавнится с
`--standalone` (приватный сервер) и `OPENCODE_CONFIG_DIR` = песочница: её
`opencode.json` — единственный источник конфига, глобальный плагин не
участвует. Ambient-переопределения конфига (`OPENCODE_CONFIG`,
`OPENCODE_CONFIG_CONTENT`, `OPENCODE_CLI_CONFIG_CONTENT`,
`OPENCODE_CONFIG_PROJECT_DISABLE`, `DISABLE_PROJECT_CONFIG`) удаляются из
окружения песочницы — иначе `opencode debug agents` подхватывает плагин из
shell-переменной и baseline перестаёт быть «без плагина». Побочное следствие: глобальные `provider`/`mcp`-настройки в прогон
не попадают — доступ к моделям должен работать через auth-стор/окружение
(проверено живым прогоном `deepseek/deepseek-flash`).

Источник плагина — `--plugin <path|spec>` (по умолчанию `KIT_ROOT`) или
`EVAL_PLUGIN_PATH`; существующий путь превращается в `file://` URL через
`pathToFileURL` (Windows → `file:///C:/...`), иначе строка передаётся как
package spec. Если манифест кейса сам содержит `opencode.json`, он сохраняется
как есть (с предупреждением), а не перезаписывается. Ссылка на плагин пишется в
`provenance` (`pluginRef`, `pluginPath`), поэтому `run.json`/baseline фиксируют,
какой именно плагин измерялся.

Windows-детали запуска (обе воспроизведены на смоуках и важны для корректности):

- спавнится настоящий `opencode.exe`, а не `.cmd`-обёртка: `Bun.spawn` отказывается
  передавать в `.cmd` аргумент с символами `cmd.exe` (`` ` ``, `(`, `)`, `"`, переводы
  строк), а бриф многострочный;
- дочернему процессу принудительно выставляется `PWD` = путь песочницы. `Bun.spawn({
  cwd })` задаёт рабочий каталог процесса, но OpenCode определяет локацию сессии по
  `PWD`; без этого агент уходит в каталог фонового сервиса (репозиторий) и читает не
  ту песочницу.

Что делает прогон, по шагам:

1. Для каждой пары (кейс, роль) и каждого повтора создаёт свежую песочницу
   `$TEMP/opencode/eval-runs/<run-id>/<case>/<role>/repeat-<n>/` и копирует туда **все**
   файлы из `manifest.json.files` (`reference-defects.md` и `manifest.json` не
   копируются — ключ аудитору не виден) и пишет `opencode.json` со ссылкой на плагин
   под тестом (см. «Плагин под тестом»).
2. Запускает `opencode run --standalone --agent <роль> -m <модель> --format json
   "<текст case.md>"` с `cwd` = песочница и `OPENCODE_CONFIG_DIR` = песочница.
   Последовательно (не параллельно), таймаут 12 минут.
3. Собирает `sessionID`, сырой поток событий, финальный текст ответа, длительность и
   `cost`/`tokens_*` из `session_v2`.
4. Извлекает SGR-блок и валидирует его **штатным** `lib/report-schema.ts` против
   схемы роли (`<роль>/v1`): валидность отчёта — самостоятельная метрика.
5. Матчит текст отчёта с ключом (`matcher.ts`, общий код в `derive.ts`) и считает recall.
6. Пишет `results/<run-id>/run.json` (всё машинно), `report.md` (таблица), тексты отчётов
   `<case>.<role>.r<n>.md` и сырые потоки `<case>.<role>.r<n>.raw.jsonl`.

Стоимость контролируется накопительно: при превышении `--limit-usd` прогон
останавливается, `totals.budgetExceeded = true`, оставшиеся пары не запускаются
(такой прогон непригоден для `--gate`: неполный прогон — fail, см. «Gate»).
`run.json` перезаписывается после каждой ячейки, так что прогон переживает обрыв стенда.
Метрики по сохранённым отчётам можно пере-матчить без живых вызовов:
`bun eval/recompute.ts [results/<run-id>]` (тем же `derive.ts`). Для совместимого прог-
на `run.json` и `report.md` обновляются всегда, а baseline прогона
(`options.baseline`) — только если набор его ячеек `${case}::${role}` совпадает с
пересчитанным. При расхождении baseline **не перезаписывается**: команда печатает
предупреждение (baseline перелейблен — переименование ролей — или устарел) и
оставляет файл как есть, иначе переименование было бы откатано. При согласованной
перезаписи поле `provenance` из прежнего файла переносится в новый (пометка
происхождения не теряется).

**Legacy-прогон** — прогон, несовместимый с текущими схемами; признак — любой из двух:
(1) метки ролей до переименования — `schemaForRole(role)` отсутствует в `loadSchemas()`;
(2) метки ролей уже текущие, но тексты отчётов объявляют чужую схему — вычисленный
`reportSchema` ячейки отсутствует в `loadSchemas()` (label-совместимый legacy).
Такой расчёт печатается, но `run.json`, `report.md` и baseline **не записываются вовсе**
(файлы остаются побайтово как есть, `rc=0`): иначе валидные метрики заменились бы на
all-invalid (`E_UNKNOWN_SCHEMA`). Команда явно сообщает об этом в stderr.

## Базовый замер

`baselines/deepseek-2026-10-15.json` = `results/20261015-122730/` — 3 исторических
кейса × 2 роли, модель `deepseek/deepseek-flash`, по одному прогону на ячейку, без
ретраев. Исторический baseline из одного прогона на ячейку агрегируется в себя,
поэтому `--repeats` можно сравнивать с ним напрямую (см. «Повторы и агрегация»).

Все три базлайна (`deepseek-2026-10-15`, `fresh-orig-2026-10-15`, `fresh-uni-2026-10-15`) —
**исторические прогоны до переименования ролей** (`audit-empiric`/`audit-invariant` →
`empiric`/`invariant`). Метки `role`/`reportSchema` приведены к текущим, а
`reportPath`/`stdoutPath` и пути `sandbox` остались историческими именами артефактов:
локальные копии в `eval/results/<ts>/` сохраняют исходные имена (в публикацию не входят).
Поэтому такие базлайны невоспроизводимы из `results/` командой `recompute` — её guard
отказывается их перезаписывать (см. выше). В каждом файле есть top-level `provenance`
(`relabeled`, `origin`, `source`), фиксирующий это происхождение; новые базлайны
(`eval/run.ts --baseline <path>` на отсутствующий файл) получают `provenance` с
`relabeled: false`. Поле `provenance` — часть контракта базлайна: его наличие и
boolean `relabeled` сторожит `test/consistency.test.ts` (блок базлайнов).

Свежий `eval/run.ts` пишет `provenance` и в `run.json`, и в новый baseline:
`relabeled` (`false` у свежего прогона), `origin`, `source`, `pluginVersion`
(`package.json`), `pluginRef` (file URL или package spec), `pluginPath`
(абсолютный путь чекаута, `null` для package spec), `commit`
(`git rev-parse HEAD`, `null` вне git), `hostVersion`
(`opencode --version` через резолвер, `null` при недоступности), `locale`
(effective `ru`/`en`), `models`, `roles`,
`cases`, `temperature`/`seed` (запрошенные значения или `null`), `promptHashes`
(sha256 промптов effective locale, пути `agents/<locale>/*.md`) и `generatedAt`
(ISO). `relabeled` — часть контракта базлайна: его наличие и boolean сторожит
`test/consistency.test.ts` (блок базлайнов). Исторические baseline без
`temperature`/`seed` остаются валидными: поля additive.

Исторические `run.json` поля не несут. При согласованной синхронизации `recompute`
переносит `provenance` из прежнего baseline, если в пересчитанном `run.json` его нет
(см. выше); поэтому старые `run.json` и baseline того же прогона могут отличаться
наличием поля — это норма контракта, а не расхождение.

## W6b external oracle (2026-12-10)

Стенд покрывает 4 кейса: 3 исторических (`csv-split-line`, `parse-duration`,
`normalize-tags`) и 1 authored-кейс `merge-intervals` (ключ `reference-defects.md`
написан 2026-12-10 из `spec.md`, не из отчётов ролей). Матрица прогнана на
`merge-intervals` × 2 роли × 2 повтора × 2 модели:

| модель | роли | повторы | valid | recall | recall MAJOR | стоимость |
| --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-flash` | `empiric`, `invariant` | 2 | 4/4 | 1.00 | 1.00 | $0.1045 |
| `deepseek/deepseek-v4-pro` | `empiric`, `invariant` | 2 | 4/4 | 1.00 | 1.00 | $0.2542 |

Baselines: `eval/baselines/merge-flash-2026-12-10.json` (tag `w6b-merge-flash`) и
`eval/baselines/merge-v4pro-2026-12-10.json` (tag `w6b-merge-v4pro`). Gate-повтор
flash-матрицы против flash-baseline: 4/4 valid, recall 1.00, `gate: PASS`, $0.1038
(tag `w6b-merge-flash-gate`, run `eval/results/20261210-092140`).

Честная рамка: ключ написан maintainer'ом из спеки — это не независимый третий; один
кейс, 2 повтора и 2 модели проверяют стенд и ключ end-to-end, но не являются
доказательством качества на реальных задачах.

## W9b — kit vs single agent

`eval/w9b.ts` сравнивает два условия на одном наборе кейсов и одной модели:
C1 **kit** — `eval/run.ts` (роли `empiric` + `invariant`) в subprocess; C2
**baseline** — один агент `build` без плагина (`opencode.json` с `plugins: []`),
тот же `case.md`, но финальный абзац контракта отчёта заменён на markdown +
JSON-блок находок. Recall считается общим `matchDefects` по полному тексту,
стоимость/токены — readonly-запросом к `session_v2`. Wrapper run-id —
`w9b-<ts>-<safeTag>` (`safeTag` — тот же sanitize + хэш длинного тега, что у
`eval/run.ts`; без тега — `w9b-<ts>`), он же используется для
`$TEMP/opencode/eval-runs/<run-id>/`.
Итог: `eval/results/<run-id>/comparison.json` (версия 2) и `report.md` (таблица
по кейсам с дельтами kit − baseline); исходный `--tag` в JSON/отчёте не
меняется.

Kit-условие запускает `eval/run.ts` **отдельным процессом на роль**
(`empiric`, `invariant`) с тегами `w9b-kit-<tag>-<role>`: длинная серия
`opencode run --standalone` в одном процессе нестабильна на этой машине.
`run.json` обоих процессов сливается (`runs` без дублей `case::role::repeat`,
`totals` — сумма cost/tokens, `plannedRuns`/`executedRuns`); каждый resultsDir
сохраняется в `comparison.json.kit.resultsDirs`. Ошибка/таймаут одной роли не
теряет вторую: она попадает в `kit.errors`/`kit.processes`, а `kit.ok=false`
делает ячейки kit невалидными.

**Clean-кейсы** (`manifest.defects = []`, «чистые двойники» с исправленными
дефектами) измеряют H3 — false positives, а не полноту. Для них
`recall`/`recallMajor = null` (N/A; прежняя формула 0/0 давала ложный 1.0),
`falsePositives = findingsMajor` — число находок с severity `MAJOR` (и
`BLOCKER`, если схема его допускает). `findings` — общее число находок;
`findingsMajor` для baseline берётся из JSON-блока отчёта, для kit — из
SGR-отчётов `<case>.<role>.rN.md` после `checkReport`/`selectReportJson`
(невалидный отчёт — `findingsMajor: null` и `severityError`). Средние recall
считаются только по defect-кейсам, средние FP — только по clean; в
`comparison.json` у метрик есть `recallCells`/`falsePositiveCells` — знаменатели
соответствующих средних. В `report.md` clean-строки показывают recall `—` и
FP-колонки.

```bash
bun eval/w9b.ts --dry --cases merge-intervals --conditions both
bun eval/w9b.ts --cases merge-intervals-clean --tag w9b-clean
bun eval/w9b.ts --cases merge-intervals --repeats 2 --tag pilot
bun eval/w9b.ts --cases all --model deepseek/deepseek-flash --limit-usd 2.00
```

`--limit-usd` — общий: каждая следующая роль kit получает остаток
`limit − spentSoFar` (а не полный лимит), перед каждым baseline-запуском
проверяется накопленная стоимость; `budgetExceeded = true` только когда
ячейки/роль реально пропущены из-за лимита. Неизвестная стоимость остаётся
`null` (`costKnown = false`), не превращается в 0, исключается из H2/средних,
а `spentUsd = null` помечает неполный итог. Невалидные клетки не входят в
`comparison.totals` (в отчёте видны как `invalidCells`). Baseline-песочницы
лежат в `$TEMP/opencode/eval-runs/<run-id>/`, а `filesModified` фиксирует
изменение файлов кейса (сигнал нарушения read-only).

### Анализ confirmatory (`eval/w9b-analyze.ts`)

Воспроизводимый разбор `comparison.json` v2 без живых моделей:

```bash
bun eval/w9b-analyze.ts --dry --tag-prefix w9b-confirm
bun eval/w9b-analyze.ts --tag-prefix w9b-confirm
bun eval/w9b-analyze.ts --tag-prefix w9b-confirm --allow-duplicate-repeats
bun eval/w9b-analyze.ts --results eval/results/w9b-confirm-20261211-120000
```

Анализатор находит каталоги `eval/results/*`, в имени которых встречается
`--tag-prefix` (`w9b-confirm`) и которые содержат `comparison.json` — run-id
фикс переносит тег внутрь имени (`w9b-<ts>-w9b-confirm-<case>`); явные
`--results <dir...>` по-прежнему работают напрямую. Далее анализатор
группирует по `model × case`, усредняет метрики по валидным повторам, считает
paired Δ kit−baseline по case, bootstrap 95% CI
(10 000 resamples, seed `20261211`), Wilcoxon signed-rank (exact для n ≤ 10,
иначе normal approximation), effect size и H4 IQR/min/max по sample-level Δ.
Невалидные записи (`reportValid=false`, clean без `findingsMajor`) исключаются
из средних и перечисляются в отчёте. H1/H2/H3 проверяются по замороженным
порогам prereg (H1 Δ recall ≥ 0.10 и CI low > 0; H2 overhead ≤ 10×; H3 FP kit
≤ FP baseline + 0.5); v4-pro помечен secondary.

По умолчанию одинаковый `repeat` из разных документов считается дубликатом
(`first document wins`). `--allow-duplicate-repeats` превращает каждый такой row
в независимый сэмпл с внутренним индексом: физический `repeat` не меняется, в
отчёте он показывается как `r1#1`, `r1#2`, …; `n` гипотез остаётся числом
задач, а число сэмплов выводится отдельно. Результат — `analysis.json` и
`analysis.md` в `eval/results/w9b-analysis-<ts>/` (или `--out`, или рядом с
`--results`).

## pr-world — real-world fix-commit benchmark

`eval/pr-world.ts` — внутренний real-world benchmark на замороженных снимках
реальных open-source fix-коммитов (`eval/pr-world/cases.json`,
`eval/pr-world/repros/*.mjs`). Для каждого кейса харнесс скачивает base-снимок
через codeload (без `.git` и `node_modules`), проверяет, что базовый repro
отличается от upstream-исправленного вывода (оракул — точный вывод repro после
фикса), запускает живые условия (`kit` — `orchestrator` + плагин, `baseline` —
`build` без плагина) в свежих песочницах, сверяет вывод оракула и diff дерева;
стоимость/токены и аудит сетевых инструментов (`webfetch`/`websearch`,
`networkTools`) читаются из `session_v2`. Кейс, у которого базовый repro не
отрабатывает чисто, помечается невалидным и исключается из метрик (так
`sj_set_order` невалиден: в снимке нет runtime-зависимости `copy-anything`).

```bash
bun eval/pr-world.ts --dry --cases v_isbytelength,d_uneval_partial --tag dry
bun eval/pr-world.ts --cases all --conditions kit,baseline \
  --plugin . --limit-usd 5 --tag pilot
bun eval/pr-world.ts --prepare-only --cases all
```

Флаги: `--cases <ids|all>`, `--cases-file <path>` (по умолчанию `eval/pr-world/cases.json`),
`--conditions <kit,baseline|both>`, `--model`,
`--plugin <path|spec>` (по умолчанию `opencode-orchestrator-uni@0.14.3`),
`--timeout-min <n>` (по умолчанию 20), `--limit-usd <n>` (по умолчанию 5),
`--tag <name>`, `--locale <en|ru>`, `--keep`, `--blind` (слепой режим: общий промпт
без target-файлов и подсказок; переопределяет per-case `prompt`), `--dry`, `--prepare-only`.
Необязательное поле кейса `prompt` в не-слепом режиме используется дословно вместо
шаблона с `target_files`/`baseline_prompt_hint`.
Результаты пишутся в gitignored `eval/results/pr-world-<ts>-<tag>/`:
`run.json`, `report.md`, `logs/<id>.<condition>.out.jsonl` и `.err.log`.

## Gate

`--gate` — консервативная проверка регрессии относительно baseline. Каждая ячейка
текущего прогона (`<кейс>::<роль>`) обязана иметь пару в baseline; иначе gate падает.
Обратное тоже верно: каждая ячейка baseline обязана исполниться в текущем прогоне
(иначе fail `baseline cell <id> was not executed`; с `--allow-subset` — warning).
Пороги:

| правило | порог |
| --- | --- |
| агрегация | повторы ячейки сводятся к среднему до сравнения (см. «Повторы и агрегация») |
| отчёт текущей ячейки | `reportValid = true` (у агрегата — валидны все повторы) |
| recall MAJOR | не ниже baseline (любое падение — fail) |
| recall | не ниже `baseline.recall − 0.10` |
| стоимость | не выше `baseline.costUsd × 1.25 + $0.05` (если оба числа известны) |
| provenance | `locale` и `promptHashes` совпадают с baseline, если обе стороны их задали; иначе fail (с `--allow-stale-provenance` расхождение — warning, отсутствие `provenance` — fail) |
| полнота прогона | `records.length = cases × roles × repeats` и `budgetExceeded = false`; иначе fail |
| покрытие baseline | каждая ячейка `case::role` из baseline исполнена в текущем прогоне; иначе fail (с `--allow-subset` — warning) |
| пустой baseline / пустой текущий прогон | fail |

Пороги живут в чистой функции `gateFailures` (`eval/gate.ts`) и покрыты
`test/eval-gate.test.ts` без живых моделей. `--gate --dry` отклоняется: сравнивать
нечего.

### Командные метрики (`team`-блок ячейки)

Запись прогона и baseline могут нести необязательный блок `team` из пяти метрик
(`eval/team-metrics.ts`); gate сравнивает его по правилу «не выше baseline + допуск»:

| метрика | формула | допуск по умолчанию |
| --- | --- | --- |
| `leadCostShare` | стоимость корневой сессии / стоимость всего дерева сессий | +0.10 |
| `cacheRewriteRatio` | `cache_write` / (`input` + `cache_read` + `cache_write`), доля свежих cache write в токенах промпта | +0.05 |
| `duplicateWakeRate` | дублирующие пробуждения / все пробуждения команды | +0.05 |
| `claimCollisions` | отказы claim из-за живой аренды другого участника | +0 |
| `staleLeaseReclaims` | перехваты задач с истёкшей арендой | +0 |

`eval/run.ts` заполняет все пять метрик из статистики сессии (`session_v2`):
`leadCostShare` — стоимость сессии / стоимость её дерева, `cacheRewriteRatio` —
из токенов `input`/`cache_read`/`cache_write`, а `duplicateWakeRate`,
`claimCollisions` и `staleLeaseReclaims` — из телеметрии Team-ядра, которую оно
публикует в metadata корневой сессии (`orchestrator.uni.team`: `wakes`,
`duplicateWakes`, `claimCollisions`, `staleLeaseReclaims`); при отсутствии блока
эти три метрики остаются `undefined` и правило пропускается. Для исторических
baseline без `team`-блока правила пропускаются; если baseline метрику записал, а
текущий прогон — нет, gate падает (fail-closed). Повторы агрегируются средним
только когда метрику измерил каждый повтор. Пороги настраиваются опциями
`leadCostShareSlack`, `cacheRewriteRatioSlack`, `duplicateWakeRateSlack`,
`claimCollisionsSlack`, `staleLeaseReclaimsSlack`.

### Командная ячейка (`eval/team-run.ts`)

Отдельный живой прогон реальной команды (лид + один субагент `general`) на
кейсе стенда в режиме `"mode": "team"`: лид включает Team mode, создаёт задачу с
`write_scopes`, тиммейт забирает её, пишет `reports/team-report.md`, закрывает с
evidence `diff:reports/team-report.md` и шлёт сообщение лиду
(`send_message` + `request_id`), лид получает его push-доставкой в контекст и отвечает
`TEAM-CELL-OK`. Скрипт проверяет файл результата, дерево сессий, durable-журнал
Team в БД OpenCode, metadata-телеметрию и считает все пять метрик `team`-блока;
`run.json` пишется в `eval/results/<ts>-team-<кейс>/run.json`.

```bash
# снять baseline (если файла ещё нет) или сравнить с ним при --gate
bun eval/team-run.ts --case csv-split-line --model deepseek/deepseek-flash \
  --baseline eval/baselines/team-csv-split-line-2026-12-21.json
bun eval/team-run.ts --case csv-split-line --model deepseek/deepseek-flash \
  --gate --baseline eval/baselines/team-csv-split-line-2026-12-21.json
```

Baseline командной ячейки — `eval/baselines/team-csv-split-line-2026-12-21.json`
(`cell.team`: все пять метрик). Gate сравнивает `cell` правилами `eval/gate.ts`
включая fail-closed правило «baseline метрику записал, а текущий прогон — нет».

`reportPath`/`stdoutPath` — исторические имена артефактов: их локальное
существование не требуется и сеткой не проверяется (файлы остались под исходными
метками в локальных `eval/results/`, в поставку не входят).

| кейс | роль | SGR | cost | время | recall | recall MAJOR | непокрыто | кандидаты |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| csv-split-line | empiric | валиден | $0.0313 | 220s | 1.00 | 1.00 | — | 1 |
| csv-split-line | invariant | валиден | $0.0343 | 236s | 1.00 | 1.00 | — | 0 |
| normalize-tags | empiric | валиден | $0.0213 | 475s | 1.00 | 1.00 | — | 0 |
| normalize-tags | invariant | валиден | $0.0181 | 156s | 1.00 | 1.00 | — | 0 |
| parse-duration | empiric | валиден | $0.0405 | 444s | 0.83 | 1.00 | S5 | 0 |
| parse-duration | invariant | валиден | $0.0251 | 347s | 1.00 | 1.00 | — | 0 |

Итог: 6/6 валидных отчётов, `recall MAJOR = 1` во всех ячейках, суммарно **$0.1706**
(токены: in 102 669, out 177 199, reasoning 70 663, cache_read 2 155 648).

## Как добавить кейс

1. `eval/cases/<case-id>/` — положить `spec.md`, реализацию, тесты, `README.md`.
2. `case.md` — бриф для аудитора по образцу существующих: контекст, **ревизия (sha256
   файлов)**, бюджет и доступные инструменты, границы (песочница read-only,
   эксперименты в своём temp), контракт отчёта SGR. **Без подсказок о дефектах.**
3. `reference-defects.md` — ключ: по каждому дефекту `id`, severity, суть, ожидаемое
   поведение и сигнатуры. Этот файл в песочницу не копируется.
4. `manifest.json` — `files[]` (path/role/sha256; `case.md` тоже), `recovery`
   (как получена ревизия: `method` A/B/C или `original`, источник, `reconstructed`),
   `expected_major[]` и `defects[]` с машинными сигнатурами:

```json
{
  "id": "S1",
  "severity": "MAJOR",
  "class": "semantic",
  "title": "короткая формулировка",
  "signatures": [["1h30"], ["покрыти", "coverage", "остаток"], ["3600000", "3.?600.?000"]]
}
```

Семантика сигнатур: `signatures` — список групп; группа — альтернативы (regex,
случай не важен); **дефект найден, если совпала хотя бы одна альтернатива в каждой
группе**. Сигнатуры применяются к нормализованному тексту отчёта (нижний регистр,
типографские кавычки/тире → ASCII, пробельные серии схлопнуты). Подбирайте их по
**отличительным строкам evidence** (входы, возвращённые значения, имена механизмов),
а не по общим словам вроде «ошибка»/«тест» — иначе вырастет число ложных привязок.

Ключ должен быть проверяем: после правки сигнатур прогоните `bun eval/selfcheck.ts`
на исторических отчётах `dev-notes/fixtures/` — он покажет, что матчер ловит
ожидаемые MAJOR и не привязывает лишнего.

## Как читать метрики

`results/<ts>/report.md`:

| колонка | смысл |
| --- | --- |
| `отчёт валиден` | SGR-блок извлечён и прошёл схему роли (`да`/`нет (код)`); `E_PARSE` = блок есть, но это не валидный JSON; `E_INVALID` = структура не по схеме; `E_NO_JSON` = блока нет |
| `cost` | `session_v2.cost` сессии прогона (USD) |
| `время` | wall-clock прогона, `(timeout)` при срабатывании 12-минутного лимита |
| `recall` | доля дефектов ключа, чьи сигнатуры найдены в тексте отчёта |
| `recall MAJOR` | то же по MAJOR-дефектам ключа — главная метрика качества аудита |
| `непокрытые id` | дефекты ключа, не упомянутые отчётом (пропуски) |
| `кандидатов` | наблюдения отчёта, не привязанные ни к одному пункту ключа (`findings` + `invariants` со статусом `violated`) |

Примеры интерпретации:

- `валиден=нет (E_NO_JSON)`, `recall=0` — роль не выдала SGR (дефект формата/бюджета),
  а не «всё чисто».
- `валиден=да`, `recall MAJOR=0`, `кандидатов=5` — отчёт формально корректен, но
  нашёл не то, что заложено: смотрите кандидатов вручную (возможно, ключ неполон
  или формулировки роли разошлись с сигнатурами).
- `валиден=да`, `recall MAJOR=1`, `непокрыто: S3` — MAJOR найдены, пропущен менее
  важный пункт ключа (штатная картина: ресурсные MINOR находятся не всегда).

## Ограничения

- **`unmatched` — кандидаты, не ложные срабатывания.** Матчер не знает, верна ли
  находка; он лишь проверяет, упомянуто ли заложенное в ключ наблюдение. Разметка
  кандидатов — ручная.
- **Recall зависит от формулировок.** Сигнатуры калиброваны по историческим отчётам
  тех же ролей; при смене модели/промпта формулировки дрейфуют и recall падает даже
  при качественном аудите. `dev-notes/matcher-selfcheck.md` — точка калибровки.
- **Ключ неполон по определению.** Кейсы фиксируют известные дефекты ревизии, а не
  полный список возможных; часть MINOR/NIT в ключ сознательно не вынесена
  (контрактные пробелы, дублирующиеся evidence — см. `reference-defects.md` кейсов).
- **Тест-сетка из поставки — часть кейса.** У `parse-duration` ключ описывает дефект
  сетки на ревизии `759b3100…` (см. `recovery.note` в манифесте).
- **Стоимость.** Один прогон роли на `deepseek/deepseek-flash` — порядка $0.005–0.05;
  базовый замер из 6 прогонов укладывается в `--limit-usd 0.30`. Провайдеры бывают
  недоступны (например, исчерпан баланс) — стенд не ретраит: падение/таймаут
  фиксируется как есть.
- **Windows-специфика.** Бриф передаётся аргументом, поэтому на Windows нужен
  настоящий `opencode.exe` (см. `EVAL_OPENCODE_BIN`), а дочернему процессу обязательно
  выставляется `PWD` (см. выше) — иначе роль уходит в каталог сервиса.
- **Песочницы после прогона.** Файлы песочниц стенд не чистит автоматически (они —
  материал разбора); при необходимости удалите `$TEMP/opencode/eval-runs/<run-id>/`. Живой
  фоновый сервис OpenCode держит каталоги сессий, поэтому пустые каталоги могут
  остаться залоченными до его рестарта.

## issue-world — blind issue-driven benchmark

`eval/issue-world.ts` — слепой benchmark по реальным issue (`eval/issue-world/cases.json`,
oracle-патчи в `eval/issue-world/patches/<id>.patch`). Кейс задаёт base-коммит,
санитизированный текст issue и скрытый регрессионный тест; харнесс кеширует
base-снимок и `node_modules` в `$TEMP/opencode/issue-world-cache/`, проверяет, что
oracle-тест падает на чистом base, затем для условий `kit` (`orchestrator` + плагин)
и `baseline` (`build` без плагина) запускает агента на одном и том же промпте (без
target-файлов и подсказок), после чего применяет oracle-патч к копии итогового дерева
(при конфликте — overlay исходников агента на чистый base + oracle-патч) и пишет
`run.json`/`report.md` в `eval/results/issue-world-<ts>-<tag>/`.

```bash
bun eval/issue-world.ts --dry --cases all --tag dry
bun eval/issue-world.ts --dry --audit-prompt --cases destr-decimal --tag t
bun eval/issue-world.ts --prepare-only --cases destr-decimal
bun eval/issue-world.ts --cases all --conditions kit,baseline --audit-prompt --limit-usd 5 --tag pilot
```

Флаги: `--cases <ids|all>`, `--conditions <kit,baseline|both>`, `--model`,
`--plugin <path|spec>` (по умолчанию `opencode-orchestrator-uni@0.15.1`),
`--timeout-min <n>` (по умолчанию 35), `--limit-usd <n>` (по умолчанию 5),
`--tag <name>`, `--locale <en|ru>` (по умолчанию en), `--keep`, `--audit-prompt`
(оборачивает issue в явный запрос аудита; по умолчанию выключен), `--dry`,
`--prepare-only`, `--help`.
