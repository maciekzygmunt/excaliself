// @vitest-environment node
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

test("a scene that takes too long is given up on, and tried again later", async () => {
  const huge = { ...box, width: 1e12, height: 1e12, fillStyle: "hachure" }
  const heavy = { ...huge, backgroundColor: "#ffc9c9" }
  await db.insert(drawings).values({
    id: "heavy",
    name: "heavy",
    data: JSON.stringify({ elements: [heavy] }),
    createdBy: demoAdmin.id,
    updatedAt: editedAt,
  })
  await addBoxes("after-heavy")
  const soon = () => AbortSignal.abort("too long")
  const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(soon)
  const log = vi.spyOn(console, "error").mockImplementation(() => {})
  const [response, next] = await Promise.all([get("heavy"), get("after-heavy")])
  expect(response.status).toBe(204)
  expect(response.headers.get("cache-control")).toBe("private, max-age=300")
  // The stuck worker is replaced for the ones that waited.
  expect(next.status).toBe(200)

  expect((await get("heavy")).status).toBe(204)
  expect(log).toHaveBeenCalledTimes(1)

  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 301_000 })
  timeout.mockImplementationOnce(soon)
  expect((await get("heavy")).status).toBe(204)
  expect(log).toHaveBeenCalledTimes(2)
})

test("viewers share one render, plain or gzipped", async () => {
  await addBoxes("shared")
  const renders = vi.spyOn(Worker.prototype, "postMessage")
  const [plain, gzipped] = await Promise.all([
    get("shared"),
    get("shared", { userId: "b", encoding: "gzip, br" }),
  ])
  expect((await get("shared")).status).toBe(200)
  expect(renders).toHaveBeenCalledTimes(1)
  expect(plain.headers.get("content-encoding")).toBeNull()
  expect(gzipped.headers.get("content-encoding")).toBe("gzip")
  expect(gunzipSync(await gzipped.arrayBuffer()).toString()).toBe(
    await plain.text(),
  )
})

test("a member with many previews can't hold up another", async () => {
  await addBoxes("a1", "a2", "a3", "b1")
  let finish = () => {}
  const renders = vi
    .spyOn(Worker.prototype, "postMessage")
    .mockImplementationOnce(function (this: Worker) {
      finish = () => this.emit("message", { svg: null })
    })
  const viewed = [get("a1")]
  await vi.waitFor(() => expect(renders).toHaveBeenCalled())
  viewed.push(get("a2"), get("a3"), get("b1", { userId: "b" }))
  // Its answer comes after the others' access checks: they wait in the queue.
  await get("a1", { etag: `W/"${editedAt.getTime()}"` })
  finish()
  await Promise.all(viewed)
  expect(
    renders.mock.calls.map(([data]) => JSON.parse(data).elements[0].id),
  ).toEqual(["a1", "b1", "a2", "a3"])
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
      const svg = new Uint8Array(12 * 1024 * 1024)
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
})

test("control characters in a text leave the image readable", async () => {
  const text = { ...box, type: "text", text: "a\u000bb\u0000 & <c>" }
  const svg = await renderPreview(JSON.stringify({ elements: [text] }))
  expect(svg).toContain("ab &amp; &lt;c&gt;")
})
