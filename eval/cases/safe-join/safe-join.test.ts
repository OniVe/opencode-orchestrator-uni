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
