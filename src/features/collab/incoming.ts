import type { SceneElement } from "./protocol"
import { shouldDiscardRemoteElement } from "./reconcile"

/** A merge that takes longer, drawing included, can't keep up with a drag. */
export const SLOW_MERGE_MS = 1000 / 60

/** Falling behind this many times in a row is not a hiccup. */
export const SLOW_MERGES = 3

export const MAX_REST_MS = 200

/**
 * The Room's edits on their way to the canvas. Each merges as it arrives. A
 * merge walks the whole scene, so on a big drawing or a slow computer the next
 * edit can come before the last one is drawn, time after time. Then, and until
 * the canvas has caught up, it rests after each merge for as long as that
 * took, and the edits that arrive meanwhile merge together.
 *
 * Nothing waits while `mustMerge`. A change made here to an element beats an
 * edit of it that still waits, so the two may never exist together.
 *
 * Only the newest copy of an element waits, by the merge's own rule.
 */
export function createIncomingEdits(
  merge: (sent: SceneElement[], restored: SceneElement[]) => void,
  mustMerge: () => boolean,
) {
  const waiting = new Map<
    string,
    { sent: SceneElement; restored: SceneElement | undefined }
  >()
  let timer: ReturnType<typeof setTimeout> | null = null
  /** Messages so far, and how many of them the last merge had. */
  let arrived = 0
  let merged = 0
  /** How long the latest merges took, newest first. Zero if it kept up. */
  let costs: number[] = []
  let restUntil = Number.NEGATIVE_INFINITY

  /** Zero unless the latest merges were all slow and fell behind. */
  const rest = () => {
    const cost = costs.length < SLOW_MERGES ? 0 : Math.min(...costs)
    return cost > SLOW_MERGE_MS ? Math.min(cost, MAX_REST_MS) : 0
  }

  /** Two turns after a merge, the editor has rendered and drawn it. */
  const timeMerge = (startedAt: number, merged: number) =>
    setTimeout(() =>
      setTimeout(() => {
        const fellBehind = arrived > merged || rest() > 0
        const cost = fellBehind ? performance.now() - startedAt : 0
        costs = [cost, ...costs].slice(0, SLOW_MERGES)
        restUntil = performance.now() + rest()
      }),
    )

  /** For whoever needs the canvas up to date now. */
  const flush = () => {
    if (waiting.size === 0) return
    const edits = [...waiting.values()]
    waiting.clear()
    // Whoever asked goes on, such as a dropped connection that dials again.
    try {
      merge(
        edits.map((edit) => edit.sent),
        edits.flatMap((edit) => edit.restored ?? []),
      )
    } catch (error) {
      console.error("[collab] could not merge the Room's edits", error)
    }
  }

  const mergeWaiting = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
    if (waiting.size === 0) return
    const startedAt = performance.now()
    if (mustMerge()) {
      costs = []
      return flush()
    }
    if (startedAt < restUntil) {
      timer = setTimeout(mergeWaiting, restUntil - startedAt)
      return
    }
    // A merge and its rest take two merges' time, so these had time to merge
    // one by one.
    if (rest() > 0 && arrived - merged <= 2) costs = []
    merged = arrived
    flush()
    // Until this one is timed.
    restUntil = performance.now() + rest()
    timeMerge(startedAt, merged)
  }

  return {
    /** One message's elements, as sent and as `restoreElements` left them. */
    push(sent: readonly SceneElement[], restored: readonly SceneElement[]) {
      arrived++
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
