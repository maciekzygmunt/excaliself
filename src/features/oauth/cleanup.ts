// Drops OAuth rows nobody will use again. Started from src/db/index.ts at
// server boot, next to the trash purge.

import { setInterval } from "node:timers"
import { and, eq, inArray, isNull, lt, notExists } from "drizzle-orm"
import type { Db } from "@/db"
import { oauthClients, oauthGrants } from "@/db/schema"

const CLEANUP_INTERVAL_MS = 60 * 60_000
// Claude.ai registers a new client on every fresh connection. One no
// member ever approved is dropped after this long.
const UNUSED_CLIENT_TTL_MS = 24 * 60 * 60_000
// Each id is a query parameter, and Postgres takes at most 65,535.
const CLIENT_BATCH = 1_000

/** Deletes expired codes nobody traded in, then old clients with no grant. */
export async function deleteUnusedOAuthRows(db: Db, now = new Date()) {
  await db
    .delete(oauthGrants)
    .where(
      and(
        isNull(oauthGrants.refreshTokenHash),
        lt(oauthGrants.codeExpiresAt, now),
      ),
    )
  while (await deleteUnusedClients(db, now)) {}
}

/** Deletes one batch of old clients with no grant. True: there may be more. */
function deleteUnusedClients(db: Db, now: Date) {
  return db.transaction(async (tx) => {
    const unused = and(
      lt(
        oauthClients.createdAt,
        new Date(now.getTime() - UNUSED_CLIENT_TTL_MS),
      ),
      notExists(
        tx
          .select({ id: oauthGrants.id })
          .from(oauthGrants)
          .where(eq(oauthGrants.clientId, oauthClients.id)),
      ),
    )
    // The lock waits for a grant being inserted right now, and the delete then
    // checks again, so it never takes a client a member just approved.
    const locked = await tx
      .select({ id: oauthClients.id })
      .from(oauthClients)
      .where(unused)
      .limit(CLIENT_BATCH)
      .for("update")
    if (locked.length === 0) return false
    await tx.delete(oauthClients).where(
      and(
        inArray(
          oauthClients.id,
          locked.map((client) => client.id),
        ),
        unused,
      ),
    )
    return locked.length === CLIENT_BATCH
  })
}

/** Runs the cleanup now and then hourly. A failed pass is logged. */
export function startOAuthCleanupJob(db: Db) {
  const pass = () =>
    deleteUnusedOAuthRows(db).catch((err) =>
      console.error("[oauth-cleanup] pass failed", err),
    )
  void pass()
  // unref: the job never holds the process open.
  setInterval(pass, CLEANUP_INTERVAL_MS).unref()
}
