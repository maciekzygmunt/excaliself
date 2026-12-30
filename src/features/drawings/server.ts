"use server"

import { createServerFn } from "@tanstack/react-start"
import { setResponseHeader } from "@tanstack/react-start/server"
import { z } from "zod"
import { db } from "@/db"
import { drawings, PRIVATE_SPACE } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import { MAX_IMAGE_BYTES } from "@/features/collab/image-cap"
import { endTrashedRooms, rooms } from "@/features/collab/room-registry"
import { roomElements } from "@/features/collab/room-session"
import { listUpdates } from "@/features/list-updates/hub"
import { notifyItems, notifySpaces } from "@/features/list-updates/notify"
import {
  DRAWINGS_CHANGED,
  LISTS_CHANGED,
  TRASH_CHANGED,
} from "@/features/list-updates/protocol"
import { restoreDrawingUnit } from "@/features/trash/restore"
import { trashDrawingUnit } from "@/features/trash/trash"
import { COMPRESS_HEADER, LONG_ANSWER } from "@/lib/compress-response"
import { authMiddleware } from "@/middleware/auth"
import { starDrawings } from "./bulk"
import { insertDrawing } from "./create"
import { copyDrawing } from "./duplicate"
import { listDrawingChanges, listDrawings } from "./list"
import { MAX_NAME_LENGTH } from "./list-columns"
import { BUCKETS } from "./list-digest"
import { importDrawing, sceneContentSchema } from "./scene-import"
import { readDrawingScene } from "./scene-read"
import { writeDrawingScene } from "./scene-write"
import { updateDrawingFields } from "./update"

export const getDrawings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => listDrawings(db, context.session.user.id))

/** The part of `getDrawings` that differs from the list a tab holds. */
export const getDrawingChanges = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.array(z.number()).length(BUCKETS))
  .handler(({ data: digest, context }) =>
    listDrawingChanges(db, context.session.user.id, digest),
  )

/** One drawing with its scene. The canvas fetches the images' bytes itself. */
export const getDrawing = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    const read = await readDrawingScene(db, rooms, userId, id)
    if (!read) return null
    const { hasEditLink, ...drawing } = read
    // An edit link's guest writes next to old deletions that only members read.
    if (!hasEditLink && drawing.data.length > LONG_ANSWER)
      setResponseHeader(COMPRESS_HEADER, "1")
    return drawing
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
    const { space, ...copy } = await copyDrawing(
      db,
      userId,
      id,
      // A live Room holds newer edits than the stored scene
      await roomElements(rooms, id),
    )
    notifySpaces(userId, [space], LISTS_CHANGED)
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
    const space = await updateDrawingFields(db, userId, id, updateData)
    notifySpaces(userId, [space], DRAWINGS_CHANGED)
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
    listUpdates.notify(DRAWINGS_CHANGED, { to: [userId] })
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
  .handler(async ({ data, context }) =>
    writeDrawingScene(
      db,
      context.session.user.id,
      data,
      MAX_IMAGE_BYTES,
      rooms,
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
