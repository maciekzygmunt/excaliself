import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { SidebarProvider } from "@/components/ui/sidebar"
import { currentUserQueryOptions } from "@/features/account/queries"
import type { Folder } from "@/features/folders/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { PhoneHeader } from "./PhoneHeader"

const openCreateDrawingDialog = vi.fn()
const openCreateFolderDialog = vi.fn()
vi.mock("./CreateDialog", () => ({
  useCreateDialog: () => ({ openCreateDrawingDialog, openCreateFolderDialog }),
}))
vi.mock("./CommandPalette", () => ({
  useCommandPalette: () => ({ openCommandPalette: vi.fn() }),
}))
vi.mock("@/features/account/server", () => ({ getCurrentUser: vi.fn() }))
vi.mock("@/features/folders/server", () => ({ getFolders: vi.fn() }))

const PAGE_HEIGHT = 3000
const WINDOW_HEIGHT = 800

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal("innerWidth", 390)
  vi.stubGlobal("innerHeight", WINDOW_HEIGHT)
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal("scrollTo", () => {})
  vi.stubGlobal("scrollY", 0)
  vi.spyOn(document.documentElement, "scrollHeight", "get").mockReturnValue(
    PAGE_HEIGHT,
  )
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const folder = (id: string, name: string, space: string) =>
  ({
    id,
    name,
    space,
    parentId: null,
    createdBy: "u1",
    deletedBy: null,
    deletedAt: null,
    trashRootId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }) satisfies Folder

async function openPage(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  })
  client.setQueryData(currentUserQueryOptions().queryKey, {
    id: "u1",
    email: "ada@example.com",
    name: "Ada",
    role: "user" as const,
    image: null,
    createdAt: new Date(),
    hasPassword: true,
    inTeam: true,
    sharedSpaces: [
      { id: "team", name: null, icon: null, permission: "edit" as const },
      { id: "guild", name: "Guild", icon: null, permission: "view" as const },
    ],
  })
  client.setQueryData(foldersQueryOptions().queryKey, [
    folder("plans", "Plans", "team"),
    folder("shelf", "Shelf", "guild"),
  ])
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <SidebarProvider>
          <PhoneHeader />
          <Outlet />
        </SidebarProvider>
      </QueryClientProvider>
    ),
  })
  const router = createRouter({
    routeTree: root.addChildren(
      [
        "/draw/",
        "/draw/$id",
        "/drawings",
        "/folder/$id",
        "/trash",
        "/settings/labs",
      ].map((path) => createRoute({ getParentRoute: () => root, path })),
    ),
    history: createMemoryHistory({ initialEntries: [path] }),
  })
  render(<RouterProvider router={router as never} />)
  await waitFor(() => expect(router.state.status).toBe("idle"))
  return router
}

const buttons = () =>
  screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label"))

test.each([
  ["/draw", ["Open Sidebar", "Search", "New drawing"]],
  ["/drawings?space=team", ["Open Sidebar", "New drawing"]],
  ["/folder/plans", ["Open Sidebar", "New folder", "New drawing"]],
  ["/trash", ["Open Sidebar", "Search", "New drawing"]],
  ["/settings/labs", ["Open Sidebar", "Search", "New drawing"]],
  // View only: nothing to create there.
  ["/draw?space=guild", ["Open Sidebar", "Search"]],
  ["/drawings?space=guild", ["Open Sidebar"]],
  ["/folder/shelf", ["Open Sidebar"]],
  // The canvas has controls of its own.
  ["/draw/d1", []],
])("%s offers %j", async (path, expected) => {
  await openPage(path)
  expect(buttons()).toEqual(expected)
})

test("a folder page creates inside the folder", async () => {
  await openPage("/folder/plans")
  fireEvent.click(screen.getByRole("button", { name: "New drawing" }))
  fireEvent.click(screen.getByRole("button", { name: "New folder" }))
  const scope = { id: "plans", name: "Plans" }
  expect(openCreateDrawingDialog).toHaveBeenCalledWith(scope)
  expect(openCreateFolderDialog).toHaveBeenCalledWith(scope)
})

const scrollTo = (y: number) => {
  vi.stubGlobal("scrollY", y)
  fireEvent.scroll(window)
}
const actionsHidden = () =>
  document.querySelector("[data-phone-actions]")?.hasAttribute("inert")

test("scrolling down hides the floating buttons; up or either end shows them", async () => {
  await openPage("/draw")
  const end = PAGE_HEIGHT - WINDOW_HEIGHT
  for (const [y, hidden] of [
    [30, false],
    [300, true],
    // Too small to be a change of mind.
    [295, true],
    [280, false],
    [900, true],
    [end, false],
    [end - 100, false],
    [end - 60, true],
    [0, false],
  ] as const) {
    scrollTo(y)
    expect([y, actionsHidden()]).toEqual([y, hidden])
  }
})

test("a page that opens at its old scroll position shows the buttons", async () => {
  const router = await openPage("/drawings")
  scrollTo(100)
  scrollTo(600)
  expect(actionsHidden()).toBe(true)

  await act(() => router.navigate({ to: "/trash" as never }))
  expect(actionsHidden()).toBe(false)
  scrollTo(1500)
  expect(actionsHidden()).toBe(false)
  scrollTo(1600)
  expect(actionsHidden()).toBe(true)
})
