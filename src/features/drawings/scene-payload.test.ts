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

// A payload is reused while the scene is unchanged, and a wrong reuse would
// lose an edit. Each case changes one input of the same open scene.
const openScene = () => {
  const text = { ...box, id: "text", type: "text", version: 1, text: "old" }
  const image = { ...box, id: "image", type: "image", version: 1, fileId: "f1" }
  return {
    elements: [text, { ...image, status: "pending" }],
    appState: {
      viewBackgroundColor: "#ffffff",
      gridSize: 20,
      gridStep: 5,
      gridModeEnabled: false,
      lockedMultiSelections: {} as Record<string, true>,
      scrollX: 0,
      zoom: { value: 1 },
      selectedElementIds: {},
    },
    files: { f1: { id: "f1", mimeType: "image/png", dataURL: "data:," } },
  }
}
type OpenScene = ReturnType<typeof openScene>
const build = (scene: OpenScene, stored?: ReadonlySet<string>) =>
  buildScenePayload(scene as never, stored)

test("a pan, a zoom or a selection reuses the serialized scene", () => {
  const scene = openScene()
  const stringify = vi.spyOn(JSON, "stringify")
  const wroteElements = () =>
    stringify.mock.calls.some(([value]) => value.elements?.length > 0)
  try {
    const before = build(scene)
    expect(wroteElements()).toBe(true)
    stringify.mockClear()
    const { appState } = scene
    const after = build({
      ...scene,
      appState: {
        ...appState,
        scrollX: 500,
        zoom: { value: 2 },
        selectedElementIds: { text: true },
      },
    })
    expect(wroteElements()).toBe(false)
    expect(after).toEqual(before)
  } finally {
    stringify.mockRestore()
  }
})

test.each<[string, (scene: OpenScene) => Partial<OpenScene>]>([
  [
    "an element edited in place",
    ({ elements }) => {
      Object.assign(elements[0], { text: "new", version: 2 })
      return {}
    },
  ],
  [
    "an element deleted in place",
    ({ elements }) => {
      Object.assign(elements[0], { isDeleted: true, version: 2 })
      return {}
    },
  ],
  [
    "one version up and another down",
    ({ elements }) => {
      Object.assign(elements[0], { version: 2 })
      Object.assign(elements[1], { version: 0 })
      return {}
    },
  ],
  [
    "an image that turns saved",
    ({ elements: [text, image] }) => ({
      elements: [text, { ...image, status: "saved", version: 2 }],
    }),
  ],
  [
    "an element added",
    ({ elements }) => ({
      elements: [...elements, { ...elements[0], id: "b" }],
    }),
  ],
  [
    "elements reordered",
    ({ elements }) => ({ elements: [...elements].reverse() }),
  ],
  ...Object.entries({
    viewBackgroundColor: "#000000",
    gridSize: 10,
    gridStep: 4,
    gridModeEnabled: true,
    lockedMultiSelections: { group: true },
  }).map(([key, value]): [string, (scene: OpenScene) => Partial<OpenScene>] => [
    `a new ${key}`,
    ({ appState }) => ({ appState: { ...appState, [key]: value } }),
  ]),
])("%s is saved after an earlier save", (_change, edit) => {
  const scene = openScene()
  const before = build(scene)
  const edited = { ...scene, ...edit(scene) }
  const after = build(edited)
  expect(getScenePayloadSignature(after)).not.toBe(
    getScenePayloadSignature(before),
  )
  // Clones share nothing with the open scene, so this one is built anew.
  expect(after).toEqual(build(structuredClone(edited)))
})

test("a scene built again follows the images it has and the server holds", () => {
  const scene = openScene()
  const [file] = build(scene).files
  expect(file.fileId).toBe("f1")
  expect(build({ ...scene, files: {} as never })).toMatchObject({
    files: [],
    fileIds: [],
  })
  expect(
    build({ ...scene, files: {} as never }, new Set(["f1", "f2"])),
  ).toMatchObject({ files: [], fileIds: ["f1"], keepFileIds: ["f2"] })
})
