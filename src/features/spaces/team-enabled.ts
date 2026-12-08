// Whether the UI shows Team at all. A UI gate only: server functions apply
// the access rule regardless. Kept out of server.ts so tests can drive it
// with a fake db.

import { count, eq } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, folders, TEAM_SPACE, users } from "@/db/schema"

/**
 * True once the instance has a second member, or Team holds anything,
 * trashed rows included, so a last remaining member can still reach it.
 */
export async function isTeamEnabled(db: Pick<Db, "select">): Promise<boolean> {
  const [[members], teamDrawings, teamFolders] = await Promise.all([
    db.select({ count: count() }).from(users),
    db
      .select({ id: drawings.id })
      .from(drawings)
      .where(eq(drawings.space, TEAM_SPACE))
      .limit(1),
    db
      .select({ id: folders.id })
      .from(folders)
      .where(eq(folders.space, TEAM_SPACE))
      .limit(1),
  ])
  return members.count > 1 || teamDrawings.length > 0 || teamFolders.length > 0
}
