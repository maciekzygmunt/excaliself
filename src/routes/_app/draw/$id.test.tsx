import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router"
import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { trashQueryOptions } from "@/features/trash/queries"
import { Route } from "./$id"

// The server never answers, so every drawing stays on its loading screen.
const never = vi.hoisted(() => () => new Promise<never>(() => {}))
vi.mock("@/features/drawings/server", () => ({
  getDrawing: never,
  getDrawings: never,
}))
vi.mock("@/features/trash/server", () => ({ getTrashItems: never }))
vi.mock("@/features/shares/server", () => ({ getDrawingShare: never }))
vi.mock("@/features/comments/server", () => ({ getCommentThreads: never }))
vi.mock("@/features/drawing-edits/server", () => ({ getDrawingEdit: never }))
vi.mock("@/features/account/server", () => ({ getCurrentUser: never }))
vi.mock("@/features/offline/server", () => ({}))
vi.mock("../-components/DrawingCanvas", () => ({ default: () => null }))
vi.mock("../-components/TrashedDrawingBanner", () => ({
  TrashedDrawingBanner: () => null,
}))

afterEach(cleanup)

test("the loading screen names the drawing, also one opened from the trash", async () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  })
  queryClient.setQueryData(drawingsQueryOptions().queryKey, [
    { id: "d1", name: "Roadmap" },
  ] as never)
  queryClient.setQueryData(trashQueryOptions().queryKey, {
    drawings: [{ id: "d2", name: "Old plan" }],
  } as never)

  const root = createRootRoute()
  // As in routeTree.gen.ts, without the app shell around it.
  const draw = Route.update({
    id: "/draw/$id",
    path: "/draw/$id",
    getParentRoute: () => root,
  } as never)
  const router = createRouter({
    routeTree: root.addChildren([draw]),
    history: createMemoryHistory({ initialEntries: ["/draw/d1"] }),
    context: { queryClient } as never,
    defaultPendingMs: 0,
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )

  expect((await screen.findByRole("status")).textContent).toBe("Roadmap")
  act(() => router.history.push("/draw/d2"))
  await screen.findByText("Old plan")
  expect(document.title).toContain("Old plan")
})
