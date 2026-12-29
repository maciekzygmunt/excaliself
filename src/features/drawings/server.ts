"use server"

import { createServerFn } from "@tanstack/react-start"
import { and, eq, sql } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/db"
import { drawingFiles, drawings, PRIVATE_SPACE } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import { MAX_IMAGE_BYTES } from "@/features/collab/image-cap"
import { endTrashedRooms, rooms } from "@/features/collab/room-registry"
import { roomElements } from "@/features/collab/room-session"
import { listUpdates } from "@/features/list-updates/hub"
import { notifyDrawings, notifyItems } from "@/features/list-updates/notify"
import {
  drawingsChanged,
  drawingsEdited,
  MAX_NAMED_DRAWINGS,
  TRASH_CHANGED,
} from "@/features/list-updates/protocol"
import { visibleTo } from "@/features/spaces/access"
import { restoreDrawingUnit } from "@/features/trash/restore"
import { trashDrawingUnit } from "@/features/trash/trash"
import { authMiddleware } from "@/middleware/auth"
import { starDrawings } from "./bulk"
import { insertDrawing } from "./create"
import { copyDrawing } from "./duplicate"
import { listDrawings } from "./list"
import { drawingDetailColumns, MAX_NAME_LENGTH } from "./list-columns"
import { importDrawing, sceneContentSchema } from "./scene-import"
import { writeDrawingScene } from "./scene-write"
import { updateDrawingFields } from "./update"

export const getDrawings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => listDrawings(db, context.session.user.id))

/** Those of these drawings that belong in the caller's list. */
export const getDrawingRows = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.array(z.string()).max(MAX_NAMED_DRAWINGS))
  .handler(({ data: ids, context }) =>
    listDrawings(db, context.session.user.id, ids),
  )

/** One drawing with its scene. The canvas fetches the images' bytes itself. */
export const getDrawing = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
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
      })
      .from(drawings)
      .where(and(eq(drawings.id, id), visibleTo(drawings, userId)))
    return drawing ?? null
  })

export const createDrawing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      name: z.string().min(1).max(MAX_NAME_LENGTH).optional(),
      folderId: z.string().nullable().optional(),
      // Ignored inside a folder: the drawing takes the folder's space.
      space: z.string().default(PRIVATE_SPACE),
    }),
  )
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    const { id } = await insertDrawing(db, userId, {
      name: data.name ?? "Untitled",
      folderId: data.folderId ?? null,
      space: data.space,
      elements: [],
    })
    await notifyDrawings(db, [id])
    return id
  })

/** The "Duplicate" menu action: a copy next to the drawing, named "… (copy)". */
export const duplicateDrawing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    const { space, ...copy } = await copyDrawing(
      db,
      userId,
      id,
      // A live Room holds newer edits than the stored scene
      await roomElements(rooms, id),
    )
    await notifyDrawings(db, [copy.id])
    return copy
  })

/** One .excalidraw file dropped on the sidebar, as a new drawing. */
export const importDrawingFile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      name: z.string().max(MAX_NAME_LENGTH),
      folderId: z.string().nullable(),
      // Ignored inside a folder: the drawing takes the folder's space.
      space: z.string(),
      lastModified: z.number().int().nonnegative(),
      content: sceneContentSchema,
    }),
  )
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    const imported = await importDrawing(db, userId, data)
    await notifyDrawings(db, [imported.id])
    return imported
  })

export const updateDrawing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string(),
      updateData: z.object({
        name: z.string().max(MAX_NAME_LENGTH).optional(),
        folderId: z.string().nullable().optional(),
      }),
    }),
  )
  .handler(async ({ data: { id, updateData }, context }) => {
    await updateDrawingFields(db, context.session.user.id, id, updateData)
    await notifyDrawings(db, [id])
  })

export const setDrawingStarred = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string(),
      starred: z.boolean(),
    }),
  )
  .handler(async ({ data: { id, starred }, context }) => {
    const userId = context.session.user.id
    await starDrawings(db, userId, [id], starred)
    listUpdates.notify(drawingsChanged([id]), { to: [userId] })
  })

export const saveDrawingScene = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string(),
      data: z.string(),
      files: z.array(z.object({ fileId: z.string(), dataUrl: z.string() })),
      keepFileIds: z.array(z.string()).optional(),
    }),
  )
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    const result = await writeDrawingScene(db, userId, data, MAX_IMAGE_BYTES)
    // Only a Private drawing is saved here.
    if (result.status === "saved")
      listUpdates.notify(drawingsEdited([data.id]), { to: [userId] })
    return result
  })

export const trashDrawing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    await trashDrawingUnit(db, userId, id)
    // Flush and close the live room. The share row survives, so restore
    // revives the link.
    await endTrashedRooms([id], {
      userId,
      name: userDisplayName(context.session.user),
    })
    await notifyDrawings(db, [id])
    await notifyItems(db, drawings, userId, [id], TRASH_CHANGED)
  })

/** Restores a trashed drawing; see restoreDrawingUnit for the landing rules. */
export const restoreDrawing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    const restored = await restoreDrawingUnit(db, userId, id)
    await notifyDrawings(db, [id])
    await notifyItems(db, drawings, userId, [id], TRASH_CHANGED)
    return restored
  })
