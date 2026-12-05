// The access rule: a member can see and act on a drawing or folder iff it is
// in their own Private space or in a shared space they are a member of.
// Admins are members of every shared space. Every
// server module that reads or writes drawings or folders goes through here;
// none checks createdBy or space itself.

import { and, eq, type SQL, sql } from "drizzle-orm"
import type { Db } from "@/db"
import {
  type drawings,
  type folders,
  PRIVATE_SPACE,
  type Space,
  spaceMembers,
  spaces,
  TEAM_SPACE,
  users,
} from "@/db/schema"

type SpacedTable = typeof drawings | typeof folders

/** Where condition on `spaces`: the shared spaces `userId` is a member of. */
export function memberOf(userId: string): SQL {
  return sql`(${spaces.id} in (select ${spaceMembers.spaceId} from ${spaceMembers} where ${spaceMembers.userId} = ${userId}) or exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.role} = 'admin'))`
}

/** Where condition: rows of `table` that `userId` can see and act on. */
export function accessibleTo(table: SpacedTable, userId: string): SQL {
  return sql`(${inPrivateSpaceOf(table, userId)} or ${table.space} in (select ${spaces.id} from ${spaces} where ${memberOf(userId)}))`
}

/** Where condition: `userId`'s own Private rows, the ones only they can see. */
export function inPrivateSpaceOf(table: SpacedTable, userId: string): SQL {
  return sql`(${eq(table.createdBy, userId)} and ${eq(table.space, PRIVATE_SPACE)})`
}

/** The columns the access rule reads. */
export type AccessRow = { space: Space; createdBy: string | null }

/** A member and the shared spaces they belong to, read once per request. */
export type SpaceMember = { id: string; spaces: ReadonlySet<string> }

/** The access rule for a row already in memory, such as a Room's drawing. */
export function canAccess(row: AccessRow, member: SpaceMember): boolean {
  return row.space === PRIVATE_SPACE
    ? row.createdBy === member.id
    : member.spaces.has(row.space)
}

export { isSharedSpace } from "./space-ids"

/** The shared spaces `userId` belongs to. */
export async function memberSpaces(
  db: Pick<Db, "select">,
  userId: string,
): Promise<Set<string>> {
  const rows = await db
    .select({ id: spaces.id })
    .from(spaces)
    .where(memberOf(userId))
  return new Set(rows.map((row) => row.id))
}

export async function loadSpaceMember(
  db: Pick<Db, "select">,
  userId: string,
): Promise<SpaceMember> {
  return { id: userId, spaces: await memberSpaces(db, userId) }
}

/**
 * Throws unless `userId` may put new rows in `space`: their own Private
 * space, or a shared space they belong to.
 */
export async function requireSpaceMember(
  db: Pick<Db, "select">,
  userId: string,
  space: Space,
): Promise<void> {
  if (space === PRIVATE_SPACE) return
  const [row] = await db
    .select({ id: spaces.id })
    .from(spaces)
    .where(and(eq(spaces.id, space), memberOf(userId)))
  if (!row) throw new Error("Space not found")
}

/**
 * Team members are the instance's own people. Only they get the team library
 * and "members" share links; a member who is only in other spaces gets neither.
 */
export const isTeamMember = async (db: Pick<Db, "select">, userId: string) =>
  (await memberSpaces(db, userId)).has(TEAM_SPACE)
