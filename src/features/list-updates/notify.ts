// Tells the right tabs about a write: a Private item's change reaches only
// its member, a shared one's reaches everyone. A frame that names a drawing
// reaches only members who can see it.

import { and, eq, inArray, isNull, ne } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings, type folders, PRIVATE_SPACE, type Space } from "@/db/schema"
import { isSharedSpace, membersOf, viewersOf } from "@/features/spaces/access"
import { listUpdates } from "./hub"
import {
  COMMENTS_CHANGED,
  commentsChanged,
  DRAWINGS_CHANGED,
  drawingsChanged,
  drawingsEdited,
  type ListUpdate,
  MAX_NAMED_DRAWINGS,
} from "./protocol"

/** After a write `userId` made in `spaces`, when the caller knows them. */
export function notifySpaces(
  userId: string,
  spaces: readonly Space[],
  ...updates: ListUpdate[]
) {
  const onlyPrivate =
    spaces.length > 0 && spaces.every((space) => space === PRIVATE_SPACE)
  for (const update of updates)
    listUpdates.notify(update, onlyPrivate ? { to: [userId] } : {})
}

/** The spaces these rows are in. Read before a hard delete, after any other write. */
export async function spacesOfItems(
  db: Pick<Db, "selectDistinct">,
  table: typeof drawings | typeof folders,
  ids: string[],
): Promise<Space[]> {
  const rows = await db
    .selectDistinct({ space: table.space })
    .from(table)
    .where(inArray(table.id, ids))
  return rows.map((row) => row.space)
}

/** After a committed write to these rows. Never throws: it must not look failed. */
export async function notifyItems(
  db: Pick<Db, "selectDistinct">,
  table: typeof drawings | typeof folders,
  userId: string,
  ids: string[],
  ...updates: ListUpdate[]
) {
  // Unknown spaces: tell everyone.
  const spaces = await spacesOfItems(db, table, ids).catch(() => [])
  notifySpaces(userId, spaces, ...updates)
}

const changed = (ids: string[]): ListUpdate =>
  ids.length > MAX_NAMED_DRAWINGS ? DRAWINGS_CHANGED : drawingsChanged(ids)

/** The drawings, together with those the same members see. */
async function groupByViewers(db: Pick<Db, "select">, ids: string[]) {
  const rows = await db
    .select({
      id: drawings.id,
      space: drawings.space,
      createdBy: drawings.createdBy,
    })
    .from(drawings)
    .where(inArray(drawings.id, ids))
  const groups = new Map<string, string[]>()
  for (const { id, space, createdBy } of rows) {
    const key = isSharedSpace(space) ? space : `${space}:${createdBy}`
    const group = groups.get(key)
    if (group) group.push(id)
    else groups.set(key, [id])
  }
  return [...groups.values()]
}

/**
 * After a committed write to these drawings' rows, or one that hid or showed
 * them. `from`: the space they were moved out of, whose members lose them.
 */
export async function notifyDrawings(
  db: Pick<Db, "select">,
  ids: string[],
  from?: Space,
) {
  if (ids.length === 0) return
  try {
    const groups = ids.length > 1 ? await groupByViewers(db, ids) : [ids]
    const audiences = await Promise.all(
      groups.map(async (group) => ({
        update: changed(group),
        to: await viewersOf(db, group[0]),
      })),
    )
    if (from && isSharedSpace(from))
      audiences.push({
        update: changed(ids),
        to: await membersOf(db, from),
      })
    for (const { update, to } of audiences) listUpdates.notify(update, { to })
  } catch (error) {
    console.error("[lists] could not find who sees a drawing", error)
    listUpdates.notify(DRAWINGS_CHANGED)
  }
}

/** The live drawings whose cards show this member to others as the creator. */
export async function creditedDrawingIds(
  db: Pick<Db, "select">,
  userId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: drawings.id })
    .from(drawings)
    .where(
      and(
        eq(drawings.createdBy, userId),
        ne(drawings.space, PRIVATE_SPACE),
        isNull(drawings.deletedAt),
      ),
    )
  return rows.map((row) => row.id)
}

/** After a Room stored its scene. A tab that misses it polls later. */
export async function notifyEdited(db: Pick<Db, "select">, drawingId: string) {
  try {
    const to = await viewersOf(db, drawingId)
    listUpdates.notify(drawingsEdited([drawingId]), { to })
  } catch (error) {
    console.error("[lists] could not find who sees an edit", error)
  }
}

/** After a comment write. The frame names the drawing, so only its viewers get it. */
export async function notifyComments(
  db: Pick<Db, "select">,
  drawingId: string,
  exceptTab?: string,
) {
  try {
    const to = await viewersOf(db, drawingId)
    listUpdates.notify(commentsChanged(drawingId), { to, exceptTab })
  } catch (error) {
    console.error("[lists] could not find who sees a comment", error)
    listUpdates.notify(COMMENTS_CHANGED, { exceptTab })
  }
}
