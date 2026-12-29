import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { afterEach, beforeAll, expect, test, vi } from "vitest"
import { getCurrentUser } from "@/features/account/server"
import {
  moveDrawingsToSpace,
  trashDrawings,
} from "@/features/drawings/bulk-server"
import type { Drawing } from "@/features/drawings/queries"
import { DrawingGallery } from "./DrawingGallery"

vi.mock("@/features/collab/server", () => ({
  getLiveDrawings: vi.fn(async () => ({ drawings: [], spaceCounts: {} })),
}))
vi.mock("@/features/drawings/server", () => ({
  setDrawingStarred: vi.fn(),
  duplicateDrawing: vi.fn(),
  updateDrawing: vi.fn(),
}))
vi.mock("@/features/drawings/bulk-server", () => ({
  trashDrawings: vi.fn(async () => {}),
  restoreDrawings: vi.fn(),
  setDrawingsStarred: vi.fn(),
  moveDrawingsToFolder: vi.fn(),
  moveDrawingsToSpace: vi.fn(),
}))
vi.mock("@/features/account/server", () => ({
  getCurrentUser: vi.fn(async () => ({ sharedSpaces: [], inTeam: false })),
}))
vi.mock("@/features/shares/server", () => ({}))
vi.mock("@/features/folders/server", () => ({
  getFolders: vi.fn(async () => []),
  updateFolder: vi.fn(),
}))
vi.mock("@tanstack/react-router", () => ({
  // The card menu's Duplicate toast opens the copy
  useNavigate: () => vi.fn(),
  Link: ({
    to: _to,
    params,
    preload: _preload,
    children,
    ...rest
  }: {
    to: string
    params?: Record<string, string>
    preload?: boolean | string
    children?: React.ReactNode
  }) => (
    <a href={`/draw/${params?.id}`} {...rest}>
      {children}
    </a>
  ),
}))

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(cleanup)

// Newest first, so the grid shows a, b, c, d.
const drawings = ["a", "b", "c", "d"].map(
  (id, i): Drawing => ({
    id,
    name: `Drawing ${id}`,
    searchText: "",
    folderId: null,
    space: "private",
    createdBy: "user-1",
    creator: null,
    deletedBy: null,
    starred: false,
    deletedAt: null,
    trashRootId: null,
    createdAt: new Date(2026, 0, 1),
    updatedAt: new Date(2026, 0, 10 - i),
  }),
)

// The gallery lazy-loads the bar. Load it up front, so the first wait for
// the bar does not race the import on a busy test run.
await import("./SelectionBar")

function renderGallery(shownAtFirst = drawings) {
  const client = new QueryClient()
  const ui = (shown: Drawing[]) => (
    <QueryClientProvider client={client}>
      <DrawingGallery
        drawings={shown}
        isPending={false}
        loadingLabel="Loading"
        onTrash={() => {}}
        selectable
        empty={null}
      />
    </QueryClientProvider>
  )
  const { rerender } = render(ui(shownAtFirst))
  return { show: (shown: Drawing[]) => rerender(ui(shown)) }
}

const box = (id: string) =>
  screen.getByRole("checkbox", { name: `Select Drawing ${id}` })
const checked = () =>
  screen
    .getAllByRole("checkbox")
    .filter((el) => el.getAttribute("aria-checked") === "true")
    .map((el) => el.getAttribute("aria-label"))

test("a select box starts a selection; then a card click selects instead of opening", async () => {
  renderGallery()
  expect(screen.queryByRole("region", { name: "Selected drawings" })).toBeNull()

  fireEvent.click(box("a"))
  const bar = await screen.findByRole("region", { name: "Selected drawings" })
  expect(bar.textContent).toContain("1 selected")

  const opened = fireEvent.click(
    screen.getByRole("link", { name: "Drawing c" }),
  )
  expect(opened).toBe(false)
  expect(checked()).toEqual(["Select Drawing a", "Select Drawing c"])
})

test("shift-click selects the range in grid order; Escape clears", () => {
  renderGallery()
  fireEvent.click(box("d"))
  fireEvent.click(box("b"), { shiftKey: true })
  expect(checked()).toEqual([
    "Select Drawing b",
    "Select Drawing c",
    "Select Drawing d",
  ])

  fireEvent.keyDown(document.body, { key: "Escape" })
  expect(checked()).toEqual([])
  expect(screen.queryByRole("region", { name: "Selected drawings" })).toBeNull()
})

test("Move to trash sends the selection in one call, and undo does not select it again", async () => {
  const { show } = renderGallery()
  fireEvent.click(box("a"))
  fireEvent.click(await screen.findByRole("button", { name: "Select all" }))
  fireEvent.click(screen.getByRole("button", { name: "Move to trash" }))

  await waitFor(() =>
    expect(vi.mocked(trashDrawings).mock.calls[0]?.[0]).toEqual({
      data: ["a", "b", "c", "d"],
    }),
  )
  show([])
  show(drawings)
  expect(checked()).toEqual([])
  expect(screen.queryByRole("region", { name: "Selected drawings" })).toBeNull()
})

test("a card filtered out leaves the selection, and does not return with it", () => {
  const { show } = renderGallery()
  fireEvent.click(box("a"))
  show(drawings.slice(1))
  fireEvent.click(box("b"))
  show(drawings)
  expect(checked()).toEqual(["Select Drawing b"])
})

// A member of Team and Design.
const inTwoSpaces = () =>
  vi.mocked(getCurrentUser).mockResolvedValue({
    sharedSpaces: [
      { id: "team", name: null, icon: null, permission: "edit" as const },
      {
        id: "s-design",
        name: "Design",
        icon: null,
        permission: "edit" as const,
      },
    ],
    inTeam: true,
  } as Awaited<ReturnType<typeof getCurrentUser>>)

test("a Team selection moves to the other shared space, naming both", async () => {
  inTwoSpaces()
  vi.mocked(moveDrawingsToSpace).mockResolvedValue(undefined)
  renderGallery(drawings.map((d) => ({ ...d, space: "team" })))
  fireEvent.click(box("a"))
  fireEvent.click(box("b"))
  fireEvent.click(await screen.findByRole("button", { name: "Move to Design" }))

  const dialog = screen.getByRole("alertdialog")
  within(dialog).getByRole("heading", {
    name: "Move 2 drawings from Team to Design?",
  })
  within(dialog).getByText(
    "Members of Team who aren't in Design lose access to them, and all members of Design can see them, and those with edit access can change them. Comments move with them, and guest links keep working.",
  )
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Move to Design" }),
  )

  await waitFor(() =>
    expect(vi.mocked(moveDrawingsToSpace).mock.calls[0]?.[0]).toEqual({
      data: { ids: ["a", "b"], space: "s-design", sourceSpace: "team" },
    }),
  )
})

test("the move confirm moves what was selected when it opened", async () => {
  inTwoSpaces()
  vi.mocked(moveDrawingsToSpace).mockResolvedValue(undefined)
  const inTeam = drawings.map((d) => ({ ...d, space: "team" }))
  const { show } = renderGallery(inTeam)
  fireEvent.click(box("a"))
  fireEvent.click(box("b"))
  fireEvent.click(await screen.findByRole("button", { name: "Move to Design" }))
  // Another member moves a out while the dialog is open
  show(inTeam.slice(1))

  const dialog = screen.getByRole("alertdialog")
  within(dialog).getByRole("heading", {
    name: "Move 2 drawings from Team to Design?",
  })
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Move to Design" }),
  )
  // The server refuses the whole move rather than moving b alone
  await waitFor(() =>
    expect(vi.mocked(moveDrawingsToSpace).mock.lastCall?.[0]).toEqual({
      data: { ids: ["a", "b"], space: "s-design", sourceSpace: "team" },
    }),
  )
})

test("a selection across spaces offers no move to a space", async () => {
  inTwoSpaces()
  renderGallery([{ ...drawings[0], space: "team" }, ...drawings.slice(1)])
  // A Private drawing alone can go to either space...
  fireEvent.click(box("b"))
  await screen.findByRole("button", { name: "Move to space" })
  // ...but not together with a Team one.
  fireEvent.click(box("a"))
  expect(screen.queryByRole("button", { name: "Move to space" })).toBeNull()
})
