import { pathToFileURL } from "node:url"

const { uneval } = await import(pathToFileURL(`${process.cwd()}/index.js`).href)

const buffer = new ArrayBuffer(3 * 2 + 1) // 7 bytes, not a multiple of 2
new Uint8Array(buffer).fill(17)
const view = new Uint16Array(buffer, 0, 2)

try {
  const src = uneval(view)
  console.log("uneval(view) =", src)
  // biome-ignore lint/security/noGlobalEval: reproducer intentionally evaluates generated source
  // biome-ignore lint/complexity/noCommaOperator: indirect eval call
  const revived = (0, eval)(src)
  console.log(
    "revived =",
    revived.constructor.name,
    `length=${revived.length}`,
    `byteOffset=${revived.byteOffset}`,
    `buffer.byteLength=${revived.buffer.byteLength}`,
    `bytes=${Array.from(new Uint8Array(revived.buffer)).join(",")}`,
  )
} catch (error) {
  console.log("uneval(view) THREW", `${error.name}: ${error.message}`)
}

const input2 = { view, buffer, again: view }
try {
  const src2 = uneval(input2)
  console.log("uneval(shared) =", src2)
  // biome-ignore lint/security/noGlobalEval: reproducer intentionally evaluates generated source
  // biome-ignore lint/complexity/noCommaOperator: indirect eval call
  const out2 = (0, eval)(src2)
  console.log(
    `shared revived: view.length=${out2.view.length}`,
    `view.buffer.byteLength=${out2.view.buffer.byteLength}`,
    `sameBuffer=${out2.view.buffer === out2.buffer}`,
    `sameView=${out2.view === out2.again}`,
  )
} catch (error) {
  console.log("uneval(shared) THREW", `${error.name}: ${error.message}`)
}
