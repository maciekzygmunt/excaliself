import { PassThrough, pipeline, Readable, type Transform } from "node:stream"
import type { ReadableStream as NodeReadableStream } from "node:stream/web"
import { constants, createBrotliCompress, createGzip } from "node:zlib"

// Pages, JSON, and TanStack Start's framed server fn answers. Never event
// streams, nor images, which are compressed already.
const COMPRESSIBLE =
  /^(text\/html|application\/json|application\/x-tss-framed)\b/i

/** Smaller bodies fit in one packet either way. */
const MIN_BYTES = 1024

/** Brotli when the client takes it, else gzip. `q=0` means "not this one". */
function pickEncoding(acceptEncoding: string): "br" | "gzip" | undefined {
  const accepted = acceptEncoding
    .toLowerCase()
    .split(",")
    .map((part) => part.trim().split(/\s*;\s*q=/))
    .filter(([, q = "1"]) => Number(q) > 0)
    .map(([name]) => name)
  return (["br", "gzip"] as const).find((name) => accepted.includes(name))
}

/**
 * Whether another site may have made the browser ask. Pages echo parts of
 * their URL next to private text, so for these requests the compressed size
 * would let that site, together with someone watching the network, guess the
 * text (the BREACH attack). The offline worker hides which site a page load
 * came from; only its page loads have the mode "same-origin".
 */
const maybeFromAnotherSite = ({ headers }: Request) =>
  /^(cross-site|same-site)$/.test(headers.get("sec-fetch-site") ?? "") ||
  headers.get("sec-fetch-mode") === "same-origin"

// Flushed per chunk, so a streamed page still arrives in parts. Brotli's
// level 2 is the fastest that looks back across flushes; level 1 doubles a page.
// The 512 KB window costs no size and saves 7 MB of memory on a huge page.
const compressor = {
  br: () =>
    createBrotliCompress({
      flush: constants.BROTLI_OPERATION_FLUSH,
      params: {
        [constants.BROTLI_PARAM_QUALITY]: 2,
        [constants.BROTLI_PARAM_LGWIN]: 19,
      },
    }),
  gzip: () => createGzip({ flush: constants.Z_SYNC_FLUSH, level: 1 }),
}

/**
 * `out` as a response body. Not `Readable.toWeb`: a client that leaves early
 * can make it throw an uncaught error from a chunk that is still on its way.
 */
const bodyFrom = (out: Transform) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      out.on("data", (chunk) => {
        controller.enqueue(chunk)
        out.pause()
      })
      out.on("end", () => controller.close())
      out.on("error", (error) => controller.error(error))
      out.pause()
    },
    pull: () => void out.resume(),
    cancel() {
      out.removeAllListeners("data")
      out.destroy()
    },
  })

/** Compresses a page or JSON answer on its way out, chunk by chunk. */
export async function compressResponse(
  request: Request,
  response: Response,
): Promise<Response> {
  const { body, status, statusText } = response
  if (
    !body ||
    !COMPRESSIBLE.test(response.headers.get("content-type") ?? "") ||
    response.headers.has("content-encoding") ||
    response.headers.has("content-range") ||
    /\bno-transform\b/i.test(response.headers.get("cache-control") ?? "") ||
    request.headers.has("upgrade")
  )
    return response

  const headers = new Headers(response.headers)
  headers.append("vary", "Accept-Encoding")
  const encoding = pickEncoding(request.headers.get("accept-encoding") ?? "")
  if (!encoding || maybeFromAnotherSite(request))
    return new Response(body, { status, statusText, headers })

  // A long body can start with a small chunk, so read on until it is clear.
  const start: Uint8Array[] = []
  let size = 0
  const reader = body.getReader()
  while (size < MIN_BYTES) {
    const { done, value } = await reader.read()
    if (done) break
    start.push(value)
    size += value.byteLength
  }
  reader.releaseLock()
  const tiny = size < MIN_BYTES
  if (!tiny) {
    headers.set("content-encoding", encoding)
    headers.delete("content-length")
    // Same content, other bytes.
    const etag = headers.get("etag")
    if (etag && !etag.startsWith("W/")) headers.set("etag", `W/${etag}`)
  }
  const out = tiny ? new PassThrough() : compressor[encoding]()
  for (const chunk of start) out.write(chunk)
  // Ties both ends: a client that leaves stops the page's render and frees
  // the compressor. The reader of `out` sees any error.
  pipeline(Readable.fromWeb(body as NodeReadableStream), out, () => {})
  return new Response(bodyFrom(out), { status, statusText, headers })
}
