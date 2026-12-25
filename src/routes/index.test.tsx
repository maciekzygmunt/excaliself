import { beforeEach, expect, test, vi } from "vitest"

type Loader = (ctx: { deps: { error?: string } }) => Promise<void>

const redirect = vi.fn((opts: unknown) => ({ isRedirect: true, opts }))

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { loader: Loader }) => ({ options }),
  redirect,
}))

vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    handler: (fn: (ctx: unknown) => unknown) => () => fn({}),
  }),
}))

vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => new Request("http://localhost:3000/"),
}))

const getSession = vi.fn()
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: (...args: unknown[]) => getSession(...args) } },
}))

beforeEach(() => {
  redirect.mockClear()
})

async function loadLoader() {
  const { Route } = await import("./index")
  return (Route as unknown as { options: { loader: Loader } }).options.loader
}

test("/ sends a signed-in visitor to /draw with a 302", async () => {
  const loader = await loadLoader()
  getSession.mockResolvedValueOnce({ user: { id: "u1" } })
  await expect(loader({ deps: {} })).rejects.toMatchObject({ isRedirect: true })
  expect(redirect).toHaveBeenCalledWith({ to: "/draw", statusCode: 302 })
})

test("/ sends a logged-out visitor to /login with a 302", async () => {
  const loader = await loadLoader()
  getSession.mockResolvedValueOnce(null)
  await expect(loader({ deps: {} })).rejects.toMatchObject({ isRedirect: true })
  expect(redirect).toHaveBeenCalledWith({
    to: "/login",
    search: {},
    statusCode: 302,
  })
})

// Better Auth sends a used or expired SSO return link to /?error=state_mismatch.
test("/ keeps a failed SSO sign-in's error for /login to explain", async () => {
  const loader = await loadLoader()
  getSession.mockResolvedValueOnce(null)
  await expect(
    loader({ deps: { error: "state_mismatch" } }),
  ).rejects.toMatchObject({ isRedirect: true })
  expect(redirect).toHaveBeenCalledWith({
    to: "/login",
    search: { error: "state_mismatch" },
    statusCode: 302,
  })
})
