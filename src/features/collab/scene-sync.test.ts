import { expect, test } from "vitest"
import type { SceneElement } from "./protocol"
import {
  createSceneBroadcaster,
  DELETED_ELEMENT_TIMEOUT_MS,
  type SceneFrame,
  splitSceneFrames,
} from "./scene-sync"

const NOW = 1_700_000_000_000

function element(
  id: string,
  version: number,
  extra: Partial<SceneElement> = {},
): SceneElement {
  return { id, version, versionNonce: 1, index: "a0", ...extra }
}

const idsOf = (elements: SceneElement[] | null) =>
  elements?.map((e) => e.id) ?? null

test("the first change sends everything on the canvas", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)

  expect(idsOf(broadcaster.delta([element("a", 1), element("b", 1)]))).toEqual([
    "a",
    "b",
  ])
})

test("only the elements that actually moved go out again", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  broadcaster.delta([element("a", 1), element("b", 1)])

  expect(idsOf(broadcaster.delta([element("a", 2), element("b", 1)]))).toEqual([
    "a",
  ])
})

test("a change that leaves the scene version alone sends nothing", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const scene = [element("a", 1)]
  broadcaster.delta(scene)

  // Panning, selecting and hovering all re-fire onChange with the same scene.
  expect(broadcaster.delta(scene)).toBeNull()
  expect(broadcaster.delta(scene)).toBeNull()
})

test("what came in from the room is not echoed back out", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const remote = [element("a", 5)]

  broadcaster.received(remote, remote)

  // The updateScene that applies it re-triggers onChange straight away.
  expect(broadcaster.delta(remote)).toBeNull()
})

test("a local edit on top of a received element sends only that element", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const reconciled = [element("a", 5), element("b", 2)]
  broadcaster.received(reconciled, reconciled)

  expect(idsOf(broadcaster.delta([element("a", 6), element("b", 2)]))).toEqual([
    "a",
  ])
})

test("the full sync repeats only what the Room never answered", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const [taken, dropped, edited] = ["a", "b", "c"].map((id) => element(id, 1))
  const scene = [taken, dropped, edited]
  broadcaster.sent(1, [dropped])
  broadcaster.sent(2, [taken, edited])
  // Excalidraw changes elements in place.
  edited.version = 2
  broadcaster.acknowledged(2)

  expect(idsOf(broadcaster.unconfirmed(scene))).toEqual(["b", "c"])
  broadcaster.sent(3, [dropped, edited])
  broadcaster.acknowledged(3)
  expect(idsOf(broadcaster.unconfirmed(scene))).toEqual([])
})

test("an answer to a frame that lost to the Room's copy doesn't confirm it", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const mine = element("a", 2)
  broadcaster.sent(1, [mine])
  // Being edited here, so this tab keeps its own.
  broadcaster.received([element("a", 3)], [mine])
  broadcaster.acknowledged(1)

  expect(idsOf(broadcaster.unconfirmed([mine]))).toEqual(["a"])
  expect(idsOf(broadcaster.unconfirmed([element("a", 3)]))).toEqual([])
})

test("an element a merge changed here is owed to the Room, a new index alone too", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const fromRoom = ["same", "repaired", "moved"].map((id) => element(id, 3))
  const reconciled = [
    element("same", 3),
    element("repaired", 4, { versionNonce: 7, index: "a1" }),
    element("moved", 3, { index: "a2" }),
  ]
  broadcaster.received(fromRoom, reconciled)

  expect(idsOf(broadcaster.unconfirmed(reconciled))).toEqual([
    "repaired",
    "moved",
  ])
})

test("the catch-up after SCENE_INIT carries only what the room did not send", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const fromRoom = [element("shared", 3)]
  const reconciled = [element("shared", 3), element("mine-only", 1)]

  broadcaster.received(fromRoom, reconciled)

  expect(idsOf(broadcaster.catchUp(reconciled))).toEqual(["mine-only"])
})

test("a local copy that wins a version tie still goes out in the catch-up", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  // Both sides edited from version 2 while apart; the lower nonce wins.
  const fromRoom = [element("a", 3, { versionNonce: 9 })]
  const reconciled = [element("a", 3, { versionNonce: 4 })]

  broadcaster.received(fromRoom, reconciled)

  expect(idsOf(broadcaster.catchUp(reconciled))).toEqual(["a"])
})

test("a full sync does not re-open the gate on a scene already broadcast", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const scene = [element("a", 4)]
  broadcaster.delta(scene)
  broadcaster.unconfirmed(scene)

  expect(broadcaster.delta(scene)).toBeNull()
})

test("a deletion syncs, and stops syncing a day later", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  const fresh = element("a", 2, { isDeleted: true, updated: NOW - 1000 })
  const ancient = element("b", 2, {
    isDeleted: true,
    updated: NOW - DELETED_ELEMENT_TIMEOUT_MS - 1,
  })

  expect(idsOf(broadcaster.unconfirmed([fresh, ancient]))).toEqual(["a"])
})

test("a deletion with no timestamp keeps syncing rather than being lost", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)

  expect(
    idsOf(broadcaster.unconfirmed([element("a", 2, { isDeleted: true })])),
  ).toEqual(["a"])
})

const elementsIn = ({ json }: SceneFrame): SceneElement[] => {
  const message = JSON.parse(json)
  expect(message.type).toBe("SCENE_UPDATE")
  return message.payload.elements
}

test("an ordinary delta goes out as one frame", () => {
  const elements = [element("a", 1), element("b", 1)]
  expect(splitSceneFrames(elements, 0).map(elementsIn)).toEqual([elements])
  expect(splitSceneFrames([], 0)).toEqual([])
})

test("a tab still editing an element someone else moved knows it is behind", () => {
  const broadcaster = createSceneBroadcaster(() => NOW)
  expect(broadcaster.received([element("a", 3)], [element("a", 2)])).toBe(true)
  expect(broadcaster.received([element("a", 3)], [element("a", 3)])).toBe(false)
  expect(broadcaster.received([element("a", 3)], [element("a", 4)])).toBe(false)

  // On a version tie the lower nonce wins, as in the Room.
  const low = [element("a", 3, { versionNonce: 4 })]
  const high = [element("a", 3, { versionNonce: 9 })]
  expect(broadcaster.received(low, high)).toBe(true)
  expect(broadcaster.received(high, low)).toBe(false)
})

test("a scene too big for one frame is cut into several", () => {
  // Each element carries a kilobyte of payload; the cap here fits a handful.
  const fat = (id: string) =>
    element(id, 1, { text: "x".repeat(1_000) }) as SceneElement
  const elements = ["a", "b", "c", "d", "e"].map(fat)

  const frames = splitSceneFrames(elements, 7, 2_500)

  expect(frames.length).toBeGreaterThan(1)
  // Nothing is lost and nothing is duplicated in the cutting.
  expect(frames.flatMap(elementsIn).map((el) => el.id)).toEqual([
    "a",
    "b",
    "c",
    "d",
    "e",
  ])
  for (const { json } of frames) expect(json.length).toBeLessThan(2_500)
  // Numbered in order, and each knows what it carries.
  expect(frames.map((frame) => frame.seq)).toEqual(frames.map((_, i) => 7 + i))
  expect(frames.map((frame) => frame.elements)).toEqual(frames.map(elementsIn))
})

test("an element too big to ever fit is dropped rather than looping the socket", () => {
  // Sending it would close the socket with 1009, and the reconnect would send
  // it again — the one failure mode the split exists to prevent.
  const elements = [
    element("ok", 1) as SceneElement,
    element("huge", 1, { text: "x".repeat(5_000) }) as SceneElement,
  ]

  expect(splitSceneFrames(elements, 0, 2_000).map(elementsIn)).toEqual([
    [elements[0]],
  ])
})
