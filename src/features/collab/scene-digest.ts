/**
 * A tab that joins mostly holds the Room's scene already, so it says what it
 * has and gets only the rest. Both sides split their live elements into
 * buckets by id and digest each one: a bucket that matches stays off the wire.
 *
 * Tombstones are left out, as a visitor's copy may lack them. The Room always
 * sends those.
 */

import type { SceneElement } from "./protocol"

const BUCKETS = 64

function hash(text: string, seed: number, factor: number): number {
  let h = seed
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), factor)
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return h ^ (h >>> 16)
}

/** Which bucket an element is in, whatever its version. */
export const bucketOf = (id: string) =>
  (hash(id, 0x811c9dc5, 0x01000193) >>> 0) % BUCKETS

const toText = (half: number) => (half >>> 0).toString(36).padStart(7, "0")

/**
 * 64 bits per bucket, whatever the order of the elements, joined by dots. Safe
 * in a URL. The index counts too, as it can change without a new version.
 */
export function digestScene(elements: readonly SceneElement[]): string {
  const high = new Int32Array(BUCKETS)
  const low = new Int32Array(BUCKETS)
  for (const { id, version, versionNonce, index, isDeleted } of elements) {
    if (isDeleted) continue
    const text = `${version},${versionNonce},${index},${id}`
    const bucket = bucketOf(id)
    high[bucket] += hash(text, 0x9747b28c, 0x01000193)
    low[bucket] += hash(text, 0x41c6ce57, 0x5bd1e995)
  }
  return Array.from(high, (half, bucket) =>
    half === 0 && low[bucket] === 0 ? "" : toText(half) + toText(low[bucket]),
  ).join(".")
}

/**
 * The buckets a joiner holds exactly as the Room does. None if the scene isn't
 * in index order, as the joiner puts its two parts back together by index.
 */
export function bucketsHeld(
  have: string,
  elements: readonly SceneElement[],
): number[] {
  let last = ""
  for (const { index } of elements) {
    if (!index || index <= last) return []
    last = index
  }
  const theirs = have.split(".")
  return digestScene(elements)
    .split(".")
    .flatMap((digest, bucket) => (digest === theirs[bucket] ? [bucket] : []))
}
