// Every signed-in tab's lists socket, told when something it shows changes.
// In-memory, so the app stays single-replica.

import { processSingleton } from "@/lib/process-singleton"
import { registerShutdownFlush } from "@/lib/socket/shutdown"
import { DRAWINGS_CHANGED, LISTS_CHANGED, type ListUpdate } from "./protocol"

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
/**
 * A page loads its lists before its socket opens. Changes this recent are
 * repeated to a new socket, so that gap loses nothing.
 */
export const REPLAY_MS = 15_000

const hears = (listener: Listener, { to, exceptTab }: Audience) =>
  (!to || to.includes(listener.userId)) &&
  !(exceptTab && exceptTab === listener.tabId)

/** Sends each listener every frame it should hear, once. */
function send(listener: Listener, notices: Iterable<Notice>) {
  const updates = new Set<ListUpdate>()
  for (const notice of notices)
    if (hears(listener, notice)) updates.add(notice.update)
  // A Private folder change covers a shared drawing change only for its owner.
  if (updates.has(LISTS_CHANGED)) updates.delete(DRAWINGS_CHANGED)
  for (const update of updates) listener.notify(update)
}

export function createListUpdateHub() {
  const listeners = new Set<Listener>()
  let closing = false
  let hangUps = 0
  const pending = new Map<string, Notice>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let burstStartedAt = 0
  let recent: { at: number; notices: Notice[] }[] = []

  const forgetOld = () => {
    const oldest = Date.now() - REPLAY_MS
    recent = recent.filter(({ at }) => at >= oldest)
  }

  const flush = () => {
    const notices = [...pending.values()]
    pending.clear()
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

    /** Tells the audience's tabs, a moment later so a burst is one frame. */
    notify(update: ListUpdate, audience: Audience = {}) {
      if (closing) return
      const now = Date.now()
      if (pending.size === 0) burstStartedAt = now
      const { to, exceptTab } = audience
      // Only the newest library version matters.
      const key = update.startsWith("library:")
        ? "library"
        : JSON.stringify([update, to, exceptTab])
      pending.set(key, { update, to, exceptTab })
      clearTimeout(timer)
      timer = setTimeout(
        flush,
        Math.min(QUIET_MS, burstStartedAt + MAX_WAIT_MS - now),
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
