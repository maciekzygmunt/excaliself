// Token → room for link visitors and members editing their own drawings.

import type { Db } from "@/db"
import { TEAM_SPACE } from "@/db/schema"
import { resolveShareAccess } from "@/features/shares/access"
import { resolveShareForRoom } from "@/features/shares/store"
import { canAccess, memberSpaces } from "@/features/spaces/access"
import { auth } from "@/lib/auth"
import { memberDisplayName } from "./identity"
import type { ParticipantIdentity } from "./room-session"

export type RoomJoin =
  | { status: "ok"; roomId: string; identity: ParticipantIdentity }
  /** Every refusal reason, so nothing tells whether the drawing exists. */
  | { status: "refused" }

export async function resolveRoomForToken(
  db: Db,
  token: string,
  headers: Headers,
): Promise<RoomJoin> {
  const [share, session] = await Promise.all([
    token ? resolveShareForRoom(db, token) : null,
    auth.api.getSession({ headers }),
  ])
  if (!share) return { status: "refused" }
  const user = session?.user ?? null
  const spaces = user ? await memberSpaces(db, user.id) : new Set<string>()
  // Private owners join through the token even when they're outside Team.
  const hasDirectAccess =
    user !== null && canAccess(share.drawing, { id: user.id, spaces })
  const visitor =
    user === null ? "anonymous" : spaces.has(TEAM_SPACE) ? "team" : "other"
  const viewer = hasDirectAccess ? "direct" : visitor
  if (resolveShareAccess({ share, viewer }) !== "ok")
    return { status: "refused" }

  return {
    status: "ok",
    // One Room per drawing, so a regenerated link meets the same room.
    roomId: share.drawing.id,
    identity: {
      userId: user?.id ?? null,
      sessionId: session?.session.id ?? null,
      displayName: user ? memberDisplayName(user) : null,
      image: user?.image ?? null,
      canEdit: hasDirectAccess || share.permission === "edit",
      spaces,
    },
  }
}
