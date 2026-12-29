// Draws previews in a worker thread: the main one also serves the live Rooms.

import { once } from "node:events"
import { Worker } from "node:worker_threads"
import workerCode from "./preview.worker.ts?worker-source"
import { renderPreview } from "./preview-render"

export type Reply = { svg: string | null } | { error: string }

/** Far over the renderer's own limit: only a stuck worker takes this long. */
const STUCK_MS = 5_000
const PAUSE_MS = 60_000

let worker: Worker | undefined
let pausedUntil = 0

function startWorker() {
  const started = new Worker(
    new URL(`data:text/javascript,${encodeURIComponent(workerCode)}`),
    { resourceLimits: { maxOldGenerationSizeMb: 256 } },
  )
  // Without a listener, a crash between drawings would end the process.
  started.on("error", () => {
    if (worker === started) worker = undefined
  })
  // The requests waiting for it keep the process alive, not the worker.
  started.unref()
  return started
}

/**
 * {@link renderPreview} in the worker. When that can't start, crashes or hangs,
 * this thread draws for a minute. Takes one scene at a time.
 */
export async function renderInWorker(data: string) {
  if (Date.now() < pausedUntil) return renderPreview(data)
  let reply: Reply
  try {
    worker ??= startWorker()
    worker.postMessage(data)
    // Rejects on the worker's "error" too.
    ;[reply] = await once(worker, "message", {
      signal: AbortSignal.timeout(STUCK_MS),
    })
  } catch (error) {
    console.warn("[preview] worker failed, drawing without it", error)
    pausedUntil = Date.now() + PAUSE_MS
    worker?.terminate()
    worker = undefined
    return renderPreview(data)
  }
  if ("error" in reply) throw new Error(reply.error)
  return reply.svg
}
