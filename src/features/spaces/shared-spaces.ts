// The shared spaces a member's UI shows: the ones they belong to, Team first.
// Kept out of server.ts so tests can drive it with a fake db.

import { asc, eq } from "drizzle-orm"
import type { Db } from "@/db"
import { spaceMembers, spaces, TEAM_SPACE } from "@/db/schema"
import { isTeamEnabled } from "./team-enabled"

/** A shared space as the client sees it. `name` is null for an unrenamed Team. */
export type SharedSpace = { id: string; name: string | null }

/**
 * `userId`'s shared spaces, Team first, then by name. Team is left out while
 * the instance hides it (one member, nothing in it).
 */
export async function sharedSpacesOf(
  db: Pick<Db, "select">,
  userId: string,
): Promise<SharedSpace[]> {
  const [rows, teamEnabled] = await Promise.all([
    db
      .select({ id: spaces.id, name: spaces.name })
      .from(spaceMembers)
      .innerJoin(spaces, eq(spaceMembers.spaceId, spaces.id))
      .where(eq(spaceMembers.userId, userId))
      .orderBy(asc(spaces.name)),
    isTeamEnabled(db),
  ])
  const team = rows.filter((row) => row.id === TEAM_SPACE && teamEnabled)
  return [...team, ...rows.filter((row) => row.id !== TEAM_SPACE)]
}
