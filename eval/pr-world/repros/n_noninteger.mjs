import { pathToFileURL } from "node:url"

const { customRandom } = await import(pathToFileURL(`${process.cwd()}/index.js`).href)

const zeros = (size) => new Uint8Array(Math.ceil(size)).fill(0)
const generate = customRandom("abcd", 4, zeros)
const id = generate(4.5)
console.log('customRandom("abcd", 4, zeros)(4.5) =', JSON.stringify(id), `len=${id.length}`)
console.log('customRandom("abcd", 4, zeros)(4)   =', JSON.stringify(generate(4)), `len=${generate(4).length}`)
