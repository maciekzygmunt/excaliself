import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query"
import { act, render } from "@testing-library/react"
import { type ReactNode, useState } from "react"
import { afterEach, expect, test, vi } from "vitest"
import {
  type SaveOutcome,
  type SaveStatusStore,
  useAutoSave,
  useSaveStatus,
} from "./use-auto-save"

afterEach(() => onlineManager.setOnline(true))

function Wrapper({ children }: { children: ReactNode }) {
  const [client] = useState(() => new QueryClient())
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

function Harness({
  onSave,
  onChangeRef,
  flushRef,
  isUnsavedRef,
  savedRef,
  failedRef,
  rendersRef,
  onError,
  paused = false,
  skipInitialChange = false,
  canReplace,
}: {
  /** Anything but "skipped" counts as "saved". */
  onSave: (payload: string) => Promise<unknown>
  onChangeRef: { current: ((data: string) => void) | null }
  flushRef?: {
    current: ((options?: { resend?: boolean }) => Promise<void>) | null
  }
  isUnsavedRef?: { current: (() => boolean) | null }
  savedRef?: { current: boolean }
  failedRef?: { current: boolean }
  /** Counts the host's renders. */
  rendersRef?: { current: number }
  onError?: (error: unknown, repeated: boolean) => void
  paused?: boolean
  skipInitialChange?: boolean
  canReplace?: (first: string, next: string) => boolean
}) {
  const { handleChange, flush, isUnsaved, status } = useAutoSave<
    string,
    string
  >({
    toPayload: (d) => d,
    getSignature: (p) => p,
    onSave: async (payload) =>
      (await onSave(payload)) === "skipped" ? "skipped" : "saved",
    onError,
    paused,
    skipInitialChange,
    canReplace,
    scopeId: "drawing",
  })
  onChangeRef.current = handleChange
  if (flushRef) flushRef.current = flush
  if (isUnsavedRef) isUnsavedRef.current = isUnsaved
  if (rendersRef) rendersRef.current++
  return <Status status={status} savedRef={savedRef} failedRef={failedRef} />
}

function Status({
  status,
  savedRef,
  failedRef,
}: {
  status: SaveStatusStore
  savedRef?: { current: boolean }
  failedRef?: { current: boolean }
}) {
  const { saved, failed } = useSaveStatus(status)
  if (failedRef) failedRef.current = failed
  if (savedRef) savedRef.current = saved
  return null
}

// Regression: unmounting inside the debounce window used to lose the pending
// edit — useDebounceCallback's own cleanup cancelled it before the flush ran.
test("pending edit is flushed to onSave on unmount", async () => {
  vi.useFakeTimers()
  const onSave = vi.fn(() => Promise.resolve())
  const onChangeRef = { current: null as ((data: string) => void) | null }

  const { unmount } = render(
    <Harness onSave={onSave} onChangeRef={onChangeRef} />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("edited-scene"))
  act(() => vi.advanceTimersByTime(100))
  await act(async () => {
    unmount()
  })

  expect(onSave).toHaveBeenCalledTimes(1)
  expect(onSave).toHaveBeenCalledWith("edited-scene")
  vi.useRealTimers()
})

test("debounced edit saves after the delay while mounted", async () => {
  vi.useFakeTimers()
  const onSave = vi.fn(() => Promise.resolve())
  const onChangeRef = { current: null as ((data: string) => void) | null }

  render(<Harness onSave={onSave} onChangeRef={onChangeRef} />, {
    wrapper: Wrapper,
  })

  act(() => onChangeRef.current?.("edit-1"))
  act(() => onChangeRef.current?.("edit-2"))
  await act(async () => {
    vi.advanceTimersByTime(300)
  })

  expect(onSave).toHaveBeenCalledTimes(1)
  expect(onSave).toHaveBeenCalledWith("edit-2")
  vi.useRealTimers()
})

// Regression: reverting to the last-saved state while a newer save was in
// flight used to be skipped by the signature dedup — the in-flight save
// committed the newer state and the revert was never persisted.
test("state changed while a save was in flight is saved after it settles", async () => {
  vi.useFakeTimers()
  const resolvers: Array<() => void> = []
  const onSave = vi.fn(
    () => new Promise<void>((resolve) => resolvers.push(resolve)),
  )
  const onChangeRef = { current: null as ((data: string) => void) | null }

  render(<Harness onSave={onSave} onChangeRef={onChangeRef} />, {
    wrapper: Wrapper,
  })

  // Commit "base" so the dedup signature points at it.
  act(() => onChangeRef.current?.("base"))
  await act(async () => {
    vi.advanceTimersByTime(300)
  })
  expect(onSave).toHaveBeenCalledTimes(1)
  await act(async () => {
    resolvers[0]?.()
  })

  // Edit to "newer"; its save starts and stays in flight.
  act(() => onChangeRef.current?.("newer"))
  await act(async () => {
    vi.advanceTimersByTime(300)
  })
  expect(onSave).toHaveBeenCalledTimes(2)

  // Undo back to "base" while "newer" is in flight.
  act(() => onChangeRef.current?.("base"))
  await act(async () => {
    vi.advanceTimersByTime(300)
  })
  expect(onSave).toHaveBeenCalledTimes(2)

  // Once "newer" commits, "base" must be saved over it.
  await act(async () => {
    resolvers[1]?.()
  })
  expect(onSave).toHaveBeenCalledTimes(3)
  expect(onSave).toHaveBeenLastCalledWith("base")
  vi.useRealTimers()
})

test("a state changed mid-save is still saved after an unmount", async () => {
  vi.useFakeTimers()
  const resolvers: Array<() => void> = []
  const onSave = vi.fn(
    () => new Promise<void>((resolve) => resolvers.push(resolve)),
  )
  const onChangeRef = { current: null as ((data: string) => void) | null }

  const { unmount } = render(
    <Harness onSave={onSave} onChangeRef={onChangeRef} />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("base"))
  await act(async () => {
    vi.advanceTimersByTime(300)
  })
  await act(async () => {
    resolvers[0]?.()
  })

  // "newer" save starts and stays in flight; the user undoes back to "base"
  // and navigates away before the save settles.
  act(() => onChangeRef.current?.("newer"))
  await act(async () => {
    vi.advanceTimersByTime(300)
  })
  act(() => onChangeRef.current?.("base"))
  await act(async () => {
    vi.advanceTimersByTime(300)
  })
  expect(onSave).toHaveBeenCalledTimes(2)
  await act(async () => {
    unmount()
  })

  // When "newer" commits after unmount, "base" must still be saved.
  await act(async () => {
    resolvers[1]?.()
  })
  expect(onSave).toHaveBeenCalledTimes(3)
  expect(onSave).toHaveBeenLastCalledWith("base")
  vi.useRealTimers()
})

// Regression: while paused (corrupt-scene hold), edits were dropped entirely
// and the first post-pause change was eaten by skipInitialChange.
test("edits recorded while paused are saved once the pause lifts", async () => {
  vi.useFakeTimers()
  const onSave = vi.fn(() => Promise.resolve())
  const onChangeRef = { current: null as ((data: string) => void) | null }

  const { rerender } = render(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      paused
      skipInitialChange
    />,
    { wrapper: Wrapper },
  )

  // First change is the as-loaded state (fingerprinted, never saved); the
  // second is a user edit made while still paused.
  act(() => onChangeRef.current?.("as-loaded"))
  act(() => onChangeRef.current?.("drawn-while-paused"))
  await act(async () => {
    vi.advanceTimersByTime(1000)
  })
  expect(onSave).not.toHaveBeenCalled()

  rerender(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      paused={false}
      skipInitialChange
    />,
  )
  await act(async () => {
    vi.advanceTimersByTime(300)
  })
  expect(onSave).toHaveBeenCalledTimes(1)
  expect(onSave).toHaveBeenCalledWith("drawn-while-paused")
  vi.useRealTimers()
})

test("unpausing without edits does not save the as-loaded state", async () => {
  vi.useFakeTimers()
  const onSave = vi.fn(() => Promise.resolve())
  const onChangeRef = { current: null as ((data: string) => void) | null }

  const { rerender } = render(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      paused
      skipInitialChange
    />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("as-loaded"))
  rerender(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      paused={false}
      skipInitialChange
    />,
  )
  await act(async () => {
    vi.advanceTimersByTime(1000)
  })
  expect(onSave).not.toHaveBeenCalled()
  vi.useRealTimers()
})

// --- the share-time handoff (canvas sharing spec §5.5) -------------------

test("flush commits a debounced edit without waiting out the delay", async () => {
  const onSave = vi.fn(() => Promise.resolve())
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }

  render(
    <Harness onSave={onSave} onChangeRef={onChangeRef} flushRef={flushRef} />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("drawn-just-before-sharing"))
  await act(async () => {
    await flushRef.current?.()
  })

  expect(onSave).toHaveBeenCalledTimes(1)
  expect(onSave).toHaveBeenCalledWith("drawn-just-before-sharing")
})

test("flush resolves only once the write has landed", async () => {
  const resolvers: Array<() => void> = []
  const onSave = vi.fn(
    () => new Promise<void>((resolve) => resolvers.push(resolve)),
  )
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }

  render(
    <Harness onSave={onSave} onChangeRef={onChangeRef} flushRef={flushRef} />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("edit"))
  let settled = false
  await act(async () => {
    void flushRef.current?.().then(() => {
      settled = true
    })
  })
  // The share row must not be created while this is still in the air.
  expect(onSave).toHaveBeenCalledTimes(1)
  expect(settled).toBe(false)

  await act(async () => {
    resolvers[0]?.()
  })
  expect(settled).toBe(true)
})

test("flush with nothing outstanding resolves immediately", async () => {
  const onSave = vi.fn(() => Promise.resolve())
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }

  render(
    <Harness onSave={onSave} onChangeRef={onChangeRef} flushRef={flushRef} />,
    { wrapper: Wrapper },
  )

  await act(async () => {
    await flushRef.current?.()
  })

  expect(onSave).not.toHaveBeenCalled()
})

// A write the server accepted but did not store (a drawing that moved to the
// collab socket, canvas sharing spec §5.5) must not read as a save — and must
// not become the signature the dedup compares against, or the state would be
// skipped once writing is possible again.
test("a write that stored nothing neither claims Saved nor counts as committed", async () => {
  const onSave = vi.fn(async (): Promise<SaveOutcome> => "skipped")
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const savedRef = { current: false }
  const flushRef = { current: null as (() => Promise<void>) | null }

  render(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      savedRef={savedRef}
    />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("refused"))
  await act(async () => {
    await flushRef.current?.()
  })
  expect(onSave).toHaveBeenCalledTimes(1)
  expect(savedRef.current).toBe(false)

  // Writing works again; the same state must go out rather than be deduped.
  onSave.mockImplementation(async () => "saved")
  act(() => onChangeRef.current?.("refused"))
  await act(async () => {
    await flushRef.current?.()
  })
  expect(onSave).toHaveBeenCalledTimes(2)
  expect(onSave).toHaveBeenLastCalledWith("refused")
  expect(savedRef.current).toBe(true)
})

test("a save re-renders its indicator, not the canvas that hosts it", async () => {
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }
  const savedRef = { current: false }
  const rendersRef = { current: 0 }
  render(
    <Harness
      onSave={() => Promise.resolve()}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      savedRef={savedRef}
      rendersRef={rendersRef}
    />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("edit"))
  await act(async () => {
    await flushRef.current?.()
  })
  expect(savedRef.current).toBe(true)
  expect(rendersRef.current).toBe(1)
})

// Regression: flush() swallowed the rejection, so a handoff proceeded on a
// save that never landed — the Room would then load the drawing from stale
// data, and scene-level state and files are not something the socket carries.
test("flush rejects when the write failed, so a handoff can stop", async () => {
  const onSave = vi.fn(() => Promise.reject(new Error("network down")))
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }

  render(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      onError={() => {}}
    />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("edit"))
  await act(async () => {
    await expect(flushRef.current?.()).rejects.toThrow("network down")
  })
})

test("flush retries a failed save instead of rethrowing the old failure", async () => {
  const onSave = vi.fn(async (_payload: string): Promise<SaveOutcome> => {
    throw new Error("network down")
  })
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }

  render(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      onError={() => {}}
    />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("edit"))
  await act(async () => {
    await expect(flushRef.current?.()).rejects.toThrow("network down")
  })

  onSave.mockImplementation(async () => "saved")
  await act(async () => {
    await flushRef.current?.()
  })
  expect(onSave).toHaveBeenCalledTimes(2)
  expect(onSave).toHaveBeenLastCalledWith("edit")
})

test("flush with resend saves a state that matches the last save", async () => {
  const onSave = vi.fn(() => Promise.resolve())
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = {
    current: null as ((options?: { resend?: boolean }) => Promise<void>) | null,
  }

  render(
    <Harness onSave={onSave} onChangeRef={onChangeRef} flushRef={flushRef} />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("scene"))
  await act(async () => {
    await flushRef.current?.()
  })
  await act(async () => {
    await flushRef.current?.()
  })
  expect(onSave).toHaveBeenCalledTimes(1)

  await act(async () => {
    await flushRef.current?.({ resend: true })
  })
  expect(onSave).toHaveBeenCalledTimes(2)
  expect(onSave).toHaveBeenLastCalledWith("scene")
})

// A failed request may still have landed, so undoing back to the last saved
// scene proves nothing: it has to be sent again.
test("after a failed save nothing counts as saved until one gets through", async () => {
  const onSave = vi.fn(async (_payload: string): Promise<SaveOutcome> => {
    return "saved"
  })
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }
  const isUnsavedRef = { current: null as (() => boolean) | null }
  render(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      isUnsavedRef={isUnsavedRef}
    />,
    { wrapper: Wrapper },
  )

  act(() => onChangeRef.current?.("base"))
  expect(isUnsavedRef.current?.()).toBe(true)
  await act(async () => flushRef.current?.())
  expect(isUnsavedRef.current?.()).toBe(false)

  onSave.mockRejectedValueOnce(new Error("network down"))
  act(() => onChangeRef.current?.("edit"))
  await act(async () => {
    await expect(flushRef.current?.()).rejects.toThrow("network down")
  })
  act(() => onChangeRef.current?.("base"))
  expect(isUnsavedRef.current?.()).toBe(true)

  await act(async () => flushRef.current?.())
  expect(onSave).toHaveBeenLastCalledWith("base")
  expect(isUnsavedRef.current?.()).toBe(false)
})

test("a failure shows until a save gets through, without re-rendering the canvas", async () => {
  const onSave = vi.fn(async () => {})
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }
  const failedRef = { current: false }
  const rendersRef = { current: 0 }
  render(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      failedRef={failedRef}
      rendersRef={rendersRef}
    />,
    { wrapper: Wrapper },
  )

  onSave.mockRejectedValueOnce(new Error("network down"))
  act(() => onChangeRef.current?.("edit"))
  await act(async () => {
    await expect(flushRef.current?.()).rejects.toThrow("network down")
  })
  expect(failedRef.current).toBe(true)

  await act(async () => flushRef.current?.())
  expect(failedRef.current).toBe(false)
  expect(rendersRef.current).toBe(1)
})

test("onError tells the start of a failure from its retries", async () => {
  const onSave = vi.fn(async (): Promise<void> => {
    throw new Error("network down")
  })
  const onError = vi.fn()
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }
  render(
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      onError={onError}
    />,
    { wrapper: Wrapper },
  )
  const save = () => act(async () => flushRef.current?.().catch(() => {}))

  act(() => onChangeRef.current?.("edit"))
  await save()
  await save()
  onSave.mockImplementationOnce(async () => {})
  await save()
  act(() => onChangeRef.current?.("another edit"))
  await save()
  expect(onError.mock.calls.map(([, repeated]) => repeated)).toEqual([
    false,
    true,
    false,
  ])
})

// Live, the Room saves: a solo save that fails late is no longer news.
test("a pause clears a failure, also one that comes in later", async () => {
  let fail = () => {}
  const onSave = () =>
    new Promise((_, reject) => {
      fail = () => reject(new Error("network down"))
    })
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }
  const failedRef = { current: false }
  const ui = (paused: boolean) => (
    <Harness
      onSave={onSave}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      failedRef={failedRef}
      paused={paused}
    />
  )
  const { rerender } = render(ui(false), { wrapper: Wrapper })
  const save = () => {
    void flushRef.current?.().catch(() => {})
  }

  act(() => onChangeRef.current?.("edit"))
  await act(async () => save())
  await act(async () => fail())
  expect(failedRef.current).toBe(true)
  await act(async () => save())
  rerender(ui(true))
  expect(failedRef.current).toBe(false)
  await act(async () => fail())
  expect(failedRef.current).toBe(false)
})

/** A mounted hook whose saves settle by hand. `edit` skips the debounce. */
function renderManualSaves() {
  const saves: Array<{
    payload: string
    settle: (outcome: SaveOutcome | Error) => Promise<void>
  }> = []
  const onSave = (payload: string) =>
    new Promise((resolve, reject) => {
      saves.push({
        payload,
        settle: (outcome) =>
          act(async () =>
            outcome instanceof Error ? reject(outcome) : resolve(outcome),
          ),
      })
    })
  const onChangeRef = { current: null as ((data: string) => void) | null }
  const flushRef = { current: null as (() => Promise<void>) | null }
  const isUnsavedRef = { current: null as (() => boolean) | null }
  const ui = (props: { key?: string; paused?: boolean } = {}) => (
    <Harness
      key={props.key}
      paused={props.paused}
      canReplace={(first, next) =>
        next.length - first.length < 10 &&
        (first.includes("image") || !next.includes("image"))
      }
      onSave={onSave}
      onChangeRef={onChangeRef}
      flushRef={flushRef}
      isUnsavedRef={isUnsavedRef}
    />
  )
  const { rerender } = render(ui(), { wrapper: Wrapper })
  const flush = async () => {
    const flushed = vi.fn()
    await act(async () => {
      flushRef.current?.().then(
        () => flushed("done"),
        () => flushed("failed"),
      )
    })
    return flushed
  }
  return {
    payloads: () => saves.map(({ payload }) => payload),
    settle: (index: number, outcome: SaveOutcome | Error = "saved") =>
      saves[index].settle(outcome),
    change: (data: string) => act(() => onChangeRef.current?.(data)),
    flush,
    edit: async (data: string) => {
      act(() => onChangeRef.current?.(data))
      return flush()
    },
    isUnsaved: () => isUnsavedRef.current?.(),
    show: (props: { key?: string; paused?: boolean }) =>
      act(async () => rerender(ui(props))),
  }
}

test.each([
  ["lands", "saved"],
  ["stores nothing", "skipped"],
  ["fails", new Error("network down")],
] as const)(
  "edits made during a save go out as one, when it %s",
  async (_, outcome) => {
    const hook = renderManualSaves()
    await hook.edit("1")
    await hook.edit("2")
    await hook.edit("3")
    const flushed = await hook.edit("4")
    expect(hook.payloads()).toEqual(["1"])

    await hook.settle(0, outcome)
    expect(hook.payloads()).toEqual(["1", "4"])
    // A share handoff waits for the newest state, not for the save before it.
    expect(flushed).not.toHaveBeenCalled()
    expect(hook.isUnsaved()).toBe(true)

    await hook.settle(1)
    expect(flushed).toHaveBeenCalledWith("done")
    expect(hook.isUnsaved()).toBe(false)
    expect(hook.payloads()).toEqual(["1", "4"])
  },
)

test("a failure with nothing newer to send is not retried by itself", async () => {
  const hook = renderManualSaves()
  await hook.edit("1")
  const flushed = await hook.edit("2")
  await hook.settle(0, new Error("network down"))
  await hook.settle(1, new Error("network down"))
  expect(flushed).toHaveBeenCalledWith("failed")
  expect(hook.payloads()).toEqual(["1", "2"])
  expect(hook.isUnsaved()).toBe(true)

  await hook.flush()
  expect(hook.payloads()).toEqual(["1", "2", "2"])
})

test("offline, only the newest state waits for the network", async () => {
  const hook = renderManualSaves()
  onlineManager.setOnline(false)
  await hook.edit("1")
  await hook.edit("2")
  const flushed = await hook.edit("3")
  expect(hook.payloads()).toEqual([])
  expect(hook.isUnsaved()).toBe(true)

  await act(async () => onlineManager.setOnline(true))
  expect(hook.payloads()).toEqual(["3"])
  await hook.settle(0)
  expect(flushed).toHaveBeenCalledWith("done")
  expect(hook.payloads()).toEqual(["3"])
  expect(hook.isUnsaved()).toBe(false)
})

// The drawing left and opened again: its older edits must not land last.
test("the state left at an unmount is saved before those of the next mount", async () => {
  const hook = renderManualSaves()
  await hook.edit("1")
  await hook.edit("2")
  hook.change("left")
  await hook.show({ key: "reopened" })
  await hook.edit("reopened")

  await hook.settle(0)
  await hook.settle(1)
  await hook.settle(2)
  expect(hook.payloads()).toEqual(["1", "left", "reopened"])
})

test("an edit waiting for a save still goes out after a pause", async () => {
  const hook = renderManualSaves()
  await hook.edit("1")
  await hook.edit("2")
  await hook.show({ paused: true })
  hook.change("drawn while paused")
  await hook.settle(0)
  await hook.settle(1)
  expect(hook.payloads()).toEqual(["1", "2"])
})

test("an undo to the state in flight is unsaved while a newer save waits", async () => {
  const hook = renderManualSaves()
  await hook.edit("a")
  await hook.edit("b")
  await hook.edit("a")
  await hook.settle(0)
  expect(hook.isUnsaved()).toBe(true)
  await hook.settle(1)
  expect(hook.isUnsaved()).toBe(false)
  expect(hook.payloads()).toEqual(["a", "a"])
})

// A big upload would otherwise hold up the edits made before it.
test("edits before a new image are not held up by it", async () => {
  const hook = renderManualSaves()
  await hook.edit("1")
  await hook.edit("2")
  await hook.edit("3")
  await hook.edit("3 + image")
  await hook.edit("4 + image")
  for (const index of [0, 1, 2]) await hook.settle(index)
  expect(hook.payloads()).toEqual(["1", "3", "4 + image"])
  expect(hook.isUnsaved()).toBe(false)
})

// A proxy may refuse the last one as too big, and the rest must be stored then.
test("many small steps don't add up to one big save", async () => {
  const hook = renderManualSaves()
  await hook.edit("sent")
  for (let size = 1; size <= 25; size++) await hook.edit("x".repeat(size))
  for (const index of [0, 1, 2, 3]) await hook.settle(index)
  expect(hook.payloads().map((payload) => payload.length)).toEqual([
    4, 10, 20, 25,
  ])
})

// Each edit would have been a save of its own, and so another try. After an
// unmount nothing else sends the last state again.
test.each([
  ["fails", new Error("network down")],
  ["stores nothing", "skipped"],
] as const)(
  "a save that %s is tried again once for each state it replaced",
  async (_, outcome) => {
    const hook = renderManualSaves()
    await hook.edit("1")
    await hook.edit("2")
    await hook.edit("3")
    const flushed = await hook.edit("left")
    await hook.show({ key: "reopened" })

    await hook.settle(0, outcome)
    await hook.settle(1, outcome)
    await hook.settle(2, outcome)
    expect(hook.payloads()).toEqual(["1", "left", "left", "left"])
    expect(flushed).not.toHaveBeenCalled()
    await hook.settle(3, outcome)
    expect(hook.payloads()).toEqual(["1", "left", "left", "left"])
    expect(flushed).toHaveBeenCalledTimes(1)
  },
)

test("a retry never lands over an edit made after reopening", async () => {
  const hook = renderManualSaves()
  await hook.edit("1")
  await hook.edit("2")
  await hook.edit("left")
  await hook.show({ key: "reopened" })
  await hook.settle(0)
  await hook.edit("reopened")
  await hook.settle(1, new Error("network down"))
  await hook.settle(2)
  expect(hook.payloads()).toEqual(["1", "left", "reopened"])
})
