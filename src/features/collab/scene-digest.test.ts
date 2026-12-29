import { expect, test } from "vitest"
import type { SceneElement } from "./protocol"
import { bucketOf, bucketsHeld, digestScene } from "./scene-digest"

const element = (
  id: string,
  extra: Partial<SceneElement> = {},
): SceneElement => ({ id, version: 1, versionNonce: 7, index: id, ...extra })

const scene = Array.from({ length: 300 }, (_, i) =>
  element(`a${String(i).padStart(3, "0")}`),
)
const everyBucket = Array.from({ length: 64 }, (_, bucket) => bucket)

test("the same elements match in any order, with or without tombstones", () => {
  const have = digestScene([
    ...[...scene].reverse(),
    element("gone", { isDeleted: true }),
  ])
  expect(bucketsHeld(have, scene)).toEqual(everyBucket)
})

test.each<[string, SceneElement[]]>([
  ["version", [element("a042", { version: 2 })]],
  ["nonce", [element("a042", { versionNonce: 8 })]],
  ["index", [element("a042", { index: "a0425" })]],
  ["deletion", [element("a042", { isDeleted: true })]],
  ["absence", []],
])("a different %s costs only its own bucket", (_, instead) => {
  const theirs = scene.flatMap((el) => (el.id === "a042" ? instead : [el]))
  expect(bucketsHeld(digestScene(theirs), scene)).toEqual(
    everyBucket.filter((bucket) => bucket !== bucketOf("a042")),
  )
})

test("a scene that can't be put back together by index is sent whole", () => {
  const twice = [element("a"), element("b", { index: "a" })]
  const unordered = [element("b"), element("a")]
  const noIndex = [element("a", { index: null })]
  for (const elements of [twice, unordered, noIndex])
    expect(bucketsHeld(digestScene(elements), elements)).toEqual([])
})
