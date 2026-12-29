// Renames a folder or moves it within its space. Kept out of server.ts, which
// imports the live db, so tests can drive it.

import { and, eq, isNull } from "drizzle-orm"
import type { Db } from "@/db"
import { folders, type Space } from "@/db/schema"
import { editableBy } from "@/features/spaces/access"
import { assertFolderTarget } from "./ownership"
import { lockFolderTreeOf } from "./tree-lock"

/** `parentId: null` moves the folder to the top of its space. */
export async function updateFolderFields(
  db: Db,
  userId: string,
  id: string,
  fields: { name?: string; parentId?: string | null },
): Promise<Space> {
  const update = async (tx: Pick<Db, "update">, space?: Space) => {
    // Access is enforced in the statement itself; zero rows means "not
    // found" so others can't tell a private folder exists. Trashed folders
    // are treated the same — no edits while in the trash — and so is a move
    // into a folder of another space.
    const [updated] = await tx
      .update(folders)
      .set({ ...fields, updatedAt: new Date() })
      .where(
        and(
          eq(folders.id, id),
          editableBy(folders, userId),
          isNull(folders.deletedAt),
          space === undefined ? undefined : eq(folders.space, space),
        ),
      )
      .returning({ space: folders.space })
    if (!updated) throw new Error("Folder not found")
    return updated.space
  }

  const { parentId } = fields
  if (parentId === undefined) return update(db)
  return db.transaction(async (tx) => {
    if (parentId)
      return update(tx, await assertFolderTarget(tx, userId, parentId, id))
    const [space] = await lockFolderTreeOf(tx, "change", userId, folders, [id])
    if (space === undefined) throw new Error("Folder not found")
    return update(tx, space)
  })
}
