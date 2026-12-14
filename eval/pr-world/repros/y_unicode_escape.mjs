import { pathToFileURL } from "node:url"

const YAML = await import(pathToFileURL(`${process.cwd()}/src/index.ts`).href)

for (const source of ['"\\x0"', '"\\U00110000"', '"\\uD800"']) {
  try {
    const doc = YAML.parseDocument(source)
    console.log(
      JSON.stringify(source),
      "=> errors:",
      JSON.stringify(doc.errors.map((e) => ({ code: e.code, message: e.message }))),
      "value:",
      JSON.stringify(doc.toJS()),
    )
  } catch (error) {
    console.log(JSON.stringify(source), "=> THREW", `${error.name}: ${error.message}`)
  }
}
