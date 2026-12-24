import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react"
import { Toaster } from "sonner"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { pendingInvitesQueryOptions } from "@/features/invites/queries"
import { deleteInvite } from "@/features/invites/server"
import { adminSpacesQueryOptions } from "@/features/spaces/admin-queries"
import { InvitesSection } from "./InvitesSection"

// The query module imports the server functions, which import the db — stub
// the server-function edge (the cache is seeded, so they are never called).
// Space labels read the shared spaces off the current user.
vi.mock("@/features/account/server", () => ({ getCurrentUser: vi.fn() }))
vi.mock("@/features/invites/server", () => ({
  createInvite: vi.fn(),
  deleteInvite: vi.fn(),
  getPendingInvites: vi.fn(),
}))
vi.mock("@/features/spaces/admin-server", () => ({ listSpaces: vi.fn() }))

const invites = ["aaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbb"].map(
  (token, index) => ({
    id: `invite-${index}`,
    token,
    invitedBy: "admin",
    usedBy: null,
    usedAt: null,
    spaceIds: index === 1 ? ["acme"] : null,
    permission: index === 1 ? ("view" as const) : ("edit" as const),
    expiresAt: new Date("2099-01-01"),
    createdAt: new Date("2026-01-01"),
  }),
)

beforeEach(() => {
  vi.useFakeTimers()
  Object.assign(navigator, {
    clipboard: { writeText: vi.fn().mockResolvedValue(undefined) },
  })
})

// Auto-cleanup needs vitest globals, which this repo leaves off.
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function renderSection() {
  const queryClient = new QueryClient()
  queryClient.setQueryData(pendingInvitesQueryOptions().queryKey, invites)
  queryClient.setQueryData(adminSpacesQueryOptions().queryKey, [
    { id: "team", name: null, icon: null, members: [], itemCount: 0 },
    { id: "acme", name: "Acme", icon: null, members: [], itemCount: 0 },
  ])
  render(
    <QueryClientProvider client={queryClient}>
      <InvitesSection />
      <Toaster />
    </QueryClientProvider>,
  )
}

function row(token: string) {
  const rowElement = screen
    .getByText(`${token.slice(0, 20)}...`)
    .closest(".group")
  if (!(rowElement instanceof HTMLElement)) throw new Error("row not found")
  return rowElement
}

async function clickCopy(token: string) {
  await act(async () => {
    fireEvent.click(within(row(token)).getByRole("button", { name: /copy/i }))
  })
}

test("clicking copy swaps to a check that animates in", async () => {
  renderSection()
  await clickCopy(invites[0].token)
  const check = row(invites[0].token).querySelector(".lucide-check")
  expect(check).not.toBeNull()
  expect(check?.classList).toContain("animate-in")
  expect(check?.classList).toContain("zoom-in-50")
})

test("the check reverts to the copy icon after 2s", async () => {
  renderSection()
  await clickCopy(invites[0].token)
  act(() => vi.advanceTimersByTime(2000))
  expect(row(invites[0].token).querySelector(".lucide-check")).toBeNull()
  expect(row(invites[0].token).querySelector(".lucide-copy")).not.toBeNull()
})

test("copying a second invite moves the check and keeps it a full 2s", async () => {
  renderSection()
  await clickCopy(invites[0].token)
  act(() => vi.advanceTimersByTime(1500))
  await clickCopy(invites[1].token)

  // The check moves to the second row immediately.
  expect(row(invites[0].token).querySelector(".lucide-check")).toBeNull()
  expect(row(invites[1].token).querySelector(".lucide-check")).not.toBeNull()

  // The first copy's timer must not clear the second copy's check early.
  act(() => vi.advanceTimersByTime(1000))
  expect(row(invites[1].token).querySelector(".lucide-check")).not.toBeNull()

  act(() => vi.advanceTimersByTime(1000))
  expect(row(invites[1].token).querySelector(".lucide-check")).toBeNull()
})

test("the destructive action is labeled Revoke and revokes that invite", async () => {
  renderSection()
  const revoke = within(row(invites[1].token)).getByRole("button", {
    name: /revoke/i,
  })
  fireEvent.click(revoke)
  // The mutation invokes its mutationFn on a microtask — flush it.
  await act(async () => {})
  expect(vi.mocked(deleteInvite)).toHaveBeenCalledWith(
    { data: invites[1].id },
    expect.anything(),
  )
})

test("a failed revoke says so, and Try again revokes the same invite", async () => {
  vi.mocked(deleteInvite).mockClear().mockRejectedValueOnce(new Error("boom"))
  renderSection()
  fireEvent.click(
    within(row(invites[1].token)).getByRole("button", { name: /revoke/i }),
  )
  // Sonner shows its toasts on a timer.
  await act(() => vi.advanceTimersByTimeAsync(1))
  expect(screen.getByText("Couldn't revoke invite link")).toBeDefined()

  fireEvent.click(screen.getByRole("button", { name: "Try again" }))
  await act(async () => {})
  expect(vi.mocked(deleteInvite).mock.calls.map(([call]) => call)).toEqual([
    { data: invites[1].id },
    { data: invites[1].id },
  ])
})

test("copy is labeled as the resend affordance", () => {
  renderSection()
  // Copy doubles as resend — one labeled Copy action per pending row.
  expect(screen.getAllByRole("button", { name: /copy/i })).toHaveLength(2)
  expect(screen.queryByRole("button", { name: /resend/i })).toBeNull()
})

test("an invite that names a space says which one the new member joins, and if they can only view", () => {
  renderSection()
  expect(within(row(invites[0].token)).queryByText(/Joins|Can view/)).toBeNull()
  expect(
    within(row(invites[1].token)).getByText(/Joins Acme · Can view/),
  ).toBeDefined()
})
