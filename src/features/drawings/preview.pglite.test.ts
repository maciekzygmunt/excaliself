// @vitest-environment node
import { randomBytes } from "node:crypto"
import { Worker } from "node:worker_threads"
import { gunzipSync } from "node:zlib"
import { eq } from "drizzle-orm"
import { afterEach, beforeAll, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { previewResponse } from "./preview"
import { renderPreview } from "./preview-render"

const editedAt = new Date("2026-03-01T10:00:00.123Z")
const box = { id: "r", type: "rectangle", x: 0, y: 0, width: 80, height: 40 }

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values({ id: "b", email: "b@example.com", name: "B" })
  await db.insert(spaceMembers).values({ spaceId: "team", userId: "b" })
  const scene = (id: string, data: string) => ({
    id,
    name: id,
    data,
    createdBy: demoAdmin.id,
    updatedAt: editedAt,
  })
  await db
    .insert(drawings)
    .values([
      scene("plan", JSON.stringify({ elements: [box] })),
      scene("blank", JSON.stringify({ elements: [] })),
      scene("broken", "{"),
    ])
}, 30_000)

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** Adds drawings of a box each, its id the drawing's. */
const addBoxes = (...ids: string[]) =>
  db.insert(drawings).values(
    ids.map((id) => ({
      id,
      name: id,
      data: JSON.stringify({ elements: [{ ...box, id }] }),
      createdBy: demoAdmin.id,
      space: "team",
      updatedAt: editedAt,
    })),
  )

const get = (
  id: string,
  {
    userId = demoAdmin.id,
    v = String(editedAt.getTime()),
    etag = "",
    encoding = "",
  } = {},
) =>
  previewResponse(
    db,
    userId,
    id,
    new Request(`http://localhost/api/drawings/${id}/preview?v=${v}`, {
      headers: {
        ...(etag && { "if-none-match": etag }),
        ...(encoding && { "accept-encoding": encoding }),
      },
    }),
  )

test("a preview is an SVG the browser keeps while its version is current", async () => {
  const response = await get("plan")
  expect(response.status).toBe(200)
  expect(response.headers.get("content-type")).toBe("image/svg+xml")
  expect(response.headers.get("cache-control")).toBe(
    "private, max-age=31536000, immutable",
  )
  expect(response.headers.get("vary")).toContain("Cookie")
  expect(await response.text()).toMatch(/^<svg .*<path /s)

  // A stale URL must not be kept: it holds a newer scene than it names.
  const stale = await get("plan", { v: "1" })
  expect(stale.headers.get("cache-control")).toBe("private, no-cache")
})

test("a known preview is not sent again, until an edit", async () => {
  const etag = (await get("plan")).headers.get("etag") ?? ""
  expect((await get("plan", { etag })).status).toBe(304)

  await db
    .update(drawings)
    .set({ updatedAt: new Date(editedAt.getTime() + 1000) })
    .where(eq(drawings.id, "plan"))
  expect((await get("plan", { etag })).status).toBe(200)
})

test("nothing to draw, or nothing to see, is not cached", async () => {
  const etag = (await get("plan")).headers.get("etag") ?? ""
  for (const [status, response] of [
    [204, await get("blank")],
    [204, await get("broken")],
    [404, await get("missing")],
    // Another member's Private drawing, with or without a known ETag.
    [404, await get("plan", { userId: "b" })],
    [404, await get("plan", { userId: "b", etag })],
  ] as const) {
    expect(response.status).toBe(status)
    expect(response.headers.get("cache-control")).toBe("no-store")
  }
})

test("a scene that takes too long is given up on, and not tried each visit", async () => {
  const huge = { ...box, width: 1e12, height: 1e12, fillStyle: "hachure" }
  const heavy = { ...huge, backgroundColor: "#ffc9c9" }
  await db.insert(drawings).values({
    id: "heavy",
    name: "heavy",
    data: JSON.stringify({ elements: [heavy] }),
    createdBy: demoAdmin.id,
    updatedAt: editedAt,
  })
  vi.spyOn(console, "error").mockImplementation(() => {})
  const warn = vi.spyOn(console, "warn")
  const response = await get("heavy")
  expect(response.status).toBe(204)
  expect(response.headers.get("cache-control")).toBe("private, max-age=3600")
  // The worker itself stopped it, and goes on.
  expect(warn).not.toHaveBeenCalled()
})

test("viewers share one drawing by the bundled worker, plain or gzipped", async () => {
  await addBoxes("shared")
  const drawn = vi.spyOn(Worker.prototype, "postMessage")
  const warn = vi.spyOn(console, "warn")
  const [plain, gzipped] = await Promise.all([
    get("shared"),
    get("shared", { userId: "b", encoding: "gzip, br" }),
  ])
  expect((await get("shared")).status).toBe(200)
  expect(drawn).toHaveBeenCalledTimes(1)
  // It would have drawn on this thread instead.
  expect(warn).not.toHaveBeenCalled()

  const svg = await renderPreview(drawn.mock.calls[0][0])
  expect(plain.headers.get("content-encoding")).toBeNull()
  expect(await plain.text()).toBe(svg)
  expect(gzipped.headers.get("content-encoding")).toBe("gzip")
  expect(gunzipSync(await gzipped.arrayBuffer()).toString()).toBe(svg)
})

test("each of many waiting requests gets its own drawing", async () => {
  const names = Array.from({ length: 12 }, (_, i) => `own-${i}`)
  await db.insert(drawings).values(
    names.map((id, i) => ({
      id,
      name: id,
      data: JSON.stringify({ elements: [{ ...box, width: 100 + i }] }),
      createdBy: demoAdmin.id,
      space: "team",
      updatedAt: editedAt,
    })),
  )
  const asked = names.flatMap((id, i) => [
    { id, userId: demoAdmin.id, width: 120 + i },
    { id, userId: "b", width: 120 + i },
  ])
  const answers = await Promise.all(
    asked.map(async ({ id, userId }) => (await get(id, { userId })).text()),
  )
  for (const [i, { width }] of asked.entries())
    expect(answers[i]).toContain(`viewBox="0 0 ${width} 60"`)
})

test("a failed read is an error once, not for the next request", async () => {
  await addBoxes("unread", "beside")
  const select = db.select.bind(db)
  vi.spyOn(db, "select")
    .mockImplementationOnce(select)
    .mockImplementationOnce(() => {
      throw new Error("connection lost")
    })
  await expect(get("unread")).rejects.toThrow("connection lost")
  expect((await get("beside")).status).toBe(200)
  expect((await get("unread")).status).toBe(200)
})

// In the past, so no pause outlasts these tests; each starts after the last's.
let clock = Date.now() - 600_000

test.each<[string, (this: Worker) => void]>([
  [
    "can't start",
    () => {
      throw new Error("no threads")
    },
  ],
  [
    "crashes",
    function () {
      queueMicrotask(() => this.emit("error", new Error("out of memory")))
    },
  ],
  ["hangs", () => {}],
])("previews are still drawn when the worker %s", async (fault, fail) => {
  await addBoxes(`${fault} 1`, `${fault} 2`, `${fault} 3`)
  vi.useFakeTimers({ toFake: ["Date"], now: clock })
  const { timeout } = AbortSignal
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
    timeout.call(AbortSignal, fault === "hangs" ? 20 : ms),
  )
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
  const sent = vi
    .spyOn(Worker.prototype, "postMessage")
    .mockImplementationOnce(fail)

  expect((await get(`${fault} 1`)).status).toBe(200)
  expect((await get(`${fault} 2`)).status).toBe(200)
  expect(sent).toHaveBeenCalledTimes(1)
  expect(warn).toHaveBeenCalledTimes(1)

  vi.mocked(AbortSignal.timeout).mockRestore()
  clock += 60_001
  vi.setSystemTime(clock)
  expect((await get(`${fault} 3`)).status).toBe(200)
  expect(sent).toHaveBeenCalledTimes(2)
  expect(warn).toHaveBeenCalledTimes(1)
})

test("an edit made after a waiting member lost access is not shown to them", async () => {
  await addBoxes("first", "edited")
  let finish = () => {}
  const renders = vi
    .spyOn(Worker.prototype, "postMessage")
    .mockImplementationOnce(function (this: Worker) {
      finish = () => this.emit("message", { svg: null })
    })
  const first = get("first")
  await vi.waitFor(() => expect(renders).toHaveBeenCalled())
  const waiting = [get("edited", { userId: "b" }), get("edited")]
  // Its answer comes after the others' access checks: they wait in the queue.
  await get("first", { etag: `W/"${editedAt.getTime()}"` })
  await db
    .update(drawings)
    .set({ space: "private", updatedAt: new Date(editedAt.getTime() + 1000) })
    .where(eq(drawings.id, "edited"))
  finish()
  await first
  const statuses = (await Promise.all(waiting)).map(({ status }) => status)
  expect(statuses).toEqual([404, 200])
})

test("the least recently seen previews make room for new ones", async () => {
  await addBoxes("old", "seen", "new")
  const renders = vi
    .spyOn(Worker.prototype, "postMessage")
    .mockImplementation(function (this: Worker) {
      // Random, so gzip can't shrink it below 12 MB.
      const svg = randomBytes(12 * 1024 * 1024).toString("base64")
      queueMicrotask(() => this.emit("message", { svg }))
    })
  const view = (id: string) => get(id, { encoding: "gzip" })
  for (const id of ["old", "seen", "seen", "new"]) await view(id)
  expect(renders).toHaveBeenCalledTimes(3)
  await view("seen")
  expect(renders).toHaveBeenCalledTimes(3)
  await view("old")
  expect(renders).toHaveBeenCalledTimes(4)
})

test("a shared drawing's preview follows access, also for a known ETag", async () => {
  const space = "lessons"
  const viewer = "b"
  await db.insert(users).values({ id: "e", email: "e@example.com", name: "E" })
  await db.insert(spaces).values({ id: space, name: "Lessons" })
  await db.insert(spaceMembers).values([
    { spaceId: space, userId: viewer, permission: "view" },
    { spaceId: space, userId: "e", permission: "edit" },
  ])
  await db.insert(drawings).values({
    id: "lesson",
    name: "lesson",
    data: JSON.stringify({ elements: [box] }),
    createdBy: demoAdmin.id,
    space,
    updatedAt: editedAt,
  })
  const etag = `W/"${editedAt.getTime()}"`
  const statuses = async (userId: string) => [
    (await get("lesson", { userId })).status,
    (await get("lesson", { userId, etag })).status,
  ]
  expect(await statuses(viewer)).toEqual([200, 304])

  // A space's trash is only for members who can edit there.
  await db
    .update(drawings)
    .set({ deletedAt: editedAt })
    .where(eq(drawings.id, "lesson"))
  expect(await statuses("e")).toEqual([200, 304])
  expect(await statuses(viewer)).toEqual([404, 404])

  await db.delete(spaceMembers).where(eq(spaceMembers.userId, "e"))
  expect(await statuses("e")).toEqual([404, 404])

  // Moved to Private, then gone with its owner's account.
  expect(await statuses(demoAdmin.id)).toEqual([200, 304])
  await db
    .update(drawings)
    .set({ space: "private", createdBy: "e", deletedAt: null })
    .where(eq(drawings.id, "lesson"))
  expect(await statuses(demoAdmin.id)).toEqual([404, 404])
  expect(await statuses("e")).toEqual([200, 304])
  await db.delete(drawings).where(eq(drawings.createdBy, "e"))
  await db.delete(users).where(eq(users.id, "e"))
  expect(await statuses("e")).toEqual([404, 404])
})

test("control characters in a text leave the image readable", async () => {
  const text = { ...box, type: "text", text: "a\u000bb\u0000 & <c>" }
  const svg = await renderPreview(JSON.stringify({ elements: [text] }))
  expect(svg).toContain("ab &amp; &lt;c&gt;")
})
