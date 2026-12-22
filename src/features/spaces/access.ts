// The access rule: a member can see a drawing or folder iff it is in their
// own Private space or in a shared space they are a member of. They can change
// it too, unless their permission in that space is "view". Admins can edit in
// every shared space. Every server module that reads or writes drawings or
// folders goes through here; none checks createdBy or space itself.

import { and, eq, type SQL, sql } from "drizzle-orm"
import type { Db } from "@/db"
import {
  type drawings,
  type folders,
  PRIVATE_SPACE,
  type Space,
  type SpacePermission,
  spaceMembers,
  spaces,
  TEAM_SPACE,
  users,
} from "@/db/schema"

type SpacedTable = typeof drawings | typeof folders

const isAdmin = (userId: string) =>
  sql`exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.role} = 'admin')`

/** Where condition on `spaces`: the shared spaces `userId` is a member of. */
export function memberOf(userId: string): SQL {
  return sql`(${spaces.id} in (select ${spaceMembers.spaceId} from ${spaceMembers} where ${spaceMembers.userId} = ${userId}) or ${isAdmin(userId)})`
}

/** Where condition on `spaces`: the shared spaces `userId` can edit in. */
function editorOf(userId: string): SQL {
  return sql`(${spaces.id} in (select ${spaceMembers.spaceId} from ${spaceMembers} where ${spaceMembers.userId} = ${userId} and ${spaceMembers.permission} = 'edit') or ${isAdmin(userId)})`
}

/** Column of a `spaces` select filtered by `memberOf`: what `userId` may do. */
export const permissionOf = (userId: string) =>
  sql<SpacePermission>`case when ${editorOf(userId)} then 'edit' else 'view' end`

/**
 * Where condition: rows of `table` that `userId` can see. For reads. A shared
 * space's trash is only for members who can edit there.
 */
export function visibleTo(table: SpacedTable, userId: string): SQL {
  return sql`(${editableBy(table, userId)} or (${table.deletedAt} is null and ${table.space} in (select ${spaces.id} from ${spaces} where ${memberOf(userId)})))`
}

/** Where condition: rows of `table` that `userId` can change. For writes. */
export function editableBy(table: SpacedTable, userId: string): SQL {
  return sql`(${inPrivateSpaceOf(table, userId)} or ${table.space} in (select ${spaces.id} from ${spaces} where ${editorOf(userId)}))`
}

/** Where condition: `userId`'s own Private rows, the ones only they can see. */
export function inPrivateSpaceOf(table: SpacedTable, userId: string): SQL {
  return sql`(${eq(table.createdBy, userId)} and ${eq(table.space, PRIVATE_SPACE)})`
}

/** The columns the access rule reads. */
export type AccessRow = { space: Space; createdBy: string | null }

/** The shared spaces a member belongs to, and what they may do in each. */
export type MemberSpaces = ReadonlyMap<string, SpacePermission>

/** A member and their shared spaces, read once per request. */
export type SpaceMember = { id: string; spaces: MemberSpaces }

/** `visibleTo` for a row already in memory, such as a Room's drawing. */
export function canSee(row: AccessRow, member: SpaceMember): boolean {
  return row.space === PRIVATE_SPACE
    ? row.createdBy === member.id
    : member.spaces.has(row.space)
}

/** `editableBy` for a row already in memory. */
export function canEdit(row: AccessRow, member: SpaceMember): boolean {
  return row.space === PRIVATE_SPACE
    ? row.createdBy === member.id
    : member.spaces.get(row.space) === "edit"
}

export { isSharedSpace } from "./space-ids"

/** The shared spaces `userId` belongs to. */
export async function memberSpaces(
  db: Pick<Db, "select">,
  userId: string,
): Promise<MemberSpaces> {
  const rows = await db
    .select({ id: spaces.id, permission: permissionOf(userId) })
    .from(spaces)
    .where(memberOf(userId))
  return new Map(rows.map((row) => [row.id, row.permission]))
}

export async function loadSpaceMember(
  db: Pick<Db, "select">,
  userId: string,
): Promise<SpaceMember> {
  return { id: userId, spaces: await memberSpaces(db, userId) }
}

/**
 * Throws unless `userId` may put new rows in `space`: their own Private
 * space, or a shared space they can edit in.
 */
export async function requireSpaceEditor(
  db: Pick<Db, "select">,
  userId: string,
  space: Space,
): Promise<void> {
  if (space === PRIVATE_SPACE) return
  const [row] = await db
    .select({ permission: permissionOf(userId) })
    .from(spaces)
    .where(and(eq(spaces.id, space), memberOf(userId)))
  if (!row) throw new Error("Space not found")
  if (row.permission !== "edit")
    throw new Error("You can only view this Space, not change it")
}

/**
 * Team members are the instance's own people. Only they get the team library
 * and "members" share links; a member who is only in other spaces gets neither.
 */
export const isTeamMember = async (db: Pick<Db, "select">, userId: string) =>
  (await memberSpaces(db, userId)).has(TEAM_SPACE)
