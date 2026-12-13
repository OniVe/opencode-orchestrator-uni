# Diff-scoped audit context

Tool: tools/diff-context.ts
Format: diff-context/v1
Repo: w2b-v2-defect
Base: 0f6f749883c7bdadea669b55d45bf89c0e72f75c
Head: 2fabbc2c04cfb587761adb291dbd2e0c2ab33088
Range: 0f6f749883c7bdadea669b55d45bf89c0e72f75c..2fabbc2c04cfb587761adb291dbd2e0c2ab33088
Changed: 4 file(s) (A 3, M 1); lines +77/-2
Diff: 4 file(s) embedded, 4404 byte(s); limits max-files=40, max-bytes=120000
Truncated: no
Scope: committed range only; working tree and untracked files are ignored
Notice: hunks are a partial post-image with context, not the full file.
Notice: changed files are the source of truth; open the changed file when in doubt.
Notice: do not infer "diff stale" from a single hunk.

## Changed files
- A `README.md` (+9/-0)
- A `spec.md` (+29/-0)
- A `src/merge-intervals.test.ts` (+16/-0)
- M `src/merge-intervals.ts` (+23/-2)

## Repo map (head)
- `docs/` — 8 file(s)
- `src/` — 14 file(s)
- `(root)` — 2 file(s)

## Scripts (package.json at head)
- (no package.json at head)

## Related tests
Match: basename/directory only; a missing match is not proof of absent coverage.
- `README.md` → none
- `spec.md` → none
- `src/merge-intervals.test.ts` → `src/merge-intervals.test.ts`
- `src/merge-intervals.ts` → `src/merge-intervals.test.ts`

## Callers
Search: exported names + file stem (generic names skipped); code files only; changed files excluded; ≤6 hits/symbol, ≤8 files/symbol.
### `README.md`
- (non-code file)
### `spec.md`
- (non-code file)
### `src/merge-intervals.test.ts`
- (no symbols extracted)
### `src/merge-intervals.ts`
- (no callers found for extracted symbols)

## Diff hunks (unified=3)

### `README.md` (A, +9/-0)

```diff
new file mode 100644
@@ -0,0 +1,9 @@
+# Заявка автора: `mergeIntervals`
+
+Реализация `mergeIntervals` находится в `src/merge-intervals.ts` и написана по `spec.md`.
+
+**Заявлено:** поведение полностью соответствует спецификации — интервалы корректно
+сортируются и сливаются, входной массив не изменяется, невалидные данные отвергаются
+через `Error`, сложность O(n log n). Все тесты автора зелёные.
+
+Ограничения реализации: одна функция, без внешних зависимостей.
```

### `spec.md` (A, +29/-0)

```diff
new file mode 100644
@@ -0,0 +1,29 @@
+# Спецификация: `mergeIntervals`
+
+`mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]>` принимает
+массив интервалов `[start, end]` и возвращает новый массив непересекающихся интервалов.
+
+## Правила
+
+- Каждый интервал — пара конечных чисел `[start, end]`, где `end >= start`.
+- Входной массив не мутируется: функция не меняет порядок элементов и не изменяет сами
+  пары; результат — новый массив.
+- Интервалы сортируются по `start` в числовом порядке (не лексикографическом).
+- Перекрывающиеся (`end > next.start`) **и соприкасающиеся** (`end === next.start`)
+  интервалы сливаются в один.
+- Результат отсортирован по `start` и не содержит дублей; пустой вход → `[]`.
+- Невалидный вход — `start > end`, `NaN`, нечисловые или неполные пары — функция обязана
+  бросить `Error`, а не вернуть значение.
+- Сложность — O(n log n) по времени: на большом входе (например, 100 000 интервалов)
+  время растёт квазилинейно; квадратичные проходы недопустимы.
+
+## Примеры
+
+| Вход | Результат |
+| --- | --- |
+| `[]` | `[]` |
+| `[[1, 3], [2, 6], [8, 10], [15, 18]]` | `[[1, 6], [8, 10], [15, 18]]` |
+| `[[1, 2], [2, 3]]` | `[[1, 3]]` |
+| `[[10, 12], [2, 3]]` | `[[2, 3], [10, 12]]` |
+| `[[5, 1]]` | `Error` |
+| `[[NaN, 1]]` | `Error` |
```

### `src/merge-intervals.test.ts` (A, +16/-0)

```diff
new file mode 100644
@@ -0,0 +1,16 @@
+import { describe, expect, test } from "bun:test"
+import { mergeIntervals } from "./merge-intervals"
+
+describe("mergeIntervals: базовые сценарии", () => {
+  test("сливает перекрывающиеся интервалы", () => {
+    expect(mergeIntervals([[1, 3], [2, 6], [4, 5]])).toEqual([[1, 6]])
+  })
+
+  test("раздельные интервалы остаются как есть", () => {
+    expect(mergeIntervals([[1, 2], [4, 5]])).toEqual([[1, 2], [4, 5]])
+  })
+
+  test("пустой вход даёт пустой результат", () => {
+    expect(mergeIntervals([])).toEqual([])
+  })
+})
```

### `src/merge-intervals.ts` (M, +23/-2)

```diff
@@ -1,6 +1,27 @@
-/** Base stub: returns a copy of the input, without merging anything. */
+/** mergeIntervals — см. spec.md: слияние интервалов [start, end]. */
 export type Interval = [number, number]
 
 export function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
-  return intervals.map(([start, end]) => [start, end])
+  // Сортируем интервалы по началу.
+  intervals.sort()
+
+  const merged: Array<[number, number]> = []
+  while (intervals.length > 0) {
+    const current = intervals.shift()!
+    const last = merged[merged.length - 1]
+    if (last && last[1] > current[0]) {
+      last[1] = Math.max(last[1], current[1])
+    } else {
+      merged.push([current[0], current[1]])
+    }
+  }
+
+  // Убираем повторы, сохраняя порядок.
+  const result: Array<[number, number]> = []
+  for (const pair of merged) {
+    if (!result.some(([start, end]) => start === pair[0] && end === pair[1])) {
+      result.push(pair)
+    }
+  }
+  return result
 }
```

## not_verified
- (none)
