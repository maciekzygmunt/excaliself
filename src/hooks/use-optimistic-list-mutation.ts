import {
  type MutationFunction,
  type QueryKey,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"

export function patchById<T extends { id: string }>(
  list: T[],
  id: string,
  patch: Partial<T>,
): T[] {
  return list.map((item) => (item.id === id ? { ...item, ...patch } : item))
}

export function removeById<T extends { id: string }>(
  list: T[],
  id: string,
): T[] {
  return list.filter((item) => item.id !== id)
}

type Options<TItem, TVariables, TData> = {
  queryKey: QueryKey
  mutationFn: MutationFunction<TData, TVariables>
  optimisticUpdate: (previous: TItem[], variables: TVariables) => TItem[]
  /**
   * Undoes this change alone, given the list from before it. By default that
   * list comes back whole, and with it anything changed in the meantime.
   */
  rollback?: (
    current: TItem[],
    variables: TVariables,
    previous: TItem[],
  ) => TItem[]
  // Runs after the cache is rolled back on error — surface a toast here
  onRollback?: (variables: TVariables) => void
  /** Takes over the refetch, on every change that settles, not only the last. */
  onSettle?: (variables: TVariables, failed: boolean) => void
}

/**
 * Wraps useMutation with the optimistic-list-update pattern: snapshot the
 * cached list, apply an in-place edit, roll back on error, and invalidate once
 * the last change in flight settles. Use for renames, moves, deletes against a
 * query holding an array.
 */
export function useOptimisticListMutation<TItem, TVariables, TData = unknown>({
  queryKey,
  mutationFn,
  optimisticUpdate,
  rollback,
  onRollback,
  onSettle,
}: Options<TItem, TVariables, TData>) {
  const queryClient = useQueryClient()

  return useMutation({
    mutationKey: queryKey,
    mutationFn,
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<TItem[]>(queryKey)
      queryClient.setQueryData<TItem[]>(queryKey, (current = []) =>
        optimisticUpdate(current, variables),
      )
      return { previous }
    },
    onError: (_err, vars, context) => {
      const previous = context?.previous
      queryClient.setQueryData<TItem[]>(queryKey, (current) =>
        rollback && current && previous
          ? rollback(current, vars, previous)
          : previous,
      )
      onRollback?.(vars)
    },
    onSettled: (_data, error, vars) => {
      if (onSettle) return onSettle(vars, error !== null)
      // Until the others are through, the server's list would undo them here.
      if (queryClient.isMutating({ mutationKey: queryKey }) === 1)
        queryClient.invalidateQueries({ queryKey })
    },
  })
}
