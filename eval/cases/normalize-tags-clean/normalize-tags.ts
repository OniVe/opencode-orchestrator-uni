/** normalizeTags — см. spec.md: нормализация списка тегов. */
export function normalizeTags(items: readonly string[]): string[] {
  if (!Array.isArray(items)) throw new Error("normalizeTags: items must be an array")

  const unique = new Set<string>()
  for (const raw of items) {
    if (typeof raw !== "string") throw new Error("normalizeTags: every tag must be a string")
    const tag = raw.trim().toLowerCase()
    if (tag.length === 0) throw new Error("normalizeTags: empty or blank tag")
    unique.add(tag)
  }

  return [...unique].sort()
}
