import {
  focusManager,
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query"
import { act, cleanup, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import {
  drawingEditQueryOptions,
  type PendingDrawingEdit,
  refreshAfterDecision,
} from "@/features/drawing-edits/queries"
import { getDrawingEdit } from "@/features/drawing-edits/server"
import { useToggleStarDrawing } from "@/features/drawings/mutations"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { getDrawingRows, getDrawings } from "@/features/drawings/server"
import { foldersQueryOptions } from "@/features/folders/queries"
import { getFolders } from "@/features/folders/server"
import type { Library } from "@/features/library/queries"
import {
  POLL_INTERVAL_MS,
  PUSHED_POLL_INTERVAL_MS,
  pushed,
} from "@/lib/polling"
import { RECONNECT_MAX_DELAY_MS } from "@/lib/socket/backoff"
import {
  commentsChanged,
  DRAWINGS_CHANGED,
  drawingsChanged,
  drawingsEdited,
  editsChanged,
  FOLDERS_CHANGED,
  LISTS_CHANGED,
  LIVE_CHANGED,
  libraryChanged,
  PONG,
  SIGNED_OUT_CLOSE_CODE,
  SPACES_CHANGED,
  TRASH_CHANGED,
} from "./protocol"
import { useListUpdates } from "./use-list-updates"

vi.mock("@/features/drawing-edits/server", () => ({ getDrawingEdit: vi.fn() }))
vi.mock("@/features/drawings/server", () => ({
  getDrawings: vi.fn(),
  getDrawingRows: vi.fn(),
  setDrawingStarred: vi.fn(async () => {}),
}))
vi.mock("@/features/folders/server", () => ({ getFolders: vi.fn() }))
vi.mock("@/features/library/server", () => ({}))

let sockets: FakeSocket[] = []

/** Enough of a WebSocket for the hook: open, inbound frames, and close. */
class FakeSocket {
  private listeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(readonly url: string) {
    sockets.push(this)
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    const set = this.listeners.get(type) ?? new Set()
    set.add(listener)
    this.listeners.set(type, set)
  }
  send() {}
  close(code = 1005) {
    this.emit("close", { code })
  }
  open() {
    this.emit("open", {})
  }
  receive(data: string) {
    this.emit("message", { data })
  }
  private emit(type: string, event: unknown) {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

function renderListUpdates() {
  const queryClient = new QueryClient()
  const invalidate = vi.spyOn(queryClient, "invalidateQueries")
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
  const view = renderHook(() => useListUpdates(), { wrapper })
  // Not the closed drawings, which are only marked stale.
  const invalidatedKeys = () =>
    invalidate.mock.calls
      .filter(([filters]) => filters?.refetchType !== "none")
      .map(([filters]) => filters?.queryKey)
  return { ...view, queryClient, invalidate, invalidatedKeys, wrapper }
}

const LIST = ["drawings", "list"]
const DETAIL = ["drawings", "detail"]

const waitOutBackoff = () =>
  act(() => {
    vi.advanceTimersByTime(RECONNECT_MAX_DELAY_MS)
  })

beforeEach(() => {
  sockets = []
  vi.useFakeTimers()
  vi.stubGlobal("WebSocket", FakeSocket)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const drawing = (id: string, deletedAt: Date | null = null) => ({
  id,
  deletedAt,
  space: "private",
})

test("each frame refetches only what it names", async () => {
  const { invalidate, invalidatedKeys } = renderListUpdates()
  act(() => sockets[0].open())

  for (const [frame, keys] of [
    [LISTS_CHANGED, [LIST, ["folders"], DETAIL]],
    [DRAWINGS_CHANGED, [LIST, DETAIL]],
    [FOLDERS_CHANGED, [["folders"]]],
    ["changed:unknown", [LIST, ["folders"], DETAIL]],
    [TRASH_CHANGED, [["trash"], DETAIL]],
    [
      SPACES_CHANGED,
      [
        ["account", "currentUser"],
        ["drawings", "live"],
      ],
    ],
    [LIVE_CHANGED, [["drawings", "live"]]],
    [libraryChanged(1), [["library"]]],
    [editsChanged("d1"), [["drawing-edits", "d1"]]],
    [commentsChanged("d1"), [["comments", "d1"]]],
  ] as const) {
    invalidate.mockClear()
    await act(async () => sockets[0].receive(frame))
    expect(invalidatedKeys()).toEqual(keys)
  }
})

test.each([
  [LISTS_CHANGED, 1],
  [DRAWINGS_CHANGED, 0],
] as const)(
  "%s list requests in a warm gallery",
  async (frame, folderCalls) => {
    const { queryClient } = renderListUpdates()
    sockets[0].open()
    vi.mocked(getDrawings).mockClear().mockResolvedValue([])
    vi.mocked(getFolders).mockClear().mockResolvedValue([])
    const drawings = drawingsQueryOptions()
    const folders = foldersQueryOptions()
    queryClient.setQueryData(drawings.queryKey, [])
    queryClient.setQueryData(folders.queryKey, [])
    const stopDrawings = new QueryObserver(queryClient, drawings).subscribe(
      () => {},
    )
    const stopFolders = new QueryObserver(queryClient, folders).subscribe(
      () => {},
    )

    await act(async () => sockets[0].receive(frame))
    expect(getDrawings).toHaveBeenCalledTimes(1)
    expect(getFolders).toHaveBeenCalledTimes(folderCalls)
    stopDrawings()
    stopFolders()
  },
)

test("a frame that names drawings fetches their rows, and a hidden tab holds saves until it shows", async () => {
  const { queryClient } = renderListUpdates()
  sockets[0].open()
  vi.mocked(getDrawings).mockClear()
  vi.mocked(getDrawingRows).mockResolvedValue([])
  const options = drawingsQueryOptions()
  queryClient.setQueryData(options.queryKey, [])
  const stop = new QueryObserver(queryClient, options).subscribe(() => {})
  const receive = (frame: string) =>
    act(async () => {
      sockets[0].receive(frame)
      await vi.advanceTimersByTimeAsync(0)
    })
  const asked = () =>
    vi.mocked(getDrawingRows).mock.calls.map(([call]) => call.data)

  await receive(drawingsChanged(["d1", "d2"]))
  await receive(drawingsEdited(["d3"]))
  expect(asked()).toEqual([["d1", "d2"], ["d3"]])

  focusManager.setFocused(false)
  await receive(drawingsEdited(["d4"]))
  await receive(drawingsEdited(["d5", "d4"]))
  expect(asked()).toHaveLength(2)
  await act(async () => {
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(0)
  })
  expect(asked().slice(2)).toEqual([["d4", "d5"]])
  expect(getDrawings).not.toHaveBeenCalled()
  focusManager.setFocused(undefined)
  stop()
})

test("a list change leaves an open drawing alone, unless it left the list", async () => {
  const { queryClient } = renderListUpdates()
  act(() => sockets[0].open())
  queryClient.setQueryData(LIST, [drawing("listed")])
  for (const open of [
    drawing("listed"),
    drawing("gone"),
    drawing("trashed", new Date()),
  ])
    queryClient.setQueryData([...DETAIL, open.id], open)
  const observers = ["listed", "gone", "trashed"].map((id) => {
    const queryFn = vi.fn(async () => drawing(id))
    const stop = new QueryObserver(queryClient, {
      queryKey: [...DETAIL, id],
      queryFn,
      staleTime: Number.POSITIVE_INFINITY,
    }).subscribe(() => {})
    return { id, queryFn, stop }
  })

  await act(async () => sockets[0].receive(LISTS_CHANGED))

  const refetched = observers.filter(({ queryFn }) => queryFn.mock.calls.length)
  expect(refetched.map(({ id }) => id)).toEqual(["gone", "trashed"])
  for (const { stop } of observers) stop()
})

test("the first item in a hidden space refetches the member's spaces", async () => {
  const { queryClient, invalidatedKeys } = renderListUpdates()
  act(() => sockets[0].open())
  queryClient.setQueryData(["account", "currentUser"], { sharedSpaces: [] })
  queryClient.setQueryData(LIST, [{ ...drawing("d1"), space: "team" }])

  await act(async () => sockets[0].receive(LISTS_CHANGED))
  expect(invalidatedKeys()).toContainEqual(["account", "currentUser"])
})

test("a drawing echo reveals Team after an optimistic edit canceled the full refresh", async () => {
  const { queryClient, invalidatedKeys, wrapper } = renderListUpdates()
  const { result: star } = renderHook(() => useToggleStarDrawing(), { wrapper })
  sockets[0].open()
  const user = ["account", "currentUser"]
  queryClient.setQueryData(user, { sharedSpaces: [] })
  const mine = drawing("mine")
  const team = { ...drawing("new"), space: "team" }
  const stop = new QueryObserver(queryClient, {
    queryKey: LIST,
    initialData: [mine],
    staleTime: Infinity,
    queryFn: vi
      .fn(async () => [{ ...mine, starred: true }, team])
      .mockImplementationOnce(() => new Promise<never>(() => {})),
  }).subscribe(() => {})
  const folder = { id: "f", space: "private", name: "Renamed" }
  const stopFolders = new QueryObserver(queryClient, {
    queryKey: ["folders"],
    initialData: [{ ...folder, name: "Old" }],
    staleTime: Infinity,
    queryFn: async () => [folder],
  }).subscribe(() => {})

  // Another tab creates the first Team drawing. Starring mine interrupts
  // the drawing request, but the folder refresh must still finish.
  sockets[0].receive(LISTS_CHANGED)
  await act(async () => {
    await star.current.mutateAsync({ data: { id: mine.id, starred: true } })
  })
  expect(queryClient.getQueryData(["folders"])).toEqual([folder])
  expect(invalidatedKeys()).not.toContainEqual(user)

  await act(async () => sockets[0].receive(DRAWINGS_CHANGED))
  expect(queryClient.getQueryData(LIST)).toContainEqual(team)
  expect(invalidatedKeys()).toContainEqual(user)
  stop()
  stopFolders()
})

test("a comment frame waits for a read of a thread to be saved", async () => {
  const { queryClient, invalidatedKeys } = renderListUpdates()
  act(() => sockets[0].open())
  let answer = () => {}
  const reading = queryClient
    .getMutationCache()
    .build(queryClient, {
      mutationKey: ["comments", "d1"],
      mutationFn: () =>
        new Promise<void>((resolve) => {
          answer = resolve
        }),
    })
    .execute(undefined)
  await vi.advanceTimersByTimeAsync(0)

  act(() => sockets[0].receive(commentsChanged("d1")))
  expect(invalidatedKeys()).toEqual([])
  answer()
  await reading
  await vi.advanceTimersByTimeAsync(0)
  expect(invalidatedKeys()).toEqual([["comments", "d1"]])
})

test("the last item leaving Team refetches the member's spaces", async () => {
  const { queryClient, invalidatedKeys } = renderListUpdates()
  act(() => sockets[0].open())
  queryClient.setQueryData(["account", "currentUser"], {
    sharedSpaces: [{ id: "team" }],
  })
  queryClient.setQueryData(LIST, [{ ...drawing("d1"), space: "team" }])
  await act(async () => sockets[0].receive(TRASH_CHANGED))
  expect(invalidatedKeys()).not.toContainEqual(["account", "currentUser"])

  queryClient.setQueryData(LIST, [])
  await act(async () => sockets[0].receive(TRASH_CHANGED))
  expect(invalidatedKeys()).toContainEqual(["account", "currentUser"])
})

const proposal = {
  id: "new",
  client: "test",
  summary: "Add a box",
  base: {},
  elements: "[]",
  files: [],
}

// Let even canceled responses arrive, to exercise late results.
function delayedEdit(edit: PendingDrawingEdit | null, ms: number) {
  return () =>
    new Promise<PendingDrawingEdit | null>((resolve) =>
      setTimeout(() => resolve(edit), ms),
    )
}

function watchEdits() {
  const { queryClient } = renderListUpdates()
  sockets[0].open()
  const options = drawingEditQueryOptions("d1")
  queryClient.setQueryDefaults(options.queryKey, { staleTime: 300_000 })
  const observer = new QueryObserver(queryClient, options)
  const mount = () => observer.subscribe(() => {})
  const get = vi.mocked(getDrawingEdit).mockReset()
  return { queryClient, options, observer, mount, get }
}

test("an edit overtaking the first read reaches the mounted card", async () => {
  const { observer, mount, get } = watchEdits()
  vi.spyOn(sockets[0], "send").mockImplementation(() =>
    sockets[0].receive(PONG),
  )
  get.mockImplementationOnce(delayedEdit(null, 1000))
  const stop = mount()
  await vi.advanceTimersByTimeAsync(10)
  get.mockImplementation(delayedEdit(proposal, 50))
  await vi.advanceTimersByTimeAsync(200)
  sockets[0].receive(editsChanged("d1"))
  await vi.advanceTimersByTimeAsync(50)
  expect(observer.getCurrentResult().data).toEqual(proposal)
  expect(get.mock.calls[0][0].signal?.aborted).toBe(true)
  // Past both the late null and the app's five-minute stale time.
  await vi.advanceTimersByTimeAsync(305_000 - 260)
  expect(observer.getCurrentResult().data).toEqual(proposal)
  expect(get).toHaveBeenCalledTimes(2)
  stop()
})

test.each(["cold", "warm"])(
  "an edit stops a %s loader prefetch until mount",
  async (cache) => {
    const { queryClient, options, observer, mount, get } = watchEdits()
    if (cache === "warm") queryClient.setQueryData(options.queryKey, null)
    get
      .mockImplementationOnce(delayedEdit({ ...proposal, id: "old" }, 1000))
      .mockResolvedValue(proposal)
    const loading = queryClient.prefetchQuery({ ...options, staleTime: 0 })
    await act(async () => sockets[0].receive(editsChanged("d1")))
    expect(get).toHaveBeenCalledTimes(1)
    expect(get.mock.calls[0][0].signal?.aborted).toBe(true)
    await loading
    const stop = mount()
    await vi.advanceTimersByTimeAsync(1000)
    expect(observer.getCurrentResult().data).toEqual(proposal)
    expect(get).toHaveBeenCalledTimes(2)
    stop()
  },
)

test("reconnect replaces the first read and leaving aborts its replacement", async () => {
  const { queryClient, options, mount, get } = watchEdits()
  sockets[0].close(1006)
  waitOutBackoff()
  get.mockImplementation(delayedEdit(proposal, 50))
  const stop = mount()
  await act(async () => sockets[1].open())
  expect(get).toHaveBeenCalledTimes(2)
  expect(get.mock.calls[0][0].signal?.aborted).toBe(true)
  stop()
  expect(get.mock.calls[1][0].signal?.aborted).toBe(true)
  await vi.advanceTimersByTimeAsync(50)
  expect(queryClient.getQueryData(options.queryKey)).toBeUndefined()
})

test("the card reuses a completed prefetch and refreshes once per edit", async () => {
  const { queryClient, options, observer, mount, get } = watchEdits()
  get.mockResolvedValueOnce(null).mockResolvedValue(proposal)
  await queryClient.prefetchQuery(options)
  const stop = mount()
  expect(get).toHaveBeenCalledTimes(1)
  await act(async () => sockets[0].receive(editsChanged("d1")))
  expect(observer.getCurrentResult().data).toEqual(proposal)
  expect(get).toHaveBeenCalledTimes(2)
  stop()
})

test("Apply awaits the replacement refresh even if the card unmounts", async () => {
  const { queryClient, options, mount, get } = watchEdits()
  queryClient.setQueryData(options.queryKey, proposal)
  get.mockImplementation(delayedEdit(null, 100))
  const stop = mount()
  const apply = queryClient.getMutationCache().build(queryClient, {
    mutationFn: async () => true,
    onSettled: () => refreshAfterDecision(queryClient, "d1"),
  })
  const settled = apply.execute(undefined)
  await vi.advanceTimersByTimeAsync(10)
  sockets[0].receive(editsChanged("d1"))
  await vi.advanceTimersByTimeAsync(1)
  stop()
  await vi.advanceTimersByTimeAsync(89)
  expect(apply.state.status).toBe("pending")
  await vi.advanceTimersByTimeAsync(10)
  await settled
  expect(get).toHaveBeenCalledTimes(2)
  expect(queryClient.getQueryData(options.queryKey)).toBeNull()
  // A later decision after unmount should only mark the query stale.
  await refreshAfterDecision(queryClient, "d1")
  expect(get).toHaveBeenCalledTimes(2)
})

test("a library change during the first download is loaded after it", async () => {
  const { queryClient } = renderListUpdates()
  act(() => sockets[0].open())
  const answers: ((library: { version: number }) => void)[] = []
  const stop = new QueryObserver(queryClient, {
    queryKey: ["library"],
    queryFn: () =>
      new Promise<{ version: number }>((resolve) => {
        answers.push(resolve)
      }),
  }).subscribe(() => {})

  act(() => sockets[0].receive(libraryChanged(2)))
  answers[0]({ version: 1 })
  await vi.advanceTimersByTimeAsync(0)
  expect(answers).toHaveLength(2)
  answers[1]({ version: 2 })
  await vi.advanceTimersByTimeAsync(0)
  expect(queryClient.getQueryData(["library"])).toEqual({ version: 2 })
  stop()
})

test("the echo of this tab's own library save refetches nothing", async () => {
  vi.useRealTimers()
  const { queryClient, invalidatedKeys } = renderListUpdates()
  act(() => sockets[0].open())
  queryClient.setQueryData(["library"], { items: [], version: 1 })
  let answer = () => {}
  const promise = new Promise<void>((resolve) => {
    answer = resolve
  })
  const saving = queryClient
    .getMutationCache()
    .build(queryClient, {
      mutationKey: ["library"],
      mutationFn: () => promise,
      onSuccess: () => {
        queryClient.setQueryData(["library"], { items: [], version: 2 })
      },
    })
    .execute(undefined)

  // The frame beats the save's answer, a large download.
  act(() => sockets[0].receive(libraryChanged(2)))
  await act(async () => {
    answer()
    await saving
  })
  expect(invalidatedKeys()).toEqual([])

  act(() => sockets[0].receive(libraryChanged(3)))
  expect(invalidatedKeys()).toEqual([["library"]])
})

test.each([
  [LISTS_CHANGED, LISTS_CHANGED],
  [DRAWINGS_CHANGED, LISTS_CHANGED],
  [LISTS_CHANGED, DRAWINGS_CHANGED],
  [DRAWINGS_CHANGED, DRAWINGS_CHANGED],
])("%s then %s wait for a mutation and refresh once", async (first, second) => {
  // Query's notify batching runs on timers.
  vi.useRealTimers()
  const { queryClient, invalidate, invalidatedKeys } = renderListUpdates()
  act(() => sockets[0].open())
  invalidate.mockClear()
  // Made up front: execute() calls mutationFn only after a few ticks.
  let finish = () => {}
  const promise = new Promise<void>((resolve) => {
    finish = resolve
  })
  const mutation = queryClient
    .getMutationCache()
    .build(queryClient, { mutationFn: () => promise })
  const settled = mutation.execute(undefined)

  act(() => sockets[0].receive(first))
  act(() => sockets[0].receive(second))
  expect(invalidatedKeys()).toEqual([])

  await act(async () => {
    finish()
    await settled
  })
  await waitFor(() => expect(invalidatedKeys()).not.toEqual([]))
  const full = first === LISTS_CHANGED || second === LISTS_CHANGED
  expect(invalidatedKeys()).toEqual(
    full ? [LIST, ["folders"], DETAIL] : [LIST, DETAIL],
  )

  invalidate.mockClear()
  await act(async () => sockets[0].receive(DRAWINGS_CHANGED))
  expect(invalidatedKeys()).toEqual([LIST, DETAIL])
})

function observeLive(queryClient: QueryClient) {
  const queryFn = vi.fn(async () => [])
  const stop = new QueryObserver(queryClient, {
    queryKey: ["drawings", "live"],
    queryFn,
    initialData: [],
    staleTime: Number.POSITIVE_INFINITY,
  }).subscribe(() => {})
  return { queryFn, stop }
}

test("the first open refetches nothing; a reconnect catches up on it all", async () => {
  const { queryClient, invalidatedKeys } = renderListUpdates()
  const live = observeLive(queryClient)
  act(() => sockets[0].open())
  expect(invalidatedKeys()).toEqual([])
  expect(live.queryFn).not.toHaveBeenCalled()
  act(() => sockets[0].close(1006))

  waitOutBackoff()
  expect(sockets).toHaveLength(2)
  await act(async () => sockets[1].open())
  expect(live.queryFn).toHaveBeenCalledTimes(1)
  live.stop()
  for (const key of [
    LIST,
    ["folders"],
    ["trash"],
    ["account", "currentUser"],
    ["drawings", "live"],
    ["library"],
    ["drawing-edits"],
    ["comments"],
  ])
    expect(invalidatedKeys()).toContainEqual(key)
})

test("a reconnect during a mutation refreshes live badges now and again when spaces catch up", async () => {
  const { queryClient, invalidatedKeys } = renderListUpdates()
  const live = observeLive(queryClient)
  act(() => sockets[0].open())
  act(() => sockets[0].close(1006))
  waitOutBackoff()

  let finish = () => {}
  const pending = new Promise<void>((resolve) => {
    finish = resolve
  })
  const settled = queryClient
    .getMutationCache()
    .build(queryClient, { mutationFn: () => pending })
    .execute(undefined)
  sockets[1].open()
  sockets[1].receive(DRAWINGS_CHANGED)
  expect(live.queryFn).toHaveBeenCalledTimes(1)
  expect(invalidatedKeys()).not.toContainEqual(["account", "currentUser"])

  await act(async () => {
    finish()
    await settled
  })
  expect(invalidatedKeys()).toContainEqual(["account", "currentUser"])
  expect(invalidatedKeys()).toContainEqual(["folders"])
  expect(live.queryFn).toHaveBeenCalledTimes(2)
  live.stop()
})

test("a shell opened again in the same page catches up on it all", async () => {
  const { queryClient, unmount, invalidatedKeys } = renderListUpdates()
  act(() => sockets[0].open())
  unmount()

  renderHook(() => useListUpdates(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
  await act(async () => sockets[1].open())
  expect(invalidatedKeys()).toContainEqual(["library"])
  expect(invalidatedKeys()).toContainEqual(["account", "currentUser"])
})

test("a reconnect restarts a first download, which may predate the outage", async () => {
  const { queryClient } = renderListUpdates()
  act(() => sockets[0].open())
  const queryFn = vi.fn(() => new Promise<Library>(() => {}))
  const stop = new QueryObserver<Library>(queryClient, {
    queryKey: ["library"],
    queryFn,
  }).subscribe(() => {})
  act(() => sockets[0].close(1006))
  waitOutBackoff()
  await act(async () => sockets[1].open())
  await vi.advanceTimersByTimeAsync(0)
  expect(queryFn).toHaveBeenCalledTimes(2)
  stop()
})

test("pushed data polls slowly while the socket is up, and fast while it is down", async () => {
  vi.spyOn(FakeSocket.prototype, "send").mockImplementation(function (
    this: FakeSocket,
  ) {
    this.receive(PONG)
  })
  const { queryClient } = renderListUpdates()
  act(() => sockets[0].open())
  const queryFn = vi.fn(async () => 1)
  const stop = new QueryObserver(queryClient, {
    queryKey: ["pushed"],
    queryFn,
    ...pushed,
  }).subscribe(() => {})
  await vi.advanceTimersByTimeAsync(PUSHED_POLL_INTERVAL_MS - 1)
  expect(queryFn).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(queryFn).toHaveBeenCalledTimes(2)

  act(() => sockets[0].close(1006))
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
  expect(queryFn).toHaveBeenCalledTimes(3)

  act(() => sockets.at(-1)?.open())
  await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2)
  expect(queryFn).toHaveBeenCalledTimes(3)
  stop()
})

test("a signed-out close stops dialing", () => {
  renderListUpdates()
  act(() => sockets[0].close(SIGNED_OUT_CLOSE_CODE))

  waitOutBackoff()
  expect(sockets).toHaveLength(1)
})

test("unmounting closes the socket without dialing again", () => {
  const { unmount } = renderListUpdates()
  act(() => sockets[0].open())
  unmount()

  waitOutBackoff()
  expect(sockets).toHaveLength(1)
})
