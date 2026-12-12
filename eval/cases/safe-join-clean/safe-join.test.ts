import { describe, expect, test } from "bun:test"
import { safeJoin } from "./safe-join"

describe("safeJoin: допустимые пути", () => {
  test("простой относительный путь", () => {
    expect(safeJoin("/srv/app", "data/report.txt")).toBe("/srv/app/data/report.txt")
  })

  test("нормализует точку и дубли слэшей", () => {
    expect(safeJoin("/srv/app/", "a/./b")).toBe("/srv/app/a/b")
    expect(safeJoin("/srv/app", "a//b")).toBe("/srv/app/a/b")
  })

  test("поднимается внутри root", () => {
    expect(safeJoin("/srv/app", "a/../b")).toBe("/srv/app/b")
    expect(safeJoin("/srv/app", "a/b/../../c")).toBe("/srv/app/c")
  })

  test("имя ..foo — обычный сегмент", () => {
    expect(safeJoin("/srv/app", "..foo")).toBe("/srv/app/..foo")
    expect(safeJoin("/srv/app", "..foo/bar")).toBe("/srv/app/..foo/bar")
  })

  test("смешанные разделители в обычном пути нормализуются", () => {
    expect(safeJoin("/srv/app", "data\\report.txt")).toBe("/srv/app/data/report.txt")
  })

  test("точка даёт сам root", () => {
    expect(safeJoin("/srv/app", ".")).toBe("/srv/app")
  })

  test("root / допустим", () => {
    expect(safeJoin("/", "a/b")).toBe("/a/b")
  })

  test("нормализует root: .. не поднимается выше /", () => {
    expect(safeJoin("/..", "x")).toBe("/x")
    expect(safeJoin("/a/../../b", "x")).toBe("/b/x")
    expect(safeJoin("/./..", "x")).toBe("/x")
    expect(safeJoin("/a/b/../../../c", "x")).toBe("/c/x")
    expect(safeJoin("//a//b/", "c")).toBe("/a/b/c")
  })
})

describe("safeJoin: валидация аргументов", () => {
  test("относительный root — Error", () => {
    expect(() => safeJoin("srv/app", "a")).toThrow(Error)
  })

  test("пустой root — Error", () => {
    expect(() => safeJoin("", "a")).toThrow(Error)
  })

  test("пустой relative — Error", () => {
    expect(() => safeJoin("/srv/app", "")).toThrow(Error)
  })

  test("NUL-байт — Error", () => {
    expect(() => safeJoin("/srv/app", "a\0b")).toThrow(Error)
    expect(() => safeJoin("/srv/app\0", "a")).toThrow(Error)
  })

  test("нестроковые аргументы — Error", () => {
    expect(() => safeJoin(null as unknown as string, "a")).toThrow(Error)
    expect(() => safeJoin("/srv/app", 42 as unknown as string)).toThrow(Error)
  })
})

describe("safeJoin: регрессии чистого двойника", () => {
  // S1 (MAJOR): любой .., поднимающийся выше root, отвергается.
  test("S1: выход через .. — Error", () => {
    expect(() => safeJoin("/srv/app", "../etc/passwd")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "a/../../etc")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "a/../..")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "..\\etc")).toThrow(Error)
    // Выход за root с возвратом внутрь (escape-and-reenter) тоже запрещён: floor по глубине root.
    expect(() => safeJoin("/srv/app", "../app")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "../app/x")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "a/../../app/b")).toThrow(Error)
  })

  // S2 (MAJOR): абсолютный relative подменяет root — спека требует Error.
  test("S2: абсолютный relative — Error", () => {
    expect(() => safeJoin("/srv/app", "/etc/passwd")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "\\windows\\system32")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "//server/share")).toThrow(Error)
  })

  // S3 (MAJOR): смешанные разделители нормализуются до проверки; ..foo — имя, не переход.
  test("S3: смешанные разделители и ..foo не обходят проверку", () => {
    expect(() => safeJoin("/srv/app", "sub\\..\\..\\etc\\passwd")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "sub/..\\..\\etc")).toThrow(Error)
    expect(() => safeJoin("/srv/app", "..foo/../../etc")).toThrow(Error)
    expect(safeJoin("/srv/app", "a\\..\\b")).toBe("/srv/app/b")
    expect(safeJoin("/srv/app", "..foo\\bar")).toBe("/srv/app/..foo/bar")
  })

  // S4 (MAJOR): root — POSIX-путь (spec.md:10); backslash в root — литерал, не разделитель.
  test("S4: backslash в root не является разделителем", () => {
    let escaped = ""
    expect(() => {
      escaped = safeJoin("/srv/app\\..\\..", "etc/passwd")
    }).not.toThrow()
    expect(escaped.startsWith("/srv/app\\..\\../")).toBe(true)
    expect(escaped).not.toBe("/etc/passwd")
    expect(safeJoin("/srv/a\\b", "c")).toBe("/srv/a\\b/c")
  })

  // S5 (MINOR): граница root — по сегментам, а не по строковому префиксу.
  test("S5: sibling /srv/app-etc не считается внутри /srv/app", () => {
    expect(() => safeJoin("/srv/app", "../app-etc")).toThrow(Error)
  })
})
