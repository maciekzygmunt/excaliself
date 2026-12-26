import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { currentUserQueryOptions } from "@/features/account/queries"
import { Route } from "./route"

vi.mock("@/middleware/auth", () => ({ authMiddleware: {} }))
vi.mock("@/middleware/setup", () => ({ setupMiddleware: {} }))
vi.mock("@/features/account/server", () => ({ getCurrentUser: vi.fn() }))
vi.mock("@/features/drawings/server", () => ({}))
vi.mock("@/features/folders/server", () => ({}))
vi.mock("@/features/list-updates/use-list-updates", () => ({
  useListUpdates: () => {},
}))
vi.mock("@/features/offline/use-offline-support", () => ({
  useOfflineSupport: () => {},
}))
const passThrough = vi.hoisted(
  () =>
    ({ children }: { children: ReactNode }) =>
      children,
)
vi.mock("./-components/ActiveSpace", () => ({
  ActiveSpaceProvider: passThrough,
}))
vi.mock("./-components/CommandPalette", () => ({
  CommandPaletteProvider: passThrough,
}))
vi.mock("./-components/CreateDialog", () => ({
  CreateDialogProvider: passThrough,
}))
vi.mock("./-components/MoveToSpaceDialog", () => ({
  MoveToSpaceProvider: passThrough,
}))
vi.mock("./-components/FirstVisitTour", () => ({ FirstVisitTour: () => null }))
vi.mock("./-components/PhoneHeader", () => ({ PhoneHeader: () => null }))
vi.mock("./-components/sidebar", () => ({
  DrawSidebar: () => <nav>All drawings</nav>,
}))

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal("scrollTo", () => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function openApp(
  path: string,
  loader: () => Promise<string>,
  /** Gives the HTML the server sends, instead of opening the page. */
  isServer = false,
) {
  const client = new QueryClient()
  client.setQueryData(currentUserQueryOptions().queryKey, {
    id: "u1",
    sharedSpaces: [],
  } as never)
  const root = createRootRoute({
    errorComponent: () => "full page error",
    notFoundComponent: () => "full page 404",
  })
  const app = createRoute({
    getParentRoute: () => root,
    id: "_app",
    component: Route.options.component,
    notFoundComponent: Route.options.notFoundComponent,
  })
  const settings = createRoute({ getParentRoute: () => app, path: "/settings" })
  const members = createRoute({
    getParentRoute: () => settings,
    path: "/members",
    loader,
    component: () => <p>{members.useLoaderData()}</p>,
  })
  const router = createRouter({
    routeTree: root.addChildren([
      app.addChildren([settings.addChildren([members])]),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
    isServer,
  })
  const page = (
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  if (isServer) {
    await router.load()
    return renderToString(page)
  }
  await act(async () => {
    render(page)
  })
}

const tryAgain = () =>
  screen.findByRole<HTMLButtonElement>("button", { name: "Try again" })

test("a page that fails keeps the sidebar, and Try again loads it", async () => {
  const loader = vi.fn().mockRejectedValueOnce(new Error("down"))
  await openApp("/settings/members", loader)
  const first = await tryAgain()
  expect(screen.getByText("All drawings")).toBeDefined()
  expect(
    screen.getByRole("button", { name: "Go to Home" }).getAttribute("href"),
  ).toBe("/draw")

  // Fails again: the button waits, and the error is read out once more.
  let fail = (_error: Error) => {}
  loader.mockReturnValueOnce(
    new Promise((_resolve, reject) => {
      fail = reject
    }),
  )
  await act(async () => fireEvent.click(first))
  expect((await tryAgain()).disabled).toBe(true)
  await act(async () => fail(new Error("still down")))
  const second = await tryAgain()
  expect(second).not.toBe(first)
  expect(second.disabled).toBe(false)

  loader.mockResolvedValueOnce("Ada, Grace")
  fireEvent.click(second)
  expect(await screen.findByText("Ada, Grace")).toBeDefined()
  expect(screen.queryByRole("alert")).toBeNull()
})

test("a page that fails on the server arrives as the app's own error page", async () => {
  const down = vi.fn().mockRejectedValue(new Error("down"))
  const html = await openApp("/settings/members", down, true)
  expect(html).toContain("This page didn&#x27;t load.")
  expect(html).toContain("All drawings")
  // The router's plain error box.
  expect(html).not.toContain("Show Error")
})

test("a wrong address in the app keeps the sidebar", async () => {
  await openApp("/settings/nope", vi.fn())
  expect(
    await screen.findByText("This page is not on the canvas"),
  ).toBeDefined()
  expect(screen.getByText("All drawings")).toBeDefined()
})
