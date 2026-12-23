import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useRef } from "react"
import { pushed } from "@/lib/polling"
import type { LiveDrawing, LiveSnapshot } from "./live"
import type { Participant } from "./protocol"
import { getLiveDrawings } from "./server"

/** One shared key, so one fetch for every badge. Pushed on joins and leaves. */
export const liveDrawingsQueryOptions = () =>
  queryOptions({
    queryKey: ["drawings", "live"] as const,
    queryFn: () => getLiveDrawings(),
    ...pushed,
  })

const NOBODY: ReadonlyMap<string, LiveDrawing> = new Map()

// One function, so every subscriber shares one Map per result.
const byDrawingId = (live: LiveSnapshot): ReadonlyMap<string, LiveDrawing> =>
  new Map(live.drawings.map((entry) => [entry.drawingId, entry]))

/**
 * Who else is in which drawing, by drawing id. Entries keep their identity
 * while unchanged, so a memoized card or row re-renders only for its own.
 */
export function useLiveDrawings(): ReadonlyMap<string, LiveDrawing> {
  const { data } = useQuery({
    ...liveDrawingsQueryOptions(),
    select: byDrawingId,
  })
  return data ?? NOBODY
}

/**
 * Refetches the badges when the open Room's roster changes, so a join or
 * leave shows in the sidebar now, even while the lists socket is down.
 */
export function useRefreshLiveOnRoster(others: readonly Participant[]) {
  const queryClient = useQueryClient()
  const roster = others.map((p) => `${p.connectionId}:${p.name}`).join()
  const previous = useRef(roster)
  useEffect(() => {
    if (roster === previous.current) return
    previous.current = roster
    void queryClient.invalidateQueries({
      queryKey: liveDrawingsQueryOptions().queryKey,
    })
  }, [roster, queryClient])
}
