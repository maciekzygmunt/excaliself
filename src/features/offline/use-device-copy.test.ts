// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { renderHook, waitFor } from "@testing-library/react"
import { createElement, type ReactNode } from "react"
import { afterEach, expect, test, vi } from "vitest"
import { fetchRoomFiles } from "@/features/collab/file-transport"
import { drawingQueryOptions } from "@/features/drawings/queries"
import { isDeviceDrawingKept, keepDeviceDrawing } from "./store"
import { useDeviceCopy } from "./use-device-copy"

vi.mock("@/features/collab/file-transport", () => ({ fetchRoomFiles: vi.fn() }))
vi.mock("@/features/drawings/scene", () => ({}))
vi.mock("@/features/drawings/server", () => ({}))
// The real hash resolves outside fake time.
vi.mock("@/features/drawings/scene-revision", () => ({
  sceneRevision: async (data: string) => `hash of ${data}`,
}))
vi.mock("./store", () => ({
  isDeviceDrawingKept: vi.fn(async () => false),
  keepDeviceDrawing: vi.fn(async () => {}),
}))
vi.mock("./sync", () => ({
  holdDeviceDrawing: () => ({ granted: Promise.resolve(), release: () => {} }),
}))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

const drawing = { id: "d1", name: "Plan", data: "v1", storedFileIds: ["a"] }

function renderCopy() {
  const client = new QueryClient()
  const store = (loaded: typeof drawing) =>
    client.setQueryData(drawingQueryOptions("d1").queryKey, loaded as never)
  store(drawing)
  const stored = new Set<string>()
  const { result } = renderHook(
    () => useDeviceCopy("user-1", "d1", stored, true),
    {
      wrapper: ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, children),
    },
  )
  return { result, store }
}

test("a copy whose images failed to load is made later, from the scene as it is then", async () => {
  vi.useFakeTimers()
  vi.mocked(fetchRoomFiles)
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue([])
  const { store } = renderCopy()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(keepDeviceDrawing).not.toHaveBeenCalled()

  store({ ...drawing, data: "v2", storedFileIds: ["a", "b"] })
  await vi.advanceTimersByTimeAsync(10_000)
  expect(keepDeviceDrawing).toHaveBeenCalledWith(
    "user-1",
    expect.objectContaining({ data: "v2" }),
    "hash of v2",
  )
  expect(vi.mocked(fetchRoomFiles).mock.lastCall?.[1]).toEqual(["a", "b"])
})

// Else edits made while the images can't be fetched would not be kept.
test("a version this device already holds needs no images from the server", async () => {
  vi.mocked(isDeviceDrawingKept).mockResolvedValueOnce(true)
  const { result } = renderCopy()

  await waitFor(() => expect(result.current.keeping).toBe(true))
  expect(isDeviceDrawingKept).toHaveBeenCalledWith(
    "user-1",
    "d1",
    "hash of v1",
    ["a"],
  )
  expect(fetchRoomFiles).not.toHaveBeenCalled()
})
