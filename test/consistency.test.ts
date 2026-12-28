/**
 * Guards identifier consistency across the kit: agent ids ↔ SGR schemas ↔ schema
 * file names ↔ tool ids ↔ prose on the shipping surface (`README.md`, per-locale
 * `docs/<locale>/**` and `agents/<locale>/**`, `lib/**`, `schemas/**`, `index.ts`,
 * `package.json`).
 *
 * The drift this closes: after the `audit-`/`audit_` rename nothing tied the
 * shipping ids together, so stale agent references in the process documents, a
 * renamed schema file, or a namespaced tool name lost in prose all passed the
 * suite untouched (`test/schemas.test.ts` only checks the schema set itself).
 *
 * Surface rule: `eval/`, `test/` and `lab/` are the dev contour and stay out of
 * the scan — they may legitimately mention historical labels (`audit-*` roles in
 * the legacy results/baselines of `eval/`, temp prefixes in `test/`).
 */
import { describe, expect, test } from "bun:test"
import { existsSync } from "node:fs"
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import { schemaForRole } from "../eval/derive"
import { AGENTS_DIRECTORY, DOCS_DIRECTORY, PLUGIN_ID, SUPPORTED_LOCALES } from "../index"
import { TEAM_TOOL_NAMES } from "../lib/team/tools"
import { COMPATIBILITY_VALIDATE_REPORT, loadSchemas, SCHEMAS_DIRECTORY, TOOL_NAMES } from "../lib/tools"
import { agentFiles as localeAgentFiles } from "./support/locales"

const KIT_ROOT = path.resolve(AGENTS_DIRECTORY, "..")
const BASELINES_DIRECTORY = path.join(KIT_ROOT, "eval", "baselines")

/** Shipping surface: scanned recursively plus the standalone entry/metadata files. */
const SHIPPED_DIRECTORIES = [
  DOCS_DIRECTORY,
  AGENTS_DIRECTORY,
  path.join(KIT_ROOT, "lib"),
  path.join(KIT_ROOT, "schemas"),
]
const SHIPPED_FILES = [
  path.join(KIT_ROOT, "README.md"),
  path.join(KIT_ROOT, "README.ru.md"),
  path.join(KIT_ROOT, "index.ts"),
  path.join(KIT_ROOT, "package.json"),
]

/** Agents that audit nothing themselves: they ship no SGR template (and no schema). */
const SCHEMA_LESS_AGENTS = new Set(["orchestrator"])

/** Stale identifiers that must not survive a rename: agent ids, tool ids, references. */
const FORBIDDEN_PROSE: readonly { readonly what: string; readonly pattern: RegExp }[] = [
  { what: "old agent id", pattern: /\baudit-(?:factcheck|empiric|invariant|arbiter|meta|redteam)\b/g },
  { what: "old tool id", pattern: /\baudit[-_](?:validate[-_]report|snapshot|sessions)\b/g },
  { what: "prefixed agent reference", pattern: /(agent|--agent)[^A-Za-z]{0,6}audit-/g },
]

/**
 * Package identity (the `P1` rename): the published name (`package.json` →
 * `package-lock.json` → tarball name → install command) and the plugin id
 * (`index.ts` → `[orchestrator.uni]` diagnostics prefix → storage/selector scope).
 * The two are independent literals — neither is derivable from the other, and the
 * consumer meets them before any code — so a half-rename of one carrier used to stay
 * green (`test/plugin.test.ts` only compares `plugin.id` with that same source
 * constant). Each carrier is pinned to the literal below.
 */
const PACKAGE_NAME = "opencode-orchestrator-uni"
const PLUGIN_ID_LITERAL = "orchestrator.uni"

/**
 * Pre-`P1` identity tokens. One pattern covers both reported forms: the bare
 * `orchestrator-agents` (the former plugin id) and the packaged
 * `opencode-orchestrator-agents`, which contains the bare form as a `-`-delimited
 * token. Word boundaries keep lookalikes such as `orchestrator-agents-kit` inside
 * the class as well (conservative).
 */
const OLD_IDENTITY_TOKENS = /\b(?:opencode-)?orchestrator-agents\b/g

/** Effective tool id in prose: the one flat alias plus the documented wildcard `orch_uni_*`. */
const TOOL_TOKEN = /\borch_uni_[A-Za-z0-9_*]+/g
const TOOL_TOKEN_ALLOWED = new Set([COMPATIBILITY_VALIDATE_REPORT, "orch_uni_*"])

/** Canonical call in prose: `tools.orch_uni.<name>`; the name must be a shipped tool. */
const CANONICAL_TOKEN = /\btools\.orch_uni\.([A-Za-z0-9_]+)/g

/** Every JSON object in markdown that carries a string `schema` field. */
function promptTemplates(markdown: string): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = []
  for (let start = 0; start < markdown.length; start += 1) {
    if (markdown[start] !== "{") continue
    let depth = 0
    let inString = false
    let escaped = false
    for (let index = start; index < markdown.length; index += 1) {
      const character = markdown[index]
      if (inString) {
        if (escaped) escaped = false
        else if (character === "\\") escaped = true
        else if (character === '"') inString = false
        continue
      }
      if (character === '"') {
        inString = true
        continue
      }
      if (character === "{") depth += 1
      else if (character === "}") {
        depth -= 1
        if (depth > 0) continue
        try {
          const value = JSON.parse(markdown.slice(start, index + 1)) as Record<string, unknown>
          if (typeof value.schema === "string") found.push(value)
        } catch {
          // not a JSON object; ignore
        }
        break
      }
    }
  }
  return found
}

/** `locale/file.md` paths of every shipped agent definition. */
async function agentFiles(): Promise<string[]> {
  const files: string[] = []
  for (const locale of SUPPORTED_LOCALES) {
    for (const name of await localeAgentFiles(locale)) files.push(`${locale}/${name}`)
  }
  return files
}

/** Agent file → the last SGR template found in its prompt (`.at(-1)` like the schema guard). */
async function templatesByAgent(): Promise<Map<string, Record<string, unknown>>> {
  const templates = new Map<string, Record<string, unknown>>()
  for (const file of await agentFiles()) {
    const markdown = await readFile(path.join(AGENTS_DIRECTORY, file), "utf8")
    const template = promptTemplates(markdown).at(-1)
    if (template !== undefined) templates.set(file.replace(/\.md$/, ""), template)
  }
  return templates
}

/** Every file under the shipping directories (recursively). */
async function surfaceFiles(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(directory, entry.name)
    if (entry.isDirectory()) files.push(...(await surfaceFiles(full)))
    else if (entry.isFile()) files.push(full)
  }
  return files
}

describe("agent ids and their report schemas", () => {
  test("every report-producing agent pins <id>/v1 and ships schemas/<id>.v1.json", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const templates = await templatesByAgent()
    for (const file of await agentFiles()) {
      const id = path.basename(file).replace(/\.md$/, "")
      const template = templates.get(file.replace(/\.md$/, ""))
      if (SCHEMA_LESS_AGENTS.has(id)) {
        expect(template, `${id} produces no SGR`).toBeUndefined()
        expect(schemas.has(`${id}/v1`), `${id} ships no schema`).toBe(false)
        continue
      }
      expect(template, `agents/${file} carries an SGR template`).toBeDefined()
      expect(template?.schema, `${id} template pins ${id}/v1`).toBe(`${id}/v1`)
      expect(schemas.has(`${id}/v1`), `${id}/v1 is loaded by loadSchemas()`).toBe(true)
      expect(existsSync(path.join(SCHEMAS_DIRECTORY, `${id}.v1.json`)), `schemas/${id}.v1.json exists`).toBe(true)
    }
  })

  test("every schema file is named after its own id", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const files = (await readdir(SCHEMAS_DIRECTORY)).filter((name) => name.endsWith(".json")).sort()
    const expected = [...schemas.keys()].map((id) => `${id.replaceAll("/", ".")}.json`).sort()
    expect(files).toEqual(expected)
  })
})

describe("prose references only existing agent and tool ids", () => {
  test("no stale ids or renamed tool references on the shipping surface", async () => {
    const files = [...(await Promise.all(SHIPPED_DIRECTORIES.map(surfaceFiles))).flat(), ...SHIPPED_FILES]
    expect(files.length).toBeGreaterThan(5)
    const violations: string[] = []
    for (const file of files) {
      const relative = path.relative(KIT_ROOT, file)
      const markdown = await readFile(file, "utf8")
      for (const { what, pattern } of FORBIDDEN_PROSE) {
        for (const match of markdown.matchAll(pattern)) {
          const line = markdown.slice(0, match.index).split("\n").length
          violations.push(`${relative}:${line}: ${what} "${match[0].trim()}"`)
        }
      }
      for (const match of markdown.matchAll(TOOL_TOKEN)) {
        if (TOOL_TOKEN_ALLOWED.has(match[0])) continue
        const line = markdown.slice(0, match.index).split("\n").length
        violations.push(
          `${relative}:${line}: unknown flat tool id "${match[0]}" (use tools.orch_uni.<name>; TOOL_NAMES: ${TOOL_NAMES.join(", ")})`,
        )
      }
      for (const match of markdown.matchAll(CANONICAL_TOKEN)) {
        if (TOOL_NAMES.includes(match[1]!) || (TEAM_TOOL_NAMES as readonly string[]).includes(match[1]!)) continue
        const line = markdown.slice(0, match.index).split("\n").length
        violations.push(
          `${relative}:${line}: unknown canonical tool "${match[0]}" (TOOL_NAMES: ${TOOL_NAMES.join(", ")})`,
        )
      }
    }
    expect(violations).toEqual([])
  })

  test("every agent prompt names the validator by its canonical call", async () => {
    for (const file of await agentFiles()) {
      const markdown = await readFile(path.join(AGENTS_DIRECTORY, file), "utf8")
      expect(
        /\btools\.orch_uni\.validate_report\b/.test(markdown),
        `${file} names tools.orch_uni.validate_report`,
      ).toBe(true)
    }
  })
})

describe("eval baselines agree with the agent roles", () => {
  test("every baseline run targets a report-producing role and its schema", async () => {
    const schemas = await loadSchemas(SCHEMAS_DIRECTORY)
    const roles = new Set([...schemas.keys()].map((id) => id.replace(/\/v\d+$/, "")))
    const files = (await readdir(BASELINES_DIRECTORY)).filter((name) => name.endsWith(".json")).sort()
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const baseline = JSON.parse(await readFile(path.join(BASELINES_DIRECTORY, file), "utf8")) as {
        v?: unknown
        case?: unknown
        provenance?: unknown
        runs?: { role?: unknown; reportSchema?: unknown }[]
        cell?: { case?: unknown; role?: unknown; reportValid?: unknown; team?: Record<string, unknown> }
      }
      // Team-cell baselines (eval/team-run.ts) carry one cell with the five team metrics.
      if (baseline.cell !== undefined && baseline.runs === undefined) {
        expect(baseline.v, `${file}: team baseline v is 1`).toBe(1)
        expect(baseline.cell.case, `${file}: team cell case`).toBe(`team:${String(baseline.case)}`)
        expect(baseline.cell.role, `${file}: team cell role`).toBe("team-lead")
        expect(typeof baseline.cell.reportValid, `${file}: team cell reportValid`).toBe("boolean")
        for (const key of [
          "leadCostShare",
          "cacheRewriteRatio",
          "duplicateWakeRate",
          "claimCollisions",
          "staleLeaseReclaims",
        ]) {
          expect(typeof baseline.cell.team?.[key], `${file}: team.${key} is a number`).toBe("number")
        }
        continue
      }
      const provenance = baseline.provenance
      // Content contract of a baseline: the top-level `provenance` marker (origin of a
      // relabeled/historical run) is mandatory and its `relabeled` flag is a boolean.
      // `reportPath`/`stdoutPath` are historical artifact names — their local existence
      // is deliberately not required (see `eval/README.md`).
      expect(typeof provenance, `${file} carries a provenance object`).toBe("object")
      expect(provenance !== null && !Array.isArray(provenance), `${file}: provenance is a plain object`).toBe(true)
      expect(
        typeof (provenance as { relabeled?: unknown } | null)?.relabeled,
        `${file}: provenance.relabeled is a boolean`,
      ).toBe("boolean")
      const runs = baseline.runs ?? []
      expect(runs.length, `${file} records runs`).toBeGreaterThan(0)
      for (const run of runs) {
        const role = String(run.role)
        // Plugin-prefixed roles (`uni.empiric`) map onto the same report contract.
        const base = role.slice(role.lastIndexOf(".") + 1)
        expect(roles.has(base), `${file}: "${role}" is a report-producing agent`).toBe(true)
        expect(run.reportSchema, `${file}: "${role}" pins ${base}/v1`).toBe(schemaForRole(role))
      }
    }
  })
})

/**
 * Scan surface = the shipping surface declared at the top of this file
 * (`SHIPPED_DIRECTORIES` + `SHIPPED_FILES`); the dev contour (`eval/`, `test/`, `lab/`)
 * stays out, and `package-lock.json` is out of the token scan because it is not
 * shipped — its `name` is pinned explicitly instead.
 */
describe("package identity", () => {
  test("package.json and package-lock.json pin the published name", async () => {
    const manifest = JSON.parse(await readFile(path.join(KIT_ROOT, "package.json"), "utf8")) as { name?: unknown }
    expect(manifest.name, "package.json name").toBe(PACKAGE_NAME)
    const lock = JSON.parse(await readFile(path.join(KIT_ROOT, "package-lock.json"), "utf8")) as {
      name?: unknown
      packages?: Record<string, { name?: unknown } | undefined>
    }
    expect(lock.name, "package-lock.json name").toBe(PACKAGE_NAME)
    expect(lock.packages?.[""]?.name, 'package-lock.json packages[""].name').toBe(PACKAGE_NAME)
  })

  test("PLUGIN_ID and both READMEs carry both identities", async () => {
    expect(PLUGIN_ID, "index.ts PLUGIN_ID").toBe(PLUGIN_ID_LITERAL)
    for (const name of ["README.md", "README.ru.md"]) {
      const readme = await readFile(path.join(KIT_ROOT, name), "utf8")
      expect(readme.includes(PACKAGE_NAME), `${name} names the package ${PACKAGE_NAME}`).toBe(true)
      expect(readme.includes(PLUGIN_ID_LITERAL), `${name} names the plugin id ${PLUGIN_ID_LITERAL}`).toBe(true)
    }
  })

  test("the shipping surface carries no pre-rename identity token", async () => {
    const files = [...(await Promise.all(SHIPPED_DIRECTORIES.map(surfaceFiles))).flat(), ...SHIPPED_FILES]
    expect(files.length).toBeGreaterThan(5)
    const violations: string[] = []
    for (const file of files) {
      const relative = path.relative(KIT_ROOT, file)
      const content = await readFile(file, "utf8")
      for (const match of content.matchAll(OLD_IDENTITY_TOKENS)) {
        const line = content.slice(0, match.index).split("\n").length
        violations.push(`${relative}:${line}: pre-rename identity token "${match[0]}"`)
      }
    }
    expect(violations).toEqual([])
  })
})

// R7-4: the tool scans every line in full, so no agent prompt may advertise a
// long-line skip/marker that the implementation does not have.
describe("agent prompt caps match the tool", () => {
  test("no agent prompt advertises a skipped long line or a >4000 marker", async () => {
    const violations: string[] = []
    const retired = />\s*4000\b|skipped long line|пропущенная длинная строка/gi
    for (const file of await agentFiles()) {
      const markdown = await readFile(path.join(AGENTS_DIRECTORY, file), "utf8")
      for (const match of markdown.matchAll(retired)) violations.push(`${file}: ${match[0]}`)
    }
    expect(violations).toEqual([])
  })
})

// SR1: follow-up calls resume the existing subagent session; a fresh session
// re-sends the static kit/tool prefix cold. Wording may change, the reuse and
// cold-prefix semantics may not disappear from either locale.
describe("subagent session reuse rule", () => {
  test("call-mechanics and orchestrator prompts pin sessionID reuse for follow-ups", async () => {
    const markers = {
      en: {
        callMechanicsReuse: /sessionID[^\n]*\b(?:resume|reuse|re-use|continue)\b/i,
        callMechanicsRoles: /\b(?:fix-runner|arbiter)\b/i,
        callMechanicsCold:
          /\b(?:cold|static)\b[^\n]*\b(?:prefix|kit|tool)\b|\b(?:prefix|kit|tool)\b[^\n]*\b(?:cold|static)\b/i,
        callMechanicsStepDefect: /without the saved sessionID[^\n]*step defect/i,
        callMechanicsNewSession: /new session[^\n]*(?:only|independent role|slice)/i,
        orchestratorReuse: /\bsaved\s+sessionID\b/i,
        orchestratorFollowUp: /\b(?:follow-?ups?|continuation|fix-runner|arbiter)\b/i,
        orchestratorCold: /\bcold\b[^\n]*\bprefix\b|\bprefix\b[^\n]*\bcold\b/i,
        orchestratorStepDefect: /otherwise[^\n]*step defect/i,
        orchestratorNewSession: /new session[^\n]*re-?sends[^\n]*prefix[^\n]*cold/i,
      },
      ru: {
        callMechanicsReuse: /sessionID[^\n]*(?:resume|переиспольз|продолж)/i,
        callMechanicsRoles: /(?:fix-runner|арбитр)/i,
        callMechanicsCold:
          /(?:холодн|cold|статическ)[^\n]*(?:префикс|кит|инструмент)|(?:префикс|кит|инструмент)[^\n]*(?:холодн|cold|статическ)/i,
        callMechanicsStepDefect: /без сохранённого[^\n]*дефект/i,
        callMechanicsNewSession: /новая[^\n]*иную роль\/срез/i,
        orchestratorReuse: /сохранённ\S*\s+sessionID/i,
        orchestratorFollowUp: /(?:продолж|fix-runner|арбитр)/i,
        orchestratorCold: /холодн[^\n]*префикс|префикс[^\n]*холодн/i,
        orchestratorStepDefect: /иначе[^\n]*дефект/i,
        orchestratorNewSession: /новая[^\n]*префикс[^\n]*холодно/i,
      },
    } as const
    for (const locale of SUPPORTED_LOCALES) {
      const expected = markers[locale]
      const callMechanics = await readFile(path.join(DOCS_DIRECTORY, locale, "call-mechanics.md"), "utf8")
      const callLine = callMechanics
        .split(/\r?\n/)
        .find(
          (line) =>
            line.includes("sessionID") &&
            (expected.callMechanicsReuse.test(line) || /sessionID[^\n]*(?:resume|переиспольз|продолж)/i.test(line)),
        )
      expect(callLine, `${locale}/call-mechanics.md has a sessionID reuse bullet`).toBeDefined()
      expect(callLine ?? "", `${locale}/call-mechanics.md names follow-up roles`).toMatch(expected.callMechanicsRoles)
      expect(callLine ?? "", `${locale}/call-mechanics.md names the cold static prefix`).toMatch(
        expected.callMechanicsCold,
      )
      expect(callLine ?? "", `${locale}/call-mechanics.md marks a missing saved sessionID a step defect`).toMatch(
        expected.callMechanicsStepDefect,
      )
      expect(callLine ?? "", `${locale}/call-mechanics.md restricts a new session to a new role/slice`).toMatch(
        expected.callMechanicsNewSession,
      )

      const orchestrator = await readFile(path.join(AGENTS_DIRECTORY, locale, "orchestrator.md"), "utf8")
      const orchestratorLine = orchestrator
        .split(/\r?\n/)
        .find((line) => line.includes("sessionID") && expected.orchestratorReuse.test(line))
      expect(orchestratorLine, `${locale}/orchestrator.md reuses the saved sessionID`).toBeDefined()
      expect(orchestratorLine ?? "", `${locale}/orchestrator.md names follow-up reuse`).toMatch(
        expected.orchestratorFollowUp,
      )
      expect(orchestratorLine ?? "", `${locale}/orchestrator.md names the cold static prefix`).toMatch(
        expected.orchestratorCold,
      )
      expect(orchestratorLine ?? "", `${locale}/orchestrator.md marks a missing saved sessionID a step defect`).toMatch(
        expected.orchestratorStepDefect,
      )
      expect(orchestratorLine ?? "", `${locale}/orchestrator.md names the cold new-session cost`).toMatch(
        expected.orchestratorNewSession,
      )
    }
  })
})

// Team task protocol: the root orchestrator must not silently drop the explicit
// Task board workflow in team/full modes (and must skip it in light), and the
// reference documents it as an orchestration protocol rather than auto-creation
// from `subagent` calls.
describe("team task protocol", () => {
  test("both locales' orchestrator, reference and README pin the team/full task protocol and light scope", async () => {
    const markers = {
      en: {
        orchestratorScope: /`team`\/`full`/,
        orchestratorLight: /`light` skips Team tasks/,
        orchestratorEvidence: /in `full` completion requires evidence/,
        referenceLabel: "Team task protocol (team/full)",
        referenceLight: /In `light` no Team tasks are\s+required and no Team tools are available/,
        referenceExplicit: /not automatic task creation from\s+`subagent` calls/,
        referenceNoise: /One final report per task/,
        readmeLight: /`light` skips Team tasks/,
        readmeNoise: /lead never completes a member-claimed task/,
      },
      ru: {
        orchestratorScope: /`team`\/`full`/,
        orchestratorLight: /в `light` пропускай/,
        orchestratorEvidence: /в `full` complete[^\n]*доказательств/,
        referenceLabel: "Протокол командных задач (team/full)",
        referenceLight: /В `light` командные\s+задачи не требуются, а командных инструментов нет/,
        referenceExplicit: /не автоматическое создание задач из вызовов\s+`subagent`/,
        referenceNoise: /Один финальный отчёт на задачу/,
        readmeLight: /в `light` Team-задачи пропускаются/,
        readmeNoise: /лид никогда не завершает задачу, заклеймленную участником/,
      },
    } as const
    const tools = ["team_task_create", "team_task_update", "team_task_list"] as const
    for (const locale of SUPPORTED_LOCALES) {
      const expected = markers[locale]
      const orchestrator = await readFile(path.join(AGENTS_DIRECTORY, locale, "orchestrator.md"), "utf8")
      for (const tool of tools) {
        expect(orchestrator, `${locale}/orchestrator.md mentions ${tool}`).toContain(tool)
      }
      expect(orchestrator, `${locale}/orchestrator.md scopes Team tasks to team/full`).toMatch(
        expected.orchestratorScope,
      )
      expect(orchestrator, `${locale}/orchestrator.md skips Team tasks in light`).toMatch(expected.orchestratorLight)
      expect(orchestrator, `${locale}/orchestrator.md requires evidence in full`).toMatch(expected.orchestratorEvidence)

      const reference = await readFile(path.join(DOCS_DIRECTORY, locale, "reference.md"), "utf8")
      expect(reference, `${locale}/reference.md names the Team task protocol`).toContain(expected.referenceLabel)
      for (const tool of [...tools, "team_task_get"] as const) {
        expect(reference, `${locale}/reference.md mentions ${tool}`).toContain(tool)
      }
      expect(reference, `${locale}/reference.md skips Team tasks in light`).toMatch(expected.referenceLight)
      expect(reference, `${locale}/reference.md denies auto-creation from subagent calls`).toMatch(
        expected.referenceExplicit,
      )
      expect(reference, `${locale}/reference.md pins the anti-noise protocol`).toMatch(expected.referenceNoise)
      expect(reference, `${locale}/reference.md splits mutation mechanics from the protocol rule`).toContain(
        "ownerOrLead",
      )
      expect(reference, `${locale}/reference.md does not claim complete is owner-only`).not.toMatch(
        locale === "en" ? /executor-owner only/ : /только исполнитель-владелец/,
      )

      const readme = await readFile(path.join(KIT_ROOT, locale === "en" ? "README.md" : "README.ru.md"), "utf8")
      for (const tool of tools) {
        expect(readme, `${locale} README mentions ${tool}`).toContain(tool)
      }
      expect(readme, `${locale} README skips Team tasks in light`).toMatch(expected.readmeLight)
      expect(readme, `${locale} README pins the anti-noise protocol`).toMatch(expected.readmeNoise)
      expect(readme, `${locale} README splits mutation mechanics from the protocol rule`).toContain("ownerOrLead")
    }
  })
})

// S1: the reference is the shipped Team contract; check:locales only compares
// markdown shape, so pin the key contract terms in both locales and reject
// stale 0.22.2 wording that contradicts code (R1-R14 / S1-S6).
describe("team reference contract sync", () => {
  const REQUIRED: ReadonlyArray<readonly [string, RegExp]> = [
    ["request registry field", /`requests`/],
    ["request registry cap 2048", /2048/],
    ["idempotency key scope", /\(fromId, toId, request_id\)/],
    ["request conflict code", /TEAM_REQUEST_CONFLICT/],
    ["evicted tombstone flag", /evicted: true/],
    ["timeout maybeDelivered flag", /maybeDelivered/],
    ["compact textHash registry", /textHash/],
    ["bounded writer fence wait", /fenceWaitMs/],
    ["TEAM_FORBIDDEN gate", /TEAM_FORBIDDEN/],
    ["deleted not in board tasks", /counts\.deleted/],
    ["evicted failed retry result", /`deduplicated: true`, `delivered: false`, `evicted: true`/],
    ["push-only delivery", /push-only/],
    ["accepted is final delivery", /`accepted` (?:is final|финален|means delivered|= доставлено)/],
    ["legacy read state", /legacy/],
    ["queued pending cap", /maxPendingMessagesPerMember/],
  ]
  const LOCALE_REQUIRED: Readonly<Record<string, ReadonlyArray<readonly [string, RegExp]>>> = {
    en: [
      ["owner-only complete", /owner-only/],
      ["non-deleted board rows", /non-deleted/],
      ["orphan queued auto-fail", /orphan `queued`|orphan queued/i],
      ["process-scoped writer token", /process-scoped writer token/],
      ["no polling tool", /no wait\/polling tool|no wait\/poll tool/],
      ["queued-only pending cap", /in-flight \(`queued`\) messages are\s+capped/],
      ["lead cannot reassign-to-self", /cannot `reassign` a member-claimed task to itself/],
      ["orphan retry retention caveat", /failed snapshot is retained/],
      ["nine team tools counter", /Team tools registered \(nine, `orch_uni` namespace\)/],
    ],
    ru: [
      ["owner-only complete", /только для владельца/],
      ["non-deleted board rows", /неудалённые/],
      ["orphan queued auto-fail", /Orphan\s+`queued`|orphan `queued`/],
      ["process-scoped writer token", /процессный токен писателя/],
      ["no polling tool", /инструмента ожидания\/поллинга нет/],
      ["queued-only pending cap", /In-flight \(`queued`\) сообщения\s+получателя ограничены/],
      ["lead cannot reassign-to-self", /не может `reassign` заклеймленную участником задачу на себя/],
      ["orphan retry retention caveat", /failed-снапшот удерживается/],
      ["nine team tools counter", /Командные инструменты зарегистрированы \(девять, `orch_uni`\)/],
    ],
  }
  const STALE: Readonly<Record<string, ReadonlyArray<readonly [string, RegExp]>>> = {
    en: [
      ["deleted task rows", /rows sorted stably by status \(`in_progress`, `pending`, `completed`, `deleted`\)/],
      ["delivered only for read", /delivered` only for `read`/],
      ["protocol-only complete", /protocol: executor-owner completes/],
      ["unqualified orphan heal", /still healed by (such a retry|the sender's retry)/],
      ["unqualified retry heal", /retry heals an orphan\)/],
      ["unconditional redeliver", /still re-delivers it\./],
      ["stale wait tool", /wait_agent|waitAgent/],
      ["stale wait options", /waitDefaultMs|waitMaxMs/],
      ["stale wake wording", /auto-wake|do not wake|never wake/],
      ["stale read-with-wait wording", /read them with/],
      ["stale unread inbox wording", /unread `accepted` inbox/],
    ],
    ru: [
      ["protocol-only complete", /Правило протокола: `complete` выполняет владелец/],
      ["old unread inbox wording", /непрочитанный inbox/],
      ["mechanics allows lead complete", /механика разрешает владельцу или лиду, протокол запрещает/],
      ["old 2048 id horizon wording", /FIFO-окно 2048 id/],
      ["unqualified orphan heal", /по-прежнему лечится|лечится повтором отправителя\)/],
      ["unconditional redeliver", /по-прежнему доставляет его заново/],
      ["stale wait tool", /wait_agent|waitAgent/],
      ["stale wait options", /waitDefaultMs|waitMaxMs/],
      ["stale wake wording", /авто-пробужд|не будят|не будят\s+`?wait/],
      ["stale read-with-wait wording", /читай их/],
      ["stale unread inbox wording", /непрочитанный inbox|`accepted`-inbox вызывающего/],
    ],
  }

  test("both locales' reference pins the team contract and rejects stale 0.22.2 wording", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const reference = await readFile(path.join(DOCS_DIRECTORY, locale, "reference.md"), "utf8")
      for (const [label, pattern] of REQUIRED) {
        expect(reference, `${locale}/reference.md: ${label}`).toMatch(pattern)
      }
      for (const [label, pattern] of LOCALE_REQUIRED[locale] ?? []) {
        expect(reference, `${locale}/reference.md: ${label}`).toMatch(pattern)
      }
      for (const [label, pattern] of STALE[locale] ?? []) {
        expect(reference, `${locale}/reference.md stale: ${label}`).not.toMatch(pattern)
      }
    }
  })

  test("both READMEs pin the request registry scope/horizon and the reassign/owner rules", async () => {
    for (const locale of SUPPORTED_LOCALES) {
      const readme = await readFile(path.join(KIT_ROOT, locale === "en" ? "README.md" : "README.ru.md"), "utf8")
      expect(readme, `${locale} README key scope`).toContain("(sender, recipient, request_id)")
      expect(readme, `${locale} README registry cap`).toContain("2048")
      expect(readme, `${locale} README maxMessagesKept`).toContain("maxMessagesKept")
      expect(readme, `${locale} README maybeDelivered`).toContain("maybeDelivered")
      expect(readme, `${locale} README evicted`).toContain("evicted: true")
      expect(readme, `${locale} README ownerOrLead`).toContain("ownerOrLead")
      expect(readme, `${locale} README TEAM_FORBIDDEN`).toContain("TEAM_FORBIDDEN")
      expect(readme, `${locale} README failed evicted retry`).toMatch(/`delivered: false`, `evicted: true`/)
      expect(readme, `${locale} README orphan retry caveat`).toMatch(
        locale === "en" ? /while its failed snapshot is retained/ : /пока failed-снапшот удерживается/,
      )
      expect(readme, `${locale} README no unqualified heal`).not.toMatch(
        locale === "en" ? /still healed by (such a retry|the sender's retry)/ : /по-прежнему лечится/,
      )
      expect(readme, `${locale} README push-only`).toContain("push-only")
      expect(readme, `${locale} README no stale wait surface`).not.toMatch(
        /wait_agent|waitAgent|waitDefaultMs|waitMaxMs/,
      )
      expect(readme, `${locale} README legacy read`).toContain("legacy")
      expect(readme, `${locale} README tool counter`).toMatch(
        locale === "en" ? /nine Team tools/ : /девять командных инструментов/,
      )
    }
  })
})

// R6-5/R7-7: both READMEs state the same shipped test count and the same file
// count, and the English count equals the pinned constant, so a round that adds
// tests cannot leave both locales stale at the same old number.
const SHIPPED_TEST_COUNT = 1350
describe("README test count", () => {
  test("both READMEs agree on the shipped test count and 40 files", async () => {
    const guards = [
      { name: "README.md", pattern: /\*\*(\d+) tests in (\d+) files\*\*/ },
      { name: "README.ru.md", pattern: /\*\*(\d+) тест(?:ов|а)? в (\d+) файл(?:ах|е|ов|а)?\*\*/ },
    ]
    const counts: { readonly name: string; readonly tests: number; readonly files: number }[] = []
    for (const { name, pattern } of guards) {
      const readme = await readFile(path.join(KIT_ROOT, name), "utf8")
      const match = pattern.exec(readme)
      expect(match, `${name} declares the shipped test count`).not.toBeNull()
      counts.push({ name, tests: Number(match?.[1]), files: Number(match?.[2]) })
    }
    const english = counts[0]
    const russian = counts[1]
    expect(english.tests).toBeGreaterThan(0)
    expect(english.tests).toBe(russian.tests)
    expect(english.tests).toBe(SHIPPED_TEST_COUNT)
    expect(english.files).toBe(40)
    expect(russian.files).toBe(40)
  })
})

// R9 (session-discipline round 2): the canonical protocol document must name the
// handoff file path, and the `/handoff` prompt must use the same path — otherwise
// an agent can satisfy the template without writing where the project expects.
describe("handoff path is canonical", () => {
  const HANDOFF_PATH = "docs/planning/handoff-<YYYY-MM-DD>.md"

  test("both locale documents, both READMEs and the /handoff prompt name the path", async () => {
    const files = [
      path.join(DOCS_DIRECTORY, "ru", "session-discipline.md"),
      path.join(DOCS_DIRECTORY, "en", "session-discipline.md"),
      path.join(KIT_ROOT, "README.md"),
      path.join(KIT_ROOT, "README.ru.md"),
      path.join(KIT_ROOT, "lib", "commands.ts"),
    ]
    for (const file of files) {
      const source = await readFile(file, "utf8")
      expect(source, `${path.relative(KIT_ROOT, file)} names ${HANDOFF_PATH}`).toContain(HANDOFF_PATH)
    }
  })
})

describe("auditor efficiency markers", () => {
  test("both locales' auditors carry the budget header, 150, snapshot and not_verified", async () => {
    const headers = {
      ru: /БЮДЖЕТ И СТОП-ПРАВИЛА/,
      en: /BUDGET AND STOP RULES/,
    } as const
    for (const locale of SUPPORTED_LOCALES) {
      for (const id of ["empiric", "invariant"]) {
        const markdown = await readFile(path.join(AGENTS_DIRECTORY, locale, `${id}.md`), "utf8")
        const file = `${locale}/${id}.md`
        expect(markdown, `${file} budget header`).toMatch(headers[locale])
        expect(markdown, `${file} names 150`).toContain("150")
        expect(markdown, `${file} names the snapshot tool`).toContain("tools.orch_uni.snapshot")
        expect(markdown, `${file} names not_verified`).toContain("not_verified")
        expect(markdown, `${file} ranks the contract above shipped tests`).toContain(
          locale === "ru" ? "выше поставляемых тестов" : "outranks shipped tests",
        )
        expect(markdown, `${file} treats a spec-deviation test as a finding`).toContain(
          locale === "ru" ? "отклонение от спеки, — находка" : "pins a spec deviation is itself a finding",
        )
      }
    }
    const factcheckMarkers = {
      ru: [
        "Определи источник контракта (задача владельца/спека/стандарт/названные доки)",
        "находка, не authority",
        "Контракт: <источник>; противоречия:",
      ],
      en: [
        "Identify the contract source (owner task/spec/standard/named docs)",
        "a conflict is a finding, not authority",
        "Contract: <source>; contradictions:",
      ],
    } as const
    const fixRunnerMarkers = {
      ru: [
        "baseline существующего тест-сьюта ДО правок",
        "перезапусти его ПОСЛЕ",
        "новое падение = `not_closed`",
        "не самооправдывать как принятый риск",
        "явно `not_verified` в отчёте (существующий сьют не прогнан)",
        "не заявляй «тесты прошли» без прогона",
        "наблюдаемых изменений поведения вне находки",
        "(`out_of_scope`)",
        "Существующие тесты не переписывай под правку",
        "каждое изменение теста укажи с id находки/обоснованием",
        "откати её и верни `not_closed`/`needs_decision`",
        "контрольные случаи",
        "Изменение на контрольном случае — регрессия",
        "не самооправдывать как риск",
      ],
      en: [
        "baseline result of the existing test suite BEFORE edits",
        "rerun the existing suite AFTER",
        "any new failure = `not_closed`",
        "never self-accept a regression as accepted risk",
        "report explicitly `not_verified` (existing suite not run)",
        "never claim tests pass without a run",
        "no observable behavior change outside a listed finding",
        "(`out_of_scope`)",
        "Do not rewrite existing tests to make a fix pass",
        "list every test change with the finding id/justification",
        "revert it and return `not_closed`/`needs_decision` rather than chasing",
        "control cases",
        "A control-case behavior change is a regression",
        "never self-accepted as a risk",
      ],
    } as const
    for (const locale of SUPPORTED_LOCALES) {
      const factcheck = await readFile(path.join(AGENTS_DIRECTORY, locale, "factcheck.md"), "utf8")
      for (const marker of factcheckMarkers[locale]) {
        expect(factcheck, `${locale}/factcheck.md carries contract marker "${marker}"`).toContain(marker)
      }
      const fixRunner = await readFile(path.join(AGENTS_DIRECTORY, locale, "fix-runner.md"), "utf8")
      for (const marker of fixRunnerMarkers[locale]) {
        expect(fixRunner, `${locale}/fix-runner.md carries regression/scope marker "${marker}"`).toContain(marker)
      }
    }
  })

  test("both locales' orchestrators pass the snapshot revision and the 150-call budget", async () => {
    const auditSliceTriggers = {
      en: ["code/module/slice audit", "Audit <scope>: find defects, fix, prove closure", "reduced to a plain fix"],
      ru: ["аудит кода/среза", "Аудит <область>: найти дефекты, исправить, доказать закрытие", "простой правке"],
    } as const
    const reportArtifacts = ["reports/case-", "reports/summary-", "reports/risks-"] as const
    const authorityMarkers = {
      en: [
        "Contract authority = owner task + spec/standard/named docs",
        "shipped tests/code show current behavior, not the contract",
        "a contradiction with the spec is a finding, not justification",
      ],
      ru: [
        "Контракт: задача владельца + спека/стандарт/названные доки",
        "поставляемые тесты/код — текущее поведение, не контракт",
        "расхождение со спекой — находка, не оправдание",
      ],
    } as const
    const precedenceMarkers = {
      en: [
        "AUDIT MODE overrides the general cycle",
        "never skip the loop or delegate an audit request straight to fix-runner/general",
      ],
      ru: [
        "АУДИТОРСКИЙ РЕЖИМ важнее общего цикла",
        "не пропускай цикл и не делегируй аудит-запрос сразу fix-runner/general",
      ],
    } as const
    const auditOnlyMarkers = {
      en: ["Audit-only (owner asked only to audit/find defects", "STOP without launching `fix-runner`"],
      ru: ["Аудит-онли (владелец просил лишь аудит/находки", "СТОП без запуска `fix-runner`"],
    } as const
    const fixListMarkers = {
      en: ["Fix list = only confirmed in-scope findings", "out-of-scope ones go to risks/the next list"],
      ru: ["Список правок — только подтверждённые находки в области", "смежные/вне — в риски/следующий список"],
    } as const
    const regressionMarkers = {
      en: ["Existing test suite: baseline before, rerun after", "a new failure = `not_closed`, never an accepted risk"],
      ru: ["Существующий тест-сьют: baseline до, повтор после", "новое падение = `not_closed`"],
    } as const
    const processLoopMarkers = {
      en: [
        "existing test suite",
        "owner-accepted risk",
        "fix-induced regression → revert/re-plan, not chasing",
        "The contract (owner task/spec/standard) outranks shipped tests",
        "Audit-only",
        "all findings processed/reported",
      ],
      ru: [
        "существующий тест-сьют проекта",
        "принятый владельцем риск",
        "откат/перепланирование, не погоня",
        "Контракт (задача владельца/спека/стандарт) выше поставляемых тестов",
        "Аудит-онли",
        "все находки обработаны/доложены",
      ],
    } as const
    const runbookMarkers = {
      en: [
        "Contract/authority:",
        "owner task > spec/standard > existing tests/code",
        "contradictions are findings",
        "available test commands / absent deps",
        "baseline of the existing test suite before fixes",
        "new failure = `not_closed`",
      ],
      ru: [
        "Контракт/авторитет:",
        "задача владельца > спека/стандарт > существующие тесты/код",
        "противоречия — находки",
        "доступные тест-команды / отсутствие зависимостей",
        "baseline существующего тест-сьюта до правок",
        "новое падение = `not_closed`",
      ],
    } as const
    for (const locale of SUPPORTED_LOCALES) {
      const markdown = await readFile(path.join(AGENTS_DIRECTORY, locale, "orchestrator.md"), "utf8")
      expect(markdown, `${locale}/orchestrator.md names the snapshot tool`).toContain("tools.orch_uni.snapshot")
      expect(markdown, `${locale}/orchestrator.md names 150`).toContain("150")
      for (const phrase of auditSliceTriggers[locale]) {
        expect(markdown, `${locale}/orchestrator.md carries the audit-slice trigger "${phrase}"`).toContain(phrase)
      }
      for (const artifact of reportArtifacts) {
        expect(markdown, `${locale}/orchestrator.md names audit-slice artifact ${artifact}`).toContain(artifact)
      }
      for (const marker of authorityMarkers[locale]) {
        expect(markdown, `${locale}/orchestrator.md carries contract-authority marker "${marker}"`).toContain(marker)
      }
      for (const marker of precedenceMarkers[locale]) {
        expect(markdown, `${locale}/orchestrator.md carries precedence marker "${marker}"`).toContain(marker)
      }
      for (const marker of auditOnlyMarkers[locale]) {
        expect(markdown, `${locale}/orchestrator.md carries audit-only marker "${marker}"`).toContain(marker)
      }
      for (const marker of fixListMarkers[locale]) {
        expect(markdown, `${locale}/orchestrator.md carries confirmed/in-scope fix-list marker "${marker}"`).toContain(
          marker,
        )
      }
      for (const marker of regressionMarkers[locale]) {
        expect(markdown, `${locale}/orchestrator.md carries regression-check marker "${marker}"`).toContain(marker)
      }
      const processLoop = await readFile(path.join(DOCS_DIRECTORY, locale, "process-ready-loop.md"), "utf8")
      for (const marker of processLoopMarkers[locale]) {
        expect(processLoop, `${locale}/process-ready-loop.md carries marker "${marker}"`).toContain(marker)
      }
      const runbook = await readFile(path.join(DOCS_DIRECTORY, locale, "root-runbook.md"), "utf8")
      for (const marker of runbookMarkers[locale]) {
        expect(runbook, `${locale}/root-runbook.md carries marker "${marker}"`).toContain(marker)
      }
    }
  })
})
