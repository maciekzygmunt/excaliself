import { type BetterAuthOptions, betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { APIError, createAuthMiddleware, getOAuthState } from "better-auth/api"
import { tanstackStartCookies } from "better-auth/tanstack-start"
import { and, eq, inArray, lt, ne, notExists, or } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { db } from "@/db"
import * as schema from "@/db/schema"
import { env } from "@/env"
import {
  mayJoinWithSso,
  socialProviders,
  ssoOnly,
  ssoPlugins,
} from "@/features/auth/sso"
import { rooms } from "@/features/collab/room-registry"
import { evictSessions, evictUser } from "@/features/collab/room-session"
import { lockFolderTree } from "@/features/folders/tree-lock"
import { claimInvite, completeInvite } from "@/features/invites/claim"
import { inviteSpaces } from "@/features/invites/invite-spaces"
import { listUpdates } from "@/features/list-updates/hub"
import { SPACES_CHANGED } from "@/features/list-updates/protocol"

type DynamicBaseURL = Exclude<NonNullable<BetterAuthOptions["baseURL"]>, string>

// Each PR preview has its own host (42.draw.example.com), so its base URL
// comes from each request, limited to PREVIEW_HOSTS. A fixed one would also
// let a production BASE_URL copied into the preview take effect. Localhost
// covers `pnpm dev:preview`.
const previewBaseURL: DynamicBaseURL = {
  allowedHosts: [
    ...env.PREVIEW_HOSTS,
    "localhost",
    "localhost:*",
    "127.0.0.1",
    "127.0.0.1:*",
  ],
  protocol: "auto",
}

// The invite an SSO sign-in began from (/invite). The client sends it, so it
// counts for nothing until claimInvite accepts it.
async function ssoInviteToken() {
  const token = (await getOAuthState())?.inviteToken
  return typeof token === "string" ? token : null
}

async function hasUsers() {
  const rows = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .limit(1)
  return rows.length > 0
}

// With SSO_ONLY, the first person to sign in sets up the instance. Comparing
// join times, not counting, means two racing first sign-ins can't both lose.
// The admin check keeps a wrong clock from promoting anyone later.
async function promoteFirstUser(userId: string) {
  const other = alias(schema.users, "other")
  await db
    .update(schema.users)
    .set({ role: "admin" })
    .where(
      and(
        eq(schema.users.id, userId),
        notExists(
          db
            .select({ id: other.id })
            .from(other)
            .where(
              and(
                ne(other.id, schema.users.id),
                or(
                  eq(other.role, "admin"),
                  lt(other.createdAt, schema.users.createdAt),
                ),
              ),
            ),
        ),
      ),
    )
}

export const auth = betterAuth({
  // Public origin when behind a reverse proxy; better-auth infers from the
  // request when unset.
  baseURL: env.PREVIEW_MODE ? previewBaseURL : env.BASE_URL,
  // Sign-in also works from these pages. Each origin keeps its own cookie.
  trustedOrigins: env.TRUSTED_ORIGINS,
  // Read from env.ts, which gives preview a default.
  secret: env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.users,
      session: schema.sessions,
      account: schema.accounts,
      verification: schema.verifications,
    },
  }),
  emailAndPassword: {
    // Off also refuses sign-ups and sign-ins through auth.api.
    enabled: !ssoOnly,
  },
  socialProviders,
  // SSO is redirect-only. The first three hand a session holder the IdP's
  // tokens, which outlive revoking that session. /update-user would let a
  // member set any `image` for every viewer's browser to load; the app
  // changes names through its own server fn.
  disabledPaths: [
    "/get-access-token",
    "/refresh-token",
    "/account-info",
    "/update-user",
  ],
  account: {
    accountLinking: {
      // Password members never verify their email (no SMTP). The provider's
      // verified email proves the match instead.
      requireLocalEmailVerified: false,
      // Entra seldom sends email_verified. One tenant, whose admin sets
      // the emails, makes them safe to match.
      trustedProviders: ["microsoft"],
    },
  },
  databaseHooks: {
    account: {
      create: {
        // A new SSO link proves who owns the email now. Older ways in did
        // not: an invitee could type a colleague's address, or a member could
        // change to it with an SSO link kept. So linking SSO ends the
        // password, other SSO links, all sessions, access tokens and OAuth
        // apps, before the SSO session is made. An admin reset link gives a
        // password back.
        // After the insert: a failed insert keeps the old login, and of two
        // links racing to one account, the later cleanup removes the other.
        after: async (account, ctx) => {
          if (account.providerId === "credential" || !ctx) return
          const { internalAdapter } = ctx.context
          const others = (
            await internalAdapter.findAccounts(account.userId)
          ).filter((row) => row.id !== account.id)
          if (others.length === 0) return
          for (const row of others) await internalAdapter.deleteAccount(row.id)
          await internalAdapter.deleteUserSessions(account.userId)
          await db
            .delete(schema.accessTokens)
            .where(eq(schema.accessTokens.userId, account.userId))
          await db
            .delete(schema.oauthGrants)
            .where(eq(schema.oauthGrants.userId, account.userId))
          // Open sockets checked the session only when they joined.
          listUpdates.hangUp(({ userId }) => userId === account.userId)
          await evictUser(rooms, account.userId)
        },
      },
    },
    user: {
      create: {
        // A new member joins Team (setup, plain invites, SSO), or only the
        // spaces their invite names that still exist.
        after: async (user) => {
          // A second member makes Team show for the first.
          listUpdates.notify(SPACES_CHANGED)
          if (ssoOnly) await promoteFirstUser(user.id)
          const token = await ssoInviteToken()
          const invite = token
            ? await completeInvite(token, user.id)
            : inviteSpaces.getStore()
          const permission = invite?.permission ?? "edit"
          const named = invite?.spaceIds
          if (!named) {
            await db
              .insert(schema.spaceMembers)
              .values({
                spaceId: schema.TEAM_SPACE,
                userId: user.id,
                permission,
              })
              .onConflictDoNothing()
            return
          }
          // deleteSpace holds this lock alone, so no space goes mid-join.
          await db.transaction(async (tx) => {
            await lockFolderTree(tx, "place", user.id, named)
            const live = await tx
              .select({ id: schema.spaces.id })
              .from(schema.spaces)
              .where(inArray(schema.spaces.id, named))
            if (live.length > 0)
              await tx
                .insert(schema.spaceMembers)
                .values(
                  live.map(({ id }) => ({
                    spaceId: id,
                    userId: user.id,
                    permission,
                  })),
                )
                .onConflictDoNothing()
          })
        },
      },
      update: {
        // SSO sign-in overrides the user with the IdP's profile (see sso.ts),
        // only to refresh the photo. Name and email stay the member's own.
        // Better Auth merges a returned `data`, so drop the keys in place.
        // No photo from the IdP clears the old one.
        before: async (user, ctx) => {
          if (!ctx?.path.includes("/callback/") || !("image" in user)) return
          for (const key of Object.keys(user))
            if (key !== "image") delete user[key as keyof typeof user]
          user.image ??= null
        },
      },
    },
    session: {
      delete: {
        // Every session Better Auth deletes: sign-out, revoke, password
        // change. Open sockets checked the session only when they joined.
        after: async (session) => {
          listUpdates.hangUp(({ sessionId }) => sessionId === session.id)
          await evictSessions(rooms, new Set([session.id]))
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Registration is invite-only. Accounts are created server-side via
      // registerWithInvite/setupAdmin, which call auth.api.signUpEmail
      // directly (no ctx.request). Block the public HTTP endpoint, which
      // would otherwise let anyone self-register past the invite check.
      if (ctx.path === "/sign-up/email" && ctx.request) {
        throw new APIError("FORBIDDEN", {
          message: "Sign-up is invite-only",
        })
      }
      // The app signs in with the redirect flow only. The ID token branch
      // lets generic OIDC take the identity from a caller's access token.
      if (
        (ctx.path === "/sign-in/social" || ctx.path === "/link-social") &&
        ctx.body?.idToken
      ) {
        throw new APIError("FORBIDDEN", {
          message: "ID token sign-in is disabled",
        })
      }
    }),
  },
  // Per IP and path. An office shares one IP, and Better Auth's default of 3
  // per 10 s refused most of it. Each allowed request restarts the window, so
  // a refusal lasts at most a minute. Starting SSO checks no secret.
  rateLimit: {
    customRules: {
      "/sign-in/email": { window: 60, max: 60 },
      "/sign-in/social": { window: 60, max: 120 },
    },
  },
  // No cookie cache: every request reads the session row, so a deleted or
  // signed-out member loses access at once.
  user: {
    // Every new account and SSO link passes here. Email sign-ups come only
    // from the invite and setup server functions (see the hook above). Any
    // other new account comes from SSO and needs an invite, or must pass the
    // domain rule. With SSO_ONLY the very first one is the admin's.
    validateUserInfo: async ({ user, source }, ctx) => {
      // /link-social checks the email from when the link began. Check the
      // current one too, or a link begun before an email change would join
      // the caller's identity to an address they do not own.
      if (source.action === "link-account") {
        const owner =
          user.id && (await ctx.context.internalAdapter.findUserById(user.id))
        if (!owner || owner.email !== user.email?.toLowerCase())
          return { error: "email_does_not_match" }
        return
      }
      if (source.action !== "create-user" || source.method === "email-password")
        return
      // Claimed even when the domain rule would pass: the invite says which
      // spaces to join. If the insert then fails, the invite stays used and
      // the admin makes a new one: no hook here sees that failure.
      const token = await ssoInviteToken()
      if (token) {
        if (!(await claimInvite(token))) return { error: "signup_not_allowed" }
        return
      }
      if (ssoOnly && !(await hasUsers())) return
      const allowed =
        user.email &&
        mayJoinWithSso(
          user.email,
          source.oauth?.providerId ?? "",
          source.oauth?.profile,
          env.SSO_ALLOWED_DOMAINS,
        )
      if (!allowed) return { error: "signup_not_allowed" }
    },
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "user",
        input: false,
        returned: true,
      },
    },
  },
  advanced: {
    // Preview sits behind Coolify's proxy, whose x-forwarded-proto makes the
    // derived scheme https. allowedHosts bounds a forged x-forwarded-host.
    trustedProxyHeaders: env.PREVIEW_MODE,
    // Browsers drop Secure cookies on plain HTTP, so an http:// extra origin
    // (a NAS on the LAN) turns the flag off. Unset: Better Auth's default.
    useSecureCookies: env.TRUSTED_ORIGINS.some((origin) =>
      origin.startsWith("http:"),
    )
      ? false
      : undefined,
  },
  plugins: [...ssoPlugins, tanstackStartCookies()],
})
