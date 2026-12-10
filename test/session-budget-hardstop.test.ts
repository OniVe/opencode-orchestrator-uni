/**
 * session-budget-hardstop: the extracted hard-stop policy keeps the same
 * allow/block decisions — artifact writes stay open, source writes and every
 * expensive/MCP call are refused, a path-less writer is allowed fail-open with
 * `unknownPath`, and a moved session falls back to artifact shape.
 */
import { describe, expect, test } from "bun:test"
import path from "node:path"
import {
  classifyHardStopTool,
  isAbsoluteToolPath,
  isHardStopArtifactPath,
  isHardStopWriterTool,
  toolInputPath,
} from "../lib/session-budget-hardstop"

const DIR = path.resolve("workspace-root")
const OUTSIDE = path.resolve(DIR, "..", "moved-session")

describe("session-budget-hardstop", () => {
  test("known writers: artifact paths stay writable, source paths are refused", () => {
    expect(classifyHardStopTool("write", { filePath: "reports/x.md" }, DIR)).toEqual({
      action: "allow",
      tool: "write",
      unknownPath: false,
    })
    expect(classifyHardStopTool("edit", { file_path: "docs/planning/x.md" }, DIR).action).toBe("allow")
    expect(classifyHardStopTool("write", { filePath: path.join(DIR, "reports", "x.md") }, DIR).action).toBe("allow")
    expect(classifyHardStopTool("write", { filePath: "src/state.md" }, DIR).action).toBe("block")
    expect(classifyHardStopTool("write", { filePath: path.join(DIR, "lib", "tools.ts") }, DIR).action).toBe("block")
  })

  test("unknown tools fail closed only when they carry a path", () => {
    expect(classifyHardStopTool("mystery", {}, DIR)).toEqual({ action: "allow", tool: "mystery", unknownPath: false })
    expect(classifyHardStopTool("mystery", { path: "src/x.ts" }, DIR).action).toBe("block")
    expect(classifyHardStopTool("mystery", { path: "reports/x.md" }, DIR).action).toBe("allow")
  })

  test("expensive tools, apply_patch and MCP/browse calls are refused; kit tools and question are allowed", () => {
    for (const tool of ["shell", "bash", "read", "execute", "subagent"]) {
      expect(classifyHardStopTool(tool, {}, DIR).action, tool).toBe("block")
    }
    expect(classifyHardStopTool("apply_patch", { filePath: "reports/x.md" }, DIR).action).toBe("block")
    expect(classifyHardStopTool("browse_navigate", {}, DIR).action).toBe("block")
    expect(classifyHardStopTool("mcp.browser.open", {}, DIR).action).toBe("block")
    expect(classifyHardStopTool("context7_lookup", {}, DIR, ["context7"]).action).toBe("block")
    expect(classifyHardStopTool("orch_uni.session_stats", {}, DIR).action).toBe("allow")
    expect(classifyHardStopTool("question", {}, DIR).action).toBe("allow")
  })

  test("a writer without a determinable path is allowed fail-open and marked", () => {
    expect(classifyHardStopTool("write", { note: "no path" }, DIR)).toEqual({
      action: "allow",
      tool: "write",
      unknownPath: true,
    })
  })

  test("moved session (locationKnown=false): absolute artifact shape is allowed and counted, escapes are refused", () => {
    expect(classifyHardStopTool("write", { filePath: path.join(OUTSIDE, "reports", "x.md") }, DIR, [], false)).toEqual({
      action: "allow",
      tool: "write",
      unknownPath: true,
    })
    expect(classifyHardStopTool("write", { filePath: path.join(OUTSIDE, "src", "x.ts") }, DIR, [], false).action).toBe(
      "block",
    )
    expect(
      classifyHardStopTool("write", { filePath: path.join(OUTSIDE, "reports", "..", "src", "x.ts") }, DIR, [], false)
        .action,
    ).toBe("block")
    // A relative path cannot be resolved against an unknown real root either:
    // an allow is a degraded decision counted exactly like the absolute one.
    expect(classifyHardStopTool("write", { filePath: "reports/x.md" }, DIR, [], false)).toEqual({
      action: "allow",
      tool: "write",
      unknownPath: true,
    })
    expect(classifyHardStopTool("write", { filePath: "src/x.ts" }, DIR, [], false).action).toBe("block")
  })

  test("writer helper, input path extraction and absolute detection", () => {
    expect(isHardStopWriterTool(" apply_patch ")).toBe(true)
    expect(isHardStopWriterTool("shell")).toBe(false)
    expect(toolInputPath({ target: " ", filePath: "reports/x.md" })).toBe("reports/x.md")
    expect(toolInputPath("not-a-record")).toBeUndefined()
    expect(isAbsoluteToolPath("/tmp/x")).toBe(true)
    expect(isAbsoluteToolPath("C:\\tmp\\x")).toBe(true)
    expect(isAbsoluteToolPath("reports/x.md")).toBe(false)
    expect(isHardStopArtifactPath("reports/x.md", DIR)).toBe(true)
    expect(isHardStopArtifactPath("src/x.ts", DIR)).toBe(false)
  })
})
