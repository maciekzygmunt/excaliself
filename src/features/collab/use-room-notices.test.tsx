import { cleanup, renderHook } from "@testing-library/react"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import type { ConnectionStatus } from "./use-room"
import { useRoomNotices } from "./use-room-notices"

vi.mock("sonner", () => ({
  toast: { error: vi.fn(() => "notice"), dismiss: vi.fn() },
}))

const signIn = vi.fn()

function notice(
  connectionStatus: ConnectionStatus,
  { unsaved = false, canEdit = true, lostSession = false } = {},
) {
  const room = (status: ConnectionStatus) => ({
    connectionStatus: status,
    canEdit,
    lostSession,
    unsaved,
    isUnsaved: () => unsaved,
  })
  const { rerender } = renderHook(
    (status: ConnectionStatus) => useRoomNotices(room(status), signIn),
    { initialProps: connectionStatus },
  )
  const [title, options] = vi.mocked(toast.error).mock.calls.at(0) ?? []
  return { title, action: options?.action, rerender }
}

beforeEach(() => {
  vi.clearAllMocks()
})
afterEach(cleanup)

test("signed out with unsaved edits: says so, and leaves only when asked", () => {
  const { title, action } = notice("signed-out", { unsaved: true })
  expect(title).toBe("You were signed out")
  expect(signIn).not.toHaveBeenCalled()

  ;(action as unknown as { onClick: () => void }).onClick()
  expect(signIn).toHaveBeenCalledTimes(1)
})

test("signed out with nothing unsaved goes to sign in at once", () => {
  expect(notice("signed-out").title).toBeUndefined()
  expect(signIn).toHaveBeenCalledTimes(1)
})

test("a full drawing says so until a seat is free", () => {
  const { title, rerender } = notice("full")
  expect(title).toBe("This drawing has too many people in it right now")
  expect(toast.dismiss).not.toHaveBeenCalled()
  rerender("connected")
  expect(toast.dismiss).toHaveBeenCalledWith("notice")
})

test("view only says so just when edits were refused", () => {
  expect(notice("connected", { canEdit: false }).title).toBeUndefined()
  expect(notice("connected", { canEdit: false, unsaved: true }).title).toBe(
    "You can only view this drawing now",
  )
})

test("signed out, but let back in as a guest who can only view", () => {
  const refused = { canEdit: false, unsaved: true, lostSession: true }
  expect(notice("connected", refused).title).toBe("You were signed out")
  expect(signIn).not.toHaveBeenCalled()
})

test("reconnecting with unsaved edits shows no notice", () => {
  expect(notice("reconnecting", { unsaved: true }).title).toBeUndefined()
})
