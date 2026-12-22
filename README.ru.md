<a id="readme-top"></a>

[![npm version][npm-shield]][npm-url]
[![CI][ci-shield]][ci-url]
[![License][license-shield]][license-url]
[![OpenCode V2][opencode-shield]][opencode-url]

<br />

<div align="center">
  <h3 align="center">opencode-orchestrator-uni</h3>

  <p align="center">
    Плагин OpenCode V2, который ведёт работу как аудиторский цикл, опирающийся на доказательства.
    <br />
    <a href="https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/ru"><strong>Документация »</strong></a>
    <br />
    <br />
    <a href="https://github.com/OniVe/opencode-orchestrator-uni/issues/new">Сообщить об ошибке</a>
    &middot;
    <a href="https://github.com/OniVe/opencode-orchestrator-uni/issues/new">Предложить улучшение</a>
  </p>

  <p align="center">
    <a href="https://github.com/OniVe/opencode-orchestrator-uni/blob/main/README.md">English</a> &middot; <strong>Русский</strong>
  </p>
</div>

<details>
  <summary>Содержание</summary>
  <ol>
    <li><a href="#о-проекте">О проекте</a></li>
    <li><a href="#статус-и-зрелость">Статус и зрелость</a></li>
    <li><a href="#что-входит">Что входит</a>
      <ul>
        <li><a href="#агенты">Агенты</a></li>
        <li><a href="#инструменты">Инструменты</a></li>
        <li><a href="#команды">Команды</a></li>
        <li><a href="#справочник">Справочник</a></li>
      </ul>
    </li>
    <li><a href="#требования">Требования</a></li>
    <li><a href="#установка-и-настройка">Установка и настройка</a>
      <ul>
        <li><a href="#установка">Установка</a></li>
        <li><a href="#настройка">Настройка</a></li>
      </ul>
    </li>
    <li><a href="#быстрый-старт">Быстрый старт</a></li>
    <li><a href="#проверки">Проверки</a></li>
    <li><a href="#модель-безопасности">Модель безопасности</a>
      <ul>
        <li><a href="#защита-записи">Защита записи</a></li>
        <li><a href="#аудиторы-и-read-only">Аудиторы и read-only</a></li>
        <li><a href="#чего-guard-не-делает">Чего guard не делает</a></li>
      </ul>
    </li>
    <li><a href="#ограничения-и-принятые-риски">Ограничения и принятые риски</a></li>
    <li><a href="#когда-не-использовать">Когда не использовать</a></li>
    <li><a href="#стоимость">Стоимость</a></li>
    <li><a href="#сравнение">Сравнение</a></li>
    <li><a href="#дорожная-карта">Дорожная карта</a></li>
    <li><a href="#участие-контакты-лицензия">Участие, контакты, лицензия</a></li>
  </ol>
</details>

## О проекте

Сессии агентов дрейфуют: один и тот же агент пишет код, сам оценивает результат
и сам подводит итог. Этот плагин делает такое разделение явным для
[OpenCode V2](https://opencode.ai/v2/docs/build/plugins). Он поставляет
**комплект агентов-оркестраторов** (id плагина `orchestrator.uni`):
root-оркестратор с аудиторским циклом, read-only субагенты аудита, один
пишущий субагент, детерминированные инструменты проверки и процессные
документы, которые не дают циклу превратиться в самоотчёт.

Комплект — это **протокол, а не песочница**. Он определяет, кто и куда может
писать и какое доказательство закрывает находку; он не изолирует процесс, сеть
или shell. Оркестратор делегирует любую правку кода/документации/тестов;
артефакты аудита остаются в доступных для записи путях; аудиторы read-only на
уровне разрешений инструментов и промпта. Guard удерживает `edit`-записи в
артефактных путях, а запись через shell — документированный обход — см.
[Модель безопасности](#модель-безопасности).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Статус и зрелость

- **До 1.0, экспериментальный статус.** Пока версия ниже 1.0, ломающее
  изменение повышает минорную версию. Фиксируйте протестированную версию;
  опубликованные версии и заметки о релизах — в [npm][npm-url] и
  [GitHub Releases][releases-url]. CI идёт на Ubuntu, Windows и macOS;
  live smoke — manual-first.
- **Один maintainer.** Bus factor — 1; SLA и гарантированного времени ответа
  нет.
- **«Ready» — это вердикт процесса, а не гарантия продукта.** В комплекте ready
  означает, что все находки обработаны — закрыты или осознанно приняты — с
  доказательствами и ревизией состояния; это не означает, что в поставленном
  коде нет дефектов. Полный критерий — в
  [`docs/ru/process-ready-loop.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/process-ready-loop.md).
- **Security-сертификация не заявлена.** Комплект не позиционируется как
  защищённый или сертифицированный security-продукт.
- **Личный/нишевый audit kit, а не общий продукт (D1).** Для high-stakes
  аудита, где цена пропущенного дефекта намного выше стоимости токенов, и для
  PR/range-аудитов через diff-scope. W9b измерил Δ recall +10.3 п.п. (95% CI
  2.1–20.5), FP clean 0 и H1/H2/H3 pass при **6.40×** cost на 16 authored-задачах;
  у 0.13.0 было 6.11× — стоимость не улучшилась. Общего снижения стоимости не
  обещаем. См.
  [бенчмарк](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md)
  и [handoff](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/handoff-2026-12-14.md).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Что входит

Комплект устанавливается как плагин OpenCode. Шага сборки нет: `index.ts` —
поставляемая точка входа.

### Агенты

| Агент          | Режим      | Роль                                                            |
| -------------- | ---------- | --------------------------------------------------------------- |
| `orchestrator` | `primary`  | Root-оркестратор; делегирует правки; пишет артефакты аудита/состояния |
| `factcheck`    | `subagent` | Read-only: пред-проход на устаревание («уже сделано» / устарело) |
| `empiric`      | `subagent` | Read-only: воспроизведения, замеры, первоисточники               |
| `invariant`    | `subagent` | Read-only: состояния, отмены, гонки, враждебный ввод             |
| `arbiter`      | `subagent` | Read-only: разбирает только спорные находки                      |
| `meta`         | `subagent` | Read-only: мета-аудит отчётов (гейт pass/fail)                   |
| `redteam`      | `subagent` | Read-only: приёмочный ред-тим (релизные ворота)                  |
| `context-lint` | `subagent` | Read-only: аудит AGENTS.md/SPEC.md на token-эффективность         |
| `fix-runner`   | `subagent` | Пишущий: применяет список правок и доказывает закрытие           |

Все агенты поставляются без модели; определения лежат в
[`agents/`](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/agents)
и парсятся при setup в каждом режиме (`"light"` уже регистрирует оркестратор
и аудиторских субагентов; `"team"` и `"full"` добавляют командное ядро и
guard'ы). «Read-only» означает: `edit` запрещён и промпт запрещает запись;
`shell` остаётся для проверок (принятый риск I-M15).

### Инструменты

Пять основных read-only инструментов в пространстве имён `orch_uni`
(`tools.orch_uni.validate_report`, `context_lint`, `snapshot`, `sessions`,
`session_stats`), discovery-инструмент `tools.orch_uni.list_tools` и один
плоский compatibility-алиас `orch_uni_validate_report` для старых промптов.
Схемы и лимиты — в [Справочнике](#справочник).

В режимах `team` и `full` то же пространство имён несёт десять командных
инструментов: `tools.orch_uni.team_mode`, `team_task_create`, `team_task_list`,
`team_task_get`, `team_task_update`, `send_message`, `list_agents`,
`wait_agent`, `interrupt_agent`, `team_stats`. Командный режим включён по
умолчанию для новых корней в режимах `team`/`full`; лид может выключить или
включить его на корне через `team_mode` (`options.team.defaultEnabled: false`
возвращает opt-in). Состояние — append-only
журнал на корень в хранилище плагина, задачи — целые ревизии с compare-and-set,
DAG зависимостей, арендами и гейтом доказательств (`snapshot:<sha256>`,
`report:<schema>/v1`, `test:<name>`, `diff:<ref>`; в `full` включён по
умолчанию), а личные сообщения идемпотентны по `request_id`. Ядро ведёт
долговечные счётчики координации в журнале (коллизии claim, перехваты
просроченной аренды, пробуждения и их дубли), зеркалит их в metadata корневой
сессии (`orchestrator.uni.team`) и отдаёт через `tools.orch_uni.team_stats`.
Командные инструменты не добавляют текста в системный промпт. Протокол
оркестрации: в режимах `team`/`full` root-оркестратор ведёт каждую
делегированную ветку как Team-задачу через `team_task_create`,
`team_task_update` (claim/complete; в `full` нужны доказательства) и
`team_task_list`; в `light` Team-задачи пропускаются. Задачи создаются и явно
этими инструментами, и автоматически событийным циклом Team-сервиса: главная
задача корневой сессии при её запуске в team/full с включённым Team (тема из
названия сессии) и по задаче на каждую делегированную дочернюю сессию
(создаётся `in_progress` на `session.execution.started`, тема из названия
сессии или агента, завершается на `session.idle`/`session.execution.succeeded`,
переименовывается на `session.renamed`, получает tombstone на
`session.deleted`). Встроенный плагин `/goal` зеркалируется из
`rpc.opencode.goal.changed` в главную задачу (цель и статус; `complete` →
`completed`; очистка цели оставляет задачу; цель, заданная до загрузки
плагина, не читается). Автозадачи — служебные зеркала без гейта доказательств
(`evidenceRequired: false`); явные задачи остаются аудируемыми единицами
работы.

### Команды

| Команда     | Что делает                                                                                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/agents-md` | Вставляет workflow аудита/черновика AGENTS.md: шаблон `context-efficiency.md`, `tools.orch_uni.context_lint`, `context-lint`, подтверждение перед записью.                              |
| `/spec`      | Вставляет workflow SPEC.md: бриф, уточняющие вопросы, EARS/AC/трассировка, `tools.orch_uni.context_lint`, `context-lint`, подтверждение перед записью.                                 |
| `/handoff`   | Вставляет workflow закрытия среза: факты сессии и рабочего дерева, шаблон handoff из `session-discipline.md`, запись `docs/planning/handoff-<YYYY-MM-DD>.md`.                    |
| `/uni`       | Показывает или переключает режим плагина на лету: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset`. Сохраняет выбор для каталога рабочей области и применяет новый слой инструментов/агентов со следующего запроса; уведомление синтетическое и не будит модель. |

Команда — это промпт, а не писатель: она вставляет workflow в текущую сессию, а
оркестратор дальше работает по обычным правилам evidence и подтверждения.
Исключение — `/uni`: она переключает режим серверного плагина и общая с
Desktop UI и RPC `orchestrator.uni` (`getMode`, `setMode`, `resetMode`,
`getTeam`, события `rpc.orchestrator.uni.changed` и
`rpc.orchestrator.uni.teamChanged`).

### Desktop UI

Тот же npm-пакет поставляет GUI-часть для Desktop (`./gui-experimental` →
`gui/plugin.toml`), поэтому одна запись в `opencode.json` устанавливает обе
части. После включения плагина Desktop показывает:

- пилюлю `Uni · <mode>` над полем ввода; её поповер переключает
  `light` / `team` / `full`, отмечает текущий режим и предлагает
  `Сбросить к options.mode` после явного выбора;
- строку **Режим плагина** в Settings › Plugins с сегментированным контролом
  `light | team | full`, кнопкой сброса и источником режима
  (`options.mode` или явный выбор `/uni`).
- панель **«Задачи команды»** для текущей сессии: read-only доска Team корня.
  Вверху одна строка из четырёх пилюль телеметрии координации (коллизии,
  перехваты, пробуждения, дубли; ненулевые выделены, нулевые зелёные) и
  кнопка «Обновить» справа. Ниже
  карточка таблицы задач: «Задачи: N», колонки `ID`/`Задача`/`Владелец`/
  `Статус`, строки по статусам (`in_progress`, `pending`, `completed`,
  `deleted`; первые 100 задач плюс общее количество) и подсказка строки с
  описанием, владельцем, ревизией, областью записи, флагами, блокерами и
  доказательствами; клик по строке задачи открывает карточку задачи с полной
  темой и описанием (выделяемым, в ограниченной вертикальной прокрутке),
  владельцем, ревизией, временем обновления, статусом, флагами, `blockedBy`,
  `writeScopes` и `evidence`, а «К списку задач» возвращает к списку. Выбор
  открытой задачи живёт в памяти, переживает живое обновление и сбрасывается
  на список, когда задача исчезает с доски; подсказка при наведении в списке
  остаётся. Пустая доска показывает «Задач пока нет». Таблица
  участников показывает «Участники: N», маркер активности, название сессии
  (или имя участника, если название недоступно), последнюю активность
  `DD.MM.YYYY HH:mm` и статус «в работе»/«в очереди»;
  сортировка по недавней активности; клик по участнику открывает его сессию;
  число агентов в работе в заголовке. Оба списка показывают первые 10 строк и
  кнопку «Показать ещё N» / «Свернуть» для остальных. Обновляется вживую через
  RPC `getTeam` после успешных
  мутирующих вызовов командных инструментов, изменения активности участников
  (старт/остановка субагента) и смены режима; в `light` (`available: false`)
  показывает подсказку, что Team не активен, а при
  выключенном на корне командном режиме (явно или через
  `options.team.defaultEnabled: false`) объясняет, как его включить
  (`team_mode({ enabled: true })`); активный слой Team без хранилища плагина
  отвечает `team_error`, и панель показывает эту ошибку.

GUI-часть запрашивает только capability `server-rpc` и вызывает RPC
серверного плагина для каталога рабочей области сессии; сам режим хранится в
хранилище серверного плагина для локации, поэтому пилюля Desktop, Settings,
`/uni` в CLI и несколько окон остаются синхронизированы. Переключение режима
не перезапускает сервер и не переустанавливает плагин (зависший mode/Team RPC
завершается по таймауту 10 с и показывает ошибку, не оставляя контролы в
загрузке) — следующий запрос
подхватывает новый слой режима, а текущий ход доигрывает со
старым. GUI-плагины Desktop экспериментальные (контракт `1.22` в OpenCode
Desktop 2.6.6), и Desktop один раз спрашивает подтверждение включения плагина
и его capability.

### Справочник

Процессные документы поставляются как reference `audit-kit`. Глубокий
справочник — в
[`docs/ru/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md):
защита записи, инструменты и схемы, гигиена сессии, модели, локаль, приоритет
и заметки. Он загружается по требованию, а не на каждый запрос.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Требования

- **OpenCode 2.x** с V2 plugin API (поле `plugins`). Загрузчик V1 ожидает
  legacy-экспорт `server()` и этот плагин не загрузит.
- **Bun** — для тестов и скриптов проверки.
- **Node.js 22.14+ и npm 11.5.1+** — только для релизного инструментария (CI
  использует Node 24). У плагина нет шага сборки и каталога `dist/`, а
  пользователям Node не нужен.
- **Git-чекаут** для `npm run check:locales` и `npm run verify:kit`; в
  npm-пакете каталог `tools/` не поставляется.
- **Авторизованный OpenCode CLI** для live smoke; без него смоук завершается
  с rc=2 (skip), а не pass. Live-smoke workflow авторизуется через секрет
  `DEEPSEEK_API_KEY` (см. [Проверки](#проверки)).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Установка и настройка

### Установка

```sh
opencode plugin add opencode-orchestrator-uni
opencode service restart
```

Или добавьте пакет в массив `plugins` в `~/.config/opencode/opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-orchestrator-uni"]
}
```

Обычная установка работает в режиме по умолчанию `"light"` с `orchestrator`
и аудиторскими субагентами; задайте `"mode": "team"`, чтобы добавить
командное ядро, или `"mode": "full"`, чтобы добавить write/protocol guard'ы и
гейт доказательств (см. [Настройку](#настройка)). Зафиксируйте протестированную
версию: `opencode-orchestrator-uni@<версия>`;
опубликованные версии — в [npm][npm-url] и
[GitHub Releases][releases-url]. Для настройки моделей используйте объектную
форму — см. [Настройку](#настройка) и
[Модели](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#модели).
Пакет отдаёт обе точки входа (`.` и `./server`) из `index.ts`; setup —
singleton на каталог локации, поэтому хост, разрешивший обе, регистрирует
hooks, tools и подписки один раз.

### Настройка

Все опции необязательны и живут в записи плагина. Режим по умолчанию
`"light"` регистрирует комплект `orchestrator` и слой гигиены; `"team"`
добавляет командное ядро, а `"full"` — write/protocol guard'ы и гейт
доказательств:

```jsonc
{
  "plugins": [
    { "package": "opencode-orchestrator-uni", "options": { "mode": "full" } }
  ]
}
```

Запись режима по умолчанию (`"light"`) выглядит так:

```jsonc
{
  "plugins": [
    { "package": "opencode-orchestrator-uni", "options": { "mode": "light" } }
  ]
}
```

- `mode` — `"light"` (по умолчанию), `"team"` или `"full"`. Каждый режим
  регистрирует комплект оркестратора (`orchestrator`, аудиторские субагенты и
  `fix-runner`), reference `audit-kit`, read-only инструменты `orch_uni`,
  `/agents-md` `/spec` `/handoff` `/uni`, гигиену сессии
  (`sessionGuard`/handoff-компакция/`toolOutputGuard`/`costGuard`/
  `sessionJournal`) и опции `model`/`agents`/`costPolicy`. `"light"` не
  включает командное ядро, write guard и protocol guard. `"team"` добавляет
  командное ядро (десять командных инструментов, журнал на корень, подписки
  аренд и inbox); командный режим включён по умолчанию для новых корней и
  переключается на корне через `team_mode`. `"full"` добавляет write guard,
  protocol guard и гейт
  доказательств при завершении задачи (по умолчанию `true`).
  Все три режима переключаются на лету через `/uni` или Desktop UI без
  переустановки плагина: явный выбор хранится для каталога рабочей области и
  перекрывает `options.mode`, пока не выполнен `/uni reset`.
- `locale` — `"ru"` или `"en"`; полные теги вроде `"ru-RU"` принимаются.
- `model` / `agents` — модель по умолчанию и переопределения по агентам в форме
  `"provider/model[#variant]"` или `{ providerID, model, variant }`.
- `sessionGuard` — напоминания о бюджете промпта, жёсткий стоп 200k и политика
  компакций. `compactionTransfer: "handoff" | "native"` (по умолчанию
  `"handoff"`) записывает свежий handoff/state в summary компакции и продолжает
  ту же сессию; без свежего checkpoint host-компакция остаётся lossy и
  действует `maxCompactions`. `hardStopMode: "note" | "block" | "handoff"`
  (по умолчанию
  `"note"`) включает отказ дорогим инструментам после стопа; `autoCompact`
  (по умолчанию `false`) просит у хоста одну компакцию на мягком пороге, если
  есть `ctx.session.compact`. `scope: "slice" | "session"` (по умолчанию
  `"slice"`) суммирует жёсткий бюджет промпта по root-сессии и её потомкам из
  session index (`"session"` возвращает подсчёт по сессии); сессии, созданные
  до загрузки плагина, в этот индекс не попадают (`not_verified` на живом
  хосте). Счётчики персистятся на сессию и сливаются при reload.
- `costPolicy` — warning-only политика вариантов модели: `max` ожидается у
  `orchestrator`/`arbiter`/`redteam`; механическим агентам — `default`.
  Предупреждения покрывают kit- и host-агентов (`general`, `explore`) во время
  запроса; модель не переписывается. По умолчанию:
  `{ enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] }`.
- `toolOutputGuard` — урезает большие выводы `shell`/`bash`/`webfetch`/`grep`/
  `websearch` (точные имена и prefix-шаблоны `browse_*`/`mcp.*` настраиваются),
  считает каждый завершённый вывод в opt-in бюджете сессии
  (`maxCharsPerSession`, по умолчанию `0` = выключен; `sessionMode: "note" |
  "stop"`, по умолчанию `"note"`) и ставит один advisory на protected-вывод
  `read`/`execute`/`subagent` выше `advisoryChars` (по умолчанию 50000).
- `auditBudget` — одно мягкое напоминание `empiric`/`invariant` на 150
  tool-вызовов; инструменты не блокирует. `includeHostAgents: true` (по
  умолчанию `false`) добавляет `general`/`explore`/`fix-runner`. По умолчанию:
  `{ enabled: true, softToolCalls: 150, agents: ["empiric", "invariant"], includeHostAgents: false }`.
- `costGuard` — телеметрия стоимости/кэша из step-событий (V1
  `message.updated`, V2 `session.step.*`), кумулятивный фолбэк
  `session.usage.updated` / `session.get` на terminal-событиях и одно
  напоминание о холодном кэше к следующему контексту. Он сообщает стоимость, но
  не вводит жёсткий лимит в USD.
- `sessionJournal` — персист протокольных событий (напоминания, компакции,
  команды, валидации, loop/artifact-снимки, факты `cost-note` о холодном кэше) в
  хранилище плагина; включён по умолчанию, последние 200 событий на сессию.
- `protocolGuard` — метрика цикла по правкам в исходники и артефактный гейт
  root-сессии: предупреждение на следующем контексте, если правки прошли без
  полного цикла `empiric`+`invariant` → `fix-runner` или если срез закончился
  без артефакта handoff/state и без отчёта. После перезагрузки метрика цикла
  читается обратно из журнала протокола.
- `team` — настройка командного ядра (режимы team/full): `defaultEnabled` (по
  умолчанию `true`; командный режим включён для новых корней, `false`
  возвращает opt-in через `team_mode`), `maxTasks` (256 неудалённых задач),
  `leaseMs` (120000; шаговое событие
  продлевает истекающую аренду, просроченную аренду можно забрать по CAS),
  `maxMessageBytes` (65536), `maxPendingMessagesPerMember` (64),
  `maxMessagesKept` (500), `waitDefaultMs` (10000), `waitMaxMs` (60000),
  `requireEvidence` (по умолчанию `true` в `full`, `false` в `team`),
  `writerTtlMs` (30000; один живой писатель на корень, второй инстанс получает
  `TEAM_FENCED`, пока claim свеж) и `maxLogEvents` (2000; выше — журнал
  сворачивается в checkpoint).

Неверные значения игнорируются с предупреждением `[orchestrator.uni] …`. Полный
справочник опций:
[Модели](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#модели),
[Локаль](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#локаль),
[Гигиена сессии](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#гигиена-сессии)
и
[Цикл и артефакты](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#цикл-и-артефакты).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Быстрый старт

**Быстрый старт использует аудиторский цикл.** Режим по умолчанию `"light"`
уже регистрирует `orchestrator` и аудиторских субагентов (включая
`fix-runner`); задайте `"mode": "full"` в опциях плагина (см.
[Настройку](#настройка)), чтобы добавить командное ядро, write/protocol
guard'ы и гейт доказательств.

1. Установите плагин, перезапустите OpenCode и откройте сессию в каталоге
   проекта.
2. Задайте `model` — или оставьте пусто, чтобы субагенты наследовали модель
   сессии.
3. Дайте оркестратору срез. Пример: `Проведи аудит src/duration.ts:
   воспроизведи баг parseDuration("1h30m"), исправь и докажи закрытие.`
4. Что произойдёт: `factcheck` проверит актуальность; `empiric` и `invariant`
   проведут аудит состояния и вернут SGR-отчёты; `arbiter` разберёт споры;
   `fix-runner` применит список правок; `meta` и `redteam` проведут гейт
   приёмки, если срез — релизный кандидат. Отчёты и артефакты состояния
   остаются в `reports/`, `docs/planning/` и `audit-*`.
5. Используйте `/spec` перед реализацией, `/agents-md` для `AGENTS.md` и
   `/handoff`, чтобы закрыть срез в `docs/planning/handoff-<YYYY-MM-DD>.md`.

Ожидайте от минут до десятков минут на срез — в зависимости от объёма и модели.
Измеренный baseline (6 коротких eval-ячеек) занял около 21 минуты суммарно и
стоил $0.126; реальный аудит на реальной кодовой базе не измерялся. Бюджеты —
opt-in: см. [Стоимость](#стоимость), прежде чем направлять комплект на большую
задачу.

### Термины

- **Срез (slice)** — ограниченная единица работы: root-сессия и её потомки из
  session index с критериями приёмки. Срез заканчивается handoff.
- **SGR** — структурированный JSON-отчёт с полем `schema`, который возвращают
  аудиторы; `tools.orch_uni.validate_report` валидирует его по поставляемой
  схеме.
- **Ready** — все находки обработаны: закрыты или осознанно приняты с
  доказательствами. Ready — не «ноль находок».
- **Владелец (owner)** — человек, который задаёт объём и приоритет и принимает
  риск, когда вопрос недоказуем.
- **`not_verified`** — явно не подтверждено, например на живом хосте или
  проверкой; это не синоним «пройдено».

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Проверки

```sh
npm test
npm run verify:kit
npm run smoke:live
# исторический baseline: 3 ячейки, на которых он снят; его promptHashes сняты
# до правок промптов B5/B11, поэтому нужен явный --allow-stale-provenance
npm run eval -- --cases csv-split-line,parse-duration,normalize-tags --gate --allow-stale-provenance --baseline eval/baselines/head-2026-12-09.json
# authored 4-й кейс: собственные baseline (модель должна совпадать с baseline;
# эти файлы тоже исторические — тот же opt-in)
npm run eval -- --cases merge-intervals --gate --allow-stale-provenance --baseline eval/baselines/merge-flash-2026-12-10.json
npm run eval -- --cases merge-intervals --model empiric=deepseek/deepseek-v4-pro --model invariant=deepseek/deepseek-v4-pro --gate --allow-stale-provenance --baseline eval/baselines/merge-v4pro-2026-12-10.json
```

- `npm test` сканирует только `./test/` и насчитывает **1212 тестов в 40 файлах** — 1210 проходят, 2 пропущены. Голый `bun test` из корня красный по
  замыслу: он подхватывает и специально падающие фикстуры в `eval/cases/`, и
  черновики в `lab/`; используйте `npm test`.
- `npm run verify:kit` прогоняет locale parity, release truth, тесты и их
  count-guard, Biome и `tsc --noEmit` (6/6 на этом чекауте). Нужен git-чекаут с
  подтянутыми тегами; в npm-пакете нет `tools/`, кроме `tools/diff-context.ts`
  (`stand: unavailable`).
- `bun tools/diff-context.ts --base <sha> [--head <sha>]` собирает diff-scoped
  контекст для аудита PR/диапазона: `reports/context-<base>-<head>.md` с
  изменёнными файлами, hunks `unified=3`, callers, related tests и картой репо.
  `--max-files`/`--max-bytes` ограничивают размер; вывод детерминирован (без
  timestamp/random в префиксе, без модели и сети). С 0.14.1 инструмент входит
  в npm-тарбол. Аудиторский режим кладёт
  файл в бриф, а аудиторы добирают файлы только по `not_verified`/`truncated`.
- `npm run smoke:live` поднимает настоящий OpenCode CLI на этом чекауте как
  `file://`-плагин. Нужен авторизованный CLI (workflow передаёт секрет
  `DEEPSEEK_API_KEY`); rc=2 означает, что бинарь не найден и смоук пропущен, а
  не пройден. `--keep` оставляет временный проект.
- `npm run smoke:team`, `smoke:team:peer`, `smoke:team:full`,
  `smoke:team:lease` и `smoke:team:interrupt` проверяют командное ядро вживую:
  первый прогоняет общую
  доску задач на небольшой файловой задаче и сверяет долговечный журнал в базе
  OpenCode; второй запускает настоящего субагента-тиммейта, который забирает
  задачу, пишет файл и шлёт сообщение лиду (`send_message` + `wait_agent`);
  третий проверяет профиль `"full"` (отказ evidence gate, затем завершение с
  `report:empiric/v1`; отказ path-root write guard на ссылке из артефактного
  корня); четвёртый запускает два реальных процесса CLI на одной сессии и
  проверяет перехват писателя (epoch 2) и reclaim просроченной аренды
  (`staleLeaseReclaims = 1`); пятый поднимает `opencode serve`, создаёт занятую
  дочернюю сессию через HTTP API и проверяет, что `interrupt_agent` лида
  останавливает её (`outcome=interrupted` раньше конца долгой команды). Те же
  правила бинаря, авторизации и
  rc=2-пропуска, что у `smoke:live`. `npm run eval:team` — живая командная
  eval-ячейка (лид + тиммейт) со всеми пятью командными метриками и baseline
  (`eval/baselines/team-csv-split-line-2026-12-21.json`).
- `npm run smoke:mode` поднимает `opencode serve` с плагином в `"light"` и
  проверяет переключение режимов без перезапуска: `/uni` есть в списке команд,
  `light` уже отдаёт девять kit-агентов (включая `orchestrator`), `/uni team` и
  RPC `setMode full` переключают живой режим, сохраняя их, а `resetMode`
  возвращает `light` с зарегистрированным оркестратором.
- `npm run eval -- --gate --baseline <path>` падает с rc=1 при регрессии
  относительно baseline (пороги — в
  [`eval/README.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/eval/README.md)).
  Gate-прогон обязан покрывать ровно ячейки baseline: `head-2026-12-09.json`
  содержит 3 исторических кейса (`--cases csv-split-line,parse-duration,normalize-tags`);
  authored 4-й кейс `merge-intervals` имеет собственные baseline
  (`merge-flash-2026-12-10.json`, `merge-v4pro-2026-12-10.json`), поэтому
  гейтится отдельно с `--cases merge-intervals` и соответствующей `--model`.
  Правка промптов инвалидирует старый baseline по `promptHashes` (по умолчанию
  fail-closed): перед использованием как регрессионного gate снимите новый
  baseline или осознанно передайте `--allow-stale-provenance`. Три исторических
  gate-baseline (`head-2026-12-09.json`, `merge-flash-2026-12-10.json`,
  `merge-v4pro-2026-12-10.json`) сняты до правок промптов B5/B11, поэтому их
  `promptHashes` устарели относительно текущих `agents/*`. С флагом расхождение
  `locale`/`promptHashes` печатается как `provenance warning: ...`, а gate
  по-прежнему проверяет все метрики и полноту прогона
  (`gate: PASS (provenance warning: ...)`); без флага то же расхождение даёт
  rc=1. Baseline, снятый с текущих промптов, флага не требует; baseline без
  блока `provenance` падает даже с флагом.
  Каждая песочница eval получает `opencode.json` со ссылкой на этот чекаут
  (`--plugin` / `EVAL_PLUGIN_PATH` меняют источник), поэтому глобальный конфиг
  не подменит опубликованный пакет.

CI работает на Ubuntu, Windows и macOS; macOS-job (`macos-latest`) прогоняет
typecheck, тесты и lint, а также `bun tools/kit-verify.ts` на полной истории
(теги нужны для `git describe`) и `bun tools/pack-smoke.ts`; release и
commitlint остаются в своих workflow.

Live-smoke workflow — manual-first. Ручной `workflow_dispatch` не требует
переменной и никогда не запускается сам; гейтится только ночной schedule, через
repository variable `OPENCODE_LIVE_SMOKE=true`. По умолчанию автоматического
расхода нет. Задайте repository secret `DEEPSEEK_API_KEY`; любой запуск с пустым
ключом падает на preflight, а не пропускается. Необязательные repository
variables:

- `OPENCODE_SMOKE_MODEL` — модель для обоих smoke-скриптов (по умолчанию
  `deepseek/deepseek-flash`);
- `LIVE_SMOKE_RUNNER` — label runner'а для self-hosted runner с готовым и
  авторизованным CLI (по умолчанию `ubuntu-latest`);
- `LIVE_SMOKE_SKIP_INSTALL=true` — оставить этот CLI вместо установки
  `@opencode/cli@2.5.1`.

**Жёсткий лимит расхода.** DeepSeek не предоставляет per-key spend limit:
ключи делят баланс аккаунта. Для жёсткого лимита используйте отдельный
DeepSeek-аккаунт с малым prepaid-балансом или gateway с бюджетом на ключ, и
положите этот ключ в `DEEPSEEK_API_KEY`.

Промпты смоука минимальны: запуск стоит заметно меньше $0.01–0.02. Ежедневный
ночной запуск — примерно $0.1–0.6/мес, если его включить. rc=2 любого скрипта
означает, что CLI не найден и смоук пропущен, а не пройден. macOS получает
CI-проверки, но не support-гарантию.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Модель безопасности

Комплект — протокол для работы агентов, а не граница безопасности. Он снижает
риск случайных записей и самооценки; он не изолирует враждебный код.

### Защита записи

- У оркестратора `edit` запрещён на `*`; решение принимает permission hook по
  артефактному корню. Доступные для записи артефактные пути — `reports/`,
  `docs/planning/**/*.md`, каталоги `audit-*` и корневые артефактные файлы
  (`case-*`, `risks-*`, `handoff-*`, `decisions-*`, `state.md`).
- Корни исходников (`src`, `lib`, `test`, `tests`, `agents`, `tools`, `schemas`,
  `eval`, `.github`) запрещены даже под артефактным префиксом. Путь вне
  каталога сессии запрещён.
- Для allow realpath-containment резолвит корень локации, артефактный корень и
  цель. Junction или symlink, который реально выходит за артефактный корень
  (включая сам корень `reports → src`), отклоняется. Существующая цель-файл —
  hardlink (`nlink > 1`, например на исходник) — тоже deny; обычные файлы,
  каталоги и новые файлы не затрагиваются. Ошибка realpath — deny с
  однократным warning; отсутствующая локация сессии сохраняет лексический
  ответ.
- На Windows хвостовые точки и пробелы сворачиваются перед сравнением;
  `.. `-подобные сегменты, которые Windows может разрешить как родителя,
  отклоняются. TOCTOU между realpath и фактической записью остаётся принятым
  риском. Таймаут realpath 250 мс даёт deny, но не отменяет уже запущенный
  запрос на мёртвой ФС (`needs_decision`; fail-closed сохраняется).
- В части host-error путей guard fail-open: сломанный guard не ломает сессию.
  Эти пути записаны в принятых рисках.

### Аудиторы и read-only

Аудиторы read-only на уровне инструментов для `edit`/`write`/`patch`; промпт
запрещает все остальные записи. `shell` остаётся для проверок, поэтому запись
через shell (redirect, `sed -i`, `tee`) возможна — это документированный обход и
принятый риск (I-M15). `meta` и `redteam` проводят гейт качества отчётов и
приёмки; это по-прежнему LLM-агенты, а не формальный верификатор.

### Чего guard не делает

- Не даёт изоляции ОС, контейнера, процесса, сети или файловой системы.
- Не останавливает запись через shell; он защищает `edit`-записи и
  path-bearing инструменты.
- Не защищает от враждебного процесса, атакующего под тем же пользователем, или
  кода, который выполняется вне хуков плагина.
- Не вводит жёсткий бюджет в USD; `hardStopMode: "block"` — политика бюджета
  промпта, а не средство безопасности.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Ограничения и принятые риски

- **Eval — это smoke/регрессионный стенд, а не доказательство качества.** Он
  покрывает 4 кейса (3 исторических + 1 authored external oracle) × 2 роли.
  Историческая находка S5 в `parse-duration` по-прежнему не покрыта (recall 0.83);
  authored-оракул `merge-intervals` (2 роли × 2 повтора × 2 модели) дал recall и
  recall MAJOR 1.00 во всех 8 прогонах: $0.1045 (flash) и $0.2542 (v4-pro), gate
  PASS при $0.1038. Ключ написан maintainer'ом из спеки, а не независимым третьим;
  один кейс и два повтора не доказывают качество на реальных задачах.
- **Результат зависит от модели и хоста.** Промпты, варианты модели, версии
  хоста и формы событий меняют поведение; комплект фиксирует provenance для
  eval-прогонов, но не делает LLM детерминированной.
- **Независимого или стороннего benchmark нет.** W9b — внутренний A/B против
  baseline на 16 authored-задачах с одной моделью (flash), а не сравнение с
  `oh-my-opencode` или другим инструментом. pr-world (2026-12-15,
  [отчёт](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md))
  — внутренний real-world benchmark на 15 валидных задачах из реальных
  fix-коммитов: standalone `build`-агент прошёл 13/15, а комплект (с
  исправленным в 0.15.0 триггером audit-slice в orchestrator) — 12/15 после
  adjudication core-дефектов (11/15 strict) при примерно 9.7× total / 13.6×
  median cost и 6.1× median wall time. Аудиторский цикл комплекта работает на
  реальном коде (15/15 прогонов с отчётами), но на этом наборе не показано, что
  он исправляет больше реальных багов.
- **Live CI требует auth и не имеет per-key лимита.** Live-smoke workflow —
  manual-first: `workflow_dispatch` запускается без переменной, ночной schedule
  — только с `OPENCODE_LIVE_SMOKE=true` (по умолчанию авторасхода нет), а
  preflight падает, если секрет `DEEPSEEK_API_KEY` пуст. У DeepSeek нет
  per-key spend limit; жёсткий лимит требует отдельного prepaid-аккаунта или
  gateway с бюджетом. Без доступного CLI оба smoke-скрипта завершаются rc=2
  (skip), и это не pass.
- **Историческое дерево тега `v0.10.0` устарело.** Тег (и собранный из него
  npm-tarball) несёт `package.json` 0.1.0 и README, где всё ещё указан 0.5.1;
  рабочее дерево HEAD — исправленное дерево 0.10.0. История не переписывается.
  `bun tools/release-truth.ts --release` читает дерево тега и сообщает
  расхождение; проверка HEAD по умолчанию смотрит рабочее дерево, а каждый
  следующий релиз проверяется по своему тегу.
- **Prompt budget — проверяемый контракт, а не runtime-лимит.** Тесты требуют
  orchestrator ≤ 2350 оценочных токенов, call-mechanics ≤ 3350,
  process-ready-loop ≤ 1000, root-runbook ≤ 3200, instruction-other-session
  ≤ 2250, каждый промпт роли (factcheck, empiric, invariant, arbiter, meta,
  redteam, fix-runner, context-lint) в своём потолке, а обязательные процессные
  документы (orchestrator + call-mechanics + process-ready-loop) ≤ 6670
  суммарно; у on-demand документов свои потолки.
- **Платформы:** CI прогоняет проверки на Windows, Linux и macOS. macOS
  тестируется, но support-гарантии нет.
- **Один maintainer:** ревью и исправления могут занимать время; support-контракта
  нет.
- **Стоимость и длительность реального аудита не измерены.** Записанные цифры
  есть только у eval-стенда и live smoke.

### Принятые риски

Исторические регистры
[`risks-p0-cost.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/risks-p0-cost.md)
и
[`risks-p1-cost.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/risks-p1-cost.md)
фиксируют принятые риски на указанных в каждом регистре ревизиях (до 0.10.0).
Они покрывают, среди прочего, обход через shell, TOCTOU, fail-open
host-error пути, предположения о форме событий и `not_verified` пункты живого
хоста. Live-HEAD end-to-end smoke в этих регистрах был outstanding;
`bun tools/live-smoke.ts` теперь существует как запускаемая проверка, но этот
README не заявляет сохранённый pass на каждом хосте. Регистры исторические и не
переписываются.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Когда не использовать

- **Когда нужна граница безопасности.** Если задача требует песочницы для
  враждебного кода, изоляции процесса или гарантии, что агент не запишет за
  пределы каталога, используйте настоящий sandbox. Этот комплект — не он.
- **Когда нужна строгая воспроизводимость или audit compliance.** LLM-отчёты
  зависят от модели и хоста; eval-стенд небольшой. Комплект не является
  сертифицированным или детерминированным compliance-инструментом.
- **В CI без авторизованного OpenCode CLI**, если ожидаете запуск live smoke: он
  пропустится с rc=2, а skip — не pass.
- **Для рутинного кода и cost-sensitive задач.** W9b измерил около 6.4×
  стоимости ради +10.3 п.п. recall; если обычный baseline и так находит
  дефекты или расход токенов — ограничение, цикл не окупается. Для PR/range
  используйте diff-scope, а не whole-case аудит.
- **Для маленьких одноразовых правок.** Цикл добавляет агентов, артефакты и
  overhead промпта; одну правку дешевле сделать в обычной сессии.
- **Если нужна support-гарантия платформы (включая macOS) или результат
  внешнего benchmark.** CI проверяет macOS, но ни одна платформа не является
  support-контрактом, и внешний benchmark не заявлен.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Стоимость

Таблица — регрессионный baseline, а не прайс-лист. Историческая часть — из
`eval/baselines/head-2026-12-09.json`: 3 исторических кейса × 2 роли, модель
`deepseek/deepseek-flash`, прогон на дереве 0.10.0 (коммит `0eb6a59`),
2026-12-09. Сейчас стенд покрывает 4 кейса (3 исторических + 1 authored external
oracle).

| Кейс             | Роль      | Recall | Recall MAJOR | Стоимость (USD) |
| ---------------- | --------- | ------ | ------------ | --------------- |
| `csv-split-line` | `empiric` | 1.00   | 1.00         | 0.0257          |
| `csv-split-line` | `invariant` | 1.00   | 1.00         | 0.0221          |
| `normalize-tags` | `empiric` | 1.00   | 1.00         | 0.0135          |
| `normalize-tags` | `invariant` | 1.00   | 1.00         | 0.0160          |
| `parse-duration` | `empiric` | 0.83   | 1.00         | 0.0279          |
| `parse-duration` | `invariant` | 0.83   | 1.00         | 0.0211          |

Итог: 6/6 валидных отчётов, MAJOR recall 1.00, $0.1264 при стоп-лимите $0.50.
Ячейки `parse-duration` не находят S5 обеими ролями; MAJOR recall равен 1.00,
потому что S5 не MAJOR в ключе. Повторный прогон после prompt diet на текущем
HEAD (`eval/results/20261209-221914`) сохранил 6/6 валидных и стоил $0.1161;
те же правила gate проходят против этого baseline.

Матрица оракула `merge-intervals` (2 роли × 2 повтора, 2026-12-10) дала recall и
recall MAJOR 1.00 во всех 8 прогонах: $0.1045 на `deepseek/deepseek-flash`
(`merge-flash-2026-12-10.json`) и $0.2542 на `deepseek/deepseek-v4-pro`
(`merge-v4pro-2026-12-10.json`); gate-повтор против flash-baseline прошёл при
$0.1038. Один authored-кейс, ключ написан maintainer'ом — это доказательство
работы стенда, а не benchmark качества на реальных задачах.

**W9b (0.14.0, 16 authored-задач, flash).** A/B против того же baseline-агента
дал Δ recall **+10.3 п.п.** (95% CI 2.1–20.5), recall 1.00 на всех defect-кейсах,
FP на clean-кейсах 0 и H1/H2/H3 pass. Стоимость — **6.40×** от baseline против
**6.11×** у 0.13.0: улучшения нет. W1a prompt diet безопасен, но полный набор
не подешевел (−6.1% на A/B из 4 задач не воспроизвёлся); W1b (compact output)
и W3 (router) отклонены. W2a diff-scope — отдельный выигрыш для PR/range:
−32% (defect) / −50% (clean) cost на diff-фикстуре; на whole-case W9b он не
применяется.
0.14.1 был только упаковкой, а 0.14.2 закрыл мелкие остатки; промпты и агенты
те же, поэтому результаты применимы. Детали:
[бенчмарк](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md),
[analysis](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-analysis.md),
[handoff](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/handoff-2026-12-14.md).

Live smoke — один короткий промпт (примерно $0.002 на модели смоука), это не
сохранённый замер. Реальный аудит на реальном проекте — много файлов, несколько
кругов, правки — **не измерен**; стоимость растёт с размером промпта, моделью и
числом кругов.

Плагин не вводит жёсткий лимит в USD: `costGuard` — телеметрия, `sessionGuard`
ограничивает токены промпта, а `--limit-usd` относится к `eval`. Лимиты
ставит пользователь — начинайте с малого среза, зафиксированной модели и явных
`--limit-usd` / бюджетов сессии. Цены и поведение моделей могут меняться без
предупреждения; цифры выше — не гарантия.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Сравнение

**Независимого или стороннего benchmark пока нет** — против `oh-my-opencode`
или другого инструмента. W9b — внутренний A/B против standalone
baseline-агента на authored-задачах; он подтверждает преимущество по recall
там, но не общее утверждение о лучшем коде или меньшей стоимости. pr-world —
внутренний real-world benchmark на fix-задачах (2026-12-15,
[отчёт](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md))
— был прогнан и не показал преимущества на fix-задачах (standalone baseline
13/15 против kit 12/15 после adjudication).

Концептуально комплект отличается тремя вещами:

- **Разделение:** писатель не оценивает свою работу; read-only аудиторы и
  отдельный писатель закрывают находки.
- **Доказательства:** находки — это SGR-отчёты с воспроизведениями и
  доказательствами, а детерминированный валидатор проверяет их форму; цикл
  идёт, пока все находки не обработаны.
- **Процесс:** бюджеты среза, handoff-артефакты и регистры принятых рисков —
  часть комплекта, а не запоздалая мысль.

Плата за это — overhead: больше ролей и больше токенов, чем в one-agent сессии.
W9b измерил его как около 6.4× стоимости при +10.3 п.п. recall на
authored-задачах; это условный выигрыш для high-stakes аудита, а не общее
снижение стоимости. Более широкий product claim по-прежнему не подтверждён:
pr-world не показал преимущества на fix-задачах на 15 валидных real
fix-коммитах.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Дорожная карта

Запланированная работа и известные проблемы — в [issue tracker][issues-url].
Рабочий план —
[`docs/planning/plan-improvements-2026-12-09.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/plan-improvements-2026-12-09.md);
handoff среза пишется в `docs/planning/handoff-<YYYY-MM-DD>.md`.

- **W8 — декомпозиция (выполнено):** `session-budget` разбит на модули до
  1.5k строк (W8b/W8c), `protocol-guard` — на
  `lib/protocol-guard/{options,state,artifacts,persist,writes,runtime}.ts`,
  `context-lint` — на `lib/context-lint/*`, `tools` — на `lib/tools/*`, каждый
  за неизменным barrel-файлом и каждый модуль меньше 700 строк; граф импортов
  `lib` ацикличен, это стережёт `test/import-graph.test.ts`.
- **Переключение режимов на лету + Desktop UI (выполнено):** `/uni`, RPC
  `orchestrator.uni` и пилюля/строка Settings в Desktop переключают
  `light`/`team`/`full` без переустановки и перезапуска; выбор хранится для
  каталога рабочей области. Проверено юнит/интеграционными тестами и
  `tools/live-mode-smoke.ts` на реальном сервере OpenCode
  (`light → team → full → light`).
- **W6b — внешний oracle и multi-model eval:** независимый ключ, 5–10 реальных
  задач, 2–3 модели, повторные прогоны и provenance.
- **W9 — benchmark и документация:** W9b выполнен (16 authored-задач, flash:
  +10.3 п.п. recall при 6.40× cost); D1 зафиксировал позиционирование как
  личный/нишевый kit. Token-план закрыт (W1b/W3 отклонены; W2a diff-scope
  поставляется для PR/range). pr-world выполнен (15 валидных кейсов из реальных
  fix-коммитов; baseline 13/15 против kit 12/15 после adjudication; исправление
  триггера audit-slice в orchestrator вышло в 0.15.0;
  [отчёт](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md)).
  Опционально остаётся: независимый/сторонний benchmark и повторы на нескольких
  моделях — только если pursue более широкий product claim.

Опубликованные версии и заметки о релизах — в [npm][npm-url] и
[GitHub Releases][releases-url]; фиксируйте протестированную версию. До 1.0
ломающее изменение повышает минорную версию.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Участие, контакты, лицензия

### Участие

См.
[`CONTRIBUTING.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md).
Сделайте форк, создайте ветку, закоммитьте по
[Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`,
`docs:`; формат проверяет `commitlint`), запушьте и откройте pull request. `ru` —
референсная локаль, `en` должен её зеркалировать. После правки агентов или
доков запустите `npm run check:locales`; после правки README — `npm test`
(паритет заголовков и фенсов). У проекта один maintainer: вклад приветствуется,
но время ревью не гарантировано.

### Контакты

Вопросы, баги и предложения: [GitHub Issues][issues-url].

Ссылка на проект: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]

### Лицензия

Распространяется по лицензии MIT. См.
[`LICENSE`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).

### Благодарности

- [Best-README-Template](https://github.com/othneildrew/Best-README-Template) — структура README.
- [Документация OpenCode V2 по плагинам](https://opencode.ai/v2/docs/build/plugins) — API плагинов.
- [shields.io](https://shields.io) — badges.
- [Bun](https://bun.sh), [Biome](https://biomejs.org) и
  [semantic-release](https://semantic-release.gitbook.io/) — инструменты.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

[npm-shield]: https://img.shields.io/npm/v/opencode-orchestrator-uni?style=for-the-badge
[npm-url]: https://www.npmjs.com/package/opencode-orchestrator-uni
[ci-shield]: https://img.shields.io/github/actions/workflow/status/OniVe/opencode-orchestrator-uni/ci.yml?branch=main&style=for-the-badge
[ci-url]: https://github.com/OniVe/opencode-orchestrator-uni/actions/workflows/ci.yml
[license-shield]: https://img.shields.io/github/license/OniVe/opencode-orchestrator-uni?style=for-the-badge
[license-url]: https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE
[opencode-shield]: https://img.shields.io/badge/OpenCode-V2-000000?style=for-the-badge
[opencode-url]: https://opencode.ai/v2/docs/build/plugins
[repo-url]: https://github.com/OniVe/opencode-orchestrator-uni
[issues-url]: https://github.com/OniVe/opencode-orchestrator-uni/issues
[releases-url]: https://github.com/OniVe/opencode-orchestrator-uni/releases
