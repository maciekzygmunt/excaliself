// Renames a drawing or moves it to a folder, for the app and the MCP tools.
// Kept out of server.ts so the MCP endpoint can share it.

import { and, eq, isNull } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, type Space } from "@/db/schema"
import { assertFolderTarget } from "@/features/folders/ownership"
import { type Actor, editableBy } from "@/features/spaces/access"

/** `folderId: null` moves the drawing to the top of its space. */
export async function updateDrawingFields(
  db: Db,
  actor: Actor,
  id: string,
  fields: { name?: string; folderId?: string | null },
): Promise<Space> {
  const update = async (tx: Pick<Db, "update">, targetSpace?: Space) => {
    // Access is enforced in the statement itself; zero rows means "not
    // found" so others can't tell a private drawing exists. Trashed
    // drawings are treated the same — no edits while in the trash — and so
    // is a move into a folder of the other space.
    const [updated] = await tx
      .update(drawings)
      .set({ ...fields, updatedAt: new Date() })
      .where(
        and(
          eq(drawings.id, id),
          editableBy(drawings, actor),
          isNull(drawings.deletedAt),
          targetSpace === undefined
            ? undefined
            : eq(drawings.space, targetSpace),
        ),
      )
      .returning({ space: drawings.space })
    if (!updated) throw new Error("Drawing not found")
    return updated.space
  }

  const { folderId } = fields
  // A rename, or a move to the top: one statement, on no folder.
  if (!folderId) return update(db)
  return db.transaction(async (tx) =>
    update(tx, await assertFolderTarget(tx, actor, folderId)),
  )
}
