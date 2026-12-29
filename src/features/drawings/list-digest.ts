// Lets a tab refetch its drawings list without downloading it all again. It
// sends one number per bucket of the rows it holds, and gets back the rows of
// the buckets whose number differs on the server.

type Row = { id: string; updatedAt: Date; searchText: string }

/** With 5,000 drawings, a changed one brings about 10 rows. */
export const BUCKETS = 512

// FNV-1a, then MurmurHash3's finalizer, so sums of similar rows don't cancel.
function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

export const bucketOf = (id: string) => hash(id) % BUCKETS

/**
 * One number per bucket, from every field but `searchText`: each write of that
 * also sets `updatedAt`. The order of the rows doesn't matter.
 */
export function digestList(list: readonly Row[]): number[] {
  const sums = new Array<number>(BUCKETS).fill(0)
  for (const { searchText: _, ...row } of list) {
    // Dates as numbers: JSON takes long to print them.
    const values = Object.values(row).map((value) =>
      value instanceof Date ? value.getTime() : value,
    )
    const bucket = bucketOf(row.id)
    sums[bucket] = (sums[bucket] + hash(JSON.stringify(values))) >>> 0
  }
  return sums
}

/**
 * `list` with everything in the changed buckets replaced by `rows`. Drawings
 * edited at the same time keep their order.
 */
export function applyChanges<T extends Row>(
  list: readonly T[],
  { buckets, rows }: { buckets: number[]; rows: T[] },
): T[] {
  const changed = new Set(buckets)
  const current = new Set(rows.map(({ id }) => id))
  const merged = new Map(
    list
      .filter(({ id }) => !changed.has(bucketOf(id)) || current.has(id))
      .map((row) => [row.id, row]),
  )
  for (const row of rows) merged.set(row.id, row)
  return [...merged.values()].sort(
    (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
  )
}
