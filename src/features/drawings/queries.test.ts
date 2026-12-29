import { QueryClient, QueryObserver } from "@tanstack/react-query"
import { beforeEach, expect, test, vi } from "vitest"
import { MAX_NAMED_DRAWINGS } from "@/features/list-updates/protocol"
import {
  type Drawing,
  drawingsQueryOptions,
  refetchDrawingRows,
  settleDrawingRows,
} from "./queries"
import { getDrawingRows, getDrawings } from "./server"

vi.mock("./server", () => ({ getDrawings: vi.fn(), getDrawingRows: vi.fn() }))

const { queryKey } = drawingsQueryOptions()

const row = (id: string, minute: number, name = id) =>
  ({ id, name, updatedAt: new Date(2026, 0, 1, 0, minute) }) as Drawing

/** A server answer the test gives when it likes. */
function answers(mock: typeof getDrawings | typeof getDrawingRows) {
  const given: ((rows: Drawing[]) => void)[] = []
  vi.mocked(mock).mockImplementation(
    () => new Promise<Drawing[]>((resolve) => given.push(resolve)),
  )
  return given
}

function setup(list: Drawing[]) {
  const queryClient = new QueryClient()
  queryClient.setQueryData(queryKey, list)
  new QueryObserver(queryClient, {
    ...drawingsQueryOptions(),
    refetchInterval: false,
    retry: false,
  }).subscribe(() => {})
  return { queryClient, list: () => queryClient.getQueryData(queryKey) }
}

const settled = () => new Promise((resolve) => setTimeout(resolve))

beforeEach(() => {
  vi.mocked(getDrawings).mockReset()
  vi.mocked(getDrawingRows).mockReset()
})

test("only the named rows change, the newest edit goes first, and a row that doesn't come back is dropped", async () => {
  const [a, b, c] = [row("a", 3), row("b", 2), row("c", 1)]
  const { queryClient, list } = setup([a, b, c])
  vi.mocked(getDrawingRows).mockResolvedValue([row("c", 9, "Edited")])

  await refetchDrawingRows(queryClient, ["b", "c"])

  expect(getDrawingRows).toHaveBeenCalledWith({ data: ["b", "c"] })
  expect(getDrawings).not.toHaveBeenCalled()
  expect(list()).toEqual([row("c", 9, "Edited"), a])
  expect(list()?.[1]).toBe(a)
})

test("a row named during a whole download is fetched after it, not lost under it", async () => {
  const { queryClient, list } = setup([row("a", 1, "Old")])
  const whole = answers(getDrawings)
  const rows = answers(getDrawingRows)
  void queryClient.invalidateQueries({ queryKey })

  const refetched = refetchDrawingRows(queryClient, ["a"])
  await settled()
  expect(rows).toHaveLength(0)
  // Read before the change.
  whole[0]([row("a", 1, "Old"), row("b", 0)])
  await settled()
  rows[0]([row("a", 2, "New")])
  await refetched

  expect(list()).toEqual([row("a", 2, "New"), row("b", 0)])
  expect(getDrawings).toHaveBeenCalledOnce()
})

test("a whole download that starts during a row fetch replaces it", async () => {
  const { queryClient, list } = setup([row("a", 1)])
  const whole = answers(getDrawings)
  const rows = answers(getDrawingRows)
  void refetchDrawingRows(queryClient, ["a"])
  await settled()
  void queryClient.invalidateQueries({ queryKey })
  whole[0]([row("a", 3, "Newest")])
  await settled()
  rows[0]([row("a", 2, "Newer")])
  await settled()
  expect(list()).toEqual([row("a", 3, "Newest")])
})

test("rows and a whole download stopped by an optimistic edit are fetched once it settles", async () => {
  const { queryClient, list } = setup([row("a", 1), row("b", 0)])
  const rows = answers(getDrawingRows)
  const whole = answers(getDrawings)
  const edit = async () => {
    await queryClient.cancelQueries({ queryKey })
    await queryClient
      .getMutationCache()
      .build(queryClient, {
        mutationKey: queryKey,
        mutationFn: async () => {},
        onSettled: () => settleDrawingRows(queryClient, ["b"], false),
      })
      .execute(undefined)
    await settled()
  }

  void refetchDrawingRows(queryClient, ["a"])
  await settled()
  await edit()
  // The stopped fetch answers late, and must not count.
  rows[0]([])
  expect(getDrawingRows).toHaveBeenLastCalledWith({ data: ["a", "b"] })
  rows[1]([row("a", 5), row("b", 4)])
  await settled()
  expect(list()).toEqual([row("a", 5), row("b", 4)])

  void queryClient.invalidateQueries({ queryKey })
  await edit()
  expect(whole).toHaveLength(2)
  expect(rows).toHaveLength(2)
})

test.each([
  ["too many rows", MAX_NAMED_DRAWINGS + 1, false],
  ["a failed change, whose rollback may be old", 1, true],
])("%s fetch the whole list", async (_, count, failed) => {
  const { queryClient, list } = setup([row("a", 1)])
  vi.mocked(getDrawings).mockResolvedValue([row("b", 2)])
  const ids = Array.from({ length: count }, (_, i) => `d${i}`)
  settleDrawingRows(queryClient, ids, failed)
  await refetchDrawingRows(queryClient, [])
  expect(getDrawingRows).not.toHaveBeenCalled()
  expect(list()).toEqual([row("b", 2)])
})

test("steady row fetches don't put off the whole list for good", async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  const { queryClient } = setup([row("a", 1)])
  vi.mocked(getDrawings).mockResolvedValue([row("a", 1)])
  vi.mocked(getDrawingRows).mockResolvedValue([row("a", 1)])
  for (let minute = 0; minute < 11; minute++) {
    await refetchDrawingRows(queryClient, ["a"])
    vi.setSystemTime(Date.now() + 60_000)
  }
  vi.useRealTimers()
  expect(getDrawings).toHaveBeenCalledOnce()
})
