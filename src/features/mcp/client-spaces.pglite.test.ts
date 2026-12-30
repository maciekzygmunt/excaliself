// @vitest-environment node
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/server"
import { and, eq, sql } from "drizzle-orm"
import { beforeAll, expect, test, vi } from "vitest"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import {
  comments,
  commentThreads,
  drawings,
  folders,
  libraryItems,
  spaceMembers,
  spaces,
  users,
} from "@/db/schema"
import {
  createAccessToken,
  memberForToken,
} from "@/features/access-tokens/tokens"
import { rooms } from "@/features/collab/room-registry"
import type { Room } from "@/features/collab/room-session"
import { drawingEdits } from "@/features/drawing-edits/store"
import {
  clientSpacesSchema,
  requireOwnSpaces,
} from "@/features/spaces/client-spaces"
import { mcpHandler } from "@/routes/api/mcp"
import * as spaceTools from "./spaces"
import { createMcpServer } from "./tools"

vi.mock("@/db", () => ({
  get db() {
    return db
  },
}))
vi.mock("@/env", () => ({ env: {} }))

// An admin, who is in every shared Space, with a client limited to "work".
const admin = { id: "boss", email: "boss@example.com", name: "Boss" }
const origin = "http://localhost"
const limited = ["work"]
let db: Db
let rpcId = 0

const scene = JSON.stringify({
  elements: [
    { id: "box", type: "rectangle", x: 0, y: 0, width: 80, height: 40 },
  ],
  appState: {},
})
const trashed = (id: string) => ({ deletedAt: new Date(), trashRootId: id })
const inSpace = (space: string) => ({ space, createdBy: admin.id })

beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values({ ...admin, role: "admin" })
  await db.insert(spaces).values([
    { id: "work", name: "Work" },
    { id: "secret", name: "Secret" },
    // Named like the built-in Space the create tools default to.
    { id: "decoy", name: "Private" },
  ])
  await db.insert(folders).values(
    ["work", "secret", "private"].flatMap((space) => [
      { id: `${space}-folder`, name: "Folder", ...inSpace(space) },
      {
        id: `${space}-old-folder`,
        name: "Old folder",
        ...inSpace(space),
        ...trashed(`${space}-old-folder`),
      },
    ]),
  )
  await db.insert(drawings).values(
    ["work", "secret", "private"].flatMap((space) => [
      { id: `${space}-doc`, name: "Findme", data: scene, ...inSpace(space) },
      {
        id: `${space}-old-doc`,
        name: "Old",
        data: scene,
        ...inSpace(space),
        ...trashed(`${space}-old-doc`),
      },
    ]),
  )
  for (const space of ["work", "secret", "private"]) {
    const at = { createdAt: new Date() }
    await db.insert(commentThreads).values({
      id: `${space}-thread`,
      drawingId: `${space}-doc`,
      createdBy: admin.id,
      x: 0,
      y: 0,
      lastActivityAt: at.createdAt,
      ...at,
    })
    await db.insert(comments).values({
      id: `${space}-comment`,
      threadId: `${space}-thread`,
      authorId: admin.id,
      body: "Hi",
      ...at,
    })
  }
  // In place for the limited calls too, so only the limit can refuse them.
  await call(db, null, "import_library", { library })
}, 30_000)

async function rpc(
  on: Db,
  spaceIds: string[] | null,
  method: string,
  params: object,
) {
  const server = createMcpServer(
    on,
    { ...admin, client: "test", spaceIds },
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
        body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
      }),
    )
    return (await response.json()).result
  } finally {
    await server.close()
  }
}

type Result = { content: { text: string }[]; isError?: boolean }
const call = (
  on: Db,
  spaceIds: string[] | null,
  name: string,
  args: object,
): Promise<Result> => rpc(on, spaceIds, "tools/call", { name, arguments: args })

const elements = [{ type: "rectangle", id: "new", x: 0, y: 200, label: "New" }]
const libraryPlacement = [{ id: "item", x: 0, y: 0 }]
const library = {
  type: "excalidrawlib",
  version: 2,
  libraryItems: [
    {
      id: "item",
      status: "published",
      created: 1,
      elements: [
        { id: "a", type: "rectangle", x: 0, y: 0, width: 10, height: 10 },
      ],
    },
  ],
}

const propose = (drawingId: string) =>
  drawingEdits.propose({
    drawingId,
    userId: admin.id,
    client: "another client",
    summary: "Secret plan",
    changes: [],
    elements: [],
    files: [],
    base: {},
  }).id

/** The arguments an unlimited client's preview gives to confirm a move. */
async function confirmMove(tool: string, id: string, toSpace: string) {
  const preview = await call(db, null, tool, { id, toSpace })
  return JSON.parse(preview.content[0].text).confirm as object
}

// Every tool, aimed outside the limit. `space` is a shared Space the client
// was not given, or the admin's Private space.
const refusals: Record<
  string,
  (space: string) => object[] | Promise<object[]>
> = {
  read_drawing: (space) => [{ id: `${space}-doc` }],
  export_drawing: (space) => [{ id: `${space}-doc` }],
  export_scene: (space) => [{ id: `${space}-doc` }],
  preview_drawing: () => [{ libraryItems: libraryPlacement }],
  create_drawing: (space) => [
    { name: "New", elements, space },
    { name: "New", elements, folderId: `${space}-folder` },
  ],
  import_scene: (space) => [
    { scene, space },
    { scene, folderId: `${space}-folder` },
  ],
  list_library_items: () => [{}],
  import_library: () => [{ library }],
  preview_drawing_edit: (space) => [
    { id: `${space}-doc`, add: elements },
    { id: "work-doc", libraryItems: libraryPlacement },
  ],
  edit_drawing: (space) => [
    { id: `${space}-doc`, summary: "Change", add: elements },
  ],
  get_drawing_edit: (space) => [{ editId: propose(`${space}-doc`) }],
  create_folder: (space) => [
    { name: "New", space },
    { name: "New", parentId: `${space}-folder` },
  ],
  move_drawing: async (space) => [
    { id: `${space}-doc`, folderId: `${space}-folder` },
    ...(space === "private"
      ? []
      : [
          { id: `${space}-doc`, toSpace: "work" },
          { id: "work-doc", toSpace: space },
          await confirmMove("move_drawing", `${space}-doc`, "work"),
          await confirmMove("move_drawing", "work-doc", space),
        ]),
  ],
  move_folder: async (space) => [
    { id: `${space}-folder`, toSpace: "work" },
    { id: "work-folder", toSpace: space },
    await confirmMove("move_folder", `${space}-folder`, "work"),
    await confirmMove("move_folder", "work-folder", space),
  ],
  trash_drawing: (space) => [{ id: `${space}-doc` }],
  trash_folder: (space) => [{ id: `${space}-folder` }],
  restore_drawing: (space) => [{ id: `${space}-old-doc` }],
  restore_folder: (space) => [{ id: `${space}-old-folder` }],
  list_comments: (space) => [{ id: `${space}-doc` }],
  add_comment: (space) => [{ id: `${space}-doc`, body: "Hi" }],
  reply_to_comment: (space) => [{ threadId: `${space}-thread`, body: "Hi" }],
  resolve_comment: (space) => [{ threadId: `${space}-thread` }],
}
// These answer with less instead of refusing.
const lists = [
  "list_spaces",
  "list_drawings",
  "search_drawings",
  "list_folders",
]

test("the lists below cover every tool", async () => {
  const { tools } = await rpc(db, null, "tools/list", {})
  expect(tools.map((tool: { name: string }) => tool.name).sort()).toEqual(
    [...Object.keys(refusals), ...lists].sort(),
  )
})

const state = async () => ({
  drawings: await db.select().from(drawings).orderBy(drawings.id),
  folders: await db.select().from(folders).orderBy(folders.id),
  threads: await db.select().from(commentThreads).orderBy(commentThreads.id),
  comments: await db.select().from(comments).orderBy(comments.id),
  library: await db.select().from(libraryItems),
})

/** Answers a proposal, so edit_drawing doesn't wait for the member. */
const discardEdit = (drawingId: string) =>
  vi.waitFor(() => {
    const edit = drawingEdits.pending(admin.id, drawingId)
    if (!edit) throw new Error("No proposal yet")
    drawingEdits.decide(edit.id, admin.id, "discarded")
  })

test.each(
  Object.keys(refusals).flatMap((tool) =>
    // No client moves a folder into or out of Private: its own test is below.
    (tool === "move_folder" ? ["secret"] : ["secret", "private"]).map(
      (space) => [tool, space],
    ),
  ),
)("a limited client can't use %s in %s", async (tool, space) => {
  const calls = await refusals[tool](space)
  expect(calls).not.toHaveLength(0)
  for (const args of calls) {
    const before = await state()

    const refused = await call(db, limited, tool, args)

    expect(refused.isError, refused.content[0].text).toBe(true)
    expect(refused.content[0].text).not.toMatch(/Findme|Secret plan/)
    expect(await state()).toEqual(before)

    // The same call works without the limit, so the limit is what stopped it.
    const undo = new Error("undo")
    await expect(
      db.transaction(async (tx) => {
        const on = tx as unknown as Db
        if (tool === "get_drawing_edit") await discardEdit(`${space}-doc`)
        const [allowed] = await Promise.all([
          call(on, null, tool, args),
          tool === "edit_drawing" && discardEdit(`${space}-doc`),
        ])
        expect(allowed.isError, allowed.content[0].text).not.toBe(true)
        throw undo
      }),
    ).rejects.toBe(undo)
  }
})

test.each([
  [
    "out of",
    { id: "private-folder", toSpace: "work" },
    "No folder has that id",
  ],
  [
    "into",
    { id: "work-folder", toSpace: "private" },
    "No Space you can use has the id",
  ],
])(
  "no client moves a folder %s Private, and a limited one isn't told why",
  async (direction, args, hidden) => {
    const before = await state()

    const refused = await call(db, limited, "move_folder", args)
    expect(refused.isError).toBe(true)
    expect(refused.content[0].text).toContain(hidden)

    const unlimited = await call(db, null, "move_folder", args)
    expect(unlimited.isError).toBe(true)
    expect(unlimited.content[0].text).toContain(`${direction} "private"`)

    expect(await state()).toEqual(before)
  },
)

/** Calls a tool on work-doc, and runs `change` while it waits for the Room. */
async function callDuringChange(
  spaceIds: string[] | null,
  name: string,
  args: object,
  change: () => PromiseLike<unknown>,
) {
  let load = () => {}
  const loaded = new Promise<void>((resolve) => {
    load = resolve
  })
  const wait = vi.fn()
  const room = {
    get loaded() {
      wait()
      return loaded
    },
    elementsById: new Map(),
  }
  rooms.rooms.set("work-doc", room as unknown as Room)
  try {
    const result = call(db, spaceIds, name, { id: "work-doc", ...args })
    await vi.waitFor(() => expect(wait).toHaveBeenCalled())
    await change()
    load()
    return await result
  } finally {
    rooms.rooms.delete("work-doc")
  }
}

test.each([
  ["list_comments", {}],
  ["add_comment", { body: "Hi" }],
])(
  "%s is refused when the drawing leaves the limit during the Room wait",
  async (tool, args) => {
    const moveTo = (space: string) =>
      db.update(drawings).set({ space }).where(eq(drawings.id, "work-doc"))
    const result = await callDuringChange(limited, tool, args, () =>
      moveTo("secret"),
    )
    await moveTo("work")
    expect(result.isError).toBe(true)
    expect(result.content[0].text).toBe("Drawing not found")
  },
)

test("an edit can't use the library once the member left Team during the Room wait", async () => {
  const setRole = (role: "admin" | "user") =>
    db.update(users).set({ role }).where(eq(users.id, admin.id))
  const result = await callDuringChange(
    null,
    "preview_drawing_edit",
    { libraryItems: libraryPlacement },
    () => setRole("user"),
  )
  await setRole("admin")
  expect(result.isError).toBe(true)
  expect(result.content[0].text).toContain("only for members of Team")
})

test("a limited client lists and finds only its own Spaces", async () => {
  const list = async (tool: string, args: object = {}) =>
    JSON.parse((await call(db, limited, tool, args)).content[0].text)

  expect((await list("list_spaces")).spaces).toEqual([
    { id: "work", name: "Work", shared: true, permission: "edit" },
  ])
  const found = await Promise.all([
    call(db, limited, "list_drawings", {}),
    call(db, limited, "search_drawings", { query: "Findme" }),
    call(db, limited, "list_folders", {}),
  ])
  for (const { content } of found) {
    expect(content[0].text).toContain("work-")
    expect(content[0].text).not.toMatch(/secret-|private-/)
  }
})

test("only an allowed, exact private id skips Space discovery", async () => {
  const discover = vi.spyOn(spaceTools, "mcpSpaces")
  const list = (space: string, limit: string[] | null = null) =>
    call(db, limit, "list_folders", { space })
  try {
    for (const limit of [null, ["private"]]) {
      const result = await list("private", limit)
      expect(result.content[0].text).toContain("private-folder")
    }
    expect(discover.mock.calls.length).toBe(0)

    // The shared Space named Private makes a name ambiguous, even for an admin.
    for (const name of ["Private", " private "]) {
      const result = await list(name)
      expect(result.isError).toBe(true)
      expect(result.content[0].text).toContain("private, decoy")
    }
    const denied = await list("private", ["decoy"])
    expect(denied.isError).toBe(true)
    expect(denied.content[0].text).toContain("list_spaces")
    expect((await list("work")).content[0].text).toContain("work-folder")
    expect(discover.mock.calls.length).toBe(4)
  } finally {
    discover.mockRestore()
  }
})

test("without Private, a create with no Space fails instead of landing in another", async () => {
  // Also with the shared Space named "Private" in the limit.
  const result = await call(db, ["work", "decoy"], "create_folder", {
    name: "New",
  })

  expect(result.isError).toBe(true)
  expect(result.content[0].text).toContain("list_spaces")
})

test("a client limited to Private works there and nowhere else", async () => {
  const read = (id: string) =>
    call(db, ["private"], "read_drawing", { id: `${id}-doc` })

  expect((await read("private")).isError).not.toBe(true)
  expect((await read("work")).isError).toBe(true)
})

test("the limit never adds access: a Space the member left is gone", async () => {
  await db
    .insert(users)
    .values({ id: "guest", email: "guest@example.com", name: "Guest" })
  await db.insert(spaceMembers).values({ spaceId: "work", userId: "guest" })
  const { token } = await createAccessToken(db, "guest", {
    name: "CLI",
    spaceIds: ["work"],
  })
  const member = await memberForToken(db, token)
  expect(member).toMatchObject({ id: "guest", spaceIds: ["work"] })

  await db.delete(spaceMembers)

  expect(
    await spaceTools.mcpSpaces(db, { id: "guest", spaceIds: ["work"] }),
  ).toEqual([])
})

test("add_comment keeps SQL and revoked Space ids out of authenticated errors", async () => {
  const userId = "commenter"
  await db
    .insert(users)
    .values({ id: userId, email: "commenter@example.com", name: "Commenter" })
  const spaceIds = ["work", "secret"]
  await db
    .insert(spaceMembers)
    .values(spaceIds.map((spaceId) => ({ spaceId, userId })))
  const { token } = await createAccessToken(db, userId, {
    name: "CLI",
    spaceIds,
  })
  await db
    .delete(spaceMembers)
    .where(
      and(eq(spaceMembers.userId, userId), eq(spaceMembers.spaceId, "secret")),
    )

  const add = async (body: string) => {
    const response = await mcpHandler(
      new Request(`${origin}/api/mcp`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: ++rpcId,
          method: "tools/call",
          params: { name: "add_comment", arguments: { id: "work-doc", body } },
        }),
      }),
    )
    expect(response.status).toBe(200)
    return response.text()
  }

  expect(await add("Allowed")).toContain("threadId")
  expect(await db.$count(comments, eq(comments.authorId, userId))).toBe(1)
  const before = await db.$count(commentThreads)
  await db.execute(
    sql`alter table comments add constraint reject_body check (body <> 'blocked')`,
  )
  try {
    const failure = await add("blocked")
    expect(failure).toContain('"isError":true')
    expect(failure).not.toMatch(
      /secret|commenter|work-doc|blocked|CLI|query|params|insert|reject_body/i,
    )
    expect(failure).toContain("Could not add comment.")
    expect(await db.$count(commentThreads)).toBe(before)
  } finally {
    await db.execute(sql`alter table comments drop constraint reject_body`)
  }
})

test.each([
  [{ id: "missing" }, "No drawing has that id."],
  [{ id: "bad\0id" }, "null character"],
  [{ elementId: "gone" }, "No element has that id"],
  [{ body: " " }, "Write a comment first."],
  [{ body: "bad\0text" }, "null character"],
])("add_comment explains a refused input %j", async (args, message) => {
  const result = await call(db, limited, "add_comment", {
    id: "work-doc",
    body: "Hi",
    ...args,
  })
  expect(result.isError).toBe(true)
  expect(result.content[0].text).toContain(message)
})

test("add_comment hides a failed drawing lookup before the comment write", async () => {
  const add = () =>
    call(db, limited, "add_comment", { id: "work-doc", body: "Hi" })
  await db.execute(sql`alter table drawings rename column data to unavailable`)
  try {
    expect(await add()).toEqual({
      isError: true,
      content: [{ type: "text", text: "Could not add comment." }],
    })
  } finally {
    await db.execute(
      sql`alter table drawings rename column unavailable to data`,
    )
  }
  expect((await add()).isError).not.toBe(true)
})

test("add_comment checks the container id of bound text before the insert", async () => {
  const id = "bound-label"
  const containerId = "box\0id"
  const data = JSON.stringify({
    elements: [{ id: containerId }, { id: "label", containerId }],
  })
  await db
    .insert(drawings)
    .values({ id, name: "Bound label", data, ...inSpace("work") })
  const before = await db.$count(commentThreads)
  const result = await call(db, limited, "add_comment", {
    id,
    elementId: "label",
    body: "Hi",
  })
  expect(result.isError).toBe(true)
  expect(result.content[0].text).toContain("null character")
  expect(await db.$count(commentThreads)).toBe(before)
})

test("a member can pick only Spaces they can see, and never an empty list", async () => {
  await db
    .insert(users)
    .values({ id: "new", email: "n@example.com", name: "N" })
  await db.insert(spaceMembers).values({ spaceId: "work", userId: "new" })

  await requireOwnSpaces(db, "new", ["private", "work"])
  await requireOwnSpaces(db, "new", null)
  await expect(
    requireOwnSpaces(db, "new", ["work", "secret"]),
  ).rejects.toThrow()
  expect(clientSpacesSchema.safeParse([]).success).toBe(false)
  expect(clientSpacesSchema.safeParse(undefined).success).toBe(false)
})
