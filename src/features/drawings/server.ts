"use server"

import { createServerFn } from "@tanstack/react-start"
import { and, eq, isNull } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/db"
import { drawingFiles, drawings, PRIVATE_SPACE, stars } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import { MAX_IMAGE_BYTES } from "@/features/collab/image-cap"
import { endTrashedRooms, rooms } from "@/features/collab/room-registry"
import { roomElements } from "@/features/collab/room-session"
import { listUpdates } from "@/features/list-updates/hub"
import { notifyItems, notifySpaces } from "@/features/list-updates/notify"
import { LISTS_CHANGED, TRASH_CHANGED } from "@/features/list-updates/protocol"
import { visibleTo } from "@/features/spaces/access"
import { restoreDrawingUnit } from "@/features/trash/restore"
import { trashDrawingUnit } from "@/features/trash/trash"
import { authMiddleware } from "@/middleware/auth"
import { insertDrawing } from "./create"
import { copyDrawing } from "./duplicate"
import { bytesToDataUrl } from "./file-bytes"
import { listDrawings } from "./list"
import { drawingColumns, MAX_NAME_LENGTH } from "./list-columns"
import { importDrawing, sceneContentSchema } from "./scene-import"
import { writeDrawingScene } from "./scene-write"
import { updateDrawingFields } from "./update"

export const getDrawings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => listDrawings(db, context.session.user.id))

/** One drawing's stored scene, for its card preview. Trashed ones too. */
export const getDrawingScene = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ data: id, context }) => {
    const [drawing] = await db
      .select({ data: drawings.data })
      .from(drawings)
      .where(
        and(eq(drawings.id, id), visibleTo(drawings, context.session.user.id)),
      )
    return drawing?.data ?? null
  })

export const getDrawingWithFiles = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    // Trashed drawings load too (deletedAt set) so /draw/$id can render the
    // read-only trashed view (spec §5.11) instead of a dead end. Writes stay
    // blocked server-side in saveDrawingScene regardless.
    const [drawing] = await db
      .select(drawingColumns)
      .from(drawings)
      .where(and(eq(drawings.id, id), visibleTo(drawings, userId)))
    if (!drawing) return null

    const files = await db
      .select({
        fileId: drawingFiles.fileId,
        mimeType: drawingFiles.mimeType,
        bytes: drawingFiles.bytes,
        createdAt: drawingFiles.createdAt,
      })
      .from(drawingFiles)
      .where(eq(drawingFiles.drawingId, id))

    return {
      ...drawing,
      files: files.map(({ bytes, ...file }) => ({
        ...file,
        dataUrl: bytesToDataUrl(file.mimeType, bytes),
      })),
    }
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
    const { id, space } = await insertDrawing(db, userId, {
      name: data.name ?? "Untitled",
      folderId: data.folderId ?? null,
      space: data.space,
      elements: [],
    })
    notifySpaces(userId, [space], LISTS_CHANGED)
    return id
  })

/** The "Duplicate" menu action: a copy next to the drawing, named "… (copy)". */
export const duplicateDrawing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    const copy = await copyDrawing(
      db,
      userId,
      id,
      // A live Room holds newer edits than the stored scene
      await roomElements(rooms, id),
    )
    await notifyItems(db, drawings, userId, [copy.id], LISTS_CHANGED)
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
    notifySpaces(userId, [imported.space], LISTS_CHANGED)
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
    const userId = context.session.user.id
    await updateDrawingFields(db, userId, id, updateData)
    await notifyItems(db, drawings, userId, [id], LISTS_CHANGED)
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
    // A star is the caller's own row, so the drawing's updatedAt stays put:
    // starring is not an edit and must not reshuffle recency-ordered lists.
    const [drawing] = await db
      .select({ id: drawings.id })
      .from(drawings)
      .where(
        and(
          eq(drawings.id, id),
          visibleTo(drawings, userId),
          isNull(drawings.deletedAt),
        ),
      )
    if (!drawing) throw new Error("Drawing not found")

    if (starred) {
      await db
        .insert(stars)
        .values({ userId, drawingId: id })
        .onConflictDoNothing()
    } else {
      await db
        .delete(stars)
        .where(and(eq(stars.userId, userId), eq(stars.drawingId, id)))
    }
    listUpdates.notify(LISTS_CHANGED, { to: [userId] })
  })

export const saveDrawingScene = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string(),
      data: z.string(),
      files: z.array(z.object({ fileId: z.string(), dataUrl: z.string() })),
    }),
  )
  .handler(async ({ data: { id, data: sceneData, files }, context }) =>
    writeDrawingScene(
      db,
      context.session.user.id,
      { id, data: sceneData, files },
      MAX_IMAGE_BYTES,
    ),
  )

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
    await notifyItems(db, drawings, userId, [id], LISTS_CHANGED, TRASH_CHANGED)
  })

/** Restores a trashed drawing; see restoreDrawingUnit for the landing rules. */
export const restoreDrawing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    const restored = await restoreDrawingUnit(db, userId, id)
    await notifyItems(db, drawings, userId, [id], LISTS_CHANGED, TRASH_CHANGED)
    return restored
  })
