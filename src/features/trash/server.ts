"use server"

import { createServerFn } from "@tanstack/react-start"
import { and, isNotNull } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/db"
import { drawings, folders } from "@/db/schema"
import { inPrivateSpaceOf } from "@/features/spaces/access"
import { authMiddleware } from "@/middleware/auth"
import { listsChangedMiddleware } from "@/middleware/lists-changed"
import { destroyTrashUnit } from "./destroy"
import { listTrash } from "./list"

/** The trash page's data; see listTrash. */
export const getTrashItems = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(({ context }) => listTrash(db, context.session.user.id))

/**
 * Delete forever for one trash unit (spec §5.11, §4.5 tier 2). The actual
 * delete lives in destroyTrashUnit (see destroy.ts), which also evacuates
 * other trash units nested inside a folder unit so the FK cascade cannot
 * take them down with it.
 */
export const deleteTrashUnitForever = createServerFn({ method: "POST" })
  .middleware([authMiddleware, listsChangedMiddleware])
  .validator(z.string())
  .handler(async ({ data: id, context }) => {
    await destroyTrashUnit(db, context.session.user.id, id)
  })

/**
 * Empty trash (spec §5.11): hard-deletes every trashed row in the caller's
 * Private space, freeing embedded drawing_files via FK cascade. Team trash is
 * everyone's, so it is never emptied in one go. Idempotent — an already empty
 * trash is a no-op, not an error (the UI hides the action anyway).
 */
export const emptyTrash = createServerFn({ method: "POST" })
  .middleware([authMiddleware, listsChangedMiddleware])
  .handler(async ({ context }) => {
    const userId = context.session.user.id

    await db.transaction(async (tx) => {
      // Same ordering rationale as deleteTrashUnitForever. No live drawing
      // ever points into a trashed folder (trashing sweeps the subtree;
      // restore pulls drawings out), so the folder cascade frees nothing live.
      await tx
        .delete(drawings)
        .where(
          and(
            inPrivateSpaceOf(drawings, userId),
            isNotNull(drawings.deletedAt),
          ),
        )
      await tx
        .delete(folders)
        .where(
          and(inPrivateSpaceOf(folders, userId), isNotNull(folders.deletedAt)),
        )
    })
  })
