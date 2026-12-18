// @vitest-environment node
import { inArray } from "drizzle-orm"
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
