import { type QueryClient, queryOptions } from "@tanstack/react-query"
import { keepUnchangedRows } from "@/lib/keep-unchanged-rows"
import { polled } from "@/lib/polling"
import { applyChanges, digestList } from "./list-digest"
import { getDrawing, getDrawingChanges, getDrawings } from "./server"

export type Drawing = Awaited<ReturnType<typeof getDrawings>>[number]

const LIST_KEY = ["drawings", "list"] as const

/** A shorter list arrives sooner whole than after a comparison. */
const MIN_ROWS_TO_COMPARE = 300

/** The whole list. One already held is only brought up to date. */
async function fetchDrawings(queryClient: QueryClient): Promise<Drawing[]> {
  const held = queryClient.getQueryData<Drawing[]>(LIST_KEY)
  if (!held || held.length < MIN_ROWS_TO_COMPARE) return getDrawings()
  try {
    const changes = await getDrawingChanges({ data: digestList(held) })
    return applyChanges(held, changes)
  } catch {
    // Also while a server from before an update answers.
    return getDrawings()
  }
}

/** Polled: teammates' Team drawings show up without a reload. */
export const drawingsQueryOptions = () =>
  queryOptions({
    queryKey: LIST_KEY,
    queryFn: ({ client }) => fetchDrawings(client),
    structuralSharing: keepUnchangedRows,
    ...polled,
  })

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

/** Refetches the list, then the open drawings it shows were trashed or restored. */
export async function refetchDrawings(queryClient: QueryClient) {
  await queryClient.invalidateQueries(drawingsQueryOptions())
  await refetchTrashChanges(queryClient)
}

/** A card's preview image. Versioned by edit time, so browsers cache it for good. */
export const drawingPreviewUrl = ({
  id,
  updatedAt,
}: Pick<Drawing, "id" | "updatedAt">) =>
  `/api/drawings/${encodeURIComponent(id)}/preview?v=${new Date(updatedAt).getTime()}`
