/**
 * W7/W1a prompt budget: the process prompts are loaded by the root on every audit
 * and each role prompt is the system prompt of an auditor, so their size is a
 * shipping contract, not a style preference. The orchestrator plus the two
 * mandatory process documents must fit into one locale's budget; the on-demand
 * documents and the role prompts have their own ceilings. `lintContext`'s
 * `tokens_est` is the same estimator the `context_lint` tool reports, so this
 * suite and the tool never disagree about size.
 */
import { expect, test } from "bun:test"
import path from "node:path"
import { AGENTS_DIRECTORY } from "../index"
import { lintContext } from "../lib/context-lint"
import { estimateTokens } from "../lib/session-budget"
import type { TeamService } from "../lib/team/service"
import { teamToolDefinitions } from "../lib/team/tools"
import { createHarness } from "./support/harness"

const KIT_ROOT = path.resolve(AGENTS_DIRECTORY, "..")
const LOCALES = ["ru", "en"] as const

interface Budget {
  readonly file: string
  readonly max: number
  readonly mandatory: boolean
}

const BUDGETS: readonly Budget[] = [
  // Root: the prompt plus the process documents it reads on every audit.
  { file: "agents/{locale}/orchestrator.md", max: 2350, mandatory: true },
  { file: "docs/{locale}/call-mechanics.md", max: 3350, mandatory: true },
  { file: "docs/{locale}/process-ready-loop.md", max: 1000, mandatory: true },
  // On-demand process documents.
  { file: "docs/{locale}/root-runbook.md", max: 3200, mandatory: false },
  { file: "docs/{locale}/instruction-other-session.md", max: 2250, mandatory: false },
  // Role prompts: the system prompt of every auditor and of the writer.
  { file: "agents/{locale}/factcheck.md", max: 700, mandatory: false },
  { file: "agents/{locale}/empiric.md", max: 3100, mandatory: false },
  { file: "agents/{locale}/invariant.md", max: 2850, mandatory: false },
  { file: "agents/{locale}/arbiter.md", max: 650, mandatory: false },
  { file: "agents/{locale}/meta.md", max: 1050, mandatory: false },
  { file: "agents/{locale}/redteam.md", max: 1050, mandatory: false },
  { file: "agents/{locale}/fix-runner.md", max: 2150, mandatory: false },
  { file: "agents/{locale}/context-lint.md", max: 1800, mandatory: false },
]

const MANDATORY_SUM_MAX = 6670

async function tokensEstimate(target: string): Promise<number> {
  const result = await lintContext({ root: KIT_ROOT, target, maxLines: 10000, maxTokens: 100000 })
  if (!result.ok) throw new Error(`${target}: ${result.code} ${result.message}`)
  expect(result.files.length, `${target} resolves to one file`).toBe(1)
  return result.files[0]!.tokens_est
}

for (const locale of LOCALES) {
  const files = BUDGETS.map((budget) => ({ ...budget, target: budget.file.replace("{locale}", locale) }))

  test(`${locale}: each prompt stays inside its token budget`, async () => {
    for (const { target, max } of files) {
      const tokens = await tokensEstimate(target)
      expect(tokens, `${target} tokens_est ${tokens} > ${max}`).toBeLessThanOrEqual(max)
    }
  })

  test(`${locale}: orchestrator + mandatory process docs fit in ${MANDATORY_SUM_MAX}`, async () => {
    let sum = 0
    for (const { target, mandatory } of files) if (mandatory) sum += await tokensEstimate(target)
    expect(sum, `mandatory prompt sum ${sum} > ${MANDATORY_SUM_MAX}`).toBeLessThanOrEqual(MANDATORY_SUM_MAX)
  })
}

test("tool descriptions and input schemas fit the static-prefix budget", async () => {
  const harness = await createHarness()
  try {
    const entries: Array<{ name: string; description: string; input: unknown }> = []
    for (const [name, tool] of harness.tools) {
      entries.push({ name, description: tool.description, input: tool.input })
    }
    for (const tool of teamToolDefinitions({} as TeamService)) {
      entries.push({ name: tool.name, description: tool.description, input: tool.input })
    }
    expect(entries).toHaveLength(17)
    let descriptionTokens = 0
    let schemaTokens = 0
    for (const entry of entries) {
      const description = estimateTokens(entry.description)
      expect(description, `${entry.name} description tokens`).toBeLessThanOrEqual(260)
      descriptionTokens += description
      schemaTokens += estimateTokens(JSON.stringify(entry.input))
    }
    expect(
      descriptionTokens + schemaTokens,
      `static tool prefix: ${descriptionTokens} description + ${schemaTokens} schema tokens`,
    ).toBeLessThanOrEqual(4750)
  } finally {
    harness.dispose()
  }
})
