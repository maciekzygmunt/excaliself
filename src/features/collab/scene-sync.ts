/**
 * What a tab puts on the wire, ported from upstream's `Collab`/`Portal`. A
 * scene-version gate skips no-op `onChange`s; a per-element gate picks what changed.
 */

import { exceedsFrameCap, MAX_FRAME_BYTES, utf8ByteLength } from "./frame-cap"
import type { SceneElement } from "./protocol"
import {
  getSceneVersion,
  isSameEdit,
  shouldDiscardRemoteElement,
} from "./reconcile"

/** How long after a broadcast a tab resends what the Room hasn't confirmed. */
export const FULL_SYNC_INTERVAL_MS = 20_000

/** Upstream's `DELETED_ELEMENT_TIMEOUT`. */
export const DELETED_ELEMENT_TIMEOUT_MS = 24 * 60 * 60 * 1000

/**
 * Tombstones stop syncing after a day; unstamped ones always sync. The Room
 * sends peers only these, so a guest never gets older deletions, except of an
 * element still on their canvas.
 */
export function isSyncableElement(element: SceneElement, now: number): boolean {
  if (!element.isDeleted) return true
  return typeof element.updated === "number"
    ? element.updated > now - DELETED_ELEMENT_TIMEOUT_MS
    : true
}

/** A `SCENE_UPDATE` ready to send, and what it carries. */
export type SceneFrame = {
  seq: number
  elements: readonly SceneElement[]
  json: string
}

const frameJson = (seq: number, parts: readonly string[]) =>
  `{"type":"SCENE_UPDATE","payload":{"seq":${seq},"elements":[${parts.join(",")}]}}`
/** Room enough for the frame around the elements, and then some. */
const FRAME_ENVELOPE_BYTES = 128

/**
 * `SCENE_UPDATE` frames for the elements, serialized and under the server cap,
 * numbered from `firstSeq`.
 * An oversized frame closes the socket (1009), and resending it on reconnect
 * would loop forever.
 */
export function splitSceneFrames(
  elements: readonly SceneElement[],
  firstSeq: number,
  maxBytes: number = MAX_FRAME_BYTES,
): SceneFrame[] {
  if (elements.length === 0) return []
  const budget = maxBytes - FRAME_ENVELOPE_BYTES

  // Fast path for ordinary deltas, using the server's own size check.
  const parts = elements.map((element) => JSON.stringify(element))
  if (!exceedsFrameCap(parts.join(","), budget))
    return [{ seq: firstSeq, elements, json: frameJson(firstSeq, parts) }]

  const frames: SceneFrame[] = []
  let frame: number[] = []
  let frameBytes = 0
  const push = () => {
    const seq = firstSeq + frames.length
    frames.push({
      seq,
      elements: frame.map((i) => elements[i]),
      json: frameJson(
        seq,
        frame.map((i) => parts[i]),
      ),
    })
  }
  for (const [i, part] of parts.entries()) {
    const bytes = utf8ByteLength(part) + 1 // the comma
    // One element over the cap can't be split; drop it rather than kill the session.
    if (bytes > budget) {
      console.warn(
        `[collab] element ${elements[i].id} is ${bytes} bytes — too large for one frame, not synced`,
      )
      continue
    }
    if (frame.length > 0 && frameBytes + bytes > budget) {
      push()
      frame = []
      frameBytes = 0
    }
    frame.push(i)
    frameBytes += bytes
  }
  if (frame.length > 0) push()
  return frames
}

/** What the merge goes by. A copy, as the canvas changes elements in place. */
const stampOf = (element: SceneElement): SceneElement => ({
  id: element.id,
  version: element.version,
  versionNonce: element.versionNonce,
  index: element.index,
})

export function createSceneBroadcaster(now: () => number = () => Date.now()) {
  /** The version of each element as last sent or received. */
  const roomElementVersions = new Map<string, number>()
  /** Stamps of the copies the Room holds, going by its frames and answers. */
  const roomCopies = new Map<string, SceneElement>()
  /** Stamps in the frames without an answer yet, oldest first. */
  const unanswered = new Map<number, SceneElement[]>()
  /** Everything below this has already been sent or received. */
  let lastSceneVersion = -1

  const isUnsent = (element: SceneElement) =>
    (roomElementVersions.get(element.id) ?? -1) < element.version

  const isUnconfirmed = (element: SceneElement) => {
    const rooms = roomCopies.get(element.id)
    return !rooms || !isSameEdit(rooms, element)
  }

  function select(
    elements: readonly SceneElement[],
    isOwed: (element: SceneElement) => boolean,
  ) {
    const at = now()
    const selected = elements.filter(
      (element) => isSyncableElement(element, at) && isOwed(element),
    )
    for (const element of selected) {
      roomElementVersions.set(element.id, element.version)
    }
    return selected
  }

  return {
    /** Changed elements, or null if the scene hasn't moved (no echo of remote updates). */
    delta(elements: readonly SceneElement[]): SceneElement[] | null {
      const version = getSceneVersion(elements)
      if (version <= lastSceneVersion) return null
      lastSceneVersion = version
      return select(elements, isUnsent)
    },

    /** After SCENE_INIT: what the room lacks, even if the scene hasn't moved. */
    catchUp(elements: readonly SceneElement[]): SceneElement[] {
      lastSceneVersion = Math.max(lastSceneVersion, getSceneVersion(elements))
      return select(elements, isUnsent)
    },

    /**
     * Every element the Room may hold another copy of, or none. It lacks this
     * one if it dropped or refused the frame, or if a merge changed it here.
     * Where its own is newer, it answers with that. The rest need no resend:
     * the Room skips a copy it already has.
     */
    unconfirmed(elements: readonly SceneElement[]): SceneElement[] {
      lastSceneVersion = Math.max(lastSceneVersion, getSceneVersion(elements))
      return select(elements, isUnconfirmed)
    },

    sent(seq: number, elements: readonly SceneElement[]) {
      unanswered.set(seq, elements.map(stampOf))
    },

    /**
     * The Room took in this frame. A copy it turned down lost to one it had
     * sent here before this answer. Earlier frames won't be answered anymore.
     */
    acknowledged(seq: number) {
      for (const sent of unanswered.get(seq) ?? [])
        if (!shouldDiscardRemoteElement({}, roomCopies.get(sent.id), sent))
          roomCopies.set(sent.id, sent)
      for (const earlier of unanswered.keys())
        if (earlier <= seq) unanswered.delete(earlier)
    },

    /**
     * Call before `updateScene`, whose sync `onChange` would echo the merge.
     * True if this tab kept a copy the Room's rule turns down, of an element
     * being edited here: the Room won't send its own again unless this tab syncs.
     */
    received(
      remote: readonly SceneElement[],
      reconciled: readonly SceneElement[],
    ): boolean {
      const kept = new Map(reconciled.map((element) => [element.id, element]))
      let behind = false
      for (const element of remote) {
        roomCopies.set(element.id, stampOf(element))
        const winner = kept.get(element.id)
        if (winner && shouldDiscardRemoteElement({}, element, winner))
          behind = true
        // A local copy that won the merge (e.g. a version tie) is news to the room.
        if (winner?.versionNonce !== element.versionNonce) continue
        const known = roomElementVersions.get(element.id) ?? -1
        if (element.version > known)
          roomElementVersions.set(element.id, element.version)
      }
      lastSceneVersion = getSceneVersion(reconciled)
      return behind
    },
  }
}
