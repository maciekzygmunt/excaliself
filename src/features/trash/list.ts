// The trash page's data. Kept out of server.ts, which imports the live db, so
// tests can drive it.

import { and, count, eq, isNotNull, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, folders, PRIVATE_SPACE, users } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import {
  drawingListColumns,
  folderColumns,
} from "@/features/drawings/list-columns"
import { editableBy } from "@/features/spaces/access"

// Trash cards have neither scene search nor stars.
const {
  searchText: _text,
  starred: _starred,
  ...trashDrawingColumns
} = drawingListColumns

// The member who trashed a unit, joined on deletedBy. Null once deleted.
const trasherColumns = { name: users.name, email: users.email }

/** Swaps the joined trasher for their display name; emails stay on the server. */
function withTrasherName<
  T extends { trasher: { name: string; email: string } | null },
>({
  trasher,
  ...unit
}: T): Omit<T, "trasher"> & { deletedByName: string | null } {
  return { ...unit, deletedByName: trasher && userDisplayName(trasher) }
}

/**
 * Trashed rows counted per space and per folder unit they were swept into.
 * `unitId` is null for the rows that are a unit's own card.
 */
function trashedCounts(
  db: Db,
  table: typeof drawings | typeof folders,
  userId: string,
) {
  const unitId = sql<string | null>`nullif(${table.trashRootId}, ${table.id})`
  return db
    .select({ unitId, space: table.space, count: count() })
    .from(table)
    .where(and(editableBy(table, userId), isNotNull(table.deletedAt)))
    .groupBy(unitId, table.space)
}

type TrashedCounts = Awaited<ReturnType<typeof trashedCounts>>

const countByUnit = (counts: TrashedCounts) => {
  const byUnit = new Map<string | null, number>()
  for (const row of counts)
    byUnit.set(row.unitId, (byUnit.get(row.unitId) ?? 0) + row.count)
  return byUnit
}

const privateCount = (counts: TrashedCounts) =>
  counts
    .filter((row) => row.space === PRIVATE_SPACE)
    .reduce((total, row) => total + row.count, 0)

/**
 * The caller's trash *units* (spec §5.11), not raw trashed rows. A drawing
 * trashed on its own is a unit (trashRootId is its own id); a trashed folder
 * subtree is one unit represented by its root folder plus a contents count —
 * its children are never dispersed as loose cards, so rows swept along by a
 * folder trashing are only counted here.
 */
export async function listTrash(db: Db, userId: string) {
  const [drawingUnits, folderUnits, drawingCounts, folderCounts] =
    await Promise.all([
      db
        .select({ ...trashDrawingColumns, trasher: trasherColumns })
        .from(drawings)
        .leftJoin(users, eq(users.id, drawings.deletedBy))
        .where(
          and(
            editableBy(drawings, userId),
            isNotNull(drawings.deletedAt),
            eq(drawings.trashRootId, drawings.id),
          ),
        ),
      db
        .select({ ...folderColumns, trasher: trasherColumns })
        .from(folders)
        .leftJoin(users, eq(users.id, folders.deletedBy))
        .where(
          and(
            editableBy(folders, userId),
            isNotNull(folders.deletedAt),
            eq(folders.trashRootId, folders.id),
          ),
        ),
      trashedCounts(db, drawings, userId),
      trashedCounts(db, folders, userId),
    ])

  const drawingsIn = countByUnit(drawingCounts)
  const foldersIn = countByUnit(folderCounts)
  return {
    drawings: drawingUnits.map(withTrasherName),
    folders: folderUnits.map(withTrasherName).map((folder) => {
      // Drawings-only slice of itemCount, for count-aware danger copy
      const drawingCount = drawingsIn.get(folder.id) ?? 0
      return {
        ...folder,
        itemCount: drawingCount + (foldersIn.get(folder.id) ?? 0),
        drawingCount,
      }
    }),
    // Every trashed private row (subtree members included) — what Empty
    // trash would destroy, for its count-aware danger dialog (spec §4.5).
    totals: {
      drawings: privateCount(drawingCounts),
      folders: privateCount(folderCounts),
    },
  }
}
