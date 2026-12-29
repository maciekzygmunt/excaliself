// Every signed-in tab's lists socket, told when something it shows changes.
// In-memory, so the app stays single-replica.

import { processSingleton } from "@/lib/process-singleton"
import { registerShutdownFlush } from "@/lib/socket/shutdown"
import {
  DRAWINGS_CHANGED,
  drawingsChanged,
  drawingsEdited,
  FOLDERS_CHANGED,
  LISTS_CHANGED,
  type ListUpdate,
  MAX_NAMED_DRAWINGS,
} from "./protocol"

type Listener = {
  userId: string
  sessionId: string
  tabId: string | null
  notify: (update: ListUpdate) => void
  close: () => void
}

type Audience = {
  /** Only these members' tabs. Everyone's when left out. */
  to?: readonly string[]
  /** The tab that made the change and refetches by itself. */
  exceptTab?: string | null
}

type Notice = Audience & { update: ListUpdate }

/** A burst goes out as one frame, this long after its last change. */
export const QUIET_MS = 200
/** A burst that never pauses still sends this often. */
export const MAX_WAIT_MS = 1000
/** Scene saves never stop while people draw, so they go out this often. */
export const EDITS_WAIT_MS = 10_000
/**
 * A page loads its lists before its socket opens. Changes this recent are
 * repeated to a new socket, so that gap loses nothing.
 */
export const REPLAY_MS = 15_000

const hears = (listener: Listener, { to, exceptTab }: Audience) =>
  (!to || to.includes(listener.userId)) &&
  !(exceptTab && exceptTab === listener.tabId)

const isEdit = (update: ListUpdate) => update.startsWith("edited:")

/**
 * Sends each listener every frame it should hear, once. The drawings named to
 * it go in one frame.
 */
function send(listener: Listener, notices: Iterable<Notice>) {
  const updates = new Set<ListUpdate>()
  const changed = new Set<string>()
  const edited = new Set<string>()
  for (const notice of notices) {
    if (!hears(listener, notice)) continue
    const ids = notice.update.split(":drawings:")[1]
    const named = isEdit(notice.update) ? edited : changed
    if (ids === undefined) updates.add(notice.update)
    else for (const id of ids.split(",")) named.add(id)
  }
  if (Math.max(changed.size, edited.size) > MAX_NAMED_DRAWINGS)
    updates.add(DRAWINGS_CHANGED)
  // The whole list covers the drawings named.
  if (!updates.has(LISTS_CHANGED) && !updates.has(DRAWINGS_CHANGED)) {
    if (changed.size > 0) updates.add(drawingsChanged([...changed]))
    if (edited.size > 0) updates.add(drawingsEdited([...edited]))
  }
  // A Private folder change covers a shared drawing change only for its owner.
  if (updates.has(LISTS_CHANGED)) {
    updates.delete(DRAWINGS_CHANGED)
    updates.delete(FOLDERS_CHANGED)
  }
  for (const update of updates) listener.notify(update)
}

export function createListUpdateHub() {
  const listeners = new Set<Listener>()
  let closing = false
  let hangUps = 0
  const pending = new Map<string, Notice>()
  let timer: ReturnType<typeof setTimeout> | undefined
  const pendingEdits = new Map<string, Notice>()
  let editsTimer: ReturnType<typeof setTimeout> | undefined
  let burstStartedAt = 0
  let recent: { at: number; notices: Notice[] }[] = []

  const forgetOld = () => {
    const oldest = Date.now() - REPLAY_MS
    recent = recent.filter(({ at }) => at >= oldest)
  }

  const flush = (waiting: Map<string, Notice>) => {
    const notices = [...waiting.values()]
    waiting.clear()
    forgetOld()
    recent.push({ at: Date.now(), notices })
    for (const listener of listeners) send(listener, notices)
  }

  return {
    /** Returns the unsubscribe. */
    add(listener: Listener): () => void {
      listeners.add(listener)
      // An upgrade still awaiting its session can open after closeAll.
      if (closing) listener.close()
      else {
        forgetOld()
        send(
          listener,
          recent.flatMap(({ notices }) => notices),
        )
      }
      return () => listeners.delete(listener)
    },

    /**
     * Tells the audience's tabs, a moment later so a burst is one frame. An
     * edit names one drawing, whose newest audience counts.
     */
    notify(update: ListUpdate, audience: Audience = {}) {
      if (closing) return
      const { to, exceptTab } = audience
      if (isEdit(update)) {
        if (pendingEdits.size === 0)
          editsTimer = setTimeout(flush, EDITS_WAIT_MS, pendingEdits)
        pendingEdits.set(update, { update, to, exceptTab })
        return
      }
      const now = Date.now()
      if (pending.size === 0) burstStartedAt = now
      // Only the newest library version matters.
      const key = update.startsWith("library:")
        ? "library"
        : JSON.stringify([update, to, exceptTab])
      pending.set(key, { update, to, exceptTab })
      clearTimeout(timer)
      timer = setTimeout(
        flush,
        Math.min(QUIET_MS, burstStartedAt + MAX_WAIT_MS - now),
        pending,
      )
    },

    /**
     * Hangs up tabs whose session ended. They redial, and the upgrade checks
     * the session again.
     */
    hangUp(ended: (listener: Listener) => boolean) {
      hangUps++
      for (const listener of listeners) {
        if (!ended(listener)) continue
        listeners.delete(listener)
        listener.close()
      }
    },

    /** Grows with each `hangUp`, so a joining tab can tell it missed one. */
    hangUps: () => hangUps,

    /** Hangs up every tab, so open sockets don't hold a stopping server alive. */
    closeAll() {
      closing = true
      clearTimeout(timer)
      clearTimeout(editsTimer)
      for (const listener of listeners) listener.close()
    },
  }
}

/** One per process: server functions and the socket are separate bundles. */
export const listUpdates = processSingleton("list-updates", () => {
  const hub = createListUpdateHub()
  registerShutdownFlush(async () => hub.closeAll())
  return hub
})
