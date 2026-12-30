/**
 * Whether scene edits may leave now. A drag sends every selected element whole,
 * on each frame: with a big selection, a slow connection falls seconds behind,
 * and a fast one runs into the Room's inbound budget, which drops frames.
 * Ordinary edits never come near either limit and are never held.
 */

import { INBOUND_BYTE_BURST, INBOUND_BYTES_PER_SECOND } from "./inbound-budget"

/** Above 50 dragged shapes, some 60 KB a step, at 60 Hz with a 150 ms round trip. */
export const MAX_UNANSWERED_BYTES = 640 * 1024

/**
 * The Room never answers a frame it refuses. Its answers count as lost after
 * this, and edits flow as if nothing were waiting for one.
 */
export const ANSWER_TIMEOUT_MS = 10_000

/**
 * About 150 elements. From here on batches are spaced by their size, as every
 * tab that watches has to merge and draw each one.
 */
export const BIG_BATCH_BYTES = 128 * 1024

/**
 * What smaller ones may use at once, then per second. Under the Room's own
 * budget, which also has to fit full syncs.
 */
const BURST_BYTES = INBOUND_BYTE_BURST / 2
const BYTES_PER_MS = (INBOUND_BYTES_PER_SECOND * 0.9) / 1000

/** One per connection. Sizes are string lengths, close enough to bytes here. */
export function createSendPace(now: () => number = () => performance.now()) {
  /** Frame number → size, oldest first. */
  const unanswered = new Map<number, number>()
  let unansweredBytes = 0
  let lastFrameAt = now()
  /** What is left as of the last frame. Below zero after a big one. */
  let allowance = BURST_BYTES

  const allowanceNow = () =>
    Math.min(BURST_BYTES, allowance + (now() - lastFrameAt) * BYTES_PER_MS)

  return {
    sent(seq: number, size: number) {
      unanswered.set(seq, size)
      unansweredBytes += size
      const left = allowanceNow()
      allowance = (size > BIG_BATCH_BYTES ? Math.min(0, left) : left) - size
      lastFrameAt = now()
    },

    /** Frames keep their order, so earlier ones still unanswered were refused. */
    acknowledged(seq: number) {
      for (const [earlier, size] of unanswered) {
        if (earlier > seq) break
        unanswered.delete(earlier)
        unansweredBytes -= size
      }
    },

    /** Milliseconds until edits may leave; an answer can cut it short. */
    wait(): number {
      const refill = Math.max(0, -allowanceNow() / BYTES_PER_MS)
      if (unansweredBytes <= MAX_UNANSWERED_BYTES) return refill
      const patience = lastFrameAt + ANSWER_TIMEOUT_MS - now()
      if (patience > 0) return Math.max(refill, patience)
      unanswered.clear()
      unansweredBytes = 0
      return refill
    },
  }
}
