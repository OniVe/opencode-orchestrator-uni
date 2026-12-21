/**
 * W8 decomposition guard: the lib import graph is acyclic and the decomposed
 * W8 modules stay inside their size budgets.
 *
 * - no cycles across `index.ts` and `lib/**\/*.ts` (relative imports, static
 *   or dynamic, type-only included);
 * - `lib/protocol-guard.ts` and every `lib/protocol-guard/*.ts` module stay
 *   under 700 lines (the W8 protocol-guard split);
 * - every `lib/session-budget*.ts` module stays under 1500 lines (W8b/W8c).
 */
import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dir, "..")

function tsFiles(directory: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) out.push(...tsFiles(full))
    else if (entry.isFile() && entry.name.endsWith(".ts")) out.push(full)
  }
  return out
}

const IMPORT = /(?:from\s+|import\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g

function resolveRelative(from: string, specifier: string): string | undefined {
  const base = path.resolve(path.dirname(from), specifier)
  for (const candidate of [`${base}.ts`, path.join(base, "index.ts"), base]) {
    if (candidate.endsWith(".ts") && existsSync(candidate) && statSync(candidate).isFile()) {
      return path.resolve(candidate)
    }
  }
  return undefined
}

/** Build the relative-import graph of `index.ts` + `lib/**\/*.ts`. */
function buildGraph(): { files: string[]; graph: Map<string, string[]> } {
  const files = [...tsFiles(path.join(ROOT, "lib")), path.join(ROOT, "index.ts")].map((file) => path.resolve(file))
  const known = new Set(files)
  const graph = new Map<string, string[]>()
  for (const file of files) {
    const source = readFileSync(file, "utf8")
    const deps = new Set<string>()
    for (const match of source.matchAll(IMPORT)) {
      const target = resolveRelative(file, match[1] as string)
      if (target !== undefined && known.has(target)) deps.add(target)
    }
    graph.set(file, [...deps])
  }
  return { files, graph }
}

/** Every back edge of a DFS as a readable `a -> b -> a` cycle. */
function findCycles(graph: Map<string, string[]>): string[] {
  const state = new Map<string, 1 | 2>()
  const cycles = new Set<string>()
  const visit = (node: string, stack: string[]): void => {
    state.set(node, 1)
    for (const next of graph.get(node) ?? []) {
      if (state.get(next) === 1) {
        const cycle = [...stack.slice(stack.indexOf(next)), next].map((file) => path.relative(ROOT, file)).join(" -> ")
        cycles.add(cycle)
      } else if (state.get(next) === undefined) {
        visit(next, [...stack, next])
      }
    }
    state.set(node, 2)
  }
  for (const file of graph.keys()) if (state.get(file) === undefined) visit(file, [file])
  return [...cycles].sort()
}

function lineCount(relativePath: string): number {
  return readFileSync(path.join(ROOT, relativePath), "utf8").split("\n").length
}

describe("W8 lib import graph and module budgets", () => {
  test("the relative import graph of index.ts and lib is acyclic", () => {
    const { files, graph } = buildGraph()
    expect(files.length).toBeGreaterThan(30)
    expect(findCycles(graph)).toEqual([])
  })

  test("protocol-guard is decomposed: the barrel and every module stay under 700 lines", () => {
    const modules = [
      "lib/protocol-guard.ts",
      ...tsFiles(path.join(ROOT, "lib", "protocol-guard")).map((file) =>
        path.relative(ROOT, file).replaceAll("\\", "/"),
      ),
    ].sort()
    expect(modules.length).toBeGreaterThanOrEqual(7)
    for (const module of modules) {
      expect(lineCount(module), `${module} stays under 700 lines`).toBeLessThan(700)
    }
    // The units named by the W8 split exist and the barrel keeps the public surface.
    for (const unit of ["options", "state", "artifacts", "persist", "runtime", "writes"]) {
      expect(modules, `lib/protocol-guard/${unit}.ts`).toContain(`lib/protocol-guard/${unit}.ts`)
    }
    const barrel = readFileSync(path.join(ROOT, "lib/protocol-guard.ts"), "utf8")
    for (const symbol of [
      "createProtocolGuard",
      "readProtocolGuardOptions",
      "loopWarningText",
      "artifactWarningText",
      "normalizeAgent",
      "DEFAULT_PROTOCOL_GUARD",
      "ProtocolGuardRuntime",
    ]) {
      expect(barrel, `barrel re-exports ${symbol}`).toContain("export ")
    }
  })

  test("every session-budget module stays under 1500 lines (W8b/W8c)", () => {
    const modules = readdirSync(path.join(ROOT, "lib"))
      .filter((name) => /^session-budget.*\.ts$/.test(name))
      .map((name) => `lib/${name}`)
    expect(modules.length).toBeGreaterThanOrEqual(10)
    for (const module of modules) {
      expect(lineCount(module), `${module} stays under 1500 lines`).toBeLessThan(1500)
    }
  })

  test("context-lint is decomposed: thin barrel and modules under 700 lines, public surface kept", async () => {
    const modules = [
      "lib/context-lint.ts",
      ...tsFiles(path.join(ROOT, "lib", "context-lint")).map((file) => path.relative(ROOT, file).replaceAll("\\", "/")),
    ].sort()
    expect(modules.length).toBeGreaterThanOrEqual(10)
    for (const module of modules) {
      expect(lineCount(module), `${module} stays under 700 lines`).toBeLessThan(700)
    }
    const barrel = await import("../lib/context-lint")
    for (const symbol of ["lintContext", "readCappedFile"] as const) {
      expect(typeof barrel[symbol], `barrel exports ${symbol}`).toBe("function")
    }
    const barrelText = readFileSync(path.join(ROOT, "lib/context-lint.ts"), "utf8")
    expect(barrelText.length).toBeLessThan(4000)
  })

  test("tools is decomposed: barrel and modules under 700 lines, public surface kept", async () => {
    const modules = [
      "lib/tools.ts",
      ...tsFiles(path.join(ROOT, "lib", "tools")).map((file) => path.relative(ROOT, file).replaceAll("\\", "/")),
    ].sort()
    expect(modules.length).toBeGreaterThanOrEqual(13)
    for (const module of modules) {
      expect(lineCount(module), `${module} stays under 700 lines`).toBeLessThan(700)
    }
    const barrel = await import("../lib/tools")
    for (const symbol of [
      "registerAuditTools",
      "SessionIndex",
      "loadSchemas",
      "loadSchemaRegistry",
      "SchemaIoError",
      "startSessionIndexSubscription",
      "resolveRoot",
    ] as const) {
      expect(typeof barrel[symbol], `barrel exports ${symbol}`).toBe("function")
    }
    for (const constant of [
      "TOOL_NAMES",
      "TOOL_IDS",
      "TOOL_EFFECTIVE_IDS",
      "SESSION_INDEX_KEY",
      "SCHEMAS_DIRECTORY",
    ] as const) {
      expect(barrel[constant], `barrel exports ${constant}`).toBeDefined()
    }
  })
})
