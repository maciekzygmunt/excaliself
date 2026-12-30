import { and, eq, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawingFiles, drawings, PRIVATE_SPACE, shares } from "@/db/schema"
import {
  finishRoomWrite,
  type RoomRegistry,
} from "@/features/collab/room-session"
import { visibleTo } from "@/features/spaces/access"
import { drawingDetailColumns } from "./list-columns"

/** The first solo canvas after unsharing must start from the final Room write. */
export async function readDrawingScene(
  db: Db,
  registry: RoomRegistry,
  userId: string,
  id: string,
) {
  const read = async () => {
    // Trashed drawings load too (deletedAt set) so /draw/$id can render the
    // read-only trashed view (spec §5.11) instead of a dead end. Writes stay
    // blocked server-side in saveDrawingScene regardless.
    const [drawing] = await db
      .select({
        ...drawingDetailColumns,
        // In one statement, so the ids belong to the scene they come with.
        storedFileIds: sql<string[]>`array(
          select ${drawingFiles.fileId} from ${drawingFiles}
          where ${drawingFiles.drawingId} = ${id}
        )`,
        hasEditLink: sql<boolean>`exists(
          select from ${shares}
          where ${shares.drawingId} = ${id} and ${shares.permission} = 'edit'
        )`,
      })
      .from(drawings)
      .where(and(eq(drawings.id, id), visibleTo(drawings, userId)))
    return drawing ?? null
  }
  const before = registry.rooms.get(id)
  const drawing = await read()
  if (!drawing || drawing.space !== PRIVATE_SPACE || drawing.deletedAt)
    return drawing

  // Only an authorized Private reader can prompt a retry. The Room may have
  // finished its last write while our first SELECT was in flight.
  const current = registry.rooms.get(id)
  if (
    current &&
    !current.seats.size &&
    (current.dirty || current.queuedWrites)
  ) {
    await finishRoomWrite(registry, current)
  }
  if (registry.stoppingLinks.has(id)) throw new Error("Drawing is still saving")
  if (before !== registry.rooms.get(id) || current !== registry.rooms.get(id))
    return read()
  return drawing
}
