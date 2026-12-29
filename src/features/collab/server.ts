"use server"

import { createServerFn } from "@tanstack/react-start"
import { db } from "@/db"
import { isSharedSpace, loadSpaceMember } from "@/features/spaces/access"
import { authMiddleware } from "@/middleware/auth"
import { type LiveSnapshot, liveFor } from "./live"
import { rooms } from "./room-registry"

function hasSharedActivityFromOthers(userId: string): boolean {
  for (const room of rooms.rooms.values()) {
    if (!room.access || !isSharedSpace(room.access.space)) continue
    for (const seat of room.seats.values()) {
      if (seat.userId !== userId) return true
    }
  }
  return false
}

/** Which drawings I can access have someone else in them. No args: the session is the query. */
export const getLiveDrawings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<LiveSnapshot> => {
    if (rooms.rooms.size === 0) return { drawings: [], spaceCounts: {} }
    const id = context.session.user.id
    // Private badges only need the owner's id. Keep this path synchronous
    // so the rooms can't change between the two scans.
    if (!hasSharedActivityFromOthers(id))
      return liveFor(rooms, { id, spaces: new Map() })
    return liveFor(rooms, await loadSpaceMember(db, id))
  })
