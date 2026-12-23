// Room image bytes go over HTTP, not the socket: the row exists before the
// element syncs as `saved`, so peers always find bytes here. Shared by both
// entries under `src/routes/api/`: a Share link's token and a Drawing's id.

import { db } from "@/db"
import { bodyToBytes, bytesToDataUrl } from "@/features/drawings/file-bytes"
import { socketIpOf } from "@/lib/client-ip"
import { fromOwnOrigin } from "@/lib/same-origin"
import { MAX_IMAGE_BYTES, MAX_UPLOAD_BODY_BYTES } from "./image-cap"
import type { ImageRead } from "./room-file-read"
import { type StoredImage, saveRoomFile } from "./room-file-store"
import { parseFileUpload, refuseUpload, type UploadRefusal } from "./room-files"
import type { RoomJoin } from "./room-token"
import { allowImageUpload } from "./upload-rate-limit"

// One refusal for every reason, so it never leaks whether the drawing exists.
const unauthorized = () =>
  new Response("Unauthorized", {
    status: 401,
    headers: { "cache-control": "no-store" },
  })

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// Caps the bytes read; `content-length` is optional, so a chunked body could
// otherwise stream unbounded into memory. A body cut off mid-way reads as an
// empty one, which is a 400.
async function readCappedBody(
  request: Request,
  maxBytes: number,
): Promise<Buffer | "too-large"> {
  const stream = request.body
  if (!stream) return Buffer.alloc(0)

  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) return "too-large"
      chunks.push(value)
    }
  } catch {
    return Buffer.alloc(0)
  } finally {
    await reader.cancel().catch(() => {})
  }
  return Buffer.concat(chunks)
}

/** Raw bytes under an image Content-Type, or the older `{ dataUrl }` JSON. */
function parseUpload(
  fileId: string,
  contentType: string,
  bytes: Buffer,
): { status: "ok"; image: StoredImage } | UploadRefusal {
  if (contentType.startsWith("image/")) {
    const image = { fileId, mimeType: contentType, bytes }
    const refusal = refuseUpload(image, bytes.length, MAX_IMAGE_BYTES)
    return refusal ?? { status: "ok", image }
  }
  const body = parseJson(bytes.toString("utf8"))
  const parsed = parseFileUpload(fileId, body, MAX_IMAGE_BYTES)
  if (parsed.status !== "ok") return parsed
  const { mimeType } = parsed.file
  return {
    status: "ok",
    image: { fileId, mimeType, bytes: bodyToBytes(parsed.body) },
  }
}

const holdsCopy = (request: Request, etag: string) =>
  (request.headers.get("if-none-match") ?? "")
    .split(",")
    .some((held) => held.trim().replace(/^W\//, "") === etag)

/**
 * GET and POST for one entry's image route. `join` is the entry's join check,
 * so uploads are open to exactly who the socket lets edit; `read` finds an
 * image for whoever may see the drawing. No failed-lookup budget here: a late
 * joiner fetches one image each, which would starve their reconnect.
 */
export function roomFileHandlers<Params extends { fileId: string }>(entry: {
  join: (request: Request, params: Params) => Promise<RoomJoin>
  read: (
    request: Request,
    params: Params,
    withBytes: boolean,
  ) => Promise<ImageRead>
}) {
  type Input = { request: Request; params: Params }

  async function getRoomFile({ request, params }: Input): Promise<Response> {
    const { fileId } = params
    const etag = `"${fileId}"`
    const image = await entry.read(request, params, !holdsCopy(request, etag))
    if (image.status === "refused") return unauthorized()
    if (image.status === "missing")
      return new Response("Not Found", {
        status: 404,
        // Its upload may still be on the way.
        headers: { "cache-control": "no-store" },
      })

    const { mimeType, bytes, created } = image
    const headers = {
      // `fileId` is a content hash, but the blob is room-scoped: private only.
      "cache-control": "private, max-age=31536000, immutable",
      etag,
      ...(image.cookieGated && { vary: "Cookie" }),
    }
    if (!bytes) return new Response(null, { status: 304, headers })

    // Tabs from before `raw` ask for this JSON. It keeps its own URL, as
    // browsers may hold those answers for a year.
    if (!new URL(request.url).searchParams.has("raw"))
      return Response.json(
        { fileId, mimeType, dataUrl: bytesToDataUrl(mimeType, bytes), created },
        { headers },
      )
    return new Response(new Uint8Array(bytes), {
      headers: {
        ...headers,
        "content-type": mimeType,
        "x-file-created": String(created),
        // An SVG opened as a page would run its scripts on this origin.
        "content-security-policy": "default-src 'none'; sandbox",
        "content-disposition": "attachment",
        "x-content-type-options": "nosniff",
      },
    })
  }

  async function postRoomFile(input: Input): Promise<Response> {
    const { request, params } = input
    // The cookie rides along from sibling subdomains too; only reads are CORS-safe.
    if (!fromOwnOrigin(request))
      return new Response("Forbidden", { status: 403 })
    // Cheapest refusal first; the stream is capped again for undeclared bodies.
    const declaredLength = Number(request.headers.get("content-length") ?? "")
    if (
      Number.isFinite(declaredLength) &&
      declaredLength > MAX_UPLOAD_BODY_BYTES
    )
      return new Response("Payload Too Large", { status: 413 })

    const join = await entry.join(request, params)
    if (join.status !== "ok") return unauthorized()
    // A view-only link opens images but adds none.
    if (!join.identity.canEdit)
      return new Response("Forbidden", { status: 403 })
    const { roomId } = join

    // The budget is per IP per room, so it needs the resolved room.
    if (
      !allowImageUpload({
        headers: request.headers,
        socketIp: socketIpOf(request),
        roomId,
      })
    )
      return new Response("Too Many Requests", { status: 429 })

    const bytes = await readCappedBody(request, MAX_UPLOAD_BODY_BYTES)
    if (bytes === "too-large")
      return new Response("Payload Too Large", { status: 413 })

    const contentType = request.headers.get("content-type") ?? ""
    const upload = parseUpload(
      params.fileId,
      contentType.split(";")[0].trim().toLowerCase(),
      bytes,
    )
    if (upload.status === "too-large")
      return new Response("Payload Too Large", { status: 413 })
    if (upload.status === "invalid")
      return new Response("Bad Request", { status: 400 })

    // 409, not 413: the image is fine, the drawing is full.
    const saved = await saveRoomFile(db, roomId, upload.image)
    if (saved === "full")
      return new Response("Drawing image limit reached", { status: 409 })
    return new Response(null, { status: 204 })
  }

  return { getRoomFile, postRoomFile }
}
