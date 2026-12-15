#!/usr/bin/env bun
/**
 * tools/live-smoke.ts — live smoke of this checkout as an OpenCode plugin.
 *
 * Boots the real `opencode` CLI (v2) in a throwaway project whose `opencode.json`
 * points at this repository via a `file://` URL in `"mode": "full"` (so the
 * `orchestrator` agent exists), runs the `orchestrator` agent with the cheapest
 * possible prompt and requires the literal `SMOKE-OK`. The session is archived
 * (`--archived`) and the temp project is removed, so the shared session store
 * is not polluted.
 *
 * Exit codes: 0 = OK, 1 = FAIL, 2 = SKIP (no `opencode` binary found — an
 * explicit skip, not a success).
 *
 * Usage:
 *   bun tools/live-smoke.ts [--model <provider/model>] [--keep]
 *
 * Env:
 *   OPENCODE_BIN         explicit CLI path (e.g. an npm `.bin` shim)
 *   OPENCODE_SMOKE_MODEL default model when `--model` is absent (host default
 *                        when neither is set)
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { resolveOpencodeBin } from "./opencode-bin"

const ROOT = path.resolve(import.meta.dir, "..")
const TIMEOUT_MS = 180_000
const PROMPT = "Reply with exactly SMOKE-OK and nothing else. Do not call any tools."
const OUTPUT_TAIL_CHARS = 2000

interface Options {
  model?: string
  keep: boolean
  help: boolean
}

function usage(): void {
  console.log(
    [
      "bun tools/live-smoke.ts [options]",
      "  --model <provider/model>  модель для смоука (по умолчанию OPENCODE_SMOKE_MODEL или дефолт хоста)",
      "  --keep                    оставить временный проект для отладки",
      "  --help                    показать эту справку",
      "",
      "окружение:",
      "  OPENCODE_BIN              путь к бинарю opencode",
      "  OPENCODE_SMOKE_MODEL      модель по умолчанию, если --model не задан",
      "",
      "коды выхода: 0 = OK, 1 = FAIL, 2 = SKIP (opencode не найден)",
    ].join("\n"),
  )
}

function parseArgs(argv: string[]): Options {
  const options: Options = { keep: false, help: false }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`live-smoke: ${arg} требует значение`)
        usage()
        process.exit(2)
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--model": {
        const value = next()
        if (!value.trim()) {
          console.error("live-smoke: --model ожидает непустое <provider/model>")
          process.exit(2)
        }
        options.model = value
        break
      }
      case "--keep":
        options.keep = true
        break
      case "--help":
      case "-h":
        options.help = true
        break
      default:
        console.error(`live-smoke: неизвестный аргумент "${arg}"`)
        usage()
        process.exit(2)
    }
  }
  return options
}

function tail(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length <= OUTPUT_TAIL_CHARS) return trimmed
  return `…${trimmed.slice(-OUTPUT_TAIL_CHARS)}`
}

function printTail(stdout: string, stderr: string): void {
  if (stdout.trim()) console.error(`--- stdout (tail) ---\n${tail(stdout)}`)
  if (stderr.trim()) console.error(`--- stderr (tail) ---\n${tail(stderr)}`)
}

interface SmokeEvents {
  text: string
  sessionID: string | null
  errors: string[]
}

/** Parse the `--format json` NDJSON stream: final text, session id, agent errors. */
function parseEvents(stdout: string): SmokeEvents {
  let sessionID: string | null = null
  const texts: string[] = []
  const errors: string[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith("{")) continue
    let event: Record<string, unknown>
    try {
      event = JSON.parse(trimmed) as Record<string, unknown>
    } catch {
      continue
    }
    if (sessionID === null && typeof event.sessionID === "string" && event.sessionID) sessionID = event.sessionID
    if (event.type === "text") {
      const part = event.part as Record<string, unknown> | undefined
      if (part && typeof part.text === "string") texts.push(part.text)
    }
    if (event.type === "error") {
      const error = event.error as Record<string, unknown> | undefined
      errors.push(typeof error?.message === "string" ? error.message : JSON.stringify(event.error))
    }
  }
  return { text: texts.join("\n").trim(), sessionID, errors }
}

interface Killable {
  readonly pid?: number
  kill: () => void
}

/** Kill the whole process tree: on Windows `taskkill /T /F`, elsewhere `proc.kill()`. */
function killTree(proc: Killable): void {
  if (process.platform === "win32" && proc.pid !== undefined) {
    try {
      Bun.spawnSync(["taskkill", "/PID", String(proc.pid), "/T", "/F"], { stdout: "ignore", stderr: "ignore" })
      return
    } catch {
      // fall through to the direct kill
    }
  }
  try {
    proc.kill()
  } catch {
    // already exited
  }
}

interface SpawnResult {
  stdout: string
  stderr: string
  exitCode: number | null
  timedOut: boolean
}

async function runSmoke(bin: string, args: string[], cwd: string): Promise<SpawnResult> {
  const proc = Bun.spawn([bin, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    // `cwd` sets the process working directory, but OpenCode resolves the session
    // location from `PWD`; without it the agent would land in the service directory.
    // `OPENCODE_CONFIG_DIR` = the temp project, exactly as in `eval/run.ts`: the
    // project's `opencode.json` is the only config source, so the global config
    // and the published plugin cannot mix into the smoke.
    env: { ...process.env, PWD: cwd, OPENCODE_CONFIG_DIR: cwd },
  })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    killTree(proc)
  }, TIMEOUT_MS)
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout as ReadableStream).text(),
    new Response(proc.stderr as ReadableStream).text(),
  ])
  const exitCode = await proc.exited
  clearTimeout(timer)
  return { stdout, stderr, exitCode, timedOut }
}

async function main(): Promise<number> {
  const options = parseArgs(Bun.argv.slice(2))
  if (options.help) {
    usage()
    return 0
  }

  const bin = resolveOpencodeBin()
  if (bin === null) {
    console.log("live-smoke: SKIP (opencode not found)")
    return 2
  }
  const model = options.model ?? process.env.OPENCODE_SMOKE_MODEL ?? undefined

  const project = await mkdtemp(path.join(tmpdir(), "opencode-live-smoke-"))
  try {
    const config: Record<string, unknown> = {
      $schema: "https://opencode.ai/config.json",
      plugins: [{ package: pathToFileURL(ROOT).href, options: { mode: "full" } }],
    }
    if (model) config.model = model
    await writeFile(path.join(project, "opencode.json"), `${JSON.stringify(config, null, 2)}\n`, "utf8")

    console.log(`live-smoke: bin     ${bin}`)
    console.log(`live-smoke: project ${project}`)
    console.log(`live-smoke: plugin  ${pathToFileURL(ROOT).href}`)
    if (model) console.log(`live-smoke: model   ${model}`)

    const args = ["run", "--standalone", "--agent", "orchestrator", "--format", "json", "--auto", "--archived"]
    if (model) args.push("--model", model)
    args.push(PROMPT)

    const result = await runSmoke(bin, args, project)
    const parsed = parseEvents(result.stdout)

    if (result.timedOut) {
      console.error(`live-smoke: FAIL (timeout ${TIMEOUT_MS / 1000}s, exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (parsed.errors.length > 0) {
      console.error(`live-smoke: FAIL (agent error: ${parsed.errors.join(" | ").slice(0, 500)})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (result.exitCode !== 0) {
      console.error(`live-smoke: FAIL (exit=${result.exitCode ?? "?"})`)
      printTail(result.stdout, result.stderr)
      return 1
    }
    if (!parsed.text.includes("SMOKE-OK")) {
      console.error("live-smoke: FAIL (SMOKE-OK not found in the text output)")
      printTail(result.stdout, result.stderr)
      return 1
    }

    console.log(`live-smoke: OK (session ${parsed.sessionID ?? "unknown"})`)
    return 0
  } catch (error) {
    console.error(`live-smoke: FAIL (${(error as Error).message})`)
    return 1
  } finally {
    if (options.keep) {
      console.log(`live-smoke: kept ${project}`)
    } else {
      await rm(project, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}

process.exit(await main())
