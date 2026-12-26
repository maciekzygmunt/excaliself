import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { type ComponentProps, type ReactNode, useState } from "react"
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest"
import { SidebarProvider } from "@/components/ui/sidebar"
import { getCurrentUser } from "@/features/account/server"
import type { Drawing } from "@/features/drawings/queries"
import type { Folder } from "@/features/folders/queries"
import { CreateDialogProvider } from "../CreateDialog"
import { MoveToSpaceProvider } from "../MoveToSpaceDialog"
import { FolderItem } from "./FolderItem"
import type { ActiveItem, TreeNode } from "./tree"
import { SidebarDnDProvider } from "./use-sidebar-dnd"

// Cards and rows poll for live sessions (spec §1.5); these tests are not
// about the badge, so the poll answers "nobody".
vi.mock("@/features/collab/server", () => ({
  getLiveDrawings: vi.fn(async () => ({ drawings: [], spaceCounts: {} })),
}))

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    params,
    ...rest
  }: ComponentProps<"a"> & { to: string; params?: { id: string } }) => (
    <a href={to.replace("$id", params?.id ?? "")} {...rest} />
  ),
  useParams: () => ({}),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
}))

vi.mock("@/features/account/server", () => ({ getCurrentUser: vi.fn() }))
vi.mock("@/features/spaces/server", () => ({ moveToSpace: vi.fn() }))
vi.mock("@/features/shares/server", () => ({ getDrawingShare: vi.fn() }))

vi.mock("@/features/folders/server", () => ({
  getFolders: vi.fn(),
  createFolder: vi.fn(),
  updateFolder: vi.fn(),
  trashFolder: vi.fn(),
  restoreFolder: vi.fn(),
}))

vi.mock("@/features/drawings/server", () => ({
  getDrawings: vi.fn(),
  getDrawingWithFiles: vi.fn(),
  createDrawing: vi.fn(),
  updateDrawing: vi.fn(),
  setDrawingStarred: vi.fn(),
  saveDrawingScene: vi.fn(),
  trashDrawing: vi.fn(),
  restoreDrawing: vi.fn(),
}))

// SidebarProvider's useIsMobile needs matchMedia, which jsdom doesn't provide.
beforeAll(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
})

afterAll(() => vi.unstubAllGlobals())

// Auto-cleanup needs vitest globals, which this repo leaves off; without it
// Radix portals from the previous test linger in document.body.
afterEach(cleanup)

function makeFolder(
  id: string,
  name: string,
  parentId: string | null = null,
): Folder {
  return {
    id,
    name,
    space: "private",
    createdBy: "user-1",
    deletedBy: null,
    parentId,
    deletedAt: null,
    trashRootId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  }
}

function Providers({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient())
  return (
    <QueryClientProvider client={client}>
      <SidebarProvider>
        <CreateDialogProvider>
          <MoveToSpaceProvider>
            <SidebarDnDProvider foldersById={new Map()}>
              {children}
            </SidebarDnDProvider>
          </MoveToSpaceProvider>
        </CreateDialogProvider>
      </SidebarProvider>
    </QueryClientProvider>
  )
}

function renderFolder(folder: Folder, childNodes: TreeNode[]) {
  const item = (nodes: TreeNode[], active: ActiveItem | null = null) => (
    <FolderItem
      folder={folder}
      childNodes={nodes}
      active={active}
      live={new Map()}
    />
  )
  const view = render(item(childNodes), { wrapper: Providers })
  return {
    ...view,
    rerenderFolder: (nextChildren: TreeNode[], active?: ActiveItem) =>
      view.rerender(item(nextChildren, active)),
  }
}

const childNode = (folder: Folder): TreeNode => ({
  type: "folder",
  folder,
  children: [],
})

test("the name opens the folder's page, and only the chevron expands", () => {
  renderFolder(makeFolder("f1", "Parent folder"), [
    childNode(makeFolder("f2", "Child folder", "f1")),
  ])
  const link = screen.getByRole("link", { name: "Parent folder" })
  expect(link.getAttribute("href")).toBe("/folder/f1")
  fireEvent.click(link)
  expect(screen.queryByText("Child folder")).toBeNull()

  fireEvent.click(screen.getByRole("button", { name: "Expand Parent folder" }))
  expect(screen.getByText("Child folder")).toBeTruthy()
  // Base UI keeps the content mounted for the exit animation; the name flips
  fireEvent.click(
    screen.getByRole("button", { name: "Collapse Parent folder" }),
  )
  screen.getByRole("button", { name: "Expand Parent folder" })
})

test("an empty folder has nothing to expand", () => {
  renderFolder(makeFolder("f1", "Empty folder"), [])
  expect(screen.queryByRole("button", { name: /Expand|Collapse/ })).toBeNull()
})

test("opening the page of a folder inside reveals it", () => {
  const children = [childNode(makeFolder("f2", "Child folder", "f1"))]
  const { rerenderFolder } = renderFolder(
    makeFolder("f1", "Parent folder"),
    children,
  )
  rerenderFolder(children, {
    type: "folder",
    id: "f2",
    folderIds: new Set(["f1", "f2"]),
  })
  expect(screen.getByText("Child folder")).toBeTruthy()
})

test("opening a drawing inside reveals it, and collapsing by hand holds until the next one opens", () => {
  const children = [childNode(makeFolder("f2", "Child folder", "f1"))]
  const { rerenderFolder } = renderFolder(
    makeFolder("f1", "Parent folder"),
    children,
  )
  const open = (id: string) =>
    rerenderFolder(children, {
      type: "drawing",
      id,
      folderIds: new Set(["f1"]),
    })
  const isExpanded = () =>
    screen.queryByRole("button", { name: "Collapse Parent folder" }) !== null

  open("d1")
  expect(isExpanded()).toBe(true)

  fireEvent.click(
    screen.getByRole("button", { name: "Collapse Parent folder" }),
  )
  // A list refresh hands down the same open drawing.
  open("d1")
  expect(isExpanded()).toBe(false)

  open("d2")
  expect(isExpanded()).toBe(true)
})

test("a folder around the open drawing stays collapsed when its parent closes and opens", async () => {
  const drawing = { id: "d1", name: "Sketch", space: "private" } as Drawing
  const { rerenderFolder } = renderFolder(makeFolder("f1", "Outer"), [])
  rerenderFolder(
    [
      {
        type: "folder",
        folder: makeFolder("f2", "Inner", "f1"),
        children: [{ type: "drawing", drawing }],
      },
    ],
    { type: "drawing", id: "d1", folderIds: new Set(["f1", "f2"]) },
  )
  const toggle = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }))

  toggle("Collapse Inner")
  toggle("Collapse Outer")
  // The closed panel is gone, or hidden, once its exit has ended.
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Expand Inner" })).toBeNull(),
  )
  toggle("Expand Outer")
  expect(screen.getByRole("button", { name: "Expand Inner" })).toBeTruthy()
})

test("dropping onto an empty folder marks it expanded for when children arrive", () => {
  const folder = makeFolder("f1", "Drop target")
  const { rerenderFolder } = renderFolder(folder, [])

  const dataTransfer = { effectAllowed: "", dropEffect: "", setData: vi.fn() }
  const label = screen.getByText("Drop target")
  fireEvent.dragStart(label, { dataTransfer })
  fireEvent.drop(label, { dataTransfer })

  // The drop itself is a no-op (a folder can't move into itself), but the
  // row must remember it was targeted so it opens once it gains children.
  rerenderFolder([childNode(makeFolder("f2", "Dropped child", "f1"))])
  expect(screen.getByText("Dropped child")).toBeTruthy()
})

function openRowMenu() {
  const trigger = document.querySelector('[data-sidebar="menu-action"]')
  if (!(trigger instanceof HTMLElement)) throw new Error("trigger not found")
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
}

const userWithTeam = (teamEnabled: boolean) => ({
  id: "user-1",
  email: "ada@example.com",
  name: "Ada",
  role: "user" as const,
  image: null,
  createdAt: new Date(0),
  hasPassword: true,
  sharedSpaces: teamEnabled
    ? [{ id: "team", name: null, icon: null, permission: "edit" as const }]
    : [],
  inTeam: teamEnabled,
})

test("a private row offers Move to Team, above Move to trash", async () => {
  vi.mocked(getCurrentUser).mockResolvedValue(userWithTeam(true))
  renderFolder(makeFolder("f1", "Projects"), [])
  openRowMenu()
  // The flag arrives with the current user; the open menu picks it up.
  await screen.findByRole("menuitem", { name: "Move to Team" })

  const labels = screen.getAllByRole("menuitem").map((item) => item.textContent)
  expect(labels.indexOf("Move to Team")).toBe(
    labels.indexOf("Move to trash") - 1,
  )
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to Team" }))
  expect(screen.getByRole("heading").textContent).toBe(
    "Move “Projects” to Team?",
  )
})

test("a Team row, or any row while Team is hidden, has no Move to Team", async () => {
  for (const [folder, teamEnabled] of [
    [{ ...makeFolder("f1", "Shared work"), space: "team" as const }, true],
    [makeFolder("f2", "Projects"), false],
  ] as const) {
    vi.mocked(getCurrentUser).mockResolvedValue(userWithTeam(teamEnabled))
    renderFolder(folder, [])
    await waitFor(() => expect(getCurrentUser).toHaveBeenCalled())
    // Let the answer land before asserting what it hides.
    await act(() => Promise.resolve())
    openRowMenu()

    screen.getByRole("menuitem", { name: "Move to trash" })
    expect(screen.queryByRole("menuitem", { name: "Move to Team" })).toBeNull()
    cleanup()
  }
})

test("the row menu names its folder, and focus stays in the row after renaming", async () => {
  renderFolder(makeFolder("a", "Product"), [])
  const actions = screen.getByRole("button", { name: "Actions for Product" })

  for (const key of ["Escape", "Enter"]) {
    fireEvent.click(actions)
    fireEvent.click(await screen.findByRole("menuitem", { name: "Rename" }))
    const input = await screen.findByRole("textbox")
    await waitFor(() => expect(document.activeElement).toBe(input))
    fireEvent.keyDown(input, { key })
    expect(document.activeElement).toBe(
      screen.getByRole("link", { name: "Product" }),
    )
  }
})
