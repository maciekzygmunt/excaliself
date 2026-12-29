import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { migrate } from "drizzle-orm/pglite/migrator"
import { afterAll, beforeAll, beforeEach, expect, test, vi } from "vitest"
import * as schema from "@/db/schema"
import type { ShareAudience } from "./access"
import {
  resolveShareByToken,
  resolveShareForRoom,
  resolveShareVisit,
} from "./store"

const { drawingFiles, drawings, shareRedirects, shares, users } = schema
// Count only the resolver's SQL, excluding fixtures and concurrent writes.
const client = new PGlite()
const setup = drizzle({ client, schema })
const queries: string[] = []
const db = drizzle({
  client,
  schema,
  logger: { logQuery: (sql) => queries.push(sql) },
})
const team = { id: "visitor", spaces: new Map([["team", "view"]] as const) }
const outside = { id: "other", spaces: new Map([["acme", "edit"]] as const) }
const scene = JSON.stringify({ elements: [{ type: "rectangle" }] })

async function link(
  id: string,
  audience: ShareAudience,
  data = scene,
  deletedAt: Date | null = null,
) {
  await setup
    .insert(drawings)
    .values({ id, name: "Plan", createdBy: "owner", data, deletedAt })
  await setup
    .insert(shares)
    .values({ id, token: id, drawingId: id, audience, permission: "view" })
}

beforeAll(async () => {
  await migrate(setup, { migrationsFolder: "./drizzle" })
  await setup
    .insert(users)
    .values({ id: "owner", name: "Owner", email: "owner@example.com" })
  await link("public", "anyone")
  await link("restricted", "members")
  await link("trash", "anyone", scene, new Date())
  await setup
    .insert(drawings)
    .values({ id: "destination", name: "Plan", space: "team", data: scene })
  await setup
    .insert(shareRedirects)
    .values({ token: "moved", drawingId: "destination" })
}, 30_000)
afterAll(() => client.close())
beforeEach(() => {
  queries.length = 0
})

test("only live anyone links project a scene in the token lookup", async () => {
  expect((await resolveShareByToken(db, "public"))?.drawing.data).toBe(scene)
  expect((await resolveShareByToken(db, "restricted"))?.drawing.data).toBeNull()
  expect((await resolveShareByToken(db, "trash"))?.drawing.data).toBeNull()
})

test("room upgrades still omit the scene", async () => {
  await resolveShareForRoom(db, "public")
  expect(queries).toHaveLength(1)
  expect(queries[0]).not.toContain('"data"')
})

test.each([
  ["anonymous", null],
  ["signed-in", outside],
] as const)(
  "public visit skips member lookup for %s visitors",
  async (_, visitor) => {
    const member = vi.fn(async () => visitor)
    expect(await resolveShareVisit(db, "public", member)).toEqual({
      status: "ok",
      audience: "anyone",
      permission: "view",
      drawing: { id: "public", name: "Plan", data: scene },
      storedFileIds: [],
    })
    expect(member).not.toHaveBeenCalled()
    expect(queries).toHaveLength(1)
  },
)

test("public images add only the file ID lookup for live references", async () => {
  const image = (fileId: string) => ({ type: "image", fileId })
  const elements = [image("saved"), image("missing")]
  await link(
    "images",
    "anyone",
    JSON.stringify({
      elements: [...elements, { ...image("gone"), isDeleted: true }],
    }),
  )
  await setup.insert(drawingFiles).values(
    ["saved", "gone", "unused"].map((fileId) => ({
      id: fileId,
      drawingId: "images",
      fileId,
      mimeType: "image/png",
      bytes: Buffer.from([1]),
    })),
  )
  expect(await resolveShareVisit(db, "images", async () => null)).toMatchObject(
    {
      status: "ok",
      drawing: { data: JSON.stringify({ elements }) },
      storedFileIds: ["saved"],
    },
  )
  expect(queries).toHaveLength(2)
  expect(queries[1]).toContain('"drawing_files"')
})

test("malformed public scenes pass through without looking for images", async () => {
  await link("malformed", "anyone", "")
  expect(
    await resolveShareVisit(db, "malformed", async () => null),
  ).toMatchObject({
    status: "ok",
    drawing: { data: "" },
    storedFileIds: [],
  })
  expect(queries).toHaveLength(1)
})

test("a Team member gets a second, guarded scene read", async () => {
  expect(await resolveShareVisit(db, "restricted", async () => team)).toEqual({
    status: "ok",
    audience: "members",
    permission: "view",
    drawing: { id: "restricted", name: "Plan", data: scene },
    storedFileIds: [],
  })
  expect(queries).toHaveLength(2)
})

test.each([
  ["restricted", null, { status: "signin", drawingName: "Plan" }, 1],
  ["restricted", outside, { status: "dead" }, 1],
  ["trash", team, { status: "dead" }, 1],
  ["moved", team, { status: "moved", drawingId: "destination" }, 2],
  ["moved", outside, { status: "dead" }, 2],
  ["invalid", null, { status: "dead" }, 2],
] as const)(
  "%s with visitor %j resolves without a scene",
  async (token, visitor, result, count) => {
    const member = vi.fn(async () => visitor)
    expect(await resolveShareVisit(db, token, member)).toEqual(result)
    expect(member).toHaveBeenCalledTimes(
      token === "restricted" || token === "moved" ? 1 : 0,
    )
    expect(queries).toHaveLength(count)
  },
)

test.each(["revoked", "rotated", "widened", "trashed"])(
  "members link %s during membership lookup fails closed",
  async (token) => {
    await link(token, "members")
    const visit = await resolveShareVisit(db, token, async () => {
      expect(queries).toHaveLength(1)
      const match = eq(shares.token, token)
      if (token === "revoked") await setup.delete(shares).where(match)
      if (token === "rotated")
        await setup.update(shares).set({ token: "new" }).where(match)
      if (token === "widened")
        await setup.update(shares).set({ audience: "anyone" }).where(match)
      if (token === "trashed")
        await setup
          .update(drawings)
          .set({ deletedAt: new Date() })
          .where(eq(drawings.id, token))
      return team
    })
    expect(visit).toEqual({ status: "dead" })
    expect(queries).toHaveLength(2)
  },
)
