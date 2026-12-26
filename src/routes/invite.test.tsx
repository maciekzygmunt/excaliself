import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest"

const { navigateMock, loaderState } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
  loaderState: {
    data: null as unknown,
  },
}))

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: React.ComponentType }) => ({
    options,
    useSearch: () => ({ token: "tok-123" }),
    useLoaderData: () => loaderState.data,
  }),
  useNavigate: () => navigateMock,
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}))

vi.mock("@/features/auth/server", () => ({ getSignInOptions: vi.fn() }))
const signInSocial = vi.hoisted(() => vi.fn())
vi.mock("@/lib/auth-client", () => ({
  authClient: { signIn: { social: signInSocial } },
}))

vi.mock("@/features/invites/server", () => ({
  validateInvite: vi.fn(),
  registerWithInvite: vi.fn(),
}))

// Auto-cleanup needs vitest globals, which this repo leaves off.
afterEach(cleanup)
beforeEach(() => {
  navigateMock.mockReset()
})

async function renderInvite(
  invite: { inviterName: string | null } | null,
  signIn: object = { ssoOnly: false, ssoProviders: [] },
) {
  loaderState.data = { invite, signIn }
  const { Route } = await import("./invite")
  const InvitePage = (
    Route as unknown as { options: { component: React.ComponentType } }
  ).options.component
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <InvitePage />
    </QueryClientProvider>,
  )
}

test("valid invite personalizes the headline with the inviter's name", async () => {
  await renderInvite({ inviterName: "Maciek" })
  expect(
    screen.getByRole("heading", { name: "Maciek invited you" }),
  ).toBeDefined()
  expect(screen.getByText("Create your account")).toBeDefined()
  expect(screen.getByLabelText(/email/i)).toBeDefined()
  expect(screen.getByLabelText(/^password$/i)).toBeDefined()
  expect(screen.getByLabelText(/confirm password/i)).toBeDefined()
  expect(screen.getByRole("button", { name: "Create account" })).toBeDefined()
  // Credentials only — a display name is never collected at signup; it's
  // set later in Settings (spec §5.12).
  expect(screen.queryByLabelText(/^name$/i)).toBeNull()
})

test("headline falls back gracefully when the inviter is unavailable", async () => {
  await renderInvite({ inviterName: null })
  expect(screen.getByRole("heading", { name: "You're invited" })).toBeDefined()
  expect(screen.getByText("Create your account")).toBeDefined()
})

test("dead link explains itself and offers Go to sign in — no form", async () => {
  await renderInvite(null)
  expect(
    screen.getByText(
      "This invite link has expired or was already used. Ask the person who invited you for a new link.",
    ),
  ).toBeDefined()
  const goToSignIn = screen.getByRole("link", { name: "Go to sign in" })
  expect(goToSignIn.getAttribute("href")).toBe("/login")
  // The registration form must not render on a dead link.
  expect(screen.queryByLabelText(/email/i)).toBeNull()
  expect(screen.queryByRole("button", { name: "Create account" })).toBeNull()
})

test("successful registration lands on Home, not the login page", async () => {
  const { registerWithInvite } = await import("@/features/invites/server")
  vi.mocked(registerWithInvite).mockResolvedValue(undefined)

  await renderInvite({ inviterName: "Maciek" })
  fireEvent.change(screen.getByLabelText(/email/i), {
    target: { value: "new@example.com" },
  })
  fireEvent.change(screen.getByLabelText(/^password$/i), {
    target: { value: "password123" },
  })
  fireEvent.change(screen.getByLabelText(/confirm password/i), {
    target: { value: "password123" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Create account" }))

  await waitFor(() => {
    expect(registerWithInvite).toHaveBeenCalledWith(
      {
        data: {
          token: "tok-123",
          email: "new@example.com",
          password: "password123",
        },
      },
      // react-query passes its mutation context as a second argument.
      expect.anything(),
    )
  })
  await waitFor(() => {
    expect(navigateMock).toHaveBeenCalledWith({ to: "/" })
  })
  expect(navigateMock).not.toHaveBeenCalledWith({ to: "/login" })
})

test("a refused registration says why by the form", async () => {
  const { registerWithInvite } = await import("@/features/invites/server")
  vi.mocked(registerWithInvite).mockRejectedValueOnce(
    new Error("An account with this email already exists"),
  )
  await renderInvite({ inviterName: "Maciek" })
  for (const [label, value] of [
    [/email/i, "ada@example.com"],
    [/^password$/i, "password123"],
    [/confirm password/i, "password123"],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  fireEvent.click(screen.getByRole("button", { name: "Create account" }))
  expect((await screen.findByRole("alert")).textContent).toBe(
    "An account with this email already exists",
  )
})

test("offline, registration says so at once", async () => {
  onlineManager.setOnline(false)
  onTestFinished(() => onlineManager.setOnline(true))
  const { registerWithInvite } = await import("@/features/invites/server")
  vi.mocked(registerWithInvite).mockRejectedValueOnce(
    new TypeError("Failed to fetch"),
  )
  await renderInvite({ inviterName: "Maciek" })
  for (const [label, value] of [
    [/email/i, "ada@example.com"],
    [/^password$/i, "password123"],
    [/confirm password/i, "password123"],
  ] as const)
    fireEvent.change(screen.getByLabelText(label), { target: { value } })
  fireEvent.click(screen.getByRole("button", { name: "Create account" }))
  expect((await screen.findByRole("alert")).textContent).toMatch(
    /^Can't reach the server/,
  )
})

test("loader validates the token instead of redirecting", async () => {
  const { validateInvite } = await import("@/features/invites/server")
  vi.mocked(validateInvite).mockResolvedValue({ inviterName: "Maciek" })
  const { Route } = await import("./invite")
  const loader = (
    Route as unknown as {
      options: {
        loader: (ctx: {
          deps: { token: string }
        }) => Promise<{ invite: unknown }>
      }
    }
  ).options.loader

  // A present token is validated server-side.
  await expect(loader({ deps: { token: "tok-123" } })).resolves.toEqual({
    invite: { inviterName: "Maciek" },
  })

  // A missing token renders the dead-link state without a server call.
  vi.mocked(validateInvite).mockClear()
  await expect(loader({ deps: { token: "" } })).resolves.toEqual({
    invite: null,
  })
  expect(validateInvite).not.toHaveBeenCalled()
})

test("SSO_ONLY accepts the invite through the provider", async () => {
  signInSocial.mockResolvedValueOnce({ error: null })
  await renderInvite(
    { inviterName: "Maciek" },
    { ssoOnly: true, ssoProviders: [{ id: "oidc", name: "Authentik" }] },
  )
  expect(screen.queryByLabelText(/password/i)).toBeNull()
  fireEvent.click(
    screen.getByRole("button", { name: "Continue with Authentik" }),
  )
  expect(signInSocial).toHaveBeenCalledWith({
    provider: "oidc",
    callbackURL: "/",
    errorCallbackURL: "/invite?token=tok-123",
    additionalData: { inviteToken: "tok-123" },
  })
})

test("a provider accepts the invite, next to the password form", async () => {
  signInSocial.mockResolvedValueOnce({ error: null })
  await renderInvite(
    { inviterName: "Maciek" },
    { ssoOnly: false, ssoProviders: [{ id: "oidc", name: "Authentik" }] },
  )
  expect(screen.getByRole("button", { name: "Create account" })).toBeDefined()
  fireEvent.click(
    screen.getByRole("button", { name: "Continue with Authentik" }),
  )
  expect(signInSocial).toHaveBeenCalledWith(
    expect.objectContaining({ additionalData: { inviteToken: "tok-123" } }),
  )
})
