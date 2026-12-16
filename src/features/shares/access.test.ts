import { expect, test } from "vitest"
import { resolveShareAccess } from "./access"

const liveDrawing = { deletedAt: null }
const trashedDrawing = { deletedAt: new Date("2026-07-01") }

test("an unknown token is dead", () => {
  expect(resolveShareAccess({ share: null, viewer: "team" })).toBe("dead")
})

test("a trashed drawing is dead for every audience and viewer", () => {
  for (const audience of ["members", "anyone"] as const) {
    for (const viewer of ["team", "other", "anonymous", "direct"] as const) {
      expect(
        resolveShareAccess({
          share: { audience, drawing: trashedDrawing },
          viewer,
        }),
      ).toBe("dead")
    }
  }
})

test("every dead reason yields the identical verdict — nothing distinguishes never-existed from trashed", () => {
  const unknownToken = resolveShareAccess({
    share: null,
    viewer: "anonymous",
  })
  const trashed = resolveShareAccess({
    share: { audience: "anyone", drawing: trashedDrawing },
    viewer: "anonymous",
  })
  expect(unknownToken).toBe(trashed)
})

test("a members-only link without a session asks for sign-in", () => {
  expect(
    resolveShareAccess({
      share: { audience: "members", drawing: liveDrawing },
      viewer: "anonymous",
    }),
  ).toBe("signin")
})

test("a members-only link opens for a Team member", () => {
  expect(
    resolveShareAccess({
      share: { audience: "members", drawing: liveDrawing },
      viewer: "team",
    }),
  ).toBe("ok")
})

test("an anyone link opens without a session", () => {
  expect(
    resolveShareAccess({
      share: { audience: "anyone", drawing: liveDrawing },
      viewer: "anonymous",
    }),
  ).toBe("ok")
})

test("a members-only link is dead for a member outside Team", () => {
  expect(
    resolveShareAccess({
      share: { audience: "members", drawing: liveDrawing },
      viewer: "other",
    }),
  ).toBe("dead")
})
