// @vitest-environment node
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server"
import { count } from "drizzle-orm"
import { beforeAll, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { LIST_SEARCH_TEXT_LENGTH } from "@/features/drawings/list-columns"
import { createMcpServer, type Member } from "./tools"

vi.mock("@/db", () => ({ db: undefined }))

const origin = "http://localhost"
const member = { id: "member-b", email: "b@example.com", name: "B" }
let db: Db
let rpcId = 0

beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(member)
  await db.insert(spaces).values([
    { id: "design", name: "Design" },
    { id: "ops", name: "Ops" },
    { id: "shared-1", name: "Shared" },
    { id: "shared-2", name: "Shared" },
  ])
  await db.insert(spaceMembers).values(
    ["team", "design", "shared-1", "shared-2"].map((spaceId) => ({
      spaceId,
      userId: member.id,
    })),
  )
}, 30_000)

async function call(
  name: string,
  args: object,
  as: Omit<Member, "client" | "spaceIds"> = member,
) {
  const server = createMcpServer(
    db,
    { ...as, client: "test", spaceIds: null },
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
          id: ++rpcId,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      }),
    )
    const { result } = await response.json()
    return result as { content: { text: string }[]; isError?: boolean }
  } finally {
    await server.close()
  }
}

async function tool(
  name: string,
  args: object,
  as?: Omit<Member, "client" | "spaceIds">,
) {
  const result = await call(name, args, as)
  expect(result.isError, result.content[0].text).not.toBe(true)
  return JSON.parse(result.content[0].text)
}

async function refused(
  name: string,
  args: object,
  as?: Omit<Member, "client" | "spaceIds">,
) {
  const result = await call(name, args, as)
  expect(result.isError).toBe(true)
  return result.content[0].text
}

const drawingCount = async () =>
  (await db.select({ n: count() }).from(drawings))[0].n

test("list_spaces shows Private and every shared space the caller is in, empty ones too", async () => {
  expect((await tool("list_spaces", {})).spaces).toEqual([
    { id: "private", name: "Private", shared: false, permission: "edit" },
    { id: "team", name: "Team", shared: true, permission: "edit" },
    { id: "design", name: "Design", shared: true, permission: "edit" },
    { id: "shared-1", name: "Shared", shared: true, permission: "edit" },
    { id: "shared-2", name: "Shared", shared: true, permission: "edit" },
  ])
  // An admin is in every shared space without a member row.
  const admin = await tool("list_spaces", {}, demoAdmin)
  expect(admin.spaces.map((space: { id: string }) => space.id)).toEqual([
    "private",
    "team",
    "design",
    "ops",
    "shared-1",
    "shared-2",
  ])
}, 30_000)

test("a space input takes an id or a unique name, wherever a space is taken", async () => {
  const folder = await tool("create_folder", { name: "Specs", space: "Design" })
  expect(folder.space).toBe("design")
  const byId = await tool("create_drawing", {
    name: "Flow",
    space: "design",
    elements: [{ type: "rectangle", label: "Start" }],
    feedback: false,
  })
  expect(byId.space).toBe("design")
  const imported = await tool("import_scene", {
    name: "Imported",
    space: "  DESIGN ",
    scene: { elements: [] },
  })
  expect(imported.space).toBe("design")

  const listed = await tool("list_drawings", { space: "Design" })
  expect(listed.drawings.map((d: { id: string }) => d.id).sort()).toEqual(
    [byId.id, imported.id].sort(),
  )
  const found = await tool("search_drawings", {
    query: "flow",
    space: "Design",
  })
  expect(found.drawings.map((d: { id: string }) => d.id)).toEqual([byId.id])
  expect((await tool("list_folders", { space: "design" })).folders).toEqual([
    { id: folder.id, path: "Specs", space: "design" },
  ])
  // Private by its name, as list_spaces shows it.
  const mine = await tool("create_folder", { name: "Mine", space: "Private" })
  expect(mine.space).toBe("private")
  // In a folder, the drawing takes the folder's space; space is not resolved.
  const inFolder = await tool("import_scene", {
    space: "nowhere",
    folderId: mine.id,
    scene: { elements: [] },
  })
  expect(inFolder.space).toBe("private")
}, 30_000)

test("search_drawings ranks visible matches in the requested space before limiting", async () => {
  const base = { space: "team", name: "Orbit", createdBy: member.id }
  await db.insert(drawings).values([
    {
      ...base,
      id: "title",
      name: "Orbit map",
      createdBy: null,
      updatedAt: new Date(0),
    },
    { ...base, id: "recent", searchText: "A map", updatedAt: new Date(2) },
    { ...base, id: "older", searchText: "A map", updatedAt: new Date(1) },
    { ...base, id: "outside", name: "Orbit map", space: "private" },
    { ...base, id: "trashed", name: "Orbit map", deletedAt: new Date() },
    {
      ...base,
      id: "beyond",
      searchText: `${"x".repeat(LIST_SEARCH_TEXT_LENGTH)}map`,
    },
  ])
  const found = await tool("search_drawings", {
    query: "MAP orbit",
    space: "Team",
    limit: 2,
  })
  expect(found.total).toBe(3)
  expect(found.drawings).toMatchObject([
    { id: "title", match: "name", creator: "Former member" },
    { id: "recent", match: "text", snippet: "A map", creator: "B" },
  ])
})

test("an ambiguous name or a space the caller is not in is refused", async () => {
  const before = await drawingCount()
  expect(
    await refused("create_drawing", {
      name: "Nope",
      space: "Shared",
      elements: [{ type: "rectangle" }],
      feedback: false,
    }),
  ).toMatch(/shared-1.*shared-2/)
  expect(await refused("list_drawings", { space: "shared" })).toMatch(
    /more than one/i,
  )
  // Not in Ops: by name or id, it reads as if it did not exist.
  for (const space of ["Ops", "ops", "nowhere"]) {
    expect(
      await refused("import_scene", { space, scene: { elements: [] } }),
    ).toMatch(/list_spaces/)
  }
  expect(await refused("list_folders", { space: "Ops" })).toMatch(/list_spaces/)
  expect(await drawingCount()).toBe(before)
}, 30_000)

test("the id team outside Team never resolves to another space named Team", async () => {
  const outsider = { id: "member-c", email: "c@example.com", name: "C" }
  await db.insert(users).values(outsider)
  await db.insert(spaces).values({ id: "lookalike", name: "Team" })
  await db
    .insert(spaceMembers)
    .values({ spaceId: "lookalike", userId: outsider.id })
  expect(await refused("list_drawings", { space: "team" }, outsider)).toMatch(
    /list_spaces/,
  )
}, 30_000)

test("list_drawings counts every match and returns the newest up to limit", async () => {
  const folder = await tool("create_folder", { name: "Pages", space: "design" })
  await db.insert(drawings).values(
    [1, 2, 3].map((day) => ({
      id: `page-${day}`,
      name: `Page ${day}`,
      space: "design",
      folderId: folder.id,
      createdBy: member.id,
      updatedAt: new Date(Date.UTC(2020, 0, day)),
    })),
  )
  const listed = await tool("list_drawings", { folderId: folder.id, limit: 2 })
  expect(listed.total).toBe(3)
  expect(listed.drawings).toMatchObject([
    { id: "page-3", folder: "Pages", creator: "B" },
    { id: "page-2" },
  ])
  expect(await tool("list_drawings", { folderId: "none" })).toEqual({
    total: 0,
    drawings: [],
  })
})

test("list_drawings keeps one order for drawings edited at the same time", async () => {
  const folder = await tool("create_folder", { name: "Tied", space: "design" })
  await db.insert(drawings).values(
    ["c", "a", "d", "b"].map((id) => ({
      id: `tied-${id}`,
      name: id,
      space: "design",
      folderId: folder.id,
      createdBy: member.id,
      updatedAt: new Date(0),
    })),
  )
  const { drawings: listed } = await tool("list_drawings", {
    folderId: folder.id,
    limit: 3,
  })
  expect(listed.map(({ name }: { name: string }) => name)).toEqual([
    "a",
    "b",
    "c",
  ])
})

test("read_drawing counts only open threads on the requested drawing", async () => {
  const create = (name: string, folderId?: string) =>
    tool("import_scene", { name, folderId, scene: { elements: [] } })
  const folder = await tool("create_folder", { name: "Notes" })
  const root = await create("Root")
  const nested = await create("Nested", folder.id)
  const add = (id: string) => tool("add_comment", { id, body: "Note" })
  const read = async (id: string) => {
    const result = await call("read_drawing", { id })
    expect(result.isError).not.toBe(true)
    return result.content[0].text
  }

  await add(nested.id)
  const resolved = await add(root.id)
  await tool("resolve_comment", { threadId: resolved.threadId })
  expect(await read(root.id)).not.toContain("open comment")
  await add(root.id)
  await add(root.id)
  expect(await read(root.id)).toContain(
    "2 open comment threads (see list_comments).",
  )
  expect(await read(nested.id)).toContain(
    "1 open comment thread (see list_comments).",
  )
})
