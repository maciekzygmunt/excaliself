/**
 * Payloads of the room image endpoint, shared by server and client so they
 * agree on "well formed". The per-image cap is the instance's: `image-cap` on
 * the server, `browser-image-cap` in the browser.
 */

/** Stored image bytes per drawing (20 MB), and so the most one image can be. */
export const MAX_DRAWING_IMAGE_BYTES = 20 * 1024 * 1024

export type RoomFile = { fileId: string; mimeType: string; dataUrl: string }

/** An image on its way to the server; the mime type is read out of the URL. */
export type RoomFileUpload = { fileId: string; dataUrl: string }

/** Excalidraw's `IMAGE_MIME_TYPES`, restated: the server can't import its browser bundle. */
const IMAGE_MIME_TYPES = new Set([
  "image/svg+xml",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
  "image/x-icon",
  "image/avif",
  "image/jfif",
])

/** Upstream's `FileId` is a content hash; anything else is not one of ours. */
const FILE_ID = /^[A-Za-z0-9_-]{1,128}$/

const BASE64 = /^[A-Za-z0-9+/]*$/
const PADDED_BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

const utf8 = new TextEncoder()
// Maps every byte to one char, and only ASCII bytes to ASCII chars.
const latin1 = new TextDecoder("latin1")

/** An ASCII hex digit's value, else -1. */
function hexValue(char: number | undefined): number {
  if (char === undefined) return -1
  if (char >= 0x30 && char <= 0x39) return char - 0x30
  const lower = char | 0x20
  return lower >= 0x61 && lower <= 0x66 ? lower - 0x57 : -1
}

/**
 * `%XX` escapes as bytes, everything else as UTF-8. One pass into one buffer:
 * an upload can be millions of escapes.
 */
function percentDecode(text: string): Uint8Array {
  const input = utf8.encode(text)
  const bytes = new Uint8Array(input.length)
  let length = 0
  for (let i = 0; i < input.length; i++) {
    const high = input[i] === 0x25 ? hexValue(input[i + 1]) : -1
    const low = high < 0 ? -1 : hexValue(input[i + 2])
    if (low < 0) {
      bytes[length++] = input[i]
      continue
    }
    bytes[length++] = high * 16 + low
    i += 2
  }
  return bytes.subarray(0, length)
}

/** `base64` is unpadded and free of whitespace. */
export type DataUrlBody = { mimeType: string } & (
  | { base64: string }
  | { bytes: Uint8Array }
)

/**
 * Reads a data URL as a browser does (and as migration 0008 backfilled):
 * percent-escapes first, then base64 only if the last header param says so.
 * Excalidraw emits base64, but an imported file can keep a URL-encoded SVG.
 */
export function readDataUrl(dataUrl: string): DataUrlBody | null {
  const comma = dataUrl.indexOf(",")
  if (!dataUrl.startsWith("data:") || comma < 0) return null
  const header = dataUrl.slice("data:".length, comma).split(";")
  const mimeType = header[0].trim().toLowerCase()
  const payload = dataUrl.slice(comma + 1)
  if (header.at(-1)?.trim().toLowerCase() !== "base64")
    return { mimeType, bytes: percentDecode(payload) }

  // Plain base64, as Excalidraw writes it: nothing to unescape or copy.
  if (PADDED_BASE64.test(payload)) {
    const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0
    return unpadded(mimeType, payload.slice(0, payload.length - padding))
  }
  // Escaped non-ASCII chars fail the alphabet check, as they should.
  const base64 = latin1
    .decode(percentDecode(payload))
    .replace(/[\t\n\f\r ]/g, "")
    .replace(/={1,2}$/, "")
  return BASE64.test(base64) ? unpadded(mimeType, base64) : null
}

/** One char over a group of four holds no whole byte. */
const unpadded = (mimeType: string, base64: string): DataUrlBody | null =>
  base64.length % 4 === 1 ? null : { mimeType, base64 }

export type UploadRefusal =
  /** 400 */
  | { status: "invalid" }
  /** 413 */
  | { status: "too-large" }

export type UploadParse =
  | {
      status: "ok"
      file: RoomFile
      /** The URL already read, so storing the image doesn't read it again. */
      body: DataUrlBody
      byteLength: number
    }
  | UploadRefusal

/** What every upload must pass, however its bytes arrived. Null: it does. */
export function refuseUpload(
  { fileId, mimeType }: { fileId: string; mimeType: string },
  byteLength: number,
  maxBytes: number,
): UploadRefusal | null {
  if (
    !FILE_ID.test(fileId) ||
    !IMAGE_MIME_TYPES.has(mimeType) ||
    byteLength === 0
  )
    return { status: "invalid" }
  // Size is judged last so a malformed body reads as a 400, never a 413.
  return byteLength > maxBytes ? { status: "too-large" } : null
}

/**
 * The mime type comes from the data URL itself, so it can't disagree with the
 * bytes. `maxBytes` is the instance's image cap, or the drawing's for an import.
 */
export function parseFileUpload(
  fileId: string,
  body: unknown,
  maxBytes: number,
): UploadParse {
  if (!FILE_ID.test(fileId)) return { status: "invalid" }
  if (typeof body !== "object" || body === null) return { status: "invalid" }

  const { dataUrl } = body as { dataUrl?: unknown }
  if (typeof dataUrl !== "string") return { status: "invalid" }

  const decoded = readDataUrl(dataUrl)
  if (!decoded) return { status: "invalid" }

  const { mimeType } = decoded
  const byteLength =
    "base64" in decoded
      ? Math.floor((decoded.base64.length * 3) / 4)
      : decoded.bytes.length
  return (
    refuseUpload({ fileId, mimeType }, byteLength, maxBytes) ?? {
      status: "ok",
      file: { fileId, mimeType, dataUrl },
      body: decoded,
      byteLength,
    }
  )
}
