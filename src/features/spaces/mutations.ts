import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import {
  drawingQueryOptions,
  drawingsQueryOptions,
} from "@/features/drawings/queries"
import { foldersQueryOptions } from "@/features/folders/queries"
import { collectFolderSubtreeIds } from "@/features/folders/subtree"
import { drawingShareQueryOptions } from "@/features/shares/queries"
import { m } from "@/paraglide/messages"
import type { MoveItem } from "./move-to-space"
import { moveToSpace } from "./server"
import type { Space } from "./space-ids"
import { cachedSpaceName } from "./space-name"

/** A drawing or folder to move, with the space it is in now. */
export type MoveSource = MoveItem & { space: Space }

type MoveVars = {
  item: MoveSource
  /** A shared space the member is in, other than the item's. */
  space: string
  folderId: string | null
  /** Flushes the open canvas's last solo save, as share creation does. */
  beforeMove?: () => Promise<void>
}

/** Private or shared → another shared space, after the confirm. */
export function useMoveToSpace() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ item, space, folderId, beforeMove }: MoveVars) => {
      await beforeMove?.()
      // The space this client saw it in; the server checks it still is.
      return moveToSpace({
        data: {
          item: { type: item.type, id: item.id },
          space,
          folderId,
          sourceSpace: item.space,
        },
      })
    },
    onSuccess: (drawingIds, { item, space, folderId }) => {
      const moved = new Set(drawingIds)
      // The open canvas reads its space from here, so it joins the Room by
      // id before the share refetch below can drop its link.
      for (const id of drawingIds)
        queryClient.setQueryData(
          drawingQueryOptions(id).queryKey,
          (drawing) => drawing && { ...drawing, space },
        )
      queryClient.setQueryData(drawingsQueryOptions().queryKey, (list) =>
        list?.map((drawing) =>
          moved.has(drawing.id)
            ? {
                ...drawing,
                space,
                folderId: drawing.id === item.id ? folderId : drawing.folderId,
              }
            : drawing,
        ),
      )
      queryClient.setQueryData(foldersQueryOptions().queryKey, (list) => {
        if (!list || item.type !== "folder") return list
        const subtree = collectFolderSubtreeIds(list, item.id)
        return list.map((folder) =>
          subtree.has(folder.id)
            ? {
                ...folder,
                space,
                parentId: folder.id === item.id ? folderId : folder.parentId,
              }
            : folder,
        )
      })
      // Members links are gone.
      for (const id of drawingIds)
        void queryClient.invalidateQueries({
          queryKey: drawingShareQueryOptions(id).queryKey,
        })
      void queryClient.invalidateQueries({
        queryKey: drawingsQueryOptions().queryKey,
        exact: true,
      })
      void queryClient.invalidateQueries(foldersQueryOptions())
      toast(m.spaces_moved({ space: cachedSpaceName(queryClient, space) }))
    },
    onError: (_error, { space }) =>
      toast.error(
        m.spaces_move_failed({ space: cachedSpaceName(queryClient, space) }),
      ),
  })
}
