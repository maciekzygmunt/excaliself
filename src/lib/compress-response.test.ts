import {
  brotliDecompressSync,
  createBrotliDecompress,
  gunzipSync,
} from "node:zlib"
import { expect, test, vi } from "vitest"
import { compressResponse } from "./compress-response"

const PAGE = "<p>drawing</p>".repeat(500)

const ask = (headers: Record<string, string> = {}) =>
  new Request("http://app.test/draw", {
    headers: { "accept-encoding": "gzip, deflate, br, zstd", ...headers },
  })

const page = (headers: Record<string, string> = {}, body: BodyInit = PAGE) =>
  new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8", ...headers },
  })

const bytes = async (response: Response) =>
  Buffer.from(await response.arrayBuffer())

/** A page whose parts the test sends one by one. */
function streamedPage() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const cancel = vi.fn()
  const body = new ReadableStream<Uint8Array>({
    start: (c) => {
      controller = c
    },
    cancel,
  })
  const send = (text: string) =>
    controller.enqueue(new TextEncoder().encode(text))
  return { response: page({}, body), send, cancel, controller }
}

test.each([
  ["gzip, deflate, br, zstd", "br"],
  ["gzip;q=1.0, br;q=0.5", "br"],
  ["GZIP", "gzip"],
  ["br;q=0, gzip", "gzip"],
  ["br; q=0.000, gzip;q=0", null],
  ["identity", null],
  ["", null],
])("Accept-Encoding %j gets %j", async (accept, encoding) => {
  const sent = await compressResponse(
    ask({ "accept-encoding": accept }),
    page(),
  )

  expect(sent.headers.get("content-encoding")).toBe(encoding)
  expect(sent.headers.get("vary")).toBe("Accept-Encoding")
  const raw = await bytes(sent)
  const text =
    encoding === "br"
      ? brotliDecompressSync(raw)
      : encoding === "gzip"
        ? gunzipSync(raw)
        : raw
  expect(text.toString()).toBe(PAGE)
})

test.each(["application/json", "application/x-tss-framed; v=1"])(
  "%s is compressed",
  async (type) => {
    const sent = await compressResponse(ask(), page({ "content-type": type }))
    expect(sent.headers.get("content-encoding")).toBe("br")
  },
)

test("headers describe the compressed body and keep the rest", async () => {
  const response = page({
    "content-length": String(PAGE.length),
    etag: '"abc"',
    vary: "Cookie",
  })
  response.headers.append("set-cookie", "a=1")
  response.headers.append("set-cookie", "b=2")

  const { headers } = await compressResponse(ask(), response)

  expect(headers.get("content-length")).toBeNull()
  expect(headers.get("etag")).toBe('W/"abc"')
  expect(headers.get("vary")).toBe("Cookie, Accept-Encoding")
  expect(headers.getSetCookie()).toEqual(["a=1", "b=2"])
})

test.each([
  ["an event stream", ask(), page({ "content-type": "text/event-stream" })],
  ["an image", ask(), page({ "content-type": "image/svg+xml" })],
  ["a compressed body", ask(), page({ "content-encoding": "gzip" })],
  ["a partial body", ask(), page({ "content-range": "bytes 0-1/2" })],
  ["no-transform", ask(), page({ "cache-control": "private, no-transform" })],
  ["an upgrade", ask({ upgrade: "websocket" }), page()],
  ["no body", ask(), new Response(null, { status: 304 })],
])("%s goes out as it came", async (_, request, response) => {
  expect(await compressResponse(request, response)).toBe(response)
})

test("a tiny body stays as it is", async () => {
  const sent = await compressResponse(ask(), page({}, "ok"))
  expect(sent.headers.get("content-encoding")).toBeNull()
  expect(await sent.text()).toBe("ok")
})

test("a long body that starts with a small part is compressed", async () => {
  const { response, send, controller } = streamedPage()
  for (const part of ["<html>", PAGE]) send(part)
  controller.close()
  const sent = await compressResponse(ask(), response)
  expect(sent.headers.get("content-encoding")).toBe("br")
  expect(brotliDecompressSync(await bytes(sent)).toString()).toBe(
    `<html>${PAGE}`,
  )
})

test.each([
  ["a link on another site", "cross-site", "navigate", null],
  ["a sibling subdomain", "same-site", "navigate", null],
  ["the offline worker", "same-origin", "same-origin", null],
  ["the app's own fetch", "same-origin", "cors", "br"],
  ["a typed address", "none", "navigate", "br"],
])("a request from %s", async (_, site, mode, encoding) => {
  const sent = await compressResponse(
    ask({ "sec-fetch-site": site, "sec-fetch-mode": mode }),
    page(),
  )
  expect(sent.headers.get("content-encoding")).toBe(encoding)
})

test("each part of a streamed page arrives before the next is made", async () => {
  const { response, send } = streamedPage()
  send(PAGE)
  const sent = await compressResponse(ask(), response)
  const reader = sent.body?.getReader()
  const text = createBrotliDecompress().setEncoding("utf8")
  const received = async () => {
    text.write((await reader?.read())?.value)
    return new Promise((resolve) => text.once("data", resolve))
  }

  expect(await received()).toBe(PAGE)
  send("<p>later</p>")
  expect(await received()).toBe("<p>later</p>")
})

test("a client that leaves stops a page still being made", async () => {
  const { response, send, cancel } = streamedPage()
  send(PAGE)
  const sent = await compressResponse(ask(), response)

  await sent.body?.cancel()

  await vi.waitFor(() => expect(cancel).toHaveBeenCalled())
})

// Vitest fails the run on the uncaught error a late chunk would throw.
test.each([
  ["tiny", "ok"],
  ["compressed", PAGE],
])("a client gone before a %s body is sent is no error", async (_, body) => {
  const sent = await compressResponse(ask(), page({}, body))
  await sent.body?.cancel()
  await new Promise((resolve) => setTimeout(resolve, 10))
})

test("a page that fails halfway does not look complete", async () => {
  const { response, send, controller } = streamedPage()
  send(PAGE)
  const sent = await compressResponse(ask(), response)
  controller.error(new Error("render failed"))

  await expect(sent.arrayBuffer()).rejects.toThrow()
})

test("a slow client slows the source down", async () => {
  // Random, so it does not shrink.
  const pull = vi.fn((controller: ReadableStreamDefaultController) =>
    controller.enqueue(crypto.getRandomValues(new Uint8Array(65_536))),
  )
  const sent = await compressResponse(
    ask(),
    page({}, new ReadableStream({ pull })),
  )
  await new Promise((resolve) => setTimeout(resolve, 100))

  expect(pull.mock.calls.length).toBeLessThan(10)
  await sent.body?.cancel()
})
