import { type QueryClient, queryOptions } from "@tanstack/react-query"
import { polled } from "@/lib/polling"
import { getDrawingScene, getDrawings, getDrawingWithFiles } from "./server"

export type Drawing = Awaited<ReturnType<typeof getDrawings>>[number]

/** Polled: teammates' Team drawings show up without a reload. */
export const drawingsQueryOptions = () =>
  queryOptions({
    queryKey: ["drawings", "list"] as const,
    queryFn: () => getDrawings(),
    ...polled,
  })

type DrawingDetail = Awaited<ReturnType<typeof getDrawingWithFiles>>

// Whole scenes with their images, up to tens of MB each: never under the
// list's key, so a list refetch can't take the open drawings along.
const DETAILS_KEY = ["drawings", "detail"] as const

export const drawingQueryOptions = (id: string) =>
  queryOptions({
    queryKey: [...DETAILS_KEY, id] as const,
    queryFn: () => getDrawingWithFiles({ data: id }),
  })

/**
 * Refetches the open drawings that a trash, restore, delete or lost access
 * may have changed: those in the trash, and those the live list lacks. A
 * drawing open and in the list keeps its scene.
 */
export function refetchTrashChanges(queryClient: QueryClient) {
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
  // Closed ones may be out of date too: their next open refetches.
  void queryClient.invalidateQueries({
    queryKey: DETAILS_KEY,
    type: "inactive",
    refetchType: "none",
  })
  await queryClient.invalidateQueries(drawingsQueryOptions())
  await refetchTrashChanges(queryClient)
}

/**
 * A card's scene, keyed by its edit time: an edit makes a new key, so a card
 * refetches only after its drawing changed.
 */
export const drawingSceneQueryOptions = (id: string, updatedAt: Date) =>
  queryOptions({
    queryKey: ["drawing-scene", id, new Date(updatedAt).getTime()] as const,
    queryFn: () => getDrawingScene({ data: id }),
    staleTime: Number.POSITIVE_INFINITY,
  })
