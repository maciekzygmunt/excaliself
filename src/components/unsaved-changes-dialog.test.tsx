import {
  createBrowserHistory,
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
import { afterEach, expect, test, vi } from "vitest"
import { UnsavedChangesDialog } from "./unsaved-changes-dialog"

let router: Awaited<ReturnType<typeof open>>

afterEach(() => {
  cleanup()
  router.history.destroy()
  vi.useRealTimers()
})

async function open(isUnsaved: () => boolean, save: () => Promise<void>) {
  window.history.replaceState(null, "", "/drawing")
  const root = createRootRoute({ component: Outlet })
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: "/drawing",
        component: () => (
          <UnsavedChangesDialog isUnsaved={isUnsaved} save={save} />
        ),
      }),
      createRoute({
        getParentRoute: () => root,
        path: "/home",
        component: () => "Home",
      }),
    ]),
    history: createBrowserHistory(),
  })
  await router.load()
  render(<RouterProvider router={router as never} />)
  return router
}

const leave = () => act(async () => router.history.push("/home"))
const closeTab = () => {
  const event = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

test("asks before leaving with edits that can't be saved", async () => {
  router = await open(
    () => true,
    () => Promise.reject(new Error("network down")),
  )
  expect(closeTab()).toBe(true)

  await leave()
  fireEvent.click(await screen.findByRole("button", { name: "Stay" }))
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
  expect(router.state.location.pathname).toBe("/drawing")

  await leave()
  fireEvent.click(await screen.findByRole("button", { name: "Leave anyway" }))
  expect(await screen.findByText("Home")).toBeTruthy()
})

test("a recent edit is saved on the way out, without asking", async () => {
  let unsaved = true
  const save = vi.fn(async () => {
    unsaved = false
  })
  router = await open(() => unsaved, save)
  await leave()
  expect(await screen.findByText("Home")).toBeTruthy()
  expect(save).toHaveBeenCalledTimes(1)
})

test("asks when a save resolves without storing every edit", async () => {
  router = await open(
    () => true,
    () => Promise.resolve(),
  )
  await leave()
  expect(await screen.findByRole("alertdialog")).toBeTruthy()
})

test("a saved drawing is left without a save or a prompt", async () => {
  const save = vi.fn(() => Promise.reject(new Error("network down")))
  router = await open(() => false, save)
  expect(closeTab()).toBe(false)
  await leave()
  expect(await screen.findByText("Home")).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
})

test("asks when the save hangs", async () => {
  router = await open(
    () => true,
    () => new Promise(() => {}),
  )
  vi.useFakeTimers()
  await leave()
  expect(screen.queryByRole("alertdialog")).toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(2000))
  expect(screen.getByRole("alertdialog")).toBeTruthy()
})
