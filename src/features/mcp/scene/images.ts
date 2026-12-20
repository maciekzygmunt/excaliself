// edit_drawing's images: data URLs an AI client sends, planned as image
// elements whose bytes wait with the Proposal. On Apply, the tab adds the
// files, and the Room upload or solo save stores them like a pasted image.

import { createHash } from "node:crypto"
import { z } from "zod"
import type { SceneElement } from "@/features/collab/protocol"
import {
  MAX_DRAWING_IMAGE_BYTES,
  parseFileUpload,
  type RoomFile,
} from "@/features/collab/room-files"
import { bytesToDataUrl, dataUrlToBytes } from "@/features/drawings/file-bytes"
import { baseElement, DEFAULT_STYLE, newId } from "./elements"
import { coordinate, SceneInputError, size } from "./skeleton"

/**
 * Fixed, unlike the instance's `MAX_IMAGE_MB`: the 4 MB call leaves room for
 * no more.
 */
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024

// Excalidraw's DEFAULT_MAX_IMAGE_WIDTH_OR_HEIGHT, for a pasted image.
const MAX_NATURAL_SIDE = 1440

export const imagePlacement = z.object({
  dataUrl: z
    .string()
    .describe(
      `The image as a data URL, e.g. "data:image/png;base64,…": PNG, JPEG, GIF, WebP, SVG, BMP, ICO, or AVIF, up to ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`,
    ),
  x: coordinate.describe("Left edge."),
  y: coordinate.describe("Top edge."),
  width: size
    .optional()
    .describe(
      `Omit width and height for the natural size, at most ${MAX_NATURAL_SIDE} on a side. Give one to keep the aspect ratio.`,
    ),
  height: size.optional(),
})

export type ImagePlacement = z.infer<typeof imagePlacement>

/** What the drawing stores now, for its image budget. */
export type StoredImages = { fileIds: ReadonlySet<string>; bytes: number }

type Size = { width: number; height: number }

const svgLength = (value: string | undefined) => {
  const match = value?.match(/^\s*([\d.]+)\s*(px)?\s*$/)
  return match ? Number(match[1]) : Number.NaN
}

/** Pixel size from the file header, or null for a type or file it can't read. */
export function naturalSize(mimeType: string, bytes: Buffer): Size | null {
  const found = ((): Size | null => {
    switch (mimeType) {
      case "image/png":
        return bytes.length >= 24 && bytes.toString("latin1", 12, 16) === "IHDR"
          ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
          : null
      case "image/gif":
        return bytes.length >= 10 && bytes.toString("latin1", 0, 4) === "GIF8"
          ? { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) }
          : null
      case "image/jpeg":
      case "image/jfif": {
        let at = 2
        while (at + 9 <= bytes.length && bytes[at] === 0xff) {
          const marker = bytes[at + 1]
          // SOF0–SOF15 carry the size; C4, C8, and CC are other segments.
          if (
            marker >= 0xc0 &&
            marker <= 0xcf &&
            ![0xc4, 0xc8, 0xcc].includes(marker)
          )
            return {
              width: bytes.readUInt16BE(at + 7),
              height: bytes.readUInt16BE(at + 5),
            }
          at += 2 + bytes.readUInt16BE(at + 2)
        }
        return null
      }
      case "image/webp": {
        if (bytes.length < 30 || bytes.toString("latin1", 8, 12) !== "WEBP")
          return null
        const chunk = bytes.toString("latin1", 12, 16)
        if (chunk === "VP8 ")
          return {
            width: bytes.readUInt16LE(26) & 0x3fff,
            height: bytes.readUInt16LE(28) & 0x3fff,
          }
        if (chunk === "VP8L") {
          const bits = bytes.readUInt32LE(21)
          return {
            width: (bits & 0x3fff) + 1,
            height: ((bits >> 14) & 0x3fff) + 1,
          }
        }
        if (chunk === "VP8X")
          return {
            width: bytes.readUIntLE(24, 3) + 1,
            height: bytes.readUIntLE(27, 3) + 1,
          }
        return null
      }
      case "image/svg+xml": {
        const tag = bytes.toString("utf8").match(/<svg\b[^>]*>/i)?.[0] ?? ""
        const attr = (name: string) =>
          tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1]
        const width = svgLength(attr("width"))
        const height = svgLength(attr("height"))
        if (width > 0 && height > 0) return { width, height }
        const box = attr("viewBox")
          ?.trim()
          .split(/[\s,]+/)
          .map(Number)
        return box?.length === 4 && box[2] > 0 && box[3] > 0
          ? { width: box[2], height: box[3] }
          : null
      }
      default:
        return null
    }
  })()
  return found && found.width > 0 && found.height > 0 ? found : null
}

/** The element's size: as given, else from the image's aspect ratio. */
function placedSize(placement: ImagePlacement, natural: Size | null) {
  const { width, height } = placement
  if (width !== undefined && height !== undefined) return { width, height }
  if (!natural) return null
  const ratio = natural.width / natural.height
  if (width !== undefined) return { width, height: width / ratio }
  if (height !== undefined) return { width: height * ratio, height }
  const scale = Math.min(
    1,
    MAX_NATURAL_SIDE / Math.max(natural.width, natural.height),
  )
  return { width: natural.width * scale, height: natural.height * scale }
}

/**
 * Image elements for the placements, and one file per distinct image. Throws
 * SceneInputError listing every problem.
 */
export function planImages(
  placements: readonly ImagePlacement[],
  stored: StoredImages,
  scene: readonly SceneElement[],
): { elements: SceneElement[]; files: RoomFile[]; changes: string[] } {
  // A live saved image keeps its file safe from the Room's cleanup.
  const saved = new Set(
    scene
      .filter(
        (el) => el.type === "image" && !el.isDeleted && el.status === "saved",
      )
      .map((el) => el.fileId),
  )
  const errors: string[] = []
  const elements: SceneElement[] = []
  const files = new Map<string, RoomFile>()
  const changes: string[] = []
  let bytes = stored.bytes

  placements.forEach((placement, index) => {
    const where = `images[${index}]`
    // The id is checked once it is known; this only reads the data URL.
    const upload = parseFileUpload(
      "_",
      { dataUrl: placement.dataUrl },
      MAX_IMAGE_BYTES,
    )
    if (upload.status === "too-large") {
      errors.push(
        `${where}: the image is over ${MAX_IMAGE_BYTES / 1024 / 1024} MB.`,
      )
      return
    }
    if (upload.status === "invalid") {
      errors.push(
        `${where}: needs a data URL with a PNG, JPEG, GIF, WebP, SVG, BMP, ICO, or AVIF image.`,
      )
      return
    }
    const { mimeType } = upload.file
    const data = dataUrlToBytes(placement.dataUrl)
    const size = placedSize(placement, naturalSize(mimeType, data))
    if (!size) {
      errors.push(
        `${where}: can't read the image's size; give width and height.`,
      )
      return
    }
    // A content hash, as Excalidraw names a pasted file.
    const fileId = createHash("sha1").update(data).digest("hex")
    if (!files.has(fileId)) {
      if (!stored.fileIds.has(fileId)) bytes += data.length
      // Sent even when stored: the applying tab may not have the bytes.
      // Base64, as the editor and the stored files have it.
      files.set(fileId, {
        fileId,
        mimeType,
        dataUrl: bytesToDataUrl(mimeType, data),
      })
    }
    elements.push({
      ...baseElement(
        newId(),
        "image",
        { x: placement.x, y: placement.y, ...size },
        { ...DEFAULT_STYLE, strokeColor: "transparent" },
        { roundness: null, boundElements: [] },
      ),
      fileId,
      // Pending: the tab's Room upload or solo save stores it, as a paste.
      // Saved: other tabs fetch the stored bytes.
      status: saved.has(fileId) ? "saved" : "pending",
      scale: [1, 1],
      crop: null,
    })
    changes.push(
      `Add image ${Math.round(size.width)} × ${Math.round(size.height)} at (${placement.x}, ${placement.y})`,
    )
  })

  if (bytes > MAX_DRAWING_IMAGE_BYTES)
    errors.push(
      `The drawing would hold over ${MAX_DRAWING_IMAGE_BYTES / 1024 / 1024} MB of images, the most it can hold.`,
    )
  if (errors.length > 0) throw new SceneInputError(errors.join("\n"))
  return { elements, files: [...files.values()], changes }
}
