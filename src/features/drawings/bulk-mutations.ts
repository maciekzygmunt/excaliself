import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { markListChange } from "@/components/list-motion"
import { drawingShareQueryOptions } from "@/features/shares/queries"
import { cachedSpaceName } from "@/features/spaces/space-name"
import { useOptimisticListMutation } from "@/hooks/use-optimistic-list-mutation"
import { m } from "@/paraglide/messages"
import {
  moveDrawingsToFolder,
  moveDrawingsToSpace,
  restoreDrawings,
  setDrawingsStarred,
  trashDrawings,
} from "./bulk-server"
import { insertByRecency } from "./mutations"
import {
  type Drawing,
  drawingsQueryOptions,
  refetchTrashChanges,
} from "./queries"

// Patches the listed drawings, leaves the rest.
const patchIds = (list: Drawing[], ids: string[], patch: Partial<Drawing>) => {
  const set = new Set(ids)
  return list.map((d) => (set.has(d.id) ? { ...d, ...patch } : d))
}

/** Star or unstar many drawings, optimistically. */
export function useBulkStar() {
  return useOptimisticListMutation<
    Drawing,
    Parameters<typeof setDrawingsStarred>[0]
  >({
    queryKey: drawingsQueryOptions().queryKey,
    mutationFn: setDrawingsStarred,
    optimisticUpdate: (list, { data }) => {
      markListChange(data.ids)
      return patchIds(list, data.ids, { starred: data.starred })
    },
    // Only those it changed: some were starred or unstarred already.
    rollback: (list, { data }, previous) =>
      patchIds(
        list,
        previous
          .filter((d) => data.ids.includes(d.id) && d.starred !== data.starred)
          .map((d) => d.id),
        { starred: !data.starred },
      ),
    onRollback: ({ data }) => {
      markListChange(data.ids)
      toast.error(
        data.starred ? m.drawings_star_failed() : m.drawings_unstar_failed(),
      )
    },
  })
}

/** Move many drawings into one folder (null: the top of their space). */
export function useBulkMoveToFolder() {
  return useOptimisticListMutation<
    Drawing,
    Parameters<typeof moveDrawingsToFolder>[0]
  >({
    queryKey: drawingsQueryOptions().queryKey,
    mutationFn: moveDrawingsToFolder,
    optimisticUpdate: (list, { data }) =>
      patchIds(list, data.ids, { folderId: data.folderId }),
    onRollback: () => toast.error(m.drawings_move_failed()),
  })
}

/**
 * Tier-1 destructive, like a single Move to trash: no confirm, the cards go
 * at once, and one undo toast brings them all back.
 */
export function useBulkTrash() {
  const queryClient = useQueryClient()
  const queryKey = drawingsQueryOptions().queryKey
  // Key literal, as in useTrashDrawing: keeps the trash feature out.
  const invalidateTrash = () =>
    queryClient.invalidateQueries({ queryKey: ["trash"] })

  const restoreMutation = useOptimisticListMutation<Drawing, Drawing[]>({
    queryKey,
    mutationFn: (drawings) =>
      restoreDrawings({ data: drawings.map((d) => d.id) }),
    optimisticUpdate: (list, drawings) => {
      markListChange(drawings.map((d) => d.id))
      return drawings.reduce(insertByRecency, list)
    },
    rollback: (list, drawings) =>
      list.filter((d) => !drawings.some(({ id }) => id === d.id)),
    onRollback: (drawings) => {
      markListChange(drawings.map((d) => d.id))
      toast.error(m.drawings_restore_many_failed())
    },
  })

  const trashMutation = useOptimisticListMutation<
    Drawing,
    Parameters<typeof trashDrawings>[0]
  >({
    queryKey,
    mutationFn: trashDrawings,
    optimisticUpdate: (list, { data: ids }) => {
      markListChange(ids)
      const set = new Set(ids)
      return list.filter((d) => !set.has(d.id))
    },
    rollback: (list, { data: ids }, previous) =>
      previous.filter((d) => ids.includes(d.id)).reduce(insertByRecency, list),
    onRollback: ({ data: ids }) => markListChange(ids),
  })

  return (drawings: Drawing[]) => {
    const ids = drawings.map((d) => d.id)
    const trashed = trashMutation.mutateAsync({ data: ids })
    trashed.then(invalidateTrash, () => {})
    const toastId = toast(m.trash_moved_many({ count: ids.length }), {
      action: {
        label: m.trash_undo(),
        onClick: () => {
          // Wait out the trash call so restore can't race it server-side.
          trashed
            .then(() =>
              restoreMutation.mutateAsync(drawings).finally(() => {
                void invalidateTrash()
                void refetchTrashChanges(queryClient)
              }),
            )
            .catch(() => {})
        },
      },
    })
    trashed.catch(() => {
      toast.dismiss(toastId)
      toast.error(m.trash_move_failed())
    })
  }
}

/** One space's drawings → another shared space's root, after the confirm. */
export function useBulkMoveToSpace() {
  const queryClient = useQueryClient()
  const queryKey = drawingsQueryOptions().queryKey
  return useMutation({
    mutationFn: moveDrawingsToSpace,
    onSuccess: (_result, { data: { ids, space } }) => {
      queryClient.setQueryData<Drawing[]>(
        queryKey,
        (list) => list && patchIds(list, ids, { space, folderId: null }),
      )
      // Members links are gone.
      for (const id of ids)
        void queryClient.invalidateQueries({
          queryKey: drawingShareQueryOptions(id).queryKey,
        })
      void queryClient.invalidateQueries({ queryKey })
      toast(
        m.spaces_moved_many({
          count: ids.length,
          space: cachedSpaceName(queryClient, space),
        }),
      )
    },
    onError: (_error, { data: { space } }) =>
      toast.error(
        m.spaces_move_failed({ space: cachedSpaceName(queryClient, space) }),
      ),
  })
}
