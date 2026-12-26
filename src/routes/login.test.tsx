import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { SignInOptions } from "@/features/auth/server"

let search: { redirect?: string; error?: string } = {}
let signInOptions: SignInOptions

const noOptions: SignInOptions = {
  previewMode: false,
  ssoProviders: [],
  ssoOnly: false,
  ssoAllowedDomains: [],
}

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: React.ComponentType }) => ({
    options,
    useLoaderData: () => signInOptions,
  }),
  useSearch: () => search,
}))

const signInEmail = vi.fn()
const signInSocial = vi.fn()

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    signIn: {
      email: (...args: unknown[]) => signInEmail(...args),
      social: (...args: unknown[]) => signInSocial(...args),
    },
  },
}))

vi.mock("@/middleware/setup", () => ({
  setupMiddleware: {},
}))

vi.mock("@/features/auth/server", () => ({
  getSignInOptions: vi.fn(),
}))

// Auto-cleanup needs vitest globals, which this repo leaves off.
afterEach(cleanup)

beforeEach(() => {
  // jsdom does not implement navigation.
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { href: "" },
  })
  signInEmail.mockClear()
  signInSocial.mockReset()
  search = {}
  signInOptions = noOptions
})

async function renderLogin() {
  const { Route } = await import("./login")
  const LoginPage = (
    Route as unknown as { options: { component: React.ComponentType } }
  ).options.component
  return render(<LoginPage />)
}

async function signIn() {
  fireEvent.change(screen.getByLabelText(/email/i), {
    target: { value: "user@example.com" },
  })
  fireEvent.change(screen.getByLabelText(/^password$/i), {
    target: { value: "hunter22" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  await screen.findByRole("button", { name: "Sign in" })
}

test("login is email + password + Sign in — nothing else", async () => {
  await renderLogin()
  expect(screen.getByLabelText(/email/i)).toBeDefined()
  expect(screen.getByLabelText(/^password$/i)).toBeDefined()
  expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined()
  // No remember-me, self-serve reset, or SSO unless configured.
  expect(screen.queryByRole("checkbox")).toBeNull()
  expect(screen.queryByText(/remember me/i)).toBeNull()
  expect(screen.queryByRole("link")).toBeNull()
})

test("revealing and hiding the password keeps its value without submitting", async () => {
  await renderLogin()
  const password = screen.getByLabelText<HTMLInputElement>("Password")
  fireEvent.change(password, { target: { value: "private" } })
  expect(password.type).toBe("password")
  fireEvent.click(screen.getByRole("button", { name: "Show password" }))
  expect(password.type).toBe("text")
  fireEvent.click(screen.getByRole("button", { name: "Hide password" }))
  expect(password.type).toBe("password")
  expect(password.value).toBe("private")
  expect(signInEmail).not.toHaveBeenCalled()
})

test("microcopy explains invite-only registration and admin-managed resets", async () => {
  await renderLogin()
  expect(
    screen.getByText("Registration is invite-only on this instance"),
  ).toBeDefined()
  expect(
    screen.getByText("Forgot your password? Ask your admin to reset it."),
  ).toBeDefined()
})

test("signing in without a redirect param lands on /draw", async () => {
  signInEmail.mockResolvedValueOnce({ error: null })
  await renderLogin()
  await signIn()
  expect(window.location.href).toBe("/draw")
})

test("signing in with a ?redirect param lands on that path", async () => {
  search = { redirect: "/draw/abc123?tab=export" }
  signInEmail.mockResolvedValueOnce({ error: null })
  await renderLogin()
  await signIn()
  expect(window.location.href).toBe("/draw/abc123?tab=export")
})

test("a cross-origin ?redirect is ignored in favor of /draw", async () => {
  search = { redirect: "https://evil.example/phish" }
  signInEmail.mockResolvedValueOnce({ error: null })
  await renderLogin()
  await signIn()
  expect(window.location.href).toBe("/draw")
})

test("a PR preview offers one-click sign-in links", async () => {
  signInOptions = { ...noOptions, previewMode: true }
  await renderLogin()
  expect(
    screen
      .getByRole("link", { name: "Sign in as a new test account" })
      .getAttribute("href"),
  ).toBe("/preview/login?account=new")
  expect(
    screen
      .getByRole("link", { name: "Sign in as admin@example.com" })
      .getAttribute("href"),
  ).toBe("/preview/login")
})

test("the preview links keep the ?redirect param", async () => {
  signInOptions = { ...noOptions, previewMode: true }
  search = { redirect: "/draw/abc123" }
  await renderLogin()
  expect(
    screen
      .getByRole("link", { name: "Sign in as a new test account" })
      .getAttribute("href"),
  ).toBe("/preview/login?account=new&redirect=%2Fdraw%2Fabc123")
})

test("configured SSO providers start sign-in and keep the ?redirect param", async () => {
  signInOptions = {
    ...noOptions,
    ssoProviders: [
      { id: "google", name: "Google" },
      { id: "oidc", name: "Authentik" },
    ],
  }
  search = { redirect: "/draw/abc123" }
  signInSocial.mockResolvedValueOnce({ error: null })
  await renderLogin()
  expect(screen.getByRole("button", { name: "Continue with Google" }))
  fireEvent.click(
    screen.getByRole("button", { name: "Continue with Authentik" }),
  )
  expect(signInSocial).toHaveBeenCalledWith({
    provider: "oidc",
    callbackURL: "/draw/abc123",
    errorCallbackURL: "/login?redirect=%2Fdraw%2Fabc123",
  })
})

test("allowed SSO domains replace the invite-only note", async () => {
  signInOptions = {
    ...noOptions,
    ssoProviders: [{ id: "google", name: "Google" }],
    ssoAllowedDomains: ["acme.com"],
  }
  await renderLogin()
  expect(
    screen.getByText(
      "New here? Continue with your acme.com account, or ask for an invite.",
    ),
  ).toBeDefined()
})

test("a refused password says so by the form until the next try", async () => {
  const refused = {
    error: {
      code: "INVALID_EMAIL_OR_PASSWORD",
      message: "Invalid",
      status: 401,
    },
  }
  signInEmail.mockResolvedValueOnce(refused)
  const { container } = await renderLogin()
  await signIn()
  const first = await screen.findByRole("alert")
  expect(first.textContent).toBe("Incorrect email or password")
  expect(container.querySelector("form")?.contains(first)).toBe(true)

  // Gone while the next try runs, so a repeat is a new alert to read out.
  let answer = (_result: typeof refused) => {}
  signInEmail.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve
    }),
  )
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  await screen.findByRole("button", { name: "Signing in..." })
  expect(screen.queryByRole("alert")).toBeNull()
  answer(refused)
  expect(await screen.findByRole("alert")).not.toBe(first)
})

test("an SSO sign-in that can't start replaces the last SSO error", async () => {
  signInOptions = {
    ...noOptions,
    ssoProviders: [{ id: "oidc", name: "Authentik" }],
  }
  search = { error: "state_mismatch" }
  signInSocial.mockResolvedValueOnce({ error: { code: "PROVIDER_NOT_FOUND" } })
  await renderLogin()
  expect(screen.getByRole("alert").textContent).toContain("no longer valid")
  fireEvent.click(
    screen.getByRole("button", { name: "Continue with Authentik" }),
  )
  expect(screen.queryByRole("alert")).toBeNull()
  expect((await screen.findByRole("alert")).textContent).toBe(
    "The sign-in service can't be reached right now. Try again in a moment.",
  )
})

test("a server that can't be reached says so, and both ways in stay usable", async () => {
  signInOptions = {
    ...noOptions,
    ssoProviders: [{ id: "oidc", name: "Authentik" }],
  }
  const unreachable = /^Can't reach the server/
  signInEmail.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  signInSocial.mockRejectedValueOnce(new TypeError("Failed to fetch"))
  const { container } = await renderLogin()
  await signIn()
  const form = container.querySelector("form") as HTMLFormElement
  expect(await within(form).findByText(unreachable)).toBeDefined()

  fireEvent.click(
    screen.getByRole("button", { name: "Continue with Authentik" }),
  )
  await waitFor(() => expect(screen.getAllByText(unreachable)).toHaveLength(2))
  expect(
    screen.getByRole<HTMLButtonElement>("button", {
      name: "Continue with Authentik",
    }).disabled,
  ).toBe(false)
})

test("a refused SSO sign-in explains itself", async () => {
  search = { error: "signup_not_allowed" }
  await renderLogin()
  expect(screen.getByRole("alert").textContent).toBe(
    "There is no account for this email. Ask your admin for an invite.",
  )
})

test("a used or expired SSO return link explains itself", async () => {
  search = { error: "state_mismatch" }
  await renderLogin()
  expect(screen.getByRole("alert").textContent).toBe(
    "This sign-in link is no longer valid. Try again.",
  )
})

test("with SSO, everyone sees that a password may no longer work", async () => {
  const hint = /Your password may no longer work/
  await renderLogin()
  expect(screen.queryByText(hint)).toBeNull()
  cleanup()
  signInOptions = {
    ...noOptions,
    ssoProviders: [{ id: "oidc", name: "Authentik" }],
  }
  await renderLogin()
  expect(screen.getByText(hint)).toBeDefined()
})

test("SSO_ONLY leaves only the provider buttons", async () => {
  signInOptions = {
    ...noOptions,
    ssoProviders: [{ id: "oidc", name: "Authentik" }],
    ssoOnly: true,
  }
  search = { error: "account_not_linked" }
  await renderLogin()
  expect(
    screen.getAllByRole("button").map((button) => button.textContent),
  ).toEqual(["Continue with Authentik"])
  expect(screen.queryByLabelText(/password/i)).toBeNull()
  // Nothing on the page may point at a password.
  expect(screen.queryByText(/password/i)).toBeNull()
  expect(screen.queryByText("or")).toBeNull()
})
