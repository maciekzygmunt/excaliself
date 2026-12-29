// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { syncDeviceDrawing } from "./server"
import {
  deviceDrawingRecord,
  listPendingDeviceDrawings,
  readDeviceDrawing,
  subscribeToDeviceDrawings,
} from "./store"
import { syncDeviceDrawingNow, useDeviceSync } from "./sync"

vi.mock("./server", () => ({ syncDeviceDrawing: vi.fn() }))
vi.mock("./store", () => ({
  listPendingDeviceDrawings: vi.fn(),
  subscribeToDeviceDrawings: vi.fn(() => () => {}),
  // Open in an editor, so a sync leaves it pending.
  deviceDrawingRecord: vi.fn(async () => ({ status: "pending" })),
  markDeviceDrawingSaved: vi.fn(),
  readDeviceDrawing: vi.fn(),
}))

const pending = vi.mocked(listPendingDeviceDrawings)

beforeEach(() => {
  vi.useFakeTimers()
  pending.mockReset().mockResolvedValue([])
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test("with nothing pending, the store is left alone until something changes", async () => {
  renderHook(() => useDeviceSync("ada"))
  await vi.advanceTimersByTimeAsync(0)
  const onLoad = pending.mock.calls.length
  await vi.advanceTimersByTimeAsync(60_000)
  expect(pending).toHaveBeenCalledTimes(onLoad)

  const changed = vi.mocked(subscribeToDeviceDrawings).mock.lastCall?.[0]
  changed?.()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(pending.mock.calls.length).toBeGreaterThan(onLoad)
})

test("a drawing still pending is tried again until it goes up", async () => {
  pending.mockResolvedValue(["d1"])
  renderHook(() => useDeviceSync("ada"))
  await vi.advanceTimersByTimeAsync(0)
  const onLoad = pending.mock.calls.length
  await vi.advanceTimersByTimeAsync(20_000)
  const retried = pending.mock.calls.length
  expect(retried).toBeGreaterThan(onLoad)

  pending.mockResolvedValue([])
  await vi.advanceTimersByTimeAsync(10_000)
  const settled = pending.mock.calls.length
  await vi.advanceTimersByTimeAsync(60_000)
  expect(pending).toHaveBeenCalledTimes(settled)
})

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
