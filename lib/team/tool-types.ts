/**
 * team/tool-types — the shape of one Team tool definition.
 *
 * A leaf module on purpose: `lib/tools.ts` (the `orch_uni` namespace
 * renderer) and `lib/team/tools.ts` (the Team tool definitions) both depend on
 * it, so neither has to import the other and the lib import graph stays
 * acyclic.
 */
export interface TeamToolContext {
  readonly sessionID: string
  readonly signal?: AbortSignal
}

export interface TeamToolDefinition {
  readonly name: string
  readonly description: string
  readonly input: Record<string, unknown>
  readonly execute: (input: unknown, context: TeamToolContext) => Promise<{ content: string }>
}
