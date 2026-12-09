/**
 * W7 prompt budget: the process prompts are loaded by the root on every audit,
 * so their size is a shipping contract, not a style preference. The orchestrator
 * plus the two mandatory process documents must fit into one locale's budget;
 * the on-demand documents have their own ceilings. `lintContext`'s `tokens_est`
 * is the same estimator the `context_lint` tool reports, so this suite and the
 * tool never disagree about size.
 */
import { describe, expect, test } from "bun:test"
import path from "node:path"
import { AGENTS_DIRECTORY } from "../index"
import { lintContext } from "../lib/context-lint"

const KIT_ROOT = path.resolve(AGENTS_DIRECTORY, "..")
const LOCALES = ["ru", "en"] as const

interface Budget {
  readonly file: string
  readonly max: number
  readonly mandatory: boolean
}

const BUDGETS: readonly Budget[] = [
  { file: "agents/{locale}/orchestrator.md", max: 2500, mandatory: true },
  { file: "docs/{locale}/call-mechanics.md", max: 4400, mandatory: true },
  { file: "docs/{locale}/process-ready-loop.md", max: 1150, mandatory: true },
  { file: "docs/{locale}/root-runbook.md", max: 3200, mandatory: false },
  { file: "docs/{locale}/instruction-other-session.md", max: 2300, mandatory: false },
]

const MANDATORY_SUM_MAX = 8000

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
