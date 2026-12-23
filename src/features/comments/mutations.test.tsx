import {
  QueryClient,
  QueryClientProvider,
  QueryObserver,
} from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { expect, test, vi } from "vitest"
import { useMarkRead } from "./mutations"
import { commentThreadsQueryOptions } from "./queries"

const server = vi.hoisted(() => ({
  getCommentThreads: vi.fn(),
  markCommentThreadRead: vi.fn(async () => {}),
}))
vi.mock("./server", () => server)

const thread = (unread: boolean) => [{ id: "t1", unread }]

function setup() {
  const queryClient = new QueryClient()
  const { queryKey } = commentThreadsQueryOptions("d1")
  const seen: (boolean | undefined)[] = []
  new QueryObserver(queryClient, commentThreadsQueryOptions("d1")).subscribe(
    ({ data }) => seen.push(data?.[0].unread),
  )
  const { result } = renderHook(() => useMarkRead("d1"), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    ),
  })
  return { queryClient, queryKey, seen, markRead: result.current }
}

test("reading a thread clears its dot and refetches nothing", async () => {
  server.getCommentThreads.mockReset().mockResolvedValue(thread(true))
  const { seen, markRead } = setup()
  await waitFor(() => expect(seen.at(-1)).toBe(true))

  await act(() => markRead.mutateAsync("t1"))
  expect(seen.at(-1)).toBe(false)
  expect(server.getCommentThreads).toHaveBeenCalledOnce()
})

test("a refetch under way when a thread is read can't bring its dot back", async () => {
  server.getCommentThreads.mockReset().mockResolvedValue(thread(true))
  const { queryClient, queryKey, seen, markRead } = setup()
  await waitFor(() => expect(seen.at(-1)).toBe(true))
  let answerOld = () => {}
  server.getCommentThreads.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        answerOld = () => resolve(thread(true))
      }),
  )
  void queryClient.invalidateQueries({ queryKey })
  server.getCommentThreads.mockResolvedValue(thread(false))
  seen.length = 0

  await act(async () => {
    const marking = markRead.mutateAsync("t1")
    await vi.waitFor(() => expect(seen).toContain(false))
    answerOld()
    await marking
  })

  expect(seen.slice(seen.indexOf(false))).not.toContain(true)
  // The refetch it stopped runs again.
  expect(server.getCommentThreads).toHaveBeenCalledTimes(3)
})
