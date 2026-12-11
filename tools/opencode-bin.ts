#!/usr/bin/env bun
/**
 * tools/opencode-bin.ts — resolve the real `opencode` executable for dev tools.
 *
 * Order: `OPENCODE_BIN` (or the legacy `EVAL_OPENCODE_BIN`) → `Bun.which("opencode")`
 * → the Windows npm shim: the real `opencode.exe` bundled under
 * `@opencode/cli/bin/` → the desktop app's bundled CLI
 * (`%APPDATA%/ai.opencode.desktop/cli/<version>/opencode-cli.exe`, newest
 * version first). On Windows `Bun.spawn` cannot execute the `.cmd`/POSIX shim,
 * so a shim path is followed to the bundled `.exe`.
 *
 * Returns `null` when nothing is found, so callers can report an explicit skip
 * (`live-smoke`) instead of pretending success. The override is always honored:
 * a broken explicit path fails at spawn time rather than being silently skipped.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"

const WINDOWS = process.platform === "win32"

function isExe(candidate: string): boolean {
  return candidate.toLowerCase().endsWith(".exe") && existsSync(candidate)
}

/**
 * The real `.exe` next to an npm shim. Two layouts are covered: a project-root
 * shim (`<dir>/node_modules/@opencode/cli/bin/opencode.exe`) and an npm
 * `.bin` shim (`<dir>/../@opencode/cli/bin/opencode.exe`). As a last resort the
 * shim text is scanned for an absolute `.exe` path.
 */
function fromShim(shim: string): string | undefined {
  const dir = path.dirname(shim)
  const bundled = [
    path.join(dir, "node_modules", "@opencode", "cli", "bin", "opencode.exe"),
    path.join(dir, "..", "@opencode", "cli", "bin", "opencode.exe"),
  ]
  for (const candidate of bundled) {
    if (isExe(candidate)) return candidate
  }
  if (/\.(cmd|bat)$/i.test(shim)) {
    try {
      const text = readFileSync(shim, "utf8").replace(/%dp0%/gi, dir)
      for (const match of text.matchAll(/"?([^"\r\n]*?\.exe)"?/g)) {
        const candidate = match[1]?.trim()
        if (candidate && isExe(candidate)) return candidate
      }
    } catch {
      // unreadable shim — fall through to the default lookup below
    }
  }
  return undefined
}

/** On Windows a non-`.exe` candidate is usable only through its bundled `.exe`. */
function executable(candidate: string): string | undefined {
  if (!WINDOWS) return existsSync(candidate) ? candidate : undefined
  if (isExe(candidate)) return candidate
  return fromShim(candidate)
}

/** Newest `opencode-cli.exe` under `%APPDATA%/ai.opencode.desktop/cli/<version>/`. */
function desktopCli(env: NodeJS.ProcessEnv): string | undefined {
  if (!WINDOWS || !env.APPDATA) return undefined
  const root = path.join(env.APPDATA, "ai.opencode.desktop", "cli")
  let names: string[]
  try {
    names = readdirSync(root)
  } catch {
    return undefined
  }
  let newest: { readonly candidate: string; readonly mtimeMs: number } | undefined
  for (const name of names) {
    const candidate = path.join(root, name, "opencode-cli.exe")
    try {
      const info = statSync(candidate)
      if (!info.isFile()) continue
      if (newest === undefined || info.mtimeMs > newest.mtimeMs) newest = { candidate, mtimeMs: info.mtimeMs }
    } catch {
      // A version directory without the CLI binary is not a candidate.
    }
  }
  return newest?.candidate
}

/** Path of the spawnable `opencode` binary, or `null` when it is not installed. */
export function resolveOpencodeBin(env: NodeJS.ProcessEnv = process.env): string | null {
  const override = env.OPENCODE_BIN || env.EVAL_OPENCODE_BIN
  if (override) return executable(override) ?? override

  const found = Bun.which("opencode")
  if (found) {
    const resolved = executable(found)
    if (resolved) return resolved
  }
  for (const dir of (env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue
    const direct = path.join(dir, "opencode.exe")
    if (isExe(direct)) return direct
    const nested = path.join(dir, "node_modules", "@opencode", "cli", "bin", "opencode.exe")
    if (isExe(nested)) return nested
  }
  const desktop = desktopCli(env)
  if (desktop !== undefined) return desktop
  return found ?? null
}
