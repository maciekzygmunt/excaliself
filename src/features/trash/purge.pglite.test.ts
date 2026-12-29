// @vitest-environment node
import { inArray, sql } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders } from "@/db/schema"
import { purgeExpiredTrash } from "./purge"

const NOW = new Date()
const daysAgo = (days: number) =>
  new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000)

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
}, 30_000)

test("a pass purges expired units, keeps what outlived them, and locks no other folder", async () => {
  const row = (id: string, deletedDaysAgo: number | null) => ({
    id,
    name: id,
    space: "team",
    createdBy: demoAdmin.id,
    ...(deletedDaysAgo !== null && {
      deletedAt: daysAgo(deletedDaysAgo),
      trashRootId: id,
    }),
  })
  await db
    .insert(folders)
    .values([
      row("expired", 31),
      { ...row("expired-child", 31), parentId: "expired" },
      { ...row("fresh-child", 5), parentId: "expired-child" },
      row("live", null),
      { ...row("live-child", null), parentId: "live" },
    ])
  await db.insert(drawings).values([
    { ...row("private-expired", 31), space: "private" },
    { ...row("d-expired", 31), folderId: "expired" },
    { ...row("d-fresh", 5), folderId: "expired" },
    { ...row("d-live", null), folderId: "live" },
  ])

  // A row's xmax changes when a transaction locks it.
  const locks = () =>
    db
      .select({ id: folders.id, xmax: sql<string>`xmax::text` })
      .from(folders)
      .where(inArray(folders.id, ["live", "live-child"]))
      .orderBy(folders.id)
  const before = await locks()

  expect(await purgeExpiredTrash(db, NOW)).toEqual({
    purgedDrawings: 2,
    purgedFolders: 2,
  })

  const left = await db
    .select({ id: folders.id, parentId: folders.parentId })
    .from(folders)
    .where(
      inArray(folders.id, [
        "expired",
        "expired-child",
        "fresh-child",
        "live",
        "live-child",
      ]),
    )
    .orderBy(folders.id)
  expect(left).toEqual([
    { id: "fresh-child", parentId: null },
    { id: "live", parentId: null },
    { id: "live-child", parentId: "live" },
  ])
  expect(await locks()).toEqual(before)
  expect(
    await db
      .select({ id: drawings.id, folderId: drawings.folderId })
      .from(drawings)
      .where(
        inArray(drawings.id, [
          "d-expired",
          "private-expired",
          "d-fresh",
          "d-live",
        ]),
      )
      .orderBy(drawings.id),
  ).toEqual([
    { id: "d-fresh", folderId: null },
    { id: "d-live", folderId: "live" },
  ])
}, 30_000)
