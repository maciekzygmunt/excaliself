import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest"
import { TooltipProvider } from "@/components/ui/tooltip"
import { currentUserQueryOptions } from "@/features/account/queries"
import { getCurrentUser } from "@/features/account/server"
import { type AdminUser, usersQueryOptions } from "@/features/admin/queries"
import {
  deleteUser,
  getAllUsers,
  getUserContentCounts,
  setUserRole,
} from "@/features/admin/server"
import { pendingPasswordResetsQueryOptions } from "@/features/password-resets/queries"
import {
  createPasswordReset,
  getPendingPasswordResets,
  revokePasswordReset,
} from "@/features/password-resets/server"
import {
  type AdminSpace,
  adminSpacesQueryOptions,
} from "@/features/spaces/admin-queries"
import { listSpaces, setSpaceMember } from "@/features/spaces/admin-server"
import { MembersSection } from "./MembersSection"

// The query modules import the server functions, which import the db — stub
// the server-function edge (the caches are seeded, so most are never called).
vi.mock("@/features/admin/server", () => ({
  getAllUsers: vi.fn(),
  setUserRole: vi.fn(),
  deleteUser: vi.fn(),
  getUserContentCounts: vi.fn(),
}))
vi.mock("@/features/account/server", () => ({
  getCurrentUser: vi.fn(),
  listActiveSessions: vi.fn(),
}))
vi.mock("@/features/password-resets/server", () => ({
  createPasswordReset: vi.fn(),
  getPendingPasswordResets: vi.fn(),
  revokePasswordReset: vi.fn(),
}))

vi.mock("@/features/spaces/admin-server", () => ({
  listSpaces: vi.fn(),
  setSpaceMember: vi.fn(),
}))

const { toastMock, navigateMock, invalidateMock } = vi.hoisted(() => ({
  toastMock: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
  navigateMock: vi.fn(),
  invalidateMock: vi.fn(),
}))
vi.mock("sonner", () => ({ toast: toastMock }))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, ...rest }: ComponentProps<"a"> & { to: string }) => (
    <a href={to} {...rest} />
  ),
  useNavigate: () => navigateMock,
  useRouter: () => ({ invalidate: invalidateMock }),
}))

// In join order, as the server sends them.
const members: AdminUser[] = [
  {
    id: "user-ada",
    email: "ada@example.com",
    name: "",
    image: null,
    role: "admin" as const,
    createdAt: new Date("2026-01-05T12:00:00Z"),
  },
  {
    id: "user-bea",
    email: "bea@example.com",
    name: "Bea",
    image: null,
    role: "user" as const,
    createdAt: new Date("2026-02-01T12:00:00Z"),
  },
  {
    id: "user-cy",
    email: "cy@example.com",
    name: "Cy",
    image: null,
    role: "user" as const,
    createdAt: new Date("2026-03-10T12:00:00Z"),
  },
]

// Bea edits in Design, Cy views in Team.
const spaces: AdminSpace[] = [
  {
    id: "team",
    name: null,
    icon: null,
    members: [{ userId: "user-cy", permission: "view" }],
    itemCount: 0,
  },
  {
    id: "design",
    name: "Design",
    icon: "palette",
    members: [{ userId: "user-bea", permission: "edit" }],
    itemCount: 0,
  },
]

// Same instance with Bea promoted, so ada is no longer the last admin.
const twoAdmins: AdminUser[] = members.map((member) =>
  member.id === "user-bea" ? { ...member, role: "admin" as const } : member,
)

// The viewer is ada, the admin browsing /settings/members.
const viewer = {
  id: "user-ada",
  email: "ada@example.com",
  name: "",
  role: "admin" as const,
  image: null,
  createdAt: new Date(0),
  hasPassword: true,
  sharedSpaces: [],
  inTeam: false,
}

const clipboardWriteText = vi.fn()

// Radix's popper positions the open tooltip with ResizeObserver, which jsdom
// doesn't implement; Radix Select additionally scrolls and pointer-captures.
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
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.hasPointerCapture = vi.fn().mockReturnValue(false)
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
})

beforeEach(() => {
  vi.mocked(setUserRole).mockReset().mockResolvedValue(undefined)
  vi.mocked(getAllUsers).mockReset()
  vi.mocked(listSpaces).mockReset().mockResolvedValue(spaces)
  vi.mocked(setSpaceMember).mockReset().mockResolvedValue(undefined)
  vi.mocked(deleteUser).mockReset()
  vi.mocked(getUserContentCounts).mockReset()
  vi.mocked(getCurrentUser).mockReset().mockResolvedValue(viewer)
  vi.mocked(createPasswordReset).mockReset()
  vi.mocked(revokePasswordReset).mockReset().mockResolvedValue(undefined)
  vi.mocked(getPendingPasswordResets).mockReset().mockResolvedValue([])
  clipboardWriteText.mockReset().mockResolvedValue(undefined)
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: clipboardWriteText },
    configurable: true,
  })
  navigateMock.mockReset().mockResolvedValue(undefined)
  invalidateMock.mockReset().mockResolvedValue(undefined)
  toastMock.error.mockReset()
  toastMock.success.mockReset()
})

// Auto-cleanup needs vitest globals, which this repo leaves off.
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function renderSection({
  seed = true,
  users = members,
  pendingResets = [] as { userId: string }[],
} = {}) {
  // retry: false so a mocked query rejection reaches error state promptly.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  if (seed) {
    queryClient.setQueryData(usersQueryOptions().queryKey, users)
    vi.mocked(getAllUsers).mockResolvedValue(users)
    queryClient.setQueryData(
      pendingPasswordResetsQueryOptions().queryKey,
      pendingResets,
    )
  }
  queryClient.setQueryData(currentUserQueryOptions().queryKey, viewer)
  queryClient.setQueryData(adminSpacesQueryOptions().queryKey, spaces)
  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <MembersSection />
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

const flush = () => act(async () => {})

const row = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`${name}@example`, "i") })
/** Opens the member's side panel. */
const openPanel = (name: string) => fireEvent.click(row(name))
const panelButton = (name: string) => screen.getByRole("button", { name })

const isPicked = (group: string, label: string) =>
  within(
    screen.getByRole("radiogroup", { name: group, hidden: true }),
  ).getByRole<HTMLInputElement>("radio", { name: label, hidden: true }).checked
const pick = (group: string, label: string) =>
  fireEvent.click(
    within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", {
      name: label,
    }),
  )
const shownRows = () =>
  screen
    .getAllByRole("listitem")
    .map((item) => /(ada|bea|cy)@/.exec(item.textContent ?? "")?.[1])

test("the header shows the member count", () => {
  renderSection()
  expect(screen.getByText("3 members")).not.toBeNull()
})

test("a single member is counted in the singular", () => {
  renderSection({ users: [members[1]] })
  expect(screen.getByText("1 member")).not.toBeNull()
})

test("each row shows the name, email, spaces, role and join date", () => {
  renderSection()

  // The first admin has no display name, so the email prefix stands in.
  expect(shownRows()).toEqual(["ada", "bea", "cy"])
  expect(row("ada").textContent).toContain("All spacesAdmin")
  expect(row("Bea").textContent).toContain("DesignMember")
  expect(row("Bea").textContent).toContain("Feb 1, 2026")
})

test("search and filters narrow the list together, and clear together", async () => {
  const pendingResets = [{ userId: "user-cy" }]
  vi.mocked(getPendingPasswordResets).mockResolvedValue(pendingResets)
  renderSection({ pendingResets })
  const filter = async (menu: string, option: string) => {
    const trigger = screen.getByRole("button", { name: menu })
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)
    fireEvent.click(await screen.findByRole("menuitem", { name: option }))
  }
  // Admins are in every space.
  await filter("Space", "Design")
  expect(shownRows()).toEqual(["ada", "bea"])
  await filter("Role", "Members")
  expect(shownRows()).toEqual(["bea"])
  expect(screen.getByText("1 of 3 members")).toBeTruthy()

  fireEvent.change(screen.getByLabelText("Search by name or email"), {
    target: { value: "zzz" },
  })
  fireEvent.click(
    screen.getByRole("button", { name: "Clear search and filters" }),
  )
  expect(shownRows()).toEqual(["ada", "bea", "cy"])

  await filter("Role", "Reset link pending")
  expect(shownRows()).toEqual(["cy"])
})

test("the panel changes access to one space at once", async () => {
  // A never-settling call proves the change shows before the server answers.
  vi.mocked(setSpaceMember).mockReturnValue(new Promise(() => {}))
  renderSection()
  openPanel("Bea")
  expect(isPicked("Access to Design", "Edit")).toBe(true)
  expect(isPicked("Access to Team", "None")).toBe(true)

  pick("Access to Team", "View")
  await waitFor(() => expect(isPicked("Access to Team", "View")).toBe(true))
  expect(screen.getByText("2 of 2")).toBeTruthy()
  await waitFor(() =>
    expect(vi.mocked(setSpaceMember).mock.calls[0]?.[0]).toEqual({
      data: { spaceId: "team", userId: "user-bea", permission: "view" },
    }),
  )
})

test("a refused access change goes back to what the server has", async () => {
  vi.mocked(setSpaceMember).mockRejectedValue(new Error("boom"))
  renderSection()
  openPanel("Bea")
  pick("Access to Design", "None")

  await waitFor(() =>
    expect(toastMock.error).toHaveBeenCalledWith("Couldn't change access"),
  )
  await waitFor(() => expect(isPicked("Access to Design", "Edit")).toBe(true))
})

test("your own panel offers no reset or delete", () => {
  renderSection()
  openPanel("ada")
  expect(screen.queryByRole("button", { name: "Reset password" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Delete user" })).toBeNull()
})

test("Reset password generates a link, copies it, and confirms with a toast", async () => {
  vi.mocked(createPasswordReset).mockResolvedValue({ token: "tok-xyz" })
  renderSection()

  openPanel("Bea")
  fireEvent.click(panelButton("Reset password"))

  await waitFor(() => {
    expect(createPasswordReset).toHaveBeenCalledWith({
      data: { userId: "user-bea" },
    })
  })
  await waitFor(() => {
    expect(clipboardWriteText).toHaveBeenCalledWith(
      `${window.location.origin}/reset-password?token=tok-xyz`,
    )
  })
  await waitFor(() => expect(toastMock.success).toHaveBeenCalled())
})

test("admins can be reset too — another admin's row offers Reset password", async () => {
  vi.mocked(createPasswordReset).mockResolvedValue({ token: "tok-adm" })
  renderSection({ users: twoAdmins })

  // Bea is an admin here; her row still carries the reset action.
  openPanel("Bea")
  fireEvent.click(panelButton("Reset password"))

  await waitFor(() => {
    expect(createPasswordReset).toHaveBeenCalledWith({
      data: { userId: "user-bea" },
    })
  })
})

test("a pending reset shows a row hint with a revoke action", async () => {
  renderSection({ pendingResets: [{ userId: "user-bea" }] })

  // Only Bea's row hints at the outstanding link.
  expect(screen.getAllByText("Reset link pending")).toHaveLength(1)
  openPanel("Bea")

  fireEvent.click(screen.getByRole("button", { name: "Revoke" }))
  await waitFor(() => {
    expect(revokePasswordReset).toHaveBeenCalledWith(
      { data: { userId: "user-bea" } },
      // react-query passes its mutation context as a second argument.
      expect.anything(),
    )
  })
})

test("without a pending reset there is no hint or revoke", () => {
  renderSection()
  openPanel("Bea")
  expect(screen.queryByText("Reset link pending")).toBeNull()
  expect(screen.queryByRole("button", { name: "Revoke" })).toBeNull()
})

test("Delete user opens the tier-3 dialog with live content counts and an email challenge", async () => {
  vi.mocked(getUserContentCounts).mockResolvedValue({
    drawings: 3,
    folders: 1,
    teamDrawings: 0,
  })
  renderSection()

  openPanel("Bea")
  fireEvent.click(panelButton("Delete user"))
  await flush()

  expect(getUserContentCounts).toHaveBeenCalledWith({ data: "user-bea" })
  // With no Team drawings the copy names only what is destroyed.
  expect(
    await screen.findByText(
      "This will delete Bea's account and permanently delete their 3 drawings and 1 folder. This can't be undone.",
    ),
  ).toBeTruthy()

  // Armed only by typing the exact email.
  const confirm = () =>
    screen.getByRole("button", { name: "Delete user" }) as HTMLButtonElement
  expect(confirm().disabled).toBe(true)
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "bea@example" },
  })
  expect(confirm().disabled).toBe(true)
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "bea@example.com" },
  })
  expect(confirm().disabled).toBe(false)
})

test("the delete confirm counts only Bea's Private items and says their Team drawings stay", async () => {
  vi.mocked(getUserContentCounts).mockResolvedValue({
    drawings: 3,
    folders: 1,
    teamDrawings: 2,
  })
  renderSection()

  openPanel("Bea")
  fireEvent.click(panelButton("Delete user"))

  expect(
    await screen.findByText(
      "This will delete Bea's account and permanently delete their 3 drawings and 1 folder. This can't be undone. Their 2 Team drawings stay with the team.",
    ),
  ).toBeTruthy()
})

test("with only Team work the delete confirm says nothing private is destroyed", async () => {
  vi.mocked(getUserContentCounts).mockResolvedValue({
    drawings: 0,
    folders: 0,
    teamDrawings: 1,
  })
  renderSection()

  openPanel("Bea")
  fireEvent.click(panelButton("Delete user"))

  expect(
    await screen.findByText(
      "This will delete Bea's account. They have no private drawings or folders. This can't be undone. Their 1 Team drawing stays with the team.",
    ),
  ).toBeTruthy()
})

test("a failed counts fetch explains itself and keeps confirm gated", async () => {
  vi.mocked(getUserContentCounts).mockRejectedValue(new Error("boom"))
  renderSection()

  openPanel("Bea")
  fireEvent.click(panelButton("Delete user"))

  expect(
    await screen.findByText(/Couldn't load Bea's content counts/),
  ).toBeTruthy()
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "bea@example.com" },
  })
  expect(
    (screen.getByRole("button", { name: "Delete user" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true)
})

test("the confirm stays gated while the counts are still loading", async () => {
  vi.mocked(getUserContentCounts).mockReturnValue(new Promise(() => {}))
  renderSection()

  openPanel("Bea")
  fireEvent.click(panelButton("Delete user"))
  await flush()

  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "bea@example.com" },
  })
  expect(
    (screen.getByRole("button", { name: "Delete user" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true)
})

test("confirming deletes the user and the refreshed list drops them", async () => {
  vi.mocked(getUserContentCounts).mockResolvedValue({
    drawings: 0,
    folders: 0,
    teamDrawings: 0,
  })
  vi.mocked(deleteUser).mockResolvedValue(undefined)
  renderSection()
  // Installed after renderSection (which pins getAllUsers to the seed list):
  // the list server fn mirrors reality — Bea is gone only once the delete
  // has landed — so the success invalidation's refetch drops her row.
  vi.mocked(getAllUsers).mockImplementation(async () =>
    vi.mocked(deleteUser).mock.calls.length > 0
      ? members.filter((member) => member.id !== "user-bea")
      : members,
  )

  openPanel("Bea")
  fireEvent.click(panelButton("Delete user"))
  await flush()
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "bea@example.com" },
  })
  const confirm = screen.getByRole<HTMLButtonElement>("button", {
    name: "Delete user",
  })
  await waitFor(() => expect(confirm.disabled).toBe(false))
  fireEvent.click(confirm)
  await flush()

  expect(deleteUser).toHaveBeenCalledWith({ data: "user-bea" })
  await waitFor(() => expect(screen.queryByText("bea@example.com")).toBeNull())
  expect(screen.queryByRole("alertdialog")).toBeNull()
})

const roleOf = (name: string) =>
  isPicked(`Role for ${name}`, "Admin") ? "Admin" : "Member"
const chooseRole = (name: string, label: string) => {
  openPanel(name)
  pick(`Role for ${name}`, label)
}

test("the sole admin can't be demoted, and the panel says why", () => {
  renderSection()
  chooseRole("ada", "Member")
  expect(roleOf("ada")).toBe("Admin")
  expect(screen.getByText("The last admin can't be demoted.")).toBeTruthy()
  expect(setUserRole).not.toHaveBeenCalled()
})

test("a role change applies optimistically", async () => {
  vi.mocked(setUserRole).mockReturnValue(new Promise(() => {}))
  renderSection({ users: twoAdmins })
  chooseRole("Bea", "Member")
  await waitFor(() => expect(roleOf("Bea")).toBe("Member"))
  // react-query passes a context object as a second argument.
  await waitFor(() =>
    expect(vi.mocked(setUserRole).mock.calls[0]?.[0]).toEqual({
      data: { userId: "user-bea", role: "user" },
    }),
  )
})

test("a rejected role change rolls back with an error toast", async () => {
  vi.mocked(setUserRole).mockRejectedValue(new Error("boom"))
  renderSection()
  chooseRole("Bea", "Admin")

  await waitFor(() =>
    expect(toastMock.error).toHaveBeenCalledWith("Couldn't change role"),
  )
  await waitFor(() => expect(roleOf("Bea")).toBe("Member"))
})

test("demoting yourself asks for confirmation before anything is sent", async () => {
  renderSection({ users: twoAdmins })
  chooseRole("ada", "Member")

  expect(screen.getByText("Leave the admin role?")).not.toBeNull()
  expect(roleOf("ada")).toBe("Admin")
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
  await waitFor(() =>
    expect(screen.queryByText("Leave the admin role?")).toBeNull(),
  )
  expect(setUserRole).not.toHaveBeenCalled()
})

test("confirming a self-demote applies it and leaves the admin area", async () => {
  renderSection({ users: twoAdmins })
  chooseRole("ada", "Member")
  fireEvent.click(screen.getByRole("button", { name: "Demote me" }))

  await waitFor(() =>
    expect(setUserRole).toHaveBeenCalledWith({
      data: { userId: "user-ada", role: "user" },
    }),
  )
  // The members page is admin-only, so a confirmed self-demote lands on the
  // Account page and re-runs the loaders that gate the admin chrome.
  await waitFor(() =>
    expect(navigateMock).toHaveBeenCalledWith({ to: "/settings" }),
  )
  await waitFor(() => expect(invalidateMock).toHaveBeenCalled())
})

test("a failed self-demote keeps the dialog open with an error toast", async () => {
  vi.mocked(setUserRole).mockRejectedValue(new Error("boom"))
  renderSection({ users: twoAdmins })
  chooseRole("ada", "Member")
  fireEvent.click(screen.getByRole("button", { name: "Demote me" }))

  await waitFor(() =>
    expect(toastMock.error).toHaveBeenCalledWith("Couldn't change role"),
  )
  expect(screen.getByText("Leave the admin role?")).not.toBeNull()
  expect(navigateMock).not.toHaveBeenCalled()
})

test("the skeleton appears only after the grace period", () => {
  vi.useFakeTimers()
  vi.mocked(getAllUsers).mockReturnValue(new Promise(() => {}))
  const { container } = renderSection({ seed: false })

  // Within the grace period nothing renders — no skeleton flash.
  expect(container.querySelector("[data-slot='skeleton']")).toBeNull()

  act(() => vi.advanceTimersByTime(150))
  expect(container.querySelector("[data-slot='skeleton']")).not.toBeNull()
})
