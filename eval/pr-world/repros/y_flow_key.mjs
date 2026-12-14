import { pathToFileURL } from "node:url"

const YAML = await import(pathToFileURL(`${process.cwd()}/src/index.ts`).href)

const show = (value) => {
  if (value instanceof Map) return { map: [...value.entries()].map(([k, v]) => [k, show(v)]) }
  if (Array.isArray(value)) return value.map(show)
  return value
}

const cases = [
  ["1: 2\n\n[3]: 4", "blank line before flow key"],
  ["1: 2\n# c\n[3]: 4", "comment line before flow key"],
  ["?\n[3]: 4", "empty explicit key before flow key"],
]

for (const [source, label] of cases) {
  const doc = YAML.parseDocument(source)
  console.log(
    label,
    `errors=${doc.errors.length}`,
    doc.errors.map((e) => e.code).join(","),
    `value=${JSON.stringify(show(doc.toJS({ mapAsMap: true })))}`,
  )
}
