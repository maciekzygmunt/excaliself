"use server"

// Admin-only management of shared spaces and who is in them.

import { randomUUID } from "node:crypto"
import { createServerFn } from "@tanstack/react-start"
import { and, asc, count, eq, inArray, ne, sql } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/db"
import {
  drawings,
  folders,
  spaceMembers,
  spaces,
  TEAM_SPACE,
  users,
} from "@/db/schema"
import { rooms } from "@/features/collab/room-registry"
import { rejoinUser } from "@/features/collab/room-session"
import { lockFolderTree, type Tx } from "@/features/folders/tree-lock"
import { listUpdates } from "@/features/list-updates/hub"
import {
  LISTS_CHANGED,
  SPACES_CHANGED,
  TRASH_CHANGED,
} from "@/features/list-updates/protocol"
import { SPACE_ICONS, type SpacePermission } from "@/features/spaces/space-ids"
import { adminMiddleware } from "@/middleware/admin"

const spaceName = z.string().trim().min(1).max(60)
const permission = z.enum(["edit", "view"])

type SpaceMemberRow = Omit<typeof spaceMembers.$inferSelect, "spaceId">

/** Every shared space with its members and how many rows it holds. */
export const listSpaces = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => {
    const [rows, members, drawingCounts, folderCounts] = await Promise.all([
      // Team first, then by name.
      db
        .select({ id: spaces.id, name: spaces.name, icon: spaces.icon })
        .from(spaces)
        .orderBy(sql`${spaces.id} <> ${TEAM_SPACE}`, asc(spaces.name)),
      db.select().from(spaceMembers),
      db
        .select({ space: drawings.space, count: count() })
        .from(drawings)
        .groupBy(drawings.space),
      db
        .select({ space: folders.space, count: count() })
        .from(folders)
        .groupBy(folders.space),
    ])
    const membersBySpace = new Map<string, SpaceMemberRow[]>()
    for (const { spaceId, ...member } of members) {
      const inSpace = membersBySpace.get(spaceId)
      if (inSpace) inSpace.push(member)
      else membersBySpace.set(spaceId, [member])
    }
    const itemCounts = new Map<string, number>()
    for (const row of [...drawingCounts, ...folderCounts])
      itemCounts.set(row.space, (itemCounts.get(row.space) ?? 0) + row.count)
    return rows.map((space) => ({
      ...space,
      // Member rows only. Admins are in every space without one; the client
      // adds them from the current roles.
      members: membersBySpace.get(space.id) ?? [],
      // Trashed rows count: they come back into the space on restore.
      itemCount: itemCounts.get(space.id) ?? 0,
    }))
  })

/** Applies member changes, skipping admins. Returns who changed. */
async function changeMembers(
  tx: Tx,
  spaceId: string,
  {
    set,
    remove,
  }: {
    set: { userId: string; permission: SpacePermission }[]
    remove: string[]
  },
) {
  const permissions = new Map(
    set.map((member) => [member.userId, member.permission]),
  )
  const removing = new Set(remove)
  const named = [...permissions.keys(), ...removing]
  const nonAdmins =
    named.length === 0
      ? []
      : await tx
          .select({ id: users.id })
          .from(users)
          .where(and(inArray(users.id, named), ne(users.role, "admin")))
  const toSet = nonAdmins.filter((user) => permissions.has(user.id))
  const toRemove = nonAdmins.filter((user) => removing.has(user.id))
  const saved =
    toSet.length === 0
      ? []
      : await tx
          .insert(spaceMembers)
          .values(
            toSet.map((user) => ({
              spaceId,
              userId: user.id,
              permission: permissions.get(user.id),
            })),
          )
          .onConflictDoUpdate({
            target: [spaceMembers.spaceId, spaceMembers.userId],
            set: { permission: sql`excluded."permission"` },
          })
          .returning({ userId: spaceMembers.userId })
  const removed =
    toRemove.length === 0
      ? []
      : await tx
          .delete(spaceMembers)
          .where(
            and(
              eq(spaceMembers.spaceId, spaceId),
              inArray(
                spaceMembers.userId,
                toRemove.map((user) => user.id),
              ),
            ),
          )
          .returning({ userId: spaceMembers.userId })
  return [...saved, ...removed].map((row) => row.userId)
}

async function announceMembers(changed: string[], scope: "space" | "member") {
  // Each of them rejoins their open drawings, so no seat keeps a stale copy
  // of their spaces or permission.
  await Promise.all(changed.map((userId) => rejoinUser(rooms, userId)))
  // A space save can change the name or icon even when no members changed.
  if (scope === "space") listUpdates.notify(SPACES_CHANGED)
  else listUpdates.notify(SPACES_CHANGED, { to: changed })
  // They gained or lost the space's items.
  if (changed.length > 0)
    for (const update of [LISTS_CHANGED, TRASH_CHANGED] as const)
      listUpdates.notify(update, { to: changed })
}

/**
 * Creates a space (no `id`) or updates one: its name, icon, and the members
 * the admin added or gave another permission (`set`) or took out (`remove`).
 * Only those change, so a member who joined meanwhile stays. Admins are in
 * every space, so their rows are left alone.
 */
export const saveSpace = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      id: z.string().optional(),
      // Null keeps Team's translated default name; the db check refuses it
      // for any other space.
      name: spaceName.nullable(),
      icon: z.enum(SPACE_ICONS),
      set: z.array(z.object({ userId: z.string(), permission })),
      remove: z.array(z.string()),
    }),
  )
  .handler(async ({ data }) => {
    const changed = await db.transaction(async (tx) => {
      const id = data.id ?? randomUUID()
      if (data.id) {
        const updated = await tx
          .update(spaces)
          .set({ name: data.name, icon: data.icon })
          .where(eq(spaces.id, id))
          .returning({ id: spaces.id })
        if (updated.length === 0) throw new Error("Space not found")
      } else {
        await tx.insert(spaces).values({ id, name: data.name, icon: data.icon })
      }
      return changeMembers(tx, id, data)
    })
    await announceMembers(changed, "space")
  })

/** Gives one member a permission in a space, or takes them out (`null`). */
export const setSpaceMember = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      spaceId: z.string(),
      userId: z.string(),
      permission: permission.nullable(),
    }),
  )
  .handler(async ({ data: { spaceId, userId, permission } }) => {
    const changed = await db.transaction((tx) =>
      changeMembers(tx, spaceId, {
        set: permission ? [{ userId, permission }] : [],
        remove: permission ? [] : [userId],
      }),
    )
    if (changed.length > 0) await announceMembers(changed, "member")
  })

/** Only an empty space, and never Team, so no drawing is ever orphaned. */
export const deleteSpace = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data, context }) => {
    if (data.id === TEAM_SPACE) throw new Error("Team can't be deleted")
    await db.transaction(async (tx) => {
      // Creates, imports, and moves take this lock in shared mode and check
      // membership under it, so none can land in the space mid-delete.
      await lockFolderTree(tx, "change", context.session.user.id, [data.id])
      const [[drawing], [folder]] = await Promise.all([
        tx
          .select({ id: drawings.id })
          .from(drawings)
          .where(eq(drawings.space, data.id))
          .limit(1),
        tx
          .select({ id: folders.id })
          .from(folders)
          .where(eq(folders.space, data.id))
          .limit(1),
      ])
      if (drawing || folder) throw new Error("The space is not empty")
      await tx.delete(spaces).where(eq(spaces.id, data.id))
    })
    listUpdates.notify(SPACES_CHANGED)
  })
