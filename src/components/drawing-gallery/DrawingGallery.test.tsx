import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render as renderBare,
  screen,
  waitFor,
} from "@testing-library/react"
import {
  afterEach,
  assert,
  beforeAll,
  beforeEach,
  expect,
  test,
  vi,
} from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { currentUserQueryOptions } from "@/features/account/queries"
import type { Drawing } from "@/features/drawings/queries"
import {
  duplicateDrawing,
  setDrawingStarred,
  updateDrawing,
} from "@/features/drawings/server"
import type { Folder } from "@/features/folders/queries"
import type { SharedSpace } from "@/features/spaces/shared-spaces"
import { formatAgo } from "@/lib/relative-time"
import { DrawingGallery } from "./DrawingGallery"

// Cards poll for live sessions (spec §1.5); these tests are not about the
// badge, so the poll answers "nobody".
// Space labels read the shared spaces off the current user.
vi.mock("@/features/account/server", () => ({ getCurrentUser: vi.fn() }))
vi.mock("@/features/collab/server", () => ({
  getLiveDrawings: vi.fn(async () => ({ drawings: [], spaceCounts: {} })),
}))

vi.mock("@/features/drawings/server", () => ({
  setDrawingStarred: vi.fn(async () => {}),
  duplicateDrawing: vi.fn(async () => ({ id: "copy", name: "Plan (copy)" })),
  updateDrawing: vi.fn(async () => {}),
}))

vi.mock("@/lib/relative-time", { spy: true })

// The rename dialog also renames folders; cards never do.
vi.mock("@/features/folders/server", () => ({ updateFolder: vi.fn() }))

// Keep the same query client across gallery renders.
const render = (
  ui: React.ReactElement,
  // A member in Team only by default, so the move reads "Move to Team".
  sharedSpaces: SharedSpace[] = [
    { id: "team", name: null, icon: null, permission: "edit" as const },
  ],
) => {
  const client = new QueryClient()
  client.setQueryData(currentUserQueryOptions().queryKey, {
    id: "user-1",
    email: "ada@example.com",
    name: "Ada",
    role: "user",
    image: null,
    createdAt: new Date(0),
    hasPassword: true,
    sharedSpaces,
    inTeam: true,
  })
  const wrap = (node: React.ReactElement) => (
    <QueryClientProvider client={client}>
      <TooltipProvider>{node}</TooltipProvider>
    </QueryClientProvider>
  )
  const result = renderBare(wrap(ui))
  return {
    ...result,
    client,
    rerender: (node: React.ReactElement) => result.rerender(wrap(node)),
  }
}

vi.mock("@tanstack/react-router", () => ({
  // The card menu's Duplicate toast opens the copy
  useNavigate: () => vi.fn(),
  Link: ({
    to,
    params,
    preload,
    children,
    ...rest
  }: {
    to: string
    params?: Record<string, string>
    preload?: boolean | string
    children: React.ReactNode
  }) => (
    <a
      data-preload={preload}
      href={Object.entries(params ?? {}).reduce(
        (path, [key, value]) => path.replace(`$${key}`, value),
        to,
      )}
      {...rest}
    >
      {children}
    </a>
  ),
}))

// Radix's popper positions the open menu with ResizeObserver, which jsdom
// doesn't implement.
beforeAll(() => {
  if (!("ResizeObserver" in globalThis)) {
    Object.defineProperty(globalThis, "ResizeObserver", {
      configurable: true,
      value: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    })
  }
})

beforeEach(() => {
  vi.clearAllMocks()
})

// Auto-cleanup needs vitest globals, which this repo leaves off.
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function makeDrawing(overrides: Partial<Drawing> & { id: string }): Drawing {
  return {
    name: `Drawing ${overrides.id}`,
    searchText: "",
    folderId: null,
    space: "private",
    createdBy: "user-1",
    creator: { name: "Ada", initials: "A", image: null },
    deletedBy: null,
    starred: false,
    deletedAt: null,
    trashRootId: null,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    updatedAt: new Date("2026-01-01T00:00:00Z"),
    ...overrides,
  }
}

const projectsFolder: Folder = {
  id: "f1",
  name: "Projects",
  space: "private",
  createdBy: "user-1",
  deletedBy: null,
  parentId: null,
  deletedAt: null,
  trashRootId: null,
  createdAt: new Date(0),
  updatedAt: new Date(0),
}

const defaultProps = {
  isPending: false,
  loadingLabel: "Loading drawings",
  onTrash: vi.fn(),
  empty: <p>Nothing here</p>,
}

test("renders every drawing newest-edited first, whatever the cache order", () => {
  const drawings = Array.from({ length: 10 }, (_, i) =>
    makeDrawing({ id: `d${i}`, updatedAt: new Date(Date.UTC(2026, 0, 1 + i)) }),
  )
  const shuffled = [drawings[3], ...drawings.filter((_, i) => i !== 3)]

  render(<DrawingGallery {...defaultProps} drawings={shuffled} />)

  const cards = screen.getAllByRole("link")
  expect(cards.map((card) => card.getAttribute("href"))).toEqual(
    Array.from({ length: 10 }, (_, i) => `/draw/d${9 - i}`),
  )
})

test("limit caps the grid after sorting", () => {
  const drawings = Array.from({ length: 5 }, (_, i) =>
    makeDrawing({ id: `d${i}`, updatedAt: new Date(Date.UTC(2026, 0, 1 + i)) }),
  )

  render(<DrawingGallery {...defaultProps} drawings={drawings} limit={2} />)

  expect(
    screen.getAllByRole("link").map((card) => card.getAttribute("href")),
  ).toEqual(["/draw/d4", "/draw/d3"])
})

test("the sort prop reorders the grid", () => {
  const drawings = [
    makeDrawing({
      id: "b",
      name: "Banana",
      createdAt: new Date(1000),
      updatedAt: new Date(3000),
    }),
    makeDrawing({
      id: "a",
      name: "Apple",
      createdAt: new Date(3000),
      updatedAt: new Date(1000),
    }),
    makeDrawing({
      id: "c",
      name: "Cherry",
      createdAt: new Date(2000),
      updatedAt: new Date(2000),
    }),
  ]
  const hrefs = () =>
    screen.getAllByRole("link").map((card) => card.getAttribute("href"))

  const { rerender } = render(
    <DrawingGallery {...defaultProps} drawings={drawings} sort="name" />,
  )
  expect(hrefs()).toEqual(["/draw/a", "/draw/b", "/draw/c"])

  rerender(
    <DrawingGallery
      {...defaultProps}
      drawings={drawings}
      sort="date-created"
    />,
  )
  expect(hrefs()).toEqual(["/draw/a", "/draw/c", "/draw/b"])

  rerender(<DrawingGallery {...defaultProps} drawings={drawings} />)
  expect(hrefs()).toEqual(["/draw/b", "/draw/c", "/draw/a"])
})

test("cards show name, folder attribution, and relative edit time", () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[
        makeDrawing({
          id: "d1",
          name: "Retro board",
          folderId: "f1",
          updatedAt: new Date(Date.now() - 5 * 60 * 1000),
        }),
      ]}
      folders={[projectsFolder]}
    />,
  )

  expect(screen.getByText("Retro board")).toBeTruthy()
  expect(screen.getByText("Projects")).toBeTruthy()
  expect(screen.getByText(/5m ago/)).toBeTruthy()
})

// Spec §5.3: the attribution chip is the folder page's entry point.
test("folder attribution links to the folder page, the card to its drawing", () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[
        makeDrawing({ id: "d1", name: "Retro board", folderId: "f1" }),
      ]}
      folders={[projectsFolder]}
    />,
  )

  expect(
    screen.getByRole("link", { name: "Projects" }).getAttribute("href"),
  ).toBe("/folder/f1")
  expect(
    screen.getByRole("link", { name: "Retro board" }).getAttribute("href"),
  ).toBe("/draw/d1")
})

test("without a folders prop, attribution stays off even for filed drawings", () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[makeDrawing({ id: "d1", name: "Filed", folderId: "f1" })]}
    />,
  )

  expect(screen.getByText("Filed")).toBeTruthy()
  expect(screen.queryByText("Projects")).toBeNull()
})

// Spec stories 34, 36, 37: Team cards name their creator; Private ones don't.
test("a Team card shows its creator's initials, with their name on hover", async () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[
        makeDrawing({
          id: "d1",
          space: "team",
          creator: { name: "Ada Lovelace", initials: "AL", image: null },
        }),
      ]}
    />,
  )

  const avatar = screen.getByRole("img", { name: "Created by Ada Lovelace" })
  expect(avatar.textContent).toBe("AL")

  fireEvent.mouseEnter(avatar)
  expect(await screen.findByText("Ada Lovelace")).toBeTruthy()
})

test("a Team card whose creator was deleted shows Former member", async () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[
        makeDrawing({
          id: "d1",
          space: "team",
          createdBy: null,
          creator: null,
        }),
      ]}
    />,
  )

  const avatar = screen.getByRole("img", { name: "Created by Former member" })
  fireEvent.mouseEnter(avatar)
  expect(await screen.findByText("Former member")).toBeTruthy()
})

test("a Private card shows no creator", () => {
  render(
    <DrawingGallery {...defaultProps} drawings={[makeDrawing({ id: "d1" })]} />,
  )

  expect(screen.queryByRole("img", { name: /^Created by/ })).toBeNull()
})

test("the empty slot renders only when loaded and empty", () => {
  const { rerender } = render(
    <DrawingGallery {...defaultProps} drawings={[]} isPending />,
  )
  expect(screen.queryByText("Nothing here")).toBeNull()

  rerender(<DrawingGallery {...defaultProps} drawings={[]} />)
  expect(screen.getByText("Nothing here")).toBeTruthy()

  rerender(
    <DrawingGallery {...defaultProps} drawings={[makeDrawing({ id: "d1" })]} />,
  )
  expect(screen.queryByText("Nothing here")).toBeNull()
})

// Spec §4.3: skeletons appear only after ~150 ms so cache hits render
// instantly — no skeleton flash on fast loads.
test("the skeleton grid appears only after the 150ms grace period", () => {
  vi.useFakeTimers()
  render(<DrawingGallery {...defaultProps} drawings={[]} isPending />)

  expect(screen.queryByRole("status")).toBeNull()

  act(() => vi.advanceTimersByTime(149))
  expect(screen.queryByRole("status")).toBeNull()

  act(() => vi.advanceTimersByTime(1))
  const loading = screen.getByRole("status", { name: "Loading drawings" })
  expect(
    loading.querySelectorAll('[data-slot="skeleton"]').length,
  ).toBeGreaterThan(0)
})

test("a load finishing inside the grace period never flashes a skeleton", () => {
  vi.useFakeTimers()
  const { rerender } = render(
    <DrawingGallery {...defaultProps} drawings={[]} isPending />,
  )

  act(() => vi.advanceTimersByTime(100))
  rerender(
    <DrawingGallery {...defaultProps} drawings={[makeDrawing({ id: "d1" })]} />,
  )
  act(() => vi.advanceTimersByTime(500))

  expect(screen.queryByRole("status")).toBeNull()
  expect(screen.getAllByRole("link")).toHaveLength(1)
})

test("skeleton cards mirror the loaded grid and stay static under reduced motion", () => {
  vi.useFakeTimers()
  render(<DrawingGallery {...defaultProps} drawings={[]} isPending limit={3} />)
  act(() => vi.advanceTimersByTime(150))

  const loading = screen.getByRole("status")
  const skeletons = loading.querySelectorAll('[data-slot="skeleton"]')
  expect(skeletons.length).toBeGreaterThanOrEqual(3)
  for (const skeleton of skeletons) {
    expect(skeleton.className).toContain("motion-reduce:animate-none")
  }
})

// Spec §5.11: "Move to trash" is identical everywhere — tier-1 destructive,
// no confirm dialog; the mutation behind onTrash shows the undo toast.
test("the card overflow menu moves its drawing to trash without a confirm dialog", () => {
  const onTrash = vi.fn()
  const drawings = [makeDrawing({ id: "d1" }), makeDrawing({ id: "d2" })]

  render(
    <DrawingGallery {...defaultProps} drawings={drawings} onTrash={onTrash} />,
  )

  // jsdom has no real pointer events; the pointerdown+click pair opens the menu
  const trigger = screen.getByRole("button", { name: "Actions for Drawing d2" })
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole("menuitem", { name: /move to trash/i }))

  expect(onTrash).toHaveBeenCalledTimes(1)
  expect(onTrash).toHaveBeenCalledWith(drawings[1])
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

// jsdom has no real pointer events; the pointerdown+click pair opens the menu
function openActions(name: string) {
  const trigger = screen.getByRole("button", { name: `Actions for ${name}` })
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
}

test("the card menu stars and unstars, labelled by current state", async () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[
        makeDrawing({ id: "d1", name: "Plain" }),
        makeDrawing({ id: "d2", name: "Fave", starred: true }),
      ]}
    />,
  )

  openActions("Plain")
  fireEvent.click(screen.getByRole("menuitem", { name: "Star" }))
  openActions("Fave")
  fireEvent.click(screen.getByRole("menuitem", { name: "Unstar" }))

  await waitFor(() =>
    expect(
      vi.mocked(setDrawingStarred).mock.calls.map(([vars]) => vars),
    ).toEqual([
      { data: { id: "d1", starred: true } },
      { data: { id: "d2", starred: false } },
    ]),
  )
})

test("the card menu duplicates its drawing", async () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[makeDrawing({ id: "d1", name: "Plan" })]}
    />,
  )

  openActions("Plan")
  fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }))

  await waitFor(() =>
    expect(vi.mocked(duplicateDrawing).mock.calls[0]?.[0]).toEqual({
      data: "d1",
    }),
  )
})

test("the card menu renames through the rename dialog", async () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[makeDrawing({ id: "d1", name: "Old name" })]}
    />,
  )

  openActions("Old name")
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename" }))
  const input = screen.getByDisplayValue("Old name")
  fireEvent.change(input, { target: { value: "New name" } })
  fireEvent.keyDown(input, { key: "Enter" })

  await waitFor(() =>
    expect(vi.mocked(updateDrawing).mock.calls[0]?.[0]).toEqual({
      data: { id: "d1", updateData: { name: "New name" } },
    }),
  )
})

// Same rule as the sidebar: only where another shared space exists, only
// while Team shows (pages pass a null `requestMoveToSpace` otherwise).
test("Move to Team shows on private cards only, and only when wired", () => {
  const onMoveToSpace = vi.fn()
  const drawings = [
    makeDrawing({ id: "d1", name: "Mine" }),
    makeDrawing({ id: "d2", name: "Shared", space: "team" }),
  ]
  const { rerender } = render(
    <DrawingGallery
      {...defaultProps}
      drawings={drawings}
      onMoveToSpace={onMoveToSpace}
    />,
  )

  openActions("Shared")
  expect(screen.queryByRole("menuitem", { name: "Move to Team" })).toBeNull()
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" })

  openActions("Mine")
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to Team" }))
  expect(onMoveToSpace).toHaveBeenCalledWith(
    { type: "drawing", id: "d1", space: "private" },
    "Mine",
  )

  rerender(
    <DrawingGallery
      {...defaultProps}
      drawings={drawings}
      onMoveToSpace={null}
    />,
  )
  openActions("Mine")
  expect(screen.queryByRole("menuitem", { name: "Move to Team" })).toBeNull()
})

test("a shared card offers the move to the member's other shared space", () => {
  const onMoveToSpace = vi.fn()
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[makeDrawing({ id: "d2", name: "Shared", space: "team" })]}
      onMoveToSpace={onMoveToSpace}
    />,
    [
      { id: "team", name: null, icon: null, permission: "edit" as const },
      {
        id: "s-design",
        name: "Design",
        icon: null,
        permission: "edit" as const,
      },
    ],
  )

  openActions("Shared")
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to Design" }))
  expect(onMoveToSpace).toHaveBeenCalledWith(
    { type: "drawing", id: "d2", space: "team" },
    "Shared",
  )
})

test("a card in a space the member can only view offers no change", () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[makeDrawing({ id: "d2", name: "Lesson", space: "class" })]}
      onMoveToSpace={vi.fn()}
    />,
    [
      { id: "team", name: null, icon: null, permission: "edit" },
      { id: "class", name: "Class", icon: null, permission: "view" },
    ],
  )

  openActions("Lesson")
  expect(
    screen.getAllByRole("menuitem").map((item) => item.textContent),
  ).toEqual(["Star", "Export .excalidraw"])
})

test("cards share one account observer, including when showing space labels", () => {
  const drawings = ["a", "b", "c"].map((id) => makeDrawing({ id }))
  const { client, rerender } = render(
    <DrawingGallery {...defaultProps} drawings={drawings} isPending />,
  )
  const account = client.getQueryCache().find(currentUserQueryOptions())
  expect(account?.getObserversCount()).toBe(0)
  rerender(<DrawingGallery {...defaultProps} drawings={drawings} />)
  expect(account?.getObserversCount()).toBe(1)
  rerender(<DrawingGallery {...defaultProps} drawings={drawings} spaceLabels />)
  expect(screen.getAllByTitle("Private")).toHaveLength(drawings.length)
  expect(account?.getObserversCount()).toBe(1)
  rerender(<DrawingGallery {...defaultProps} drawings={[]} />)
  expect(account?.getObserversCount()).toBe(0)
})

test("an open card menu follows changes to space permissions", async () => {
  const team: SharedSpace = {
    id: "team",
    name: null,
    icon: null,
    permission: "edit",
  }
  const design: SharedSpace = {
    id: "design",
    name: "Design",
    icon: null,
    permission: "edit",
  }
  const { client } = render(
    <DrawingGallery
      {...defaultProps}
      drawings={[makeDrawing({ id: "d", space: "team" })]}
      onMoveToSpace={vi.fn()}
      spaceLabels
    />,
    [team, design],
  )
  openActions("Drawing d")
  expect(screen.getByRole("menuitem", { name: "Move to Design" })).toBeTruthy()
  const key = currentUserQueryOptions().queryKey
  const user = client.getQueryData(key)
  assert.isDefined(user)
  client.setQueryData(key, {
    ...user,
    sharedSpaces: [{ ...team, permission: "view", name: "Studio" }, design],
  })
  await screen.findByTitle("Studio")
  expect(
    screen.getAllByRole("menuitem").map((item) => item.textContent),
  ).toEqual(["Star", "Export .excalidraw"])

  client.setQueryData(key, user)
  await screen.findByRole("menuitem", { name: "Move to Design" })
  expect(screen.getByRole("menuitem", { name: "Rename" })).toBeTruthy()
})

test("every card gets its own actions trigger", () => {
  render(
    <DrawingGallery
      {...defaultProps}
      drawings={[
        makeDrawing({ id: "d1", name: "Retro board" }),
        makeDrawing({ id: "d2", name: "Wireframes" }),
      ]}
    />,
  )

  expect(
    screen.getByRole("button", { name: "Actions for Retro board" }),
  ).toBeTruthy()
  expect(
    screen.getByRole("button", { name: "Actions for Wireframes" }),
  ).toBeTruthy()
})

test("the loaded grid fades in instead of swapping in a single frame", () => {
  const { container } = render(
    <DrawingGallery {...defaultProps} drawings={[makeDrawing({ id: "d1" })]} />,
  )

  const grid = container.querySelector(".grid")
  expect(grid?.className).toContain("animate-in")
  expect(grid?.className).toContain("fade-in-0")
})

test("cards skip preloading only while clicks toggle selection", () => {
  const drawings = [makeDrawing({ id: "d1" }), makeDrawing({ id: "d2" })]
  render(<DrawingGallery {...defaultProps} drawings={drawings} selectable />)
  const card = screen.getByRole("link", { name: "Drawing d2" })
  expect(card.getAttribute("data-preload")).toBeNull()

  fireEvent.click(screen.getByRole("checkbox", { name: /Drawing d1/ }))
  expect(card.getAttribute("data-preload")).toBe("false")
  fireEvent.click(card)
  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2)

  fireEvent.keyDown(document.body, { key: "Escape" })
  expect(card.getAttribute("data-preload")).toBeNull()
})

test("selecting another card re-renders only that card", () => {
  const drawings = [1, 2, 3].map((day) =>
    makeDrawing({ id: `d${day}`, updatedAt: new Date(2026, 0, day) }),
  )
  render(<DrawingGallery {...defaultProps} drawings={drawings} selectable />)
  fireEvent.click(screen.getByRole("checkbox", { name: /Drawing d1/ }))

  // Every card formats its edit time when it renders.
  const formatted = vi.mocked(formatAgo)
  formatted.mockClear()
  fireEvent.click(screen.getByRole("checkbox", { name: /Drawing d2/ }))

  expect(screen.getAllByRole("checkbox", { checked: true })).toHaveLength(2)
  expect(new Set(formatted.mock.calls.map(([at]) => at))).toEqual(
    new Set([drawings[1].updatedAt]),
  )
})

test("an open gallery keeps its edit times current", () => {
  vi.useFakeTimers()
  const drawing = makeDrawing({ id: "d1", updatedAt: new Date() })
  render(<DrawingGallery {...defaultProps} drawings={[drawing]} />)
  expect(screen.getByText("just now")).toBeTruthy()

  act(() => vi.advanceTimersByTime(5 * 60_000))
  expect(screen.getByText("5m ago")).toBeTruthy()
})

test("a preview lost to a bad connection comes back; an empty drawing isn't asked for again", async () => {
  const fetchPreview = vi.fn(async (url: string) => ({
    status: url.includes("/lost/") ? 200 : 204,
  }))
  vi.stubGlobal("fetch", fetchPreview)
  const gallery = (open: boolean) => (
    <DrawingGallery
      {...defaultProps}
      drawings={
        open
          ? [
              makeDrawing({ id: "lost", name: "Lost" }),
              makeDrawing({ id: "empty", name: "Empty" }),
            ]
          : []
      }
    />
  )
  const { rerender } = render(gallery(true))
  fireEvent.error(screen.getByAltText("Preview of Lost"))
  fireEvent.error(screen.getByAltText("Preview of Empty"))
  expect(screen.queryByAltText("Preview of Lost")).toBeNull()

  const retried = await screen.findByAltText("Preview of Lost")
  expect(screen.queryByAltText("Preview of Empty")).toBeNull()

  // Fetched, but unreadable: the placeholder stays.
  fireEvent.error(retried)
  expect(screen.queryByAltText("Preview of Lost")).toBeNull()
  expect(fetchPreview).toHaveBeenCalledTimes(2)

  // A later visit doesn't trust the earlier answer.
  rerender(gallery(false))
  rerender(gallery(true))
  await act(async () => {})
  fireEvent.error(screen.getByAltText("Preview of Lost"))
  expect(screen.queryByAltText("Preview of Lost")).toBeNull()
  await screen.findByAltText("Preview of Lost")
  expect(fetchPreview).toHaveBeenCalledTimes(3)
})
