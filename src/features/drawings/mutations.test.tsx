import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query"
import { act, renderHook } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, expect, test, vi } from "vitest"
import { useBulkStar } from "./bulk-mutations"
import { setDrawingsStarred } from "./bulk-server"
import {
  useMoveDrawingToFolder,
  useRenameDrawing,
  useToggleStarDrawing,
  useTrashDrawing,
} from "./mutations"
import { type Drawing, drawingsQueryOptions } from "./queries"

const { toastMock, serverMocks } = vi.hoisted(() => {
  const toastMock = Object.assign(
    vi.fn(() => "toast-1"),
    {
      error: vi.fn(),
      dismiss: vi.fn(),
    },
  )
  const serverMocks = {
    getDrawings: vi.fn(),
    getDrawingRows: vi.fn(),
    getDrawing: vi.fn(),
    createDrawing: vi.fn(),
    updateDrawing: vi.fn(),
    setDrawingStarred: vi.fn(),
    saveDrawingScene: vi.fn(),
    trashDrawing: vi.fn(),
    restoreDrawing: vi.fn(),
  }
  return { toastMock, serverMocks }
})

vi.mock("sonner", () => ({ toast: toastMock }))
vi.mock("./server", () => serverMocks)
vi.mock("./bulk-server", () => ({ setDrawingsStarred: vi.fn() }))
vi.mock("@/features/shares/server", () => ({}))
vi.mock("@/features/account/server", () => ({}))

function makeDrawing(id: string, updatedAt: Date): Drawing {
  return {
    id,
    name: `Drawing ${id}`,
    searchText: "",
    folderId: null,
    space: "private",
    createdBy: "user-1",
    creator: { name: "Ada", initials: "A", image: null },
    deletedBy: null,
    starred: false,
    deletedAt: null,
    trashRootId: null,
    createdAt: updatedAt,
    updatedAt,
  }
}

const d1 = makeDrawing("d1", new Date("2026-01-02"))
const d2 = makeDrawing("d2", new Date("2026-01-01"))

function setup() {
  const queryClient = new QueryClient()
  queryClient.setQueryData<Drawing[]>(["drawings", "list"], [d1, d2])
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useTrashDrawing(), { wrapper })
  return { queryClient, trash: result.current, wrapper }
}

const flush = () => act(async () => {})

beforeEach(() => {
  vi.clearAllMocks()
})

test("trashing removes the drawing from the cache instantly and shows an undo toast", async () => {
  serverMocks.trashDrawing.mockReturnValue(new Promise(() => {}))
  const { queryClient, trash } = setup()

  act(() => trash(d1))
  await flush()

  // Cache pruned before the server ever answers — tier-1 instant
  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([
    d2,
  ])
  expect(toastMock).toHaveBeenCalledWith(
    "Moved to trash",
    expect.objectContaining({
      action: expect.objectContaining({ label: "Undo" }),
    }),
  )
  expect(toastMock.error).not.toHaveBeenCalled()
})

test("a failed trash brings back only its own drawing", async () => {
  serverMocks.trashDrawing.mockImplementation(({ data }: { data: string }) =>
    data === "d1" ? Promise.reject(new Error("boom")) : new Promise(() => {}),
  )
  const { queryClient, trash } = setup()

  act(() => {
    trash(d1)
    trash(d2)
  })
  await flush()

  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([
    d1,
  ])
})

test("a drawing on its way to the trash does not return when another gets there", async () => {
  let settleSecond = () => {}
  serverMocks.trashDrawing.mockImplementation(({ data }: { data: string }) =>
    data === "d1"
      ? Promise.resolve()
      : new Promise<void>((resolve) => {
          settleSecond = resolve
        }),
  )
  // The server still has the second one.
  serverMocks.getDrawingRows.mockResolvedValue([d2])
  const { queryClient, trash } = setup()
  const stop = new QueryObserver(queryClient, {
    ...drawingsQueryOptions(),
    refetchInterval: false,
  }).subscribe(() => {})
  await flush()

  act(() => {
    trash(d1)
    trash(d2)
  })
  await flush()
  expect(serverMocks.getDrawingRows).not.toHaveBeenCalled()

  serverMocks.getDrawingRows.mockResolvedValue([])
  settleSecond()
  await flush()
  expect(serverMocks.getDrawingRows).toHaveBeenCalledWith({
    data: ["d1", "d2"],
  })
  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([])
  stop()
})

test("undo keeps the drawings that are still on their way to the trash away", async () => {
  serverMocks.trashDrawing.mockImplementation(({ data }: { data: string }) =>
    data === "d1" ? Promise.resolve() : new Promise(() => {}),
  )
  serverMocks.restoreDrawing.mockResolvedValue(undefined)
  serverMocks.getDrawings.mockResolvedValue([d1, d2])
  const { queryClient, trash } = setup()

  act(() => {
    trash(d1)
    trash(d2)
  })
  await flush()
  const undo = toastMock.mock.calls.at(0)?.at(1) as unknown as {
    action: { onClick: () => void }
  }
  await act(async () => undo.action.onClick())
  await flush()

  expect(serverMocks.restoreDrawing).toHaveBeenCalled()
  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([
    d1,
  ])
  expect(queryClient.getQueryState(["drawings", "list"])?.isInvalidated).toBe(
    false,
  )
})

test("a failed star leaves the other changes alone", async () => {
  serverMocks.setDrawingStarred.mockRejectedValue(new Error("boom"))
  serverMocks.trashDrawing.mockReturnValue(new Promise(() => {}))
  const { queryClient, trash, wrapper } = setup()
  const { result: star } = renderHook(() => useToggleStarDrawing(), { wrapper })

  act(() => {
    star.current.mutate({ data: { id: "d1", starred: true } })
    trash(d2)
  })
  await flush()

  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([
    d1,
  ])
})

test("a failed bulk star leaves the cards that were starred before alone", async () => {
  let failStar = () => {}
  vi.mocked(setDrawingsStarred)
    .mockReturnValueOnce(
      new Promise((_, reject) => {
        failStar = () => reject(new Error("boom"))
      }),
    )
    .mockReturnValueOnce(new Promise(() => {}))
  const { queryClient, wrapper } = setup()
  const list = ["drawings", "list"]
  const d3 = { ...makeDrawing("d3", new Date("2025-12-31")), starred: true }
  queryClient.setQueryData<Drawing[]>(list, [{ ...d1, starred: true }, d2, d3])
  const { result: star } = renderHook(() => useBulkStar(), { wrapper })

  act(() =>
    star.current.mutate({ data: { ids: ["d1", "d2", "d3"], starred: true } }),
  )
  await flush()
  act(() =>
    star.current.mutate({ data: { ids: ["d1", "d2"], starred: false } }),
  )
  await flush()
  failStar()
  await flush()

  expect(queryClient.getQueryData<Drawing[]>(list)).toEqual([d1, d2, d3])
})

test("undo re-adds the drawing in recency order and calls restore", async () => {
  serverMocks.trashDrawing.mockResolvedValue(undefined)
  serverMocks.restoreDrawing.mockResolvedValue(undefined)
  const { queryClient, trash } = setup()

  act(() => trash(d1))
  await flush()

  const options = toastMock.mock.calls.at(0)?.at(1) as unknown as {
    action: { onClick: () => void }
  }
  act(() => options.action.onClick())
  await flush()

  expect(serverMocks.restoreDrawing).toHaveBeenCalledWith({ data: "d1" })
  // Back exactly where it was: d1 is newer than d2, so it leads again
  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([
    d1,
    d2,
  ])
})

test("a failed rename rolls the cache back and shows an error toast", async () => {
  serverMocks.updateDrawing.mockRejectedValue(new Error("boom"))
  const queryClient = new QueryClient()
  queryClient.setQueryData<Drawing[]>(["drawings", "list"], [d1, d2])
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useRenameDrawing(), { wrapper })

  act(() =>
    result.current.mutate({
      data: { id: "d1", updateData: { name: "Renamed" } },
    }),
  )
  await flush()

  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([
    d1,
    d2,
  ])
  expect(toastMock.error).toHaveBeenCalledWith("Failed to rename")
})

test("moving to a folder patches the cache before the server answers", async () => {
  serverMocks.updateDrawing.mockReturnValue(new Promise(() => {}))
  const queryClient = new QueryClient()
  queryClient.setQueryData<Drawing[]>(["drawings", "list"], [d1, d2])
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useMoveDrawingToFolder(), { wrapper })

  act(() =>
    result.current.mutate({
      data: { id: "d1", updateData: { folderId: "f1" } },
    }),
  )
  await flush()

  expect(
    queryClient
      .getQueryData<Drawing[]>(["drawings", "list"])
      ?.find((d) => d.id === "d1")?.folderId,
  ).toBe("f1")
  expect(toastMock.error).not.toHaveBeenCalled()
})

test("a failed move rolls the cache back and shows an error toast", async () => {
  serverMocks.updateDrawing.mockRejectedValue(new Error("boom"))
  const queryClient = new QueryClient()
  queryClient.setQueryData<Drawing[]>(["drawings", "list"], [d1, d2])
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const { result } = renderHook(() => useMoveDrawingToFolder(), { wrapper })

  act(() =>
    result.current.mutate({
      data: { id: "d1", updateData: { folderId: "f1" } },
    }),
  )
  await flush()

  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([
    d1,
    d2,
  ])
  expect(toastMock.error).toHaveBeenCalledWith("Failed to move")
})

test("a failed trash rolls the cache back, drops the undo toast and shows an error", async () => {
  serverMocks.trashDrawing.mockRejectedValue(new Error("boom"))
  const { queryClient, trash } = setup()

  act(() => trash(d1))
  await flush()

  expect(queryClient.getQueryData<Drawing[]>(["drawings", "list"])).toEqual([
    d1,
    d2,
  ])
  expect(toastMock.dismiss).toHaveBeenCalledWith("toast-1")
  expect(toastMock.error).toHaveBeenCalledWith("Couldn't move to trash")
})
