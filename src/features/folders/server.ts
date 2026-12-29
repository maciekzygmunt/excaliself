"use server"

import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { folders, PRIVATE_SPACE } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import { endTrashedRooms } from "@/features/collab/room-registry"
import { MAX_NAME_LENGTH } from "@/features/drawings/list-columns"
import {
  notifyDrawings,
  notifyItems,
  notifySpaces,
} from "@/features/list-updates/notify"
import {
  FOLDERS_CHANGED,
  TRASH_CHANGED,
} from "@/features/list-updates/protocol"
import { restoreFolderUnit } from "@/features/trash/restore"
import { trashFolderUnit } from "@/features/trash/trash"
import { authMiddleware } from "@/middleware/auth"
import { insertFolder } from "./create"
import { listFolders } from "./list"
import { updateFolderFields } from "./update"

export const getFolders = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    return listFolders(db, context.session.user.id)
  })

export const createFolder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      name: z.string().min(1).max(MAX_NAME_LENGTH),
      parentId: z.string().nullable().optional(),
      // Ignored inside a parent folder: the folder takes the parent's space.
      space: z.string().default(PRIVATE_SPACE),
    }),
  )
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    const folder = await insertFolder(db, userId, {
      name: data.name,
      parentId: data.parentId ?? null,
      space: data.space,
    })
    notifySpaces(userId, [folder.space], FOLDERS_CHANGED)
    return folder
  })

export const updateFolder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      id: z.string(),
      name: z.string().min(1).max(MAX_NAME_LENGTH).optional(),
      parentId: z.string().nullable().optional(),
    }),
  )
  .handler(async ({ data: { id, ...fields }, context }) => {
    const userId = context.session.user.id
    const space = await updateFolderFields(db, userId, id, fields)
    notifySpaces(userId, [space], FOLDERS_CHANGED)
  })

/** Trashes a folder and its subtree as one unit; see trashFolderUnit. */
export const trashFolder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    const swept = await trashFolderUnit(db, userId, id)
    // Swept drawings end their live rooms too, like a direct trash.
    await endTrashedRooms(swept, {
      userId,
      name: userDisplayName(context.session.user),
    })
    await notifyDrawings(db, swept)
    await notifyItems(db, folders, userId, [id], FOLDERS_CHANGED, TRASH_CHANGED)
  })

/** Restores a folder trash unit; see restoreFolderUnit for the landing rules. */
export const restoreFolder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const userId = context.session.user.id
    const { drawingIds, ...restored } = await restoreFolderUnit(db, userId, id)
    await notifyDrawings(db, drawingIds)
    await notifyItems(db, folders, userId, [id], FOLDERS_CHANGED, TRASH_CHANGED)
    return restored
  })
