// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { previewResponse, renderPreview } from "./preview"

const editedAt = new Date("2026-03-01T10:00:00.123Z")
const box = { id: "r", type: "rectangle", x: 0, y: 0, width: 80, height: 40 }

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values({ id: "b", email: "b@example.com", name: "B" })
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

const get = (
  id: string,
  { userId = demoAdmin.id, v = String(editedAt.getTime()), etag = "" } = {},
) =>
  previewResponse(
    db,
    userId,
    id,
    new Request(`http://localhost/api/drawings/${id}/preview?v=${v}`, {
      headers: etag ? { "if-none-match": etag } : {},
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
  const response = await get("heavy")
  expect(response.status).toBe(204)
  expect(response.headers.get("cache-control")).toBe("private, max-age=3600")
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
