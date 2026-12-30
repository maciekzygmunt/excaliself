import { createServer } from "node:http"
import type { openChecks } from "./checks.ts"
import { createDailyLimit } from "./limit.ts"

const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/

// Room for a company with several instances behind one address.
const MAX_CHECKS_PER_IP = 20

const DAY_MS = 24 * 60 * 60_000

type Options = {
  checks: Pick<ReturnType<typeof openChecks>, "record" | "active">
  latest: () => string | null
}

/** The count the website shows: rounded down to 50, and 0 (hidden) below 100. */
export const publicCount = (active: number) =>
  active < 100 ? 0 : Math.floor(active / 50) * 50

/**
 * `POST /v1/check?version=1.2.3[&first=1]` answers `{ latest }`.
 * `GET /v1/instances` answers `{ instances }`, yesterday's public count.
 */
export function createApp({ checks, latest }: Options) {
  const underLimit = createDailyLimit(MAX_CHECKS_PER_IP)

  return createServer((request, response) => {
    const send = (status: number, body: object) =>
      response
        .writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify(body))

    // A fixed base: the Host header is the caller's and may not parse.
    const url = URL.parse(request.url ?? "", "http://localhost")
    if (url?.pathname === "/health") return send(200, { ok: true })
    if (url?.pathname === "/v1/instances") {
      // Yesterday, because today is still filling up.
      const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10)
      response.setHeader("Access-Control-Allow-Origin", "*")
      response.setHeader("Cache-Control", "public, max-age=3600")
      return send(200, { instances: publicCount(checks.active(yesterday)) })
    }
    if (url?.pathname !== "/v1/check") return send(404, { error: "Not found" })
    if (request.method !== "POST") return send(405, { error: "Use POST" })

    const version = url.searchParams.get("version") ?? ""
    if (!VERSION.test(version)) return send(400, { error: "Invalid version" })
    const today = new Date().toISOString().slice(0, 10)
    // Set by Cloudflare. Requests without it share one limit.
    const ip = String(request.headers["cf-connecting-ip"] ?? "")
    // Past the limit a check still gets its answer, but is not counted.
    if (underLimit(today, ip))
      checks.record(today, version, url.searchParams.get("first") === "1")
    send(200, { latest: latest() })
  })
}
