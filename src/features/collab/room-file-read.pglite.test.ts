// @vitest-environment node
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createPreviewDb } from "@/db/preview"
import {
  drawingFiles,
  drawings,
  shares,
  spaceMembers,
  users,
} from "@/db/schema"
import { readDrawingImage, readSharedImage } from "./room-file-read"
import { resolveRoomForToken } from "./room-token"

const getSession = vi.hoisted(() => vi.fn())
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }))

const db = await createPreviewDb()
const signIn = (id: string | null) =>
  getSession.mockResolvedValue(
    id && { user: { id, name: id }, session: { id: `session-${id}` } },
  )

for (const id of ["owner", "teammate", "outsider", "admin"])
  await db.insert(users).values({
    id,
    name: id,
    email: `${id}@x.dev`,
    role: id === "admin" ? "admin" : "user",
  })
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
// A miss on "mine" must stay a miss even when another drawing has the file.
await db.insert(drawingFiles).values({
  id: "other-row",
  drawingId: "ours",
  fileId: "f2",
  mimeType: "image/png",
  bytes: Buffer.from("ours"),
})

beforeEach(async () => {
  getSession.mockReset()
  await db
    .insert(spaceMembers)
    .values({
      spaceId: "team",
      userId: "teammate",
      permission: "view",
    })
    .onConflictDoNothing()
  await db.update(drawings).set({ deletedAt: null })
  await db.delete(shares)
})
afterEach(() => vi.restoreAllMocks())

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

test("members images follow room admission for a view-only teammate, implicit admin, non-Team owner and outsider", async () => {
  await share("members")

  for (const id of ["teammate", "admin", "owner", "outsider", null]) {
    signIn(id)
    const join = await resolveRoomForToken(db, "tok", new Headers())
    const admitted = join.status === "ok"
    expect(admitted).toBe(id !== "outsider" && id !== null)
    expect(await byToken()).toBe(admitted ? "mine" : "refused")
    expect(await byToken("tok", "f2")).toBe(admitted ? "missing" : "refused")
  }
})

test.each([
  ["token", () => db.update(shares).set({ token: "new" })],
  ["drawing", () => db.update(shares).set({ drawingId: "ours" })],
  ["audience", () => db.update(shares).set({ audience: "anyone" })],
  ["trash", () => db.update(drawings).set({ deletedAt: new Date() })],
  [
    "membership",
    () => db.delete(spaceMembers).where(eq(spaceMembers.userId, "teammate")),
  ],
] as const)("rechecks %s after the session lookup", async (_, change) => {
  await share("members")
  getSession.mockImplementationOnce(async () => {
    await change()
    return { user: { id: "teammate" }, session: { id: "session" } }
  })
  expect(await byToken()).toBe("refused")
})

test.each([
  ["anyone", "tok", null, 1, 0],
  ["members", "", null, 0, 0],
  ["members", "invalid", null, 1, 0],
  ["members", "tok", null, 1, 1],
  ["members", "tok", "outsider", 2, 1],
  ["members", "tok", "teammate", 2, 1],
] as const)(
  "%s token '%s' as %s runs %i statements and %i session lookups",
  async (audience, token, user, statements, sessions) => {
    await share(audience)
    signIn(user)
    const query = vi.spyOn(PGlite.prototype, "query")
    await byToken(token)
    expect(query).toHaveBeenCalledTimes(statements)
    expect(getSession).toHaveBeenCalledTimes(sessions)
  },
)

test("a members revalidation checks access without selecting bytes", async () => {
  await share("members")
  signIn("teammate")
  const query = vi.spyOn(PGlite.prototype, "query")
  const image = await readSharedImage(
    db,
    { token: "tok", fileId: "f1" },
    new Headers(),
    false,
  )
  expect(image).toMatchObject({ status: "ok", bytes: null, cookieGated: true })
  expect(query).toHaveBeenCalledTimes(2)
  for (const [statement] of query.mock.calls)
    expect(statement).not.toContain('"bytes"')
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
