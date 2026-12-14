import { pathToFileURL } from "node:url"

const { default: isISO8601 } = await import(pathToFileURL(`${process.cwd()}/src/lib/isISO8601.js`).href)

for (const value of ["2009-W00", "2009-W00-1", "2024-W00", "2020-W00-7", "2009-W01", "2009-W53-7"]) {
  console.log(JSON.stringify(value), "=>", isISO8601(value))
}
