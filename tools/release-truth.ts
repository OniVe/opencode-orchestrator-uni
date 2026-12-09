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
 * - `CHANGELOG.md` carries a `## [<version>]` section;
 * - neither README claims a published release version different from the tag;
 * - `CHANGELOG.md` and `docs/<locale>/migration.md` do not claim the series is
 *   unpublished while a release tag exists.
 *
 * Prints one line per issue and exits 1 on any mismatch. File-level facts are
 * kept out of the pure `releaseTruthIssues` function so tests can use fixtures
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
  if (input.packageVersion !== version) {
    issues.push(`package.json version ${input.packageVersion} does not match tag ${input.tag} (expected ${version})`)
  }
  const changelogSection = new RegExp(`^## \\[${escapeRegExp(version)}\\]`, "m")
  if (!changelogSection.test(input.changelog)) {
    issues.push(`CHANGELOG.md has no "## [${version}]" section for tag ${input.tag}`)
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
  }
  for (const note of input.releaseNotes) {
    for (const pattern of UNPUBLISHED_CLAIMS) {
      const match = pattern.exec(note.text)
      if (match !== null) {
        issues.push(`${note.name} claims the series is not published ("${match[0]}") while tag ${input.tag} exists`)
      }
    }
  }
  return issues
}

async function readOptional(file: string): Promise<string> {
  try {
    return await readFile(path.join(KIT_ROOT, file), "utf8")
  } catch {
    return ""
  }
}

async function packageVersion(): Promise<string> {
  const manifest = await readOptional("package.json")
  if (manifest === "") return "<missing package.json>"
  try {
    const parsed = JSON.parse(manifest) as { version?: unknown }
    return typeof parsed.version === "string" ? parsed.version : "<missing version>"
  } catch {
    return "<invalid package.json>"
  }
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

async function main(): Promise<number> {
  const input: ReleaseTruthInput = {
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
  }
  const issues = releaseTruthIssues(input)
  if (issues.length === 0) {
    console.log(`release-truth: OK (${input.tag})`)
    return 0
  }
  console.error(`release-truth: FAIL (${input.tag ?? "no tag"})`)
  for (const issue of issues) console.error(`  - ${issue}`)
  return 1
}

if (import.meta.main) process.exit(await main())
