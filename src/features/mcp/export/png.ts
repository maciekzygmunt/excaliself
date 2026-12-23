// An exported SVG as PNG bytes. Rendering can take seconds of CPU, so it runs
// in a worker thread: the main one also serves the live Rooms.

import { Worker } from "node:worker_threads"
import { fontPath } from "./fonts"
import { createRasterizer, type Rasterize } from "./rasterizer.js"
import rasterizerSource from "./rasterizer.js?raw"

type Reply = { id: number; png?: Uint8Array; error?: string }

const WORKER_SOURCE = `${rasterizerSource}
import { parentPort, workerData } from "node:worker_threads"
serveRasterizer(parentPort, workerData)`

/** Far over the slowest real render, so a stuck one can't block the rest. */
const DEADLINE_MS = 120_000

let rasterizer: Promise<Rasterize> | undefined
let inProcess: Rasterize | undefined

/** Resolves once the worker runs. Rejects if it can't start. */
function startWorker(): Promise<Rasterize> {
  const jobs = new Map<
    number,
    { resolve: (png: Uint8Array) => void; reject: (error: Error) => void }
  >()
  let nextId = 0
  return new Promise((started, failed) => {
    // From source text, so a build has no worker file to emit or find.
    const worker = new Worker(
      new URL(`data:text/javascript,${encodeURIComponent(WORKER_SOURCE)}`),
      { workerData: import.meta.url },
    )
    let running = true
    let deadline: NodeJS.Timeout | undefined
    // Called as each render starts, or when none is left. An idle worker
    // doesn't keep the process alive.
    const nextJob = () => {
      clearTimeout(deadline)
      if (jobs.size === 0) return worker.unref()
      worker.ref()
      deadline = setTimeout(() => worker.terminate(), DEADLINE_MS)
    }
    // A crash is an "error", then an "exit": only the first counts, since a
    // new worker may be running by the second.
    const stopped = (error: Error) => {
      if (!running) return
      running = false
      clearTimeout(deadline)
      rasterizer = undefined
      failed(error)
      for (const { reject } of jobs.values()) reject(error)
      jobs.clear()
    }
    worker.on("error", stopped)
    worker.on("exit", (code) =>
      stopped(new Error(`The PNG renderer stopped (code ${code}).`)),
    )
    worker.on("message", (message: "ready" | Reply) => {
      if (message === "ready") {
        nextJob()
        started(
          (svg, fontPaths) =>
            new Promise((resolve, reject) => {
              const id = nextId++
              jobs.set(id, { resolve, reject })
              if (jobs.size === 1) nextJob()
              worker.postMessage({ id, svg, fontPaths })
            }),
        )
        return
      }
      const job = jobs.get(message.id)
      jobs.delete(message.id)
      nextJob()
      if (message.png) job?.resolve(message.png)
      else job?.reject(new Error(message.error))
    })
  })
}

/** The SVG (from renderSvg with target "png") as PNG bytes. */
export async function rasterize(svg: string, fontFiles: string[]) {
  rasterizer ??= startWorker()
  const starting = rasterizer
  let render: Rasterize
  try {
    render = await starting
  } catch (error) {
    if (rasterizer === starting) rasterizer = undefined
    // No threads here: render on this one, and try a worker again next time.
    console.warn("[mcp] PNG worker didn't start:", error)
    inProcess ??= createRasterizer(import.meta.url)
    render = inProcess
  }
  return render(svg, fontFiles.map(fontPath))
}
