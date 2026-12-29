// @vitest-environment node
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server"
import { and, eq } from "drizzle-orm"
import { beforeAll, expect, onTestFinished, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders, spaceMembers, spaces, users } from "@/db/schema"
import { listUpdates } from "@/features/list-updates/hub"
import { drawingsChanged } from "@/features/list-updates/protocol"
import { createMcpServer } from "./tools"

vi.mock("@/db", () => ({ db: undefined }))

const origin = "http://localhost"
const member = { id: "member-m", email: "m@example.com", name: "M" }
let db: Db
let rpcId = 0

beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(member)
  await db.insert(spaces).values([
    { id: "design", name: "Design" },
    { id: "ops", name: "Ops" },
    { id: "sales", name: "Sales" },
  ])
  await db.insert(spaceMembers).values(
    ["team", "design", "sales"].map((spaceId) => ({
      spaceId,
      userId: member.id,
    })),
  )
}, 30_000)

async function call(name: string, args: object) {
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

async function tool(name: string, args: object) {
  const result = await call(name, args)
  expect(result.isError, result.content[0].text).not.toBe(true)
  return JSON.parse(result.content[0].text)
}

async function refused(name: string, args: object) {
  const result = await call(name, args)
  expect(result.isError).toBe(true)
  return result.content[0].text
}

const placeOf = async (id: string) =>
  (
    await db
      .select({ space: drawings.space, folderId: drawings.folderId })
      .from(drawings)
      .where(eq(drawings.id, id))
  )[0]

const newDrawing = async (space: string, folderId?: string) =>
  (
    await tool("import_scene", {
      name: "Plan",
      space,
      folderId,
      scene: { elements: [] },
    })
  ).id as string

test("move_drawing names the drawing only to the tabs of those who see it", async () => {
  const mine = await newDrawing("private")
  const shared = await newDrawing("team")
  const notify = vi.spyOn(listUpdates, "notify")
  onTestFinished(() => notify.mockRestore())

  await tool("move_drawing", { id: mine })
  await tool("move_drawing", { id: shared })
  await refused("move_drawing", { id: "missing" })
  expect(notify.mock.calls).toEqual([
    [drawingsChanged([mine]), { to: [member.id] }],
    [
      drawingsChanged([shared]),
      { to: expect.arrayContaining([member.id, demoAdmin.id]) },
    ],
  ])
}, 30_000)

test("move_drawing moves between folders without toSpace; with its own Space as toSpace it moves nothing", async () => {
  const id = await newDrawing("team")
  const folder = await tool("create_folder", { name: "Specs", space: "team" })
  await tool("move_drawing", { id, folderId: folder.id })
  expect(await placeOf(id)).toEqual({ space: "team", folderId: folder.id })

  expect(await refused("move_drawing", { id, toSpace: "team" })).toMatch(
    /already in "Team"/,
  )
  expect(await placeOf(id)).toEqual({ space: "team", folderId: folder.id })
}, 30_000)

test("a move to another shared Space moves nothing until it is confirmed with the preview's ids", async () => {
  const id = await newDrawing("team")
  const target = await tool("create_folder", { name: "In", space: "design" })

  const preview = await tool("move_drawing", {
    id,
    toSpace: "Design",
    folderId: target.id,
  })
  expect(preview).toMatchObject({
    moved: false,
    name: "Plan",
    from: { id: "team", name: "Team" },
    to: { id: "design", name: "Design" },
    folder: "In",
    confirm: {
      id,
      toSpace: "design",
      confirmFromSpace: "team",
      folderId: target.id,
      receipt: expect.any(String),
    },
  })
  expect(preview.warning).toMatch(/lose access.*comments.*guest links/i)
  expect(await placeOf(id)).toEqual({ space: "team", folderId: null })

  const done = await tool("move_drawing", preview.confirm)
  expect(done).toMatchObject({ moved: true, to: { id: "design" }, drawings: 1 })
  expect(await placeOf(id)).toEqual({ space: "design", folderId: target.id })

  // The same confirm again is stale: the drawing is no longer in Team.
  expect(await refused("move_drawing", preview.confirm)).toMatch(
    /Nothing moved.*no longer in "Team"/,
  )
  expect(await placeOf(id)).toEqual({ space: "design", folderId: target.id })
}, 30_000)

test("a move preview treats hidden and trashed drawings as missing", async () => {
  await db.insert(drawings).values([
    { id: "hidden", name: "Hidden", space: "ops" },
    { id: "trashed", name: "Old", space: "team", deletedAt: new Date() },
  ])
  for (const id of ["missing", "hidden", "trashed"]) {
    expect(await refused("move_drawing", { id, toSpace: "design" })).toBe(
      "No drawing has that id. Find one with list_drawings or search_drawings.",
    )
  }
}, 30_000)

test("moves into or out of Private and foreign Spaces are refused", async () => {
  const mine = await newDrawing("private")
  const shared = await newDrawing("team")
  const teamFolder = await tool("create_folder", { name: "T", space: "team" })

  expect(await refused("move_drawing", { id: mine, toSpace: "team" })).toMatch(
    /out of "private"/,
  )
  expect(
    await refused("move_drawing", { id: shared, toSpace: "private" }),
  ).toMatch(/into "private"/)
  // Not in Ops: it reads as missing.
  expect(await refused("move_drawing", { id: shared, toSpace: "ops" })).toMatch(
    /list_spaces/,
  )
  // The destination folder must be in the destination Space.
  expect(
    await refused("move_drawing", {
      id: shared,
      toSpace: "design",
      folderId: teamFolder.id,
    }),
  ).toMatch(/No folder in "Design"/)

  expect(await placeOf(mine)).toEqual({ space: "private", folderId: null })
  expect(await placeOf(shared)).toEqual({ space: "team", folderId: null })
}, 30_000)

test("a confirm whose destination the member left moves nothing, even to a Space named like its id", async () => {
  await db.insert(spaces).values([
    { id: "vault", name: "Vault" },
    { id: "decoy", name: "vault" },
  ])
  await db
    .insert(spaceMembers)
    .values(
      ["vault", "decoy"].map((spaceId) => ({ spaceId, userId: member.id })),
    )
  const id = await newDrawing("team")
  const { confirm } = await tool("move_drawing", { id, toSpace: "vault" })
  expect(confirm.toSpace).toBe("vault")

  await db
    .delete(spaceMembers)
    .where(
      and(
        eq(spaceMembers.spaceId, "vault"),
        eq(spaceMembers.userId, member.id),
      ),
    )
  expect(await refused("move_drawing", confirm)).toMatch(/Nothing moved/)
  expect(await placeOf(id)).toEqual({ space: "team", folderId: null })
}, 30_000)

test("move_folder takes the folder and its contents to another shared Space once confirmed", async () => {
  const root = await tool("create_folder", { name: "Client", space: "team" })
  const child = await tool("create_folder", {
    name: "Sub",
    parentId: root.id,
  })
  const inside = await newDrawing("team", child.id)
  const parent = await tool("create_folder", { name: "Dest", space: "design" })

  const preview = await tool("move_folder", {
    id: root.id,
    toSpace: "design",
    parentId: parent.id,
  })
  expect(preview).toMatchObject({
    moved: false,
    name: "Client",
    confirm: {
      id: root.id,
      toSpace: "design",
      confirmFromSpace: "team",
      parentId: parent.id,
      receipt: expect.any(String),
    },
  })
  expect(await placeOf(inside)).toEqual({ space: "team", folderId: child.id })

  expect(await tool("move_folder", preview.confirm)).toMatchObject({
    moved: true,
    drawings: 1,
  })
  expect(await placeOf(inside)).toEqual({ space: "design", folderId: child.id })
  const [moved] = await db
    .select({ space: folders.space, parentId: folders.parentId })
    .from(folders)
    .where(eq(folders.id, root.id))
  expect(moved).toEqual({ space: "design", parentId: parent.id })

  expect(await refused("move_folder", preview.confirm)).toMatch(/Nothing moved/)
  expect(
    await refused("move_folder", { id: root.id, toSpace: "design" }),
  ).toMatch(/already in "Design"/)
}, 30_000)

test("a confirm moves nothing unless it matches a recent preview exactly", async () => {
  const id = await newDrawing("team")
  const other = await newDrawing("team")
  const target = await tool("create_folder", { name: "Dst", space: "design" })
  const elsewhere = await tool("create_folder", {
    name: "Alt",
    space: "design",
  })
  const { confirm } = await tool("move_drawing", {
    id,
    toSpace: "design",
    folderId: target.id,
  })
  const { receipt, ...rest } = confirm
  const [expires, signature] = receipt.split(".")

  const mismatches = [
    // Missing or partial confirm arguments never fall back to a plain move.
    rest,
    { id, receipt },
    { id, confirmFromSpace: "team", receipt },
    { ...confirm, toSpace: undefined },
    // Changed item, destination, folder, or receipt.
    { ...confirm, id: other },
    { ...confirm, toSpace: "sales" },
    { ...confirm, toSpace: "Design" },
    { ...confirm, folderId: elsewhere.id },
    { ...confirm, folderId: undefined },
    { ...confirm, receipt: `${Number(expires) + 1}.${signature}` },
    { ...confirm, receipt: `${expires}.${signature.slice(1)}x` },
  ]
  for (const args of mismatches)
    expect(await refused("move_drawing", args)).toMatch(/Nothing moved/)
  // A folder's receipt doesn't confirm a drawing, nor the reverse.
  expect(
    await refused("move_folder", { ...rest, parentId: target.id, receipt }),
  ).toMatch(/Nothing moved/)
  expect(await placeOf(id)).toEqual({ space: "team", folderId: null })
  expect(await placeOf(other)).toEqual({ space: "team", folderId: null })

  // Expired.
  vi.useFakeTimers({ toFake: ["Date"] })
  try {
    vi.setSystemTime(Date.now() + 11 * 60_000)
    expect(await refused("move_drawing", confirm)).toMatch(/last 10 minutes/)
  } finally {
    vi.useRealTimers()
  }
  expect(await placeOf(id)).toEqual({ space: "team", folderId: null })

  await tool("move_drawing", confirm)
  expect(await placeOf(id)).toEqual({ space: "design", folderId: target.id })
}, 30_000)
