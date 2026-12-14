import { pathToFileURL } from "node:url"

const picomatch = (await import(pathToFileURL(`${process.cwd()}/index.js`).href)).default

const cases = [
  ["somepath/test.thing.js", "**.thing.js"],
  ["a/b/c.js", "**.js"],
  ["somepath/test.dash-thing.js", "**.dash-thing.js"],
  ["test.thing.js", "**.thing.js"],
  ["somepath/test.thing.js", "**/*.thing.js"],
]

for (const [input, pattern] of cases) {
  console.log(JSON.stringify({ input, pattern }), "=>", picomatch.isMatch(input, pattern))
}
