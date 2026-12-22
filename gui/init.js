/**
 * Desktop GUI part of opencode-orchestrator-uni.
 *
 * Adds a composer pill and a Settings › Plugins row that read and switch the
 * server plugin's mode through its RPC (`orchestrator.uni.getMode` / `setMode` /
 * `resetMode`) and follow `rpc.orchestrator.uni.changed` events, plus a
 * read-only Team tasks panel that reads `orchestrator.uni.getTeam` and follows
 * `rpc.orchestrator.uni.teamChanged`. The mode is persisted by the server
 * plugin per workspace directory; this window keeps only a read-through cache
 * and never stores a second copy of the state.
 */
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const RPC_ID = "orchestrator.uni"
const MODES = ["light", "team", "full"]
/** Bound for one `Server.RpcAsync` call; a hung host RPC must not wedge loading/busy. */
const RPC_TIMEOUT_MS = 10000

/** @param {unknown} value */
function isMode(value) {
  return typeof value === "string" && MODES.includes(value)
}

/**
 * Unwrap a RPC response payload: `Server.RpcAsync` returns the method output
 * directly in current builds, while older/raw envelopes wrap it in
 * `output`/`data`/`result`. Nesting is capped like `unwrapTeamBoard`.
 * @param {any} value
 * @param {number} [depth]
 * @returns {any}
 */
function unwrapModeState(value, depth) {
  const level = depth || 0
  if (!value || typeof value !== "object" || Array.isArray(value) || level > 4) {
    return undefined
  }
  if (isMode(value.mode)) {
    return value
  }
  for (const key of ["output", "data", "result"]) {
    const inner = unwrapModeState(value[key], level + 1)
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

/**
 * Unwrap a Team board payload: hosts may return the board directly or inside
 * `json` / `output` / `data` (including `data.output`).
 * @param {any} value
 * @param {number} [depth]
 * @returns {any}
 */
function unwrapTeamBoard(value, depth) {
  const level = depth || 0
  if (!value || typeof value !== "object" || Array.isArray(value) || level > 4) {
    return undefined
  }
  if (typeof value.available === "boolean" && Array.isArray(value.tasks)) {
    return sanitizeTeamBoard(value)
  }
  for (const key of ["json", "output", "data"]) {
    const inner = unwrapTeamBoard(value[key], level + 1)
    if (inner) {
      return inner
    }
  }
  return undefined
}

/**
 * Keep only well-formed tasks from a board payload and normalize the fields
 * the panel renders, so a null or malformed entry never breaks the render.
 * @param {any} task
 * @returns {any}
 */
function sanitizeTask(task) {
  if (!task || typeof task !== "object" || Array.isArray(task)) {
    return undefined
  }
  if (typeof task.id !== "string" || task.id === "") {
    return undefined
  }
  if (typeof task.subject !== "string" || typeof task.description !== "string") {
    return undefined
  }
  if (typeof task.status !== "string" || !["pending", "in_progress", "completed", "deleted"].includes(task.status)) {
    return undefined
  }
  return {
    ...task,
    owner: typeof task.owner === "string" ? task.owner : "",
    revision: typeof task.revision === "number" ? task.revision : 0,
    blockedBy: Array.isArray(task.blockedBy) ? task.blockedBy.filter((id) => typeof id === "string") : [],
    evidence: Array.isArray(task.evidence) ? task.evidence.filter((item) => typeof item === "string") : [],
    ready: task.ready === true,
    leaseExpired: task.leaseExpired === true,
    evidenceRequired: task.evidenceRequired === true,
  }
}

/** @param {any} board @returns {any} */
function sanitizeTeamBoard(board) {
  const tasks = board.tasks.map(sanitizeTask).filter((task) => task !== undefined)
  return { ...board, tasks }
}

/** Workspace directory of an event envelope: top-level `directory` or `location.directory`. */
function eventDirectory(event) {
  if (!event || typeof event !== "object") {
    return undefined
  }
  if (typeof event.directory === "string" && event.directory !== "") {
    return event.directory
  }
  const location = event.location
  if (location && typeof location === "object" && typeof location.directory === "string" && location.directory !== "") {
    return location.directory
  }
  return undefined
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
  const Tabs = (() => {
    try {
      return ctx.GetService("Tabs")
    } catch {
      return undefined
    }
  })()
  const changed = ctx.CreateSignal()

  /** Open a member session through the host Tabs service; fail-open. */
  function openSession(sessionId) {
    try {
      if (typeof Tabs?.Open === "function") {
        Tabs.Open({ sessionId })
      }
    } catch {
      // Navigation is best-effort: a host without Tabs keeps the panel readable.
    }
  }

  /**
   * Call `Server.RpcAsync` with a local bound so a hung host RPC cannot leave
   * `loading`/`busy` set forever; the request also carries `timeout` in seconds
   * (the host contract clamps it to 1..300 s) for hosts that honor it. A timeout
   * rejects with an empty-message Error so callers fall back to their
   * locale-specific unavailable message.
   * @param {string} method
   * @param {unknown} input
   * @param {string} directory
   * @returns {Promise<any>}
   */
  function rpcCall(method, input, directory) {
    const pending = Promise.resolve(
      Server.RpcAsync(RPC_ID, method, input, { directory, timeout: RPC_TIMEOUT_MS / 1000 }),
    )
    let timer
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("")), RPC_TIMEOUT_MS)
      if (timer && typeof timer.unref === "function") {
        timer.unref()
      }
    })
    return Promise.race([pending, timeout]).finally(() => {
      if (timer !== undefined) {
        clearTimeout(timer)
      }
    })
  }

  /**
   * @typedef {{
   *   state: { mode: "light" | "team" | "full"; source: "config" | "stored"; configuredMode: "light" | "team" | "full" } | null;
   *   error: string | null;
   *   loaded: boolean;
   *   loading: boolean;
   *   busy: boolean;
   *   pending: boolean;
   *   request: number;
   * }} DirectoryEntry
   */
  /** @type {Map<string, DirectoryEntry>} */
  const directories = new Map()

  /**
   * @typedef {{
   *   directory: string;
   *   board: any | null;
   *   error: string | null;
   *   loaded: boolean;
   *   loading: boolean;
   *   pending: boolean;
   *   request: number;
   * }} TeamBoardEntry
   */
  /** @type {Map<string, TeamBoardEntry>} */
  const teamBoards = new Map()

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
      entry = { state: null, error: null, loaded: false, loading: false, busy: false, pending: false, request: 0 }
      directories.set(directory, entry)
    }
    return entry
  }

  /** @param {string} sessionId @param {string} directory @returns {TeamBoardEntry} */
  function teamEntryFor(sessionId, directory) {
    let entry = teamBoards.get(sessionId)
    if (!entry) {
      entry = { directory, board: null, error: null, loaded: false, loading: false, pending: false, request: 0 }
      teamBoards.set(sessionId, entry)
    } else if (directory) {
      entry.directory = directory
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
    if (!force && entry.loaded) {
      return
    }
    if (entry.busy || entry.loading) {
      if (force) {
        entry.pending = true
      }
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
        const res = await rpcCall("getMode", {}, directory)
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
          if (entry.pending) {
            entry.pending = false
            loadMode(directory, true)
          }
        }
      }
    })
  }

  /**
   * Load the read-only Team board for one session (per-session cache).
   * @param {string} sessionId
   * @param {string} directory
   * @param {boolean} [force]
   */
  function loadTeam(sessionId, directory, force) {
    if (!sessionId || !directory) {
      return
    }
    const entry = teamEntryFor(sessionId, directory)
    if (!force && entry.loaded) {
      return
    }
    if (entry.loading) {
      if (force) {
        entry.pending = true
      }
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
        const res = await rpcCall("getTeam", { sessionID: sessionId }, directory)
        if (attempt !== entry.request) {
          return
        }
        const next = res?.ok ? (unwrapTeamBoard(res.json) ?? unwrapTeamBoard(res)) : undefined
        if (next) {
          entry.board = next
          entry.error = null
        } else {
          entry.error = res && !res.ok && res.error ? res.error : t("error.teamUnavailable")
        }
      } catch (error) {
        if (attempt === entry.request) {
          entry.error = errorMessage(error) || t("error.teamUnavailable")
        }
      } finally {
        if (attempt === entry.request) {
          entry.loading = false
          entry.loaded = true
          changed.Fire()
          if (entry.pending) {
            entry.pending = false
            loadTeam(sessionId, directory, true)
          }
        }
      }
    })
  }

  /** @param {string | undefined} directory */
  function reloadTeamBoards(directory) {
    for (const [sessionId, entry] of teamBoards) {
      if (!directory || entry.directory === directory) {
        loadTeam(sessionId, entry.directory, true)
      }
    }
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
        const res = await rpcCall(method, input, directory)
        const next = res?.ok ? parseModeState(res.json) : undefined
        if (attempt === entry.request) {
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
        entry.busy = false
        if (attempt === entry.request) {
          entry.loading = false
        }
        changed.Fire()
        if (entry.pending && !entry.loading) {
          entry.pending = false
          loadMode(directory, true)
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
      const directory = eventDirectory(event)
      const next = parseModeState(event.data)
      if (next) {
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
      }
      // Team availability follows the mode layer (light ↔ team/full).
      if (teamBoards.size > 0) {
        reloadTeamBoards(directory)
        changed.Fire()
      }
    })
  }

  const teamEvents = Server.OnEvent("rpc.orchestrator.uni.teamChanged")
  if (teamEvents && typeof teamEvents.Connect === "function") {
    teamEvents.Connect((event) => {
      if (!event) {
        return
      }
      const directory = eventDirectory(event)
      reloadTeamBoards(directory)
      changed.Fire()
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
        if (typeof task !== "undefined" && task && typeof task.wait === "function") {
          await task.wait(0.5)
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
        if (entry.error) {
          controls.push(ui.text(entry.error, { color: "status-danger", size: 12 }))
        }
        return ui.row({ gap: 8 }, controls)
      })
    },
  })

  const panel = ctx.AddPanel({
    id: "team",
    title: t("team.title"),
    description: t("team.description"),
    icon: "outline-steer",
    order: 20,
    width: 420,
    render: (view, props) => {
      const sessionId = props && typeof props.sessionId === "string" ? props.sessionId : ""
      const directory = props && typeof props.directory === "string" ? props.directory : ""
      const shell = (children) => ui.col({ w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 }, children)
      return view.Memo("uni-team", `${sessionId}:${changed.Version()}`, () => {
        if (!sessionId || !directory) {
          return shell([ui.text(t("team.loading"), { color: "text-weak", size: 12 })])
        }
        const entry = teamEntryFor(sessionId, directory)
        if (!entry.loaded && !entry.loading && !entry.board) {
          loadTeam(sessionId, directory)
        }
        const refreshButton = () =>
          ui.button({
            text: t("team.refresh"),
            icon: "refresh",
            variant: "ghost",
            size: "small",
            loading: entry.loading,
            onPress: view.Handler(() => loadTeam(sessionId, directory, true)),
          })
        if (!entry.board && !entry.error) {
          return shell([ui.text(t("team.loading"), { color: "text-weak", size: 12 })])
        }
        if (!entry.board) {
          return shell([
            ui.col({ w: "full", gap: 8, pad: 10, fill: "surface-1" }, [
              ui.text(entry.error || t("error.teamUnavailable"), { color: "status-danger", size: 12 }),
              refreshButton(),
            ]),
          ])
        }
        const cachedError = entry.error ? [ui.text(entry.error, { color: "status-danger", size: 12 })] : []
        const board = entry.board
        if (board.available === false) {
          return shell([
            ui.col({ w: "full", gap: 8, pad: 10, fill: "surface-1" }, [
              ...cachedError,
              ui.text(t("team.unavailable"), { color: "text-weak", size: 12 }),
              refreshButton(),
            ]),
          ])
        }
        if (board.enabled === false) {
          return shell([
            ui.col({ w: "full", gap: 8, pad: 10, fill: "surface-1" }, [
              ...cachedError,
              ui.text(t("team.disabled"), { color: "text-weak", size: 12 }),
              refreshButton(),
            ]),
          ])
        }
        const counts = board.counts || {}
        const telemetry = board.telemetry || {}
        const members = Array.isArray(board.members)
          ? board.members.filter((member) => member && typeof member.name === "string" && member.name !== "")
          : []
        const workingCount = members.filter((member) => member.active === true).length
        const memberStamp = (member) => {
          const value = member?.lastActiveAt
          return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0
        }
        const sortedMembers = [...members].sort((left, right) => memberStamp(right) - memberStamp(left))
        const pad2 = (value) => String(value).padStart(2, "0")
        const formatStamp = (ms) => {
          if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
            return "—"
          }
          const date = new Date(ms)
          return `${pad2(date.getDate())}.${pad2(date.getMonth() + 1)}.${date.getFullYear()} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
        }
        const tasks = Array.isArray(board.tasks) ? board.tasks.filter((task) => task && typeof task === "object") : []
        const statuses = ["in_progress", "pending", "completed"]
        if ((counts.deleted ?? 0) > 0) {
          statuses.push("deleted")
        }
        const statusRows = statuses.map((status) => {
          const statusTasks = tasks.filter((task) => task.status === status)
          const count =
            typeof counts[status] === "number" && Number.isFinite(counts[status]) ? counts[status] : statusTasks.length
          return ui.row({ w: "full", gap: 8 }, [
            ui.text(t(`team.status.${status}`)),
            ui.spacer(),
            ui.text(String(count), { weight: "semibold" }),
          ])
        })
        const statusCard = ui.col({ grow: 1, shrink: true, fill: "surface-1", pad: 10, gap: 6, minH: 112 }, [
          ui.text(t("team.statusTitle"), { weight: "semibold", size: 12 }),
          ...statusRows,
        ])
        const metricRow = (labelKey, value) =>
          ui.row({ w: "full", gap: 8 }, [
            ui.text(t(labelKey), { size: 11, color: "text-weak" }),
            ui.spacer(),
            ui.text(String(value), { size: 12, weight: "semibold" }),
          ])
        const telemetryCard = ui.col({ grow: 1, shrink: true, fill: "surface-1", pad: 10, gap: 6, minH: 112 }, [
          ui.text(t("team.telemetryTitle"), { weight: "semibold", size: 12 }),
          metricRow("team.telemetry.collisions", telemetry.claimCollisions ?? 0),
          metricRow("team.telemetry.reclaims", telemetry.staleLeaseReclaims ?? 0),
          metricRow("team.telemetry.wakes", telemetry.wakes ?? 0),
          metricRow("team.telemetry.duplicates", telemetry.duplicateWakes ?? 0),
        ])
        const children = []
        if (entry.error) {
          children.push(ui.text(entry.error, { color: "status-danger", size: 12 }))
        }
        children.push(ui.row({ w: "full", gap: 12, align: "start" }, [statusCard, telemetryCard]))
        if (tasks.length > 0) {
          for (const status of statuses) {
            const statusTasks = tasks.filter((task) => task.status === status)
            if (statusTasks.length === 0) {
              continue
            }
            const statusChildren = [
              ui.row({ w: "full", gap: 6, align: "center" }, [
                ui.text(t(`team.status.${status}`), { weight: "semibold", size: 12 }),
                ui.spacer(),
              ]),
            ]
            for (const task of statusTasks) {
              const blockedBy = Array.isArray(task.blockedBy) ? task.blockedBy : []
              const evidence = Array.isArray(task.evidence) ? task.evidence : []
              const writeScopes = Array.isArray(task.writeScopes)
                ? task.writeScopes.filter((scope) => typeof scope === "string" && scope !== "")
                : []
              const flags = []
              if (task.ready === true) flags.push(t("team.ready"))
              if (task.leaseExpired === true) flags.push(t("team.leaseExpired"))
              if (task.evidenceRequired === true) flags.push(t("team.evidenceRequired"))
              const card = [
                ui.row({ w: "full", gap: 8, align: "center" }, [
                  ui.text(String(task.id ?? ""), { mono: true, size: 11, color: "text-weak" }),
                  ui.spacer(),
                  ui.text(t("team.revision", { revision: task.revision }), { size: 11, color: "text-weak" }),
                ]),
                ui.text(String(task.subject ?? ""), { weight: "semibold", size: 13 }),
                ui.text(String(task.description ?? ""), { size: 12, color: "text-weak", maxLines: 3 }),
                ui.text(t("team.owner", { name: task.owner || t("team.unassigned") }), {
                  size: 11,
                  color: "text-weak",
                }),
              ]
              if (writeScopes.length > 0) {
                card.push(
                  ui.text(t("team.writeScopes", { scopes: writeScopes.join(", ") }), {
                    size: 11,
                    color: "text-weak",
                  }),
                )
              }
              if (flags.length > 0) {
                card.push(
                  ui.row(
                    { w: "full", gap: 6, align: "center" },
                    flags.map((flag) => ui.text(flag, { size: 11, color: "text-weak" })),
                  ),
                )
              }
              if (blockedBy.length > 0) {
                card.push(ui.text(t("team.blocked", { ids: blockedBy.join(", ") }), { size: 11, color: "text-weak" }))
              }
              if (evidence.length > 0) {
                card.push(ui.text(t("team.evidence", { items: evidence.join(", ") }), { size: 11, color: "text-weak" }))
              }
              statusChildren.push(ui.col({ key: task.id, w: "full", gap: 6, pad: 10, fill: "surface-1" }, card))
            }
            children.push(ui.col({ w: "full", gap: 6 }, statusChildren))
          }
        }
        if (typeof board.total === "number" && board.total > tasks.length) {
          children.push(
            ui.text(t("team.truncated", { shown: tasks.length, total: board.total }), {
              size: 11,
              color: "text-weak",
            }),
          )
        }
        if (members.length > 0) {
          const memberHeader = [
            ui.text(t("team.membersTitle", { count: members.length }), { weight: "semibold", size: 12 }),
          ]
          if (workingCount > 0) {
            memberHeader.push(ui.spacer())
            memberHeader.push(
              ui.text(t("team.workingAgents", { count: workingCount }), { size: 11, color: "text-weak" }),
            )
          }
          const columnHeader = ui.row({ w: "full", gap: 8, align: "center" }, [
            ui.text(t("team.members.mark"), { w: 42, size: 11, color: "text-weak", maxLines: 1 }),
            ui.text(t("team.members.name"), { grow: 1, shrink: true, maxLines: 1, size: 11, color: "text-weak" }),
            ui.text(t("team.members.lastMessage"), { w: 108, size: 11, color: "text-weak", maxLines: 1 }),
            ui.text(t("team.members.status"), { w: 70, size: 11, color: "text-weak", maxLines: 1 }),
          ])
          const memberRows = sortedMembers.map((member) => {
            const active = member.active === true
            return ui.row(
              {
                key: member.sessionID || member.name,
                w: "full",
                gap: 8,
                align: "center",
                pad: 6,
                role: "button",
                label: member.name,
                help: t("team.memberOpen", { name: member.name }),
                onPress: view.Handler(() => openSession(member.sessionID)),
              },
              [
                ui.text(active ? "●" : "○", {
                  w: 42,
                  size: 11,
                  color: active ? "accent" : "text-weak",
                  maxLines: 1,
                }),
                ui.text(member.name, {
                  size: 12,
                  grow: 1,
                  shrink: true,
                  maxLines: 1,
                  ...(active ? { weight: "semibold" } : {}),
                }),
                ui.text(formatStamp(member.lastActiveAt), { w: 108, size: 11, color: "text-weak", maxLines: 1 }),
                ui.text(active ? t("team.memberWorking") : t("team.memberIdle"), {
                  w: 70,
                  size: 11,
                  color: active ? "accent" : "text-weak",
                  maxLines: 1,
                }),
              ],
            )
          })
          children.push(
            ui.col({ w: "full", gap: 6, pad: 10, fill: "surface-1" }, [
              ui.row({ w: "full", gap: 6, align: "center" }, memberHeader),
              ui.divider({ w: "full" }),
              columnHeader,
              ui.divider({ w: "full" }),
              ...memberRows,
            ]),
          )
        }
        children.push(ui.row({ w: "full", gap: 6, align: "center" }, [ui.spacer(), refreshButton()]))
        return shell(children)
      })
    },
  })

  if (I18n?.Changed && typeof I18n.Changed.Connect === "function") {
    I18n.Changed.Connect(() => {
      changed.Fire()
      if (setting && typeof setting.Refresh === "function") {
        setting.Refresh()
      }
      if (panel && typeof panel.Refresh === "function") {
        panel.Refresh()
      }
    })
  }
})
