// The worker thread's side of preview-worker.ts: a scene in, its gzipped SVG
// out. Bundled to a string, so it can import like any other file.

import { parentPort } from "node:worker_threads"
import { gzipSync } from "node:zlib"
import { renderPreview } from "./preview-render"
import type { Reply } from "./preview-worker"

const reply = (message: Reply) => parentPort?.postMessage(message)

parentPort?.on("message", async (data: string) => {
  try {
    const svg = await renderPreview(data)
    // Sketchy paths are long and shrink to about a third.
    reply({ svg: svg === null ? null : new Uint8Array(gzipSync(svg)) })
  } catch (error) {
    reply({ error: String(error) })
  }
})
