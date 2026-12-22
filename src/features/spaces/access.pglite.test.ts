// @vitest-environment node
import { eq } from "drizzle-orm"
import { beforeAll, expect, test } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, spaceMembers, spaces, users } from "@/db/schema"
import { listDrawings } from "@/features/drawings/list"
import { memberSpaces } from "./access"

const member = { id: "member-b", email: "b@example.com", name: "B" }

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db.insert(users).values(member)
  await db.insert(spaceMembers).values({ spaceId: "team", userId: member.id })
  // A space with no member rows at all.
  await db.insert(spaces).values({ id: "acme", name: "Acme" })
  await db.insert(drawings).values({
    id: "acme-plan",
    name: "Plan",
    space: "acme",
    createdBy: demoAdmin.id,
  })
}, 30_000)

const sees = async (userId: string) =>
  (await listDrawings(db, userId)).some((d) => d.id === "acme-plan")

test("an admin is in every shared space, with no member row", async () => {
  expect(await memberSpaces(db, demoAdmin.id)).toEqual(
    new Map([
      ["team", "edit"],
      ["acme", "edit"],
    ]),
  )
  expect(await sees(demoAdmin.id)).toBe(true)
}, 30_000)

test("a member is only in their spaces until they become admin", async () => {
  expect(await memberSpaces(db, member.id)).toEqual(
    new Map([["team", "edit"]] as const),
  )
  expect(await sees(member.id)).toBe(false)

  await db.update(users).set({ role: "admin" }).where(eq(users.id, member.id))

  expect(await memberSpaces(db, member.id)).toEqual(
    new Map([
      ["team", "edit"],
      ["acme", "edit"],
    ]),
  )
  expect(await sees(member.id)).toBe(true)
}, 30_000)
