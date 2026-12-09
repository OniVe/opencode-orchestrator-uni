/**
 * Unit tests for `lib/artifact-path.ts`: the lexical contract extracted from
 * the write guard. The cases pin separator/dot normalization, the first-root
 * precedence, case folding per platform and the absolute-shape predicate the
 * hard stop uses when the session location is unknown.
 */
import { describe, expect, test } from "bun:test"
import {
  AMBIGUOUS_PARENT_SEGMENT,
  ARTIFACT_DIR,
  ARTIFACT_FILE,
  AUDIT_DIR,
  artifactRootSegments,
  decideArtifactSegments,
  decideArtifactShape,
  fold,
  foldsCase,
  isAbsoluteArtifactPath,
  MARKDOWN_FILE,
  normalizeSegments,
  relativeSegments,
  SOURCE_ROOTS,
  trimWindowsTrailing,
} from "../lib/artifact-path"

const LOCATION = "E:/proj"

describe("constants", () => {
  test("source roots are code/kit roots; reports and docs are not roots", () => {
    expect([...SOURCE_ROOTS].sort()).toEqual([
      ".github",
      "agents",
      "eval",
      "lib",
      "schemas",
      "src",
      "test",
      "tests",
      "tools",
    ])
    expect(SOURCE_ROOTS.has("reports")).toBe(false)
    expect(SOURCE_ROOTS.has("docs")).toBe(false)
  })

  test("artifact names and directories are pinned", () => {
    expect(ARTIFACT_DIR).toBe("reports")
    expect(AUDIT_DIR.test("audit-1")).toBe(true)
    expect(AUDIT_DIR.test("audit-")).toBe(true)
    expect(AUDIT_DIR.test("audit")).toBe(false)
    expect(ARTIFACT_FILE.test("state.md")).toBe(true)
    expect(ARTIFACT_FILE.test("handoff-1.md")).toBe(true)
    expect(ARTIFACT_FILE.test("handoff.md")).toBe(false)
    expect(ARTIFACT_FILE.test("notes.md")).toBe(false)
    expect(MARKDOWN_FILE.test("x.md")).toBe(true)
    expect(MARKDOWN_FILE.test("x.MD")).toBe(false)
    expect(AMBIGUOUS_PARENT_SEGMENT.test(".. ")).toBe(true)
    expect(AMBIGUOUS_PARENT_SEGMENT.test("...")).toBe(true)
    expect(AMBIGUOUS_PARENT_SEGMENT.test("..")).toBe(false)
  })
})

describe("fold and trailing normalization", () => {
  test("folds only on win32 and darwin", () => {
    expect(foldsCase("win32")).toBe(true)
    expect(foldsCase("darwin")).toBe(true)
    expect(foldsCase("linux")).toBe(false)
    expect(fold("SRC", "win32")).toBe("src")
    expect(fold("SRC", "darwin")).toBe("src")
    expect(fold("SRC", "linux")).toBe("SRC")
  })

  test("trims trailing dots/spaces the way Windows resolves a component", () => {
    expect(trimWindowsTrailing("lib.")).toBe("lib")
    expect(trimWindowsTrailing("lib ")).toBe("lib")
    expect(trimWindowsTrailing("lib . ")).toBe("lib")
    expect(trimWindowsTrailing("a.b")).toBe("a.b")
    expect(trimWindowsTrailing(".")).toBe("")
    expect(trimWindowsTrailing("..")).toBe("")
  })
})

describe("normalizeSegments", () => {
  test("unifies separators and collapses exact . and ..", () => {
    expect(normalizeSegments("a\\b/./c/../d", "win32")).toEqual(["a", "b", "d"])
    expect(normalizeSegments("./reports/./x.md", "linux")).toEqual(["reports", "x.md"])
    expect(normalizeSegments("reports/../../escape", "linux")).toEqual(["escape"])
  })

  test("Windows drops trailing dots/spaces before collapsing; POSIX keeps them", () => {
    expect(normalizeSegments("lib./reports", "win32")).toEqual(["lib", "reports"])
    expect(normalizeSegments("lib./reports", "linux")).toEqual(["lib.", "reports"])
    expect(normalizeSegments("lib /reports", "win32")).toEqual(["lib", "reports"])
    expect(normalizeSegments("lib /reports", "linux")).toEqual(["lib ", "reports"])
  })

  test("an ambiguous parent segment is dropped only under Windows trimming", () => {
    // Windows trims the whole `.. ` component to nothing (it is not an exact
    // parent link); POSIX keeps it as an ordinary directory name. `decideEdit`
    // refuses the win32 form before normalization, so this is a fallback view.
    expect(normalizeSegments("reports/.. /src", "win32")).toEqual(["reports", "src"])
    expect(normalizeSegments("reports/.. /src", "linux")).toEqual(["reports", ".. ", "src"])
  })
})

describe("isAbsoluteArtifactPath", () => {
  test("accepts POSIX roots and Windows drives on both separators", () => {
    expect(isAbsoluteArtifactPath("/proj/reports/x")).toBe(true)
    expect(isAbsoluteArtifactPath("C:/proj/x")).toBe(true)
    expect(isAbsoluteArtifactPath("C:\\proj\\x")).toBe(true)
    expect(isAbsoluteArtifactPath("//server/share/x")).toBe(true)
  })

  test("rejects relative paths and bare drive-less names", () => {
    expect(isAbsoluteArtifactPath("reports/x")).toBe(false)
    expect(isAbsoluteArtifactPath("./x")).toBe(false)
    expect(isAbsoluteArtifactPath("")).toBe(false)
  })
})

describe("relativeSegments", () => {
  test("resolves a relative resource against the location", () => {
    expect(relativeSegments("reports/x", LOCATION, "win32")).toEqual(["reports", "x"])
    expect(relativeSegments("./handoff-1.md", LOCATION, "win32")).toEqual(["handoff-1.md"])
  })

  test("uses an absolute resource as is when inside the location", () => {
    expect(relativeSegments("E:/proj/reports/x", LOCATION, "win32")).toEqual(["reports", "x"])
    expect(relativeSegments("/proj/docs/planning/x.md", "/proj", "linux")).toEqual(["docs", "planning", "x.md"])
  })

  test("denies a path that escapes the location", () => {
    expect(relativeSegments("../../etc/passwd", LOCATION, "win32")).toBeUndefined()
    expect(relativeSegments("D:/other/reports/x", LOCATION, "win32")).toBeUndefined()
  })

  test("compares the location prefix with the platform's folding", () => {
    expect(relativeSegments("E:/PROJ/reports/x", LOCATION, "win32")).toEqual(["reports", "x"])
    expect(relativeSegments("E:/PROJ/reports/x", LOCATION, "linux")).toBeUndefined()
  })
})

describe("decideArtifactSegments", () => {
  test("the first root decides", () => {
    expect(decideArtifactSegments(["reports", "src", "x.ts"], "linux")).toBe("allow")
    expect(decideArtifactSegments(["src", "reports", "x.ts"], "linux")).toBe("deny")
    expect(decideArtifactSegments(["lib", "x.ts"], "linux")).toBe("deny")
    expect(decideArtifactSegments(["docs", "planning", "x.md"], "linux")).toBe("allow")
    expect(decideArtifactSegments(["docs", "planning", "x.txt"], "linux")).toBe("deny")
    expect(decideArtifactSegments(["docs", "other", "x.md"], "linux")).toBe("deny")
  })

  test("artifact files need an artifact location", () => {
    expect(decideArtifactSegments(["state.md"], "linux")).toBe("allow")
    expect(decideArtifactSegments(["handoff-1.md"], "linux")).toBe("allow")
    expect(decideArtifactSegments(["sub", "state.md"], "linux")).toBe("deny")
    expect(decideArtifactSegments(["audit-1", "state.md"], "linux")).toBe("allow")
    expect(decideArtifactSegments(["notes.md"], "linux")).toBe("deny")
  })

  test("case follows the platform: win32 folds SRC into the source root", () => {
    expect(decideArtifactSegments(["SRC", "reports", "x.ts"], "win32")).toBe("deny")
    expect(decideArtifactSegments(["Reports", "x.md"], "win32")).toBe("allow")
    // POSIX is case-sensitive: `SRC` is not the source root `src`, so the
    // later `reports` root decides, exactly like `decideEdit(..., "linux")`.
    expect(decideArtifactSegments(["SRC", "reports", "x.ts"], "linux")).toBe("allow")
  })
})

describe("artifactRootSegments", () => {
  test("returns the segments whose real path bounds the write", () => {
    expect(artifactRootSegments(["reports", "sub", "x.md"], "linux")).toEqual(["reports"])
    expect(artifactRootSegments(["docs", "planning", "x.md"], "linux")).toEqual(["docs", "planning"])
    expect(artifactRootSegments(["state.md"], "linux")).toEqual([])
    expect(artifactRootSegments(["audit-1", "sub", "state.md"], "linux")).toEqual(["audit-1"])
  })

  test("returns undefined without a root", () => {
    expect(artifactRootSegments(["src", "reports", "x.ts"], "linux")).toBeUndefined()
    expect(artifactRootSegments(["docs", "other", "x.md"], "linux")).toBeUndefined()
    expect(artifactRootSegments(["notes.md"], "linux")).toBeUndefined()
  })
})

describe("decideArtifactShape", () => {
  test("reports and docs/planning Markdown are artifact shapes on every platform", () => {
    for (const platform of ["linux", "win32", "darwin"]) {
      expect(decideArtifactShape("reports/x", platform), platform).toBe(true)
      expect(decideArtifactShape("reports/src/deep/x.ts", platform), platform).toBe(true)
      expect(decideArtifactShape("docs/planning/x.md", platform), platform).toBe(true)
      expect(decideArtifactShape("audit-1/state.md", platform), platform).toBe(true)
    }
  })

  test("a source root wins over a later artifact directory", () => {
    for (const platform of ["linux", "win32", "darwin"]) {
      expect(decideArtifactShape("src/reports/x", platform), platform).toBe(false)
      expect(decideArtifactShape("lib/audit-1/state.md", platform), platform).toBe(false)
    }
  })

  test("docs allows only planning Markdown; audit files need an artifact location", () => {
    expect(decideArtifactShape("docs/other/x.md", "linux")).toBe(false)
    expect(decideArtifactShape("docs/planning/x.txt", "linux")).toBe(false)
    expect(decideArtifactShape("docs/planning/x.md", "linux")).toBe(true)
    expect(decideArtifactShape("audit-notes.md", "linux")).toBe(false)
    expect(decideArtifactShape("audit-1/x.md", "linux")).toBe(false)
    expect(decideArtifactShape("state.md", "linux")).toBe(false)
    expect(decideArtifactShape("", "linux")).toBe(false)
  })

  test("case folding is platform-aware: win32 denies SRC/reports, POSIX allows it", () => {
    // Windows folds `SRC` to the source root `src`; POSIX keeps it distinct, so
    // the later `reports` root decides. This is the conscious Linux fix: the old
    // hard-stop lowercased unconditionally and disagreed with `decideEdit`.
    expect(decideArtifactShape("SRC/reports", "win32")).toBe(false)
    expect(decideArtifactShape("SRC/reports/x.md", "win32")).toBe(false)
    expect(decideArtifactShape("SRC/reports/x.md", "linux")).toBe(true)
    expect(decideArtifactShape("docs/planning/x.MD", "win32")).toBe(true)
    expect(decideArtifactShape("docs/planning/x.MD", "linux")).toBe(false)
  })

  test("Windows folds trailing dots/spaces; POSIX does not", () => {
    expect(decideArtifactShape("src./reports/x.md", "win32")).toBe(false)
    expect(decideArtifactShape("src./reports/x.md", "linux")).toBe(true)
    expect(decideArtifactShape("reports./x.md", "win32")).toBe(true)
  })

  test("dot-dot and ambiguous parent segments are refused on every platform", () => {
    for (const platform of ["linux", "win32", "darwin"]) {
      expect(decideArtifactShape("reports/../src/x.md", platform), platform).toBe(false)
      expect(decideArtifactShape("reports/.. /src/x.md", platform), platform).toBe(false)
      expect(decideArtifactShape("reports/.../x.md", platform), platform).toBe(false)
      expect(decideArtifactShape("..", platform), platform).toBe(false)
    }
  })
})
