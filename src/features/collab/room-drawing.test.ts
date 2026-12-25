import { beforeEach, expect, test, vi } from "vitest"
import type { Space } from "@/db/schema"
import { resolveRoomForDrawing } from "./room-drawing"

const { getSession } = vi.hoisted(() => ({ getSession: vi.fn() }))
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }))

type Row = {
  id: string
  space: Space
  createdBy: string | null
  deletedAt: Date | null
}

const ada = {
  id: "user-ada",
  name: "Ada Lovelace",
  email: "ada@x.dev",
  image: "https://idp.example/ada.png",
}
const teamDrawing: Row = {
  id: "drawing-1",
  space: "team",
  createdBy: "user-bob",
  deletedAt: null,
}

/** Answers the id lookup with `row`, or with nothing, then the member's spaces. */
const dbWith = (row: Row | null, spaces = ["team"], permission = "edit") => {
  const where = vi
    .fn()
    .mockResolvedValueOnce(row ? [row] : [])
    .mockResolvedValueOnce(spaces.map((id) => ({ id, permission })))
  const db = {
    select: () => ({ from: () => ({ where, leftJoin: () => ({ where }) }) }),
  } as unknown as Parameters<typeof resolveRoomForDrawing>[0]
  return { db, where }
}

const resolve = (row: Row | null, spaces?: string[]) =>
  resolveRoomForDrawing(dbWith(row, spaces).db, "drawing-1", new Headers())

const REFUSED = { status: "refused" }

beforeEach(() => {
  vi.clearAllMocks()
  getSession.mockResolvedValue({ user: ada, session: { id: "session-ada" } })
})

test("a member joins a Team drawing's room under their session name", async () => {
  expect(await resolve(teamDrawing)).toEqual({
    status: "ok",
    // The token entry's Room id too, so guests on a link land here.
    roomId: "drawing-1",
    identity: {
      userId: "user-ada",
      sessionId: "session-ada",
      displayName: "Ada Lovelace",
      image: "https://idp.example/ada.png",
      canEdit: true,
      spaces: new Map([["team", "edit"]] as const),
    },
  })
})

test("a view-only member joins read-only", async () => {
  const { db } = dbWith(teamDrawing, ["team"], "view")

  expect(
    await resolveRoomForDrawing(db, "drawing-1", new Headers()),
  ).toMatchObject({ status: "ok", identity: { canEdit: false } })
})

test("a shared drawing in a space the member is not in is refused", async () => {
  expect(await resolve({ ...teamDrawing, space: "acme" })).toEqual(REFUSED)
  expect(await resolve(teamDrawing, ["acme"])).toEqual(REFUSED)
})

test("someone else's private drawing is refused", async () => {
  expect(await resolve({ ...teamDrawing, space: "private" })).toEqual(REFUSED)
})

// Private rooms are reached through their Share link only.
test("the member's own private drawing is refused too", async () => {
  expect(
    await resolve({ ...teamDrawing, space: "private", createdBy: "user-ada" }),
  ).toEqual(REFUSED)
})

test("a trashed Team drawing is refused", async () => {
  expect(await resolve({ ...teamDrawing, deletedAt: new Date() })).toEqual(
    REFUSED,
  )
})

test("a missing drawing is refused", async () => {
  expect(await resolve(null)).toEqual(REFUSED)
})

test("no session is told to sign in, without a lookup", async () => {
  getSession.mockResolvedValue(null)
  const { db, where } = dbWith(teamDrawing)

  expect(await resolveRoomForDrawing(db, "drawing-1", new Headers())).toEqual({
    status: "signin",
  })
  expect(where).not.toHaveBeenCalled()
})
