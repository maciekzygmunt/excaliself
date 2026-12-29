import { useQueryClient } from "@tanstack/react-query"
import {
  createContext,
  type DragEvent,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react"
import { useCanEditSpace } from "@/components/space-label"
import { isFileDrag } from "@/features/drawings/file-drop"
import { useImportDrawingFiles } from "@/features/drawings/import-files"
import { useOptimisticDrawings } from "@/features/drawings/mutations"
import { drawingsQueryOptions } from "@/features/drawings/queries"
import { updateDrawing } from "@/features/drawings/server"
import { type Folder, foldersQueryOptions } from "@/features/folders/queries"
import { updateFolder } from "@/features/folders/server"
import {
  patchById,
  useOptimisticListMutation,
} from "@/hooks/use-optimistic-list-mutation"
import { useMoveToSpaceDialog } from "../MoveToSpaceDialog"
import { canDrop, type DragItem, type DropTarget } from "./tree"

const sameTarget = (a: DropTarget | null, b: DropTarget) =>
  a !== null &&
  a.type === b.type &&
  a.space === b.space &&
  (a.type !== "folder" || b.type !== "folder" || a.id === b.id)

type Options = {
  foldersById: Map<string, Folder>
}

function useSidebarDnDValue({ foldersById }: Options) {
  const queryClient = useQueryClient()
  const [dragItem, setDragItem] = useState<DragItem | null>(null)
  // For the handlers, which must not change when a drag starts.
  const dragged = useRef<DragItem | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  const { requestMoveToSpace } = useMoveToSpaceDialog()
  const importFiles = useImportDrawingFiles()
  const canEditSpace = useCanEditSpace()

  const { mutate: moveDrawing } = useOptimisticDrawings<
    Parameters<typeof updateDrawing>[0]
  >({
    idsOf: ({ data }) => [data.id],
    mutationFn: updateDrawing,
    optimisticUpdate: (list, { data }) =>
      patchById(list, data.id, { folderId: data.updateData.folderId }),
  })

  const { mutate: moveFolder } = useOptimisticListMutation<
    Folder,
    Parameters<typeof updateFolder>[0]
  >({
    queryKey: foldersQueryOptions().queryKey,
    mutationFn: updateFolder,
    optimisticUpdate: (list, { data }) =>
      patchById(list, data.id, { parentId: data.parentId }),
  })

  const isAllowed = useCallback(
    (item: DragItem, target: DropTarget) =>
      canEditSpace(item.space) &&
      canEditSpace(target.space) &&
      canDrop(item, target, foldersById),
    [foldersById, canEditSpace],
  )

  const onDragStart = useCallback(
    (item: DragItem) => (e: DragEvent) => {
      dragged.current = item
      setDragItem(item)
      e.dataTransfer.effectAllowed = "move"
      e.dataTransfer.setData("text/plain", item.id)
    },
    [],
  )

  const onDragEnd = useCallback(() => {
    dragged.current = null
    setDragItem(null)
    setDropTarget(null)
  }, [])

  const onDragOver = useCallback(
    (target: DropTarget) => (e: DragEvent) => {
      const dragItem = dragged.current
      // Dropped files become new drawings, so any space the member can edit
      // takes them.
      const fileDrop = !dragItem && isFileDrag(e) && canEditSpace(target.space)
      if (!fileDrop && (!dragItem || !isAllowed(dragItem, target))) return
      e.preventDefault()
      e.stopPropagation()
      e.dataTransfer.dropEffect = fileDrop ? "copy" : "move"
      // dragover fires continuously; keep the old object so nothing re-renders.
      setDropTarget((prev) => (sameTarget(prev, target) ? prev : target))
    },
    [isAllowed, canEditSpace],
  )

  const onDragLeave = useCallback(() => setDropTarget(null), [])

  const onDrop = useCallback(
    (target: DropTarget) => (e: DragEvent) => {
      const dragItem = dragged.current
      e.preventDefault()
      e.stopPropagation()
      const targetFolderId = target.type === "folder" ? target.id : null
      setDropTarget(null)

      if (!dragItem) {
        const files = [...e.dataTransfer.files]
        if (files.length > 0)
          void importFiles(files, {
            folderId: targetFolderId,
            space: target.space,
          })
        return
      }

      dragged.current = null
      setDragItem(null)

      if (!isAllowed(dragItem, target)) return

      const drawing = queryClient
        .getQueryData(drawingsQueryOptions().queryKey)
        ?.find((d) => d.id === dragItem.id)

      // Across spaces: never silent, always through the confirm.
      if (dragItem.space !== target.space) {
        const name =
          dragItem.type === "drawing"
            ? drawing?.name
            : foldersById.get(dragItem.id)?.name
        requestMoveToSpace?.(dragItem, name ?? "", targetFolderId, target.space)
        return
      }

      if (dragItem.type === "folder") {
        moveFolder({
          data: { id: dragItem.id, parentId: targetFolderId },
        })
        return
      }

      if (drawing?.folderId === targetFolderId) return
      moveDrawing({
        data: { id: dragItem.id, updateData: { folderId: targetFolderId } },
      })
    },
    [
      queryClient,
      foldersById,
      isAllowed,
      requestMoveToSpace,
      importFiles,
      moveDrawing,
      moveFolder,
    ],
  )

  const handlers = useMemo(
    () => ({ onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop }),
    [onDragStart, onDragEnd, onDragOver, onDragLeave, onDrop],
  )
  const state = useMemo(
    () => ({ dragItem, dropTarget, canDrop: isAllowed }),
    [dragItem, dropTarget, isAllowed],
  )
  return { handlers, state }
}

type SidebarDnD = ReturnType<typeof useSidebarDnDValue>

// Two contexts: `state` changes all through a drag, the handlers don't, so a
// row that only starts drags never re-renders for someone else's.
const HandlersContext = createContext<SidebarDnD["handlers"] | null>(null)
const StateContext = createContext<SidebarDnD["state"] | null>(null)

export function SidebarDnDProvider({
  foldersById,
  children,
}: Options & { children: ReactNode }) {
  const { handlers, state } = useSidebarDnDValue({ foldersById })
  return (
    <HandlersContext.Provider value={handlers}>
      <StateContext.Provider value={state}>{children}</StateContext.Provider>
    </HandlersContext.Provider>
  )
}

export function useSidebarDnDHandlers() {
  const handlers = useContext(HandlersContext)
  if (!handlers)
    throw new Error(
      "useSidebarDnDHandlers must be used inside SidebarDnDProvider",
    )
  return handlers
}

/** What is dragged and where it would land. Re-renders all through a drag. */
export function useSidebarDnDState() {
  const state = useContext(StateContext)
  if (!state)
    throw new Error("useSidebarDnDState must be used inside SidebarDnDProvider")
  return state
}
