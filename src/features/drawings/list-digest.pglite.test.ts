// @vitest-environment node
import { and, eq } from "drizzle-orm"
import { beforeAll, expect, test, vi } from "vitest"
import { demoAdmin } from "@/db/demo-content"
import type { Db } from "@/db/index"
import { createPreviewDb } from "@/db/preview"
import { drawings, folders, spaceMembers, spaces, users } from "@/db/schema"
import { saveRoomScene } from "@/features/collab/scene-store"
import { moveDrawingsToSpace } from "@/features/spaces/move-to-space"
import { restoreDrawingUnit, restoreFolderUnit } from "@/features/trash/restore"
import { trashDrawingUnit, trashFolderUnit } from "@/features/trash/trash"
import { starDrawings } from "./bulk"
import { insertDrawing } from "./create"
import { listDrawingChanges, listDrawings } from "./list"
import { applyChanges, digestList } from "./list-digest"
import { updateDrawingFields } from "./update"

vi.mock("@/db", () => ({ db: undefined }))

const members = [demoAdmin.id, "ben", "cleo", "dan"]
const shared = ["team", "class"]
const folderIds = ["unit-0", "unit-1", "unit-2", "unit-3"]

let db: Db
beforeAll(async () => {
  db = await createPreviewDb()
  await db
    .insert(users)
    .values(
      members
        .slice(1)
        .map((id) => ({ id, email: `${id}@example.com`, name: id })),
    )
  await db.insert(spaces).values({ id: "class", name: "Class" })
  await db.insert(spaceMembers).values([
    { spaceId: "team", userId: "ben" },
    { spaceId: "class", userId: "ben" },
    { spaceId: "team", userId: "cleo", permission: "view" },
  ])
  await db
    .insert(folders)
    .values(folderIds.map((id, i) => ({ id, name: id, space: shared[i % 2] })))
  await db.insert(drawings).values(
    Array.from({ length: 160 }, (_, i) => ({
      id: `d${i}`,
      name: `Drawing ${i}`,
      space: ["private", ...shared][i % 3],
      createdBy: members[i % 4],
      searchText: `text ${i}`,
      updatedAt: new Date(2026, 0, 1, 0, i),
    })),
  )
}, 30_000)

function seededRandom(seed: number) {
  let state = seed
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor((state / 2 ** 32) * below)
  }
}

test("a list brought up to date equals a whole download, whatever it missed", async () => {
  const random = seededRandom(1)
  const pick = <T>(items: readonly T[]) => items[random(items.length)]
  const writes: Record<string, (id: string) => Promise<unknown>> = {
    rename: (id) =>
      updateDrawingFields(db, pick(members), id, { name: `n${random(99)}` }),
    file: (id) =>
      updateDrawingFields(db, pick(members), id, {
        folderId: pick([null, ...folderIds]),
      }),
    star: (id) => starDrawings(db, pick(members), [id], random(2) === 0),
    trash: (id) => trashDrawingUnit(db, pick(members), id),
    restore: async () => {
      const trashed = await db
        .select({ id: drawings.id })
        .from(drawings)
        .where(eq(drawings.trashRootId, drawings.id))
      return restoreDrawingUnit(db, pick(members), pick(trashed).id)
    },
    moveToSpace: async (id) => {
      const [{ space, createdBy }] = await db
        .select({ space: drawings.space, createdBy: drawings.createdBy })
        .from(drawings)
        .where(eq(drawings.id, id))
      const mover = createdBy ?? demoAdmin.id
      return moveDrawingsToSpace(db, mover, [id], pick(shared), space)
    },
    draw: (id) =>
      saveRoomScene(
        db,
        id,
        [{ id: "t", type: "text", text: `drawn ${random(999)}` }] as never,
        { envelope: {}, fileIds: new Set(), sweptAt: Date.now() } as never,
      ),
    create: () =>
      insertDrawing(db, pick(members), {
        name: "New",
        folderId: null,
        space: pick(["private", ...shared]),
        elements: [],
      }),
    trashFolder: () => trashFolderUnit(db, pick(members), pick(folderIds)),
    restoreFolder: () => restoreFolderUnit(db, pick(members), pick(folderIds)),
    join: () =>
      db
        .insert(spaceMembers)
        .values({
          spaceId: pick(shared),
          userId: pick(members),
          permission: pick(["view", "edit"] as const),
        })
        .onConflictDoNothing(),
    leave: () =>
      db
        .delete(spaceMembers)
        .where(
          and(
            eq(spaceMembers.spaceId, pick(shared)),
            eq(spaceMembers.userId, pick(members)),
          ),
        ),
    renameMember: () =>
      db
        .update(users)
        .set({ name: `m${random(99)}` })
        .where(eq(users.id, pick(members))),
    changeRole: () =>
      db
        .update(users)
        .set({ role: pick(["admin", "user"] as const) })
        .where(eq(users.id, "dan")),
  }
  const held = new Map<string, Awaited<ReturnType<typeof listDrawings>>>()
  for (const member of members) held.set(member, await listDrawings(db, member))

  const done = new Set<string>()
  for (let round = 0; round < 100; round++) {
    for (let i = random(8); i >= 0; i--) {
      const kind = pick(Object.keys(writes))
      // Many are refused, such as a rename by someone who can't see it.
      await writes[kind](`d${random(160)}`).then(
        () => done.add(kind),
        () => {},
      )
    }
    for (const [member, list] of held) {
      // Its tab missed these changes.
      if (random(3) === 0) continue
      const whole = await listDrawings(db, member)
      const changes = await listDrawingChanges(db, member, digestList(list))
      const patched = applyChanges(list, changes)
      const byId = (rows: typeof whole) =>
        [...rows].sort((a, b) => a.id.localeCompare(b.id))
      expect(byId(patched)).toEqual(byId(whole))
      // Drawings saved in the same millisecond come in any order.
      expect(patched.map((d) => d.updatedAt)).toEqual(
        whole.map((d) => d.updatedAt),
      )
      expect(whole).toEqual(expect.arrayContaining(changes.rows))
      held.set(member, patched)
    }
  }
  expect([...done].sort()).toEqual(Object.keys(writes).sort())
}, 60_000)

test("only the changed drawing's bucket is sent, and nothing when all is the same", async () => {
  const list = await listDrawings(db, demoAdmin.id)
  expect(await listDrawingChanges(db, demoAdmin.id, digestList(list))).toEqual({
    buckets: [],
    rows: [],
  })

  await starDrawings(db, demoAdmin.id, [list[0].id], !list[0].starred)

  const { buckets, rows } = await listDrawingChanges(
    db,
    demoAdmin.id,
    digestList(list),
  )
  expect(buckets).toHaveLength(1)
  expect(rows.length).toBeLessThan(10)
  expect(rows.find((row) => row.id === list[0].id)?.starred).toBe(
    !list[0].starred,
  )
}, 30_000)
