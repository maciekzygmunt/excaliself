import { beforeEach, expect, test, vi } from "vitest"
import { resolveRoomForToken } from "./room-token"

const { getSession, resolveShareForRoom } = vi.hoisted(() => ({
  getSession: vi.fn(),
  resolveShareForRoom: vi.fn(),
}))
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }))
vi.mock("@/features/shares/store", () => ({ resolveShareForRoom }))

// The signed-in member's spaces.
let spaces = ["team"]
let permission = "edit"
const db = {
  select: () => ({
    from: () => ({
      leftJoin: () => ({
        where: async () => spaces.map((id) => ({ id, permission })),
      }),
    }),
  }),
} as unknown as Parameters<typeof resolveRoomForToken>[0]
const drawing = {
  id: "drawing-1",
  space: "private",
  createdBy: "user-owner",
  deletedAt: null,
}
const ada = {
  id: "user-ada",
  name: "Ada Lovelace",
  email: "ada@x.dev",
  image: "https://idp.example/ada.png",
}

const resolve = () => resolveRoomForToken(db, "token", new Headers())

beforeEach(() => {
  vi.clearAllMocks()
  spaces = ["team"]
  permission = "edit"
  getSession.mockResolvedValue(null)
  resolveShareForRoom.mockResolvedValue({
    audience: "anyone",
    permission: "edit",
    drawing,
  })
})

test("a member joins the drawing's room under their session name", async () => {
  getSession.mockResolvedValue({ user: ada, session: { id: "session-ada" } })

  expect(await resolve()).toEqual({
    status: "ok",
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

test("a guest joins an anyone link with no identity of its own", async () => {
  expect(await resolve()).toEqual({
    status: "ok",
    roomId: "drawing-1",
    identity: {
      userId: null,
      sessionId: null,
      displayName: null,
      image: null,
      canEdit: true,
      spaces: new Map(),
    },
  })
})

const canEditOnViewLink = async (user: typeof ada | null) => {
  resolveShareForRoom.mockResolvedValue({
    audience: "anyone",
    permission: "view",
    drawing,
  })
  getSession.mockResolvedValue(
    user && { user, session: { id: `session-${user.id}` } },
  )
  const join = await resolve()
  return join.status === "ok" ? join.identity.canEdit : null
}

test("a view link seats guests and other members read-only", async () => {
  expect(await canEditOnViewLink(null)).toBe(false)
  expect(await canEditOnViewLink(ada)).toBe(false)
})

// The creator reaches their own Private drawing's Room through its link.
test("a view link still lets the drawing's creator edit", async () => {
  expect(await canEditOnViewLink({ ...ada, id: "user-owner" })).toBe(true)
})

// A teacher can hand out one edit link for a group exercise.
test("a view-only member of the space edits on an edit link, not on a view one", async () => {
  permission = "view"
  getSession.mockResolvedValue({ user: ada, session: { id: "session-ada" } })
  const teamDrawing = { ...drawing, space: "team" }
  const joinOn = async (link: "edit" | "view") => {
    resolveShareForRoom.mockResolvedValue({
      audience: "anyone",
      permission: link,
      drawing: teamDrawing,
    })
    return resolve()
  }

  expect(await joinOn("edit")).toMatchObject({ identity: { canEdit: true } })
  expect(await joinOn("view")).toMatchObject({ identity: { canEdit: false } })
})

test("a members-only link tells a visitor with no session to sign in", async () => {
  resolveShareForRoom.mockResolvedValue({
    audience: "members",
    permission: "edit",
    drawing,
  })

  expect(await resolve()).toEqual({ status: "signin" })
})

test("a members-only link refuses a member outside Team", async () => {
  resolveShareForRoom.mockResolvedValue({
    audience: "members",
    permission: "edit",
    drawing,
  })
  getSession.mockResolvedValue({ user: ada, session: { id: "session-ada" } })
  spaces = ["acme"]

  expect(await resolve()).toEqual({ status: "refused" })
})

test("a Private owner outside Team can edit through a members-only view link until trash", async () => {
  spaces = ["acme"]
  getSession.mockResolvedValue({ user: ada, session: { id: "session-ada" } })
  const owned = { ...drawing, createdBy: ada.id }
  const link = { audience: "members", permission: "view" }
  resolveShareForRoom.mockResolvedValue({ ...link, drawing: owned })

  expect(await resolve()).toMatchObject({
    status: "ok",
    identity: { canEdit: true },
  })

  resolveShareForRoom.mockResolvedValue({
    ...link,
    drawing: { ...owned, deletedAt: new Date() },
  })
  expect(await resolve()).toEqual({ status: "refused" })
})

test("an unknown token is refused", async () => {
  resolveShareForRoom.mockResolvedValue(null)

  expect(await resolve()).toEqual({ status: "refused" })
})

test("an empty token is refused without a lookup", async () => {
  expect(await resolveRoomForToken(db, "", new Headers())).toEqual({
    status: "refused",
  })
  expect(resolveShareForRoom).not.toHaveBeenCalled()
})
