// Freshness for data teammates change. The lists socket pushes most changes
// (see features/list-updates); a poll covers the rest, such as scene edits,
// and everything while the socket is down. Refetches when the tab regains
// focus. TanStack pauses the poll in hidden tabs.

import type { QueryClient } from "@tanstack/react-query"

export const POLL_INTERVAL_MS = 25_000
/** The poll of pushed data, only a safety net while the socket is up. */
export const PUSHED_POLL_INTERVAL_MS = 5 * 60_000

/** Query options for a polled query, spread into queryOptions(). */
export const polled = {
  refetchInterval: POLL_INTERVAL_MS,
  refetchOnWindowFocus: true,
  // Otherwise every navigation refetches on mount.
  staleTime: POLL_INTERVAL_MS,
} as const

// Assumed up until a dial fails, so a page load doesn't start on the fast poll.
let pushDown = false
const pushedInterval = () =>
  pushDown ? POLL_INTERVAL_MS : PUSHED_POLL_INTERVAL_MS

/** Like `polled`, for data the lists socket pushes every change of. */
export const pushed = {
  refetchInterval: pushedInterval,
  refetchOnWindowFocus: true,
  staleTime: pushedInterval,
} as const

/** The lists socket went down or came back: pushed queries change pace now. */
export function setPushDown(queryClient: QueryClient, down: boolean) {
  if (pushDown === down) return
  pushDown = down
  // Observers read the interval only when their options are set.
  for (const query of queryClient.getQueryCache().getAll())
    for (const observer of query.observers)
      observer.setOptions(observer.options)
}
