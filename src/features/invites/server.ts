"use server"

import { randomBytes, randomUUID } from "node:crypto"
import { createServerFn } from "@tanstack/react-start"
import { getRequestHeaders } from "@tanstack/react-start/server"
import { and, asc, desc, eq, gt, inArray, isNull } from "drizzle-orm"
import z from "zod"
import { db } from "@/db"
import { invites, spaces, users } from "@/db/schema"
import { userDisplayName } from "@/features/account/display-name"
import { translateAuthError } from "@/features/auth/api-error"
import { registerFieldsSchema } from "@/features/auth/schema"
import { auth } from "@/lib/auth"
import { adminMiddleware } from "@/middleware/admin"
import { m } from "@/paraglide/messages"
import { claimInvite, usableInvite } from "./claim"
import { inviteSpaces } from "./invite-spaces"
import { MAX_INVITE_LABEL, MAX_INVITES, parseInviteLabels } from "./labels"

/**
 * Public (pre-auth) check of an invite token. Returns only what the invite
 * page needs — the inviter's name for the personalized headline — never the
 * invite row itself.
 */
export const validateInvite = createServerFn({ method: "GET" })
  .validator(z.string())
  .handler(async ({ data: token }) => {
    const [invite] = await db
      .select({ inviterName: users.name, inviterEmail: users.email })
      .from(invites)
      .leftJoin(users, eq(invites.invitedBy, users.id))
      .where(usableInvite(token))
    if (!invite) return null
    // Same fallback rule as everywhere: display name, else email prefix.
    // Null only when the inviter no longer exists.
    return {
      inviterName: invite.inviterEmail
        ? userDisplayName({
            name: invite.inviterName,
            email: invite.inviterEmail,
          })
        : null,
    }
  })

export const registerWithInvite = createServerFn({ method: "POST" })
  .validator(registerFieldsSchema.extend({ token: z.string().min(1) }))
  .handler(async ({ data }) => {
    const invite = await claimInvite(data.token)
    if (!invite) {
      throw new Error(m.auth_invite_error_invalid_link())
    }

    // signUpEmail also signs the new member in: better-auth creates a session
    // (autoSignIn default) and the tanstackStartCookies plugin copies its
    // set-cookie onto this server function's response, so the browser is
    // authenticated when this call returns.
    const signUp = () =>
      auth.api.signUpEmail({
        // Preview derives its base URL from the request.
        headers: getRequestHeaders(),
        body: {
          email: data.email,
          password: data.password,
          // Display names are only ever set in Settings; "" means unset and
          // the email-prefix fallback covers it (spec §5.12).
          name: "",
        },
      })
    // A space invite's member joins only its spaces, never Team.
    const result = await inviteSpaces
      .run(invite, signUp)
      .catch(async (error: unknown) => {
        // No account was made (e.g. the email is taken): free the invite.
        await db
          .update(invites)
          .set({ usedAt: null })
          .where(eq(invites.id, invite.id))
        throw translateAuthError(error, m.auth_invite_failed())
      })

    if (!result.user || !result.token) {
      throw new Error(m.auth_invite_failed())
    }
    await db
      .update(invites)
      .set({ usedBy: result.user.id })
      .where(eq(invites.id, invite.id))
  })

/**
 * One link per line of `people`, all or none. No lines: one link without a
 * name. `spaceIds` null: the invitees join Team, like any new member.
 */
export const createInvites = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(
    z.object({
      people: z
        .string()
        .transform(parseInviteLabels)
        .pipe(z.array(z.string().max(MAX_INVITE_LABEL)).max(MAX_INVITES)),
      spaceIds: z.array(z.string()).min(1).nullable(),
      permission: z.enum(["edit", "view"]),
    }),
  )
  .handler(async ({ data, context }) => {
    const { people, spaceIds, permission } = data
    if (spaceIds) {
      const found = await db
        .select({ id: spaces.id })
        .from(spaces)
        .where(inArray(spaces.id, spaceIds))
      if (found.length !== new Set(spaceIds).size)
        throw new Error("Space not found")
    }
    const createdAt = new Date()
    const expiresAt = new Date(createdAt.getTime() + 7 * 24 * 60 * 60 * 1000) // 7 days
    const labels = people.length > 0 ? people : [null]
    // Sorted ids keep the pasted order: links made together share a createdAt.
    const ids = labels.map(() => randomUUID()).sort()

    return db
      .insert(invites)
      .values(
        labels.map((label, index) => ({
          id: ids[index],
          token: randomBytes(32).toString("hex"),
          invitedBy: context.session.user.id,
          expiresAt,
          spaceIds,
          permission,
          label,
          createdAt,
        })),
      )
      .returning({ token: invites.token })
  })

/** Newest first. Links made together stay together, in the pasted order. */
export const getPendingInvites = createServerFn({ method: "GET" })
  .middleware([adminMiddleware])
  .handler(async () =>
    db
      .select()
      .from(invites)
      .where(and(isNull(invites.usedAt), gt(invites.expiresAt, new Date())))
      .orderBy(desc(invites.createdAt), asc(invites.id)),
  )

export const deleteInvite = createServerFn({ method: "POST" })
  .middleware([adminMiddleware])
  .validator(z.string())
  .handler(async ({ data: id }) => {
    await db.delete(invites).where(eq(invites.id, id))
  })
