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
const users = [user("bea", "Bea"), user("cy", "Cy"), user("dee", "Dee")]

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

function renderDialog() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SpaceDialog
        open
        space={space}
        users={users}
        onOpenChange={() => {}}
        onSaved={async () => {}}
      />
    </QueryClientProvider>,
  )
}
const checkbox = (name: RegExp) => screen.getByRole("checkbox", { name })

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

test("ticking a member again gives back the permission they had", async () => {
  renderDialog()
  fireEvent.click(checkbox(/Bea/))
  fireEvent.click(checkbox(/Bea/))
  fireEvent.click(checkbox(/Cy/))
  // Dee's pick is not saved yet, and still survives.
  fireEvent.click(screen.getByRole("combobox", { name: /Dee/ }))
  // Base UI commits a pick on the full press, release and click.
  const canView = await screen.findByRole("option", { name: "Can view" })
  fireEvent.pointerDown(canView)
  fireEvent.pointerUp(canView)
  fireEvent.click(canView)
  fireEvent.click(checkbox(/Dee/))
  fireEvent.click(checkbox(/Dee/))
  fireEvent.click(screen.getByRole("button", { name: "Save" }))

  // Bea is back where she started, so she is not sent.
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
})

// jsdom does not submit on Enter, so check what stops a browser doing it:
// fireEvent returns false when the key's default action is cancelled.
test("Enter saves from the name field, but not from the members list", () => {
  renderDialog()
  const enter = (element: HTMLElement) =>
    fireEvent.keyDown(element, { key: "Enter" })

  expect(enter(screen.getByLabelText("Search members"))).toBe(false)
  expect(enter(checkbox(/Bea/))).toBe(false)
  expect(enter(screen.getByLabelText("Name"))).toBe(true)
})
