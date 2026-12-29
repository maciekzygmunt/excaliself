// The drawings list behind every Gallery, the sidebar, and search (⌘K and the
// Browse toolbar filter it client-side). Kept out of server.ts so tests can
// drive it with a fake db.

import { and, desc, eq, inArray, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, stars, users } from "@/db/schema"
import { userDisplayName, userInitials } from "@/features/account/display-name"
import { type Actor, actorId, visibleLiveTo } from "@/features/spaces/access"
import { drawingListColumns, starOf } from "./list-columns"
import { bucketOf, digestList } from "./list-digest"

/**
 * Every untrashed drawing `actor` can see, in both spaces, newest edit first.
 * `ids` keeps only those. `searchText: false` leaves that column empty.
 */
export async function listDrawings(
  db: Db,
  actor: Actor,
  { ids, searchText = true }: { ids?: string[]; searchText?: boolean } = {},
) {
  const visible = visibleLiveTo(drawings, actor)
  const rows = await db
    .select({
      ...drawingListColumns,
      ...(!searchText && { searchText: sql<string>`''` }),
      creatorUser: { name: users.name, email: users.email, image: users.image },
    })
    .from(drawings)
    .leftJoin(stars, starOf(actorId(actor)))
    .leftJoin(users, eq(users.id, drawings.createdBy))
    .where(ids ? and(visible, inArray(drawings.id, ids)) : visible)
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

/**
 * What `actor`'s list has that differs from the list behind `digest`: the
 * changed buckets, and all their rows as they are now.
 */
export async function listDrawingChanges(
  db: Db,
  actor: Actor,
  digest: number[],
) {
  const list = await listDrawings(db, actor, { searchText: false })
  const current = digestList(list)
  const buckets = [...current.keys()].filter((i) => current[i] !== digest[i])
  const changed = new Set(buckets)
  const ids = list.map(({ id }) => id).filter((id) => changed.has(bucketOf(id)))
  const rows = ids.length > 0 ? await listDrawings(db, actor, { ids }) : []
  return { buckets, rows }
}
