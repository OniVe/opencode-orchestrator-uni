/**
 * mode-rpc — the typed RPC contract the server part exposes for the Desktop GUI
 * and other clients (`Server.RpcAsync("orchestrator.uni", "getMode" | "setMode" |
 * "resetMode" | "getTeam")`), the `changed` event emitted after every effective
 * switch and the `teamChanged` event emitted after successful mutating Team
 * tool calls (`team_task_create`, `team_task_update`, `send_message`,
 * `wait_agent`, and a `team_mode` write; read-only tools and failed calls
 * emit nothing) or a Team member's live activity toggle.
 */
import type { Plugin, Rpc } from "@opencode/plugin"
import { boundedWait, DEFAULT_BOUNDED_WAIT_MS, isTimeoutError } from "./bounded"
import type { ModeController } from "./mode-controller"
import {
  MODE_SESSION_ID_MAX_LENGTH,
  type ModeState,
  modeSessionIDError,
  PLUGIN_MODES,
  parsePluginMode,
} from "./plugin-mode"
import {
  emptyTeamBoard,
  TEAM_BOARD_JSON_SCHEMA,
  TEAM_SESSION_ID_MAX_LENGTH,
  type TeamBoard,
  teamSessionIDError,
} from "./team/ui-board"
import { errorMessage } from "./util"

/** RPC id used by Desktop and other clients; event types are `rpc.orchestrator.uni.changed`. */
export const MODE_RPC_ID = "orchestrator.uni"

const MODE_JSON_SCHEMA = { type: "string", enum: [...PLUGIN_MODES] } as const

const SESSION_INPUT_JSON_SCHEMA = {
  type: "object",
  properties: {
    sessionID: { type: "string", minLength: 1, maxLength: MODE_SESSION_ID_MAX_LENGTH },
  },
  required: ["sessionID"],
  additionalProperties: false,
} as const

const MODE_STATE_JSON_SCHEMA = {
  type: "object",
  properties: {
    mode: MODE_JSON_SCHEMA,
    source: { type: "string", enum: ["config", "stored"] },
    configuredMode: MODE_JSON_SCHEMA,
    sessionID: { type: "string" },
    rootID: { type: "string" },
  },
  required: ["mode", "source", "configuredMode", "sessionID", "rootID"],
  additionalProperties: false,
} as const

const TEAM_INPUT_JSON_SCHEMA = {
  type: "object",
  properties: { sessionID: { type: "string", minLength: 1, maxLength: TEAM_SESSION_ID_MAX_LENGTH } },
  required: ["sessionID"],
  additionalProperties: false,
} as const

const TEAM_ERROR_JSON_SCHEMA = {
  type: "object",
  properties: { message: { type: "string" } },
  required: ["message"],
  additionalProperties: false,
} as const

const TEAM_CHANGED_JSON_SCHEMA = {
  type: "object",
  properties: { sessionID: { type: "string" } },
  required: ["sessionID"],
  additionalProperties: false,
} as const

/** Server-side provider for the read-only Desktop Team board. */
export interface ModeRpcDeps {
  readonly getTeamBoard?: (sessionID: string, signal?: AbortSignal) => Promise<TeamBoard>
}

/** RPC definition for the runtime mode switch. */
export const PluginModeRpc = {
  id: MODE_RPC_ID,
  methods: {
    getMode: {
      input: SESSION_INPUT_JSON_SCHEMA,
      output: MODE_STATE_JSON_SCHEMA,
      errors: {
        mode_error: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    setMode: {
      input: {
        type: "object",
        properties: {
          sessionID: { type: "string", minLength: 1, maxLength: MODE_SESSION_ID_MAX_LENGTH },
          mode: MODE_JSON_SCHEMA,
        },
        required: ["sessionID", "mode"],
        additionalProperties: false,
      },
      output: MODE_STATE_JSON_SCHEMA,
      errors: {
        mode_error: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    resetMode: {
      input: SESSION_INPUT_JSON_SCHEMA,
      output: MODE_STATE_JSON_SCHEMA,
      errors: {
        mode_error: {
          type: "object",
          properties: { message: { type: "string" } },
          required: ["message"],
          additionalProperties: false,
        },
      },
    },
    getTeam: {
      input: TEAM_INPUT_JSON_SCHEMA,
      output: TEAM_BOARD_JSON_SCHEMA,
      errors: {
        team_error: TEAM_ERROR_JSON_SCHEMA,
      },
    },
  },
  events: {
    changed: { schema: MODE_STATE_JSON_SCHEMA },
    teamChanged: { schema: TEAM_CHANGED_JSON_SCHEMA },
  },
} as const satisfies Rpc.PortableDefinition

export interface ModeRpcHandle {
  readonly cleanup: () => Promise<void>
  readonly emitChanged: (state: ModeState) => Promise<void>
  readonly emitTeamChanged: (sessionID: string) => Promise<void>
}

interface RpcRegistrationLike {
  dispose(): Promise<void> | void
  readonly events: { emit(name: string, data: unknown): Promise<void> }
}

/**
 * Register the mode RPC methods for one plugin instance. Optional in host
 * builds without an RPC domain: setup stays up with a warning and the Desktop
 * UI simply shows the mode RPC as unavailable.
 */
export async function registerModeRpc(
  ctx: Plugin.Context,
  controller: ModeController,
  warn: (message: string) => void = () => {},
  deps: ModeRpcDeps = {},
  timeoutMs: number = DEFAULT_BOUNDED_WAIT_MS,
): Promise<ModeRpcHandle | undefined> {
  const rpc = (ctx as { rpc?: Partial<Plugin.Context["rpc"]> }).rpc
  if (rpc === undefined || typeof rpc.register !== "function") {
    warn("this host has no RPC API; Desktop mode switching (/uni stays available) is not registered")
    return undefined
  }
  const registerRpc = rpc.register
  let registration: RpcRegistrationLike
  try {
    const fail = (
      context: { error: (type: "mode_error", message: string, data: { message: string }) => unknown },
      error: unknown,
    ) => {
      const message = errorMessage(error)
      return context.error("mode_error", message, { message })
    }
    const pending = Promise.resolve().then(
      () =>
        registerRpc(PluginModeRpc, {
          getMode: async (input, context) => {
            const sessionID = (input as { readonly sessionID?: unknown } | undefined)?.sessionID
            const invalid = modeSessionIDError(sessionID)
            if (invalid !== undefined || typeof sessionID !== "string") {
              return fail(context, new Error(invalid ?? "sessionID must be a non-empty string")) as never
            }
            try {
              return await controller.state(sessionID)
            } catch (error) {
              return fail(context, error) as never
            }
          },
          setMode: async (input, context) => {
            const record = input as { readonly sessionID?: unknown; readonly mode?: unknown } | undefined
            const sessionID = record?.sessionID
            const invalid = modeSessionIDError(sessionID)
            if (invalid !== undefined || typeof sessionID !== "string") {
              return fail(context, new Error(invalid ?? "sessionID must be a non-empty string")) as never
            }
            const mode = parsePluginMode(record?.mode)
            if (mode === undefined) {
              return fail(context, new Error("mode must be one of light, team, full")) as never
            }
            try {
              return await controller.setMode(sessionID, mode)
            } catch (error) {
              return fail(context, error) as never
            }
          },
          resetMode: async (input, context) => {
            const sessionID = (input as { readonly sessionID?: unknown } | undefined)?.sessionID
            const invalid = modeSessionIDError(sessionID)
            if (invalid !== undefined || typeof sessionID !== "string") {
              return fail(context, new Error(invalid ?? "sessionID must be a non-empty string")) as never
            }
            try {
              return await controller.resetMode(sessionID)
            } catch (error) {
              return fail(context, error) as never
            }
          },
          getTeam: async (input, context) => {
            const sessionID = (input as { readonly sessionID?: unknown } | undefined)?.sessionID
            const invalid = teamSessionIDError(sessionID)
            if (invalid !== undefined || typeof sessionID !== "string") {
              const message = invalid ?? "sessionID must be a non-empty string"
              return context.error("team_error", message, { message })
            }
            if (deps.getTeamBoard === undefined) return emptyTeamBoard()
            try {
              return await deps.getTeamBoard(sessionID, context.signal)
            } catch (error) {
              const message = errorMessage(error)
              return context.error("team_error", message, { message })
            }
          },
        }) as unknown as RpcRegistrationLike | Promise<RpcRegistrationLike>,
    )
    try {
      registration = await boundedWait(pending, timeoutMs, "mode RPC registration")
    } catch (error) {
      if (!isTimeoutError(error)) throw error
      warn(`mode RPC registration timed out after ${timeoutMs} ms; Desktop mode switching is unavailable`)
      // Dispose a late registration so a timed-out host call leaks nothing.
      void pending.then(
        (late) => {
          if (late === undefined || late === null || typeof late.dispose !== "function") return
          void boundedWait(
            Promise.resolve().then(() => late.dispose()),
            timeoutMs,
            "late mode RPC dispose",
          ).catch((lateError) => {
            if (isTimeoutError(lateError)) {
              warn(`late mode RPC dispose timed out after ${timeoutMs} ms`)
            } else {
              warn(`late mode RPC dispose failed (${errorMessage(lateError)})`)
            }
          })
        },
        () => undefined,
      )
      return undefined
    }
  } catch (error) {
    warn(`mode RPC registration failed (${errorMessage(error)}); Desktop mode switching is unavailable`)
    return undefined
  }
  return {
    cleanup: async () => {
      try {
        await boundedWait(
          Promise.resolve().then(() => registration.dispose()),
          timeoutMs,
          "mode RPC cleanup",
        )
      } catch (error) {
        if (isTimeoutError(error)) {
          warn(`mode RPC cleanup timed out after ${timeoutMs} ms`)
        } else {
          warn(`mode RPC cleanup failed (${errorMessage(error)})`)
        }
      }
    },
    emitChanged: async (state: ModeState) => {
      await registration.events.emit("changed", state)
    },
    emitTeamChanged: async (sessionID: string) => {
      await registration.events.emit("teamChanged", { sessionID })
    },
  }
}
