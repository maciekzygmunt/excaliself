import { createFileRoute } from "@tanstack/react-router"
import { sql } from "drizzle-orm"
import { db } from "@/db"

// Shorter than the Dockerfile's 5 s healthcheck timeout, so a stuck database
// still gets an answer. Startup is not covered: importing db waits for the
// migrations.
const DB_TIMEOUT_MS = 3_000

const answer = (status: string, code = 200) =>
  Response.json(
    { status },
    { status: code, headers: { "Cache-Control": "no-store" } },
  )

// Unauthenticated probe endpoint for Coolify/uptime/container healthchecks.
// Healthy means the app is serving requests and Postgres answers a round-trip.
export async function healthHandler(): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error("Database timeout")),
      DB_TIMEOUT_MS,
    )
  })
  try {
    await Promise.race([db.execute(sql`SELECT 1`), timeout])
    return answer("ok")
  } catch {
    return answer("unavailable", 503)
  } finally {
    clearTimeout(timer)
  }
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: healthHandler,
    },
  },
})
