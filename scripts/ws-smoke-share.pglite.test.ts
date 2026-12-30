import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { migrate } from "drizzle-orm/pglite/migrator"
import { afterAll, beforeAll, expect, test } from "vitest"
import * as schema from "@/db/schema"
import { resolveShareForRoom } from "@/features/shares/store"
import { visibleTo } from "@/features/spaces/access"
import { createDisposableShare, deleteDisposableShare } from "./ws-smoke-share"

const { drawings, shares, users } = schema
const client = new PGlite()
const db = drizzle({ client, schema })

const stored = async () => ({
  drawings: await db.select().from(drawings),
  shares: await db.select().from(shares),
})
let before: Awaited<ReturnType<typeof stored>>

beforeAll(async () => {
  await migrate(db, { migrationsFolder: "./drizzle" })
  await db.insert(users).values({
    id: "admin",
    name: "Admin",
    email: "admin@example.com",
    role: "admin",
  })
  await db
    .insert(drawings)
    .values({ id: "real", name: "Plan", createdBy: "admin" })
  await db.insert(shares).values({
    id: "real",
    token: "real-token",
    drawingId: "real",
    audience: "members",
    permission: "view",
  })
  before = await stored()
})

afterAll(() => client.close())

test("a run gets its own hidden drawing and leaves existing rows as they were", async () => {
  const { drawingId, token } = await createDisposableShare(client)

  expect(await resolveShareForRoom(db, token)).toMatchObject({
    audience: "anyone",
    permission: "edit",
    drawing: { id: drawingId },
  })
  const during = await stored()
  expect(during.drawings).toEqual(expect.arrayContaining(before.drawings))
  expect(during.shares).toEqual(expect.arrayContaining(before.shares))
  expect(
    await db
      .select({ id: drawings.id })
      .from(drawings)
      .where(visibleTo(drawings, "admin")),
  ).toEqual([{ id: "real" }])

  await deleteDisposableShare(client, drawingId)
  expect(await stored()).toEqual(before)
})

test("a refused share leaves no drawing behind", async () => {
  await client.query(
    `alter table shares add constraint no_guests check (audience <> 'anyone')`,
  )
  await expect(createDisposableShare(client)).rejects.toThrow("no_guests")
  expect(await stored()).toEqual(before)
})
