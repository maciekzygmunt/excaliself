import {
  type QueryClient,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query"
import { toast } from "sonner"
import { markListChange } from "@/components/list-motion"
import { refetchDrawings } from "@/features/drawings/queries"
import { restoreDrawing } from "@/features/drawings/server"
import { foldersQueryOptions } from "@/features/folders/queries"
import { restoreFolder } from "@/features/folders/server"
import { isSharedSpace, type Space } from "@/features/spaces/space-ids"
import { m } from "@/paraglide/messages"
import {
  type TrashedDrawing,
  type TrashedFolder,
  type TrashItems,
  trashQueryOptions,
} from "./queries"
import { deleteTrashUnitForever, emptyTrash } from "./server"

// Empty trash takes only Private rows; shared ones stay.
const isSharedUnit = (unit: { space: Space }) => isSharedSpace(unit.space)

/** Until the last restore is through, the server's list would undo the others. */
function refreshTrash(queryClient: QueryClient) {
  const { queryKey } = trashQueryOptions()
  if (queryClient.isMutating({ mutationKey: queryKey }) === 1)
    queryClient.invalidateQueries({ queryKey })
}

/**
 * Restore a trashed drawing (spec §5.11): the trash card vanishes
 * optimistically and rolls back with an error toast if the server call
 * fails. The live lists are invalidated so the item reappears where the
 * server landed it, and an open trashed drawing with them, which flips its
 * read-only canvas back to editable. When the original folder no longer
 * exists the specified toast explains the fallback to root.
 */
export function useRestoreTrashedDrawing() {
  const queryClient = useQueryClient()
  const trashKey = trashQueryOptions().queryKey

  const mutation = useMutation({
    mutationKey: trashKey,
    mutationFn: restoreDrawing,
    onMutate: async ({ data: id }) => {
      await queryClient.cancelQueries({ queryKey: trashKey })
      const previous = queryClient.getQueryData<TrashItems>(trashKey)
      markListChange([id])
      queryClient.setQueryData<TrashItems>(trashKey, (current) =>
        current
          ? {
              ...current,
              drawings: current.drawings.filter((d) => d.id !== id),
            }
          : current,
      )
      return { previous }
    },
    onError: (_err, { data: id }, context) => {
      markListChange([id])
      // Only this one: others may have left the trash since.
      const failed = context?.previous?.drawings.filter((d) => d.id === id)
      queryClient.setQueryData<TrashItems>(
        trashKey,
        (current) =>
          current && {
            ...current,
            drawings: [...current.drawings, ...(failed ?? [])],
          },
      )
      toast.error(m.drawings_restore_failed())
    },
    onSuccess: (result) => {
      if (result.originalFolderGone) toast(m.trash_restored_to_root())
    },
    onSettled: (_result, _err, { data: id }) => {
      refreshTrash(queryClient)
      void refetchDrawings(queryClient, [id])
    },
  })

  // Accepts any drawing-shaped object: trash-page cards pass TrashedDrawing,
  // the trashed canvas banner passes the detail-query row.
  return (drawing: Pick<TrashedDrawing, "id">) =>
    mutation.mutate({ data: drawing.id })
}

/** Folder variant of useRestoreTrashedDrawing: the unit comes back intact. */
export function useRestoreTrashedFolder() {
  const queryClient = useQueryClient()
  const trashKey = trashQueryOptions().queryKey

  const mutation = useMutation({
    mutationKey: trashKey,
    mutationFn: restoreFolder,
    onMutate: async ({ data: id }) => {
      await queryClient.cancelQueries({ queryKey: trashKey })
      const previous = queryClient.getQueryData<TrashItems>(trashKey)
      markListChange([id])
      queryClient.setQueryData<TrashItems>(trashKey, (current) =>
        current
          ? {
              ...current,
              folders: current.folders.filter((f) => f.id !== id),
            }
          : current,
      )
      return { previous }
    },
    onError: (_err, { data: id }, context) => {
      markListChange([id])
      const failed = context?.previous?.folders.filter((f) => f.id === id)
      queryClient.setQueryData<TrashItems>(
        trashKey,
        (current) =>
          current && {
            ...current,
            folders: [...current.folders, ...(failed ?? [])],
          },
      )
      toast.error(m.folder_restore_failed())
    },
    onSuccess: (result) => {
      if (result.originalParentGone) toast(m.trash_restored_to_root())
    },
    onSettled: () => {
      refreshTrash(queryClient)
      void refetchDrawings(queryClient)
      queryClient.invalidateQueries(foldersQueryOptions())
    },
  })

  return (folder: TrashedFolder) => mutation.mutate({ data: folder.id })
}

/**
 * Delete forever for one trash unit (spec §5.11, §4.5 tier 2). Deliberately
 * pessimistic per spec §4.3 — confirm-gated destruction gets no optimistic
 * removal; the caller awaits the returned promise and holds an in-button
 * pending state. On success the unit is dropped from the cache directly
 * (that's the confirmed result, not a guess) before revalidating.
 */
export function useDeleteTrashUnitForever() {
  const queryClient = useQueryClient()
  const trashKey = trashQueryOptions().queryKey

  const mutation = useMutation({
    mutationFn: deleteTrashUnitForever,
    onError: () => toast.error(m.trash_delete_failed()),
    onSuccess: (_result, { data: id }) => {
      markListChange([id])
      queryClient.setQueryData<TrashItems>(trashKey, (current) =>
        current
          ? {
              ...current,
              drawings: current.drawings.filter((d) => d.id !== id),
              folders: current.folders.filter((f) => f.id !== id),
            }
          : current,
      )
      // Refresh totals (a folder unit removed subtree rows beyond its card)
      queryClient.invalidateQueries({ queryKey: trashKey })
    },
  })

  return (unitId: string) => mutation.mutateAsync({ data: unitId })
}

/**
 * Empty trash (spec §5.11): pessimistic, same rules as delete forever. It
 * empties Private only, so Team units stay in the cache.
 */
export function useEmptyTrash() {
  const queryClient = useQueryClient()
  const trashKey = trashQueryOptions().queryKey

  const mutation = useMutation({
    mutationFn: () => emptyTrash(),
    onError: () => toast.error(m.trash_empty_failed()),
    onSuccess: () => {
      const items = queryClient.getQueryData<TrashItems>(trashKey)
      markListChange(
        [...(items?.drawings ?? []), ...(items?.folders ?? [])].map(
          (u) => u.id,
        ),
      )
      queryClient.setQueryData<TrashItems>(trashKey, (current) =>
        current
          ? {
              drawings: current.drawings.filter(isSharedUnit),
              folders: current.folders.filter(isSharedUnit),
              totals: { drawings: 0, folders: 0 },
            }
          : current,
      )
      queryClient.invalidateQueries({ queryKey: trashKey })
    },
  })

  return () => mutation.mutateAsync()
}
