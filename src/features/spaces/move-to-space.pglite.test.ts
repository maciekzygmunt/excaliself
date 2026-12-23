// @vitest-environment node
import { inArray, sql } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import {
  comments,
  commentThreads,
  drawingFiles,
  drawings,
  folders,
  shareRedirects,
  shares,
  spaceMembers,
  spaces,
  users,
} from "@/db/schema"
import { moveDrawingsToSpace, moveToSpace } from "./move-to-space"

// Both: in Team and Acme. TeamOnly: in Team. Admins are in every space.
const both = { id: "both", email: "both@example.com", name: "Both" }
const teamOnly = { id: "team-only", email: "team@example.com", name: "Team" }

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values([both, teamOnly])
  await db.insert(spaces).values({ id: "acme", name: "Acme" })
  await db.insert(spaceMembers).values([
    { spaceId: "team", userId: both.id },
    { spaceId: "acme", userId: both.id },
    { spaceId: "team", userId: teamOnly.id },
  ])
}, 30_000)

const team = (...ids: string[]) =>
  ids.map((id) => ({ id, name: id, space: "team", createdBy: teamOnly.id }))

const spaceOf = async (
  table: typeof drawings | typeof folders,
  ids: string[],
) =>
  Object.fromEntries(
    (
      await db
        .select({ id: table.id, space: table.space })
        .from(table)
        .where(inArray(table.id, ids))
    ).map((row) => [row.id, row.space]),
  )

test("a drawing moves between shared spaces with its id, Creator, comments, images and guest link", async () => {
  await db.insert(drawings).values(team("keep"))
  await db.insert(commentThreads).values({
    id: "keep-thread",
    drawingId: "keep",
    x: 0,
    y: 0,
  })
  await db.insert(comments).values({
    id: "keep-comment",
    threadId: "keep-thread",
    authorId: teamOnly.id,
    body: "Hi",
  })
  await db.insert(drawingFiles).values({
    id: "keep-file",
    drawingId: "keep",
    fileId: "image-1",
    mimeType: "image/png",
    bytes: Buffer.from([1]),
  })
  await db.insert(shares).values({
    id: "keep-share",
    token: "keep-token",
    drawingId: "keep",
    audience: "anyone",
  })

  expect(
    await moveToSpace(
      db,
      both.id,
      { type: "drawing", id: "keep" },
      "acme",
      null,
      "team",
    ),
  ).toEqual(["keep"])

  const [moved] = await db
    .select()
    .from(drawings)
    .where(inArray(drawings.id, ["keep"]))
  expect(moved).toMatchObject({ space: "acme", createdBy: teamOnly.id })
  expect(await db.select({ id: comments.id }).from(comments)).toContainEqual({
    id: "keep-comment",
  })
  expect(
    await db.select({ id: drawingFiles.id }).from(drawingFiles),
  ).toContainEqual({ id: "keep-file" })
  expect(await db.select({ token: shares.token }).from(shares)).toContainEqual({
    token: "keep-token",
  })
}, 30_000)

test("a folder moves between shared spaces with its whole subtree, trashed rows included", async () => {
  const trashed = new Date()
  await db.insert(folders).values([
    { id: "tf-1", name: "1", space: "team", createdBy: teamOnly.id },
    {
      id: "tf-2",
      name: "2",
      space: "team",
      createdBy: teamOnly.id,
      parentId: "tf-1",
      deletedAt: trashed,
      trashRootId: "tf-2",
    },
    { id: "tf-other", name: "o", space: "team", createdBy: teamOnly.id },
  ])
  await db.insert(drawings).values([
    { ...team("td-1")[0], folderId: "tf-1" },
    {
      ...team("td-2")[0],
      folderId: "tf-2",
      deletedAt: trashed,
      trashRootId: "tf-2",
    },
    { ...team("td-other")[0], folderId: "tf-other" },
  ])

  const moved = await moveToSpace(
    db,
    both.id,
    { type: "folder", id: "tf-1" },
    "acme",
    null,
    "team",
  )

  expect(moved.sort()).toEqual(["td-1", "td-2"])
  expect(await spaceOf(folders, ["tf-1", "tf-2", "tf-other"])).toEqual({
    "tf-1": "acme",
    "tf-2": "acme",
    "tf-other": "team",
  })
  expect(await spaceOf(drawings, ["td-1", "td-2", "td-other"])).toEqual({
    "td-1": "acme",
    "td-2": "acme",
    "td-other": "team",
  })
}, 30_000)

test("a confirm from a stale source space fails and moves nothing", async () => {
  await db.insert(drawings).values(team("stale"))
  await db.insert(folders).values({
    id: "stale-folder",
    name: "f",
    space: "team",
    createdBy: teamOnly.id,
  })

  // The dialog was opened while these were Private; they are in Team now.
  await expect(
    moveToSpace(db, both.id, { type: "drawing", id: "stale" }, "acme", null),
  ).rejects.toThrow("Drawing not found")
  await expect(
    moveToSpace(
      db,
      both.id,
      { type: "folder", id: "stale-folder" },
      "acme",
      null,
    ),
  ).rejects.toThrow("Folder not found")
  await expect(
    moveDrawingsToSpace(db, both.id, ["stale"], "acme", "private"),
  ).rejects.toThrow("Drawing not found")
  // And from Acme, where they never were.
  await expect(
    moveToSpace(
      db,
      demoAdmin.id,
      { type: "drawing", id: "stale" },
      "team",
      null,
      "acme",
    ),
  ).rejects.toThrow("Drawing not found")

  expect(await spaceOf(drawings, ["stale"])).toEqual({ stale: "team" })
  expect(await spaceOf(folders, ["stale-folder"])).toEqual({
    "stale-folder": "team",
  })
}, 30_000)

test("only a member of both spaces moves between them; admins are members of both", async () => {
  await db.insert(drawings).values(team("gate"))

  // Not in Acme.
  await expect(
    moveToSpace(
      db,
      teamOnly.id,
      { type: "drawing", id: "gate" },
      "acme",
      null,
      "team",
    ),
  ).rejects.toThrow("Space not found")

  await moveToSpace(
    db,
    demoAdmin.id,
    { type: "drawing", id: "gate" },
    "acme",
    null,
    "team",
  )
  expect(await spaceOf(drawings, ["gate"])).toEqual({ gate: "acme" })

  // Not in Acme, so back to Team finds nothing to move.
  await expect(
    moveToSpace(
      db,
      teamOnly.id,
      { type: "drawing", id: "gate" },
      "team",
      null,
      "acme",
    ),
  ).rejects.toThrow("Drawing not found")
}, 30_000)

test("nothing moves into Private or within one space", async () => {
  await db.insert(drawings).values(team("stay"))

  for (const space of ["private", "team"])
    await expect(
      moveToSpace(
        db,
        both.id,
        { type: "drawing", id: "stay" },
        space,
        null,
        "team",
      ),
    ).rejects.toThrow("Space not found")
  expect(await spaceOf(drawings, ["stay"])).toEqual({ stay: "team" })
}, 30_000)

test("a bulk move between shared spaces is all or nothing, from one source space", async () => {
  await db
    .insert(drawings)
    .values([
      ...team("b-1", "b-2"),
      { id: "b-private", name: "p", space: "private", createdBy: both.id },
    ])

  await expect(
    moveDrawingsToSpace(db, both.id, ["b-1", "b-private"], "acme", "team"),
  ).rejects.toThrow("Drawing not found")
  expect(await spaceOf(drawings, ["b-1"])).toEqual({ "b-1": "team" })

  await moveDrawingsToSpace(db, both.id, ["b-1", "b-2"], "acme", "team")
  expect(await spaceOf(drawings, ["b-1", "b-2"])).toEqual({
    "b-1": "acme",
    "b-2": "acme",
  })
}, 30_000)

test("a folder lands under the target, its subfolders under it, and members links become redirects", async () => {
  await db.insert(folders).values([
    { id: "target", name: "t", space: "acme", createdBy: both.id },
    { id: "mv", name: "mv", space: "private", createdBy: both.id },
    {
      id: "mv-child",
      name: "c",
      space: "private",
      createdBy: both.id,
      parentId: "mv",
    },
  ])
  await db.insert(drawings).values(
    ["mv-members", "mv-anyone"].map((id) => ({
      id,
      name: id,
      space: "private",
      createdBy: both.id,
      folderId: "mv-child",
    })),
  )
  await db.insert(shares).values(
    (["members", "anyone"] as const).map((audience) => ({
      id: `mv-${audience}`,
      token: `mv-${audience}`,
      drawingId: `mv-${audience}`,
      audience,
    })),
  )

  await moveToSpace(db, both.id, { type: "folder", id: "mv" }, "acme", "target")

  expect(
    await db
      .select({ id: folders.id, parentId: folders.parentId })
      .from(folders)
      .where(inArray(folders.id, ["mv", "mv-child"]))
      .orderBy(folders.id),
  ).toEqual([
    { id: "mv", parentId: "target" },
    { id: "mv-child", parentId: "mv" },
  ])
  const moved = ["mv-members", "mv-anyone"]
  expect(
    await db
      .select({ token: shares.token })
      .from(shares)
      .where(inArray(shares.drawingId, moved)),
  ).toEqual([{ token: "mv-anyone" }])
  expect(
    await db
      .select()
      .from(shareRedirects)
      .where(inArray(shareRedirects.drawingId, moved)),
  ).toEqual([{ token: "mv-members", drawingId: "mv-members" }])
}, 30_000)

test("trashed items, and targets that are trashed or in another space, are refused", async () => {
  const trash = { deletedAt: new Date(), trashRootId: "x" }
  await db.insert(folders).values([
    { id: "r-trashed", name: "f", space: "team", ...trash },
    { id: "r-gone", name: "f", space: "acme", ...trash },
    { id: "r-team", name: "f", space: "team" },
  ])
  await db
    .insert(drawings)
    .values([...team("r-live"), { ...team("r-dead")[0], ...trash }])
  const move = (
    type: "drawing" | "folder",
    id: string,
    target: string | null = null,
  ) => moveToSpace(db, both.id, { type, id }, "acme", target, "team")

  await expect(move("folder", "r-trashed")).rejects.toThrow("Folder not found")
  await expect(move("drawing", "r-dead")).rejects.toThrow("Drawing not found")
  for (const target of ["r-gone", "r-team"])
    await expect(move("drawing", "r-live", target)).rejects.toThrow(
      "Folder not found",
    )
  expect(await spaceOf(drawings, ["r-live"])).toEqual({ "r-live": "team" })
}, 30_000)

test("a folder takes its drawings along when the mover loses edit access mid-move", async () => {
  await db.insert(folders).values({ ...team("race-folder")[0] })
  await db
    .insert(drawings)
    .values({ ...team("race-drawing")[0], folderId: "race-folder" })
  // Stands in for an admin whose change commits between the two updates.
  await db.execute(sql`
    create function downgrade() returns trigger language plpgsql as $$ begin
      update space_members set permission = 'view'
      where "spaceId" = 'team' and "userId" = 'both';
      return null;
    end $$`)
  await db.execute(
    sql`create trigger downgrade after update on folders for each statement execute function downgrade()`,
  )

  const moved = await moveToSpace(
    db,
    both.id,
    { type: "folder", id: "race-folder" },
    "acme",
    null,
    "team",
  )
  await db.execute(sql`drop trigger downgrade on folders`)

  expect(moved).toEqual(["race-drawing"])
  expect(await spaceOf(folders, ["race-folder"])).toEqual({
    "race-folder": "acme",
  })
  expect(await spaceOf(drawings, ["race-drawing"])).toEqual({
    "race-drawing": "acme",
  })
}, 30_000)

test("a folder never takes along a drawing of another space", async () => {
  await db.insert(folders).values({ ...team("stray-folder")[0], space: "acme" })
  await db.insert(drawings).values({
    ...team("stray-drawing")[0],
    folderId: "stray-folder",
  })
  await db.insert(spaces).values({ id: "dest", name: "Dest" })
  const mover = { id: "mover", email: "mover@example.com", name: "Mover" }
  await db.insert(users).values(mover)
  await db.insert(spaceMembers).values([
    { spaceId: "acme", userId: mover.id },
    { spaceId: "dest", userId: mover.id },
  ])

  expect(
    await moveToSpace(
      db,
      mover.id,
      { type: "folder", id: "stray-folder" },
      "dest",
      null,
      "acme",
    ),
  ).toEqual([])
  expect(await spaceOf(drawings, ["stray-drawing"])).toEqual({
    "stray-drawing": "team",
  })
}, 30_000)
