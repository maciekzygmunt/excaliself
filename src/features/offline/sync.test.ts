import { expect, test, vi } from "vitest"
import { syncDeviceDrawing } from "./server"
import { deviceDrawingRecord, readDeviceDrawing } from "./store"
import { syncDeviceDrawingNow } from "./sync"

vi.mock("./server", () => ({ syncDeviceDrawing: vi.fn() }))
vi.mock("./store", () => ({
  deviceDrawingRecord: vi.fn(),
  markDeviceDrawingSaved: vi.fn(),
  readDeviceDrawing: vi.fn(),
}))

test("removed images a copy keeps for undo are not uploaded", async () => {
  vi.stubGlobal("navigator", {
    locks: {
      request: (_name: string, _options: object, run: (lock: object) => void) =>
        run({}),
    },
  })
  const image = (fileId: string) => ({
    fileId,
    mimeType: "image/png",
    dataUrl: "data:,",
  })
  const drawing = {
    owner: "user-1",
    id: "d1",
    name: "Plan",
    data: JSON.stringify({ elements: [{ type: "image", fileId: "used" }] }),
    baseRevision: null,
    status: "pending" as const,
  }
  vi.mocked(deviceDrawingRecord).mockResolvedValue(drawing)
  vi.mocked(readDeviceDrawing).mockResolvedValue({
    ...drawing,
    files: [image("removed"), image("used")],
  })
  vi.mocked(syncDeviceDrawing).mockResolvedValue({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: [],
    evictedFiles: [],
    updatedAt: new Date(),
  })

  expect(await syncDeviceDrawingNow("user-1", "d1")).toEqual({
    status: "synced",
  })
  const [{ data }] = vi.mocked(syncDeviceDrawing).mock.calls[0]
  expect(data.files.map((file) => file.fileId)).toEqual(["used"])
  vi.unstubAllGlobals()
})
