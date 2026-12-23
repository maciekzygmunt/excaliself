// Persistence for the room image endpoint, kept out of the route so tests can use a fake db.

import { randomUUID } from "node:crypto"
import { and, eq, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawingFiles, drawings } from "@/db/schema"
import { MAX_DRAWING_IMAGE_BYTES } from "./room-files"

/** An image as `drawing_files` holds it. */
export type StoredImage = { fileId: string; mimeType: string; bytes: Buffer }

/** Image bytes the drawing stores now. Also runs inside a transaction. */
export async function storedImageBytes(
  db: Pick<Db, "select">,
  drawingId: string,
): Promise<number> {
  const [row] = await db
    .select({
      total: sql`coalesce(sum(octet_length(${drawingFiles.bytes})), 0)`.mapWith(
        Number,
      ),
    })
    .from(drawingFiles)
    .where(eq(drawingFiles.drawingId, drawingId))
  return row?.total ?? 0
}

/** The drawing's stored file ids and their bytes in all. */
export async function storedImages(db: Db, drawingId: string) {
  const rows = await db
    .select({
      fileId: drawingFiles.fileId,
      size: sql`octet_length(${drawingFiles.bytes})`.mapWith(Number),
    })
    .from(drawingFiles)
    .where(eq(drawingFiles.drawingId, drawingId))
  return {
    fileIds: new Set(rows.map((row) => row.fileId)),
    bytes: rows.reduce((total, row) => total + row.size, 0),
  }
}

/**
 * First write per fileId wins. The id hashes the pre-downscale file, so bytes
 * can't be verified against it.
 * `full`: the image would take the drawing over `MAX_DRAWING_IMAGE_BYTES`.
 */
export async function saveRoomFile(
  db: Db,
  drawingId: string,
  { fileId, mimeType, bytes }: StoredImage,
  now: Date = new Date(),
): Promise<"stored" | "full"> {
  // Most repeats end here, without waiting for the drawing's lock.
  const [stored] = await db
    .select({ fileId: drawingFiles.fileId })
    .from(drawingFiles)
    .where(
      and(
        eq(drawingFiles.drawingId, drawingId),
        eq(drawingFiles.fileId, fileId),
      ),
    )
  if (stored) return "stored"

  return db.transaction(async (tx) => {
    // The drawing's row lock makes parallel uploads check the cap one at a
    // time. writeDrawingScene's UPDATE takes the same lock.
    await tx
      .select({ id: drawings.id })
      .from(drawings)
      .where(eq(drawings.id, drawingId))
      .for("update")

    // Checked again under the lock: a parallel upload may have stored it.
    const [held] = await tx
      .select({
        total:
          sql`coalesce(sum(octet_length(${drawingFiles.bytes})), 0)`.mapWith(
            Number,
          ),
        // Null when the drawing holds no images.
        exists: sql<
          boolean | null
        >`bool_or(${drawingFiles.fileId} = ${fileId})`,
      })
      .from(drawingFiles)
      .where(eq(drawingFiles.drawingId, drawingId))
    if (held.exists) return "stored"
    if (held.total + bytes.length > MAX_DRAWING_IMAGE_BYTES) return "full"

    await tx.insert(drawingFiles).values({
      id: randomUUID(),
      drawingId,
      fileId,
      mimeType,
      bytes,
      createdAt: now,
    })
    return "stored"
  })
}
