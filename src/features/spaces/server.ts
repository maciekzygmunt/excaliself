"use server"

import { createServerFn } from "@tanstack/react-start"
import { and, eq, isNull, ne } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/db"
import { drawings, PRIVATE_SPACE } from "@/db/schema"
import { notifySpaces } from "@/features/list-updates/notify"
import { LISTS_CHANGED, TRASH_CHANGED } from "@/features/list-updates/protocol"
import { authMiddleware } from "@/middleware/auth"
import { visibleTo } from "./access"
import { moveItemToSpace } from "./move-live"

/**
 * Private or a shared space → another shared space the caller is in.
 * `sourceSpace` is the space the member confirmed the move from; the move
 * fails if the item is no longer there. From Private, the client flushes its
 * autosave first; afterwards every tab of a moved drawing joins its Room by id.
 */
export const moveToSpace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      item: z.object({ type: z.enum(["drawing", "folder"]), id: z.string() }),
      space: z.string(),
      folderId: z.string().nullable(),
      sourceSpace: z.string().default(PRIVATE_SPACE),
    }),
  )
  .handler(async ({ data, context }) => {
    const userId = context.session.user.id
    const moved = await moveItemToSpace(
      db,
      userId,
      data.item,
      data.space,
      data.folderId,
      data.sourceSpace,
    )
    notifySpaces(userId, [data.space], LISTS_CHANGED)
    // A folder takes the trashed items inside it along.
    if (data.item.type === "folder")
      notifySpaces(userId, [data.space], TRASH_CHANGED)
    return moved
  })

/**
 * Whether the caller can open this drawing as a shared one. A members-link
 * page asks when its link dies, so it can rejoin by id after a move.
 */
export const isOpenAsShared = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    const [drawing] = await db
      .select({ id: drawings.id })
      .from(drawings)
      .where(
        and(
          eq(drawings.id, id),
          visibleTo(drawings, context.session.user.id),
          ne(drawings.space, PRIVATE_SPACE),
          isNull(drawings.deletedAt),
        ),
      )
    return drawing !== undefined
  })
