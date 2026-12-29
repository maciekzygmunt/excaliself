import { beforeEach, expect, test } from "vitest"
import { createInboundBudget } from "./inbound-budget"
import {
  ANSWER_TIMEOUT_MS,
  BATCH_INTERVAL_MS,
  createSendPace,
  MAX_UNANSWERED_BYTES,
} from "./send-pace"

let now = 0
beforeEach(() => {
  now = 0
})
const createPace = () => createSendPace(() => now)

test("the first batch leaves at once, and so does one after a pause", () => {
  const pace = createPace()
  expect(pace.wait()).toBe(0)
  pace.batchSent(100)
  expect(pace.wait()).toBe(BATCH_INTERVAL_MS)
  now += BATCH_INTERVAL_MS
  expect(pace.wait()).toBe(0)
})

test("too much unanswered holds the next batch until the Room answers", () => {
  const pace = createPace()
  pace.frameSent(0, MAX_UNANSWERED_BYTES)
  expect(pace.wait()).toBe(0)
  pace.frameSent(1, 1)
  expect(pace.wait()).toBeGreaterThan(0)
  pace.acknowledged(0)
  expect(pace.wait()).toBe(0)
})

test("an answer also settles the refused frames before it", () => {
  const pace = createPace()
  pace.frameSent(0, MAX_UNANSWERED_BYTES)
  pace.frameSent(1, MAX_UNANSWERED_BYTES)
  pace.frameSent(2, 1)
  pace.acknowledged(2)
  expect(pace.wait()).toBe(0)
})

test("a Room that never answers holds edits up only for a while", () => {
  const pace = createPace()
  pace.frameSent(0, MAX_UNANSWERED_BYTES * 2)
  now += ANSWER_TIMEOUT_MS - 1
  expect(pace.wait()).toBe(1)
  now += 1
  expect(pace.wait()).toBe(0)
})

test("a long drag of a big selection stays within the Room's budget", () => {
  const pace = createPace()
  const budget = createInboundBudget(now)
  const size = 860_000
  for (let seq = 0; now < 120_000; seq++) {
    expect(budget.spend(size, now)).toBe(true)
    pace.frameSent(seq, size)
    pace.batchSent(size)
    pace.acknowledged(seq)
    now += pace.wait()
  }
})
