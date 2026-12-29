// Renders previews in a worker thread: the main one also serves the live
// Rooms.

import { once } from "node:events"
import { Worker } from "node:worker_threads"
import workerCode from "./preview.worker.ts?worker-source"

export type Reply = { svg: Uint8Array<ArrayBuffer> | null } | { error: string }

/** 5,000 elements take 0.4 s, and up to 6.5 s on a slow, busy server. */
const DEADLINE_MS = 10_000

let worker: Worker | undefined

function startWorker() {
  const started = new Worker(
    new URL(`data:text/javascript,${encodeURIComponent(workerCode)}`),
    // A small scene can ask for endless shapes, so it runs out of memory here
    // and not in the whole server. 20,000 elements fit.
    { resourceLimits: { maxOldGenerationSizeMb: 256 } },
  )
  // Without a listener, a crash between renders would end the process.
  started.on("error", () => {
    if (worker === started) worker = undefined
  })
  // The requests waiting for it keep the process alive, not the worker.
  started.unref()
  return started
}

/**
 * The scene's gzipped SVG, or null when there is nothing to draw. Rejects when
 * it fails or takes too long; a stuck worker is stopped and the next call
 * starts a new one. Takes one scene at a time.
 */
export async function renderInWorker(data: string) {
  worker ??= startWorker()
  const current = worker
  let reply: Reply
  try {
    current.postMessage(data)
    // Rejects on the worker's "error" too.
    ;[reply] = await once(current, "message", {
      signal: AbortSignal.timeout(DEADLINE_MS),
    })
  } catch (error) {
    worker = undefined
    // Waits, so two workers never add up their memory.
    await current.terminate()
    throw error
  }
  if ("error" in reply) throw new Error(reply.error)
  return reply.svg
}
