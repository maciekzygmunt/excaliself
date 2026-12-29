/**
 * The room-scoped image endpoint at its HTTP surface: what a guest actually
 * gets back. The rules it composes are unit-tested next door — this covers
 * the wiring and the status codes the acceptance criteria name.
 */

import { beforeEach, expect, test, vi } from "vitest"
import {
  MAX_IMAGE_BYTES,
  MAX_UPLOAD_BODY_BYTES,
} from "@/features/collab/image-cap"
import { IMAGE_UPLOADS_PER_MINUTE } from "@/features/collab/upload-rate-limit"
import { getRoomFile, postRoomFile } from "./$fileId"

vi.mock("@/db", () => ({ db: {} }))
vi.mock("@/env", () => ({
  env: { IMAGE_UPLOADS_PER_MINUTE: 30, MAX_IMAGE_MB: 2 },
}))

const resolveRoomForToken = vi.hoisted(() => vi.fn())
vi.mock("@/features/collab/room-token", () => ({ resolveRoomForToken }))

const readSharedImage = vi.hoisted(() => vi.fn())
vi.mock("@/features/collab/room-file-read", () => ({ readSharedImage }))
const saveRoomFile = vi.hoisted(() => vi.fn())
vi.mock("@/features/collab/room-file-store", () => ({ saveRoomFile }))

const PNG = `data:image/png;base64,${Buffer.alloc(64).toString("base64")}`

const admits = (roomId = "drawing-1", canEdit = true) =>
  resolveRoomForToken.mockResolvedValue({
    status: "ok",
    roomId,
    identity: { userId: null, sessionId: null, displayName: null, canEdit },
  })

const refuses = () =>
  resolveRoomForToken.mockResolvedValue({ status: "refused" })

/** Each test uses an IP of its own — the upload limiter is process-wide. */
let nextIp = 0
const upload = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://example.test/api/rooms/tok/files/file-1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `198.51.100.${++nextIp}`,
      ...headers,
    },
    body: JSON.stringify(body),
  })

const params = { token: "tok", fileId: "file-1" }

beforeEach(() => {
  vi.clearAllMocks()
})

test("stores an upload for a token the room admits", async () => {
  admits()

  const response = await postRoomFile({
    request: upload({ dataUrl: PNG }),
    params,
  })

  expect(response.status).toBe(204)
  expect(saveRoomFile).toHaveBeenCalledWith({}, "drawing-1", {
    fileId: "file-1",
    mimeType: "image/png",
    bytes: Buffer.alloc(64),
  })
})

const uploadRaw = (bytes: Uint8Array<ArrayBuffer>, contentType: string) =>
  postRoomFile({
    request: new Request("https://example.test/api/rooms/tok/files/file-1", {
      method: "POST",
      headers: {
        "content-type": contentType,
        "x-forwarded-for": `198.51.100.${++nextIp}`,
      },
      body: bytes,
    }),
    params,
  })

test("stores raw bytes under the type they were sent with", async () => {
  admits()

  const response = await uploadRaw(
    new Uint8Array([1, 2, 3]),
    "image/svg+xml;charset=utf-8",
  )

  expect(response.status).toBe(204)
  expect(saveRoomFile).toHaveBeenCalledWith({}, "drawing-1", {
    fileId: "file-1",
    mimeType: "image/svg+xml",
    bytes: Buffer.from([1, 2, 3]),
  })
})

test.each([
  ["over the cap", new Uint8Array(MAX_IMAGE_BYTES + 1), "image/png", 413],
  ["empty", new Uint8Array(0), "image/png", 400],
  ["of a type a drawing doesn't take", new Uint8Array(3), "image/heic", 400],
  ["that are no image", new Uint8Array(3), "text/html", 400],
])("refuses raw bytes %s", async (_label, bytes, type, status) => {
  admits()

  expect((await uploadRaw(bytes, type)).status).toBe(status)
  expect(saveRoomFile).not.toHaveBeenCalled()
})

test("a view-only link's upload is refused with 403 and never stored", async () => {
  admits("drawing-1", false)

  const response = await postRoomFile({
    request: upload({ dataUrl: PNG }),
    params,
  })

  expect(response.status).toBe(403)
  expect(saveRoomFile).not.toHaveBeenCalled()
})

test("an upload past the drawing's image cap is refused with 409", async () => {
  admits()
  saveRoomFile.mockResolvedValueOnce("full")

  const response = await postRoomFile({
    request: upload({ dataUrl: PNG }),
    params,
  })

  expect(response.status).toBe(409)
})

test("an over-cap image is refused with 413 and never stored", async () => {
  admits()
  const tooBig = `data:image/png;base64,${Buffer.alloc(MAX_IMAGE_BYTES + 1).toString("base64")}`

  // Sent without a content-length so the exact check is the one that answers.
  const response = await postRoomFile({
    request: new Request("https://example.test/api/rooms/tok/files/file-1", {
      method: "POST",
      headers: { "x-forwarded-for": `198.51.100.${++nextIp}` },
      body: JSON.stringify({ dataUrl: tooBig }),
    }),
    params,
  })

  expect(response.status).toBe(413)
  expect(saveRoomFile).not.toHaveBeenCalled()
})

test("a body too large to hold a legal image is refused before it is read", async () => {
  admits()

  const response = await postRoomFile({
    request: upload({ dataUrl: PNG }, { "content-length": String(50_000_000) }),
    params,
  })

  expect(response.status).toBe(413)
  // Refused ahead of the token lookup — the point of reading content-length.
  expect(resolveRoomForToken).not.toHaveBeenCalled()
})

test("a malformed body is a 400, not a 413", async () => {
  admits()

  const response = await postRoomFile({
    request: upload({ dataUrl: 42 }),
    params,
  })

  expect(response.status).toBe(400)
})

test("more than a minute's uploads from one IP in one room get 429", async () => {
  admits()
  const ip = "198.51.100.200"
  const from = () => upload({ dataUrl: PNG }, { "x-forwarded-for": ip })

  for (let i = 0; i < IMAGE_UPLOADS_PER_MINUTE; i++) {
    expect((await postRoomFile({ request: from(), params })).status).toBe(204)
  }

  expect((await postRoomFile({ request: from(), params })).status).toBe(429)
})

test("an upload on a dead token is refused, and costs no upload budget", async () => {
  refuses()

  const response = await postRoomFile({
    request: upload({ dataUrl: PNG }),
    params,
  })

  expect(response.status).toBe(401)
  expect(saveRoomFile).not.toHaveBeenCalled()
})

const SVG = "<svg/>"
const get = (query = "?raw=1", headers: Record<string, string> = {}) =>
  getRoomFile({
    request: new Request(
      `https://example.test/api/rooms/tok/files/file-1${query}`,
      { headers },
    ),
    params,
  })

/** The reader answers with bytes only when asked for them. */
const holds = (cookieGated = false) =>
  readSharedImage.mockImplementation(
    async (
      _db: unknown,
      _params: unknown,
      _headers: unknown,
      bytes: boolean,
    ) => ({
      status: "ok",
      mimeType: "image/svg+xml",
      created: 7,
      bytes: bytes ? Buffer.from(SVG) : null,
      cookieGated,
    }),
  )

test("serves a stored image as its own bytes, cached for good", async () => {
  holds()

  const response = await get()

  expect(response.status).toBe(200)
  expect(await response.text()).toBe(SVG)
  expect(Object.fromEntries(response.headers)).toMatchObject({
    "content-type": "image/svg+xml",
    "x-file-created": "7",
    etag: '"file-1"',
    "cache-control": "private, max-age=31536000, immutable",
  })
  expect(response.headers.has("vary")).toBe(false)
})

// Uploads can be SVGs, and this is the app's own origin.
test("an image opened as a page can't run scripts", async () => {
  holds()

  const { headers } = await get()

  expect(headers.get("content-security-policy")).toContain("sandbox")
  expect(headers.get("content-disposition")).toBe("attachment")
  expect(headers.get("x-content-type-options")).toBe("nosniff")
})

test("an image the session decided on varies by cookie", async () => {
  holds(true)

  expect((await get()).headers.get("vary")).toBe("Cookie")
})

test("a browser that holds the image gets a 304, and its bytes stay unread", async () => {
  holds(true)

  const response = await get("?raw=1", { "if-none-match": 'W/"x", W/"file-1"' })

  expect(response.status).toBe(304)
  expect(response.headers.get("vary")).toBe("Cookie")
  expect(response.headers.get("etag")).toBe('"file-1"')
  expect(readSharedImage.mock.calls[0][3]).toBe(false)
  // Another image's copy is no use.
  expect((await get("?raw=1", { "if-none-match": '"x"' })).status).toBe(200)
})

test("a tab from before raw transport still gets JSON", async () => {
  holds()

  await expect((await get("")).json()).resolves.toEqual({
    fileId: "file-1",
    mimeType: "image/svg+xml",
    dataUrl: `data:image/svg+xml;base64,${btoa(SVG)}`,
    created: 7,
  })
})

test("a refused read is a 401, even for a browser that holds the image", async () => {
  readSharedImage.mockResolvedValue({ status: "refused" })

  const response = await get("?raw=1", { "if-none-match": '"file-1"' })

  expect(response.status).toBe(401)
})

test("a fileId this drawing doesn't hold is a 404 no cache keeps", async () => {
  readSharedImage.mockResolvedValue({ status: "missing" })

  const response = await get()

  expect(response.status).toBe(404)
  expect(response.headers.get("cache-control")).toBe("no-store")
})

test("an undeclared body is capped while it is read, not after", async () => {
  // A chunked upload sends no content-length, so the header pre-check can't
  // see it coming. Without a ceiling on the stream itself, this would buffer
  // in full before the per-image cap got to rule on it.
  admits()
  let pushed = 0
  const flood = new ReadableStream<Uint8Array>({
    pull(controller) {
      pushed += 1
      controller.enqueue(new Uint8Array(1024 * 1024))
    },
  })

  const response = await postRoomFile({
    request: new Request("https://example.test/api/rooms/tok/files/file-1", {
      method: "POST",
      headers: { "x-forwarded-for": `198.51.100.${++nextIp}` },
      body: flood,
      // @ts-expect-error — node requires this for a streaming body.
      duplex: "half",
    }),
    params,
  })

  expect(response.status).toBe(413)
  expect(saveRoomFile).not.toHaveBeenCalled()
  // It hung up rather than draining an endless sender.
  expect(pushed * 1024 * 1024).toBeLessThan(2 * MAX_UPLOAD_BODY_BYTES)
})

test("an unparseable body is a 400", async () => {
  admits()

  const response = await postRoomFile({
    request: new Request("https://example.test/api/rooms/tok/files/file-1", {
      method: "POST",
      headers: { "x-forwarded-for": `198.51.100.${++nextIp}` },
      body: "{not json",
    }),
    params,
  })

  expect(response.status).toBe(400)
})
