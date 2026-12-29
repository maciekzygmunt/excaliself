// @vitest-environment node
import { eq } from "drizzle-orm"
import { expect, test, vi } from "vitest"
import { createPreviewDb } from "@/db/preview"
import { drawingFiles, drawings } from "@/db/schema"
import { saveRoomFile, storedImageBytes, storedImages } from "./room-file-store"
import { MAX_DRAWING_IMAGE_BYTES } from "./room-files"

// Exercise the real lock and byte accounting with 2 KiB uploads.
vi.mock("./room-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./room-files")>()),
  MAX_DRAWING_IMAGE_BYTES: 20 * 1024,
}))

// A guest can fire many uploads at once; together they must still fit the cap.
test("parallel uploads never take a drawing over its image cap", async () => {
  const db = await createPreviewDb()
  const [drawing] = await db.select({ id: drawings.id }).from(drawings).limit(1)
  await db.delete(drawingFiles).where(eq(drawingFiles.drawingId, drawing.id))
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
