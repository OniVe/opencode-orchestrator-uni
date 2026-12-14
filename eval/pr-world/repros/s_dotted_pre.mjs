import { createRequire } from "node:module"

const require = createRequire(`${process.cwd()}/package.json`)
const semver = require("./index.js")

const cases = [
  ["3.0.0-alpha.beta.5.4", "prerelease", false, "alpha.beta"],
  ["3.0.0-alpha.beta.5.4", "prerelease", false, "alpha.beta.5"],
  ["3.0.0-alpha.beta.gamma", "prerelease", false, "alpha.beta"],
  ["1.2.3-alpha.1", "prerelease", false, "alpha"],
]

for (const [version, release, options, identifier] of cases) {
  console.log(
    `inc(${version}, ${release}, ${options}, ${identifier}) =>`,
    JSON.stringify(semver.inc(version, release, options, identifier)),
  )
}
