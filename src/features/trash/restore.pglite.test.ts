// @vitest-environment node
import { eq, inArray } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders, spaceMembers, users } from "@/db/schema"
import {
  restoreDrawingUnit,
  restoreDrawingUnits,
  restoreFolderUnit,
} from "./restore"
import { trashDrawingUnit, trashFolderUnit } from "./trash"

const ada = { id: "ada", email: "ada@example.com", name: "Ada" }
const bea = { id: "bea", email: "bea@example.com", name: "Bea" }

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values([ada, bea])
  await db.insert(spaceMembers).values([
    { spaceId: "team", userId: ada.id },
    { spaceId: "team", userId: bea.id },
  ])
}, 30_000)

const folder = (id: string, space: string, parentId: string | null = null) => ({
  id,
  name: id,
  space,
  parentId,
  createdBy: ada.id,
})
const drawing = (id: string, space: string, folderId: string | null) => ({
  id,
  name: id,
  space,
  folderId,
  createdBy: ada.id,
})
const trashed = (id: string) => ({
  deletedAt: new Date(),
  trashRootId: id,
  deletedBy: ada.id,
})

const folderOf = async (ids: string[]) =>
  Object.fromEntries(
    (
      await db
        .select({ id: drawings.id, folderId: drawings.folderId })
        .from(drawings)
        .where(inArray(drawings.id, ids))
    ).map((row) => [row.id, row.folderId]),
  )

test("drawings restored together each land in their own nearest live folder", async () => {
  await db
    .insert(folders)
    .values([
      folder("live", "team"),
      folder("outer", "team"),
      folder("inner", "team", "outer"),
      folder("alone", "team"),
      folder("mine", "private"),
    ])
  await db
    .insert(drawings)
    .values([
      drawing("in-live", "team", "live"),
      drawing("in-inner", "team", "inner"),
      drawing("in-alone", "team", "alone"),
      drawing("at-root", "team", null),
      drawing("in-mine", "private", "mine"),
    ])
  const ids = ["in-live", "in-inner", "in-alone", "at-root", "in-mine"]
  for (const id of ids) await trashDrawingUnit(db, ada.id, id)
  await trashFolderUnit(db, ada.id, "inner")
  await trashFolderUnit(db, ada.id, "alone")

  expect(await restoreDrawingUnits(db, ada.id, ids)).toEqual({
    originalFolderGone: false,
  })

  expect(await folderOf(ids)).toEqual({
    "in-live": "live",
    "in-inner": "outer",
    "in-alone": null,
    "at-root": null,
    "in-mine": "mine",
  })
  const marks = await db
    .select({
      deletedAt: drawings.deletedAt,
      trashRootId: drawings.trashRootId,
      deletedBy: drawings.deletedBy,
    })
    .from(drawings)
    .where(inArray(drawings.id, ids))
  for (const row of marks)
    expect(row).toEqual({ deletedAt: null, trashRootId: null, deletedBy: null })
}, 30_000)

test("a Team drawing never lands under a Private folder, even when a folder chain crosses spaces", async () => {
  await db
    .insert(folders)
    .values([
      folder("p-live", "private"),
      { ...folder("t-child", "team", "p-live"), ...trashed("t-child") },
    ])
  await db
    .insert(drawings)
    .values({ ...drawing("crossed", "team", "t-child"), ...trashed("crossed") })

  await restoreDrawingUnit(db, bea.id, "crossed")

  expect(await folderOf(["crossed"])).toEqual({ crossed: null })
}, 30_000)

test("a Team folder unit restores whole for any member, under the nearest live folder", async () => {
  await db
    .insert(folders)
    .values([
      folder("top", "team"),
      folder("mid", "team", "top"),
      folder("unit", "team", "mid"),
      folder("unit-child", "team", "unit"),
    ])
  await db.insert(drawings).values(drawing("swept", "team", "unit-child"))
  await trashFolderUnit(db, ada.id, "unit")
  await trashFolderUnit(db, ada.id, "mid")

  expect(await restoreFolderUnit(db, bea.id, "unit")).toEqual({
    originalParentGone: false,
    drawingIds: ["swept"],
  })

  const rows = await db
    .select({
      id: folders.id,
      parentId: folders.parentId,
      deletedAt: folders.deletedAt,
    })
    .from(folders)
    .where(inArray(folders.id, ["unit", "unit-child"]))
    .orderBy(folders.id)
  expect(rows).toEqual([
    { id: "unit", parentId: "top", deletedAt: null },
    { id: "unit-child", parentId: "unit", deletedAt: null },
  ])
  const [swept] = await db
    .select({ deletedAt: drawings.deletedAt })
    .from(drawings)
    .where(eq(drawings.id, "swept"))
  expect(swept?.deletedAt).toBeNull()
}, 30_000)

test("another member's Private trash can't be restored", async () => {
  await db.insert(drawings).values(drawing("adas", "private", null))
  await db.insert(folders).values(folder("adas-folder", "private"))
  await trashDrawingUnit(db, ada.id, "adas")
  await trashFolderUnit(db, ada.id, "adas-folder")

  await expect(restoreDrawingUnit(db, bea.id, "adas")).rejects.toThrow(
    "Drawing not found",
  )
  await expect(restoreFolderUnit(db, bea.id, "adas-folder")).rejects.toThrow(
    "Folder not found",
  )
}, 30_000)
