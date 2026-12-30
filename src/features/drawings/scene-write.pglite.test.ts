import { randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"
import { beforeAll, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import {
  drawingFiles,
  drawings,
  shares,
  spaceMembers,
  TEAM_SPACE,
  users,
} from "@/db/schema"
import { saveRoomFile } from "@/features/collab/room-file-store"
import {
  createRoomRegistry,
  joinRoom,
  receiveFromPeer,
  terminateRoom,
} from "@/features/collab/room-session"
import { loadRoomScene, saveRoomScene } from "@/features/collab/scene-store"
import { writeDeviceDrawing } from "@/features/offline/device-write"
import { createShareLink, stopSharingDrawing } from "@/features/shares/store"
import { readDrawingScene } from "./scene-read"
import { sceneRevision } from "./scene-revision"
import { writeDrawingScene } from "./scene-write"

// Three four-byte images fill a drawing.
vi.mock("@/features/collab/room-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/collab/room-files")>()),
  MAX_DRAWING_IMAGE_BYTES: 12,
}))

const owner = demoAdmin.id
const viewer = "viewer"
let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db
    .insert(users)
    .values({ id: viewer, name: viewer, email: "viewer@example.org" })
  await db
    .insert(spaceMembers)
    .values({ spaceId: TEAM_SPACE, userId: viewer, permission: "view" })
}, 30_000)

async function createDrawing(space = "private") {
  const id = randomUUID()
  await db
    .insert(drawings)
    .values({ id, name: id, createdBy: owner, space, updatedAt: new Date(0) })
  return id
}

const image = (fileId: string) => ({
  fileId,
  dataUrl: "data:image/png;base64,QUJDRA==",
})
const save = (
  id: string,
  ids: string[],
  uploads: string[] = ids,
  keepFileIds: string[] = [],
) =>
  writeDrawingScene(
    db,
    owner,
    {
      id,
      data: JSON.stringify({
        elements: ids.map((fileId) => ({ type: "image", fileId })),
      }),
      files: uploads.map(image),
      keepFileIds,
    },
    1024,
  )

const stored = async (id: string) =>
  (
    await db
      .select({ id: drawingFiles.fileId })
      .from(drawingFiles)
      .where(eq(drawingFiles.drawingId, id))
      .orderBy(drawingFiles.fileId)
  ).map((row) => row.id)

const drawing = async (id: string) =>
  (await db.select().from(drawings).where(eq(drawings.id, id)))[0]

test("a drawing with no files still saves its scene, search text and edit time", async () => {
  const id = await createDrawing()
  const data = JSON.stringify({ elements: [{ type: "text", text: "Login" }] })
  const result = await writeDrawingScene(
    db,
    owner,
    { id, data, files: [] },
    1024,
  )
  expect(result).toEqual({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: [],
    evictedFiles: [],
    updatedAt: expect.any(Date),
  })
  const row = await drawing(id)
  expect(row).toMatchObject({ data, searchText: "Login" })
  expect(row.updatedAt.getTime()).toBeGreaterThan(0)
})

test.each(["link", "team"])(
  "a %s drawing refuses solo saves and hides its status from non-editors",
  async (kind) => {
    const id = await createDrawing(kind === "team" ? TEAM_SPACE : "private")
    if (kind === "link")
      await db.insert(shares).values({ id, token: id, drawingId: id })
    const before = await drawing(id)
    expect(await save(id, ["late"])).toEqual({ status: "shared" })
    await expect(
      writeDrawingScene(
        db,
        viewer,
        { id, data: "{}", files: [image("late")] },
        1024,
      ),
    ).rejects.toThrow("Drawing not found")
    expect(await drawing(id)).toEqual(before)
    expect(await stored(id)).toEqual([])
  },
)

test("a trashed drawing is as inaccessible as a missing one", async () => {
  const id = await createDrawing()
  await db
    .update(drawings)
    .set({ deletedAt: new Date() })
    .where(eq(drawings.id, id))
  await expect(save(id, ["late"])).rejects.toThrow("Drawing not found")
  await expect(save(randomUUID(), ["late"])).rejects.toThrow(
    "Drawing not found",
  )
  expect(await stored(id)).toEqual([])
})

test("reconciliation keeps live and undo images and ignores other drawings", async () => {
  const other = await createDrawing()
  const solo = await createDrawing()
  await save(other, ["lost"])
  await save(solo, ["live", "undo", "drop"])
  // The tab hasn't fetched the live image yet. Its bytes must survive.
  expect(
    await save(solo, ["live", "lost", "new"], ["new"], ["undo"]),
  ).toMatchObject({
    status: "saved",
    missingFileIds: ["lost"],
    overCapFileIds: [],
    evictedFiles: [],
  })
  expect(await stored(solo)).toEqual(["live", "new", "undo"])
  expect(await stored(other)).toEqual(["lost"])
})

test("a deleted image frees room for a new upload", async () => {
  const id = await createDrawing()
  await save(id, ["a", "b", "deleted"])
  const data = JSON.stringify({
    elements: ["a", "b", "deleted", "new"].map((fileId) => ({
      type: "image",
      fileId,
      isDeleted: fileId === "deleted",
    })),
  })
  expect(
    await writeDrawingScene(
      db,
      owner,
      { id, data, files: [image("new")] },
      1024,
    ),
  ).toMatchObject({
    status: "saved",
    overCapFileIds: [],
  })
  expect(await stored(id)).toEqual(["a", "b", "new"])
})

test("invalid and oversized uploads leave their live images missing", async () => {
  const id = await createDrawing()
  const data = JSON.stringify({
    elements: ["lost", "bad", "big"].map((fileId) => ({
      type: "image",
      fileId,
    })),
  })
  const files = [
    { fileId: "bad", dataUrl: "data:text/html;base64,QQ==" },
    image("big"),
  ]
  expect(
    await writeDrawingScene(db, owner, { id, data, files }, 3),
  ).toMatchObject({
    status: "saved",
    missingFileIds: ["lost", "bad", "big"],
    overCapFileIds: [],
  })
  expect(await stored(id)).toEqual([])
})

test("repeated uploads count once and over-cap images aren't reported missing too", async () => {
  const id = await createDrawing()
  await save(id, ["a", "b"])
  expect(await save(id, ["a", "b", "fits", "over"])).toMatchObject({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: ["over"],
  })
  expect(await stored(id)).toEqual(["a", "b", "fits"])
})

test("an image kept for undo gives up its bytes to a new one at the cap", async () => {
  const id = await createDrawing()
  await save(id, ["a", "b", "undo"])
  expect(await save(id, ["a", "b", "new"], ["new"], ["undo"])).toMatchObject({
    status: "saved",
    overCapFileIds: [],
    evictedFiles: [image("undo")],
  })
  expect(await stored(id)).toEqual(["a", "b", "new"])
})

test("a failed file insert rolls back both the scene and file removal", async () => {
  const id = await createDrawing()
  await save(id, ["original"])
  const before = await drawing(id)
  // Duplicate file ids violate the per-drawing unique index.
  await expect(save(id, ["new"], ["new", "new"])).rejects.toThrow()
  expect(await drawing(id)).toEqual(before)
  expect(await stored(id)).toEqual(["original"])
})

test("unsharing protects a guest image through the final Room write and a failed flush", async () => {
  const id = await createDrawing()
  await createShareLink(db, owner, id, "anyone", "edit")
  const input = { id, data: '{"elements":[]}', files: [] }
  const draft = { ...input, name: id, baseRevision: await sceneRevision("{}") }
  const attempts: string[] = []
  let resumed: string | undefined
  let fail = true
  const registry = createRoomRegistry(
    (id) => loadRoomScene(db, id),
    async (id, elements, state) => {
      if (!attempts.length) {
        attempts.push(
          (await writeDrawingScene(db, owner, input, 1024, registry)).status,
        )
      }
      if (fail) throw new Error("flush failed")
      return saveRoomScene(db, id, elements, state)
    },
  )
  const peer = {
    id: "guest",
    bufferedAmount: 0,
    send: vi.fn(),
    publish: vi.fn(),
    subscribe: vi.fn(),
    close: vi.fn(),
  }
  await joinRoom(registry, id, peer, {
    userId: null,
    sessionId: null,
    displayName: null,
    image: null,
    canEdit: true,
    spaces: new Map(),
  })
  await saveRoomFile(db, id, {
    fileId: "guest-image",
    mimeType: "image/png",
    bytes: Buffer.from("ABCD"),
  })
  const element = {
    id: "picture",
    type: "image",
    fileId: "guest-image",
    version: 1,
    versionNonce: 7,
    index: "a0",
  }
  await receiveFromPeer(
    registry,
    id,
    peer,
    JSON.stringify({ type: "SCENE_UPDATE", payload: { elements: [element] } }),
  )
  const error = vi.spyOn(console, "error").mockImplementation(() => {})
  try {
    await stopSharingDrawing(db, owner, id, registry)
    expect(attempts).toEqual(["shared"])
    expect(registry.stoppingLinks.has(id)).toBe(false)
    expect(registry.rooms.has(id)).toBe(true)
    expect(await writeDeviceDrawing(db, owner, draft, 1024, registry)).toEqual({
      status: "shared",
    })
    expect(await stored(id)).toEqual(["guest-image"])
    await expect(
      writeDrawingScene(db, "other", input, 1024, registry),
    ).rejects.toThrow("Drawing not found")
    expect(await readDrawingScene(db, registry, "other", id)).toBeNull()
    await expect(readDrawingScene(db, registry, owner, id)).rejects.toThrow(
      "Drawing is still saving",
    )
    fail = false
    // Reload through the same path as the canvas while its DB scene is stale.
    expect((await drawing(id)).data).toBe("{}")
    resumed = (await readDrawingScene(db, registry, owner, id))?.data
    expect(registry.rooms.has(id)).toBe(false)
  } finally {
    error.mockRestore()
    await terminateRoom(registry, id)
  }
  expect(registry.rooms.has(id)).toBe(false)
  if (!resumed) throw new Error("Owner reload failed")
  const data = resumed
  expect(JSON.parse(data).elements).toMatchObject([{ fileId: "guest-image" }])
  expect(
    await writeDrawingScene(db, owner, { ...input, data }, 1024, registry),
  ).toMatchObject({ status: "saved", missingFileIds: [] })
  expect(await stored(id)).toEqual(["guest-image"])
})

test("a read says whether a link lets guests edit", async () => {
  const registry = createRoomRegistry(vi.fn(), vi.fn())
  const read = async (id: string) =>
    (await readDrawingScene(db, registry, owner, id))?.hasEditLink
  const [unshared, viewed, edited] = [
    await createDrawing(),
    await createDrawing(),
    await createDrawing(),
  ]
  await createShareLink(db, owner, viewed, "anyone", "view")
  await createShareLink(db, owner, edited, "anyone", "edit")

  expect(await read(unshared)).toBe(false)
  expect(await read(viewed)).toBe(false)
  expect(await read(edited)).toBe(true)
})
