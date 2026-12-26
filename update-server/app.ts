import { createServer } from "node:http"
import type { openChecks } from "./checks.ts"

const VERSION = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/

type Options = {
  checks: Pick<ReturnType<typeof openChecks>, "record">
  latest: () => string | null
}

/** `POST /v1/check?version=1.2.3[&first=1]` answers `{ latest }`. */
export function createApp({ checks, latest }: Options) {
  return createServer((request, response) => {
    const send = (status: number, body: object) =>
      response
        .writeHead(status, { "Content-Type": "application/json" })
        .end(JSON.stringify(body))

    // A fixed base: the Host header is the caller's and may not parse.
    const url = URL.parse(request.url ?? "", "http://localhost")
    if (url?.pathname === "/health") return send(200, { ok: true })
    if (url?.pathname !== "/v1/check") return send(404, { error: "Not found" })
    if (request.method !== "POST") return send(405, { error: "Use POST" })

    const version = url.searchParams.get("version") ?? ""
    if (!VERSION.test(version)) return send(400, { error: "Invalid version" })
    const today = new Date().toISOString().slice(0, 10)
    checks.record(today, version, url.searchParams.get("first") === "1")
    send(200, { latest: latest() })
  })
}
