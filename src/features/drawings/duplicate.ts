// The "Duplicate" menu action, kept out of server.ts so tests can drive it.

import { randomUUID } from "node:crypto"
import { and, eq, isNull, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawingFiles, drawings, type Space } from "@/db/schema"
import { lockFolderTreeOf } from "@/features/folders/tree-lock"
import { editableBy } from "@/features/spaces/access"
import { MAX_NAME_LENGTH } from "./list-columns"
import { sceneText } from "./search"

const COPY_SUFFIX = " (copy)"

/**
 * Copies a drawing and its images next to it: same folder, same space. The
 * copy is the caller's own, new and unstarred, with no share link.
 * `liveElements`: the scene of the drawing's open Room, newer than the stored one.
 */
export async function copyDrawing(
  db: Db,
  userId: string,
  id: string,
  liveElements: readonly Record<string, unknown>[] | null,
): Promise<{ id: string; name: string; space: Space }> {
  return db.transaction(async (tx) => {
    const [space] = await lockFolderTreeOf(tx, "place", userId, drawings, [id])
    if (space === undefined) throw new Error("Drawing not found")
    const isSource = and(
      eq(drawings.id, id),
      eq(drawings.space, space),
      editableBy(drawings, userId),
      isNull(drawings.deletedAt),
    )

    let scene: { data: string; searchText: string } | null = null
    if (liveElements) {
      const [source] = await tx
        .select({ data: drawings.data })
        .from(drawings)
        .where(isSource)
      if (!source) throw new Error("Drawing not found")
      scene = {
        data: withElements(source.data, liveElements),
        searchText: sceneText(liveElements),
      }
    }

    // In SQL, so a stored scene never passes through the app. Every column,
    // in the table's order.
    const now = sql.param(new Date(), drawings.createdAt)
    const [copy] = await tx
      .insert(drawings)
      .select(
        tx
          .select({
            id: sql<string>`${randomUUID()}`.as("id"),
            // Cut so it still fits the name limit
            name: sql<string>`left(${drawings.name}, ${MAX_NAME_LENGTH - COPY_SUFFIX.length}) || ${COPY_SUFFIX}`.as(
              "name",
            ),
            data: scene ? sql<string>`${scene.data}`.as("data") : drawings.data,
            searchText: scene
              ? sql<string>`${scene.searchText}`.as("searchText")
              : drawings.searchText,
            folderId: drawings.folderId,
            excalidrawPlusId: sql<null>`null`.as("excalidrawPlusId"),
            space: drawings.space,
            createdBy: sql<string>`${userId}`.as("createdBy"),
            deletedAt: sql<null>`null`.as("deletedAt"),
            trashRootId: sql<null>`null`.as("trashRootId"),
            deletedBy: sql<null>`null`.as("deletedBy"),
            createdAt: sql<Date>`${now}`.as("createdAt"),
            updatedAt: sql<Date>`${now}`.as("updatedAt"),
          })
          .from(drawings)
          .where(isSource),
      )
      .returning({ id: drawings.id, name: drawings.name })
    if (!copy) throw new Error("Drawing not found")

    await tx.insert(drawingFiles).select(
      tx
        .select({
          id: sql<string>`gen_random_uuid()::text`.as("id"),
          drawingId: sql<string>`${copy.id}`.as("drawingId"),
          fileId: drawingFiles.fileId,
          mimeType: drawingFiles.mimeType,
          bytes: drawingFiles.bytes,
          createdAt: sql<Date>`now()`.as("createdAt"),
        })
        .from(drawingFiles)
        .where(eq(drawingFiles.drawingId, id)),
    )
    return { ...copy, space }
  })
}

/** The stored scene with its elements swapped; keeps appState and the rest. */
function withElements(
  data: string,
  elements: readonly Record<string, unknown>[],
): string {
  let scene: unknown
  try {
    scene = JSON.parse(data)
  } catch {}
  const base =
    typeof scene === "object" && scene !== null && !Array.isArray(scene)
      ? scene
      : {}
  return JSON.stringify({ ...base, elements })
}
