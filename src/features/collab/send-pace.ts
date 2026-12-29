/**
 * When the next batch of scene edits may leave. A drag changes every selected
 * element on each frame, and each change goes out whole: unpaced, a slow
 * connection falls seconds behind, and a fast one runs into the Room's inbound
 * budget, which drops frames.
 */

import { INBOUND_BYTES_PER_SECOND } from "./inbound-budget"

export const BATCH_INTERVAL_MS = 50

/** With more than this unanswered, wait: a later batch replaces this one. */
export const MAX_UNANSWERED_BYTES = 256 * 1024

/** The Room never answers a frame it refuses, so the wait ends without one. */
export const ANSWER_TIMEOUT_MS = 10_000

/** Leaves the rest of the budget to cursors, which carry the whole selection. */
const BYTES_PER_MS = (INBOUND_BYTES_PER_SECOND * 0.75) / 1000

/** One per connection. Sizes are string lengths, close enough to bytes here. */
export function createSendPace(now: () => number = () => Date.now()) {
  /** Frame number → size, oldest first. */
  const unanswered = new Map<number, number>()
  let unansweredBytes = 0
  let lastFrameAt = Number.NEGATIVE_INFINITY
  let restUntil = Number.NEGATIVE_INFINITY

  return {
    frameSent(seq: number, size: number) {
      unanswered.set(seq, size)
      unansweredBytes += size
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

    batchSent(size: number) {
      restUntil = now() + Math.max(BATCH_INTERVAL_MS, size / BYTES_PER_MS)
    },

    /** Milliseconds until the next batch may leave; an answer can cut it short. */
    wait(): number {
      const answeredBy =
        unansweredBytes > MAX_UNANSWERED_BYTES
          ? lastFrameAt + ANSWER_TIMEOUT_MS
          : Number.NEGATIVE_INFINITY
      return Math.max(0, Math.max(restUntil, answeredBy) - now())
    },
  }
}
