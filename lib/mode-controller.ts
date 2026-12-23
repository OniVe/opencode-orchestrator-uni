/**
 * mode-controller — compatibility facade over the per-root-session mode store.
 *
 * There is no layer replacement anymore: the plugin registers one static
 * superset layer per location and every hook/tool/guard resolves the effective
 * mode of its session through this controller. The controller keeps the old
 * method names (`state`, `resolve`, `setMode`, `resetMode`) plus the explicit
 * per-session API (`resolveSessionRoot`, `effectiveModeFor`,
 * `getSessionModeState`, `setSessionMode`, `resetSessionMode`, `invalidate`).
 */
import type { ModeState, PluginMode } from "./plugin-mode"
import { createSessionModeService, type SessionModeService, type SessionModeServiceOptions } from "./session-mode"

export interface ModeControllerOptions extends SessionModeServiceOptions {}

export interface ModeController extends SessionModeService {
  /** Alias of `getSessionModeState`. */
  state(sessionID: string): Promise<ModeState>
  /** Alias of `effectiveModeFor`. */
  resolve(sessionID: string): Promise<PluginMode>
  /** Alias of `setSessionMode`. */
  setMode(sessionID: string, mode: string): Promise<ModeState>
  /** Alias of `resetSessionMode`. */
  resetMode(sessionID: string): Promise<ModeState>
}

export function createModeController(options: ModeControllerOptions): ModeController {
  const service = createSessionModeService(options)
  return {
    ...service,
    state: (sessionID) => service.getSessionModeState(sessionID),
    resolve: (sessionID) => service.effectiveModeFor(sessionID),
    setMode: (sessionID, mode) => service.setSessionMode(sessionID, mode),
    resetMode: (sessionID) => service.resetSessionMode(sessionID),
  }
}
