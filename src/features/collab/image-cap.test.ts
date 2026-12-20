import { expect, test, vi } from "vitest"
import { MAX_IMAGE_BYTES, MAX_UPLOAD_BODY_BYTES } from "./image-cap"

vi.mock("@/env", () => ({ env: { MAX_IMAGE_MB: 3 } }))

test("the body ceiling leaves room for the largest legal image", () => {
  expect(MAX_IMAGE_BYTES).toBe(3 * 1024 * 1024)
  const base64 = `data:image/png;base64,${Buffer.alloc(MAX_IMAGE_BYTES).toString("base64")}`
  const percentEncoded = `data:image/svg+xml,${"%20".repeat(MAX_IMAGE_BYTES)}`
  for (const dataUrl of [base64, percentEncoded]) {
    expect(JSON.stringify({ dataUrl }).length).toBeLessThanOrEqual(
      MAX_UPLOAD_BODY_BYTES,
    )
  }
})
