/** splitCsvLine — см. spec.md: разбор одной CSV-строки в массив полей. */
export function splitCsvLine(line: string): string[] {
  if (typeof line !== "string") throw new Error("splitCsvLine: line must be a string")

  const fields: string[] = []
  let index = 0

  for (;;) {
    if (line[index] === '"') {
      // Поле в кавычках: запятые внутри — часть значения, `""` — экранированная кавычка.
      let value = ""
      let segmentStart = index + 1
      index += 1
      let closed = false
      while (index < line.length) {
        if (line[index] === '"') {
          if (line[index + 1] === '"') {
            // Копируем сегмент вместе с первой кавычкой пары и пропускаем обе.
            value += line.slice(segmentStart, index + 1)
            index += 2
            segmentStart = index
            continue
          }
          value += line.slice(segmentStart, index)
          index += 1
          closed = true
          break
        }
        index += 1
      }
      if (!closed) throw new Error("splitCsvLine: unclosed quote")
      fields.push(value)
    } else {
      const start = index
      while (index < line.length && line[index] !== ",") {
        if (line[index] === '"') throw new Error("splitCsvLine: quote inside unquoted field")
        index += 1
      }
      fields.push(line.slice(start, index))
    }

    if (index >= line.length) break
    if (line[index] !== ",") throw new Error("splitCsvLine: unexpected character after closing quote")
    index += 1
  }

  return fields
}
