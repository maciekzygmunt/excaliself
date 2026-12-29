import { pipeline, Readable, Transform } from "node:stream"
import type { ReadableStream as NodeReadableStream } from "node:stream/web"
import { constants, createBrotliCompress, createGzip } from "node:zlib"

/**
 * Set by a server fn whose answer may be compressed. Only for a long answer
 * where one person's text never sits next to text they may not read: the size
 * of a compressed answer tells a little about its text (the BREACH attack).
 * The drawings list does mix them.
 */
export const COMPRESS_HEADER = "x-compress"
/** Below this many characters, compressing saves no time worth having. */
export const LONG_ANSWER = 10_000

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
 * Whether the browser says the app itself or the address bar made it ask.
 * Pages echo parts of their URL next to private text, so another site must
 * not get to pick that URL and have the answer compressed. When unsure, no:
 * - Safari also says "none" when another site sends a window back to a page.
 * - The offline worker's page loads hide where they came from. Only they have
 *   the mode "same-origin".
 */
function askedByMember({ headers }: Request) {
  const site = headers.get("sec-fetch-site")
  if (headers.get("sec-fetch-mode") === "same-origin") return false
  return (
    site === "same-origin" ||
    (site === "none" &&
      /(Chrome|Firefox)\//.test(headers.get("user-agent") ?? ""))
  )
}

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
 * Joins the parts of a page that are ready at the same moment. Each part is a
 * trip to another thread, and a page comes in 4 KB parts. The first part goes
 * on at once, and no part waits for one that is not there yet.
 */
const joinReady = () =>
  new Transform({
    transform(chunk, _, done) {
      this.push(chunk)
      setImmediate(done)
    },
    writev(parts, done) {
      const joined = Buffer.concat(parts.map(({ chunk }) => chunk))
      this._write(joined, "binary", done)
    },
  })

/**
 * `body` through `out`. Not `Readable.toWeb`: a client that leaves early can
 * make it throw an uncaught error from a chunk that is still on its way.
 */
const compressed = (
  body: ReadableStream<Uint8Array>,
  out: ReturnType<(typeof compressor)["br" | "gzip"]>,
) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      out.on("data", (chunk) => {
        controller.enqueue(chunk)
        out.pause()
      })
      out.on("end", () => controller.close())
      out.pause()
      // Ties all ends: a client that leaves stops the page's render, and an
      // error on either side breaks the answer off instead of ending it.
      pipeline(
        Readable.fromWeb(body as NodeReadableStream),
        joinReady(),
        out,
        (error) => {
          if (error) controller.error(error)
        },
      )
    },
    pull: () => void out.resume(),
    cancel() {
      out.removeAllListeners("data")
      out.destroy()
    },
  })

/**
 * Compresses a page, or an answer marked with COMPRESS_HEADER, chunk by chunk
 * on its way out. Everything else goes out as it came.
 */
export function compressResponse(
  request: Request,
  response: Response,
): Response {
  const { body, headers, status, statusText } = response
  const marked = headers.has(COMPRESS_HEADER)
  if (marked) headers.delete(COMPRESS_HEADER)
  const encoding = pickEncoding(request.headers.get("accept-encoding") ?? "")
  if (
    !body ||
    !encoding ||
    !(marked || headers.get("content-type")?.startsWith("text/html")) ||
    !askedByMember(request) ||
    headers.has("content-encoding") ||
    /\bno-transform\b/i.test(headers.get("cache-control") ?? "")
  )
    return response

  let out: ReturnType<(typeof compressor)[typeof encoding]>
  try {
    out = compressor[encoding]()
  } catch {
    // Out of memory, most likely. The plain page still works.
    return response
  }
  const sent = new Headers(headers)
  sent.set("content-encoding", encoding)
  sent.append("vary", "Accept-Encoding")
  sent.delete("content-length")
  return new Response(compressed(body, out), {
    status,
    statusText,
    headers: sent,
  })
}
