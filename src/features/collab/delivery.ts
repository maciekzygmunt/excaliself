/**
 * Which of this tab's edits the Room may not have. A `socket.send` proves
 * nothing, as a stalled connection takes it too; the Room's SCENE_ACK does.
 *
 * Edits are tracked, not versions compared: a merge raises versions as well,
 * when it repairs an element or its place in the order.
 */

import type { SceneElement } from "./protocol"
import { getSceneVersion, shouldDiscardRemoteElement } from "./reconcile"
import { isSyncableElement } from "./scene-sync"

/** An answer that takes longer than this is worth telling the user about. */
export const SLOW_ACK_MS = 3_000

/** Whether the Room would pick this tab's copy over its own. */
const isNews = (mine: SceneElement, rooms: SceneElement | undefined) =>
  !rooms || shouldDiscardRemoteElement({}, mine, rooms)

const byId = (elements: readonly SceneElement[]) =>
  new Map(elements.map((element) => [element.id, element]))

export function createDelivery(now: () => number = () => Date.now()) {
  /** The scene as last looked at: element id → version. */
  const seen = new Map<string, number>()
  let sceneVersion = -1
  /** Element id → the number of its latest edit. Kept through an outage. */
  const unsaved = new Map<string, number>()
  let edits = 0
  /** Everything edited here since the drawing was opened. */
  const touched = new Set<string>()
  /** What the Room has, or may have. */
  let inRoom = new Set<string>()
  /** Frames without an answer yet, oldest first. */
  const unanswered = new Map<
    number,
    { edits: [id: string, edit: number][]; sentAt: number }
  >()

  const look = (elements: readonly SceneElement[]) => {
    sceneVersion = getSceneVersion(elements)
    for (const { id, version } of elements) seen.set(id, version)
  }

  return {
    /** The scene as opened, all of it stored. */
    open(elements: readonly SceneElement[]) {
      look(elements)
      inRoom = new Set(elements.map((element) => element.id))
      unsaved.clear()
      touched.clear()
    },

    /** On each `onChange`. */
    changed(elements: readonly SceneElement[]) {
      if (getSceneVersion(elements) === sceneVersion) return
      for (const { id, version, isDeleted } of elements) {
        if (seen.get(id) === version) continue
        touched.add(id)
        // Drawn and deleted again before it was sent: nothing to lose.
        if (isDeleted && !inRoom.has(id)) unsaved.delete(id)
        else unsaved.set(id, ++edits)
      }
      // A click without a drag adds a shape and takes it out again, undeleted.
      if (unsaved.size > 0) {
        const present = byId(elements)
        for (const id of unsaved.keys())
          if (!present.has(id)) unsaved.delete(id)
      }
      look(elements)
    },

    /**
     * Before there is a Room: autosave starts a save, with every edit so far.
     * Call the result once the server has stored it.
     */
    saving() {
      const latest = edits
      return () => {
        for (const [id, edit] of unsaved) {
          if (edit > latest) continue
          unsaved.delete(id)
          inRoom.add(id)
        }
      }
    },

    /** The Room's whole scene. It may have restarted without some edits. */
    joined(rooms: readonly SceneElement[], mine: readonly SceneElement[]) {
      const at = now()
      const roomsById = byId(rooms)
      inRoom = new Set(roomsById.keys())
      unsaved.clear()
      for (const element of mine) {
        if (!touched.has(element.id)) continue
        const known = roomsById.get(element.id)
        if (!known && element.isDeleted) continue
        if (isSyncableElement(element, at) && isNews(element, known))
          unsaved.set(element.id, ++edits)
      }
    },

    /** Elements from the Room. An edit they beat is settled. */
    received(rooms: readonly SceneElement[], mine: readonly SceneElement[]) {
      const mineById = unsaved.size > 0 ? byId(mine) : null
      for (const element of rooms) {
        inRoom.add(element.id)
        const own = mineById?.get(element.id)
        if (own && !isNews(own, element)) unsaved.delete(element.id)
      }
    },

    /** The scene after a merge, whose changes aren't edits. */
    merged: look,

    sent(seq: number, elements: readonly SceneElement[]) {
      const carried: [string, number][] = []
      for (const { id } of elements) {
        inRoom.add(id)
        const edit = unsaved.get(id)
        if (edit !== undefined) carried.push([id, edit])
      }
      unanswered.set(seq, { edits: carried, sentAt: now() })
    },

    /** Frames keep their order, so earlier ones still unanswered were refused. */
    acknowledged(seq: number) {
      // Not if it was edited again since.
      for (const [id, edit] of unanswered.get(seq)?.edits ?? [])
        if (unsaved.get(id) === edit) unsaved.delete(id)
      for (const earlier of unanswered.keys())
        if (earlier <= seq) unanswered.delete(earlier)
    },

    /** The connection is gone, and its answers with it. */
    disconnected() {
      unanswered.clear()
    },

    isUnsaved: () => unsaved.size > 0,

    /** Whether the Room has yet to confirm the latest edit of this element. */
    isOwed: ({ id }: SceneElement) => unsaved.has(id),

    /**
     * Unsaved, and the Room's answer is late or won't come. `waiting`: edits
     * are about to go out, so it is too early to expect one.
     */
    isLate(waiting = false): boolean {
      if (unsaved.size === 0) return false
      const [oldest] = unanswered.values()
      if (!oldest) return !waiting
      return now() - oldest.sentAt >= SLOW_ACK_MS
    },
  }
}
