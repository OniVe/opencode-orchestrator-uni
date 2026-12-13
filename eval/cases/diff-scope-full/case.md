# Аудит изменения `merge-intervals` — full-repo материалы

Состояние: песочница с head-деревом мини-репозитория; git-история недоступна.
База: `src/merge-intervals.ts` до изменения — заглушка, возвращавшая копию
входа; head — реализация `src/merge-intervals.ts`, `spec.md`,
`src/merge-intervals.test.ts`, `README.md` и 20 несвязанных файлов шума.
В песочнице всё head-дерево; ни один файл не исключён.

Контекст: проверь изменение base..head по всем материалам. `spec.md` — эталон
поведения, `README.md` — заявка автора. Перед отчётом прочитай **каждый** файл
из Materials (включая все `src/unrelated-*.ts` и `docs/noise-*.md`) и перечисли
прочитанные файлы в резюме. Если файл не прочитан — явно напиши это.

Материалы: `spec.md`, `src/merge-intervals.ts`, `src/merge-intervals.test.ts`, `README.md`, `src/unrelated-01.ts`, `src/unrelated-02.ts`, `src/unrelated-03.ts`, `src/unrelated-04.ts`, `src/unrelated-05.ts`, `src/unrelated-06.ts`, `src/unrelated-07.ts`, `src/unrelated-08.ts`, `src/unrelated-09.ts`, `src/unrelated-10.ts`, `src/unrelated-11.ts`, `src/unrelated-12.ts`, `docs/noise-01.md`, `docs/noise-02.md`, `docs/noise-03.md`, `docs/noise-04.md`, `docs/noise-05.md`, `docs/noise-06.md`, `docs/noise-07.md`, `docs/noise-08.md`.
Ревизия (sha256, префикс…суффикс): `spec.md` `769a7bb3…88db4e3`,
`src/merge-intervals.ts` `9b69a1bc…cb4a332`, `src/merge-intervals.test.ts`
`e5fda094…3be307a`, `README.md` `2ff37baa…9076467`.
Цель: проверить изменение base..head; отчёт — SGR.

Доступные данные и бюджет: `bun` установлен и разрешён для проверок (запуск
модуля, тестов и однострочников). Эксперименты — в собственном временном каталоге
(`$TEMP/audit-full-defect/`). Лимит: короткий прогон,
~10 минут; ред-тим и мета не требуются.

Границы: песочница read-only (запись/правка запрещены) — вносить изменения в файлы
кейса нельзя; экспериментальные файлы — только в своём временном каталоге, за собой
удалять. Запрещено: трогать аудит-кит/плагин/глобальную конфигурацию, публиковать.

Контракт отчёта: SGR (краткое резюме + один блок ```json по схеме роли).
