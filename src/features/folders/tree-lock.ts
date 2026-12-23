import { inArray, type SQL, sql } from "drizzle-orm"
import type { Db } from "@/db"
import {
  type drawings,
  type folders,
  PRIVATE_SPACE,
  type Space,
} from "@/db/schema"
import { type Actor, actorId } from "@/features/spaces/access"

// Any fixed number; no other advisory lock in the app. PGlite (preview) runs
// one transaction at a time, so there the lock is always free.
const FOLDER_TREE_SEED = 7340211

/** A transaction, never the plain db: the lock lasts until it commits. */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0]

/**
 * The folder tree locks, held to the end of the transaction. There is one tree
 * per shared space and one per member's Private space, so work in one never
 * waits for another. Take the lock first, before the reads the write depends
 * on, and only once per transaction: a second one could deadlock.
 * - "change": re-parents, trashes, restores or moves a folder. Runs alone in
 *   its trees, so cycle and subtree checks see every other change.
 * - "place": puts a row into a folder or a shared space. Runs with other
 *   placements, never during a change, so the target folder stays live and in
 *   its space, and a space being deleted gets no new rows.
 *
 * Moving one drawing to the top of its own space needs no lock: it depends on
 * no folder, and one row can't deadlock.
 */
export async function lockFolderTree(
  tx: Tx,
  mode: "change" | "place",
  actor: Actor,
  spaces: Space[],
): Promise<void> {
  if (spaces.length === 0) return
  const values = sql.join(
    spaces.map((space) => sql`(${space}::text)`),
    sql`, `,
  )
  await lockTrees(tx, mode, actor, sql`(values ${values}) as rows("space")`)
}

/**
 * {@link lockFolderTree} for the trees these rows are in, looked up in the same
 * query. Returns their spaces. A row can change space while this waits, so the
 * reads and writes that follow must match on the returned spaces.
 */
export function lockFolderTreeOf(
  tx: Tx,
  mode: "change" | "place",
  actor: Actor,
  table: typeof drawings | typeof folders,
  ids: string[],
): Promise<Space[]> {
  return lockTrees(
    tx,
    mode,
    actor,
    sql`(select ${table.space} from ${table} where ${inArray(table.id, ids)}) as rows`,
  )
}

// `rows` has a "space" column. Every transaction locks its trees in key order,
// so two moves between the same spaces can't deadlock.
async function lockTrees(
  tx: Tx,
  mode: "change" | "place",
  actor: Actor,
  rows: SQL,
): Promise<Space[]> {
  const tree = sql`case "space" when ${PRIVATE_SPACE} then 'private:' || ${actorId(actor)}::text else 'space:' || "space" end`
  const locked = await tx
    .select({
      space: sql<Space>`"space"`,
      lock:
        mode === "change"
          ? sql`pg_advisory_xact_lock("key")`
          : sql`pg_advisory_xact_lock_shared("key")`,
    })
    .from(
      sql`(select distinct "space", hashtextextended(${tree}, ${FOLDER_TREE_SEED}) as "key" from ${rows} order by "key") as trees`,
    )
  return locked.map((row) => row.space)
}
