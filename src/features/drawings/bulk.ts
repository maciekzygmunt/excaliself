// Engines behind the gallery's bulk actions. Each one is all or nothing: if
// any drawing is not one the caller can act on, nothing changes. Kept out of
// the server function modules, which import the live db, so tests can drive
// them with PGlite.

import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, type Space, stars } from "@/db/schema"
import { assertFolderTarget } from "@/features/folders/ownership"
import { lockFolderTreeOf } from "@/features/folders/tree-lock"
import { editableBy, visibleLiveTo } from "@/features/spaces/access"

// Live drawings the caller can change, among `ids`.
const editable = (userId: string, ids: string[]) =>
  and(
    inArray(drawings.id, ids),
    editableBy(drawings, userId),
    isNull(drawings.deletedAt),
  )

function assertAll(found: unknown[], ids: string[]) {
  if (found.length !== new Set(ids).size) throw new Error("Drawing not found")
}

/**
 * Stars or unstars drawings for the caller. Like one star, not an edit, so
 * seeing them is enough, and updatedAt stays put: starring must not reshuffle
 * recency-ordered lists. One statement, which writes only when the caller sees
 * every drawing.
 */
export async function starDrawings(
  db: Db,
  userId: string,
  ids: string[],
  starred: boolean,
): Promise<void> {
  const seen = db.$with("seen").as(
    db
      .select({ id: drawings.id })
      .from(drawings)
      .where(and(inArray(drawings.id, ids), visibleLiveTo(drawings, userId))),
  )
  const allSeen = sql`(select count(*) from ${seen}) = ${new Set(ids).size}`
  const written = db.$with("written").as(
    starred
      ? db
          .insert(stars)
          .select(
            db
              .select({
                userId: sql<string>`${userId}`.as("userId"),
                drawingId: seen.id,
              })
              .from(seen)
              .where(allSeen),
          )
          .onConflictDoNothing()
          .returning({ drawingId: stars.drawingId })
      : db
          .delete(stars)
          .where(
            and(
              eq(stars.userId, userId),
              inArray(stars.drawingId, db.select({ id: seen.id }).from(seen)),
              allSeen,
            ),
          )
          .returning({ drawingId: stars.drawingId }),
  )
  const found = await db.with(seen, written).select().from(seen)
  assertAll(found, ids)
}

/**
 * Moves drawings into a folder, or to the top of their space when null. A
 * folder takes only drawings of its own space, as a single move does.
 */
export async function moveDrawingsToFolder(
  db: Db,
  userId: string,
  ids: string[],
  folderId: string | null,
): Promise<Space[]> {
  return db.transaction(async (tx) => {
    // To the top too: several row locks could deadlock with a folder's trash.
    const spaces = folderId
      ? [await assertFolderTarget(tx, userId, folderId)]
      : await lockFolderTreeOf(tx, "place", userId, drawings, ids)
    const moved = await tx
      .update(drawings)
      .set({ folderId, updatedAt: new Date() })
      .where(and(editable(userId, ids), inArray(drawings.space, spaces)))
      .returning({ space: drawings.space })
    assertAll(moved, ids)
    return moved.map((row) => row.space)
  })
}

/**
 * Moves drawings to the trash, each as its own unit, so each one restores
 * on its own. The caller ends their Rooms.
 */
export async function trashDrawings(
  db: Db,
  userId: string,
  ids: string[],
): Promise<void> {
  await db.transaction(async (tx) => {
    // Leaves updatedAt alone, as trashDrawingUnit does.
    const trashed = await tx
      .update(drawings)
      .set({
        deletedAt: new Date(),
        trashRootId: sql`${drawings.id}`,
        deletedBy: userId,
      })
      .where(editable(userId, ids))
      .returning({ id: drawings.id })
    assertAll(trashed, ids)
  })
}
