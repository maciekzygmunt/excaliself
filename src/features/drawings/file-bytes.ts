// drawing_files stores raw bytes; clients get them back as base64 data URLs.
// Server-only: Buffer has no browser counterpart.

import { type DataUrlBody, readDataUrl } from "@/features/collab/room-files"

/** The bytes of a data URL `readDataUrl` or `parseFileUpload` has read. */
export const bodyToBytes = (body: DataUrlBody): Buffer =>
  "base64" in body
    ? Buffer.from(body.base64, "base64")
    : Buffer.from(body.bytes)

export function dataUrlToBytes(dataUrl: string): Buffer {
  const body = readDataUrl(dataUrl)
  if (!body) throw new Error("Not a data URL")
  return bodyToBytes(body)
}

export function bytesToDataUrl(mimeType: string, bytes: Buffer): string {
  return `data:${mimeType};base64,${bytes.toString("base64")}`
}
