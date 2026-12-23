// The shared spaces a member's UI shows: the ones they belong to, Team first.
// Kept out of server.ts so tests can drive it with PGlite.

import { asc } from "drizzle-orm"
import type { Db } from "@/db"
import { spaceMembers, spaces, TEAM_SPACE } from "@/db/schema"
import { memberOf, memberRowOf, permissionOf } from "./access"
import type { SpaceIcon, SpacePermission } from "./space-ids"
import { teamEnabled } from "./team-enabled"

/** A shared space as the client sees it. `name` is null for an unrenamed Team. */
export type SharedSpace = {
  id: string
  name: string | null
  icon: SpaceIcon | null
  /** What the member may do there; always "edit" for an admin. */
  permission: SpacePermission
}

/**
 * `userId`'s shared spaces, Team first, then by name. Team is left out while
 * the instance hides it (one member, nothing in it); `inTeam` still says
 * whether they are a member of it.
 */
export async function sharedSpacesOf(
  db: Pick<Db, "select">,
  userId: string,
): Promise<{ sharedSpaces: SharedSpace[]; inTeam: boolean }> {
  const rows = await db
    .select({
      id: spaces.id,
      name: spaces.name,
      icon: spaces.icon,
      permission: permissionOf(userId),
      teamEnabled,
    })
    .from(spaces)
    .leftJoin(spaceMembers, memberRowOf(userId))
    .where(memberOf(userId))
    .orderBy(asc(spaces.name))
  const list = rows.map(({ teamEnabled, ...space }) => space)
  const team = list.filter((space) => space.id === TEAM_SPACE)
  const others = list.filter((space) => space.id !== TEAM_SPACE)
  return {
    sharedSpaces: rows[0]?.teamEnabled ? [...team, ...others] : others,
    inTeam: team.length > 0,
  }
}
