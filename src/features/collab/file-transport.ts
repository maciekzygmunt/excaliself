/** Client calls to the room image endpoint. */

import type { BinaryFileData } from "@excalidraw/excalidraw/types"
import type { PersistedFile } from "@/features/drawings/scene"
import { createLimit } from "@/lib/concurrency"
import { type RoomFileUpload, readDataUrl } from "./room-files"
import { type RoomPath, roomFileUrl } from "./room-url"

export type UploadOutcome =
  | "stored"
  /** 413: image payload exceeds max allowed size. Final. */
  | "too-large"
  /** 429: upload rate limit reached. Final. */
  | "rate-limited"
  /** 400: malformed payload or unsupported mime type. Final. */
  | "invalid"
  /** 409: the drawing's image cap is full. Final. */
  | "full"
  /** No verdict on the image (network, 5xx, 401); retryable. */
  | "failed"

// Few enough to leave connections for saves, and to keep a join or a big paste
// from taking the server's whole database pool.
const limit = createLimit(4)

const MAX_FETCH_ATTEMPTS = 3
const FETCH_RETRY_MS = 2_000

/**
 * The image's bytes, under its type. Not `fetch(dataUrl)`, which a
 * Content-Security-Policy added by a proxy may forbid.
 */
function toBlob(dataUrl: string): Blob | null {
  const body = readDataUrl(dataUrl)
  if (!body) return null
  if ("bytes" in body)
    return new Blob([new Uint8Array(body.bytes)], { type: body.mimeType })
  const chars = atob(body.base64)
  const bytes = new Uint8Array(chars.length)
  for (let i = 0; i < chars.length; i++) bytes[i] = chars.charCodeAt(i)
  return new Blob([bytes], { type: body.mimeType })
}

export async function uploadRoomFile(
  room: RoomPath,
  file: RoomFileUpload,
  signal?: AbortSignal,
): Promise<UploadOutcome> {
  return limit(async () => {
    const body = toBlob(file.dataUrl)
    if (!body) return "invalid"
    try {
      // The blob's type becomes the request's Content-Type.
      const response = await fetch(roomFileUrl(room, file.fileId), {
        method: "POST",
        body,
        signal,
      })
      if (response.ok) return "stored"
      if (response.status === 413) return "too-large"
      if (response.status === 429) return "rate-limited"
      if (response.status === 400) return "invalid"
      if (response.status === 409) return "full"
      return "failed"
    } catch {
      return "failed"
    }
  })
}

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })

/** Tries a few times; null once it gives up or `signal` aborts. */
export async function fetchRoomFile(
  source: RoomPath,
  fileId: string,
  signal?: AbortSignal,
): Promise<BinaryFileData | null> {
  for (let attempt = 1; !signal?.aborted; attempt++) {
    try {
      return await limit(async () => {
        const response = await fetch(`${roomFileUrl(source, fileId)}?raw=1`, {
          signal,
        })
        if (!response.ok) throw new Error(`Image answered ${response.status}`)
        const blob = await response.blob()
        // A proxy's sign-in page also answers 200.
        if (!blob.type.startsWith("image/") || blob.size === 0)
          throw new Error(`Image answered ${blob.type}`)
        // Casts to excalidraw's branded types.
        return {
          id: fileId as BinaryFileData["id"],
          mimeType: blob.type as BinaryFileData["mimeType"],
          dataURL: (await readAsDataUrl(blob)) as BinaryFileData["dataURL"],
          created: Number(response.headers.get("x-file-created")) || 0,
        }
      })
    } catch {
      if (attempt === MAX_FETCH_ATTEMPTS) return null
      await new Promise((resolve) => setTimeout(resolve, FETCH_RETRY_MS))
    }
  }
  return null
}

/** All of a drawing's stored images, for a full copy of it. Throws if one fails. */
export function fetchRoomFiles(
  source: RoomPath,
  fileIds: readonly string[],
  signal?: AbortSignal,
): Promise<PersistedFile[]> {
  return Promise.all(
    fileIds.map(async (fileId) => {
      const file = await fetchRoomFile(source, fileId, signal)
      if (!file) throw new Error(`Image ${fileId} did not load`)
      const { mimeType, dataURL: dataUrl, created } = file
      return { fileId, mimeType, dataUrl, createdAt: new Date(created) }
    }),
  )
}
