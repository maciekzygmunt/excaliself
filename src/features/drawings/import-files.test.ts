import { expect, test, vi } from "vitest"
import { readScene } from "./import-files"

vi.mock("./server", () => ({ importDrawingFile: vi.fn() }))

test("a scene keeps the images its elements use, by the key they are under", async () => {
  const elements = [{ id: "e1", type: "image", fileId: "used" }]
  const files = {
    // Some tools write an entry with another id inside, or none.
    used: { id: "other", dataURL: "data:image/png;base64,AA==" },
    unused: { id: "used", dataURL: "data:image/png;base64,BB==" },
    broken: null,
  }
  const scene = await readScene(
    {
      loadFromBlob: async () => ({ elements, appState: {}, files }),
      getNonDeletedElements: (all: unknown) => all,
      serializeAsJSON: () => '{"type":"excalidraw","elements":[]}',
    } as unknown as Parameters<typeof readScene>[0],
    new File([], "Plan.excalidraw"),
  )
  expect(scene).toMatchObject({ type: "excalidraw", elements })
  expect(scene.files).toEqual({ used: files.used })
})
