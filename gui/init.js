/**
 * Desktop GUI part of opencode-orchestrator-uni.
 *
 * Adds a composer pill and a Settings › Plugins row that read and switch the
 * server plugin's mode through its RPC (`orchestrator.uni.getMode` / `setMode` /
 * `resetMode`) and follow `rpc.orchestrator.uni.changed` events, plus a
 * read-only Team tasks panel that reads `orchestrator.uni.getTeam` and follows
 * `rpc.orchestrator.uni.teamChanged`. The mode is persisted by the server
 * plugin per session root; this window keeps only a per-session read-through
 * cache and never stores a second copy of the state.
 */
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const RPC_ID = "orchestrator.uni"
const MODES = ["light", "team", "full"]
/** Bound for one `Server.RpcAsync` call; a hung host RPC must not wedge loading/busy. */
const RPC_TIMEOUT_MS = 10000
/** Collapsed preview length for the Team panel task and member lists. */
const LIST_PREVIEW_LIMIT = 10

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
 * @returns {{ mode: "light" | "team" | "full"; source: "config" | "stored"; configuredMode: "light" | "team" | "full"; rootID: string | undefined } | undefined}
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
    rootID: typeof state.rootID === "string" && state.rootID !== "" ? state.rootID : undefined,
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
  const Popover = (() => {
    try {
      return ctx.GetService("Popover")
    } catch {
      return undefined
    }
  })()
  const changed = ctx.CreateSignal()
  /** Per-panel/session/list expanded state; in-memory only, never persisted. */
  const expandedLists = new Set()
  /** Per-panel/session selected Team task id for the detail view; in-memory only, never persisted. */
  const selectedTasks = new Map()

  /** @param {string} key */
  function toggleList(key) {
    if (expandedLists.has(key)) {
      expandedLists.delete(key)
    } else {
      expandedLists.add(key)
    }
    changed.Fire()
  }

  /** @param {string} key @param {unknown} taskId */
  function selectTask(key, taskId) {
    selectedTasks.set(key, taskId)
    changed.Fire()
  }

  /** @param {string} key */
  function clearTaskSelection(key) {
    selectedTasks.delete(key)
    changed.Fire()
  }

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

  /** Dismiss the composer pill popover through the host service; fail-open. */
  function closePopover() {
    try {
      if (typeof Popover?.Close === "function") {
        Popover.Close()
      }
    } catch {
      // Dismissal is best-effort: a host without Popover closes the menu itself.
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
   *   directory: string;
   *   state: { mode: "light" | "team" | "full"; source: "config" | "stored"; configuredMode: "light" | "team" | "full"; rootID: string | undefined } | null;
   *   error: string | null;
   *   loaded: boolean;
   *   loading: boolean;
   *   busy: boolean;
   *   pending: boolean;
   *   request: number;
   * }} SessionModeEntry
   */
  /** @type {Map<string, SessionModeEntry>} */
  const sessions = new Map()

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

  /** @param {string} sessionId @param {string} directory @returns {SessionModeEntry} */
  function entryFor(sessionId, directory) {
    let entry = sessions.get(sessionId)
    if (!entry) {
      entry = {
        directory: directory || "",
        state: null,
        error: null,
        loaded: false,
        loading: false,
        busy: false,
        pending: false,
        request: 0,
      }
      sessions.set(sessionId, entry)
    } else if (directory) {
      entry.directory = directory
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

  /** @param {string} [sessionId] */
  function activeSessionId(sessionId) {
    if (typeof sessionId === "string" && sessionId !== "") {
      return sessionId
    }
    const routed = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : undefined
    if (routed && typeof routed.id === "string" && routed.id !== "") {
      return routed.id
    }
    return undefined
  }

  /** @param {string | undefined} directory @param {string | undefined} [sessionId] */
  function activeDirectory(directory, sessionId) {
    if (typeof directory === "string" && directory !== "") {
      return directory
    }
    const routed = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : undefined
    if (routed && typeof routed.directory === "string" && routed.directory !== "") {
      if (!sessionId || routed.id === sessionId) {
        return routed.directory
      }
    }
    const composerDirectory = Composer && typeof Composer.Directory === "function" ? Composer.Directory() : undefined
    return typeof composerDirectory === "string" && composerDirectory !== "" ? composerDirectory : undefined
  }

  /**
   * @param {string} sessionId
   * @param {string} directory
   * @param {boolean} [force]
   */
  function loadMode(sessionId, directory, force) {
    if (!sessionId || !directory) {
      return
    }
    const entry = entryFor(sessionId, directory)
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
        const res = await rpcCall("getMode", { sessionID: sessionId }, directory)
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
            loadMode(sessionId, entry.directory, true)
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
   * @param {string} sessionId
   * @param {string} directory
   * @param {"setMode" | "resetMode"} method
   * @param {Record<string, unknown>} input
   */
  function applyMode(sessionId, directory, method, input) {
    if (!sessionId || !directory) {
      return
    }
    const entry = entryFor(sessionId, directory)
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
        const res = await rpcCall(method, { ...input, sessionID: sessionId }, directory)
        const next = res?.ok ? parseModeState(res.json) : undefined
        if (attempt === entry.request) {
          if (next) {
            entry.state = next
            entry.error = null
            entry.loaded = true
            if (teamBoards.has(sessionId)) {
              loadTeam(sessionId, entry.directory || directory, true)
            }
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
          loadMode(sessionId, entry.directory || directory, true)
        }
      }
    })
  }

  // Server-pushed switches (another window, /uni in the CLI, an RPC client)
  // update the cache entry of the event's session; when the state carries the
  // owning `rootID`, other cached sessions of the same root are updated too
  // (a switch in a child changes the root and its siblings). Every updated
  // entry invalidates in-flight getMode/setMode responses (`request += 1`,
  // `loading`/`pending` reset) so an older RPC answer cannot overwrite the
  // event; `busy` stays until an active setMode settles in its own finally.
  const modeEvents = Server.OnEvent("rpc.orchestrator.uni.changed")
  if (modeEvents && typeof modeEvents.Connect === "function") {
    modeEvents.Connect((event) => {
      if (!event) {
        return
      }
      const directory = eventDirectory(event)
      const next = parseModeState(event.data)
      const sessionId =
        event.data && typeof event.data.sessionID === "string" && event.data.sessionID !== ""
          ? event.data.sessionID
          : undefined
      if (!sessionId) {
        return
      }
      const entry = entryFor(sessionId, directory || "")
      let fire = false
      if (next) {
        const apply = (target) => {
          target.request += 1
          target.loading = false
          target.pending = false
          target.state = { ...next }
          target.error = null
          target.loaded = true
        }
        apply(entry)
        if (next.rootID) {
          for (const [cachedId, cached] of sessions) {
            if (cachedId === sessionId) {
              continue
            }
            if (cached.state && cached.state.rootID === next.rootID) {
              apply(cached)
            }
          }
        }
        fire = true
      }
      // Team availability follows this session's root mode (light ↔ team/full):
      // reload every already-loaded Team board of the same root (the event's
      // session, plus cached root/sibling boards when rootID is known). Boards
      // of other roots and never-loaded sessions are left alone.
      const rootID = next && next.rootID ? next.rootID : sessionId
      for (const [boardSessionId, boardEntry] of teamBoards) {
        const belongs =
          boardSessionId === sessionId ||
          (boardEntry.board && boardEntry.board.root === rootID) ||
          (sessions.get(boardSessionId)?.state?.rootID === next?.rootID && next?.rootID !== undefined)
        if (!belongs) {
          continue
        }
        loadTeam(boardSessionId, boardEntry.directory || entry.directory || directory || "", true)
        fire = true
      }
      if (fire) {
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
      const sessionId = activeSessionId(session && session.id)
      const directory =
        session && typeof session.directory === "string" && session.directory !== ""
          ? session.directory
          : activeDirectory(undefined, sessionId)
      if (sessionId && directory) {
        loadMode(sessionId, directory)
      }
      changed.Fire()
    })
  }
  const initialRouted = Sessions && typeof Sessions.Routed === "function" ? Sessions.Routed() : undefined
  const initialSessionId = activeSessionId(initialRouted && initialRouted.id)
  if (
    initialSessionId &&
    initialRouted &&
    typeof initialRouted.directory === "string" &&
    initialRouted.directory !== ""
  ) {
    loadMode(initialSessionId, initialRouted.directory)
  }
  if (Server.Connected && typeof Server.Connected.Connect === "function") {
    Server.Connected.Connect((connected) => {
      if (connected === false) {
        return
      }
      for (const [sessionId, entry] of sessions) {
        loadMode(sessionId, entry.directory, true)
      }
      changed.Fire()
    })
  }
  // The server plugin is loaded lazily on the first prompt of a location;
  // after a prompt, re-read the cached sessions once.
  if (Composer?.Submitted && typeof Composer.Submitted.Connect === "function") {
    Composer.Submitted.Connect(() => {
      spawn(async () => {
        if (typeof task !== "undefined" && task && typeof task.wait === "function") {
          await task.wait(0.5)
        } else {
          await new Promise((resolve) => setTimeout(resolve, 500))
        }
        for (const [sessionId, entry] of sessions) {
          loadMode(sessionId, entry.directory, true)
        }
      })
    })
  }

  /**
   * Mode menu entries shared by the pill's `rows` fallback and `renderMenu`
   * content so both views never diverge.
   * @param {string} sessionId
   * @param {string} directory
   * @param {{ mode: string; source: string; configuredMode: string }} state
   */
  function menuEntries(sessionId, directory, state) {
    const entries = MODES.map((mode) => ({
      id: mode,
      label: t(`mode.${mode}`),
      detail: t(`mode.${mode}.detail`),
      selected: mode === state.mode,
      run: () => {
        const entry = entryFor(sessionId, directory)
        if (entry.state && entry.state.mode !== mode) {
          applyMode(sessionId, directory, "setMode", { mode })
        }
      },
    }))
    if (state.source === "stored") {
      entries.push({
        id: "reset",
        label: t("menu.reset", { mode: state.configuredMode }),
        detail: t("menu.resetDetail"),
        selected: false,
        run: () => {
          applyMode(sessionId, directory, "resetMode", {})
        },
      })
    }
    return entries
  }

  ctx.AddComposerPill({
    id: "uni",
    order: 10,
    show: (props) => {
      const sessionId = activeSessionId(props && props.sessionId)
      if (!sessionId) {
        return null
      }
      const directory = activeDirectory(props && props.directory, sessionId) || sessions.get(sessionId)?.directory
      if (!directory) {
        return null
      }
      const entry = entryFor(sessionId, directory)
      if (!entry.loaded && !entry.loading && !entry.state) {
        loadMode(sessionId, directory)
      }
      if (!entry.state) {
        return null
      }
      const state = entry.state
      const rows = menuEntries(sessionId, directory, state).map((item) => ({
        id: item.id,
        label: item.label,
        detail: item.detail,
        ...(item.selected ? { icon: "circle-check", tone: "success" } : {}),
        run: item.run,
      }))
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
    renderMenu: (view, props) => {
      const sessionId = activeSessionId(props && props.sessionId)
      if (!sessionId) {
        return null
      }
      const directory = activeDirectory(props && props.directory, sessionId) || sessions.get(sessionId)?.directory
      if (!directory) {
        return null
      }
      const entry = entryFor(sessionId, directory)
      if (!entry.loaded && !entry.loading && !entry.state) {
        loadMode(sessionId, directory)
      }
      if (!entry.state) {
        return null
      }
      const state = entry.state
      return view.Memo(
        `uni-menu-${sessionId}`,
        `${changed.Version()}:${state.mode}:${state.source}:${state.configuredMode}`,
        () => {
          const rows = []
          for (const item of menuEntries(sessionId, directory, state)) {
            if (item.id === "reset") {
              rows.push(ui.divider({ w: "full" }))
            }
            rows.push(
              ui.row(
                {
                  key: item.id,
                  w: "full",
                  gap: 8,
                  align: "center",
                  pad: 6,
                  role: "button",
                  label: item.label,
                  help: item.detail,
                  onPress: view.Handler(() => {
                    closePopover()
                    item.run()
                  }),
                },
                [
                  ui.text(item.selected ? "✓" : " ", {
                    w: 16,
                    size: 12,
                    maxLines: 1,
                    color: item.selected ? "status-success" : "text-weaker",
                    ...(item.selected ? { weight: "semibold" } : {}),
                  }),
                  ui.col({ grow: 1, shrink: true, minW: 0, gap: 2 }, [
                    ui.text(item.label, {
                      size: 12,
                      wrap: true,
                      ...(item.selected ? { weight: "semibold" } : {}),
                    }),
                    ui.text(item.detail, { size: 11, color: "text-weak", wrap: true }),
                  ]),
                ],
              ),
            )
          }
          return ui.col({ key: "uni-menu", w: "full", gap: 4, pt: 4, px: 8, pb: 8 }, rows)
        },
      )
    },
  })

  const setting = ctx.AddSetting({
    id: "mode",
    title: t("settings.title"),
    description: t("settings.description"),
    keywords: "mode light team full ensemble uni orchestrator",
    render: (view) => {
      const sessionId = activeSessionId()
      const directory = activeDirectory(undefined, sessionId)
      return view.Memo("uni-settings", `${sessionId || ""}:${changed.Version()}`, () => {
        if (!sessionId || !directory) {
          return ui.text(t("settings.noWorkspace"), { color: "text-weak", size: 12 })
        }
        const entry = entryFor(sessionId, directory)
        if (!entry.loaded && !entry.loading && !entry.state) {
          loadMode(sessionId, directory)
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
                applyMode(sessionId, directory, "setMode", { mode: next })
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
                applyMode(sessionId, directory, "resetMode", {})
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
      const sessionId = activeSessionId(props && props.sessionId) || ""
      const directory =
        (props && typeof props.directory === "string" && props.directory !== "" ? props.directory : "") ||
        activeDirectory(undefined, sessionId) ||
        ""
      const shell = (children) => ui.col({ w: "full", h: "full", scrollY: true, px: 14, py: 12, gap: 12 }, children)
      const stateCard = (children) =>
        ui.col({ w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" }, children)
      const loadingCard = () =>
        stateCard([
          ui.box({ w: "full", pad: 14, radius: 8, fill: "surface-2", align: "center" }, [
            ui.text(t("team.loading"), { color: "text-weak", size: 12 }),
          ]),
        ])
      const statusColor = {
        in_progress: "accent",
        pending: "status-warning",
        completed: "status-success",
        deleted: "surface-4",
      }
      const statusTone = { in_progress: "accent", pending: "warning", completed: "success" }
      return view.Memo("uni-team", `${sessionId}:${changed.Version()}`, () => {
        if (!sessionId || !directory) {
          return shell([loadingCard()])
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
          return shell([loadingCard()])
        }
        if (!entry.board) {
          return shell([
            stateCard([
              ui.text(entry.error || t("error.teamUnavailable"), { color: "status-danger", size: 12 }),
              ui.row({ w: "full", gap: 8, align: "center" }, [ui.spacer(), refreshButton()]),
            ]),
          ])
        }
        const cachedError = entry.error
          ? [
              ui.box({ w: "full", pad: 8, radius: 8, fill: "status-danger-bg" }, [
                ui.text(entry.error, { color: "status-danger", size: 11 }),
              ]),
            ]
          : []
        const board = entry.board
        if (board.available === false) {
          return shell([
            stateCard([
              ...cachedError,
              ui.text(t("team.unavailable"), { color: "text-weak", size: 12 }),
              ui.row({ w: "full", gap: 8, align: "center" }, [ui.spacer(), refreshButton()]),
            ]),
          ])
        }
        if (board.enabled === false) {
          return shell([
            stateCard([
              ...cachedError,
              ui.text(t("team.disabled"), { color: "text-weak", size: 12 }),
              ui.row({ w: "full", gap: 8, align: "center" }, [ui.spacer(), refreshButton()]),
            ]),
          ])
        }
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
        const metric = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0)
        const statusPriority = { in_progress: 0, pending: 1, completed: 2, deleted: 3 }
        const tasks = Array.isArray(board.tasks)
          ? board.tasks.filter((task) => task && typeof task === "object" && Object.hasOwn(statusPriority, task.status))
          : []
        const sortedTasks = tasks
          .map((task, index) => ({ task, index }))
          .sort(
            (left, right) =>
              statusPriority[left.task.status] - statusPriority[right.task.status] || left.index - right.index,
          )
          .map((entry) => entry.task)
        const rawCounts = board.counts && typeof board.counts === "object" ? board.counts : {}
        const countOf = (status) => {
          const value = rawCounts[status]
          if (typeof value === "number" && Number.isFinite(value)) {
            return Math.max(0, value)
          }
          return tasks.filter((task) => task.status === status).length
        }
        const pendingCount = countOf("pending")
        const inProgressCount = countOf("in_progress")
        const completedCount = countOf("completed")
        const deletedCount = countOf("deleted")
        const taskCount = typeof board.total === "number" ? board.total : tasks.length
        const percent = taskCount > 0 ? Math.min(100, Math.max(0, Math.round((completedCount / taskCount) * 100))) : 0
        const taskFields = (task) => {
          const blockedBy = Array.isArray(task.blockedBy) ? task.blockedBy : []
          const evidence = Array.isArray(task.evidence) ? task.evidence : []
          const writeScopes = Array.isArray(task.writeScopes)
            ? task.writeScopes.filter((scope) => typeof scope === "string" && scope !== "")
            : []
          const flags = []
          if (task.ready === true) flags.push(t("team.ready"))
          if (task.leaseExpired === true) flags.push(t("team.leaseExpired"))
          if (task.evidenceRequired === true) flags.push(t("team.evidenceRequired"))
          const description = String(task.description ?? "")
          return { blockedBy, evidence, writeScopes, flags, description }
        }
        const taskHelp = (task) => {
          const { blockedBy, evidence, writeScopes, flags, description } = taskFields(task)
          const lines = []
          if (description !== "") lines.push(description)
          lines.push(t("team.owner", { name: task.owner || t("team.unassigned") }))
          lines.push(t("team.revision", { revision: task.revision }))
          if (writeScopes.length > 0) lines.push(t("team.writeScopes", { scopes: writeScopes.join(", ") }))
          if (flags.length > 0) lines.push(flags.join("; "))
          if (blockedBy.length > 0) lines.push(t("team.blocked", { ids: blockedBy.join(", ") }))
          if (evidence.length > 0) lines.push(t("team.evidence", { items: evidence.join(", ") }))
          return lines.join("\n")
        }
        const selectionKey = `${directory}:${sessionId}`
        const selectedTaskId = selectedTasks.get(selectionKey)
        const selectedTask = selectedTaskId ? sortedTasks.find((task) => task.id === selectedTaskId) : undefined
        if (selectedTaskId !== undefined && selectedTask === undefined) {
          selectedTasks.delete(selectionKey)
        }
        const taskListKey = `${directory}:${sessionId}:tasks`
        const tasksExpanded = expandedLists.has(taskListKey)
        const visibleTasks = tasksExpanded ? sortedTasks : sortedTasks.slice(0, LIST_PREVIEW_LIMIT)
        const legendItem = (label, count, fill) =>
          ui.row({ gap: 4, align: "center" }, [
            ui.box({ w: 6, h: 6, radius: 3, fill, shrink: false }),
            ui.text(label, { size: 10, color: "text-weak", maxLines: 1 }),
            ui.text(String(count), { size: 10, color: "text-weak", maxLines: 1 }),
          ])
        const segments = []
        const pushSegment = (count, fill) => {
          if (count > 0) {
            segments.push(ui.box({ grow: count, h: 6, radius: 3, fill }))
          }
        }
        pushSegment(completedCount, "status-success")
        pushSegment(inProgressCount, "accent")
        pushSegment(pendingCount, "status-warning")
        pushSegment(deletedCount, "surface-4")
        if (segments.length === 0) {
          segments.push(ui.box({ grow: 1, h: 6, radius: 3, fill: "surface-3" }))
        }
        const legend = [
          legendItem(t("team.status.completed"), completedCount, "status-success"),
          legendItem(t("team.status.in_progress"), inProgressCount, "accent"),
          legendItem(t("team.status.pending"), pendingCount, "status-warning"),
        ]
        if (deletedCount > 0) {
          legend.push(legendItem(t("team.status.deleted"), deletedCount, "surface-4"))
        }
        const heroCard = ui.col({ w: "full", gap: 10, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" }, [
          ui.row({ w: "full", gap: 10, align: "center" }, [
            ui.text(`${percent}%`, { size: 24, weight: "semibold" }),
            ui.text(t("team.summary.caption", { completed: completedCount, total: taskCount }), {
              size: 11,
              color: "text-weak",
              grow: 1,
              shrink: true,
            }),
            refreshButton(),
          ]),
          ui.row({ w: "full", h: 6, gap: 2, align: "center" }, segments),
          ui.row({ w: "full", gap: 10, align: "center", wrap: true }, legend),
        ])
        const statCard = (label, value, fill) =>
          ui.col({ grow: 1, minW: 0, gap: 2, pad: 10, radius: 10, fill, border: "border-weak" }, [
            ui.text(label, { size: 11, color: "text-weak", maxLines: 1 }),
            ui.text(String(value), { size: 20, weight: "semibold" }),
          ])
        const statRowOne = ui.row({ w: "full", gap: 8 }, [
          statCard(t("team.cards.tasks"), taskCount, "accent-subtle"),
          statCard(t("team.cards.inProgress"), inProgressCount, "status-info-bg"),
          statCard(t("team.cards.pending"), pendingCount, "status-warning-bg"),
        ])
        const statRowTwo = ui.row({ w: "full", gap: 8 }, [
          statCard(t("team.cards.completed"), completedCount, "status-success-bg"),
          statCard(t("team.cards.members"), members.length, "surface-2"),
          statCard(t("team.cards.working"), workingCount, workingCount > 0 ? "status-info-bg" : "surface-2"),
        ])
        const telemetryTile = (key, value, kind) => {
          const positive = value > 0
          const tileFill =
            kind === "wakes"
              ? positive
                ? "status-info-bg"
                : "surface-2"
              : kind === "reclaims"
                ? positive
                  ? "status-warning-bg"
                  : "surface-2"
                : positive
                  ? "status-danger-bg"
                  : "surface-2"
          const dotFill =
            kind === "wakes"
              ? positive
                ? "status-info"
                : "status-success"
              : kind === "reclaims"
                ? positive
                  ? "status-warning"
                  : "status-success"
                : positive
                  ? "status-danger"
                  : "status-success"
          const tileChildren = [
            ui.row({ w: "full", gap: 6, align: "center" }, [
              ui.box({ w: 8, h: 8, radius: 4, fill: dotFill, shrink: false }),
              ui.text(t(`team.telemetry.${key}`), {
                size: 11,
                color: "text-weak",
                grow: 1,
                shrink: true,
                maxLines: 1,
              }),
            ]),
            ui.text(String(value), { size: 20, weight: "semibold" }),
          ]
          if (kind === "wakes") {
            const rate = telemetry.duplicateWakeRate
            if (typeof rate === "number" && Number.isFinite(rate) && (positive || rate > 0)) {
              tileChildren.push(
                ui.text(t("team.telemetry.duplicateRate", { percent: Math.round(rate * 100) }), {
                  size: 10,
                  color: "text-weak",
                  maxLines: 1,
                }),
              )
            }
          }
          return ui.col(
            { grow: 1, minW: 0, gap: 4, pad: 10, radius: 10, fill: tileFill, border: "border-weak" },
            tileChildren,
          )
        }
        const coordinationCard = ui.col(
          { w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
          [
            ui.text(t("team.coordination"), { weight: "semibold", size: 13 }),
            ui.row({ w: "full", gap: 8 }, [
              telemetryTile("collisions", metric(telemetry.claimCollisions), "collisions"),
              telemetryTile("reclaims", metric(telemetry.staleLeaseReclaims), "reclaims"),
            ]),
            ui.row({ w: "full", gap: 8 }, [
              telemetryTile("wakes", metric(telemetry.wakes), "wakes"),
              telemetryTile("duplicates", metric(telemetry.duplicateWakes), "duplicates"),
            ]),
          ],
        )
        let taskChildren
        if (selectedTask) {
          const task = selectedTask
          const { blockedBy, evidence, writeScopes, flags, description } = taskFields(task)
          const metaCard = (text, fill) =>
            ui.col({ grow: 1, minW: 0, gap: 2, pad: 8, radius: 8, fill }, [ui.text(text, { size: 11, maxLines: 2 })])
          const chip = (text, fill) =>
            ui.box({ pad: 6, radius: 6, fill }, [ui.text(text, { mono: true, size: 11, maxLines: 1 })])
          const sections = []
          if (blockedBy.length > 0) {
            sections.push(
              ui.col({ w: "full", gap: 4 }, [
                ui.text(t("team.section.blockedBy"), { size: 11, color: "text-weak" }),
                ui.row(
                  { w: "full", gap: 6, wrap: true },
                  blockedBy.map((id) => chip(id, "status-warning-bg")),
                ),
              ]),
            )
          }
          if (writeScopes.length > 0) {
            sections.push(
              ui.col({ w: "full", gap: 4 }, [
                ui.text(t("team.section.writeScopes"), { size: 11, color: "text-weak" }),
                ui.row(
                  { w: "full", gap: 6, wrap: true },
                  writeScopes.map((scope) => chip(scope, "surface-2")),
                ),
              ]),
            )
          }
          if (evidence.length > 0) {
            sections.push(
              ui.col({ w: "full", gap: 4 }, [
                ui.text(t("team.section.evidence"), { size: 11, color: "text-weak" }),
                ui.row(
                  { w: "full", gap: 6, wrap: true },
                  evidence.map((item) => chip(item, "status-success-bg")),
                ),
              ]),
            )
          }
          taskChildren = [
            ui.row({ w: "full", gap: 8, align: "center" }, [
              ui.button({
                text: t("team.task.back"),
                variant: "ghost",
                size: "small",
                onPress: view.Handler(() => clearTaskSelection(selectionKey)),
              }),
              ui.spacer(),
              ...(task.status === "deleted"
                ? [ui.text(t("team.status.deleted"), { size: 11, color: "text-weaker" })]
                : [ui.pill({ text: t(`team.status.${task.status}`), tone: statusTone[task.status], px: 6, py: 2 })]),
              ui.text(String(task.id ?? ""), { mono: true, size: 11, color: "text-weak" }),
            ]),
            ui.text(t("team.task.title", { id: task.id }), { weight: "semibold", size: 13 }),
            ui.divider({ w: "full" }),
            ui.text(String(task.subject ?? ""), { size: 14, weight: "semibold" }),
            ui.col({ w: "full", gap: 4 }, [
              ui.text(t("team.task.description"), { size: 11, color: "text-weak" }),
              ui.box({ w: "full", maxH: 260, scrollY: true, fill: "surface-2", radius: 8, pad: 10 }, [
                ui.text(description !== "" ? description : "—", { size: 12, selectable: true }),
              ]),
            ]),
            ui.row({ w: "full", gap: 8 }, [
              metaCard(t("team.owner", { name: task.owner || t("team.unassigned") }), "surface-2"),
              metaCard(t("team.revision", { revision: task.revision }), "surface-2"),
            ]),
            ui.row({ w: "full", gap: 8 }, [
              metaCard(t("team.task.updated", { time: formatStamp(task.updatedAt) }), "surface-2"),
              metaCard(flags.length > 0 ? flags.join("; ") : "—", flags.length > 0 ? "status-warning-bg" : "surface-2"),
            ]),
            ...sections,
          ]
        } else {
          const taskHeader = ui.row({ w: "full", gap: 6, align: "center" }, [
            ui.text(t("team.tasksTitle", { count: taskCount }), { weight: "semibold", size: 13 }),
            ui.spacer(),
            ...(inProgressCount > 0
              ? [ui.pill({ text: `${t("team.cards.inProgress")} ${inProgressCount}`, tone: "accent", px: 6, py: 2 })]
              : []),
          ])
          taskChildren = [taskHeader, ui.divider({ w: "full" })]
          if (sortedTasks.length === 0) {
            taskChildren.push(
              ui.box({ w: "full", pad: 14, radius: 8, fill: "surface-2", align: "center" }, [
                ui.text(t("team.tasksEmpty"), { size: 12, color: "text-weak" }),
              ]),
            )
          } else {
            for (const task of visibleTasks) {
              const active = task.status === "in_progress"
              const rowChildren = [
                ui.box({ w: 6, h: 6, radius: 3, fill: statusColor[task.status], shrink: false }),
                ui.text(String(task.id ?? ""), { mono: true, size: 11, w: 54, maxLines: 1, color: "text-weak" }),
                ui.text(String(task.subject ?? ""), {
                  size: 12,
                  grow: 1,
                  shrink: true,
                  maxLines: 1,
                  ...(active ? { weight: "semibold" } : {}),
                }),
                ui.text(String(task.owner || t("team.unassigned")), {
                  size: 11,
                  w: 76,
                  maxLines: 1,
                  color: "text-weak",
                }),
              ]
              if (task.status === "deleted") {
                rowChildren.push(ui.text(t("team.status.deleted"), { size: 11, color: "text-weaker", maxLines: 1 }))
              } else {
                rowChildren.push(
                  ui.pill({
                    text: t(`team.status.${task.status}`),
                    tone: statusTone[task.status],
                    px: 6,
                    py: 2,
                  }),
                )
              }
              taskChildren.push(
                ui.row(
                  {
                    key: task.id,
                    w: "full",
                    gap: 6,
                    align: "center",
                    pad: 8,
                    radius: 8,
                    fill: active ? "accent-subtle" : "surface-2",
                    role: "button",
                    label: String(task.subject ?? ""),
                    help: taskHelp(task),
                    onPress: view.Handler(() => selectTask(selectionKey, task.id)),
                  },
                  rowChildren,
                ),
              )
            }
            if (sortedTasks.length > LIST_PREVIEW_LIMIT) {
              taskChildren.push(
                ui.button({
                  text: tasksExpanded
                    ? t("team.list.collapse")
                    : t("team.list.showMore", { count: sortedTasks.length - LIST_PREVIEW_LIMIT }),
                  variant: "ghost",
                  size: "small",
                  onPress: view.Handler(() => toggleList(taskListKey)),
                }),
              )
            }
          }
        }
        const children = [...cachedError, heroCard, statRowOne, statRowTwo, coordinationCard]
        children.push(
          ui.col({ w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" }, taskChildren),
        )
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
            ui.text(t("team.membersTitle", { count: members.length }), { weight: "semibold", size: 13 }),
          ]
          if (workingCount > 0) {
            memberHeader.push(ui.spacer())
            memberHeader.push(
              ui.pill({
                text: t("team.workingAgents", { count: workingCount }),
                tone: "accent",
                px: 6,
                py: 2,
              }),
            )
          }
          const memberListKey = `${directory}:${sessionId}:members`
          const membersExpanded = expandedLists.has(memberListKey)
          const visibleMembers = membersExpanded ? sortedMembers : sortedMembers.slice(0, LIST_PREVIEW_LIMIT)
          const memberRows = visibleMembers.map((member) => {
            const active = member.active === true
            const displayName = (typeof member.title === "string" ? member.title.trim() : "") || member.name
            const subtitleParts = []
            if (typeof member.role === "string" && member.role !== "") subtitleParts.push(member.role)
            if (typeof member.agent === "string" && member.agent !== "") subtitleParts.push(member.agent)
            const nameBlock = [
              ui.text(displayName, {
                size: 12,
                maxLines: 1,
                ...(active ? { weight: "semibold" } : {}),
              }),
            ]
            if (subtitleParts.length > 0) {
              nameBlock.push(ui.text(subtitleParts.join(" · "), { size: 10, color: "text-weak", maxLines: 1 }))
            }
            const statusNode = active
              ? ui.pill({ text: t("team.memberWorking"), tone: "accent", px: 6, py: 2 })
              : ui.box({ px: 6, py: 2, radius: 10, fill: "surface-3" }, [
                  ui.text(t("team.memberIdle"), { size: 10, color: "text-weak", maxLines: 1 }),
                ])
            return ui.row(
              {
                key: member.sessionID || member.name,
                w: "full",
                gap: 8,
                align: "center",
                pad: 8,
                radius: 8,
                fill: "surface-2",
                role: "button",
                label: displayName,
                help: t("team.memberOpen", { name: displayName }),
                onPress: view.Handler(() => openSession(member.sessionID)),
              },
              [
                ui.box(
                  {
                    w: 22,
                    h: 22,
                    radius: 11,
                    fill: active ? "accent-subtle" : "surface-3",
                    center: true,
                    shrink: false,
                  },
                  [ui.box({ w: 8, h: 8, radius: 4, fill: active ? "accent" : "surface-4" })],
                ),
                ui.col({ grow: 1, shrink: true, gap: 1 }, nameBlock),
                ui.text(formatStamp(member.lastActiveAt), { w: 96, size: 10, color: "text-weak", maxLines: 1 }),
                statusNode,
              ],
            )
          })
          const memberChildren = [
            ui.row({ w: "full", gap: 6, align: "center" }, memberHeader),
            ui.divider({ w: "full" }),
            ...memberRows,
          ]
          if (sortedMembers.length > LIST_PREVIEW_LIMIT) {
            memberChildren.push(
              ui.button({
                text: membersExpanded
                  ? t("team.list.collapse")
                  : t("team.list.showMore", { count: sortedMembers.length - LIST_PREVIEW_LIMIT }),
                variant: "ghost",
                size: "small",
                onPress: view.Handler(() => toggleList(memberListKey)),
              }),
            )
          }
          children.push(
            ui.col(
              { w: "full", gap: 8, pad: 12, radius: 12, fill: "surface-1", border: "border-weak" },
              memberChildren,
            ),
          )
        }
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
