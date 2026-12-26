// @vitest-environment node
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders, updateCheck, users } from "@/db/schema"
import { checkForUpdate, findNewVersion } from "./update-check"

const options = { url: "https://updates.test/v1/check", version: "0.9.0" }
const noon = new Date("2026-12-27T12:00:00Z")
const evening = new Date("2026-12-27T23:59:00Z")
const nextDay = new Date("2026-12-28T00:01:00Z")

const fetchMock = vi.fn<(url: URL) => Promise<Response>>()
const sent = () => fetchMock.mock.calls.map(([url]) => url.search)
const answer = (latest: string | null) =>
  fetchMock.mockImplementation(async () => Response.json({ latest }))

let db: Db
beforeAll(async () => {
  vi.stubGlobal("fetch", fetchMock)
  db = await createPreviewDb()
}, 30_000)
afterAll(() => vi.unstubAllGlobals())
beforeEach(async () => {
  await db.delete(updateCheck)
  fetchMock.mockReset()
  answer("0.10.0")
})

test("sends one check per UTC day, and marks only the first ever", async () => {
  await checkForUpdate(db, options, noon)
  await checkForUpdate(db, options, evening)
  await checkForUpdate(db, options, nextDay)
  expect(sent()).toEqual(["?version=0.9.0&first=1", "?version=0.9.0"])
})

test("a failed check is sent again, still as the first", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 502 }))
  await expect(checkForUpdate(db, options, noon)).rejects.toThrow("502")
  await checkForUpdate(db, options, evening)
  expect(sent()).toEqual(["?version=0.9.0&first=1", "?version=0.9.0&first=1"])
})

test("offers only a newer release, and keeps it when the server knows none", async () => {
  await checkForUpdate(db, options, noon)
  answer(null)
  await checkForUpdate(db, options, nextDay)
  expect(await findNewVersion(db, "0.9.0")).toBe("0.10.0")
  expect(await findNewVersion(db, "0.10.0")).toBeNull()
  expect(await findNewVersion(db, "0.11.0")).toBeNull()
})

// Last: it leaves the database without users.
test("sends nothing before the first account exists", async () => {
  await db.delete(drawings)
  await db.delete(folders)
  await db.delete(users)
  await checkForUpdate(db, options, noon)
  expect(sent()).toEqual([])
})
