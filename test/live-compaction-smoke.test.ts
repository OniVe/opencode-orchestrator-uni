/**
 * live-compaction-smoke: the live server smoke must not leak the server
 * password, and a binary that never starts must be killed, awaited and removed
 * before the script reports FAIL. The real happy path is exercised by the
 * opt-in `bun tools/live-compaction-smoke.ts` on a live host, not by unit tests.
 */

import { describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { redactSecret } from "../tools/live-compaction-smoke"

const ROOT = path.resolve(import.meta.dir, "..")

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

describe("live-compaction-smoke", () => {
  test("redacts the server password and Basic auth from diagnostics", () => {
    const text = ["server password s3cr3t-token", "Authorization: Basic dXNlcjpwYXNz", "unrelated line"].join("\n")
    const redacted = redactSecret(text)
    expect(redacted).toContain("server password [redacted]")
    expect(redacted).toContain("Authorization: Basic [redacted]")
    expect(redacted).not.toContain("s3cr3t-token")
    expect(redacted).not.toContain("dXNlcjpwYXNz")
    expect(redacted).toContain("unrelated line")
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
        'console.log("server password FAKE-SECRET")',
        'console.error("server password FAKE-SECRET")',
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
      const proc = Bun.spawn([process.execPath, path.join(ROOT, "tools", "live-compaction-smoke.ts")], {
        cwd: ROOT,
        env: {
          ...process.env,
          OPENCODE_BIN: bin,
          OPENCODE_SMOKE_START_TIMEOUT_MS: "400",
          FAKE_PID_FILE: pidFile,
        },
        stdout: "pipe",
        stderr: "pipe",
      })
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(proc.stdout as ReadableStream).text(),
        new Response(proc.stderr as ReadableStream).text(),
        proc.exited,
      ])
      const output = `${stdout}\n${stderr}`

      expect(exitCode).toBe(1)
      expect(Date.now() - started).toBeLessThan(15_000)
      expect(output).toContain("timeout waiting for server banner and listening URL")
      // E1: neither the fake password nor its parsed form may reach the log.
      expect(output).not.toContain("FAKE-SECRET")
      expect(output).toContain("server password [redacted]")

      // E2: the temp project is removed after the child process has exited.
      const project = /live-compaction-smoke: project (.+)/.exec(stdout)?.[1]?.trim()
      expect(project).toBeDefined()
      expect(existsSync(project!)).toBe(false)

      // The fake wrote its real pid before sleeping; the whole tree must be dead.
      let pid: number | undefined
      for (let attempt = 0; attempt < 50 && pid === undefined; attempt += 1) {
        if (existsSync(pidFile)) {
          pid = Number(await readFile(pidFile, "utf8"))
          break
        }
        await sleep(20)
      }
      expect(pid).toBeDefined()
      await sleep(200)
      let alive = true
      try {
        process.kill(pid!, 0)
      } catch {
        alive = false
      }
      expect(alive).toBe(false)
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
