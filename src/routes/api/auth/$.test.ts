// @vitest-environment node
import { expect, test, vi } from "vitest"

// better-auth turns its limiter on only in production, read at import.
vi.hoisted(() => {
  process.env.NODE_ENV = "production"
})
vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory")
  return {
    drizzleAdapter: () =>
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
  }
})
vi.mock("@/db", () => ({ db: {} }))
vi.mock("@/env", () => ({
  env: {
    BASE_URL: "http://127.0.0.1:3000",
    PREVIEW_HOSTS: [],
    TRUSTED_ORIGINS: [],
  },
}))
vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-00")

const { authHandler } = await import("./$")

/** A POST as srvx hands it over: `ip` is the socket peer. */
const post = (path: string, peer: string, forwardedFor?: string) =>
  authHandler(
    Object.assign(
      new Request(`http://127.0.0.1:3000/api/auth${path}`, {
        method: "POST",
        headers: {
          origin: "http://127.0.0.1:3000",
          "content-type": "application/json",
          ...(forwardedFor && { "x-forwarded-for": forwardedFor }),
        },
        // Counted, then refused as invalid before the slow password hash.
        body: JSON.stringify({ email: "invalid", password: "guess" }),
      }),
      { ip: peer },
    ),
  )

/** A password guess. */
const signIn = (peer: string, forwardedFor?: string) =>
  post("/sign-in/email", peer, forwardedFor)

const statuses = async (attempts: Array<() => Promise<Response>>) => {
  const result: number[] = []
  for (const attempt of attempts) result.push((await attempt()).status)
  return result
}

test("a public peer can't mint fresh sign-in budgets by rotating X-Forwarded-For", async () => {
  const guesses = Array.from(
    { length: 61 },
    (_, n) => () => signIn("203.0.113.10", `198.51.100.${n}`),
  )

  expect((await statuses(guesses)).at(-1)).toBe(429)
})

test("public peers that send no X-Forwarded-For don't share one budget", async () => {
  const flood = Array.from({ length: 61 }, () => () => signIn("203.0.113.20"))
  expect((await statuses(flood)).at(-1)).toBe(429)

  expect((await signIn("203.0.113.21")).status).not.toBe(429)
})

test.each([
  ["/sign-in/email", 60],
  ["/sign-in/social", 120],
  // Better Auth's default, which the sign-in rules must not loosen.
  ["/sign-up/email", 3],
  ["/change-password", 3],
  ["/change-email", 3],
])("one IP gets %s %i times, then 429", async (path, max) => {
  const attempts = Array.from(
    { length: max + 1 },
    () => () => post(path, "203.0.113.30"),
  )
  const result = await statuses(attempts)

  expect(result.indexOf(429)).toBe(max)
})
