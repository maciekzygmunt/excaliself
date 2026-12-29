// list_drawings and search_drawings don't need the Gallery's stars or avatars.

import { and, desc, eq, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, users } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import { drawingListColumns } from "@/features/drawings/list-columns"
import { type Actor, visibleLiveTo } from "@/features/spaces/access"

const { id, name, space, folderId, updatedAt, searchText } = drawingListColumns
const drawingFields = { id, name, space, folderId, updatedAt }
const creatorFields = { name: users.name, email: users.email }

function withCreator<T>({
  drawing,
  creator,
}: {
  drawing: T
  creator: Pick<typeof users.$inferSelect, "name" | "email"> | null
}) {
  return {
    ...drawing,
    creator: creator && { name: userDisplayName(creator) },
  }
}

/** The drawings the member can see that match, newest edit first, and how many. */
export async function pageOfDrawings(
  db: Db,
  actor: Actor,
  filter: { space?: string; folderId?: string; limit: number },
) {
  const rows = await db
    .select({
      drawing: drawingFields,
      creator: creatorFields,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(drawings)
    .leftJoin(users, eq(users.id, drawings.createdBy))
    .where(
      and(
        visibleLiveTo(drawings, actor),
        filter.space ? eq(drawings.space, filter.space) : undefined,
        filter.folderId ? eq(drawings.folderId, filter.folderId) : undefined,
      ),
    )
    // A move gives many drawings one time: the id keeps their order fixed.
    .orderBy(desc(drawings.updatedAt), drawings.id)
    .limit(filter.limit)
  return {
    total: rows[0]?.total ?? 0,
    list: rows.map(withCreator),
  }
}

/** Search needs the capped scene text for every candidate before ranking. */
export async function drawingsForSearch(
  db: Db,
  actor: Actor,
  spaceId?: string,
) {
  const rows = await db
    .select({
      drawing: { ...drawingFields, searchText },
      creator: creatorFields,
    })
    .from(drawings)
    .leftJoin(users, eq(users.id, drawings.createdBy))
    .where(
      and(
        visibleLiveTo(drawings, actor),
        spaceId ? eq(drawings.space, spaceId) : undefined,
      ),
    )
    .orderBy(desc(drawings.updatedAt))
  return rows.map(withCreator)
}
