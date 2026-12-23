"use server"

import { createServerFn } from "@tanstack/react-start"
import { db } from "@/db"
import { loadSpaceMember } from "@/features/spaces/access"
import { authMiddleware } from "@/middleware/auth"
import { type LiveSnapshot, liveFor } from "./live"
import { rooms } from "./room-registry"

/** Which drawings I can access have someone else in them. No args: the session is the query. */
export const getLiveDrawings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<LiveSnapshot> => {
    if (rooms.rooms.size === 0) return { drawings: [], spaceCounts: {} }
    return liveFor(rooms, await loadSpaceMember(db, context.session.user.id))
  })
