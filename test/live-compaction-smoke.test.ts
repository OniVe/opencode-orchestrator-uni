/**
 * live-compaction-smoke: the live server smoke must not leak the server
 * password, must fail loudly when a turn does not answer, and must treat a
 * failed cleanup as part of the verdict (exit 3). The real happy path is
 * exercised by the opt-in `bun tools/live-compaction-smoke.ts` on a live host;
 * these tests use a fake `opencode serve`.
 */

import { describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { redactSecret, stopProcess } from "../tools/live-compaction-smoke"

const ROOT = path.resolve(import.meta.dir, "..")
const FAKE_SERVER = path.join(ROOT, "test", "support", "fake-opencode-server.ts")

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** A wrapper that runs the fake server through Bun; on Windows a `.cmd` shim. */
async function fakeBinary(directory: string): Promise<string> {
  if (process.platform === "win32") {
    const bin = path.join(directory, "fake-opencode.cmd")
    await writeFile(bin, `@echo off\r\nbun "${FAKE_SERVER}" %*\r\n`, "utf8")
    return bin
  }
  const bin = path.join(directory, "fake-opencode.sh")
  await writeFile(bin, `#!/bin/sh\nexec bun "${FAKE_SERVER}" "$@"\n`, "utf8")
  await chmod(bin, 0o755)
  return bin
}

interface ScriptRun {
  readonly stdout: string
  readonly stderr: string
  readonly exitCode: number
}

/** Run the smoke script as a child so exit codes and cleanup are observable. */
async function runScript(env: Record<string, string>): Promise<ScriptRun> {
  const proc = Bun.spawn([process.execPath, path.join(ROOT, "tools", "live-compaction-smoke.ts")], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout as ReadableStream).text(),
    new Response(proc.stderr as ReadableStream).text(),
    proc.exited,
  ])
  return { stdout, stderr, exitCode }
}

async function readPid(pidFile: string): Promise<number | undefined> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (existsSync(pidFile)) {
      const pid = Number(await readFile(pidFile, "utf8"))
      if (Number.isInteger(pid) && pid > 0) return pid
    }
    await sleep(20)
  }
  return undefined
}

/** Poll `process.kill(pid, 0)` until the process is gone (bounded, 2 s). */
async function waitPidGone(pid: number, timeoutMs = 2000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0)
    } catch {
      return true
    }
    await sleep(20)
  }
  return false
}

describe("live-compaction-smoke", () => {
  test("redacts password/auth variants and URL userinfo", () => {
    const text = [
      "server password S3cr3t-Token",
      "Server Password: Case-Secret1",
      "SERVER PASSWORD=Equ4ls-Secret",
      "Authorization: Basic dXNlcjpwYXNz",
      "Authorization Basic dXNlcjpwYXNz",
      "Authorization Basic ajopajop",
      "https://user:url-secret2@example.com/x",
      "no credentials here",
    ].join("\n")
    const redacted = redactSecret(text)
    for (const secret of ["S3cr3t-Token", "Case-Secret1", "Equ4ls-Secret", "dXNlcjpwYXNz", "ajopajop", "url-secret2"]) {
      expect(redacted).not.toContain(secret)
    }
    expect(redacted).toContain("https://[redacted]@example.com/x")
    expect(redacted).toContain("no credentials here")
    expect(redacted).toContain("[redacted]")

    // A realistic password (43 chars, mixed/digit/hyphen) is remembered as an
    // exact secret and redacted even outside the banner; the generic rules run
    // alongside it, so a second banner/Basic credential is still redacted while
    // safe prose stays intact.
    const exact = "A1b2C3d4E5f6G7h8-I9j0K2l3M4n5O6p7_Q8r9S0t1U2v3"
    const exactBasic = Buffer.from(`opencode:${exact}`).toString("base64")
    const exactText = [
      `server password ${exact}`,
      `Basic ${exactBasic}`,
      "server password Abc-12345",
      "Authorization Basic dXNlcjpwYXNz",
      "https://user:url-secret3@example.com/x",
      "server password authentication-failed",
      "Authorization Basic CamelCaseLong",
    ].join("\n")
    const exactRedacted = redactSecret(exactText, exact)
    expect(exactRedacted).not.toContain(exact)
    expect(exactRedacted).not.toContain(exactBasic)
    expect(exactRedacted).not.toContain("Abc-12345")
    expect(exactRedacted).not.toContain("dXNlcjpwYXNz")
    expect(exactRedacted).not.toContain("url-secret3")
    expect(exactRedacted).toContain("server password authentication-failed")
    expect(exactRedacted).toContain("Authorization Basic CamelCaseLong")

    // Safe prose is not a credential: lowercase/hyphenated words, one-word
    // tokens with a digit but no marker, short CamelCase and non-colon base64
    // stay readable.
    const safe = [
      "The server password is not stored.",
      "server password authentication-failed",
      "server password authentication",
      "server password Authentication1",
      "server password is not stored",
      "Authorization Basic is required.",
      "Authorization Basic mandatory",
      "Authorization Basic Authentication1",
      "Authorization Basic CamelCase",
      "Authorization Basic CamelCaseLong",
      "Authorization Basic abc12345",
      "Authorization Basic abcdefghijkl",
      "Authorization Basic auth-nocolon",
    ].join("\n")
    expect(redactSecret(safe)).toBe(safe)
  })

  test("a binary that never listens is killed, its project removed and rc=1", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "fake-opencode-"))
    const pidFile = path.join(directory, "fake.pid")
    const script = path.join(directory, "fake-sleeper.js")
    await writeFile(
      script,
      [
        'import { writeFileSync } from "node:fs"',
        "writeFileSync(process.env.FAKE_PID_FILE, String(process.pid))",
        'console.log("server password Abc-12345")',
        'console.error("Authorization: Basic " + Buffer.from("opencode:Abc-12345").toString("base64"))',
        'console.error("tail repeats Abc-12345")',
        'console.error("https://user:URL-SECRET@example.com/x")',
        "await Bun.sleep(30_000)",
        "",
      ].join("\n"),
      "utf8",
    )
    let bin: string
    if (process.platform === "win32") {
      bin = path.join(directory, "fake-opencode.cmd")
      await writeFile(bin, `@echo off\r\nbun "${script}" %*\r\n`, "utf8")
    } else {
      bin = path.join(directory, "fake-opencode.sh")
      await writeFile(bin, `#!/bin/sh\nexec bun "${script}" "$@"\n`, "utf8")
      await chmod(bin, 0o755)
    }

    try {
      const started = Date.now()
      const result = await runScript({
        OPENCODE_BIN: bin,
        OPENCODE_SMOKE_START_TIMEOUT_MS: "400",
        OPENCODE_SMOKE_STOP_TIMEOUT_MS: "500",
        FAKE_PID_FILE: pidFile,
      })
      const output = `${result.stdout}\n${result.stderr}`
      const exactBasic = Buffer.from("opencode:Abc-12345").toString("base64")

      expect(result.exitCode).toBe(1)
      expect(Date.now() - started).toBeLessThan(15_000)
      expect(output).toContain("timeout waiting for server banner and listening URL")
      for (const secret of ["Abc-12345", exactBasic, "URL-SECRET"]) {
        expect(output).not.toContain(secret)
      }
      expect(output).toContain("[redacted]")

      // E2: the temp project is removed after the child process has exited.
      const project = /live-compaction-smoke: project (.+)/.exec(result.stdout)?.[1]?.trim()
      expect(project).toBeDefined()
      expect(existsSync(project!)).toBe(false)

      const pid = await readPid(pidFile)
      expect(pid).toBeDefined()
      expect(await waitPidGone(pid!)).toBe(true)
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test("stopProcess on an already-exited process returns true without killing", async () => {
    const child = Bun.spawn([process.execPath, "-e", "process.exit(0)"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    await child.exited
    expect(child.exitCode ?? child.signalCode).not.toBeNull()
    expect(await stopProcess(child)).toBe(true)
  })

  test("a process that exits during the kill is not a cleanup failure", async () => {
    let exitCode: number | null = null
    const proc = {
      pid: 999_999,
      get exitCode() {
        return exitCode
      },
      kill() {
        throw new Error("cannot kill")
      },
    }
    const timer = setTimeout(() => {
      exitCode = 0
    }, 50)
    try {
      expect(await stopProcess(proc)).toBe(true)
    } finally {
      clearTimeout(timer)
    }
  })

  test("a successful fake smoke exits 0 and leaves no cleanup warning", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "fake-opencode-"))
    const bin = await fakeBinary(directory)
    try {
      const cases: ReadonlyArray<{ readonly name: string; readonly env: Record<string, string> }> = [
        {
          name: "short plain banner",
          env: { FAKE_BANNER_PASSWORD: "Abc12345", FAKE_REQUIRE_AUTH: "1" },
        },
        {
          name: "prose before the real banner",
          env: { FAKE_PROSE_BEFORE: "1", FAKE_REQUIRE_AUTH: "1" },
        },
        {
          name: "env password without a banner",
          env: {
            OPENCODE_SERVER_PASSWORD: "Env-Secret1",
            FAKE_NO_BANNER: "1",
            FAKE_REQUIRE_AUTH: "1",
            FAKE_AUTH_PASSWORD: "Env-Secret1",
          },
        },
        {
          name: "prose after the real banner",
          env: { FAKE_PROSE_AFTER: "1", FAKE_REQUIRE_AUTH: "1" },
        },
        {
          name: "env password wins over prose-only",
          env: {
            OPENCODE_SERVER_PASSWORD: "Env-Secret1",
            FAKE_NO_BANNER: "1",
            FAKE_PROSE_ONLY: "1",
            FAKE_REQUIRE_AUTH: "1",
            FAKE_AUTH_PASSWORD: "Env-Secret1",
          },
        },
        {
          name: "legacy hyphen banner",
          env: { FAKE_REQUIRE_AUTH: "1" },
        },
      ]
      for (const testCase of cases) {
        const result = await runScript({ OPENCODE_BIN: bin, ...testCase.env })
        expect(result.exitCode, testCase.name).toBe(0)
        expect(result.stdout, testCase.name).toContain("OK (handoff summary + metadata confirmed)")
        expect(result.stderr, testCase.name).not.toContain("cleanup failed")
        expect(result.stderr, testCase.name).not.toContain("401")
      }
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
  }, 20_000)

  test("a server exiting right after DELETE keeps rc=0 and leaves no cleanup warning", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "fake-opencode-"))
    const bin = await fakeBinary(directory)
    const pidFile = path.join(directory, "fake.pid")
    try {
      const result = await runScript({
        OPENCODE_BIN: bin,
        FAKE_EXIT_AFTER_DELETE: "1",
        FAKE_PID_FILE: pidFile,
      })
      expect(result.exitCode).toBe(0)
      expect(result.stdout).toContain("OK (handoff summary + metadata confirmed)")
      expect(result.stderr).not.toContain("cleanup failed")
      const project = /live-compaction-smoke: project (.+)/.exec(result.stdout)?.[1]?.trim()
      expect(project).toBeDefined()
      expect(existsSync(project!)).toBe(false)
      const pid = await readPid(pidFile)
      expect(pid).toBeDefined()
      expect(await waitPidGone(pid!)).toBe(true)
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test("a passing smoke with a failing session DELETE exits 3 and warns with the session id", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "fake-opencode-"))
    const bin = await fakeBinary(directory)
    try {
      const result = await runScript({ OPENCODE_BIN: bin, FAKE_DELETE_STATUS: "500" })
      expect(result.exitCode).toBe(3)
      expect(result.stdout).toContain("OK (handoff summary + metadata confirmed)")
      expect(result.stderr).toContain("session ses_fake cleanup failed")
      expect(result.stderr).toContain("cleanup failure")
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test("a seed turn without SEED-OK fails the smoke and keeps the tail redacted", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "fake-opencode-"))
    const bin = await fakeBinary(directory)
    try {
      const result = await runScript({ OPENCODE_BIN: bin, FAKE_SEED_REPLY: "WRONG-ANSWER" })
      const output = `${result.stdout}\n${result.stderr}`
      expect(result.exitCode).toBe(1)
      expect(output).toContain("seed turn did not answer SEED-OK")
      expect(output).toContain("WRONG-ANSWER")
      expect(output).not.toContain("Abc-12345")
      expect(output).toContain("[redacted]")
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  test("stopProcess confirms a normal tree kill", async () => {
    const child = Bun.spawn([process.execPath, "-e", "await Bun.sleep(30_000)"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    try {
      expect(await stopProcess(child)).toBe(true)
      expect(child.exitCode ?? child.signalCode).not.toBeNull()
    } finally {
      try {
        child.kill()
      } catch {
        // already exited
      }
    }
  })

  test.skipIf(process.platform !== "win32")(
    "a broken taskkill path reports stopProcess=false (honest cleanup failure)",
    async () => {
      const directory = await mkdtemp(path.join(tmpdir(), "no-system32-"))
      const realTaskkill = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe")
      const child = Bun.spawn([process.execPath, "-e", "await Bun.sleep(30_000)"], {
        stdout: "ignore",
        stderr: "ignore",
      })
      const originalRoot = process.env.SystemRoot
      const originalStopTimeout = process.env.OPENCODE_SMOKE_STOP_TIMEOUT_MS
      try {
        process.env.SystemRoot = directory
        process.env.OPENCODE_SMOKE_STOP_TIMEOUT_MS = "300"
        // The absolute taskkill path is broken; the direct kill terminates the
        // root (signalCode), but the tree is unconfirmed, so this is an honest
        // cleanup failure — not a silent success.
        expect(await stopProcess(child)).toBe(false)
        expect(child.exitCode ?? child.signalCode).not.toBeNull()
      } finally {
        if (originalRoot === undefined) delete process.env.SystemRoot
        else process.env.SystemRoot = originalRoot
        if (originalStopTimeout === undefined) delete process.env.OPENCODE_SMOKE_STOP_TIMEOUT_MS
        else process.env.OPENCODE_SMOKE_STOP_TIMEOUT_MS = originalStopTimeout
        // The direct Bun child survives a failed taskkill on Windows; the test
        // cleans it with the real absolute taskkill captured before the override.
        if (child.pid !== undefined) {
          Bun.spawnSync([realTaskkill, "/PID", String(child.pid), "/T", "/F"], {
            stdout: "ignore",
            stderr: "ignore",
          })
        }
        try {
          child.kill()
        } catch {
          // already exited
        }
        await rm(directory, { recursive: true, force: true }).catch(() => undefined)
      }
    },
  )
})
