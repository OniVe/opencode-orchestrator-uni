/**
 * tools/files — report path resolution and root containment.
 */
import { open, realpath } from "node:fs/promises"
import path from "node:path"
import { errorMessage, isPathInside } from "../util"
import { failure } from "./catalog"

/** Resolve an absolute path from a location-relative or absolute one. */
export function resolveRoot(directory: string, input: string): string {
  return path.isAbsolute(input) ? path.normalize(input) : path.resolve(directory, input)
}

/** Default `validate_report.max_bytes`: 2 MB is far above any real SGR report. */
export const DEFAULT_REPORT_MAX_BYTES = 2_000_000

/**
 * Authoritative containment through `realpath`: a symlink/junction inside the
 * root may resolve outside. A missing target is left to the tool's own
 * `E_NOT_FOUND`/`E_INPUT` (the lexical check already refused obvious escapes).
 */
export async function escapesRoot(root: string, target: string): Promise<boolean> {
  if (!isPathInside(root, target)) return true
  try {
    const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)])
    return !isPathInside(realRoot, realTarget)
  } catch {
    return false
  }
}

/** Typed refusal body shared by `snapshot` and `validate_report`. */
export function outOfRoot(input: string, absolute: string, root: string): { content: string } {
  return failure("E_OUT_OF_ROOT", `path is outside the workspace root: ${input}`, {
    path: absolute,
    root,
    hint: 'Pass a path inside the location directory, or set "allowOutside": true to read it explicitly.',
  })
}

export type BoundedRead =
  | { readonly ok: true; readonly source: string }
  | { readonly ok: false; readonly refusal: { content: string } }

/**
 * Read a report file without handing an unbounded stream to the validator. The
 * handle is `stat`ed first: an oversized file is refused as `E_LIMIT_FILE` with
 * its byte count and the limit, never read. A file that grows between `stat` and
 * `read` is refused as `E_LIMIT_BYTES`; both bodies carry metadata only, never
 * report text.
 */
export async function readReportFile(absolute: string, maxBytes: number): Promise<BoundedRead> {
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(absolute, "r")
  } catch (error) {
    return {
      ok: false,
      refusal: failure("E_INPUT", `cannot read ${absolute}: ${errorMessage(error)}`),
    }
  }
  try {
    const info = await handle.stat()
    if (!info.isFile()) {
      return { ok: false, refusal: failure("E_INPUT", `not a regular file: ${absolute}`) }
    }
    if (info.size > maxBytes) {
      return {
        ok: false,
        refusal: failure("E_LIMIT_FILE", `report is ${info.size} bytes; limit ${maxBytes}`, {
          path: absolute,
          bytes: info.size,
          max: maxBytes,
        }),
      }
    }
    const buffer = await handle.readFile()
    if (buffer.byteLength > maxBytes) {
      return {
        ok: false,
        refusal: failure("E_LIMIT_BYTES", `report grew past ${maxBytes} bytes while it was read`, {
          path: absolute,
          bytes: buffer.byteLength,
          max: maxBytes,
        }),
      }
    }
    return { ok: true, source: buffer.toString("utf8") }
  } catch (error) {
    return {
      ok: false,
      refusal: failure("E_INPUT", `cannot read ${absolute}: ${errorMessage(error)}`),
    }
  } finally {
    await handle.close().catch(() => undefined)
  }
}
