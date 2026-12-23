/**
 * Like `Promise.all(items.map(run))`, with at most `limit` running at once.
 * The next item starts as soon as one is done; none start after a failure.
 */
export async function mapPool<T, R>(
  items: readonly T[],
  limit: number,
  run: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  const queue = items.entries()
  let failed = false
  const worker = async () => {
    for (const [index, item] of queue) {
      try {
        results[index] = await run(item, index)
      } catch (error) {
        failed = true
        throw error
      }
      if (failed) return
    }
  }
  await Promise.all(Array.from({ length: limit }, worker))
  return results
}
