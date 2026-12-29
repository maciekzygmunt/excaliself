import type { SceneElement } from "./protocol"
import { shouldDiscardRemoteElement } from "./reconcile"

/** A merge that takes longer, drawing included, can't keep up with a drag. */
export const SLOW_MERGE_MS = 1000 / 60

/** This many slow merges in a row are not a hiccup. */
export const SLOW_MERGES = 3

export const MAX_REST_MS = 200

/**
 * The Room's edits on their way to the canvas. Each merges as it arrives. A
 * merge walks the whole scene, so on a big drawing or a slow computer they can
 * use up all the time there is. Then, and until merges are fast again, the
 * canvas rests after each for as long as it took, and the edits that arrive
 * meanwhile merge together.
 *
 * Only the newest copy of an element waits, by the merge's own rule.
 */
export function createIncomingEdits(
  merge: (sent: SceneElement[], restored: SceneElement[]) => void,
) {
  const waiting = new Map<
    string,
    { sent: SceneElement; restored: SceneElement | undefined }
  >()
  let timer: ReturnType<typeof setTimeout> | null = null
  /** How long the latest merges took, newest first. */
  let costs: number[] = []
  let restUntil = Number.NEGATIVE_INFINITY

  /** Zero unless the latest merges were all slow. */
  const rest = () => {
    const cost = costs.length < SLOW_MERGES ? 0 : Math.min(...costs)
    return cost > SLOW_MERGE_MS ? Math.min(cost, MAX_REST_MS) : 0
  }

  /** Two turns after a merge, the editor has rendered and drawn it. */
  const timeMerge = (startedAt: number) =>
    setTimeout(() =>
      setTimeout(() => {
        costs = [performance.now() - startedAt, ...costs].slice(0, SLOW_MERGES)
        restUntil = performance.now() + rest()
      }),
    )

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

  const mergeWaiting = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (waiting.size === 0) return
    const startedAt = performance.now()
    // A hidden tab has nothing to keep smooth, and its timers are held back.
    if (document.hidden) return flush()
    if (startedAt < restUntil) {
      timer = setTimeout(mergeWaiting, restUntil - startedAt)
      return
    }
    flush()
    // Until this one is timed.
    restUntil = performance.now() + rest()
    timeMerge(startedAt)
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
      mergeWaiting()
    },
    flush,
    clear() {
      if (timer !== null) clearTimeout(timer)
      timer = null
      waiting.clear()
    },
  }
}
