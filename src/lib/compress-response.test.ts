import { brotliDecompressSync, gunzipSync } from "node:zlib"
import { beforeEach, expect, test, vi } from "vitest"
import { COMPRESS_HEADER, compressResponse } from "./compress-response"

const zlib = vi.hoisted(() => ({ fails: false }))
vi.mock("node:zlib", async (original) => {
  const real = await original<typeof import("node:zlib")>()
  type Args = Parameters<typeof real.brotliCompress>
  return {
    ...real,
    brotliCompress: (...args: Args) => {
      if (zlib.fails) throw new Error("Out of memory")
      return real.brotliCompress(...args)
    },
  }
})
beforeEach(() => {
  zlib.fails = false
})

const DRAWING = JSON.stringify({ data: "ż drawing ".repeat(2_000) })

/** The app's own call to a server fn. */
const ask = (headers: Record<string, string> = {}) =>
  new Request("http://app.test/_serverFn/1", {
    headers: {
      "accept-encoding": "gzip, deflate, br, zstd",
      "sec-fetch-site": "same-origin",
      "sec-fetch-mode": "cors",
      ...headers,
    },
  })

const answer = (headers: Record<string, string> = {}) =>
  new Response(DRAWING, {
    headers: {
      "content-type": "application/json",
      [COMPRESS_HEADER]: "1",
      ...headers,
    },
  })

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
    answer(),
  )

  expect(sent.headers.get("content-encoding")).toBe(encoding)
  expect(sent.headers.has(COMPRESS_HEADER)).toBe(false)
  const raw = Buffer.from(await sent.arrayBuffer())
  const text =
    encoding === "br"
      ? brotliDecompressSync(raw)
      : encoding === "gzip"
        ? gunzipSync(raw)
        : raw
  expect(text.toString()).toBe(DRAWING)
})

test("headers describe the compressed body and keep the rest", async () => {
  const response = answer({
    "content-length": String(Buffer.byteLength(DRAWING)),
    vary: "Cookie",
  })
  response.headers.append("set-cookie", "a=1")
  response.headers.append("set-cookie", "b=2")

  const sent = await compressResponse(ask(), response)

  const { byteLength } = await sent.arrayBuffer()
  expect(sent.headers.get("content-length")).toBe(String(byteLength))
  expect(sent.headers.get("vary")).toBe("Cookie, Accept-Encoding")
  expect(sent.headers.getSetCookie()).toEqual(["a=1", "b=2"])
})

test("an unmarked answer goes out as it came", async () => {
  const response = new Response(DRAWING)
  expect(await compressResponse(ask(), response)).toBe(response)
})

test.each([
  ["asked for by another site", { "sec-fetch-site": "cross-site" }, {}],
  ["opened as a page", { "sec-fetch-mode": "navigate" }, {}],
  ["for a browser that does not say", { "sec-fetch-site": "" }, {}],
  // Opening a drawing's page marks the page itself.
  ["that is a page", {}, { "content-type": "text/html; charset=utf-8" }],
])("a marked answer %s goes out plain", async (_, asked, headers) => {
  const response = answer(headers)
  expect(await compressResponse(ask(asked), response)).toBe(response)
  expect(response.headers.has(COMPRESS_HEADER)).toBe(false)
})

test("when compressing fails the answer goes out plain", async () => {
  zlib.fails = true
  const sent = await compressResponse(ask(), answer())
  expect(sent.headers.get("content-encoding")).toBeNull()
  expect(await sent.text()).toBe(DRAWING)
})
