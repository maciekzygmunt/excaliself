// @vitest-environment node
import { and, eq } from "drizzle-orm"
import { beforeAll, expect, test, vi } from "vitest"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import {
  drawings,
  folders,
  shares,
  spaceMembers,
  spaces,
  users,
} from "@/db/schema"
import { createRoomRegistry } from "@/features/collab/room-session"
import { createThread, listThreads } from "@/features/comments/store"
import {
  moveDrawingsToFolder,
  starDrawings,
  trashDrawings,
} from "@/features/drawings/bulk"
import { insertDrawing } from "@/features/drawings/create"
import { copyDrawing } from "@/features/drawings/duplicate"
import { listDrawings } from "@/features/drawings/list"
import { importDrawing } from "@/features/drawings/scene-import"
import { updateDrawingFields } from "@/features/drawings/update"
import { insertFolder } from "@/features/folders/create"
import { listFolders } from "@/features/folders/list"
import {
  createShareLink,
  getShareLink,
  regenerateShareLink,
  setShareLinkPermission,
  stopSharingDrawing,
} from "@/features/shares/store"
import { destroyTrashUnit } from "@/features/trash/destroy"
import { restoreDrawingUnit, restoreFolderUnit } from "@/features/trash/restore"
import { trashDrawingUnit, trashFolderUnit } from "@/features/trash/trash"
import { visibleTo } from "./access"
import { moveDrawingsToSpace, moveToSpace } from "./move-to-space"

vi.mock("@/db", () => ({ db: undefined }))

// A student: views "class", edits "club".
const student = "student"

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db
    .insert(users)
    .values({ id: student, email: "s@example.com", name: "S" })
  await db.insert(spaces).values([
    { id: "class", name: "Class" },
    { id: "club", name: "Club" },
  ])
  await db.insert(spaceMembers).values([
    { spaceId: "class", userId: student, permission: "view" },
    { spaceId: "club", userId: student },
  ])
  const trashed = { deletedAt: new Date() }
  await db.insert(folders).values([
    { id: "unit", name: "Unit", space: "class" },
    {
      id: "old-unit",
      name: "Old",
      space: "class",
      trashRootId: "old-unit",
      ...trashed,
    },
  ])
  const scene = JSON.stringify({ elements: [], appState: {} })
  await db.insert(drawings).values([
    // Made by the student, which gives no extra rights.
    {
      id: "lesson",
      name: "Lesson",
      space: "class",
      data: scene,
      createdBy: student,
    },
    {
      id: "old-lesson",
      name: "Old",
      space: "class",
      data: scene,
      trashRootId: "old-lesson",
      ...trashed,
    },
    {
      id: "mine",
      name: "Mine",
      space: "private",
      data: scene,
      createdBy: student,
    },
    { id: "club-plan", name: "Plan", space: "club", data: scene },
  ])
  await db.insert(shares).values({
    id: "share",
    token: "secret",
    drawingId: "lesson",
    audience: "anyone",
    permission: "edit",
    createdAt: new Date(),
  })
}, 30_000)

const content = {
  elements: [],
  appState: {},
  files: {},
  filesFailedToEmbed: [],
}

/** Runs a write with edit rights in "class", then rolls it all back. */
async function asEditor(write: (tx: Db) => Promise<unknown>) {
  const undo = new Error("undo")
  await expect(
    db.transaction(async (tx) => {
      await tx
        .update(spaceMembers)
        .set({ permission: "edit" })
        .where(eq(spaceMembers.spaceId, "class"))
      await write(tx)
      throw undo
    }),
  ).rejects.toBe(undo)
}

// Every write a member can start, aimed at the space the student only views.
const writes: Record<string, (db: Db) => Promise<unknown>> = {
  "create a drawing": (db) =>
    insertDrawing(db, student, {
      name: "New",
      folderId: null,
      space: "class",
      elements: [],
    }),
  "create a drawing in a folder": (db) =>
    insertDrawing(db, student, {
      name: "New",
      folderId: "unit",
      space: "private",
      elements: [],
    }),
  "import a file": (db) =>
    importDrawing(db, student, {
      name: "New",
      folderId: null,
      space: "class",
      lastModified: 0,
      content,
    }),
  "duplicate a drawing": (db) => copyDrawing(db, student, "lesson", null),
  "rename a drawing": (db) =>
    updateDrawingFields(db, student, "lesson", { name: "Hacked" }),
  "move a drawing to a folder": (db) =>
    moveDrawingsToFolder(db, student, ["lesson"], "unit"),
  "trash a drawing": (db) => trashDrawingUnit(db, student, "lesson"),
  "trash drawings in bulk": (db) => trashDrawings(db, student, ["lesson"]),
  "restore a drawing": (db) => restoreDrawingUnit(db, student, "old-lesson"),
  "delete a drawing forever": (db) =>
    destroyTrashUnit(db, student, "old-lesson"),
  "create a folder": (db) =>
    insertFolder(db, student, { name: "New", parentId: null, space: "class" }),
  "trash a folder": (db) => trashFolderUnit(db, student, "unit"),
  "restore a folder": (db) => restoreFolderUnit(db, student, "old-unit"),
  "move a drawing out": (db) =>
    moveToSpace(
      db,
      student,
      { type: "drawing", id: "lesson" },
      "club",
      null,
      "class",
    ),
  "move a folder out": (db) =>
    moveToSpace(
      db,
      student,
      { type: "folder", id: "unit" },
      "club",
      null,
      "class",
    ),
  "move their own drawing in": (db) =>
    moveToSpace(db, student, { type: "drawing", id: "mine" }, "class", null),
  "move drawings in, in bulk": (db) =>
    moveDrawingsToSpace(db, student, ["club-plan"], "class", "club"),
  "make a share link": (db) =>
    createShareLink(db, student, "lesson", "anyone", "edit"),
  "change a share link": (db) =>
    setShareLinkPermission(db, student, "lesson", "view"),
  "regenerate a share link": (db) => regenerateShareLink(db, student, "lesson"),
  "stop a share link": (db) =>
    stopSharingDrawing(
      db,
      student,
      "lesson",
      createRoomRegistry(vi.fn(), vi.fn()),
    ),
}

test.each(Object.keys(writes))("a view-only member can't %s", async (name) => {
  const state = async () => ({
    drawings: await db.select().from(drawings).orderBy(drawings.id),
    folders: await db.select().from(folders).orderBy(folders.id),
    shares: await db.select().from(shares),
  })
  const before = await state()

  await expect(writes[name](db)).rejects.toThrow(/not found|only view/)

  expect(await state()).toEqual(before)

  // The same write works for an editor, so the permission is what stopped it.
  await asEditor((tx) => writes[name](tx))
})

test("a view-only member sees, stars and comments on the space's drawings", async () => {
  const listed = (await listDrawings(db, student)).map((d) => d.id)
  expect(listed).toContain("lesson")
  expect((await listFolders(db, student)).map((f) => f.id)).toContain("unit")

  await starDrawings(db, student, ["lesson"], true)
  await createThread(db, student, {
    drawingId: "lesson",
    anchor: { x: 0, y: 0 },
    body: "Why?",
  })

  expect(await listThreads(db, student, "lesson")).toHaveLength(1)
})

test("a view-only member can't open what is in the space's trash", async () => {
  const opened = () =>
    db
      .select({ id: drawings.id })
      .from(drawings)
      .where(and(eq(drawings.id, "old-lesson"), visibleTo(drawings, student)))

  expect(await opened()).toEqual([])
  await expect(listThreads(db, student, "old-lesson")).rejects.toThrow(
    "not found",
  )
})

// An edit link would let them past the permission, so they never see it.
test("a view-only member doesn't see the drawing's share link", async () => {
  expect(await getShareLink(db, student, "lesson")).toBeNull()
})

test("the permission counts per space, and an admin always edits", async () => {
  await updateDrawingFields(db, student, "club-plan", { name: "New plan" })

  await db.update(users).set({ role: "admin" }).where(eq(users.id, student))
  await updateDrawingFields(db, student, "lesson", { name: "New lesson" })

  expect(
    await db
      .select({ name: drawings.name })
      .from(drawings)
      .where(and(eq(drawings.id, "lesson"), eq(drawings.name, "New lesson"))),
  ).toHaveLength(1)
})
