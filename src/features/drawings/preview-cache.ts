// The previews all viewers share, each drawn once. Callers check who may see
// them, on every request.

const CACHE_BYTES = 32 * 1024 * 1024

/** Gzipped, or null when there is nothing to draw. */
type Svg = Uint8Array<ArrayBuffer> | null

type Entry = { version: number; svg: Promise<Svg>; bytes: number }

/** By drawing id, least recently used first. An edit replaces the entry. */
const cache = new Map<string, Entry>()
let cachedBytes = 0

function drop(id: string) {
  cachedBytes -= cache.get(id)?.bytes ?? 0
  cache.delete(id)
}

/** The preview of the scene saved at `updatedAt`, drawn or being drawn. */
export function cachedPreview(id: string, updatedAt: Date) {
  const entry = cache.get(id)
  if (entry?.version !== updatedAt.getTime()) return
  // The most recently used goes last.
  cache.delete(id)
  cache.set(id, entry)
  return entry.svg
}

/** Draws that preview for everyone who asks from now on, unless it is there. */
export function sharePreview(
  id: string,
  updatedAt: Date,
  draw: () => Promise<Svg>,
) {
  const cached = cachedPreview(id, updatedAt)
  if (cached) return cached
  drop(id)
  const entry: Entry = { version: updatedAt.getTime(), svg: draw(), bytes: 0 }
  cache.set(id, entry)
  entry.svg
    .catch(() => null)
    .then((svg) => {
      if (cache.get(id) !== entry) return
      // Only images stay. Anything else is tried again.
      if (!svg) return drop(id)
      entry.bytes = svg.byteLength
      cachedBytes += entry.bytes
      for (const oldest of cache.keys()) {
        if (cachedBytes <= CACHE_BYTES) break
        drop(oldest)
      }
    })
  return entry.svg
}
