// @vitest-environment node
import { PGlite } from "@electric-sql/pglite"
import type { LibraryItem } from "@excalidraw/excalidraw/types"
import { eq } from "drizzle-orm"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { libraryItems, spaceMembers, spaces, users } from "@/db/schema"

// Server fns without the Start compiler: each one is its validator + handler,
// called as the member in `as`.
const as = vi.hoisted(() => ({ userId: "member" }))
vi.mock("@tanstack/react-start", () => {
  type Chain = {
    middleware: () => Chain
    validator: (schema: { parse(data: unknown): unknown }) => Chain
    handler: (
      fn: (opts: { data: unknown; context: unknown }) => unknown,
    ) => (opts?: { data: unknown }) => unknown
  }
  const chain = (schema?: { parse(data: unknown): unknown }): Chain => ({
    middleware: () => chain(schema),
    validator: (next) => chain(next),
    handler: (fn) => async (opts) =>
      fn({
        data: schema ? schema.parse(opts?.data) : opts?.data,
        context: { session: { user: { id: as.userId } } },
      }),
  })
  return { createServerFn: () => chain() }
})
// Exercise both byte limits and the real SQL with small JSON payloads.
vi.mock("./limits", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./limits")>()),
  MAX_LIBRARY_ITEM_BYTES: 16 * 1024,
  MAX_LIBRARY_BYTES: 160 * 1024,
}))
vi.mock("@/middleware/auth", () => ({ authMiddleware: {} }))
vi.mock("@/db", async () => {
  const { createPreviewDb } = await import("@/db/preview")
  return { db: await createPreviewDb() }
})

const { db } = await import("@/db")
const { changeLibrary, getLibrary } = await import("./server")
const { importLibrary } = await import("@/features/mcp/library")
const {
  LIBRARY_CHANGES_PER_MINUTE,
  LIBRARY_VERSION_HEADER,
  MAX_LIBRARY_BYTES,
  MAX_LIBRARY_ITEM_BYTES,
} = await import("./limits")

/** An item whose JSON is about `bytes` long. */
const item = (id: string, bytes = 100): LibraryItem => ({
  id,
  status: "unpublished",
  created: 0,
  elements: [{ id: "e", type: "text", text: "x".repeat(bytes) } as never],
})

const change = (add: LibraryItem[], remove: string[] = []) =>
  changeLibrary({ data: { add, remove } })

const ids = async (response: Response) =>
  ((await response.json()) as LibraryItem[]).map(({ id }) => id)

/** Acts as a new member; only Team members reach the library. */
async function signInAs(id: string, inTeam = true) {
  as.userId = id
  await db.insert(users).values({ id, email: `${id}@example.com`, name: id })
  if (inTeam)
    await db.insert(spaceMembers).values({ spaceId: "team", userId: id })
}

let nextUser = 0
beforeEach(async () => {
  // A fresh member per test, so the change budget never carries over.
  await signInAs(`member-${nextUser++}`)
  await db.delete(libraryItems)
  await change([item("kept")])
})
afterEach(() => vi.restoreAllMocks())

async function loadInOneQuery() {
  const query = vi.spyOn(PGlite.prototype, "query")
  const response = await getLibrary()
  expect(query).toHaveBeenCalledTimes(1)
  query.mockRestore()
  return response
}

test("an empty library gives Team members a versioned empty array", async () => {
  const saved = await change([], ["kept"])
  const response = await loadInOneQuery()
  expect(response.status).toBe(200)
  expect(response.headers.get("content-type")).toBe("application/json")
  expect(response.headers.get(LIBRARY_VERSION_HEADER)).toMatch(/^\d+$/)
  expect(response.headers.get(LIBRARY_VERSION_HEADER)).toBe(
    saved.headers.get(LIBRARY_VERSION_HEADER),
  )
  expect(await response.text()).toBe("[]")
})

test("an admin without a Team row gets the same raw JSON, newest first", async () => {
  const saved = await change([item("a"), item("z")])
  await signInAs("implicit-admin", false)
  await db.update(users).set({ role: "admin" }).where(eq(users.id, as.userId))
  const response = await loadInOneQuery()
  expect(await response.clone().text()).toBe(await saved.text())
  expect(await ids(response)).toEqual(["a", "z", "kept"])
})

test("a save announced while the read returns cannot advance its version", async () => {
  const before = (await getLibrary()).headers.get(LIBRARY_VERSION_HEADER)
  const query = PGlite.prototype.query
  vi.spyOn(PGlite.prototype, "query").mockImplementationOnce(async function (
    this: PGlite,
    ...args
  ) {
    const result = await query.call(this, ...args)
    // The rows are fixed, but the socket announces a change before they arrive.
    const saved = await change([item("new")])
    expect(Number(saved.headers.get(LIBRARY_VERSION_HEADER))).toBeGreaterThan(
      Number(before),
    )
    return result
  })

  const response = await getLibrary()
  expect(await ids(response)).toEqual(["kept"])
  expect(response.headers.get(LIBRARY_VERSION_HEADER)).toBe(before)
  expect(await ids(await getLibrary())).toEqual(["new", "kept"])
})

test("refuses an item over the per-item cap and keeps the library as it was", async () => {
  const response = await change([item("huge", MAX_LIBRARY_ITEM_BYTES)])

  expect(response.status).toBe(413)
  expect(await response.text()).toMatch(/item is too large/)
  expect(await ids(await getLibrary())).toEqual(["kept"])
})

test("refuses an add that takes the library past its cap", async () => {
  const fill = Array.from(
    { length: MAX_LIBRARY_BYTES / MAX_LIBRARY_ITEM_BYTES + 1 },
    (_, i) => item(`fill-${i}`, MAX_LIBRARY_ITEM_BYTES - 1024),
  )
  const response = await change(fill)

  expect(response.status).toBe(413)
  expect(await response.text()).toMatch(/library is full/)
  expect(await ids(await getLibrary())).toEqual(["kept"])
})

test("a library already past its cap still loads in full, and removes still save", async () => {
  // Rows from before the caps: one oversized item, and more than one
  // response could carry once serialized.
  const big = "x".repeat(MAX_LIBRARY_BYTES)
  await db.insert(libraryItems).values([
    { id: "old-1", item: item("old-1", 0) },
    { id: "old-2", item: { ...item("old-2", 0), name: big } },
    { id: "old-3", item: { ...item("old-3", 0), name: big } },
  ])
  expect(await ids(await loadInOneQuery())).toEqual([
    "old-3",
    "old-2",
    "old-1",
    "kept",
  ])

  expect((await change([item("new")])).status).toBe(413)
  const removed = await change([], ["old-2", "old-3"])
  expect(await ids(removed)).toEqual(["old-1", "kept"])
})

test("refuses a member's changes past the per-minute budget, from the editor or MCP", async () => {
  for (let i = 1; i < LIBRARY_CHANGES_PER_MINUTE; i++)
    expect((await change([], ["none"])).status).toBe(200)

  const response = await change([item("late")])
  expect(response.status).toBe(429)
  // MCP imports spend the same budget.
  await expect(
    importLibrary(db, as.userId, {
      libraryItems: [
        {
          elements: [
            { id: "r", type: "rectangle", x: 0, y: 0, width: 9, height: 9 },
          ],
        },
      ],
    }),
  ).rejects.toThrow(/Too many/)
  expect(await ids(await getLibrary())).toEqual(["kept"])

  await signInAs("teammate")
  expect((await change([item("late")])).status).toBe(200)
})

test("a member outside Team can neither load nor change the library", async () => {
  await signInAs("client", false)
  await db.insert(spaces).values({ id: "other", name: "Other" })
  await db.insert(spaceMembers).values({ spaceId: "other", userId: as.userId })

  const denied = await loadInOneQuery()
  expect(denied.status).toBe(403)
  expect(denied.headers.has(LIBRARY_VERSION_HEADER)).toBe(false)
  expect(await denied.text()).toBe("")
  expect((await change([item("theirs")])).status).toBe(403)
  await signInAs("insider")
  expect(await ids(await getLibrary())).toEqual(["kept"])
  await change([], ["kept"])
  as.userId = "client"
  expect((await loadInOneQuery()).status).toBe(403)
})

test("a view-only Team member sees the library but can't change it", async () => {
  await db.update(spaceMembers).set({ permission: "view" })

  const response = await change([item("new")], ["kept"])

  expect(response.status).toBe(403)
  expect(await response.text()).toMatch(/only view/)
  expect(await ids(await loadInOneQuery())).toEqual(["kept"])
})
