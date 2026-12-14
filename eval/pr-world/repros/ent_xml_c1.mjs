import { pathToFileURL } from "node:url"

const entities = await import(pathToFileURL(`${process.cwd()}/src/index.ts`).href)
const codes = (s) => [...s].map((c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`).join(" ")

const xmlInput = "&#x80;&#x9A;&#128;"
const htmlInput = "&#x80;&#x9A;&#128;"
console.log(
  `decodeXML("${xmlInput}") =`,
  JSON.stringify(entities.decodeXML(xmlInput)),
  "=>",
  codes(entities.decodeXML(xmlInput)),
)
console.log(
  `decodeHTML("${htmlInput}") =`,
  JSON.stringify(entities.decodeHTML(htmlInput)),
  "=>",
  codes(entities.decodeHTML(htmlInput)),
)
console.log('decodeXML("&#0;&#xD800;&#x110000;") =', codes(entities.decodeXML("&#0;&#xD800;&#x110000;")))
