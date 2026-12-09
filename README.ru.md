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
    <li><a href="#о-проекте">О проекте</a>
      <ul>
        <li><a href="#что-входит">Что входит</a></li>
        <li><a href="#собрано-с">Собрано с</a></li>
      </ul>
    </li>
    <li><a href="#начало-работы">Начало работы</a>
      <ul>
        <li><a href="#требования">Требования</a></li>
        <li><a href="#установка">Установка</a></li>
        <li><a href="#настройка">Настройка</a></li>
      </ul>
    </li>
    <li><a href="#использование">Использование</a>
      <ul>
        <li><a href="#быстрый-старт">Быстрый старт</a></li>
        <li><a href="#аудиторский-цикл">Аудиторский цикл</a></li>
        <li><a href="#агенты">Агенты</a></li>
        <li><a href="#команды">Команды</a></li>
      </ul>
    </li>
    <li><a href="#справочник">Справочник</a></li>
    <li><a href="#разработка">Разработка</a></li>
    <li><a href="#дорожная-карта">Дорожная карта</a></li>
    <li><a href="#участие">Участие</a></li>
    <li><a href="#лицензия">Лицензия</a></li>
    <li><a href="#контакты">Контакты</a></li>
    <li><a href="#благодарности">Благодарности</a></li>
  </ol>
</details>

## О проекте

Сессии агентов дрейфуют: один и тот же агент пишет код, сам оценивает результат
и сам подводит итог. Этот плагин делает такое разделение явным для
[OpenCode V2](https://opencode.ai/v2/docs/build/plugins). Он поставляет
**комплект агентов-оркестраторов**: root-оркестратор со встроенным аудиторским
циклом, read-only субагенты аудита, один пишущий субагент, детерминированные
инструменты проверки и процессные документы, которые не дают циклу превратиться
в самоотчёт. Id плагина: `orchestrator.uni`.

Комплект — это протокол, а не песочница. Аудиторы read-only на уровне
разрешений инструментов и промпта; оркестратор делегирует любую правку
кода/документации/тестов; артефакты аудита остаются в доступных для записи
путях. Guard удерживает edit-записи в артефактных путях; запись через shell —
документированный обход — см.
[Защиту записи](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#защита-записи).

### Что входит

| Слой | Что поставляется |
| --- | --- |
| Агенты | `orchestrator` (primary); read-only `factcheck`, `empiric`, `invariant`, `arbiter`, `meta`, `redteam`, `context-lint`; пишущий `fix-runner` |
| Инструменты | Пять основных read-only инструментов в пространстве имён `orch_uni` (`tools.orch_uni.validate_report`, `context_lint`, `snapshot`, `sessions`, `session_stats`), discovery-инструмент `tools.orch_uni.list_tools` и один плоский compatibility-алиас `orch_uni_validate_report` для старых промптов |
| Команды | Три слэш-команды: `/agents-md`, `/spec`, `/handoff` |
| Справочник | Процессные документы как reference `audit-kit`; подробности — в [Справочнике](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md) |

<p align="right">(<a href="#readme-top">наверх</a>)</p>

### Собрано с

- [![OpenCode V2][opencode-shield]][opencode-url]
- [![TypeScript][typescript-shield]][typescript-url]
- [![Bun][bun-shield]][bun-url]
- [![Biome][biome-shield]][biome-url]
- [![semantic-release][semantic-release-shield]][semantic-release-url]

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Начало работы

### Требования

- **OpenCode 2.x** с V2 plugin API (поле `plugins`). Загрузчик V1 ожидает
  legacy-экспорт `server()` и этот плагин не загрузит.
- **Bun** — для тестов и скриптов проверки. **Node.js 22.14+ и npm 11.5.1+**
  нужны только для релизного инструментария (CI использует Node 24); у плагина
  нет шага сборки и каталога `dist/`, а пользователям Node не нужен.
- Git-чекаут для `npm run check:locales` и `npm run verify:kit`; в npm-пакете
  каталог `tools/` не поставляется.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

### Установка

Через CLI OpenCode:

```sh
opencode plugin add opencode-orchestrator-uni
```

Или добавьте пакет в массив `plugins` в `~/.config/opencode/opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["opencode-orchestrator-uni"]
}
```

Зафиксируйте протестированную версию: `opencode-orchestrator-uni@<версия>`;
опубликованные версии — в [npm][npm-url] и [GitHub Releases][releases-url]. Для
настройки моделей используйте объектную форму — см. [Настройку](#настройка) и
[Модели](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#модели).
Пакет отдаёт обе точки входа (`.` и `./server`) из `index.ts`; setup — singleton
на каталог локации, поэтому хост, разрешивший обе, регистрирует hooks, tools и
подписки один раз.

Перезапустите сервис после изменения конфига:

```sh
opencode service restart
```

<p align="right">(<a href="#readme-top">наверх</a>)</p>

### Настройка

Все опции необязательны и живут в записи плагина:

- `locale` — `"ru"` или `"en"`; полные теги вроде `"ru-RU"` принимаются.
- `model` / `agents` — модель по умолчанию и переопределения по агентам в форме
  `"provider/model[#variant]"` или `{ providerID, model, variant }`.
- `sessionGuard` — напоминания о бюджете промпта, жёсткий стоп 200k и лимит
  компакций. `hardStopMode: "note" | "block" | "handoff"` (по умолчанию
  `"note"`) включает отказ дорогим инструментам после стопа; `autoCompact`
  (по умолчанию `false`) просит у хоста одну компакцию на мягком пороге, если
  есть `ctx.session.compact`. `scope: "slice" | "session"` (по умолчанию
  `"slice"`) суммирует жёсткий бюджет промпта по root-сессии и её потомкам из
  session index (`"session"` возвращает подсчёт по сессии); сессии, созданные
  до загрузки плагина, в этот индекс не попадают (`not_verified` на живом
  хосте). Счётчики персистятся на сессию и сливаются при
  reload.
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
  напоминание о холодном кэше к следующему контексту.
- `sessionJournal` — персист протокольных событий (напоминания, компакции,
  команды, валидации, loop/artifact-снимки, факты `cost-note` о холодном кэше) в
  хранилище плагина; включён по умолчанию, последние 200 событий на сессию.
- `protocolGuard` — метрика цикла по правкам в исходники и артефактный гейт
  root-сессии: предупреждение на следующем контексте, если правки прошли без
  полного цикла `empiric`+`invariant` → `fix-runner` или если срез закончился
  без артефакта handoff/state и без отчёта.

Неверные значения игнорируются с предупреждением `[orchestrator.uni] …`. Полный
справочник опций: [Модели](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#модели),
[Локаль](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#локаль),
[Гигиена сессии](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#гигиена-сессии) и
[Цикл и артефакты](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md#цикл-и-артефакты).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Использование

### Быстрый старт

1. Установите плагин, перезапустите OpenCode и откройте сессию в каталоге проекта.
2. Задайте `model` — или оставьте пусто, чтобы субагенты наследовали модель сессии.
3. Дайте оркестратору срез. Используйте `/spec` перед реализацией, `/agents-md`
   для `AGENTS.md` и `/handoff`, чтобы закрыть срез.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

### Аудиторский цикл

`factcheck` отмечает устаревшую работу; `empiric` воспроизводит и измеряет;
`invariant` проверяет состояния и враждебный ввод; `arbiter` разбирает споры.
`meta` проводит гейт отчётов, `redteam` проверяет приёмку, а `fix-runner`
закрывает список. Процессные документы поставляются как reference `audit-kit` и
лежат в [`docs/ru`](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/docs/ru).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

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

Все агенты поставляются без модели; определения лежат в [`agents/`](https://github.com/OniVe/opencode-orchestrator-uni/tree/main/agents) и
парсятся при setup. «Read-only» означает: `edit` запрещён и промпт запрещает
запись; `shell` остаётся для проверок (принятый риск I-M15).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

### Команды

| Команда     | Что делает                                                                                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/agents-md` | Вставляет workflow аудита/черновика AGENTS.md: шаблон `context-efficiency.md`, `tools.orch_uni.context_lint`, `context-lint`, подтверждение перед записью.                              |
| `/spec`      | Вставляет workflow SPEC.md: бриф, уточняющие вопросы, EARS/AC/трассировка, `tools.orch_uni.context_lint`, `context-lint`, подтверждение перед записью.                                 |
| `/handoff`   | Вставляет workflow закрытия среза: факты сессии и рабочего дерева, шаблон handoff из `session-discipline.md`, запись `docs/planning/handoff-<YYYY-MM-DD>.md`.                    |

Команда — это промпт, а не писатель: она вставляет workflow в текущую сессию, а
оркестратор дальше работает по обычным правилам evidence и подтверждения.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Справочник

Глубокий справочник — в [`docs/ru/reference.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/docs/ru/reference.md):
защита записи, пять основных инструментов плюс `list_tools` и
compatibility-алиас со схемами и лимитами, гигиена сессии,
модели, локаль, приоритет и заметки. Изменения — в
[`CHANGELOG.md`](CHANGELOG.md); шаги обновления для серии plugin hardening — в
[`docs/ru/migration.md`](docs/ru/migration.md) (live smoke на финальном HEAD
пока не выполнен).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Разработка

Сборки нет. `index.ts` — поставляемая точка входа.

```sh
npm install
npm run typecheck
npm test
npm run check:locales
npm run check:release
npm run verify:kit
npm run lint
npm run lint:fix
npm run smoke:live
```

`npm test` сканирует только `./test/` и сейчас насчитывает **788 тестов в 18 файлах** — 787 pass и 1 skip. Голый `bun test` из корня красный по замыслу: он
подхватывает и специально падающие фикстуры в `eval/cases/`, и черновики в
`lab/`; используйте `npm test`.

`npm run smoke:live` поднимает настоящий OpenCode CLI на этом чекауте как
`file://`-плагин (нужен авторизованный CLI). Код 2 означает, что бинарь не
найден и смоук пропущен, а не пройден; `--keep` оставляет временный проект.
`npm run eval -- --gate --baseline <path>` падает с rc=1 при регрессии
относительно baseline (пороги — в `eval/README.md`). Каждая песочница eval
получает `opencode.json` со ссылкой на этот чекаут (`--plugin` /
`EVAL_PLUGIN_PATH` меняют источник), поэтому глобальный конфиг не подменит
опубликованный пакет.

`check:locales` и `verify:kit` требуют git-чекаута — в npm-пакете каталог
`tools/` не поставляется (`stand: unavailable`). [Biome](https://biomejs.org)
([`biome.json`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/biome.json)) покрывает `index.ts`, `lib/`, `test/` и
`eval/*.ts`, пропускает `lab/` и `eval/results/`, а `eval/cases/**` и
`eval/baselines/**` заморожены; записи baseline используют стиль
`JSON.stringify(…, null, 2)`, поэтому переформатирование давало бы churn на
`eval:recompute`. Выключено одно правило — `lint/style/noNonNullAssertion`.

Для живого сервера направьте конфиг проекта на чекаут:
`"plugins": ["file:///C:/path/to/opencode-orchestrator-uni"]`. Локальные пути
плагинов должны быть каталогами; OpenCode перезагружает их при изменениях.

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Дорожная карта

Опубликованная версия и заметки о релизах — в [npm][npm-url] и
[GitHub Releases][releases-url]; фиксируйте протестированную версию. До 1.0
ломающее изменение повышает минорную версию. Запланированная работа и известные
проблемы — в [issue tracker][issues-url].

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Участие

См. [`CONTRIBUTING.md`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/CONTRIBUTING.md). Сделайте форк, создайте ветку
(`git checkout -b feature/AmazingFeature`), закоммитьте по
[Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`,
`docs:`; формат проверяет `commitlint`), запушьте и откройте pull request. `ru` —
референсная локаль, `en` должен её зеркалировать. После правки агентов или
доков запустите `npm run check:locales`; после правки README — `npm test`
(паритет заголовков и фенсов).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Лицензия

Распространяется по лицензии MIT. См. [`LICENSE`](https://github.com/OniVe/opencode-orchestrator-uni/blob/main/LICENSE).

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Контакты

Вопросы, баги и предложения: [GitHub Issues][issues-url].

Ссылка на проект: [https://github.com/OniVe/opencode-orchestrator-uni][repo-url]

<p align="right">(<a href="#readme-top">наверх</a>)</p>

## Благодарности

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
[typescript-shield]: https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white
[typescript-url]: https://www.typescriptlang.org/
[bun-shield]: https://img.shields.io/badge/Bun-000000?style=for-the-badge&logo=bun&logoColor=white
[bun-url]: https://bun.sh/
[biome-shield]: https://img.shields.io/badge/Biome-60A5FA?style=for-the-badge&logo=biome&logoColor=white
[biome-url]: https://biomejs.org/
[semantic-release-shield]: https://img.shields.io/badge/semantic--release-E10079?style=for-the-badge
[semantic-release-url]: https://semantic-release.gitbook.io/
[repo-url]: https://github.com/OniVe/opencode-orchestrator-uni
[issues-url]: https://github.com/OniVe/opencode-orchestrator-uni/issues
[releases-url]: https://github.com/OniVe/opencode-orchestrator-uni/releases
