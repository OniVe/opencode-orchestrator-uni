/**
 * session-budget-tool-output: the extracted capping helpers keep the model-facing
 * contract (text-only extraction, file parts preserved), the head/surrogate
 * handling, the private-root naming/liveness helpers and the writer/containment
 * checks. A regression in capping must fail here, not only in the runtime suite.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, utimes } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type {
  OutputRootSweepOptions as BarrelSweepOptions,
  OutputRootSweepResult as BarrelSweepResult,
} from "../lib/session-budget"
import {
  boundSessionDirectories,
  cappedContent,
  DEFAULT_OUTPUT_ROOT_MAX_AGE_MS,
  headOf,
  OUTPUT_ROOT_PREFIX,
  outputRootKey,
  outputRootPid,
  registerActiveOutputRoots,
  sessionOutputDirectory,
  sweepStaleOutputRoots,
  toolResultText,
  unregisterActiveOutputRoots,
  wellFormed,
  writeCappedOutput,
} from "../lib/session-budget-tool-output"

const tempDirs: string[] = []

async function tempDir(): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "w8b4-output-"))
  tempDirs.push(directory)
  return directory
}

afterEach(async () => {
  for (const directory of tempDirs.splice(0)) await rm(directory, { recursive: true, force: true })
})

describe("session-budget-tool-output content", () => {
  test("toolResultText: string, text parts of an array, and undefined", () => {
    expect(toolResultText("plain")).toBe("plain")
    expect(
      toolResultText([
        { type: "text", text: "first" },
        { type: "file", uri: "file:///x.png", mime: "image/png" },
        { type: "text", text: "second" },
      ]),
    ).toBe("first\nsecond")
    expect(toolResultText(undefined)).toBe("")
  })

  test("cappedContent: string becomes the stub, array keeps file parts", () => {
    expect(cappedContent("full text", "STUB")).toBe("STUB")
    expect(
      cappedContent(
        [
          { type: "text", text: "full text" },
          { type: "file", uri: "file:///x.png", mime: "image/png", name: "x.png" },
        ],
        "STUB",
      ),
    ).toEqual([
      { type: "text", text: "STUB" },
      { type: "file", uri: "file:///x.png", mime: "image/png", name: "x.png" },
    ])
  })

  test("wellFormed and headOf: lone surrogates and split pairs", () => {
    const lone = `a${String.fromCharCode(0xd800)}b`
    const fixed = wellFormed(lone)
    expect(fixed.isWellFormed()).toBe(true)
    expect(fixed).not.toBe(lone)

    const pair = `x${String.fromCodePoint(0x1f600)}y`
    expect(headOf(pair, 1)).toBe("x")
    // Cutting right after the high surrogate keeps the whole pair.
    expect(headOf(pair, 2)).toBe(`x${String.fromCodePoint(0x1f600)}`)
    expect(headOf(pair, 0)).toBe("")
    expect(headOf(pair, 99)).toBe(pair)
  })
})

describe("session-budget-tool-output root", () => {
  test("outputRootPid and outputRootKey parse and fold the root name", async () => {
    expect(outputRootPid(`${OUTPUT_ROOT_PREFIX}123-abc`)).toBe(123)
    expect(outputRootPid(`${OUTPUT_ROOT_PREFIX}not-a-pid`)).toBeUndefined()
    expect(outputRootPid("other-123-x")).toBeUndefined()

    const root = path.resolve(await tempDir(), "Root")
    expect(outputRootKey(root)).toBe(process.platform === "win32" ? root.toLowerCase() : root)
  })

  test("writeCappedOutput writes the exact text; sessionOutputDirectory creates once and caches", async () => {
    const root = await tempDir()
    let created = 0
    const runtime = {
      afterSessionDirectoryCreated: () => {
        created += 1
      },
    }
    const cache = new Map<string, string>()
    const directory = await sessionOutputDirectory(root, "session-1", cache, runtime)
    expect(created).toBe(1)
    expect(await sessionOutputDirectory(root, "session-1", cache, runtime)).toBe(directory)
    expect(created).toBe(1)

    const text = "capped output \u{1f600}"
    const file = await writeCappedOutput(directory, text)
    expect(path.basename(file).startsWith("c-")).toBe(true)
    expect(path.basename(file).endsWith(".txt")).toBe(true)
    expect(await readFile(file, "utf8")).toBe(text)
  })

  test("boundSessionDirectories evicts the oldest entries beyond the bound", () => {
    const cache = new Map<string, string>([
      ["a", "/a"],
      ["b", "/b"],
      ["c", "/c"],
    ])
    boundSessionDirectories(cache, 2)
    expect([...cache.keys()]).toEqual(["b", "c"])
  })

  test("sweepStaleOutputRoots keeps the current and registered roots, removes an old unregistered one", async () => {
    const base = await tempDir()
    const current = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-current`)
    const registered = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-registered`)
    const stale = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-stale`)
    const fresh = path.join(base, `${OUTPUT_ROOT_PREFIX}${process.pid}-fresh`)
    for (const directory of [current, registered, stale, fresh]) await mkdir(directory)
    const old = new Date(Date.now() - DEFAULT_OUTPUT_ROOT_MAX_AGE_MS - 60 * 60 * 1000)
    for (const directory of [current, registered, stale]) await utimes(directory, old, old)

    const registeredKeys = registerActiveOutputRoots(registered)
    const staleKeys = registerActiveOutputRoots(stale)
    try {
      const first = await sweepStaleOutputRoots({
        directory: base,
        currentRoot: current,
        maxAgeMs: DEFAULT_OUTPUT_ROOT_MAX_AGE_MS,
        isProcessAlive: () => false,
      })
      expect(first.removed).toEqual([])
      expect(first.kept).toBe(4)
      unregisterActiveOutputRoots(staleKeys)

      const second = await sweepStaleOutputRoots({
        directory: base,
        currentRoot: current,
        maxAgeMs: DEFAULT_OUTPUT_ROOT_MAX_AGE_MS,
        isProcessAlive: () => false,
      })
      expect(second.removed).toEqual([path.basename(stale)])
      expect(second.kept).toBe(3)
    } finally {
      unregisterActiveOutputRoots([...registeredKeys, ...staleKeys])
    }
  })

  test("the session-budget barrel re-exports the sweep option and result types", async () => {
    const options: BarrelSweepOptions = { directory: await tempDir(), maxAgeMs: 0 }
    const result: BarrelSweepResult = await sweepStaleOutputRoots(options)
    expect(result).toEqual({ scanned: 0, removed: [], kept: 0, failed: [] })
  })
})
