// The drawings list behind every Gallery, the sidebar, and search (⌘K and the
// Browse toolbar filter it client-side). Kept out of server.ts so tests can
// drive it with a fake db.

import { and, desc, eq, inArray } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, stars, users } from "@/db/schema"
import { userDisplayName, userInitials } from "@/features/account/display-name"
import { type Actor, actorId, visibleLiveTo } from "@/features/spaces/access"
import { drawingListColumns, starOf } from "./list-columns"

/**
 * Every untrashed drawing `actor` can see, in both spaces, newest edit first.
 * With `ids`, only those among them.
 */
export async function listDrawings(db: Db, actor: Actor, ids?: string[]) {
  const rows = await db
    .select({
      ...drawingListColumns,
      creatorUser: { name: users.name, email: users.email, image: users.image },
    })
    .from(drawings)
    .leftJoin(stars, starOf(actorId(actor)))
    .leftJoin(users, eq(users.id, drawings.createdBy))
    .where(
      and(visibleLiveTo(drawings, actor), ids && inArray(drawings.id, ids)),
    )
    .orderBy(desc(drawings.updatedAt))
  // Team cards show who made each drawing. Null once the creator is
  // deleted; emails stay on the server.
  return rows.map(({ creatorUser, ...drawing }) => ({
    ...drawing,
    creator: creatorUser && {
      name: userDisplayName(creatorUser),
      initials: userInitials(creatorUser),
      image: creatorUser.image,
    },
  }))
}
