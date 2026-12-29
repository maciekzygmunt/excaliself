// @vitest-environment node
import type { LibraryItem } from "@excalidraw/excalidraw/types"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server"
import { eq } from "drizzle-orm"
import { aroundEach, beforeAll, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, libraryItems, users } from "@/db/schema"
import { listUpdates } from "@/features/list-updates/hub"
import { listLibraryItems, planLibraryPlacements } from "./library"
import * as sceneLibrary from "./scene/library"
import { createMcpServer, type Member } from "./tools"

// No live rooms in this test; don't initialize the app's database singleton.
vi.mock("@/db", () => ({ db: undefined }))

// Migrate and seed once. The tools use savepoints inside this transaction,
// so each case starts with the same rows even after an import or a failure.
let seeded: Db
let db: Db
beforeAll(async () => {
  seeded = await createPreviewDb()
}, 30_000)

aroundEach(async (runTest) => {
  const rollback = new Error("Discard test changes")
  try {
    await seeded.transaction(async (tx) => {
      db = tx
      await runTest()
      throw rollback
    })
  } catch (error) {
    if (error !== rollback) throw error
  }
})

const row = (id: string, elements: Record<string, unknown>[]) => ({
  id,
  item: {
    id,
    status: "published",
    created: 1,
    elements,
  } as unknown as LibraryItem,
})

// A labeled button: a box with its text inside.
const button = row("button", [
  {
    id: "box",
    type: "rectangle",
    x: 10,
    y: 20,
    width: 120,
    height: 40,
    boundElements: [{ id: "label", type: "text" }],
  },
  {
    id: "label",
    type: "text",
    x: 30,
    y: 30,
    width: 80,
    height: 20,
    text: "Sign in",
    containerId: "box",
  },
])
const photo = row("photo", [
  { id: "i", type: "image", fileId: "f", x: 0, y: 0, width: 20, height: 20 },
])

test("lists items with their size and places independent copies", async () => {
  await db.insert(libraryItems).values([photo, button])

  const { items, nextOffset } = await listLibraryItems(db, 10, 0)
  expect(nextOffset).toBeNull()
  expect(items).toEqual([
    {
      id: "button",
      name: null,
      elementCount: 2,
      types: ["rectangle", "text"],
      sampleText: "Sign in",
      size: { width: 120, height: 40 },
    },
    expect.objectContaining({ id: "photo", types: ["image"] }),
  ])

  const { elements, changes } = await planLibraryPlacements(
    db,
    [
      { id: "button", x: 0, y: 0 },
      { id: "button", x: 200, y: 0 },
    ],
    0,
  )
  expect(changes).toHaveLength(2)
  expect(new Set(elements.map(({ id }) => id)).size).toBe(4)
  const [, firstLabel, secondBox, secondLabel] = elements
  expect(secondBox).toMatchObject({ x: 200, y: 0 })
  expect(secondLabel.containerId).toBe(secondBox.id)
  expect(firstLabel.containerId).not.toBe(secondBox.id)

  await expect(
    planLibraryPlacements(db, [{ id: "photo", x: 0, y: 0 }], 0),
  ).rejects.toThrow(/has an image/)
  await expect(
    planLibraryPlacements(db, [{ id: "gone", x: 0, y: 0 }], 0),
  ).rejects.toThrow(/gone/)
  await expect(
    planLibraryPlacements(db, [{ id: "button", x: 0, y: 0 }], 499),
  ).rejects.toThrow(/at most/)
}, 30_000)

const origin = "http://localhost"

/** Runs one tool call on a fresh server, as each /api/mcp request does. */
function client(
  db: Db,
  member: Omit<Member, "client" | "spaceIds"> = demoAdmin,
) {
  const call = async (name: string, args: Record<string, unknown>) => {
    const server = createMcpServer(
      db,
      { ...member, client: "test", spaceIds: null },
      origin,
    )
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
      sessionIdGenerator: undefined,
    })
    await server.connect(transport)
    try {
      const response = await transport.handleRequest(
        new Request(`${origin}/api/mcp`, {
          method: "POST",
          headers: {
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name, arguments: args },
          }),
        }),
      )
      const { result } = await response.json()
      return {
        isError: result.isError === true,
        text: result.content[0].text as string,
      }
    } finally {
      await server.close()
    }
  }
  const ok = async (name: string, args: Record<string, unknown>) => {
    const { isError, text } = await call(name, args)
    expect(isError, text).toBe(false)
    return JSON.parse(text)
  }
  return { call, ok }
}

test("list_library_items measures only the items on the requested page", async () => {
  const malformed = row("broken", [{ id: "box", type: "rectangle" }])
  await db.insert(libraryItems).values([malformed, button])
  const { ok } = client(db)
  const size = vi.spyOn(sceneLibrary, "libraryItemSize")

  const first = await ok("list_library_items", { limit: 1 })
  expect(first).toMatchObject({
    items: [{ id: "button", size: { width: 120, height: 40 } }],
    nextOffset: 1,
  })
  expect(size).toHaveBeenCalledTimes(1)

  const last = await ok("list_library_items", {
    limit: 1,
    offset: first.nextOffset,
  })
  expect(last).toMatchObject({
    items: [{ id: "broken", size: null }],
    nextOffset: null,
  })
  expect(size).toHaveBeenCalledTimes(2)
  size.mockRestore()
}, 30_000)

const storedElements = async (db: Db, id: string) => {
  const [drawing] = await db.select().from(drawings).where(eq(drawings.id, id))
  return JSON.parse(drawing.data ?? "null").elements as Record<
    string,
    unknown
  >[]
}

test("create_drawing stores library copies at the given position", async () => {
  await db.insert(libraryItems).values(button)
  const { id } = await client(db).ok("create_drawing", {
    name: "Login",
    libraryItems: [{ id: "button", x: 90, y: -20 }],
  })
  expect(await storedElements(db, id)).toMatchObject([
    { type: "rectangle", x: 90, y: -20 },
    { type: "text", x: 110, y: -10, text: "Sign in" },
  ])
  const [drawing] = await db.select().from(drawings).where(eq(drawings.id, id))
  expect(drawing.searchText).toContain("Sign in")
}, 30_000)

// A grouped label: a filled box with text, as an agent might build one.
const label = (id: string, text: string) => ({
  id,
  status: "unpublished",
  created: 1,
  name: `Label ${text}`,
  elements: [
    {
      id: `${id}-box`,
      type: "rectangle",
      x: 100,
      y: 100,
      width: 100,
      height: 30,
      backgroundColor: "#ffc9c9",
      groupIds: [`${id}-group`],
    },
    {
      id: `${id}-text`,
      type: "text",
      x: 110,
      y: 105,
      width: 80,
      height: 20,
      text,
      originalText: text,
      fontSize: 16,
      groupIds: [`${id}-group`],
    },
  ],
})
const libraryFile = (...items: unknown[]) => ({
  type: "excalidrawlib",
  version: 2,
  source: "https://excalidraw.com",
  libraryItems: items,
})

test("import_library refuses members outside Team without adding items", async () => {
  const member = { id: "client", name: "Client", email: "client@example.com" }
  await db.insert(users).values(member)
  const result = await client(db, member).call("import_library", {
    library: libraryFile(label("h1", "H1")),
  })
  expect(result.isError).toBe(true)
  expect(result.text).toContain("only for members of Team")
  expect(await db.select().from(libraryItems)).toEqual([])
}, 30_000)

test("import_library adds items members can list and place, and a retry adds nothing", async () => {
  const notify = vi.spyOn(listUpdates, "notify")
  const { ok } = client(db)
  const file = JSON.stringify(libraryFile(label("h1", "H1"), label("h2", "H2")))
  const imported = await ok("import_library", { library: file })
  expect(imported).toMatchObject({ added: 2, existing: 0 })
  expect(imported.items).toEqual([
    {
      status: "added",
      id: "h1",
      name: "Label H1",
      elementCount: 2,
      types: ["rectangle", "text"],
      sampleText: "H1",
      size: { width: 100, height: 30 },
    },
    expect.objectContaining({ status: "added", id: "h2", sampleText: "H2" }),
  ])
  expect(notify).toHaveBeenCalledWith(expect.stringMatching(/^library:\d+$/))

  // Listed newest first, in the file's order, like an editor import.
  const { items } = await ok("list_library_items", {})
  expect(items).toEqual(
    imported.items.map(({ status: _, ...item }: { status: string }) => item),
  )

  const { id } = await ok("create_drawing", {
    name: "Board",
    libraryItems: [{ id: "h1", x: 0, y: 0 }],
  })
  const [box, text] = await storedElements(db, id)
  expect(box).toMatchObject({ type: "rectangle", backgroundColor: "#ffc9c9" })
  expect(text).toMatchObject({ type: "text", x: 10, y: 5, text: "H1" })
  expect(text.groupIds).toEqual(box.groupIds)

  // A retry (here as an object) returns the same ids and writes nothing.
  notify.mockClear()
  const retried = await ok("import_library", {
    library: libraryFile(label("h1", "H1"), label("h2", "H2")),
  })
  expect(retried).toMatchObject({ added: 0, existing: 2 })
  expect(retried.items.map(({ id }: { id: string }) => id)).toEqual([
    "h1",
    "h2",
  ])
  expect(notify).not.toHaveBeenCalled()
  expect(await db.select().from(libraryItems)).toHaveLength(2)
  notify.mockRestore()
}, 30_000)

test("import_library keeps an existing item whose id the file reuses, and a retry finds the copy", async () => {
  await db.insert(libraryItems).values(button)
  const { ok } = client(db)
  const file = libraryFile({ ...label("x", "New"), id: "button" })
  const first = await ok("import_library", { library: file })
  const [added] = first.items
  expect(added).toMatchObject({ status: "added", sampleText: "New" })
  expect(added.id).not.toBe("button")

  const second = await ok("import_library", { library: file })
  expect(second.items).toEqual([{ ...added, status: "existing" }])

  // Items without ids, as version 1 files store them, are retry-safe too.
  const v1 = {
    type: "excalidrawlib",
    version: 1,
    library: [
      [
        {
          id: "stroke",
          type: "draw",
          x: 0,
          y: 0,
          points: [
            [0, 0],
            [10, 20],
            [20, 0],
          ],
        },
      ],
    ],
  }
  const once = await ok("import_library", { library: v1 })
  expect(once.items[0].types).toEqual(["line"])
  const twice = await ok("import_library", { library: v1 })
  expect(twice.items[0]).toEqual({ ...once.items[0], status: "existing" })

  const [kept] = await db
    .select()
    .from(libraryItems)
    .where(eq(libraryItems.id, "button"))
  expect(kept.item).toEqual(button.item)
  expect(await db.select().from(libraryItems)).toHaveLength(3)

  // Identical art under a different file id is a separate item.
  const other = await ok("import_library", {
    library: libraryFile({ ...label("x", "New"), id: "other" }),
  })
  expect(other.items[0]).toMatchObject({ status: "added", id: "other" })

  // A retry still finds the copy after a teammate removes the original.
  await db.delete(libraryItems).where(eq(libraryItems.id, "button"))
  const retry = await ok("import_library", { library: file })
  expect(retry.items).toEqual(second.items)
}, 30_000)

test("import_library adds nothing when any item can't be imported, and names each one", async () => {
  const { call } = client(db)
  const failed = await call("import_library", {
    library: libraryFile(
      label("fine", "Fine"),
      { ...photo.item, name: "Photo" },
      { id: "bad", elements: [{ id: "e", type: "rectangle" }] },
      {
        ...label("logo", "Logo"),
        elements: [...label("logo", "Logo").elements, photo.item.elements[0]],
      },
      {
        name: "Old box",
        elements: [{ ...button.item.elements[0], boundElementIds: "old" }],
      },
    ),
  })
  expect(failed.isError).toBe(true)
  expect(failed.text).toMatch(/Nothing was added/)
  expect(failed.text).toContain(
    'image elements, which library items can\'t hold: libraryItems[1] "Photo", libraryItems[3] "Label Logo".',
  )
  expect(failed.text).toMatch(/libraryItems\[2\]: Invalid library item/)
  expect(failed.text).toMatch(/Old box.*boundElementIds/)

  const badFont = await call("import_library", {
    library: libraryFile(label("fine", "Fine"), {
      name: "Bad font",
      elements: [{ ...label("bad", "Bad").elements[1], font: 16 }],
    }),
  })
  expect(badFont.isError).toBe(true)
  expect(badFont.text).toMatch(/Bad font.*elements\[0\]\.font/)

  const oversized = await call("import_library", {
    library: JSON.stringify(
      libraryFile(label("fine", "Fine"), {
        name: "Too many shapes",
        elements: Array.from({ length: 501 }, (_, i) => ({
          ...label("shape", "").elements[0],
          id: String(i),
        })),
      }),
    ),
  })
  expect(oversized.isError).toBe(true)
  expect(oversized.text).toMatch(/Too many shapes.*500/)

  const invalid = await call("import_library", { library: "{not json" })
  expect(invalid).toEqual({
    isError: true,
    text: "The library is not valid JSON.",
  })
  expect(await db.select().from(libraryItems)).toHaveLength(0)
}, 30_000)
