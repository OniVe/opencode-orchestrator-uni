<a id="readme-top"></a>

# opencode-orchestrator-uni

[![npm version][npm-shield]][npm-url]
[![CI][ci-shield]][ci-url]
[![License][license-shield]][license-url]
[![OpenCode V2][opencode-shield]][opencode-url]

[English](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/README.md) · **Русский**

Плагин [OpenCode V2](https://opencode.ai/v2/docs/build/plugins), который превращает работу над кодом в аудиторский цикл, опирающийся на доказательства. Сессии агентов дрейфуют: одна и та же модель пишет код, сама оценивает результат и сама отчитывается об успехе. Этот плагин разделяет эти роли. Корневой оркестратор планирует и делегирует; read-only аудиторы воспроизводят дефекты и проверяют инварианты; единственный `fix-runner` применяет только подтверждённые исправления; детерминированные инструменты валидируют отчёты и снимки.

Пакет `opencode-orchestrator-uni`, id плагина `orchestrator.uni`. Для аудитов, где пропущенный дефект дороже лишних токенов, а не для рутинных одноразовых правок. Работает в OpenCode CLI и Desktop; шага сборки нет (`index.ts` — поставляемая точка входа).

## Как это работает

1. Вы даёте оркестратору **ограниченный срез**: файл, диапазон диффа или небольшую фичу с критериями приёмки.
2. `factcheck` быстро проверяет актуальность (уже сделано / устарело). `empiric` и `invariant` параллельно проводят read-only аудит: воспроизведения, замеры и первоисточники против состояний, отмен, гонок и враждебного ввода. Каждый возвращает структурированный SGR-отчёт; `tools.orch_uni.validate_report` проверяет его форму по поставляемой схеме.
3. Спорные находки уходят в `arbiter`.
4. `fix-runner` — единственный, кто правит исходники. Он применяет список исправлений по подтверждённым находкам и доказывает закрытие проверками и доказательствами.
5. Срез переаудируется, пока каждая находка не закрыта или осознанно принята с доказательствами. Для релизных кандидатов дополнительно проходят `meta` (гейт качества отчётов) и `redteam` (приёмочный ред-тим, который пытается опровергнуть заявления).

**Это протокол, а не песочница.** Он определяет, кто и куда может писать и какое доказательство закрывает находку; он не изолирует процесс, сеть или shell. Аудиторы read-only на уровне разрешений инструментов и промпта, но `shell` остаётся для проверок, поэтому запись через shell — документированный обход.

## Быстрый старт

Установите плагин из npm и перезапустите OpenCode:

```sh
opencode plugin add opencode-orchestrator-uni
opencode service restart
```

Или добавьте запись сами в `~/.config/opencode/opencode.json(c)`. Пример ниже включает `full`; замените `mode` на `"light"` (по умолчанию) или `"team"`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "opencode-orchestrator-uni",
      "options": { "mode": "full" }
    }
  ]
}
```

Откройте сессию в проекте и дайте небольшой срез, например:

> `Проверь src/duration.ts: воспроизведи баг parseDuration("1h30m"), исправь и докажи закрытие.`

Один срез может занять от минут до десятков минут; начинайте с малого. Профиль можно переключить на лету без переустановки: введите `/uni` в сессии или используйте пилюлю `Uni · <mode>` в OpenCode Desktop (см. [Режимы](#режимы)). Режим действует на сессию: переключение одной сессии не влияет на другие, новая корневая сессия стартует с `options.mode`, дочерние наследуют режим корня; `/uni reset` возвращает эту сессию к `options.mode`.

Требования:

- **OpenCode 2.x** с V2 plugin API (поле `plugins`). Загрузчик V1 ожидает legacy-экспорт `server()` и этот плагин не загрузит.
- **Bun** для тестов и check-скриптов. Сборки и `dist/` нет.
- **Node.js 22.14+ и npm 11.5.1+** только для релизного тулинга и обёрток `npm run …`; для использования плагина Node не нужен.
- **Git-чекаут** для проверок репозитория (`npm test`, `verify:kit`, `check:locales`): dev-скрипты не входят в установленный пакет. Для live smoke нужен авторизованный OpenCode CLI — `rc=2` означает пропуск, а не успех.

## Режимы

| Режим | Что добавляет |
| --- | --- |
| `light` (по умолчанию) | Комплект оркестратора: `orchestrator`, аудиторские субагенты, `fix-runner`, read-only инструменты `orch_uni`, команды и гигиена сессии; в `light` Team-задачи пропускаются, командные инструменты скрыты из direct-tool запроса (`session.context` tools record) и отказывают при вызове (`TEAM_MODE_UNAVAILABLE`); code-mode хосты могут показывать их в каталоге `search`. |
| `team` | Добавляет командное ядро: общую долговечную доску задач, peer-inbox, аренды и десять командных инструментов. Доказательства при завершении необязательны (`options.team.requireEvidence` по умолчанию `false`). |
| `full` | Добавляет write guard, protocol guard и гейт доказательств: завершение явной Team-задачи по умолчанию требует доказательств (`requireEvidence` по умолчанию `true`). |

Каждая локация регистрирует одно статическое надмножество: одних и тех же kit-агентов, reference `audit-kit`, основные read-only инструменты, командные инструменты, команды, гигиену сессии, guard'ы и опции модели/локали/costPolicy. `options.mode` — режим по умолчанию для каждой новой корневой сессии. Явный выбор через `/uni` или Desktop хранится на корневой сессии (`orchestrator.uni/plugin-mode/v2/session/<rootSessionID>`) и наследуется её детьми; `/uni reset` удаляет его и возвращает сессию к `options.mode`. Переключение одной сессии никогда не пересобирает слой и не меняет другую: инструменты, командный сервис, write/protocol guard'ы и гейт доказательств определяют эффективный режим сессии/корня на каждый запрос, вызов инструмента и permission-событие. Старые per-workspace ключи `v1` игнорируются. Сам командный режим — отдельный переключатель на корне (`team_mode`), включён по умолчанию для новых корней в `team`/`full`.

В OpenCode Desktop этот же режим сессии есть в Settings › Plugins: строка **«Режим плагина»** с сегментированным контролом `light | team | full`, кнопкой возврата к режиму по умолчанию и источником режима (`options.mode` или явный выбор `/uni`); без открытой сессии показывается подсказка «Откройте сессию…». Пилюля `Uni · <mode>` над полем ввода открывает поповер с полным двухстрочным описанием каждого режима, отмечает текущий и предлагает вернуть режим по умолчанию; GUI кэширует состояние по сессии и следит за событиями `changed` по `sessionID`. GUI-плагины Desktop экспериментальные (OpenCode Desktop 2.6.6); Desktop один раз спрашивает подтверждение включения плагина и его capability.

## Что входит

| Агент | Режим | Роль |
| --- | --- | --- |
| `orchestrator` | primary | Планирует, делегирует правки, ведёт аудиторский цикл и пишет артефакты аудита/состояния |
| `factcheck` | subagent | Read-only: пред-проход на устаревание («уже сделано» / устарело) |
| `empiric` | subagent | Read-only: воспроизведения, замеры, первоисточники |
| `invariant` | subagent | Read-only: состояния, отмены, гонки, враждебный ввод |
| `arbiter` | subagent | Read-only: разбирает только спорные находки |
| `meta` | subagent | Read-only: мета-аудит отчётов (гейт pass/fail) |
| `redteam` | subagent | Read-only: приёмочный ред-тим для релизных ворот |
| `context-lint` | subagent | Read-only: аудит `AGENTS.md` / `SPEC.md` на token-эффективность |
| `fix-runner` | subagent | Пишущий: применяет список правок и доказывает закрытие |

Все агенты поставляются без модели (настройте её или унаследуйте модель сессии). «Read-only» значит, что `edit`/`write`/`patch` запрещены и промпт запрещает запись; `shell` остаётся для проверок.

**Инструменты** живут в пространстве имён `orch_uni`:

- Основные, в каждом режиме: `tools.orch_uni.validate_report` (валидация SGR по схеме), `context_lint` (детерминированные проверки `AGENTS.md`/`SPEC.md`/`CLAUDE.md`), `snapshot` (хэш каталога), `sessions` (статистика дочерних сессий), `session_stats` (счётчики и лимиты протокола), плюс `list_tools` для обнаружения.
- Командные, в `team`/`full` (зарегистрированы всегда; в `light` скрыты из direct-tool запроса и отказывают `TEAM_MODE_UNAVAILABLE`, но code-mode хосты могут показывать их в `search`): `team_mode`, `team_task_create`, `team_task_get`, `team_task_update`, `team_task_list`, `send_message`, `list_agents`, `wait_agent`, `interrupt_agent`, `team_stats`.

**Команды** запускают workflow-промпты в текущей сессии, а не пишут файлы сами (исключение — `/uni`, она напрямую переключает режим сервера):

| Команда | Что делает |
| --- | --- |
| `/agents-md` | Черновик или аудит `AGENTS.md`: шаблон token-эффективности, `context_lint`, `context-lint`, подтверждение перед записью |
| `/spec` | Черновик или аудит `SPEC.md`: бриф, уточняющие вопросы, EARS/критерии приёмки/трассировка, подтверждение перед записью |
| `/handoff` | Закрывает срез с фактами сессии и рабочего дерева; пишет `docs/planning/handoff-<YYYY-MM-DD>.md` и предлагает начать следующий срез в новой сессии |
| `/uni` | Показывает или переключает режим этой сессии: `/uni`, `/uni light`, `/uni team`, `/uni full`, `/uni reset` |

В `full` write guard запрещает `edit` оркестратору и разрешает только артефактные пути внутри каталога сессии (`reports/`, `docs/planning/**/*.md`, `audit-*`, корневые артефакты вроде `state.md`, `handoff-*`, `risks-*`). Известные корни исходников (`src`, `lib`, `test`, `agents`, `tools`, …) остаются запрещены.

## Team-задачи, /goal и панель Team

Team — это живое дерево сессий корня: корень — лид, проиндексированные потомки — участники. Состояние — append-only журнал на корень в хранилище плагина, с compare-and-set ревизиями, DAG зависимостей, арендами, одним живым писателем на корень и идемпотентным peer-inbox. Командные инструменты не добавляют статического текста в системный промпт; в `team`/`full` каждая корневая и дочерняя сессия получает короткую транзиентную хвостовую `role:"system"`-заметку с протоколом координации (не часть кэшируемого префикса).

**Явные задачи — аудируемые единицы работы.** В `team` и `full` корень ведёт каждую делегированную ветку через `team_task_create`, `team_task_update` и `team_task_list` (плюс `team_task_get`). В `full` `complete` по умолчанию требует хотя бы одной ссылки-доказательства — `snapshot:<sha256>`, `report:<schema>/v1`, `test:<name>` или `diff:<ref>`; в `team` доказательства необязательны. Явный `options.team.requireEvidence` побеждает оба дефолта.

**Протокол.** Лид создаёт задачу через `team_task_create`, передаёт её `task_id` в задании ребёнку (`subagent`) и просит ребёнка `claim` → выполнить → `complete` (в `full` с `evidence`) → `send_message` лиду; затем лид вызывает `list_agents` и `wait_agent`. Участник читает `team_task_list`/`team_task_get`, забирает задачу через `team_task_update`, завершает (в `full` с доказательствами), шлёт сообщение лиду и ждёт (`wait_agent`, `timeout_ms` обрезается до `options.team.waitMaxMs`). Изменения задач и режима не будят `wait_agent`; сообщения доставляются через `send_message` — читай их `wait_agent` (пробуждение бездействующей сессии — по дефолту хоста). Если Team-инструменты отвечают `TEAM_DISABLED`, командный режим выключен; лид может включить его через `team_mode({enabled:true})`. Правило завершения: лид не подтверждает отчёт ответным сообщением (без ack); участник после `send_message` лиду завершает работу и на подтверждения не отвечает; обмен только по делу. Anti-noise правила: один финальный отчёт на задачу; без ack/статусов/«цикл закрыт» и сводок о доставке в `send_message` или ответе пользователю; в ответе пользователю — только результат работы, без служебки Team (task/msg-id, ревизии, `TEAM_FENCED`, `TEAM_TASK_STALE_REVISION`, доставка, дубли, «цикл закрыт»). Мутации задач разрешены владельцу или лиду (`ownerOrLead`); правило протокола: `complete` выполняет исполнитель-владелец, а лид никогда не завершает задачу, заклеймленную участником (лид проводит обзор через `team_task_get`/`list_agents`; при необходимости — `reassign`/`release`). При `TEAM_TASK_STALE_REVISION` перечитай `team_task_get` (если `completed` — не повторяй `complete` и не пересылай отчёт); повторяй `send_message` с ТЕМ ЖЕ `request_id` и текстом — если первая запись прошла, вернётся `deduplicated: true`, при `delivered: false` и `message.state` = `failed` повтор заново доставляет сообщение (accepted/read дедуплицируется без повторной отправки), повторы одного `request_id` сериализуются в процессе (одновременные/повторные ретраи доставляют не более одного раза; успешная доставка запоминается в процессе, поэтому сбой финализации лишь заново выполняет финализацию и не доставляет повторно), а abort после queue-коммита или после старта доставки всё равно доставляет и фиксирует сообщение (at-most-once действует в пределах процесса как best-effort: FIFO-память на 2048 доставленных id; вытеснение или рестарт могут дать повтор для сообщения `failed`/`queued`; `read` терминален — поздняя финализация сохраняет `read` без бампа ревизии) — никогда с новым `request_id`. Имена участников — в `list_agents`. Тот же протокол доставляется транзиентной хвостовой заметкой в `session.context` корню и детям. Это только командные инструменты плюс протокол: автоматического спавна тиммейтов, назначения задач и авто-пробуждения нет; кого спавнить и кому писать, решает корень. В `light` командные задачи не требуются, а командные инструменты не видны и не исполняются: в `light` Team-задачи пропускаются.

**Автозадачи — внутренние служебные зеркала.** При включённом командном режиме в корне `team`/`full` события хоста ведут скрытые задачи-зеркала: одну `auto-main-<n>` для корня только из зеркала `/goal` (`session.execution.started` корня не создаёт главную задачу; `/goal` `active`/`complete` создаёт или обновляет её, `paused` не создаёт) и по одной `auto-session-<n>` на каждую делегированную дочернюю сессию (создаётся/продлевается на `session.execution.started`, переименовывается при переименовании, переходит в `completed` на idle/успехе, получает tombstone при удалении). Они используют собственное пространство id `auto-*` и собственный счётчик и никогда не занимают `task-<n>`: первый явный `team_task_create` свежего корня — `task-1` даже после старта дочерних сессий или `/goal`. Служебные зеркала внутренние — скрыты из `team_task_list` (и `total`), `team_task_get`/`team_task_update` (`TEAM_TASK_NOT_FOUND`), счётчиков задач `team_stats` и доски/GUI (задачи, total и счётчики `getTeam`; участники остаются); старые журналы, где автозадачи имели id `task-<n>`, декодируются и скрываются, а следующая явная задача продолжает старую нумерацию (`task-2`). У них `evidenceRequired: false`, они пишутся в журнал напрямую (без гейта доказательств, ручное завершение невозможно) и не дают `TEAM_EVIDENCE_REQUIRED`; явные задачи остаются аудируемыми. Корень `light` не пишет журнал, автозадачи и зеркало цели и не публикует `teamChanged`. Они создаются из событий сессий, а не автоматически из вызовов `subagent`.

**Зеркало `/goal`.** Встроенный плагин `/goal` зеркалируется из `rpc.opencode.goal.changed` в главную задачу: `complete` → `completed`, `active` → `in_progress` (переоткрывает завершённую задачу), `paused` оставляет статус и аренду без изменений, правка objective обновляет тему и описание, очистка цели оставляет главную задачу на месте. Наблюдаются только живые события, поэтому цель, заданная до загрузки плагина, не читается.

**Панель Team в Desktop.** Read-only панель **«Задачи команды»** (в английском UI — **Team tasks**) показывает доску корня текущей сессии, получает данные по RPC `getTeam` и обновляется вживую после мутирующих вызовов командных инструментов, изменения активности участников и смены режима:

- Сводка и карточки в духе usage-дашборда: процент выполнения (`completed / total`) с сегментной полосой прогресса и легендой, два ряда пастельных stat-карточек («Задачи», «В работе», «Ожидают», «Завершены», «Участники», «Работают») и сетка 2×2 плиток телеметрии в карточке «Координация» — «Коллизии», «Перехваты», «Пробуждения» (с долей дублей) и «Дубли»: при нуле спокойный `surface-2` с зелёной точкой, при ненулевом значении — пастельные danger/warning/info заливки.
- Карточка задач: «Задачи: N», accent-пилюля «В работе N», строки с точками статуса и пилюлями, сортировка по статусу; загружает до первых 100 задач плюс общее количество (лимит RPC 100) и показывает превью первых 10 строк с кнопкой «Показать ещё N» / «Свернуть» (разворачивается в памяти, без лишнего RPC). Клик по строке открывает карточку задачи со статус-пилюлей, полной темой и описанием (выделяемыми, в ограниченной вертикальной прокрутке), мета-карточками владельца, ревизии, времени обновления и флагов, секциями-чипами `blockedBy`, `writeScopes` и `evidence`, а также кнопкой **«К списку задач»**.
- Карточка участников: «Участники: N», accent-пилюля «Агенты в работе: K», круглые бейджи статуса, название сессии (или имя участника, если оно недоступно), приглушённая подпись `role · agent`, последняя активность (`DD.MM.YYYY HH:mm`) и пилюля «в работе» / чип «в очереди», сортировка по недавней активности; клик по участнику открывает его сессию.
- Кнопка «Обновить» находится в карточке сводки. Пустая доска показывает центрированную плашку «Задач пока нет»; при выключенном Team панель объясняет, как его включить, а в `light` сообщает, что Team не активен. Панель никогда не изменяет журнал.
- После обновления плагина перезапустите OpenCode Desktop, чтобы загрузилась обновлённая GUI-часть.

## Безопасность и ограничения

- **Протокол, а не песочница.** Write guard есть только в `full` и защищает только `edit`/path-bearing инструменты. Запись через shell (redirect, `sed -i`, `tee`) его обходит; изоляции ОС, контейнера, процесса или сети нет. Часть host-error путей работает fail-open, а TOCTOU между проверкой пути и записью — принятый риск.
- **Read-only — ролевое правило.** У аудиторов запрещены `edit`/`write`/`patch` и промпт запрещает запись, но `shell` остаётся для проверок. `meta` и `redteam` — по-прежнему LLM-агенты, а не формальный верификатор. `not_verified` означает явно не подтверждено, а не «пройдено».
- **«Ready» — вердикт процесса, а не гарантия продукта.** Он означает, что каждая находка обработана (закрыта или осознанно принята) с доказательствами и ревизией состояния; это не значит, что в коде нет дефектов (см. [process-ready-loop](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/process-ready-loop.md)).
- **Зрелость.** До 1.0, экспериментальный статус, один maintainer, без SLA и security-сертификации. Ломающие изменения повышают минорную версию. Опубликованные версии и заметки о релизах — в [npm][npm-url] и [GitHub Releases][releases-url]. CI идёт на Ubuntu, Windows и macOS, но ни одна платформа не является support-гарантией.
- **Когда не использовать.** Нужна граница безопасности или песочница для враждебного кода; нужна строгая воспроизводимость или audit compliance; задача рутинная, cost-sensitive или это маленькая одноразовая правка; либо CI ждёт успешный live smoke без авторизованного OpenCode CLI.
- **Честно о стоимости и benchmark.** W9b (16 authored-задач, одна модель) измерил Δ recall **+10.3 п.п.** (95% CI 2.1–20.5), 0 ложных срабатываний на clean-кейсах и pass H1/H2/H3 при **6.40×** стоимости baseline (ранее 6.11×; стоимость не улучшилась). Это внутренний single-model A/B, а не независимый или сторонний benchmark, и **общего снижения стоимости не заявляем**. Внутренний real-world benchmark pr-world не показал преимущества на fix-задачах (baseline 13/15 против 12/15 у комплекта после adjudication). Стоимость и длительность реального аудита не измерены; жёсткого лимита в USD плагин не вводит — `costGuard` это телеметрия. Детали: [бенчмарк W9b](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-0.14.0-2026-12-14.md), [отчёт pr-world](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/planning/benchmark-pr-world-2026-12-15.md).

## Настройка

Все опции необязательны и живут в записи плагина. Неверные значения дают предупреждение `[orchestrator.uni] …` и откатываются к умолчанию.

- `mode` — `"light"` (по умолчанию), `"team"` или `"full"`.
- `locale` — `"en"` или `"ru"` (полные теги вроде `"ru-RU"` принимаются); иначе определяется по окружению/ОС с откатом к `"en"`.
- `model` / `agents` — модель по умолчанию и переопределения по агентам в форме `"provider/model[#variant]"` или `{ providerID, model, variant }`. Без опций kit-агенты остаются без модели, и субагенты наследуют модель сессии. Основной `orchestrator` работает на модели сессии. Ваши `agents`-конфиг или Markdown-файлы агентов перекрывают определения комплекта — удалите старые скопированные файлы агентов, если переехали на плагин.
- `sessionGuard` — напоминания о бюджете промпта, жёсткий стоп на 200k и политика компакций. По умолчанию: `compactionTransfer: "handoff"`, `hardStopMode: "note"`, `autoCompact: false`, `scope: "slice"`.
- `costPolicy` — warning-only политика вариантов модели. По умолчанию: `{ enabled: true, maxVariantAgents: ["orchestrator", "arbiter", "redteam"] }`.
- `toolOutputGuard` — урезает большие выводы инструментов, считает завершённые выводы в бюджете символов сессии (`maxCharsPerSession`, по умолчанию `2000000`: одна advisory-заметка при пересечении порога сессии; `0` = выключен; `sessionMode: "note"`) и ставит один advisory выше 50000 символов.
- `auditBudget` — одно мягкое напоминание `empiric`/`invariant` на 150 tool-вызовов; инструменты не блокирует. По умолчанию: `{ enabled: true, softToolCalls: 150, agents: ["empiric", "invariant"], includeHostAgents: false }`.
- `costGuard` — телеметрия стоимости и кэша по step-событиям ассистента плюс одно напоминание о холодном кэше; сообщает стоимость, но не вводит лимит в USD.
- `sessionJournal` — персистит протокольные события (напоминания, компакции, команды, валидации, снимки, cold-cache заметки) в хранилище плагина; включён по умолчанию, последние 200 событий на сессию.
- `protocolGuard` — в `full`: метрика цикла правок исходников и артефактный гейт корня; предупреждает, если правки исходников шли вне цикла `empiric`+`invariant` → `fix-runner` или срез закончился без handoff/state-артефакта или отчёта.
- `team` — `defaultEnabled: true`, `maxTasks: 256`, `leaseMs: 120000`, `requireEvidence` (`true` в `full`, `false` в `team`), `maxMessageBytes: 65536`, `maxPendingMessagesPerMember: 64`, `maxMessagesKept: 500`, `waitDefaultMs: 10000`, `waitMaxMs: 60000`, `writerTtlMs: 30000`, `maxLogEvents: 2000`.

Полный справочник по схемам, приоритету, guard'ам и лимитам: [`docs/ru/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md) — разделы [Режим](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#режим), [Защита записи](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#защита-записи), [Инструменты](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#инструменты), [Гигиена сессии](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#гигиена-сессии), [Командное ядро](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#командное-ядро), [Модели](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#модели), [Локаль](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#локаль). Процессные документы: [docs/ru/](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/ru).

## Проверки и участие

Из git-чекаута с установленным Bun:

```sh
npm test
npm run verify:kit
npm run check:locales
```

`npm test` запускает **1319 тестов в 40 файлах**. `npm run verify:kit` прогоняет parity локалей, release truth, тесты, test-count guard, Biome и TypeScript (6/6). `npm run check:locales` проверяет, что RU/EN агенты и docs зеркальны. Опциональные live smoke (`npm run smoke:live`, `smoke:team`, `smoke:team:peer`, `smoke:team:full`, `smoke:team:natural`, `smoke:mode` и другие скрипты в `package.json`) требуют авторизованного OpenCode CLI; код выхода 2 означает пропуск, а не успех. `smoke:team:natural` использует естественный промпт (без имён инструментов и шагов протокола), чтобы проверить, что заметка протокола заставляет живой лид делегировать, завершить Team-задачу и получить peer-сообщение обратно.

Участие приветствуется: прочитайте [CONTRIBUTING.md](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md), сделайте fork, ветку, используйте [Conventional Commits](https://www.conventionalcommits.org/) и откройте PR. `ru` — эталонная локаль, `en` должен её зеркалить: запускайте `npm run check:locales` после правок агентов/docs и `npm test` после правок README (проверяется совпадение заголовков и fences). У проекта один maintainer; время ревью не гарантируется.

Вопросы, баги и предложения: [GitHub Issues][issues-url]. Changelog: [`CHANGELOG.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CHANGELOG.md). Проект: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]. Лицензия: [MIT](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).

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
