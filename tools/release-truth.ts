#!/usr/bin/env bun
/**
 * tools/release-truth.ts — deterministic release-truth checks (no network).
 *
 * Usage:
 *   bun tools/release-truth.ts
 *
 * Verifies that the repository tells one version story:
 * - `git describe --tags --abbrev=0` resolves the latest release tag;
 * - `package.json` version equals the tag without the leading `v`;
 * - `CHANGELOG.md` carries a `# [<version>]` (semantic-release) or a
 *   `## [<version>]` (hand-written) section;
 * - neither README claims a published release version different from the tag,
 *   and no README still tells readers to pin the stale 0.5.1 release;
 * - `CHANGELOG.md`, `docs/<locale>/migration.md` (and, in tag-tree mode, the
 *   READMEs) do not claim the series is unpublished while a release tag exists.
 *
 * Two modes share the same pure check (`releaseTruthIssues`):
 * - default/HEAD — the working tree must tell the story of the latest tag
 *   (continuous-integration pre-release check);
 * - `--release` (or `--tag <tag>`) — the **tag tree** the npm artifact is built
 *   from is read with `git show <tag>:<file>`. The historical `v0.10.0` tag is
 *   inconsistent (package.json 0.1.0, README 0.5.1, no 0.10.0 CHANGELOG
 *   section) and intentionally fails; a tag created from a consistent release
 *   commit passes.
 *
 * Prints one line per issue and exits 1 on any mismatch (2 on CLI misuse). The
 * file-level facts are kept out of the pure function so tests can use fixtures
 * without git or the filesystem.
 */
import { readFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"

const KIT_ROOT = fileURLToPath(new URL("..", import.meta.url))

export interface NamedText {
  readonly name: string
  readonly text: string
}

export interface ReleaseTruthInput {
  readonly tag: string | null
  readonly packageVersion: string
  readonly changelog: string
  readonly readmes: readonly NamedText[]
  readonly releaseNotes: readonly NamedText[]
  /** `head` (default) checks the working tree; `release` checks a tag tree. */
  readonly mode?: "head" | "release"
  /** Files that could not be read from the tag tree (`--release` only). */
  readonly unreadable?: readonly string[]
}

/** Version part of a release tag: `v0.10.0` → `0.10.0`. */
export function tagVersion(tag: string): string {
  return tag.trim().replace(/^v/i, "")
}

/** README claims about the published release; the version is capture group 1. */
const PUBLISHED_RELEASE_CLAIMS: readonly RegExp[] = [
  /current published release is\s+\*{0,2}(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/gi,
  /Текущий опубликованный релиз\s*[—–-]\s*\*{0,2}(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/gi,
]

/** README current-release pointer lines (both locales); the version or series is capture group 1. */
const CURRENT_RELEASE_CLAIMS: readonly RegExp[] = [
  /Current release:\s*(?:\*{1,2}\s*)?(?:latest\s+)?(?:\*{1,2}\s*)?(v?\d+\.\d+(?:\.\d+|\.x))/gi,
  /Текущий релиз\s*[—–:-]\s*(?:\*{1,2}\s*)?(?:latest\s+)?(?:\*{1,2}\s*)?(v?\d+\.\d+(?:\.\d+|\.x))/gi,
]

/** README instructions to install a pinned package version; the version is capture group 1. */
const PIN_CLAIMS: readonly RegExp[] = [
  /opencode-orchestrator-uni@(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/gi,
  /opencode-orchestrator-uni%40(v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/gi,
]

/** Claims that the series is not published (both locales), meaningful only when a tag exists. */
const UNPUBLISHED_CLAIMS: readonly RegExp[] = [/\bnot (?:been )?published\b/i, /не опубликован/i]

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

/** Every release-truth violation in the supplied facts; `[]` when they agree. */
export function releaseTruthIssues(input: ReleaseTruthInput): string[] {
  const issues: string[] = []
  if (input.tag === null) {
    issues.push("no release tag found: `git describe --tags --abbrev=0` failed in this checkout")
    return issues
  }
  const version = tagVersion(input.tag)
  if (version === "") {
    issues.push(`release tag "${input.tag}" carries no version`)
    return issues
  }
  for (const file of input.unreadable ?? []) {
    issues.push(`${file} cannot be read from tag ${input.tag}`)
  }
  if (input.packageVersion !== version) {
    issues.push(`package.json version ${input.packageVersion} does not match tag ${input.tag} (expected ${version})`)
  }
  // `@semantic-release/changelog` writes the released section as H1
  // (`# [0.11.0](compare-url)`), while hand-maintained changelogs use H2. Both
  // are release sections; a deeper heading is a subsection, not a release.
  const changelogSection = new RegExp(`^#{1,2} \\[${escapeRegExp(version)}\\]`, "m")
  if (!changelogSection.test(input.changelog)) {
    issues.push(`CHANGELOG.md has no "# [${version}]" or "## [${version}]" section for tag ${input.tag}`)
  }
  for (const readme of input.readmes) {
    for (const pattern of PUBLISHED_RELEASE_CLAIMS) {
      for (const match of readme.text.matchAll(pattern)) {
        const claimed = tagVersion(match[1]!)
        if (claimed !== version) {
          issues.push(`${readme.name} claims the published release is ${claimed}, but the tag is ${input.tag}`)
        }
      }
    }
    for (const pattern of CURRENT_RELEASE_CLAIMS) {
      for (const match of readme.text.matchAll(pattern)) {
        const claimed = tagVersion(match[1]!)
        if (/\.x$/i.test(claimed)) {
          const claimedSeries = claimed.split(".").slice(0, 2).join(".")
          const versionSeries = version.split(".").slice(0, 2).join(".")
          if (claimedSeries !== versionSeries) {
            issues.push(`${readme.name} claims the current release series is ${claimed}, but the tag is ${input.tag}`)
          }
        } else if (claimed !== version) {
          issues.push(`${readme.name} claims the current release is ${claimed}, but the tag is ${input.tag}`)
        }
      }
    }
    // A README that still tells readers to install 0.5.1 is the same stale
    // story in another sentence; the historical note added to this README uses
    // prose, not an install pin, so it is not a false positive.
    for (const pattern of PIN_CLAIMS) {
      for (const match of readme.text.matchAll(pattern)) {
        const claimed = tagVersion(match[1]!)
        if (claimed !== version) {
          issues.push(`${readme.name} still pins ${claimed}, but the tag is ${input.tag}`)
        }
      }
    }
  }
  // A tag tree ships its README: an "unpublished" claim there is a release
  // truth lie too, not only in the CHANGELOG and migration notes.
  const releaseNotes = input.mode === "release" ? [...input.releaseNotes, ...input.readmes] : input.releaseNotes
  const seen = new Set<string>()
  for (const note of releaseNotes) {
    if (seen.has(note.name)) continue
    seen.add(note.name)
    for (const pattern of UNPUBLISHED_CLAIMS) {
      const match = pattern.exec(note.text)
      if (match !== null) {
        issues.push(`${note.name} claims the series is not published ("${match[0]}") while tag ${input.tag} exists`)
      }
    }
  }
  return issues
}

export const RELEASE_TRUTH_USAGE = [
  "usage: bun tools/release-truth.ts [options]",
  "  (no flags)          check the working tree against the latest release tag",
  "  --release           check the tag tree of the latest tag (git show <tag>:<file>)",
  "  --tag <tag>         check the tag tree of <tag> (implies --release)",
  "  --help, -h          print this usage",
].join("\n")

export interface ReleaseTruthArgs {
  readonly mode: "head" | "release"
  /** Explicit tag for `--release`; `null` means "latest reachable tag". */
  readonly tag: string | null
  readonly help: boolean
}

/**
 * Parse the CLI flags without touching git or the filesystem. `--tag` implies
 * release mode; a bare invocation keeps the historical HEAD check.
 */
export function parseReleaseTruthArgs(argv: readonly string[]): ReleaseTruthArgs {
  let mode: "head" | "release" = "head"
  let tag: string | null = null
  let help = false
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!
    if (arg === "--help" || arg === "-h") {
      help = true
      continue
    }
    if (arg === "--release") {
      mode = "release"
      continue
    }
    if (arg === "--tag") {
      const value = argv[index + 1]
      if (value === undefined || value.trim() === "" || value.startsWith("-")) {
        throw new Error("--tag expects a non-empty tag name")
      }
      tag = value.trim()
      mode = "release"
      index += 1
      continue
    }
    throw new Error(`unknown argument "${arg}"`)
  }
  return { mode, tag, help }
}

async function readOptional(file: string): Promise<string> {
  try {
    return await readFile(path.join(KIT_ROOT, file), "utf8")
  } catch {
    return ""
  }
}

function versionOfManifest(manifest: string): string {
  if (manifest === "") return "<missing package.json>"
  try {
    const parsed = JSON.parse(manifest) as { version?: unknown }
    return typeof parsed.version === "string" ? parsed.version : "<missing version>"
  } catch {
    return "<invalid package.json>"
  }
}

async function packageVersion(): Promise<string> {
  return versionOfManifest(await readOptional("package.json"))
}

/** Latest reachable release tag; `null` when the checkout has none. */
function latestTag(): string | null {
  const result = Bun.spawnSync(["git", "describe", "--tags", "--abbrev=0"], {
    cwd: KIT_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  })
  if (result.exitCode !== 0) return null
  const tag = result.stdout.toString().trim()
  return tag === "" ? null : tag
}

/** One file from the tag tree; `undefined` when `git show <tag>:<file>` fails. */
function gitShowFile(tag: string, file: string): string | undefined {
  // Revision paths always use `/`, even when the local platform path uses `\`.
  const gitPath = file.replaceAll("\\", "/")
  const result = Bun.spawnSync(["git", "show", `${tag}:${gitPath}`], {
    cwd: KIT_ROOT,
    stdout: "pipe",
    stderr: "pipe",
  })
  if (result.exitCode !== 0) return undefined
  return result.stdout.toString()
}

const RELEASE_TREE_FILES = [
  "package.json",
  "CHANGELOG.md",
  "README.md",
  "README.ru.md",
  path.join("docs", "en", "migration.md"),
  path.join("docs", "ru", "migration.md"),
] as const

/** Facts of the tag tree `git show <tag>:<file>` returns; unreadable files are reported. */
function tagTreeInput(tag: string): ReleaseTruthInput {
  const content = new Map<string, string>()
  const unreadable: string[] = []
  for (const file of RELEASE_TREE_FILES) {
    const text = gitShowFile(tag, file)
    if (text === undefined) {
      unreadable.push(file)
      content.set(file, "")
    } else {
      content.set(file, text)
    }
  }
  return {
    tag,
    packageVersion: versionOfManifest(content.get("package.json") ?? ""),
    changelog: content.get("CHANGELOG.md") ?? "",
    readmes: [
      { name: "README.md", text: content.get("README.md") ?? "" },
      { name: "README.ru.md", text: content.get("README.ru.md") ?? "" },
    ],
    releaseNotes: [
      { name: "CHANGELOG.md", text: content.get("CHANGELOG.md") ?? "" },
      { name: "docs/en/migration.md", text: content.get(path.join("docs", "en", "migration.md")) ?? "" },
      { name: "docs/ru/migration.md", text: content.get(path.join("docs", "ru", "migration.md")) ?? "" },
    ],
    mode: "release",
    unreadable,
  }
}

async function headInput(): Promise<ReleaseTruthInput> {
  return {
    tag: latestTag(),
    packageVersion: await packageVersion(),
    changelog: await readOptional("CHANGELOG.md"),
    readmes: [
      { name: "README.md", text: await readOptional("README.md") },
      { name: "README.ru.md", text: await readOptional("README.ru.md") },
    ],
    releaseNotes: [
      { name: "CHANGELOG.md", text: await readOptional("CHANGELOG.md") },
      { name: "docs/en/migration.md", text: await readOptional(path.join("docs", "en", "migration.md")) },
      { name: "docs/ru/migration.md", text: await readOptional(path.join("docs", "ru", "migration.md")) },
    ],
    mode: "head",
  }
}

async function main(argv: readonly string[]): Promise<number> {
  let options: ReleaseTruthArgs
  try {
    options = parseReleaseTruthArgs(argv)
  } catch (error) {
    console.error(`release-truth: ${error instanceof Error ? error.message : String(error)}`)
    console.error(RELEASE_TRUTH_USAGE)
    return 2
  }
  if (options.help) {
    console.log(RELEASE_TRUTH_USAGE)
    return 0
  }
  let input: ReleaseTruthInput
  if (options.mode === "release") {
    const tag = options.tag ?? latestTag()
    if (tag === null) {
      console.error("release-truth: FAIL (no tag)")
      console.error("  - no release tag found: `git describe --tags --abbrev=0` failed in this checkout")
      return 1
    }
    input = tagTreeInput(tag)
  } else {
    input = await headInput()
  }
  const issues = releaseTruthIssues(input)
  if (issues.length === 0) {
    console.log(`release-truth: OK (${input.tag}, ${options.mode})`)
    return 0
  }
  console.error(`release-truth: FAIL (${input.tag ?? "no tag"}, ${options.mode})`)
  for (const issue of issues) console.error(`  - ${issue}`)
  return 1
}

if (import.meta.main) process.exit(await main(Bun.argv.slice(2)))
