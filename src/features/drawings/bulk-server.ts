"use server"

// The gallery's bulk actions: one request and one list update per action,
// all or nothing. See bulk.ts for the rules.

import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { drawings, PRIVATE_SPACE } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import { endTrashedRooms } from "@/features/collab/room-registry"
import { listUpdates } from "@/features/list-updates/hub"
import { notifyItems, notifySpaces } from "@/features/list-updates/notify"
import {
  DRAWINGS_CHANGED,
  LISTS_CHANGED,
  TRASH_CHANGED,
} from "@/features/list-updates/protocol"
import { moveDrawingsToSpaceLive } from "@/features/spaces/move-live"
import { restoreDrawingUnits } from "@/features/trash/restore"
import { authMiddleware } from "@/middleware/auth"
import {
  moveDrawingsToFolder as moveDrawingsToFolderEngine,
  starDrawings,
  trashDrawings as trashDrawingsEngine,
} from "./bulk"

const ids = z.array(z.string()).min(1)

export const setDrawingsStarred = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ids, starred: z.boolean() }))
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    await starDrawings(db, userId, data.ids, data.starred)
    listUpdates.notify(DRAWINGS_CHANGED, { to: [userId] })
  })

export const moveDrawingsToFolder = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ ids, folderId: z.string().nullable() }))
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    const spaces = await moveDrawingsToFolderEngine(
      db,
      userId,
      data.ids,
      data.folderId,
    )
    notifySpaces(userId, spaces, DRAWINGS_CHANGED)
  })

export const trashDrawings = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ids)
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    await trashDrawingsEngine(db, userId, data)
    await endTrashedRooms(data, {
      userId,
      name: userDisplayName(context.session.user),
    })
    await notifyItems(db, drawings, userId, data, LISTS_CHANGED, TRASH_CHANGED)
  })

/** Undo for trashDrawings. Each drawing lands as a single restore does. */
export const restoreDrawings = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(ids)
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    await restoreDrawingUnits(db, userId, data)
    await notifyItems(db, drawings, userId, data, LISTS_CHANGED, TRASH_CHANGED)
  })

/**
 * Drawings all in `sourceSpace` (Private or a shared space) → another shared
 * space's root. The grid has no open canvas to flush.
 */
export const moveDrawingsToSpace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      ids,
      space: z.string(),
      sourceSpace: z.string().default(PRIVATE_SPACE),
    }),
  )
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    await moveDrawingsToSpaceLive(
      db,
      userId,
      data.ids,
      data.space,
      data.sourceSpace,
    )
    notifySpaces(userId, [data.space], LISTS_CHANGED)
  })
