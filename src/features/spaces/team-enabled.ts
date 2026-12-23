// Whether the UI shows Team at all. A UI gate only: server functions apply
// the access rule regardless.

import { sql } from "drizzle-orm"
import { drawings, folders, TEAM_SPACE, users } from "@/db/schema"

/**
 * A select column: true once the instance has a second member, or Team holds
 * anything, trashed rows included, so a last remaining member can still
 * reach it. Reads at most two users and one row of each table.
 */
export const teamEnabled = sql<boolean>`(exists (select 1 from ${users} offset 1) or exists (select 1 from ${drawings} where ${drawings.space} = ${TEAM_SPACE}) or exists (select 1 from ${folders} where ${folders.space} = ${TEAM_SPACE}))`
