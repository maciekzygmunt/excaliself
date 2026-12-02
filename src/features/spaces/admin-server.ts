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
import { SPACE_ICONS } from "@/features/spaces/space-ids"
import { adminMiddleware } from "@/middleware/admin"
import { listsChangedMiddleware } from "@/middleware/lists-changed"

const spaceName = z.string().trim().min(1).max(60)

/** Every shared space with its members and how many rows it holds. */
export const listSpaces = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => {
    const [rows, members, admins, drawingCounts, folderCounts] =
      await Promise.all([
        // Team first, then by name.
        db
          .select({ id: spaces.id, name: spaces.name, icon: spaces.icon })
          .from(spaces)
          .orderBy(sql`${spaces.id} <> ${TEAM_SPACE}`, asc(spaces.name)),
        db.select().from(spaceMembers),
        db.select({ id: users.id }).from(users).where(eq(users.role, "admin")),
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
      // Admins are in every space, with or without a row.
      memberIds: [
        ...new Set([
          ...admins.map((admin) => admin.id),
          ...members
            .filter((member) => member.spaceId === space.id)
            .map((member) => member.userId),
        ]),
      ],
      // Trashed rows count: they come back into the space on restore.
      itemCount:
        countIn(drawingCounts, space.id) + countIn(folderCounts, space.id),
    }))
  })

/**
 * Creates a space (no `id`) or updates one: its name, icon, and the members
 * the admin ticked or unticked. Only those change, so a member who joined
 * meanwhile stays. Admins are in every space, so their rows are left alone.
 */
export const saveSpace = createServerFn({ method: "POST" })
  .middleware([adminMiddleware, listsChangedMiddleware])
  .validator(
    z.object({
      id: z.string().optional(),
      // Null keeps Team's translated default name; the db check refuses it
      // for any other space.
      name: spaceName.nullable(),
      icon: z.enum(SPACE_ICONS),
      add: z.array(z.string()),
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
      const [toAdd, toRemove] = await Promise.all([
        nonAdmins(data.add),
        nonAdmins(data.remove),
      ])
      const added =
        toAdd.length === 0
          ? []
          : await tx
              .insert(spaceMembers)
              .values(toAdd.map((user) => ({ spaceId: id, userId: user.id })))
              .onConflictDoNothing()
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
      return [...added, ...removed].map((row) => row.userId)
    })
    // Each member who joined or left rejoins their open drawings, so no seat
    // keeps a stale copy of their spaces.
    await Promise.all(changed.map((userId) => rejoinUser(rooms, userId)))
  })

/** Only an empty space, and never Team, so no drawing is ever orphaned. */
export const deleteSpace = createServerFn({ method: "POST" })
  .middleware([adminMiddleware, listsChangedMiddleware])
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
  })
