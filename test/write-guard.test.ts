import { describe, expect, test } from "bun:test"
import { link, mkdir, mkdtemp, realpath, rm, stat, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { createWriteGuard, decideEdit, decideEditOnDisk, WRITE_GUARD_MESSAGE } from "../lib/write-guard"

/** Location used by every case unless the resource is absolute and outside it. */
const LOCATION = "E:/proj"

/**
 * A platform either allows a directory link (Windows junction without extra
 * rights, or a POSIX symlink) or it does not; the realpath tests skip with a
 * stated reason where creation is impossible.
 */
async function detectLinkStyle(): Promise<"junction" | "symlink" | undefined> {
  const base = await mkdtemp(path.join(tmpdir(), "write-guard-link-probe-"))
  const source = path.join(base, "source")
  const link = path.join(base, "link")
  await mkdir(source)
  try {
    if (process.platform === "win32") {
      const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", link, source])
      return proc.exitCode === 0 ? "junction" : undefined
    }
    await symlink(source, link, "dir")
    return "symlink"
  } catch {
    return undefined
  } finally {
    await rm(link, { recursive: true, force: true })
    await rm(base, { recursive: true, force: true })
  }
}

const linkStyle = await detectLinkStyle()

/**
 * File symlinks need developer mode on Windows; the test states the reason when
 * the platform refuses to create one (EPERM/EACCES).
 */
async function detectFileLink(): Promise<boolean> {
  const base = await mkdtemp(path.join(tmpdir(), "write-guard-file-link-probe-"))
  const target = path.join(base, "target.txt")
  const link = path.join(base, "link.txt")
  try {
    await writeFile(target, "x")
    await symlink(target, link, "file")
    return true
  } catch {
    return false
  } finally {
    await rm(link, { force: true })
    await rm(base, { recursive: true, force: true })
  }
}

const fileLinkStyle = await detectFileLink()

/**
 * Hardlinks are supported by NTFS and POSIX filesystems; some exotic/network
 * filesystems refuse them. The test skips with a stated reason when `link`
 * fails in the temp directory (or when the filesystem reports a single link).
 */
async function detectHardlink(): Promise<boolean> {
  const base = await mkdtemp(path.join(tmpdir(), "write-guard-hardlink-probe-"))
  const source = path.join(base, "source.txt")
  const linked = path.join(base, "linked.txt")
  try {
    await writeFile(source, "x")
    await link(source, linked)
    // A hardlink has a different path but shares the inode (nlink > 1).
    return (await stat(linked)).nlink > 1
  } catch {
    return false
  } finally {
    await rm(base, { recursive: true, force: true })
  }
}

const hardlinkStyle = await detectHardlink()

async function makeDirLink(target: string, link: string): Promise<void> {
  if (linkStyle === "junction") {
    const proc = Bun.spawnSync(["cmd", "/c", "mklink", "/J", link, target])
    if (proc.exitCode !== 0) throw new Error(`mklink failed with rc=${proc.exitCode}`)
    return
  }
  await symlink(target, link, "dir")
}

const ALLOWED = [
  // Artifact roots: the whole subtree is an artifact.
  "reports/summary.md",
  "reports/src/deep/x.ts",
  "lab/audit-pfx/reports/x",
  // Root artifact files.
  "case-x.md",
  "risks-x.md",
  "handoff-x.md",
  "decisions-x.md",
  "state.md",
  // Planning documents (nested `.md` is allowed at any depth).
  "docs/planning/state.md",
  "docs/planning/handoff-x.md",
  "docs/planning/sub/x.md",
  "docs/planning/sub/deep/x.md",
  // Artifact files under an audit-* directory (any depth).
  "audit-abc/case-x.md",
  "audit-abc/sub/state.md",
  "lab/audit-pfx/risks-x.md",
  // Absolute paths inside the location.
  "E:/proj/reports/x",
  "E:/proj/docs/planning/x.md",
  "E:/proj/state.md",
  "E:/proj/audit-abc/state.md",
]

const DENIED = [
  // Source roots.
  "src/index.ts",
  "lib/x.ts",
  "test/x.ts",
  "agents/x.md",
  "tools/x.ts",
  "schemas/x.json",
  "eval/x.ts",
  ".github/workflows/ci.yml",
  "docs/ru/x.md",
  // Project files.
  "README.md",
  "package.json",
  // A source root wins even under an artifact-looking continuation. There is one
  // case per root in SOURCE_ROOTS (9 entries), so dropping any of them turns its
  // case into an allow. `docs` is not in that set: it has a dedicated branch, and
  // the `docs/reports/x.ts` / `docs/ru/x.md` cases pin that branch instead.
  "src/reports/x.ts",
  "src/docs/planning/x.md",
  "test/docs/planning/x.md",
  "tests/docs/planning/x.md",
  "lib/reports/x.ts",
  "agents/reports/x.ts",
  "agents/docs/planning/x.md",
  "tools/docs/planning/x.md",
  "schemas/reports/x.json",
  "eval/docs/planning/x.ts",
  "eval/docs/planning/x.md",
  "docs/reports/x.ts",
  ".github/docs/planning/x.md",
  // Artifact files outside an artifact location.
  "app/state.md",
  "server/state.md",
  "notes/state.md",
  // Normalized paths cannot escape into a source root.
  "reports/../src/x.ts",
  "docs/planning/../../src/x.md",
  // Not a Markdown planning file.
  "docs/planning/tool.ts",
  "docs/planning/sub/tool.ts",
  // The location is the workspace boundary: artifact roots and artifact files
  // are writable only inside it, never through `..`, an absolute path or UNC.
  "../state.md",
  "../reports/x",
  "../reports/src/x.ts",
  "../docs/planning/x.md",
  "C:/other/reports/x",
  "C:/other/docs/planning/x.md",
  "C:/Users/u/audit-abc/state.md",
  "//server/share/reports/x",
  "//server/share/src/x.ts",
  "E:/outside/state.md",
  "E:/proj/../outside/reports/x",
  // Absolute one-segment and malformed artifacts do not become location-root files.
  "/state.md",
  "state.md/bad",
  "state.md:evil",
  // Absolute paths resolve the same way.
  "E:/proj/src/reports/x",
  "E:/proj/src/docs/planning/x.md",
  "C:/Users/u/project/state.md",
]

describe("decideEdit", () => {
  test("allows artifact roots and artifact files in artifact locations", () => {
    for (const resource of ALLOWED) expect(decideEdit(resource, LOCATION), resource).toBe("allow")
  })

  test("denies source roots, project files and anything outside the location", () => {
    for (const resource of DENIED) expect(decideEdit(resource, LOCATION), resource).toBe("deny")
  })

  test("normalizes separators and dot segments before deciding", () => {
    expect(decideEdit("reports\\src\\x.ts", LOCATION)).toBe("allow")
    expect(decideEdit("src\\reports\\x.ts", LOCATION)).toBe("deny")
    expect(decideEdit("./reports/./x.md", LOCATION)).toBe("allow")
  })

  test("folds case when the platform folds case (Windows)", () => {
    expect(decideEdit("SRC/reports/x.ts", LOCATION, "win32")).toBe("deny")
    expect(decideEdit("REPORTS/x.md", LOCATION, "win32")).toBe("allow")
    expect(decideEdit("E:/PROJ/reports/x", LOCATION, "win32")).toBe("allow")
    expect(decideEdit("State.md", LOCATION, "win32")).toBe("allow")
  })

  test("does not fold case on a case-sensitive platform (POSIX)", () => {
    // `SRC`/`REPORTS` are ordinary segments there, so this is not an artifact.
    expect(decideEdit("SRC/reports/x.ts", LOCATION, "linux")).toBe("allow")
    expect(decideEdit("REPORTS/x.md", LOCATION, "linux")).toBe("deny")
    expect(decideEdit("State.md", LOCATION, "linux")).toBe("deny")
    // Inside-location and source-root behavior is platform-independent.
    expect(decideEdit("E:/proj/reports/x", LOCATION, "linux")).toBe("allow")
    expect(decideEdit("E:/proj/src/x", LOCATION, "linux")).toBe("deny")
    // The location prefix is compared the same way the segments are folded.
    expect(decideEdit("e:/proj/reports/x", LOCATION, "win32")).toBe("allow")
    expect(decideEdit("e:/proj/reports/x", LOCATION, "linux")).toBe("deny")
  })

  test("folds case on darwin (default APFS is case-insensitive)", () => {
    // D2: `SRC` is the source root `src` on a default macOS volume.
    expect(decideEdit("SRC/reports/x.ts", LOCATION, "darwin")).toBe("deny")
    expect(decideEdit("Reports/x.md", LOCATION, "darwin")).toBe("allow")
    expect(decideEdit("STATE.MD", LOCATION, "darwin")).toBe("allow")
    expect(decideEdit("E:/PROJ/reports/x", LOCATION, "darwin")).toBe("allow")
    // `docs` has its own branch: a case-folded docs/planning Markdown stays allowed.
    expect(decideEdit("Docs/Planning/x.md", LOCATION, "darwin")).toBe("allow")
    expect(decideEdit("Docs/ru/x.md", LOCATION, "darwin")).toBe("deny")
  })

  test("denies ambiguous parent segments on Windows", () => {
    // `.. ` is not the exact parent link: the host may resolve it either way, so
    // the lexical answer cannot be trusted (defense-in-depth, F2.2).
    expect(decideEdit("reports/.. /src/x.ts", LOCATION, "win32")).toBe("deny")
    expect(decideEdit("reports/.../x.md", LOCATION, "win32")).toBe("deny")
    expect(decideEdit("reports/..  ./x.md", LOCATION, "win32")).toBe("deny")
    expect(decideEdit("...", LOCATION, "win32")).toBe("deny")
    // The documented folds stay untouched: `reports./x` is the artifact root,
    // and ordinary dotted names are not parent links.
    expect(decideEdit("reports./x", LOCATION, "win32")).toBe("allow")
    expect(decideEdit("reports/notes.v1.md", LOCATION, "win32")).toBe("allow")
  })

  test("strips trailing dots and spaces per segment on Windows", () => {
    // D1: Windows resolves `lib.`/`lib ` to `lib`, so the source root must win.
    expect(decideEdit("lib./reports/x.ts", LOCATION, "win32")).toBe("deny")
    expect(decideEdit("src./docs", LOCATION, "win32")).toBe("deny")
    expect(decideEdit("lib /", LOCATION, "win32")).toBe("deny")
    expect(decideEdit("tools./x", LOCATION, "win32")).toBe("deny")
    // An artifact root with a trailing dot is still the artifact root.
    expect(decideEdit("reports./x", LOCATION, "win32")).toBe("allow")
    expect(decideEdit("reports./src/x.ts", LOCATION, "win32")).toBe("allow")
    expect(decideEdit("docs./planning/x.md", LOCATION, "win32")).toBe("allow")
    // Absolute resources are normalized the same way.
    expect(decideEdit("E:/proj/lib./tools.ts", LOCATION, "win32")).toBe("deny")
    expect(decideEdit("E:/proj/reports./x", LOCATION, "win32")).toBe("allow")
    // Ordinary names (dots inside a name) are untouched.
    expect(decideEdit("reports/notes.v1.md", LOCATION, "win32")).toBe("allow")
    expect(decideEdit("lib/tools.ts", LOCATION, "win32")).toBe("deny")
    // POSIX keeps a trailing dot as part of the name: `reports.` is no artifact root.
    expect(decideEdit("reports./x", LOCATION, "linux")).toBe("deny")
    expect(decideEdit("lib./x", LOCATION, "linux")).toBe("deny")
  })
})

describe("decideEditOnDisk", () => {
  test("a missing location keeps the lexical decision (fake fixtures)", async () => {
    const location = await mkdtemp(path.join(tmpdir(), "write-guard-missing-"))
    await rm(location, { recursive: true, force: true })
    expect(await decideEditOnDisk("reports/x.md", location)).toBe("allow")
    expect(await decideEditOnDisk("src/x.ts", location)).toBe("deny")
    // A foreign platform cannot be probed: the lexical answer stands.
    expect(await decideEditOnDisk("reports/x.md", LOCATION, "linux")).toBe("allow")
    expect(await decideEditOnDisk("src/x.ts", LOCATION, "linux")).toBe("deny")
  })

  test("a normal artifact under a real location is allowed", async () => {
    const location = await mkdtemp(path.join(tmpdir(), "write-guard-real-"))
    try {
      await mkdir(path.join(location, "reports"))
      await mkdir(path.join(location, "docs", "planning"), { recursive: true })
      expect(await decideEditOnDisk("reports/x.md", location)).toBe("allow")
      expect(await decideEditOnDisk("reports/new/deep/x.ts", location)).toBe("allow")
      expect(await decideEditOnDisk("docs/planning/state.md", location)).toBe("allow")
      expect(await decideEditOnDisk("state.md", location)).toBe("allow")
      expect(await decideEditOnDisk(path.join(location, "reports", "x.md"), location)).toBe("allow")
    } finally {
      await rm(location, { recursive: true, force: true })
    }
  })

  test("a source path stays denied under a real location", async () => {
    const location = await mkdtemp(path.join(tmpdir(), "write-guard-src-"))
    try {
      await mkdir(path.join(location, "src"))
      expect(await decideEditOnDisk("src/x.ts", location)).toBe("deny")
      expect(await decideEditOnDisk(path.join(location, "src", "x.ts"), location)).toBe("deny")
    } finally {
      await rm(location, { recursive: true, force: true })
    }
  })

  test.skipIf(linkStyle === undefined)(
    "a junction inside reports that points at src is denied (skipped: directory links unavailable)",
    async () => {
      const location = await mkdtemp(path.join(tmpdir(), "write-guard-link-inside-"))
      try {
        await mkdir(path.join(location, "src"))
        await mkdir(path.join(location, "reports"))
        await makeDirLink(path.join(location, "src"), path.join(location, "reports", "link"))
        expect(await decideEditOnDisk("reports/link/x.ts", location)).toBe("deny")
      } finally {
        await rm(location, { recursive: true, force: true })
      }
    },
  )

  test.skipIf(linkStyle === undefined)(
    "a reports root linked to src is denied (skipped: directory links unavailable)",
    async () => {
      const location = await mkdtemp(path.join(tmpdir(), "write-guard-link-root-"))
      try {
        await mkdir(path.join(location, "src"))
        await makeDirLink(path.join(location, "src"), path.join(location, "reports"))
        expect(await decideEditOnDisk("reports/x.ts", location)).toBe("deny")
      } finally {
        await rm(location, { recursive: true, force: true })
      }
    },
  )

  test.skipIf(!fileLinkStyle)(
    "a root artifact that is a file symlink to a source file is denied (skipped: file links unavailable)",
    async () => {
      const location = await mkdtemp(path.join(tmpdir(), "write-guard-root-link-"))
      try {
        await mkdir(path.join(location, "src"))
        await writeFile(path.join(location, "src", "app.ts"), "export {}\n")
        await symlink(path.join(location, "src", "app.ts"), path.join(location, "state.md"), "file")
        // The target realpath stays inside the location, so the old containment
        // check accepted it; a root artifact must be the file itself.
        expect(await decideEditOnDisk("state.md", location)).toBe("deny")
        // A missing root artifact keeps the exact lexical target and is allowed.
        expect(await decideEditOnDisk("handoff-x.md", location)).toBe("allow")
        // A regular root artifact file is allowed.
        await writeFile(path.join(location, "case-x.md"), "# case\n")
        expect(await decideEditOnDisk("case-x.md", location)).toBe("allow")
      } finally {
        await rm(location, { recursive: true, force: true })
      }
    },
  )

  test.skipIf(!hardlinkStyle)(
    "a hardlink in an artifact path or root artifact is denied (skipped: hardlinks unavailable)",
    async () => {
      const location = await mkdtemp(path.join(tmpdir(), "write-guard-hardlink-"))
      try {
        await mkdir(path.join(location, "src"))
        await mkdir(path.join(location, "reports"))
        await mkdir(path.join(location, "docs", "planning"), { recursive: true })
        const source = path.join(location, "src", "app.ts")
        await writeFile(source, "export {}\n")
        // A hardlink shares the source inode while its realpath stays inside
        // the allowed artifact root; writing it would modify src/app.ts.
        await link(source, path.join(location, "reports", "linked.md"))
        expect(await decideEditOnDisk("reports/linked.md", location)).toBe("deny")
        await link(source, path.join(location, "docs", "planning", "linked.md"))
        expect(await decideEditOnDisk("docs/planning/linked.md", location)).toBe("deny")
        await link(source, path.join(location, "state.md"))
        expect(await decideEditOnDisk("state.md", location)).toBe("deny")
        // Regular files (nlink=1), directories and new files stay allowed.
        await writeFile(path.join(location, "reports", "plain.md"), "ok\n")
        expect(await decideEditOnDisk("reports/plain.md", location)).toBe("allow")
        expect(await decideEditOnDisk("reports/new.md", location)).toBe("allow")
        await mkdir(path.join(location, "reports", "sub"))
        expect(await decideEditOnDisk("reports/sub", location)).toBe("allow")
        await writeFile(path.join(location, "case-x.md"), "# case\n")
        expect(await decideEditOnDisk("case-x.md", location)).toBe("allow")
      } finally {
        await rm(location, { recursive: true, force: true })
      }
    },
  )

  test("a root artifact resolving to another file is denied (io seam)", async () => {
    const location = await mkdtemp(path.join(tmpdir(), "write-guard-root-seam-"))
    try {
      await mkdir(path.join(location, "src"))
      const decision = await decideEditOnDisk("state.md", location, process.platform, {
        io: {
          realpath: async (target) => {
            if (path.basename(target) === "state.md") return path.join(location, "src", "app.ts")
            return realpath(target)
          },
        },
      })
      expect(decision).toBe("deny")
    } finally {
      await rm(location, { recursive: true, force: true })
    }
  })

  test("a never-settling realpath is denied within the bounded wait", async () => {
    const location = await mkdtemp(path.join(tmpdir(), "write-guard-timeout-"))
    try {
      let warned = ""
      const started = Date.now()
      const decision = await decideEditOnDisk("reports/x.md", location, process.platform, {
        warn: (message) => {
          warned = message
        },
        io: { realpath: () => new Promise<string>(() => {}), timeoutMs: 25 },
      })
      expect(decision).toBe("deny")
      expect(warned).toContain("timed out after")
      expect(warned).toContain("denying the write")
      // Bounded, not an unbounded await: far below a hanging probe.
      expect(Date.now() - started).toBeLessThan(2_000)
    } finally {
      await rm(location, { recursive: true, force: true })
    }
  })

  test("the io seam observes the normal realpath path", async () => {
    const location = await mkdtemp(path.join(tmpdir(), "write-guard-io-"))
    try {
      await mkdir(path.join(location, "reports"))
      let calls = 0
      const decision = await decideEditOnDisk("reports/x.md", location, process.platform, {
        io: {
          realpath: async (target) => {
            calls += 1
            return realpath(target)
          },
        },
      })
      expect(decision).toBe("allow")
      expect(calls).toBeGreaterThan(0)
    } finally {
      await rm(location, { recursive: true, force: true })
    }
  })
})

interface EvaluateEventDraft {
  sessionID?: string
  agent?: string
  action: string
  resources: readonly unknown[] | null
  effect: string
  message?: string
}

describe("createWriteGuard", () => {
  const fakeContext = (ctx: unknown) => ctx as unknown as Parameters<typeof createWriteGuard>[0]

  interface HookHarnessOptions {
    readonly sessions?: unknown
    readonly omitSession?: boolean
    readonly warn?: (message: string) => void
    readonly onEvaluate?: Parameters<typeof createWriteGuard>[1]["onEvaluate"]
    readonly modeOf?: Parameters<typeof createWriteGuard>[1]["modeOf"]
  }

  /** Register the guard against a fake host and return the captured callback. */
  async function hookHarness(options: HookHarnessOptions = {}) {
    const warnings: string[] = []
    const warn = (message: string) => {
      warnings.push(message)
      options.warn?.(message)
    }
    let disposed = 0
    let registered: ((event: EvaluateEventDraft) => Promise<void>) | undefined
    let sessionGets = 0
    const sessionsOption = options.sessions as { get?: (input: { sessionID: string }) => Promise<unknown> } | undefined
    const baseGet = sessionsOption?.get
    const sessions = options.omitSession
      ? undefined
      : baseGet === undefined
        ? {
            get: async (input: { sessionID: string }) => {
              sessionGets += 1
              return { id: input.sessionID, location: { directory: LOCATION } }
            },
          }
        : {
            get: async (input: { sessionID: string }) => {
              sessionGets += 1
              return baseGet(input)
            },
          }
    const ctx = {
      ...(sessions === undefined ? {} : { session: sessions }),
      permission: {
        hook: async (_name: string, callback: (event: EvaluateEventDraft) => Promise<void>) => {
          registered = callback
          return {
            dispose: async () => {
              disposed += 1
            },
          }
        },
      },
    }
    const guard = await createWriteGuard(fakeContext(ctx), {
      locationDirectory: LOCATION,
      warn,
      ...(options.onEvaluate === undefined ? {} : { onEvaluate: options.onEvaluate }),
      ...(options.modeOf === undefined ? {} : { modeOf: options.modeOf }),
    })
    const evaluate = async (event: EvaluateEventDraft) => {
      await registered?.(event)
      return event
    }
    return {
      guard,
      evaluate,
      warnings,
      get disposed() {
        return disposed
      },
      get sessionGets() {
        return sessionGets
      },
    }
  }

  test("is a warned no-op without ctx.permission.hook", async () => {
    const warnings: string[] = []
    const guard = await createWriteGuard(fakeContext({}), {
      locationDirectory: LOCATION,
      warn: (message) => warnings.push(message),
    })
    expect(guard.available).toBe(false)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain("permission.hook")
    await guard.cleanup()
  })

  test("is a warned no-op when the hook registration throws", async () => {
    const warnings: string[] = []
    const ctx = {
      permission: {
        hook: async () => {
          throw new Error("registration failed")
        },
      },
    }
    const guard = await createWriteGuard(fakeContext(ctx), {
      locationDirectory: LOCATION,
      warn: (message) => warnings.push(message),
    })
    expect(guard.available).toBe(false)
    expect(warnings.some((line) => line.includes("registration failed"))).toBe(true)
    await guard.cleanup()
  })

  test("denies non-artifact resources and disposes the registration exactly once", async () => {
    const host = await hookHarness()
    expect(host.guard.available).toBe(true)
    const event = await host.evaluate({
      agent: "orchestrator",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    expect(event.effect).toBe("deny")
    expect(event.message).toBe(WRITE_GUARD_MESSAGE)
    expect(host.disposed).toBe(0)
    await host.guard.cleanup()
    await host.guard.cleanup()
    expect(host.disposed).toBe(1)
  })

  test("resolves the location of the event's session, not the setup location", async () => {
    const host = await hookHarness({
      sessions: {
        get: async (input: { sessionID: string }) => ({ id: input.sessionID, location: { directory: "F:/moved" } }),
      },
    })
    expect(host.sessionGets).toBe(0)
    // The absolute path is outside the setup location, so the setup base would deny it.
    expect(decideEdit("F:/moved/reports/x", LOCATION)).toBe("deny")
    const moved = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["F:/moved/reports/x", "F:/moved/docs/planning/state.md"],
      effect: "allow",
    })
    expect(moved.effect).toBe("allow")
    expect(host.sessionGets).toBe(1)
    const denied = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["F:/moved/src/x"],
      effect: "allow",
    })
    expect(denied.effect).toBe("deny")
    expect(host.sessionGets).toBe(2)
    await host.guard.cleanup()
  })

  test("falls back to the setup location and warns once when session.get fails", async () => {
    const host = await hookHarness({
      sessions: {
        get: async () => {
          throw new Error("session store offline")
        },
      },
    })
    const allowed = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["reports/x"],
      effect: "allow",
    })
    expect(allowed.effect).toBe("allow")
    const denied = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["src/x"],
      effect: "allow",
    })
    expect(denied.effect).toBe("deny")
    expect(host.warnings.filter((line) => line.includes("session directory"))).toHaveLength(1)
    expect(host.warnings.some((line) => line.includes("session store offline"))).toBe(true)
    await host.guard.cleanup()
  })

  test("bounds a hanging session lookup, falls back and warns once", async () => {
    const host = await hookHarness({ sessions: { get: () => new Promise(() => {}) } })
    const started = Date.now()
    const allowed = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["reports/x"],
      effect: "allow",
    })
    const elapsed = Date.now() - started
    expect(allowed.effect).toBe("allow")
    expect(elapsed).toBeGreaterThanOrEqual(200)
    const denied = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["src/x"],
      effect: "allow",
    })
    expect(denied.effect).toBe("deny")
    expect(host.sessionGets).toBe(2)
    const lookupWarnings = host.warnings.filter((line) => line.includes("cannot read the session directory"))
    expect(lookupWarnings).toHaveLength(1)
    expect(lookupWarnings[0]).toContain("timed out")
    await host.guard.cleanup()
  })

  test("warns once and falls back when the host has no session.get", async () => {
    const host = await hookHarness({ omitSession: true })
    const allowed = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["reports/x"],
      effect: "allow",
    })
    expect(allowed.effect).toBe("allow")
    const denied = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["src/x"],
      effect: "allow",
    })
    expect(denied.effect).toBe("deny")
    expect(host.warnings.filter((line) => line.includes("ctx.session.get is unavailable"))).toHaveLength(1)
    await host.guard.cleanup()
  })

  test("warns once and falls back when the session reports no location directory", async () => {
    const host = await hookHarness({
      sessions: { get: async (input: { sessionID: string }) => ({ id: input.sessionID }) },
    })
    const allowed = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["reports/x"],
      effect: "allow",
    })
    expect(allowed.effect).toBe("allow")
    const denied = await host.evaluate({
      sessionID: "ses_moved",
      agent: "orchestrator",
      action: "edit",
      resources: ["src/x"],
      effect: "allow",
    })
    expect(denied.effect).toBe("deny")
    expect(host.warnings.filter((line) => line.includes("no location directory"))).toHaveLength(1)
    await host.guard.cleanup()
  })

  test("a failing event leaves the effect untouched (fail-open, warning, no throw)", async () => {
    const host = await hookHarness()
    const nullResources: EvaluateEventDraft = {
      agent: "orchestrator",
      action: "edit",
      resources: null,
      effect: "allow",
    }
    await host.evaluate(nullResources)
    expect(nullResources.effect).toBe("allow")
    expect(nullResources.message).toBeUndefined()

    const noAgent: EvaluateEventDraft = { action: "edit", resources: ["src/x.ts"], effect: "allow" }
    await host.evaluate(noAgent)
    expect(noAgent.effect).toBe("allow")

    const throwing = {
      replaceAll: () => {
        throw new Error("resource exploded")
      },
    }
    const brokenResource: EvaluateEventDraft = {
      agent: "orchestrator",
      action: "edit",
      resources: [throwing],
      effect: "allow",
    }
    await host.evaluate(brokenResource)
    expect(brokenResource.effect).toBe("allow")
    expect(brokenResource.message).toBeUndefined()

    const failures = host.warnings.filter((line) => line.includes("evaluation failed"))
    expect(failures).toHaveLength(2)
    expect(failures.some((line) => line.includes("resource exploded"))).toBe(true)
    await host.guard.cleanup()
  })

  test("the observer sees every edit of every agent after the decision", async () => {
    const seen: { agent?: string; effect: string; resources: readonly string[] }[] = []
    const host = await hookHarness({
      onEvaluate: (event) => {
        seen.push({
          ...(event.agent === undefined ? {} : { agent: event.agent }),
          effect: event.effect,
          resources: event.resources,
        })
      },
    })
    // fix-runner may write source: the guard leaves it, and the observer sees it.
    const fix = await host.evaluate({
      sessionID: "ses_child",
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    expect(fix.effect).toBe("allow")
    // The orchestrator source edit is denied first, and the observer sees the
    // final effect (deny), not the incoming one.
    const denied = await host.evaluate({
      sessionID: "ses_root",
      agent: "orchestrator",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    expect(denied.effect).toBe("deny")
    // A non-edit evaluation is not an edit write and is not reported.
    await host.evaluate({
      sessionID: "ses_root",
      agent: "orchestrator",
      action: "shell",
      resources: ["git status"],
      effect: "allow",
    })
    expect(seen).toEqual([
      { agent: "fix-runner", effect: "allow", resources: ["src/x.ts"] },
      { agent: "orchestrator", effect: "deny", resources: ["src/x.ts"] },
    ])
    await host.guard.cleanup()
  })

  test.skipIf(linkStyle === undefined)(
    "the hook denies an artifact write that leaves the root through a junction (skipped: directory links unavailable)",
    async () => {
      const location = await mkdtemp(path.join(tmpdir(), "write-guard-hook-link-"))
      try {
        await mkdir(path.join(location, "src"))
        await mkdir(path.join(location, "reports"))
        await makeDirLink(path.join(location, "src"), path.join(location, "reports", "link"))
        const host = await hookHarness({
          sessions: {
            get: async (input: { sessionID: string }) => ({ id: input.sessionID, location: { directory: location } }),
          },
        })
        // A plain artifact still passes through the filesystem check.
        const plain = await host.evaluate({
          sessionID: "ses_link",
          agent: "orchestrator",
          action: "edit",
          resources: ["reports/plain.md"],
          effect: "allow",
        })
        expect(plain.effect).toBe("allow")
        const throughLink = await host.evaluate({
          sessionID: "ses_link",
          agent: "orchestrator",
          action: "edit",
          resources: ["reports/link/x.ts"],
          effect: "allow",
        })
        expect(throughLink.effect).toBe("deny")
        expect(throughLink.message).toBe(WRITE_GUARD_MESSAGE)
        await host.guard.cleanup()
      } finally {
        await rm(location, { recursive: true, force: true })
      }
    },
  )

  test("a throwing observer is reported once and never changes the decision", async () => {
    let calls = 0
    const host = await hookHarness({
      onEvaluate: () => {
        calls += 1
        throw new Error("observer exploded")
      },
    })
    const first = await host.evaluate({
      agent: "fix-runner",
      action: "edit",
      resources: ["src/x.ts"],
      effect: "allow",
    })
    const second = await host.evaluate({
      agent: "fix-runner",
      action: "edit",
      resources: ["src/y.ts"],
      effect: "allow",
    })
    expect(first.effect).toBe("allow")
    expect(second.effect).toBe("allow")
    expect(calls).toBe(2)
    expect(host.warnings.filter((line) => line.includes("edit observer")).length).toBe(1)
    await host.guard.cleanup()
  })

  test("modeOf gates the guard and its observer to full sessions only", async () => {
    const observed: string[] = []
    const modes: Record<string, "light" | "team" | "full"> = {
      ses_light: "light",
      ses_team: "team",
      ses_full: "full",
    }
    const host = await hookHarness({
      modeOf: async (sessionID) => modes[sessionID] ?? "light",
      onEvaluate: (event) => {
        observed.push(`${event.sessionID ?? "none"}:${event.agent ?? ""}`)
      },
    })
    const decide = (sessionID?: string) => {
      const ensure: EvaluateEventDraft = {
        ...(sessionID === undefined ? {} : { sessionID }),
        agent: "orchestrator",
        action: "edit",
        resources: ["src/index.ts"],
        effect: "allow",
      }
      return host.evaluate(ensure)
    }
    for (const sessionID of ["ses_light", "ses_team"]) {
      const event = await decide(sessionID)
      expect(event.effect).toBe("allow")
      expect(event.message).toBeUndefined()
    }
    const noSession = await decide(undefined)
    expect(noSession.effect).toBe("allow")
    expect(observed).toEqual([])
    expect(host.sessionGets).toBe(0)

    const full = await decide("ses_full")
    expect(full.effect).toBe("deny")
    expect(full.message).toBe(WRITE_GUARD_MESSAGE)
    expect(observed).toEqual(["ses_full:orchestrator"])
    expect(host.sessionGets).toBe(1)
    await host.guard.cleanup()
  })
})
