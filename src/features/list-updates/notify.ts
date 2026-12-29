// Tells the right tabs about a write: a Private item's change reaches only
// its member, a shared one's reaches everyone.

import { inArray } from "drizzle-orm"
import type { Db } from "@/db"
import {
  type drawings,
  type folders,
  PRIVATE_SPACE,
  type Space,
} from "@/db/schema"
import { viewersOf } from "@/features/spaces/access"
import { listUpdates } from "./hub"
import { COMMENTS_CHANGED, commentsChanged, type ListUpdate } from "./protocol"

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
