// Writes to the team library, shared by the editor's server fn and MCP's
// import_library: one change at a time, within the caps in ./limits, and every
// open editor hears about it.

import type { LibraryItem } from "@excalidraw/excalidraw/types"
import { desc, inArray, sql } from "drizzle-orm"
import type { Db } from "@/db"
import { libraryItems } from "@/db/schema"
import { listUpdates } from "@/features/list-updates/hub"
import { libraryChanged } from "@/features/list-updates/protocol"
import { teamMembership } from "@/features/spaces/access"
import { processSingleton } from "@/lib/process-singleton"
import { createRateLimiter } from "@/lib/rate-limit"
import {
  LIBRARY_CHANGES_PER_MINUTE,
  MAX_LIBRARY_BYTES,
  MAX_LIBRARY_ITEM_BYTES,
} from "./limits"
import type { LibraryChange } from "./sync"

/** Why a change was not saved. Callers word it for their audience. */
export type LibraryRefusal = "rate-limited" | "item-too-large" | "full"

/** Thrown to roll back a change the caps refuse. */
class Refused extends Error {
  constructor(readonly reason: LibraryRefusal) {
    super(reason)
  }
}

// One budget per member for the editor and MCP alike, which may load from
// separate bundles.
const changeBudget = processSingleton("library-change-budget", () =>
  createRateLimiter({ limit: LIBRARY_CHANGES_PER_MINUTE, windowMs: 60_000 }),
)

export const itemTooLarge = (item: LibraryItem) =>
  Buffer.byteLength(JSON.stringify(item)) > MAX_LIBRARY_ITEM_BYTES

// Counts committed changes. Starts at the clock, so it stays ahead of what
// tabs heard before a restart.
const libraryVersion = processSingleton("library-version", () => ({
  current: Date.now(),
}))

// The library as one JSON array, newest first, built from Postgres' own text.
// Sent raw: Start's serializer fails past 32 MiB of its output, which a
// library well under that can reach, and then no member could load it.
export const readLibrary = async (
  db: Pick<Db, "select">,
  access: { userId: string } | "after-save",
) => {
  // Before the read, so the version never claims a change the rows lack.
  const version = libraryVersion.current
  const items = db.select({
    json: sql<string | null>`${libraryItems.item}::text`,
  })
  const query =
    access === "after-save"
      ? items.from(libraryItems)
      : items
          .from(teamMembership(db, access.userId).as("team"))
          .leftJoin(libraryItems, sql`true`)
  const rows = await query.orderBy(desc(libraryItems.seq))
  // Only a non-member gets no rows. An empty library gives a member one
  // null row from the left join, which joins to an empty string below.
  if (access !== "after-save" && rows.length === 0) return null
  return { version, json: `[${rows.map((row) => row.json).join(",")}]` }
}

// The byte length of `readLibrary`'s json, without loading it.
const libraryBytes = async (from: Pick<Db, "select">) => {
  const [{ bytes }] = await from
    .select({
      bytes: sql<number>`(coalesce(sum(octet_length(${libraryItems.item}::text) + 1), 1) + 1)::float8`,
    })
    .from(libraryItems)
  return bytes
}

/**
 * Saves one member's change. `plan` runs under the lock, so it sees the
 * library no other change can alter before this one commits. `add` is newest
 * first, and re-adding an id replaces that item in place. Removes save even
 * when the library is over its cap, so members can bring it back under.
 * Answers with `plan`'s value, or why nothing was saved.
 */
export async function saveLibraryChange<T>(
  db: Db,
  userId: string,
  plan: (
    tx: Pick<Db, "select">,
  ) => Promise<{ change: LibraryChange; value: T }>,
): Promise<{ status: "saved"; value: T } | { status: LibraryRefusal }> {
  if (!changeBudget.allow(userId, Date.now())) return { status: "rate-limited" }
  try {
    const saved = await db.transaction(async (tx) => {
      // One change at a time, so concurrent adds can't each fit the cap
      // alone and pass it together. Plain reads still run.
      await tx.execute(
        sql`lock table ${libraryItems} in share row exclusive mode`,
      )
      const { change, value } = await plan(tx)
      if (change.add.some(itemTooLarge)) throw new Refused("item-too-large")
      if (change.remove.length > 0)
        await tx
          .delete(libraryItems)
          .where(inArray(libraryItems.id, change.remove))
      if (change.add.length > 0)
        await tx
          .insert(libraryItems)
          // The last row inserted gets the highest seq.
          .values(
            [...change.add].reverse().map((item) => ({ id: item.id, item })),
          )
          .onConflictDoUpdate({
            target: libraryItems.id,
            set: { item: sql`excluded.item` },
          })
      if (change.add.length > 0 && (await libraryBytes(tx)) > MAX_LIBRARY_BYTES)
        throw new Refused("full")
      return {
        value,
        changed: change.add.length + change.remove.length > 0,
      }
    })
    if (saved.changed)
      listUpdates.notify(libraryChanged(++libraryVersion.current))
    return { status: "saved", value: saved.value }
  } catch (error) {
    if (!(error instanceof Refused)) throw error
    return { status: error.reason }
  }
}
