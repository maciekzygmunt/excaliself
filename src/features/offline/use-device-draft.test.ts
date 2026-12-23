import { renderHook } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { addDeviceImages, writeDeviceDraft } from "./store"
import { useDeviceDraft } from "./use-device-draft"

vi.mock("@/features/drawings/scene", () => ({
  buildScenePayload: (scene: object) => scene,
  getScenePayloadSignature: ({ data }: { data: string }) => data,
}))
vi.mock("./store", () => ({
  addDeviceImages: vi.fn(async () => {}),
  writeDeviceDraft: vi.fn(async () => true),
}))

afterEach(() => {
  vi.useRealTimers()
})

// Another tab may finish an upload after this device kept the drawing.
test("an image that loads late is added to the device once, not as an edit", async () => {
  vi.useFakeTimers()
  const { result } = renderHook(() => useDeviceDraft("user-1", "d1"))
  const image = { fileId: "late" }
  const change = async (files: object[]) => {
    result.current.onChange({ data: "v1", files } as never)
    await vi.advanceTimersByTimeAsync(300)
  }

  await change([])
  await change([image])
  await change([image])
  expect(addDeviceImages).toHaveBeenCalledExactlyOnceWith("user-1", "d1", [
    image,
  ])
  expect(writeDeviceDraft).not.toHaveBeenCalled()
})
