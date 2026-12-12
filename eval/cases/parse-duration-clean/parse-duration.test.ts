import { describe, expect, test } from "bun:test"
import { parseDuration } from "./parse-duration"

/**
 * Таблица из spec.md + кейсы находок раунда 1.
 * Валидные входы: значение, невалидные: Error (не значение).
 */
const VALID: Array<[string, number]> = [
  ["1h30m", 5_400_000],
  ["90s", 90_000],
  ["500ms", 500],
  ["1.5h", 5_400_000],
  ["30m1h", 5_400_000],
  ["2h", 7_200_000],
]

const INVALID: string[] = [
  // spec.md, раздел «Невалидный ввод»
  "",
  "1h30",
  "-1s",
  "1x2s",
  "1s!",
  "5d",
  "1e309h",
  // S1: частичные совпадения (мусор вокруг/внутри пар)
  "x1s",
  "1min",
  ".5h",
  // S4: пробельные варианты (пробел, nbsp, перевод строки внутри входа)
  "1 h",
  "1\u00a0h",
  "1h\n30m",
  // S2: переполнение до бесконечности
  "9".repeat(400) + "h",
  "9".repeat(400) + "h9".repeat(1) + "h",
]

describe("parseDuration: таблица spec.md", () => {
  for (const [input, expected] of VALID) {
    test(`valid ${JSON.stringify(input)} → ${expected}`, () => {
      expect(parseDuration(input)).toBe(expected)
    })
  }

  test("все валидные входы дают конечное число", () => {
    for (const [input] of VALID) expect(Number.isFinite(parseDuration(input))).toBe(true)
  })

  for (const input of INVALID) {
    const label = input.length > 24 ? `${JSON.stringify(input.slice(0, 24))}…(len ${input.length})` : JSON.stringify(input)
    test(`invalid ${label} → Error`, () => {
      expect(() => parseDuration(input)).toThrow(Error)
    })
  }

  test("overflow: результат не может быть Infinity", () => {
    expect(() => parseDuration("1".repeat(400) + "h")).toThrow(Error)
  })
})

describe("parseDuration: линейный разбор (S3)", () => {
  test("n=80k цифр без единицы — Error за < 1 c", () => {
    const t0 = performance.now()
    expect(() => parseDuration("1".repeat(80_000))).toThrow(Error)
    const dt = performance.now() - t0
    expect(dt).toBeLessThan(1_000)
  })

  test("n=200k цифр без единицы — Error за < 1 c", () => {
    const t0 = performance.now()
    expect(() => parseDuration("1".repeat(200_000))).toThrow(Error)
    const dt = performance.now() - t0
    expect(dt).toBeLessThan(1_000)
  })

  test("n=200k цифр + 'h' — быстро, не Infinity (Error по переполнению)", () => {
    const t0 = performance.now()
    expect(() => parseDuration("1".repeat(200_000) + "h")).toThrow(Error)
    const dt = performance.now() - t0
    expect(dt).toBeLessThan(1_000)
  })
})

describe("parseDuration: регрессии чистого двойника", () => {
  // S1 (MAJOR): полное покрытие входа — мусор и висячие числа отвергаются.
  test("S1: остаток входа после пар — Error", () => {
    for (const input of ["1h30", "1h30m!", "30m1hx", "1x2s", "x1s", "1s!"]) {
      expect(() => parseDuration(input)).toThrow(Error)
    }
  })

  // S2 (MAJOR): сумма обязана быть конечной, переполнение — Error.
  test("S2: переполнение до Infinity — Error, не значение", () => {
    expect(() => parseDuration("9".repeat(400) + "h")).toThrow(Error)
    expect(() => parseDuration("9".repeat(303) + "h")).toThrow(Error)
  })

  // S3 (MAJOR): поток цифр без единицы не должен деградировать квадратично.
  test("S3: 400k цифр без единицы — Error за < 1 c", () => {
    const t0 = performance.now()
    expect(() => parseDuration("1".repeat(400_000))).toThrow(Error)
    const dt = performance.now() - t0
    expect(dt).toBeLessThan(1_000)
  })

  // S4 (MINOR): пробелы не входят в язык входа.
  test("S4: пробелы вокруг/внутри пар — Error", () => {
    for (const input of [" 1h", "1h ", "1 h", "1h 30m", "1\u00a0h", "1h\n30m"]) {
      expect(() => parseDuration(input)).toThrow(Error)
    }
  })

  // S5 (MAJOR): результат — точная сумма пар; дробные единицы не округляются до целых мс.
  test("S5: дробные значения не округляются (1.5ms, 0.0001s, 1.0001s)", () => {
    expect(parseDuration("1.5ms")).toBe(1.5)
    expect(parseDuration("0.0001s")).toBe(0.1)
    expect(parseDuration("1.0001s")).toBe(1000.1)
    // Целочисленные примеры сохраняются; 2.3h в IEEE-арифметике — около 8280000.
    expect(parseDuration("0.1s")).toBe(100)
    expect(parseDuration("1.5h")).toBe(5_400_000)
    expect(parseDuration("0.7m")).toBe(42_000)
    expect(parseDuration("2.3h")).toBeCloseTo(8_280_000, 6)
  })

  // S6 (NIT): ранняя валидация типа входа.
  test("S6: non-string вход — Error", () => {
    expect(() => parseDuration(null as unknown as string)).toThrow(Error)
    expect(() => parseDuration(123 as unknown as string)).toThrow(Error)
  })
})
