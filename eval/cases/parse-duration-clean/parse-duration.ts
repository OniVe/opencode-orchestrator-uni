/** parseDuration — см. spec.md: строки вида "1h30m" → миллисекунды. */
const FACTORS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const

type Unit = keyof typeof FACTORS

function isDigit(char: string | undefined): boolean {
  return char !== undefined && char >= "0" && char <= "9"
}

export function parseDuration(input: string): number {
  if (typeof input !== "string") throw new Error("parseDuration: input must be a string")
  if (input.length === 0) throw new Error("parseDuration: empty input")

  let index = 0
  let total = 0

  while (index < input.length) {
    const numberStart = index
    while (isDigit(input[index])) index += 1
    if (index === numberStart) throw new Error(`Invalid duration: ${input}`)

    if (input[index] === ".") {
      index += 1
      const fractionStart = index
      while (isDigit(input[index])) index += 1
      if (index === fractionStart) throw new Error(`Invalid duration: ${input}`)
    }

    const number = Number(input.slice(numberStart, index))
    if (!Number.isFinite(number)) throw new Error(`Invalid duration: ${input}`)

    let unit: Unit
    if (input.startsWith("ms", index)) {
      unit = "ms"
      index += 2
    } else if (input[index] === "h") {
      unit = "h"
      index += 1
    } else if (input[index] === "m") {
      unit = "m"
      index += 1
    } else if (input[index] === "s") {
      unit = "s"
      index += 1
    } else {
      throw new Error(`Invalid duration: ${input}`)
    }

    const milliseconds = number * FACTORS[unit]
    if (!Number.isFinite(milliseconds)) throw new Error(`Invalid duration: ${input}`)
    total += milliseconds
    if (!Number.isFinite(total)) throw new Error(`Invalid duration: ${input}`)
  }

  return Math.round(total)
}
