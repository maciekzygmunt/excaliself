// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeEach, expect, test, vi } from "vitest"
import { createPreviewDb } from "@/db/preview"
import {
  drawingFiles,
  drawings,
  shares,
  spaceMembers,
  users,
} from "@/db/schema"
import { readDrawingImage, readSharedImage } from "./room-file-read"

const getSession = vi.hoisted(() => vi.fn())
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }))

const db = await createPreviewDb()
const signIn = (id: string | null) =>
  getSession.mockResolvedValue(
    id && { user: { id, name: id }, session: { id: `session-${id}` } },
  )

for (const id of ["owner", "teammate", "outsider"])
  await db.insert(users).values({ id, name: id, email: `${id}@x.dev` })
await db.insert(spaceMembers).values(
  ["owner", "teammate"].map((userId) => ({
    spaceId: "team",
    userId,
    permission: "edit" as const,
  })),
)
for (const [id, space] of [
  ["mine", "private"],
  ["ours", "team"],
]) {
  await db
    .insert(drawings)
    .values({ id, name: id, data: "{}", space, createdBy: "owner" })
  await db.insert(drawingFiles).values({
    id: `${id}-row`,
    drawingId: id,
    fileId: "f1",
    mimeType: "image/png",
    bytes: Buffer.from(id),
  })
}

beforeEach(async () => {
  getSession.mockReset()
  await db.update(drawings).set({ deletedAt: null })
  await db.delete(shares)
})

const outcome = async (read: ReturnType<typeof readDrawingImage>) => {
  const image = await read
  return image.status === "ok" ? image.bytes?.toString() : image.status
}
const byId = async (userId: string | null, id: string, fileId = "f1") => {
  signIn(userId)
  return outcome(readDrawingImage(db, { id, fileId }, new Headers(), true))
}

test("by id, exactly the members who can see the drawing read its images", async () => {
  expect(await byId("owner", "mine")).toBe("mine")
  expect(await byId("teammate", "mine")).toBe("refused")
  expect(await byId("teammate", "ours")).toBe("ours")
  expect(await byId("outsider", "ours")).toBe("refused")
  expect(await byId(null, "ours")).toBe("refused")
  expect(await byId("owner", "no-such-drawing")).toBe("refused")
  expect(await byId("owner", "mine", "f2")).toBe("missing")
})

// The trash opens a drawing read-only, images included.
test("a trashed private drawing still shows its owner its images", async () => {
  await db
    .update(drawings)
    .set({ deletedAt: new Date() })
    .where(eq(drawings.id, "mine"))

  expect(await byId("owner", "mine")).toBe("mine")
  expect(await byId("teammate", "mine")).toBe("refused")
})

const share = (audience: "anyone" | "members", drawingId = "mine") =>
  db.insert(shares).values({
    id: "share",
    token: "tok",
    drawingId,
    audience,
    permission: "view",
    createdAt: new Date(),
  })
const byToken = (token = "tok", fileId = "f1") =>
  outcome(readSharedImage(db, { token, fileId }, new Headers(), true))

test("a guest link's images open without a session lookup, until the trash", async () => {
  await share("anyone")

  expect(await byToken()).toBe("mine")
  expect(await byToken("tok", "f2")).toBe("missing")
  expect(await byToken("other")).toBe("refused")
  expect(await byToken("")).toBe("refused")
  expect(getSession).not.toHaveBeenCalled()

  await db.update(drawings).set({ deletedAt: new Date() })
  expect(await byToken()).toBe("refused")
})

test("a members link's images open for Team members only", async () => {
  await share("members")

  signIn("teammate")
  expect(await byToken()).toBe("mine")
  expect(await byToken("tok", "f2")).toBe("missing")
  signIn("outsider")
  expect(await byToken()).toBe("refused")
  signIn(null)
  expect(await byToken()).toBe("refused")
})

test("a revalidation learns the image is there, without its bytes", async () => {
  await share("anyone")
  signIn("owner")

  for (const read of [
    readDrawingImage(db, { id: "mine", fileId: "f1" }, new Headers(), false),
    readSharedImage(db, { token: "tok", fileId: "f1" }, new Headers(), false),
  ])
    expect(await read).toMatchObject({ status: "ok", bytes: null })
})
