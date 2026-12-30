// @vitest-environment node
import type { AddressInfo } from "node:net"
import { afterEach, beforeEach, expect, test } from "vitest"
import { createApp, publicCount } from "./app"
import { openChecks } from "./checks"
import { createDailyLimit } from "./limit"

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

const post = (query: string, ip = "203.0.113.7") =>
  fetch(`${origin}/v1/check${query}`, {
    method: "POST",
    headers: { "CF-Connecting-IP": ip },
  })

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

test("counts 20 checks a day from one address, and still answers the rest", async () => {
  for (let i = 0; i < 20; i++) await post("?version=0.23.1")
  const response = await post("?version=0.23.1&first=1")
  expect(await response.json()).toEqual({ latest: "0.24.0" })
  expect(checks.days(30)).toEqual([{ day: today, active: 20, added: 0 }])

  await post("?version=0.23.1", "203.0.113.8")
  expect(checks.days(30)).toEqual([{ day: today, active: 21, added: 0 }])
})

test("the limit covers a whole IPv6 /64 and starts over each day", () => {
  const underLimit = createDailyLimit(1)
  expect(underLimit("2027-01-01", "2001:db8::1")).toBe(true)
  expect(underLimit("2027-01-01", "2001:db8:0:0:a:b:c:d")).toBe(false)
  expect(underLimit("2027-01-01", "2001:db8:0:1::1")).toBe(true)
  expect(underLimit("2027-01-02", "2001:db8::1")).toBe(true)
})

test("made-up versions share one row past the daily limit", () => {
  for (let i = 0; i < 300; i++) checks.record(today, `0.0.${i}`, false)
  checks.record(today, "0.0.5", false)
  const versions = checks.versions(today)
  expect(versions).toHaveLength(201)
  expect(versions[0]).toEqual({ version: "other", checks: 100 })
  expect(versions[1]).toEqual({ version: "0.0.5", checks: 2 })
})

test("the website gets yesterday's count, rounded down", async () => {
  const instances = async () =>
    (await fetch(`${origin}/v1/instances`)).json() as Promise<unknown>
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  for (let i = 0; i < 200; i++) checks.record(today, "0.24.0", false)
  expect(await instances()).toEqual({ instances: 0 })

  for (let i = 0; i < 116; i++) checks.record(yesterday, "0.24.0", false)
  expect(await instances()).toEqual({ instances: 100 })
  expect([99, 100, 149, 150, 1234].map(publicCount)).toEqual([
    0, 100, 100, 150, 1200,
  ])
})
