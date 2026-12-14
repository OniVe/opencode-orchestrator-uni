/**
 * Translation guard: every non-reference locale must mirror the reference
 * locale (agents + process documents) if translated — same file sets, same
 * markdown shape, same frontmatter, same SGR templates and schema-bound enum
 * tokens, no leftover Cyrillic, no forbidden ids. `pairIssues` is the contract;
 * this suite runs it over every file of every locale pair.
 */
import { describe, expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { AGENTS_DIRECTORY, DOCS_DIRECTORY, type Locale, SUPPORTED_LOCALES } from "../index"
import { agentFiles, docFiles, markdownShape, pairIssues, REFERENCE_LOCALE, readLocaleFile } from "./support/locales"

const OTHER_LOCALES = SUPPORTED_LOCALES.filter((locale) => locale !== REFERENCE_LOCALE)

const KIT_ROOT = path.resolve(AGENTS_DIRECTORY, "..")

/** The JSON object that starts at `marker` (the reference examples are plain JSON). */
function jsonExampleAt(markdown: string, marker: string): unknown {
  const start = markdown.indexOf(marker)
  if (start === -1) throw new Error(`marker not found: ${marker}`)
  let depth = 0
  let inString = false
  let escaped = false
  for (let index = start; index < markdown.length; index += 1) {
    const character = markdown[index]
    if (inString) {
      if (escaped) escaped = false
      else if (character === "\\") escaped = true
      else if (character === '"') inString = false
      continue
    }
    if (character === '"') {
      inString = true
      continue
    }
    if (character === "{") depth += 1
    else if (character === "}") {
      depth -= 1
      if (depth === 0) return JSON.parse(markdown.slice(start, index + 1))
    }
  }
  throw new Error("unterminated JSON example")
}

/** Sorted dotted key paths of a JSON value (arrays include their index). */
function keyPaths(value: unknown, prefix = ""): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => keyPaths(item, `${prefix}[${index}]`))
  if (typeof value !== "object" || value === null) return []
  return Object.keys(value)
    .sort()
    .flatMap((key) => {
      const current = prefix === "" ? key : `${prefix}.${key}`
      return [current, ...keyPaths((value as Record<string, unknown>)[key], current)]
    })
}

async function fileIssues(root: string, locale: Locale, name: string): Promise<string[]> {
  const reference = await readLocaleFile(root, REFERENCE_LOCALE, name)
  const translated = await readLocaleFile(root, locale, name)
  return pairIssues(reference, translated)
}

describe("locale content parity", () => {
  test("every locale ships the same file sets", async () => {
    const referenceAgents = await agentFiles(REFERENCE_LOCALE)
    const referenceDocs = await docFiles(REFERENCE_LOCALE)
    expect(referenceAgents.length).toBe(9)
    expect(referenceDocs.length).toBe(8)
    for (const locale of OTHER_LOCALES) {
      expect(await agentFiles(locale), `${locale} agent files`).toEqual(referenceAgents)
      expect(await docFiles(locale), `${locale} doc files`).toEqual(referenceDocs)
    }
  })

  for (const locale of OTHER_LOCALES) {
    test(`${REFERENCE_LOCALE} → ${locale}: agent definitions mirror the reference`, async () => {
      for (const name of await agentFiles(REFERENCE_LOCALE)) {
        const issues = await fileIssues(AGENTS_DIRECTORY, locale, name)
        expect(issues, `agents/${locale}/${name}: ${JSON.stringify(issues)}`).toEqual([])
      }
    })
    test(`${REFERENCE_LOCALE} → ${locale}: process documents mirror the reference`, async () => {
      for (const name of await docFiles(REFERENCE_LOCALE)) {
        const issues = await fileIssues(DOCS_DIRECTORY, locale, name)
        expect(issues, `docs/${locale}/${name}: ${JSON.stringify(issues)}`).toEqual([])
      }
    })
  }

  test("process-ready-loop RU/EN pin the same convergence and consolidation semantics", async () => {
    const russian = await readFile(path.join(KIT_ROOT, "docs", "ru", "process-ready-loop.md"), "utf8")
    const english = await readFile(path.join(KIT_ROOT, "docs", "en", "process-ready-loop.md"), "utf8")
    expect(russian).toContain("если цикл не сходится")
    expect(english).toContain("when it does not converge")
    expect(russian).toContain("пустая дельта — `not_consolidated`")
    expect(english).toContain("an empty delta is `not_consolidated`")
    expect(russian).toContain("`closed` — только после сведения")
    expect(english).toContain("`closed` — only after consolidation")
  })

  test("reference session_stats JSON example exposes the same keys in RU and EN", async () => {
    const marker = '{ "ok": true, "sessionID": "ses_…"'
    const russian = await readLocaleFile(DOCS_DIRECTORY, REFERENCE_LOCALE, "reference.md")
    const english = await readLocaleFile(DOCS_DIRECTORY, "en", "reference.md")
    expect(keyPaths(jsonExampleAt(english, marker))).toEqual(keyPaths(jsonExampleAt(russian, marker)))
  })

  test("README.ru.md mirrors README.md in structure", async () => {
    const english = await readFile(path.join(KIT_ROOT, "README.md"), "utf8")
    const russian = await readFile(path.join(KIT_ROOT, "README.ru.md"), "utf8")
    const shapeEnglish = markdownShape(english)
    const shapeRussian = markdownShape(russian)
    expect(shapeRussian.headingLevels).toEqual(shapeEnglish.headingLevels)
    expect(shapeRussian.fences).toBe(shapeEnglish.fences)
    expect(russian.includes("opencode-orchestrator-uni")).toBe(true)
    expect(russian.includes("orchestrator.uni")).toBe(true)
  })
})
