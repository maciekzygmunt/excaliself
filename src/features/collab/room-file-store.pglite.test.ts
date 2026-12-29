// @vitest-environment node
import { beforeAll, expect, test, vi } from "vitest"
import { createPreviewDb } from "@/db/preview"
import { drawings } from "@/db/schema"
import { saveRoomFile, storedImageBytes, storedImages } from "./room-file-store"
import { MAX_DRAWING_IMAGE_BYTES } from "./room-files"

// Exercise the real lock and byte accounting with 2 KiB uploads.
vi.mock("./room-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./room-files")>()),
  MAX_DRAWING_IMAGE_BYTES: 20 * 1024,
}))

let db: Awaited<ReturnType<typeof createPreviewDb>>
beforeAll(async () => {
  db = await createPreviewDb()
}, 30_000)

test("only the same file in the same drawing counts as a repeat", async () => {
  const ids = ["first", "second"]
  await db
    .insert(drawings)
    .values(ids.map((id) => ({ id, name: id, space: "team" })))
  const image = {
    fileId: "a",
    bytes: Buffer.from("abc"),
    mimeType: "image/png",
  }

  await saveRoomFile(db, "first", image)
  await saveRoomFile(db, "second", image)
  await saveRoomFile(db, "second", { ...image, fileId: "b" })
  await saveRoomFile(db, "second", image)

  expect((await storedImages(db, "second")).fileIds).toEqual(
    new Set(["a", "b"]),
  )
})

// A guest can fire many uploads at once; together they must still fit the cap.
test("parallel uploads never take a drawing over its image cap", async () => {
  const drawing = { id: "parallel", name: "Parallel", space: "team" }
  await db.insert(drawings).values(drawing)
  const bytes = Buffer.alloc(MAX_DRAWING_IMAGE_BYTES / 10)

  const results = await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      saveRoomFile(db, drawing.id, {
        fileId: `f${i}`,
        mimeType: "image/png",
        bytes,
      }),
    ),
  )

  expect(results.filter((r) => r === "stored")).toHaveLength(10)
  expect(await storedImageBytes(db, drawing.id)).toBe(MAX_DRAWING_IMAGE_BYTES)
  const stored = await storedImages(db, drawing.id)
  expect(stored.bytes).toBe(MAX_DRAWING_IMAGE_BYTES)
  expect(stored.fileIds.size).toBe(10)
}, 30_000)
