"use server"

import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"
import { db } from "@/db"
import { MAX_IMAGE_BYTES } from "@/features/collab/image-cap"
import { rooms } from "@/features/collab/room-registry"
import { MAX_NAME_LENGTH } from "@/features/drawings/list-columns"
import { listUpdates } from "@/features/list-updates/hub"
import { drawingsChanged } from "@/features/list-updates/protocol"
import { authMiddleware } from "@/middleware/auth"
import { writeDeviceDrawing } from "./device-write"

/** Uploads one drawing kept on a device. See `writeDeviceDrawing`. */
export const syncDeviceDrawing = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    z.object({
      // The account that kept the copy. Another account's session on the
      // same browser must not upload it.
      owner: z.string(),
      id: z.string().min(1),
      name: z.string().min(1).max(MAX_NAME_LENGTH),
      baseRevision: z.string().nullable(),
      data: z.string(),
      files: z.array(z.object({ fileId: z.string(), dataUrl: z.string() })),
    }),
  )
  .handler(async ({ data: { owner, ...input }, context }) => {
    const userId = context.session.user.id
    if (owner !== userId) return { status: "wrong-account" as const }
    const result = await writeDeviceDrawing(
      db,
      userId,
      input,
      MAX_IMAGE_BYTES,
      rooms,
    )
    // Only Private drawings are kept on a device.
    listUpdates.notify(drawingsChanged([input.id]), { to: [userId] })
    return result
  })
