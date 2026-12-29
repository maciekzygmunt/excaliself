import type { SceneElement } from "./protocol"
import { shouldDiscardRemoteElement } from "./reconcile"

/** A merge walks the whole scene, so a busy Room's edits share one. */
export const MERGE_INTERVAL_MS = 50

/**
 * The Room's edits on their way to the canvas. One that comes alone merges at
 * once; those that follow within the interval wait and merge together. Only the
 * newest copy of an element waits, by the merge's own rule, so a hidden tab with
 * slow timers holds one scene at most.
 */
export function createIncomingEdits(
  merge: (sent: SceneElement[], restored: SceneElement[]) => void,
) {
  const waiting = new Map<
    string,
    { sent: SceneElement; restored: SceneElement | undefined }
  >()
  let timer: ReturnType<typeof setTimeout> | null = null

  /** For whoever needs the canvas up to date now. */
  const flush = () => {
    if (waiting.size === 0) return
    const edits = [...waiting.values()]
    waiting.clear()
    merge(
      edits.map((edit) => edit.sent),
      edits.flatMap((edit) => edit.restored ?? []),
    )
  }

  const tick = () => {
    timer = null
    if (waiting.size === 0) return
    try {
      flush()
    } finally {
      // Counted from the end of the merge, so a slow one leaves time to draw.
      timer = setTimeout(tick, MERGE_INTERVAL_MS)
    }
  }

  return {
    /** One message's elements, as sent and as `restoreElements` left them. */
    push(sent: readonly SceneElement[], restored: readonly SceneElement[]) {
      const restoredById = new Map(restored.map((el) => [el.id, el]))
      for (const element of sent) {
        const queued = waiting.get(element.id)
        if (queued && shouldDiscardRemoteElement({}, queued.sent, element))
          continue
        waiting.set(element.id, {
          sent: element,
          restored: restoredById.get(element.id),
        })
      }
      if (timer === null) tick()
    },
    flush,
    clear() {
      if (timer !== null) clearTimeout(timer)
      timer = null
      waiting.clear()
    },
  }
}
