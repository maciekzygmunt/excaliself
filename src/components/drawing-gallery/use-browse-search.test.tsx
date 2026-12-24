import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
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
import { afterEach, expect, test, vi } from "vitest"
import type { Folder } from "@/features/folders/queries"
import { BrowseToolbar } from "./BrowseToolbar"
import { validateBrowseSearch } from "./browse"
import { useBrowseSearch } from "./use-browse-search"

afterEach(cleanup)

const folders = [{ id: "f1", name: "Projects" } as Folder]

function Toolbar() {
  const { query, setQuery, scope, setScope, sort, setSort } = useBrowseSearch()
  return (
    <BrowseToolbar
      query={query}
      onQueryChange={setQuery}
      chips={{ folders, scope, onScopeChange: setScope }}
      sort={sort}
      onSortChange={setSort}
    />
  )
}

/** All drawings with its toolbar, and a drawing to open. */
async function renderBrowse(initialEntry: string) {
  // jsdom has no window scrolling, which the router resets on navigation.
  vi.stubGlobal("scrollTo", vi.fn())
  const root = createRootRoute()
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/drawings",
        validateSearch: validateBrowseSearch,
        component: Toolbar,
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/draw/$id",
        component: () => <p>Drawing</p>,
      }),
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  render(<RouterProvider router={router} />)
  await screen.findByRole("searchbox")
  return router
}

const toolbar = () => ({
  query: screen.getByRole<HTMLInputElement>("searchbox").value,
  chip: screen
    .getAllByRole("button")
    .find((button) => button.getAttribute("aria-pressed") === "true")
    ?.textContent,
  sort: screen.getByRole("button", { name: /sort/i }).textContent,
})
const CLEAN = { query: "", chip: "All", sort: "Last edited" }

test("search, folder and sort survive Back in one history entry; a fresh visit is clean", async () => {
  const router = await renderBrowse("/drawings")

  for (const value of ["r", "re", "ret"])
    fireEvent.change(screen.getByRole("searchbox"), { target: { value } })
  fireEvent.click(screen.getByRole("button", { name: "Projects" }))
  const trigger = screen.getByRole("button", { name: /sort/i })
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
  fireEvent.click(screen.getByRole("menuitemradio", { name: "Name" }))
  const filtered = { query: "ret", chip: "Projects", sort: "Name" }
  await waitFor(() => expect(toolbar()).toEqual(filtered))
  expect(router.history.length).toBe(1)

  await act(() => router.navigate({ to: "/draw/$id", params: { id: "d1" } }))
  await screen.findByText("Drawing")
  act(() => router.history.back())
  await screen.findByRole("searchbox")
  expect(toolbar()).toEqual(filtered)

  // The sidebar's link, from the page itself: the toolbar stays mounted.
  await act(() => router.navigate({ to: "/drawings" }))
  await waitFor(() => expect(toolbar()).toEqual(CLEAN))
  act(() => router.history.back())
  await waitFor(() => expect(toolbar()).toEqual(filtered))
})

test("params that make no sense fall back to the defaults", async () => {
  await renderBrowse("/drawings?q=2027&folder=1&sort=bogus")
  expect(toolbar()).toEqual(CLEAN)
})
