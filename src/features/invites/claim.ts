import { and, eq, gt, isNull } from "drizzle-orm"
import { db } from "@/db"
import { invites } from "@/db/schema"

export const usableInvite = (token: string) =>
  and(
    eq(invites.token, token),
    isNull(invites.usedAt),
    gt(invites.expiresAt, new Date()),
  )

/**
 * Uses up an invite before its account exists, so of parallel requests with
 * one token only the winner creates an account. Undefined: the link is dead.
 */
export async function claimInvite(token: string) {
  const [invite] = await db
    .update(invites)
    .set({ usedAt: new Date() })
    .where(usableInvite(token))
    .returning({ id: invites.id, spaceIds: invites.spaceIds })
  return invite
}

/**
 * Records who used a claimed invite. Returns the spaces it names, or null for
 * Team. An invite deleted since the claim gives no spaces.
 */
export async function completeInvite(token: string, userId: string) {
  const [invite] = await db
    .update(invites)
    .set({ usedBy: userId })
    .where(eq(invites.token, token))
    .returning({ spaceIds: invites.spaceIds })
  return invite ? invite.spaceIds : []
}
