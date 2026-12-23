import { afterEach, expect, test, vi } from "vitest"
import { noteUse } from "./last-used"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test("parallel uses of a credential write once a minute, and don't wait", () => {
  vi.useFakeTimers()
  const write = vi.fn(() => new Promise(() => {}))
  for (let i = 0; i < 5; i++) noteUse("parallel", null, write)
  expect(write).toHaveBeenCalledTimes(1)
  vi.advanceTimersByTime(60_001)
  noteUse("parallel", null, write)
  expect(write).toHaveBeenCalledTimes(2)
  // Another process may have written it since.
  noteUse("elsewhere", new Date(), write)
  expect(write).toHaveBeenCalledTimes(2)
})

test("a failed write is tried again on the next use", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const write = vi.fn(() => Promise.reject(new Error("db down")))
  noteUse("failing", null, write)
  await vi.waitFor(() => expect(console.error).toHaveBeenCalled())
  noteUse("failing", null, write)
  expect(write).toHaveBeenCalledTimes(2)
})

test("a write that fails late doesn't undo a newer one", async () => {
  vi.useFakeTimers()
  vi.spyOn(console, "error").mockImplementation(() => {})
  let fail = (_: Error) => {}
  noteUse(
    "late",
    null,
    () =>
      new Promise((_, reject) => {
        fail = reject
      }),
  )
  vi.advanceTimersByTime(60_001)
  const write = vi.fn(async () => {})
  noteUse("late", null, write)
  fail(new Error("timed out"))
  await vi.waitFor(() => expect(console.error).toHaveBeenCalled())
  noteUse("late", null, write)
  expect(write).toHaveBeenCalledTimes(1)
})
