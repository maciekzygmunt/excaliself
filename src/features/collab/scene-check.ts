/**
 * How a tab finds out where its scene and the Room's differ, without sending
 * it: both hash the elements they hold into buckets by id, and only a bucket
 * whose hashes differ is looked at one element at a time.
 *
 * It goes by the scenes themselves, not by what was sent or answered, so no
 * mistake there can hide a difference.
 */

import type { SceneElement } from "./protocol"
import { isSameEdit } from "./reconcile"
import { bucketOf, hashStamp, SCENE_BUCKETS, stampOf } from "./scene-digest"
import { isSyncableElement } from "./scene-sync"

/** The buckets that differ, and the Room's copies in them, without content. */
export type SceneDifference = { buckets: number[]; elements: SceneElement[] }

/** One hash per bucket, whatever the order of the elements. */
export function hashScene(
  elements: readonly SceneElement[],
  now: number,
): number[] {
  const buckets = new Uint32Array(SCENE_BUCKETS)
  for (const element of elements) {
    if (!isSyncableElement(element, now)) continue
    // Adding wraps around, so it doesn't matter who comes first.
    buckets[bucketOf(element.id)] += hashStamp(stampOf(element))
  }
  return [...buckets]
}

/** The Room's side. */
export function compareScene(
  theirs: readonly number[],
  elements: readonly SceneElement[],
  now: number,
): SceneDifference {
  const buckets = hashScene(elements, now).flatMap((own, bucket) =>
    own === theirs[bucket] ? [] : [bucket],
  )
  if (buckets.length === 0) return { buckets, elements: [] }
  const differing = new Set(buckets)
  return {
    buckets,
    elements: elements
      .filter(
        (element) =>
          differing.has(bucketOf(element.id)) &&
          isSyncableElement(element, now),
      )
      .map(({ id, version, versionNonce, index }) => ({
        id,
        version,
        versionNonce,
        index,
      })),
  }
}

/** The tab's side: whether the Room holds another copy of an element, or none. */
export function differsIn({ buckets, elements }: SceneDifference) {
  const differing = new Set(buckets)
  const rooms = new Map(elements.map((element) => [element.id, element]))
  return (element: SceneElement) => {
    if (!differing.has(bucketOf(element.id))) return false
    const own = rooms.get(element.id)
    return !own || !isSameEdit(own, element)
  }
}
