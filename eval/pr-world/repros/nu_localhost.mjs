import { pathToFileURL } from "node:url"

const { default: normalizeUrl } = await import(pathToFileURL(`${process.cwd()}/index.js`).href)

const opts = { removeExplicitPort: true }
const cases = [
  ["localhost:9802", opts],
  ["localhost:9802/path", opts],
  ["localhost:9802", { ...opts, stripProtocol: true }],
  ["tel:12345", opts],
  ["sms:911", opts],
  ["https://sindresorhus.com:123", opts],
]

for (const [url, options] of cases) {
  try {
    console.log(url, JSON.stringify(options), "=>", JSON.stringify(normalizeUrl(url, options)))
  } catch (error) {
    console.log(url, "=> THREW", `${error.name}: ${error.message}`)
  }
}
