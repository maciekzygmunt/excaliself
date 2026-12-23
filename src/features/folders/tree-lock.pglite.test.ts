// @vitest-environment node
import { sql } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders, users } from "@/db/schema"
import { moveDrawingsToFolder } from "@/features/drawings/bulk"
import { insertDrawing } from "@/features/drawings/create"
import { lockFolderTree, lockFolderTreeOf, type Tx } from "./tree-lock"

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(
    ["ada", "bea"].map((id) => ({
      id,
      email: `${id}@example.com`,
      name: id,
    })),
  )
}, 30_000)

/** The advisory locks a transaction holds after `lock`, in key order. */
const locksAfter = (lock: (tx: Tx) => Promise<unknown>) =>
  db.transaction(async (tx) => {
    await lock(tx)
    return tx
      .select({
        key: sql<string>`classid::text || ':' || objid::text`,
        mode: sql<string>`mode`,
      })
      .from(sql`pg_locks`)
      .where(sql`locktype = 'advisory'`)
      .orderBy(sql`1`)
  })

test("each shared space and each member's Private space is its own tree", async () => {
  const [adas] = await locksAfter((tx) =>
    lockFolderTree(tx, "change", "ada", ["private"]),
  )
  const [beas] = await locksAfter((tx) =>
    lockFolderTree(tx, "change", "bea", ["private"]),
  )
  const [adasTeam] = await locksAfter((tx) =>
    lockFolderTree(tx, "place", "ada", ["team"]),
  )
  const [beasTeam] = await locksAfter((tx) =>
    lockFolderTree(tx, "change", "bea", ["team"]),
  )

  expect(new Set([adas.key, beas.key, adasTeam.key]).size).toBe(3)
  expect(beasTeam.key).toBe(adasTeam.key)
  // A placement shares the tree; a change has it alone.
  expect(adasTeam.mode).toBe("ShareLock")
  expect(beasTeam.mode).toBe("ExclusiveLock")
}, 30_000)

test("a move across spaces locks both trees, whichever way it goes", async () => {
  const out = await locksAfter((tx) =>
    lockFolderTree(tx, "change", "ada", ["private", "team"]),
  )
  const back = await locksAfter((tx) =>
    lockFolderTree(tx, "change", "ada", ["team", "private"]),
  )

  expect(out).toHaveLength(2)
  expect(back).toEqual(out)
}, 30_000)

test("a row's tree is looked up from the row", async () => {
  await db
    .insert(folders)
    .values({ id: "f", name: "F", space: "team", createdBy: "ada" })

  const byRow = await locksAfter(async (tx) =>
    expect(
      await lockFolderTreeOf(tx, "place", "bea", folders, ["f", "missing"]),
    ).toEqual(["team"]),
  )

  expect(byRow).toEqual(
    await locksAfter((tx) => lockFolderTree(tx, "place", "bea", ["team"])),
  )
}, 30_000)

test("a drawing at the top of Private takes no lock; one in a shared space does", async () => {
  const create = (space: string) =>
    locksAfter((tx) =>
      insertDrawing(tx, "ada", {
        name: "New",
        folderId: null,
        space,
        elements: [],
      }),
    )
  await db.execute(
    sql`insert into space_members ("spaceId", "userId") values ('team', 'ada')`,
  )

  expect(await create("private")).toEqual([])
  expect(await create("team")).toHaveLength(1)
}, 30_000)

test("several drawings moved to the top take the lock, so they can't deadlock with a folder's trash", async () => {
  await db.insert(drawings).values(
    ["d1", "d2"].map((id) => ({
      id,
      name: id,
      space: "private",
      createdBy: "ada",
    })),
  )

  expect(
    await locksAfter((tx) =>
      moveDrawingsToFolder(tx, "ada", ["d1", "d2"], null),
    ),
  ).toHaveLength(1)
}, 30_000)
