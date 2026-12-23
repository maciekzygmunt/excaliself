import { zipSync } from "fflate"

// Zips the posted files (name → bytes) off the main thread and posts the
// archive back. The fastest level: most of a big export is images, which
// hardly shrink.
self.onmessage = ({ data }: MessageEvent<Record<string, Uint8Array>>) => {
  const bytes = zipSync(data, { level: 1 })
  self.postMessage(bytes, { transfer: [bytes.buffer] })
}
