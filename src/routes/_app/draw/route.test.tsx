import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, render, screen } from "@testing-library/react"
import { useEffect } from "react"
import { afterEach, expect, test, vi } from "vitest"
import { Route } from "./route"

afterEach(cleanup)

test("the open drawing unmounts once the next one shows its loading screen", async () => {
  const unmounted = vi.fn()
  const root = createRootRoute()
  const layout = createRoute({
    getParentRoute: () => root,
    path: "/draw",
    component: Route.options.component,
  })
  const drawing = createRoute({
    getParentRoute: () => layout,
    path: "$id",
    loader: ({ params }) =>
      params.id === "slow" ? new Promise(() => {}) : null,
    component: function Editor() {
      useEffect(() => unmounted, [])
      return "editor"
    },
    pendingComponent: () => "loading",
  })
  const router = createRouter({
    routeTree: root.addChildren([layout.addChildren([drawing])]),
    history: createMemoryHistory({ initialEntries: ["/draw/open"] }),
    defaultPendingMs: 0,
  })
  render(<RouterProvider router={router} />)
  await screen.findByText("editor")

  act(() => router.history.push("/draw/slow"))
  await screen.findByText("loading")
  expect(unmounted).toHaveBeenCalled()
})
