import type { SQL } from "drizzle-orm"
import { PgDialect } from "drizzle-orm/pg-core"
import { afterEach, expect, test, vi } from "vitest"
import { drawingFiles } from "@/db/schema"
import type { SceneElement } from "./protocol"
import {
  FILE_GRACE_MS,
  parseStoredScene,
  type SaveState,
  saveRoomScene,
} from "./scene-store"

const stored = (scene: unknown) => JSON.stringify(scene)

const elementsFrom = (data: string | null | undefined) =>
  parseStoredScene(data).elements

test("the elements are lifted out of a serialized scene", () => {
  const data = stored({
    type: "excalidraw",
    version: 2,
    appState: { viewBackgroundColor: "#fff" },
    elements: [{ id: "rect", version: 4, versionNonce: 7, index: "a0" }],
  })

  expect(elementsFrom(data)).toEqual([
    { id: "rect", version: 4, versionNonce: 7, index: "a0" },
  ])
})

test("an element without version fields is defaulted, the way restore() does it", () => {
  const data = stored({ elements: [{ id: "rect", type: "rectangle", x: 3 }] })

  expect(elementsFrom(data)).toEqual([
    { id: "rect", type: "rectangle", x: 3, version: 1, versionNonce: 0 },
  ])
})

test("only entries with no usable id are skipped — the rest of the drawing survives", () => {
  const data = stored({
    elements: [
      { id: "rect", version: 1, versionNonce: 1 },
      { x: 1 },
      null,
      "no",
    ],
  })

  expect(elementsFrom(data)).toEqual([
    { id: "rect", version: 1, versionNonce: 1 },
  ])
})

test("a blank or elementless drawing opens as an empty scene, and stays writable", () => {
  for (const data of [undefined, "", "{}", stored({ elements: "nope" })]) {
    expect(parseStoredScene(data)).toMatchObject({
      elements: [],
      readable: true,
    })
  }
})

// No Room opens on an unreadable drawing: it would start empty, and writing
// that emptiness back is how an unreadable file becomes an empty one (spec §2.3).
test("a drawing whose JSON cannot be read opens empty and is marked unreadable", () => {
  for (const data of ["not json at all", stored(null), stored([1, 2])]) {
    expect(parseStoredScene(data)).toMatchObject({
      elements: [],
      readable: false,
    })
  }
})

// --- flushing back (spec §2.3) ------------------------------------------

const element = (id: string, version: number) => ({
  id,
  version,
  versionNonce: 1,
})

test("a stored scene's other fields are kept for the saves", () => {
  const { envelope } = parseStoredScene(
    stored({
      type: "excalidraw",
      appState: { gridSize: 20 },
      elements: [element("old", 1)],
    }),
  )
  expect(envelope).toEqual({ type: "excalidraw", appState: { gridSize: 20 } })
})

type SaveCall =
  | { kind: "update"; set: Record<string, unknown>; where: SQL }
  | { kind: "delete"; table: unknown; where: SQL }

function fakeDb() {
  const calls: SaveCall[] = []
  let transactions = 0
  const tx = {
    update: () => ({
      set: (set: Record<string, unknown>) => ({
        where: (where: SQL) => {
          calls.push({ kind: "update", set, where })
          return Promise.resolve()
        },
      }),
    }),
    delete: (table: unknown) => ({
      where: (where: SQL) => {
        calls.push({ kind: "delete", table, where })
        return Promise.resolve()
      },
    }),
  }
  const db = {
    ...tx,
    transaction: (fn: (tx: unknown) => Promise<unknown>) => {
      transactions++
      return fn(tx)
    },
  } as unknown as Parameters<typeof saveRoomScene>[0]
  return { db, calls, transactions: () => transactions }
}

const freshState = (envelope: Record<string, unknown> = {}): SaveState => ({
  envelope,
  fileIds: null,
  sweptAt: 0,
})

test("saveRoomScene writes the elements into the kept envelope and bumps updatedAt", async () => {
  const { db, calls } = fakeDb()

  await saveRoomScene(
    db,
    "drawing-1",
    [element("new", 5)],
    freshState({ appState: { gridSize: 20 } }),
  )

  const update = calls[0] as Extract<SaveCall, { kind: "update" }>
  // appState is whatever the last solo save wrote — mid-session scene tweaks
  // neither sync nor persist (spec §2.3).
  expect(JSON.parse(update.set.data as string)).toEqual({
    appState: { gridSize: 20 },
    elements: [element("new", 5)],
  })
  // A collaborative edit is an edit: the drawing has to surface as Recent.
  expect(update.set.updatedAt).toBeInstanceOf(Date)
  // By id only. §5.1: a drawing trashed mid-session keeps the guests' work.
  const { sql } = new PgDialect().sqlToQuery(update.where)
  expect(sql).toBe(`"drawings"."id" = $1`)
})

// --- dropping unused images -----------------------------------------------

afterEach(() => {
  vi.useRealTimers()
})

const NOW = new Date("2026-10-13T12:00:00Z")
const HOUR = 60 * 60 * 1000

const image = (fileId: string, deleted?: { updated?: number }) => ({
  ...element(fileId, 1),
  type: "image",
  fileId,
  ...(deleted && { isDeleted: true, updated: deleted.updated }),
})

async function flushDelete(elements: SceneElement[]) {
  vi.useFakeTimers({ now: NOW })
  const { db, calls } = fakeDb()
  await saveRoomScene(db, "drawing-1", elements, freshState())
  const remove = calls.find((call) => call.kind === "delete")
  if (remove?.kind !== "delete") throw new Error("no delete")
  expect(remove.table).toBe(drawingFiles)
  return new PgDialect().sqlToQuery(remove.where)
}

test("a save is one statement, unless an image may have gone unused", async () => {
  vi.useFakeTimers({ now: NOW })
  const { db, calls, transactions } = fakeDb()
  const state = freshState()
  const kinds = async (elements: SceneElement[]) => {
    calls.length = 0
    await saveRoomScene(db, "drawing-1", elements, state)
    return calls.map((call) => call.kind)
  }

  // The first save of a Room clears what earlier ones left.
  expect(await kinds([image("a")])).toEqual(["update", "delete"])
  expect(transactions()).toBe(1)
  expect(await kinds([image("a")])).toEqual(["update"])
  expect(await kinds([image("a"), image("b")])).toEqual(["update"])
  expect(transactions()).toBe(1)
  // An image left the scene.
  expect(await kinds([image("b")])).toEqual(["update", "delete"])
  // An upload whose element never came is caught once its grace is over.
  vi.advanceTimersByTime(FILE_GRACE_MS + 1)
  expect(await kinds([image("b")])).toEqual(["update", "delete"])
})

test("a failed save sweeps again next time, and reads the drawing back", async () => {
  const { db } = fakeDb()
  const state = freshState()
  const failing = {
    ...db,
    transaction: () => Promise.reject(new Error("down")),
  } as unknown as typeof db

  await expect(
    saveRoomScene(failing, "drawing-1", [image("a")], state),
  ).rejects.toThrow("down")

  expect(state).toEqual({ ...freshState(), envelope: null })
})

test("a flush drops this drawing's old image rows that no image uses", async () => {
  const { sql, params } = await flushDelete([
    image("live"),
    image("just-deleted", { updated: NOW.getTime() - HOUR }),
    image("deleted-long-ago", { updated: NOW.getTime() - 25 * HOUR }),
    image("unstamped-tombstone", {}),
  ])

  expect(sql).toContain(`"drawing_files"."drawingId" =`)
  expect(sql).toContain(`"drawing_files"."fileId" not in`)
  expect(params).toContain("drawing-1")
  // An undo brings a recently deleted image back with no re-upload.
  expect(params).toEqual(expect.arrayContaining(["live", "just-deleted"]))
  expect(params).not.toContain("deleted-long-ago")
  expect(params).not.toContain("unstamped-tombstone")
})

// A guest's upload can land before the scene update that references it.
test("rows newer than the grace period are kept even when no image uses them", async () => {
  const { sql, params } = await flushDelete([])

  expect(sql).toContain(`"drawing_files"."createdAt" <`)
  expect(params).toContain(
    new Date(NOW.getTime() - FILE_GRACE_MS).toISOString(),
  )
  // No image left: every old row goes.
  expect(sql).not.toContain("not in")
})
