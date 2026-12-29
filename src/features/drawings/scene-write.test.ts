import type { SQL } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"
import { expect, test } from "vitest"
import { drawingFiles, drawings, type Space } from "@/db/schema"
import { MAX_DRAWING_IMAGE_BYTES } from "@/features/collab/room-files"
import { editableBy, inPrivateSpaceOf } from "@/features/spaces/access"
import { expectCondition } from "@/features/spaces/expect-condition"
import { writeDrawingScene } from "./scene-write"

// The instance's cap; each `file()` is 4 bytes.
const MAX_IMAGE_BYTES = 1024

type Call =
  | { kind: "select"; table: unknown; where: SQL }
  | { kind: "update"; table: unknown; set: Record<string, unknown>; where: SQL }
  | { kind: "insert"; table: unknown; values: Record<string, unknown>[] }
  | { kind: "delete"; table: unknown; where: SQL }

const toSql = (where: SQL) => new PgDialect().sqlToQuery(where).sql
const toParams = (where: SQL) => new PgDialect().sqlToQuery(where).params

const SCENE = '{"elements":[]}'

function fakeDb(options: {
  /** What the ownership + share lookup resolves to; none means "not found". */
  target?: { id: string; space?: Space; shareId: string | null }
  /** Rows already in drawing_files for this drawing, 4 bytes each. */
  storedFileIds?: string[]
  /** When false, the guarded UPDATE matches nothing — a share landed first. */
  updateHits?: boolean
  /** The size of each stored row, when not 4 bytes. */
  storedSize?: number
}) {
  const calls: Call[] = []
  const tx = {
    select: () => ({
      from: (table: unknown) => ({
        leftJoin: () => ({
          where: (where: SQL) => ({
            for: (strength: string, lock: { of: unknown }) => {
              expect(strength).toBe("no key update")
              expect(lock.of).toBe(drawings)
              calls.push({ kind: "select", table, where })
              return options.target
                ? [{ space: "private", ...options.target }]
                : []
            },
          }),
        }),
        where: (where: SQL) => where, // no-share subquery
      }),
    }),
    $with: () => ({ as: (update: Call) => update }),
    with: (update: Call) => ({
      select: () => ({
        from: () => ({
          leftJoin: (table: unknown, on: SQL) => {
            expect(table).toBe(drawingFiles)
            expect(toParams(on)).toEqual([options.target?.id])
            calls.push(update)
            if (options.updateHits === false) return []
            if (!options.storedFileIds?.length)
              return [{ fileId: null, size: null }]
            return options.storedFileIds.map((fileId) => ({
              fileId,
              size: options.storedSize ?? 4,
            }))
          },
        }),
      }),
    }),
    update: (table: unknown) => ({
      set: (set: Record<string, unknown>) => ({
        where: (where: SQL) => ({
          returning: () => ({ kind: "update", table, set, where }),
        }),
      }),
    }),
    insert: (table: unknown) => ({
      values: (values: Record<string, unknown>[]) => {
        calls.push({ kind: "insert", table, values })
        return Promise.resolve()
      },
    }),
    delete: (table: unknown) => ({
      where: (where: SQL) => {
        calls.push({ kind: "delete", table, where })
        return Object.assign(Promise.resolve(), {
          returning: () =>
            Promise.resolve([
              {
                fileId: "removed",
                mimeType: "image/png",
                bytes: Buffer.from("ABCD"),
              },
            ]),
        })
      },
    }),
  }
  const db = {
    transaction: (fn: (tx: unknown) => Promise<unknown>, config: unknown) => {
      expect(config).toEqual({ isolationLevel: "read committed" })
      return fn(tx)
    },
  } as unknown as Parameters<typeof writeDrawingScene>[0]
  return { db, calls }
}

const file = (fileId: string) => ({
  fileId,
  dataUrl: "data:image/png;base64,QUJDRA==",
})

test("a solo save writes the scene, its search text, and bumps updatedAt", async () => {
  const { db, calls } = fakeDb({ target: { id: "d1", shareId: null } })
  const scene = JSON.stringify({ elements: [{ type: "text", text: "Login" }] })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: scene,
      files: [],
    },
    MAX_IMAGE_BYTES,
  )

  expect(result).toEqual({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: [],
    evictedFiles: [],
    updatedAt: expect.any(Date),
  })
  const update = calls.find((call) => call.kind === "update")
  expect(update?.set.data).toBe(scene)
  expect(update?.set.searchText).toBe("Login")
  expect(update?.set.updatedAt).toBeInstanceOf(Date)
})

test("the gate is one statement: access rule, not trashed, and whether it is shared", async () => {
  const { db, calls } = fakeDb({ target: { id: "d1", shareId: null } })

  await writeDrawingScene(
    db,
    "user-1",
    { id: "d1", data: SCENE, files: [] },
    MAX_IMAGE_BYTES,
  )

  expect(calls.map((call) => call.kind)).toEqual(["select", "update"])
  const gate = calls[0] as Extract<Call, { kind: "select" }>
  expect(gate.table).toBe(drawings)
  expectCondition(gate.where, editableBy(drawings, "user-1"))
  expect(toSql(gate.where)).toContain(`"drawings"."deletedAt" is null`)
})

test("a shared drawing refuses the write — the room owns its data", async () => {
  const { db, calls } = fakeDb({ target: { id: "d1", shareId: "share-1" } })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: SCENE,
      files: [file("f1")],
    },
    MAX_IMAGE_BYTES,
  )

  // Spec §5.5: while a shares row exists the socket path is the only writer,
  // so a stale tab's autosave must not land at all — not even its files.
  expect(result).toEqual({ status: "shared" })
  expect(calls.map((call) => call.kind)).toEqual(["select"])
})

test("a Team drawing refuses the write — it is always a Room", async () => {
  const { db, calls } = fakeDb({
    target: { id: "d1", space: "team", shareId: null },
  })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: SCENE,
      files: [file("f1")],
    },
    MAX_IMAGE_BYTES,
  )

  expect(result).toEqual({ status: "shared" })
  expect(calls.map((call) => call.kind)).toEqual(["select"])
})

test("a drawing the caller doesn't own is not found, and nothing is written", async () => {
  const { db, calls } = fakeDb({})

  await expect(
    writeDrawingScene(
      db,
      "user-1",
      { id: "d1", data: SCENE, files: [] },
      MAX_IMAGE_BYTES,
    ),
  ).rejects.toThrow("Drawing not found")
  expect(calls.map((call) => call.kind)).toEqual(["select"])
})

const image = (fileId: string, isDeleted = false) => ({
  type: "image",
  fileId,
  isDeleted,
})

test("files reconcile: new ones are inserted, unused ones dropped", async () => {
  const { db, calls } = fakeDb({
    target: { id: "d1", shareId: null },
    storedFileIds: ["keep", "drop", "erased", "unloaded"],
  })

  await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: JSON.stringify({
        elements: [image("keep"), image("add"), image("erased", true)],
      }),
      files: [file("keep"), file("add")],
      keepFileIds: ["unloaded"],
    },
    MAX_IMAGE_BYTES,
  )

  const removed = calls.find((call) => call.kind === "delete")
  expect(removed?.table).toBe(drawingFiles)
  expect(toParams(removed?.where as SQL)).toEqual(["d1", "drop", "erased"])
  const inserted = calls.find((call) => call.kind === "insert")
  expect(inserted?.values).toEqual([
    expect.objectContaining({
      fileId: "add",
      mimeType: "image/png",
      bytes: Buffer.from("ABCD"),
    }),
  ])
})

// The client sends only images it believes unstored, so it has to hear about
// one the server lost, and one that failed the upload checks is not stored.
test("a used image with no stored bytes is reported missing", async () => {
  const { db, calls } = fakeDb({ target: { id: "d1", shareId: null } })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: JSON.stringify({ elements: [image("lost"), image("bad")] }),
      files: [{ fileId: "bad", dataUrl: "data:text/html;base64,QUJDRA==" }],
    },
    MAX_IMAGE_BYTES,
  )

  expect(result).toEqual({
    status: "saved",
    missingFileIds: ["lost", "bad"],
    overCapFileIds: [],
    evictedFiles: [],
    updatedAt: expect.any(Date),
  })
  expect(calls.some((call) => call.kind === "insert")).toBe(false)
})

test("an image over the instance's cap is not stored", async () => {
  const { db, calls } = fakeDb({ target: { id: "d1", shareId: null } })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: JSON.stringify({ elements: [image("big")] }),
      files: [file("big")],
    },
    3,
  )

  expect(result).toMatchObject({ status: "saved", missingFileIds: ["big"] })
  expect(calls.some((call) => call.kind === "insert")).toBe(false)
})

// Each `file()` is 4 bytes: room for "fits", none left for "over".
test("images past the drawing's image cap are not stored, and reported", async () => {
  const { db, calls } = fakeDb({
    target: { id: "d1", shareId: null },
    storedFileIds: ["kept"],
    storedSize: MAX_DRAWING_IMAGE_BYTES - 4,
  })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: JSON.stringify({
        elements: [image("kept"), image("fits"), image("over")],
      }),
      files: [file("fits"), file("over")],
    },
    MAX_IMAGE_BYTES,
  )

  // Not "missing" too: the client would only resend it to be refused again.
  expect(result).toEqual({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: ["over"],
    evictedFiles: [],
    updatedAt: expect.any(Date),
  })
  const inserted = calls.find((call) => call.kind === "insert")
  expect(inserted?.values.map((row) => row.fileId)).toEqual(["fits"])
})

test("a removed image kept for undo makes way for a new one at the image cap", async () => {
  const { db, calls } = fakeDb({
    target: { id: "d1", shareId: null },
    storedFileIds: ["removed"],
    storedSize: MAX_DRAWING_IMAGE_BYTES,
  })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: JSON.stringify({ elements: [image("new")] }),
      files: [file("new")],
      keepFileIds: ["removed"],
    },
    MAX_IMAGE_BYTES,
  )

  // With its bytes, as the client may not have them yet.
  expect(result).toMatchObject({
    overCapFileIds: [],
    evictedFiles: [file("removed")],
  })
  const removed = calls.find((call) => call.kind === "delete")
  expect(toParams(removed?.where as SQL)).toEqual(["d1", "removed"])
})

test("an image this save drops frees its room under the cap", async () => {
  const { db } = fakeDb({
    target: { id: "d1", shareId: null },
    storedFileIds: ["dropped"],
    storedSize: MAX_DRAWING_IMAGE_BYTES,
  })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: JSON.stringify({ elements: [image("new")] }),
      files: [file("new")],
    },
    MAX_IMAGE_BYTES,
  )

  expect(result).toMatchObject({ status: "saved", overCapFileIds: [] })
})

// Regression: a tab that had not fetched a guest's upload yet sent no bytes
// for it, and its first solo save after a share deleted the stored row.
test("a stored file the scene still uses is kept, even if the payload lacks it", async () => {
  const { db, calls } = fakeDb({
    target: { id: "d1", shareId: null },
    storedFileIds: ["uploaded-by-guest"],
  })

  await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: JSON.stringify({ elements: [image("uploaded-by-guest")] }),
      files: [],
    },
    MAX_IMAGE_BYTES,
  )

  expect(calls.some((call) => call.kind === "delete")).toBe(false)
})

test("a share committed while the gate waited for the lock still refuses the save", async () => {
  const { db, calls } = fakeDb({
    target: { id: "d1", shareId: null },
    updateHits: false,
  })

  const result = await writeDrawingScene(
    db,
    "user-1",
    {
      id: "d1",
      data: SCENE,
      files: [file("f1")],
    },
    MAX_IMAGE_BYTES,
  )

  expect(result).toEqual({ status: "shared" })
  // The UPDATE carries the no-share condition itself, so it matched nothing —
  // and the files must not be reconciled behind a write that never landed.
  const update = calls.find((call) => call.kind === "update")
  expect(toSql(update?.where as SQL)).toContain("not exists")
  expectCondition(update?.where as SQL, inPrivateSpaceOf(drawings, "user-1"))
  expect(calls.some((call) => call.kind === "insert")).toBe(false)
  expect(calls.some((call) => call.kind === "delete")).toBe(false)
})
