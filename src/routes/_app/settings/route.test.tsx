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
  within,
} from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { useIsAdmin } from "@/features/account/use-is-admin"
import { Route } from "./route"

vi.mock("@/features/account/use-is-admin", () => ({ useIsAdmin: vi.fn() }))
vi.mock("@/features/account/server", () => ({ getCurrentUser: vi.fn() }))

afterEach(cleanup)

async function openMenu(
  isAdmin: boolean,
  initialEntry: string,
  loader?: (section?: string) => unknown,
) {
  vi.mocked(useIsAdmin).mockReturnValue(isAdmin)
  const root = createRootRoute({ component: Route.options.component })
  const section = createRoute({
    getParentRoute: () => root,
    path: "/settings/$",
    component: () => null,
    loader: ({ params }) => loader?.(params._splat),
  })
  const router = createRouter({
    routeTree: root.addChildren([section]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  })
  render(<RouterProvider router={router} />)
  const button = await screen.findByRole("button")
  fireEvent.click(button)
  return { router, button, menu: await screen.findByRole("menu") }
}

const names = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent)

test("the phone menu marks the open section, and picking one goes there and closes it", async () => {
  const { router, button, menu } = await openMenu(true, "/settings/members")
  expect(button.textContent).toBe("Members")
  const current = menu.querySelectorAll("[aria-current=page]")
  expect([...current].map((item) => item.textContent)).toEqual(["Members"])

  const labs = within(menu).getByRole("menuitem", { name: "Labs" })
  expect(labs.getAttribute("href")).toBe("/settings/labs")
  fireEvent.click(labs)
  await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
  expect(router.state.location.pathname).toBe("/settings/labs")
  expect(button.textContent).toBe("Labs")

  act(() => router.history.back())
  await waitFor(() => expect(button.textContent).toBe("Members"))
})

test("the picked section is marked while it still loads", async () => {
  const { button, menu } = await openMenu(true, "/settings/labs", (section) =>
    section === "members" ? new Promise(() => {}) : undefined,
  )
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Members" }))
  await waitFor(() => expect(button.textContent).toBe("Members"))
})

test("only admins get the Instance sections in the phone menu", async () => {
  const account = ["Account", "Appearance", "Import", "AI assistants", "Labs"]
  const member = await openMenu(false, "/settings/labs")
  expect(names(member.menu)).toEqual(account)
  cleanup()

  const admin = await openMenu(true, "/settings/labs")
  expect(names(admin.menu)).toEqual([
    ...account,
    "Members",
    "Spaces",
    "Invites",
    "Instance",
  ])
})
