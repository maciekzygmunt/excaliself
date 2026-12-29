// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest"
import { fetchRoomFile, uploadRoomFile } from "./file-transport"
import { roomPathForToken } from "./room-url"

const room = roomPathForToken("tok-123")
const file = { fileId: "file-123", dataUrl: "data:image/png;base64,AAAA" }

afterEach(() => {
  vi.unstubAllGlobals()
})

test.each([
  [204, "stored"],
  [400, "invalid"],
  [409, "full"],
  [413, "too-large"],
  [429, "rate-limited"],
  // No verdict on the image itself: retried.
  [401, "failed"],
  [500, "failed"],
])("an upload answered %i is %s", async (status, outcome) => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response(null, { status })),
  )
  expect(await uploadRoomFile(room, file)).toBe(outcome)
})

test("a network error is a retryable failure", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")))
  expect(await uploadRoomFile(room, file)).toBe("failed")
})

test.each([
  ["base64", "data:image/png;base64,QUJDRA==", "image/png", "ABCD"],
  [
    "URL-encoded",
    `data:image/svg+xml,${encodeURIComponent("<svg>é</svg>")}`,
    "image/svg+xml",
    "<svg>é</svg>",
  ],
])(
  "a %s image goes up as its own bytes",
  async (_label, dataUrl, type, text) => {
    const send = vi.fn(async (_url: string, _init: { body: Blob }) => ({
      ok: true,
    }))
    vi.stubGlobal("fetch", send)

    expect(await uploadRoomFile(room, { fileId: "f", dataUrl })).toBe("stored")
    const { body } = send.mock.calls[0][1]
    expect(body.type).toBe(type)
    const reader = new FileReader()
    await new Promise((resolve) => {
      reader.onload = resolve
      reader.readAsText(body)
    })
    expect(reader.result).toBe(text)
  },
)

test("an image that isn't readable is refused without a request", async () => {
  const send = vi.fn()
  vi.stubGlobal("fetch", send)
  const dataUrl = "data:image/png;base64,Q*D"

  expect(await uploadRoomFile(room, { fileId: "f", dataUrl })).toBe("invalid")
  expect(send).not.toHaveBeenCalled()
})

test("a download stops retrying once the drawing is left", async () => {
  const leave = new AbortController()
  const get = vi.fn(async () => {
    leave.abort()
    throw new Error("aborted")
  })
  vi.stubGlobal("fetch", get)
  vi.useFakeTimers()

  const file = fetchRoomFile(room, "f", leave.signal)
  await vi.advanceTimersByTimeAsync(10_000)
  vi.useRealTimers()

  expect(await file).toBeNull()
  expect(get).toHaveBeenCalledTimes(1)
})

test("a page answered in an image's place is not taken for one", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: true,
      blob: async () => new Blob(["<html>"], { type: "text/html" }),
    })),
  )
  vi.useFakeTimers()
  const file = fetchRoomFile(room, "f")
  await vi.runAllTimersAsync()
  expect(await file).toBeNull()
  vi.useRealTimers()
})
