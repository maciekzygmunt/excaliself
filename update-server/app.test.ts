// @vitest-environment node
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createApp } from "./app"
import { openChecks } from "./checks"

const today = new Date().toISOString().slice(0, 10)

let checks: ReturnType<typeof openChecks>
let app: ReturnType<typeof createApp>
let origin: string
beforeEach(async () => {
  checks = openChecks(":memory:")
  app = createApp({ checks, latest: () => "0.24.0" })
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve))
  origin = `http://127.0.0.1:${(app.address() as AddressInfo).port}`
})
afterEach(() => {
  app.close()
  checks.close()
})

const post = (query: string) =>
  fetch(`${origin}/v1/check${query}`, { method: "POST" })

test("answers the latest release and counts the check", async () => {
  const response = await post("?version=0.23.1&first=1")
  expect(await response.json()).toEqual({ latest: "0.24.0" })
  await post("?version=0.23.1")
  await post("?version=0.22.0")

  expect(checks.days(30)).toEqual([{ day: today, active: 3, added: 1 }])
  expect(checks.versions(today)).toEqual([
    { version: "0.23.1", checks: 2 },
    { version: "0.22.0", checks: 1 },
  ])
  expect(checks.total()).toBe(1)
})

test("counts nothing for a bad version or a plain visit", async () => {
  expect((await post("")).status).toBe(400)
  expect((await post("?version=0.23.1-rc.1")).status).toBe(400)
  expect((await fetch(`${origin}/v1/check?version=0.23.1`)).status).toBe(405)
  expect(checks.days(30)).toEqual([])
})

test("made-up versions share one row past the daily limit", () => {
  for (let i = 0; i < 300; i++) checks.record(today, `0.0.${i}`, false)
  checks.record(today, "0.0.5", false)
  const versions = checks.versions(today)
  expect(versions).toHaveLength(201)
  expect(versions[0]).toEqual({ version: "other", checks: 100 })
  expect(versions[1]).toEqual({ version: "0.0.5", checks: 2 })
})
