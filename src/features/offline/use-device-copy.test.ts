import { renderHook } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { fetchRoomFiles } from "@/features/collab/file-transport"
import { keepDeviceDrawing } from "./store"
import { useDeviceCopy } from "./use-device-copy"

vi.mock("@/features/collab/file-transport", () => ({ fetchRoomFiles: vi.fn() }))
vi.mock("@/features/drawings/scene", () => ({}))
// The real hash resolves outside fake time.
vi.mock("@/features/drawings/scene-revision", () => ({
  sceneRevision: async (data: string) => `hash of ${data}`,
}))
vi.mock("./store", () => ({ keepDeviceDrawing: vi.fn(async () => {}) }))
vi.mock("./sync", () => ({
  holdDeviceDrawing: () => ({ granted: Promise.resolve(), release: () => {} }),
}))

afterEach(() => {
  vi.useRealTimers()
})

test("a copy whose images failed to load is made later, from the scene as it is then", async () => {
  vi.useFakeTimers()
  vi.mocked(fetchRoomFiles)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue([])
  const stored = new Set<string>()
  const drawing = { id: "d1", name: "Plan", data: "v1", storedFileIds: ["a"] }
  const { rerender } = renderHook(
    (props) => useDeviceCopy("user-1", props, stored, true),
    { initialProps: drawing },
  )
  await vi.advanceTimersByTimeAsync(1_000)
  expect(keepDeviceDrawing).not.toHaveBeenCalled()

  rerender({ ...drawing, data: "v2", storedFileIds: ["a", "b"] })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(keepDeviceDrawing).toHaveBeenCalledWith(
    "user-1",
    expect.objectContaining({ data: "v2" }),
    "hash of v2",
  )
  expect(vi.mocked(fetchRoomFiles).mock.lastCall?.[1]).toEqual(["a", "b"])
})
