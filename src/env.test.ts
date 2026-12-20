// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from "vitest"

beforeEach(() => {
  vi.stubEnv("DATABASE_URL", "postgres://user:pass@127.0.0.1:5432/db")
  vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-test-secret-test-secret-00")
  // Vitest sets BASE_URL to "/", which is not a URL.
  vi.stubEnv("BASE_URL", "http://127.0.0.1:3000")
  vi.stubEnv("MCP_STDIO", "true")
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetModules()
})

// stdio has no sign-in, so it must never reach a real database.
test("MCP_STDIO refuses to start without preview mode", async () => {
  vi.stubEnv("PREVIEW_MODE", "")
  const errors = vi.spyOn(console, "error").mockImplementation(() => {})
  await expect(import("./env")).rejects.toThrow("Invalid environment variables")
  expect(errors.mock.calls[0]?.[1]).toEqual([
    expect.objectContaining({
      path: ["MCP_STDIO"],
      message: "MCP_STDIO=true needs PREVIEW_MODE=true",
    }),
  ])
})

test("MCP_STDIO starts in preview mode", async () => {
  vi.stubEnv("PREVIEW_MODE", "true")
  const { env } = await import("./env")
  expect(env.MCP_STDIO).toBe(true)
})

test("TRUSTED_ORIGINS keeps only the origin of each entry", async () => {
  vi.stubEnv("PREVIEW_MODE", "true")
  vi.stubEnv(
    "TRUSTED_ORIGINS",
    "http://192.168.1.20:3000/, HTTP://Umbrel.local:3000/draw",
  )
  const { env } = await import("./env")
  expect(env.TRUSTED_ORIGINS).toEqual([
    "http://192.168.1.20:3000",
    "http://umbrel.local:3000",
  ])
})

test("TRUSTED_ORIGINS refuses a value that is not an http(s) URL", async () => {
  vi.stubEnv("PREVIEW_MODE", "true")
  vi.stubEnv("TRUSTED_ORIGINS", "192.168.1.20:3000")
  vi.spyOn(console, "error").mockImplementation(() => {})
  await expect(import("./env")).rejects.toThrow("Invalid environment variables")
})

test("IMAGE_UPLOADS_PER_MINUTE defaults to 30 and reads an override", async () => {
  vi.stubEnv("PREVIEW_MODE", "true")
  expect((await import("./env")).env.IMAGE_UPLOADS_PER_MINUTE).toBe(30)
  vi.resetModules()
  vi.stubEnv("IMAGE_UPLOADS_PER_MINUTE", "60")
  expect((await import("./env")).env.IMAGE_UPLOADS_PER_MINUTE).toBe(60)
})

test.each(["0", "-1", "3.5", "many"])(
  "IMAGE_UPLOADS_PER_MINUTE refuses %s",
  async (value) => {
    vi.stubEnv("PREVIEW_MODE", "true")
    vi.stubEnv("IMAGE_UPLOADS_PER_MINUTE", value)
    vi.spyOn(console, "error").mockImplementation(() => {})
    await expect(import("./env")).rejects.toThrow(
      "Invalid environment variables",
    )
  },
)

test("EMBED_ORIGINS canonicalizes exact HTTPS origins", async () => {
  vi.stubEnv("PREVIEW_MODE", "true")
  vi.stubEnv(
    "EMBED_ORIGINS",
    "https://Demo.example.com/, https://example.net:8443",
  )
  expect((await import("./env")).env.EMBED_ORIGINS).toEqual([
    "https://demo.example.com",
    "https://example.net:8443",
  ])
})

test.each([
  "http://example.org",
  "https://*.example.org",
  "https://example.org;other",
  "https://user@example.org",
  "https://example.org/path",
])("EMBED_ORIGINS refuses %s", async (value) => {
  vi.stubEnv("PREVIEW_MODE", "true")
  vi.stubEnv("EMBED_ORIGINS", value)
  vi.spyOn(console, "error").mockImplementation(() => {})
  await expect(import("./env")).rejects.toThrow("Invalid environment variables")
})

test.each([
  ["MAX_IMAGE_MB", 4, "20"],
  ["LIVE_DRAWING_SEATS", 25, "100"],
] as const)(
  "%s defaults to %i and reads an override",
  async (name, initial, override) => {
    vi.stubEnv("PREVIEW_MODE", "true")
    expect((await import("./env")).env[name]).toBe(initial)
    vi.resetModules()
    vi.stubEnv(name, override)
    expect((await import("./env")).env[name]).toBe(Number(override))
  },
)

// An image can't outgrow its drawing's 20 MB; a live drawing keeps a seat
// for its owner.
test.each([
  ["MAX_IMAGE_MB", "0"],
  ["MAX_IMAGE_MB", "21"],
  ["MAX_IMAGE_MB", "2.5"],
  ["LIVE_DRAWING_SEATS", "1"],
])("%s refuses %s", async (name, value) => {
  vi.stubEnv("PREVIEW_MODE", "true")
  vi.stubEnv(name, value)
  vi.spyOn(console, "error").mockImplementation(() => {})
  await expect(import("./env")).rejects.toThrow("Invalid environment variables")
})
