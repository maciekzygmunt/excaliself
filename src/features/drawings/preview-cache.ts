// The previews all viewers share, each drawn once.

import { promisify } from "node:util"
import { gzip } from "node:zlib"
import { eq } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings } from "@/db/schema"
import { renderInWorker } from "./preview-worker"

const compress = promisify(gzip)

const CACHE_BYTES = 32 * 1024 * 1024

type Preview = {
  /** The edit time of the scene that was drawn. */
  updatedAt: Date
  /** Gzipped, or null when there is nothing to draw. */
  svg: Uint8Array<ArrayBuffer> | null | "failed"
}

type Entry = {
  version: number
  /** Undefined when the drawing is gone by its turn. */
  preview: Promise<Preview | undefined>
  bytes: number
}

/** By drawing id, least recently used first. An edit replaces the entry. */
const cache = new Map<string, Entry>()
let cachedBytes = 0

function drop(id: string) {
  cachedBytes -= cache.get(id)?.bytes ?? 0
  cache.delete(id)
}

async function draw(db: Db, id: string) {
  // Read only at its turn, so waiting previews hold no scenes in memory.
  const [drawing] = await db
    .select({ data: drawings.data, updatedAt: drawings.updatedAt })
    .from(drawings)
    .where(eq(drawings.id, id))
  if (!drawing) return
  const { data, updatedAt } = drawing
  try {
    return { updatedAt, svg: await renderInWorker(data) }
  } catch (error) {
    console.error(`[preview] drawing ${id} did not render`, error)
    return { updatedAt, failed: true }
  }
}

async function compressed(
  drawing: ReturnType<typeof draw>,
): Promise<Preview | undefined> {
  const drawn = await drawing
  if (!drawn) return
  const { updatedAt, svg, failed } = drawn
  if (failed) return { updatedAt, svg: "failed" }
  // Sketchy paths are long and shrink to about a third.
  return { updatedAt, svg: svg ? new Uint8Array(await compress(svg)) : null }
}

let lastDrawn: Promise<unknown> = Promise.resolve()

/**
 * The drawing's preview at its edit time `version`, or a newer one. The caller
 * checks who may see it.
 */
export function sharedPreview(db: Db, id: string, version: number) {
  const cached = cache.get(id)
  if (cached?.version === version) {
    // The most recently used goes last.
    cache.delete(id)
    cache.set(id, cached)
    return cached.preview
  }
  drop(id)
  // One at a time, but the next needn't wait for the gzip.
  const drawing = lastDrawn.then(() => draw(db, id))
  lastDrawn = drawing.catch(() => undefined)
  const preview = compressed(drawing)
  const entry: Entry = { version, preview, bytes: 0 }
  cache.set(id, entry)
  preview
    .catch(() => undefined)
    .then((drawn) => {
      if (cache.get(id) !== entry) return
      // Only images stay. Anything else is asked for again.
      if (!drawn?.svg || drawn.svg === "failed") return drop(id)
      entry.version = drawn.updatedAt.getTime()
      entry.bytes = drawn.svg.byteLength
      cachedBytes += entry.bytes
      for (const oldest of cache.keys()) {
        if (cachedBytes <= CACHE_BYTES) break
        drop(oldest)
      }
    })
  return preview
}
