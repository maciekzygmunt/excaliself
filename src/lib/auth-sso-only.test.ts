// @vitest-environment node
import { eq, ne } from "drizzle-orm"
import { beforeEach, expect, test, vi } from "vitest"
import {
  accounts,
  drawings,
  folders,
  invites,
  spaceMembers,
  spaces,
  users,
} from "@/db/schema"

// SSO_ONLY=true over the real better-auth and the real migrations.
vi.mock("@/env", () => ({
  env: {
    BASE_URL: "http://127.0.0.1:3000",
    PREVIEW_HOSTS: [],
    TRUSTED_ORIGINS: [],
    SSO_ALLOWED_DOMAINS: ["acme.com"],
    SSO_ONLY: true,
    OIDC_ISSUER: "http://idp.test",
    OIDC_CLIENT_ID: "client",
    OIDC_CLIENT_SECRET: "secret",
    OIDC_NAME: "SSO",
  },
}))
vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-00")
vi.mock("@/features/collab/room-registry", async () => {
  const { createRoomRegistry } = await import("@/features/collab/room-session")
  return {
    rooms: createRoomRegistry(
      async () => ({
        elements: [],
        access: null,
        readable: true,
        saveState: { envelope: {}, fileIds: null, sweptAt: 0 },
      }),
      async () => {},
    ),
  }
})
vi.mock("@/db", async () => {
  const { createPreviewDb } = await import("@/db/preview")
  return { db: await createPreviewDb() }
})
// An OIDC provider with no network: each callback gets the profile set here.
const idp = vi.hoisted(() => ({
  profile: { id: "", email: "", emailVerified: true, name: "" },
}))
vi.mock("@/features/auth/sso", async (importOriginal) => {
  const { genericOAuth } = await import("better-auth/plugins/generic-oauth")
  return {
    ...(await importOriginal<typeof import("@/features/auth/sso")>()),
    ssoPlugins: [
      genericOAuth({
        config: [
          {
            providerId: "oidc",
            clientId: "client",
            clientSecret: "secret",
            authorizationUrl: "http://idp.test/authorize",
            getToken: async () => ({ accessToken: "token" }),
            getUserInfo: async () => idp.profile,
          },
        ],
      }),
    ],
  }
})

const { db } = await import("@/db")
const { demoAdmin } = await import("@/db/demo-content")
const { auth } = await import("./auth")

const origin = "http://127.0.0.1:3000"
const post = (path: string, body: unknown) =>
  auth.handler(
    new Request(`${origin}/api/auth${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  )

/** Signs in through the provider. Returns where the browser lands. */
async function signInWithSso(email: string, inviteToken?: string) {
  const start = await post("/sign-in/social", {
    provider: "oidc",
    callbackURL: "/",
    errorCallbackURL: "/login",
    ...(inviteToken && { additionalData: { inviteToken } }),
  })
  const { url } = (await start.json()) as { url: string }
  const state = new URL(url).searchParams.get("state")
  const cookie = start.headers
    .getSetCookie()
    .map((setCookie) => setCookie.split(";")[0])
    .join("; ")
  idp.profile = { id: `sub-${email}`, email, emailVerified: true, name: "" }
  const callback = await auth.handler(
    new Request(`${origin}/api/auth/callback/oidc?code=c&state=${state}`, {
      headers: { cookie },
    }),
  )
  return callback.headers.get("location")
}

const userOf = async (email: string) =>
  (await db.select().from(users).where(eq(users.email, email)))[0]

const spacesOf = async (email: string) => {
  const { id } = await userOf(email)
  const rows = await db
    .select({ spaceId: spaceMembers.spaceId })
    .from(spaceMembers)
    .where(eq(spaceMembers.userId, id))
  return rows.map((row) => row.spaceId)
}

async function issueInvite(token: string, spaceIds: string[] | null = null) {
  await db.insert(invites).values({
    id: token,
    token,
    invitedBy: demoAdmin.id,
    spaceIds,
    expiresAt: new Date(Date.now() + 60_000),
  })
}

beforeEach(async () => {
  await db.delete(users).where(ne(users.id, demoAdmin.id))
})

test("the right password signs nobody in", async () => {
  const { email, password } = demoAdmin
  const res = await post("/sign-in/email", { email, password })
  expect(res.ok).toBe(false)
  expect(res.headers.getSetCookie()).toEqual([])
  await expect(
    auth.api.signInEmail({ body: { email, password } }),
  ).rejects.toThrow()
})

test("no password account can be made", async () => {
  await expect(
    auth.api.signUpEmail({
      body: { email: "new@acme.com", password: "password-123", name: "" },
    }),
  ).rejects.toThrow()
  expect(await userOf("new@acme.com")).toBeUndefined()
})

test("an allowed domain joins as a member, others are refused", async () => {
  expect(await signInWithSso("anna@acme.com")).toBe("/")
  expect((await userOf("anna@acme.com")).role).toBe("user")

  expect(await signInWithSso("bob@other.test")).toContain(
    "error=signup_not_allowed",
  )
  expect(await userOf("bob@other.test")).toBeUndefined()
})

test("an invite lets one outside email in, to the spaces it names", async () => {
  await db.insert(spaces).values({ id: "client", name: "Client" })
  await issueInvite("token-client", ["client"])

  expect(await signInWithSso("bob@other.test", "token-client")).toBe("/")
  expect(await spacesOf("bob@other.test")).toEqual(["client"])
  const [invite] = await db
    .select()
    .from(invites)
    .where(eq(invites.id, "token-client"))
  expect(invite.usedBy).toBe((await userOf("bob@other.test")).id)

  expect(await signInWithSso("eve@other.test", "token-client")).toContain(
    "error=signup_not_allowed",
  )
  expect(await userOf("eve@other.test")).toBeUndefined()
})

test("an existing member does not use up the invite", async () => {
  await issueInvite("token-kept")
  await signInWithSso("anna@acme.com")
  expect(await signInWithSso("anna@acme.com", "token-kept")).toBe("/")
  const [invite] = await db
    .select()
    .from(invites)
    .where(eq(invites.id, "token-kept"))
  expect(invite.usedAt).toBeNull()
})

test("an existing password member moves to SSO and keeps their role", async () => {
  expect(await signInWithSso(demoAdmin.email)).toBe("/")
  const rows = await db
    .select({ providerId: accounts.providerId })
    .from(accounts)
    .where(eq(accounts.userId, demoAdmin.id))
  expect(rows).toEqual([{ providerId: "oidc" }])
  expect((await userOf(demoAdmin.email)).role).toBe("admin")
})

test("a clock set back does not make a new member admin", async () => {
  vi.useFakeTimers({ now: new Date("2001-01-01"), toFake: ["Date"] })
  try {
    await signInWithSso("anna@acme.com")
  } finally {
    vi.useRealTimers()
  }
  expect((await userOf("anna@acme.com")).role).toBe("user")
})

// Last: it removes the seeded admin.
test("on a fresh instance the first sign-in is the admin, the next a member", async () => {
  await db.delete(drawings)
  await db.delete(folders)
  await db.delete(users)
  // Outside SSO_ALLOWED_DOMAINS, as the rule is for members.
  expect(await signInWithSso("root@other.test")).toBe("/")
  expect((await userOf("root@other.test")).role).toBe("admin")
  expect(await spacesOf("root@other.test")).toEqual(["team"])

  expect(await signInWithSso("anna@acme.com")).toBe("/")
  expect((await userOf("anna@acme.com")).role).toBe("user")
  expect(await signInWithSso("bob@other.test")).toContain(
    "error=signup_not_allowed",
  )
})
