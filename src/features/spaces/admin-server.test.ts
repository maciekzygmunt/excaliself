// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeEach, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import { spaceMembers, spaces, users } from "@/db/schema"
import { listUpdates } from "@/features/list-updates/hub"
import {
  LISTS_CHANGED,
  SPACES_CHANGED,
  TRASH_CHANGED,
} from "@/features/list-updates/protocol"

// Server fns without the Start compiler: each one is its validator + handler.
vi.mock("@tanstack/react-start", () => {
  type Chain = {
    middleware: () => Chain
    validator: (schema: { parse(data: unknown): unknown }) => Chain
    handler: (
      fn: (opts: { data: unknown }) => unknown,
    ) => (opts: { data: unknown }) => unknown
  }
  const chain = (schema?: { parse(data: unknown): unknown }): Chain => ({
    middleware: () => chain(schema),
    validator: (next) => chain(next),
    handler: (fn) => async (opts) => fn({ data: schema?.parse(opts.data) }),
  })
  return { createServerFn: () => chain() }
})
vi.mock("@/middleware/admin", () => ({ adminMiddleware: {} }))
vi.mock("@/middleware/lists-changed", () => ({ listsChangedMiddleware: {} }))
const rejoinUser = vi.hoisted(() => vi.fn())
vi.mock("@/features/collab/room-session", async (original) => ({
  ...(await original()),
  rejoinUser,
}))
vi.mock("@/db", async () => {
  const { createPreviewDb } = await import("@/db/preview")
  return { db: await createPreviewDb() }
})

const { db } = await import("@/db")
const { saveSpace, setSpaceMember } = await import("./admin-server")
const notify = vi.spyOn(listUpdates, "notify").mockImplementation(() => {})
beforeEach(() => {
  notify.mockClear()
  rejoinUser.mockClear()
})

const membersOf = async (spaceId: string) =>
  (
    await db
      .select()
      .from(spaceMembers)
      .where(eq(spaceMembers.spaceId, spaceId))
  )
    .map((row) => `${row.userId}: ${row.permission}`)
    .sort()

test("a save changes only the members the admin touched, and never an admin's row", async () => {
  await db.insert(users).values(
    ["bea", "cy", "dan", "eve"].map((id) => ({
      id,
      email: `${id}@example.com`,
      name: id,
    })),
  )
  await db.insert(spaces).values({ id: "acme", name: "Acme" })
  // Cy joined after the dialog opened; the admin never saw them.
  await db.insert(spaceMembers).values([
    { spaceId: "acme", userId: "cy" },
    { spaceId: "acme", userId: "dan" },
    { spaceId: "acme", userId: "eve" },
  ])

  await saveSpace({
    data: {
      id: "acme",
      name: "Acme",
      icon: "rocket",
      set: [
        { userId: "bea", permission: "edit" },
        { userId: "eve", permission: "view" },
        { userId: demoAdmin.id, permission: "view" },
      ],
      remove: ["dan"],
    },
  })

  expect(await membersOf("acme")).toEqual([
    "bea: edit",
    "cy: edit",
    "eve: view",
  ])
  expect(rejoinUser.mock.calls.map(([, userId]) => userId).sort()).toEqual([
    "bea",
    "dan",
    "eve",
  ])
  expect(notify).toHaveBeenCalledWith(SPACES_CHANGED)
})

test("a rename without member changes still reaches everyone", async () => {
  await saveSpace({
    data: { id: "team", name: "Studio", icon: "rocket", set: [], remove: [] },
  })
  expect(notify.mock.calls).toEqual([[SPACES_CHANGED]])
  expect(rejoinUser).not.toHaveBeenCalled()
})

test("only the member whose access changed rejoins and refreshes", async () => {
  await db.insert(users).values([
    { id: "flo", email: "flo@example.com", name: "Flo" },
    { id: "sam", email: "sam@example.com", name: "Sam" },
  ])
  await db.insert(spaces).values({ id: "zoo", name: "Zoo" })
  await db.insert(spaceMembers).values({ spaceId: "zoo", userId: "sam" })
  const set = (userId: string, permission: "edit" | "view" | null) =>
    setSpaceMember({ data: { spaceId: "zoo", userId, permission } })

  // An upsert returns the member even when the permission is unchanged.
  for (const permission of ["edit", "view", "view", null] as const) {
    await set("flo", permission)
    expect(await membersOf("zoo")).toEqual(
      permission ? [`flo: ${permission}`, "sam: edit"] : ["sam: edit"],
    )
    expect(rejoinUser.mock.calls.map(([, userId]) => userId)).toEqual(["flo"])
    expect(notify.mock.calls).toEqual([
      [SPACES_CHANGED, { to: ["flo"] }],
      [LISTS_CHANGED, { to: ["flo"] }],
      [TRASH_CHANGED, { to: ["flo"] }],
    ])
    rejoinUser.mockClear()
    notify.mockClear()
  }

  await set("flo", null)
  await set("missing", "edit")
  await set(demoAdmin.id, "view")

  expect(await membersOf("zoo")).toEqual(["sam: edit"])
  expect(rejoinUser).not.toHaveBeenCalled()
  expect(notify).not.toHaveBeenCalled()
})
