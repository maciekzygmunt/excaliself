// @vitest-environment jsdom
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

test("holds the latest edit only once its write has landed", async () => {
  vi.useFakeTimers()
  const { result } = renderHook(() => useDeviceDraft("user-1", "d1"))
  const change = (data: string) =>
    result.current.onChange({ data, files: [] } as never)
  change("opened")
  expect(result.current.holdsLatest()).toBe(true)

  change("edit")
  expect(result.current.holdsLatest()).toBe(false)
  vi.mocked(writeDeviceDraft).mockResolvedValueOnce(false)
  await result.current.flush()
  expect(result.current.holdsLatest()).toBe(false)

  change("edit")
  await result.current.flush()
  expect(result.current.holdsLatest()).toBe(true)
})

test("an undo is not held while a newer write can still replace it", async () => {
  vi.useFakeTimers()
  const { result } = renderHook(() => useDeviceDraft("user-1", "d1"))
  const change = (data: string) =>
    result.current.onChange({ data, files: [] } as never)
  const lands: Array<(ok: boolean) => void> = []
  const deferred = () => new Promise<boolean>((resolve) => lands.push(resolve))
  vi.mocked(writeDeviceDraft)
    .mockImplementationOnce(deferred)
    .mockImplementationOnce(deferred)
    .mockImplementationOnce(deferred)
  const land = async (write: number) => {
    await vi.advanceTimersByTimeAsync(0)
    lands[write](true)
    await vi.advanceTimersByTimeAsync(0)
  }

  change("opened")
  for (const data of ["a", "b", "a"]) {
    change(data)
    void result.current.flush()
  }
  await land(0)
  expect(result.current.holdsLatest()).toBe(false)
  await land(1)
  expect(result.current.holdsLatest()).toBe(false)
  await land(2)
  expect(result.current.holdsLatest()).toBe(true)
})
