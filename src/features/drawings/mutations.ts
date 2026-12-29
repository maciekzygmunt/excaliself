import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useCallback } from "react"
import { toast } from "sonner"
import { markListChange } from "@/components/list-motion"
import {
  patchById,
  removeById,
  useOptimisticListMutation,
} from "@/hooks/use-optimistic-list-mutation"
import { m } from "@/paraglide/messages"
import {
  type Drawing,
  drawingsQueryOptions,
  refetchDrawingRows,
  refetchTrashChanges,
  settleDrawingRows,
} from "./queries"
import {
  createDrawing,
  duplicateDrawing,
  restoreDrawing,
  setDrawingStarred,
  trashDrawing,
  updateDrawing,
} from "./server"

/** Re-inserts a drawing where the recency-ordered server list would put it. */
export function insertByRecency(list: Drawing[], drawing: Drawing): Drawing[] {
  return [...list.filter((d) => d.id !== drawing.id), drawing].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  )
}

type OptimisticOptions<TVariables> = Omit<
  Parameters<typeof useOptimisticListMutation<Drawing, TVariables>>[0],
  "queryKey" | "onSettle"
> & {
  /** The drawings it changes. Only their rows are fetched again. */
  idsOf: (variables: TVariables) => string[]
}

/** An optimistic change to some drawings in the list. */
export function useOptimisticDrawings<TVariables>({
  idsOf,
  ...options
}: OptimisticOptions<TVariables>) {
  const queryClient = useQueryClient()
  return useOptimisticListMutation<Drawing, TVariables>({
    ...options,
    queryKey: drawingsQueryOptions().queryKey,
    onSettle: (variables, failed) =>
      settleDrawingRows(queryClient, idsOf(variables), failed),
  })
}

type UpdateVars = Parameters<typeof updateDrawing>[0]

export function useCreateDrawing() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: createDrawing,
    onSettled: (id) =>
      id === undefined
        ? queryClient.invalidateQueries(drawingsQueryOptions())
        : refetchDrawingRows(queryClient, [id]),
  })
}

type DuplicateVars = {
  id: string
  /** Flushes the open canvas's last solo save, so the copy has it. */
  beforeDuplicate?: () => Promise<void>
}

/** The "Duplicate" menu action. The toast offers to open the copy. */
export function useDuplicateDrawing() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: async ({ id, beforeDuplicate }: DuplicateVars) => {
      await beforeDuplicate?.()
      return duplicateDrawing({ data: id })
    },
    onSuccess: (copy) =>
      toast(m.drawings_duplicated({ name: copy.name }), {
        action: {
          label: m.drawings_open(),
          onClick: () => navigate({ to: "/draw/$id", params: { id: copy.id } }),
        },
      }),
    onError: () => toast.error(m.drawings_duplicate_failed()),
    onSettled: (copy) =>
      copy === undefined
        ? queryClient.invalidateQueries(drawingsQueryOptions())
        : refetchDrawingRows(queryClient, [copy.id]),
  })
}

export function useRenameDrawing() {
  return useOptimisticDrawings<UpdateVars>({
    idsOf: ({ data }) => [data.id],
    mutationFn: updateDrawing,
    optimisticUpdate: (drawings, { data }) =>
      patchById(drawings, data.id, { name: data.updateData.name }),
    onRollback: () => toast.error(m.drawings_rename_failed()),
  })
}

export function useMoveDrawingToFolder() {
  return useOptimisticDrawings<UpdateVars>({
    idsOf: ({ data }) => [data.id],
    mutationFn: updateDrawing,
    optimisticUpdate: (drawings, { data }) =>
      patchById(drawings, data.id, {
        folderId: data.updateData.folderId ?? null,
      }),
    onRollback: () => toast.error(m.drawings_move_failed()),
  })
}

export function useToggleStarDrawing() {
  return useOptimisticDrawings<Parameters<typeof setDrawingStarred>[0]>({
    idsOf: ({ data }) => [data.id],
    mutationFn: setDrawingStarred,
    optimisticUpdate: (drawings, { data }) => {
      markListChange([data.id])
      return patchById(drawings, data.id, { starred: data.starred })
    },
    rollback: (drawings, { data }) =>
      patchById(drawings, data.id, { starred: !data.starred }),
    onRollback: ({ data }) => {
      markListChange([data.id])
      toast.error(
        data.starred ? m.drawings_star_failed() : m.drawings_unstar_failed(),
      )
    },
  })
}

/**
 * Tier-1 destructive ("Move to trash"): no confirm dialog. The drawing
 * vanishes from the cache instantly and an undo toast appears right away;
 * on server failure the toast is swapped for an error and the cache rolls
 * back. Undo restores the drawing in place, optimistically. The returned
 * function is stable, so memoized cards and rows can take it.
 */
export function useTrashDrawing() {
  const queryClient = useQueryClient()
  // Key literal, not trashQueryOptions(): importing the trash feature here
  // would drag its server module into every consumer of these mutations.
  const refetchTrash = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["trash"] })
    void refetchTrashChanges(queryClient)
  }, [queryClient])

  const { mutateAsync: restore } = useOptimisticDrawings<Drawing>({
    idsOf: ({ id }) => [id],
    mutationFn: ({ id }) => restoreDrawing({ data: id }),
    optimisticUpdate: (drawings, drawing) => {
      markListChange([drawing.id])
      return insertByRecency(drawings, drawing)
    },
    rollback: (drawings, { id }) => removeById(drawings, id),
    onRollback: ({ id }) => {
      markListChange([id])
      toast.error(m.drawings_restore_failed())
    },
  })

  const { mutateAsync: trash } = useOptimisticDrawings<
    Parameters<typeof trashDrawing>[0]
  >({
    idsOf: ({ data: id }) => [id],
    mutationFn: trashDrawing,
    optimisticUpdate: (drawings, { data: id }) => {
      markListChange([id])
      return removeById(drawings, id)
    },
    rollback: (drawings, { data: id }, previous) =>
      previous.filter((d) => d.id === id).reduce(insertByRecency, drawings),
    onRollback: ({ data: id }) => markListChange([id]),
  })

  return useCallback(
    (drawing: Drawing) => {
      const trashed = trash({ data: drawing.id })
      trashed.then(refetchTrash, () => {})
      const toastId = toast(m.trash_moved(), {
        action: {
          label: m.trash_undo(),
          onClick: () => {
            // Wait out the in-flight trash call so restore can't race it
            // server-side; if trashing failed there is nothing to restore.
            trashed
              .then(() => restore(drawing).finally(refetchTrash))
              .catch(() => {})
          },
        },
      })
      trashed.catch(() => {
        toast.dismiss(toastId)
        toast.error(m.trash_move_failed())
      })
    },
    [refetchTrash, trash, restore],
  )
}
