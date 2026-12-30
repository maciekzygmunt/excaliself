import {
  focusManager,
  onlineManager,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { POLL_INTERVAL_MS } from "@/lib/polling"
import { bucketOf, digestList } from "./list-digest"
import { type Drawing, drawingsQueryOptions } from "./queries"
import { getDrawingChanges, getDrawings } from "./server"

vi.mock("./server", () => ({
  getDrawings: vi.fn(),
  getDrawingChanges: vi.fn(),
}))

const row = (i: number, name = `Drawing ${i}`) =>
  ({
    id: `d${i}`,
    name,
    searchText: "",
    updatedAt: new Date(2026, 0, 1, 0, -i),
  }) as Drawing
const rows = (count: number) => Array.from({ length: count }, (_, i) => row(i))

/** What the server has now. */
let stored: Drawing[]
let queryClient: QueryClient
let stop: () => void
const { queryKey } = drawingsQueryOptions()
const shown = () => queryClient.getQueryData(queryKey)

function openTab(list: Drawing[]) {
  queryClient.setQueryData(queryKey, list)
  stop = new QueryObserver(queryClient, drawingsQueryOptions()).subscribe(
    () => {},
  )
}

beforeEach(() => {
  vi.useFakeTimers()
  queryClient = new QueryClient()
  queryClient.mount()
  vi.mocked(getDrawings)
    .mockReset()
    .mockImplementation(async () => stored)
  vi.mocked(getDrawingChanges)
    .mockReset()
    .mockImplementation(async ({ data }) => {
      const now = digestList(stored)
      const buckets = [...now.keys()].filter((i) => now[i] !== data[i])
      return {
        buckets,
        rows: stored.filter(({ id }) => buckets.includes(bucketOf(id))),
      }
    })
})
afterEach(() => {
  stop()
  queryClient.unmount()
  focusManager.setFocused(undefined)
  onlineManager.setOnline(true)
  vi.useRealTimers()
})

// No frame named the change: it was lost, or the server doesn't send one.
const healing = {
  "the next poll": () => vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS),
  "coming back to the tab": async () => {
    focusManager.setFocused(false)
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2)
    expect(shown()).not.toEqual(stored)
    focusManager.setFocused(true)
    await vi.advanceTimersByTimeAsync(0)
  },
  "coming back online": async () => {
    onlineManager.setOnline(false)
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 2)
    expect(shown()).not.toEqual(stored)
    onlineManager.setOnline(true)
    await vi.advanceTimersByTimeAsync(0)
  },
  "any refetch": () => queryClient.invalidateQueries({ queryKey }),
}
const answers = {
  "and only the difference is downloaded": () => {},
  "with a whole download when that fails": () =>
    vi.mocked(getDrawingChanges).mockRejectedValue(new Error("Not found")),
  "with a whole download when the answer is not one": () =>
    vi.mocked(getDrawingChanges).mockResolvedValue(undefined as never),
}
test.each(
  Object.entries(healing).flatMap(([when, heal]) =>
    Object.entries(answers).map(([how, setUp], i) => ({
      when,
      how,
      heal,
      setUp,
      whole: i > 0,
    })),
  ),
)(
  "a missed change arrives with $when, $how",
  async ({ heal, setUp, whole }) => {
    setUp()
    openTab(rows(350))
    // One renamed, one gone, one new.
    stored = [row(-1), row(0, "Renamed"), ...rows(350).slice(2)]

    await heal()

    expect(shown()).toEqual(stored)
    expect(vi.mocked(getDrawings).mock.calls.length > 0).toBe(whole)
  },
)
test("what an edit left wrong in the held list is replaced", async () => {
  stored = rows(350)
  openTab([row(0, "Never saved"), ...rows(350).slice(1), row(999)])

  await queryClient.invalidateQueries({ queryKey })

  expect(shown()).toEqual(stored)
  expect(getDrawings).not.toHaveBeenCalled()
})

test("a change during a refetch replaces that one's late answer", async () => {
  stored = rows(350)
  openTab(stored)
  let answerLate = (_: { buckets: number[]; rows: Drawing[] }) => {}
  vi.mocked(getDrawingChanges).mockImplementationOnce(
    () => new Promise((resolve) => (answerLate = resolve)) as never,
  )
  void queryClient.invalidateQueries({ queryKey })
  await vi.advanceTimersByTimeAsync(0)
  stored = [row(0, "Newer"), ...rows(350).slice(1)]

  await queryClient.invalidateQueries({ queryKey })
  answerLate({ buckets: [bucketOf("d0")], rows: [row(0, "Older")] })
  await vi.advanceTimersByTimeAsync(0)

  expect(shown()).toEqual(stored)
})

test("a changed drawing keeps its place among ones edited at the same time", async () => {
  const updatedAt = new Date(2026, 0, 1)
  const imported = rows(350).map((drawing) => ({ ...drawing, updatedAt }))
  openTab(imported)
  stored = imported.map((drawing) =>
    drawing.id === "d7" ? { ...drawing, name: "Renamed" } : drawing,
  )

  await queryClient.invalidateQueries({ queryKey })

  expect(shown()).toEqual(stored)
})

test("a short list is downloaded whole", async () => {
  openTab(rows(299))
  stored = rows(298)

  await queryClient.invalidateQueries({ queryKey })

  expect(shown()).toEqual(stored)
  expect(getDrawingChanges).not.toHaveBeenCalled()
})
