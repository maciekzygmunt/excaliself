// Drops OAuth rows nobody will use again. Started from src/db/index.ts at
// server boot, next to the trash purge.

import { setInterval } from "node:timers"
import { and, eq, isNull, lt, notExists } from "drizzle-orm"
import type { Db } from "@/db"
import { oauthClients, oauthGrants } from "@/db/schema"

const CLEANUP_INTERVAL_MS = 60 * 60_000
// Claude.ai registers a new client on every fresh connection. One no
// member ever approved is dropped after this long.
const UNUSED_CLIENT_TTL_MS = 24 * 60 * 60_000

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
  await db
    .delete(oauthClients)
    .where(
      and(
        lt(
          oauthClients.createdAt,
          new Date(now.getTime() - UNUSED_CLIENT_TTL_MS),
        ),
        notExists(
          db
            .select({ id: oauthGrants.id })
            .from(oauthGrants)
            .where(eq(oauthGrants.clientId, oauthClients.id)),
        ),
      ),
    )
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
