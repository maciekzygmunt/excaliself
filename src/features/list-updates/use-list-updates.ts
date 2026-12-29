// Client half of the lists socket: refetches what the server says changed.
// Reconnects forever. While it is down, pushed queries poll faster instead.

import {
  focusManager,
  type MutationFilters,
  type QueryClient,
  type QueryKey,
  useQueryClient,
} from "@tanstack/react-query"
import { useEffect } from "react"
import type { CurrentUser } from "@/features/account/queries"
import {
  drawingsQueryOptions,
  refetchDrawingRows,
  refetchDrawings,
  refetchTrashChanges,
} from "@/features/drawings/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import type { Library } from "@/features/library/queries"
import { isSharedSpace, TEAM_SPACE } from "@/features/spaces/space-ids"
import { setPushDown } from "@/lib/polling"
import { createReconnectBackoff } from "@/lib/socket/backoff"
import { createHeartbeat } from "@/lib/socket/heartbeat"
import {
  LISTS_CHANGED,
  LIVE_CHANGED,
  listUpdatesUrl,
  PING,
  PONG,
  SIGNED_OUT_CLOSE_CODE,
  SPACES_CHANGED,
  TRASH_CHANGED,
} from "./protocol"

// Key literals, not each feature's query options: importing those here would
// drag their server modules into the app shell.
const TRASH_KEY = ["trash"]
const USER_KEY = ["account", "currentUser"]
const LIVE_KEY = ["drawings", "live"]
const LIBRARY_KEY = ["library"]
const EDITS_KEY = ["drawing-edits"]
const COMMENTS_KEY = ["comments"]

/**
 * Holds refetches while this tab has matching mutations in flight: one under
 * an optimistic edit would undo it for a moment. Repeats fold into one.
 */
function createRefetchQueue(
  queryClient: QueryClient,
  filters?: MutationFilters,
) {
  const waiting = new Set<() => void>()
  let stopWaiting: (() => void) | null = null
  const run = () => {
    if (queryClient.isMutating(filters) > 0) return
    stopWaiting?.()
    stopWaiting = null
    const refetches = [...waiting]
    waiting.clear()
    for (const refetch of refetches) refetch()
  }
  return {
    add(refetch: () => void) {
      waiting.add(refetch)
      if (stopWaiting) return
      stopWaiting = queryClient.getMutationCache().subscribe(run)
      run()
    },
    stop: () => stopWaiting?.(),
  }
}

/** Clients whose shell was open before: what it loaded may be old by now. */
const usedBefore = new WeakSet<QueryClient>()

export function useListUpdates() {
  const queryClient = useQueryClient()

  useEffect(() => {
    // Shared across dials so the wait grows over a whole outage.
    const backoff = createReconnectBackoff()
    let socket: WebSocket | null = null
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const lists = createRefetchQueue(queryClient)
    const library = createRefetchQueue(queryClient, {
      mutationKey: LIBRARY_KEY,
    })
    const comments = createRefetchQueue(queryClient, {
      mutationKey: COMMENTS_KEY,
    })

    const refetch = (queryKey: QueryKey) =>
      void queryClient.invalidateQueries({ queryKey })
    // A refetch joins a first download already under way, so stop that one.
    const restart = async (queryKey: QueryKey) => {
      await queryClient.cancelQueries({ queryKey })
      refetch(queryKey)
    }
    const refetchEdits = async (queryKey: QueryKey) => {
      // Invalidation joins a first read and leaves loader prefetches running.
      // Let it replace warm reads itself so Apply still awaits the new one.
      await queryClient.cancelQueries({
        queryKey,
        predicate: (query) =>
          !query.isActive() || query.state.data === undefined,
      })
      refetch(queryKey)
    }
    const refetchLive = () => refetch(LIVE_KEY)
    // Badges show only in the member's spaces.
    const refetchSpaces = () => {
      refetch(USER_KEY)
      refetchLive()
    }
    // A solo admin's Team shows while it holds something, trash included: its
    // first item may show it, and its last one leaving may hide it.
    const refetchSpacesIfTeamChanged = () => {
      const user = queryClient.getQueryData<CurrentUser>(USER_KEY)
      if (!user) return
      const known = new Set(user.sharedSpaces.map((space) => space.id))
      const inUse = new Set(
        [
          ...(queryClient.getQueryData(drawingsQueryOptions().queryKey) ?? []),
          ...(queryClient.getQueryData(foldersQueryOptions().queryKey) ?? []),
        ].map(({ space }) => space),
      )
      if (
        [...inUse].some((space) => isSharedSpace(space) && !known.has(space)) ||
        (known.has(TEAM_SPACE) && !inUse.has(TEAM_SPACE))
      )
        refetch(USER_KEY)
    }
    const refetchTrash = () => {
      refetch(TRASH_KEY)
      void refetchTrashChanges(queryClient)
      refetchSpacesIfTeamChanged()
    }
    // One callback in the queue, for all that arrived while it waited.
    const nothing = () => ({
      drawings: false,
      folders: false,
      ids: [] as string[],
    })
    let changed = nothing()
    const refetchLists = async () => {
      const { drawings, folders, ids } = changed
      changed = nothing()
      await Promise.all([
        drawings
          ? refetchDrawings(queryClient)
          : ids.length > 0 && refetchDrawings(queryClient, ids),
        folders &&
          queryClient.invalidateQueries({
            queryKey: foldersQueryOptions().queryKey,
          }),
      ])
      refetchSpacesIfTeamChanged()
    }

    // Saves never stop while people draw. A hidden tab, whose poll is paused
    // too, takes them in when it shows again.
    let edited = new Set<string>()
    const refetchEdited = () => {
      if (edited.size === 0 || !focusManager.isFocused()) return
      void refetchDrawingRows(queryClient, [...edited])
      edited = new Set()
    }
    const stopFocus = focusManager.subscribe(() => lists.add(refetchEdited))

    let newestLibrary = 0
    const refetchLibrary = async () => {
      const newest = newestLibrary
      newestLibrary = 0
      const held = () => queryClient.getQueryData<Library>(LIBRARY_KEY)
      // This tab's own save was already answered with the library.
      if ((held()?.version ?? 0) >= newest) return
      await queryClient.invalidateQueries({ queryKey: LIBRARY_KEY })
      // That joins a first download, which may predate the change.
      if ((held()?.version ?? newest) < newest) refetch(LIBRARY_KEY)
    }
    const libraryChangedTo = (version: number) => {
      newestLibrary = Math.max(newestLibrary, version)
      library.add(refetchLibrary)
    }

    const receive = (frame: string) => {
      const [kind, detail, ids] = frame.split(":")
      if (kind === LISTS_CHANGED) {
        if (detail !== "drawings") changed.folders = true
        if (ids) changed.ids.push(...ids.split(","))
        else if (detail !== "folders") changed.drawings = true
        lists.add(refetchLists)
      } else if (kind === "edited") {
        for (const id of ids.split(",")) edited.add(id)
        lists.add(refetchEdited)
      } else if (kind === TRASH_CHANGED) lists.add(refetchTrash)
      else if (kind === SPACES_CHANGED) lists.add(refetchSpaces)
      else if (kind === LIVE_CHANGED) refetchLive()
      else if (kind === "edits") void refetchEdits([...EDITS_KEY, detail])
      else if (kind === "comments")
        comments.add(() =>
          restart(detail ? [...COMMENTS_KEY, detail] : COMMENTS_KEY),
        )
      else if (kind === "library") libraryChangedTo(Number(detail))
    }

    // An outage sent this tab nothing, so anything may have changed.
    const refetchAll = () => {
      for (const kind of [LISTS_CHANGED, TRASH_CHANGED, SPACES_CHANGED])
        receive(kind)
      // SPACES_CHANGED already refreshed badges unless a mutation queued it.
      if (queryClient.isMutating() > 0) refetchLive()
      void refetchEdits(EDITS_KEY)
      library.add(() => restart(LIBRARY_KEY))
      comments.add(() => restart(COMMENTS_KEY))
    }

    // The page has just loaded its lists. The server repeats what changed
    // since, so the first open refetches nothing.
    let missedChanges = usedBefore.has(queryClient)
    usedBefore.add(queryClient)

    const connect = () => {
      const current = new WebSocket(listUpdatesUrl(window.location))
      socket = current
      const beat = createHeartbeat({
        ping: () => current.send(PING),
        // A silent OPEN socket died without a FIN; closing it triggers the retry.
        onSilent: () => current.close(),
      })

      current.addEventListener("open", () => {
        beat.start()
        backoff.reset()
        setPushDown(queryClient, false)
        if (missedChanges) refetchAll()
        missedChanges = false
      })

      current.addEventListener("message", (event) => {
        if (event.data === PONG) beat.acknowledge()
        else receive(event.data)
      })

      current.addEventListener("close", (event) => {
        beat.stop()
        // Closes are async: the effect may have torn down or dialed again.
        if (socket !== current) return
        socket = null
        missedChanges = true
        setPushDown(queryClient, true)
        if (event.code === SIGNED_OUT_CLOSE_CODE) return
        retryTimer = setTimeout(connect, backoff.next())
      })
    }

    connect()
    return () => {
      if (retryTimer !== null) clearTimeout(retryTimer)
      stopFocus()
      lists.stop()
      library.stop()
      comments.stop()
      const last = socket
      socket = null
      last?.close()
    }
  }, [queryClient])
}
