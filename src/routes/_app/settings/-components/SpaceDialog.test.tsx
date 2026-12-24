import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import type { AdminUser } from "@/features/admin/queries"
import type { AdminSpace } from "@/features/spaces/admin-queries"
import { saveSpace } from "@/features/spaces/admin-server"
import { SpaceDialog } from "./SpaceDialog"

// The server functions import the db.
vi.mock("@/features/account/server", () => ({ getCurrentUser: vi.fn() }))
vi.mock("@/features/spaces/admin-server", () => ({
  saveSpace: vi.fn(),
  deleteSpace: vi.fn(),
}))

const user = (id: string, name: string): AdminUser => ({
  id,
  name,
  email: `${id}@example.com`,
  image: null,
  role: "user",
  createdAt: new Date("2026-02-01T12:00:00Z"),
})
const admin: AdminUser = { ...user("ada", "Ada"), role: "admin" }
const users = [admin, user("bea", "Bea"), user("cy", "Cy"), user("dee", "Dee")]

// Bea can only view, Dee can edit, and Cy is not in the space.
const space: AdminSpace = {
  id: "space-design",
  name: "Design",
  icon: "building",
  members: [
    { userId: "bea", permission: "view" },
    { userId: "dee", permission: "edit" },
  ],
  itemCount: 1,
}

function renderDialog(editing: AdminSpace | null = space) {
  const onOpenChange = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SpaceDialog
        open
        space={editing}
        users={users}
        onOpenChange={onOpenChange}
        onSaved={async () => {}}
      />
    </QueryClientProvider>,
  )
  return onOpenChange
}
const click = (role: "button" | "radio", name: string | RegExp) =>
  fireEvent.click(screen.getByRole(role, { name }))
async function pick(
  menu: RegExp,
  role: "menuitem" | "menuitemradio",
  name: string,
) {
  const trigger = screen.getByRole("button", { name: menu })
  fireEvent.pointerDown(trigger)
  fireEvent.click(trigger)
  fireEvent.click(await screen.findByRole(role, { name }))
}
const listed = () =>
  screen
    .getAllByRole("listitem")
    .map((item) => /bea|cy|dee|ada/.exec(item.textContent ?? "")?.[0])

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

test("only what differs from the opened space is saved", async () => {
  const onOpenChange = renderDialog()
  // Removed and added back: Bea has the permission they had.
  await pick(/^What Bea can do/, "menuitem", "Remove from space")
  click("button", "Add Bea")
  await pick(/^What Dee can do/, "menuitemradio", "Can view")
  click("radio", "Everyone")
  click("button", "Add Cy")
  click("button", "Save 2 changes")

  await waitFor(() => expect(saveSpace).toHaveBeenCalledOnce())
  expect(saveSpace).toHaveBeenCalledWith({
    data: expect.objectContaining({
      set: [
        { userId: "cy", permission: "edit" },
        { userId: "dee", permission: "view" },
      ],
      remove: [],
    }),
  })
  await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
})

test("Change all changes only the people shown, and can be undone", async () => {
  renderDialog()
  click("radio", "Everyone")
  expect(listed()).toEqual(["bea", "cy", "dee"])
  fireEvent.change(screen.getByLabelText("Search members"), {
    target: { value: "e@" },
  })
  expect(listed()).toEqual(["dee"])
  await pick(/^Change all 1/, "menuitem", "Remove from space")

  click("button", "1 removed")
  expect(listed()).toEqual(["dee"])
  await pick(/^Change all 1/, "menuitem", "Undo changes")
  expect(screen.getByText("No changes yet")).toBeTruthy()
  expect(
    screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled,
  ).toBe(true)
})

test("a new space starts with everyone and needs a name", async () => {
  renderDialog(null)
  expect(listed()).toEqual(["bea", "cy", "dee"])
  const create = screen.getByRole<HTMLButtonElement>("button", {
    name: "Create space",
  })
  expect(create.disabled).toBe(true)
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Acme" } })
  click("button", "Create space")
  await waitFor(() =>
    expect(saveSpace).toHaveBeenCalledWith({
      data: {
        id: undefined,
        name: "Acme",
        icon: "building",
        set: [],
        remove: [],
      },
    }),
  )
})

// jsdom does not submit on Enter, so check what stops a browser doing it:
// fireEvent returns false when the key's default action is cancelled.
test("Enter saves from the name field, but not from the search", () => {
  renderDialog()
  const enter = (label: string) =>
    fireEvent.keyDown(screen.getByLabelText(label), { key: "Enter" })

  expect(enter("Search members")).toBe(false)
  expect(enter("Name")).toBe(true)
})
