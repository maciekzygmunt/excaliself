import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, screen } from "@testing-library/react"
import { Profiler } from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { CommentThread } from "@/features/comments/queries"
import { commentThreadsQueryOptions } from "@/features/comments/queries"
import { CommentsLayer } from "./CommentsLayer"

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never" },
}))
vi.mock("@/features/comments/server", () => ({}))

const thread = (over: Partial<CommentThread>) =>
  ({
    id: "t1",
    x: 100,
    y: 50,
    elementId: null,
    offsetX: null,
    offsetY: null,
    resolvedAt: null,
    lastActivityAt: new Date(),
    unread: false,
    comments: [],
    ...over,
  }) as CommentThread

/** Just the scroll, the scene, and the change event. */
function fakeApi() {
  const listeners = new Set<(...args: unknown[]) => void>()
  const state = {
    scrollX: 0,
    scrollY: 0,
    zoom: { value: 1 },
    width: 800,
    height: 600,
    activeTool: { type: "selection" },
  }
  const elements = new Map<string, object>()
  const onChange = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  return {
    elements,
    onChange,
    onScrollChange: onChange,
    onPointerDown: () => () => {},
    getAppState: () => state,
    getSceneElementsMapIncludingDeleted: () => elements,
    /** What a pan, a zoom, or an edit does, up to the next frame. */
    change: (next: Partial<typeof state> = {}) =>
      act(() => {
        Object.assign(state, next)
        for (const listener of listeners)
          listener([...elements.values()], state)
        vi.advanceTimersToNextFrame()
      }),
  }
}

function renderLayer(threads: CommentThread[], api = fakeApi()) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  })
  client.setQueryData(commentThreadsQueryOptions("d1").queryKey, threads)
  const onRender = vi.fn()
  render(
    <QueryClientProvider client={client}>
      <Profiler id="layer" onRender={onRender}>
        <CommentsLayer
          drawingId="d1"
          excalidrawAPI={api as never}
          readOnly={false}
          panelOpen
          onPanelOpenChange={() => {}}
        />
      </Profiler>
    </QueryClientProvider>,
  )
  return { api, onRender }
}

const pin = () => screen.getByRole("button", { name: /^Comment by/ })

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

test("pins follow a pan and a zoom without a render", () => {
  const { api, onRender } = renderLayer([thread({})])
  const holder = pin().parentElement
  expect(holder?.style.transform).toBe("translate3d(100px, 50px, 0)")
  onRender.mockClear()

  api.change({ scrollX: 20 })
  api.change({ zoom: { value: 2 } })

  expect(holder?.style.transform).toBe("translate3d(240px, 100px, 0)")
  expect(onRender).not.toHaveBeenCalled()
})

test("a pin off the canvas is hidden until it is back", () => {
  const { api } = renderLayer([thread({})])
  const holder = pin().parentElement
  api.change({ scrollX: -500 })
  expect(holder?.style.visibility).toBe("hidden")
  api.change({ scrollX: 0 })
  expect(holder?.style.visibility).toBe("")
})

test("the panel says when a thread's shape is deleted", () => {
  const api = fakeApi()
  const shape = { id: "s1", x: 0, y: 0, width: 10, height: 10, angle: 0 }
  api.elements.set("s1", shape)
  renderLayer([thread({ elementId: "s1", offsetX: 0, offsetY: 0 })], api)
  expect(screen.queryByText("Shape deleted")).toBeNull()

  api.elements.set("s1", { ...shape, isDeleted: true })
  api.change()

  expect(screen.getByText("Shape deleted")).toBeTruthy()
})
