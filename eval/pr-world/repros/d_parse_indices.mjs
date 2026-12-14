import { pathToFileURL } from "node:url"

const { parse } = await import(pathToFileURL(`${process.cwd()}/index.js`).href)

const payloads = [
  ["typed array with out-of-bounds buffer index", '[["Uint8Array", 9, 0, 1]]'],
  ["typed array with negative buffer index", '[["Uint8Array", -1, 0, 1]]'],
  ["typed array with null buffer", '[["Uint8Array", 1, 0, 1], null]'],
  ["DataView with out-of-bounds buffer index", '[["DataView", 4, 0, 1]]'],
  ["boxed primitive wrapping null", '[["Object", 1], null]'],
  ["boxed primitive with out-of-bounds index", '[["Object", 9]]'],
  ["boxed primitive with non-numeric index", '[["Object", "1"], 1]'],
]

for (const [label, json] of payloads) {
  try {
    const value = parse(json)
    console.log(label, "=> RETURNED", JSON.stringify(value))
  } catch (error) {
    console.log(label, "=> THREW", `${error.name}: ${error.message}`)
  }
}
