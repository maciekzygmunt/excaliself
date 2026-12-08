// Live badge payload. A Map scan; the caller reads the member's spaces once.

import {
  canAccess,
  isSharedSpace,
  type SpaceMember,
} from "@/features/spaces/access"
import type { Participant } from "./protocol"
import type { RoomRegistry } from "./room-session"

/** Deliberately no userIds. */
export type LiveParticipant = Pick<Participant, "name" | "color" | "image">

export type LiveDrawing = {
  drawingId: string
  /** People, not tabs. True total; `participants` is capped. */
  count: number
  participants: LiveParticipant[]
}

export type LiveSnapshot = {
  drawings: LiveDrawing[]
  /** Per shared space: people live anywhere in it, once each, minus the caller. */
  spaceCounts: Record<string, number>
}

/** Avatars shown before a "+N" tail. */
export const MAX_LIVE_AVATARS = 4

/**
 * Drawings `userId` can access with someone else in them. Their own tabs
 * don't count; a Room that failed to load is never shown. A member counts
 * once however many tabs they have; each guest connection is one person.
 */
export function liveFor(
  registry: RoomRegistry,
  member: SpaceMember,
): LiveSnapshot {
  const userId = member.id
  const drawings: LiveDrawing[] = []
  const inSpaces = new Map<string, Set<string>>()
  for (const [drawingId, room] of registry.rooms) {
    if (!room.access || !canAccess(room.access, member)) continue
    const { space } = room.access

    // Keyed by userId, or by connection id for guests.
    const people = new Map<string, LiveParticipant>()
    for (const [connectionId, seat] of room.seats) {
      if (seat.userId === userId) continue
      const key = seat.userId ?? connectionId
      if (people.has(key)) continue
      const { name, color, image } = seat.participant
      people.set(key, { name, color, image })
      if (isSharedSpace(space)) {
        const inSpace = inSpaces.get(space) ?? new Set<string>()
        inSpace.add(key)
        inSpaces.set(space, inSpace)
      }
    }
    if (people.size === 0) continue

    drawings.push({
      drawingId,
      count: people.size,
      participants: [...people.values()].slice(0, MAX_LIVE_AVATARS),
    })
  }
  const spaceCounts = Object.fromEntries(
    [...inSpaces].map(([space, people]) => [space, people.size]),
  )
  return { drawings, spaceCounts }
}
