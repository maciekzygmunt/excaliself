// The access rule: a member can see a drawing or folder iff it is in their
// own Private space or in a shared space they are a member of. They can change
// it too, unless their permission in that space is "view". Admins can edit in
// every shared space. Every server module that reads or writes drawings or
// folders goes through here; none checks createdBy or space itself.

import { and, eq, inArray, type SQL, sql } from "drizzle-orm"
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

/** `rule`, only for the Spaces in `column` that `actor` is limited to. */
function withinLimit(
  actor: Actor,
  column: typeof spaces.id | SpacedTable["space"],
  rule: SQL,
): SQL {
  const limit = limitOf(actor)
  return limit ? sql`(${rule} and ${inArray(column, limit)})` : rule
}

const isAdmin = (userId: string) =>
  sql`exists (select 1 from ${users} where ${users.id} = ${userId} and ${users.role} = 'admin')`

/** Where condition on `spaces`: the shared spaces `actor` is a member of. */
export function memberOf(actor: Actor): SQL {
  const userId = actorId(actor)
  const rule = sql`(${spaces.id} in (select ${spaceMembers.spaceId} from ${spaceMembers} where ${spaceMembers.userId} = ${userId}) or ${isAdmin(userId)})`
  return withinLimit(actor, spaces.id, rule)
}

/** Where condition on `spaces`: the shared spaces `actor` can edit in. */
function editorOf(actor: Actor): SQL {
  const userId = actorId(actor)
  const rule = sql`(${spaces.id} in (select ${spaceMembers.spaceId} from ${spaceMembers} where ${spaceMembers.userId} = ${userId} and ${spaceMembers.permission} = 'edit') or ${isAdmin(userId)})`
  return withinLimit(actor, spaces.id, rule)
}

/** Column of a `spaces` select filtered by `memberOf`: what `actor` may do. */
export const permissionOf = (actor: Actor) =>
  sql<SpacePermission>`case when ${editorOf(actor)} then 'edit' else 'view' end`

/**
 * Where condition: rows of `table` that `actor` can see. For reads. A shared
 * space's trash is only for members who can edit there.
 */
export function visibleTo(table: SpacedTable, actor: Actor): SQL {
  return sql`(${editableBy(table, actor)} or (${table.deletedAt} is null and ${table.space} in (select ${spaces.id} from ${spaces} where ${memberOf(actor)})))`
}

/** Where condition: rows of `table` that `actor` can change. For writes. */
export function editableBy(table: SpacedTable, actor: Actor): SQL {
  return sql`(${inPrivateSpaceOf(table, actor)} or ${table.space} in (select ${spaces.id} from ${spaces} where ${editorOf(actor)}))`
}

/** Where condition: `actor`'s own Private rows, the ones only they can see. */
export function inPrivateSpaceOf(table: SpacedTable, actor: Actor): SQL {
  const rule = sql`(${eq(table.createdBy, actorId(actor))} and ${eq(table.space, PRIVATE_SPACE)})`
  return withinLimit(actor, table.space, rule)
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
    .where(and(eq(spaces.id, space), memberOf(actor)))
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
      sql`case when ${drawings.space} = ${PRIVATE_SPACE} then ${users.id} = ${drawings.createdBy} else ${users.role} = 'admin' or exists (select 1 from ${spaceMembers} where ${spaceMembers.spaceId} = ${drawings.space} and ${spaceMembers.userId} = ${users.id}) end`,
    )
    .where(eq(drawings.id, drawingId))
  return rows.map((row) => row.id)
}
