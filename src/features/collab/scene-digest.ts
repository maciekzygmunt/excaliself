/**
 * A tab that joins mostly holds the Room's scene already, so it says what it
 * has and gets only the rest. Both sides split their live elements into
 * buckets by id and digest each one: a bucket that matches stays off the wire.
 * The tab puts the whole scene back together and checks it against the Room's
 * digest of all of it. If that fails, it joins again for the whole scene.
 *
 * Tombstones are left out, as a visitor's copy may lack them. The Room always
 * sends those.
 */

import type { SceneElement } from "./protocol"
import { orderByFractionalIndex } from "./reconcile"

export const SCENE_BUCKETS = 64
/** Per bucket. Short, as it goes in a URL: about 25 bits. */
const BUCKET_CHARS = 5

/** What a tab holds, in a few hundred characters that are safe in a URL. */
export const DIGEST_CHARS = SCENE_BUCKETS * BUCKET_CHARS

/** `SCENE_INIT` without what the tab holds. */
export type PartialScene = {
  /** The rest, with every tombstone. */
  elements: SceneElement[]
  /** The buckets left out. */
  same: number[]
  /** The Room's, of every element, tombstones too. */
  digest: string
}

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
  (hash(id, 0x811c9dc5, 0x01000193) >>> 0) % SCENE_BUCKETS

/** Tells copies apart. The index can change without a new version. */
export const stampOf = ({ id, version, versionNonce, index }: SceneElement) =>
  `${version},${versionNonce},${index},${id}`
export const hashStamp = (stamp: string) => hash(stamp, 0x9747b28c, 0x01000193)

const toText = (n: number, chars: number) =>
  (n >>> 0).toString(36).padStart(chars, "0")

/** Whatever the order. */
export function digestScene(elements: readonly SceneElement[]) {
  const buckets = new Int32Array(SCENE_BUCKETS)
  let high = 0
  let low = 0
  for (const element of elements) {
    const text = stampOf(element)
    const half = hashStamp(text)
    if (!element.isDeleted) buckets[bucketOf(element.id)] += half
    high = (high + half) | 0
    low = (low + hash(text, 0x41c6ce57, 0x5bd1e995)) | 0
  }
  return {
    /** Of the live elements, `DIGEST_CHARS` long. */
    buckets: Array.from(buckets, (n) => toText(n >>> 7, BUCKET_CHARS)).join(""),
    /** Of all of them. */
    whole: toText(high, 7) + toText(low, 7),
  }
}

/** Layers follow the index, and no two elements share one. */
function isInOrder(elements: readonly SceneElement[]): boolean {
  let last = ""
  for (const { index } of elements) {
    if (!index || index <= last) return false
    last = index
  }
  return true
}

/**
 * The Room's side: what a joiner that holds `have` needs. Null if that is the
 * whole scene, also when `have` was cut short on its way, or when the scene
 * couldn't be put back in order.
 */
export function withoutHeld(
  elements: readonly SceneElement[],
  have: string,
): PartialScene | null {
  if (have.length !== DIGEST_CHARS || !isInOrder(elements)) return null
  const { buckets, whole } = digestScene(elements)
  const same = new Set<number>()
  for (let bucket = 0; bucket < SCENE_BUCKETS; bucket++) {
    const at = bucket * BUCKET_CHARS
    const end = at + BUCKET_CHARS
    if (buckets.slice(at, end) === have.slice(at, end)) same.add(bucket)
  }
  if (same.size === 0) return null
  return {
    elements: elements.filter(
      (el) => el.isDeleted || !same.has(bucketOf(el.id)),
    ),
    same: [...same],
    digest: whole,
  }
}

/**
 * The tab's side: the Room's whole scene, from the elements the tab said it
 * holds and the rest. Null if it isn't exactly that scene.
 */
export function withHeld(
  { elements, same, digest }: PartialScene,
  held: readonly SceneElement[],
): SceneElement[] | null {
  const buckets = new Set(same)
  const scene = orderByFractionalIndex([
    ...held.filter((el) => buckets.has(bucketOf(el.id))),
    ...elements,
  ])
  return digestScene(scene).whole === digest ? scene : null
}
