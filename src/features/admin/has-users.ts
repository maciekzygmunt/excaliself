import type { Db } from "@/db"
import { users } from "@/db/schema"
import { processSingleton } from "@/lib/process-singleton"

const latch = processSingleton("has-users", () => ({ seen: false }))

/**
 * Whether the instance is set up. Asked on every page load, so a yes is kept:
 * the last admin can't be deleted, so it never turns back into a no.
 */
export async function hasUsers(db: Pick<Db, "select">): Promise<boolean> {
  if (latch.seen) return true
  const rows = await db.select({ id: users.id }).from(users).limit(1)
  latch.seen = rows.length > 0
  return latch.seen
}
