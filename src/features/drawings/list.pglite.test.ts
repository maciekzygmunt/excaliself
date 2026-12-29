// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders, spaceMembers, users } from "@/db/schema"
import { listFolderRefs, listFolders } from "@/features/folders/list"
import { listDrawings } from "./list"
import {
  drawingDetailColumns,
  LIST_SEARCH_TEXT_LENGTH,
  MAX_NAME_LENGTH,
} from "./list-columns"

const member = { id: "member-b", email: "b@example.com", name: "B" }

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(member)
  await db.insert(spaceMembers).values({ spaceId: "team", userId: member.id })
}, 30_000)

test("drawing details include the scene without a second copy of its text", async () => {
  const data = JSON.stringify({ elements: [{ type: "text", text: "Hello" }] })
  await db.insert(drawings).values({
    id: "detail",
    name: "Sketch",
    data,
    searchText: "Hello",
    createdBy: member.id,
  })

  const [detail] = await db
    .select(drawingDetailColumns)
    .from(drawings)
    .where(eq(drawings.id, "detail"))

  expect(detail.data).toBe(data)
  expect(detail).not.toHaveProperty("searchText")
})

// A Team drawing reaches every member's list, so its size is on everyone.
test("another member's huge Team drawing reaches the list cut short", async () => {
  await db.insert(drawings).values({
    id: "huge",
    name: "n".repeat(1_000_000),
    searchText: `needle ${"a".repeat(1_000_000)}`,
    space: "team",
    createdBy: demoAdmin.id,
  })

  const huge = (await listDrawings(db, member.id)).find((d) => d.id === "huge")

  expect(huge?.searchText).toBe(
    `needle ${"a".repeat(LIST_SEARCH_TEXT_LENGTH - 7)}`,
  )
  expect(huge?.name).toBe("n".repeat(MAX_NAME_LENGTH))
}, 30_000)

test("asking for rows by id returns only those the member can see", async () => {
  await db.insert(drawings).values([
    { id: "mine", name: "", createdBy: member.id },
    { id: "unasked", name: "", createdBy: member.id },
    { id: "theirs", name: "", createdBy: demoAdmin.id },
    { id: "binned", name: "", createdBy: member.id, deletedAt: new Date() },
  ])
  const rows = await listDrawings(db, member.id, ["mine", "theirs", "binned"])
  expect(rows.map(({ id }) => id)).toEqual(["mine"])
}, 30_000)

test("another member's Team folder name reaches the list cut short", async () => {
  await db.insert(folders).values({
    id: "long",
    name: "f".repeat(1_000_000),
    space: "team",
    createdBy: demoAdmin.id,
  })

  const long = (await listFolders(db, member.id)).find((f) => f.id === "long")

  expect(long?.name).toBe("f".repeat(MAX_NAME_LENGTH))
  const refs = await listFolderRefs(db, member.id)
  expect(refs.find((f) => f.id === "long")).toEqual({
    id: "long",
    name: long?.name,
    parentId: null,
    space: "team",
  })
}, 30_000)
