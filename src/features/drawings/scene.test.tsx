/**
 * What the client does with the server's answer to a scene save — in
 * particular the refusal a shared drawing gets (canvas sharing spec §5.5).
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, render, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { expect, test, vi } from "vitest"
import { MAX_DRAWING_IMAGE_BYTES } from "@/features/collab/room-files"
import { drawingQueryOptions, drawingsQueryOptions } from "./queries"
import {
  buildScenePayload,
  getScenePayloadSignature,
  type ScenePayload,
  selectOversizedImages,
  useDrawingScene,
  useKnownStoredIds,
  useReloadSceneAfterRoom,
  useSaveScenePayload,
} from "./scene"
import { getDrawing, saveDrawingScene } from "./server"

// `@excalidraw/excalidraw` can't be loaded outside the browser build; the
// helpers this module imports from it are not on the path under test.
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "NEVER" },
  getNonDeletedElements: (elements: unknown[]) => elements,
  hashString: (value: string) => value.length,
  restoreAppState: () => ({}),
  restoreElements: (elements?: unknown[]) => elements ?? [],
  serializeAsJSON: () => "{}",
}))

// Without a meta tag the browser uses the drawing budget as its upload limit.
vi.mock("@/features/collab/room-files", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/features/collab/room-files")>()),
  MAX_DRAWING_IMAGE_BYTES: 20 * 1024,
}))

vi.mock("./server", () => ({
  getDrawing: vi.fn(),
  saveDrawingScene: vi.fn(),
}))
// Reached through the share query options; its module body opens the live db.
vi.mock("@/features/shares/server", () => ({ getDrawingShare: vi.fn() }))

const PAYLOAD: ScenePayload = {
  data: '{"elements":[]}',
  files: [],
  fileIds: [],
  keepFileIds: [],
  searchText: "",
  dataHash: 0,
}

const DRAWING = {
  id: "d1",
  name: "Sketch",
  data: '{"elements":[]}',
  updatedAt: new Date("2026-07-01"),
  storedFileIds: [],
}

const savedAt = new Date("2026-07-02")

function renderSaver(
  drawing: object = DRAWING,
  onOverCap: (fileIds: string[]) => void = () => {},
  known = new Set<string>(),
  onEvicted: (files: unknown[]) => void = () => {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  // Only the fields this path reads; the row has a dozen more.
  queryClient.setQueryData(drawingQueryOptions("d1").queryKey, drawing as never)
  const saveRef = {
    current: null as ((payload: typeof PAYLOAD) => Promise<unknown>) | null,
  }
  function Harness() {
    saveRef.current = useSaveScenePayload("d1", known, onOverCap, onEvicted)
    return null
  }
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  render(<Harness />, { wrapper })
  return { queryClient, saveRef }
}

test("a committed save is mirrored into the drawing cache", async () => {
  vi.mocked(saveDrawingScene).mockResolvedValue({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: [],
    evictedFiles: [],
    updatedAt: savedAt,
  })
  const { queryClient, saveRef } = renderSaver()
  const listed = { id: "d1", searchText: "", updatedAt: DRAWING.updatedAt }
  queryClient.setQueryData(drawingsQueryOptions().queryKey, [listed as never])

  await act(async () => {
    await saveRef.current?.({ ...PAYLOAD, data: '{"elements":["new"]}' })
  })

  expect(
    queryClient.getQueryData(drawingQueryOptions("d1").queryKey)?.data,
  ).toBe('{"elements":["new"]}')
  // The server's edit time, so Home asks for the preview it will keep.
  expect(
    queryClient.getQueryData(drawingsQueryOptions().queryKey)?.[0].updatedAt,
  ).toEqual(savedAt)
})

// A tab that was still saving solo when the drawing got shared or moved to
// Team — from another tab, or from this one before its queries caught up. The
// write is refused rather than failing, and refetching the share and the
// drawing is what flips this canvas into a Room, where the local scene is
// reconciled in.
test("a refused save leaves the cache alone and refetches the share and drawing", async () => {
  vi.mocked(saveDrawingScene).mockResolvedValue({ status: "shared" })
  const { queryClient, saveRef } = renderSaver()
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")

  await act(async () => {
    await saveRef.current?.({ ...PAYLOAD, data: '{"elements":["new"]}' })
  })

  expect(invalidate).toHaveBeenCalledWith({ queryKey: ["shares", "d1"] })
  expect(invalidate).toHaveBeenCalledWith({
    queryKey: ["drawings", "detail", "d1"],
    exact: true,
  })
  expect(
    queryClient.getQueryData(drawingQueryOptions("d1").queryKey)?.data,
  ).toBe(DRAWING.data)
})

test("a save mirrored into the cache does not re-render the open canvas", async () => {
  vi.mocked(saveDrawingScene).mockResolvedValue({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: [],
    evictedFiles: [],
    updatedAt: savedAt,
  })
  const { queryClient, saveRef } = renderSaver({
    ...DRAWING,
    storedFileIds: ["img"],
  })
  let renders = 0
  const { result } = renderHook(
    () => {
      renders++
      return useDrawingScene("d1")
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  )
  const opened = result.current
  const onOpen = renders
  const save = (payload: Partial<ScenePayload>) =>
    act(async () => {
      await saveRef.current?.({ ...PAYLOAD, ...payload })
      // The cache tells its observers in a later task.
      await new Promise((resolve) => setTimeout(resolve))
    })

  await save({ ...withImages("img"), data: '{"elements":["new"]}' })
  expect(renders).toBe(onOpen)

  await save(withImages("img", "two"))
  expect(result.current.drawing?.storedFileIds).toEqual(["img", "two"])
  expect(result.current.initialData).toBe(opened.initialData)
})

const file = (fileId: string) => ({
  fileId,
  mimeType: "image/png",
  dataUrl: `data:image/png;base64,${fileId}`,
})

/** A scene using these images, all loaded. */
const withImages = (...ids: string[]): ScenePayload => ({
  ...PAYLOAD,
  files: ids.map(file),
  fileIds: ids,
})

const sentFileIds = (call: number) =>
  vi
    .mocked(saveDrawingScene)
    .mock.calls[call][0].data.files.map((sent) => sent.fileId)

test("image bytes go up once: stored images are not sent again", async () => {
  vi.mocked(saveDrawingScene).mockReset().mockResolvedValue({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: [],
    evictedFiles: [],
    updatedAt: savedAt,
  })
  const { saveRef } = renderSaver({ ...DRAWING, storedFileIds: ["old"] })

  await act(async () => {
    await saveRef.current?.(withImages("old", "new"))
  })

  expect(sentFileIds(0)).toEqual(["new"])
})

// Another tab removed the image and saved, so this tab's cache is stale.
test("images the server reports missing are sent again", async () => {
  vi.mocked(saveDrawingScene)
    .mockReset()
    .mockResolvedValueOnce({
      status: "saved",
      missingFileIds: ["old"],
      overCapFileIds: [],
      evictedFiles: [],
      updatedAt: savedAt,
    })
    .mockResolvedValueOnce({
      status: "saved",
      missingFileIds: [],
      overCapFileIds: [],
      evictedFiles: [],
      updatedAt: savedAt,
    })
  const { saveRef } = renderSaver({ ...DRAWING, storedFileIds: ["old"] })

  await act(async () => {
    await saveRef.current?.(withImages("old"))
  })

  expect(sentFileIds(0)).toEqual([])
  expect(sentFileIds(1)).toEqual(["old"])
})

// A tab asleep while guests drew wakes to a dead link with its old scene.
function renderReload() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const api = { updateScene: vi.fn() }
  const hook = renderHook(
    ({ isSharedSpace }) =>
      useReloadSceneAfterRoom("d1", isSharedSpace, api as never, () => {}),
    {
      initialProps: { isSharedSpace: true },
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={queryClient}>
          {children}
        </QueryClientProvider>
      ),
    },
  )
  return { api, hook, queryClient }
}

test("leaving a room holds autosave until the stored scene is on the canvas", async () => {
  let answer = (_drawing: unknown) => {}
  vi.mocked(getDrawing).mockReturnValue(
    new Promise((resolve) => {
      answer = resolve
    }) as never,
  )
  const { api, hook } = renderReload()
  expect(hook.result.current).toBe(false)

  hook.rerender({ isSharedSpace: false })
  expect(hook.result.current).toBe(true)
  expect(api.updateScene).not.toHaveBeenCalled()

  answer({
    ...DRAWING,
    data: '{"elements":[{"id":"guest"}]}',
    storedFileIds: ["img"],
  })
  await waitFor(() => expect(hook.result.current).toBe(false))
  expect(api.updateScene).toHaveBeenCalledWith({
    elements: [{ id: "guest" }],
    captureUpdate: "NEVER",
  })
})

test("a detail request started before the Room closed cannot resume autosave", async () => {
  const { api, hook, queryClient } = renderReload()
  let finishOld = () => {}
  vi.mocked(getDrawing)
    .mockReset()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finishOld = () => resolve(DRAWING)
      }) as never,
    )
    .mockResolvedValueOnce({
      ...DRAWING,
      data: '{"elements":[{"id":"guest"}]}',
    } as never)
  const pending = queryClient.prefetchQuery(drawingQueryOptions("d1"))
  hook.rerender({ isSharedSpace: false })
  expect(hook.result.current).toBe(true)
  await act(async () => {
    finishOld()
    await pending
  })
  await waitFor(() => expect(hook.result.current).toBe(false))
  expect(api.updateScene).toHaveBeenCalledTimes(1)
  expect(api.updateScene).toHaveBeenCalledWith(
    expect.objectContaining({ elements: [{ id: "guest" }] }),
  )
})

test.each(["failed", "pending"])(
  "a %s reload cannot seed the next solo canvas with stale data",
  async (state) => {
    const { api, hook, queryClient } = renderReload()
    const detail = drawingQueryOptions("d1")
    queryClient.setQueryData(detail.queryKey, DRAWING as never)
    const reload = vi.mocked(getDrawing).mockReset()
    if (state === "failed") reload.mockRejectedValueOnce(new Error("offline"))
    else reload.mockReturnValueOnce(new Promise(() => {}) as never)
    hook.rerender({ isSharedSpace: false })
    await waitFor(() => expect(reload).toHaveBeenCalledOnce())
    await act(async () => {})
    expect(hook.result.current).toBe(true)
    expect(api.updateScene).not.toHaveBeenCalled()
    hook.unmount()

    // The Room retry succeeded while the owner was away. Reopen through
    // the route loader's cache-first read.
    const fresh = {
      ...DRAWING,
      data: '{"elements":[{"id":"guest"}]}',
      storedFileIds: ["img"],
    }
    reload.mockResolvedValueOnce(fresh as never)
    expect(await queryClient.ensureQueryData(detail)).toEqual(fresh)
    expect(reload).toHaveBeenCalledTimes(2)
  },
)

// Else the next save would skip them as stored, and they'd never show refused.
test("images refused at the image cap are reported and kept out of the cache", async () => {
  vi.mocked(saveDrawingScene)
    .mockReset()
    .mockResolvedValue({
      status: "saved",
      missingFileIds: [],
      overCapFileIds: ["big"],
      evictedFiles: [],
      updatedAt: savedAt,
    })
  const onOverCap = vi.fn()
  const { queryClient, saveRef } = renderSaver(DRAWING, onOverCap)

  await act(async () => {
    await saveRef.current?.(withImages("ok", "big"))
  })

  expect(onOverCap).toHaveBeenCalledWith(["big"])
  expect(
    queryClient.getQueryData(drawingQueryOptions("d1").queryKey)?.storedFileIds,
  ).toEqual(["ok"])
})

// The canvas opens before its images. One that loads later must not look like
// an edit, or opening a drawing would save it and move it to the top.
test("a stored image that finishes loading leaves the scene's signature alone", () => {
  const elements = [{ type: "image", fileId: "a", status: "pending" }]
  const scene = (files: object) =>
    ({ elements, appState: {}, files }) as unknown as Parameters<
      typeof buildScenePayload
    >[0]
  const bytes = { a: { id: "a", mimeType: "image/png", dataURL: "data:," } }
  const signature = (files: object, stored: string[]) =>
    getScenePayloadSignature(buildScenePayload(scene(files), new Set(stored)))

  const opened = buildScenePayload(scene({}), new Set(["a"]))
  expect(opened).toMatchObject({ files: [], fileIds: ["a"] })
  expect(signature(bytes, ["a"])).toBe(signature({}, ["a"]))
  // A new image's bytes are an edit.
  expect(signature(bytes, [])).not.toBe(signature({}, []))
})

// Undo brings the element back. If its bytes never came, only the server has them.
test("a stored image removed before it loaded is kept, until it loads", () => {
  const payload = (files: object) =>
    buildScenePayload(
      {
        elements: [{ type: "image", fileId: "a", isDeleted: true }],
        appState: {},
        files,
      } as unknown as Parameters<typeof buildScenePayload>[0],
      new Set(["a"]),
    )

  expect(payload({})).toMatchObject({ fileIds: [], keepFileIds: ["a"] })
  expect(payload({ a: { id: "a", dataURL: "data:," } }).keepFileIds).toEqual([])
})

test("a save made while a stored image loads keeps it known as stored", async () => {
  vi.mocked(saveDrawingScene).mockReset().mockResolvedValue({
    status: "saved",
    missingFileIds: [],
    overCapFileIds: [],
    evictedFiles: [],
    updatedAt: new Date(),
  })
  const { queryClient, saveRef } = renderSaver({
    ...DRAWING,
    storedFileIds: ["slow"],
  })

  await act(async () => {
    await saveRef.current?.({ ...PAYLOAD, files: [], fileIds: ["slow"] })
  })

  expect(sentFileIds(0)).toEqual([])
  expect(
    queryClient.getQueryData(drawingQueryOptions("d1").queryKey)?.storedFileIds,
  ).toEqual(["slow"])
})

test("an image another tab removed while it loads here is sent once it has", async () => {
  vi.mocked(saveDrawingScene)
    .mockReset()
    .mockResolvedValue({
      status: "saved",
      missingFileIds: ["slow", "broken-before"],
      overCapFileIds: [],
      evictedFiles: [],
      updatedAt: new Date(),
    })
  const known = new Set(["slow"])
  const { queryClient, saveRef } = renderSaver(
    { ...DRAWING, storedFileIds: ["slow"] },
    undefined,
    known,
  )

  let outcome: unknown
  await act(async () => {
    outcome = await saveRef.current?.({ ...PAYLOAD, fileIds: ["slow"] })
  })

  // Not "saved", so autosave sends the scene again when the bytes arrive.
  expect(outcome).toBe("skipped")
  expect(
    queryClient.getQueryData(drawingQueryOptions("d1").queryKey)?.storedFileIds,
  ).toEqual([])
  expect(known).toEqual(new Set())
})

test("a removed image the server dropped for room goes to the canvas", async () => {
  vi.mocked(saveDrawingScene)
    .mockReset()
    .mockResolvedValue({
      status: "saved",
      missingFileIds: [],
      overCapFileIds: [],
      evictedFiles: [
        { fileId: "removed", mimeType: "image/png", dataUrl: "data:,x" },
      ],
      updatedAt: savedAt,
    })
  const known = new Set(["removed"])
  const onEvicted = vi.fn()
  const { queryClient, saveRef } = renderSaver(
    { ...DRAWING, storedFileIds: ["removed"] },
    undefined,
    known,
    onEvicted,
  )

  await act(async () => {
    await saveRef.current?.({ ...withImages("new"), keepFileIds: ["removed"] })
  })

  expect(onEvicted).toHaveBeenCalledWith([
    expect.objectContaining({ id: "removed", dataURL: "data:,x" }),
  ])
  expect(
    queryClient.getQueryData(drawingQueryOptions("d1").queryKey)?.storedFileIds,
  ).toEqual(["new"])
  expect(known).toEqual(new Set(["new"]))

  // An undo saved before the canvas had the bytes, or after it closed.
  await act(async () => {
    await saveRef.current?.({ ...PAYLOAD, fileIds: ["removed"] })
  })
  expect(sentFileIds(1)).toEqual(["removed"])
})

test("a refetch that drops or adds an image leaves an untouched scene's signature alone", () => {
  const scene = {
    elements: [
      { type: "image", fileId: "removed", status: "saved" },
      { type: "image", fileId: "uploading", status: "pending" },
    ],
    appState: {},
    files: {},
  } as unknown as Parameters<typeof buildScenePayload>[0]
  const { result, rerender } = renderHook(
    (storedFileIds) => useKnownStoredIds(scene.elements, storedFileIds),
    { initialProps: ["removed"] },
  )
  const signature = () =>
    getScenePayloadSignature(buildScenePayload(scene, result.current))
  const opened = signature()

  rerender(["uploading", "new"])
  expect(signature()).toBe(opened)
})

test("flags only unstored images over the cap, base64 or URL-encoded", () => {
  const cap = MAX_DRAWING_IMAGE_BYTES
  const png = (bytes: number) =>
    `data:image/png;base64,${Buffer.alloc(bytes).toString("base64")}`
  const images = {
    fits: png(cap),
    big: png(cap + 1),
    // Over the cap as text, under it once unescaped.
    svg: `data:image/svg+xml,${"%20".repeat(cap / 2)}`,
    stored: png(cap + 1),
  }
  const elements = Object.keys(images).map((fileId) => ({
    type: "image",
    fileId,
    status: "pending",
  }))
  const files = Object.fromEntries(
    Object.entries(images).map(([id, dataURL]) => [id, { id, dataURL }]),
  )
  const select = (stored: string[]) =>
    selectOversizedImages(elements as never, files as never, new Set(stored))

  expect(select(["stored"])).toEqual(["big"])
  // The next pass sees the same file objects but a different stored set.
  expect(select([])).toEqual(["big", "stored"])
})
