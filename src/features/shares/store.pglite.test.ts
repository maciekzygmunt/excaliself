import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { migrate } from "drizzle-orm/pglite/migrator"
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest"
import * as schema from "@/db/schema"
import { loadSpaceMember } from "@/features/spaces/access"
import { moveDrawingsToSpace } from "@/features/spaces/move-to-space"
import type { ShareAudience } from "./access"
import {
  resolveShareByToken,
  resolveShareForRoom,
  resolveShareVisit,
} from "./store"

const { drawingFiles, drawings, shares, spaceMembers, users } = schema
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

async function addTeammate(userId: string) {
  await setup
    .insert(users)
    .values({ id: userId, name: userId, email: `${userId}@example.com` })
  await setup
    .insert(spaceMembers)
    .values({ spaceId: "team", userId, permission: "view" })
}

// Hold the real result while a concurrent write changes what the next read sees.
function afterNextRead(change: () => Promise<void>) {
  const query = client.query.bind(client)
  vi.spyOn(client, "query").mockImplementationOnce(async (...args) => {
    const result = await query(...args)
    await change()
    return result
  })
}

beforeAll(async () => {
  await migrate(setup, { migrationsFolder: "./drizzle" })
  await setup.insert(users).values([
    { id: "owner", name: "Owner", email: "owner@example.com" },
    { id: outside.id, name: "Other", email: "other@example.com" },
    { id: "admin", name: "Admin", email: "admin@example.com", role: "admin" },
  ])
  await setup.insert(spaceMembers).values({ spaceId: "team", userId: "owner" })
  await addTeammate(team.id)
  await link("public", "anyone")
  await link("restricted", "members")
  await link("trash", "anyone", scene, new Date())
  await link("moved", "members")
  await moveDrawingsToSpace(setup, "owner", ["moved"], "team")
}, 30_000)
afterAll(() => client.close())
afterEach(() => vi.restoreAllMocks())
beforeEach(() => {
  queries.length = 0
})

test("only live anyone links project a scene in the token lookup", async () => {
  expect((await resolveShareByToken(db, "public"))?.drawing.data).toBe(scene)
  expect((await resolveShareByToken(db, "restricted"))?.drawing.data).toBeNull()
  expect((await resolveShareByToken(db, "trash"))?.drawing.data).toBeNull()
})

test("room upgrades still omit the scene", async () => {
  const share = await resolveShareForRoom(db, "public")
  expect(share?.drawing).toEqual({
    id: "public",
    space: "private",
    createdBy: "owner",
    deletedAt: null,
  })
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

test("a guest opening a link as it narrows sees only the public snapshot", async () => {
  const token = "narrowing"
  const privateScene = JSON.stringify({ elements: [{ type: "ellipse" }] })
  await link(token, "anyone")

  afterNextRead(async () => {
    await setup
      .update(shares)
      .set({ audience: "members" })
      .where(eq(shares.token, token))
    await setup
      .update(drawings)
      .set({ name: "Private", data: privateScene })
      .where(eq(drawings.id, token))
  })
  const guest = vi.fn(async () => null)
  expect(await resolveShareVisit(db, token, guest)).toMatchObject({
    status: "ok",
    audience: "anyone",
    drawing: { name: "Plan", data: scene },
  })
  expect(guest).not.toHaveBeenCalled()
  expect(queries).toHaveLength(1)
  expect(await resolveShareVisit(db, token, guest)).toEqual({
    status: "signin",
    drawingName: "Private",
  })
  expect(await resolveShareVisit(db, token, async () => team)).toMatchObject({
    status: "ok",
    audience: "members",
    drawing: { name: "Private", data: privateScene },
  })
})

const image = (fileId: string) => ({ type: "image", fileId })
const file = (drawingId: string, fileId: string) => ({
  id: `${drawingId}-${fileId}`,
  drawingId,
  fileId,
  mimeType: "image/png",
  bytes: Buffer.from([1]),
})

test.each(["anyone", "members"] as const)(
  "%s images add only the file ID lookup for live references",
  async (audience) => {
    const token = `images-${audience}`
    const elements = [image("saved"), image("missing")]
    await link(
      token,
      audience,
      JSON.stringify({
        elements: [...elements, { ...image("gone"), isDeleted: true }],
      }),
    )
    await setup
      .insert(drawingFiles)
      .values(["saved", "gone", "unused"].map((id) => file(token, id)))
    expect(await resolveShareVisit(db, token, async () => team)).toEqual({
      status: "ok",
      audience,
      permission: "view",
      drawing: { id: token, name: "Plan", data: JSON.stringify({ elements }) },
      storedFileIds: ["saved"],
    })
    expect(queries).toHaveLength(audience === "anyone" ? 2 : 3)
    expect(queries.at(-1)).toContain('"drawing_files"')
    expect(queries.at(-1)).not.toContain('"bytes"')
  },
)

test.each(["anyone", "members"] as const)(
  "%s visit cannot discover a file stored after access was revoked",
  async (audience) => {
    const token = `late-${audience}`
    const data = JSON.stringify({ elements: [image("late")] })
    await link(token, audience, data)
    const userId = "file-visitor"
    if (audience === "members") await addTeammate(userId)
    const revokeAndUpload = async () => {
      if (audience === "anyone") {
        await setup
          .update(shares)
          .set({ audience: "members" })
          .where(eq(shares.token, token))
      } else {
        await setup.delete(spaceMembers).where(eq(spaceMembers.userId, userId))
      }
      await setup.insert(drawingFiles).values(file(token, "late"))
    }

    // Public visits read the scene first. Members visits read it after the callback.
    if (audience === "anyone") afterNextRead(revokeAndUpload)
    const visit = await resolveShareVisit(db, token, async () => {
      if (audience === "anyone") return null
      const visitor = await loadSpaceMember(setup, userId)
      afterNextRead(revokeAndUpload)
      return visitor
    })
    expect(visit).toMatchObject({
      status: "ok",
      drawing: { data },
      storedFileIds: [],
    })
    expect(queries).toHaveLength(audience === "anyone" ? 2 : 3)
    expect(
      await resolveShareVisit(db, token, () => loadSpaceMember(setup, "admin")),
    ).toMatchObject({
      status: "ok",
      storedFileIds: ["late"],
    })
  },
)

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

test.each([team.id, "admin"])(
  "Team access for %s gets a second, guarded scene read",
  async (userId) => {
    const member = () => loadSpaceMember(setup, userId)
    expect(await resolveShareVisit(db, "restricted", member)).toEqual({
      status: "ok",
      audience: "members",
      permission: "view",
      drawing: { id: "restricted", name: "Plan", data: scene },
      storedFileIds: [],
    })
    expect(queries).toHaveLength(2)
  },
)

test("a departing Team member cannot read edits saved after removal", async () => {
  const token = "departing"
  const userId = "departing-visitor"
  const afterRemoval = JSON.stringify({ elements: [{ type: "ellipse" }] })
  await link(token, "members")
  await addTeammate(userId)
  const member = () => loadSpaceMember(setup, userId)
  expect(await resolveShareVisit(db, token, member)).toMatchObject({
    status: "ok",
    drawing: { data: scene },
  })

  const pending = await resolveShareVisit(db, token, async () => {
    const visitor = await member()
    await setup.delete(spaceMembers).where(eq(spaceMembers.userId, userId))
    await setup
      .update(drawings)
      .set({ data: afterRemoval })
      .where(eq(drawings.id, token))
    return visitor
  })
  expect(await resolveShareVisit(db, token, member)).toEqual({ status: "dead" })
  expect(pending).toEqual({ status: "dead" })
})

test.each([
  ["restricted", null, { status: "signin", drawingName: "Plan" }, 1],
  ["restricted", outside, { status: "dead" }, 1],
  // A stale Team map cannot authorize a different visitor.
  ["restricted", { ...team, id: outside.id }, { status: "dead" }, 2],
  ["trash", team, { status: "dead" }, 1],
  ["moved", team, { status: "moved", drawingId: "moved" }, 2],
  ["moved", null, { status: "dead" }, 2],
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

test("a members visit returns the name and permission from the authorized scene read", async () => {
  const token = "changed"
  await link(token, "members")
  const visit = await resolveShareVisit(db, token, async () => {
    await setup
      .update(drawings)
      .set({ name: "Renamed" })
      .where(eq(drawings.id, token))
    await setup
      .update(shares)
      .set({ permission: "edit" })
      .where(eq(shares.token, token))
    return team
  })
  expect(visit).toMatchObject({
    status: "ok",
    permission: "edit",
    drawing: { name: "Renamed" },
  })
  expect(queries).toHaveLength(2)
})

test.each(["revoked", "rotated", "widened", "trashed", "reassigned"])(
  "members link %s during membership lookup fails closed",
  async (token) => {
    await link(token, "members")
    const visit = await resolveShareVisit(db, token, async () => {
      expect(queries).toHaveLength(1)
      const match = eq(shares.token, token)
      if (token === "reassigned")
        await setup.update(shares).set({ drawingId: "moved" }).where(match)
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
