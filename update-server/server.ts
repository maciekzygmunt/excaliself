import { createApp } from "./app.ts"
import { openChecks } from "./checks.ts"

const RELEASE_URL =
  "https://api.github.com/repos/maciekzygmunt/excaliself/releases/latest"
// GitHub allows 60 anonymous requests an hour.
const REFRESH_MS = 10 * 60_000

let latest: string | null = null

/** Reads the latest release. On failure the last known one stays. */
async function refreshLatest() {
  try {
    const response = await fetch(RELEASE_URL, {
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`)
    const { tag_name } = (await response.json()) as { tag_name: string }
    const version = /^v(\d+\.\d+\.\d+)$/.exec(tag_name)?.[1]
    if (!version) throw new Error(`Unexpected release tag ${tag_name}`)
    latest = version
  } catch (error) {
    console.error("Could not read the latest release:", error)
  }
}

await refreshLatest()
setInterval(refreshLatest, REFRESH_MS)

const checks = openChecks(process.env.DATABASE_PATH ?? "checks.db")
const app = createApp({ checks, latest: () => latest })
const port = Number(process.env.PORT ?? 3000)
app.listen(port, () => console.log(`Listening on ${port}, latest is ${latest}`))

process.on("SIGTERM", () => {
  app.close(() => {
    checks.close()
    process.exit(0)
  })
})
