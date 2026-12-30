import { MutationObserver, useQueryClient } from "@tanstack/react-query"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { useDebounceCallback } from "./use-debounce-callback"

const DEBOUNCE_MS = 300
const SAVED_INDICATOR_MS = 2000
/** How much one save may add when newer states replace the one in it. */
const MAX_GROWTH = 100_000

/** "skipped": the server stored nothing, so the payload stays unsaved. */
export type SaveOutcome = "saved" | "skipped"

type Options<TData, TPayload> = {
  /** Build the exact payload that gets persisted. */
  toPayload: (data: TData) => TPayload
  /** Fingerprint of a payload, used to skip redundant saves. */
  getSignature: (payload: TPayload) => string
  onSave: (payload: TPayload) => Promise<SaveOutcome>
  /**
   * Saves sharing this scope id run one at a time (react-query mutation
   * scope), so a slow older save can never land after a newer one. That holds
   * across a remount too.
   */
  scopeId: string
  /** Roughly how many bytes a payload adds to its request, for `MAX_GROWTH`. */
  getSize: (payload: TPayload) => number
  /** When true, the very first change is treated as initial state and skipped. */
  skipInitialChange?: boolean
  /**
   * While true, changes are recorded but not saved. When the pause lifts, the
   * latest recorded state is saved (the signature dedup skips it if nothing
   * actually changed).
   */
  paused?: boolean
  /** `repeated`: no save has got through since the last failure. */
  onError?: (error: unknown, repeated: boolean) => void
}

type SaveVars<TData, TPayload> = {
  data: TData
  payload: TPayload
  sig: string
  /** Until its request starts, a newer state can replace the one in it. */
  started: boolean
  /** How many times it may go out again: one for each state it replaced. */
  retries: number
  /** The smallest size since the save before it, to count what it adds. */
  sizeBefore: number
}

type SaveStatus = {
  saving: boolean
  saved: boolean
  /** The last save failed, and none has got through since. */
  failed: boolean
}

/** Outside React state, so a save re-renders its indicator and not the canvas. */
function createSaveStatus() {
  let status: SaveStatus = { saving: false, saved: false, failed: false }
  let clearSaved: ReturnType<typeof setTimeout> | undefined
  const listeners = new Set<() => void>()
  const set = (next: Partial<SaveStatus>) => {
    status = { ...status, ...next }
    for (const listener of listeners) listener()
  }
  return {
    get: () => status,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    setSaving: (saving: boolean) => {
      if (status.saving !== saving) set({ saving })
    },
    setFailed: (failed: boolean) => {
      if (status.failed !== failed) set({ failed })
    },
    /** "Saved" clears itself after a moment. */
    markSaved: () => {
      clearTimeout(clearSaved)
      clearSaved = setTimeout(() => set({ saved: false }), SAVED_INDICATOR_MS)
      if (!status.saved || status.failed) set({ saved: true, failed: false })
    },
  }
}

export type SaveStatusStore = ReturnType<typeof createSaveStatus>

export const useSaveStatus = (store: SaveStatusStore): SaveStatus =>
  useSyncExternalStore(store.subscribe, store.get, store.get)

export function useAutoSave<TData, TPayload>({
  toPayload,
  getSignature,
  onSave,
  getSize,
  scopeId,
  skipInitialChange = false,
  paused = false,
  onError,
}: Options<TData, TPayload>) {
  // Hold all consumer callbacks in a single ref so the debounced closure stays
  // stable across renders without going stale on consumer re-renders.
  const handlers = { toPayload, getSignature, getSize, onSave, onError }
  const handlersRef = useRef(handlers)
  handlersRef.current = handlers
  const pausedRef = useRef(paused)
  pausedRef.current = paused

  const [status] = useState(createSaveStatus)
  const initializedRef = useRef(false)
  const lastSavedSigRef = useRef<string | null>(null)
  /** The newest save, until it settles. */
  const pendingRef = useRef<SaveVars<TData, TPayload> | null>(null)
  const lastSizeRef = useRef(0)
  const latestDataRef = useRef<TData | null>(null)
  const performSaveRef = useRef<(data: TData) => void>(() => {})
  const retryRef = useRef<(vars: SaveVars<TData, TPayload>) => void>(() => {})
  const inFlightRef = useRef<Promise<unknown> | null>(null)

  // All bookkeeping lives in mutation-level callbacks: unlike per-mutate
  // callbacks, they run even after unmount, so the post-settle re-check and
  // error reporting survive the unmount flush. An observer rather than
  // `useMutation`, which would re-render the canvas around every save.
  const queryClient = useQueryClient()
  const observer = useMemo(
    () =>
      new MutationObserver(queryClient, {
        mutationFn: (vars: SaveVars<TData, TPayload>) => {
          vars.started = true
          return handlersRef.current.onSave(vars.payload)
        },
        scope: { id: scopeId },
        // A finished save would otherwise hold its whole scene for minutes. Not
        // 0: a save paused offline is checked again at this interval.
        gcTime: 10_000,
        onSuccess: (result, vars) => {
          const { data, sig } = vars
          // A skip must not record its signature, or dedup would never retry it.
          if (result === "saved") {
            lastSavedSigRef.current = sig
            status.markSaved()
          } else {
            retryRef.current(vars)
          }
          // The user may have kept editing while this save was in flight. If
          // the latest state no longer matches what was committed, save it now.
          const latest = latestDataRef.current
          if (latest != null && latest !== data && !pausedRef.current)
            performSaveRef.current(latest)
        },
        onError: (err, vars) => {
          // The request may have landed or not, so no state counts as saved.
          lastSavedSigRef.current = null
          const repeated = status.get().failed
          // Paused since: this hook no longer saves, so nothing is failing.
          status.setFailed(!pausedRef.current)
          handlersRef.current.onError?.(err, repeated)
          retryRef.current(vars)
        },
        onSettled: (_data, _err, vars) => {
          if (pendingRef.current === vars) pendingRef.current = null
        },
      }),
    [queryClient, scopeId, status],
  )
  useEffect(
    () => observer.subscribe(({ isPending }) => status.setSaving(isPending)),
    [observer, status],
  )

  const enqueue = useCallback(
    (vars: SaveVars<TData, TPayload>) => {
      pendingRef.current = vars
      // `flush` awaits the rejection; the catch only silences unawaited saves.
      const settled = observer.mutate(vars)
      settled.catch(() => {})
      inFlightRef.current = settled
    },
    [observer],
  )

  /**
   * Nothing was stored. A save for each replaced state would have been another
   * try, also after an unmount, so this one gets those tries. Unless a newer
   * save waits, maybe of a later mount: this one would then land over it.
   */
  retryRef.current = (vars) => {
    if (!vars.retries || pausedRef.current) return
    const waiting = queryClient.getMutationCache().find({
      status: "pending",
      predicate: ({ options, state }) =>
        options.scope?.id === scopeId && state.variables !== vars,
    })
    if (!waiting)
      enqueue({ ...vars, started: false, retries: vars.retries - 1 })
  }

  /**
   * One save waits, for the one in flight or for the network, and it sends the
   * newest state. It is queued right away, not once the other settles, so it
   * also goes out after a failure, a pause or an unmount, and before any save
   * of a later mount. Another one waits behind it once it adds a lot: that can
   * take minutes to upload, or be refused as too big, and what came before
   * must not depend on it.
   */
  const performSave = useCallback(
    (data: TData) => {
      const { toPayload, getSignature, getSize } = handlersRef.current
      const payload = toPayload(data)
      const sig = getSignature(payload)
      const size = getSize(payload)
      const sizeBefore = Math.min(size, lastSizeRef.current)
      lastSizeRef.current = size
      const pending = pendingRef.current
      if (
        pending &&
        !pending.started &&
        size - pending.sizeBefore < MAX_GROWTH
      ) {
        if (sig !== pending.sig) pending.retries++
        pending.sizeBefore = Math.min(size, pending.sizeBefore)
        Object.assign(pending, { data, payload, sig })
        return
      }
      // A save in flight replaces the last saved state, so an undo back to
      // that one has to be sent.
      if (sig === (pending ? pending.sig : lastSavedSigRef.current)) return
      const retries = pending?.retries ?? 0
      enqueue({ data, payload, sig, started: false, retries, sizeBefore })
    },
    [enqueue],
  )
  performSaveRef.current = performSave

  const { run: runDebouncedSave, flush: flushDebouncedSave } =
    useDebounceCallback(performSave, DEBOUNCE_MS)

  /**
   * Saves all pending changes. Rejects on failure, so a share handoff stops.
   * `resend` saves the latest state even if it matches the last save.
   */
  const flush = useCallback(
    async ({ resend = false }: { resend?: boolean } = {}) => {
      flushDebouncedSave()
      const latest = latestDataRef.current
      if (latest != null && initializedRef.current && !pausedRef.current) {
        if (resend) lastSavedSigRef.current = null
        performSave(latest)
      }
      // A save can chain another as it settles, so wait until none is new.
      let awaited: Promise<unknown> | null = null
      while (inFlightRef.current && inFlightRef.current !== awaited) {
        awaited = inFlightRef.current
        try {
          await awaited
        } catch (error) {
          if (inFlightRef.current === awaited) throw error
        }
      }
    },
    [flushDebouncedSave, performSave],
  )

  /** Whether a save is due, in flight, or failed. Never while paused. */
  const isUnsaved = useCallback(() => {
    const latest = latestDataRef.current
    if (latest == null || pausedRef.current) return false
    const { toPayload, getSignature } = handlersRef.current
    return (
      pendingRef.current !== null ||
      getSignature(toPayload(latest)) !== lastSavedSigRef.current
    )
  }, [])

  const handleChange = useCallback(
    (data: TData) => {
      latestDataRef.current = data
      if (!initializedRef.current) {
        initializedRef.current = true
        if (skipInitialChange) {
          const { toPayload, getSignature, getSize } = handlersRef.current
          const payload = toPayload(data)
          lastSavedSigRef.current = getSignature(payload)
          lastSizeRef.current = getSize(payload)
          return
        }
      }
      if (pausedRef.current) return
      runDebouncedSave(data)
    },
    [runDebouncedSave, skipInitialChange],
  )

  // When a pause lifts, save the state recorded while paused; the signature
  // dedup turns this into a no-op if nothing actually changed.
  useEffect(() => {
    if (paused) {
      status.setFailed(false)
      return
    }
    const latest = latestDataRef.current
    if (initializedRef.current && latest != null) runDebouncedSave(latest)
  }, [paused, runDebouncedSave, status])

  // Flush any pending save on unmount so the user doesn't lose work.
  useEffect(() => {
    return () => flushDebouncedSave()
  }, [flushDebouncedSave])

  return { status, handleChange, flush, isUnsaved }
}
