// How a member's tab applies a proposed edit to its own canvas. From there
// the canvas's usual writer (the Room, or autosave) carries it.

import type { SceneElement } from "@/features/collab/protocol"
import { missingDestination, readLinks } from "@/features/embeds/model"

/**
 * Which edit of an element this is. Both parts: two edits can share a
 * version, and the nonce picks the winner.
 */
export type Revision = { version: number; versionNonce: number }

type Versioned = Revision & { readonly id: string }

/** Recheck changed elements by revision, link destinations by availability. */
export function isStale(
  current: readonly SceneElement[],
  base: Record<string, Revision>,
  edited: readonly SceneElement[] = [],
): boolean {
  const byId = new Map(current.map((element) => [element.id, element]))
  for (const [id, { version, versionNonce }] of Object.entries(base)) {
    const element = byId.get(id)
    if (element?.version !== version || element.versionNonce !== versionNonce)
      return true
  }
  const changes = new Map(edited.map((element) => [element.id, element]))
  return edited.some(
    (element) =>
      !element.isDeleted &&
      missingDestination(
        readLinks(element),
        byId.get(element.id),
        (id) => changes.get(id) ?? byId.get(id),
      ),
  )
}

/** The scene with the edit in it: changed elements replaced in place, new ones on top. */
export function withEdit<T extends Versioned>(
  current: readonly T[],
  edited: readonly T[],
): T[] {
  const byId = new Map(edited.map((element) => [element.id, element]))
  const known = new Set(current.map(({ id }) => id))
  return [
    ...current.map((element) => byId.get(element.id) ?? element),
    ...edited.filter(({ id }) => !known.has(id)),
  ]
}
