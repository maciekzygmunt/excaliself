import {
  brotliDecompressSync,
  createBrotliDecompress,
  gunzipSync,
} from "node:zlib"
import { beforeEach, expect, test, vi } from "vitest"
import { COMPRESS_HEADER, compressResponse } from "./compress-response"

const zlib = vi.hoisted(() => ({ fails: false }))
vi.mock("node:zlib", async (original) => {
  const real = await original<typeof import("node:zlib")>()
  return {
    ...real,
    createBrotliCompress: (options: object) => {
      if (zlib.fails) throw new Error("Out of memory")
      return real.createBrotliCompress(options)
    },
  }
})
beforeEach(() => {
  zlib.fails = false
})

const PAGE = "<p>drawing</p>".repeat(500)

/** A page load from the address bar. An empty header is left out. */
const ask = (headers: Record<string, string> = {}, path = "/draw") => {
  const request = new Request(`http://app.test${path}`, {
    headers: {
      "accept-encoding": "gzip, deflate, br, zstd",
      "sec-fetch-site": "none",
      "sec-fetch-mode": "navigate",
      "sec-fetch-user": "?1",
      ...headers,
    },
  })
  for (const [name, value] of Object.entries(headers))
    if (!value) request.headers.delete(name)
  return request
}

/** The app's own call to a server fn. */
const FETCH = {
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
  "sec-fetch-user": "",
}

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
  const sent = compressResponse(ask({ "accept-encoding": accept }), page())

  expect(sent.headers.get("content-encoding")).toBe(encoding)
  const raw = await bytes(sent)
  const text =
    encoding === "br"
      ? brotliDecompressSync(raw)
      : encoding === "gzip"
        ? gunzipSync(raw)
        : raw
  expect(text.toString()).toBe(PAGE)
})

test("headers describe the compressed body and keep the rest", () => {
  const response = page({
    "content-length": String(PAGE.length),
    vary: "Cookie",
  })
  response.headers.append("set-cookie", "a=1")
  response.headers.append("set-cookie", "b=2")

  const { headers } = compressResponse(ask(), response)

  expect(headers.get("content-length")).toBeNull()
  expect(headers.get("vary")).toBe("Cookie, Accept-Encoding")
  expect(headers.getSetCookie()).toEqual(["a=1", "b=2"])
})

const markedAnswer = () =>
  page({ "content-type": "application/json", [COMPRESS_HEADER]: "1" })

test("a marked answer is compressed, and the mark stays on the server", () => {
  const { headers } = compressResponse(ask(FETCH), markedAnswer())
  expect(headers.get("content-encoding")).toBe("br")
  expect(headers.has(COMPRESS_HEADER)).toBe(false)
})

test.each([
  ["an unmarked answer", page({ "content-type": "application/json" })],
  ["an event stream", page({ "content-type": "text/event-stream" })],
  ["a compressed page", page({ "content-encoding": "gzip" })],
  ["no-transform", page({ "cache-control": "private, no-transform" })],
  ["a page without a body", new Response(null, page())],
])("%s goes out as it came", (_, response) => {
  expect(compressResponse(ask(), response)).toBe(response)
})

const ID = "3f0c1f3e-7d2b-4c55-9a1e-0b8f6c2d4e5a"

test.each(["/draw", "/drawings", "/trash", `/draw/${ID}`, `/folder/${ID}`])(
  "%s has no room for free text",
  (path) => {
    const sent = compressResponse(ask({}, path), page())
    expect(sent.headers.get("content-encoding")).toBe("br")
  },
)

// Each of these shows words someone else can pick next to private names.
test.each([
  "/drawings?q=guess",
  "/draw?space=guess",
  "/draw/guess",
  `/draw/${ID}?guess`,
  `/draw/${ID}/guess`,
  `/folder/guess%20${ID}`,
  "/guess",
  "//draw",
  "/login?redirect=guess",
])("%s goes out plain", (path) => {
  const response = page()
  expect(compressResponse(ask({}, path), response)).toBe(response)
})

// What Chromium, Firefox and WebKit send, measured.
test.each([
  ["a link in the app", "same-origin", "navigate", "?1", "br"],
  ["the app moving on by itself", "same-origin", "navigate", "", null],
  ["Safari's address bar", "none", "navigate", "", null],
  ["a click on another site", "cross-site", "navigate", "?1", null],
  ["a sibling subdomain", "same-site", "navigate", "?1", null],
  ["the offline worker", "same-origin", "same-origin", "", null],
  ["the app's own fetch", "same-origin", "cors", "", null],
  ["a browser that does not say", "", "", "", null],
])("a page asked for by %s", (_, site, mode, user, encoding) => {
  const request = ask({
    "sec-fetch-site": site,
    "sec-fetch-mode": mode,
    "sec-fetch-user": user,
  })
  const sent = compressResponse(request, page())
  expect(sent.headers.get("content-encoding")).toBe(encoding)
})

test.each([
  ["another site", { ...FETCH, "sec-fetch-site": "cross-site" }],
  ["a page load", { ...FETCH, "sec-fetch-mode": "navigate" }],
  ["a clicked link", { "sec-fetch-site": "same-origin" }],
  ["a browser that does not say", { ...FETCH, "sec-fetch-site": "" }],
])("a marked answer asked for by %s goes out plain", (_, headers) => {
  const response = markedAnswer()
  expect(compressResponse(ask(headers), response)).toBe(response)
  expect(response.headers.has(COMPRESS_HEADER)).toBe(false)
})

test("each part of a streamed page arrives before the next is made", async () => {
  const { response, send } = streamedPage()
  const reader = compressResponse(ask(), response).body?.getReader()
  const text = createBrotliDecompress().setEncoding("utf8")
  const received = async () => {
    text.write((await reader?.read())?.value)
    return new Promise((resolve) => text.once("data", resolve))
  }

  for (const part of ["<html>", PAGE, "<p>later</p>"]) {
    send(part)
    expect(await received()).toBe(part)
  }
})

test("a client that leaves stops a page still being made", async () => {
  const { response, send, cancel } = streamedPage()
  send(PAGE)

  await compressResponse(ask(), response).body?.cancel()

  await vi.waitFor(() => expect(cancel).toHaveBeenCalled())
})

test("a client that leaves with a part on its way is no error", async () => {
  // Vitest fails the run on the uncaught error a late chunk would throw.
  for (let turns = 0; turns < 20; turns++) {
    const { response, send } = streamedPage()
    send(PAGE)
    const { body } = compressResponse(ask(), response)
    for (let turn = 0; turn < turns; turn++)
      await new Promise((resolve) => setImmediate(resolve))
    await body?.cancel()
  }
  await new Promise((resolve) => setTimeout(resolve, 10))
})

test.each([
  ["with a reason", new Error("render failed")],
  ["without one", undefined],
])("a page that fails halfway %s does not look complete", async (_, reason) => {
  const { response, send, controller } = streamedPage()
  send(PAGE)
  const sent = compressResponse(ask(), response)
  controller.error(reason)

  await expect(sent.arrayBuffer().then(() => "complete")).rejects.toBeDefined()
})

test("without a compressor the page goes out plain", async () => {
  zlib.fails = true
  const response = page()
  expect(compressResponse(ask(), response)).toBe(response)
  expect(await response.text()).toBe(PAGE)
})

test("parts that are ready together leave together", async () => {
  const { response, send, controller } = streamedPage()
  const parts = Array.from({ length: 40 }, (_, i) => `<p>${i}</p>`)
  for (const part of parts) send(part)
  controller.close()

  const sent: Uint8Array[] = []
  for await (const part of compressResponse(ask(), response).body ?? [])
    sent.push(part)

  expect(sent.length).toBeLessThan(10)
  expect(brotliDecompressSync(Buffer.concat(sent)).toString()).toBe(
    parts.join(""),
  )
})

test.each([1_000, 65_536])(
  "a slow client slows down a source of %i byte parts",
  async (size) => {
    // Random, so it does not shrink.
    const pull = vi.fn((controller: ReadableStreamDefaultController) =>
      controller.enqueue(crypto.getRandomValues(new Uint8Array(size))),
    )
    const sent = compressResponse(ask(), page({}, new ReadableStream({ pull })))
    await new Promise((resolve) => setTimeout(resolve, 100))

    expect(pull.mock.calls.length * size).toBeLessThan(600_000)
    await sent.body?.cancel()
  },
)
