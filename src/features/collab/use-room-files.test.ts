import { fireEvent, renderHook } from "@testing-library/react"
import { toast } from "sonner"
import { beforeEach, expect, test, vi } from "vitest"
import * as fileTransport from "./file-transport"
import type { SceneElement } from "./protocol"
import { roomPathForToken } from "./room-url"
import { useRoomFiles } from "./use-room-files"

vi.mock("sonner", () => ({ toast: { error: vi.fn(), info: vi.fn() } }))

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never" },
  newElementWith: (element: object, updates: object) => ({
    ...element,
    ...updates,
  }),
}))

beforeEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

const image = { id: "e1", type: "image", fileId: "f1", status: "pending" }
const elements = [image] as unknown as readonly SceneElement[]
const files = {
  f1: { id: "f1", mimeType: "image/png", dataURL: "data:,", created: 1 },
} as never

/** Uploads `f1` `times` times; returns the image's last status and toasts. */
async function upload(times: number) {
  const scene: unknown[] = [image]
  const api = {
    getSceneElementsIncludingDeleted: () => scene,
    getFiles: () => ({}),
    updateScene: ({ elements }: { elements: unknown[] }) =>
      scene.splice(0, scene.length, ...elements),
  }
  const { result } = renderHook(() =>
    useRoomFiles({
      room: roomPathForToken("tok-1"),
      source: roomPathForToken("tok-1"),
      excalidrawAPI: api as never,
      storedFileIds: [],
    }),
  )
  for (let i = 0; i < times; i++) {
    result.current.uploadPending(elements, files)
    await result.current.flushUploads()
  }
  return {
    status: (scene[0] as { status: string }).status,
    toasts: vi.mocked(toast.error).mock.calls.map(([, options]) => options?.id),
  }
}

test.each([
  ["too-large", "image-too-large"],
  ["rate-limited", "image-rate-limited"],
  ["invalid", "image-invalid"],
  ["full", "image-cap-full"],
] as const)(
  "a %s refusal marks the image broken and says why",
  async (outcome, id) => {
    vi.spyOn(fileTransport, "uploadRoomFile").mockResolvedValue(outcome)
    expect(await upload(1)).toEqual({ status: "error", toasts: [id] })
  },
)

test("re-adding a rate-limited image uploads it again", async () => {
  vi.spyOn(fileTransport, "uploadRoomFile")
    .mockResolvedValueOnce("rate-limited")
    .mockResolvedValueOnce("stored")
  expect(await upload(2)).toEqual({
    status: "saved",
    toasts: ["image-rate-limited"],
  })
})

test("a failed upload retries quietly, then says so on the last attempt", async () => {
  vi.spyOn(fileTransport, "uploadRoomFile").mockResolvedValue("failed")
  expect(await upload(2)).toEqual({ status: "pending", toasts: [] })
  expect(await upload(3)).toEqual({
    status: "error",
    toasts: ["image-upload-failed"],
  })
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
