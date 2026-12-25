import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, expect, test, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { commentThreadsQueryOptions } from "@/features/comments/queries"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import type { SaveStatusStore } from "@/hooks/use-auto-save"
import { PhoneBar } from "./PhoneBar"

vi.mock("@/features/comments/server", () => ({}))
vi.mock("@/features/drawings/server", () => ({}))

afterEach(cleanup)

const store = (over = {}) => {
  const status = { saving: false, saved: false, failed: false, ...over }
  return { get: () => status, subscribe: () => () => {} } as never
}

async function renderBar(
  over: Partial<ComponentProps<typeof PhoneBar>> = {},
  {
    drawings = [] as object[],
    threads = [] as object[],
    history = ["/draw/d1"],
  } = {},
) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  })
  client.setQueryData(
    commentThreadsQueryOptions("d1").queryKey,
    threads as never,
  )
  client.setQueryData(drawingsQueryOptions().queryKey, drawings as never)
  const props = {
    drawingId: "d1",
    name: "Roadmap",
    trashed: false,
    canEdit: true,
    saveStatus: store() as SaveStatusStore,
    savingStopped: false,
    unsaved: false,
    onDevice: false,
    connection: "connected" as const,
    onRename: vi.fn(),
    ...over,
  }
  const root = createRootRoute({ component: Outlet })
  const page = (path: string, component = () => <>{path}</>) =>
    createRoute({ getParentRoute: () => root, path, component })
  const router = createRouter({
    routeTree: root.addChildren([
      page("/draw/$id", () => <PhoneBar {...props} />),
      page("/folder/$id"),
      page("/drawings"),
      page("/trash"),
    ]),
    history: createMemoryHistory({ initialEntries: history }),
  })
  await router.load()
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RouterProvider router={router as never} />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  await screen.findByRole("button", { name: "Back" })
  return { props, router }
}

test("the menu button's corner counts unread open threads", async () => {
  const unread = { resolvedAt: null, unread: true }
  await renderBar(
    {},
    { threads: [unread, unread, { ...unread, resolvedAt: new Date() }] },
  )
  expect(screen.getByRole("img", { name: /2 unread/ }).textContent).toBe("2")
})

const rename = () => {
  fireEvent.click(screen.getByRole("button", { name: /^Roadmap/ }))
  return screen.getByRole<HTMLInputElement>("textbox")
}

test.each<[string, Partial<ComponentProps<typeof PhoneBar>>]>([
  ["Saved", {}],
  ["Not saved", { saveStatus: store({ failed: true }) }],
  // The scene can't be saved, though no save has failed.
  ["Not saved", { savingStopped: true, connection: "reconnecting" }],
  ["On this device", { onDevice: true, saveStatus: store({ failed: true }) }],
  ["Reconnecting…", { connection: "reconnecting" }],
  [
    "Reconnecting… · Not saved yet",
    { connection: "reconnecting", unsaved: true },
  ],
  ["Not saved", { unsaved: true }],
])("says %s (%#)", async (text, props) => {
  await renderBar(props)
  expect(screen.getByRole("status").textContent).toBe(text)
})

test("a view-only drawing says why on a tap", async () => {
  await renderBar({ canEdit: false })
  fireEvent.click(screen.getByRole("button", { name: /View only/ }))
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(await screen.findByText(/can only view this space/)).toBeTruthy()
})

test("a trashed drawing is neither View only nor renamable", async () => {
  await renderBar({ trashed: true, canEdit: false })
  expect(screen.queryByText("View only")).toBeNull()
  expect(screen.getByText("Trash")).toBeTruthy()
  expect(screen.getByText("Roadmap").closest("button")).toBeNull()
})

test("a tap on the canvas, which keeps focus in the field, saves", async () => {
  const { props } = await renderBar()
  const input = rename()
  expect(document.activeElement).toBe(input)
  fireEvent.change(input, { target: { value: " Plan " } })
  fireEvent.pointerDown(document.body)
  expect(props.onRename).toHaveBeenCalledExactlyOnceWith("Plan")
  expect(screen.queryByRole("textbox")).toBeNull()
})

test("Escape and an empty name keep the old one", async () => {
  const { props } = await renderBar()
  let input = rename()
  fireEvent.change(input, { target: { value: "Plan" } })
  fireEvent.keyDown(input, { key: "Escape" })
  input = rename()
  expect(input.value).toBe("Roadmap")
  fireEvent.change(input, { target: { value: " " } })
  fireEvent.keyDown(input, { key: "Enter" })
  expect(props.onRename).not.toHaveBeenCalled()
})

const back = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Back" }))
  })

test("back returns to the page before", async () => {
  const { router } = await renderBar(
    {},
    { history: ["/folder/other", "/draw/d1"] },
  )
  await back()
  expect(router.state.location.href).toBe("/folder/other")
})

test.each([
  [{ id: "d1", folderId: "f1", space: "private" }, "/folder/f1"],
  [{ id: "d1", folderId: null, space: "team" }, "/drawings?space=team"],
  [{ id: "d1", folderId: null, space: "private" }, "/drawings"],
])("back on a fresh link opens the drawing's list (%#)", async (row, href) => {
  const { router } = await renderBar({}, { drawings: [row] })
  await back()
  expect(router.state.location.href).toBe(href)
})
