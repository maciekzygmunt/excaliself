"use server"

// Admin-only management of shared spaces and who is in them.

import { randomUUID } from "node:crypto"
import { createServerFn } from "@tanstack/react-start"
import { and, asc, count, eq, sql } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/db"
import {
  drawings,
  folders,
  spaceMembers,
  spaces,
  TEAM_SPACE,
} from "@/db/schema"
import { rooms } from "@/features/collab/room-registry"
import { rejoinUser } from "@/features/collab/room-session"
import { lockFolderTree } from "@/features/folders/tree-lock"
import { adminMiddleware } from "@/middleware/admin"
import { listsChangedMiddleware } from "@/middleware/lists-changed"

const spaceName = z.string().trim().min(1).max(60)

/** Every shared space with its members and how many rows it holds. */
export const listSpaces = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () => {
    const [rows, members, drawingCounts, folderCounts] = await Promise.all([
      // Team first, then by name.
      db
        .select({ id: spaces.id, name: spaces.name })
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
      memberIds: members
        .filter((member) => member.spaceId === space.id)
        .map((member) => member.userId),
      // Trashed rows count: they come back into the space on restore.
      itemCount:
        countIn(drawingCounts, space.id) + countIn(folderCounts, space.id),
    }))
  })

export const createSpace = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.object({ name: spaceName }))
  .handler(async ({ data }) => {
    const id = randomUUID()
    await db.insert(spaces).values({ id, name: data.name })
    return { id }
  })

export const renameSpace = createServerFn({ method: "POST" })
  .middleware([adminMiddleware, listsChangedMiddleware])
  .validator(z.object({ id: z.string(), name: spaceName }))
  .handler(async ({ data }) => {
    await db
      .update(spaces)
      .set({ name: data.name })
      .where(eq(spaces.id, data.id))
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

const membership = z.object({ spaceId: z.string(), userId: z.string() })

export const addSpaceMember = createServerFn({ method: "POST" })
  .middleware([adminMiddleware, listsChangedMiddleware])
  .validator(membership)
  .handler(async ({ data }) => {
    const added = await db
      .insert(spaceMembers)
      .values(data)
      .onConflictDoNothing()
      .returning({ userId: spaceMembers.userId })
    // A seat from a view link rejoins as a member, who can edit.
    if (added.length > 0) await rejoinUser(rooms, data.userId)
  })

/** The member leaves the space's open drawings at once. */
export const removeSpaceMember = createServerFn({ method: "POST" })
  .middleware([adminMiddleware, listsChangedMiddleware])
  .validator(membership)
  .handler(async ({ data }) => {
    const removed = await db
      .delete(spaceMembers)
      .where(
        and(
          eq(spaceMembers.spaceId, data.spaceId),
          eq(spaceMembers.userId, data.userId),
        ),
      )
      .returning({ userId: spaceMembers.userId })
    if (removed.length > 0) await rejoinUser(rooms, data.userId)
  })
