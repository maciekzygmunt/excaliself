import { beforeEach, expect, test } from "vitest"
import { createInboundBudget } from "./inbound-budget"
import {
  ANSWER_TIMEOUT_MS,
  BIG_BATCH_BYTES,
  createSendPace,
  MAX_UNANSWERED_BYTES,
} from "./send-pace"

let now = 0
beforeEach(() => {
  now = 0
})
const createPace = () => createSendPace(() => now)

test("too much unanswered holds edits until the Room answers", () => {
  const pace = createPace()
  const enough = MAX_UNANSWERED_BYTES / BIG_BATCH_BYTES
  for (let seq = 0; seq < enough; seq++) pace.sent(seq, BIG_BATCH_BYTES)
  expect(pace.wait()).toBe(0)
  pace.sent(enough, 1)
  expect(pace.wait()).toBeGreaterThan(0)
  // An answer also settles the refused frames before it.
  pace.acknowledged(enough)
  expect(pace.wait()).toBe(0)
})

test("answered big batches are spaced by size, smaller ones are not", () => {
  const pace = createPace()
  const waitAfter = (seq: number, size: number) => {
    pace.sent(seq, size)
    pace.acknowledged(seq)
    return pace.wait()
  }
  expect(waitAfter(0, BIG_BATCH_BYTES)).toBe(0)
  expect(waitAfter(1, BIG_BATCH_BYTES)).toBe(0)
  const wait = waitAfter(2, BIG_BATCH_BYTES + 1)
  expect(wait).toBeGreaterThan(30)
  now += wait
  expect(pace.wait()).toBe(0)
  now += 1_000
  expect(waitAfter(3, BIG_BATCH_BYTES * 8)).toBeGreaterThan(wait * 7)
})

test("a 100-shape drag has seconds at full speed, and that ends", () => {
  const pace = createPace()
  for (let seq = 0; pace.wait() === 0; seq++) {
    pace.sent(seq, 110_000)
    pace.acknowledged(seq)
    now += 1000 / 60
  }
  expect(now).toBeGreaterThan(4_000)
  expect(now).toBeLessThan(10_000)
})

test("a Room that never answers holds edits once, not each time", () => {
  const pace = createPace()
  pace.sent(0, MAX_UNANSWERED_BYTES * 2)
  now += ANSWER_TIMEOUT_MS - 1
  expect(pace.wait()).toBe(1)
  now += 1
  expect(pace.wait()).toBe(0)
  pace.sent(1, 1)
  expect(pace.wait()).toBe(0)
})

test.each([40_000, 120_000, 430_000, 860_000, 4_300_000])(
  "a two-minute drag of %i bytes a step stays within the Room's budget",
  (size) => {
    const pace = createPace()
    const budget = createInboundBudget(now)
    for (let seq = 0; now < 120_000; seq++) {
      expect(budget.spend(size, now)).toBe(true)
      pace.sent(seq, size)
      pace.acknowledged(seq)
      now += Math.max(1000 / 60, pace.wait())
    }
  },
)
