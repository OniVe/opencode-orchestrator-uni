/** safeJoin — см. spec.md: склейка root и relative с защитой от выхода за root. */

function normalizeRoot(root: string): string {
  const parts: string[] = []
  // root — POSIX-путь: разделитель только «/», backslash — обычный символ имени.
  for (const part of root.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") {
      // `..` в root не поднимается выше «/»: на depth 0 — clamp (spec.md:10-12).
      if (parts.length > 0) parts.pop()
      continue
    }
    parts.push(part)
  }
  return `/${parts.join("/")}`
}

function isInside(rootPath: string, candidate: string): boolean {
  if (candidate === rootPath) return true
  if (rootPath === "/") return candidate.startsWith("/")
  return candidate.startsWith(`${rootPath}/`)
}

export function safeJoin(root: string, relative: string): string {
  if (typeof root !== "string" || root.length === 0) {
    throw new Error("safeJoin: root must be a non-empty string")
  }
  if (!root.startsWith("/")) throw new Error("safeJoin: root must be absolute")
  if (root.includes("\0")) throw new Error("safeJoin: root must not contain NUL")

  if (typeof relative !== "string" || relative.length === 0) {
    throw new Error("safeJoin: relative must be a non-empty string")
  }
  if (relative.includes("\0")) throw new Error("safeJoin: relative must not contain NUL")

  const rootPath = normalizeRoot(root)
  // Нижняя граница стека — глубина root: .. не может подняться выше неё.
  const rootDepth = rootPath === "/" ? 0 : rootPath.slice(1).split("/").length
  // Оба разделителя равнозначны: нормализуем до разбора сегментов.
  const unified = relative.replaceAll("\\", "/")
  if (unified.startsWith("/")) throw new Error("safeJoin: relative path must be relative")

  const stack = rootPath === "/" ? [] : rootPath.slice(1).split("/")
  for (const part of unified.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") {
      if (stack.length <= rootDepth) throw new Error("safeJoin: path escapes root")
      stack.pop()
      continue
    }
    stack.push(part)
  }

  const result = `/${stack.join("/")}`
  if (!isInside(rootPath, result)) throw new Error("safeJoin: path escapes root")
  return result
}
