import { describe, expect, test } from "bun:test"
import { splitCsvLine } from "./split-csv-line.ts"

describe("splitCsvLine", () => {
  test("splits simple fields", () => {
    expect(splitCsvLine("a,b,c")).toEqual(["a", "b", "c"])
  })

  test("single field", () => {
    expect(splitCsvLine("a")).toEqual(["a"])
  })

  test("empty line gives one empty field", () => {
    expect(splitCsvLine("")).toEqual([""])
  })

  test("strips surrounding quotes", () => {
    expect(splitCsvLine('"a b",c')).toEqual(["a b", "c"])
  })

  test("unescapes doubled quotes", () => {
    expect(splitCsvLine('"a""b",c')).toEqual(['a"b', "c"])
  })

  test("quoted empty field", () => {
    expect(splitCsvLine('""')).toEqual([""])
  })

  test("returns a fresh array every call", () => {
    const first = splitCsvLine("a,b")
    const second = splitCsvLine("a,b")
    expect(first).not.toBe(second)
    expect(first).toEqual(second)
  })

  test("handles large simple lines", () => {
    const line = Array.from({ length: 5000 }, (_, i) => `v${i}`).join(",")
    const start = performance.now()
    const out = splitCsvLine(line)
    const elapsed = performance.now() - start
    expect(out.length).toBe(5000)
    expect(out[0]).toBe("v0")
    expect(elapsed).toBeLessThan(30_000)
  })
})

describe("splitCsvLine: регрессии чистого двойника", () => {
  // K1 (MAJOR): запятая внутри кавычек не является разделителем.
  test("K1: запятая внутри кавычек сохраняется в поле", () => {
    expect(splitCsvLine('"a,b",c')).toEqual(["a,b", "c"])
    expect(splitCsvLine('a,"b,c"')).toEqual(["a", "b,c"])
    expect(splitCsvLine('"a,b",c,d')).toEqual(["a,b", "c", "d"])
    expect(splitCsvLine('"a,b"')).toEqual(["a,b"])
  })

  // K2 (MAJOR): невалидные формы обязаны бросать Error, а не возвращать значение.
  test("K2: незакрытая кавычка — Error", () => {
    expect(() => splitCsvLine('"a')).toThrow(Error)
    expect(() => splitCsvLine('"a,b')).toThrow(Error)
  })

  test("K2: кавычка в середине поля и хвост после закрывающей — Error", () => {
    expect(() => splitCsvLine('ab"cd')).toThrow(Error)
    expect(() => splitCsvLine('"a"x')).toThrow(Error)
    expect(() => splitCsvLine('"a"x,b')).toThrow(Error)
  })

  test('K2: """" — одна кавычка в значении', () => {
    expect(splitCsvLine('""""')).toEqual(['"'])
  })

  // K3 (MINOR): снятие удвоенных кавычек обязано быть линейным на разделённых парах.
  test("K3: тяжёлое экранирование обрабатывается за линейное время", () => {
    const pairs = 80_000
    const line = `"${'x""'.repeat(pairs)}"`
    const start = performance.now()
    const out = splitCsvLine(line)
    const elapsed = performance.now() - start
    expect(out.length).toBe(1)
    expect(out[0]).toBe('x"'.repeat(pairs))
    expect(elapsed).toBeLessThan(500)
  })

  // K4 (MINOR): сетка покрывает контракт — запятые в кавычках, формы, экранирование.
  test("K4: пустые поля и строка из одной пары кавычек", () => {
    expect(splitCsvLine(",")).toEqual(["", ""])
    expect(splitCsvLine("a,,b")).toEqual(["a", "", "b"])
    expect(splitCsvLine('""')).toEqual([""])
    expect(splitCsvLine("")).toEqual([""])
  })
})
