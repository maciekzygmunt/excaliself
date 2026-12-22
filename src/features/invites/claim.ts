import { and, eq, gt, isNull } from "drizzle-orm"
import { db } from "@/db"
import { invites } from "@/db/schema"
import type { InviteGrant } from "./invite-spaces"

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
    .returning({
      id: invites.id,
      spaceIds: invites.spaceIds,
      permission: invites.permission,
    })
  return invite
}

/**
 * Records who used a claimed invite, and returns what it gives them. An
 * invite deleted since the claim gives no spaces.
 */
export async function completeInvite(
  token: string,
  userId: string,
): Promise<InviteGrant> {
  const [invite] = await db
    .update(invites)
    .set({ usedBy: userId })
    .where(eq(invites.token, token))
    .returning({ spaceIds: invites.spaceIds, permission: invites.permission })
  return invite ?? { spaceIds: [], permission: "edit" }
}
