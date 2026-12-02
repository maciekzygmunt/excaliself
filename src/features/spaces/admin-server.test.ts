// @vitest-environment node
import { eq } from "drizzle-orm"
import { expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import { spaceMembers, spaces, users } from "@/db/schema"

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
const { saveSpace } = await import("./admin-server")

const membersOf = async (spaceId: string) =>
  (
    await db
      .select({ userId: spaceMembers.userId })
      .from(spaceMembers)
      .where(eq(spaceMembers.spaceId, spaceId))
  )
    .map((row) => row.userId)
    .sort()

test("a save changes only the members ticked or unticked, and never an admin's row", async () => {
  await db.insert(users).values(
    ["bea", "cy", "dan"].map((id) => ({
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
  ])

  await saveSpace({
    data: {
      id: "acme",
      name: "Acme",
      icon: "rocket",
      add: ["bea", demoAdmin.id],
      remove: ["dan"],
    },
  })

  expect(await membersOf("acme")).toEqual(["bea", "cy"])
  expect(rejoinUser.mock.calls.map(([, userId]) => userId).sort()).toEqual([
    "bea",
    "dan",
  ])
})
