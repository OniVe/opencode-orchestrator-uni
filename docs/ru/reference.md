# Справочник

Подробный справочник комплекта оркестратора: защита записи, пять основных
инструментов плюс discovery-инструмент `list_tools` и плоский compatibility-алиас,
протокол сессии, настройка моделей и локали, правила приоритета.

[Назад в README](../../README.ru.md)

Комплект регистрируется при setup через `ctx.agent.transform` /
`ctx.reference.transform` (в каждом режиме, см. [Режим](#режим)). Обе
регистрации, tool-transform и подписки на события
хранятся на время жизни инстанса и депозятся при cleanup в обратном порядке;
setup, упавший после регистрации, откатывает более ранние, так что
полу-зарегистрированный плагин не оставляет слушателей и callback'ов. Cleanup
guard'ов отменяет поток событий и ждёт (bounded) in-flight обработчик, а flush
журнала тоже bounded: unload не зависает на мёртвом хранилище. Объявление
начального события режима, регистрация agent/reference- и
command-трансформов при setup, а также cleanup команд, mode RPC и
agent/reference-трансформов ограничены по времени: зависший вызов хоста даёт
warning, а setup продолжается fail-open (не успевшая регистрация
отсутствует, поздний settle депозится bounded), а не вешает setup или
unload; ошибка трансформа не по таймауту по-прежнему валит setup и
откатывает более ранние регистрации, а ошибка dispose команды по-прежнему
возвращается как ошибка cleanup.
Reference `audit-kit` указывает на per-locale каталог
`docs/<locale>/` пакета; OpenCode перечисляет его как дополнительный локальный
каталог, поэтому агенты читают `<reference path>/call-mechanics.md` напрямую.
Поставляются `call-mechanics.md`, `process-ready-loop.md`, `root-runbook.md`,
`instruction-other-session.md`, `context-efficiency.md` и
`session-discipline.md` — например,
`<reference path>/process-ready-loop.md`.
Setup — **singleton на каталог локации и id плагина**: повторный setup того же
`ctx.location.directory` переиспользует регистрации первого инстанса и
увеличивает refcount, а не регистрирует второй набор hooks/transforms/tools/
подписок; последний cleanup освобождает. Именно поэтому две точки входа пакета
(`exports["."]` и `exports["./server"]`, обе — `./index.ts`) безопасны: хост,
разрешивший обе, получает один runtime-инстанс. Ключ — каталог локации, поэтому
действуют опции **первого** setup; перезагрузка конфига, которая должна применить
новые опции, обязана сначала освободить (cleanup) старый инстанс.

## Режим

`options.mode` выбирает профиль комплекта. Каждый режим регистрирует комплект
оркестратора (`orchestrator`, аудиторские субагенты и `fix-runner`),
reference, read-only инструменты, команды, гигиену сессии и опции
`model`/`agents`/`costPolicy`. `"light"` (по умолчанию) — оркестратор без
командного ядра и guard'ов; `"team"` добавляет командное ядро (долговечная
общая доска задач и peer-inbox); `"full"` добавляет write guard, protocol
guard и гейт доказательств при завершении задачи. Значения обрезаются по
пробелам и регистронезависимы; неверное значение даёт warning и откатывается
к `"light"`.

| Регистрация                                               | `"light"` (по умолчанию)                    | `"team"`                            | `"full"` (opt-in) |
| --------------------------------------------------------- | ------------------------------------------- | ----------------------------------- | ----------------- |
| Kit-агенты (`agents/<locale>/*.md`)                       | да                                          | да                                  | да                |
| Reference `audit-kit`                                     | да                                          | да                                  | да                |
| Read-only инструменты `orch_uni`                          | да                                          | да                                  | да                |
| Командные инструменты (десять, пространство `orch_uni`)   | нет                                         | да (командный режим включён для новых корней) | да (командный режим включён для новых корней) |
| `/agents-md`, `/spec`, `/handoff`, `/uni`                 | да                                          | да                                  | да                |
| Гигиена сессии (`sessionGuard`, handoff-компакция, `toolOutputGuard`, `costGuard`, `auditBudget`, `sessionJournal`) | да | да             | да                |
| Переопределения `model` / `agents` / `costPolicy`         | да                                          | да                                  | да                |
| Write guard (`permission.hook("evaluate")`)               | нет                                         | нет                                 | да                |
| Protocol guard (метрика цикла, артефактный гейт, события) | нет (`session_stats.protocol` — null)       | нет (`session_stats.protocol` — null) | да              |
| Гейт доказательств при завершении задачи                  | —                                           | `options.team.requireEvidence` (по умолчанию false) | `options.team.requireEvidence` (по умолчанию true) |

Конфигурация по умолчанию (`"light"`):

```jsonc
{
  "plugins": [
    { "package": "opencode-orchestrator-uni", "options": { "mode": "light" } }
  ]
}
```

Чтобы добавить командное ядро, write guard, protocol guard и гейт
доказательств, включите режим явно (если `mode` не задан, остаётся `"light"`):

```jsonc
{
  "plugins": [
    { "package": "opencode-orchestrator-uni", "options": { "mode": "full" } }
  ]
}
```

В режимах `"light"` и `"team"` `tools.orch_uni.session_stats` возвращает
`protocol: null`; `limits.costPolicy` присутствует в каждом режиме, потому что
kit-агенты активны везде.

В режимах `"team"` и `"full"` командный режим включён по умолчанию для новых
корней без сохранённого выбора; лид может выключить или включить его на корне
через `tools.orch_uni.team_mode({ enabled })` (`options.team.defaultEnabled:
false` возвращает opt-in на корне), пока режим выключен, остальные командные
инструменты отвечают `TEAM_DISABLED`.

`options.mode` — настроенный режим по умолчанию. Активный режим можно
переключать на лету без переустановки плагина и перезапуска сервера:

- `/uni` показывает текущий режим; `/uni light`, `/uni team` и `/uni full`
  сохраняют явный выбор для каталога рабочей области и заменяют слой режима, а
  `/uni reset` удаляет выбор и возвращает `options.mode`. Неудачное
  переключение оставляет прежний режим и сохранённый выбор; `setMode` падает
  закрыто (fail-closed) до записи, смены слоя и состояния, если в хранилище
  хоста нет `set` или `remove`, а сброс существующего override так же падает
  закрыто, если в хранилище нет `remove`; `resetMode` без override — no-op.
  Уведомление `/uni` — синтетический элемент inbox с `resume: false`,
  поэтому модель не будится.
- Серверный плагин отдаёт тот же контроллер через RPC `orchestrator.uni`
  (`getMode`, `setMode`, `resetMode`, `getTeam`) и после каждого фактического
  изменения публикует `rpc.orchestrator.uni.changed`, а после успешных вызовов
  мутирующих командных инструментов (создание/обновление задачи, send_message,
  wait_agent и запись `team_mode`; read-only инструменты и неудачные вызовы
  ничего не публикуют), а также при изменении активности или порядка
  участников команды (старт, повторный запуск или остановка субагента) —
  `rpc.orchestrator.uni.teamChanged`. GUI-часть
  Desktop (`./gui-experimental` → `gui/plugin.toml`, capability `server-rpc`)
  добавляет пилюлю `Uni · <mode>` над composer'ом, строку «Режим плагина» в
  Settings › Plugins и read-only панель «Задачи команды»; она читает RPC для
  каталога рабочей области и следит за обоими событиями. Меню пилюли показывает
  полное описание режима второй строкой (двухстрочные строки через `renderMenu`,
  с запасным вариантом `rows`). Вызовы
  `Server.RpcAsync` в GUI ограничены (10 с локально и 10 с в `timeout` запроса —
  в секундах), поэтому зависший mode/Team RPC сбрасывает `loading`/`busy`,
  показывает ошибку недоступности и не ломает последующие перезагрузки и
  клики.
- Запись/удаление в хранилище, не успевшее за таймаут, сверяется один раз после
  позднего завершения вызова хоста; сверка одноразовая (постоянно медленное
  хранилище не зацикливается) и прекращается после `dispose()` контроллера.
- Приоритет: сохранённый выбор `/uni`/RPC (для нормализованного каталога
  локации, под ключом
  `orchestrator.uni/plugin-mode/v1/<encoded directory>`) → `options.mode` →
  `"light"`. Переключение любого режима снимает и создаёт заново слой режима
  (командный сервис, write/protocol guard'ы, session budget с его cost policy
  и инструменты); reference, kit-агенты, журнал событий и session index при
  этом живут. Текущий ход доигрывает со старыми регистрациями, следующий
  запрос использует новый режим. Командный режим на корне
  (`tools.orch_uni.team_mode`) остаётся отдельным выбором, включённым по
  умолчанию для новых корней.
- Prompt-cache поверхность: между запросами в одном режиме поверхность
  prompt-кэша инвариантна — определения инструментов, порядок регистрации,
  описания и входные схемы, промпты, permissions, description и настроенные
  модели kit-агентов, а также reference `audit-kit` регистрируются один раз и
  не мутируют запросом. `/uni` или RPC `setMode` в том же режиме не
  пересобирает слой режима; реальное переключение заменяет только слой режима
  (Team-сервис, guard'ы, инструменты), а kit-агенты, reference и модели
  остаются живыми и прежними. Динамические runtime-заметки добавляются как
  одно объединённое помеченное метаданными
  (`{ "orchestrator.uni": "context-note" }`) транзиентное хвостовое
  `role:"system"`-сообщение, не часть кэшируемого префикса; при добавлении
  заметки последнее персистентное сообщение перед заметками клонируется с
  эфемерным `CacheHint` на последней text-части (или последней content-части),
  чтобы inline-hint провайдеры заякоривали один из четырёх auto-cache
  breakpoint'ов хоста (`tools` + первый/последний `system` + хвост) на
  персистентном префиксе диалога, а не на транзиентной заметке (сообщение с уже
  существующим cache hint не меняется).

## Защита записи

У самого оркестратора `edit` запрещён на `*`. Плоские `permissions` — лишь
узкий fallback-allowlist для артефактов аудита/состояния, а реальный guard —
hook `permission.hook("evaluate")` в `lib/write-guard.ts` с path-root
семантикой.

Аудиторы read-only на уровне инструментов для `edit`/`write`/`patch`
(`edit: deny`); промпт запрещает остальную запись. Запись через shell (redirect,
`sed -i`, `tee`) — принятый риск (I-M15), а не песочница.

- Каталог сессии читается на каждое событие (`session.get`), поэтому
  перемещённая сессия оценивается от нового каталога. При ошибке чтения
  используется setup-каталог и пишется warning — fail-open.
- Сравнение путей следует файловой системе хоста: на Windows у каждого сегмента
  срезаются хвостовые точки и пробелы (`lib./x`, `lib /x` и `lib/x` — один и тот
  же source-root; `reports./x` — всё ещё artifact-root). На macOS (`darwin`)
  сравнение регистронезависимо, как на дефолтном томе APFS; Linux сохраняет
  регистр и хвостовые символы как часть имени. Сегменты `.`/`..` по-прежнему
  схлопываются; обычные имена (точки внутри имени) не меняются.
- Ресурс вне каталога сессии — deny: guard и есть граница workspace, поэтому
  `reports/`, `docs/planning/` и `audit-*` вне её не пишутся. Внутри каталога
  первый **корневой** сегмент решает.
- `reports/` — зарезервированный artifact-root: всё поддерево доступно для
  записи (даже `reports/src/x.ts`), поэтому проектный код туда не кладём (путь
  `packages/reports/**` по контракту тоже считается артефактом).
  `docs/planning/**/*.md` разрешён (вложенный Markdown на любой глубине; `.ts` —
  нет). `docs` — отдельная ветвь, не source-root: остальной `docs/**` запрещён.
- Source-корни (`src`, `lib`, `test`, `tests`, `agents`, `tools`, `schemas`,
  `eval`, `.github`) запрещены даже под артефактным префиксом
  (`src/reports/x.ts`, `src/docs/planning/x.md`).
- Корневые artifact-файлы (`case-*`, `risks-*`, `handoff-*`, `decisions-*`,
  `state.md`) разрешены только в корне location, под `reports/`,
  `docs/planning/` или в каталоге `audit-*` — `app/state.md` запрещён.
- Hook выполняется после плоских правил, поэтому локальный `edit: allow` для
  `orchestrator` тоже закрыт. Плоский fallback несёт только этот артефактный
  набор root-правилами (`reports/*`, `case-*.md`, `risks-*.md`, `handoff-*.md`,
  `decisions-*.md`, `state.md`, `docs/planning/*.md`) плюс `audit-*/…`; широкие
  `*/state.md`-шаблоны убраны, поэтому `src/state.md` запрещён и без hook, но
  last-match всё равно не выражает приоритет корней везде
  (`audit-x/src/case-y.md`) — плагин пишет warning.
- Fallback уже hook'а для вложенных артефактных корней: `lab/x/reports/*` и
  подобные пути пишутся только с hook (root-правила покрывают лишь `reports/*`
  от корня location).
- Сбой или таймаут чтения сессии (граница 250 мс) даёт fallback на
  setup-каталог и warning один раз на guard; у перемещённой сессии абсолютный
  артефакт в новом каталоге тогда может получить deny (fail-closed для этого
  класса). Один флаг `sessionWarned` без счётчика — принято: сбои после первого
  warning молчат.
- Для allow hook проверяет и ФС (`decideEditOnDisk`): realpath каталога
  локации и артефактного корня (`reports`, `docs/planning`, `audit-*`), затем
  realpath цели с достройкой несуществующего суффикса. Всё, что реально выходит
  из артефактного корня (junction/symlink, включая сам корень `reports → src`),
  — deny. Ошибка realpath — deny и один warning на guard; исключение —
  несуществующая локация: там остаётся лексическое решение (fake-фикстуры,
  удалённый workspace).
- Существующая цель-файл с `nlink > 1` (hardlink на другой путь, например на
  исходник) — deny для артефактных записей и корневых артефактов: иначе запись
  через общий inode меняет исходник в обход path-root. Обычные файлы
  (`nlink = 1`), каталоги и новые файлы не затрагиваются.
- Таймаут realpath (250 мс) ограничивает ожидание и даёт deny, но не отменяет
  уже запущенный запрос на мёртвой ФС: он остаётся pending до ответа ОС/пула.
  Отмена через worker thread отклонена как риск для Bun/OpenCode runtime
  (`needs_decision`); guard остаётся fail-closed на решение.
- Сегмент вида `.. ` (`..` + только точки/пробелы, например `...`), который
  Windows может разрешить как родителя или отбросить, на win32 — deny.
- TOCTOU между realpath и записью остаётся принятым риском. `shell` остаётся
  для git и проверок: запись через shell — документированный обход (протокол, а
  не песочница). Fail-open (сломанный guard не роняет сессию) — тоже принятый
  риск. Отказ инструмента — правило роли, правка уходит субагенту.

## Инструменты

Плагин регистрирует пять основных детерминированных **read-only** инструментов в
пространстве имён `orch_uni`, discovery-инструмент `list_tools` и один плоский
compatibility-алиас `orch_uni_validate_report` для старых промптов. Канонический
вызов — `tools.orch_uni.<name>({...})`; алиас — отдельная регистрация, приём
которой на живом хосте `not_verified` (покрыт только unit-harness), поэтому
промпты и доки всегда используют dot-форму.

| Канонический вызов               | Read-only | Что делает                                                                     |
| -------------------------------- | --------- | ------------------------------------------------------------------------------ |
| `tools.orch_uni.validate_report` | да        | Достаёт SGR JSON-блок отчёта, разрешает его схему, валидирует                  |
| `tools.orch_uni.context_lint`    | да        | Детерминированный аудит AGENTS.md/SPEC.md: бюджет, vague, ссылки, секции        |
| `tools.orch_uni.snapshot`        | да        | Детерминированная ревизия дерева каталогов (sha256 на файл + агрегатный хэш)   |
| `tools.orch_uni.sessions`        | да        | Дочерние сессии сессии: агент, модель, стоимость, токены, время                |
| `tools.orch_uni.session_stats`   | да        | Счётчики протокола сессии плюс персистентный журнал                            |
| `tools.orch_uni.list_tools`      | да        | Канонические вызовы; id схем и минимальные примеры для `validate_report`        |

Каждый инструмент отвечает JSON-текстом. Ошибки — **типизированные коды** внутри
тела (`E_INPUT`, `E_NO_JSON`, …), а не исключения, чтобы агент мог ветвиться по
коду, не разбирая прозу. Ни один из шести ничего не пишет в воркспейс, хранилище
сессий или конфигурацию. Плоский алиас `orch_uni_validate_report` исполняет ровно
тот же валидатор; он существует только ради старых промптов. Регистрация
best-effort: если хост отвергает инструмент без namespace, плагин пишет один
warning и пропускает алиас; шесть канонических инструментов остаются
зарегистрированными.

### `tools.orch_uni.validate_report`

```jsonc
{ "text": "<текст отчёта>" }              // или
{ "path": "reports/empiric-r1.md",        // относительно каталога локации (или абсолютный внутри него)
  "schema": "empiric/v1" }                // опционально: ожидаемый id схемы
{ "path": "..\\outside\\report.md", "allowOutside": true }  // явный opt-in
{ "path": "reports/big.md", "max_bytes": 500000 }           // по умолчанию 2000000
```

Укажите ровно одно из `text` / `path`. Путь к файлу ограничен каталогом
локации: абсолютный путь или выход через `..` за его пределы отклоняется кодом
`E_OUT_OF_ROOT` **до открытия файла**. Opt-in `allowOutside: true` снимает
границу на один вызов. `max_bytes` (по умолчанию **2 000 000**) ограничивает и
файл, и inline-`text`: слишком большой файл — `E_LIMIT_FILE` с `bytes` и `max`;
файл, выросший за лимит между `stat` и `read`, — `E_LIMIT_BYTES`; inline-`text`
сверх лимита — тоже `E_LIMIT_BYTES` с `bytes` и `max` (разбор не выполняется).
Ошибки валидации
редактируются: тело несёт JSON-путь, тип и (для строк/контейнеров) длину, но не
само значение отчёта; ошибка разбора JSON сохраняет только числовую позицию.
Неизвестный аргумент `schema` отклоняется кодом `E_UNKNOWN_SCHEMA` **до** чтения
файла; тело несёт `available` (id из комплекта) и `hint`. Затем инструмент берёт
**ровно один** fenced-блок ```` ```json ```` с полем `schema`; несколько таких
блоков — `E_MULTIPLE_BLOCKS`, ноль — последний распарсенный блок (или
`E_PARSE`). Схема разрешается по полю `schema`, документ валидируется.

```jsonc
{ "valid": true, "schema": "empiric/v1", "errors": [], "warnings": [ … ] }
{ "valid": false, "code": "E_INVALID", "schema": "empiric/v1",
  "errors": [ { "path": "$.findings[0].severity", "message": "expected one of …",
                "hint": "Field \"severity\" is not an allowed value; …" } ],
  "hint": "Fix $.findings[0].severity first: …",
  "warnings": [] }
```

Тело любой ошибки несёт `hint` (≤300 символов): скелет fenced-блока для
`E_NO_JSON`, подсказку «оставьте ровно один блок» для `E_MULTIPLE_BLOCKS`,
типовые ошибки JSON для `E_PARSE`, ожидаемый и фактический id плюс `available`
для `E_SCHEMA_MISMATCH`, первую ошибку для `E_INVALID` — при этом у каждого
элемента `errors[]` есть свой `hint`. Список `errors[]` ограничен 50: при
большем числе ставится `truncated: true`, а `message` несёт общее число и
«first 50 shown». Сам валидатор прекращает сбор после 1000 ошибок, поэтому
отчёт-массив не может исчерпать память (в `message` тогда «at least 1000»);
дефект валидатора возвращается как `E_INTERNAL`, а не исключение. Вложенность
документа выше 64 уровней — ошибка `maximum nesting depth 64 exceeded`.

| Код                 | Значение                                                             |
| ------------------- | -------------------------------------------------------------------- |
| `E_INPUT`           | Плохой вызов: нет/оба `text`/`path`, неверные типы, нечитаемый файл   |
| `E_OUT_OF_ROOT`     | `path` вне каталога локации, а `allowOutside` не задан              |
| `E_LIMIT_FILE`      | Файл отчёта больше `max_bytes` (по умолчанию 2 МБ)                   |
| `E_LIMIT_BYTES`     | Файл вырос за `max_bytes` во время чтения, либо inline-`text` больше лимита |
| `E_NO_JSON`         | Fenced-блок ```` ```json ```` не найден; `hint` содержит скелет       |
| `E_PARSE`           | Блок есть, но ни один не парсится как JSON                           |
| `E_MULTIPLE_BLOCKS` | Больше одного fenced-блока с полем `schema`; отчёт — ровно один блок |
| `E_UNKNOWN_SCHEMA`  | Неизвестный ожидаемый id (preflight) или id отчёта не из комплекта (см. `available`) |
| `E_SCHEMA_MISMATCH` | Отчёт называет схему, отличную от ожидаемой                          |
| `E_INVALID`         | Документ не удовлетворяет своей схеме (см. `errors[].hint`)          |
| `E_INTERNAL`        | Валидатор сам отказал; типизированный отказ, а не исключение          |
| `E_SCHEMA_IO`       | Схемы комплекта недоступны или битые (см. `directory`, `file`)       |
| `E_ABORTED`         | Сессия остановлена во время чтения отчёта                            |

`warnings` несут правила промпта, которые *структурно валидный* отчёт всё ещё
может нарушить — то, что JSON Schema выразить не может: отсутствующий `rc` у
claim'а `empiric` с `method` = `run|measure|compare_base`, элементы `self_check`
вне 1–19, инвариант `invariant`, помеченный `violated` без контрпримера,
непокрытая обязательная строка `lines_checked`, расхождение `verdict` и `gate` у
`meta` (и `gate: "pass"` при отчёте с `result: "fail"` или непустыми
`violations`), инварианты `closing_list`/`verdict` у `redteam`, а также id в
`closing_list`, которых нет в `findings`, или повторяющиеся id. Это warnings, не
schema-errors: старые отчёты остаются `valid: true`. У `invariant/v1` каждая
находка `findings[]` обязана нести `evidence` (команда/цитата → результат) —
это required-поле схемы, отчёт без него невалиден.

Схемы лежат в `schemas/*.json` и выведены **строго** из SGR-секций
`agents/*.md`, которые остаются источником истины: тестовый набор парсит
SGR-шаблон каждого агента и падает, когда поле промпта или значение enum не
принимается его схемой. `context-lint-failure/v1` — типизированный конверт ошибки
`tools.orch_uni.context_lint`: у него нет шаблона агента, и отчётом он не является. Схемы
разрешают `additionalProperties` — агенты могут
добавлять свои поля (`verdict_label`, `check`, …).

### `tools.orch_uni.list_tools`

```jsonc
{}                              // только каталог
{ "tool": "validate_report" }   // плюс id схем, обязательные поля и минимальные примеры
```

Возвращает `{ok, namespace, canonical, tools, compatibility, schemas?, exampleMaxChars?}`.
`tools` перечисляет все имена с каноническим `call` (`tools.orch_uni.<name>({...})`)
и кратким описанием. С `tool: "validate_report"` добавляется `schemas`: по записи
на каждый id комплекта с `required` и минимальным валидным `example` (≤1200
символов), чтобы модель могла починить отчёт без чтения этих доков. Неизвестный
`tool` — это `E_INPUT` со списком доступных имён.

### `tools.orch_uni.context_lint`

```jsonc
{ "path": "AGENTS.md" }                  // файл или каталог, относительно локации
{ "path": ".", "max_lines": 150, "max_tokens": 2000 }
{ "path": ".", "max_words": 2000 }       // бюджет слов SPEC; по умолчанию 1500 (цель), потолок 2000
{ "path": ".", "max_file_bytes": 500000, "max_files": 100, "max_findings": 50, "max_total_findings": 500 }
```

Детерминированный read-only аудит `AGENTS.md`, `SPEC.md` и `CLAUDE.md`. Возвращает
`{ schema: "context-lint/v1", ok: true, verdict, closing_list, files, summary, truncated? }`;
каждая находка несёт `id`, `severity`, `kind`, `evidence`, `detail` и `fix`. Проверки:
бюджет строк/токенов/слов, различные vague-фразы, дубли строк, битые относительные ссылки,
плейсхолдеры, даты/версии в первых трёх строках, обязательные секции и колонка Test
у AC. Ссылки и явные цели ограничены **реальным** путём: symlink/junction, ведущий за
пределы корня, пропускается, а такая цель отклоняется (`E_OUT_OF_ROOT`). Код-фенсы,
inline-код и HTML-комментарии маскируются: пример не считается правилом — структурные
проверки (команды, границы, проверка) читают полную маску, а требования, AC-id и
non-goals — маску фенсов. Цели ссылок передаются из построчного сканера по одной
(массива кандидатов нет), поэтому память не растёт с числом ссылок; проверки ограничены
на файл 50 000 кандидатами, сигнал проверяется на каждой строке и каждые 100 кандидатов,
а кэши ссылок держат не более 5 000 записей, поэтому abort срабатывает; 2001 ссылка
проверяется обычным образом, 50 000 валидных ссылок дают pass, а 50 001-й кандидат делает
список неполным (`truncated: true` плюс MAJOR-маркер `link candidates truncated` в
`closing_list`), он не может дать pass.
Отдельного потолка на
битые ссылки нет: вывод ограничивают общие лимиты находок, а переполнение помечается.
Строка сканируется любой длины: сканер ссылок и регулярное выражение плейсхолдеров линейны,
поэтому 4100-символьная строка проверяется как любая другая, а битая ссылка или
плейсхолдер на ней — настоящая находка, а не маркер. Внутреннего потолка дублей нет. Цели
UNC/сетевые пути никогда не пробуются. Замер (bun 1.4.2, Windows, свежий процесс):
50 001 битая ссылка с `max_findings: 2` → ~1,4 с и ~67 МБ пикового RSS; 50 тыс.
обычных строк → ~0,14 с / ~65 МБ; одна строка 2 МБ со ссылками → ~3,1 с / ~116 МБ
(~41 МБ без ссылок). Маскирование переиспользует строку как есть, если в ней нет
backtick и `<pre>`/`<code>`/`<!--`, поэтому не копирует строку посимвольно, а строка
в 2 МБ остаётся ограниченной 50 000 кандидатами, а не материализует все ссылки.
Лимиты: ≤ 2 МБ на файл, ≤ 500 файлов за прогон. `max_findings` (на файл) — это N на
severity: сохраняются до N MAJOR и N MINOR/INFO, излишек заменяется одним маркером
(MAJOR, если выпал MAJOR, иначе INFO); MAJOR-маркер остаётся в `closing_list`.
`max_total_findings` (глобально, по умолчанию 1000)
сохраняет сначала MAJOR; при переполнении MAJOR остаются `max_total` находок плюс один
MAJOR-маркер `truncated`. Усечённый список помечается `truncated: true`, а не скрывается.
Маркеры дополнительны к `max_findings` и не расходуют его бюджет: маркер усечённых
кандидатов-ссылок и маркер усечённых находок дают по маркеру в одном прогоне, поэтому
`max_findings: 2` на 20 001 битой ссылке даёт 2 сохранённые находки плюс 2 маркера. Маркеры
указывают на `file:1` в `evidence`.
Non-goals считаются как элементы верхнего уровня: перенесённый абзац — один элемент,
inline `;`/`,`/`and`/`и` делят только верхний уровень (не внутри `(…)`, `[…]`, бэктиков
любой длины или `<code>`), а bullet с отступом 0–4 пробела под лейблом — элемент; фенсы,
`<pre>` и код с большим отступом — нет.
Плейсхолдеры — `<...>` (три и более точки) и `TODO`/`TBD`/`FIXME`; `<DoD>` и
`<name>` — разметка.
`max_lines` — единственный бюджет корня (200 строк), который применяет инструмент;
цифры 60/200/100 по уровням в [`docs/`](../) — ориентир для авторов, а не отдельные
лимиты инструмента. `max_words` по умолчанию равен цели 1500 слов SPEC; передайте
`max_words: 2000`, чтобы применять документированный потолок. Типизированные ошибки: `E_INPUT`, `E_NOT_FOUND`, `E_NO_FILES`,
`E_IO`, `E_ABORTED`, `E_LIMIT_FILE`, `E_LIMIT_FILES`, `E_OUT_OF_ROOT`.
Ошибка — типизированный payload `{schema:"context-lint-failure/v1", ok:false, code, message, path?, bytes?, files?, max?}`,
который валидируется только по `context-lint-failure/v1`; отчёт —
`{schema:"context-lint/v1", ok, verdict, closing_list, files, summary, truncated?}`, и каждый файл несёт `lines`,
`words`, `chars` и `tokens_est` (токены оцениваются как кириллица/3 + прочее/4). Каталог
сканируется до глубины 3, а `max_files` отказывает рано: обход останавливается на первом файле
выше лимита. Ничего не пропадает молча: каталог ниже лимита глубины, ссылка или junction вне
корня workspace и незакрытые fence, `<pre>` или HTML-комментарий дают INFO-находки, поэтому `pass`
не скрывает непроверенную область. Незакрытый `<code>` — строчная маска: он скрывает
остаток своей строки и не репортится (INFO дают только fence, `<pre>` и HTML-комментарий,
которые тянутся через строки). Отмена наблюдается между файлами, каждые 2048 строк
построчной проверки и в каждом гейте, поэтому худшая латентность — один проход маски по
файлу под `max_file_bytes` (десятки мс на 2 МБ), а не весь скан. Команды считаются только в коде, таблице задач или секции
Commands, HTML-комментарий вроде `<!-- npm install -->` командой не является, а `make` требует
цели, поэтому проза «Make sure …» — не команда. Скан от корня подхватывает и фикстуры вроде
`eval/`; передайте явный путь, если нужны только канонические файлы.

### `tools.orch_uni.snapshot`

```jsonc
{ "path": "lab/stack-test", "exclude": ["tmp"], "max_total_bytes": 268435456, "timeout_ms": 30000 }
```

```jsonc
{ "root": "C:\\…\\lab\\stack-test",
  "files": [ { "path": "a.txt", "sha256": "…", "bytes": 1 } ],
  "aggregate": "…" }
```

- `aggregate = sha256` по отсортированным строкам `"<relpath>\0<sha256>\n"`
  (разделители `/`, порядок кодпойнтов) — стабилен между прогонами, машинами и
  порядком обхода и меняется, когда меняется путь или содержимое любого файла.
- По умолчанию (всегда) исключены: `node_modules`, `.git`, `.ae`; `exclude`
  добавляет имена, целые относительные пути или относительные префиксы
  (`lab/tmp`). Симлинки пропускаются.
- Граница пути: `path` обязан оставаться внутри каталога локации; абсолютный
  путь или выход через `..` наружу отклоняется кодом `E_OUT_OF_ROOT` без скана.
  `allowOutside: true` снимает границу на один явный вызов.
- Лимиты: ≤ 5000 файлов, ≤ 50 МиБ на файл, ≤ 256 МиБ всего (`max_total_bytes`) и
  30 с на весь проход (`timeout_ms`; `0` выключает границу). Достигнутый лимит
  или таймаут валит весь снапшот — `E_LIMIT_FILES`, `E_LIMIT_BYTES` или
  `E_ABORTED` — потому что усечённый снапшот дал бы неверный агрегат.
  `E_NOT_FOUND` для отсутствующего пути или не-каталога, `E_ABORTED`, когда
  сессия остановлена или истёк таймаут.

### `tools.orch_uni.sessions`

```jsonc
{}                                           // дети вызывающей сессии
{ "sessionID": "ses_…", "recursive": true }  // всё поддерево другой сессии
{ "sessionID": "ses_…", "cursor": "<next[].cursor>" } // продолжить усечённую страницу
```

```jsonc
{ "sessionID": "ses_parent", "recursive": false, "source": "session.index",
  "authoritative": false, "indexSize": 1, "count": 1,
  "limitations": [ … ],
  "sessions": [ { "sessionID": "ses_child", "parentID": "ses_parent", "agent": "explore",
                  "model": "deepseek/deepseek-flash", "variant": "default", "title": "…",
                  "cost": 0.0005,
                  "tokens": { "input": 3491, "output": 2, "reasoning": 0,
                              "cacheRead": 0, "cacheWrite": 0, "total": 3493 },
                  "cacheHitRate": 0,
                  "created": "2026-10-15T04:01:06.627Z", "updated": "…" } ] }
```

`tokens` всегда несёт пять компонентов и `total` (их сумму); суммы saturating —
ограничены `Number.MAX_SAFE_INTEGER`, поэтому `1e308` не превращается в
`Infinity`. `cacheHitRate = cacheRead / (input + cacheRead)` (`0` без
prompt-токенов) всегда finite. `cost` — finite `>= 0`, иначе `null`
(отрицательный/NaN не суммируется). Сборка, которая не отдаёт
cache/reasoning-токены, показывает нули, а не ошибку. При `recursive: true`
ответ добавляет `totals` — сумму по возвращённым детям (`cost`, `tokens`,
`cacheHitRate`) с `partial: boolean` и `missing: number`; `partial=true`, если
хотя бы у одного ребёнка `session.get` не ответил (такой ребёнок несёт
`unavailable: true` и нулевые токены). Без `recursive` поля `totals` нет.

`source` говорит, какой маршрут дал ответ:

- `session.list` — на текущем хосте этот API доступен, и ответ **авторитетный**
  и полный (`recursive` обходит поддерево постранично).
- `session.index` — фолбэк для сборок, где у `ctx.session` нет `list` (например,
  OpenCode 2.0.28: есть `get/create/…`, но **нет `list`**), поэтому детей нельзя
  перечислить из хранилища. Плагин при setup подписывается на события
  `session.created` / `session.deleted` и хранит `child → parent` в собственном
  хранилище плагина;
  детали по каждому ребёнку читаются из `ctx.session.get()` в момент вызова.
  Ответ **не авторитетный**; оговорки возвращаются в `limitations` (сессии,
  созданные до старта инстанса плагина, не видны; пропуск событий скрывает
  детей, созданных пока плагин был выгружен). Индекс ограничен **5000 записями**:
  запись нового ребёнка вытесняет самую старую запись, и ответ тогда добавляет
  `partial: true`, `truncated: true`, `limits: { indexMaxEntries, indexEvicted }`
  и строку в `limitations`. Блок `sessionIndex` (`{size, maxEntries, evicted,
  partial, truncated}`) возвращается каждым ответом `sessions` и `session_stats`. Записи
  коалесцируются (одна запись в хранилище на бурст, со сбросом перед листингом
  и при выгрузке), поэтому долгий поток детей не переписывает всю карту на
  каждое событие.
- `E_NO_API` — нет ни одного маршрута. Фолбэк через сканирование контекста
  (поиск частей инструмента `subagent` в `ctx.session.context`) был оценён и
  отклонён: у летящих детей нет id сессии в их tool-части, а компакция стирает
  историю. Открытый вопрос: листинг сессий со стороны плагина (или фильтр по
  `parentID` в `ctx.session.context`) убрал бы фолбэк целиком.

Потолок пагинации: обход `session.list` читает не больше 50 страниц × 200 сессий
на родителя (`recursive` повторяет потолок на каждого родителя). Если после
потолка хост всё ещё отдаёт курсор, ответ перестаёт заявлять полноту:
`authoritative` становится `false`, а тело добавляет `partial: true`,
`truncated: true`, `next: [{ parentID, cursor }]` и
`limits: { pageSize, maxPages, maxSessions }`. `count`/`sessions` содержат
прочитанные строки. Неусечённый ответ сохраняет прежнюю форму (без
`partial`/`truncated`/`next`/`limits`). У усечённого recursive-ответа
`totals.partial` тоже `true`.

**Продолжение усечённой страницы.** `next` — рабочий контракт, а не только
диагностика: передайте `parentID` записи как `sessionID`, а её `cursor` — как
`cursor`, чтобы продолжить non-recursive обход этого родителя с первой
непрочитанной страницы. Ответ сохраняет обычную форму и снова несёт `next`,
если потолок достигнут повторно. `cursor` требует маршрута `session.list` и
даёт `E_INPUT` при `recursive: true` или на сборке только с индексом.

Индекс загружается и сбрасывается под per-key lock и сливает сохранённых
детей с локальными (объединение, локальные важнее; удалённый через
`session.deleted` ребёнок — ограниченный tombstone), поэтому второй инстанс или
reload не теряет записи. Чтение хранилища, не ответившее при setup, ограничено
(по умолчанию 1 с): индекс стартует пустым с `partial: true`, а не вешает setup
плагина. Тот же лимит действует для чтения перед сбросом: при таймауте или
ошибке сброс **ничего не пишет** (local-only запись затёрла бы детей другого
инстанса), индекс остаётся dirty и показывает `partial: true`, а следующий
сброс повторяет объединение.

`E_INPUT` при некорректных аргументах, `E_NOT_FOUND`, когда родительской сессии
нет, `E_ABORTED`, когда сессия остановлена, `E_TIMEOUT`, когда `session.list` или
`session.get` не отвечает в пределах лимита инструмента (по умолчанию 1 с), и
`E_INTERNAL` при некорректной форме ответа листинга (нет массива `data`): ответ
`{items: [...]}` никогда не выдаётся за авторитетный пустой список.

### `tools.orch_uni.session_stats`

```jsonc
{}                                  // счётчики вызывающей сессии
{ "sessionID": "ses_…" }            // любая сессия на этом сервере, не только дочерняя
```

```jsonc
{ "ok": true, "sessionID": "ses_…",
  "counters": {
    "requests": 12, "promptTokensLast": 151204, "promptTokensMax": 161002,
    "promptTokensMedian": 148900, "band": 1, "budgetStop": false, "compactions": 1,
    "handoffCompactions": 0,
    "compactionAttempts": 1, "compactionFailures": 0, "compactionSource": "event",
    "reminders": 2, "toolCalls": 31, "outputsCapped": 1,
    "outputCharsSaved": 18422, "outputCharsSavedEstimate": 18422,
    "toolOutputChars": 412000,
    "toolOutputCharsByTool": { "shell": 210000, "read": 180000, "grep": 22000 },
    "toolInputCharsByTool": { "shell": 4100, "read": 900, "grep": 200 },
    "toolOutputAdvisories": 1, "toolOutputAdvisoryByTool": { "read": 1 },
    "stubReads": 0, "stubReadByTool": {},
    "sessionOutputStop": false, "sessionOutputBlocked": 0, "sessionOutputNoteWarned": false,
    "blockedTools": 0, "hardStopUnknown": 0,
    "compactionRequests": 0, "estimatePartial": false,
    "persisted": false, "instanceCount": 1, "partial": false,
    "evicted": false, "evictedMessages": 0, "messagesTracked": 0,
    "costPolicyWarnings": 0, "errors": 0,
    "toolCallsByTool": { "shell": 18, "bash": 6, "webfetch": 2, "read": 5 },
    "toolOutputsCappedByTool": { "shell": 1, "bash": 0, "webfetch": 0, "read": 0 },
    "usage": {
      "source": "steps", "available": true, "partial": false, "costUsd": 0.1234,
      "tokens": { "input": 250000, "output": 20000, "reasoning": 10000,
                  "cacheRead": 1000000, "cacheWrite": 15000, "total": 1295000 },
      "cacheHitRate": 0.8, "cacheHitRateWarm": 0.9, "effectiveUsdPerM": 0.0953,
      "coldMisses": { "count": 2, "inputTokens": 180000, "costUsd": 0.027 }
    }
  },
  "limits": { "promptTokensSoft": 150000, "hardPromptTokens": 200000, "maxCompactions": 1,
              "compactionTransfer": "handoff",
              "hardStopMode": "note", "hardStopEnforced": false, "scope": "slice",
              "maxToolOutputChars": 20000,
              "maxCharsPerSession": 2000000, "sessionMode": "note", "advisoryChars": 50000,
              "sessionOutputStopEnforced": false,
              "costGuard": { "enabled": true, "coldMissInputTokens": 130000,
                             "coldMissCacheTokens": 20000, "coldMissPromptTokens": 150000,
                             "maxColdMisses": 3, "maxColdCostUsd": 0.05 },
              "auditBudget": { "enabled": true, "softToolCalls": 150,
                               "agents": ["empiric", "invariant"], "includeHostAgents": false },
              "autoCompact": { "enabled": false, "available": true },
              "persistence": { "available": true },
              "memory": { "maxSessions": 2000, "trackedSessions": 3, "evictedSessions": 0,
                          "maxMessagesPerSession": 10000, "maxDeletedSessions": 10000,
                          "deletedSessions": 0, "maxLoadedSessions": 20000, "loadedSessions": 3,
                          "maxSessionDirectories": 2000, "sessionDirectories": 2 },
              "costPolicy": { "enabled": true,
                              "maxVariantAgents": ["orchestrator", "arbiter", "redteam"] } },
  "overBudget": true, "budgetStop": false, "hardStopMode": "note", "blockedTools": 0,
  "sessionOutputStop": false, "sessionOutputBlocked": 0, "toolOutputChars": 412000,
  "compactionLimitReached": true, "toolsPerTurn": 2.58,
  "tracked": true,
  "sessionIndex": { "size": 3, "maxEntries": 5000, "evicted": 0, "partial": false, "truncated": false },
  "slice": { "root": "ses_root", "sessionIDs": ["ses_root", "ses_child"],
             "unknownMembers": [], "partial": false,
             "promptTokensLast": 181000, "promptTokensMax": 195000,
             "budgetStop": false, "scope": "slice" },
  "guard": { "available": true, "hooksRegistered": true, "sessionEnabled": true,
             "toolOutputEnabled": true,
             "toolOutputTools": ["shell", "bash", "webfetch", "grep", "websearch"],
             "toolOutputMaxCharsPerSession": 2000000,
             "toolOutputSessionMode": "note",
             "toolOutputAdvisoryChars": 50000,
             "sessionOutputStopEnforced": false,
             "compactionSource": "event", "eventLive": true,
             "streamFailures": 0, "unkeyedCalls": 0 },
  "journal": { "available": true,
               "counts": { "reminder": 1, "compaction": 1, "command": 1, "validation": 2 },
               "events": [ { "kind": "validation", "at": 1760000000000,
                             "schema": "empiric/v1", "valid": true,
                             "errorCount": 0, "warningCount": 1 } ] } }
```

`journal` — необязательное обратно-совместимое поле: `{available, counts, events}`.
`counts` — агрегат за всё время по видам (`reminder`, `compaction`, `command`,
`validation`, `cost-note`); `events` хранит последние `options.sessionJournal.maxEvents`
(по умолчанию 200) записей, поэтому усечённый журнал всё равно отдаёт все факты в
`counts`. Список событий ограничен ещё двумя рамками: события старше
`options.sessionJournal.maxAgeMs` (по умолчанию 30 дней) вычищаются, а
сериализованный документ ограничен `maxBytes` (по умолчанию 256 КиБ) на сессию.
Накопительный счётчик `pruned` остаётся в документе, а если из `events` что-то
выпало, чтение отдаёт `partial: true` (`counts` не страдает). Чтение применяет
текущие рамки к представлению без записи; следующий append сохраняет уже
вычищенный документ. Чтения ограничены (по умолчанию 1 с): не ответившее
хранилище даёт `available: false` с `timeout: true`, а `session_stats` добавляет
`partial: true` и `timeouts: ["journal.read"]` вместо зависания. Загрузка
счётчиков перед отчётом тоже bounded: если она не успела, ответ сохраняет
in-memory-вид и добавляет `partial: true` и `timeouts: ["session.load"]` — нули
никогда не выдаются за полный ответ. Append'ы
очередуются на сессию и сериализуются между инстансами одного процесса через
per-key lock с bounded merge-retry; consumer событий не ждёт ни журнал, ни
персист счётчиков, поэтому зависший вызов хранилища не останавливает события
других сессий (flush при unload остаётся bounded). Журнал лежит в хранилище
плагина по ключу
`orchestrator.uni/session-journal/v1/<sessionID>` (id кодируется как один
path-safe сегмент ключа); в нём только whitelisted
примитивы — никогда текст промпта, аргументы инструментов, пути или тела отчётов;
`session.deleted` удаляет его вместе со счётчиками. Если журнал выключен,
запись в хранилище упала или у сессии ещё нет журнала, `available` равен `false`,
а поле остаётся нормальной success-формой; это никогда не `E_NOT_FOUND`.

`slice` — бюджетное представление среза root+descendants для запрошенной
сессии: `root`, `sessionIDs` (root плюс известные потомки, не более 64),
`unknownMembers` (id, чьи счётчики не доказано загружены: состояния нет после
bounded-загрузки или оно `partial`, поэтому их вклад — не измеренный ноль),
`partial` (срез усечён лимитом **или** хотя бы один член неизвестен),
`promptTokensLast`/`promptTokensMax` (суммы по загруженным членам),
`budgetStop` (sticky-стоп любого загруженного члена или взведённый total
среза) и `scope` (`slice`|`session`). Пока жёсткий стоп взведён, неизвестный
член делает allow деградированным fail-open-решением и увеличивает
`hardStopUnknown`; как измеренный ноль он не выдаётся. Поле равно `null` с записью в
`limitations`, когда действующий scope — `"slice"`, но дерево сессий guard'у
не подключено (тогда guard откатывается к подсчёту по сессии); при
`"session"` оно `null` без limitation. `limits.scope` повторяет действующий
scope.

`sessionID` может называть **любую сессию на этом сервере**, не только дочернюю
вызывающего; это осознанно — по отчёту оркестратор контролирует все свои срезы.
Счётчики живут в инстансе плагина и персистятся на сессию в `ctx.storage`
(`orchestrator.uni/session-state/v1/<sessionID>`): id кодируется percent-encoding
как один path-safe сегмент ключа (одиночный surrogate code unit становится
`%uXXXX`, поэтому разные половины не дают один ключ), поэтому враждебный id
(`../x`, `/`, `\`) не адресует документ вне namespace плагина; реальные id
(`ses_…`, буквы/цифры, `_`, `-`) не меняются. id, чья encoded-форма длиннее
400 символов, ограничивается head-частью с маркером `~` плюс 16 hex-символов
SHA-256; маркер вне safe-алфавита, поэтому такой усечённый ключ не совпадает
ни с одним неусечённым и не является собственным кодированием. При reload сохранённые
`budgetStop`, `hardStopWarned`, `pendingHardStop`, `compactions`,
`compactionAttempts`, `compactionRequests`, счётчики блокировок,
`sessionOutputStop`/`sessionOutputNoteWarned`/`pendingSessionOutputNote`/
`toolOutputChars`/`sessionOutputBlocked`/`toolOutputAdvisories`/`stubReads`
и usage сливаются по max/OR (никогда не складываются) до первого хука сессии.
Per-tool разбивка и остальные one-shot флаги заметок (advisory, stub-read, cost)
остаются в пределах инстанса.
`persisted` говорит, что слита сохранённая запись; `instanceCount` — число
инстансов, внёсших вклад (хранятся последние восемь); `partial` — персист
недоступен или чтение/запись упали, и счётчики тогда только локальны для
инстанса. Legacy-документ `v1` (без session-output подмножества) всё ещё
сливается, но помечает вид `partial: true`, потому что эти счётчики
не восстановить. Цикл read-merge-write одного ключа сериализуется между инстансами
одного процесса (per-key lock) и проверяется bounded merge-retry; неисправимый
конфликт помечает счётчики `partial`. Второй OS-процесс этим lock не покрыт:
cross-process записи остаются best-effort (слитый документ перечитывается, но в
API хранилища нет compare-and-swap), поэтому многопроцессные счётчики —
диагностика, пока `partial:false`. `session.deleted` удаляет документ и
увеличивает поколение сессии: уже начатая загрузка отбрасывается, а не
воскрешает состояние, и пересозданная сессия начинает с чистого листа.
Документ хранит только
числа и id сообщений: без текста промпта, аргументов и путей.
**Рамки карт в памяти.** Guard держит не более 2000 состояний сессий
(`limits.memory.maxSessions`), 10 000 снимков assistant-сообщений на сессию,
10 000 tombstone-записей удаления, 20 000 загруженных/просмотренных id сессий
(`maxLoadedSessions`) и 2000 кэшированных каталогов вывода сессий
(`maxSessionDirectories`). Запись новой сессии вытесняет самое давно
неиспользованное состояние — но никогда состояние текущего хука, — и её
следующее событие перезагружает сохранённое подмножество; `counters.evicted`
помечает пересозданное состояние, а `partial` становится `true`, потому что
неперсистентные счётчики (requests, band, tool calls) начались с нуля. Снимки
сообщений вытесняются от старых к новым; `evictedMessages`/`messagesTracked`
это показывают, `usage.partial` становится `true`, а поздняя переотправка
вытесненного id игнорируется, а не считается с нуля. `limits.memory` отдаёт
эффективные лимиты плюс `trackedSessions`, `evictedSessions`, `deletedSessions`,
`loadedSessions` и `sessionDirectories`.
`tracked` равен `true`, как только сессию наблюдало любое событие или хук (или
загружена сохранённая запись); событие `session.deleted` её забывает. `band` —
максимум достигнутого уровня бюджета (`0` ниже мягкого порога); `budgetStop` —
жёсткий бюджет (`hardPromptTokens`, по умолчанию 200k) достигнут; он остаётся
`true` и после спада оценки, пока подтверждённая handoff-компакция не сбросит
`budgetStop`/`hardStopWarned`/`pendingHardStop`; note one-shot на каждый stop и
снова arms при новом росте контекста после сброса.
`estimatePartial` равен `true`, когда `session.context.tools` пришёл в
неизвестной форме и не вошёл в оценку. `hardStopMode` и `blockedTools` — политика
жёсткого стопа и число отклонённых вызовов; `hardStopUnknown` считает
fail-open-решения, принятые при **взведённом** жёстком стопе (write-вызов без
определимого пути или абсолютный artifact-путь после упавшего lookup локации) —
но никогда решения output-stop;
`compactionRequests` — запросы компакции, инициированные политикой мягкого
порога.
`promptTokensMedian` — медиана по окну последних 256 запросов; `toolCalls` и
per-tool счётчики включают вложенные вызовы Code Mode; `toolCallsByTool` и
`toolOutputsCappedByTool` разносят вызовы и урезанные выводы по нормализованному
имени инструмента (namespace снят, регистр нижний); `outputCharsSaved` — число
символов, не байтов, и верхняя оценка (внедрённая заглушка вычитается);
`outputCharsSavedEstimate` — то же значение под именем, которое используют новые
отчёты.
`toolOutputChars` и `toolOutputCharsByTool` считают **каждый завершённый вывод**
(урезанный или нет), `toolInputCharsByTool` — символы входных аргументов, когда
они есть в payload after-хука (при отсутствии входа символы не добавляются, но
нулевая запись у вызванного инструмента остаётся). `toolOutputAdvisories` /
`toolOutputAdvisoryByTool` — advisory-note для protected-инструментов (один на
инструмент на сессию), `stubReads` / `stubReadByTool` — `read`, открывшие путь,
урезанный этим guard-ом (по инструменту-источнику), `sessionOutputStop` —
sticky-флаг достигнутого бюджета `sessionMode: "stop"`, `sessionOutputBlocked` —
отказы по нему (они же входят в `blockedTools`). `sessionOutputNoteWarned`
показывает, что one-shot заметка бюджета вывода сессии уже сработала, и
персистится в документе сессии.
`compactions` считает только подтверждённые `session.compaction.ended`;
`compactionAttempts` — каждый вызов хука `session.compaction`, поэтому на хосте с
умершим или отсутствующим потоком событий попытки растут, а `compactions` и
`compactionLimitReached` стоят (неудачная попытка не становится стоп-сигналом).
Умерший поток событий один раз виден в `guard.streamFailures`; per-session
`errors` считает ошибки хуков **и** таймауты/сбои bounded terminal `session.get`,
поэтому транспортная авария не приписывается каждой сессии. Дубликаты событий
компакции считаются один раз
только при наличии `event.id` или durable-позиции; без identity повторная
доставка может пересчитать событие (fail-open в сторону счёта).
Сессия, которую не отдаёт хранилище и не наблюдал этот инстанс, — `E_NOT_FOUND`
(распознаётся по типизированным `_tag`/`name`/`code` — `Session.NotFoundError`,
`SessionNotFoundError`, `NotFoundError`, `ENOENT` — с узким fallback по сообщению);
`session.get`, вернувший `undefined` для ненаблюдаемой сессии, — тот же ответ
«не найдено»; transient-ошибка `session.get` (блокировка, права, `unknown
database`) — `E_INTERNAL`; известная сессия без запросов — валидный отчёт с
`tracked: false`. Без `session.get` ненаблюдаемая сессия —
`E_NO_API`, наблюдаемая — `ok` с `session: null` и записью в `limitations`.
Коды: `E_INPUT`, `E_NOT_FOUND`, `E_INTERNAL`, `E_NO_API`, `E_UNAVAILABLE`
(guard не зарегистрирован или его хуки не установились), `E_ABORTED`.
`limits.auditBudget` повторяет действующую политику аудита (включая
`includeHostAgents`), `limits.autoCompact` — включён ли запрос компакции на
мягком пороге и есть ли на хосте `ctx.session.compact`,
`limits.persistence` — доступна ли запись счётчиков, а `limits.costPolicy`
повторяет warning-only политику вариантов, когда guard создан точкой входа
плагина. `limits.hardStopEnforced` равен `true` только когда
`tool.execute.before` реально зарегистрирован; без него режим остаётся
настроенным, но деградирует до `note` с warning (без тихого отказа).
`limits.maxCharsPerSession`, `limits.sessionMode` и `limits.advisoryChars`
повторяют действующую политику вывода; `limits.sessionOutputStopEnforced` равен
`true` только когда зарегистрирован хук, исполняющий `sessionMode: "stop"`.
`guard.toolOutputMaxCharsPerSession`, `guard.toolOutputSessionMode` и
`guard.toolOutputAdvisoryChars` повторяют эти значения в live-wiring снимке.

`usage` — телеметрия стоимости. Источники (`usage.source`):

- `steps` — per-message события: V1 `message.updated` (assistant `info`, ключ
  `info.id`) и V2 `session.step.ended` / `session.step.failed` (ключ
  `assistantMessageID`); `step.failed` без `cost`/`tokens` игнорируется. Если
  snapshot принёс cost без tokens (или наоборот), `usage.partial = true`.
  Step-поток может начаться в середине сессии или потерять события, поэтому даже
  полный на вид step-агрегат сверяется на **каждом** terminal с сохранённым
  `session.usage.updated` и/или `session.get` через component-wise max (cost не
  складывается); полный session-snapshot снимает `partial` и переводит source в
  `session`. Если ни один источник не завершает агрегат (нет `session.get`,
  пустой ответ или таймаут), он остаётся `source: "steps"` и помечается
  `partial: true`: покрытие всей сессии не доказано.
- `session` — кумулятивный агрегат сессии. `session.usage.updated` хранится и
  применяется на terminal-событии (`session.idle`,
  `session.execution.succeeded/failed/interrupted`) и сливается с per-step
  агрегатом через component-wise max — без сложения, поэтому двойного счёта нет.
  Если `source` уже `session`, новый snapshot применяется сразу (component-wise
  max, без накопления), чтобы `session_stats` не показывал устаревшее значение
  до следующего idle. Чистый и полный `session`-агрегат на terminal возвращается
  без вызова store; иначе terminal делает fail-open `ctx.session.get({sessionID})`,
  ограниченный таймаутом ~500 ms и сигналом cleanup: поток стоит не дольше этой
  паузы на terminal; таймаут/ошибка не меняют usage и увеличивают
  `counters.errors`. После `source: "session"` поздние step-события
  не добавляются, но помечают агрегат dirty; следующий terminal делает bounded
  `session.get` (или применяет свежий `session.usage.updated`, который снимает
  dirty, только если он реально продвинул cost/tokens) и обновляет значения
  через component-wise max. Пустой `session.usage.updated` (без числовых полей)
  игнорируется и не трогает dirty; stale/равный snapshot и успешный, но не
  продвинувший агрегат `get` dirty не снимают. Если после применения
  сохранённого snapshot агрегат всё ещё `partial`, guard продолжает к
  `session.get`. Если get недоступен/таймаут — значения остаются stale, dirty
  сохраняется для следующего terminal. Cold-miss детекция для `source:
  "session"` недоступна — новые промахи не считаются; уже найденные на steps
  `coldMisses` сохраняются (историческая диагностика).
- `none` — usage не наблюдался; `available: false` (один id — ещё не usage).

`available = source != "none"` **и** есть хотя бы одно числовое usage-поле.
`partial = true`, пока агрегат может не иметь cost или tokens-компонентов:
какой-то step/message snapshot пришёл без одного из них, и полный session-level
snapshot ещё не заполнил пробел. Step-агрегат, который не удалось сверить на
terminal (нет `session.get`, пустой ответ или таймаут), тоже `partial`, даже
если каждый отдельный snapshot был полным. Флаг исторический/консервативный:
полный per-message snapshot по тому же сообщению его не сбрасывает — только
полный session-level snapshot. Отсутствие `cache.read` отслеживается отдельно
(cold-правило) и в `partial` не входит. Переход `source: "steps"` → `"session"`
возможен именно через такой terminal-добор. Дополнительных LLM-вызовов нет.

Per-message снимки кумулятивны: guard хранит component-wise max по ключу
сообщения и добавляет только прирост. Повторная доставка не двоит счёт,
запоздавший меньший снимок не вычитает, а смешение V1 и V2 по одному id не
двоит. `cacheHitRate` — доля cache read в prompt-токенах, включая cold-miss
шаги; `cacheHitRateWarm` — та же доля только по шагам, не отнесённым к cold
misses (`0`, если тёплых prompt-токенов нет). `cacheHitRateWarm` считается по
per-message снимкам шагов и откатывается к lifetime `cacheHitRate`, когда эта
разбивка недоступна — кумулятивный `source: "session"` snapshot, пустое окно
сообщений, окно с вытесненными сообщениями или усечённое persisted-окно
сообщений (перезагрузка хранит только новейшие 64 снимка и помечает окно
усечённым) — потому что cold-разбиение неизвестно. Legacy-документы без флага
усечения читаются как неусечённые (точно для ≤64 сообщений; >64 не
обнаружить). `effectiveUsdPerM` — стоимость на 1M суммарных токенов. Rates
всегда finite или `0`, суммы saturating до `Number.MAX_SAFE_INTEGER`.

`coldMisses` — диагностика холодных промахов: `count`, `inputTokens`, `costUsd`.
`fresh = input + cache.write`, `prompt = input + cache.read + cache.write`.
Холодный промах: `cache.read` — присутствующее конечное число (**нет**
`tokens.cache` → не промах) **и** `fresh >= coldMissInputTokens` (по умолчанию
130k) **и** `cache.read <= coldMissCacheTokens` (20k) **и** `prompt >=
coldMissPromptTokens` (150k). `coldMisses.inputTokens` — сумма `fresh`. Порог
130k — эффективный пол: при prompt ≥150k и cache.read ≤20k меньший fresh
недостижим. Порог — эвристика, метрика диагностическая, а не вердикт.
`limits.costGuard` повторяет действующую конфигурацию.

## Гигиена сессии

Плагин реализует протокол [`session-discipline.md`](./session-discipline.md):
сессия = один срез, мягкий бюджет промпта ≤150k токенов, жёсткий стоп 200k,
≤1 lossy-компакция; handoff-компакция продолжает ту же сессию, вывод
инструментов — в файл, в конце среза — handoff.

Кодовая раскладка runtime — внутренняя: `lib/session-budget.ts` — единственная
публичная точка входа (barrel), а `session-budget-contract.ts`,
`session-budget-store.ts`, `session-budget-hooks.ts` и
`session-budget-compaction.ts` — internal-модули; deep-import из них не входит
в контракт.

Runtime-часть — четыре хука (`session.context`, `session.compaction`,
`tool.execute.after` и опциональный `tool.execute.before` для
`block`/`handoff`) и подписка на события компакции:

- `session.context` — оценивает промпт (`system + messages + input.tools`, если
  запись tools имеет объявленную объектную форму; неизвестная форма не входит в
  оценку и помечает `estimatePartial`) и при переходе на новый уровень бюджета
  добавляет одно короткое напоминание. Динамические заметки добавляются как
  **одно объединённое помеченное метаданными
  (`{ "orchestrator.uni": "context-note" }`) транзиентное хвостовое
  `role:"system"`-сообщение в `messages`** (одна text-часть на заметку; хуки в
  одном запросе дописывают части в него), `system`, tools и история не
  меняются — prefix cache остаётся целым. При добавлении последнее персистентное
  сообщение перед заметками клонируется с эфемерным `CacheHint` на последней
  text-части (или последней content-части, если text-части нет), чтобы
  inline-hint провайдеры заякоривали один из четырёх auto-cache breakpoint'ов
  хоста (`tools` + первый/последний `system` + хвост) на персистентном
  префиксе диалога, а не на транзиентной заметке; сообщение с уже существующим
  cache hint не меняется. Только legacy-хост без массива `messages`
  откатывается к части в `system` (без metadata и cache hint). Напоминание
  инжектится **один раз при переходе уровня**, а не в
  каждом запросе; внутри уровня текст стабилен. При достижении `hardPromptTokens` (по умолчанию 200k)
  ставится `budgetStop=true` и один раз добавляется жёсткое напоминание:
  остановить сбор, записать handoff/state; при `compactionTransfer: "handoff"`
  следующая компакция перенесёт его в эту же сессию, иначе — lossy/новая
  сессия. `budgetStop` sticky до подтверждённой handoff-компакции: она снимает
  prompt-budget stop, и новый рост контекста после сброса снова arms note.
  `sessionGuard.hardStopMode` решает, остаются ли инструменты доступны (см.
  ниже). На первом переходе мягкого порога guard также просит у хоста одну
  компакцию, если включён `autoCompact` (по умолчанию выключен) и есть
  `ctx.session.compact`; напоминание всё равно доставляется, потому что
  компакция асинхронна и lossy.
  Без API остаётся только note — плагин не эмулирует компакцию и не делает
  собственных LLM-вызовов.
- события компакции — хук `session.compaction` регистрируется **всегда**: он
  считает попытки (`compactionAttempts`) и отдаёт tentative-напоминание ближайшему
  запросу; напоминание не называет номер компакции и не заявляет лимит.
  Подтверждает компакцию только `session.compaction.ended` (дедуп по `event.id`
  или durable-позиции) и выставляет confirmed-note с номером и лимитом;
  `session.compaction.failed` увеличивает `compactionFailures`, снимает
  tentative-note и сохраняет confirmed-note, ещё ждущий доставки. Если поток
  событий завершился или упал, `guard.eventLive` становится `false`,
  `guard.compactionSource` — `"hook"`, а `guard.streamFailures` — `1`
  (per-session `errors` остаётся `0` — это не хук и не terminal `session.get`);
  хук продолжает считать попытки, но
  подтверждённых компакций и ложного «лимит исчерпан» на этом пути нет.
- `tool.execute.after` — для `shell`, `bash`, `webfetch`, `grep` и `websearch`
  по умолчанию (настраиваются точные имена и
  prefix-шаблоны с хвостовым `*`, например `browse_*` или `mcp.*`) урезает
  вывод больше `maxChars`: полный текст пишется в приватный корень на инстанс плагина
  `os.tmpdir()/opencode-tool-output-<pid>-<random>/` (POSIX: 0700 на корень и
  каталог сессии, 0600 на файл), модель получает голову и путь. На Windows mode
  не действует (замер: 0666), приватность там держится только на ACL каталога
  `os.tmpdir()` и кодом не проверяется; **временные файлы могут содержать полный
  вывод инструментов, включая секреты из воркспейса**, и удаляются при выгрузке
  или свипом при setup. Корень создаётся `mkdtemp` при setup, поэтому заранее
  созданный каталог или junction `opencode-tool-output` не используется; на POSIX
  корень обязан принадлежать текущему uid и не давать доступа group/other, иначе
  guard отключается с warning (fail-open: результат не трогается). PID в префиксе
  позволяет при setup удалять другие корни `opencode-tool-output-*` старше
  `toolOutputGuard.tempRootMaxAgeHours` (по умолчанию **24**; `0` выключает):
  текущий корень, корни, зарегистрированные живым инстансом этого же процесса
  (независимые location дают независимые инстансы, поэтому один PID их не
  различает), корни чужого живого PID, свежие корни и symlink/junction
  (проверяются через `lstat`, не разыменовываются) остаются. Cleanup снимает
  регистрацию; корень с PID текущего процесса, но не текущий и не
  зарегистрированный — leftover прошлого инстанса: он подчиняется возрастному
  правилу и не переживает каждый свип. Ошибка свипа или cleanup — warning,
  а не сбой setup; корень, оставшийся после неудачного cleanup, удалит следующий
  свип. Каталог сессии (`s-<uuid>`) и файл (`c-<uuid>.txt`, запись `wx`) —
  случайные, их `realpath` проверяется внутри корня. При выгрузке плагина корень
  удаляется best effort. Строка с lone surrogate нормализуется один раз (U+FFFD),
  поэтому файл, голова и счётчики описывают одну и ту же строку. Остаточный риск
  принят: same-user атакующий всё ещё может подменить каталог
  сессии между `realpath` и `writeFile` (в Node нет `openat`). Если `TMPDIR`
  указывает внутрь воркспейса, файлы попадут туда. `read`, `write`, `edit`,
  `execute`, `subagent` и инструменты комплекта не урезаются; kit-имя без namespace
  (`session_stats`) отбрасывается в конфиге с warning. Protected-
  инструмент (или шаблон, который его накрывает, например `read*`) отклоняется
  парсером и перепроверяется в рантайме, поэтому hand-built конфиг его тоже не
  урежет. Этот же хук считает весь завершённый вывод для бюджета сессии и
  per-tool метрик и ставит advisory/read-back note (ниже).

**Жёсткий бюджет среза.** `sessionGuard.hardPromptTokens` (по умолчанию
**200k**; `0` выключает) при
`estimateTokens(system + messages + tools) >= порога` выставляет
`counters.budgetStop=true` и один раз ставит транзиентную хвостовую
system-заметку к следующему запросу.
`sessionGuard.scope` (по умолчанию `"slice"`) решает, что измеряет порог:
`"slice"` суммирует `promptTokensLast` по root-сессии и всем потомкам,
известным session index (питается событиями `session.created`, не более 64
членов на агрегацию), поэтому жёсткий note и отказ `block`/`handoff`
действуют для **любого** члена среза; `"session"` сохраняет подсчёт по одной
сессии. Без подключённого дерева сессий guard откатывается к подсчёту по
сессии. Индекс — не живой список сессий: сессии, созданные до загрузки этого
инстанса плагина, и хост, который не присылает `session.created` с `parentID`,
в нём отсутствуют, поэтому срез может совпасть с одной сессией — это
`not_verified` на живом хосте. `sessionGuard.hardStopMode` задаёт поведение:

- `"note"` (по умолчанию, поведение v0.9) — note говорит: «останови сбор,
  запиши handoff/state, верни итог; не начинай новые tool-циклы». Инструменты не
  блокируются, история не режется, компакция не запускается.
- `"block"` — тот же note плюс зарегистрированный `tool.execute.before`: пока
  `budgetStop` истинен (или достигнут лимит холодных промахов), дорогие вызовы
  отклоняются. Подтверждённая handoff-компакция снимает только prompt-budget
  stop; cold-miss/cost stop — отдельный кумулятивный сигнал и остаётся, поэтому
  `block`/`handoff` может продолжать блокировать: `shell`, `bash`, `read`, `execute`, `subagent`, любой другой
  инструмент с path-like входом (считается write-like: путь обязан быть
  artifact-путём) и MCP/browse (`mcp*`, `browse*`, а также имена с префиксом
  настроенного MCP-сервера, например `context7_`). Разрешены `orch_uni.*`
  (включая плоский `orch_uni_*`), `question` и запись artifact-путей —
  `reports/**`, `docs/planning/**/*.md`, artifact-файлы внутри каталога `audit-*`
  и корневые `case-*`, `risks-*`, `handoff-*`, `decisions-*`, `state.md`.
  `apply_patch` отклоняется всегда: цель находится внутри текста патча и
  неинспектируема; handoff идёт через `write`. Решение о пути переиспользует
  правила write guard, поэтому hard stop и
  контракт правок не расходятся; path-bearing-запись дополнительно проверяется
  на диске тем же **bounded realpath**-контролем, поэтому `reports/link -> src`
  отклоняется, хотя лексически путь artifact (таймаут realpath — deny и
  счётчик). Локация — **текущий** каталог сессии,
  прочитанный bounded `session.get` для path-bearing-записи после стопа
  (относительный или абсолютный путь; правило write guard для перемещённой
  сессии), поэтому перемещённая сессия может сделать handoff в новом каталоге. Отсутствующий или зависший lookup
  откатывается на setup-локацию с одним warning; абсолютный путь внутри
  fallback-локации решается контрактом write guard (`reports/**` и корневой
  `state.md` остаются доступны, даже если сама fallback-локация лежит под
  `src`, а `src/reports/x` отклоняется), а путь вне её — по форме артефакта:
  первый корень решает, как в `decideEdit` (`reports/` разрешает,
  `docs/planning/*.md` разрешает, любой source root отклоняет, даже если
  `reports` идёт позже), а без корня допускается только
  `case-*`/`risks-*`/`handoff-*`/`decisions-*`/`state.md` внутри каталога
  `audit-*` (`audit-notes.md` и `audit-1/x.md` — не артефакты). Win32
  хвостовые точки/пробелы сворачиваются (`src./reports/x` — это source-путь),
  а `.. ` не является parent-ссылкой. Разрешённые degraded-пути считаются в
  `hardStopUnknown` (fail-open), а не-artifact абсолютный путь, голое имя
  artifact-файла вне корня fallback-локации (`src/state.md`) и любой точный
  сегмент `..` остаются отклонёнными. Write-вызов с неопределённым путём
  **разрешается fail-open** и считается в `hardStopUnknown` — молчаливой
  блокировки нет.
- `"handoff"` — `block` с более жёстким note («закрой срез сейчас: handoff/state,
  зафиксируй решения и риски; не начинай новые циклы»). Текст отказа называет
  режим.

Note one-shot на каждый stop: без reset не повторяется; после подтверждённой
handoff-компакции (prompt-budget reset) новый рост контекста снова ставит note.
Если push хвостового сообщения не удался (замороженный/чужой массив
`messages`), pending сохраняется и повторяется на следующем контексте, а
`budgetStop` уже `true`. «До закрытия среза» для `block`/`handoff`
означает prompt-budget stop до подтверждённого handoff reset; cold-miss stop
этим reset не снимается. `blockedTools`
считает отклонённые вызовы. При `sessionGuard.enabled: false` жёсткий note и
`budgetStop` не срабатывают, before-hook не регистрируется.
`hardPromptTokens < promptTokensSoft` допустим: жёсткий note может прийти раньше
мягкого. Хост без `tool.execute.before` (или с упавшей регистрацией) сохраняет
note и отдаёт `limits.hardStopEnforced: false` с одним warning: note тогда
говорит, что хост не умеет блокировать инструменты (никогда — «tools are
blocked»), и режим не делает вид, что блокирует. Отказ — обычная ошибка хука,
поэтому вызов
прерывает хост; guard при этом пишет счётчики блокировок и остаётся fail-open
для собственных ошибок.

**Бюджет вывода сессии, advisory и read-back.**
`toolOutputGuard.maxCharsPerSession` (по умолчанию **2 000 000**; `0` выключает)
считает каждый завершённый вывод инструмента — урезанный, protected или нет —
целиком до капов и при достижении
`toolOutputChars >= maxCharsPerSession` ставит одну транзиентную хвостовую
system-заметку к следующему запросу. `toolOutputGuard.sessionMode` (по умолчанию `"note"`) задаёт поведение:
`note` только напоминает; `stop` дополнительно включает ту же политику
`tool.execute.before`, что и жёсткий стоп, поэтому `shell`, `read`, `execute`,
`subagent`, MCP/browse и не-артефактные записи отклоняются, а `orch_uni.*`,
`question` и artifact-записи остаются доступны для handoff. `sessionOutputStop`
sticky, `sessionOutputBlocked` считает отказы (они же входят в `blockedTools`), а
`limits.sessionOutputStopEnforced` говорит, зарегистрирован ли хук на этом хосте;
без него режим деградирует до note. Дефолтный режим `note` не блокирует ни одного
вызова и ставит одну advisory-заметку при пересечении порога сессии; у корня и
детей бюджеты сессий раздельные. Заметка one-shot на сессию:
`sessionOutputNoteWarned` и `pendingSessionOutputNote` персистятся, поэтому флаг
переживает reload плагина, и reload выше порога не ставит заметку повторно.

`toolOutputGuard.advisoryChars` (по умолчанию **50 000**, `0` выключает)
покрывает protected-инструменты `read`, `execute` и `subagent`: вывод выше
порога ставит один advisory-note на инструмент на сессию («используй
limit/offset или более узкую цель») и увеличивает `toolOutputAdvisories` /
`toolOutputAdvisoryByTool`. Их контракт не меняется, вывод не урезается.
`toolOutputGuard.tools` принимает точные имена (нормализация: namespace снят,
нижний регистр) и prefix-шаблоны с хвостовым `*` (`browse_*`, `mcp.*`,
`server_*`); `*` в любом месте, кроме конца, отклоняется, а шаблон, накрывающий
protected/kit-инструмент (`read*`, `orch_uni.*`), отбрасывается с warning.
Дефолты остаются `shell`, `bash`, `webfetch`, `grep`, `websearch`; `browse_*` и
MCP включаются только конфигом. Это minor-изменение v0.10.0: `grep`/`websearch`
теперь получают тот же кап 20k, что `shell`/`bash`/`webfetch`, `sessionMode` —
`"note"`, advisory — только note (по умолчанию 50k), если не настроено иное;
бюджет сессии по умолчанию 2 000 000 символов (одна advisory-заметка, `0`
выключает). Путь урезанного вывода запоминается (не больше
128 последних на сессию); если последующий `read` открывает этот путь,
`stubReads` / `stubReadByTool` растут, и один note сообщает, что полный вывод
прочитан обратно. Для детекции нужен путь во входе инструмента в after-payload:
без него guard ничего не делает (fail-open, `not_verified` — путь не выдумывается).
Все эти note и счётчики fail-open: ошибка метрики/заметки увеличивает `errors` и
не трогает результат инструмента. Per-tool разбивка, one-shot advisory, окно
128 путей и остальные instance-scoped флаги заметок привязаны к инстансу
плагина: reload начинает их с нуля. Накопительный `toolOutputChars`, sticky
`sessionOutputStop` (плюс `sessionOutputBlocked`, `toolOutputAdvisories`,
`stubReads`) и one-shot флаги заметки бюджета вывода сессии
(`sessionOutputNoteWarned`/`pendingSessionOutputNote`) персистятся вместе с
документом сессии и переживают reload: заметка срабатывает один раз на сессию,
и reload выше порога не ставит её повторно (заметка, поставленная в очередь до
reload, доставляется один раз на следующем запросе). Ожидающая заметка
доставляется только при настроенном бюджете вывода сессии
(`maxCharsPerSession > 0`); если reload восстановил `pendingSessionOutputNote`
при выключенном бюджете, latch сбрасывается вместо доставки заметки с
нулевым лимитом (`sessionOutputStop` остаётся sticky). Legacy-документ `v1`
помечает счётчики `partial`, потому что этого подмножества в нём нет.

**Авто-компакция.** `sessionGuard.autoCompact` (по умолчанию `false`, opt-in)
просит у хоста одну компакцию через `ctx.session.compact({ sessionID })` при
первом переходе мягкого порога, если `maxCompactions` ещё не исчерпан. Запрос
асинхронный: напоминание всё равно уходит, `compactionRequests` его считает, а
`limits.autoCompact.available` говорит, был ли API. Дефолт сохраняет поведение
v0.9: напоминание — единственное действие. `true` включает запрос; без API
остаётся только note. Упавший запрос увеличивает `errors` и даёт warning; хук
контекста от этого не падает.

**Handoff-компакция.** `sessionGuard.compactionTransfer` (по умолчанию
`"handoff"`) — хук `session.compaction` ищет свежие `handoff-*.md`/`state.md`
в `docs/planning`, корне сессии и не более 32 каталогах `audit-*` (правило
поиска одно для всех трёх мест, `state.md` принимается и в `audit-*`).
Выбирается **глобально самый свежий** файл по `mtime` среди всех локаций:
приоритета локаций нет. Свежесть:
`mtime >= baseline - 5 с`, baseline — время последней подтверждённой
компакции (`lastCompactionAt`), иначе первого касания (`firstSeenAt`).
Handoff и state выбираются раздельно; handoff приоритетнее. Скан bounded:
не более 512 `lstat` на скан плюс до 128 `lstat` при чтении кандидатов
(64 на слот); при исчерпании — native fallback без угадывания. Файлы читаются
bounded (не более 200 KB на файл), summary ограничен 20k символов и усекается
с явным маркером; note называет полный файл, который реально обрезан
(source-level или `state.md`, а не всегда handoff). `docs/planning` читается
как есть: junction/symlink ведёт чтение наружу, read-side containment не
гарантируется — workspace считается доверенным. При находке хук записывает
`event.result = { summary, metadata: { source: "orch_uni.handoff", handoff, state? } }`;
хост применяет summary и пропускает вызов модели. `session.compaction.ended`
подтверждает handoff **только при собственном pending result** (этот инстанс
сам записал summary) и отсутствии `data.tokens`/`data.cost` (gate «модель не
запускалась»). Top-level `metadata.source = "orch_uni.handoff"` без локального
pending доказательством не является и в note не попадает: такое событие
считается native/lossy (fail-closed, поведение 0.12.0). При подтверждении
растут `handoffCompactions` и `lastCompactionAt`, `compactions` и лимит
lossy-компакций не меняются, а sticky **prompt-budget** stop (`budgetStop`,
`hardStopWarned`, `pendingHardStop`) снимается — свежий контекст продолжает
тот же срез в той же сессии (включая `hardStopMode: "block"|"handoff"`).
Cold-miss/cost stop — отдельный кумулятивный сигнал: handoff-сброс его не
снимает, `block`/`handoff` может продолжать отклонять инструменты. То же для
повторно взведённого prompt-budget stop и session-output stop: если хотя бы
один из них реально блокирует (`tool.execute.before` активен), handoff-note не
обещает same-session, а советует закрыть срез или начать новую сессию. В
`note`-режиме (before-hook не зарегистрирован) note не утверждает, что
инструменты заблокированы. Если
pending есть, а `data.tokens`/`data.cost` присутствуют, модель всё-таки
запускалась: компакция считается lossy (`compactions++`, лимит расходуется),
pending очищается, note не ставится, а факт пишется в журнал как
`handoffMismatch: true`. Следующий `session.context` получает один in-memory
note на stop с относительным путём и размером; после сброса новый рост
контекста снова arms note; reload теряет one-shot (сама компакция уже
применена хостом). Локация берётся bounded `session.get`; неизвестна или
lookup упал — native fallback без угадывания. Нет свежего файла —
native-компакция и текущий `maxCompactions`; `maxCompactions: 0` отключает
только lossy-лимит. `"native"` возвращает поведение 0.11.1.
`handoffCompactions` и baseline — instance-scoped: reload сбрасывает их,
поэтому старый handoff может стать несвежим и уйти в native (fail-closed);
на Windows mtime имеет допуск 5 с. Несколько инстансов плагина на одной
локации: handoff кредитует только инстанс со своим pending; остальные видят
ended без собственного pending (top-level tag не доверяется) и считают его
lossy (fail-closed), поэтому
persisted lossy-счётчик может быть завышен. Поддерживаемый режим — один
инстанс на локацию; cross-process счётчики lossy — best-effort.
Если окно модели меньше 150k токенов, поставь `promptTokensSoft` ниже порога
авто-компакции хоста: иначе первая компакция может пройти до появления свежего
handoff и уйти в native.
Применение `result` хостом подтверждено типами `@opencode/plugin` 2.0.28, docs
и live smoke на OpenCode 2.5.1 (summary применён дословно); другие 2.x хосты не
проверялись.

**Персист счётчиков.** `budgetStop`, `hardStopWarned`, `pendingHardStop`,
`compactions`, `compactionAttempts`, `compactionRequests`, флаг авто-компакции,
счётчики блокировок, session-output подмножество (`sessionOutputStop`,
`sessionOutputNoteWarned`, `pendingSessionOutputNote`, `toolOutputChars`,
`sessionOutputBlocked`, `toolOutputAdvisories`, `stubReads`) и
агрегат usage (с последними 64 снимками сообщений для
дедупликации при reload) хранятся на сессию (документ `v2`; документ `v1` всё
ещё загружается, но помечает output-подмножество `partial`). Повторный setup или следующий
процесс сливает документ по max/OR — reload не сбрасывает `budgetStop` или
`sessionOutputStop`, не ставит повторно one-shot заметку бюджета вывода сессии и
не удваивает повторное сообщение. Session-output подмножество (включая флаги
заметок) сливается безусловно по max/OR, без гейта по `budgetEpoch`; handoff-сброс
снимает только prompt-budget stop-флаги. Исключение — тройка hard-stop флагов: вместе с
ней хранится `budgetEpoch`; документ с **большим** epoch выигрывает (сброс
после подтверждённой handoff-компакции переживает reload), равные epoch
сливаются через OR, документ со старым epoch не воскрешает снятый флаг.
Окно снимков ограничено: повторная доставка
старше последних 64 сообщений может пересчитаться после reload (fail-open в
сторону счёта). `session.deleted` удаляет документ; ошибка хранилища выключает
персист с одним warning и помечает отчёты `partial`. Это отдельно от журнала
событий и не содержит текста промпта.

`maxCompactions: 0` отключает лимит lossy-компакций. `guard.toolOutputEnabled` равен
`true` только когда приватный корень создан **и** эффективный список инструментов
непуст; `guard.toolOutputTools` — этот список, `guard.unkeyedCalls` — вызовы
хуков без непустого `sessionID` (отбрасываются, а не сливаются в бакет `""`).
Пустой `tools` выключает кап с warning. Guard fail-open: ошибка хука не
ломает запрос и не портит результат. Отключается флагами `enabled`:

```jsonc
{
  "plugins": [
    {
      "package": "opencode-orchestrator-uni",
      "options": {
        "sessionGuard": {
          "enabled": true,
          "promptTokensSoft": 150000,
          "hardPromptTokens": 200000,
          "maxCompactions": 1,
          "compactionTransfer": "handoff",
          "hardStopMode": "note",
          "scope": "slice",
          "autoCompact": false
        },
        "toolOutputGuard": {
          "enabled": true,
          "maxChars": 20000,
          "headChars": 4000,
          "maxCharsPerSession": 2000000,
          "sessionMode": "note",
          "advisoryChars": 50000,
          "tools": ["shell", "bash", "webfetch", "grep", "websearch"],
          "tempRootMaxAgeHours": 24
        },
        "auditBudget": {
          "enabled": true,
          "softToolCalls": 150,
          "agents": ["empiric", "invariant"],
          "includeHostAgents": false
        },
        "costGuard": {
          "enabled": true,
          "coldMissInputTokens": 130000,
          "coldMissCacheTokens": 20000,
          "coldMissPromptTokens": 150000,
          "maxColdMisses": 3,
          "maxColdCostUsd": 0.05
        },
        "sessionJournal": { "enabled": true, "maxEvents": 200, "maxAgeMs": 2592000000, "maxBytes": 262144 }
      }
    }
  ]
}
```

**Журнал событий** (`options.sessionJournal`) — отдельный fail-open персист
протокольных фактов: `reminder` (после реальной доставки заметки, а не
изменения system prompt),
`compaction` (подтверждённая или неудачная, после дедупликации),
`command` (слэш-команда отработала), `validation` (валидатор вернул ответ) и
`cost-note` (однократная подсказка о холодном кэше: `coldMisses`,
`coldMissInputTokens`, `coldMissCostMicroUsd`). Он
не хранит текст промпта, аргументы инструментов, пути или тела отчётов, держит
последние `maxEvents` на сессию (по умолчанию 200), при этом `counts` переживает
вытеснение, вычищает события старше `maxAgeMs` (по умолчанию 30 дней) и
документы больше `maxBytes` (по умолчанию 256 КиБ), и удаляется на
`session.deleted`. Чтение, у которого список событий был усечён, отдаёт
`partial: true`; `counts` остаётся агрегатом за всё время. Protocol guard тоже
очищает журнал
на `session.deleted`, поэтому очистка не зависит от включённости session guard.
Ошибка хранилища даёт один warning и выключает журнал для инстанса; `flush()` при
выгрузке ограничен (~2 s), поэтому хранилище с никогда не завершающимся promise
не вешает unload. `session_stats.journal.available` тогда `false`.
Полностью выключается через `"sessionJournal": { "enabled": false }`; `maxAgeMs: 0`
или `maxBytes: 0` выключает соответствующую рамку.

Метрики среза — `tools.orch_uni.session_stats`; закрытие среза — команда `/handoff`.

## Эффективность аудиторов

Аудиторы — самая дорогая часть цикла: сессия, которая перечитывает один файл,
перезапускает одну команду или расширяет класс за пределы брифа, тратит
tool-вызовы без новых находок. Медиану держат в узде два слоя.

**Бюджет и стоп-правила (промпт).** У `empiric` и `invariant` один и тот же блок:
старт от матрицы проверок из брифа (заявки/инварианты → способ проверки); всё вне
неё — `not_verified`; один `tools.orch_uni.snapshot` на аудит (ревизия берётся из
брифа — повторный snapshot только если ревизии нет или дерево изменилось);
кешировать результаты, батчировать независимые команды и длинный вывод — в файл
(≤200 строк в контекст); не расширять класс/файлы за пределы матрицы. Мягкий
бюджет — **150 tool-вызовов**: при достижении аудитор прекращает сбор, заполняет
SGR, а непокрытое уходит в `not_verified`. Root делает то же перед парой: один
snapshot, ревизия и матрица заявок идут в оба промпта.

**Мягкий runtime-бюджет.** `options.auditBudget` считает события
`tool.execute.after` для заданных агентов и на `softToolCalls` (по умолчанию
**150**) ставит одно транзиентное хвостовое system-напоминание к следующему запросу контекста:
«останови сбор, зафиксируй `not_verified`, сдай SGR». Оно доставляется один раз
на сессию, не требует компакции и работает даже при
`sessionGuard.enabled = false`; инструменты не блокируются, формат результата не
меняется. Конфигурация: `{ "enabled": true, "softToolCalls": 150, "agents":
["empiric", "invariant"], "includeHostAgents": false }`; имена агентов принимают
legacy-префикс `audit-` и суффикс `-d`. По умолчанию остаётся пара аудиторов;
`includeHostAgents: true` добавляет `general`, `explore` и `fix-runner` (или
перечислите их явно в `agents`), чтобы soft-note видела и host-работа — это
opt-in и никогда не блокировка. Пустой список отключает бюджет с warning;
невалидные значения заменяются дефолтом с warning.

**Стоимость и холодный кэш.** `options.costGuard` (по умолчанию `{ "enabled":
true, "coldMissInputTokens": 130000, "coldMissCacheTokens": 20000,
"coldMissPromptTokens": 150000, "maxColdMisses": 3, "maxColdCostUsd": 0.05 }`)
классифицирует холодный промах по правилу выше и при достижении
`maxColdMisses` или `maxColdCostUsd` один раз на сессию ставит транзиентную
хвостовую system-заметку к следующему `session.context`: «Холодный кэш на большом промпте. Закрой срез по
handoff/state и начни новую сессию; не переигрывай всю историю». Перед доставкой
триггер перепроверяется по текущим `coldMisses`: если промах стал тёплым
(cold→warm), pending снимается без note, и one-shot не расходуется; при
достигнутом пороге уходят текущие значения. После доставки note не повторяется;
`enabled: false` оставляет метрики, но отключает note; `0` в
`maxColdMisses`/`maxColdCostUsd` выключает соответствующий триггер. Факт
доставки пишется в журнал как `cost-note` (только счётчики и стоимость, без
текста промпта и путей). Инструменты не блокируются.

**Политика стоимости (warning-only).** `options.costPolicy` предупреждает при
setup о kit-агентах, чья настроенная модель использует вариант `"max"` вне
`maxVariantAgents`, и во время запроса — о **любом** агенте, включая host-агентов
(`general`, `explore`), если финальная модель запроса
(`session.context.model`) использует `"max"`, а агент не в allowlist. Каждый
агент предупреждается один раз на инстанс; `counters.costPolicyWarnings` считает
runtime-warnings. Модель никогда не переписывается: политика только пишет в лог,
поэтому host-конфигурация сохраняет свою модель. По умолчанию:
`{ "enabled": true, "maxVariantAgents": ["orchestrator", "arbiter", "redteam"] }`.

**Как мерить.** По сессии `tools.orch_uni.session_stats` отдаёт
`counters.toolCalls`, `counters.requests`, `counters.toolCallsByTool`,
`counters.promptTokensMax` (плюс `reminders` и урезанные выводы по инструментам) и
`counters.usage` (`source`, `available`, `costUsd`, `tokens`, `cacheHitRate`,
`cacheHitRateWarm`, `effectiveUsdPerM`, `coldMisses`). `tools.orch_uni.validate_report` даёт долю
`valid` и находки отчёта.
Цель — медиана ≤150 tool-вызовов у `empiric`/`invariant` **без падения доли valid и
числа находок**. Сравнивай когорты до/после изменения (тот же проект, тот же тип
среза, минимум несколько сессий в каждой) и приводи медиану и разброс, а не один
прогон.

## Цикл и артефакты

`options.protocolGuard` добавляет живую метрику цикла и артефактный гейт
root-сессии. Guard наблюдает оценки правок write-guard'а (все агенты, финальный
effect) и поток событий (`session.created`, root
`session.idle`/`session.execution.*`). Значения по умолчанию: `{ enabled: true,
requirePair: true, artifactWarnings: true, maxArtifactEntries: 500 }`.

- Классифицируются только root'ы с агентом `orchestrator`; root'ы
  `build`/`general`/`plan` игнорируются. Root без известного агента или
  terminal-событие для сессии без наблюдённого `session.created` сначала
  разрешаются через bounded `session.get`; если агент так и неизвестен, root
  пропускается (fail-open).
- Цикл: `none` — нет дочерней сессии `empiric`/`invariant`, `audit` — есть хотя
  бы одна, `audit+fix` — только когда есть оба аудитора и `fix-runner`,
  созданный не раньше первого аудитора. Правка в исходники — разрешённая
  правка, которую write-guard классифицирует как source (`decideEdit` →
  `deny`); запрещённые правки, правки артефактов и записи через shell не
  считаются.
- Правки root'а и всех потомков (по цепочке parent) суммируются. Метрика
  пишется в журнал как `loop` и зеркалится в metadata сессии под
  `orchestrator.uni`; хранятся только счётчики и булевы значения, без путей.
- Если ход root'а закончился правками в исходники без `audit+fix` (строго по
  умолчанию; `requirePair: false` принимает `audit`), одно предупреждение
  ставится в очередь и вставляется в **следующий контекст** root'а как одно
  объединённое помеченное метаданными (`{ "orchestrator.uni": "context-note" }`)
  транзиентное хвостовое `role:"system"`-сообщение в `messages`, один раз на
  root (заметки одного запроса дописываются в него; `system`-части, tools и
  история не меняются — prefix cache цел, а последнее персистентное сообщение
  перед заметками получает эфемерный `CacheHint`, чтобы inline-hint
  провайдеры сохраняли префикс диалога в кэше; legacy-хост без `messages`
  откатывается к части в `system` без metadata и cache hint). Условие,
  исчезнувшее до доставки, снимается.
- Артефактный гейт срабатывает на idle/terminal root'а, когда у root'а есть
  правки или аудит-активность: поверхностно проверяются `handoff-*.md`/`state.md`
  в корне location, `docs/planning/` и первых 20 каталогах `audit-*` (write-guard
  тоже считает их artifact-location), плюс `reports/*.md` верхнего уровня. Если
  ничего нет и `artifactWarnings` включён, применяется то же предупреждение на
  следующем контексте. Symlink'и пропускаются, отсутствующие каталоги считаются
  пустыми, а скан, упёршийся в `maxArtifactEntries` (или в более чем 20
  `audit-*` каталогов), помечается truncated и никогда не выдаёт ложное
  предупреждение.
- Каталог сессии обновляется один раз на terminal root'а через bounded
  `session.get` (fail-open): сессия, перемещённая после setup, сканируется в
  текущем каталоге. Событие `session.deleted` ставит tombstone — поздние
  terminal-события этого id игнорируются до `session.created` с тем же id — и
  очищает журнал (независимо от session guard). Подписка, вернувшая не
  async-iterable, репортится и переводит guard в недоступное состояние вместо
  ложного «живого». Cleanup отменяет поток и ждёт (bounded ~1 s) уже начатый
  обработчик.
- Оба скана инкрементальны. Индекс `parentID → children`, питаемый
  `session.created` (и поздним `session.get`, узнавшим parent), заставляет
  каждую классификацию цикла обходить только детей root'а, а не все известные
  сессии. Сумма правок root'а тоже поддерживается инкрементально
  (`rootWrites`): классификация — один lookup, а `diagnostics()` показывает
  `writesRootScanEntries` = `0`. Скан артефактов кэшируется по каталогу на 1 с с подписью mtime
  каталогов; правка, move или `session.deleted` инвалидируют запись, а запись
  мимо хука меняет подпись, поэтому закэшированный ответ «артефактов нет» не
  скроет handoff, появившийся до доставки. Кэш также сокращает листинг
  `audit-*`, когда в корне уже есть handoff и state (три листинга вместо 3 + N).
  `guard.diagnostics()` отдаёт `loopVisits`, `artifactScans`,
  `artifactCacheHits`, `childLinks`, размеры ограниченных карт и счётчики
  вытеснения (`sessionsEvicted`, `rootsEvicted`, `artifactCacheEvicted`,
  `writesEntries`, `roots`, `rootWriteEntries`) для тестов; `session_stats`
  путей не раскрывает. Карты ограничены (20 000 сессий и write-записей, 2 000
  снимков root'ов, 128 каталогов artifact-кэша), поэтому долгоживущий сервер не
  растит их без предела.
- `tools.orch_uni.session_stats` возвращает последний снимок как `protocol` (или
  `null` до первого idle root'а); журнал событий хранит `loop` и `artifact`.
- Ограничения: сессии, созданные до запуска этого инстанса плагина, не видны;
  записи через shell не видны; metadata — best-effort (bounded
  `session.get`/`session.update` при сбое или таймауте дают один warning, журнал
  остаётся); несколько `context`-hook на одном живом хосте — **not_verified**
  (API возвращает отдельную регистрацию на каждый вызов).

## Командное ядро

Командное ядро работает в режимах `"team"` и `"full"`. Команда — это живое
дерево сессий её корневой сессии: корень — лид, каждый проиндексированный
потомок — участник (`tools.orch_uni.list_agents`). Командный режим — выбор на
корне, хранится в журнале (`tools.orch_uni.team_mode`, только лид), включён по
умолчанию для новых корней в этих режимах (`options.team.defaultEnabled: false`
возвращает opt-in); потомки следуют за живым корнем; пока режим выключен,
остальные командные инструменты отвечают `TEAM_DISABLED`. Ядро не добавляет
текста в системный промпт, поэтому префиксный кэш остаётся стабильным;
динамика приходит только в результатах инструментов и сообщениях.

GUI-часть Desktop показывает ту же доску в read-only панели **«Задачи команды»**
через RPC `getTeam`: до первых 100 задач плюс общее количество, со статусом,
владельцем, блокерами, готовностью, истечением аренды, доказательствами,
участниками (у каждого есть `name`, `sessionID`, `role`, `agent`, `current`,
живой флаг `active`, `lastActiveAt` и `title` — название сессии, пустая строка,
если название недоступно) и телеметрией координации. Активность
участников живёт только в памяти: рабочие события сессии
(`session.execution.started`, `session.step.started`, `session.step.streamed`)
ставят `active`; явный повторный запуск (`session.execution.started`) или
переход inactive → active монотонно обновляет `lastActiveAt` и переносит
участника в начало очереди, а повторный step уже активного участника — no-op.
Терминальные/idle-события (`session.execution.succeeded`,
`session.execution.failed`, `session.execution.interrupted`, `session.idle`,
`session.deleted`) сбрасывают `active`; карта отслеживания ограничена (512
сессий, старейшая вытесняется; очищается при cleanup). `boardSnapshot`
сортирует участников по `lastActiveAt` по убыванию (при равенстве сохраняется
исходный порядок); отслеживание активности никогда не пишет в журнал.
`available: false` означает, что Team
не входит в активный режим (например, `light`), а `enabled: false` — что
командный режим выключен на корне явно или через
`options.team.defaultEnabled: false` (тогда задачи и total не читаются;
счётчики, телеметрия и участники остаются из снимка, а панель показывает
подсказку о включении). Активный слой Team без хранилища плагина отвечает `team_error`
(`team service is unavailable: plugin storage is missing`) вместо доски.
Панель начинается с одной строки из четырёх пилюль телеметрии координации
(«Коллизии», «Перехваты», «Пробуждения», «Дубли» со значениями; ненулевые
значения окрашены в danger/warning/accent, нулевые — зелёные) и кнопка
«Обновить» у правого края. Ниже карточка
таблицы задач `surface-1` содержит «Задачи: N», заголовки колонок («ID»,
«Задача», «Владелец», «Статус») и строки, стабильно отсортированные по
статусу (`in_progress`, `pending`, `completed`, `deleted`), с id, темой,
владельцем или «не назначен» и статусом; подсказка строки хранит описание,
владельца, ревизию, область записи, флаги («готова», «аренда истекла»,
«нужны доказательства»), блокеры и доказательства. Подсказка при наведении
остаётся на строках списка. Клик по строке задачи открывает карточку задачи
вместо списка: заголовок задачи, статус, полную тему и описание (выделяемое,
в ограниченной вертикальной прокрутке), владельца, ревизию, время
обновления, флаги, `blockedBy`, `writeScopes` и `evidence`, а кнопка
«К списку задач» возвращает к списку. Выбранный id задачи хранится в памяти
панели для сессии, переживает живое обновление доски и сбрасывается на
список, когда задача исчезает. Пустая доска показывает
«Задачи: 0» и «Задач пока нет». Карточка таблицы участников содержит
«Участники: N», индикатор агентов в работе при наличии активных, заголовки
колонок («Метка», «Сессия», «Активность», «Статус») и строки с
маркером активного `●`/idle `○`, названием сессии (или именем участника,
если название пустое/недоступно), последней активностью в
локальном формате `DD.MM.YYYY HH:mm` (`—`, если неизвестна) и статусом
«в работе»/«в очереди», отсортированные по `lastActiveAt` по убыванию. Оба
списка показывают первые 10 строк; при большем числе кнопка-призрак
«Показать ещё N» / «Свернуть» разворачивает или сворачивает остальные строки
в памяти (без лишнего RPC). Клик по участнику открывает его сессию через
сервис хоста `Tabs.Open({ sessionId })` (fail-open). Счётчики по-прежнему
считают только задачи Team, не агентов. Панель обновляется после
успешных мутирующих вызовов командных инструментов по
`rpc.orchestrator.uni.teamChanged`, при изменении активности/порядка
участников и при смене режима; журнал она никогда не изменяет.

### Командные инструменты

- `tools.orch_uni.team_mode` — прочитать или задать выбор режима на корне
  (`{ enabled }`, только лид; включён по умолчанию для новых корней в режимах
  team/full, `options.team.defaultEnabled: false` возвращает opt-in).
- `tools.orch_uni.team_task_create`, `tools.orch_uni.team_task_list`,
  `tools.orch_uni.team_task_get`, `tools.orch_uni.team_task_update` — общая
  доска задач с compare-and-set. Задача — целый снапшот с монотонной
  `revision` (`task-<n>`), статусом `pending | in_progress | completed |
  deleted`, `ownerId` + неизменяемым `ownerName`, `blockedBy` (DAG), советными
  нормализованными `writeScopes`, `evidenceRequired`, `evidence`, `leaseUntil`
  и `generation`. Действия обновления: `claim`, `release`, `renew`, `complete`,
  `reopen`, `edit`, `set_dependencies`, `reassign` (только лид), `delete`.
- `tools.orch_uni.send_message`, `tools.orch_uni.list_agents`,
  `tools.orch_uni.wait_agent`, `tools.orch_uni.interrupt_agent` — peer-inbox и
  управление деревом. `send_message` идемпотентен по `request_id` (тот же
  текст → существующее сообщение, `deduplicated: true`; другой текст →
  `TEAM_REQUEST_CONFLICT`). `wait_agent` возвращает и помечает прочитанным
  только непрочитанный inbox вызывающего; изменения задач и режима никогда не
  завершают ожидание. `interrupt_agent` доступен только предку (сам агент,
  сиблинги и чужие сессии получают `TEAM_FORBIDDEN`).
- `tools.orch_uni.team_stats` — read-only телеметрия координации корня
  вызывающего из журнала: счётчики задач по статусам и
  `{ claimCollisions, staleLeaseReclaims, wakes, duplicateWakes,
  duplicateWakeRate }`. Работает и при выключенном командном режиме.

Правила задач: каждая мутация требует `expected_revision` (устаревшее значение
отвечает `TEAM_TASK_STALE_REVISION` с `currentRevision`); менять задачу может
только владелец или лид, переназначать — только лид, а забрать готовую
`pending`-задачу или перехватить `in_progress`-задачу с истёкшей арендой (CAS,
`generation + 1`) может любой участник. Заблокированный claim отвечает
`TEAM_TASK_BLOCKED` с незакрытыми блокерами; цикл — `TEAM_TASK_DEPENDENCY_CYCLE`;
исчерпание `maxTasks` — `TEAM_TASK_LIMIT` (удалённые tombstones не считаются).
Пересекающиеся `writeScopes` дают только советные `writeScopeWarnings` — они
никогда не блокируют claim и не являются блокировкой или песочницей. Когда
задача или политика (`options.team.requireEvidence`, по умолчанию `true` в
`"full"`, `false` в `"team"`) требует доказательств, `complete` нуждается хотя
бы в одной ссылке вида `snapshot:<sha256>`, `report:<schema>/v1`,
`test:<name>` или `diff:<ref>`; иначе — `TEAM_EVIDENCE_REQUIRED`.

**Протокол командных задач (team/full).** В режимах `team` и `full`
root-оркестратор явно ведёт каждую делегированную ветку как командную задачу:
создаёт её через `tools.orch_uni.team_task_create`, назначает/забирает и
завершает через `tools.orch_uni.team_task_update` (в `full` `complete`
требует доказательств, в `team` они необязательны), сверяет доску через
`tools.orch_uni.team_task_list`/`tools.orch_uni.team_task_get` и держит
статусы актуальными при смене владельца или состояния. В `light` командные
задачи не требуются, а командных инструментов нет. Явные задачи — аудируемые
единицы работы. Кроме того, при включённом командном режиме событийный цикл
Team-сервиса автоматически ведёт служебные зеркала по событиям хоста (не автоматическое создание задач из вызовов
`subagent` оркестратором): главную
задачу корневой сессии (`session.execution.started`, тема из названия сессии
или `Main task`, внутренний `origin: "main"`) и по задаче на каждую
делегированную дочернюю сессию (`session.execution.started` создаёт её
`in_progress` с темой или агентом сессии, а для корня продлевает только
принадлежащую root/lead `in_progress` main-задачу; тема корневой сессии
резолвится до открытия транзакции журнала, поэтому `session.get` не ждётся
внутри storage-lock, `session.idle`/`session.execution.succeeded` переводит в
`completed`, если только конечная метка `created` события не старше
запомненной `started.created` этой сессии — переупорядоченное устаревшее
событие игнорируется, а без меток с любой стороны поведение прежнее,
`session.renamed` обновляет тему (для корня — тему main-задачи, если она не
goal-linked и не хранит objective цели), `session.deleted` ставит tombstone).
`rpc.opencode.goal.changed`
встроенного плагина `/goal` зеркалирует цель и статус цели в главную задачу
только при событии от корневой сессии (`sessionID === root`; goal-события дочерних сессий игнорируются):
`complete` → `completed`, `active` → `in_progress` (переоткрытие завершённой
задачи), `paused` оставляет статус и аренду без изменений (и не создаёт
главную задачу, если её ещё нет), смена objective правит тему и описание, а
очистка цели (`goal: null`) оставляет главную задачу на месте. После первого
зеркалирования цели main-задача помечается goal-linked, и флаг никогда не
сбрасывается: root rename сохраняет objective цели даже после
`complete`/переоткрытия или `goal: null`. Наблюдаются только события, поэтому
цель, заданная до загрузки плагина, не читается. Решения только для корня
(главная автозадача, переименование корневой сессии и зеркало `/goal`) требуют
положительного подтверждения корня: сессия должна разрешаться через
`session.get` и не иметь непустого `parentID`; неразрешимая сессия
игнорируется fail-open без записи в журнал (продление auto-started для
недоступного корня тоже пропускается). Activity-heartbeat'ы
(`session.step.started|ended|failed`, `session.execution.started`) не являются
root-only; `session.step.streamed` — activity-only и журнал не трогает: они
по-прежнему продлевают живую аренду, принадлежащую этому `sessionID`, в уже
существующем журнале (liveness-сигнал по id сессии), но никогда не создают
журнал и не воскрешают истёкшую аренду. Автозадачи несут внутренние поля снапшота `origin`
(`"main"` | `"session"`), `sessionID` и мягкий флаг `goalLinked` (ставится,
когда main-задача зеркалит `/goal`; декодируется мягко, не показывается в
инструментах и на доске), имеют `evidenceRequired: false`, пишутся в журнал
напрямую (без гейта доказательств) и пропускаются при достижении `maxTasks`;
явные задачи остаются аудируемыми.

### Состояние и долговечность

- Один append-only журнал на корень в хранилище плагина, ключ
  `orchestrator.uni/team-ledger/v1/<path-safe rootId>`; документ несёт `seq`,
  claim писателя (`writerId`, `writerSeenAt`, `epoch`), необязательный
  compaction-`checkpoint` и суффикс событий (снапшоты `mode`, `task`,
  `message`). Состояние — проекция, пересобираемая из checkpoint и суффикса при
  каждом чтении, поэтому перезагрузка ничего не теряет.
- Один писатель на корень: чужой токен писателя, виденный в пределах
  `writerTtlMs`, отклоняет мутации кодом `TEAM_FENCED`; когда claim устарел,
  следующий писатель забирает корень и поднимает `epoch`. Запись, не
  подтверждённая как сохранённая, отвечает `TEAM_UNCONFIRMED` («перечитайте
  доску перед повтором»); испорченный или неподдерживаемый документ —
  `TEAM_STATE_CORRUPT`; каждый вызов хранилища и сессии ограничен по времени
  (`TEAM_TIMEOUT`, `TEAM_ABORTED`).
- После подтверждённой записи журнал один раз перечитывает документ
  (bounded) и проверяет `writerId`/`epoch`/`seq`; если другой OS-процесс
  перезаписал его между чтением и записью, транзакция отвечает `TEAM_FENCED`
  (`expectedSeq`/`actualSeq`, `expectedWriterId`/`actualWriterId`,
  `expectedEpoch`/`actualEpoch`) вместо тихого успеха, и вызывающий
  перечитывает доску перед повтором. Неудавшееся верификационное чтение
  игнорируется (best-effort: сама запись подтверждена `storage.set`), а
  верификационное чтение, вернувшее отсутствие документа (`undefined`/`null`),
  тоже считается best-effort успехом (не `TEAM_FENCED`); кросс-процессного
  CAS по-прежнему нет.
- Аренды: `claim`, `reassign` и `renew` выдают `leaseMs`; шаговое событие
  (`session.step.started|ended|failed`, `session.execution.started`) продлевает
  аренду владельца, когда осталось меньше половины — `session.step.streamed`
  activity-only и журнал не трогает; только пока аренда ещё жива (heartbeat не
  воскрешает истёкшую аренду) и без инкремента `revision`, чтобы фоновое
  продление не ломало следующий compare-and-set владельца; после истечения
  другой участник может забрать задачу по CAS. На терминальных событиях решает
  проверка живости:
  пропавшая сессия (`session.get` говорит «не найдена») или исход
  `failed`/`interrupted` освобождают принадлежащие ей `in_progress`-задачи
  обратно в `pending` (владелец и аренда очищаются, generation сохраняется);
  `session.deleted` освобождает напрямую. Задачи живой, просто бездействующей
  сессии не освобождаются — запасной механизм — TTL аренды.
- Сообщения: `queued` (зафиксировано до доставки) → `accepted` (доставлено
  целевой сессии через steer) или `failed` (с ошибкой, не теряется) → `read`
  (возвращено `wait_agent`). Доставка использует host-API `session.synthetic`
  (запасной — `session.prompt`). Непрочитанные сообщения получателя ограничены
  `maxPendingMessagesPerMember`; хранимые снапшоты — `maxMessagesKept`.
- Телеметрия: журнал пишет долговечные metric-события — `claim_collision`
  (claim отклонён на живой аренде другого участника) и `stale_lease_reclaim`
  (claim прошёл на просроченной аренде) — они проецируются в `counters`.
  `wakes` считает доставленные сообщения (`accepted` или `read`);
  `duplicateWakes` — доставленные сообщения, повторяющие того же отправителя,
  получателя и текст, пока предыдущая копия ещё не прочитана (дубль, прошедший
  мимо `request_id`). `duplicateWakeRate = duplicateWakes / wakes` (null без
  пробуждений). После каждой зафиксированной мутации блок зеркалируется в
  metadata корневой сессии под ключом `orchestrator.uni.team` (bounded,
  fail-open, с сохранением существующей metadata); источник истины — журнал,
  его читает `tools.orch_uni.team_stats`.
- Опции командного ядра (`options.team`): `defaultEnabled` (по умолчанию
  `true`; `false` возвращает opt-in на корне), `maxTasks`,
  `leaseMs`, `maxMessageBytes`, `maxPendingMessagesPerMember`,
  `maxMessagesKept`, `waitDefaultMs`, `waitMaxMs`, `requireEvidence`,
  `writerTtlMs`, `maxLogEvents`. Неверные значения дают warning с путём опции и
  откатываются к значению по умолчанию.

### Ограничения командного ядра

- Один живой писатель на корень: второй инстанс плагина ограничен, пока не
  истечёт окно claim `writerTtlMs`; кросс-процессной блокировки сверх этого
  fencing-токена нет; post-write verification ловит обнаруженную перезапись
  (`TEAM_FENCED`), но остаётся best-effort.
- Общий checkout: `writeScopes` советные; нет менеджера worktree, авто-merge и
  файловой блокировки.
- Состав участников выводится из общего индекса сессий (плюс ограниченный
  подъём по родителям через `session.get` для корня вызывающего): потомок,
  созданный до загрузки плагина, не попадёт в `list_agents`, пока не будет
  проиндексирован.
- Удалённые задачи остаются tombstones; журнал сворачивается в checkpoint выше
  `maxLogEvents` событий. Автоматически ничего не удаляется.

## Модели

Определения агентов не несут `model`; модели настраиваются у записи плагина в
`opencode.json(c)` в каждом режиме (kit-агенты регистрируются в `light`,
`team` и `full`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-orchestrator-uni",
      "options": {
        "mode": "full",
        // Модель по умолчанию для всех агентов комплекта.
        "model": "deepseek/deepseek-flash",
        // Переопределения по агентам (id -> строка или развёрнутая форма).
        "agents": {
          "meta": "deepseek/deepseek-reasoner",
          "fix-runner": { "providerID": "anthropic", "model": "claude-sonnet-4-5", "variant": "high" }
        }
      }
    }
  ]
}
```

- `model` — модель по умолчанию для всех агентов комплекта; `agents.<id>` —
  переопределение по агенту. Оба принимают `"provider/model[#variant]"` или
  `{ providerID, model, variant }`.
- Без опций модели агенты комплекта остаются без модели — субагенты наследуют
  модель сессии.
- Неверные значения игнорируются с предупреждением (`[orchestrator.uni] …`).
- Субагенты работают на своей настроенной модели; основной `orchestrator` — на
  модели сессии, поэтому модель, заданная для `orchestrator`, — информационная
  для клиентов (на момент OpenCode 2.0.28).
- Запись `agents` в конфиге или локальный Markdown-файл агента со своей моделью
  всё равно побеждает — конфигурация применяется после пакетных плагинов.
- `costPolicy` — только предупреждения: `{ "enabled": true, "maxVariantAgents":
  ["orchestrator", "arbiter", "redteam"] }`. Если финальная модель kit-агента
  (`agents.<id>` или `model`) имеет `variant: "max"`, а агент не в списке, setup
  один раз предупреждает на агента; конфиг не переопределяется. Пустой список
  не разрешает `max` никому. Рекомендуемая матрица: `max` —
  `orchestrator`/`arbiter`/`redteam`; `default` —
  `empiric`/`invariant`/`meta`/`factcheck`/`fix-runner`/`context-lint`.
  `general`/`explore` — хостовые агенты, вне kit `costPolicy`: их модель
  настраивается у хоста и warning'ом не проверяется.

## Локаль

Определения агентов и процессные документы поставляются per-locale — в
`agents/<locale>/` и `docs/<locale>/`; сейчас это `ru` и `en` (английский
контент — перевод русских оригиналов). Комплект выбирает локаль в таком порядке:

1. `options.locale` (`"ru"` или `"en"`; полные теги вроде `"ru-RU"` принимаются);
2. автодетект: `LC_ALL` / `LC_MESSAGES` / `LANG`, затем Intl-локаль рантайма
   (настройка ОС);
3. дефолт: `en`.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-orchestrator-uni",
      "options": { "mode": "full", "locale": "ru", "model": "deepseek/deepseek-flash" }
    }
  ]
}
```

Если для запрошенной локали контент не поставлен, происходит откат к дефолтной
локали с предупреждением в логе плагина. В каждом режиме обе локали
регистрируют одних и тех же агентов под одними и теми же id — переключение
локали меняет только язык промптов, процессных документов и описания reference.

## Приоритет

**Определения** агентов заполняются только для id, не определённых где-либо ещё:
агент с тем же id из вашей конфигурации — запись `agents` в конфиге или
Markdown-файл в `~/.config/opencode/agents/` (либо `.opencode/agents/`) —
побеждает, и плагин пропускает своё определение. **Настроенная модель** (см.
[Модели](#модели)) всё равно применяется к агентам комплекта; модель,
определённая вашей записью агента или файлом, побеждает её, потому что
конфигурация применяется после пакетных плагинов. То же правило «занято —
пропускаем» действует для reference `audit-kit`.

Если вы раньше устанавливали комплект копированием файлов агентов в свой
конфиг-каталог, **удалите эти копии** после включения плагина, иначе устаревшие
копии продолжат перекрывать определения, поставляемые плагином.

## Заметки

- Одна рантайм-зависимость: [`gray-matter`](https://www.npmjs.com/package/gray-matter)
  для парсинга фронтматтера. OpenCode сам устанавливает зависимости пакетных
  плагинов.
- Id плагина: `orchestrator.uni`.
- Пакет загружается напрямую из TypeScript: `exports["."]` и
  `exports["./server"]` обе указывают на `index.ts`; `exports["./rpc"]` отдаёт
  контракт mode RPC, а `exports["./gui-experimental"]` указывает на манифест
  GUI-части Desktop `gui/plugin.toml`. Шага сборки и каталога `dist/` нет (тот
  же приём, что в `@opencode/plugin-figma`). Оба серверных спецификатора
  разрешаются в один модуль; singleton setup (каталог локации + id плагина)
  делает двойную загрузку безопасной — второй вызывающий делит регистрации
  первого.
- Поставляются только файлы из `package.json#files`: `index.ts`, `lib/`,
  `gui/`, `schemas/`, `agents/`, `docs/en`, `docs/ru`, `tools/diff-context.ts`,
  `README.md`, `README.ru.md`, `LICENSE`.

<p align="right">(<a href="../../README.ru.md">назад в README</a>)</p>
