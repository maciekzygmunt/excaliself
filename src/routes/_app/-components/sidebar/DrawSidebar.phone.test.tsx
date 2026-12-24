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
import type { Drawing } from "@/features/drawings/queries"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import type { Folder } from "@/features/folders/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { ActiveSpaceProvider } from "../ActiveSpace"
import { CreateDialogProvider } from "../CreateDialog"
import { MoveToSpaceProvider } from "../MoveToSpaceDialog"
import { SidebarReopenButton } from "../SidebarReopenButton"
import { DrawSidebar } from "./DrawSidebar"

// The phone sheet with a real router: which taps close it, and where focus goes.

vi.mock("@/features/collab/server", () => ({
  getLiveDrawings: vi.fn(async () => ({ drawings: [], spaceCounts: {} })),
}))
vi.mock("@/features/account/server", () => ({ getCurrentUser: vi.fn() }))
vi.mock("@/features/drawings/server", () => ({
  createDrawing: vi.fn(),
  getDrawings: vi.fn(),
  getDrawingWithFiles: vi.fn(),
  updateDrawing: vi.fn(),
  setDrawingStarred: vi.fn(),
  duplicateDrawing: vi.fn(),
  trashDrawing: vi.fn(),
  restoreDrawing: vi.fn(),
}))
vi.mock("@/features/folders/server", () => ({
  createFolder: vi.fn(),
  getFolders: vi.fn(),
  updateFolder: vi.fn(),
  trashFolder: vi.fn(),
  restoreFolder: vi.fn(),
}))
vi.mock("@/features/spaces/server", () => ({ moveToSpace: vi.fn() }))
vi.mock("@/features/shares/server", () => ({ getDrawingShare: vi.fn() }))
vi.mock("@/lib/auth-client", () => ({ authClient: { signOut: vi.fn() } }))
const openCommandPalette = vi.fn()
vi.mock("../CommandPalette", () => ({
  useCommandPalette: () => ({ openCommandPalette }),
}))

beforeEach(() => {
  vi.stubGlobal("innerWidth", 390)
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal("scrollTo", () => {})
  // Without it Base UI skips the exit, and the sheet is gone before the dialog
  // takes the focus.
  Element.prototype.getAnimations = () => []
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  )
})
afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.unstubAllGlobals()
})

const row = {
  space: "team",
  createdBy: "u1",
  deletedBy: null,
  deletedAt: null,
  trashRootId: null,
  createdAt: new Date(),
  updatedAt: new Date(),
}
const drawing = (id: string, name: string, folderId: string | null) =>
  ({
    ...row,
    id,
    name,
    folderId,
    searchText: "",
    creator: { name: "Ada", initials: "A", image: null },
    starred: false,
  }) satisfies Drawing
const DRAWINGS = [
  drawing("roadmap", "Roadmap", null),
  drawing("tokens", "Tokens", "design"),
]
const FOLDERS = [
  { ...row, id: "design", name: "Design", parentId: null },
] satisfies Folder[]

// Not by role: a dialog on top hides the sheet from those, open or not.
const sheet = () => document.querySelector('[data-mobile="true"]')

async function openSidebar(path: string) {
  const user = {
    id: "u1",
    email: "ada@example.com",
    name: "Ada",
    role: "user" as const,
    image: null,
    createdAt: new Date(),
    hasPassword: true,
    sharedSpaces: [
      { id: "team", name: null, icon: null, permission: "edit" as const },
    ],
    inTeam: true,
  }
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  })
  client.setQueryData(currentUserQueryOptions().queryKey, user)
  client.setQueryData(drawingsQueryOptions().queryKey, DRAWINGS)
  client.setQueryData(foldersQueryOptions().queryKey, FOLDERS)

  const rootRoute = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <SidebarProvider>
          <ActiveSpaceProvider>
            <CreateDialogProvider>
              <MoveToSpaceProvider>
                <DrawSidebar user={{ ...user, isAdmin: false }} />
                <SidebarReopenButton />
                <Outlet />
              </MoveToSpaceProvider>
            </CreateDialogProvider>
          </ActiveSpaceProvider>
        </SidebarProvider>
      </QueryClientProvider>
    ),
  })
  const paths = [
    "/draw",
    "/drawings",
    "/trash",
    "/settings",
    "/draw/$id",
    "/folder/$id",
  ]
  const router = createRouter({
    routeTree: rootRoute.addChildren(
      paths.map((path) =>
        createRoute({ getParentRoute: () => rootRoute, path }),
      ),
    ),
    history: createMemoryHistory({ initialEntries: ["/trash", path] }),
  })
  render(<RouterProvider router={router as never} />)
  const opener = await screen.findByRole("button", { name: "Open Sidebar" })
  opener.focus()
  fireEvent.click(opener)
  await screen.findByRole("dialog", { name: "Sidebar" })
  return { router, opener }
}

test.each([
  ["All drawings", "/drawings"],
  ["Trash", "/trash"],
  ["Roadmap", "/draw/roadmap"],
  ["Design", "/folder/design"],
  // The page already open: the address stays the same.
  ["Home", "/draw"],
])("tapping %s closes the sidebar", async (name, path) => {
  const { router } = await openSidebar("/draw?space=team")
  fireEvent.click(screen.getByRole("link", { name }))
  await waitFor(() => expect(sheet()).toBeNull())
  await waitFor(() => expect(router.state.location.pathname).toBe(path))
})

test("Settings in the account menu closes the sidebar, on Settings too", async () => {
  await openSidebar("/settings")
  fireEvent.click(screen.getByRole("button", { name: /Ada/ }))
  fireEvent.click(await screen.findByRole("menuitem", { name: "Settings" }))
  await waitFor(() => expect(sheet()).toBeNull())
})

test("Back closes the sidebar", async () => {
  const { router } = await openSidebar("/draw?space=team")
  act(() => router.history.back())
  await waitFor(() => expect(sheet()).toBeNull())
})

test("switching space and expanding a folder keep it open", async () => {
  const { router } = await openSidebar("/drawings?space=private")
  fireEvent.click(screen.getByRole("button", { name: "Team" }))
  await waitFor(() =>
    expect(router.state.location.search).toEqual({ space: "team" }),
  )
  fireEvent.click(screen.getByRole("button", { name: "Expand Design" }))
  expect(await screen.findByRole("link", { name: "Tokens" })).toBeTruthy()
  expect(sheet()).not.toBeNull()
})

test("New drawing swaps the sidebar for the dialog, and focus ends on the opener", async () => {
  const { opener } = await openSidebar("/draw?space=team")
  // Focused, as a tap in Chrome does.
  const button = screen.getByRole("button", { name: /^New drawing/ })
  button.focus()
  fireEvent.click(button)
  const input = await screen.findByPlaceholderText("Drawing name…")
  await waitFor(() => expect(sheet()).toBeNull())
  expect(document.activeElement).toBe(input)

  fireEvent.keyDown(input, { key: "Escape" })
  await waitFor(() => expect(input.isConnected).toBe(false))
  await waitFor(() => expect(document.activeElement).toBe(opener))
})

test("New folder, a folder's New drawing and Search close the sidebar", async () => {
  const { opener } = await openSidebar("/draw?space=team")
  fireEvent.click(screen.getByRole("button", { name: /^Search/ }))
  await waitFor(() => expect(sheet()).toBeNull())
  expect(openCommandPalette).toHaveBeenCalled()

  // The menus of a pane: the + of the list, then one per row.
  for (const [menu, item, placeholder] of [
    [0, "New folder", "Folder name…"],
    [1, "New drawing", "Drawing name…"],
  ] as const) {
    fireEvent.click(opener)
    const row = await screen.findByRole("link", { name: "Design" })
    const menus = row
      .closest("[aria-hidden]")
      ?.querySelectorAll("button[aria-haspopup]")
    if (!menus) throw new Error("no pane")
    fireEvent.click(menus[menu])
    fireEvent.click(await screen.findByRole("menuitem", { name: item }))
    const input = await screen.findByPlaceholderText(placeholder)
    await waitFor(() => expect(sheet()).toBeNull())
    fireEvent.keyDown(input, { key: "Escape" })
    await waitFor(() => expect(input.isConnected).toBe(false))
  }
})
