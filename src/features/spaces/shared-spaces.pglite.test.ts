// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeAll, beforeEach, expect, test } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders, spaceMembers, spaces, users } from "@/db/schema"
import { sharedSpacesOf } from "./shared-spaces"

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
}, 30_000)

// A solo instance with nothing in Team.
beforeEach(async () => {
  await db.delete(drawings).where(eq(drawings.space, "team"))
  await db.delete(folders).where(eq(folders.space, "team"))
  await db.delete(users).where(eq(users.id, "bo"))
  await db.delete(spaces).where(eq(spaces.id, "acme"))
})

const seen = async (userId: string) => {
  const { sharedSpaces, inTeam } = await sharedSpacesOf(db, userId)
  return { ids: sharedSpaces.map((space) => space.id), inTeam }
}

test("a solo instance with nothing in Team hides Team, not the membership", async () => {
  await db.insert(spaces).values({ id: "acme", name: "Acme" })
  expect(await seen(demoAdmin.id)).toEqual({ ids: ["acme"], inTeam: true })
})

test("a second member shows Team", async () => {
  await db.insert(users).values({ id: "bo", email: "bo@example.com", name: "" })
  expect(await seen(demoAdmin.id)).toEqual({ ids: ["team"], inTeam: true })
  expect(await seen("bo")).toEqual({ ids: [], inTeam: false })
  await db.insert(spaceMembers).values({ spaceId: "team", userId: "bo" })
  expect(await seen("bo")).toEqual({ ids: ["team"], inTeam: true })
})

test("a solo instance keeps Team while it holds a trashed row", async () => {
  const row = {
    name: "Old",
    space: "team",
    createdBy: demoAdmin.id,
    deletedAt: new Date(),
  }
  await db.insert(drawings).values({ id: "old", ...row })
  expect((await seen(demoAdmin.id)).ids).toEqual(["team"])
  await db.delete(drawings).where(eq(drawings.id, "old"))
  await db.insert(folders).values({ id: "old", ...row })
  expect((await seen(demoAdmin.id)).ids).toEqual(["team"])
})
