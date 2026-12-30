import { promisify } from "node:util"
import { brotliCompress, constants, gzip } from "node:zlib"

/**
 * Set by a server fn whose answer may be compressed. Only for a long answer
 * that repeats nothing from the request, and where everyone who can write in
 * it may read all of it: the size of a compressed answer tells a little about
 * its text (the BREACH attack). Pages and the drawings list mix private and
 * shared text, so they are never compressed.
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

/** Whether the app's own code fetched this answer. */
const fetchedByApp = ({ headers }: Request) =>
  headers.get("sec-fetch-mode") === "cors" &&
  headers.get("sec-fetch-site") === "same-origin"

// Fast levels: the answer should not wait for the compressor.
const brotli = promisify(brotliCompress)
const compress = {
  br: (plain: Buffer) =>
    brotli(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 2 } }),
  gzip: (plain: Buffer) => promisify(gzip)(plain, { level: 1 }),
}

/**
 * Compresses an answer marked with COMPRESS_HEADER when the app's own code
 * fetched it. Everything else, and every page, goes out as it came.
 */
export async function compressResponse(
  request: Request,
  response: Response,
): Promise<Response> {
  const { headers } = response
  if (!headers.has(COMPRESS_HEADER)) return response
  // A page rendered from a marked answer has the mark too.
  headers.delete(COMPRESS_HEADER)
  const encoding = pickEncoding(request.headers.get("accept-encoding") ?? "")
  if (
    !encoding ||
    !fetchedByApp(request) ||
    headers.get("content-type")?.startsWith("text/html")
  )
    return response

  const plain = Buffer.from(await response.arrayBuffer())
  try {
    const body = await compress[encoding](plain)
    headers.set("content-encoding", encoding)
    headers.set("content-length", String(body.length))
    headers.append("vary", "Accept-Encoding")
    return new Response(body, response)
  } catch {
    // Out of memory, most likely. The plain answer still works.
    return new Response(plain, response)
  }
}
