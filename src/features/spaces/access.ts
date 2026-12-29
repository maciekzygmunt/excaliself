// The access rule: a member can see a drawing or folder iff it is in their
// own Private space or in a shared space they are a member of. They can change
// it too, unless their permission in that space is "view". Admins can edit in
// every shared space. Every server module that reads or writes drawings or
// folders goes through here; none checks createdBy or space itself.

import { and, eq, notInArray, type SQL, sql } from "drizzle-orm"
import type { Db } from "@/db"
import {
  drawings,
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

/**
 * Whose access a rule checks: a member's id, or their AI client, which may be
 * limited to some of their Spaces ("private" and shared ids; null: no limit).
 * Pass the client itself, never its bare id: the id alone drops the limit.
 */
export type Actor = string | { id: string; spaceIds: string[] | null }

export const actorId = (actor: Actor) =>
  typeof actor === "string" ? actor : actor.id

const limitOf = (actor: Actor) =>
  typeof actor === "string" ? null : actor.spaceIds

/** Whether `actor` can use the member's Private space. */
export const canUsePrivate = (actor: Actor) =>
  limitOf(actor)?.includes(PRIVATE_SPACE) ?? true

const isAdmin = (userId: string) =>
  sql`exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.role} = 'admin')`

/** Joins a member's own row onto a `spaces` select. */
export const memberRowOf = (actor: Actor) =>
  and(
    eq(spaceMembers.spaceId, spaces.id),
    eq(spaceMembers.userId, actorId(actor)),
  )

/**
 * Column of a `spaces` select: what `actor` may do there, null when they are
 * not in it or not allowed to use it. Needs
 * `.leftJoin(spaceMembers, memberRowOf(actor))`.
 */
export function permissionOf(actor: Actor) {
  const limit = limitOf(actor)
  const outside = limit && sql`when ${notInArray(spaces.id, limit)} then null `
  return sql<SpacePermission>`case ${outside ?? sql``}when ${isAdmin(actorId(actor))} then 'edit' else ${spaceMembers.permission} end`
}

/** Where condition for the same select: the shared spaces `actor` is in. */
export const memberOf = (actor: Actor): SQL =>
  sql`${permissionOf(actor)} is not null`

// The ids of the shared spaces where `condition` holds for the member.
const spacesWhere = (actor: Actor, condition: SQL) =>
  sql`(select ${spaces.id} from ${spaces} left join ${spaceMembers} on ${memberRowOf(actor)} where ${condition})`

/**
 * Where condition: rows of `table` that `actor` can see. For reads. A shared
 * space's trash is only for members who can edit there. To leave the trash
 * out, use the cheaper {@link visibleLiveTo}.
 */
export function visibleTo(table: SpacedTable, actor: Actor): SQL {
  return sql`(${editableBy(table, actor)} or ${visibleLiveTo(table, actor)})`
}

/** Where condition: untrashed rows of `table` that `actor` can see. */
export function visibleLiveTo(table: SpacedTable, actor: Actor): SQL {
  return sql`(${table.deletedAt} is null and (${inPrivateSpaceOf(table, actor)} or ${table.space} in ${spacesWhere(actor, memberOf(actor))}))`
}

/** Where condition: rows of `table` that `actor` can change. For writes. */
export function editableBy(table: SpacedTable, actor: Actor): SQL {
  return sql`(${inPrivateSpaceOf(table, actor)} or ${table.space} in ${spacesWhere(actor, sql`${permissionOf(actor)} = 'edit'`)})`
}

/** Where condition: `actor`'s own Private rows, the ones only they can see. */
export function inPrivateSpaceOf(table: SpacedTable, actor: Actor): SQL {
  if (!canUsePrivate(actor)) return sql`false`
  return sql`(${eq(table.createdBy, actorId(actor))} and ${eq(table.space, PRIVATE_SPACE)})`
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

/** The shared spaces `actor` belongs to. */
export async function memberSpaces(
  db: Pick<Db, "select">,
  actor: Actor,
): Promise<MemberSpaces> {
  const rows = await db
    .select({ id: spaces.id, permission: permissionOf(actor) })
    .from(spaces)
    .leftJoin(spaceMembers, memberRowOf(actor))
    .where(memberOf(actor))
  return new Map(rows.map((row) => [row.id, row.permission]))
}

export async function loadSpaceMember(
  db: Pick<Db, "select">,
  userId: string,
): Promise<SpaceMember> {
  return { id: userId, spaces: await memberSpaces(db, userId) }
}

/**
 * Throws unless `actor` may put new rows in `space`: their own Private
 * space, or a shared space they can edit in.
 */
export async function requireSpaceEditor(
  db: Pick<Db, "select">,
  actor: Actor,
  space: Space,
): Promise<void> {
  if (space === PRIVATE_SPACE) {
    if (canUsePrivate(actor)) return
    throw new Error("Space not found")
  }
  const [row] = await db
    .select({ permission: permissionOf(actor) })
    .from(spaces)
    .leftJoin(spaceMembers, memberRowOf(actor))
    .where(and(eq(spaces.id, space), memberOf(actor)))
  if (!row) throw new Error("Space not found")
  if (row.permission !== "edit")
    throw new Error("You can only view this Space, not change it")
}

/**
 * Team members are the instance's own people. Only they get the team library
 * and "members" share links; a member who is only in other spaces gets neither.
 */
export function teamMembership(db: Pick<Db, "select">, userId: string) {
  return db
    .select({ id: spaces.id })
    .from(spaces)
    .leftJoin(spaceMembers, memberRowOf(userId))
    .where(and(eq(spaces.id, TEAM_SPACE), memberOf(userId)))
}

export async function isTeamMember(
  db: Pick<Db, "select">,
  userId: string,
): Promise<boolean> {
  const rows = await teamMembership(db, userId)
  return rows.length > 0
}

const isMemberOf = (space: typeof drawings.space | Space) =>
  sql`(${users.role} = 'admin' or exists (select 1 from ${spaceMembers} where ${spaceMembers.spaceId} = ${space} and ${spaceMembers.userId} = ${users.id}))`

/** Every member of a shared space. */
export async function membersOf(
  db: Pick<Db, "select">,
  space: Space,
): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(isMemberOf(space))
  return rows.map((row) => row.id)
}

/** Every member who can see a drawing: `visibleTo`, from the drawing's side. */
export async function viewersOf(
  db: Pick<Db, "select">,
  drawingId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: users.id })
    .from(drawings)
    .innerJoin(
      users,
      sql`case when ${drawings.space} = ${PRIVATE_SPACE} then ${users.id} = ${drawings.createdBy} else ${isMemberOf(drawings.space)} end`,
    )
    .where(eq(drawings.id, drawingId))
  return rows.map((row) => row.id)
}
