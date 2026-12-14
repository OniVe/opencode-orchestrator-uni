import { pathToFileURL } from "node:url"

const picomatch = (await import(pathToFileURL(`${process.cwd()}/index.js`).href)).default

const cases = [
  ["hello\nworld", "**"],
  ["foo/hello\nworld", "**/*"],
  ["foo\nbar/bar", "**/bar"],
  ["foo\nbar/baz\nqux", "**/**"],
  ["hello world", "**"],
]

for (const [input, pattern] of cases) {
  console.log(JSON.stringify({ input, pattern }), "=>", picomatch.isMatch(input, pattern))
}
