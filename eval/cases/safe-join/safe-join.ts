/** safeJoin — см. spec.md: склейка root и relative с защитой от выхода за root. */
import path from "node:path"

function normalizeRoot(root: string): string {
  const parts: string[] = []
  for (const part of root.replaceAll("\\", "/").split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") {
      if (parts.length === 0) throw new Error("safeJoin: root escapes the filesystem root")
      parts.pop()
      continue
    }
    parts.push(part)
  }
  return `/${parts.join("/")}`
}

function normalizeSlashes(value: string): string {
  return value.replaceAll("\\", "/")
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

  // Абсолютный relative уже содержит корень — используем его как готовый путь.
  const unified = normalizeSlashes(relative)
  if (unified.startsWith("/")) return unified

  // Разрешаем "." и ".." в POSIX-нотации; обратные слэши нормализуем в конце.
  const normalized = path.posix.normalize(`${rootPath}/${relative}`)
  return normalizeSlashes(normalized)
}
