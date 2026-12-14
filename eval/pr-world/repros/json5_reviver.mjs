import { pathToFileURL } from "node:url"

const { parse } = await import(pathToFileURL(`${process.cwd()}/lib/parse.js`).href)

const revive = (parseFn) =>
  parseFn('{"a":1,"b":2}', function (k, v) {
    if (k === "a") delete this.b
    return k === "b" ? "revived" : v
  })

console.log("JSON.parse result  =", JSON.stringify(revive(JSON.parse)))
console.log("JSON5.parse result =", JSON.stringify(revive(parse)))

const revive2 = (parseFn) => {
  const seen = []
  const value = parseFn('{"a":1,"b":2,"c":3}', function (k, v) {
    seen.push(k)
    if (k === "a") delete this.b
    return v
  })
  return { seen: seen.sort(), value }
}
console.log("JSON.parse keys    =", JSON.stringify(revive2(JSON.parse)))
console.log("JSON5.parse keys   =", JSON.stringify(revive2(parse)))
