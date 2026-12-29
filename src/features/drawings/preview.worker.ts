// The worker thread's side of preview-worker.ts. Bundled to a string, so it
// can import like any other file.

import { parentPort } from "node:worker_threads"
import { drawPreview } from "./preview-render"
import type { Reply } from "./preview-worker"

const reply = (message: Reply) => parentPort?.postMessage(message)

parentPort?.on("message", async (data: string) => {
  try {
    reply({ svg: await drawPreview(data, true) })
  } catch (error) {
    reply({ error: String(error) })
  }
})
