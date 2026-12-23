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
import { lockFolderTree } from "@/features/folders/tree-lock"
import { listUpdates } from "@/features/list-updates/hub"
import {
  LISTS_CHANGED,
  SPACES_CHANGED,
  TRASH_CHANGED,
} from "@/features/list-updates/protocol"
import { SPACE_ICONS } from "@/features/spaces/space-ids"
import { adminMiddleware } from "@/middleware/admin"

const spaceName = z.string().trim().min(1).max(60)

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
    const countIn = (list: { space: string; count: number }[], id: string) =>
      list.find((row) => row.space === id)?.count ?? 0
    return rows.map((space) => ({
      ...space,
      // Member rows only. Admins are in every space without one; the client
      // adds them from the current roles.
      members: members
        .filter((member) => member.spaceId === space.id)
        .map(({ userId, permission }) => ({ userId, permission })),
      // Trashed rows count: they come back into the space on restore.
      itemCount:
        countIn(drawingCounts, space.id) + countIn(folderCounts, space.id),
    }))
  })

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
      set: z.array(
        z.object({ userId: z.string(), permission: z.enum(["edit", "view"]) }),
      ),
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
      const nonAdmins = (userIds: string[]) =>
        userIds.length === 0
          ? []
          : tx
              .select({ id: users.id })
              .from(users)
              .where(and(inArray(users.id, userIds), ne(users.role, "admin")))
      const [toSet, toRemove] = await Promise.all([
        nonAdmins(data.set.map((member) => member.userId)),
        nonAdmins(data.remove),
      ])
      const permissions = new Map(
        data.set.map((member) => [member.userId, member.permission]),
      )
      const saved =
        toSet.length === 0
          ? []
          : await tx
              .insert(spaceMembers)
              .values(
                toSet.map((user) => ({
                  spaceId: id,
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
                  eq(spaceMembers.spaceId, id),
                  inArray(
                    spaceMembers.userId,
                    toRemove.map((user) => user.id),
                  ),
                ),
              )
              .returning({ userId: spaceMembers.userId })
      return [...saved, ...removed].map((row) => row.userId)
    })
    // Each of them rejoins their open drawings, so no seat keeps a stale copy
    // of their spaces or permission.
    await Promise.all(changed.map((userId) => rejoinUser(rooms, userId)))
    listUpdates.notify(SPACES_CHANGED)
    // They gained or lost the space's items.
    if (changed.length > 0)
      for (const update of [LISTS_CHANGED, TRASH_CHANGED] as const)
        listUpdates.notify(update, { to: changed })
  })

/** Only an empty space, and never Team, so no drawing is ever orphaned. */
export const deleteSpace = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    if (data.id === TEAM_SPACE) throw new Error("Team can't be deleted")
    await db.transaction(async (tx) => {
      // Creates, imports, and moves take this lock in shared mode and check
      // membership under it, so none can land in the space mid-delete.
      await lockFolderTree(tx, "change")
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
