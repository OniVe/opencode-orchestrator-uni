/**
 * protocol-guard/writes — source-write attribution for one edit evaluation.
 *
 * The write guard reports every `edit` evaluation (final effect after its own
 * decision). A source write is an edit whose final effect is not `deny` and
 * whose resource the write guard classifies as source (`decideEdit` → `deny`);
 * artifact writes, denied edits and shell writes are not counted. The guard's
 * maps stay owned by the runtime; this module only computes the increment.
 */
import type { PluginMode } from "../plugin-mode"
import { decideEdit } from "../write-guard"

/** Subset of a write-guard evaluation the attribution reads. */
export interface WriteEvaluation {
  readonly sessionID?: string
  readonly agent?: string
  readonly action: string
  readonly resources: readonly string[]
  readonly effect: "allow" | "deny" | "ask"
}

/**
 * Count source writes of one evaluation for `sessionID` and update the write
 * map + incremental root total. Returns the number of counted writes (0 when
 * the evaluation is not a counted write). Fail-open: never throws.
 */
export function attributeSourceWrites(
  event: WriteEvaluation,
  sessionID: string,
  directory: string,
  hooks: {
    readonly writes: Map<string, number>
    readonly invalidateArtifacts: (directory: string | undefined) => void
    readonly addRootWrites: (rootID: string, delta: number) => void
    readonly rootOf: (sessionID: string) => string
    readonly boundWrites: () => void
  },
): number {
  try {
    // Any edit can add/remove an artifact (including an artifact write this
    // counter does not classify): the gate must rescan that directory.
    hooks.invalidateArtifacts(directory)
    let count = 0
    for (const resource of event.resources) {
      // `deny` here means a source path for the write guard; `allow` is an
      // artifact, and an orchestrator source edit already ended as `deny`.
      if (decideEdit(resource, directory) === "deny") count += 1
    }
    if (count === 0) return 0
    hooks.writes.set(sessionID, (hooks.writes.get(sessionID) ?? 0) + count)
    // Incremental root total: one lookup at root-idle instead of a scan.
    hooks.addRootWrites(hooks.rootOf(sessionID), count)
    hooks.boundWrites()
    return count
  } catch {
    // Fail-open: observation must never affect the guarded edit.
    return 0
  }
}

export interface WriteRecorderDeps {
  readonly modeOf?: (sessionID: string) => PluginMode | Promise<PluginMode>
  readonly directoryOf: (sessionID: string) => string
  readonly writes: Map<string, number>
  readonly invalidateArtifacts: (directory: string | undefined) => void
  readonly addRootWrites: (rootID: string, delta: number) => void
  readonly rootOf: (sessionID: string) => string
  readonly boundWrites: () => void
}

/**
 * Build the write-guard observer: attribute source writes only while the
 * session's root is in `full` mode; other modes (and lookup failures) are
 * ignored fail-open. Async `modeOf` results are awaited by the write guard.
 */
export function createWriteRecorder(deps: WriteRecorderDeps): (event: WriteEvaluation) => void | Promise<void> {
  return (event) => {
    try {
      if (event.action !== "edit" || event.effect === "deny") return
      const sessionID = event.sessionID
      if (typeof sessionID !== "string" || sessionID === "") return
      const attribute = (): void => {
        attributeSourceWrites(event, sessionID, deps.directoryOf(sessionID), deps)
      }
      if (deps.modeOf === undefined) {
        attribute()
        return
      }
      const mode = deps.modeOf(sessionID)
      if (typeof (mode as Promise<unknown>)?.then === "function") {
        return Promise.resolve(mode).then(
          (resolved) => {
            if (resolved === "full") attribute()
          },
          () => undefined,
        )
      }
      if (mode === "full") attribute()
    } catch {
      // Fail-open: observation must never affect the guarded edit.
    }
  }
}
