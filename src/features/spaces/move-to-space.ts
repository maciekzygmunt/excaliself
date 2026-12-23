// The move engine: the one path that takes a row across spaces, from Private
// or a shared space into another shared space, never into Private (ADR 0002).
// Kept out of server.ts, which imports the live db, so tests can drive it with
// a fake db. move-live.ts adds the Rooms.

import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import type { Db } from "@/db"
import {
  drawings,
  folders,
  PRIVATE_SPACE,
  shareRedirects,
  shares,
} from "@/db/schema"
import { collectFolderSubtreeIds } from "@/features/folders/subtree"
import { lockFolderTree, type Tx } from "@/features/folders/tree-lock"
import {
  type Actor,
  editableBy,
  inPrivateSpaceOf,
  requireSpaceEditor,
} from "./access"

export type MoveItem = { type: "drawing" | "folder"; id: string }

/**
 * Moves a live drawing or folder the caller can see from `sourceSpace` (their
 * Private space or a shared space) into `space`, another shared space they
 * are in, under `targetFolderId` (a live folder of that space) or at its root
 * when null. The row must still be in `sourceSpace` inside the transaction,
 * so a confirm made against a stale list fails instead of moving it from
 * elsewhere. A folder takes its whole subtree, trashed rows included, so a
 * later restore never lands a row under a folder of another space. Ids,
 * Creators, comments and images are kept. `members` Share links go (a shared
 * drawing takes only guest links) and leave a redirect to the drawing;
 * `anyone` links stay, so guests keep their way in. Returns the moved drawing
 * ids for the Handoff and the Rooms.
 */
export async function moveToSpace(
  db: Db,
  actor: Actor,
  item: MoveItem,
  space: string,
  targetFolderId: string | null,
  sourceSpace: string = PRIVATE_SPACE,
): Promise<string[]> {
  return db.transaction(async (tx) => {
    await lockFolderTree(
      tx,
      item.type === "folder" ? "change" : "place",
      actor,
      [sourceSpace, space],
    )
    await requireTargetSpace(tx, actor, space, sourceSpace)
    if (targetFolderId) {
      const [target] = await tx
        .select({ id: folders.id })
        .from(folders)
        .where(
          and(
            eq(folders.id, targetFolderId),
            editableBy(folders, actor),
            eq(folders.space, space),
            isNull(folders.deletedAt),
          ),
        )
      if (!target) throw new Error("Folder not found")
    }

    let moved: { id: string }[]
    if (item.type === "drawing") {
      // Drawing moves share the tree locks; a second move waits for this row
      // and then finds it no longer in the source space.
      moved = await tx
        .update(drawings)
        .set({ space, folderId: targetFolderId })
        .where(
          and(
            eq(drawings.id, item.id),
            inSource(drawings, actor, sourceSpace),
            isNull(drawings.deletedAt),
          ),
        )
        .returning({ id: drawings.id })
      if (moved.length === 0) throw new Error("Drawing not found")
    } else {
      // Trashed rows too: they still sit in the subtree.
      const sourceFolders = await tx
        .select({
          id: folders.id,
          parentId: folders.parentId,
          deletedAt: folders.deletedAt,
        })
        .from(folders)
        .where(inSource(folders, actor, sourceSpace))
      const root = sourceFolders.find((folder) => folder.id === item.id)
      if (!root || root.deletedAt) throw new Error("Folder not found")
      const folderIds = [...collectFolderSubtreeIds(sourceFolders, item.id)]

      await tx
        .update(folders)
        .set({
          space,
          parentId: sql`case when ${eq(folders.id, item.id)} then ${targetFolderId}::text else ${folders.parentId} end`,
        })
        .where(inArray(folders.id, folderIds))
      // Membership is not checked again: the caller may have lost it since, and
      // the drawings must not stay behind.
      moved = await tx
        .update(drawings)
        .set({ space })
        .where(
          and(
            inArray(drawings.folderId, folderIds),
            sourceSpace === PRIVATE_SPACE
              ? inPrivateSpaceOf(drawings, actor)
              : eq(drawings.space, sourceSpace),
          ),
        )
        .returning({ id: drawings.id })
    }

    const drawingIds = moved.map((drawing) => drawing.id)
    await dropMembersLinks(tx, drawingIds)
    return drawingIds
  })
}

/**
 * Moves several live drawings, all in `sourceSpace`, to the root of `space`,
 * all or nothing, with the same rules as {@link moveToSpace}.
 */
export async function moveDrawingsToSpace(
  db: Db,
  actor: Actor,
  ids: string[],
  space: string,
  sourceSpace: string = PRIVATE_SPACE,
): Promise<void> {
  await db.transaction(async (tx) => {
    await lockFolderTree(tx, "place", actor, [sourceSpace, space])
    await requireTargetSpace(tx, actor, space, sourceSpace)
    const moved = await tx
      .update(drawings)
      .set({ space, folderId: null })
      .where(
        and(
          inArray(drawings.id, ids),
          inSource(drawings, actor, sourceSpace),
          isNull(drawings.deletedAt),
        ),
      )
      .returning({ id: drawings.id })
    if (moved.length !== new Set(ids).size) throw new Error("Drawing not found")
    await dropMembersLinks(tx, ids)
  })
}

// Nothing moves into Private, and a move within one space is no move.
async function requireTargetSpace(
  tx: Tx,
  actor: Actor,
  space: string,
  sourceSpace: string,
) {
  if (space === PRIVATE_SPACE || space === sourceSpace)
    throw new Error("Space not found")
  await requireSpaceEditor(tx, actor, space)
}

// Rows the caller can see that are still in `sourceSpace`: for Private, only
// their own; for a shared space, only if they are its member.
const inSource = (
  table: typeof drawings | typeof folders,
  actor: Actor,
  sourceSpace: string,
) => and(editableBy(table, actor), eq(table.space, sourceSpace))

// `members` links go and leave a redirect; `anyone` links stay.
async function dropMembersLinks(tx: Tx, drawingIds: string[]) {
  if (drawingIds.length === 0) return
  const membersLinks = await tx
    .delete(shares)
    .where(
      and(
        inArray(shares.drawingId, drawingIds),
        eq(shares.audience, "members"),
      ),
    )
    .returning({ token: shares.token, drawingId: shares.drawingId })
  if (membersLinks.length > 0)
    await tx.insert(shareRedirects).values(membersLinks)
}
