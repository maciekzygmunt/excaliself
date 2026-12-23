// @vitest-environment node
import { beforeAll, expect, test } from "vitest"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders, spaceMembers, users } from "@/db/schema"
import { listTrash } from "./list"
import { trashDrawingUnit, trashFolderUnit } from "./trash"

const ada = { id: "ada", email: "ada@example.com", name: "Ada" }

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(ada)
  await db.insert(spaceMembers).values({ spaceId: "team", userId: ada.id })
}, 30_000)

test("a folder unit counts what it swept; totals count every Private row", async () => {
  const row = (id: string, space: string) => ({
    id,
    name: id,
    space,
    createdBy: ada.id,
  })
  await db
    .insert(folders)
    .values([
      row("p-outer", "private"),
      { ...row("p-inner", "private"), parentId: "p-outer" },
      row("t-outer", "team"),
    ])
  await db
    .insert(drawings)
    .values([
      { ...row("p-1", "private"), folderId: "p-outer" },
      { ...row("p-2", "private"), folderId: "p-inner" },
      { ...row("p-alone", "private"), folderId: "p-inner" },
      { ...row("t-1", "team"), folderId: "t-outer" },
      row("live", "private"),
    ])
  // Its own unit, though it sits inside p-outer.
  await trashDrawingUnit(db, ada.id, "p-alone")
  await trashFolderUnit(db, ada.id, "p-outer")
  await trashFolderUnit(db, ada.id, "t-outer")

  const trash = await listTrash(db, ada.id)

  expect(trash.drawings.map((d) => [d.id, d.deletedByName])).toEqual([
    ["p-alone", "Ada"],
  ])
  expect(
    trash.folders
      .map((f) => [f.id, f.itemCount, f.drawingCount])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  ).toEqual([
    ["p-outer", 3, 2],
    ["t-outer", 1, 1],
  ])
  expect(trash.totals).toEqual({ drawings: 3, folders: 2 })
}, 30_000)
