/**
 * Desktop GUI part of opencode-orchestrator-uni.
 *
 * Adds a composer pill and a Settings › Plugins row that read and switch the
 * server plugin's mode through its RPC (`orchestrator.uni.getMode` / `setMode` /
 * `resetMode`) and follow `rpc.orchestrator.uni.changed` events. The mode is
 * persisted by the server plugin per workspace directory; this window keeps
 * only a read-through cache and never stores a second copy of the state.
 */
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const RPC_ID = "orchestrator.uni"
const MODES = ["light", "team", "full"]

/** @param {unknown} value */
function isMode(value) {
  return typeof value === "string" && MODES.includes(value)
}

/**
 * Unwrap a RPC response payload: `Server.RpcAsync` returns the method output
 * directly in current builds, while older/raw envelopes wrap it in
 * `output`/`data`/`result`.
 * @param {any} value
 * @returns {any}
 */
function unwrapModeState(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined
  }
  if (isMode(value.mode)) {
    return value
  }
  for (const key of ["output", "data", "result"]) {
    const inner = unwrapModeState(value[key])
    if (inner) {
      return inner
    }
  }
  return undefined
}

/**
 * @param {any} value
 * @returns {{ mode: "light" | "team" | "full"; source: "config" | "stored"; configuredMode: "light" | "team" | "full" } | undefined}
 */
function parseModeState(value) {
  const state = unwrapModeState(value)
  if (!state || !isMode(state.mode)) {
    return undefined
  }
  return {
    mode: state.mode,
    source: state.source === "stored" ? "stored" : "config",
    configuredMode: isMode(state.configuredMode) ? state.configuredMode : "light",
  }
}

/** @param {unknown} error */
function errorMessage(error) {
  if (error instanceof Error && error.message) {
    return error.message
  }
  if (typeof error === "string" && error) {
    return error
  }
  if (error && typeof error === "object" && typeof error.message === "string") {
    return error.message
  }
  return ""
}

/**
 * Run an async task through the host's `task.spawn` when present (Desktop), or
 * a microtask in a plain test runtime.
 * @param {() => Promise<void>} callback
 */
function spawn(callback) {
  if (typeof task !== "undefined" && task && typeof task.spawn === "function") {
    task.spawn(callback)
    return
  }
  void Promise.resolve()
    .then(callback)
    .catch(() => undefined)
}

module.exports = plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Sessions = ctx.GetService("Sessions")
  const Composer = ctx.GetService("Composer")
  const I18n = ctx.GetService("I18n")
  const Toast = ctx.GetService("Toast")
  const changed = ctx.CreateSignal()

  /**
   * @typedef {{
   *   state: { mode: "light" | "team" | "full"; source: "config" | "stored"; configuredMode: "light" | "team" | "full" } | null;
   *   error: string | null;
   *   loaded: boolean;
   *   loading: boolean;
   *   busy: boolean;
   *   request: number;
   * }} DirectoryEntry
   */
  /** @type {Map<string, DirectoryEntry>} */
  const directories = new Map()

  /** @param {string} key @param {Record<string, unknown>} [params] */
  function t(key, params) {
    if (I18n && typeof I18n.T === "function") {
      return I18n.T(key, params)
    }
    return key
  }

  /** @param {string} directory @returns {DirectoryEntry} */
  function entryFor(directory) {
    let entry = directories.get(directory)
    if (!entry) {
      entry = { state: null, error: null, loaded: false, loading: false, busy: false, request: 0 }
      directories.set(directory, entry)
    }
    return entry
  }

  /** @param {{ mode: string; source: string; configuredMode: string }} state */
  function sourceText(state) {
    if (state.source === "stored") {
      return t("settings.sourceStored", { mode: state.configuredMode })
    }
    return t("settings.sourceConfig", { mode: state.configuredMode })
  }

  /** @param {string} directory */
  function activeDirectory(directory) {
    if (typeof directory === "string" && directory !== "") {
      return directory
    }
    const routed = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : undefined
    if (routed && typeof routed.directory === "string" && routed.directory !== "") {
      return routed.directory
    }
    const composerDirectory = Composer && typeof Composer.Directory === "function" ? Composer.Directory() : undefined
    return typeof composerDirectory === "string" && composerDirectory !== "" ? composerDirectory : undefined
  }

  /**
   * @param {string} directory
   * @param {boolean} [force]
   */
  function loadMode(directory, force) {
    const entry = entryFor(directory)
    if (entry.loading) {
      return
    }
    if (!force && entry.loaded) {
      return
    }
    if (!Server.IsLive()) {
      entry.error = t("error.offline")
      entry.loaded = true
      changed.Fire()
      return
    }
    entry.loading = true
    const attempt = ++entry.request
    spawn(async () => {
      try {
        const res = await Server.RpcAsync(RPC_ID, "getMode", {}, { directory })
        if (attempt !== entry.request) {
          return
        }
        const next = res?.ok ? parseModeState(res.json) : undefined
        if (next) {
          entry.state = next
          entry.error = null
        } else {
          entry.error = res && !res.ok && res.error ? res.error : t("error.unavailable")
        }
      } catch (error) {
        if (attempt === entry.request) {
          entry.error = errorMessage(error) || t("error.unavailable")
        }
      } finally {
        if (attempt === entry.request) {
          entry.loading = false
          entry.loaded = true
          changed.Fire()
        }
      }
    })
  }

  /**
   * @param {string} directory
   * @param {"setMode" | "resetMode"} method
   * @param {Record<string, unknown>} input
   */
  function applyMode(directory, method, input) {
    const entry = entryFor(directory)
    if (entry.busy) {
      return
    }
    if (!Server.IsLive()) {
      entry.error = t("error.offline")
      if (Toast && typeof Toast.Error === "function") {
        Toast.Error(t("toast.failed"), entry.error)
      }
      changed.Fire()
      return
    }
    entry.busy = true
    const attempt = ++entry.request
    changed.Fire()
    spawn(async () => {
      try {
        const res = await Server.RpcAsync(RPC_ID, method, input, { directory })
        if (attempt !== entry.request) {
          return
        }
        const next = res?.ok ? parseModeState(res.json) : undefined
        if (next) {
          entry.state = next
          entry.error = null
          entry.loaded = true
        } else {
          const failure = res && !res.ok && res.error ? res.error : t("error.unavailable")
          entry.error = failure
          if (Toast && typeof Toast.Error === "function") {
            Toast.Error(t("toast.failed"), failure)
          }
        }
      } catch (error) {
        if (attempt === entry.request) {
          const failure = errorMessage(error) || t("error.unavailable")
          entry.error = failure
          if (Toast && typeof Toast.Error === "function") {
            Toast.Error(t("toast.failed"), failure)
          }
        }
      } finally {
        if (attempt === entry.request) {
          entry.busy = false
          entry.loading = false
          changed.Fire()
        }
      }
    })
  }

  // Server-pushed switches (another window, /uni in the CLI, an RPC client)
  // update the cache for the event's workspace directory.
  const modeEvents = Server.OnEvent("rpc.orchestrator.uni.changed")
  if (modeEvents && typeof modeEvents.Connect === "function") {
    modeEvents.Connect((event) => {
      if (!event) {
        return
      }
      const next = parseModeState(event.data)
      if (!next) {
        return
      }
      const directory = typeof event.directory === "string" ? event.directory : undefined
      if (directory) {
        const entry = entryFor(directory)
        entry.state = next
        entry.error = null
        entry.loaded = true
        changed.Fire()
      } else if (directories.size === 1) {
        const entry = directories.values().next().value
        if (entry) {
          entry.state = next
          entry.error = null
          entry.loaded = true
          changed.Fire()
        }
      }
    })
  }

  if (Sessions?.RoutedChanged && typeof Sessions.RoutedChanged.Connect === "function") {
    Sessions.RoutedChanged.Connect((session) => {
      if (session && typeof session.directory === "string" && session.directory !== "") {
        loadMode(session.directory)
      }
      changed.Fire()
    })
  }
  const initialRouted = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : undefined
  if (initialRouted && typeof initialRouted.directory === "string" && initialRouted.directory !== "") {
    loadMode(initialRouted.directory)
  }
  if (Server.Connected && typeof Server.Connected.Connect === "function") {
    Server.Connected.Connect((connected) => {
      if (connected === false) {
        return
      }
      for (const directory of directories.keys()) {
        loadMode(directory, true)
      }
      changed.Fire()
    })
  }
  // The server plugin is loaded lazily on the first prompt of a location;
  // after a prompt, re-read the cached directories once (the plugin also
  // emits `rpc.orchestrator.uni.changed` as soon as its RPC is registered).
  if (Composer?.Submitted && typeof Composer.Submitted.Connect === "function") {
    Composer.Submitted.Connect(() => {
      spawn(async () => {
        if (typeof task !== "undefined" && task && typeof task.delay === "function") {
          await task.delay(500)
        } else {
          await new Promise((resolve) => setTimeout(resolve, 500))
        }
        for (const directory of directories.keys()) {
          loadMode(directory, true)
        }
      })
    })
  }

  ctx.AddComposerPill({
    id: "uni",
    order: 10,
    show: (props) => {
      const directory = activeDirectory(props.directory)
      if (!directory) {
        return null
      }
      const entry = entryFor(directory)
      if (!entry.loaded && !entry.loading && !entry.state) {
        loadMode(directory)
      }
      if (!entry.state) {
        return null
      }
      const state = entry.state
      const rows = MODES.map((mode) => ({
        id: mode,
        label: t(`mode.${mode}`),
        detail: t(`mode.${mode}.detail`),
        ...(mode === state.mode ? { icon: "circle-check", tone: "success" } : {}),
        run: () => {
          if (entry.state && entry.state.mode !== mode) {
            applyMode(directory, "setMode", { mode })
          }
        },
      }))
      if (state.source === "stored") {
        rows.push({
          id: "reset",
          label: t("menu.reset", { mode: state.configuredMode }),
          detail: t("menu.resetDetail"),
          run: () => {
            applyMode(directory, "resetMode", {})
          },
        })
      }
      return {
        label: t("pill.label", { mode: state.mode }),
        icon: "outline-steer",
        ...(state.mode === "light" ? {} : { tone: "accent" }),
        title: t("pill.title", {
          mode: state.mode,
          source: t(state.source === "stored" ? "source.stored" : "source.config"),
        }),
        rows,
      }
    },
  })

  const setting = ctx.AddSetting({
    id: "mode",
    title: t("settings.title"),
    description: t("settings.description"),
    keywords: "mode light team full ensemble uni orchestrator",
    render: (view) => {
      const directory = activeDirectory()
      return view.Memo("uni-settings", `${directory || ""}:${changed.Version()}`, () => {
        if (!directory) {
          return ui.text(t("settings.noWorkspace"), { color: "text-weak", size: 12 })
        }
        const entry = entryFor(directory)
        if (!entry.loaded && !entry.loading && !entry.state) {
          loadMode(directory)
        }
        if (!entry.state) {
          const message = entry.error || t("settings.loading")
          return ui.text(message, entry.error ? { color: "status-danger", size: 12 } : { color: "text-weak", size: 12 })
        }
        const state = entry.state
        const controls = [
          ui.segmented({
            value: state.mode,
            showLabels: true,
            items: MODES.map((mode) => ({ id: mode, label: t(`mode.${mode}`) })),
            onChange: view.Handler((event) => {
              const next = event?.value
              if (isMode(next) && next !== state.mode) {
                applyMode(directory, "setMode", { mode: next })
              }
            }),
          }),
        ]
        if (state.source === "stored") {
          controls.push(
            ui.button({
              text: t("settings.reset"),
              variant: "ghost",
              size: "small",
              disabled: entry.busy,
              onPress: view.Handler(() => {
                applyMode(directory, "resetMode", {})
              }),
            }),
          )
        }
        controls.push(ui.text(sourceText(state), { color: "text-weak", size: 12 }))
        return ui.row({ gap: 8 }, controls)
      })
    },
  })

  if (I18n?.Changed && typeof I18n.Changed.Connect === "function") {
    I18n.Changed.Connect(() => {
      changed.Fire()
      if (setting && typeof setting.Refresh === "function") {
        setting.Refresh()
      }
    })
  }
})
