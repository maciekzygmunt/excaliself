// A new drawing, from the Create dialog or an MCP client. Kept out of
// server.ts so the MCP endpoint can share it.

import { randomUUID } from "node:crypto"
import type { Db } from "@/db"
import { drawings, PRIVATE_SPACE, type Space } from "@/db/schema"
import { lockPlacement } from "@/features/folders/ownership"
import {
  type Actor,
  actorId,
  requireSpaceEditor,
} from "@/features/spaces/access"
import { sceneText } from "./search"

/**
 * Inside a folder the drawing takes the folder's space, and `space` is
 * ignored. A new drawing has no Room yet, so its first scene is written here
 * whatever its space.
 */
export async function insertDrawing(
  db: Db,
  actor: Actor,
  input: {
    name: string
    folderId: string | null
    space: Space
    elements: readonly Record<string, unknown>[]
  },
): Promise<{ id: string; space: Space }> {
  const id = randomUUID()
  const now = new Date()
  const { folderId, space } = input
  const insert = async (tx: Pick<Db, "insert">, space: Space) => {
    await tx.insert(drawings).values({
      id,
      name: input.name,
      data: JSON.stringify({ elements: input.elements, appState: {} }),
      searchText: sceneText(input.elements),
      folderId,
      space,
      createdBy: actorId(actor),
      createdAt: now,
      updatedAt: now,
    })
    return { id, space }
  }

  // At the top of Private there's no tree to lock and only one statement.
  if (folderId === null && space === PRIVATE_SPACE) {
    await requireSpaceEditor(db, actor, space)
    return insert(db, space)
  }
  return db.transaction(async (tx) =>
    insert(tx, await lockPlacement(tx, actor, folderId, space)),
  )
}
