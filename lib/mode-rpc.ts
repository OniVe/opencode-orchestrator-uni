/**
 * mode-rpc — the typed RPC contract the server part exposes for the Desktop GUI
 * and other clients (`Server.RpcAsync("orchestrator.uni", "getMode" | "setMode" |
 * "resetMode")`), plus the `changed` event emitted after every effective switch.
 */
import type { Plugin, Rpc } from "@opencode/plugin"
import type { ModeController } from "./mode-controller"
import { type ModeState, PLUGIN_MODES, parsePluginMode } from "./plugin-mode"
import { errorMessage } from "./util"

/** RPC id used by Desktop and other clients; event types are `rpc.orchestrator.uni.changed`. */
export const MODE_RPC_ID = "orchestrator.uni"

const MODE_JSON_SCHEMA = { type: "string", enum: [...PLUGIN_MODES] } as const

const EMPTY_INPUT_JSON_SCHEMA = {
  type: "object",
  properties: {},
  additionalProperties: false,
} as const

const MODE_STATE_JSON_SCHEMA = {
  type: "object",
  properties: {
    mode: MODE_JSON_SCHEMA,
    source: { type: "string", enum: ["config", "stored"] },
    configuredMode: MODE_JSON_SCHEMA,
  },
  required: ["mode", "source", "configuredMode"],
  additionalProperties: false,
} as const

/** RPC definition for the runtime mode switch. */
export const PluginModeRpc = {
  id: MODE_RPC_ID,
  methods: {
    getMode: { input: EMPTY_INPUT_JSON_SCHEMA, output: MODE_STATE_JSON_SCHEMA },
    setMode: {
      input: {
        type: "object",
        properties: { mode: MODE_JSON_SCHEMA },
        required: ["mode"],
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
      input: EMPTY_INPUT_JSON_SCHEMA,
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
  },
  events: {
    changed: { schema: MODE_STATE_JSON_SCHEMA },
  },
} as const satisfies Rpc.PortableDefinition

export interface ModeRpcHandle {
  readonly cleanup: () => Promise<void>
  readonly emitChanged: (state: ModeState) => Promise<void>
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
): Promise<ModeRpcHandle | undefined> {
  const rpc = (ctx as { rpc?: Partial<Plugin.Context["rpc"]> }).rpc
  if (rpc === undefined || typeof rpc.register !== "function") {
    warn("this host has no RPC API; Desktop mode switching (/uni stays available) is not registered")
    return undefined
  }
  let registration: RpcRegistrationLike
  try {
    const fail = (
      context: { error: (type: "mode_error", message: string, data: { message: string }) => unknown },
      error: unknown,
    ) => {
      const message = errorMessage(error)
      return context.error("mode_error", message, { message })
    }
    registration = (await rpc.register(PluginModeRpc, {
      getMode: async () => controller.state(),
      setMode: async (input, context) => {
        const mode = parsePluginMode((input as { readonly mode?: unknown }).mode)
        if (mode === undefined) {
          return fail(context, new Error("mode must be one of light, team, full")) as never
        }
        try {
          return await controller.setMode(mode)
        } catch (error) {
          return fail(context, error) as never
        }
      },
      resetMode: async (_input, context) => {
        try {
          return await controller.resetMode()
        } catch (error) {
          return fail(context, error) as never
        }
      },
    })) as unknown as RpcRegistrationLike
  } catch (error) {
    warn(`mode RPC registration failed (${errorMessage(error)}); Desktop mode switching is unavailable`)
    return undefined
  }
  return {
    cleanup: async () => {
      await registration.dispose()
    },
    emitChanged: async (state: ModeState) => {
      await registration.events.emit("changed", state)
    },
  }
}
