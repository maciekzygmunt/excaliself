import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
import { Profiler, useState } from "react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { CommentThread } from "@/features/comments/queries"
import { commentThreadsQueryOptions } from "@/features/comments/queries"
import { CommentsLayer } from "./CommentsLayer"

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never" },
  getFormFactor: (width: number) => (width < 600 ? "phone" : "desktop"),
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
function fakeApi(width = 800) {
  const listeners = new Set<(...args: unknown[]) => void>()
  const state = {
    scrollX: 0,
    scrollY: 0,
    zoom: { value: 1 },
    width,
    height: 600,
    activeTool: { type: "selection" },
  }
  const elements = new Map<string, object>()
  const onChange = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  const api = {
    elements,
    onChange,
    onScrollChange: onChange,
    onPointerDown: () => () => {},
    getAppState: () => state,
    getViewportOffsets: () => ({ top: 48, right: 0, bottom: 100, left: 0 }),
    getSceneElementsMapIncludingDeleted: () => elements,
    setActiveTool: (activeTool: typeof state.activeTool) =>
      api.change({ activeTool }),
    updateScene: ({ appState }: { appState: Partial<typeof state> }) =>
      api.change(appState),
    /** What a pan, a zoom, or an edit does, up to the next frame. */
    change: (next: Partial<typeof state> = {}) =>
      act(() => {
        Object.assign(state, next)
        for (const listener of listeners)
          listener([...elements.values()], state)
        vi.advanceTimersToNextFrame()
      }),
  }
  return api
}

function Layer({ api }: { api: ReturnType<typeof fakeApi> }) {
  const [panelOpen, setPanelOpen] = useState(true)
  return (
    <CommentsLayer
      drawingId="d1"
      excalidrawAPI={api as never}
      readOnly={false}
      panelOpen={panelOpen}
      onPanelOpenChange={setPanelOpen}
    />
  )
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
        <Layer api={api} />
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

const HINT = /^Click a spot or a shape to comment/

test.each([
  ["closes on a phone", 390, false],
  ["stays open on a desktop", 1200, true],
])("the panel %s when a comment is being placed", (_, width, open) => {
  const { api } = renderLayer([], fakeApi(width))
  fireEvent.click(screen.getByRole("button", { name: /^Add comment/ }))
  expect(screen.getByText(HINT)).toBeTruthy()
  expect(screen.queryByRole("complementary") !== null).toBe(open)

  // Cancelling leaves the panel as it is.
  api.setActiveTool({ type: "selection" })
  expect(screen.queryByText(HINT)).toBeNull()
  expect(screen.queryByRole("complementary") !== null).toBe(open)
})

test.each([
  ["closes on a phone", 390, false],
  ["stays open on a desktop", 1200, true],
])("the panel %s when a thread is picked from it", (_, width, open) => {
  renderLayer([thread({})], fakeApi(width))
  fireEvent.click(within(screen.getByRole("listitem")).getByRole("button"))
  expect(screen.getByRole("button", { name: "Close thread" })).toBeTruthy()
  expect(screen.queryByRole("complementary") !== null).toBe(open)
})

test("a card near the top opens below the phone bar", () => {
  renderLayer([thread({ y: 10 })], fakeApi(390))
  fireEvent.click(pin())
  const card = screen
    .getByRole("button", { name: "Close thread" })
    .closest(".absolute")
  expect((card as HTMLElement).style.transform).toBe(
    "translate3d(8px, 56px, 0)",
  )
})

// The pin is 32px, up and to the right of its anchor.
test.each([
  ["below it on a phone", 390, 200, "translate3d(8px, 208px, 0)"],
  ["above it, low on a phone", 390, 400, "translate3d(8px, -240px, 0)"],
  ["beside it on a desktop", 1200, 200, "translate3d(140px, 176px, 0)"],
])("an open thread leaves its pin clear: %s", (_, width, y, transform) => {
  renderLayer([thread({ y })], fakeApi(width))
  fireEvent.click(pin())
  const card = screen
    .getByRole("button", { name: "Close thread" })
    .closest<HTMLElement>(".absolute")
  expect(card?.style.transform).toBe(transform)
})
