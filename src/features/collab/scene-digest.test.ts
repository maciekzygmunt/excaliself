import { expect, test } from "vitest"
import type { SceneElement } from "./protocol"
import {
  DIGEST_CHARS,
  digestScene,
  withHeld,
  withoutHeld,
} from "./scene-digest"

const element = (
  id: string,
  extra: Partial<SceneElement> = {},
): SceneElement => ({ id, version: 1, versionNonce: 7, index: id, ...extra })

const scene = Array.from({ length: 300 }, (_, i) =>
  element(`a${String(i).padStart(3, "0")}`),
)
const have = (elements: SceneElement[]) => digestScene(elements).buckets

test("the same elements match in any order, with or without tombstones", () => {
  const gone = element("b", { isDeleted: true })
  expect(have(scene)).toHaveLength(DIGEST_CHARS)
  const held = [...scene].reverse()
  const partial = withoutHeld([...scene, gone], have(held))
  expect(partial?.elements).toEqual([gone])
  expect(partial && withHeld(partial, held)).toEqual([...scene, gone])
})

test.each<[string, SceneElement[]]>([
  ["version", [element("a042", { version: 2 })]],
  ["nonce", [element("a042", { versionNonce: 8 })]],
  ["index", [element("a042", { index: "a0425" })]],
  ["deletion", [element("a042", { isDeleted: true })]],
  ["absence", []],
])(
  "a different %s costs only a few elements, and is repaired",
  (_, instead) => {
    const held = scene.flatMap((el) => (el.id === "a042" ? instead : [el]))
    const partial = withoutHeld(scene, have(held))
    expect(partial?.elements.map((el) => el.id)).toContain("a042")
    expect(partial?.elements.length).toBeLessThan(20)
    expect(partial && withHeld(partial, held)).toEqual(scene)
  },
)

test("a bucket that matched by mistake fails the check of the whole", () => {
  const held = scene.map((el) =>
    el.id === "a042" ? element("a042", { versionNonce: 8 }) : el,
  )
  // As if the changed element's bucket had matched too.
  const mistaken = withoutHeld(scene, have(scene))
  expect(mistaken?.elements).toEqual([])
  expect(mistaken && withHeld(mistaken, held)).toBeNull()
})

test("an answer that lost a tombstone fails it too", () => {
  const gone = element("b", { isDeleted: true })
  const partial = withoutHeld([...scene, gone], have(scene))
  expect(partial && withHeld({ ...partial, elements: [] }, scene)).toBeNull()
})

test("a digest cut short on its way gets the whole scene", () => {
  expect(withoutHeld(scene, have(scene).slice(0, 200))).toBeNull()
})

test("a scene that can't be put back in order is sent whole", () => {
  const twice = [element("a"), element("b", { index: "a" })]
  const unordered = [element("b"), element("a")]
  const noIndex = [element("a", { index: null })]
  for (const elements of [twice, unordered, noIndex])
    expect(withoutHeld(elements, have(elements))).toBeNull()
})
