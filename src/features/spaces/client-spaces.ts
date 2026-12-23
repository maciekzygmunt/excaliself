// The Spaces a member limits an AI client to, on the consent page or with a new
// access token. access.ts applies the limit on every request.

import { z } from "zod"
import type { Db } from "@/db"
import { m } from "@/paraglide/messages"
import { memberSpaces } from "./access"
import { PRIVATE_SPACE } from "./space-ids"

/** Null: no limit. Required and never empty, so no gap reads as "all". */
export const clientSpacesSchema = z.array(z.string()).min(1).nullable()

/** Throws unless `userId` can see each of the Spaces they picked. */
export async function requireOwnSpaces(
  db: Pick<Db, "select">,
  userId: string,
  spaceIds: string[] | null,
): Promise<void> {
  if (!spaceIds) return
  const own = await memberSpaces(db, userId)
  if (!spaceIds.every((id) => id === PRIVATE_SPACE || own.has(id)))
    throw new Error(m.client_spaces_gone())
}
