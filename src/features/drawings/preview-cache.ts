// The rendered previews all viewers share, and the queue that makes them.

import { eq } from "drizzle-orm"
import type { Db } from "@/db"
import { drawings } from "@/db/schema"
import { renderInWorker } from "./preview-worker"

const CACHE_BYTES = 32 * 1024 * 1024

/** How long a scene that did not render is left alone, in seconds. */
export const FAILED_SECONDS = 300

type Preview = {
  /** The edit time of the scene that was drawn. */
  updatedAt: Date
  /** Gzipped, or null when there is nothing to draw. */
  svg: Uint8Array<ArrayBuffer> | null | "failed"
}

async function drawPreview(db: Db, id: string): Promise<Preview | undefined> {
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
    return { updatedAt, svg: "failed" }
  }
}

type Entry = {
  version: number
  /** Undefined when the drawing is gone by its turn. */
  preview: Promise<Preview | undefined>
  /** Draws it at its first call. Never rejects. */
  draw: () => Promise<unknown>
  waiting: boolean
  bytes: number
  expires: number
}

/** By drawing id, least recently used first. An edit replaces the entry. */
const cache = new Map<string, Entry>()
let cachedBytes = 0

function drop(id: string) {
  cachedBytes -= cache.get(id)?.bytes ?? 0
  cache.delete(id)
}

function createEntry(db: Db, id: string, version: number) {
  let start = () => {}
  const entry: Entry = {
    version,
    preview: new Promise((resolve) => {
      start = () => resolve(drawPreview(db, id))
    }),
    draw: async () => {
      if (!entry.waiting) return
      entry.waiting = false
      start()
      // A failed query rejects for the viewers, who may retry at once.
      const preview = await entry.preview.catch(() => undefined)
      if (cache.get(id) !== entry) return
      if (!preview) return drop(id)
      const { updatedAt, svg } = preview
      // An edit while it waited is in the image already.
      entry.version = updatedAt.getTime()
      if (svg === "failed") entry.expires = Date.now() + FAILED_SECONDS * 1000
      else if (svg) {
        entry.bytes = svg.byteLength
        cachedBytes += entry.bytes
      }
      for (const oldest of cache.keys()) {
        if (cachedBytes <= CACHE_BYTES) break
        drop(oldest)
      }
    },
    waiting: true,
    bytes: 0,
    expires: Number.POSITIVE_INFINITY,
  }
  return entry
}

/** Each member's waiting previews. */
const queue = new Map<string, Entry[]>()
let drawing = false

/**
 * One preview at a time, next the member's who used the least time so far: one
 * with slow scenes waits for the others, not they for each of those scenes.
 */
async function drawQueue() {
  if (drawing) return
  drawing = true
  const used = new Map<string, number>()
  const usedBy = (userId: string) => used.get(userId) ?? 0
  while (queue.size > 0) {
    const [userId, entries] = [...queue].reduce((least, other) =>
      usedBy(other[0]) < usedBy(least[0]) ? other : least,
    )
    const entry = entries.shift()
    if (entries.length === 0) queue.delete(userId)
    const start = performance.now()
    await entry?.draw()
    used.set(userId, usedBy(userId) + performance.now() - start)
  }
  drawing = false
}

/**
 * The drawing's preview at its edit time `version`, drawn once for all its
 * viewers. The caller has checked that `userId` may see it.
 */
export function sharedPreview(
  db: Db,
  userId: string,
  id: string,
  version: number,
) {
  let entry = cache.get(id)
  if (entry?.version !== version || entry.expires < Date.now()) {
    drop(id)
    entry = createEntry(db, id, version)
  }
  // The most recently used goes last.
  cache.delete(id)
  cache.set(id, entry)
  // Also when another member waits for it: whoever is first draws it.
  if (entry.waiting) {
    const mine = queue.get(userId)
    if (mine) mine.push(entry)
    else queue.set(userId, [entry])
    drawQueue()
  }
  return entry.preview
}
