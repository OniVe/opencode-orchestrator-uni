/**
 * fake-opencode-server — a minimal `opencode serve` stand-in for the
 * live-compaction-smoke tests. It implements just enough of the v2 HTTP API to
 * drive the script without a model or a real CLI: session create, prompt, wait,
 * compact, context (with the handoff sentinel read from the temp project) and
 * DELETE. Environment knobs let a test force a wrong seed reply or a failing
 * session delete.
 *
 * It prints the same banner lines as the real server (`server listening on …`,
 * `server password …`), so the script's parsing/redaction paths are exercised.
 */
import { readFile } from "node:fs/promises"
import path from "node:path"

const args = process.argv.slice(2)
const portIndex = args.indexOf("--port")
const port = portIndex >= 0 ? Number(args[portIndex + 1]) : 0
const seedReply = process.env.FAKE_SEED_REPLY ?? "SEED-OK"
const continueReply = process.env.FAKE_CONT_REPLY ?? "CONT-OK"
const deleteStatus = Number(process.env.FAKE_DELETE_STATUS ?? "204")
const exitAfterDelete = process.env.FAKE_EXIT_AFTER_DELETE === "1"
const bannerPassword = process.env.FAKE_BANNER_PASSWORD ?? "Abc-12345"
const noBanner = process.env.FAKE_NO_BANNER === "1"
const requireAuth = process.env.FAKE_REQUIRE_AUTH === "1"
const authPassword = process.env.FAKE_AUTH_PASSWORD ?? bannerPassword
const proseBefore = process.env.FAKE_PROSE_BEFORE === "1"
const proseAfter = process.env.FAKE_PROSE_AFTER === "1"
const proseOnly = process.env.FAKE_PROSE_ONLY === "1"
const prose = "server password authentication-failed"
const expectedAuth = `Basic ${Buffer.from(`opencode:${authPassword}`).toString("base64")}`
const sessionID = "ses_fake"
const prompts: string[] = []

function json(body: unknown): Response {
  return Response.json(body)
}

function text(body: string, status: number): Response {
  return new Response(body, { status })
}

const server = Bun.serve({
  hostname: "127.0.0.1",
  port,
  async fetch(request) {
    const url = new URL(request.url)
    const protectedPath =
      url.pathname === "/api/info" ||
      url.pathname.startsWith("/api/session") ||
      url.pathname.startsWith("/api/experimental/session")
    if (requireAuth && protectedPath && request.headers.get("authorization") !== expectedAuth) {
      return text("unauthorized", 401)
    }
    if (url.pathname === "/api/info") return json({ version: "fake-2.5.1" })
    if (url.pathname === "/api/session" && request.method === "POST") {
      return json({ data: { id: sessionID } })
    }
    if (url.pathname === `/api/session/${sessionID}/prompt` && request.method === "POST") {
      const body = (await request.json()) as { text?: unknown }
      prompts.push(typeof body.text === "string" ? body.text : "")
      return json({ data: {} })
    }
    if (url.pathname === `/api/experimental/session/${sessionID}/wait`) {
      return new Response(null, { status: 204 })
    }
    if (url.pathname === `/api/session/${sessionID}/compact`) return json({ data: {} })
    if (url.pathname === `/api/session/${sessionID}/context` && request.method === "GET") {
      const messages: Record<string, unknown>[] = []
      for (const [index, prompt] of prompts.entries()) {
        const reply = prompt.includes("SEED") ? seedReply : prompt.includes("CONT") ? continueReply : "?"
        messages.push({
          id: `msg_${index}`,
          type: "assistant",
          time: { created: Date.now() },
          agent: "build",
          model: {},
          content: [{ type: "text", text: reply }],
        })
      }
      try {
        const handoff = await readFile(path.join(process.cwd(), "docs", "planning", "handoff-live.md"), "utf8")
        const sentinel = /Sentinel: (\S+)/.exec(handoff)?.[1] ?? ""
        messages.push({
          id: "msg_compaction",
          type: "compaction",
          status: "completed",
          reason: "manual",
          time: { created: Date.now() },
          summary: `Handoff checkpoint (verbatim): docs/planning/handoff-live.md\n\n${sentinel}`,
          metadata: { source: "orch_uni.handoff" },
        })
      } catch {
        // The seed context runs before the checkpoint exists.
      }
      return json({ data: messages })
    }
    if (url.pathname === `/api/session/${sessionID}` && request.method === "DELETE") {
      if (deleteStatus >= 200 && deleteStatus < 300) {
        if (exitAfterDelete) {
          // Mimic the real server shutting down right after acknowledging the
          // delete; the response is flushed before the process exits.
          setTimeout(() => {
            server.stop(true)
            process.exit(0)
          }, 0)
        }
        return new Response(null, { status: deleteStatus })
      }
      return text("fake delete failure", deleteStatus)
    }
    return text("not found", 404)
  },
})

if (process.env.FAKE_PID_FILE) await Bun.write(process.env.FAKE_PID_FILE, String(process.pid))
console.log(`server listening on http://127.0.0.1:${server.port}`)
if (proseBefore) console.log(prose)
if (!noBanner && !proseOnly) console.log(`server password ${bannerPassword}`)
if (proseOnly || proseAfter) console.log(prose)
