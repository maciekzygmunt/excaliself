// @vitest-environment jsdom
import { expect, test, vi } from "vitest"
import { fetchRoomFiles } from "@/features/collab/file-transport"

vi.mock("@/features/collab/file-transport", () => ({ fetchRoomFiles: vi.fn() }))
vi.mock("./server", () => ({}))
vi.mock("@/features/shares/server", () => ({}))

// Excalidraw reads a 2d context at import time; jsdom has none.
HTMLCanvasElement.prototype.getContext = (() => ({
  measureText: () => ({ width: 0 }),
})) as never
const { toExcalidrawFile } = await import("./export-file")

const image = { type: "image", width: 20, height: 30, status: "saved" }
const drawing = {
  id: "d1",
  name: "Plan",
  data: JSON.stringify({
    elements: [
      { ...image, id: "a", fileId: "shared", isDeleted: true },
      { ...image, id: "b", fileId: "shared" },
      { ...image, id: "c", fileId: "gone", isDeleted: true },
      { ...image, id: "d", fileId: "pending", status: "pending" },
      { ...image, id: "e", fileId: "error", status: "error" },
      { ...image, id: "f", fileId: "box", type: "rectangle" },
      { ...image, id: "g", fileId: "dropped", type: "selection" },
      { ...image, id: "h", fileId: "missing" },
    ],
  }),
  storedFileIds: [
    "gone",
    "shared",
    "pending",
    "error",
    "box",
    "dropped",
    "unused",
  ],
}

test("downloads only stored files used by the restored export", async () => {
  vi.mocked(fetchRoomFiles).mockImplementationOnce(async (_, ids) =>
    ids.map((fileId) => ({
      fileId,
      mimeType: "image/png",
      dataUrl: "data:image/png;base64,AA==",
    })),
  )
  const file = await toExcalidrawFile(drawing)
  const expected = ["shared", "pending", "error", "box"]
  expect(fetchRoomFiles).toHaveBeenCalledWith("drawings/d1", expected)
  const json = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsText(file)
  })
  expect(Object.keys(JSON.parse(json).files)).toEqual(expected)
})

test("fails the export if a required download fails", async () => {
  vi.mocked(fetchRoomFiles).mockRejectedValueOnce(
    new Error("Image shared did not load"),
  )
  await expect(toExcalidrawFile(drawing)).rejects.toThrow(
    "Image shared did not load",
  )
})
