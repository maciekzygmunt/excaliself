import { type QueryClient, queryOptions } from "@tanstack/react-query"
import { MAX_NAMED_DRAWINGS } from "@/features/list-updates/protocol"
import { keepUnchangedRows } from "@/lib/keep-unchanged-rows"
import { PUSHED_POLL_INTERVAL_MS, pushed } from "@/lib/polling"
import { getDrawing, getDrawingRows, getDrawings } from "./server"

export type Drawing = Awaited<ReturnType<typeof getDrawings>>[number]

const LIST_KEY = ["drawings", "list"] as const

/** What the next fetch of the list has to bring. */
type ListSync = {
  /** Changed drawings whose rows are not here yet. */
  ids: Set<string>
  /** Set just before a fetch that may bring only those rows. */
  rowsOnly: boolean
  /** A whole download was started, or is owed, and none has landed since. */
  needsAll: boolean
  /** Row fetches put off the poll, so past this one is a whole download. */
  allDueAt: number
}
const listSyncs = new WeakMap<QueryClient, ListSync>()

function listSyncOf(queryClient: QueryClient): ListSync {
  let sync = listSyncs.get(queryClient)
  if (!sync) {
    sync = {
      ids: new Set(),
      rowsOnly: false,
      needsAll: false,
      allDueAt: nextAllDueAt(),
    }
    listSyncs.set(queryClient, sync)
  }
  return sync
}

// Spread out, so tabs that reconnected together don't download together.
const nextAllDueAt = () =>
  Date.now() + PUSHED_POLL_INTERVAL_MS * (1 + Math.random())

/** The whole list, or the cached one with only the changed rows fetched. */
async function fetchList({
  client,
  signal,
}: {
  client: QueryClient
  signal: AbortSignal
}): Promise<Drawing[]> {
  const sync = listSyncOf(client)
  const { ids, rowsOnly } = sync
  sync.ids = new Set()
  sync.rowsOnly = false
  if (
    !rowsOnly ||
    sync.needsAll ||
    ids.size > MAX_NAMED_DRAWINGS ||
    Date.now() > sync.allDueAt ||
    !client.getQueryData(LIST_KEY)
  ) {
    sync.needsAll = true
    const drawings = await getDrawings()
    // An aborted download never reaches the cache.
    if (!signal.aborted) {
      sync.needsAll = false
      sync.allDueAt = nextAllDueAt()
    }
    return drawings
  }
  const putBack = () => {
    for (const id of ids) sync.ids.add(id)
  }
  // An optimistic edit cancels this fetch, and refetches when it is through.
  signal.addEventListener("abort", putBack)
  try {
    const rows = await getDrawingRows({ data: [...ids] })
    const list = client.getQueryData<Drawing[]>(LIST_KEY) ?? []
    return [...list.filter(({ id }) => !ids.has(id)), ...rows].sort(
      (a, b) => b.updatedAt.getTime() - a.updatedAt.getTime(),
    )
  } catch (error) {
    // The retry is a whole download.
    putBack()
    throw error
  }
}

/** Pushed: teammates' drawings and edits show up without a reload. */
export const drawingsQueryOptions = () =>
  queryOptions({
    queryKey: LIST_KEY,
    queryFn: fetchList,
    structuralSharing: keepUnchangedRows,
    ...pushed,
  })

/**
 * Fetches these drawings' rows into the list. One that doesn't come back has
 * left it: trashed, or out of the member's reach.
 */
export async function refetchDrawingRows(
  queryClient: QueryClient,
  ids: readonly string[],
) {
  const sync = listSyncOf(queryClient)
  for (const id of ids) sync.ids.add(id)
  const list = { queryKey: LIST_KEY, exact: true }
  const query = queryClient.getQueryCache().find(list)
  // What is on its way may predate this change and would land over its row.
  while (query?.promise && query.state.fetchStatus === "fetching") {
    await query.promise.catch(() => {})
    // An optimistic edit stopped it, and picks these up when it settles.
    if (queryClient.isMutating({ mutationKey: LIST_KEY }) > 0) return
  }
  if (sync.ids.size === 0 && !sync.needsAll) return
  sync.rowsOnly = true
  await queryClient.refetchQueries(list)
  // Nothing may have been there to fetch.
  sync.rowsOnly = false
}

/**
 * After this tab's own change to these drawings settled. Waits for the last
 * change in flight: until then the server's rows would undo the others.
 */
export function settleDrawingRows(
  queryClient: QueryClient,
  ids: readonly string[],
  failed: boolean,
) {
  const sync = listSyncOf(queryClient)
  for (const id of ids) sync.ids.add(id)
  // Its rollback may have put back an older list.
  if (failed) sync.needsAll = true
  if (queryClient.isMutating({ mutationKey: LIST_KEY }) === 1)
    void refetchDrawingRows(queryClient, [])
}

type DrawingDetail = Awaited<ReturnType<typeof getDrawing>>

// Whole scenes, which can be big: never under the list's key, so a list
// refetch can't take the open drawings along.
const DETAILS_KEY = ["drawings", "detail"] as const

export const drawingQueryOptions = (id: string) =>
  queryOptions({
    queryKey: [...DETAILS_KEY, id] as const,
    queryFn: () => getDrawing({ data: id }),
  })

/**
 * Refetches the open drawings that a trash, restore, delete or lost access
 * may have changed: those in the trash, and those the live list lacks. A
 * drawing open and in the list keeps its scene.
 */
export function refetchTrashChanges(queryClient: QueryClient) {
  // Closed ones may be out of date too: their next open refetches.
  void queryClient.invalidateQueries({
    queryKey: DETAILS_KEY,
    type: "inactive",
    refetchType: "none",
  })
  const live = new Set(
    queryClient
      .getQueryData(drawingsQueryOptions().queryKey)
      ?.map((drawing) => drawing.id),
  )
  return queryClient.invalidateQueries({
    queryKey: DETAILS_KEY,
    predicate: ({ state }) => {
      const drawing = state.data as DrawingDetail | undefined
      return (
        drawing != null && (drawing.deletedAt !== null || !live.has(drawing.id))
      )
    },
  })
}

/**
 * Refetches the list, or only these drawings' rows, then the open drawings it
 * shows were trashed or restored.
 */
export async function refetchDrawings(
  queryClient: QueryClient,
  ids?: readonly string[],
) {
  if (ids) await refetchDrawingRows(queryClient, ids)
  else await queryClient.invalidateQueries(drawingsQueryOptions())
  await refetchTrashChanges(queryClient)
}

/** A card's preview image. Versioned by edit time, so browsers cache it for good. */
export const drawingPreviewUrl = ({
  id,
  updatedAt,
}: Pick<Drawing, "id" | "updatedAt">) =>
  `/api/drawings/${encodeURIComponent(id)}/preview?v=${new Date(updatedAt).getTime()}`
