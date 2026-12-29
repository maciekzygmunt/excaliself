import { expect, test } from "vitest"
import { createDelivery, SLOW_ACK_MS } from "./delivery"
import type { SceneElement } from "./protocol"
import { DELETED_ELEMENT_TIMEOUT_MS } from "./scene-sync"

const element = (
  id: string,
  version: number,
  extra: Partial<SceneElement> = {},
): SceneElement => ({ id, version, versionNonce: 5, ...extra })

test("an edit made after the frame left is not covered by its answer", () => {
  const delivery = createDelivery()
  // Excalidraw changes elements in place.
  const a = element("a", 1)
  delivery.open([a])
  a.version = 2
  delivery.changed([a])
  delivery.sent(1, [a])
  a.version = 3
  delivery.changed([a])
  delivery.acknowledged(1)
  expect(delivery.isUnsaved()).toBe(true)

  delivery.sent(2, [a])
  delivery.acknowledged(2)
  expect(delivery.isUnsaved()).toBe(false)
})

test("a refused frame stays unsaved, also when a later one is taken in", () => {
  const delivery = createDelivery()
  const [refused, taken] = [element("a", 1), element("b", 1)]
  delivery.changed([refused])
  delivery.sent(1, [refused])
  delivery.changed([refused, taken])
  delivery.sent(2, [taken])
  delivery.acknowledged(2)
  expect(delivery.isUnsaved()).toBe(true)
  expect(delivery.isLate()).toBe(true)
})

test("what a merge changes is not an edit", () => {
  const delivery = createDelivery()
  const mine = element("mine", 1)
  delivery.changed([mine])
  delivery.sent(1, [mine])
  // A peer's element takes the same place in the order. The merge moves both
  // it and the one still on its way, which raises their versions.
  const peers = element("peers", 1)
  delivery.received([peers], [mine])
  peers.version = 2
  mine.version = 2
  delivery.merged([mine, peers])
  delivery.changed([mine, peers])
  expect(delivery.isUnsaved()).toBe(true)
  delivery.acknowledged(1)
  expect(delivery.isUnsaved()).toBe(false)
})

test("an edit the Room's copy beats is settled, and one that beats it is not", () => {
  const delivery = createDelivery()
  const mine = element("a", 3)
  delivery.changed([mine])
  delivery.received([element("a", 2)], [mine])
  expect(delivery.isUnsaved()).toBe(true)
  delivery.received([element("a", 4)], [mine])
  expect(delivery.isUnsaved()).toBe(false)
})

test("a Room that restarted without an edit is owed it again", () => {
  const delivery = createDelivery()
  const mine = element("a", 3)
  delivery.changed([mine])
  delivery.sent(1, [mine])
  delivery.acknowledged(1)

  delivery.disconnected()
  delivery.joined([element("a", 3)], [mine])
  expect(delivery.isUnsaved()).toBe(false)
  delivery.joined([element("a", 2)], [mine])
  expect(delivery.isUnsaved()).toBe(true)
})

test("an element repaired as the drawing opened is not an edit", () => {
  const delivery = createDelivery()
  const repaired = element("a", 2)
  delivery.open([repaired])
  delivery.joined([element("a", 1)], [repaired])
  expect(delivery.isUnsaved()).toBe(false)
})

test("a deletion counts only for what the Room may have", () => {
  const now = Date.now()
  const delivery = createDelivery(() => now)
  const gone = (id: string, version: number, updated = now) =>
    element(id, version, { isDeleted: true, updated })
  delivery.open([element("a", 1)])

  delivery.changed([element("a", 1), element("b", 1)])
  delivery.changed([element("a", 1), gone("b", 2)])
  expect(delivery.isUnsaved()).toBe(false)
  delivery.changed([gone("a", 2), gone("b", 2)])
  expect(delivery.isUnsaved()).toBe(true)

  // Too old to sync, so it would never be sent.
  const old = now - DELETED_ELEMENT_TIMEOUT_MS
  delivery.joined([element("a", 1)], [gone("a", 2, old)])
  expect(delivery.isUnsaved()).toBe(false)
})

test("a save before there is a Room covers the edits made until it started", () => {
  const delivery = createDelivery()
  delivery.changed([element("a", 1)])
  const saved = delivery.saving()
  delivery.changed([element("a", 1), element("b", 1)])
  saved()
  expect(delivery.isUnsaved()).toBe(true)
  delivery.saving()()
  expect(delivery.isUnsaved()).toBe(false)

  // The Room starts from that save, so it has "a".
  delivery.changed([element("a", 2, { isDeleted: true }), element("b", 1)])
  expect(delivery.isUnsaved()).toBe(true)
})

test("a shape the canvas takes back out is nothing to lose", () => {
  const delivery = createDelivery()
  delivery.open([element("a", 1)])
  delivery.changed([element("a", 1), element("click", 1)])
  delivery.changed([element("a", 1)])
  expect(delivery.isUnsaved()).toBe(false)
})

test("an answer is late counted from the oldest frame waiting for one", () => {
  let now = 0
  const delivery = createDelivery(() => now)
  delivery.changed([element("a", 1)])
  delivery.sent(1, [element("a", 1)])
  now = SLOW_ACK_MS - 1
  delivery.changed([element("a", 2)])
  delivery.sent(2, [element("a", 2)])
  expect(delivery.isLate()).toBe(false)
  now = SLOW_ACK_MS
  expect(delivery.isLate()).toBe(true)
  // A stroke that keeps being answered is never late.
  delivery.acknowledged(1)
  expect(delivery.isLate()).toBe(false)
})

test("an edit waiting for its batch is unsaved, but not late", () => {
  const delivery = createDelivery()
  delivery.open([element("a", 1)])
  delivery.changed([element("a", 2)])
  expect(delivery.isUnsaved()).toBe(true)
  expect(delivery.isLate(true)).toBe(false)
  expect(delivery.isLate()).toBe(true)
})
