// @vitest-environment jsdom
import { expect, test, vi } from "vitest"
import { buildScenePayload, getScenePayloadSignature } from "./scene"

// Reached through the query options; their module bodies open the live db.
vi.mock("./server", () => ({}))
vi.mock("@/features/shares/server", () => ({}))

// Excalidraw reads a 2d context at import time; jsdom has none.
HTMLCanvasElement.prototype.getContext = (() => ({
  measureText: () => ({ width: 0 }),
})) as never

const box = { id: "box", type: "rectangle", isDeleted: false }

test("a deleted element is not saved", () => {
  const payload = buildScenePayload({
    elements: [box, { ...box, id: "gone", isDeleted: true }] as never,
    appState: {} as never,
    files: {},
  })
  expect(
    JSON.parse(payload.data).elements.map(({ id }: { id: string }) => id),
  ).toEqual(["box"])
})

test("two payloads share a signature only if they would store the same thing", () => {
  const signature = (element: object) =>
    getScenePayloadSignature(
      buildScenePayload({
        elements: [element] as never,
        appState: {} as never,
        files: {},
      }),
    )
  expect(signature(box)).toBe(signature({ ...box }))
  expect(signature(box)).not.toBe(signature({ ...box, x: 1 }))
})

// The slow parts of a payload are kept per scene; what is stored can change.
test("a scene built again follows the images the server holds by then", () => {
  const scene = {
    elements: [box] as never,
    appState: {} as never,
    files: {},
  }
  expect(buildScenePayload(scene, new Set()).keepFileIds).toEqual([])
  expect(buildScenePayload(scene, new Set(["f1"])).keepFileIds).toEqual(["f1"])
})
