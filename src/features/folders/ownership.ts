import { and, eq, isNull, sql } from "drizzle-orm"
import { folders, PRIVATE_SPACE, type Space } from "@/db/schema"
import {
  type Actor,
  editableBy,
  requireSpaceEditor,
} from "@/features/spaces/access"
import { lockFolderTree, lockFolderTreeOf, type Tx } from "./tree-lock"

/**
 * Rejects a folder id the caller may not place content into: one they can't
 * change, one in the trash, or (when moving a folder) itself or a descendant.
 * Throws "not found" so others can't tell a private folder exists.
 *
 * Returns the folder's space. Content created in it takes that space, and
 * content moved into it must already be in it: only the move-to-space engine
 * crosses spaces.
 *
 * Takes the lock on the folder's tree (see lockFolderTree), so the answer
 * holds until the write commits.
 */
export async function assertFolderTarget(
  tx: Tx,
  actor: Actor,
  targetId: string,
  movingId?: string,
): Promise<Space> {
  const [space] = await lockFolderTreeOf(
    tx,
    movingId === undefined ? "place" : "change",
    actor,
    folders,
    [targetId],
  )
  if (space === undefined) throw new Error("Folder not found")
  const [target] = await tx
    .select({ space: folders.space })
    .from(folders)
    .where(
      and(
        eq(folders.id, targetId),
        // Else it changed space during the wait, and its new tree isn't locked.
        eq(folders.space, space),
        editableBy(folders, actor),
        isNull(folders.deletedAt),
        movingId === undefined
          ? undefined
          : sql`${movingId} not in (${withAncestors(targetId)})`,
      ),
    )
  if (!target) throw new Error("Folder not found")
  return target.space
}

// A folder's id and every id above it. `union` ends the walk on a cycle.
const withAncestors = (id: string) => sql`
  with recursive ancestors as (
    select f."id", f."parentId" from ${folders} f where f."id" = ${id}
    union
    select f."id", f."parentId" from ${folders} f
    join ancestors on f."id" = ancestors."parentId"
  ) select "id" from ancestors`

/**
 * The space new content lands in: the folder's, else `space`, once the caller
 * may add to it. Takes the lock that keeps the answer true until the write
 * commits. The top of Private needs none: nobody can delete or move it.
 */
export async function lockPlacement(
  tx: Tx,
  actor: Actor,
  folderId: string | null,
  space: Space,
): Promise<Space> {
  if (folderId) return assertFolderTarget(tx, actor, folderId)
  if (space !== PRIVATE_SPACE) await lockFolderTree(tx, "place", actor, [space])
  await requireSpaceEditor(tx, actor, space)
  return space
}
