// @vitest-environment node
import { randomBytes } from "node:crypto"
import { gunzipSync } from "node:zlib"
import { eq } from "drizzle-orm"
import { beforeAll, beforeEach, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { renderSvg } from "@/features/mcp/export/svg"
import { previewResponse, renderPreview } from "./preview"

vi.mock("@/features/mcp/export/svg", { spy: true })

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

beforeEach(() => {
  vi.restoreAllMocks()
  vi.mocked(renderSvg).mockReset()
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
  const response = await get("heavy")
  expect(response.status).toBe(204)
  expect(response.headers.get("cache-control")).toBe("private, max-age=3600")
})

test("a scene of millions of tiny objects is not even parsed", async () => {
  const junk = `[${"[{}],".repeat(4_000_000)}0]`
  await db.insert(drawings).values({
    id: "bomb",
    name: "bomb",
    data: `{"elements":[${JSON.stringify(box).slice(0, -1)},"customData":${junk}}]}`,
    createdBy: demoAdmin.id,
    updatedAt: editedAt,
  })
  vi.spyOn(console, "error").mockImplementation(() => {})
  const parse = vi.spyOn(JSON, "parse")
  const response = await get("bomb")
  expect(response.status).toBe(204)
  expect(response.headers.get("cache-control")).toBe("private, max-age=3600")
  expect(parse.mock.calls.some(([data]) => data.includes(junk))).toBe(false)
})

test("viewers share one drawing, plain or gzipped", async () => {
  await addBoxes("shared")
  const [plain, gzipped] = await Promise.all([
    get("shared"),
    get("shared", { userId: "b", encoding: "gzip, br" }),
  ])
  expect((await get("shared")).status).toBe(200)
  expect(renderSvg).toHaveBeenCalledTimes(1)

  const svg = await renderPreview(
    JSON.stringify({ elements: [{ ...box, id: "shared" }] }),
  )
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

test("a stuck or failed read holds up only its own request", async () => {
  await addBoxes("unread", "beside")
  const select = db.select.bind(db)
  const reads = vi
    .spyOn(db, "select")
    .mockImplementationOnce(select)
    .mockImplementationOnce(() => {
      throw new Error("connection lost")
    })
  await expect(get("unread")).rejects.toThrow("connection lost")

  const never = { from: () => ({ where: () => new Promise(() => {}) }) }
  reads
    .mockImplementationOnce(select)
    .mockImplementationOnce(() => never as never)
  let answered = false
  get("unread").then(() => {
    answered = true
  })
  await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(4))
  expect((await get("beside")).status).toBe(200)
  expect((await get("unread", { userId: "b" })).status).toBe(200)
  expect(answered).toBe(false)
})

test("an edit made as a member lost access is not shown to them", async () => {
  await addBoxes("edited")
  const now = new Date(editedAt.getTime() + 1000)
  // The database answers in order: the edit lands after both access checks.
  const [member, owner] = await Promise.all([
    get("edited", { userId: "b" }),
    get("edited"),
    db
      .update(drawings)
      .set({ space: "private", updatedAt: now })
      .where(eq(drawings.id, "edited")),
  ])
  expect(member.status).toBe(404)
  expect(owner.status).toBe(200)
  expect(owner.headers.get("etag")).toBe(`W/"${now.getTime()}"`)
  expect(owner.headers.get("cache-control")).toBe("private, no-cache")
})

test("the least recently seen previews make room for new ones", async () => {
  await addBoxes("old", "seen", "new")
  vi.mocked(renderSvg).mockImplementation(async () => ({
    // Random, so gzip can't shrink it below 12 MB.
    svg: randomBytes(12 * 1024 * 1024).toString("base64"),
    width: 1,
    height: 1,
    fontFiles: [],
  }))
  const view = (id: string) => get(id, { encoding: "gzip" })
  for (const id of ["old", "seen", "seen", "new"]) await view(id)
  expect(renderSvg).toHaveBeenCalledTimes(3)
  await view("seen")
  expect(renderSvg).toHaveBeenCalledTimes(3)
  await view("old")
  expect(renderSvg).toHaveBeenCalledTimes(4)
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
