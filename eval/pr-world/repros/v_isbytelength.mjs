import { pathToFileURL } from "node:url"

const load = async (rel) => (await import(pathToFileURL(`${process.cwd()}/${rel}`).href)).default
const isByteLength = await load("src/lib/isByteLength.js")
const isEmail = await load("src/lib/isEmail.js")

const cases = [
  ['isByteLength("\\uD800", {min:3,max:3})', () => isByteLength("\uD800", { min: 3, max: 3 })],
  ['isByteLength("\\uDC00", {min:3,max:3})', () => isByteLength("\uDC00", { min: 3, max: 3 })],
  ['isByteLength("\\uD800", {max:2})', () => isByteLength("\uD800", { max: 2 })],
  ['isByteLength("😀", {min:4,max:4})', () => isByteLength("😀", { min: 4, max: 4 })],
  ['isEmail("\\uD800@example.com")', () => isEmail("\uD800@example.com")],
]

for (const [label, fn] of cases) {
  try {
    console.log(label, "=>", fn())
  } catch (error) {
    console.log(label, "THREW", `${error.name}: ${error.message}`)
  }
}
