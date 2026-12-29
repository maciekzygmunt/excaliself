// Restore engines behind the Restore actions (spec §5.11). Kept out of the
// server function modules, which import the live db, so tests can drive them,
// like destroy.ts.

import { and, eq, inArray, isNotNull, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, folders, type Space } from "@/db/schema"
import { findNearestLiveAncestorId } from "@/features/folders/subtree"
import { lockFolderTreeOf, type Tx } from "@/features/folders/tree-lock"
import { type Actor, editableBy } from "@/features/spaces/access"

// Clears every trash mark a row gets when it is trashed as or within a unit.
const UNTRASHED = { deletedAt: null, trashRootId: null, deletedBy: null }

type Landing = {
  /** Where the unit lands: a live folder, or null for its space's root. */
  landingId: string | null
  /** The folder it was in no longer exists. */
  originalGone: boolean
}

/**
 * Answers where a restored unit lands, given the folder it was in: that folder
 * when live, else its nearest live ancestor, else root. Only folders of the
 * unit's own space count, so a Team unit never lands under a Private folder.
 */
async function landingsIn(
  tx: Tx,
  actor: Actor,
  spaces: Space[],
): Promise<(space: Space, originalId: string) => Landing> {
  const candidates = await tx
    .select({
      id: folders.id,
      parentId: folders.parentId,
      deletedAt: folders.deletedAt,
      space: folders.space,
    })
    .from(folders)
    .where(and(inArray(folders.space, spaces), editableBy(folders, actor)))
  const bySpace = new Map(
    spaces.map((space) => [
      space,
      new Map(
        candidates
          .filter((folder) => folder.space === space)
          .map((folder) => [folder.id, folder]),
      ),
    ]),
  )
  return (space, originalId) => {
    const inSpace = bySpace.get(space) ?? new Map()
    return {
      landingId: findNearestLiveAncestorId(inSpace, originalId),
      originalGone: !inSpace.has(originalId),
    }
  }
}

/**
 * Restores a trashed drawing: back to its original folder when that folder is
 * live; to the nearest live ancestor when the folder is trashed (never
 * resurrecting a trashed parent chain); to its space's root when the folder
 * no longer exists — `originalFolderGone` lets the caller show the toast.
 */
export async function restoreDrawingUnit(
  db: Db,
  actor: Actor,
  id: string,
): Promise<{ originalFolderGone: boolean }> {
  return restoreDrawingUnits(db, actor, [id])
}

/**
 * Restores trashed drawings together, all or nothing; see restoreDrawingUnit.
 * `originalFolderGone`: at least one lost its folder.
 */
export async function restoreDrawingUnits(
  db: Db,
  actor: Actor,
  ids: string[],
): Promise<{ originalFolderGone: boolean }> {
  return db.transaction(async (tx) => {
    const spaces = await lockFolderTreeOf(tx, "place", actor, drawings, ids)
    const restored = await tx
      .update(drawings)
      .set(UNTRASHED)
      .where(
        and(
          inArray(drawings.id, ids),
          inArray(drawings.space, spaces),
          editableBy(drawings, actor),
          isNotNull(drawings.deletedAt),
        ),
      )
      .returning({
        id: drawings.id,
        folderId: drawings.folderId,
        space: drawings.space,
      })
    if (restored.length !== new Set(ids).size)
      throw new Error("Drawing not found")

    // One entry per folder the drawings were in, with the drawings.
    const units = new Map<
      string,
      { space: Space; folderId: string; ids: string[] }
    >()
    for (const { id, folderId, space } of restored) {
      if (!folderId) continue
      const key = `${space}:${folderId}`
      const unit = units.get(key)
      if (unit) unit.ids.push(id)
      else units.set(key, { space, folderId, ids: [id] })
    }
    if (units.size === 0) return { originalFolderGone: false }

    const landingOf = await landingsIn(tx, actor, spaces)
    const landed = [...units.values()].map((unit) => ({
      ...unit,
      ...landingOf(unit.space, unit.folderId),
    }))
    const moved = landed.filter((unit) => unit.landingId !== unit.folderId)
    if (moved.length > 0) {
      // Two arrays, not a value per drawing: a statement has a value limit.
      const rows = moved.flatMap(({ ids, landingId }) =>
        ids.map((id) => ({ id, landingId })),
      )
      const landedIds = sql.param(rows.map((row) => row.id))
      const landingIds = sql.param(rows.map((row) => row.landingId))
      await tx
        .update(drawings)
        .set({ folderId: sql`landing."folderId"` })
        .from(
          sql`unnest(${landedIds}::text[], ${landingIds}::text[]) as landing("id", "folderId")`,
        )
        .where(eq(drawings.id, sql`landing."id"`))
    }
    return { originalFolderGone: landed.some((unit) => unit.originalGone) }
  })
}

/**
 * Restores a folder trash unit: everything trashFolder(id) swept, with the
 * subtree intact. The root folder lands like a drawing does (see
 * restoreDrawingUnit), flagged as `originalParentGone` for the toast.
 * `drawingIds`: the drawings that came back with it.
 */
export async function restoreFolderUnit(
  db: Db,
  actor: Actor,
  id: string,
): Promise<{ originalParentGone: boolean; drawingIds: string[] }> {
  return db.transaction(async (tx) => {
    const [space] = await lockFolderTreeOf(tx, "change", actor, folders, [id])
    if (space === undefined) throw new Error("Folder not found")
    const restored = await tx
      .update(folders)
      .set(UNTRASHED)
      .where(
        and(
          eq(folders.trashRootId, id),
          eq(folders.space, space),
          editableBy(folders, actor),
        ),
      )
      .returning({ id: folders.id, parentId: folders.parentId })
    const root = restored.find((folder) => folder.id === id)
    if (!root) throw new Error("Folder not found")

    const swept = await tx
      .update(drawings)
      .set(UNTRASHED)
      .where(and(eq(drawings.trashRootId, id), editableBy(drawings, actor)))
      .returning({ id: drawings.id })
    const drawingIds = swept.map((drawing) => drawing.id)

    if (!root.parentId) return { originalParentGone: false, drawingIds }

    const landingOf = await landingsIn(tx, actor, [space])
    const { landingId, originalGone } = landingOf(space, root.parentId)
    if (landingId !== root.parentId) {
      await tx
        .update(folders)
        .set({ parentId: landingId })
        .where(eq(folders.id, id))
    }
    return { originalParentGone: originalGone, drawingIds }
  })
}
