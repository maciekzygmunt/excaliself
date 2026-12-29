import {
  type QueryClient,
  QueryObserver,
  queryOptions,
} from "@tanstack/react-query"
import { getDrawingEdit } from "./server"

export type PendingDrawingEdit = NonNullable<
  Awaited<ReturnType<typeof getDrawingEdit>>
>

export const drawingEditQueryOptions = (drawingId: string) =>
  queryOptions({
    queryKey: ["drawing-edits", drawingId] as const,
    queryFn: async ({ signal }): Promise<PendingDrawingEdit | null> =>
      (await getDrawingEdit({ data: drawingId, signal })) ?? null,
  })

/**
 * Apply awaits this refresh. Once the query uses the abort signal, losing
 * the last observer would cancel the read and let Apply proceed early.
 */
export function refreshAfterDecision(client: QueryClient, drawingId: string) {
  const options = drawingEditQueryOptions(drawingId)
  const { queryKey } = options
  const refresh = client.invalidateQueries({ queryKey })
  if (!client.isFetching({ queryKey, type: "active" })) return refresh
  const stop = new QueryObserver(client, {
    ...options,
    refetchOnMount: false,
  }).subscribe(() => {})
  return refresh.finally(stop)
}
