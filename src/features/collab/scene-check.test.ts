import { expect, test } from "vitest"
import type { SceneElement } from "./protocol"
import { reconcileElements } from "./reconcile"
import { compareScene, differsIn, hashScene } from "./scene-check"
import { DELETED_ELEMENT_TIMEOUT_MS, isSyncableElement } from "./scene-sync"

const NOW = 1_700_000_000_000

const element = (
  id: string,
  extra: Partial<SceneElement> = {},
): SceneElement => ({ id, version: 1, versionNonce: 1, index: "a0", ...extra })

const differing = (mine: SceneElement[], rooms: SceneElement[]) =>
  mine.filter(differsIn(compareScene(hashScene(mine, NOW), rooms, NOW)))

test("equal scenes need nothing, whatever their order", () => {
  const scene = ["a", "b", "c"].map((id) => element(id, { x: 1 }))
  const answer = compareScene(hashScene(scene, NOW), [...scene].reverse(), NOW)
  expect(answer).toEqual({ buckets: [], elements: [] })
})

test.each([
  ["a new version", { version: 2 }],
  ["another nonce", { versionNonce: 2 }],
  ["an index alone", { index: "a1" }],
  ["a recent deletion", { version: 2, isDeleted: true, updated: NOW }],
])("%s is found, and nothing else", (_, change) => {
  const rooms = Array.from({ length: 500 }, (_, i) => element(`e${i}`))
  const mine = rooms.map((el) => (el.id === "e7" ? { ...el, ...change } : el))
  expect(differing(mine, rooms).map((el) => el.id)).toEqual(["e7"])
})

test("the answer names the Room's copies without their content", () => {
  const { elements } = compareScene(
    hashScene([], NOW),
    [
      element("a", { text: "secret" }),
      element("old", {
        isDeleted: true,
        updated: NOW - DELETED_ELEMENT_TIMEOUT_MS - 1,
      }),
    ],
    NOW,
  )
  expect(elements).toEqual([element("a")])
})

// The full sync this stands in for is the reference.
test("a checked sync leaves the Room and the tab as a full one would", () => {
  let seed = 11
  const random = (below: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % below
  }
  const ages = [0, DELETED_ELEMENT_TIMEOUT_MS * 2]
  const vary = (el: SceneElement): SceneElement => ({
    ...el,
    version: 1 + random(3),
    versionNonce: random(3),
    index: `a${random(3)}`,
    isDeleted: random(4) === 0,
    updated: NOW - ages[random(2)],
    x: random(1e6),
  })
  const byId = (scene: SceneElement[]) =>
    new Map(scene.map((el) => [el.id, el]))

  for (let round = 0; round < 300; round++) {
    const shared = Array.from({ length: 200 }, (_, i) =>
      vary(element(`${round}-${i}`)),
    )
    const drift = () =>
      shared.flatMap((el) =>
        random(20) > 0 ? [el] : random(3) > 0 ? [vary(el)] : [],
      )
    const [mine, rooms] = [drift(), drift()]
    const all = mine.filter((el) => isSyncableElement(el, NOW))
    const sync = (sent: SceneElement[]) => {
      const room = reconcileElements(rooms, sent, {})
      return [byId(room), byId(reconcileElements(mine, room, {}))]
    }
    const checked = differing(mine, rooms).filter((el) =>
      isSyncableElement(el, NOW),
    )
    expect(checked.length).toBeLessThan(all.length)
    // The same stamp stands for the same content, so compare what differs.
    const stamps = (scenes: Map<string, SceneElement>[]) =>
      scenes.map((scene) =>
        [...scene.values()]
          .map((el) => [el.id, el.version, el.versionNonce, el.index].join())
          .sort(),
      )
    expect(stamps(sync(checked))).toEqual(stamps(sync(all)))
  }
})
