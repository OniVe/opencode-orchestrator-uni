import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"

const outdir = mkdtempSync(join(tmpdir(), "sj-repro-"))
const built = await Bun.build({ entrypoints: [`${process.cwd()}/src/index.ts`], target: "node", outdir })
if (!built.success) throw new Error(built.logs.map(String).join("\n"))
const { default: SuperJSON } = await import(pathToFileURL(built.outputs[0].path).href)

const a = { tag: "a" }
const b = { tag: "b" }
const input = { set: new Set([a, b]), a, b }

const output = SuperJSON.deserialize(SuperJSON.serialize(input))
const entries = [...output.set]
console.log("set size =", entries.length)
console.log("set tags in order =", JSON.stringify(entries.map((v) => v?.tag)))
console.log("set[0] === output.a =", entries[0] === output.a)
console.log("set[1] === output.b =", entries[1] === output.b)
console.log("has(output.a) =", output.set.has(output.a), "has(output.b) =", output.set.has(output.b))
console.log("output.a.tag =", output.a?.tag, "output.b.tag =", output.b?.tag)
