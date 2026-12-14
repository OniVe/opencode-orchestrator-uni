import { createRequire } from "node:module"

const require = createRequire(`${process.cwd()}/package.json`)
const qs = require("./lib/index.js")

const inputs = [
  "next=/search?filter%5Bname%5D=x",
  "q=%5B1%5D=2",
  "role=guest%5Bx%5Dy%5D=z",
  "role=guest%5D=admin",
  "q=x%5B%5D=1",
  "a=%5Bx%5D=1&b=%5By%5D=2",
  "a[>=]=23",
]

for (const input of inputs) {
  console.log(JSON.stringify(input), "=>", JSON.stringify(qs.parse(input)))
}
