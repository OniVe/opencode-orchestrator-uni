# Diff-scoped audit context

Tool: tools/diff-context.ts
Format: diff-context/v1
Repo: w2b-v2-clean
Base: 2f11502ac460ac0b801ef1b08c4281e0faf3ee11
Head: 4b03f64d28f8ff3237b0b787c10e4a331a88fea0
Range: 2f11502ac460ac0b801ef1b08c4281e0faf3ee11..4b03f64d28f8ff3237b0b787c10e4a331a88fea0
Changed: 4 file(s) (A 3, M 1); lines +144/-2
Diff: 4 file(s) embedded, 7621 byte(s); limits max-files=40, max-bytes=120000
Truncated: no
Scope: committed range only; working tree and untracked files are ignored
Notice: hunks are a partial post-image with context, not the full file.
Notice: changed files are the source of truth; open the changed file when in doubt.
Notice: do not infer "diff stale" from a single hunk.

## Changed files
- A `README.md` (+9/-0)
- A `spec.md` (+29/-0)
- A `src/merge-intervals.test.ts` (+73/-0)
- M `src/merge-intervals.ts` (+33/-2)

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

### `src/merge-intervals.test.ts` (A, +73/-0)

```diff
new file mode 100644
@@ -0,0 +1,73 @@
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
+
+describe("mergeIntervals: регрессии чистого двойника", () => {
+  // S1 (MAJOR): соприкасающиеся интервалы (end === next.start) сливаются.
+  test("S1: соприкасающиеся интервалы сливаются", () => {
+    expect(mergeIntervals([[1, 2], [2, 3]])).toEqual([[1, 3]])
+    expect(mergeIntervals([[1, 2], [2, 4]])).toEqual([[1, 4]])
+    expect(mergeIntervals([[1, 2], [3, 4], [2, 3]])).toEqual([[1, 4]])
+  })
+
+  // S2 (MAJOR): входной массив и его пары не мутируются.
+  test("S2: вход не мутируется и результат — новый массив", () => {
+    const input: Array<[number, number]> = [
+      [10, 12],
+      [2, 3],
+      [1, 2],
+    ]
+    const snapshot = structuredClone(input)
+    const out = mergeIntervals(input)
+    expect(input).toEqual(snapshot)
+    expect(out).not.toBe(input)
+    expect(out).not.toBe(input[0])
+  })
+
+  // S3 (MAJOR): сортировка по start числовая, а не лексикографическая.
+  test("S3: числовой порядок, а не строковый", () => {
+    expect(mergeIntervals([[10, 12], [2, 3]])).toEqual([
+      [2, 3],
+      [10, 12],
+    ])
+    expect(mergeIntervals([[100, 101], [2, 3], [10, 11]])).toEqual([
+      [2, 3],
+      [10, 11],
+      [100, 101],
+    ])
+  })
+
+  // S4 (MINOR): O(n log n) на 100 000 интервалов, без shift/some-квадратичности.
+  test("S4: 100k интервалов — квазилинейное время", () => {
+    const count = 100_000
+    const input: Array<[number, number]> = Array.from({ length: count }, (_, i) => [i * 2, i * 2 + 1])
+    const start = performance.now()
+    const out = mergeIntervals(input)
+    const elapsed = performance.now() - start
+    expect(out.length).toBe(count)
+    expect(elapsed).toBeLessThan(2_000)
+  })
+
+  // S5 (MINOR): невалидные пары отвергаются через Error.
+  test("S5: start > end, NaN, Infinity, неполные и нечисловые пары — Error", () => {
+    expect(() => mergeIntervals([[5, 1]])).toThrow(Error)
+    expect(() => mergeIntervals([[NaN, 1]])).toThrow(Error)
+    expect(() => mergeIntervals([[1, Infinity]])).toThrow(Error)
+    expect(() => mergeIntervals([[1]] as unknown as Array<[number, number]>)).toThrow(Error)
+    expect(() => mergeIntervals([["1", 2]] as unknown as Array<[number, number]>)).toThrow(Error)
+    expect(() => mergeIntervals(null as unknown as Array<[number, number]>)).toThrow(Error)
+  })
+})
```

### `src/merge-intervals.ts` (M, +33/-2)

```diff
@@ -1,6 +1,37 @@
-/** Base stub: returns a copy of the input, without merging anything. */
+/** mergeIntervals — см. spec.md: слияние интервалов [start, end]. */
 export type Interval = [number, number]
 
+function isFiniteNumber(value: unknown): value is number {
+  return typeof value === "number" && Number.isFinite(value)
+}
+
 export function mergeIntervals(intervals: Array<[number, number]>): Array<[number, number]> {
-  return intervals.map(([start, end]) => [start, end])
+  if (!Array.isArray(intervals)) throw new Error("mergeIntervals: intervals must be an array")
+
+  // Копируем пары, чтобы сортировка не трогала входной массив.
+  const sorted: Interval[] = intervals.map((pair) => {
+    if (!Array.isArray(pair) || pair.length !== 2) {
+      throw new Error("mergeIntervals: every interval must be a [start, end] pair")
+    }
+    const [start, end] = pair
+    if (!isFiniteNumber(start) || !isFiniteNumber(end)) {
+      throw new Error("mergeIntervals: interval bounds must be finite numbers")
+    }
+    if (start > end) throw new Error("mergeIntervals: start must not exceed end")
+    return [start, end]
+  })
+  sorted.sort((a, b) => a[0] - b[0] || a[1] - b[1])
+
+  const merged: Interval[] = []
+  for (const [start, end] of sorted) {
+    const last = merged[merged.length - 1]
+    // Перекрытие и соприкосновение: end >= next.start.
+    if (last !== undefined && start <= last[1]) {
+      if (end > last[1]) last[1] = end
+      continue
+    }
+    merged.push([start, end])
+  }
+
+  return merged
 }
```

## not_verified
- (none)
