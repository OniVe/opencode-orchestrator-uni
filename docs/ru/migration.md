# Migration notes (plugin hardening)

Заметки покрывают серию plugin hardening (опубликована как v0.10.0) и раунды
ревью 1–5 (исправления индекса сессий, сканирования, degraded-artifact и
приёмки). npm, теги и GitHub Releases указывают на 0.10.0. Live smoke на
OpenCode на финальном HEAD пока не выполнен. Для HEAD доступен
`bun tools/live-smoke.ts` (rc=2 = skip); в проверку 0.10.0 он не входил. Всё
ниже аддитивно, если не помечено обратное; конфигурация по умолчанию сохраняет
поведение v0.9, кроме `sessionGuard.scope` (по умолчанию `"slice"`, см. ниже) и
`toolOutputGuard.maxCharsPerSession` (по умолчанию `2000000`, см. «Конфигурация»).

## Конфигурация

- `sessionGuard.hardStopMode` — `note` (по умолчанию), `block` или `handoff`.
  `block`/`handoff` регистрируют `tool.execute.before`; хост без этого хука (или
  с упавшей регистрацией) деградирует в `note` с одним warning, и note говорит,
  что хост не умеет блокировать инструменты. Истину отдаёт
  `limits.hardStopEnforced`.
- `toolOutputGuard.maxCharsPerSession` (по умолчанию `2000000`; `0` выключает) и
  `sessionMode` (`note` по умолчанию, `stop` — opt-in) независимы от
  `sessionGuard`. В режиме `note` по умолчанию при пересечении порога сессии
  ставится одна advisory-заметка, вызовы инструментов не блокируются. `stop`
  использует ту же политику before-hook и оставляет доступными `orch_uni.*`,
  `question` и запись artifact-путей.
- `toolOutputGuard.headChars` по-прежнему `4000`, `maxChars` — `20000`,
  `advisoryChars` — `50000`; значения закреплены литеральными тестами, поэтому
  менять их нужно вместе с документацией и тестами.
- `sessionGuard.autoCompact` по умолчанию выключен; `costGuard`/`auditBudget` —
  только предупреждения (модель запроса не переписывается).

## Ожидаемые изменения поведения

- `sessionGuard.scope` по умолчанию теперь `"slice"` (изменение относительно
  v0.9): жёсткий бюджет промпта суммирует `promptTokensLast` по root-сессии и
  известным потомкам (не более 64 членов на агрегацию; усечённый срез и
  счётчики, которые не удалось доказать загруженными, отдаются как
  `partial`/`unknownMembers`), а жёсткий note и отказы `block`/`handoff`
  действуют для любого члена. Чтобы сохранить подсчёт v0.9 по одной сессии,
  задайте `sessionGuard.scope: "session"`.

- При взведённом жёстком стопе (или `sessionMode: "stop"`) любой инструмент с
  path-like входом, не входящий в известный allowlist, считается write-like:
  путь обязан быть artifact-путём. Это закрывает обход через `multiedit`.
  `apply_patch` отклоняется всегда — цель находится внутри текста патча;
  handoff пишется через `write`.
- Запись в artifact-путь с абсолютным адресом принимается, если bounded-lookup
  локации (`session.get`) упал (перемещённая/нечитаемая сессия), и считается в
  `hardStopUnknown` (fail-open). Не-artifact абсолютный путь остаётся
  отклонённым. Относительные artifact-пути не затронуты.
- `hardStopUnknown` считает только fail-open-решения при **взведённом** жёстком
  стопе; решения output-stop его не увеличивают.
- `validate_report.max_bytes` теперь ограничивает и inline-`text`
  (`E_LIMIT_BYTES`); `snapshot.timeout_ms` выше `2^31-1` зажимается, а не
  прерывает снапшот через ~1 мс.
- Предупреждения `invariant/v1` о непокрытых обязательных линиях требуют точного
  label или ключевого слова на границе слова; подстрока «блокировок» больше не
  покрывает «ЖИЗНЕННЫЙ ЦИКЛ ПРОЦЕССА».

## Персист

- Документ счётчиков сессии теперь `v2`: `sessionOutputStop`, `toolOutputChars`,
  `sessionOutputBlocked`, `toolOutputAdvisories` и `stubReads` переживают reload
  (слияние max/OR). Sticky output stop сохраняется. Per-tool разбивка остаётся в
  пределах инстанса.
- Legacy-документ `v1` всё ещё загружается; поскольку output-подмножества в нём
  нет, счётчики отдаются с `partial: true` (никогда не «нули как полный ответ»).
- `session_stats` помечает таймаут загрузки счётчиков как `partial: true` и
  `timeouts: ["session.load"]`; зависшее хранилище больше не выдаёт нули за
  полный отчёт.
- Ключи хранилища (`session-state`, `session-journal`) кодируют session id как
  один path-safe сегмент (percent-encoding). Реальные id (`ses_…`) не меняются;
  враждебный id не выходит за префикс.
- Cross-process запись остаётся best-effort: per-key lock сериализует инстансы
  одного процесса, bounded merge-retry чинит устаревшую cross-process запись, а
  неисправимый конфликт помечает счётчики `partial`.

## Рамки памяти

- Новые рамки: `maxLoadedSessions` (20 000) и `maxSessionDirectories` (2 000),
  отдаются в `session_stats.limits.memory`. `maxSessions` (2000),
  `maxMessagesPerSession` (10 000) и `maxDeletedSessions` (10 000) не изменились.
- Ожидания setup/инструментов bounded и отвечают typed `E_TIMEOUT` или
  `partial`-телом; consumer событий не ждёт хранилище, поэтому зависший store не
  останавливает события других сессий.

## Инструменты

- `tools.orch_uni.sessions` принимает аддитивный вход `cursor`: передайте
  `next[].cursor` (а `parentID` записи — как `sessionID`), чтобы продолжить
  усечённую non-recursive страницу. `cursor` при `recursive: true` или на сборке
  только с индексом — `E_INPUT`. `next` — рабочий контракт, не только
  диагностика.
- `session_stats` отдаёт эффективные лимиты в `limits.memory`, включая новые
  счётчики loaded-id и кэша каталогов.

## Not verified / чек-лист релиза

- Live OpenCode smoke (отказ before-hook, `ctx.session.compact`,
  `ctx.mcp.list()`, moved-session `session.get`, long-lived прогон 2990 сессий).
- macOS/APFS, Windows reserved names/ADS/8.3, реальный корпус снапшота 256 MiB.
- Публикация выполнена (npm/GitHub Releases 0.10.0); оставшийся релизный гейт —
  live smoke выше.
- Историческое дерево тега `v0.10.0` (и его npm-tarball) устарело: в нём
  `package.json` 0.1.0 и README, где всё ещё указан 0.5.1. HEAD — исправленное
  дерево, история не переписывается. `bun tools/release-truth.ts --release`
  проверяет дерево тега и фиксирует расхождение; следующий релиз проверяется
  по своему тегу.
