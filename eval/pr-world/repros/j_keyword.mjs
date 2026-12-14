import { pathToFileURL } from "node:url"

const { jsonrepair } = await import(pathToFileURL(`${process.cwd()}/src/index.ts`).href)

const inputs = [
  "trueble",
  "Trueble",
  "false_value",
  "false$",
  "nullifiable",
  "[truee]",
  "[truee",
  "true",
  "false",
  "null",
]

for (const input of inputs) {
  try {
    console.log(JSON.stringify(input), "=>", JSON.stringify(jsonrepair(input)))
  } catch (error) {
    console.log(JSON.stringify(input), "=> THREW", `${error.name}: ${error.message}`)
  }
}
