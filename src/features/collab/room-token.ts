// Token → room for link visitors and members editing their own drawings.

import type { Db } from "@/db"
import { TEAM_SPACE } from "@/db/schema"
import { resolveShareAccess } from "@/features/shares/access"
import { resolveShareForRoom } from "@/features/shares/store"
import {
  canEdit,
  canSee,
  type MemberSpaces,
  memberSpaces,
} from "@/features/spaces/access"
import { auth } from "@/lib/auth"
import { memberDisplayName } from "./identity"
import type { ParticipantIdentity } from "./room-session"

export type RoomJoin =
  | { status: "ok"; roomId: string; identity: ParticipantIdentity }
  /** Every other refusal, so nothing tells whether the drawing exists. */
  | { status: "refused" }
  /** No session. By id it says nothing of the drawing; a link's page says it too. */
  | { status: "signin" }

export async function resolveRoomForToken(
  db: Db,
  token: string,
  headers: Headers,
): Promise<RoomJoin> {
  const [share, session] = await Promise.all([
    token ? resolveShareForRoom(db, token) : null,
    auth.api.getSession({ headers }),
  ])
  return share ? admitThroughShare(db, share, session) : { status: "refused" }
}

/** Whether `session` may enter the link's Room, and as whom. */
export async function admitThroughShare(
  db: Db,
  share: NonNullable<Awaited<ReturnType<typeof resolveShareForRoom>>>,
  session: Awaited<ReturnType<typeof auth.api.getSession>>,
): Promise<RoomJoin> {
  const user = session?.user ?? null
  const spaces: MemberSpaces = user
    ? await memberSpaces(db, user.id)
    : new Map()
  // Private owners join through the token even when they're outside Team.
  const member = user && { id: user.id, spaces }
  const hasDirectAccess = member !== null && canSee(share.drawing, member)
  const visitor =
    user === null ? "anonymous" : spaces.has(TEAM_SPACE) ? "team" : "other"
  const viewer = hasDirectAccess ? "direct" : visitor
  const access = resolveShareAccess({ share, viewer })
  if (access !== "ok")
    return { status: access === "signin" ? "signin" : "refused" }

  return {
    status: "ok",
    // One Room per drawing, so a regenerated link meets the same room.
    roomId: share.drawing.id,
    identity: {
      userId: user?.id ?? null,
      sessionId: session?.session.id ?? null,
      displayName: user ? memberDisplayName(user) : null,
      image: user?.image ?? null,
      // An edit link lets a view-only member edit this drawing, like anyone
      // else it admits.
      canEdit:
        share.permission === "edit" ||
        (member !== null && canEdit(share.drawing, member)),
      spaces,
    },
  }
}
