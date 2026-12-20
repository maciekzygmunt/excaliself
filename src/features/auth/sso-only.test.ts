// @vitest-environment node
import { afterEach, expect, test, vi } from "vitest"

const mocked = vi.hoisted(() => ({ env: {} as Record<string, unknown> }))
vi.mock("@/env", () => mocked)

afterEach(() => vi.resetModules())

const oidc = {
  OIDC_ISSUER: "http://idp.test",
  OIDC_CLIENT_ID: "client",
  OIDC_CLIENT_SECRET: "secret",
}

test("SSO_ONLY refuses to start without a provider", async () => {
  mocked.env = { SSO_ONLY: true }
  await expect(import("./sso")).rejects.toThrow(
    "SSO_ONLY=true needs a single sign-on provider",
  )
})

test("SSO_ONLY is on with a provider", async () => {
  mocked.env = { SSO_ONLY: true, ...oidc }
  expect((await import("./sso")).ssoOnly).toBe(true)
})

// Previews have no SSO, so it would lock everyone out.
test("previews ignore SSO_ONLY", async () => {
  mocked.env = { SSO_ONLY: true, PREVIEW_MODE: true, ...oidc }
  expect((await import("./sso")).ssoOnly).toBe(false)
})
