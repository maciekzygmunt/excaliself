"use server"

import { createServerFn } from "@tanstack/react-start"
import { and, eq, isNull, ne } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/db"
import { drawings, PRIVATE_SPACE } from "@/db/schema"
import { rooms } from "@/features/collab/room-registry"
import { moveRoomToSpace } from "@/features/collab/room-session"
import { authMiddleware } from "@/middleware/auth"
import { listsChangedMiddleware } from "@/middleware/lists-changed"
import { accessibleTo } from "./access"
import { moveToSpace as moveToSpaceEngine } from "./move-to-space"

/**
 * Private → a shared space, the only cross-space move. The client flushes its
 * autosave first; afterwards every tab of a moved drawing joins its Room by id.
 */
export const moveToSpace = createServerFn({ method: "POST" })
  .middleware([authMiddleware, listsChangedMiddleware])
  .validator(
    z.object({
      item: z.object({ type: z.enum(["drawing", "folder"]), id: z.string() }),
      space: z.string(),
      folderId: z.string().nullable(),
    }),
  )
  .handler(async ({ data, context }) => {
    const drawingIds = await moveToSpaceEngine(
      db,
      context.session.user.id,
      data.item,
      data.space,
      data.folderId,
    )
    await Promise.all(
      drawingIds.map((id) => moveRoomToSpace(rooms, id, data.space)),
    )
    return drawingIds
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
          accessibleTo(drawings, context.session.user.id),
          ne(drawings.space, PRIVATE_SPACE),
          isNull(drawings.deletedAt),
        ),
      )
    return drawing !== undefined
  })
