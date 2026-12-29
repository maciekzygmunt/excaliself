// @vitest-environment jsdom
import { fireEvent, renderHook } from "@testing-library/react"
import { toast } from "sonner"
import { beforeEach, expect, test, vi } from "vitest"
import * as fileTransport from "./file-transport"
import type { SceneElement } from "./protocol"
import { roomPathForToken } from "./room-url"
import { useRoomFiles } from "./use-room-files"

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never" },
  newElementWith: (element: object, updates: object) => ({
    ...element,
    ...updates,
  }),
}))

beforeEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const image = { id: "e1", type: "image", fileId: "f1", status: "pending" }
const elements = [image] as unknown as readonly SceneElement[]
const files = {
  f1: { id: "f1", mimeType: "image/png", dataURL: "data:,", created: 1 },
} as never

/** A live canvas holding the pending image `f1`. */
function openRoom() {
  const scene: unknown[] = [image]
  const api = {
    getSceneElementsIncludingDeleted: () => scene,
    getFiles: () => files,
    updateScene: ({ elements }: { elements: unknown[] }) =>
      scene.splice(0, scene.length, ...elements),
  }
  const room = roomPathForToken("tok-1")
  const storedFileIds: string[] = []
  const { result, rerender } = renderHook(
    ({ reconnecting }) =>
      useRoomFiles({
        room,
        source: room,
        excalidrawAPI: api as never,
        storedFileIds,
        reconnecting,
        mergeIncoming: () => {},
      }),
    { initialProps: { reconnecting: false } },
  )
  return {
    /** The image is added, or added again. */
    add: async () => {
      result.current.uploadPending([...elements], files)
      await result.current.flushUploads()
    },
    setReconnecting: async (reconnecting: boolean) => {
      rerender({ reconnecting })
      // Not after a drop: an upload may hang until the reconnect.
      if (!reconnecting) await result.current.flushUploads()
    },
    status: () => (scene[0] as { status: string }).status,
  }
}

const errorToasts = () =>
  vi.mocked(toast.error).mock.calls.map(([, options]) => options?.id)

test.each([
  ["too-large", "image-too-large"],
  ["rate-limited", "image-rate-limited"],
  ["invalid", "image-invalid"],
  ["full", "image-cap-full"],
] as const)(
  "a %s refusal marks the image broken and says why",
  async (outcome, id) => {
    vi.spyOn(fileTransport, "uploadRoomFile").mockResolvedValue(outcome)
    const canvas = openRoom()
    await canvas.add()
    expect(canvas.status()).toBe("error")
    expect(errorToasts()).toEqual([id])

    // Final: a reconnect doesn't ask again.
    await canvas.setReconnecting(true)
    await canvas.setReconnecting(false)
    expect(fileTransport.uploadRoomFile).toHaveBeenCalledOnce()
  },
)

test("re-adding a rate-limited image uploads it again", async () => {
  vi.spyOn(fileTransport, "uploadRoomFile")
    .mockResolvedValueOnce("rate-limited")
    .mockResolvedValueOnce("stored")
  const canvas = openRoom()
  await canvas.add()
  await canvas.add()
  expect(canvas.status()).toBe("saved")
  expect(errorToasts()).toEqual(["image-rate-limited"])
})

test("an image added while disconnected uploads once the room is back", async () => {
  const post = vi
    .spyOn(fileTransport, "uploadRoomFile")
    .mockResolvedValue("failed")
  const canvas = openRoom()
  await canvas.setReconnecting(true)
  await canvas.add()
  await canvas.add()
  // The connection flaps: one try each time, and no second toast.
  await canvas.setReconnecting(false)
  await canvas.setReconnecting(true)
  expect(post).toHaveBeenCalledTimes(2)
  expect(canvas.status()).toBe("pending")

  post.mockResolvedValue("stored")
  await canvas.setReconnecting(false)
  expect(post).toHaveBeenCalledTimes(3)
  expect(canvas.status()).toBe("saved")
  expect(toast.warning).toHaveBeenCalledTimes(1)
  expect(toast.error).not.toHaveBeenCalled()
})

test("a reconnect restarts an upload that hangs on the dead connection", async () => {
  const post = vi
    .spyOn(fileTransport, "uploadRoomFile")
    .mockImplementationOnce(
      (_room, _file, signal) =>
        new Promise((resolve) =>
          signal?.addEventListener("abort", () => resolve("failed")),
        ),
    )
    .mockResolvedValueOnce("stored")
  const canvas = openRoom()
  void canvas.add()
  await canvas.setReconnecting(true)
  await canvas.setReconnecting(false)
  expect(post).toHaveBeenCalledTimes(2)
  expect(canvas.status()).toBe("saved")
})

test("with the room up, a failing upload retries for a while, then says so", async () => {
  vi.useFakeTimers()
  const post = vi
    .spyOn(fileTransport, "uploadRoomFile")
    .mockResolvedValue("failed")
  const canvas = openRoom()
  await canvas.add()
  expect(toast.warning).not.toHaveBeenCalled()

  // A dead connection shows within 95 s; until then it must not be given up.
  await vi.advanceTimersByTimeAsync(95_000)
  expect(canvas.status()).toBe("pending")
  await vi.advanceTimersByTimeAsync(300_000)
  expect(post).toHaveBeenCalledTimes(6)
  expect(canvas.status()).toBe("error")
  expect(errorToasts()).toEqual(["image-upload-failed"])

  // Added again by hand.
  post.mockResolvedValue("stored")
  await canvas.add()
  expect(canvas.status()).toBe("saved")
})

/** A canvas with the stored image `f1` selected and its bytes to be fetched. */
function openStored() {
  const files: Record<string, unknown> = {}
  const addFiles = vi.fn((added: { id: string }[]) => {
    for (const file of added) files[file.id] = file
  })
  const api = {
    getSceneElements: () => [image],
    getAppState: () => ({ selectedElementIds: { e1: true } }),
    getFiles: () => files,
    addFiles,
  }
  const storedFileIds = ["f1"]
  const { result, unmount } = renderHook(() =>
    useRoomFiles({
      room: null,
      source: roomPathForToken("tok-1"),
      excalidrawAPI: api as never,
      storedFileIds,
      reconnecting: false,
      mergeIncoming: () => {},
    }),
  )
  return { result, unmount, addFiles }
}

const exportFile = ({ imagesLoaded }: ReturnType<typeof useRoomFiles>) =>
  imagesLoaded("json", { elements: [image], files: {} } as never, {
    signal: new AbortController().signal,
  })

test("an export retries an image that failed, and warns if it fails again", async () => {
  const get = vi
    .spyOn(fileTransport, "fetchRoomFile")
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ id: "f1" } as never)
  const { result, addFiles } = openStored()
  await vi.waitFor(() => expect(get).toHaveResolvedWith(null))

  await exportFile(result.current)
  expect(get).toHaveBeenCalledTimes(2)
  expect(toast.error).toHaveBeenCalledOnce()

  await exportFile(result.current)
  expect(addFiles).toHaveBeenCalledWith([{ id: "f1" }])
  expect(toast.error).toHaveBeenCalledOnce()
})

test("an export goes on with its images after the drawing is left", async () => {
  // Leaving aborts the first request.
  const get = vi
    .spyOn(fileTransport, "fetchRoomFile")
    .mockImplementationOnce(
      (_source, _id, signal) =>
        new Promise((resolve) =>
          signal?.addEventListener("abort", () => resolve(null)),
        ),
    )
    .mockResolvedValueOnce({ id: "f1" } as never)
  const { result, unmount, addFiles } = openStored()

  const exported = exportFile(result.current)
  unmount()
  await exported
  expect(get).toHaveBeenCalledTimes(2)
  expect(addFiles).toHaveBeenCalledWith([{ id: "f1" }])
  expect(toast.error).not.toHaveBeenCalled()
})

test("an image can't be copied until its bytes are here to go along", async () => {
  // Fails once; the held copy asks again.
  const get = vi
    .spyOn(fileTransport, "fetchRoomFile")
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce({ id: "f1" } as never)
  const { result } = openStored()
  const canvas = document.createElement("div")
  canvas.className = "excalidraw"
  canvas.tabIndex = 0
  document.body.append(canvas)
  canvas.focus()
  const excalidrawTakes = vi.fn()
  for (const type of ["copy", "cut", "keydown"])
    document.addEventListener(type, excalidrawTakes)
  const take = () => {
    fireEvent.copy(canvas)
    fireEvent.cut(canvas)
    fireEvent.keyDown(canvas, { key: "x", metaKey: true })
  }

  await vi.waitFor(() => expect(get).toHaveResolvedWith(null))
  take()
  expect(get).toHaveBeenCalledTimes(2)
  // Downloaded, but not on the canvas yet.
  await vi.waitFor(() => expect(get).toHaveResolvedWith({ id: "f1" }))
  take()
  expect(excalidrawTakes).not.toHaveBeenCalled()

  await exportFile(result.current)
  take()
  expect(excalidrawTakes).toHaveBeenCalledTimes(3)

  for (const type of ["copy", "cut", "keydown"])
    document.removeEventListener(type, excalidrawTakes)
  canvas.remove()
})
